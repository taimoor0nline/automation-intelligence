'use strict';
// TestNexus MCP server: AI tools (Claude, GitHub Copilot, Cursor and others) connect to TestNexus through MCP
// (Model Context Protocol) with a personal token from the profile menu → MCP connections.
//   • The token works as its user: the same projects and the same project role rights as on the website.
//   • Read actions for every project member. Starting a code scan needs a token with "allow actions" and the
//     QA or project manager role, the same rule as the Code scans tab. Nothing can be deleted or changed.
//   • Passwords, tokens, keys and test data never leave TestNexus: test data is not shared, typed values of password
//     fields are hidden, and every text is cleaned of secret-looking values before it is returned.
//   • Every project action is written to the project's audit log (MCP_TOOL_USED / MCP_SCAN_STARTED).
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const { ListToolsRequestSchema, CallToolRequestSchema } = require('@modelcontextprotocol/sdk/types.js');
const db = require('../db');
const scans = require('./codeIntelligence/scanService');

const isId = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v || ''));
const fail = (message) => Object.assign(new Error(message), { userFacing: true });
const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
const OPEN_TASK = "status not in ('COMPLETED','CANCELLED','CLOSED','DONE')";
const clip = (v, n = 400) => { const s = String(v ?? ''); return s.length > n ? s.slice(0, n) + '…' : s; };

// ---- Secrets never leave TestNexus ----
const SECRET_KEY = /(pass(word|wd)?|pwd|secret|token|api[_-]?key|apikey|auth(orization)?|cookie|session|credential|private[_-]?key|otp|pin)/i;
function redact(value) {
  let s = String(value ?? '');
  s = s.replace(/("?[\w.-]*(pass(word|wd)?|pwd|secret|token|api[_-]?key|apikey|authorization|cookie|credential|private[_-]?key)[\w.-]*"?\s*[:=]\s*)((?:Bearer|Basic|Token)\s+[^\s,;}&"']+|"[^"]*"|'[^']*'|[^\s,;}&]+)/gi, '$1"[hidden]"');
  s = s.replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+\/=-]{8,}/g, '$1 [hidden]');
  s = s.replace(/\b(tnci|tnmcp)_[0-9a-f]{8,}\b/gi, '[hidden key]');
  s = s.replace(/\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})\b/g, '[hidden]');
  return s;
}
const r = (v, n) => clip(redact(v), n);
// A typed value of a password-like field is never shown; other step values are cleaned.
function stepText(step, i) {
  const action = String(step?.action || '').trim(), target = String(step?.target || '').trim();
  let value = step?.value == null || step.value === '' ? '' : typeof step.value === 'string' ? step.value : JSON.stringify(step.value);
  if (value && (SECRET_KEY.test(target) || SECRET_KEY.test(action))) value = '[hidden]';
  return (i + 1) + '. ' + [action, target, value ? r(value, 200) : ''].filter(Boolean).join(' | ');
}

// ---- Who may see what (the same rules as the website) ----
async function roleIn(user, projectId) {
  if (String(user.role).toUpperCase() === 'ADMIN') return 'PROJECT_MANAGER';
  const m = await db.query('select project_role from project_members where project_id=$1 and user_id=$2', [projectId, user.sub]);
  return m.rowCount ? m.rows[0].project_role || 'VIEWER' : null;
}
// Projects this user may use through MCP: the user's own projects (the same rule as the website: an Admin sees
// every project, others the projects they are a member of), minus projects an Admin blocked for AI tools
// (Administration → MCP access).
async function visibleProjects(user) {
  if (String(user.role).toUpperCase() === 'ADMIN') return (await db.query(`select p.id,p.name,p.reference_no,p.target_url,p.created_at from projects p
    where not exists(select 1 from mcp_blocked_projects b where b.project_id=p.id) order by p.created_at desc`)).rows.map((p) => ({ ...p, role: 'PROJECT_MANAGER' }));
  return (await db.query(`select p.id,p.name,p.reference_no,p.target_url,p.created_at,coalesce(pm.project_role,'VIEWER') role from projects p
    join project_members pm on pm.project_id=p.id and pm.user_id=$1
    where not exists(select 1 from mcp_blocked_projects b where b.project_id=p.id) order by p.created_at desc`, [user.sub])).rows;
}
// "project" = the project's ID, its name or its reference number.
async function project(user, ref) {
  const v = String(ref || '').trim();
  if (!v) throw fail('Give the project (its name, reference number or ID). Use list_projects to see them.');
  const all = await visibleProjects(user);
  const hit = isId(v) ? all.filter((p) => p.id === v.toLowerCase())
    : all.filter((p) => String(p.name).toLowerCase() === v.toLowerCase() || String(p.reference_no || '').toLowerCase() === v.toLowerCase());
  const found = hit.length ? hit : isId(v) ? [] : all.filter((p) => String(p.name).toLowerCase().includes(v.toLowerCase()));
  if (!found.length) throw fail('Project "' + v + '" was not found among the projects you can use through MCP. If you are a member, it may be blocked for AI tools (Administration → MCP access).');
  if (found.length > 1) throw fail('More than one project matches "' + v + '": ' + found.slice(0, 8).map((p) => p.name).join(', ') + '. Use the exact name or the ID.');
  return found[0];
}
// "story" = the story's ID, its reference number (for example US-001) or its title.
async function story(projectId, ref) {
  const v = String(ref || '').trim();
  if (!v) throw fail('Give the story (its reference number, title or ID). Use list_stories to see them.');
  const rows = (await db.query(`select id,reference_no,title,story,acceptance_criteria,status,priority,story_types,created_at from project_stories where project_id=$1
    and (id::text=$2 or lower(coalesce(reference_no,''))=lower($2) or lower(title)=lower($2)) limit 5`, [projectId, v])).rows;
  const found = rows.length ? rows : (await db.query('select id,reference_no,title,story,acceptance_criteria,status,priority,story_types,created_at from project_stories where project_id=$1 and title ilike $2 limit 5', [projectId, '%' + v.replace(/[%_\\]/g, '\\$&') + '%'])).rows;
  if (!found.length) throw fail('Story "' + v + '" was not found in this project.');
  if (found.length > 1) throw fail('More than one story matches "' + v + '": ' + found.map((s) => (s.reference_no ? s.reference_no + ' ' : '') + s.title).join('; ') + '. Use the reference number.');
  return found[0];
}
const audit = (projectId, user, type, metadata) => db.query('insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,$3,$4::jsonb)', [projectId, user.sub, type, JSON.stringify(metadata)]).catch(() => {});

// ---- The actions ----
const P = { type: 'string', description: 'The project: its name, reference number or ID (see list_projects).' };
const S = { type: 'string', description: 'The story: its reference number (for example US-001), title or ID (see list_stories).' };
const TOOLS = [
  { name: 'list_projects', title: 'List projects', description: 'The TestNexus projects you can open, with your role in each.', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
  { name: 'list_stories', title: 'List stories', description: 'The stories of a project: reference, title, status, how it is tested, number of test cases and test runs.', inputSchema: { type: 'object', properties: { project: P, search: { type: 'string', description: 'Optional: only stories whose title contains this text.' } }, required: ['project'] }, annotations: { readOnlyHint: true } },
  { name: 'get_story', title: 'Story and its test cases', description: 'One story with its text, acceptance criteria and saved test cases (steps and expected results). Test data and passwords are never shared.', inputSchema: { type: 'object', properties: { project: P, story: S }, required: ['project', 'story'] }, annotations: { readOnlyHint: true } },
  { name: 'list_test_runs', title: 'List test runs', description: 'The latest website and API test runs of a project (or of one story): passed, failed, when and by whom.', inputSchema: { type: 'object', properties: { project: P, story: { ...S, description: 'Optional: only runs of this story.' }, limit: { type: 'integer', minimum: 1, maximum: 50, description: 'How many runs (default 10).' } }, required: ['project'] }, annotations: { readOnlyHint: true } },
  { name: 'get_test_run', title: 'Test run results', description: 'The results of one test run: each test, passed or failed, and the failure reason.', inputSchema: { type: 'object', properties: { project: P, run: { type: 'integer', description: 'The run number shown in TestNexus (omit for the latest run).' }, only_failed: { type: 'boolean', description: 'Only the failed tests (default false).' } }, required: ['project'] }, annotations: { readOnlyHint: true } },
  { name: 'list_tasks', title: 'List tasks and bugs', description: 'Tasks and bugs (open by default). By default only the ones assigned to you, in all your projects or in one project.', inputSchema: { type: 'object', properties: { project: { ...P, description: 'Optional: only this project.' }, assigned_to_me: { type: 'boolean', description: 'Only tasks assigned to you (default true).' }, include_closed: { type: 'boolean', description: 'Also completed and cancelled tasks (default false).' }, limit: { type: 'integer', minimum: 1, maximum: 100, description: 'How many (default 25).' } } }, annotations: { readOnlyHint: true } },
  { name: 'list_code_scans', title: 'List code scans', description: 'The latest code scans of a project: repository, branch / pull request / commit, status and problems by severity.', inputSchema: { type: 'object', properties: { project: P, limit: { type: 'integer', minimum: 1, maximum: 50, description: 'How many scans (default 10).' } }, required: ['project'] }, annotations: { readOnlyHint: true } },
  { name: 'get_code_scan', title: 'Code scan result', description: 'One code scan: status, problems by severity and the problems found (file, line, library, how to fix). Use it also to follow a scan started with start_code_scan.', inputSchema: { type: 'object', properties: { project: P, scan: { type: 'integer', description: 'The scan number (omit for the latest scan).' }, severity: { type: 'string', enum: SEVERITIES, description: 'Optional: only this severity.' }, limit: { type: 'integer', minimum: 1, maximum: 100, description: 'How many problems (default 30).' } }, required: ['project'] }, annotations: { readOnlyHint: true } },
  { name: 'start_code_scan', title: 'Start a code scan', description: 'Starts a code scan of a repository branch, pull request or commit (the same scan as the Code scans tab). Needs a token that allows actions and the QA or project manager role. Follow it with get_code_scan.', inputSchema: { type: 'object', properties: { project: P, repository: { type: 'string', description: 'owner/name of the repository (optional when the project has one repository).' }, branch: { type: 'string', description: 'Branch to scan (default: the repository\'s main branch).' }, pull_request: { type: 'integer', description: 'Pull / merge request number to scan instead of a branch.' }, commit: { type: 'string', description: 'Commit to scan instead of a branch.' } }, required: ['project'] }, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } },
  { name: 'get_security_results', title: 'Security test results', description: 'The latest security test runs of a project and what they found (vulnerable or safe, severity, message).', inputSchema: { type: 'object', properties: { project: P, limit: { type: 'integer', minimum: 1, maximum: 30, description: 'How many runs (default 10).' } }, required: ['project'] }, annotations: { readOnlyHint: true } },
  { name: 'get_accessibility_results', title: 'Accessibility results', description: 'The latest accessibility scan of a project: pages, failed WCAG rules, impact and how many elements.', inputSchema: { type: 'object', properties: { project: P }, required: ['project'] }, annotations: { readOnlyHint: true } },
];

const CATEGORY = { FUNCTIONAL: 'Functional', API: 'API', SECURITY: 'Security', ACCESSIBILITY: 'Accessibility' };
async function run(name, args, ctx) {
  const { user, token, baseUrl } = ctx;
  const link = (projectId, hash, extra = '') => baseUrl + '/workspace.html?projectId=' + encodeURIComponent(projectId) + extra + (hash ? '#' + hash : '');
  const limit = (v, d, max) => Math.min(max, Math.max(1, Number.isInteger(v) ? v : d));
  if (name === 'list_projects') {
    const rows = await visibleProjects(user);
    return { projects: rows.map((p) => ({ name: p.name, reference: p.reference_no || null, id: p.id, yourRole: p.role, website: p.target_url || null, link: link(p.id) })) };
  }
  if (name === 'list_tasks') {
    const p = args.project ? await project(user, args.project) : null;
    const ids = p ? [p.id] : (await visibleProjects(user)).map((x) => x.id);
    if (!ids.length) return { tasks: [] };
    const mine = args.assigned_to_me !== false;
    const rows = (await db.query(`select w.task_number,w.title,w.work_type,w.status,w.priority,w.due_at,w.created_at,w.project_id,pr.name project,u.display_name assigned_to
      from work_items w join projects pr on pr.id=w.project_id left join users u on u.id=w.assigned_to
      where w.deleted_at is null and w.project_id=any($1::uuid[]) ${mine ? 'and w.assigned_to=$2' : 'and $2::uuid is not null'} ${args.include_closed ? '' : 'and w.' + OPEN_TASK}
      order by w.created_at desc limit ${limit(args.limit, 25, 100)}`, [ids, user.sub])).rows;
    if (p) await audit(p.id, user, 'MCP_TOOL_USED', { tool: name, token: token.name });
    return { tasks: rows.map((t) => ({ number: t.task_number, title: r(t.title, 200), type: t.work_type, status: t.status, priority: t.priority, assignedTo: t.assigned_to || null, due: t.due_at, created: t.created_at, project: t.project })) };
  }

  const p = await project(user, args.project);
  const role = p.role;
  await audit(p.id, user, name === 'start_code_scan' ? 'MCP_SCAN_REQUESTED' : 'MCP_TOOL_USED', { tool: name, token: token.name });

  if (name === 'list_stories') {
    const q = String(args.search || '').trim();
    const rows = (await db.query(`select ps.reference_no,ps.title,ps.status,ps.priority,ps.story_types,
        count(distinct tc.id)::int test_cases,count(distinct tr.id)::int test_runs
      from project_stories ps left join story_test_sessions sts on sts.story_id=ps.id left join test_cases tc on tc.session_id=sts.session_id left join test_runs tr on tr.session_id=sts.session_id
      where ps.project_id=$1 and ($2='' or ps.title ilike '%'||$2||'%') group by ps.id order by ps.created_at desc limit 200`, [p.id, q.replace(/[%_\\]/g, '\\$&')])).rows;
    return { project: p.name, stories: rows.map((s) => ({ reference: s.reference_no || null, title: s.title, status: s.status, priority: s.priority, testedAs: s.story_types || [], testCases: s.test_cases, testRuns: s.test_runs })) };
  }
  if (name === 'get_story') {
    const s = await story(p.id, args.story);
    const cases = (await db.query(`select tc.external_case_id,tc.title,tc.priority,tc.test_category,tc.source,tc.case_json from story_test_sessions sts join test_cases tc on tc.session_id=sts.session_id
      where sts.story_id=$1 order by tc.created_at desc limit 100`, [s.id])).rows;
    return {
      project: p.name, story: { reference: s.reference_no || null, title: s.title, status: s.status, priority: s.priority, testedAs: s.story_types || [], text: r(s.story, 3000), acceptanceCriteria: r(s.acceptance_criteria, 3000) },
      testCases: cases.map((c) => ({ id: c.external_case_id, title: r(c.title, 200), category: CATEGORY[String(c.test_category || '').toUpperCase()] || c.test_category || 'Functional', priority: c.priority, source: c.source,
        preconditions: (c.case_json?.preconditions || []).slice(0, 15).map((x) => r(x, 300)),
        steps: (c.case_json?.steps || []).slice(0, 40).map(stepText),
        expectedResults: (c.case_json?.expectedResults || []).slice(0, 20).map((x) => r(x, 300)) })),
      note: 'Test data and passwords are not shared through MCP.', link: link(p.id, 'stories'),
    };
  }
  if (name === 'list_test_runs') {
    const s = args.story ? await story(p.id, args.story) : null;
    const rows = (await db.query(`select tr.id,coalesce(tr.project_run_number,tr.run_number) number,tr.target_type,tr.total,tr.passed,tr.failed,tr.duration_ms,tr.completed_at,u.display_name executed_by,ps.reference_no story_ref,ps.title story_title
      from test_runs tr left join users u on u.id=tr.executed_by left join story_test_sessions sts on sts.session_id=tr.session_id left join project_stories ps on ps.id=sts.story_id
      where tr.project_id=$1 and ($2::uuid is null or sts.story_id=$2) order by tr.completed_at desc nulls last limit ${limit(args.limit, 10, 50)}`, [p.id, s?.id || null])).rows;
    return { project: p.name, runs: rows.map((x) => ({ run: x.number, type: String(x.target_type || '').toUpperCase() === 'API' ? 'API' : 'Website', story: x.story_ref || x.story_title ? [x.story_ref, x.story_title].filter(Boolean).join(' ') : null, total: x.total, passed: x.passed, failed: x.failed, durationSeconds: x.duration_ms == null ? null : Math.round(x.duration_ms / 1000), completed: x.completed_at, executedBy: x.executed_by || null })) };
  }
  if (name === 'get_test_run') {
    const tr = (await db.query(`select tr.id,coalesce(tr.project_run_number,tr.run_number) number,tr.target_type,tr.total,tr.passed,tr.failed,tr.completed_at,u.display_name executed_by from test_runs tr left join users u on u.id=tr.executed_by
      where tr.project_id=$1 and ($2::int is null or coalesce(tr.project_run_number,tr.run_number)=$2) order by tr.completed_at desc nulls last limit 1`, [p.id, Number.isInteger(args.run) ? args.run : null])).rows[0];
    if (!tr) throw fail(Number.isInteger(args.run) ? 'Run ' + args.run + ' was not found in ' + p.name + '.' : p.name + ' has no test runs yet.');
    const res = (await db.query('select external_case_id,title,passed,duration_ms,error_message,test_category,priority,severity from test_results where run_id=$1 and ($2::boolean is false or passed=false) order by passed,external_case_id limit 200', [tr.id, args.only_failed === true])).rows;
    return { project: p.name, run: tr.number, type: String(tr.target_type || '').toUpperCase() === 'API' ? 'API' : 'Website', total: tr.total, passed: tr.passed, failed: tr.failed, completed: tr.completed_at, executedBy: tr.executed_by || null,
      results: res.map((x) => ({ id: x.external_case_id, title: r(x.title, 200), result: x.passed ? 'Passed' : 'Failed', category: CATEGORY[String(x.test_category || '').toUpperCase()] || x.test_category || null, priority: x.priority || null, failureReason: x.passed ? undefined : r(x.error_message, 600) || 'No reason recorded.' })),
      link: link(p.id, 'executions') };
  }
  if (name === 'list_code_scans') {
    const rows = (await db.query(`select * from (select distinct on (scan_number) scan_number,attempt,repo_full_name,target_type,target,commit_sha,status,error,summary,created_at,completed_at from ci_scan_runs where project_id=$1 order by scan_number desc,attempt desc) x order by scan_number desc limit ${limit(args.limit, 10, 50)}`, [p.id])).rows;
    return { project: p.name, scans: rows.map((x) => ({ scan: x.scan_number, timesScanned: x.attempt, repository: x.repo_full_name, scanned: x.target_type === 'PULL_REQUEST' ? 'Pull request #' + x.target : x.target_type === 'COMMIT' ? 'Commit ' + String(x.target).slice(0, 12) : 'Branch ' + x.target, status: x.status, problems: x.summary?.bySeverity || null, error: x.error ? r(x.error, 300) : undefined, started: x.created_at, completed: x.completed_at })) };
  }
  if (name === 'get_code_scan') {
    const s = (await db.query(`select id,scan_number,attempt,repo_full_name,target_type,target,commit_sha,status,error,summary,created_at,completed_at from ci_scan_runs where project_id=$1 and ($2::int is null or scan_number=$2) order by scan_number desc,attempt desc limit 1`, [p.id, Number.isInteger(args.scan) ? args.scan : null])).rows[0];
    if (!s) throw fail(Number.isInteger(args.scan) ? 'Scan ' + args.scan + ' was not found in ' + p.name + '.' : p.name + ' has no code scans yet.');
    const sev = SEVERITIES.includes(String(args.severity || '').toUpperCase()) ? String(args.severity).toUpperCase() : null;
    const rows = (await db.query(`select f.severity,f.category,f.title,f.file_path,o.line,f.package_name,f.installed_version,f.fixed_version,f.cwe,f.cve,f.status,f.message
      from ci_finding_occurrences o join ci_findings f on f.id=o.finding_id where o.scan_run_id=$1 and ($2::text is null or f.severity=$2)
      order by array_position(array['CRITICAL','HIGH','MEDIUM','LOW','INFO'],f.severity),f.file_path,o.line limit 500`, [s.id, sev])).rows;
    const seen = new Set(), problems = [];
    for (const f of rows) { const k = [f.severity, f.title, f.file_path, f.line].join('|'); if (seen.has(k)) continue; seen.add(k); problems.push(f); }
    const done = ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(s.status);
    return { project: p.name, scan: s.scan_number, timesScanned: s.attempt, repository: s.repo_full_name, scanned: s.target_type === 'PULL_REQUEST' ? 'Pull request #' + s.target : s.target_type === 'COMMIT' ? 'Commit ' + String(s.target).slice(0, 12) : 'Branch ' + s.target,
      status: s.status, done, error: s.error ? r(s.error, 300) : undefined, problemsBySeverity: s.summary?.bySeverity || null, problemsShown: Math.min(problems.length, limit(args.limit, 30, 100)), problemsFound: problems.length,
      problems: problems.slice(0, limit(args.limit, 30, 100)).map((f) => ({ severity: f.severity, check: f.category, title: r(f.title, 200), file: f.file_path || null, line: f.line || null, library: f.package_name ? f.package_name + (f.installed_version ? ' ' + f.installed_version : '') : undefined, fixedIn: f.fixed_version || undefined, cwe: f.cwe || undefined, cve: f.cve || undefined, decision: f.status, details: r(f.message, 500) })),
      note: done ? 'Code lines are not shared through MCP; open the link to see them.' : 'The scan is still running; ask again in a minute.', link: link(p.id, 'scan', '&scanId=' + encodeURIComponent(s.id)) };
  }
  if (name === 'start_code_scan') {
    if (!token.allow_actions) throw fail('This MCP connection can only read. In TestNexus (MCP connections), create a token with "Read and start code scans" to start scans.');
    if (!ctx.settings?.allow_actions) throw fail('Starting code scans through MCP is turned off for this TestNexus (Administration → MCP access).');
    if (!['PROJECT_MANAGER', 'QA'].includes(role)) throw fail('Starting a code scan needs the QA or project manager role in ' + p.name + '.');
    if (!scans.ENABLED()) throw fail('Code scanning is not turned on in this TestNexus server.');
    const repos = (await db.query('select * from source_repositories where project_id=$1 and source_enabled=true order by created_at', [p.id])).rows;
    const want = String(args.repository || '').trim().toLowerCase();
    const repository = want ? repos.find((x) => String(x.repo_full_name).toLowerCase() === want) : repos.length === 1 ? repos[0] : null;
    if (!repository) throw fail(!repos.length ? p.name + ' has no repository yet. Add one in Project → Source code.' : want ? 'Repository ' + args.repository + ' is not in ' + p.name + '. Its repositories: ' + repos.map((x) => x.repo_full_name).join(', ') + '.' : 'Choose the repository: ' + repos.map((x) => x.repo_full_name).join(', ') + '.');
    let targetType = 'BRANCH', target = repository.default_branch || 'main';
    if (args.pull_request != null) { if (!/^\d{1,9}$/.test(String(args.pull_request))) throw fail('The pull request number is not valid.'); targetType = 'PULL_REQUEST'; target = String(args.pull_request); }
    else if (args.commit) { if (!/^[0-9a-f]{7,40}$/i.test(String(args.commit))) throw fail('The commit is not valid (7 to 40 letters 0-9 and a-f).'); targetType = 'COMMIT'; target = String(args.commit); }
    else if (args.branch) { const b = String(args.branch).trim(); if (!/^[\w.\-\/]+$/.test(b) || b.includes('..') || b.length > 100) throw fail('The branch name is not valid.'); target = b; }
    let created;
    try { created = await scans.createRun({ projectId: p.id, repository, storyId: null, targetType, target, checks: null, userId: user.sub, options: { trigger: 'MCP' } }); }
    catch (e) { if (e.statusCode && e.message) throw fail(e.message); throw e; }
    await audit(p.id, user, 'MCP_SCAN_STARTED', { token: token.name, scan: created.scan_number, attempt: created.attempt, targetType, target, repository: repository.repo_full_name });
    return { project: p.name, started: true, scan: created.scan_number, timesScanned: created.attempt, repository: repository.repo_full_name, scanned: targetType === 'PULL_REQUEST' ? 'Pull request #' + target : targetType === 'COMMIT' ? 'Commit ' + target.slice(0, 12) : 'Branch ' + target, status: created.status, next: 'Use get_code_scan with scan ' + created.scan_number + ' to see the result (a scan takes a few minutes).', link: link(p.id, 'scan', '&scanId=' + encodeURIComponent(created.id)) };
  }
  if (name === 'get_security_results') {
    const runs = (await db.query(`select sr.id,sr.run_number,sr.test_number,sr.attempt,sr.status,sr.environment_name,sr.error,sr.started_at,sr.completed_at,sc.title scenario,sc.category
      from security_runs sr left join security_scenarios sc on sc.id=sr.scenario_id and sc.version=sr.scenario_version where sr.project_id=$1 order by sr.started_at desc nulls last limit ${limit(args.limit, 10, 30)}`, [p.id])).rows;
    const results = runs.length ? (await db.query('select run_id,target,verdict,severity,cwe,owasp,message from security_results where run_id=any($1::uuid[]) order by created_at', [runs.map((x) => x.id)])).rows : [];
    return { project: p.name, runs: runs.map((x) => ({ test: x.scenario || null, category: x.category || null, run: x.test_number || x.run_number, status: x.status, environment: x.environment_name || null, started: x.started_at, completed: x.completed_at, error: x.error ? r(x.error, 300) : undefined,
      findings: results.filter((f) => f.run_id === x.id).slice(0, 25).map((f) => ({ verdict: f.verdict, severity: f.severity, target: r(f.target, 200), cwe: f.cwe || undefined, owasp: f.owasp || undefined, message: r(f.message, 500) })) })), link: link(p.id, 'security') };
  }
  if (name === 'get_accessibility_results') {
    const a = (await db.query('select scan_number,attempt,environment,mode,level,status,pages,error,started_at,completed_at from accessibility_scans where project_id=$1 order by started_at desc nulls last limit 1', [p.id])).rows[0];
    if (!a) throw fail(p.name + ' has no accessibility scans yet.');
    const pages = Array.isArray(a.pages) ? a.pages : [];
    return { project: p.name, scan: a.scan_number, status: a.status, level: a.level, environment: a.environment || null, started: a.started_at, completed: a.completed_at, error: a.error ? r(a.error, 300) : undefined,
      pages: pages.slice(0, 30).map((pg) => ({ page: pg.page, title: r(pg.title, 150), passedRules: pg.passes ?? null,
        failedRules: (pg.results || []).filter((x) => x.status === 'FAIL').slice(0, 25).map((x) => ({ rule: x.rule, problem: r(x.help, 200), wcag: x.wcag || [], level: x.level || null, impact: x.impact || null, elements: x.count ?? null })) })), link: link(p.id, 'a11y') };
  }
  throw fail('Unknown action: ' + name);
}

// One MCP server per request (stateless): the token's user is fixed for that request.
function create(ctx) {
  const server = new Server({ name: 'testnexus', title: 'TestNexus', version: '1.0.0' }, {
    capabilities: { tools: {} },
    instructions: 'TestNexus is a test management and automation platform. Start with list_projects. Projects and stories can be given by name or reference number. Results are read-only, except start_code_scan. Passwords and test data are never shared.',
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const name = req.params.name, args = req.params.arguments && typeof req.params.arguments === 'object' ? req.params.arguments : {};
    if (!TOOLS.some((t) => t.name === name)) return { isError: true, content: [{ type: 'text', text: 'Unknown action: ' + name }] };
    try {
      const out = await run(name, args, ctx);
      return { content: [{ type: 'text', text: JSON.stringify(out, null, 1) }] };
    } catch (e) {
      if (!e.userFacing) console.error('[mcp]', name, e.message);
      return { isError: true, content: [{ type: 'text', text: e.userFacing ? e.message : 'TestNexus could not complete this action. Try again, or open TestNexus.' }] };
    }
  });
  return server;
}

module.exports = { create, TOOLS, redact, stepText, visibleProjects };
