'use strict';
// A push message from GitHub / GitLab for "On every push" schedules (requirement: "as soon as a branch is committed start
// the scan; use git or GitHub webhooks"). It arrives either straight at the webhook address of one schedule, or
// through the smee.io relay (one channel for all repositories: the schedules are found by repository and branch).
// The webhook secret proves who is calling:
//   GitHub: X-Hub-Signature-256 = HMAC-SHA256 of the body with the secret.   GitLab: X-Gitlab-Token = the secret.
// A push to a schedule's branch makes that schedule due now; the scheduler then scans the new commit once.
const crypto = require('crypto');
const db = require('../../db');
const scheduler = require('./scheduler');

const lastHint = new Map();   // schedule id → time of the last unsigned relay message (one check a minute)
const lastResult = new Map(); // schedule id → { at, signed } of the last webhook call this server took
const same = (a, b) => { const x = Buffer.from(String(a || '')), y = Buffer.from(String(b || '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const signedBy = (headers, raw, secret) => headers['x-hub-signature-256']
  ? same(headers['x-hub-signature-256'], 'sha256=' + crypto.createHmac('sha256', secret).update(raw).digest('hex'))
  : headers['x-gitlab-token'] ? same(headers['x-gitlab-token'], secret) : false;

function parse(raw) {
  try { const text = raw.toString('utf8'); return JSON.parse(text.startsWith('payload=') ? decodeURIComponent(text.slice(8).replace(/\+/g, ' ')) : text); } catch { return null; }
}

// headers: lower-case names. raw: the exact body (Buffer). scheduleId: the schedule of the webhook address, or
// null (smee relay) = every "On every push" schedule of the repository named in the message.
// Returns { status, reply }.
async function handle({ headers, raw, scheduleId = null }) {
  const body = parse(raw);
  let candidates;
  if (scheduleId) {
    candidates = (await db.query("select id,project_id,target,enabled,webhook_secret from ci_scan_schedules where id=$1 and frequency='ON_PUSH' and webhook_secret is not null", [scheduleId])).rows;
  } else {
    const repo = String(body?.repository?.full_name || body?.project?.path_with_namespace || '').trim();
    if (!repo) return { status: 400, reply: 'The message does not name a repository.' };
    candidates = (await db.query(`select s.id,s.project_id,s.target,s.enabled,s.webhook_secret from ci_scan_schedules s join source_repositories sr on sr.id=s.repository_id
      where s.frequency='ON_PUSH' and s.webhook_secret is not null and lower(sr.repo_full_name)=lower($1)`, [repo])).rows;
  }
  if (!candidates.length) return { status: 404, reply: 'Unknown webhook.' };
  let mine = candidates.filter((s) => signedBy(headers, raw, s.webhook_secret));
  const signed = mine.length > 0;
  if (!signed) {
    // Direct webhook address: the secret must match.
    if (scheduleId) return { status: 401, reply: 'Wrong webhook secret.' };
    // smee relay: the body is passed on re-encoded, so the signature can fail even with the right secret.
    // The message is then only a hint "check this branch now": the scheduler asks GitHub / GitLab itself for
    // the branch's latest commit and scans only a really new commit. Hints are limited to one a minute per schedule.
    mine = candidates.filter((s) => Date.now() - (lastHint.get(s.id) || 0) > 60 * 1000);
    if (!mine.length) return { status: 200, reply: 'Ignored: checked less than a minute ago.' };
    for (const s of mine) lastHint.set(s.id, Date.now());
  }
  await db.query('update ci_scan_schedules set last_push_at=now() where id=any($1::uuid[])', [mine.map((s) => s.id)]);
  for (const s of mine) lastResult.set(s.id, { at: new Date(), signed });
  const event = String(headers['x-github-event'] || headers['x-gitlab-event'] || '').toLowerCase();
  if (event === 'ping') return { status: 200, reply: 'Connected to TestNexus.' };
  if (!['push', 'push hook'].includes(event)) return { status: 200, reply: 'Ignored: only push events start a scan.' };
  if (!body) return { status: 400, reply: 'The push message could not be read (send it as JSON).' };
  if (/^0+$/.test(String(body.after || ''))) return { status: 200, reply: 'Ignored: the branch was deleted.' };
  const hit = mine.filter((s) => body.ref === 'refs/heads/' + s.target);
  if (!hit.length) return { status: 200, reply: 'Ignored: the push was not to a scanned branch (' + [...new Set(mine.map((s) => s.target))].join(', ') + ').' };
  const live = hit.filter((s) => s.enabled);
  if (!live.length) return { status: 200, reply: 'Ignored: this schedule is paused.' };
  for (const s of live) {
    await scheduler.pushed(s.id);
    await db.query("insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,null,'CODE_SCAN_PUSH_RECEIVED',$2::jsonb)",
      [s.project_id, JSON.stringify({ scheduleId: s.id, branch: s.target, commit: String(body.after || body.checkout_sha || '').slice(0, 40), via: scheduleId ? 'webhook' : 'relay' })]).catch(() => {});
  }
  return { status: 202, reply: scheduler.ON() ? 'Scan of ' + live[0].target + ' starts shortly.' : 'Received, but scheduled scans are off on this server.' };
}

module.exports = { handle, lastResult: (id) => lastResult.get(id) || null };
