'use strict';
// Code Intelligence scan lifecycle (CI-007/008/010/031):
// QUEUED → PREPARING (exact commit + checkout) → RUNNING (one job per scanner) → NORMALIZING (save findings) →
// COMPLETED, PARTIAL (a scanner failed) or FAILED. The checked-out code is always removed at the end.
const crypto = require('crypto');
const db = require('../../db');
const checkoutSvc = require('./checkout');
const { ADAPTERS, CHECK_TO_ADAPTER, NOT_AVAILABLE, VERSION_CMD, detectLanguages, version, captureSnippets, ruleVersion } = require('./adapters');
const runner = require('./runner');

const ENABLED = () => /^(1|true|yes|on)$/i.test(String(process.env.CODE_INTELLIGENCE_ENABLED || ''));
const CONCURRENCY = Math.max(1, Math.min(Number(process.env.CI_WORKER_CONCURRENCY || 1), 4));
const queue = [];
let active = 0;

// Scans left unfinished by a server restart are marked failed once, at startup.
let recovered = false;
async function recoverInterrupted() {
  if (recovered || !db.isConfigured()) return; recovered = true;
  await db.query("update ci_scan_runs set status='FAILED',error='The server restarted during the scan. Start it again.',completed_at=now() where status in ('QUEUED','PREPARING','RUNNING','NORMALIZING')").catch(() => {});
}

// Which scanner jobs a scan runs: a story runs its ticked checks; a repository scan runs every available scanner.
function plan(checks) {
  const list = checks && checks.length ? checks : ['CODE_SAST', 'CODE_SECRETS', 'CODE_SCA'];
  const jobs = [];
  for (const c of list) {
    if (CHECK_TO_ADAPTER[c]) jobs.push({ category: CHECK_TO_ADAPTER[c], scanner: ADAPTERS[CHECK_TO_ADAPTER[c]].scanner });
    else if (NOT_AVAILABLE[c]) jobs.push({ category: c.replace('CODE_', ''), scanner: NOT_AVAILABLE[c], skip: 'No scanner chosen yet for ' + NOT_AVAILABLE[c] + '.' });
  }
  return jobs;
}

// Scan options (batch 2): only what is set is kept, so a plain scan has {} like before.
function cleanOptions(o = {}) {
  const out = {};
  if (o.history) { out.history = true; out.historyDepth = Math.max(1, Math.min(Number(o.historyDepth || 200), Number(process.env.CI_GIT_HISTORY_MAX_COMMITS || 500))); }
  if (String(o.scope || '').toUpperCase() === 'CHANGED') { out.scope = 'CHANGED'; if (o.base) out.base = String(o.base).slice(0, 200); }
  if (o.scheduleId) out.scheduleId = String(o.scheduleId);
  if (o.trigger === 'PUSH' || o.trigger === 'CI') out.trigger = o.trigger;
  return out;
}
let optionsColumn = null;
async function hasOptionsColumn() {
  if (optionsColumn === true) return true;
  const r = await db.query("select 1 from information_schema.columns where table_name='ci_scan_runs' and column_name='options'").catch(() => ({ rowCount: 0 }));
  optionsColumn = r.rowCount > 0;
  return optionsColumn;
}

async function createRun({ projectId, repository, storyId, targetType, target, checks, userId, options }) {
  await recoverInterrupted();
  const busy = await db.query("select scan_number from ci_scan_runs where repository_id=$1 and status in ('QUEUED','PREPARING','RUNNING','NORMALIZING') limit 1", [repository.id]);
  if (busy.rowCount) throw Object.assign(new Error('Scan #' + busy.rows[0].scan_number + ' of this repository is still running. Wait for it to finish.'), { statusCode: 409 });
  const opts = cleanOptions(options);
  const withOptions = await hasOptionsColumn();
  if (!withOptions && (opts.history || opts.scope)) throw Object.assign(new Error('This server needs the database update (npm run db:migrate) for history and changed-files scans.'), { statusCode: 409 });
  const jobs = plan(checks);
  const run = await db.withTransaction(async (client) => {
    await client.query('select pg_advisory_xact_lock(hashtext($1))', ['ci-scan-number:' + projectId]);
    // The same thing scanned again (same repository, story and branch / pull request / commit, and the same kind of
    // scan: whole code or changed files vs the same base, with or without history) = the next attempt of that scan,
    // like a test run's attempts. Anything else is a new scan number.
    const sameKind = withOptions ? ` and coalesce(options->>'scope','FULL')=$6 and coalesce(options->>'base','')=$7 and coalesce((options->>'history')::boolean,false)=$8` : '';
    const same = (await client.query(`select scan_number,max(attempt) attempt from ci_scan_runs
        where project_id=$1 and repository_id=$2 and story_id is not distinct from $3 and target_type=$4 and target is not distinct from $5${sameKind}
        group by scan_number order by scan_number desc limit 1`, [projectId, repository.id, storyId || null, targetType, target || null, ...(withOptions ? [opts.scope || 'FULL', opts.base || '', Boolean(opts.history)] : [])])).rows[0];
    const n = same ? same.scan_number : (await client.query('select coalesce(max(scan_number),0)+1 n from ci_scan_runs where project_id=$1', [projectId])).rows[0].n;
    const attempt = same ? Number(same.attempt) + 1 : 1;
    const r = (await client.query(`insert into ci_scan_runs(project_id,repository_id,story_id,scan_number,attempt,repo_full_name,target_type,target,categories,created_by${withOptions ? ',options' : ''})
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10${withOptions ? ',$11::jsonb' : ''}) returning *`, [projectId, repository.id, storyId || null, n, attempt, repository.repo_full_name, targetType, target, jobs.map((j) => j.category), userId, ...(withOptions ? [JSON.stringify(opts)] : [])])).rows[0];
    for (const j of jobs) await client.query('insert into ci_scan_jobs(scan_run_id,category,scanner,status,error) values($1,$2,$3,$4,$5)', [r.id, j.category, j.scanner, j.skip ? 'SKIPPED' : 'QUEUED', j.skip || null]);
    await client.query("insert into project_audit_events(project_id,story_id,actor_id,event_type,metadata) values($1,$2,$3,'CODE_SCAN_STARTED',$4::jsonb)",
      [projectId, storyId || null, userId, JSON.stringify({ scan: n, attempt, repository: repository.repo_full_name, targetType, target })]);
    return r;
  });
  queue.push({ run, repository });
  pump();
  return run;
}

function pump() {
  while (active < CONCURRENCY && queue.length) {
    const item = queue.shift(); active++;
    execute(item).catch(() => {}).finally(() => { active--; pump(); });
  }
}

const setRun = (id, fields) => {
  const keys = Object.keys(fields);
  return db.query('update ci_scan_runs set ' + keys.map((k, i) => k + '=$' + (i + 2)).join(',') + ' where id=$1', [id, ...keys.map((k) => fields[k])]);
};

async function execute({ run, repository }) {
  const id = run.id;
  try {
    await setRun(id, { status: 'PREPARING', started_at: new Date() });
    const { sha, label } = await checkoutSvc.resolveCommit(repository, run.target_type, run.target);
    await setRun(id, { commit_sha: sha });
    const co = await checkoutSvc.checkout(repository, sha, id, { type: run.target_type, target: run.target });
    const dir = runner.workDir(id);
    const opts = run.options || {};
    const extra = {};
    // Only changed files: compare with the base (a pull request's own base when none was chosen), keep only those.
    if (opts.scope === 'CHANGED') {
      const base = opts.base || (run.target_type === 'PULL_REQUEST' ? await checkoutSvc.pullRequestBase(repository, run.target) : null);
      if (!base) throw new Error('Choose the base branch or commit to compare with.');
      const ch = await checkoutSvc.changedFiles(repository, base, sha, { type: run.target_type, target: run.target });
      co.files = await checkoutSvc.keepOnly(id, ch.files);
      extra.changed = { base, files: ch.files.length, truncated: ch.truncated };
    }
    // Git history for the secrets check (only when the Secrets check runs).
    let historyCommits = null;
    const secretsJob = (await db.query("select 1 from ci_scan_jobs where scan_run_id=$1 and category='SECRETS' and status='QUEUED'", [id])).rowCount;
    if (opts.history && secretsJob) historyCommits = (await checkoutSvc.fetchHistory(repository, sha, id, { depth: opts.historyDepth, type: run.target_type, target: run.target })).commits;
    const allowlist = (await db.query("select kind,pattern from ci_secret_allowlist where project_id=$1 order by created_at", [run.project_id]).catch(() => ({ rows: [] }))).rows;
    const languages = await detectLanguages(id, dir);
    await setRun(id, { status: 'RUNNING' });
    const jobs = (await db.query("select * from ci_scan_jobs where scan_run_id=$1 and status='QUEUED' order by category", [id])).rows;
    const all = [], byJob = [];
    let failed = 0;
    for (const job of jobs) {
      const adapter = ADAPTERS[job.category];
      await db.query("update ci_scan_jobs set status='RUNNING',started_at=now(),scanner_version=$2 where id=$1", [job.id, await version(dir, VERSION_CMD[job.category]).catch(() => null)]);
      try {
        const res = await adapter.run(id, dir, { languages, allowlist, history: historyCommits != null, historyCommits });
        if (res.skipped) { await db.query("update ci_scan_jobs set status='SKIPPED',error=$2,completed_at=now() where id=$1", [job.id, res.skipped]); continue; }
        all.push(...res.findings);
        byJob.push({ job, findings: res.findings });
        await db.query("update ci_scan_jobs set status='COMPLETED',findings_count=$2,error=$3,completed_at=now() where id=$1", [job.id, res.findings.length, res.note || null]);
      } catch (err) {
        failed++;
        await db.query("update ci_scan_jobs set status='FAILED',error=$2,completed_at=now() where id=$1", [job.id, String(err.message).slice(0, 500)]);
      }
      // Rule version, read after the check (the library database may have been updated during it).
      const rules = await ruleVersion(job.category, dir).catch(() => null);
      if (rules) await db.query("update ci_scan_jobs set scanner_version=concat_ws(' · ',scanner_version,$2::text) where id=$1", [job.id, rules.slice(0, 200)]);
    }
    await setRun(id, { status: 'NORMALIZING' });
    // Keep ~10 lines of code around each finding (secrets masked) for "Explain with AI", before the code is deleted.
    await captureSnippets(id, dir, all).catch(() => 0);
    // Each check's problems are saved on their own: when one check's problems cannot be saved, only that check is
    // shown as failed (with the reason) and the other checks keep their results (the scan is "Partly completed").
    // A failed check is not counted as run, so its earlier problems are not taken as fixed.
    const summary = { total: 0, raw: 0, newFindings: 0, bySeverity: { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 }, byCategory: {} };
    for (const { job, findings } of byJob) {
      try {
        const s = await persist(run, findings);
        summary.total += s.total; summary.raw += s.raw; summary.newFindings += s.newFindings;
        for (const [k, v] of Object.entries(s.bySeverity)) summary.bySeverity[k] = (summary.bySeverity[k] || 0) + v;
        for (const [k, v] of Object.entries(s.byCategory)) summary.byCategory[k] = (summary.byCategory[k] || 0) + v;
      } catch (saveErr) {
        failed++;
        const why = /_category_check|check constraint/.test(String(saveErr.message))
          ? 'The database is not up to date for this check. Ask the administrator to run the database update (npm run db:migrate), then scan again.'
          : 'Could not be saved: ' + String(saveErr.message).slice(0, 300);
        await db.query("update ci_scan_jobs set status='FAILED',error=$2 where id=$1", [job.id, 'Found ' + findings.length + ' problem(s), but they were not saved. ' + why]);
      }
    }
    summary.commitLabel = label; summary.files = co.files; summary.languages = Object.keys(languages).slice(0, 12);
    if (extra.changed) summary.changed = extra.changed;
    if (historyCommits != null) summary.historyCommits = historyCommits;
    const status = failed && failed === jobs.length ? 'FAILED' : failed ? 'PARTIAL' : 'COMPLETED';
    await setRun(id, { status, summary: JSON.stringify(summary), completed_at: new Date(), error: failed ? failed + ' scanner(s) failed; see the scanners list.' : null });
    // Code problems as tasks (like failed tests): new Critical/High problems get a task for the team; fixes are checked.
    if (status !== 'FAILED') {
      try { await require('./findingTasks').afterScan(id); }
      catch (taskErr) { console.error('[code-intelligence] tasks after scan failed', taskErr.message); }
    }
  } catch (err) {
    await setRun(id, { status: 'FAILED', error: String(err.message).slice(0, 500), completed_at: new Date() }).catch(() => {});
    // Scanners that never started (the scan failed while getting the code) must not stay "Queued" forever.
    await db.query("update ci_scan_jobs set status='SKIPPED',error='Not started: the scan failed before the scanners ran.',completed_at=now() where scan_run_id=$1 and status in ('QUEUED','RUNNING')", [id]).catch(() => {});
  } finally {
    await checkoutSvc.cleanup(id);
  }
}

let confidenceColumn = null;
async function hasConfidenceColumn() {
  if (confidenceColumn === true) return true;
  const r = await db.query("select 1 from information_schema.columns where table_name='ci_findings' and column_name='confidence'").catch(() => ({ rowCount: 0 }));
  confidenceColumn = r.rowCount > 0; // checked again next time while missing (migration may run meanwhile)
  return confidenceColumn;
}

// CI-031: one finding per stable fingerprint per repository; each scan adds an occurrence.
// A finding that was FIXED and comes back is REOPENED. Returns counts for the scan summary.
async function persist(run, findings) {
  const seen = new Map();
  for (const f of findings) {
    const fp = crypto.createHash('sha256').update([f.category, f.scanner, f.key].join('#')).digest('hex');
    if (!seen.has(fp)) seen.set(fp, { ...f, fingerprint: fp });
  }
  const bySeverity = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFO: 0 }, byCategory = {};
  let created = 0;
  // Migration 064 adds "confidence". A server that has not run it yet keeps scanning (without confidence).
  const withConfidence = await hasConfidenceColumn();
  await db.withTransaction(async (client) => {
    for (const f of seen.values()) {
      // Priority starts equal to severity (Info → Low). A priority a person changed (priority_manual) is kept on re-scan.
      const r = await client.query(`insert into ci_findings(project_id,repository_id,fingerprint,category,scanner,rule_id,title,severity,cwe,cve,file_path,line,package_name,installed_version,fixed_version,message,first_seen_scan_id,last_seen_scan_id,priority,code_snippet,snippet_start_line${withConfidence ? ',confidence' : ''})
        values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$17,$18,$19,$20${withConfidence ? ',$21' : ''})
        on conflict(project_id,repository_id,fingerprint) do update set last_seen_scan_id=excluded.last_seen_scan_id,severity=excluded.severity,title=excluded.title,line=excluded.line,
          ${withConfidence ? 'confidence=coalesce(excluded.confidence,ci_findings.confidence),' : ''}
          cwe=coalesce(excluded.cwe,ci_findings.cwe),code_snippet=coalesce(excluded.code_snippet,ci_findings.code_snippet),snippet_start_line=coalesce(excluded.snippet_start_line,ci_findings.snippet_start_line),
          fixed_version=excluded.fixed_version,message=excluded.message,updated_at=now(),status=case when ci_findings.status='FIXED' then 'REOPENED' else ci_findings.status end,
          priority=case when ci_findings.priority_manual then ci_findings.priority else excluded.priority end
        returning id,(xmax=0) as inserted`,
        [run.project_id, run.repository_id, f.fingerprint, f.category, f.scanner, String(f.ruleId || 'rule').slice(0, 200), String(f.title || f.ruleId).slice(0, 300), f.severity,
          f.cwe || null, f.cve || null, f.filePath || null, f.line || null, f.packageName || null, f.installedVersion || null, f.fixedVersion || null, f.message || null, run.id,
          f.severity === 'INFO' ? 'LOW' : f.severity, f.snippet || null, f.snippetStart || null, ...(withConfidence ? [f.confidence || null] : [])]);
      if (r.rows[0].inserted) created++;
      await client.query('insert into ci_finding_occurrences(finding_id,scan_run_id,file_path,line) values($1,$2,$3,$4) on conflict do nothing', [r.rows[0].id, run.id, f.filePath || null, f.line || null]);
      bySeverity[f.severity] = (bySeverity[f.severity] || 0) + 1;
      byCategory[f.category] = (byCategory[f.category] || 0) + 1;
    }
  });
  return { total: seen.size, raw: findings.length, newFindings: created, bySeverity, byCategory };
}

// Which checks can run on this server (shown next to each check in + New scan).
// Only the check (SAST / Secrets / SCA) and "ready / not available" go to the page: never scanner names or
// versions (requirement: no tool names in the UI). Each scanner is asked for its version; no answer = not available.
async function checkStatus() {
  const id = 'checks-' + Date.now().toString(36);
  const dir = runner.workDir(id);
  const CHECK_OF = { SAST: 'CODE_SAST', SECRETS: 'CODE_SECRETS', SCA: 'CODE_SCA', QUALITY: 'CODE_QUALITY', ACCESSIBILITY: 'CODE_ACCESSIBILITY' };
    // AI code review needs no scanner tool: ready when AI is turned on and configured on this server.
  try {
    const checks = [];
    for (const [category, cmd] of Object.entries(VERSION_CMD)) {
      const ok = Boolean(await version(dir, cmd).catch(() => null));
      checks.push({ check: CHECK_OF[category], ok, note: ok ? null : 'Not installed on the scanning server. Ask the administrator.' });
    }
    const sast = checks.find((c) => c.check === 'CODE_SAST');
    if (sast?.ok) {
      const rulesDir = process.env.CI_OPENGREP_RULES || '$HOME/tn-rules';
      const r = await runner.runScript(dir, 'rules', 'echo "folders=$(ls -d "' + rulesDir + '"/*/ 2>/dev/null | wc -l)"', 60000);
      if (!Number((r.stdout.match(/folders=(\d+)/) || [])[1] || 0)) { sast.ok = false; sast.note = 'No code rules installed on the scanning server. Ask the administrator.'; }
    }
    // Code quality also runs the code rules and the duplicate finder, so it can run without the complexity tool.
    const quality = checks.find((c) => c.check === 'CODE_QUALITY');
    if (quality && !quality.ok && sast?.ok) { quality.ok = true; quality.note = 'Complexity checks are not installed on the scanning server; the other quality checks run.'; }
    const sca = checks.find((c) => c.check === 'CODE_SCA');
    if (sca?.ok) {
      const dbDate = await require('./adapters').trivyDbDate(dir);
      if (dbDate && Date.now() - new Date(dbDate + ' UTC').getTime() > 7 * 24 * 3600 * 1000) sca.note = 'Library database is from ' + dbDate + '; it is updated during the scan when possible.';
    }
    const aiOn = require('./aiReview').ENABLED() && require('../qwenClient').isConfigured();
    checks.push({ check: 'CODE_AI_REVIEW', ok: aiOn, note: aiOn ? 'Sends the most security-relevant source files (secrets masked) to the AI service configured on this server.' : 'AI is not turned on or not configured on this server.' });
    return checks;
  } finally { runner.removeWorkDir(id); }
}

module.exports = { ENABLED, createRun, recoverInterrupted, plan, cleanOptions, checkStatus };
