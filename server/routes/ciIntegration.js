'use strict';
// GitHub Actions / GitLab CI/CD (Project → Source code → repository row): the client's GitHub or GitLab starts a TestNexus
// code scan for each pull / merge request or push to chosen branches and gets back pass / warning / fail with a link to the scan.
//   Project managers: create, change and revoke access keys (a key is shown once; only its hash is kept).
//   GitHub (no login, the key proves who is calling): POST /api/ci/scans starts a scan, GET /api/ci/scans/:id reads it.
// The scan itself is the normal code scan (same scanners, results in the Code scans tab, tasks after Accept).
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { requireAuth } = require('../services/authService');
const scans = require('../services/codeIntelligence/scanService');

const router = express.Router();
const isId = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v || ''));
const fail = (status, message) => Object.assign(new Error(message), { statusCode: status });
const respond = (res, e) => res.status(e.statusCode || 500).json({ ok: false, reply: e.statusCode ? e.message : 'Unable to process the GitHub Actions request.' });
const NEEDS_MIGRATION = (e) => /project_ci_keys|repository_id|push_branches|scan_pull_requests/.test(String(e?.message)) && /does not exist/.test(String(e?.message));
const FAIL_ON = ['CRITICAL', 'HIGH', 'MEDIUM', 'NEVER'];
const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
const BLOCKING = { CRITICAL: ['CRITICAL'], HIGH: ['CRITICAL', 'HIGH'], MEDIUM: ['CRITICAL', 'HIGH', 'MEDIUM'], NEVER: [] };
const DONE = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'];
// Hex only: the key never contains letters that the reply filter would change.
const hash = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');
const baseUrl = (req) => String(process.env.PUBLIC_BASE_URL || (req.protocol + '://' + req.get('host'))).replace(/\/+$/, '');
const isLocal = (base) => /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(base);
const scanUrl = (req, projectId, scanId) => baseUrl(req) + '/workspace.html?projectId=' + encodeURIComponent(projectId) + '&scanId=' + encodeURIComponent(scanId) + '#scan';

// Project members see which repositories use GitHub Actions; only project managers create, change or revoke keys.
async function roleOf(req, projectId) {
  if (!isId(projectId)) throw fail(400, 'Invalid project ID.');
  const p = await db.query('select id from projects where id=$1', [projectId]);
  if (!p.rowCount) throw fail(404, 'Project not found.');
  if (String(req.user.role).toUpperCase() === 'ADMIN') return 'PROJECT_MANAGER';
  const m = await db.query('select project_role from project_members where project_id=$1 and user_id=$2', [projectId, req.user.sub]);
  if (!m.rowCount) throw fail(403, 'Not a member of this project.');
  return m.rows[0].project_role || 'VIEWER';
}
async function managerOf(req, projectId) {
  if (await roleOf(req, projectId) !== 'PROJECT_MANAGER') throw fail(403, 'Only a project manager can manage GitHub Actions keys.');
}
// Branches whose pushes start a scan: "main, uat" or ["main","uat"] → ['main','uat'] (max 10, git-safe names). null = not sent.
function branchesFrom(v) {
  if (v == null) return null;
  const list = [...new Set((Array.isArray(v) ? v : String(v).split(/[,\s]+/)).map((b) => String(b).trim()).filter(Boolean))];
  if (list.length > 10) throw fail(400, 'Choose at most 10 branches.');
  const bad = list.find((b) => !/^[\w.\-\/]+$/.test(b) || b.includes('..') || b.length > 100);
  if (bad) throw fail(400, 'The branch name "' + bad + '" is not valid.');
  return list;
}
const audit = (projectId, actorId, type, metadata) => db.query('insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,$3,$4::jsonb)', [projectId, actorId || null, type, JSON.stringify(metadata)]).catch(() => {});

// ---- Project managers: the keys ----
router.get('/api/projects/:projectId/ci-keys', requireAuth, async (req, res) => {
  try {
    const role = await roleOf(req, req.params.projectId);
    const keys = (await db.query(`select k.id,k.repository_id,k.name,k.key_prefix,k.fail_on,k.push_branches,k.scan_pull_requests,k.created_at,k.last_used_at,k.revoked_at,u.display_name created_by_name,r.display_name revoked_by_name
      from project_ci_keys k left join users u on u.id=k.created_by left join users r on r.id=k.revoked_by where k.project_id=$1 order by k.revoked_at is not null,k.created_at desc`, [req.params.projectId])).rows;
    const base = baseUrl(req);
    res.json({ ok: true, keys, canManage: role === 'PROJECT_MANAGER', baseUrl: base, local: isLocal(base), scanningEnabled: scans.ENABLED() });
  } catch (e) { respond(res, NEEDS_MIGRATION(e) ? fail(409, 'This server needs the database update (npm run db:migrate).') : e); }
});

router.post('/api/projects/:projectId/ci-keys', requireAuth, async (req, res) => {
  try {
    await managerOf(req, req.params.projectId);
    const name = String(req.body?.name || '').trim().slice(0, 80);
    if (!name) throw fail(400, 'Enter a name for the key, for example the repository name.');
    const failOn = String(req.body?.failOn || 'HIGH').toUpperCase();
    if (!FAIL_ON.includes(failOn)) throw fail(400, 'Choose when GitHub should show failed.');
    if (!isId(req.body?.repositoryId)) throw fail(400, 'Choose the repository.');
    const repo = (await db.query("select id,repo_full_name,coalesce(provider,'github') provider from source_repositories where id=$1 and project_id=$2 and source_enabled=true", [req.body.repositoryId, req.params.projectId])).rows[0];
    if (!repo) throw fail(404, 'Repository not found in this project.');
    // GitHub (GitHub Actions) and GitLab (GitLab CI/CD); other Git servers have no ready pipeline file yet.
    if (!['github', 'gitlab'].includes(repo.provider)) throw fail(400, 'Automatic scans on push work with GitHub and GitLab repositories.');
    const branches = branchesFrom(req.body?.branches);
    const prs = req.body?.scanPullRequests !== false;
    const key = 'tnci_' + crypto.randomBytes(20).toString('hex');
    const row = (await db.query('insert into project_ci_keys(project_id,repository_id,name,key_prefix,key_hash,fail_on,created_by,push_branches,scan_pull_requests) values($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id,repository_id,name,key_prefix,fail_on,push_branches,scan_pull_requests,created_at',
      [req.params.projectId, repo.id, name, key.slice(0, 12), hash(key), failOn, req.user.sub, branches && branches.length ? branches : null, prs])).rows[0];
    await audit(req.params.projectId, req.user.sub, 'CI_KEY_CREATED', { keyId: row.id, name, failOn, repository: repo.repo_full_name, branches, pullRequests: prs });
    res.status(201).json({ ok: true, key: row, secret: key });
  } catch (e) { respond(res, NEEDS_MIGRATION(e) ? fail(409, 'This server needs the database update (npm run db:migrate).') : e); }
});

router.patch('/api/projects/:projectId/ci-keys/:keyId', requireAuth, async (req, res) => {
  try {
    await managerOf(req, req.params.projectId);
    if (!isId(req.params.keyId)) throw fail(400, 'Invalid key ID.');
    const name = req.body?.name == null ? null : String(req.body.name).trim().slice(0, 80);
    if (name === '') throw fail(400, 'Enter a name for the key.');
    const failOn = req.body?.failOn == null ? null : String(req.body.failOn).toUpperCase();
    if (failOn && !FAIL_ON.includes(failOn)) throw fail(400, 'Choose when GitHub should show failed.');
    const branches = branchesFrom(req.body?.branches);
    const prs = typeof req.body?.scanPullRequests === 'boolean' ? req.body.scanPullRequests : null;
    const r = await db.query(`update project_ci_keys set name=coalesce($3,name),fail_on=coalesce($4,fail_on),
        push_branches=case when $5::boolean then $6::text[] else push_branches end,scan_pull_requests=coalesce($7,scan_pull_requests)
      where id=$1 and project_id=$2 and revoked_at is null returning id,name,fail_on,push_branches,scan_pull_requests`,
      [req.params.keyId, req.params.projectId, name, failOn, branches !== null, branches && branches.length ? branches : null, prs]);
    if (!r.rowCount) throw fail(404, 'Key not found or already revoked.');
    await audit(req.params.projectId, req.user.sub, 'CI_KEY_UPDATED', { keyId: req.params.keyId, name: r.rows[0].name, failOn: r.rows[0].fail_on, branches: r.rows[0].push_branches, pullRequests: r.rows[0].scan_pull_requests });
    res.json({ ok: true, key: r.rows[0] });
  } catch (e) { respond(res, e); }
});

router.delete('/api/projects/:projectId/ci-keys/:keyId', requireAuth, async (req, res) => {
  try {
    await managerOf(req, req.params.projectId);
    if (!isId(req.params.keyId)) throw fail(400, 'Invalid key ID.');
    const r = await db.query('update project_ci_keys set revoked_at=now(),revoked_by=$3 where id=$1 and project_id=$2 and revoked_at is null returning name', [req.params.keyId, req.params.projectId, req.user.sub]);
    if (!r.rowCount) throw fail(404, 'Key not found or already revoked.');
    await audit(req.params.projectId, req.user.sub, 'CI_KEY_REVOKED', { keyId: req.params.keyId, name: r.rows[0].name });
    res.json({ ok: true });
  } catch (e) { respond(res, e); }
});

// Delete a revoked key from the list (an active key must be revoked first). The audit log keeps the record.
router.delete('/api/projects/:projectId/ci-keys/:keyId/record', requireAuth, async (req, res) => {
  try {
    await managerOf(req, req.params.projectId);
    if (!isId(req.params.keyId)) throw fail(400, 'Invalid key ID.');
    const r = await db.query('delete from project_ci_keys where id=$1 and project_id=$2 and revoked_at is not null returning name', [req.params.keyId, req.params.projectId]);
    if (!r.rowCount) throw fail(404, 'Key not found or still active. Revoke it first.');
    await audit(req.params.projectId, req.user.sub, 'CI_KEY_DELETED', { keyId: req.params.keyId, name: r.rows[0].name });
    res.json({ ok: true });
  } catch (e) { respond(res, e); }
});

// ---- GitHub: start a scan and read its result (the key proves who is calling) ----
async function keyAuth(req, res, next) {
  try {
    const auth = String(req.headers.authorization || '');
    const key = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!/^tnci_[0-9a-f]{40}$/.test(key)) return res.status(401).json({ ok: false, reply: 'TestNexus access key missing or wrong. Add it as TESTNEXUS_KEY: a secret in GitHub, or a CI/CD variable in GitLab.' });
    const k = (await db.query('update project_ci_keys set last_used_at=now() where key_hash=$1 and revoked_at is null returning id,project_id,repository_id,name,fail_on,created_by', [hash(key)])).rows[0];
    if (!k) return res.status(401).json({ ok: false, reply: 'This TestNexus access key was revoked or does not exist. Create a new key in TestNexus (Project → Source code → the repository\'s automatic scan icon).' });
    req.ciKey = k;
    next();
  } catch (e) { respond(res, NEEDS_MIGRATION(e) ? fail(503, 'TestNexus needs its database update (npm run db:migrate).') : e); }
}

router.post('/api/ci/scans', keyAuth, async (req, res) => {
  try {
    const k = req.ciKey;
    if (!scans.ENABLED()) throw fail(409, 'Code scanning is not turned on in this TestNexus server.');
    const name = String(req.body?.repository || '').trim().toLowerCase();
    const repos = (await db.query('select * from source_repositories where project_id=$1 and source_enabled=true', [k.project_id])).rows;
    // A key belongs to one repository: it scans only that one (older keys without a repository go by the name sent).
    const own = k.repository_id ? repos.find((r) => r.id === k.repository_id) : null;
    if (k.repository_id && !own) throw fail(404, 'The repository of this key is no longer in the TestNexus project. Add it again in Project → Source code and create a new key.');
    if (own && name && String(own.repo_full_name).toLowerCase() !== name) throw fail(403, 'This key is for ' + own.repo_full_name + ', not ' + req.body.repository + '. Create a key on that repository in TestNexus.');
    const repository = own || (name ? repos.find((r) => String(r.repo_full_name).toLowerCase() === name) : repos.length === 1 ? repos[0] : null);
    if (!repository) throw fail(404, name ? 'Repository ' + req.body.repository + ' is not added to this TestNexus project. Add it in Project → Source code.' : 'Send the repository name (owner/name).');
    const pr = String(req.body?.pullRequest ?? '').trim(), commit = String(req.body?.commit || '').trim(), branch = String(req.body?.branch || '').trim();
    let targetType, target;
    // A pull request is scanned as the pull request (each push to it = the next attempt of the same scan in TestNexus).
    if (/^\d{1,9}$/.test(pr)) { targetType = 'PULL_REQUEST'; target = pr; }
    else if (/^[0-9a-f]{7,40}$/i.test(commit)) { targetType = 'COMMIT'; target = commit; }
    else if (branch && /^[\w.\-\/]+$/.test(branch) && !branch.includes('..')) { targetType = 'BRANCH'; target = branch; }
    else throw fail(400, 'Send the pull request number, the commit or the branch to scan.');
    const run = await scans.createRun({ projectId: k.project_id, repository, storyId: null, targetType, target, checks: null, userId: k.created_by, options: { trigger: 'CI' } });
    await audit(k.project_id, k.created_by, 'CI_SCAN_STARTED', { keyId: k.id, key: k.name, scan: run.scan_number, attempt: run.attempt, targetType, target, commit: commit || null });
    res.status(202).json({ ok: true, scanId: run.id, scanNumber: run.scan_number, attempt: run.attempt, statusUrl: baseUrl(req) + '/api/ci/scans/' + run.id, reportUrl: scanUrl(req, k.project_id, run.id) });
  } catch (e) {
    // Another scan of this repository is running: GitHub waits and asks again.
    if (e.statusCode === 409 && /still running/.test(e.message)) return res.status(409).json({ ok: false, busy: true, reply: e.message });
    respond(res, e);
  }
});

router.get('/api/ci/scans/:scanId', keyAuth, async (req, res) => {
  try {
    const k = req.ciKey;
    if (!isId(req.params.scanId)) throw fail(400, 'Invalid scan ID.');
    const s = (await db.query('select id,scan_number,attempt,status,error,summary,target_type,target,commit_sha from ci_scan_runs where id=$1 and project_id=$2', [req.params.scanId, k.project_id])).rows[0];
    if (!s) throw fail(404, 'Scan not found for this key.');
    const reportUrl = scanUrl(req, k.project_id, s.id);
    const base = { ok: true, scanId: s.id, scanNumber: s.scan_number, attempt: s.attempt, status: s.status, commit: s.commit_sha, failOn: k.fail_on, reportUrl };
    if (!DONE.includes(s.status)) return res.json({ ...base, done: false, message: 'Scan #' + s.scan_number + ' is ' + s.status.toLowerCase() + '…' });
    if (s.status === 'FAILED' || s.status === 'CANCELLED') return res.json({ ...base, done: true, passed: false, result: 'ERROR', message: 'The scan could not finish: ' + (s.error || s.status.toLowerCase()) + ' See ' + reportUrl });
    // Problems seen in this scan; ones a person rejected (false positive / accepted risk) do not fail the check.
    const rows = (await db.query(`select f.severity,f.title,f.file_path,f.line,f.category from ci_finding_occurrences o join ci_findings f on f.id=o.finding_id
      where o.scan_run_id=$1 and f.status not in ('FALSE_POSITIVE','ACCEPTED_RISK')`, [s.id])).rows;
    const counts = Object.fromEntries(SEVERITIES.map((v) => [v, 0]));
    const seen = new Set(), problems = [];
    for (const r of rows) {
      const id = [r.severity, r.title, r.file_path, r.line].join('|');
      if (seen.has(id)) continue; seen.add(id);
      counts[r.severity] = (counts[r.severity] || 0) + 1;
      problems.push({ severity: r.severity, title: r.title, file: r.file_path || null, line: r.line || null, check: r.category });
    }
    const blockingSev = BLOCKING[k.fail_on] || BLOCKING.HIGH;
    const blocking = blockingSev.reduce((n, v) => n + counts[v], 0);
    // Fail = problems at or above the key's rule (build blocked). Warning = only problems below the rule (Info does not
    // count) or some checks could not run (build allowed, with a note). Pass = nothing found.
    const passed = blocking === 0;
    const below = SEVERITIES.filter((v) => v !== 'INFO' && !blockingSev.includes(v));
    const warnCount = below.reduce((n, v) => n + counts[v], 0);
    const result = !passed ? 'FAILED' : warnCount || s.status === 'PARTIAL' ? 'WARNING' : 'PASSED';
    const cap = (v) => v.charAt(0) + v.slice(1).toLowerCase();
    const found = SEVERITIES.filter((v) => counts[v]).map((v) => counts[v] + ' ' + cap(v)).join(', ');
    const words = (sevs) => sevs.filter((v) => counts[v]).map((v) => counts[v] + ' ' + cap(v)).join(', ');
    const n = result === 'FAILED' ? blocking : warnCount;
    const head = result === 'FAILED' ? 'Failed: ' + words(blockingSev) + ' problem' + (n === 1 ? '' : 's') + ' (build blocked).'
      : result === 'WARNING' ? (warnCount ? 'Warning: ' + words(below) + ' problem' + (n === 1 ? '' : 's') + ' (build allowed; fix later).' : 'Warning: some checks could not run (build allowed).')
      : 'Passed: no problems' + (counts.INFO ? ' (' + counts.INFO + ' info note' + (counts.INFO === 1 ? '' : 's') + ').' : '.');
    const message = head + (found && result !== 'PASSED' ? ' Found ' + found + '.' : '') + (s.status === 'PARTIAL' && warnCount ? ' Some checks could not run; see the scan.' : '');
    const order = (p) => SEVERITIES.indexOf(p.severity);
    res.json({ ...base, done: true, passed, warning: result === 'WARNING', result, counts, blocking, message, problems: problems.sort((a, b) => order(a) - order(b)).slice(0, 10) });
  } catch (e) { respond(res, e); }
});

module.exports = router;
