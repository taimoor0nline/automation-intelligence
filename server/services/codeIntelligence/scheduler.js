'use strict';
// Scheduled code scans (requirement 2.5): a saved scan (repository, branch or commit, checks, options) that starts by itself
// daily or weekly at a set hour (server time). Every minute the server looks for due schedules.
// Several servers can share one database: each due schedule is taken by one server only (row lock, skip locked),
// and its next time is saved before the scan starts, so it never starts twice.
// CI_SCHEDULER_ENABLED=false turns the scheduler off on a server (e.g. a test server).
//
// ON_PUSH schedules (requirement: "as soon as a branch is committed start the scan; use git or GitHub webhooks"):
// the branch is scanned when a new commit arrives on it. GitHub / GitLab call the schedule's webhook on each push,
// which makes the schedule due at once; as a backup the branch's latest commit is also checked every
// CI_PUSH_CHECK_MINUTES (default 5), for a missed webhook or a server GitHub cannot reach (e.g. localhost).
// last_commit = the latest commit already scanned, so each commit is scanned once.
const db = require('../../db');

const ON = () => !/^(0|false|no|off)$/i.test(String(process.env.CI_SCHEDULER_ENABLED ?? 'true'));
let timer = null;
let busy = false;
const PUSH_MINUTES = () => Math.max(1, Math.min(Number(process.env.CI_PUSH_CHECK_MINUTES || 5), 1440));

// Next time after "from" at hour:00 (daily), or on weekday (0 = Sunday) at hour:00 (weekly). Server local time.
function nextRun(frequency, hour, weekday, from = new Date()) {
  if (frequency === 'ON_PUSH') return new Date(new Date(from).getTime() + PUSH_MINUTES() * 60 * 1000);
  const d = new Date(from);
  d.setMinutes(0, 0, 0);
  d.setHours(Number(hour));
  if (frequency === 'WEEKLY') {
    const want = Number(weekday ?? 1);
    let add = (want - d.getDay() + 7) % 7;
    if (add === 0 && d <= from) add = 7;
    d.setDate(d.getDate() + add);
  } else if (d <= from) d.setDate(d.getDate() + 1);
  return d;
}

async function tick() {
  if (busy || !db.isConfigured()) return;
  busy = true;
  try {
    const scans = require('./scanService');
    if (!scans.ENABLED()) return;
    // Take up to 5 due schedules; save their next time first (in the same transaction that locked them).
    const due = await db.withTransaction(async (client) => {
      const rows = (await client.query(`select * from ci_scan_schedules where enabled and next_run_at <= now()
          order by next_run_at limit 5 for update skip locked`)).rows;
      for (const s of rows) {
        if (s.frequency === 'ON_PUSH') await client.query('update ci_scan_schedules set next_run_at=$2 where id=$1', [s.id, nextRun('ON_PUSH', null, null, new Date())]);
        else await client.query('update ci_scan_schedules set next_run_at=$2,last_run_at=now(),updated_at=now() where id=$1',
          [s.id, nextRun(s.frequency, s.hour, s.weekday, new Date())]);
      }
      return rows;
    });
    for (const s of due) {
      try {
        const repository = (await db.query('select * from source_repositories where id=$1 and project_id=$2 and source_enabled=true', [s.repository_id, s.project_id])).rows[0];
        if (!repository) throw new Error('The repository is no longer linked to the project.');
        if (s.frequency === 'ON_PUSH') { await pushScan(scans, s, repository); continue; }
        const run = await scans.createRun({ projectId: s.project_id, repository, storyId: null, targetType: s.target_type, target: s.target,
          checks: s.checks, userId: s.created_by, options: { ...(s.options || {}), scheduleId: s.id } });
        await db.query('update ci_scan_schedules set last_scan_id=$2,last_error=null where id=$1', [s.id, run.id]);
      } catch (err) {
        await db.query('update ci_scan_schedules set last_error=$2 where id=$1', [s.id, String(err.message).slice(0, 500)]).catch(() => {});
      }
    }
  } catch (err) {
    if (!/ci_scan_schedules/.test(String(err.message))) console.warn('[code-intelligence] scheduler:', err.message);
  } finally { busy = false; }
}

// ON_PUSH: scan the branch only when its latest commit is new. If a scan of the repository is still running,
// try again in a minute (the commit stays "not scanned" until its scan starts).
async function pushScan(scans, s, repository) {
  const { resolveCommit } = require('./checkout');
  const head = (await resolveCommit(repository, 'BRANCH', s.target)).sha;
  if (head === s.last_commit) { if (s.last_error) await db.query('update ci_scan_schedules set last_error=null where id=$1', [s.id]); return; }
  try {
    const run = await scans.createRun({ projectId: s.project_id, repository, storyId: null, targetType: 'BRANCH', target: s.target,
      checks: s.checks, userId: s.created_by, options: { ...(s.options || {}), scheduleId: s.id, trigger: 'PUSH' } });
    await db.query('update ci_scan_schedules set last_commit=$2,last_scan_id=$3,last_run_at=now(),last_error=null,updated_at=now() where id=$1', [s.id, head, run.id]);
  } catch (err) {
    if (err.statusCode !== 409 || !/still running/.test(err.message)) throw err;
    await db.query("update ci_scan_schedules set next_run_at=now() + interval '1 minute' where id=$1", [s.id]);
  }
}

// A webhook call for this schedule's branch: make it due now and look at once (when the scheduler runs here).
async function pushed(scheduleId) {
  await db.query('update ci_scan_schedules set next_run_at=now() where id=$1 and enabled', [scheduleId]);
  if (ON()) setImmediate(() => { tick().catch(() => {}); });
}

function start() {
  if (timer || !ON()) return;
  timer = setInterval(() => { tick().catch(() => {}); }, 60 * 1000);
  if (timer.unref) timer.unref();
}

module.exports = { start, tick, nextRun, ON, pushed, PUSH_MINUTES };
