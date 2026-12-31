'use strict';
// M9 (requirement sections 5 + 7): the project security report, and AI help that only SUGGESTS (requirement 5: the tests decide).
// - report(projectId): latest result of every security test case, by group and OWASP, open problems, passive findings,
//   security tasks, and what TestNexus does not cover (requirement: be honest about limits).
// - aiSummary(projectId): a short plain-language summary of the report and what to fix first (counts + titles only).
// - suggestForStory(projectId, story): which library tests fit a story, the role, the addresses already known in the
//   project, and a draft business rule. Only the minimum redacted context is sent; answers are checked against the
//   library and the rule grammar, and cached so the same question does not cost the AI twice.
const crypto = require('crypto');
const db = require('../db');
const sec = require('./securityTests');

const clean = (v, n = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const GROUPS = [['Login & session', /^(AUTH|SESS|TLS)-/], ['Access control', /^(AUTHZ|METHOD|MASS)-/], ['API', /^(API|RATE|TOKEN|VALID|PAGE|PARAM|SCHEMA)-/], ['Business logic', /^(BIZ-|RULE)/], ['Injection & input', /^(XSS|SQLI|REDIR|PATH|CSRF|UPLOAD|CMDI|SSTI|NOSQL|SSRF|XXE|CORS)-/]];
const groupOf = (key) => (GROUPS.find(([, re]) => re.test(String(key || ''))) || ['Other'])[0];
// Honest list of what the security testing does not cover (requirement: "documented limitations").
const NOT_COVERED = ['LDAP injection', 'Blind SSRF (needs an outside callback server)', 'SQL injection through POST form fields', 'Waiting out a real session idle timeout', 'Reusing an expired approval (needs a real expired approval)', 'Race conditions (many requests at the same moment)', 'Checking the database directly (results are checked through the API)'];
const mask = (v) => { try { return require('./codeIntelligence/adapters').maskSecrets(String(v || '')); } catch { return String(v || ''); } };

// Requirement 7 (project reporting): regression status and repeated findings (from the history of every security result),
// code scan findings by repository and the scan coverage (which scan checks ran, failed or are not available).
async function regressionAndCode(projectId) {
  // Every security result of the project in time order: per test + address, the list of verdicts.
  const all = (await db.query(`select x.evidence_json->'securityScenario'->>'id' scenario_id, x.evidence_json->'securityResults' results, x.external_case_id,
      coalesce(rr.project_run_number, (select min(r2.project_run_number) from test_runs r2 where r2.session_id = rr.session_id and r2.project_id = rr.project_id), rr.run_number)::text || case when rr.project_run_number is null and rr.run_number > 1 then ' · attempt ' || rr.run_number else '' end run_number, rr.id run_id, rr.completed_at
    from test_results x join test_runs rr on rr.id = x.run_id
    where rr.project_id = $1 and x.evidence_json ? 'securityScenario' and rr.completed_at is not null order by rr.completed_at`, [projectId])).rows;
  const hist = new Map();
  for (const r of all) for (const v of Array.isArray(r.results) ? r.results : []) {
    if (!['VULNERABLE', 'SECURE'].includes(v.verdict)) continue;
    const key = r.scenario_id + '|' + clean(v.target, 200);
    const h = hist.get(key) || { scenario: r.scenario_id, target: clean(v.target, 200), steps: [] };
    h.steps.push({ verdict: v.verdict, runNumber: r.run_number, runId: r.run_id, at: r.completed_at, caseId: r.external_case_id });
    hist.set(key, h);
  }
  const regression = [];
  for (const h of hist.values()) {
    if (!h.steps.some((s) => s.verdict === 'VULNERABLE')) continue; // never a problem: not part of regression
    const last = h.steps[h.steps.length - 1], firstBad = h.steps.findIndex((s) => s.verdict === 'VULNERABLE');
    const fixedBefore = h.steps.some((s, i) => i > firstBad && s.verdict === 'SECURE');
    const status = last.verdict === 'SECURE' ? 'FIXED' : fixedBefore ? 'CAME_BACK' : 'OPEN';
    const firstFixed = h.steps.find((s, i) => i > firstBad && s.verdict === 'SECURE');
    regression.push({ scenario: h.scenario, target: h.target, status, runs: h.steps.length, foundRun: h.steps[firstBad].runNumber, foundAt: h.steps[firstBad].at,
      fixedRun: firstFixed ? firstFixed.runNumber : null, lastRun: last.runNumber, lastRunId: last.runId, lastAt: last.at });
  }
  const order = { CAME_BACK: 0, OPEN: 1, FIXED: 2 };
  regression.sort((a, b) => order[a.status] - order[b.status] || new Date(b.lastAt) - new Date(a.lastAt));
  // Code scans (security checks only; Accessibility code problems are in the Accessibility report): open findings per repository (name from its latest scan), by severity and category; latest scan coverage.
  const repos = (await db.query(`select f.repository_id, coalesce((select s.repo_full_name from ci_scan_runs s where s.repository_id = f.repository_id order by s.created_at desc limit 1), 'Repository') repo,
      count(*) filter (where f.status in ('OPEN','CONFIRMED','REOPENED'))::int open,
      count(*) filter (where f.status in ('OPEN','CONFIRMED','REOPENED') and upper(f.severity) = 'CRITICAL')::int critical,
      count(*) filter (where f.status in ('OPEN','CONFIRMED','REOPENED') and upper(f.severity) = 'HIGH')::int high,
      count(*) filter (where f.status in ('OPEN','CONFIRMED','REOPENED') and upper(f.severity) = 'MEDIUM')::int medium,
      count(*) filter (where f.status in ('OPEN','CONFIRMED','REOPENED') and upper(f.severity) in ('LOW','INFO'))::int low,
      count(*) filter (where f.status = 'FIXED')::int fixed, count(*) filter (where f.status = 'REOPENED')::int reopened,
      count(*) filter (where f.status = 'FALSE_POSITIVE')::int false_positive
    from ci_findings f where f.project_id = $1 and f.category <> 'ACCESSIBILITY' group by 1 order by open desc`, [projectId]).catch(() => ({ rows: [] }))).rows;
  const byCategory = (await db.query(`select category, count(*)::int open from ci_findings where project_id = $1 and category <> 'ACCESSIBILITY' and status in ('OPEN','CONFIRMED','REOPENED') group by 1 order by 2 desc`, [projectId]).catch(() => ({ rows: [] }))).rows;
  const coverage = (await db.query(`select distinct on (s.repository_id, j.category) s.repo_full_name repo, s.scan_number, s.completed_at, j.category, j.status, j.findings_count, left(coalesce(j.error,''), 160) error
    from ci_scan_runs s join ci_scan_jobs j on j.scan_run_id = s.id where s.project_id = $1 and j.category <> 'ACCESSIBILITY' order by s.repository_id, j.category, s.created_at desc`, [projectId]).catch(() => ({ rows: [] }))).rows;
  // Security checks only (no Code quality, no Accessibility): open findings by type and severity, for the Summary and Statistics.
  const security = (await db.query(`select category, case when upper(coalesce(severity,'')) in ('CRITICAL','HIGH','MEDIUM') then upper(severity) else 'LOW' end severity, count(*)::int n
    from ci_findings where project_id = $1 and category not in ('ACCESSIBILITY','QUALITY') and status in ('OPEN','CONFIRMED','REOPENED') group by 1, 2`, [projectId]).catch(() => ({ rows: [] }))).rows;
  // The open security code findings themselves, for the Findings summary and details (no code snippet: it may hold a secret).
  const list = (await db.query(`select f.category, f.rule_id, f.title, case when upper(f.severity) in ('CRITICAL','HIGH','MEDIUM') then upper(f.severity) else 'LOW' end severity,
      f.cwe, f.cve, f.file_path, f.line, f.package_name, f.installed_version, f.fixed_version, left(coalesce(f.message,''), 300) message,
      coalesce(s.repo_full_name, 'Repository') repo, s.scan_number, coalesce(s.completed_at, f.updated_at) at
    from ci_findings f left join ci_scan_runs s on s.id = f.last_seen_scan_id
    where f.project_id = $1 and f.category not in ('ACCESSIBILITY','QUALITY') and f.status in ('OPEN','CONFIRMED','REOPENED')
    order by array_position(array['CRITICAL','HIGH','MEDIUM','LOW'], upper(f.severity)) nulls last, f.title, f.file_path, f.line limit 500`, [projectId]).catch(() => ({ rows: [] }))).rows;
  return { regression: regression.slice(0, 200), codeScans: { repos, byCategory, coverage, security, list } };
}

async function report(projectId) {
  // Latest attempt of every security test case of the project (one row per session + case).
  const rows = (await db.query(`select distinct on (rr.session_id, x.external_case_id) x.external_case_id, x.title, x.passed, x.error_message,
      x.evidence_json->'securityScenario'->>'id' scenario_id, (x.evidence_json->>'securitySetup')='true' setup,
      x.evidence_json->'securityResults' results, x.evidence_json->>'securityEnvironment' environment, rr.id run_id, coalesce(rr.project_run_number, (select min(r2.project_run_number) from test_runs r2 where r2.session_id = rr.session_id and r2.project_id = rr.project_id), rr.run_number)::text || case when rr.project_run_number is null and rr.run_number > 1 then ' · attempt ' || rr.run_number else '' end run_number, rr.completed_at, rr.session_id
    from test_results x join test_runs rr on rr.id = x.run_id
    where rr.project_id = $1 and x.evidence_json ? 'securityScenario'
    order by rr.session_id, x.external_case_id, rr.completed_at desc nulls last`, [projectId])).rows;
  const lib = new Map((await sec.listScenarios(projectId)).map((s) => [s.id, s]));
  const tests = { total: rows.length, passed: 0, failed: 0, setup: 0 };
  const byGroup = new Map(), byOwasp = new Map(), problems = [];
  for (const r of rows) {
    const s = lib.get(r.scenario_id) || {}, key = s.base_check || r.scenario_id || '', g = groupOf(key === 'RULE' ? 'RULE' : r.scenario_id || key);
    const proven = (Array.isArray(r.results) ? r.results : []).some((x) => x.verdict === 'VULNERABLE');
    const state = r.passed ? 'passed' : r.setup || !proven ? 'setup' : 'failed'; // no proof = could not test (older runs have no setup mark)
    tests[state]++;
    const gg = byGroup.get(g) || { group: g, total: 0, passed: 0, failed: 0, setup: 0 }; gg.total++; gg[state]++; byGroup.set(g, gg);
    if (state === 'failed') {
      const ow = clean(s.owasp || 'Not mapped', 80), o = byOwasp.get(ow) || { owasp: ow, failed: 0, scenarios: new Set() }; o.failed++; o.scenarios.add(r.scenario_id); byOwasp.set(ow, o);
      for (const v of (Array.isArray(r.results) ? r.results : []).filter((x) => x.verdict === 'VULNERABLE').slice(0, 10)) {
        problems.push({ severity: String(v.severity || 'HIGH').toUpperCase(), environment: r.environment || null, caseId: r.external_case_id, scenario: r.scenario_id, title: s.title || clean(r.title, 150), group: g, owasp: s.owasp || null, cwe: String(s.cwe || '').split(':')[0] || null,
          target: clean(v.target, 200), message: clean(mask(v.message), 300), fix: clean(s.remediation, 400), runNumber: r.run_number, runId: r.run_id, at: r.completed_at });
      }
    }
  }
  let passive = { open: 0, fixed: 0, accepted: 0, rejected: 0 };
  const passiveOpen = [];
  // Passive type for the report: data sent in requests, cookies, cross-origin, or security headers.
  const REQ = new Set(['PASSWORD_HEADER', 'BASIC_AUTH', 'KEY_HEADER', 'URL_PARAM', 'NO_HTTPS']);
  // Browser background services (old runs, before the passive check ignored them): not the website, not a finding.
  const BROWSER_HOST = /(^|.)((content-autofill|optimizationguide-pa|update|safebrowsing|clientservices|chromesyncpasswords-pa|passwordsleakcheck-pa|android|accounts).googleapis.com|clientsd*.google.com|gvtd.com|edge.microsoft.com|msedge.net)$/i;
  const hostOf = (t) => { try { return new URL(t).hostname; } catch { return ''; } };
  const typeOf = (f) => (REQ.has(f.kind) ? 'Data sent in requests' : /^COOKIE_/.test(f.kind) ? 'Cookies' : /CORS/.test(f.kind) ? 'Cross-origin (CORS)' : 'Security headers');
  try {
    for (const f of await sec.findings(projectId)) {
      if (BROWSER_HOST.test(hostOf(f.target))) continue;
      if (f.status !== 'FIXED' && f.decision !== 'REJECT') passiveOpen.push({ kind: f.kind, name: f.name, method: f.method, target: clean(f.target, 200), environment: f.environment || null, caseId: f.caseId || null, request: REQ.has(f.kind), severity: String(f.severity || 'MEDIUM').toUpperCase(), status: f.status, decision: f.decision || null, type: typeOf(f), lastSeenAt: (f.history || []).slice(-1)[0]?.at || f.firstFoundAt || null, runNumber: (f.history || []).slice(-1)[0]?.runNumber || null, runId: (f.history || []).slice(-1)[0]?.runId || null });
      if (f.decision === 'REJECT') passive.rejected++; else if (f.decision === 'ACCEPT') passive.accepted++;
      if (f.status === 'FIXED') passive.fixed++; else if (f.decision !== 'REJECT') passive.open++;
    }
  } catch { passive = null; }
  const tasks = (await db.query(`select case when coalesce(metadata->>'setupNeeded','')='true' then 'SETUP' else 'BUG' end kind, status, count(*)::int n
    from work_items where project_id = $1 and deleted_at is null and (upper(coalesce(external_case_id,'')) like 'TC-S%' or origin = 'SECURITY_FINDING')
    group by 1, 2`, [projectId])).rows;
  const t = { open: 0, readyForRetest: 0, done: 0, setupOpen: 0 };
  for (const x of tasks) {
    if (x.kind === 'SETUP') { if (!['COMPLETED', 'CANCELLED'].includes(x.status)) t.setupOpen += x.n; continue; }
    if (x.status === 'READY_FOR_RETEST') t.readyForRetest += x.n; else if (['COMPLETED'].includes(x.status)) t.done += x.n; else if (x.status !== 'CANCELLED') t.open += x.n;
  }
  // Trend: every security test result per run day (last 14 days with runs): passed / proven problem / could not test.
  const trend = (await db.query("select to_char(date_trunc('day', rr.completed_at), 'YYYY-MM-DD') as run_day, count(*) filter (where x.passed)::int passed, count(*) filter (where not x.passed and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(x.evidence_json->'securityResults')='array' then x.evidence_json->'securityResults' else '[]'::jsonb end) e where e->>'verdict'='VULNERABLE'))::int failed, count(*)::int total from test_results x join test_runs rr on rr.id = x.run_id where rr.project_id = $1 and x.evidence_json ? 'securityScenario' and rr.completed_at is not null group by 1 order by 1 desc limit 14", [projectId])).rows.reverse().map((d) => ({ day: d.run_day, passed: d.passed, failed: d.failed, setup: d.total - d.passed - d.failed }));
  const lastRun = rows.reduce((m, r) => (!m || (r.completed_at && r.completed_at > m) ? r.completed_at : m), null);
  const extra = await regressionAndCode(projectId);
  return { ...extra, generatedAt: new Date().toISOString(), lastRunAt: lastRun, tests, byGroup: [...byGroup.values()].sort((a, b) => GROUPS.findIndex((g) => g[0] === a.group) - GROUPS.findIndex((g) => g[0] === b.group)),
    byOwasp: [...byOwasp.values()].map((o) => ({ owasp: o.owasp, failed: o.failed, scenarios: [...o.scenarios] })).sort((a, b) => b.failed - a.failed),
    passiveOpen: passiveOpen.sort((a, b) => ["CRITICAL", "HIGH", "MEDIUM", "LOW"].indexOf(a.severity) - ["CRITICAL", "HIGH", "MEDIUM", "LOW"].indexOf(b.severity)), trend, problems: [...new Map(problems.sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0)).map((p) => [p.scenario + '|' + p.target, p])).values()].slice(0, 100), passive, tasks: t, notCovered: NOT_COVERED, library: lib.size };
}

// Small cache: the same question (same facts) is answered once per hour (requirement 5: reduce tokens and GPU load).
const CACHE = new Map();
async function cachedAi(kind, system, payload) {
  const key = kind + ':' + crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.at < 3600 * 1000) return { ...hit.value, cached: true };
  const qwen = require('./qwenClient');
  if (!qwen.isConfigured()) throw Object.assign(new Error('AI is not set up on this server (the AI provider key is missing).'), { statusCode: 503 });
  const value = await qwen.callQwen(system, payload, { modelTier: 'fast' });
  CACHE.set(key, { at: Date.now(), value });
  if (CACHE.size > 200) CACHE.delete(CACHE.keys().next().value);
  return value;
}

async function aiSummary(projectId) {
  const r = await report(projectId);
  if (!r.tests.total) return { summary: 'No security test has run in this project yet. Add security tests to a story, run them, then ask again.', actions: [], cached: false };
  // Counts and titles only: no addresses, no messages with data, no credentials.
  const payload = { tests: r.tests, groups: r.byGroup, owasp: r.byOwasp.map((o) => ({ owasp: o.owasp, failed: o.failed })),
    problems: [...new Map(r.problems.map((p) => [p.scenario, { test: p.title, group: p.group, owasp: p.owasp, cwe: p.cwe }])).values()].slice(0, 15),
    passiveFindings: r.passive, tasks: r.tasks, notCovered: r.notCovered };
  const SYSTEM = 'You write a short security summary of a web application test report for a project manager. Use ONLY the facts given. '
    + 'Never invent findings, numbers or addresses. Plain simple English. Return JSON: {"summary": "3 to 5 short sentences", '
    + '"actions": ["up to 4 short actions in order of priority, each naming the test or group it is about"]}. '
    + 'If tests need setup, say the setup must be fixed so they can test. Mention that the test results decide, not this summary.';
  const out = await cachedAi('summary', SYSTEM, payload);
  return { summary: clean(out.summary, 1200), actions: (Array.isArray(out.actions) ? out.actions : []).map((a) => clean(a, 250)).filter(Boolean).slice(0, 4), cached: Boolean(out.cached) };
}

async function suggestForStory(projectId, { title, description, environmentId }) {
  const story = clean(mask(title), 200), goal = clean(mask(description), 1500);
  if (story.length < 3 && goal.length < 10) throw Object.assign(new Error('Write the story title and what must stay secure first, so the AI knows what the story is about.'), { statusCode: 400 });
  const lib = await sec.listScenarios(projectId);
  const env = (await db.query(`select test_users from project_environments where project_id=$1 ${environmentId ? 'and id=$2' : ''} order by is_default desc nulls last limit 1`, environmentId ? [projectId, environmentId] : [projectId]).catch(() => ({ rows: [] }))).rows[0];
  const roles = [...new Set((Array.isArray(env?.test_users) ? env.test_users : []).map((u) => clean(u.role, 60)).filter(Boolean))];
  // Addresses already known in this project (other security stories): the AI may only reuse these, never invent new ones.
  const known = [...new Set((await db.query("select unnest(security_targets) t from project_stories where project_id=$1 and security_targets is not null limit 300", [projectId]).catch(() => ({ rows: [] }))).rows
    .map((x) => String(x.t || '').trim()).filter((x) => /^(\/|GET |POST |PUT |PATCH |DELETE |\[)/i.test(x)).map((x) => clean(x, 200)))].slice(0, 60);
  const payload = { story, mustStaySecure: goal, roles, knownAddresses: known,
    library: lib.map((s) => ({ id: s.id, title: clean(s.title, 120), group: groupOf(s.base_check === 'RULE' ? 'RULE' : s.id), changesData: s.safety === 'ACTIVE_CHANGES_DATA', needsRole: /^AUTHZ-|^BIZ-|^(MASS-001|SESS-001|TOKEN-001|SESS-002|SESS-003)$/.test(s.id), ruleNames: s.base_check === 'RULE' ? (s.default_targets || []).map((l) => (String(l).match(/\[([^\]]{1,60})\]\s*$/) || [])[1]).filter(Boolean) : undefined })) };
  const SYSTEM = 'You help a QA engineer choose security tests for one user story of a web application. Use ONLY the library ids given. '
    + 'Pick 1 to 8 tests that really fit the story (fewer is better), each with a one-sentence reason. Choose a role from "roles" if a chosen test needs one. '
    + 'For addresses, use ONLY entries from knownAddresses that fit; never invent addresses. '
    + 'If the story describes a business rule (approvals, prices, limits, ownership, workflow steps) that the library does not cover, draft ONE business rule with steps using names in [brackets] instead of addresses. '
    + 'Step grammar, one per line: "create: [name]", "must be refused: [name]", "must work: [name]", "must show <field>=<value>: [name]", "must not change: [name]", optionally starting with "as <Role>: ". '
    + 'Return JSON: {"tests":[{"id":"...","reason":"..."}],"role":"" ,"addresses":["..."],"rule":null or {"title":"...","role":"...","steps":["..."],"why":"..."},"note":"one short sentence"}.';
  const out = await cachedAi('suggest', SYSTEM, payload);
  // Check every answer: only real library ids, known roles, known addresses, and rule steps that TestNexus can run.
  const ids = new Set(lib.map((s) => s.id));
  const tests = (Array.isArray(out.tests) ? out.tests : []).filter((x) => x && ids.has(String(x.id))).map((x) => ({ id: String(x.id), reason: clean(x.reason, 250), title: lib.find((s) => s.id === String(x.id))?.title || '' })).slice(0, 8);
  const role = roles.find((r) => r.toLowerCase() === clean(out.role, 60).toLowerCase()) || '';
  const addresses = (Array.isArray(out.addresses) ? out.addresses : []).map((a) => clean(a, 200)).filter((a) => known.includes(a)).slice(0, 20);
  let rule = null;
  if (out.rule && Array.isArray(out.rule.steps)) {
    const steps = out.rule.steps.map((x) => clean(x, 300)).filter(Boolean).slice(0, 12);
    const ok = steps.length && steps.every((x) => sec.RULE_NAMED.test(x)) && steps.some((x) => /must\s/i.test(x));
    if (ok) rule = { title: clean(out.rule.title, 150), role: roles.find((r) => r.toLowerCase() === clean(out.rule.role, 60).toLowerCase()) || role || '', steps, why: clean(out.rule.why, 300), names: sec.namesOfRule(steps) };
  }
  return { tests, role, addresses, rule, note: clean(out.note, 300), cached: Boolean(out.cached), roles, knownAddresses: known.length };
}

// Explain with AI (requirement 5: failure analysis + remediation), only when someone asks. The answer is saved on the test result,
// so the same failure never asks the AI twice. Sent: the test, its CWE / OWASP, the standard fix and the proof (masked).
async function explainFailure(projectId, runId, caseId) {
  const r = (await db.query('select x.id, x.passed, x.evidence_json from test_results x join test_runs rr on rr.id = x.run_id where rr.project_id = $1 and x.run_id = $2 and upper(x.external_case_id) = upper($3) limit 1', [projectId, runId, caseId])).rows[0];
  if (!r) throw Object.assign(new Error('Test result not found.'), { statusCode: 404 });
  const ev = r.evidence_json || {};
  if (ev.aiExplanation) return { ...ev.aiExplanation, saved: true };
  const bad = (Array.isArray(ev.securityResults) ? ev.securityResults : []).filter((v) => v.verdict === 'VULNERABLE').slice(0, 8);
  if (r.passed || !bad.length) throw Object.assign(new Error('Only a security test that found a problem can be explained.'), { statusCode: 400 });
  const s = (await sec.listScenarios(projectId)).find((x) => x.id === ev.securityScenario?.id) || {};
  const payload = { test: clean(s.title, 150), cwe: clean(s.cwe, 120), owasp: clean(s.owasp, 80), standardFix: clean(s.remediation, 600),
    proof: bad.map((v) => ({ where: clean(mask(v.target), 200), seen: clean(mask(v.message), 300) })) };
  const SYSTEM = 'You explain one failed web security test to a developer, in simple English. Use ONLY the facts given; do not invent code, files or addresses. '
    + 'Return JSON: {"cause":"2 short sentences: what is wrong on the server","risk":"1 sentence: what an attacker could do","fix":["3 to 5 short concrete fix steps"],"retest":"1 sentence: how to check the fix (re-run the test)"}.';
  const out = await cachedAi('explain', SYSTEM, payload);
  const value = { cause: clean(out.cause, 500), risk: clean(out.risk, 300), fix: (Array.isArray(out.fix) ? out.fix : []).map((x) => clean(x, 250)).filter(Boolean).slice(0, 5), retest: clean(out.retest, 250), at: new Date().toISOString() };
  await db.query("update test_results set evidence_json = coalesce(evidence_json,'{}'::jsonb) || jsonb_build_object('aiExplanation', $2::jsonb) where id = $1", [r.id, JSON.stringify(value)]);
  return { ...value, saved: false };
}

module.exports = { report, aiSummary, suggestForStory, explainFailure, NOT_COVERED, cachedAi };
