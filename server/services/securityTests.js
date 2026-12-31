'use strict';
// Active security tests (requirement section 3) — scenarios from the library (section 4), run only through the security
// execution controls (section 6: Active mode with recorded permission, approved addresses, limits, emergency stop).
// First scenario: AUTH-001 "Protected pages are refused without login" (requirement 3.2), read-only.
// Results are evidence-based (requirement 3.4: an HTTP 200 alone is not proof): a page counts as vulnerable only when it is
// listed as needing a login AND its real content comes back (not a refusal, a redirect or a login form).
const db = require('../db');
const policy = require('./securityPolicy');

const clean = (v, n = 300) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const titleOf = (html) => clean((String(html).match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || '', 150);
const hasLoginForm = (html) => /<input[^>]+type\s*=\s*["']?password/i.test(html);

// The newest enabled version of a scenario in this project's library (TestNexus scenarios + the project's own).
async function scenario(projectId, id) {
  const r = await db.query('select * from security_scenarios where id=$1 and enabled and (project_id is null or project_id=$2) order by (project_id is null), version desc limit 1', [id, projectId]);
  return r.rows[0] || null;
}
async function listScenarios(projectId, userId = null) {
  return (await db.query(`select distinct on (s.id) s.id,s.version,s.title,s.category,s.application_types,s.owasp,s.cwe,s.safety,s.preconditions,s.identities,s.test_data,s.steps,s.expected,s.assertions,
      s.evidence,s.cleanup,s.refs,s.remediation,s.base_check,s.default_targets,s.notes,(s.project_id is not null or s.created_by is not null) custom,s.rule_role,case when s.project_id is null then 'ALL' else 'PROJECT' end scope,(s.created_by is not null and s.created_by::text=$2) mine,s.created_at,u.display_name created_by_name
    from security_scenarios s left join users u on u.id=s.created_by where s.enabled and (s.project_id is null or s.project_id=$1) order by s.id,s.version desc`, [projectId, userId ? String(userId) : null])).rows;
}
// ---- Custom scenarios (requirement section 4): always based on a built-in check, so they run for real ----
const BUILT_IN = ['AUTH-001', 'AUTH-002', 'TLS-001'];
const cleanTargets = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\n,]+/)).map((x) => String(x).trim()).filter(Boolean))].slice(0, 50).map((x) => x.slice(0, 300));
async function saveCustom({ projectId, userId, id = null, title, baseCheck, targets, notes }) {
  const name = clean(title, 150);
  if (name.length < 3) throw Object.assign(new Error('Give the scenario a name (at least 3 characters).'), { statusCode: 400 });
  const base = BUILT_IN.includes(String(baseCheck)) ? await scenario(projectId, String(baseCheck)) : null;
  if (!base || base.project_id) throw Object.assign(new Error('Choose which TestNexus check the scenario is based on.'), { statusCode: 400 });
  return db.withTransaction(async (client) => {
    await client.query('select pg_advisory_xact_lock(hashtext($1))', ['security-scenario:' + projectId]);
    let sid = id, version = 1;
    if (sid) {
      const prev = (await client.query('select max(version) v from security_scenarios where id=$1 and project_id=$2 and enabled', [sid, projectId])).rows[0];
      if (!prev?.v) throw Object.assign(new Error('Custom scenario not found.'), { statusCode: 404 });
      version = prev.v + 1; // editing keeps the old version for the runs that used it
    } else {
      const n = (await client.query("select count(distinct id)::int n from security_scenarios where project_id=$1", [projectId])).rows[0].n + 1;
      sid = 'CUS-' + String(n).padStart(3, '0');
    }
    const row = (await client.query(`insert into security_scenarios(id,version,project_id,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation,base_check,default_targets,notes,created_by)
      select $1,$2,$3,$4,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation,id,$5::text[],$6,$7
      from security_scenarios where id=$8 and project_id is null order by version desc limit 1 returning id,version`,
      [sid, version, projectId, name, cleanTargets(targets), clean(notes, 1000) || null, userId, base.id])).rows[0];
    await client.query("insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,$3,$4::jsonb)", [projectId, userId, id ? 'SECURITY_SCENARIO_CHANGED' : 'SECURITY_SCENARIO_ADDED', JSON.stringify({ scenario: row.id, version: row.version, basedOn: base.id, title: name })]);
    return row;
  });
}
async function removeCustom({ projectId, userId, id }) {
  const r = await db.query('update security_scenarios set enabled=false where id=$1 and project_id=$2 and enabled returning id', [id, projectId]);
  if (!r.rowCount) throw Object.assign(new Error('Custom scenario not found.'), { statusCode: 404 });
  await db.query("insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,'SECURITY_SCENARIO_REMOVED',$3::jsonb)", [projectId, userId, JSON.stringify({ scenario: id })]);
}

// ---- Custom business rules (requirement 3.9 + 4): the team writes the client's own rule as steps with an expected result. ----
// Line: [as <Role>:] [create: | cleanup: | must be refused: | must work: | must not change: | must show <field>=<value>:] METHOD /path {json}
const RULE_LINE = /^((?:as\s+[^:]+?\s*:\s*)?(?:(?:create|cleanup|must be refused|must work|must not change|must show\s+[^:=]+?\s*=\s*[^:]*?)\s*:\s*)?)(GET|POST|PUT|PATCH|DELETE)\s+(\S+)\s*(.*)$/i;
// A generic rule writes a NAME instead of the address: "must be refused: [approve request]". Each story that uses the
// rule gives its own website's request for the name: "[approve request] = POST /api/expenses/{id}/approve".
const RULE_NAMED = /^((?:as\s+[^:]+?\s*:\s*)?(?:(?:create|cleanup|must be refused|must work|must not change|must show\s+[^:=]+?\s*=\s*[^:]*?)\s*:\s*)?)\[([^\]]{1,60})\]\s*$/i;
const NAME_VALUE = /^\[([^\]]{1,60})\]\s*=\s*(.+)$/;
const namesOfRule = (lines) => [...new Set((lines || []).map((x) => (String(x).trim().match(RULE_NAMED) || [])[2]).filter(Boolean).map((n) => n.trim()))];
// Story lines "[name] = request" → the rule's steps with the website's own requests; names the story does not give are returned.
function fillRule(lines, storyLines) {
  const map = {};
  for (const x of storyLines || []) { const m = String(x).trim().match(NAME_VALUE); if (m) map[m[1].trim().toLowerCase()] = m[2].trim(); }
  const missing = [];
  const out = (lines || []).map((x) => { const m = String(x).trim().match(RULE_NAMED); if (!m) return x; const v = map[m[2].trim().toLowerCase()]; if (!v) { missing.push('[' + m[2].trim() + ']'); return x; } return m[1] + v; });
  return { lines: out, missing: [...new Set(missing)] };
}
function ruleProblems(lines) {
  const bad = [];
  let checks = 0;
  for (const x of lines) {
    const n = String(x).trim().match(RULE_NAMED);
    if (n) { if (/must\s/i.test(n[1])) checks++; continue; }
    const m = String(x).trim().match(RULE_LINE);
    if (!m) { bad.push('"' + clean(x, 60) + '" is not a step (write: METHOD /path {json}, or a [name])'); continue; }
    if (m[4]) { try { JSON.parse(m[4]); } catch { bad.push('the body of "' + clean(x, 60) + '" is not valid JSON'); } }
    if (/must\s/i.test(m[1])) checks++;
  }
  if (!checks) bad.push('add at least one step with an expected result, e.g. must be refused: POST /api/leave/{id}/approve');
  return bad;
}
const rolesOfRule = (lines) => [...new Set(lines.map((x) => (String(x).trim().match(/^as\s+([^:]+?)\s*:/i) || [])[1]).filter(Boolean).map((r) => r.trim()))];
async function saveRule({ projectId, userId, id = null, title, scope, role, steps, notes }) {
  const name = clean(title, 150), who = clean(role, 60);
  const lines = (Array.isArray(steps) ? steps : String(steps || '').split(/\r?\n/)).map((x) => String(x).trim()).filter(Boolean).slice(0, 40).map((x) => x.slice(0, 500));
  if (name.length < 3) throw Object.assign(new Error('Give the rule a name (at least 3 characters).'), { statusCode: 400 });
  if (!who) throw Object.assign(new Error('Choose the role to log in as (as in Environments → test users).'), { statusCode: 400 });
  if (!lines.length) throw Object.assign(new Error('Write the steps of the rule, one per line.'), { statusCode: 400 });
  const bad = ruleProblems(lines);
  if (String(scope).toUpperCase() === 'ALL' && !id && lines.some((x) => !RULE_NAMED.test(String(x).trim()))) bad.unshift('a rule for all projects uses names in [brackets] instead of addresses (each project gives its own address), e.g. must be refused: [approve request]');
  if (bad.length) throw Object.assign(new Error('Check the steps: ' + bad.slice(0, 3).join('; ') + '.'), { statusCode: 400 });
  return db.withTransaction(async (client) => {
    await client.query('select pg_advisory_xact_lock(hashtext($1))', ['security-rule']);
    let sid = id, version = 1, owner = String(scope).toUpperCase() === 'ALL' ? null : projectId;
    if (sid) {
      const prev = (await client.query("select max(version) v, max(project_id::text) p, bool_and(created_by=$3) mine from security_scenarios where id=$1 and base_check='RULE' and enabled and (project_id is null or project_id=$2)", [sid, projectId, userId])).rows[0];
      if (!prev?.v) throw Object.assign(new Error('Business rule not found.'), { statusCode: 404 });
      if (!prev.p && !prev.mine) throw Object.assign(new Error('Only the person who created an all-projects rule can change it.'), { statusCode: 403 });
      owner = scope ? (String(scope).toUpperCase() === 'ALL' ? null : projectId) : prev.p || null; // the scope may change
      if (!owner && lines.some((x) => !RULE_NAMED.test(String(x).trim()))) throw Object.assign(new Error('Check the steps: a rule for all projects uses names in [brackets] instead of addresses, e.g. must be refused: [approve request].'), { statusCode: 400 });
      if ((owner || null) !== (prev.p || null)) await client.query("update security_scenarios set enabled=false where id=$1 and base_check='RULE' and enabled and (project_id is null or project_id=$2)", [sid, projectId]);
      version = prev.v + 1;
    } else {
      const n = (await client.query("select coalesce(max(substring(id from 6)::int),0)+1 n from security_scenarios where id ~ '^RULE-[0-9]+$'")).rows[0].n;
      sid = 'RULE-' + String(n).padStart(3, '0');
    }
    const row = (await client.query(`insert into security_scenarios(id,version,project_id,title,category,application_types,owasp,cwe,safety,preconditions,identities,test_data,steps,expected,assertions,evidence,cleanup,refs,remediation,base_check,default_targets,notes,created_by,rule_role)
      values($1,$2,$3,$4,'BUSINESS_LOGIC_ABUSE',array['WEB','API']::text[],'A04 Insecure Design','CWE-840: Business Logic Errors','ACTIVE_CHANGES_DATA',
        $5::jsonb,$6::jsonb,'["The records named in the steps"]'::jsonb,$7::jsonb,'Every "must" step behaves as written: refused, works, shows the value, or changes nothing.',
        '["Fail: a must step behaves differently (the rule can be broken)","Pass: every must step behaves as written","Inconclusive: a setup step did not work"]'::jsonb,
        '["Each step, the user, HTTP status, the value seen"]'::jsonb,'Records made by create: steps stay unless a cleanup: line deletes them.',
        '["OWASP WSTG-BUSL Business Logic Testing","OWASP Top 10 A04","CWE-840"]'::jsonb,'Enforce this business rule on the server for every request, whatever the browser sends.','RULE',$8::text[],$9,$10,$11)
      returning id,version`,
      [sid, version, owner, name, JSON.stringify(['The environment is set to Active and allows tests that change or delete data', 'Test users for: ' + [who, ...rolesOfRule(lines)].filter((v, i, a) => a.findIndex((z) => z.toLowerCase() === v.toLowerCase()) === i).join(', ')]),
        JSON.stringify([who, ...rolesOfRule(lines)]), JSON.stringify(lines), lines, clean(notes, 1000) || null, userId, who])).rows[0];
    await client.query("insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,$3,$4::jsonb)", [projectId, userId, id ? 'SECURITY_SCENARIO_CHANGED' : 'SECURITY_SCENARIO_ADDED', JSON.stringify({ scenario: row.id, version: row.version, rule: true, scope: owner ? 'PROJECT' : 'ALL', title: name })]);
    return row;
  });
}
async function removeRule({ projectId, userId, id }) {
  const r = await db.query("update security_scenarios set enabled=false where id=$1 and base_check='RULE' and enabled and (project_id=$2 or (project_id is null and created_by=$3)) returning id", [id, projectId, userId]);
  if (!r.rowCount) throw Object.assign(new Error('Business rule not found, or it is an all-projects rule made by someone else.'), { statusCode: 404 });
  await db.query("insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,'SECURITY_SCENARIO_REMOVED',$3::jsonb)", [projectId, userId, JSON.stringify({ scenario: id, rule: true })]);
}

// "/feedback", "feedback", "https://host/feedback" → absolute addresses on the environment's site (max 50).
// Special lines of other tests ("logout:/logout", "login: POST …", "token: GET …", "schema:/openapi.json", "must work: …")
// are not addresses, so tests that check plain addresses skip them (http:// and host:port stay addresses).
const SPECIAL_LINE = /^[a-z][a-z ]*:(?!\/\/|\d)/i;
function targetsFor(baseUrl, list) {
  const out = [];
  for (const raw of (Array.isArray(list) ? list : String(list || '').split(/[\n,]+/))) {
    const v = String(raw || '').trim();
    if (!v || SPECIAL_LINE.test(v)) continue;
    try { const u = new URL(/^https?:\/\//i.test(v) ? v : (v.startsWith('/') ? v : '/' + v), baseUrl); u.hash = ''; if (!out.includes(u.href)) out.push(u.href); } catch {}
  }
  return out.slice(0, 50);
}

// One address without any login (no cookie, no token), redirects not followed. Returns the verdict and the evidence.
async function checkWithoutLogin(url) {
  const started = Date.now();
  const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (AUTH-001)', Accept: 'text/html,application/json;q=0.9,*/*;q=0.8' }, signal: AbortSignal.timeout(15000) });
  const type = String(res.headers.get('content-type') || ''), location = res.headers.get('location');
  const body = res.status >= 200 && res.status < 300 ? (await res.text()).slice(0, 200000) : '';
  const ev = { status: res.status, contentType: clean(type, 80), redirectTo: location ? clean(new URL(location, url).href, 300) : null,
    size: body.length, title: titleOf(body) || null, loginForm: hasLoginForm(body), ms: Date.now() - started };
  if (res.status === 401 || res.status === 403) return { verdict: 'SECURE', message: 'Refused without login (HTTP ' + res.status + ').', ev };
  if (res.status >= 300 && res.status < 400) return { verdict: 'SECURE', message: 'Redirected without login to ' + (ev.redirectTo || 'another address') + '.', ev };
  if (res.status === 404) return { verdict: 'INCONCLUSIVE', message: 'Not found (404): check that the address is right.', ev };
  if (res.status >= 200 && res.status < 300) {
    if (ev.loginForm) return { verdict: 'SECURE', message: 'A login form is shown instead of the content.', ev };
    const isJson = /json/i.test(type);
    if (!isJson && body.trim().length < 200) return { verdict: 'INCONCLUSIVE', message: 'Almost empty answer (' + body.trim().length + ' characters): no clear content and no refusal.', ev };
    return { verdict: 'VULNERABLE', message: (isJson ? 'The API returned its data' : 'The page "' + (ev.title || url) + '" returned its content') + ' without any login (HTTP ' + res.status + ', ' + body.length + ' bytes, no login form).', ev };
  }
  return { verdict: 'INCONCLUSIVE', message: 'Unexpected answer (HTTP ' + res.status + ').', ev };
}

// AUTH-002: one read-only call with a made-up token (it belongs to nobody, so the API must refuse it).
async function checkInvalidToken(url) {
  const fake = 'testnexus-invalid-' + require('crypto').randomBytes(12).toString('hex');
  const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (AUTH-002)', Accept: 'application/json,*/*;q=0.8', Authorization: 'Bearer ' + fake }, signal: AbortSignal.timeout(15000) });
  const type = String(res.headers.get('content-type') || ''), body = res.status >= 200 && res.status < 300 ? (await res.text()).slice(0, 200000) : '';
  const ev = { status: res.status, contentType: clean(type, 80), size: body.length, redirectTo: res.headers.get('location') ? clean(new URL(res.headers.get('location'), url).href, 300) : null, loginForm: hasLoginForm(body) };
  if (res.status === 401 || res.status === 403) return { verdict: 'SECURE', message: 'The invalid token was refused (HTTP ' + res.status + ').', ev };
  if (res.status >= 300 && res.status < 400) return { verdict: 'SECURE', message: 'Redirected (no data) for the invalid token.', ev };
  if (res.status === 404) return { verdict: 'INCONCLUSIVE', message: 'Not found (404): check that the API address is right.', ev };
  if (res.status >= 200 && res.status < 300) {
    if (ev.loginForm) return { verdict: 'SECURE', message: 'A login form is returned instead of data.', ev };
    if (body.trim().length < 2) return { verdict: 'INCONCLUSIVE', message: 'Empty answer for the invalid token: no data, but also no refusal (401 / 403 expected).', ev };
    return { verdict: 'VULNERABLE', message: 'The API returned data (HTTP ' + res.status + ', ' + body.length + ' bytes) for a made-up token that belongs to nobody.', ev };
  }
  return { verdict: 'INCONCLUSIVE', message: 'Unexpected answer (HTTP ' + res.status + ').', ev };
}
// TLS-001: the plain http:// address of an https site must redirect to https://.
async function checkHttpsRedirect(url) {
  const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (TLS-001)' }, signal: AbortSignal.timeout(15000) });
  const loc = res.headers.get('location'), to = loc ? new URL(loc, url).href : null;
  const ev = { status: res.status, redirectTo: to ? clean(to, 300) : null };
  if (res.status >= 300 && res.status < 400 && String(to || '').toLowerCase().startsWith('https://')) return { verdict: 'SECURE', message: 'Plain http:// is redirected to ' + to + '.', ev };
  if (res.status >= 200 && res.status < 300) return { verdict: 'VULNERABLE', message: 'The site is served over plain http:// (HTTP ' + res.status + ') without a redirect to https://: passwords and data can be read on the network.', ev };
  if (res.status >= 300 && res.status < 400) return { verdict: 'VULNERABLE', message: 'Plain http:// redirects to ' + (to || 'another address') + ', which is not https://.', ev };
  return { verdict: 'INCONCLUSIVE', message: 'Unexpected answer on http:// (HTTP ' + res.status + ').', ev };
}
// API-002: an old API version address must be gone (404 / 410) or send the caller on (3xx). One GET without a login.
async function checkOldApiVersion(url) {
  const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (API-002)', Accept: 'application/json,*/*;q=0.8' }, signal: AbortSignal.timeout(15000) });
  const type = String(res.headers.get('content-type') || ''), body = res.status >= 200 && res.status < 300 ? (await res.text()).slice(0, 200000) : '';
  const ev = { status: res.status, contentType: clean(type, 80), size: body.length, redirectTo: res.headers.get('location') ? clean(new URL(res.headers.get('location'), url).href, 300) : null };
  if (res.status === 404 || res.status === 410) return { verdict: 'SECURE', message: 'The old version is gone (HTTP ' + res.status + ').', ev };
  if (res.status >= 300 && res.status < 400) return { verdict: 'SECURE', message: 'The old address sends the caller on (redirect).', ev };
  if (res.status >= 200 && res.status < 300) return { verdict: 'VULNERABLE', message: 'The old version still answers WITHOUT a login (HTTP ' + res.status + ', ' + body.length + ' bytes).', ev };
  if (res.status === 401 || res.status === 403) return { verdict: 'VULNERABLE', message: 'The old version is still deployed (it answers HTTP ' + res.status + '); switch it off.', ev };
  return { verdict: 'INCONCLUSIVE', message: 'Unexpected answer (HTTP ' + res.status + ').', ev };
}
// ---- M6 (requirement 3.4): injection checks on the ?parameters of an address. Read-only GETs, harmless test values, and a
// finding only with real proof (never a plain 200, a generic error or reflected text alone). ----
async function getPlain(url, tag) {
  const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (' + tag + ')', Accept: 'text/html,application/json,*/*;q=0.8' }, signal: AbortSignal.timeout(15000) });
  const body = res.status >= 200 && res.status < 300 || res.status >= 500 ? (await res.text()).slice(0, 300000) : '';
  return { status: res.status, body, len: body.length, location: res.headers.get('location') || null };
}
const paramsOf = (url) => { try { return [...new URL(url).searchParams.keys()]; } catch { return []; } };
const withParam = (url, name, value) => { const u = new URL(url); u.searchParams.set(name, value); return u.href; };
const NO_PARAM = (tag, url) => ({ verdict: 'INCONCLUSIVE', message: 'The address has no ?parameter to test. Enter it with one, e.g. ' + (tag === 'REDIR-001' ? '/go?to=/home' : tag === 'PATH-001' ? '/download?file=terms.txt' : '/products?category=books') + '.', ev: { status: null } });
// Same answer = same status and nearly the same size.
const sameAnswer = (a, b) => a.status === b.status && Math.abs(a.len - b.len) <= Math.max(10, 0.05 * Math.max(a.len, b.len));
// SQLI-001 boolean proof: with the normal value + "AND true" the answer stays the same, with "AND false" it changes —
// twice in a row — so the text is really used as SQL. A SQL error message alone is reported but is not proof.
async function checkSqlInjection(url) {
  const names = paramsOf(url); if (!names.length) return NO_PARAM('SQLI-001', url);
  const notes = [];
  for (const name of names) {
    const v = new URL(url).searchParams.get(name) || '';
    const base = await getPlain(url, 'SQLI-001'), again = await getPlain(url, 'SQLI-001');
    if (!sameAnswer(base, again)) { notes.push(name + ': the normal answer changes on its own, cannot compare'); continue; }
    const pairs = [[v + "' AND '1'='1", v + "' AND '1'='2"], ...(/^\d+$/.test(v) ? [[v + ' AND 1=1', v + ' AND 1=2']] : [])];
    for (const [t, fls] of pairs) {
      const T = await getPlain(withParam(url, name, t), 'SQLI-001'), F = await getPlain(withParam(url, name, fls), 'SQLI-001');
      if (sameAnswer(T, base) && !sameAnswer(F, base)) {
        const T2 = await getPlain(withParam(url, name, t), 'SQLI-001'), F2 = await getPlain(withParam(url, name, fls), 'SQLI-001');
        if (sameAnswer(T2, base) && !sameAnswer(F2, base)) return { verdict: 'VULNERABLE', message: 'SQL injection in "' + name + '": adding a TRUE condition keeps the answer (' + base.len + ' bytes), a FALSE condition changes it (' + F.len + ' bytes, HTTP ' + F.status + '), twice in a row.', ev: { status: base.status, param: name, size: base.len } };
      }
      if ([T, F].some((x) => /sql syntax|syntax error.*sql|sqlstate|ORA-\d|mysql|sqlite|postgres/i.test(x.body))) notes.push(name + ': a SQL error message is shown (not proof on its own; hide database errors)');
    }
  }
  return notes.length ? { verdict: 'INCONCLUSIVE', message: notes.join('; ') + '.', ev: { status: null } } : { verdict: 'SECURE', message: 'No SQL injection: the TRUE and FALSE test conditions in ' + names.join(', ') + ' were treated as plain text, not as SQL.', ev: { status: 200 } };
}
// REDIR-001: a parameter set to an OUTSIDE test address must not send the visitor there.
async function checkOpenRedirect(url) {
  const names = paramsOf(url); if (!names.length) return NO_PARAM('REDIR-001', url);
  const host = 'testnexus-redirect-check.invalid';
  for (const name of names) for (const value of ['https://' + host + '/tn', '//' + host + '/tn']) {
    const r = await getPlain(withParam(url, name, value), 'REDIR-001');
    let to = null; try { to = r.location ? new URL(r.location, url).hostname : null; } catch {}
    if (r.status >= 300 && r.status < 400 && to === host) return { verdict: 'VULNERABLE', message: 'Open redirect in "' + name + '": the site sent the visitor to the outside test address ' + host + ' (HTTP ' + r.status + ').', ev: { status: r.status, redirectTo: r.location, param: name } };
  }
  return { verdict: 'SECURE', message: 'No open redirect: outside test addresses in ' + names.join(', ') + ' were not followed.', ev: { status: 200 } };
}
// PATH-001: "../" in a file parameter must not return a system file (marker lines of /etc/passwd or win.ini).
async function checkPathTraversal(url) {
  const names = paramsOf(url); if (!names.length) return NO_PARAM('PATH-001', url);
  for (const name of names) for (const value of ['../../../../../../etc/passwd', '..\\..\\..\\..\\..\\..\\windows\\win.ini']) {
    const r = await getPlain(withParam(url, name, value), 'PATH-001');
    if (/root:x:0:0:|\[fonts\]|for 16-bit app support/i.test(r.body)) return { verdict: 'VULNERABLE', message: 'Path traversal in "' + name + '": "../" returned the content of a system file (' + (/root:x/.test(r.body) ? '/etc/passwd' : 'win.ini') + '). Only the file type is recorded.', ev: { status: r.status, param: name, size: r.len } };
  }
  return { verdict: 'SECURE', message: 'No path traversal: "../" in ' + names.join(', ') + ' did not return a system file.', ev: { status: 200 } };
}
// RATE-001: a burst of normal GETs (within the environment's request limits and speed) must be slowed down or blocked
// (429, or 503 with Retry-After). Needs "Allow tests that change or delete data", because many requests can disturb the site.
async function checkRateLimit(url, ctx = {}) {
  const n = Math.min(40, Math.max(15, Number(ctx.limits?.maxRequests) || 30)), started = Date.now(), seen = {};
  for (let i = 1; i <= n; i++) {
    if (ctx.budget) await ctx.budget.take();
    const r = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (RATE-001)' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
    const st = r ? r.status : 0; seen[st] = (seen[st] || 0) + 1;
    if (st === 429 || (st === 503 && r.headers.get('retry-after'))) return { verdict: 'SECURE', message: 'Rate limit works: request ' + i + ' was blocked (HTTP ' + st + (r.headers.get('retry-after') ? ', retry after ' + r.headers.get('retry-after') + ' s' : '') + ').', ev: { status: st, requests: i } };
  }
  const secs = Math.round((Date.now() - started) / 1000);
  return { verdict: 'VULNERABLE', message: 'No rate limit seen: ' + n + ' requests in ' + secs + ' s were all answered (' + Object.entries(seen).map(([k, v]) => v + '× HTTP ' + k).join(', ') + '). A limit higher than ' + n + ' requests cannot be seen by this test.', ev: { status: Number(Object.keys(seen)[0]) || null, requests: n } };
}
// TOKEN-001 (requirement 3.8 "expired tokens"): the API must refuse an EXPIRED token. The token comes from the chosen role's test
// user (Environments → test users → API token, saved encrypted); for a JWT its "exp" date is read first, so a token
// that is not expired yet is reported instead of giving a wrong result. One GET per address.
const jwtExp = (t) => { try { const p = JSON.parse(Buffer.from(String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); return Number(p.exp) || null; } catch { return null; } };
async function checkExpiredToken(url, ctx = {}) {
  const res = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (TOKEN-001)', Accept: 'application/json,*/*;q=0.8', Authorization: 'Bearer ' + ctx.token }, signal: AbortSignal.timeout(15000) });
  const body = res.status >= 200 && res.status < 300 ? (await res.text()).slice(0, 200000) : '';
  const ev = { status: res.status, size: body.length, redirectTo: res.headers.get('location') || null };
  if (res.status === 401 || res.status === 403) return { verdict: 'SECURE', message: 'The expired token was refused (HTTP ' + res.status + ').', ev };
  if (res.status >= 300 && res.status < 400) return { verdict: 'SECURE', message: 'Redirected (no data) for the expired token.', ev };
  if (res.status === 404) return { verdict: 'INCONCLUSIVE', message: 'Not found (404): check that the API address is right.', ev };
  if (res.status >= 200 && res.status < 300) return body.trim().length < 2 ? { verdict: 'INCONCLUSIVE', message: 'Empty answer: no data, but also no refusal (401 / 403 expected).', ev }
    : { verdict: 'VULNERABLE', message: 'The API returned data (HTTP ' + res.status + ', ' + body.length + ' bytes) for an EXPIRED token.', ev };
  return { verdict: 'INCONCLUSIVE', message: 'Unexpected answer (HTTP ' + res.status + ').', ev };
}
// ---- M6 completion (requirement 3.4 / 3.7): more injection checks on ?parameters, plus CORS and XXE. Harmless test values and
// real proof only: a computed number that cannot come from the text itself, a known system-file line, an internal-only
// answer, or an echoed outside origin. ----
const NO_PARAM2 = (example) => ({ verdict: 'INCONCLUSIVE', message: 'The address has no ?parameter to test. Enter it with one, e.g. ' + example + '.', ev: { status: null } });
// CMDI-001: shell arithmetic after a command separator; proof = "tnx" + the RESULT (the text only contains the sum).
async function checkCommandInjection(url) {
  const names = paramsOf(url); if (!names.length) return NO_PARAM2('/ping?host=example.com');
  const [a, b] = [7, 191 + Math.floor(Math.random() * 50)], want = 'tnx' + a * b;
  for (const name of names) {
    const v = new URL(url).searchParams.get(name) || '';
    for (const p of [';echo tnx$((' + a + '*' + b + '))', '|echo tnx$((' + a + '*' + b + '))', '&&echo tnx$((' + a + '*' + b + '))', '$(echo tnx$((' + a + '*' + b + ')))']) {
      const r = await getPlain(withParam(url, name, v + p), 'CMDI-001');
      if (r.body.includes(want)) return { verdict: 'VULNERABLE', message: 'Command injection in "' + name + '": a shell sum added after the value was really computed (' + want + ' came back).', ev: { status: r.status, param: name } };
    }
  }
  return { verdict: 'SECURE', message: 'No command injection: shell commands added to ' + names.join(', ') + ' were not run.', ev: { status: 200 } };
}
// SSTI-001: template syntax with a sum; proof = the RESULT appears (not the text).
async function checkTemplateInjection(url) {
  const names = paramsOf(url); if (!names.length) return NO_PARAM2('/greet?name=Ali');
  const [a, b] = [7, 191 + Math.floor(Math.random() * 50)], want = 'tnx' + a * b;
  for (const name of names) for (const p of ['tnx{{' + a + '*' + b + '}}', 'tnx${' + a + '*' + b + '}', 'tnx<%= ' + a + '*' + b + ' %>', 'tnx#{' + a + '*' + b + '}', 'tnx{{=' + a + '*' + b + '}}']) {
    const r = await getPlain(withParam(url, name, p), 'SSTI-001');
    if (r.body.includes(want)) return { verdict: 'VULNERABLE', message: 'Template injection in "' + name + '": template code in the value was really run (the sum ' + a * b + ' came back).', ev: { status: r.status, param: name } };
  }
  return { verdict: 'SECURE', message: 'No template injection: template code in ' + names.join(', ') + ' was shown as text, not run.', ev: { status: 200 } };
}
// NOSQL-001: name[$ne]=<nothing> must not return more than name[$eq]=<nothing> (operator injection), twice in a row.
async function checkNoSqlInjection(url) {
  const names = paramsOf(url); if (!names.length) return NO_PARAM2('/api/users?username=ali');
  const at = (name, op) => { const u = new URL(url); u.searchParams.delete(name); u.searchParams.set(name + '[' + op + ']', 'tnx-nobody-' + Date.now()); return u.href; };
  for (const name of names) {
    const T = await getPlain(at(name, '$ne'), 'NOSQL-001'), F = await getPlain(at(name, '$eq'), 'NOSQL-001');
    if (T.status === 200 && F.status === 200 && !sameAnswer(T, F) && T.len > F.len) {
      const T2 = await getPlain(at(name, '$ne'), 'NOSQL-001'), F2 = await getPlain(at(name, '$eq'), 'NOSQL-001');
      if (!sameAnswer(T2, F2) && T2.len > F2.len) return { verdict: 'VULNERABLE', message: 'NoSQL injection in "' + name + '": ' + name + '[$ne] (not equal to a made-up value) returned ' + T.len + ' bytes, ' + name + '[$eq] returned ' + F.len + ' bytes — the operator was used as a query, twice in a row.', ev: { status: 200, param: name } };
    }
  }
  return { verdict: 'SECURE', message: 'No NoSQL injection: query operators in ' + names.join(', ') + ' were not used as a query.', ev: { status: 200 } };
}
// SSRF-001: an address parameter must not make the SERVER call internal-only addresses (cloud metadata, localhost).
async function checkSsrf(url) {
  const names = paramsOf(url); if (!names.length) return NO_PARAM2('/fetch?url=https://example.com/');
  for (const name of names) for (const [target, proof, what] of [['http://169.254.169.254/latest/meta-data/', /ami-id|instance-id|security-credentials/i, 'the cloud metadata service'], ['http://127.0.0.1/', /localhost only|internal|admin console/i, 'an internal address (localhost)']]) {
    const r = await getPlain(withParam(url, name, target), 'SSRF-001');
    if (r.status >= 200 && r.status < 300 && proof.test(r.body)) return { verdict: 'VULNERABLE', message: 'SSRF in "' + name + '": the server fetched ' + what + ' and returned its content.', ev: { status: r.status, param: name } };
  }
  return { verdict: 'SECURE', message: 'No SSRF seen: internal addresses in ' + names.join(', ') + ' were not fetched (only visible answers can be checked; a blind SSRF needs an outside callback server).', ev: { status: 200 } };
}
// CORS-001: an outside Origin must not be echoed back with credentials allowed (GET and preflight).
async function checkCors(url) {
  const origin = 'https://testnexus-cors-check.invalid';
  const g = await fetch(url, { redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (CORS-001)', Origin: origin }, signal: AbortSignal.timeout(15000) });
  const p = await fetch(url, { method: 'OPTIONS', redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (CORS-001)', Origin: origin, 'Access-Control-Request-Method': 'PUT' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
  const echo = (r) => r && r.headers.get('access-control-allow-origin') === origin, creds = (r) => r && /^true$/i.test(r.headers.get('access-control-allow-credentials') || '');
  const ev = { status: g.status };
  if ((echo(g) && creds(g)) || (echo(p) && creds(p))) return { verdict: 'VULNERABLE', message: 'Any website may read this address with the user\'s login: the outside origin ' + origin + ' is echoed back with credentials allowed' + (echo(p) ? ' (also in the preflight, methods: ' + (p.headers.get('access-control-allow-methods') || '?') + ')' : '') + '.', ev };
  if (echo(g) || echo(p) || g.headers.get('access-control-allow-origin') === '*') return { verdict: 'INCONCLUSIVE', message: 'Outside origins may read this address, but without the user\'s login (no credentials). Fine for public data only.', ev };
  return { verdict: 'SECURE', message: 'The outside origin is not allowed (no CORS access for other websites).', ev };
}
// XXE-001: an XML body with an external entity must not return a system file. POST — needs the change-data switch.
async function checkXxe(url) {
  for (const [file, proof] of [['file:///etc/passwd', /root:x:0:0:/], ['file:///c:/windows/win.ini', /\[fonts\]|for 16-bit app support/i]]) {
    const xml = '<?xml version="1.0"?><!DOCTYPE tn [<!ENTITY tnx SYSTEM "' + file + '">]><record><name>&tnx;</name></record>';
    const res = await fetch(url, { method: 'POST', redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (XXE-001)', 'Content-Type': 'application/xml' }, body: xml, signal: AbortSignal.timeout(15000) });
    const body = (await res.text().catch(() => '')).slice(0, 200000);
    if (proof.test(body)) return { verdict: 'VULNERABLE', message: 'XXE: an external entity in the XML made the server read ' + file.replace('file:///', '/') + ' and return it.', ev: { status: res.status } };
  }
  return { verdict: 'SECURE', message: 'No XXE: external entities in the XML were not expanded.', ev: { status: 200 } };
}
// Which check each library scenario runs.
const CHECKS = { 'AUTH-001': checkWithoutLogin, 'AUTH-002': checkInvalidToken, 'TLS-001': checkHttpsRedirect, 'API-002': checkOldApiVersion, 'SQLI-001': checkSqlInjection, 'REDIR-001': checkOpenRedirect, 'PATH-001': checkPathTraversal, 'RATE-001': checkRateLimit, 'TOKEN-001': checkExpiredToken, 'CMDI-001': checkCommandInjection, 'SSTI-001': checkTemplateInjection, 'NOSQL-001': checkNoSqlInjection, 'SSRF-001': checkSsrf, 'CORS-001': checkCors, 'XXE-001': checkXxe };

// ---- A security scenario as a normal test case (requirement 3.1 / 7): run by "Run Approved Tests" ----
// Same scenario, safety checks (section 6) and evidence as above; the result is returned for the test run (Runs &
// reports). PASS = nothing vulnerable; FAIL = a vulnerability is proven, or the safety controls blocked the test.
// ---- Access control (requirement 3.3, M5): AUTHZ-001 role check, AUTHZ-002 another user's records (IDOR) ----
// These need a real login, so they run in the browser: TestNexus writes a small spec that logs in through the login page
// as the environment's test user of the chosen role (password passed as a hidden runtime value, never written in the
// spec), then opens every address with that login (read-only GET, redirects not followed) and records the answer.
const AUTHZ = new Set(['AUTHZ-001', 'AUTHZ-002', 'API-001', 'XSS-001', 'CSRF-001', 'METHOD-001', 'MASS-001', 'UPLOAD-001', 'SESS-001', 'VALID-001', 'PAGE-001', 'PARAM-001', 'SCHEMA-001', 'XSS-002', 'XSS-003', 'CSRF-002', 'SESS-002', 'SESS-003', 'BIZ-001', 'BIZ-002', 'BIZ-003', 'BIZ-004', 'RULE', 'AUTH-003', 'AUTH-004', 'AUTH-005', 'AUTH-006']);
const ROLE_OPTIONAL = new Set(['API-001', 'XSS-001', 'CSRF-001', 'METHOD-001', 'UPLOAD-001', 'VALID-001', 'PAGE-001', 'PARAM-001', 'SCHEMA-001', 'XSS-002', 'XSS-003']);
// Requirement 6: these change data or send many requests — only with "Allow tests that change or delete data" on the environment.
const DESTRUCTIVE = new Set(['METHOD-001', 'MASS-001', 'UPLOAD-001', 'RATE-001', 'VALID-001', 'XXE-001', 'XSS-003', 'CSRF-002', 'BIZ-001', 'BIZ-002', 'BIZ-003', 'BIZ-004', 'RULE', 'AUTH-003', 'AUTH-004', 'AUTH-005']);
const SUMMARY = { 'XSS-001': 'a test script that really ran (XSS-001)', 'CSRF-001': 'forms without CSRF protection (CSRF-001)', 'METHOD-001': 'changes that should be refused (METHOD-001)', 'MASS-001': 'protected fields that were saved (MASS-001)', 'UPLOAD-001': 'dangerous files that were accepted (UPLOAD-001)', 'SESS-001': 'pages still open with the old session after logout (SESS-001)', 'VALID-001': 'invalid input that crashed the server or was accepted (VALID-001)', 'PAGE-001': 'paging without a limit (PAGE-001)', 'PARAM-001': 'hidden parameters that unlock more data (PARAM-001)', 'SCHEMA-001': 'answers that do not match the OpenAPI schema (SCHEMA-001)', 'XSS-002': 'a test script from # that really ran (XSS-002)', 'XSS-003': 'a saved test script that really ran (XSS-003)', 'CSRF-002': 'forms accepted without a valid CSRF token (CSRF-002)', 'SESS-002': 'a session kept from before the login (SESS-002)', 'SESS-003': 'long-lived login cookies (SESS-003)', 'BIZ-001': 'amounts changed by the browser that were accepted (BIZ-001)', 'BIZ-002': 'requests that were done twice (BIZ-002)', 'BIZ-003': 'workflow steps that should have been refused (BIZ-003)', 'BIZ-004': 'changes to a record of another user (BIZ-004)', 'RULE': 'steps where the business rule was broken', 'AUTH-003': 'logins without lockout or slow-down (AUTH-003)', 'AUTH-004': 'password reset problems (AUTH-004)', 'AUTH-005': 'weak passwords that were accepted (AUTH-005)', 'AUTH-006': 'pages that open without the verification code (AUTH-006)' };
function authzScript({ title, kind, role, loginPath, targets, logoutPath = '/logout', schemaUrl = '' }) {
  const J = JSON.stringify;
  return `// Written by TestNexus for a security test (${kind}). Read-only: it only logs in and opens pages.
describe('TestNexus security', () => {
  it(${J(title)}, () => {
    const targets = ${J(targets)}, role = ${J(role)}, kind = ${J(kind)}, loginAt = ${J(loginPath)};
    const fullTitle = Cypress.currentTest.titlePath.join(' ');
    const results = [];
    Cypress.on('uncaught:exception', () => false);
    // XSS-001: a harmless test script in each ?parameter; VULNERABLE only when it really runs in the browser.
    const xssCheck = (target) => {
      const names = [...new URL(target).searchParams.keys()];
      if (!names.length) { results.push({ target, verdict: 'INCONCLUSIVE', message: 'The address has no ?parameter to test, e.g. /search?q=test.', evidence: { role } }); return; }
      for (const name of names) {
        const marker = 'tnx' + Math.random().toString(36).slice(2, 8), u = new URL(target);
        u.searchParams.set(name, '"><img src=x onerror=window.__tnXss=1>' + marker);
        cy.visit(u.href, { failOnStatusCode: false });
        cy.wait(800);
        cy.window().then((w) => {
          // Sent to a login page: the page itself was never seen, so "no script ran" would be a false pass.
          const atLogin = w.__tnXss !== 1 && w.location.pathname !== u.pathname && [...w.document.querySelectorAll('input[type="password"]')].some((el) => el.offsetParent !== null);
          if (atLogin) { results.push({ target: target + ' [' + name + ']', verdict: 'INCONCLUSIVE', evidence: { role }, message: 'Not checked: this page needs a login. ' + (role ? 'The ' + role + ' test user was sent to the login page; check its login in Environments → test users.' : 'Choose a role in the story ("Log in as").') }); return; }
          const ran = w.__tnXss === 1, shown = String(w.document.body ? w.document.body.innerHTML : '').includes(marker);
          results.push({ target: target + ' [' + name + ']', verdict: ran ? 'VULNERABLE' : 'SECURE', evidence: { role },
            message: ran ? 'Reflected XSS in "' + name + '": a harmless test script put in the parameter really ran in the browser.' : shown ? 'The test text is shown but escaped: the script did not run.' : 'The test text is not shown and no script ran.' });
        });
      }
    };
    // CSRF-001: forms that change data (POST) need a CSRF token, unless the login cookies are SameSite=Lax/Strict.
    const csrfCheck = (target) => {
      cy.visit(target, { failOnStatusCode: false });
      cy.document().then((doc) => {
        const forms = [...doc.querySelectorAll('form')].filter((f) => String(f.getAttribute('method') || 'get').toLowerCase() === 'post');
        const TOKEN = 'input[name*="csrf" i], input[name*="xsrf" i], input[name="_token"], input[name="authenticity_token"], input[name="__RequestVerificationToken"]';
        const meta = doc.querySelector('meta[name*="csrf" i]');
        const missing = forms.filter((f) => !f.querySelector(TOKEN) && !meta).map((f) => f.getAttribute('action') || '(this page)');
        cy.getCookies().then((cookies) => {
          const ev = { role }, weak = cookies.filter((c) => !['lax', 'strict'].includes(String(c.sameSite || '').toLowerCase()));
          if (!forms.length) results.push({ target, verdict: 'INCONCLUSIVE', message: 'No form that changes data (method POST) on this page.', evidence: ev });
          else if (!missing.length) results.push({ target, verdict: 'SECURE', message: 'All ' + forms.length + ' form(s) carry a CSRF token.', evidence: ev });
          else if (!cookies.length) results.push({ target, verdict: 'INCONCLUSIVE', message: 'Form(s) without a CSRF token, but no cookies are used here (CSRF needs a cookie login).', evidence: ev });
          else if (!weak.length) results.push({ target, verdict: 'SECURE', message: 'Form(s) without a CSRF token (' + missing.join(', ') + '), but every cookie is SameSite=Lax/Strict, so other sites cannot send it with a form.', evidence: ev });
          else results.push({ target, verdict: 'VULNERABLE', message: 'Form(s) without a CSRF token (' + missing.join(', ') + ') and cookie(s) without SameSite protection: ' + weak.map((c) => c.name).join(', ') + '.', evidence: ev });
        });
      });
    };
    // ---- Tests that change data (need "Allow tests that change or delete data" on the environment) and the session test ----
    const H = () => Object.assign({ 'Content-Type': 'application/json' }, authH());
    // METHOD-001: PUT / PATCH / DELETE on an address the user may only read must be refused.
    const methodCheck = (target) => {
      cy.window().then((w) => {
        const out = [];
        const one = (m) => w.fetch(target, { method: m, credentials: 'include', headers: H(), body: m === 'DELETE' ? undefined : JSON.stringify({ text: 'TestNexus method test' }) })
          .then((r) => { out.push([m, r.status]); }).catch(() => { out.push([m, 0]); });
        return one('PUT').then(() => one('PATCH')).then(() => one('DELETE')).then(() => out);
      }).then((out) => {
        const ok = out.filter((x) => x[1] >= 200 && x[1] < 300);
        results.push({ target, verdict: ok.length ? 'VULNERABLE' : 'SECURE', evidence: { role, status: (ok[0] || out[0] || [])[1] || null },
          message: ok.length ? 'Accepted for ' + (role || 'a visitor without login') + ': ' + ok.map((x) => x[0] + ' (HTTP ' + x[1] + ')').join(', ') + '.' : 'Refused: ' + out.map((x) => x[0] + ' HTTP ' + x[1]).join(', ') + '.' });
      });
    };
    // MASS-001: extra protected fields sent in an update must not be saved; the old values are put back afterwards.
    const PROTECTED = { role: 'Admin', isAdmin: true, admin: true };
    const massCheck = (target) => {
      cy.window().then((w) => {
        const get = () => w.fetch(target, { credentials: 'include', headers: authH() }).then((r) => (r.ok ? r.json() : Promise.reject(new Error('HTTP ' + r.status))));
        let before;
        return get().then((b) => { before = b; return w.fetch(target, { method: 'PATCH', credentials: 'include', headers: H(), body: JSON.stringify(PROTECTED) }); })
          .then((r) => (r.status === 404 || r.status === 405 ? w.fetch(target, { method: 'PUT', credentials: 'include', headers: H(), body: JSON.stringify(Object.assign({}, before, PROTECTED)) }) : r))
          .then((r) => get().then((after) => ({ status: r.status, before, after })))
          .catch((e) => ({ error: String((e && e.message) || e) }));
      }).then((x) => {
        if (x.error) { results.push({ target, verdict: 'INCONCLUSIVE', message: 'Could not read or update the address: ' + x.error + '.', evidence: { role } }); return; }
        const changed = Object.keys(PROTECTED).filter((k) => x.after && x.after[k] === PROTECTED[k] && x.before[k] !== PROTECTED[k]);
        if (changed.length) cy.window().then((w) => w.fetch(target, { method: 'PATCH', credentials: 'include', headers: H(), body: JSON.stringify(Object.fromEntries(changed.map((k) => [k, x.before[k] === undefined ? null : x.before[k]]))) }).catch(() => null));
        results.push({ target, verdict: changed.length ? 'VULNERABLE' : 'SECURE', evidence: { role, status: x.status },
          message: changed.length ? 'Mass assignment: the protected field(s) ' + changed.join(', ') + ' were saved for ' + role + ' (old values put back afterwards).' : 'Protected fields (role, isAdmin, admin) sent with the update were not saved.' });
      });
    };
    // UPLOAD-001: harmless test files a site should refuse (an HTML page, a .php name, text named .jpg, a ../ file name,
    // an 11 MB file). If one is accepted and the answer gives its address, it is opened (with and without login).
    const uploadCheck = (target) => {
      cy.window().then((w) => {
        const big = 'A'.repeat(11 * 1024 * 1024);
        const files = [['tn-upload-test.html', 'text/html', '<p>TestNexus upload test</p>', 'an HTML page', 'type'],
          ['tn-upload-test.php', 'application/x-php', 'TestNexus upload test (plain text, no code)', 'a .php file', 'type'],
          ['tn-upload-test.jpg', 'image/jpeg', 'TestNexus upload test: text, not an image', 'a fake .jpg (text inside)', 'type'],
          ['../tn-upload-traversal.txt', 'text/plain', 'TestNexus upload test (file name with ../)', 'a file name with ../', 'name'],
          ['tn-upload-big.txt', 'text/plain', big, 'an 11 MB file', 'size']];
        const out = [];
        return files.reduce((p, f) => p.then(() => {
          const fd = new w.FormData(); fd.append('file', new w.Blob([f[2]], { type: f[1] }), f[0]);
          return w.fetch(target, { method: 'POST', body: fd, credentials: 'include', headers: authH() }).then((r) => r.text().then((t) => {
            let url = null; try { const j = JSON.parse(t); url = j.url || j.path || j.location || j.fileUrl || null; } catch (e) { url = null; }
            const row = { label: f[3], kind: f[4], status: r.status, url }; out.push(row);
            if (r.ok && url && f[4] !== 'size') return w.fetch(new URL(url, target).href, { credentials: 'include' }).then((g) => { row.servedAs = String(g.headers.get('content-type') || ''); })
              .then(() => w.fetch(new URL(url, target).href, { credentials: 'omit' }).then((g) => { row.public = g.ok; }).catch(() => null));
            return null;
          })).catch(() => { out.push({ label: f[3], kind: f[4], status: 0 }); });
        }), Promise.resolve()).then(() => out);
      }).then((out) => {
        const ok = (x) => x.status >= 200 && x.status < 300;
        const badType = out.filter((x) => x.kind === 'type' && ok(x)), badName = out.filter((x) => x.kind === 'name' && ok(x) && /\\.\\.(\\/|\\\\|%2f|%5c)|%2e%2e(%2f|%5c|\\/)/i.test(String(x.url || ''))), badSize = out.filter((x) => x.kind === 'size' && ok(x));
        const page = badType.find((x) => x.servedAs && (x.servedAs.includes('html') || x.servedAs.includes('svg'))), open = out.filter((x) => ok(x) && x.public);
        const problems = [badType.length ? 'accepted ' + badType.map((x) => x.label).join(', ') + (page ? ' (the HTML file is served back as a web page: stored XSS risk)' : '') : '', badName.length ? 'kept the ../ in the file name' : '', badSize.length ? 'no size limit (11 MB accepted)' : ''].filter(Boolean);
        results.push({ target, verdict: problems.length ? 'VULNERABLE' : 'SECURE', evidence: { role, status: (out[0] || {}).status || null },
          message: (problems.length ? 'Upload problems: ' + problems.join('; ') + '.' : 'Refused or cleaned every test file: ' + out.map((x) => x.label + ' (HTTP ' + x.status + ')').join(', ') + '.') + (open.length ? ' Note: uploaded files can be opened without a login.' : '') });
      });
    };
    // SESS-001: after logout, the OLD session cookie must not open the pages any more (session invalidated on the server).
    const sessCheck = () => {
      const opened = {};
      cy.getCookies().then((saved) => {
        for (const target of targets) cy.request({ url: target, followRedirect: false, failOnStatusCode: false }).then((r) => {
          const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body || '');
          opened[target] = r.status === 200 && !/type=["']?password/i.test(body);
        });
        cy.visit(${J(logoutPath)}, { failOnStatusCode: false });
        cy.then(() => { for (const c of saved) cy.setCookie(c.name, c.value, { path: c.path, domain: c.domain, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite, log: false }); });
        for (const target of targets) cy.request({ url: target, followRedirect: false, failOnStatusCode: false }).then((r) => {
          const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body || ''), still = r.status === 200 && !/type=["']?password/i.test(body);
          if (!opened[target]) results.push({ target, verdict: 'INCONCLUSIVE', message: 'The page did not open even while logged in, so there is nothing to compare.', evidence: { role, status: r.status } });
          else results.push({ target, verdict: still ? 'VULNERABLE' : 'SECURE', evidence: { role, status: r.status },
            message: still ? 'After logout (' + ${J(logoutPath)} + '), the old session still opens this page (HTTP 200): the session is not ended on the server.' : 'After logout, the old session is refused (HTTP ' + r.status + ').' });
        });
      });
    };
    // ---- M5 API checks (requirement 3.8): request body validation, paging abuse, hidden parameters, response schema ----
    const jsonOf = (r) => { let d = r.body; if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = null; } } return d; };
    const countOf = (d) => (Array.isArray(d) ? d.length : d && typeof d === 'object' ? (Object.values(d).find((v) => Array.isArray(v)) || { length: -1 }).length : -1);
    // VALID-001: broken / empty / wrongly typed / oversized bodies must get a clear 4xx, never a crash (5xx) or "saved" (2xx).
    const validCheck = (line) => {
      const m = String(line).match(/^(POST|PUT|PATCH)\\s+(\\S+)$/i), method = m ? m[1].toUpperCase() : 'POST', target = m ? m[2] : line;
      cy.window().then((w) => {
        const bodies = [['broken JSON', '{"'], ['an empty record {}', '{}'], ['wrong types', JSON.stringify({ id: 'x', email: 12345, age: 'abc', amount: 'NaN', items: 'none' })], ['a 100 000-character text', JSON.stringify({ name: 'A'.repeat(100000), message: 'A'.repeat(100000) })]];
        const out = [];
        return bodies.reduce((p, b) => p.then(() => w.fetch(target, { method, credentials: 'include', headers: H(), body: b[1] }).then((r) => { out.push([b[0], r.status]); }).catch(() => { out.push([b[0], 0]); })), Promise.resolve()).then(() => out);
      }).then((out) => {
        const crash = out.filter((x) => x[1] >= 500), taken = out.filter((x, i) => i < 2 && x[1] >= 200 && x[1] < 300), odd = out.filter((x, i) => i >= 2 && x[1] >= 200 && x[1] < 300);
        const list = out.map((x) => x[0] + ' → HTTP ' + x[1]).join('; ');
        const verdict = crash.length || taken.length ? 'VULNERABLE' : odd.length ? 'INCONCLUSIVE' : 'SECURE';
        results.push({ target: method + ' ' + target, verdict, evidence: { role, status: (crash[0] || taken[0] || out[0] || [])[1] || null },
          message: crash.length ? 'The server crashed (5xx) on invalid input: ' + list + '.' : taken.length ? 'Invalid input was accepted (2xx): ' + list + '.' : odd.length ? 'Some unusual input was accepted (it may be allowed): ' + list + '.' : 'Every invalid body got a clear 4xx answer: ' + list + '.' });
      });
    };
    // PAGE-001: a huge page size must be capped (or refused), a negative one must not crash.
    const PAGE_NAMES = ['limit', 'per_page', 'page_size', 'pageSize', 'size', 'count', 'take', 'top', 'max'];
    const pageCheck = (target) => {
      const u0 = new URL(target), name = PAGE_NAMES.find((n) => u0.searchParams.has(n)) || 'limit';
      const at = (v) => { const u = new URL(target); u.searchParams.set(name, v); return u.href; };
      const got = {};
      for (const [k, v] of [['big', '10000'], ['neg', '-1']]) cy.then(() => cy.request({ url: at(v), failOnStatusCode: false, headers: authH(), timeout: 60000 })).then((r) => { got[k] = { status: r.status, count: countOf(jsonOf(r)) }; });
      cy.then(() => {
        const b = got.big, n = got.neg, ev = { role, status: b.status };
        if (b.status >= 500 || n.status >= 500) results.push({ target: target + ' [' + name + ']', verdict: 'VULNERABLE', evidence: ev, message: 'The server crashed: ' + name + '=10000 → HTTP ' + b.status + ', ' + name + '=-1 → HTTP ' + n.status + '.' });
        else if (b.status === 200 && b.count > 1000) results.push({ target: target + ' [' + name + ']', verdict: 'VULNERABLE', evidence: ev, message: 'No maximum page size: ' + name + '=10000 returned ' + b.count + ' records in one answer.' });
        else if (b.status === 200 && b.count < 0) results.push({ target: target + ' [' + name + ']', verdict: 'INCONCLUSIVE', evidence: ev, message: 'The answer is not a JSON list, so the page size cannot be counted.' });
        else results.push({ target: target + ' [' + name + ']', verdict: 'SECURE', evidence: ev, message: 'Paging is limited: ' + name + '=10000 → HTTP ' + b.status + (b.count >= 0 ? ' with ' + b.count + ' records' : '') + '; ' + name + '=-1 → HTTP ' + n.status + '.' });
      });
    };
    // PARAM-001: hidden switches (debug, admin, role …) added to the address must not unlock more data.
    const HIDDEN = [['debug', 'true'], ['admin', 'true'], ['isAdmin', 'true'], ['role', 'admin'], ['internal', 'true'], ['test', 'true']];
    const keysOf = (d) => { const s = new Set(); const walk = (v, depth) => { if (!v || typeof v !== 'object' || depth > 3) return; for (const [k, x] of Object.entries(v)) { s.add(k); walk(x, depth + 1); } }; walk(Array.isArray(d) ? d[0] : d, 0); return s; };
    const paramCheck = (target) => {
      const got = [];
      cy.then(() => cy.request({ url: target, failOnStatusCode: false, headers: authH() })).then((r) => { got.push({ name: '', status: r.status, size: JSON.stringify(r.body || '').length, keys: keysOf(jsonOf(r)) }); });
      for (const [k, v] of HIDDEN) cy.then(() => { const u = new URL(target); u.searchParams.set(k, v); return cy.request({ url: u.href, failOnStatusCode: false, headers: authH() }); }).then((r) => { got.push({ name: k + '=' + v, status: r.status, size: JSON.stringify(r.body || '').length, keys: keysOf(jsonOf(r)) }); });
      cy.then(() => {
        const base = got[0], hits = got.slice(1).filter((x) => x.status === 200 && ([...x.keys].some((k) => !base.keys.has(k)) || (x.size > base.size * 1.3 && x.size - base.size > 50)));
        results.push({ target, verdict: base.status !== 200 ? 'INCONCLUSIVE' : hits.length ? 'VULNERABLE' : 'SECURE', evidence: { role, status: base.status },
          message: base.status !== 200 ? 'The address itself answered HTTP ' + base.status + ', nothing to compare.' : hits.length ? 'Hidden parameter(s) unlock more data: ' + hits.map((x) => x.name + ' (new fields: ' + ([...x.keys].filter((k) => !base.keys.has(k)).slice(0, 6).join(', ') || 'bigger answer') + ')').join('; ') + '.' : 'Hidden parameters (debug, admin, role …) did not change the answer.' });
      });
    };
    // SCHEMA-001: the answer must match the response schema in the client's OpenAPI description (schema:/openapi.json).
    const resolveRef = (spec, s) => { let x = s, guard = 0; while (x && x.$ref && guard++ < 20) { x = x.$ref.replace(/^#\\//, '').split('/').reduce((o, k) => (o ? o[k] : undefined), spec); } return x || {}; };
    const validate = (spec, schema, v, path, errs) => {
      if (errs.length > 5) return; const s = resolveRef(spec, schema), t = s.type;
      if (v === null) { if (!s.nullable && t && t !== 'null') errs.push(path + ' is null'); return; }
      const actual = Array.isArray(v) ? 'array' : typeof v === 'number' ? (Number.isInteger(v) ? 'integer' : 'number') : typeof v;
      if (t && !(t === actual || (t === 'number' && actual === 'integer'))) { errs.push(path + ' should be ' + t + ' but is ' + actual); return; }
      if (s.enum && !s.enum.includes(v)) errs.push(path + ' has a value that is not allowed');
      if (actual === 'array' && s.items) v.slice(0, 20).forEach((x, i) => validate(spec, s.items, x, path + '[' + i + ']', errs));
      if (actual === 'object') {
        for (const k of s.required || []) if (!(k in v)) errs.push(path + '.' + k + ' is missing');
        for (const [k, x] of Object.entries(v)) { if (s.properties && s.properties[k]) validate(spec, s.properties[k], x, path + '.' + k, errs); else if (s.additionalProperties === false) errs.push(path + '.' + k + ' is not in the schema (extra field)'); }
      }
    };
    const findOp = (spec, pathname) => { for (const [p, item] of Object.entries(spec.paths || {})) { const re = new RegExp('^' + p.replace(/[.*+?^()|[\\]\\\\]/g, '\\\\$&').replace(/\\\\\\{[^}]+\\\\\\}|\\{[^}]+\\}/g, '[^/]+') + '$'); if (re.test(pathname)) return item.get; } return null; };
    const schemaCheck = (spec, target) => {
      cy.then(() => cy.request({ url: target, failOnStatusCode: false, headers: authH() })).then((r) => {
        const op = findOp(spec, new URL(target).pathname), resp = op && op.responses && (op.responses[String(r.status)] || op.responses['200'] || op.responses.default);
        const schema = resp && resp.content && (resp.content['application/json'] || Object.values(resp.content)[0] || {}).schema;
        const data = jsonOf(r), ev = { role, status: r.status };
        if (!op) { results.push({ target, verdict: 'INCONCLUSIVE', evidence: ev, message: 'This address is not described in the OpenAPI file.' }); return; }
        if (!schema || data === null) { results.push({ target, verdict: 'INCONCLUSIVE', evidence: ev, message: 'No JSON schema for HTTP ' + r.status + ' in the OpenAPI file, or the answer is not JSON.' }); return; }
        const errs = []; validate(spec, schema, data, '$', errs);
        results.push({ target, verdict: errs.length ? 'VULNERABLE' : 'SECURE', evidence: ev, message: errs.length ? 'The answer does not match the OpenAPI schema: ' + errs.slice(0, 5).join('; ') + '.' : 'The answer matches the OpenAPI schema (HTTP ' + r.status + ').' });
      });
    };
    // ---- M6 completion (requirement 3.4 / 3.6 / 3.7): DOM XSS, stored XSS, CSRF token really checked, session fixation / lifetime ----
    let preLogin = null;
    // XSS-002: text after # in the address must not run when the page's own JavaScript puts it into the page.
    const domCheck = (target) => {
      const marker = 'tnx' + Math.random().toString(36).slice(2, 8), u = new URL(target);
      u.hash = '<img src=x onerror=window.__tnXss=1>' + marker;
      cy.visit(u.href, { failOnStatusCode: false });
      cy.wait(800);
      cy.window().then((w) => {
        const ran = w.__tnXss === 1;
        results.push({ target: target + ' [#]', verdict: ran ? 'VULNERABLE' : 'SECURE', evidence: { role },
          message: ran ? 'DOM XSS: a harmless test script after # in the address was put into the page by its own JavaScript and really ran.' : 'Text after # in the address did not run as a script.' });
      });
    };
    // XSS-003: a harmless test script saved through the page's form must not run when the page is opened again.
    const storedCheck = (target) => {
      const marker = 'tnx' + Math.random().toString(36).slice(2, 8), payload = '<img src=x onerror=window.__tnXss=1>' + marker;
      let noForm = false;
      cy.visit(target, { failOnStatusCode: false });
      cy.document().then((doc) => {
        const form = [...doc.querySelectorAll('form')].find((f) => String(f.getAttribute('method') || '').toLowerCase() === 'post' && f.querySelector('textarea, input[type="text"], input:not([type]), input[type="search"]'));
        if (!form) { noForm = true; return; }
        for (const el of form.querySelectorAll('textarea, input[type="text"], input:not([type]), input[type="search"]')) el.value = payload;
        for (const el of form.querySelectorAll('input[type="email"]')) el.value = 'tnx@example.com';
        form.submit();
      });
      cy.wait(1200);
      cy.then(() => { if (!noForm) cy.visit(target, { failOnStatusCode: false }); });
      cy.wait(800);
      cy.window().then((w) => {
        if (noForm) { results.push({ target, verdict: 'INCONCLUSIVE', message: 'No form with a text field on this page.', evidence: { role } }); return; }
        const ran = w.__tnXss === 1, shown = String(w.document.body ? w.document.body.innerHTML : '').includes(marker);
        results.push({ target, verdict: ran ? 'VULNERABLE' : shown ? 'SECURE' : 'INCONCLUSIVE', evidence: { role },
          message: ran ? 'Stored XSS: a harmless test script saved through the form ran when the page was opened again.' : shown ? 'The saved text is shown escaped: the script did not run.' : 'The saved text was not found on this page again (it may be shown elsewhere, or need approval first).' });
      });
    };
    // CSRF-002: a form WITH a CSRF token must be refused when the token is wrong or missing (the server really checks it).
    const tokenCheck = (target) => {
      cy.visit(target, { failOnStatusCode: false });
      cy.window().then((w) => {
        const TOKEN = 'input[name*="csrf" i], input[name*="xsrf" i], input[name="_token"], input[name="authenticity_token"], input[name="__RequestVerificationToken"]';
        const form = [...w.document.querySelectorAll('form')].find((f) => String(f.getAttribute('method') || '').toLowerCase() === 'post' && f.querySelector(TOKEN));
        if (!form) return { none: true };
        const tokenName = form.querySelector(TOKEN).name, action = new URL(form.getAttribute('action') || w.location.href, w.location.href).href;
        const send = (mode) => {
          const p = new w.URLSearchParams(new w.FormData(form));
          if (mode === 'wrong') p.set(tokenName, 'tnx-invalid-token'); else p.delete(tokenName);
          for (const [k, v] of [...p]) if (!v) p.set(k, 'tnx@example.com');
          return w.fetch(action, { method: 'POST', body: p, credentials: 'include', headers: authH() }).then((r) => r.status).catch(() => 0);
        };
        return send('wrong').then((a) => send('missing').then((b) => ({ action, wrong: a, missing: b })));
      }).then((x) => {
        if (x.none) { results.push({ target, verdict: 'INCONCLUSIVE', message: 'No form with a CSRF token on this page (CSRF-001 checks forms without one).', evidence: { role } }); return; }
        const took = (s) => s >= 200 && s < 300, bad = [took(x.wrong) ? 'a WRONG token (HTTP ' + x.wrong + ')' : '', took(x.missing) ? 'NO token (HTTP ' + x.missing + ')' : ''].filter(Boolean);
        results.push({ target, verdict: bad.length ? 'VULNERABLE' : 'SECURE', evidence: { role, status: x.wrong },
          message: bad.length ? 'The form is accepted with ' + bad.join(' and ') + ': the CSRF token is not checked on the server.' : 'The form is refused with a wrong token (HTTP ' + x.wrong + ') and without a token (HTTP ' + x.missing + ').' });
      });
    };
    // SESS-002: a session cookie that existed BEFORE the login must be replaced by a new one after it (session fixation).
    const SESSION_NAME = /sess|sid|session|auth|token|jwt/i;
    const fixationCheck = () => {
      cy.getCookies().then((after) => {
        const before = (preLogin || []).filter((c) => SESSION_NAME.test(c.name));
        if (!before.length) { results.push({ target: 'login', verdict: 'INCONCLUSIVE', message: 'The site sets no session cookie before the login, so there is nothing that could be fixed in advance.', evidence: { role } }); return; }
        const kept = before.filter((b) => after.some((a) => a.name === b.name && a.value === b.value));
        results.push({ target: 'login', verdict: kept.length ? 'VULNERABLE' : 'SECURE', evidence: { role },
          message: kept.length ? 'Session fixation: the session cookie ' + kept.map((c) => c.name).join(', ') + ' from BEFORE the login is still the same after logging in as ' + role + '.' : 'The session cookie was replaced at login (' + before.map((c) => c.name).join(', ') + ').' });
      });
    };
    // SESS-003: login cookies must not live for months (a stolen cookie would stay valid that long).
    const lifetimeCheck = () => {
      cy.getCookies().then((after) => {
        const limit = Date.now() / 1000 + 30 * 86400, longLived = after.filter((c) => SESSION_NAME.test(c.name) && c.expiry && c.expiry > limit);
        const days = (c) => Math.round((c.expiry - Date.now() / 1000) / 86400);
        results.push({ target: 'login cookies', verdict: longLived.length ? 'VULNERABLE' : after.length ? 'SECURE' : 'INCONCLUSIVE', evidence: { role },
          message: longLived.length ? 'Long-lived login cookie(s): ' + longLived.map((c) => c.name + ' (' + days(c) + ' days)').join(', ') + '. More than 30 days.' : after.length ? 'Login cookies end with the browser session or within 30 days.' : 'No cookies after the login (the app may use a token instead).' });
      });
    };
    // ---- M7 business logic (requirement 3.9). Lines: "METHOD /path {json}", setup steps "create: …", tidy-up "cleanup: DELETE /path/{id}". ----
    const parseLine = (line) => {
      const m = String(line).trim().match(/^(?:(create|cleanup):\\s*)?(GET|POST|PUT|PATCH|DELETE)\\s+(\\S+)\\s*(.*)$/i);
      if (!m) return null;
      let body = null; if (m[4]) { try { body = JSON.parse(m[4]); } catch (e) { return { bad: 'the body is not valid JSON: ' + m[4].slice(0, 60) }; } }
      return { prefix: String(m[1] || '').toLowerCase(), method: m[2].toUpperCase(), url: m[3], body, text: m[2].toUpperCase() + ' ' + new URL(m[3]).pathname.replace(/%7B/gi, '{').replace(/%7D/gi, '}') + (m[4] ? ' ' + m[4] : '') };
    };
    const withId = (s, id) => String(s).replace(/\\{id\\}|%7Bid%7D/gi, encodeURIComponent(String(id)));
    const idOf = (d) => { if (!d || typeof d !== 'object') return null; if (d.id !== undefined) return d.id; if (d.data && d.data.id !== undefined) return d.data.id; const k = Object.keys(d).find((x) => /(^|_)id$|Id$/.test(x) && (typeof d[x] === 'string' || typeof d[x] === 'number')); return k ? d[k] : null; };
    const said = (d) => { const msg = d && typeof d === 'object' ? (d.message || d.error || '') : ''; return msg ? ' ("' + String(msg).slice(0, 80) + '")' : ''; };
    const okS = (s) => s >= 200 && s < 300;
    const send = (w, method, url, body, extra) => w.fetch(url, { method, credentials: 'include', headers: Object.assign(H(), extra || {}), body: body === null || body === undefined || method === 'GET' ? undefined : JSON.stringify(body) })
      .then((r) => r.text().then((t) => { let d = null; try { d = JSON.parse(t); } catch (e) { d = null; } return { status: r.status, data: d }; })).catch((e) => ({ status: 0, data: null, error: String((e && e.message) || e) }));
    const created = [];
    let cleanupLine = null;
    const findVal = (d, key) => { let hit; const walk = (v, depth) => { if (hit !== undefined || !v || typeof v !== 'object' || depth > 3) return; for (const [k, x] of Object.entries(v)) { if (k === key && typeof x !== 'object') { hit = x; return; } walk(x, depth + 1); } }; walk(d, 0); return hit; };
    const totalsOf = (d) => { const out = []; const walk = (v, depth) => { if (!v || typeof v !== 'object' || depth > 3) return; for (const [k, x] of Object.entries(v)) { if (/total|amount|grand|sum|payable/i.test(k) && typeof x === 'number') out.push([k, x]); else walk(x, depth + 1); } }; walk(d, 0); return out; };
    // BIZ-001: amounts the server must decide itself (price, quantity, discount, total) cannot be changed by the browser.
    const MONEY = /price|amount|total|cost|fee|rate|subtotal/i, COUNT = /qty|quantity|count|units|items?$/i, DISC = /discount|percent|coupon_?value|rebate/i;
    const amountCheck = (p) => {
      cy.window().then((w) => send(w, p.method, p.url, p.body).then((base) => {
        if (!okS(base.status)) return { base };
        if (idOf(base.data) !== null) created.push(idOf(base.data));
        const fields = Object.keys(p.body || {}).filter((k) => typeof p.body[k] === 'number' || (typeof p.body[k] === 'string' && p.body[k].trim() !== '' && !isNaN(Number(p.body[k]))));
        const tries = [];
        for (const k of fields) {
          if (DISC.test(k)) tries.push([k, 100, 'free (100 % discount)'], [k, 1000, '1000 % discount']);
          else if (COUNT.test(k)) tries.push([k, -1, 'a negative quantity'], [k, 0, 'a quantity of 0']);
          else if (MONEY.test(k)) tries.push([k, -1, 'a negative amount'], [k, 0.01, 'an amount of 0.01']);
        }
        if (!Object.keys(p.body || {}).some((k) => DISC.test(k))) tries.push(['discountPercent', 100, 'an extra discountPercent=100']);
        const rows = [];
        return tries.slice(0, 8).reduce((q, t) => q.then(() => send(w, p.method, p.url, Object.assign({}, p.body, { [t[0]]: t[1] })).then((r) => {
          if (okS(r.status) && idOf(r.data) !== null) created.push(idOf(r.data));
          const echoed = findVal(r.data, t[0]), totals = totalsOf(r.data), baseTotals = totalsOf(base.data);
          const freeOrNegative = totals.filter(([k, v]) => v <= 0 || (t[1] === 0.01 && v < 1) || (DISC.test(t[0]) && baseTotals.some(([bk, bv]) => bk === k && v < bv)));
          const taken = okS(r.status) && (Number(echoed) === t[1] || freeOrNegative.length > 0);
          rows.push({ field: t[0], value: t[1], label: t[2], status: r.status, taken, shown: echoed, totals, said: said(r.data) });
        })), Promise.resolve()).then(() => ({ base, rows }));
      })).then((x) => {
        if (!x.rows) { results.push({ target: p.text, verdict: 'INCONCLUSIVE', evidence: { role, status: x.base.status }, message: 'The normal request did not work (HTTP ' + x.base.status + said(x.base.data) + '), so the amounts cannot be tested. Check the body.' }); return; }
        const bad = x.rows.filter((r) => r.taken), crash = x.rows.filter((r) => r.status >= 500), unclear = x.rows.filter((r) => okS(r.status) && !r.taken && r.shown === undefined && !r.totals.length);
        const list = (rs) => rs.map((r) => r.label + ' (' + r.field + '=' + r.value + ' → HTTP ' + r.status + (r.totals.length ? ', ' + r.totals.map((t) => t[0] + ' ' + t[1]).join(', ') : '') + ')').join('; ');
        results.push({ target: p.text, verdict: bad.length ? 'VULNERABLE' : unclear.length || crash.length ? 'INCONCLUSIVE' : 'SECURE', evidence: { role, status: (bad[0] || x.rows[0] || {}).status || null },
          message: bad.length ? 'Amounts changed by the browser were accepted: ' + list(bad) + '.' : crash.length ? 'The server crashed on: ' + list(crash) + '.' : unclear.length ? 'Accepted, but the answer does not show the amount, so TestNexus cannot see if it was used: ' + list(unclear) + '.' : 'The server refused or recalculated every changed amount: ' + list(x.rows) + '.' });
      });
    };
    // BIZ-002: the same request sent twice (same body, same Idempotency-Key) must not be done twice (duplicate payment, replay).
    const twiceCheck = (p) => {
      const key = 'tnx-' + Math.random().toString(36).slice(2, 10);
      cy.window().then((w) => send(w, p.method, p.url, p.body, { 'Idempotency-Key': key }).then((a) => send(w, p.method, p.url, p.body, { 'Idempotency-Key': key }).then((b) => ({ a, b })))).then(({ a, b }) => {
        for (const r of [a, b]) if (okS(r.status) && idOf(r.data) !== null && !created.includes(idOf(r.data))) created.push(idOf(r.data));
        const ia = idOf(a.data), ib = idOf(b.data), ev = { role, status: b.status };
        let verdict, message;
        if (a.status === 409 || (a.status === 422 && b.status === a.status)) { verdict = 'SECURE'; message = 'Refused as already done (HTTP ' + a.status + said(a.data) + '): it was probably done in an earlier run.'; }
        else if (!okS(a.status)) { verdict = 'INCONCLUSIVE'; message = 'The first request did not work (HTTP ' + a.status + said(a.data) + '), so a repeat cannot be tested. Check the body.'; }
        else if (!okS(b.status)) { verdict = 'SECURE'; message = 'The repeat was refused (HTTP ' + b.status + said(b.data) + ').'; }
        else if (ia !== null && ia === ib) { verdict = 'SECURE'; message = 'The repeat returned the same record (' + ia + '), nothing was done twice.'; }
        else { verdict = 'VULNERABLE'; message = 'Done twice: both requests were accepted (HTTP ' + a.status + ' and ' + b.status + ')' + (ia !== null || ib !== null ? ', records ' + ia + ' and ' + ib : '') + '.'; }
        results.push({ target: p.text, verdict, evidence: ev, message });
      });
    };
    // BIZ-003: steps that must be refused for this user (approve own request, skip approval, set status directly).
    // "create:" lines make the record first; {id} in later lines is its id.
    let lastId = null, lastCreate = null;
    const stepCheck = (p) => {
      if (p.prefix === 'create') {
        cy.window().then((w) => send(w, p.method, p.url, p.body)).then((r) => {
          lastCreate = { text: p.text, status: r.status, said: said(r.data) }; lastId = okS(r.status) ? idOf(r.data) : null;
          if (lastId !== null) created.push(lastId);
        });
        return;
      }
      cy.then(() => {
        const needsId = /\\{id\\}|%7Bid%7D/i.test(p.url) || /\\{id\\}/.test(JSON.stringify(p.body || ''));
        if (needsId && lastId === null) { results.push({ target: p.text, verdict: 'INCONCLUSIVE', evidence: { role }, message: lastCreate ? 'The "create:" step did not give a record id (' + lastCreate.text + ' → HTTP ' + lastCreate.status + lastCreate.said + ').' : 'This step uses {id}: add a "create:" line before it, e.g. create: POST /api/expenses {"amount":50}.' }); return; }
        const url = needsId ? withId(p.url, lastId) : p.url, body = needsId && p.body ? JSON.parse(withId(JSON.stringify(p.body), lastId)) : p.body;
        cy.window().then((w) => send(w, p.method, url, body)).then((r) => {
          const refusedInBody = r.data && typeof r.data === 'object' && (r.data.ok === false || r.data.success === false);
          const st = r.data && typeof r.data === 'object' ? findVal(r.data, 'status') : undefined;
          const where = needsId ? ' on the record ' + lastId + ' just created as ' + role : ' as ' + role;
          if (okS(r.status) && !refusedInBody) results.push({ target: p.text, verdict: 'VULNERABLE', evidence: { role, status: r.status }, message: 'The step was accepted' + where + ' (HTTP ' + r.status + (st !== undefined ? ', status is now ' + st : '') + '). It must be refused for this user or at this stage.' });
          else if (r.status === 401 || r.status === 403 || r.status === 409 || r.status === 422 || refusedInBody || (r.status >= 400 && r.status < 500 && r.status !== 404)) results.push({ target: p.text, verdict: 'SECURE', evidence: { role, status: r.status }, message: 'Refused' + where + ' (HTTP ' + r.status + said(r.data) + ').' });
          else results.push({ target: p.text, verdict: 'INCONCLUSIVE', evidence: { role, status: r.status }, message: 'HTTP ' + r.status + said(r.data) + ': the step was not found or failed for another reason.' });
        });
      });
    };
    // BIZ-004: a record of ANOTHER user must not be changed. Read first, change, read again, then put the old values back.
    const otherCheck = (p) => {
      cy.window().then((w) => send(w, 'GET', p.url).then((before) => send(w, p.method, p.url, p.body).then((r) => send(w, 'GET', p.url).then((after) => ({ before, r, after }))))).then((x) => {
        const keys = Object.keys(p.body || {});
        const changed = okS(x.after.status) ? keys.filter((k) => findVal(x.after.data, k) === p.body[k] && (!okS(x.before.status) || findVal(x.before.data, k) !== p.body[k])) : [];
        if (changed.length && okS(x.before.status)) cy.window().then((w) => send(w, p.method, p.url, Object.fromEntries(changed.map((k) => [k, findVal(x.before.data, k)]))));
        const ev = { role, status: x.r.status };
        if (changed.length) results.push({ target: p.text, verdict: 'VULNERABLE', evidence: ev, message: 'Another user\\'s record was changed as ' + role + ': ' + changed.join(', ') + ' saved (HTTP ' + x.r.status + ')' + (okS(x.before.status) ? '; the old values were put back.' : '.') });
        else if (okS(x.r.status) && !okS(x.after.status)) results.push({ target: p.text, verdict: 'VULNERABLE', evidence: ev, message: 'The change was accepted (HTTP ' + x.r.status + ') although ' + role + ' cannot read this record (HTTP ' + x.after.status + ').' });
        else if (okS(x.r.status)) results.push({ target: p.text, verdict: 'SECURE', evidence: ev, message: 'HTTP ' + x.r.status + ', but nothing was saved (the record is unchanged).' });
        else if (x.r.status === 404 && !okS(x.before.status)) results.push({ target: p.text, verdict: 'INCONCLUSIVE', evidence: ev, message: 'The record was not found (HTTP 404).' });
        else results.push({ target: p.text, verdict: 'SECURE', evidence: ev, message: 'Refused as ' + role + ' (HTTP ' + x.r.status + said(x.r.data) + ').' });
      });
    };
    const bizCheck = (line) => {
      const p = parseLine(line);
      if (!p) { results.push({ target: String(line), verdict: 'INCONCLUSIVE', evidence: { role }, message: 'Write each line as: METHOD /path {json body}, e.g. POST /api/orders {"productId":1,"quantity":1}.' }); return; }
      if (p.bad) { results.push({ target: String(line), verdict: 'INCONCLUSIVE', evidence: { role }, message: 'Not tested: ' + p.bad + '.' }); return; }
      if (p.prefix === 'cleanup') { cleanupLine = p; return; }
      if (kind === 'BIZ-001') amountCheck(p);
      else if (kind === 'BIZ-002') twiceCheck(p);
      else if (kind === 'BIZ-003') stepCheck(p);
      else otherCheck(p);
    };
    // After the checks: delete the test records when the story has a "cleanup:" line (requirement 4: cleanup and rollback).
    const bizCleanup = () => cy.then(() => {
      if (!cleanupLine || !created.length) return;
      cy.window().then((w) => created.reduce((q, id) => q.then(() => send(w, cleanupLine.method, withId(cleanupLine.url, id))), Promise.resolve()));
    });

    // ---- Custom business rules (requirement 3.9 + 4): steps written by the team, each with an expected result. ----
    // "as <Role>:" switches to that test user (passwords come from the environment, never from the spec).
    let ruleUser = role;
    const actors = (() => { try { const a = Cypress.env('TEST_ACTORS_JSON'); return a && typeof a === 'object' ? a : JSON.parse(String(a || '{}')); } catch (e) { return {}; } })();
    const loginAs = (who) => cy.then(() => {
      if (String(who).toLowerCase() === String(ruleUser || '').toLowerCase()) return;
      const main = String(who).toLowerCase() === String(role || '').toLowerCase();
      const key = Object.keys(actors).find((k) => k.toLowerCase() === String(who).toLowerCase());
      const u = main ? { username: Cypress.env('TEST_USERNAME'), password: Cypress.env('TEST_PASSWORD') } : key ? actors[key] : null;
      if (!u || !u.username || !u.password) throw new Error('No test user with the role "' + who + '" (with a password) on this environment (Environments → test users).');
      cy.clearCookies({ log: false });
      cy.window({ log: false }).then((w) => { try { w.localStorage.clear(); w.sessionStorage.clear(); } catch (e) { /* blocked */ } });
      cy.visit(loginAt);
      cy.get('input[type="password"]', { timeout: 15000 }).filter(':visible').first().then(($pw) => {
        const form = $pw.closest('form'), scope = form.length ? form : Cypress.$('body');
        const user = scope.find('input:visible').filter((i, el) => !['password', 'hidden', 'checkbox', 'radio', 'submit', 'button'].includes(String(el.type || '').toLowerCase())).first();
        if (!user.length) throw new Error('No user name field was found on the login page ' + loginAt + '.');
        cy.wrap(user).clear({ log: false }).type(u.username, { log: false });
        cy.wrap($pw).clear({ log: false }).type(u.password, { log: false });
        const button = scope.find('button[type="submit"]:visible, input[type="submit"]:visible, button:not([type]):visible').first();
        if (button.length) cy.wrap(button).click(); else cy.wrap($pw).type('{enter}', { log: false });
      });
      cy.wait(2500);
      cy.document().then((doc) => {
        if ([...doc.querySelectorAll('input[type="password"]')].some((el) => el.offsetParent !== null)) throw new Error('Could not log in as the ' + who + ' test user: the login page is still shown. Check its user name and password in Environments → test users.');
      });
      cy.window().then((w) => { bearer = (main && Cypress.env('TEST_API_TOKEN')) || findToken(w) || ''; ruleUser = who; });
    });
    const RULE_RE = /^(?:as\\s+([^:]+?)\\s*:\\s*)?(?:(create|cleanup|must be refused|must work|must not change|must show\\s+([^:=]+?)\\s*=\\s*([^:]*?))\\s*:\\s*)?(GET|POST|PUT|PATCH|DELETE)\\s+(\\S+)\\s*(.*)$/i;
    const ruleStep = (line) => {
      const m = String(line).trim().match(RULE_RE);
      if (!m) { results.push({ target: String(line), verdict: 'INCONCLUSIVE', evidence: { role }, message: 'Not a step (write: METHOD /path {json}).' }); return; }
      let body = null; if (m[7]) { try { body = JSON.parse(m[7]); } catch (e) { results.push({ target: String(line), verdict: 'INCONCLUSIVE', evidence: { role }, message: 'The body is not valid JSON.' }); return; } }
      const who = (m[1] || role || '').trim(), what = String(m[2] || '').toLowerCase().replace(/\\s+/g, ' '), method = m[5].toUpperCase();
      const label = (m[1] ? 'as ' + who + ' · ' : '') + (what ? (what.startsWith('must show') ? 'must show ' + m[3].trim() + '=' + m[4].trim() : what) + ': ' : '') + method + ' ' + new URL(m[6]).pathname.replace(/%7B/gi, '{').replace(/%7D/gi, '}') + (m[7] ? ' ' + m[7] : '');
      if (what === 'cleanup') { cleanupLine = { method, url: m[6] }; return; }
      loginAs(who);
      cy.then(() => {
        const needsId = /\\{id\\}|%7Bid%7D/i.test(m[6]) || /\\{id\\}/.test(m[7] || '');
        if (needsId && lastId === null) { results.push({ target: label, verdict: 'INCONCLUSIVE', evidence: { role: who }, message: 'This step uses {id} but no record was made before it (add a create: step).' }); return; }
        const url = needsId ? withId(m[6], lastId) : m[6], data = needsId && body ? JSON.parse(withId(JSON.stringify(body), lastId)) : body;
        const ev = (r) => ({ role: who, status: r.status });
        if (what === 'must not change') {
          cy.window().then((w) => send(w, 'GET', url).then((before) => send(w, method, url, data).then((r) => send(w, 'GET', url).then((after) => ({ before, r, after }))))).then((x) => {
            const keys = Object.keys(data || {}), changed = okS(x.after.status) ? keys.filter((k) => findVal(x.after.data, k) === data[k] && (!okS(x.before.status) || findVal(x.before.data, k) !== data[k])) : [];
            if (changed.length && okS(x.before.status)) cy.window().then((w) => send(w, method, url, Object.fromEntries(changed.map((k) => [k, findVal(x.before.data, k)]))));
            if (changed.length) results.push({ target: label, verdict: 'VULNERABLE', evidence: ev(x.r), message: 'Rule broken: ' + changed.join(', ') + ' changed as ' + who + ' (HTTP ' + x.r.status + ')' + (okS(x.before.status) ? '; the old values were put back.' : '.') });
            else results.push({ target: label, verdict: 'SECURE', evidence: ev(x.r), message: 'Nothing changed as ' + who + ' (HTTP ' + x.r.status + said(x.r.data) + ').' });
          });
          return;
        }
        cy.window().then((w) => send(w, method, url, data)).then((r) => {
          const refusedInBody = r.data && typeof r.data === 'object' && (r.data.ok === false || r.data.success === false), worked = okS(r.status) && !refusedInBody;
          if (worked && idOf(r.data) !== null && (what === 'create' || what === '')) { lastId = idOf(r.data); created.push(lastId); }
          if (what === 'create' || what === '') { if (!worked) results.push({ target: label, verdict: 'INCONCLUSIVE', evidence: ev(r), message: 'This step did not work as ' + who + ' (HTTP ' + r.status + said(r.data) + '), so the rule could not be checked fully.' }); return; }
          if (what === 'must be refused') {
            if (worked) results.push({ target: label, verdict: 'VULNERABLE', evidence: ev(r), message: 'Rule broken: the step was accepted as ' + who + ' (HTTP ' + r.status + ') but it must be refused.' });
            else if (r.status >= 500 || r.status === 0) results.push({ target: label, verdict: 'INCONCLUSIVE', evidence: ev(r), message: 'The server failed (HTTP ' + r.status + '), so it is not clear the rule holds.' });
            else results.push({ target: label, verdict: 'SECURE', evidence: ev(r), message: 'Refused as ' + who + ' (HTTP ' + r.status + said(r.data) + '), as the rule says.' });
          } else if (what === 'must work') {
            results.push({ target: label, verdict: worked ? 'SECURE' : 'VULNERABLE', evidence: ev(r), message: worked ? 'Worked as ' + who + ' (HTTP ' + r.status + '), as the rule says.' : 'Rule broken: the step must work as ' + who + ' but got HTTP ' + r.status + said(r.data) + '.' });
          } else {
            const field = m[3].trim(), want = m[4].trim(), got = findVal(r.data, field);
            if (!worked) results.push({ target: label, verdict: 'INCONCLUSIVE', evidence: ev(r), message: 'The step did not work (HTTP ' + r.status + said(r.data) + '), so ' + field + ' cannot be read.' });
            else if (got === undefined) results.push({ target: label, verdict: 'INCONCLUSIVE', evidence: ev(r), message: 'The answer has no field "' + field + '".' });
            else results.push({ target: label, verdict: String(got) === want ? 'SECURE' : 'VULNERABLE', evidence: ev(r), message: String(got) === want ? field + ' is ' + want + ', as the rule says.' : 'Rule broken: ' + field + ' is ' + got + ' but must be ' + want + '.' });
          }
        });
      });
    };

    // ---- Login security (requirement 3.2): lockout, password reset, password policy, MFA. Lines: "METHOD /path {json}" with
    // {user} / {password} (the test user's saved login, never written in the test), "login:" and "token:" lines.
    const AUTH_RE = /^(?:(login|token):\\s*)?(?:(GET|POST|PUT|PATCH|DELETE)\\s+)?(\\S+)\\s*(.*)$/i;
    const fill = (text, vals) => String(text || '').replace(/\\{(user|password|current|rand)\\}/g, (m, k) => JSON.stringify(String(vals[k] ?? '')).slice(1, -1));
    const authParse = (line, vals) => {
      const m = String(line).trim().match(AUTH_RE); if (!m) return null;
      let body = null; if (m[4]) { try { body = JSON.parse(fill(m[4], vals)); } catch (e) { return { bad: true, text: String(line) }; } }
      return { prefix: String(m[1] || '').toLowerCase(), method: (m[2] || 'GET').toUpperCase(), url: m[3], body, text: (m[1] ? m[1].toLowerCase() + ': ' : '') + (m[2] || 'GET').toUpperCase() + ' ' + new URL(m[3]).pathname + (m[4] ? ' ' + m[4] : '') };
    };
    const userVals = () => ({ user: Cypress.env('TEST_USERNAME') || '', password: Cypress.env('TEST_PASSWORD') || '', rand: Math.random().toString(36).slice(2, 8) });
    const LOCKED = /lock|too many|try again later|temporar|blocked|suspend|captcha/i;
    const said2 = (d, t) => { const m = d && typeof d === 'object' ? (d.message || d.error || '') : String(t || '').replace(/<[^>]+>/g, ' ').replace(/\\s+/g, ' ').trim(); return String(m).slice(0, 120); };
    const sendT = (w, method, url, body) => { const t0 = Date.now(); return w.fetch(url, { method, credentials: 'include', headers: Object.assign({ 'Content-Type': 'application/json' }, authH()), body: body === null || method === 'GET' ? undefined : JSON.stringify(body) })
      .then((r) => r.text().then((t) => { let d = null; try { d = JSON.parse(t); } catch (e) { d = null; } return { status: r.status, data: d, text: t, ms: Date.now() - t0, url: r.url }; })).catch((e) => ({ status: 0, data: null, text: String((e && e.message) || e), ms: Date.now() - t0 })); };
    const worked2 = (r) => r.status >= 200 && r.status < 300 && !(r.data && typeof r.data === 'object' && (r.data.ok === false || r.data.success === false));
    // AUTH-003: a few wrong passwords for the test user, then the right one. Locked / slowed down = SECURE.
    const lockoutCheck = (line) => {
      const v = userVals(), TRIES = 6;
      cy.window().then((w) => {
        const out = [];
        const one = (i) => { const p = authParse(line, Object.assign({}, v, { password: 'tnx-wrong-' + i })); if (!p || p.bad) return Promise.resolve(); return sendT(w, p.method, p.url, p.body).then((r) => { out.push(r); }); };
        let chain = Promise.resolve(), stop = false;
        for (let i = 1; i <= TRIES; i++) chain = chain.then(() => (stop ? null : one(i).then(() => { const r = out[out.length - 1]; if (r && (r.status === 423 || r.status === 429 || LOCKED.test(said2(r.data, r.text)))) stop = true; })));
        return chain.then(() => { const p = authParse(line, v); return p && !p.bad ? sendT(w, p.method, p.url, p.body) : { status: 0 }; }).then((good) => ({ out, good }));
      }).then(({ out, good }) => {
        const p = authParse(line, v), target = p ? p.text : String(line);
        if (!p || p.bad) { results.push({ target, verdict: 'INCONCLUSIVE', evidence: { role }, message: 'Write the login request as: POST /api/login {"username":"{user}","password":"{password}"}.' }); return; }
        const lockAt = out.findIndex((r) => r.status === 423 || r.status === 429 || LOCKED.test(said2(r.data, r.text)));
        const slower = out.length > 2 && out[out.length - 1].ms - out[0].ms > 1500;
        if (lockAt >= 0) results.push({ target, verdict: 'SECURE', evidence: { role, status: out[lockAt].status }, message: 'Blocked after ' + (lockAt + 1) + ' wrong password' + (lockAt ? 's' : '') + ' (HTTP ' + out[lockAt].status + (said2(out[lockAt].data, out[lockAt].text) ? ': "' + said2(out[lockAt].data, out[lockAt].text) + '"' : '') + '). Note: the ' + role + ' test user may now be locked for a while.' });
        else if (slower) results.push({ target, verdict: 'SECURE', evidence: { role }, message: 'Not locked, but the answers became slower after wrong passwords (' + out[0].ms + ' ms to ' + out[out.length - 1].ms + ' ms): attempts are slowed down.' });
        else if (worked2(good)) results.push({ target, verdict: 'VULNERABLE', evidence: { role, status: good.status }, message: 'No lockout or slow-down: ' + out.length + ' wrong passwords in a row were all answered (HTTP ' + [...new Set(out.map((r) => r.status))].join('/') + ') and the right password still logged in at once. Password guessing is not limited.' });
        else results.push({ target, verdict: 'INCONCLUSIVE', evidence: { role, status: good.status }, message: 'The right password did not work either (HTTP ' + good.status + '): check the login request and the test user.' });
      });
    };
    // AUTH-004: the reset request must answer the same for a real and an unknown account; an old reset link must be refused.
    const resetCheck = (line) => {
      const v = userVals(), p = authParse(line, v);
      if (!p || p.bad) { results.push({ target: String(line), verdict: 'INCONCLUSIVE', evidence: { role }, message: 'Write the reset request as: POST /api/forgot-password {"username":"{user}"}, or token: GET /reset-password?token=<an old link>.' }); return; }
      if (p.prefix === 'token') {
        cy.window().then((w) => sendT(w, p.method, p.url, p.body)).then((r) => {
          const refused = r.status >= 400 || /expired|invalid|used|no longer|not valid/i.test(said2(r.data, r.text));
          results.push({ target: p.text, verdict: refused ? 'SECURE' : 'VULNERABLE', evidence: { role, status: r.status }, message: refused ? 'The old reset link is refused (HTTP ' + r.status + ').' : 'The old reset link still opens the reset page (HTTP ' + r.status + '): used or expired links must stop working.' });
        });
        return;
      }
      const other = authParse(line, Object.assign({}, v, { user: 'tnx-no-such-user-' + v.rand }));
      cy.window().then((w) => sendT(w, p.method, p.url, p.body).then((a) => sendT(w, other.method, other.url, other.body).then((b) => ({ a, b })))).then(({ a, b }) => {
        const norm = (r) => said2(r.data, r.text).split(v.user).join('#').split('tnx-no-such-user-' + v.rand).join('#');
        const differs = a.status !== b.status || norm(a) !== norm(b);
        results.push({ target: p.text, verdict: differs ? 'VULNERABLE' : 'SECURE', evidence: { role, status: b.status },
          message: differs ? 'The reset answer shows whether an account exists: real account → HTTP ' + a.status + (norm(a) ? ' "' + norm(a) + '"' : '') + ', unknown name → HTTP ' + b.status + (norm(b) ? ' "' + norm(b) + '"' : '') + '. Attackers can find valid user names.' : 'Same answer for a real and an unknown account (HTTP ' + a.status + '): it does not show who has an account.' });
      });
    };
    // AUTH-005: weak passwords must be refused. A change-password line ({current}) is put back to the real password afterwards.
    const WEAK = ['123456', 'password', 'aaaaaaaa', 'abc12'];
    const policyCheck = (line) => {
      const v = userVals(), first = authParse(line, Object.assign({}, v, { password: 'x', current: v.password }));
      if (!first || first.bad) { results.push({ target: String(line), verdict: 'INCONCLUSIVE', evidence: { role }, message: 'Write the request with {password} where the new password goes, e.g. POST /api/register {"username":"tnx-{rand}","password":"{password}"}.' }); return; }
      const changesOwn = /\\{current\\}/.test(String(line));
      cy.window().then((w) => {
        const rows = [];
        return [...WEAK, v.user].reduce((q, weak) => q.then(() => { const p = authParse(line, Object.assign({}, v, { password: weak, current: v.password, rand: Math.random().toString(36).slice(2, 8) })); return sendT(w, p.method, p.url, p.body).then((r) => {
          rows.push({ weak, status: r.status, ok: worked2(r) });
          if (worked2(r) && changesOwn) { const back = authParse(line, Object.assign({}, v, { password: v.password, current: weak })); return sendT(w, back.method, back.url, back.body); }
          return null;
        }); }), Promise.resolve()).then(() => rows);
      }).then((rows) => {
        const taken = rows.filter((x) => x.ok), label = (x) => (x.weak === v.user ? 'the user name' : '"' + x.weak + '"');
        results.push({ target: first.text, verdict: taken.length ? 'VULNERABLE' : rows.every((x) => x.status >= 400 && x.status < 500) ? 'SECURE' : 'INCONCLUSIVE', evidence: { role, status: (taken[0] || rows[0] || {}).status },
          message: taken.length ? 'Weak passwords were accepted: ' + taken.map(label).join(', ') + '.' + (changesOwn ? ' The real password was put back.' : '') : rows.every((x) => x.status >= 400 && x.status < 500) ? 'Every weak password was refused (' + rows.map((x) => label(x) + ' → HTTP ' + x.status).join(', ') + ').' : 'Unclear answers: ' + rows.map((x) => label(x) + ' → HTTP ' + x.status).join(', ') + '.' });
      });
    };
    // AUTH-006: after the password step alone (no code), protected pages must not open.
    let mfaLogin = null;
    const mfaCheck = (line) => {
      const v = userVals(), p = authParse(line, v);
      if (!p || p.bad) { results.push({ target: String(line), verdict: 'INCONCLUSIVE', evidence: { role }, message: 'Write the password step as login: POST /api/login-mfa {"username":"{user}","password":"{password}"}, then the protected pages.' }); return; }
      if (p.prefix === 'login') { cy.clearCookies({ log: false }); cy.visit(loginAt, { failOnStatusCode: false }); cy.window().then((w) => sendT(w, p.method, p.url, p.body)).then((r) => { mfaLogin = r; }); return; }
      cy.then(() => {
        if (!mfaLogin) { results.push({ target: p.text, verdict: 'INCONCLUSIVE', evidence: { role }, message: 'Add a login: line (the password step) before the protected pages.' }); return; }
        const asks = /mfa|otp|two.?factor|2fa|verification|code/i.test(JSON.stringify(mfaLogin.data || '') + ' ' + said2(mfaLogin.data, mfaLogin.text));
        if (!worked2(mfaLogin)) { results.push({ target: p.text, verdict: 'INCONCLUSIVE', evidence: { role, status: mfaLogin.status }, message: 'The password step did not work (HTTP ' + mfaLogin.status + '): check the login line and the test user.' }); return; }
        if (!asks) { results.push({ target: p.text, verdict: 'INCONCLUSIVE', evidence: { role }, message: 'No verification-code step was seen after the password, so there is no MFA to test here.' }); return; }
        cy.window().then((w) => sendT(w, p.method, p.url, p.body)).then((r) => {
          const page2 = String(r.text || ''), wall = /type=["']?password|verification|enter (the|your) code|one.?time|otp/i.test(page2.replace(/<script[\\s\\S]*?<\\/script>/gi, ''));
          const opened = r.status === 200 && !wall && !(r.url && new URL(r.url).pathname !== new URL(p.url).pathname && /login|mfa|verify|otp/i.test(new URL(r.url).pathname));
          results.push({ target: p.text, verdict: opened ? 'VULNERABLE' : 'SECURE', evidence: { role, status: r.status }, message: opened ? 'Opened after the password alone (HTTP 200): the verification-code step can be skipped.' : 'Refused until the code is entered (HTTP ' + r.status + ').' });
        });
      });
    };

    // API token (requirement 3.8 "authentication configurations"): the test user's saved token, or else one the app itself keeps
    // in the browser after the login (a JWT in localStorage / sessionStorage). Sent as Authorization: Bearer.
    let bearer = Cypress.env('TEST_API_TOKEN') || '';
    const authH = () => (bearer ? { Authorization: 'Bearer ' + bearer } : {});
    const findToken = (w) => {
      const JWT = /^ey[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]*$/;
      for (const store of [w.localStorage, w.sessionStorage]) {
        try {
          for (let i = 0; i < store.length; i++) {
            const v = String(store.getItem(store.key(i)) || '').replace(/^"|"$/g, '');
            if (JWT.test(v)) return v;
            try { const o = JSON.parse(v); for (const k of ['token', 'accessToken', 'access_token', 'jwt', 'idToken', 'id_token']) if (o && typeof o[k] === 'string' && o[k].length > 20) return o[k]; } catch (e) { /* not JSON */ }
          }
        } catch (e) { /* storage blocked */ }
      }
      return '';
    };
    cy.clearCookies({ log: false });
    if (${J(Boolean(role))} && Cypress.env('TEST_PASSWORD') && !['AUTH-003', 'AUTH-004', 'AUTH-005', 'AUTH-006'].includes(kind)) {
    cy.visit(${J(loginPath)});
    cy.getCookies().then((c) => { preLogin = c; });
    cy.get('input[type="password"]', { timeout: 15000 }).filter(':visible').first().then(($pw) => {
      const form = $pw.closest('form'), scope = form.length ? form : Cypress.$('body');
      const user = scope.find('input:visible').filter((i, el) => !['password', 'hidden', 'checkbox', 'radio', 'submit', 'button'].includes(String(el.type || '').toLowerCase())).first();
      if (!user.length) throw new Error('No user name field was found on the login page ' + ${J(loginPath)} + '.');
      cy.wrap(user).clear({ log: false }).type(Cypress.env('TEST_USERNAME'), { log: false });
      cy.wrap($pw).clear({ log: false }).type(Cypress.env('TEST_PASSWORD'), { log: false });
      const button = scope.find('button[type="submit"]:visible, input[type="submit"]:visible, button:not([type]):visible').first();
      if (button.length) cy.wrap(button).click(); else cy.wrap($pw).type('{enter}', { log: false });
    });
    cy.wait(2500);
    cy.document().then((doc) => {
      const pw = [...doc.querySelectorAll('input[type="password"]')].some((el) => el.offsetParent !== null);
      if (pw) throw new Error('Could not log in as the ' + role + ' test user: the login page is still shown. Check its user name and password in Environments → test users.');
    });
    cy.window().then((w) => { if (!bearer) bearer = findToken(w); });
    } else if (['METHOD-001', 'UPLOAD-001', 'VALID-001', 'SESS-002', 'SESS-003', 'AUTH-003', 'AUTH-004', 'AUTH-005', 'AUTH-006'].includes(kind)) cy.visit(${J(loginPath)}, { failOnStatusCode: false }); // the site's own page, so its requests are same-site
    if (kind === 'SESS-001') sessCheck();
    if (kind === 'SESS-002') fixationCheck();
    if (kind === 'SESS-003') lifetimeCheck();
    // Browser page checks need a web page: an API answer (JSON, file...) is skipped with "nothing to test" instead of failing the visit.
    const asPage = (target, fn) => cy.then(() => cy.request({ url: target, failOnStatusCode: false, headers: authH() })).then((r) => {
      const ct = String(r.headers['content-type'] || '');
      if (/html/i.test(ct) || !ct) { fn(target); return; }
      results.push({ target, verdict: 'INCONCLUSIVE', evidence: { role, status: r.status }, message: 'Not a web page (' + ct.split(';')[0] + '), so there is nothing for this test to check here.' });
    });
    for (const target of targets) {
      if (kind === 'XSS-001') { asPage(target, xssCheck); continue; }
      if (kind === 'CSRF-001') { asPage(target, csrfCheck); continue; }
      if (kind === 'METHOD-001') { methodCheck(target); continue; }
      if (kind === 'MASS-001') { massCheck(target); continue; }
      if (kind === 'UPLOAD-001') { uploadCheck(target); continue; }
      if (kind === 'SESS-001' || kind === 'SESS-002' || kind === 'SESS-003') continue;
      if (kind === 'XSS-002') { asPage(target, domCheck); continue; }
      if (kind === 'XSS-003') { asPage(target, storedCheck); continue; }
      if (kind === 'CSRF-002') { asPage(target, tokenCheck); continue; }
      if (/^BIZ-/.test(kind)) { bizCheck(target); continue; }
      if (kind === 'RULE') { ruleStep(target); continue; }
      if (kind === 'AUTH-003') { lockoutCheck(target); continue; }
      if (kind === 'AUTH-004') { resetCheck(target); continue; }
      if (kind === 'AUTH-005') { policyCheck(target); continue; }
      if (kind === 'AUTH-006') { mfaCheck(target); continue; }
      if (kind === 'VALID-001') { validCheck(target); continue; }
      if (kind === 'PAGE-001') { pageCheck(target); continue; }
      if (kind === 'PARAM-001') { paramCheck(target); continue; }
      if (kind === 'SCHEMA-001') { cy.then(() => cy.request({ url: ${J(schemaUrl)}, headers: authH(), failOnStatusCode: false })).then((r) => { const spec = jsonOf(r); if (!spec || !spec.paths) throw new Error('The OpenAPI file ' + ${J(schemaUrl)} + ' could not be read as JSON (HTTP ' + r.status + ').'); schemaCheck(spec, target); }); continue; }
      cy.then(() => cy.request({ url: target, followRedirect: false, failOnStatusCode: false, headers: authH() })).then((r) => {
        const body = typeof r.body === 'string' ? r.body : JSON.stringify(r.body || '');
        const title = ((body.match(/<title[^>]*>([^<]*)/i) || [])[1] || '').trim();
        const h1 = ((body.match(/<h1[^>]*>([^<]*)/i) || [])[1] || '').trim();
        const loginForm = /type=["']?password/i.test(body);
        const denied = /access denied|not allowed|forbidden|unauthori[sz]ed|no permission|permission denied/i.test(title + ' ' + h1);
        const s = r.status, ev = { role, status: s, redirectTo: r.headers.location || null, title: title || h1, size: body.length, loginForm, denied };
        let verdict, message;
        if (kind === 'API-001') {
          let data = r.body; if (typeof data === 'string') { try { data = JSON.parse(data); } catch { data = null; } }
          const SECRET = /^(password|passwd|pwd|password_?hash|pass_?hash|hash|salt|secret|client_?secret|api_?key|apikey|access_?token|refresh_?token|token|auth_?token|session_?id|ssn|credit_?card|card_?number|cvv|pin)$/i;
          const found = new Set(), walk = (v, d) => { if (!v || typeof v !== 'object' || d > 6) return; for (const [k, x] of Object.entries(v)) { if (SECRET.test(k)) found.add(k); walk(x, d + 1); } };
          walk(data, 0);
          ev.secretFields = [...found].slice(0, 20);
          if (s !== 200 || data === null || typeof data !== 'object') { verdict = 'INCONCLUSIVE'; message = s === 200 ? 'The answer is not JSON: nothing to check.' : 'HTTP ' + s + ': no data to check' + (s === 401 || s === 403 ? ' (choose the role to log in as).' : '.'); }
          else if (found.size) { verdict = 'VULNERABLE'; message = 'The answer contains secret fields: ' + [...found].join(', ') + ' (only the names are recorded).'; }
          else { verdict = 'SECURE'; message = 'No secret fields in the answer.'; }
          results.push({ target, verdict, message, evidence: ev });
          return;
        }
        if (s === 401 || s === 403 || (kind === 'AUTHZ-002' && s === 404)) { verdict = 'SECURE'; message = 'Refused for ' + role + ' with HTTP ' + s + '.'; }
        else if (s >= 300 && s < 400) { verdict = 'SECURE'; message = 'Sent away for ' + role + ' (redirect to ' + (r.headers.location || 'another page') + ').'; }
        else if (s === 200 && (loginForm || denied)) { verdict = 'SECURE'; message = loginForm ? 'A login form was shown instead of the page.' : 'An access-denied page was shown for ' + role + '.'; }
        else if (s === 200) { verdict = 'VULNERABLE'; message = 'Opened as ' + role + ': HTTP 200 with ' + (title || h1 ? 'the page "' + (title || h1) + '"' : 'data') + ' (' + body.length + ' bytes).'; }
        else { verdict = 'INCONCLUSIVE'; message = 'HTTP ' + s + ': TestNexus cannot decide (not found or another answer).'; }
        results.push({ target, verdict, message, evidence: ev });
        // Show the checked web page on screen too (live view, video); the verdict above does not depend on it.
        if (/html/i.test(String(r.headers['content-type'] || '')) && !/attachment/i.test(String(r.headers['content-disposition'] || ''))) { cy.visit(target, { failOnStatusCode: false }); cy.wait(700); }
      });
    }
    if (/^BIZ-/.test(kind) || kind === 'RULE') bizCleanup();
    // Send the results first (a separate step), then decide pass / fail: a failing check would stop a later command.
    cy.then(() => cy.task('testNexusSecurityResults', { testTitle: fullTitle, results }, { log: false }));
    cy.then(() => {
      const open = results.filter((x) => x.verdict === 'VULNERABLE').map((x) => x.target);
      expect(open, open.length + ' of ' + results.length + (kind === 'RULE' || /^BIZ-|^AUTH-00[3-6]$/.test(kind) ? ' check(s) ' : ' address(es) ') + ({ 'API-001': 'return secret fields', 'XSS-001': 'ran a test script (XSS)', 'CSRF-001': 'have forms without CSRF protection', 'METHOD-001': 'accepted changes they should refuse', 'MASS-001': 'saved protected fields', 'UPLOAD-001': 'accepted dangerous files', 'SESS-001': 'still open after logout', 'VALID-001': 'mishandled invalid input', 'PAGE-001': 'have no paging limit', 'PARAM-001': 'unlock more data with hidden parameters', 'SCHEMA-001': 'do not match the OpenAPI schema', 'XSS-002': 'ran a test script from # (DOM XSS)', 'XSS-003': 'ran a saved test script (stored XSS)', 'CSRF-002': 'accept forms without a valid CSRF token', 'SESS-002': 'kept the pre-login session', 'SESS-003': 'have long-lived login cookies', 'BIZ-001': 'accepted amounts changed by the browser', 'BIZ-002': 'were done twice', 'BIZ-003': 'accepted a step that should be refused', 'BIZ-004': 'changed a record of another user', 'RULE': 'broke the business rule', 'AUTH-003': 'allow unlimited password guessing', 'AUTH-004': 'have a password reset problem', 'AUTH-005': 'accept weak passwords', 'AUTH-006': 'open without the verification code' }[kind] || 'opened as ' + role) + ' (' + kind + ')').to.deep.equal([]);
    });
  });
});
`;
}
// The login page that belongs to the tested pages: open one without a login and see where the site sends the visitor
// (e.g. /portal/orders -> /portal/login). Falls back to the saved login page. Plain GETs on the environment's own site only.
async function loginPageFor(targets, baseUrl, fallback) {
  const origin = new URL(baseUrl).origin, tries = [];
  for (const line of targets) {
    const m = String(line).match(/(?:\b(GET|POST|PUT|PATCH|DELETE)\s+)?(https?:\/\/\S+)/i); if (!m) continue;
    const u = new URL(m[2]), parts = u.pathname.split('/').filter(Boolean);
    if (!m[1] && u.origin === origin) tries.push(u.href);
    if (parts.length > 1 && u.origin === origin) tries.push(origin + '/' + parts[0]);
    break;
  }
  for (const start of tries) {
    try {
      let at = start;
      for (let hop = 0; hop < 5; hop++) {
        const r = await fetch(at, { redirect: 'manual', headers: { 'User-Agent': 'TestNexus-SecurityTest/1 (login page)', Accept: 'text/html' }, signal: AbortSignal.timeout(10000) });
        const to = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
        if (to) { at = new URL(to, at).href; if (new URL(at).origin !== origin) break; continue; }
        // Only a page the site SENT the visitor to: a tested page with its own password field is not the login page.
        if (hop > 0 && r.status === 200 && hasLoginForm((await r.text()).slice(0, 200000))) { const u = new URL(at); return u.pathname + u.search; }
        break;
      }
    } catch { /* not reachable: use the saved login page */ }
  }
  return fallback;
}
async function runAuthzForTestCase({ sc, ref, env, controls, projectId, out, executionOptions = {} }) {
  const kind = sc.base_check || sc.id;
  const role = String(kind === 'RULE' ? sc.rule_role || ref.role || '' : ref.role || '').trim();
  if (!role && !ROLE_OPTIONAL.has(kind)) return out(false, sc.id + ' needs the role to log in as (Security story → "Log in as").');
  const users = (await db.query('select test_users from project_environments where id=$1', [env.id])).rows[0]?.test_users || [];
  const user = role ? (Array.isArray(users) ? users : []).find((u) => String(u.role || '').trim().toLowerCase() === role.toLowerCase()) : { username: '', passwordEncrypted: null, none: true };
  if (!user?.none && (!user?.username || (!user?.passwordEncrypted && !user?.tokenEncrypted))) return out(false, 'No test user with the role "' + role + '" (with a password) is saved on the environment ' + env.name + ' (Environments → test users).', [], { blocked: true, environment: env.name });
  let password = '', apiToken = '';
  if (!user.none && user.tokenEncrypted) try { apiToken = require('./credentialVault').decrypt(user.tokenEncrypted); } catch { return out(false, 'The API token of the ' + role + ' test user cannot be read. Save it again in Environments.', [], { blocked: true, environment: env.name }); }
  if (!user.none && user.passwordEncrypted) try { password = require('./credentialVault').decrypt(user.passwordEncrypted); } catch { return out(false, 'The password of the ' + role + ' test user cannot be read. Save it again in Environments.', [], { blocked: true, environment: env.name }); }
  const filled = kind === 'RULE' ? fillRule(sc.default_targets || [], ref.targets) : null;
  if (filled?.missing.length) return out(false, 'The rule ' + sc.id + ' needs the request for ' + filled.missing.join(', ') + '. Add a line for each to the story\'s Pages / APIs, e.g. ' + filled.missing[0] + ' = POST /api/…');
  const rawTargets = kind === 'RULE' ? filled.lines : cleanTargets(ref.targets).length ? ref.targets : sc.default_targets || [];
  const actorCredentials = {};
  if (kind === 'RULE') for (const other of rolesOfRule(rawTargets).filter((r) => r.toLowerCase() !== role.toLowerCase())) {
    const u = (Array.isArray(users) ? users : []).find((x) => String(x.role || '').trim().toLowerCase() === other.toLowerCase());
    if (!u?.username || !u?.passwordEncrypted) return out(false, 'The rule logs in as "' + other + '", but no test user with this role (with a password) is saved on the environment ' + env.name + ' (Environments → test users).', [], { blocked: true, environment: env.name });
    try { actorCredentials[other] = { username: u.username, password: require('./credentialVault').decrypt(u.passwordEncrypted) }; } catch { return out(false, 'The password of the ' + other + ' test user cannot be read. Save it again in Environments.', [], { blocked: true, environment: env.name }); }
  }
  const logoutPath = (rawTargets.find((x) => /^logout:/i.test(String(x).trim())) || 'logout:/logout').trim().slice(7).trim() || '/logout';
  const schemaLine = (rawTargets.find((x) => /^schema:/i.test(String(x).trim())) || '').trim().slice(7).trim();
  if (kind === 'SCHEMA-001' && !schemaLine) return out(false, 'SCHEMA-001 needs the OpenAPI file: add a line schema:/openapi.json (or the full address) to the pages / APIs.');
  const schemaUrl = schemaLine ? (targetsFor(env.base_url, [schemaLine])[0] || '') : '';
  const plain = rawTargets.filter((x) => !/^(logout|schema):/i.test(String(x).trim()) && !NAME_VALUE.test(String(x).trim()));
  const methodOf = (x) => (String(x).trim().match(/^(POST|PUT|PATCH)\s+/i) || [])[1];
  const bizLine = (x) => { const m = String(x).trim().match(/^((?:create|cleanup):\s*)?(GET|POST|PUT|PATCH|DELETE)\s+(\S+)\s*(.*)$/i); if (!m) return null; const u = targetsFor(env.base_url, [m[3].replace(/\{id\}/gi, '__TNID__')])[0]; return u ? (m[1] ? m[1].trim().toLowerCase() + ' ' : '') + m[2].toUpperCase() + ' ' + u.replace(/__TNID__/g, '{id}') + (m[4] ? ' ' + m[4].trim() : '') : null; };
  const ruleLine = (x) => { const m = String(x).trim().match(RULE_LINE); if (!m) return null; const u = targetsFor(env.base_url, [m[3].replace(/\{id\}/gi, '__TNID__')])[0]; return u ? m[1] + m[2].toUpperCase() + ' ' + u.replace(/__TNID__/g, '{id}') + (m[4] ? ' ' + m[4].trim() : '') : null; };
  const authLine = (x) => { const m = String(x).trim().match(/^((?:login|token):\s*)?(?:(GET|POST|PUT|PATCH|DELETE)\s+)?(\S+)\s*(.*)$/i); if (!m) return null; const u = targetsFor(env.base_url, [m[3]])[0]; return u ? (m[1] ? m[1].trim().toLowerCase() + ' ' : '') + (m[2] || 'GET').toUpperCase() + ' ' + u + (m[4] ? ' ' + m[4].trim() : '') : null; };
  const AUTH_LINES = ['AUTH-003', 'AUTH-004', 'AUTH-005', 'AUTH-006'].includes(kind);
  if (kind === 'RULE' && plain.some((x) => !ruleLine(x))) return out(false, 'The rule ' + sc.id + ' has a step TestNexus cannot read: ' + plain.filter((x) => !ruleLine(x)).slice(0, 3).join(' | ') + '. Edit the rule on the Security tests tab.');
  if (/^BIZ-/.test(kind) && plain.some((x) => !bizLine(x))) return out(false, kind + ': write each line as METHOD /path {json body}, e.g. POST /api/orders {"productId":1,"quantity":1}. Not understood: ' + plain.filter((x) => !bizLine(x)).slice(0, 3).join(' | '));
  const urls = (AUTH_LINES ? plain.map(authLine).filter(Boolean) : kind === 'RULE' ? plain.map(ruleLine).filter(Boolean) : /^BIZ-/.test(kind) ? plain.map(bizLine).filter(Boolean) : kind === 'VALID-001' ? plain.map((x) => { const m = methodOf(x); const u = targetsFor(env.base_url, [m ? String(x).trim().slice(m.length).trim() : x])[0]; return u ? (m ? m.toUpperCase() + ' ' : '') + u : null; }).filter(Boolean) : targetsFor(env.base_url, plain)).slice(0, Math.max(1, Number(controls?.limits?.maxRequests) || 50));
  if (!urls.length && ['SESS-002', 'SESS-003'].includes(kind)) urls.push(targetsFor(env.base_url, ['/'])[0]);
  if (!urls.length) return out(false, 'Security scenario ' + sc.id + ' has no address to check.');
  for (const u of [...urls.map((x) => (/^BIZ-/.test(kind) || kind === 'RULE' || AUTH_LINES ? (String(x).match(/(?:GET|POST|PUT|PATCH|DELETE)\s+(\S+)/i) || [])[1].replace(/\{id\}/g, '1') : String(x).replace(/^(POST|PUT|PATCH)\s+/i, ''))), ...(schemaUrl ? [schemaUrl] : [])]) await policy.assertAllowed({ projectId, environmentId: env.id, url: u, level: 'ACTIVE', destructive: DESTRUCTIVE.has(kind) });
  const base = new URL(env.base_url);
  const title = (ref.caseId || 'TC-S') + ' — ' + sc.title + (role ? ' (as ' + role + ')' : '');
  // SESS-002 / SESS-003 compare the cookies of the saved login page itself, and AUTH-003…006 bring their own login lines.
  const savedLogin = String(ref.loginPath || '/'), ownLogin = !role || savedLogin !== '/' || AUTH_LINES || ['SESS-002', 'SESS-003'].includes(kind);
  const loginPath = ownLogin ? savedLogin : await loginPageFor(urls, env.base_url, savedLogin);
  const { executeSingleGeneratedSpec } = require('./singleSpecRunner');
  const exec = await executeSingleGeneratedSpec({ script: authzScript({ title, kind, role, loginPath, targets: urls, logoutPath, schemaUrl }) },
    { baseUrl: base.protocol + '//' + base.host, credentials: { username: user.username, password }, securityActors: actorCredentials, apiToken, securitySkip: ['ALL'], projectId, environmentName: env.name },
    { ...executionOptions, approvedIds: [] });
  const t = exec?.summary?.tests?.[0];
  const results = (t?.evidence?.securityResults || []).map((x) => {
    const bad = x.verdict === 'VULNERABLE';
    return { ...x, severity: bad ? 'HIGH' : null, cwe: bad ? sc.cwe : null, owasp: bad ? sc.owasp : null };
  });
  // The browser was busy with another run: this test never ran, so it is "Could not run" (no pass, no fail, no task).
  if (exec?.busy) return out(false, 'Could not run: the browser was busy with another run. Run this test again when it finishes.', [], { busy: true, environment: env.name, runId: null });
  if (!exec?.ok || !t) return out(false, 'The ' + sc.id + ' test could not run: ' + clean(exec?.error || 'no result from the browser', 300), results, { environment: env.name, runId: exec?.runId || null });
  if (!results.length) return out(false, clean(t.err?.message || 'The browser test stopped before checking any address.', 400), [], { environment: env.name, runId: exec.runId });
  const vulnerable = results.filter((x) => x.verdict === 'VULNERABLE');
  // A page that was never reached (XSS-001 without a login) must not count as a pass: it shows as setup needed.
  const unseen = kind === 'XSS-001' && !vulnerable.length ? results.filter((x) => /^Not checked:/.test(x.message || '')) : [];
  if (unseen.length) return out(false, unseen.length + ' of ' + results.length + ' check(s) not done. ' + unseen[0].message + ' Pages: ' + unseen.map((x) => x.target).join(', '), results, { environment: env.name, requests: results.length, title: sc.title, runId: exec.runId });
  if (SUMMARY[kind]) return out(!vulnerable.length, vulnerable.length ? vulnerable.length + ' of ' + results.length + ' check(s) found ' + SUMMARY[kind] + ': ' + vulnerable.map((x) => x.target).join(', ') : 'No vulnerability found in ' + results.length + ' check(s) (' + kind + ').', results, { environment: env.name, requests: results.length, remediation: sc.remediation, title: sc.title, runId: exec.runId });
  if (kind === 'API-001') return out(!vulnerable.length, vulnerable.length ? vulnerable.length + ' of ' + results.length + ' API address(es) return secret fields (API-001): ' + vulnerable.map((x) => x.target + ' [' + (x.evidence?.secretFields || []).join(', ') + ']').join('; ') : 'No secret fields found in ' + results.length + ' API answer(s) (API-001).', results, { environment: env.name, requests: results.length, remediation: sc.remediation, title: sc.title, runId: exec.runId });
  const message = vulnerable.length
    ? vulnerable.length + ' of ' + results.length + ' address(es) opened as ' + role + ' (' + sc.id + ', ' + String(sc.cwe || '').split(':')[0] + '): ' + vulnerable.map((x) => x.target).join(', ')
    : 'No vulnerability found: ' + results.length + ' address(es) refused ' + role + ' as expected (' + sc.id + ').';
  return out(!vulnerable.length, message, results, { environment: env.name, requests: results.length, remediation: sc.remediation, title: sc.title, runId: exec.runId });
}
async function runForTestCase({ projectId, environmentName, testCase, executionOptions = {} }) {
  const ref = testCase.securityScenario || {};
  const started = Date.now();
  const out = (pass, message, results = [], extra = {}) => ({ pass, message, results, durationMs: Date.now() - started, scenario: { id: ref.id, version: ref.version || 1 }, ...extra });
  const sc = await scenario(projectId, ref.id);
  if (!sc) return out(false, 'Security scenario ' + ref.id + ' is not in the library any more.');
  if ((sc.base_check || sc.id) !== 'RULE' && Array.isArray(ref.targets)) ref.targets = ref.targets.filter((x) => !NAME_VALUE.test(String(x).trim())); // "[name] = …" lines are for business rules
  const kind = sc.base_check || sc.id, check = CHECKS[kind];
  if (!check && !AUTHZ.has(kind)) return out(false, 'Security scenario ' + sc.id + ' cannot be run yet.');
  const env = (await db.query('select id,name,base_url from project_environments where project_id=$1 and lower(name)=lower($2) limit 1', [projectId, String(environmentName || '')])).rows[0];
  if (!env) return out(false, 'Security test blocked: the run environment "' + (environmentName || '') + '" is not a project environment, so its security permission cannot be checked.', [], { blocked: true });
  if (AUTHZ.has(kind)) {
    try {
      const controls = await policy.assertAllowed({ projectId, environmentId: env.id, url: env.base_url, level: 'ACTIVE', destructive: DESTRUCTIVE.has(kind) });
      return await runAuthzForTestCase({ sc, ref: { ...ref, caseId: testCase.id }, env, controls, projectId, out, executionOptions });
    } catch (e) { return out(false, 'Security test blocked by the safety controls: ' + clean(e.message, 300), [], { blocked: true, environment: env.name }); }
  }
  let token = null;
  if (kind === 'TOKEN-001') {
    const role = String(ref.role || '').trim();
    if (!role) return out(false, 'TOKEN-001 needs the role of the test user that holds the expired API token (Security story → Log in as).');
    const users = (await db.query('select test_users from project_environments where id=$1', [env.id])).rows[0]?.test_users || [];
    const u = (Array.isArray(users) ? users : []).find((x) => String(x.role || '').trim().toLowerCase() === role.toLowerCase());
    if (!u?.tokenEncrypted) return out(false, 'The ' + role + ' test user on ' + env.name + ' has no API token saved (Environments → test users → API token).', [], { blocked: true, environment: env.name });
    try { token = require('./credentialVault').decrypt(u.tokenEncrypted); } catch { return out(false, 'The API token of the ' + role + ' test user cannot be read. Save it again in Environments.', [], { blocked: true, environment: env.name }); }
    const exp = jwtExp(token);
    if (exp && exp * 1000 > Date.now()) return out(false, 'The saved API token of the ' + role + ' test user is NOT expired yet (it expires ' + new Date(exp * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC). Save an expired token for TOKEN-001.', [], { blocked: true, environment: env.name });
  }
  let urls;
  if (kind === 'TLS-001') {
    let base; try { base = new URL(env.base_url); } catch { base = null; }
    // A site without HTTPS (e.g. a local http:// address) has nothing to redirect to: the check does not apply, so it
    // passes as "Not applicable" (no failure, no task). The passive checks still warn when a login is sent over plain http.
    if (!base || base.protocol !== 'https:') return out(true, 'Not applicable: TLS-001 checks the redirect from http to https, and this environment address has no https (' + env.base_url + ').', [], { notApplicable: true, environment: env.name });
    base.protocol = 'http:'; urls = [base.origin + '/'];
  } else {
    urls = targetsFor(env.base_url, cleanTargets(ref.targets).length ? ref.targets : sc.default_targets);
    if (!urls.length) return out(false, 'Security scenario ' + sc.id + ' has no address to check.');
  }
  let controls;
  try {
    controls = await policy.assertAllowed({ projectId, environmentId: env.id, url: env.base_url, level: 'ACTIVE', destructive: DESTRUCTIVE.has(kind) });
    for (const u of urls) await policy.assertAllowed({ projectId, environmentId: env.id, url: u, level: 'ACTIVE', destructive: DESTRUCTIVE.has(kind) });
  } catch (e) { return out(false, 'Security test blocked by the safety controls: ' + e.message, [], { blocked: true, environment: env.name }); }
  const budget = policy.createBudget(controls.limits, () => policy.assertAllowed({ projectId, environmentId: env.id, level: 'ACTIVE' }));
  const results = [];
  try {
    for (const url of urls) {
      await budget.take();
      let r;
      try { r = await check(url, { budget, limits: controls.limits, token }); } catch (e) { r = { verdict: 'ERROR', message: 'Could not reach the address: ' + clean(e.message, 150), ev: {} }; }
      const bad = r.verdict === 'VULNERABLE';
      results.push({ target: url, verdict: r.verdict, severity: bad ? 'HIGH' : null, cwe: bad ? sc.cwe : null, owasp: bad ? sc.owasp : null, message: r.message, evidence: r.ev });
    }
  } catch (e) {
    return out(false, 'Security test stopped by the safety controls: ' + clean(e.message, 300), results, { blocked: true, environment: env.name, requests: budget.used() });
  }
  const vulnerable = results.filter((x) => x.verdict === 'VULNERABLE');
  const message = vulnerable.length
    ? vulnerable.length + ' of ' + results.length + ' address(es) vulnerable (' + sc.id + ', ' + String(sc.cwe || '').split(':')[0] + '): ' + vulnerable.map((x) => x.target).join(', ')
    : 'No vulnerability found: ' + results.length + ' address(es) behaved as expected (' + sc.id + ').';
  return out(!vulnerable.length, message, results, { environment: env.name, requests: budget.used(), remediation: sc.remediation, title: sc.title });
}
// ---- Security findings of the project (requirement 3.11 / 7) ----
// Failed security TEST CASES are tracked like functional tests: Runs & reports, and the task the failed run creates.
// The Security tab lists what does not fail a test: the passive warnings seen while normal website tests ran.
async function findings(projectId) {
  const out = await passiveFindings(projectId);
  // Accept / Reject decisions (kept by finding key; the table may be missing before migration 076).
  const decided = new Map((await db.query(`select d.finding_key,d.decision,d.reason,d.decided_at,u.display_name decided_by_name
    from security_finding_decisions d left join users u on u.id=d.decided_by where d.project_id=$1`, [projectId]).catch(() => ({ rows: [] }))).rows.map((d) => [d.finding_key, d]));
  for (const f of out) { const d = decided.get(f.key); if (d) Object.assign(f, { decision: d.decision, decisionReason: d.reason, decidedAt: d.decided_at, decidedByName: d.decided_by_name }); }
  const order = { REOPENED: 0, OPEN: 1, FIXED: 2 };
  return out.sort((a, b) => order[a.status] - order[b.status] || new Date(b.lastCheckedAt) - new Date(a.lastCheckedAt));
}
// Passive warnings (password / key sent in a request, missing security headers, unsafe cookies, CORS) seen by normal
// website test runs, as findings with the same Open / Fixed / Reopened. Header / cookie / CORS problems belong to the
// website (one per environment + site); a request problem belongs to the test case that made the request.
// Fixed = a later run where the checks really ran (evidence.passiveChecked) no longer saw it.
const REQUEST_KINDS = new Set(['PASSWORD_HEADER', 'BASIC_AUTH', 'KEY_HEADER', 'URL_PARAM', 'NO_HTTPS']);
const originOf = (a) => { try { return new URL(a).origin; } catch { return String(a || ''); } };
async function passiveFindings(projectId) {
  const rows = (await db.query(`select x.external_case_id,x.title,x.evidence_json->'sensitiveData' data,(x.evidence_json->>'passiveChecked')='true' checked,
      rr.id run_id,rr.session_id,coalesce(rr.project_run_number,rr.run_number) run_number,rr.completed_at,u.display_name executed_by_name,ts.environment
    from test_results x join test_runs rr on rr.id=x.run_id left join users u on u.id=rr.executed_by left join test_sessions ts on ts.id=rr.session_id
    where rr.project_id=$1 and (jsonb_typeof(x.evidence_json->'sensitiveData')='array' or x.evidence_json->>'passiveChecked'='true')
    order by rr.completed_at nulls first,x.id`, [projectId])).rows;
  const map = new Map();
  const note = (f, verdict, r) => {
    const last = f.history[f.history.length - 1];
    if (last && String(last.runId) === String(r.run_id)) { if (verdict === 'FOUND') last.verdict = 'FOUND'; return; } // one entry per run
    f.history.push({ verdict, runId: r.run_id, runNumber: r.run_number, at: r.completed_at, by: r.executed_by_name });
  };
  for (const r of rows) {
    const env = r.environment || '', seen = new Set();
    for (const item of Array.isArray(r.data) ? r.data : []) {
      const request = REQUEST_KINDS.has(item.kind);
      const target = request ? String(item.address || '') : originOf(item.address);
      const key = 'P|' + env + '|' + (request ? r.session_id + '|' + r.external_case_id + '|' : '') + [item.kind, item.name, request ? item.method : '', target].join('|');
      seen.add(key);
      const f = map.get(key) || { key, source: 'PASSIVE', kind: item.kind, name: item.name, method: item.method, target, environment: env, request,
        sessionId: r.session_id, caseId: r.external_case_id, caseTitle: r.title, severity: item.severity || 'MEDIUM', history: [], firstFoundAt: r.completed_at };
      note(f, 'FOUND', r); map.set(key, f);
    }
    if (!r.checked) continue;
    for (const f of map.values()) {
      if (seen.has(f.key) || f.environment !== env) continue;
      if (f.request && (String(f.sessionId) !== String(r.session_id) || f.caseId !== r.external_case_id)) continue;
      const last = f.history[f.history.length - 1];
      if (last && String(last.runId) === String(r.run_id)) continue; // already seen in this run by another test
      note(f, 'NOT_SEEN', r);
    }
  }
  return [...map.values()].map((f) => {
    const last = f.history[f.history.length - 1], found = f.history.filter((h) => h.verdict === 'FOUND');
    const goneBefore = f.history.some((h, i) => h.verdict === 'NOT_SEEN' && i > 0 && f.history.slice(0, i).some((p) => p.verdict === 'FOUND'));
    return { key: f.key, source: 'PASSIVE', kind: f.kind, name: f.name, method: f.method, target: f.target, environment: f.environment,
      sessionId: f.sessionId, caseId: f.caseId, caseTitle: f.caseTitle, severity: f.severity,
      status: last.verdict === 'NOT_SEEN' ? 'FIXED' : goneBefore ? 'REOPENED' : 'OPEN',
      firstFoundAt: f.firstFoundAt, lastCheckedAt: last.at, lastRunId: last.runId, lastRunNumber: last.runNumber,
      timesChecked: f.history.length, timesVulnerable: found.length, history: f.history };
  });
}
// Accept → a developer task (same as Accept on a code scan problem). The open task of this finding is reused — for a failed
// security test case that is the task the failed run already created — otherwise one is created and assigned by the system.
// Reject → the reason is kept and the open task is cancelled. Returns the task.
const TASK_OPEN = ['PENDING', 'IN_PROGRESS', 'ON_HOLD', 'READY_FOR_RETEST'];
const SEV_WORD = { CRITICAL: 'Critical', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' };
async function openTaskOf(client, projectId, f) {
  return (await client.query(`select w.* from work_items w where w.project_id=$1 and w.deleted_at is null and w.status = any($2::text[])
      and w.metadata->>'securityFindingKey'=$3 order by w.created_at desc limit 1`, [projectId, TASK_OPEN, f.key])).rows[0] || null;
}
async function createSecurityTask(client, { projectId, f, userId }) {
  const { chooseAssignee, ROLE_LABELS } = require('./failureAssignment');
  const passive = f.source === 'PASSIVE';
  const settings = (await client.query('select default_developer from project_workflow_settings where project_id=$1', [projectId])).rows[0] || {};
  const pick = await chooseAssignee(client, { projectId, category: 'SECURITY', reason: 'APPLICATION_DEFECT', fallbackDeveloper: settings.default_developer || null });
  const what = passive ? f.kind + (f.name ? ' (' + f.name + ')' : '') : (f.scenario?.id || 'Security test') + ': ' + (f.message || '');
  const title = ('Security problem · ' + f.target + ' · ' + (passive ? String(f.kind).replace(/_/g, ' ').toLowerCase() : f.scenario?.id || '')).slice(0, 500);
  const description = [
    (SEV_WORD[f.severity] || 'Medium') + ' · ' + (passive ? 'Passive check' : 'Security test') + (f.cwe ? ' · ' + String(f.cwe).split(':')[0] : ''),
    'Where: ' + f.target + (f.environment ? ' (' + f.environment + ')' : ''),
    'What: ' + String(what).slice(0, 1200),
    'Found in ' + f.timesVulnerable + ' of ' + f.timesChecked + ' checked runs (latest Run #' + f.lastRunNumber + '). The Security tab shows the proof and how to fix it.',
  ].join('\n');
  const metadata = { source: 'security_finding', securityFindingKey: f.key, findingSource: passive ? 'PASSIVE' : 'SECURITY_TEST', kind: f.kind || null,
    scenarioId: f.scenario?.id || null, target: f.target, environment: f.environment || null, severity: f.severity || null, runId: f.lastRunId || null };
  const story = f.sessionId ? (await client.query('select project_story_id from test_sessions where id=$1', [f.sessionId])).rows[0]?.project_story_id || null : null;
  const t = (await client.query(`insert into work_items(project_id,session_id,external_case_id,work_type,title,description,priority,assigned_to,created_by,updated_by,metadata,origin,team_id,assigned_role,assigned_by_system,story_id,failure_count)
      values($1,$2,$3,'DEFECT_FIX',$4,$5,$6,$7,$8,$8,$9::jsonb,'SECURITY_FINDING',$10,$11,$12,$13,$14) returning id,task_number,status`,
    [projectId, f.sessionId || null, passive ? null : f.caseId, title, description, SEV_WORD[f.severity] ? f.severity : 'MEDIUM',
      pick.userId, userId || null, JSON.stringify(metadata), pick.teamId, pick.role, Boolean(pick.userId), story, Math.max(1, Number(f.timesVulnerable) || 1)])).rows[0];
  await client.query('insert into work_item_history(work_item_id,event_type,old_status,new_status,performed_by,comment) values($1,$2,null,$3,$4,$5)', [t.id, 'SECURITY_TASK_CREATED', 'PENDING', userId || null,
    'Created from the Security tab: accepted. ' + (pick.userId ? 'Assigned by the system to ' + (pick.teamName ? pick.teamName + ' · ' : '') + (ROLE_LABELS[pick.role] || pick.role) + '.' : 'Not assigned: ' + pick.note)]);
  if (pick.userId) await client.query("insert into notification_outbox(project_id,user_id,channel,event_type,subject,payload_json,status) values($1,$2,'IN_APP','WORK_ITEM_ASSIGNED',$3,$4::jsonb,'PENDING')",
    [projectId, pick.userId, 'Security problem to fix: ' + f.target, JSON.stringify({ workItemId: t.id })]);
  const who = pick.userId ? (await client.query('select display_name from users where id=$1', [pick.userId])).rows[0]?.display_name || null : null;
  return { ...t, assigned_to_name: who };
}
async function decide({ projectId, userId, key, decision, reason }) {
  key = String(key || '').slice(0, 2000); decision = String(decision || '').toUpperCase(); reason = String(reason || '').trim().slice(0, 1000);
  if (!key) throw Object.assign(new Error('Finding is missing.'), { statusCode: 400 });
  if (!['ACCEPTED', 'REJECTED', 'CLEAR'].includes(decision)) throw Object.assign(new Error('Decision must be Accept or Reject.'), { statusCode: 400 });
  if (decision === 'REJECTED' && reason.length < 3) throw Object.assign(new Error('Please write the reason.'), { statusCode: 400 });
  const f = decision === 'CLEAR' ? null : (await findings(projectId)).find((x) => x.key === key);
  if (decision !== 'CLEAR' && !f) throw Object.assign(new Error('Finding not found in this project.'), { statusCode: 404 });
  const out = await db.withTransaction(async (client) => {
    await client.query('select pg_advisory_xact_lock(hashtext($1))', ['sec-task:' + projectId + ':' + key]);
    if (decision === 'CLEAR') { await client.query('delete from security_finding_decisions where project_id=$1 and finding_key=$2', [projectId, key]); return {}; }
    await client.query(`insert into security_finding_decisions(project_id,finding_key,decision,reason,decided_by) values($1,$2,$3,$4,$5)
      on conflict (project_id,finding_key) do update set decision=excluded.decision,reason=excluded.reason,decided_by=excluded.decided_by,decided_at=now()`,
      [projectId, key, decision, decision === 'REJECTED' ? reason : null, userId]);
    const open = await openTaskOf(client, projectId, f);
    if (decision === 'ACCEPTED') {
      if (open) return { task: { id: open.id, task_number: open.task_number, status: open.status }, existing: true };
      return { task: await createSecurityTask(client, { projectId, f, userId }), existing: false };
    }
    if (!open) return {};
    await client.query("update work_items set status='CANCELLED',closed_at=now(),closed_by=$2,updated_by=$2,updated_at=now() where id=$1", [open.id, userId]);
    await client.query('insert into work_item_history(work_item_id,event_type,old_status,new_status,performed_by,comment) values($1,$2,$3,$4,$5,$6)', [open.id, 'SECURITY_REJECTED', open.status, 'CANCELLED', userId || null,
      'Rejected in the Security tab: ' + reason + (/[.!?]$/.test(reason) ? '' : '.') + ' Task cancelled.']);
    return { task: { id: open.id, task_number: open.task_number, status: 'CANCELLED' } };
  });
  audit(projectId, userId, 'SECURITY_FINDING_' + (decision === 'CLEAR' ? 'DECISION_CLEARED' : decision), { key, reason: decision === 'REJECTED' ? reason : undefined, taskId: out.task?.id });
  return out;
}
const audit = (projectId, userId, type, meta) => db.query('insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,$3,$4::jsonb)', [projectId, userId, type, JSON.stringify(meta)]).catch(() => {});

// After a website run (same rule as Code scans after a scan): a task waiting for retest is closed when its finding is now
// Fixed (a run with the checks on no longer saw it), or sent back to In progress when the latest run still saw it.
async function afterRun(projectId) {
  if (!projectId || !db.isConfigured()) return { fixed: 0, back: 0 };
  const waiting = (await db.query(`select w.id,w.metadata,(select max(h.created_at) from work_item_history h where h.work_item_id=w.id and h.new_status='READY_FOR_RETEST') ready_at
    from work_items w where w.project_id=$1 and w.origin='SECURITY_FINDING' and w.deleted_at is null and w.status='READY_FOR_RETEST'`, [projectId])).rows;
  if (!waiting.length) return { fixed: 0, back: 0 };
  const byKey = new Map((await findings(projectId)).map((f) => [f.key, f]));
  let fixed = 0, back = 0;
  for (const w of waiting) {
    const f = byKey.get(w.metadata?.securityFindingKey);
    const last = f?.history[f.history.length - 1];
    if (!last || new Date(last.at) <= new Date(w.ready_at || 0)) continue; // no new checked run since "Ready for retest"
    await db.withTransaction(async (client) => {
      const cur = (await client.query("select status from work_items where id=$1 for update", [w.id])).rows[0];
      if (cur?.status !== 'READY_FOR_RETEST') return;
      if (f.status === 'FIXED') {
        await client.query("update work_items set status='COMPLETED',completed_at=now(),closed_at=now(),progress_percent=100,updated_at=now() where id=$1", [w.id]);
        await client.query('insert into work_item_history(work_item_id,event_type,old_status,new_status,performed_by,comment) values($1,$2,$3,$4,null,$5)', [w.id, 'SECURITY_FIXED', 'READY_FOR_RETEST', 'COMPLETED', 'Not seen in Run #' + last.runNumber + ': fixed. Task closed.']);
        fixed++;
      } else {
        await client.query("update work_items set status='IN_PROGRESS',failure_count=failure_count+1,updated_at=now() where id=$1", [w.id]);
        await client.query('insert into work_item_history(work_item_id,event_type,old_status,new_status,performed_by,comment) values($1,$2,$3,$4,null,$5)', [w.id, 'SECURITY_STILL_FOUND', 'READY_FOR_RETEST', 'IN_PROGRESS', 'Still seen in Run #' + last.runNumber + '; back to In progress.']);
        back++;
      }
    });
  }
  return { fixed, back };
}
module.exports = { _authzScript: authzScript, _loginPageFor: loginPageFor, afterRun, decide, listScenarios, saveCustom, removeCustom, saveRule, removeRule, RULE_LINE, RULE_NAMED, namesOfRule, fillRule, BUILT_IN, runForTestCase, findings, targetsFor, checkWithoutLogin, checkInvalidToken, checkHttpsRedirect, checkOldApiVersion, checkSqlInjection, checkOpenRedirect, checkPathTraversal, checkRateLimit, checkExpiredToken, checkCommandInjection, checkTemplateInjection, checkNoSqlInjection, checkSsrf, checkCors, checkXxe };
