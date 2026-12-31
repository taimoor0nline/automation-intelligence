'use strict';
// Accessibility testing (WCAG 2.2, axe-core). While the normal website tests run, the page each test ends on is checked
// (automation-system/tests/support/e2e.js) and the result is saved on the test result (evidence_json.accessibility).
// Findings are worked out from those results, like the passive security findings: one finding per rule + page +
// environment, Open / Fixed / Reopened from the runs that checked that page. Accept → one developer task per rule.
const db = require('../db');

const LEVELS = ['A', 'AA'];
const SEVERITY = { critical: 'CRITICAL', serious: 'HIGH', moderate: 'MEDIUM', minor: 'LOW' };
// Who usually fixes a rule: most rules are front-end code; colours and sizes come from the design; text alternatives,
// captions and titles from the content. QA can still change the person on the task.
const DESIGN = new Set(['color-contrast', 'color-contrast-enhanced', 'link-in-text-block', 'target-size']);
const CONTENT = new Set(['image-alt', 'input-image-alt', 'area-alt', 'role-img-alt', 'svg-img-alt', 'object-alt', 'video-caption', 'audio-caption', 'document-title', 'image-redundant-alt']);
// TestNexus's own page checks (Accessibility scans only), for the WCAG criteria axe-core cannot check: it reads the page
// but never presses keys, changes the window size or compares pages. The keyboard test presses the Tab key through each
// page like a keyboard or screen reader user; the other checks look at the page at phone width, the form fields'
// borders, things that need dragging, and the menu and link names of the pages checked before in the same scan.
const SCAN_RULES = [
  { id: 'keyboard-reach', help: 'Every button, link and field must be reachable and usable with the Tab key', level: 'A', wcag: ['2.1.1'] },
  { id: 'keyboard-form-submit', help: 'Forms must be possible to send with the keyboard (a Submit button, so Enter works)', level: 'A', wcag: ['2.1.1'] },
  { id: 'keyboard-trap', help: 'Keyboard focus must not get stuck (Tab must always move on)', level: 'A', wcag: ['2.1.2'] },
  { id: 'keyboard-focus-order', help: 'The Tab order must be sensible (no tabindex above 0, no jumps back up the page)', level: 'A', wcag: ['2.4.3'] },
  { id: 'keyboard-focus-visible', help: 'The item that has keyboard focus must be visible (outline or highlight)', level: 'AA', wcag: ['2.4.7'] },
  { id: 'keyboard-focus-hidden', help: 'The item that has keyboard focus must not be hidden behind a sticky header, footer or banner', level: 'AA', wcag: ['2.4.11'] },
  { id: 'keyboard-focus-change', help: 'Moving to an item with the Tab key must not open another page by itself', level: 'A', wcag: ['3.2.1'] },
  { id: 'page-reflow', help: 'The page must work at phone width (320 pixels) without scrolling sideways', level: 'AA', wcag: ['1.4.10'] },
  { id: 'control-contrast', help: 'Form fields must have a visible border or background (contrast 3:1 with the page)', level: 'AA', wcag: ['1.4.11'] },
  { id: 'dragging-alternative', help: 'Anything done by dragging must also be possible with a simple click or tap', level: 'AA', wcag: ['2.5.7'] },
  { id: 'consistent-navigation', help: 'The menu must keep the same order on every page', level: 'AA', wcag: ['3.2.3'] },
  { id: 'consistent-names', help: 'The same link must have the same name on every page', level: 'AA', wcag: ['3.2.4'] },
];
const SCAN_RULE_IDS = new Set(SCAN_RULES.map((r) => r.id));
const isScanRule = (rule) => SCAN_RULE_IDS.has(String(rule || ''));
['keyboard-focus-visible', 'control-contrast', 'page-reflow'].forEach((id) => DESIGN.add(id));
const ownerOf = (rule) => (DESIGN.has(rule) ? 'DESIGN' : CONTENT.has(rule) ? 'CONTENT' : 'UI');
const clean = (list) => [...new Set((Array.isArray(list) ? list : String(list || '').split(/[\s,]+/)).map((x) => String(x).trim().toLowerCase()).filter((x) => /^[a-z0-9-]{2,60}$/.test(x)))].slice(0, 100);

// The settings of the session's environment for a run: { on, level, skip } (missing columns → off).
async function settingsFor(session) {
  try {
    if (!session?.projectId || !session?.environment) return { on: false };
    const row = (await db.query(`select e.a11y_mode, e.a11y_level, e.a11y_skip, p.a11y_paused_at from project_environments e join projects p on p.id=e.project_id
      where e.project_id=$1 and lower(e.name)=lower($2) limit 1`, [session.projectId, String(session.environment)])).rows[0];
    if (!row || row.a11y_mode !== 'ON' || row.a11y_paused_at) return { on: false }; // off for this site, or paused for the whole project
    return { on: true, level: LEVELS.includes(row.a11y_level) ? row.a11y_level : 'AA', skip: clean(row.a11y_skip) };
  } catch { return { on: false }; } // migration 091 not applied yet
}
async function envSettings(projectId) {
  try { return (await db.query('select name, a11y_mode, a11y_level, a11y_skip from project_environments where project_id=$1', [projectId])).rows; } catch { return []; }
}

// Run label like the Runs page: the session's run number, plus the attempt for a re-run in the same session.
const RUN_LABEL = `coalesce(rr.project_run_number, (select min(r2.project_run_number) from test_runs r2 where r2.session_id = rr.session_id and r2.project_id = rr.project_id), rr.run_number)::text
  || case when rr.project_run_number is null and rr.run_number > 1 then ' · attempt ' || rr.run_number else '' end`;

// Every check of a page: the results of the website test runs and of the scans, oldest first.
async function checkRows(projectId) {
  const rows = (await db.query(`select x.external_case_id, x.title, x.evidence_json->'accessibility' pages, rr.id run_id, rr.session_id, ${RUN_LABEL} run_number,
      rr.completed_at, u.display_name executed_by_name, ts.environment
    from test_results x join test_runs rr on rr.id=x.run_id left join users u on u.id=rr.executed_by left join test_sessions ts on ts.id=rr.session_id
    where rr.project_id=$1 and jsonb_typeof(x.evidence_json->'accessibility')='array' and rr.completed_at is not null
    order by rr.completed_at, x.id`, [projectId])).rows.map((r) => ({ ...r, label: 'Run #' + r.run_number }));
  // Scans of the Accessibility tab (one page or the whole website) count like runs: one entry per scan.
  const scans = (await db.query(`select s.id run_id, s.scan_number, coalesce(s.attempt,1) attempt, s.environment, s.pages, s.completed_at, u.display_name executed_by_name
    from accessibility_scans s left join users u on u.id=s.started_by where s.project_id=$1 and s.completed_at is not null and jsonb_array_length(s.pages) > 0`, [projectId]).catch(() => ({ rows: [] }))).rows
    .map((s) => { const label = 'Scan #' + s.scan_number + (s.attempt > 1 ? ' · attempt ' + s.attempt : ''); return { ...s, run_number: 'S' + s.scan_number + '.' + s.attempt, label, scan: true, external_case_id: null, title: label, session_id: null }; });
  rows.push(...scans); rows.sort((a, b) => new Date(a.completed_at) - new Date(b.completed_at));
  return rows;
}
// A rule result still counts with the environment's current settings (skipped rules and AA rules on level A do not).
const counts = (s, v) => !(s && (clean(s.a11y_skip).includes(v.rule) || (s.a11y_level === 'A' && v.level === 'AA')));

// Pages view: the latest check of every page (environment + page). Score = rules passed / (passed + failed); "Please
// check" items are not counted until a person decides.
async function pages(projectId) {
  const rows = await checkRows(projectId);
  const settings = new Map((await envSettings(projectId)).map((e) => [String(e.name).toLowerCase(), e]));
  const map = new Map(), lastKeyboard = new Map();
  for (const r of rows) for (const p of Array.isArray(r.pages) ? r.pages : []) {
    const env = r.environment || '', s = settings.get(String(env).toLowerCase());
    // A check without the scan checks (a test run) keeps the page's latest scan-only results (keyboard test etc.).
    const kb = p.keyboard ? (Array.isArray(p.results) ? p.results : []).filter((v) => isScanRule(v.rule)) : (lastKeyboard.get(env + '|' + p.page) || []);
    if (p.keyboard) lastKeyboard.set(env + '|' + p.page, kb);
    const results = [...(Array.isArray(p.results) ? p.results : []).filter((v) => !isScanRule(v.rule)), ...kb].filter((v) => counts(s, v));
    const fails = results.filter((v) => v.status === 'FAIL'), reviews = results.filter((v) => v.status === 'REVIEW');
    const passes = Math.max(0, Number(p.passes) || 0);
    map.set(env + '|' + p.page, { page: p.page, title: p.title || '', environment: env, passes, failed: fails.length, review: reviews.length,
      elements: fails.reduce((n, v) => n + (Number(v.count) || 1), 0),
      problems: fails.map((v) => ({ rule: v.rule, help: v.help, count: v.count })),
      score: passes + fails.length ? Math.round((passes / (passes + fails.length)) * 100) : 100,
      lastLabel: r.label, lastAt: r.completed_at, lastBy: r.executed_by_name || null, lastIsScan: Boolean(r.scan), lastRunId: r.run_id,
      firstAt: map.get(env + '|' + p.page)?.firstAt || r.completed_at, firstBy: map.has(env + '|' + p.page) ? map.get(env + '|' + p.page).firstBy : (r.executed_by_name || null),
      checks: (map.get(env + '|' + p.page)?.checks || 0) + 1 });
  }
  return [...map.values()].sort((a, b) => a.score - b.score || b.failed - a.failed || a.page.localeCompare(b.page));
}

async function findings(projectId) {
  const rows = await checkRows(projectId);
  const settings = new Map((await envSettings(projectId)).map((e) => [String(e.name).toLowerCase(), e]));
  const map = new Map();
  const note = (f, verdict, r) => {
    const last = f.history[f.history.length - 1];
    if (last && String(last.runId) === String(r.run_id)) { if (verdict === 'FOUND') last.verdict = 'FOUND'; return; } // one entry per run
    f.history.push({ verdict, runId: r.run_id, runNumber: r.run_number, label: r.label, scan: Boolean(r.scan), at: r.completed_at, by: r.executed_by_name });
  };
  for (const r of rows) {
    const env = r.environment || '';
    for (const p of Array.isArray(r.pages) ? r.pages : []) {
      const seen = new Set();
      for (const v of Array.isArray(p.results) ? p.results : []) {
        const key = 'A|' + env + '|' + v.rule + '|' + p.page;
        seen.add(key);
        const f = map.get(key) || { key, rule: v.rule, page: p.page, environment: env, history: [], firstFoundAt: r.completed_at };
        Object.assign(f, { type: v.status, help: v.help, helpUrl: v.helpUrl, wcag: v.wcag || [], level: v.level || 'A', impact: v.impact, count: v.count, targets: v.targets || [],
          pageTitle: p.title || f.pageTitle || '', caseId: r.external_case_id || f.caseId || null, caseTitle: r.external_case_id ? r.title : f.caseTitle || null, sessionId: r.session_id || f.sessionId || null });
        note(f, 'FOUND', r); map.set(key, f);
      }
      // The page was checked in this run: its earlier problems that are gone now count as not seen (fixed).
      // Scan-only problems (keyboard test etc.) count as gone only when this check was a scan (test runs do not run them).
      for (const f of map.values()) if (f.environment === env && f.page === p.page && !seen.has(f.key) && (p.keyboard || !isScanRule(f.rule))) note(f, 'NOT_SEEN', r);
    }
  }
  const decisions = new Map((await db.query(`select d.finding_key, d.decision, d.reason, d.decided_at, u.display_name decided_by_name
      from accessibility_finding_decisions d left join users u on u.id=d.decided_by where d.project_id=$1`, [projectId]).catch(() => ({ rows: [] }))).rows.map((d) => [d.finding_key, d]));
  const out = [];
  for (const f of map.values()) {
    // Rules the environment now skips, and AA rules while it checks only level A, are not shown.
    const s = settings.get(String(f.environment).toLowerCase());
    if (!counts(s, f)) continue;
    const last = f.history[f.history.length - 1], found = f.history.filter((h) => h.verdict === 'FOUND');
    const goneBefore = f.history.some((h, i) => h.verdict === 'NOT_SEEN' && f.history.slice(i + 1).some((n) => n.verdict === 'FOUND'));
    const d = decisions.get(f.key);
    out.push({ key: f.key, rule: f.rule, type: f.type, help: f.help, helpUrl: f.helpUrl, wcag: f.wcag, level: f.level, owner: ownerOf(f.rule),
      severity: SEVERITY[f.impact] || 'MEDIUM', page: f.page, pageTitle: f.pageTitle, environment: f.environment, count: f.count, targets: f.targets,
      caseId: f.caseId, caseTitle: f.caseTitle, sessionId: f.sessionId,
      status: last.verdict === 'NOT_SEEN' ? 'FIXED' : goneBefore ? 'REOPENED' : 'OPEN',
      firstFoundAt: f.firstFoundAt, lastCheckedAt: last.at, lastRunId: last.runId, lastRunNumber: last.runNumber, lastLabel: last.label, lastIsScan: last.scan,
      timesChecked: f.history.length, timesFound: found.length, history: f.history,
      decision: d?.decision || null, decisionReason: d?.reason || null, decidedAt: d?.decided_at || null, decidedByName: d?.decided_by_name || null });
  }
  const order = { OPEN: 0, REOPENED: 0, FIXED: 1 }, sev = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
  return out.sort((a, b) => order[a.status] - order[b.status] || (a.type === 'FAIL' ? 0 : 1) - (b.type === 'FAIL' ? 0 : 1) || sev[a.severity] - sev[b.severity] || a.rule.localeCompare(b.rule) || a.page.localeCompare(b.page));
}

// ---------------- Accept / Reject → one task per rule (and environment) ----------------
const TASK_OPEN = ['PENDING', 'IN_PROGRESS', 'ON_HOLD', 'READY_FOR_RETEST'];
const SEV_WORD = { CRITICAL: 'Critical', HIGH: 'High', MEDIUM: 'Medium', LOW: 'Low' };
const OWNER_WORD = { UI: 'Front-end (UI) developer', DESIGN: 'Design (then front-end)', CONTENT: 'Content (text, images, videos)' };
const taskKeyOf = (f) => 'AT|' + f.environment + '|' + f.rule;
async function openTaskOf(client, projectId, taskKey) {
  return (await client.query(`select w.* from work_items w where w.project_id=$1 and w.deleted_at is null and w.status = any($2::text[])
      and w.metadata->>'a11yTaskKey'=$3 order by w.created_at desc limit 1`, [projectId, TASK_OPEN, taskKey])).rows[0] || null;
}
function describe(rule, pages) {
  const f = pages[0];
  return [
    (SEV_WORD[f.severity] || 'Medium') + ' · WCAG ' + (f.wcag.join(', ') || '—') + ' · Level ' + f.level + ' · Usually fixed by: ' + OWNER_WORD[f.owner],
    'Rule: ' + rule + ' · ' + (f.help || ''),
    'Where (' + pages.length + ' page' + (pages.length === 1 ? '' : 's') + (f.environment ? ', ' + f.environment : '') + '):',
    ...pages.slice(0, 20).map((p) => '- ' + p.page + ' · ' + p.count + ' element(s)' + (p.targets[0] ? ', e.g. ' + p.targets[0] : '')),
    pages.length > 20 ? '… and ' + (pages.length - 20) + ' more pages' : '',
    'How to fix: ' + (f.helpUrl || 'see the Accessibility tab'),
  ].filter(Boolean).join('\n');
}
async function createTask(client, { projectId, f, pages, userId }) {
  const { chooseAssignee, ROLE_LABELS } = require('./failureAssignment');
  const settings = (await client.query('select default_developer from project_workflow_settings where project_id=$1', [projectId])).rows[0] || {};
  const pick = await chooseAssignee(client, { projectId, category: 'ACCESSIBILITY', reason: 'APPLICATION_DEFECT', fallbackDeveloper: settings.default_developer || null });
  const title = ('Accessibility · ' + (f.help || f.rule) + ' · ' + pages.length + ' page' + (pages.length === 1 ? '' : 's')).slice(0, 500);
  const metadata = { source: 'accessibility_finding', a11yTaskKey: taskKeyOf(f), rule: f.rule, wcag: f.wcag, level: f.level, owner: f.owner, environment: f.environment || null,
    severity: f.severity, pages: pages.map((p) => p.page).slice(0, 50), runId: f.lastRunId || null };
  const story = f.sessionId ? (await client.query('select project_story_id from test_sessions where id=$1', [f.sessionId])).rows[0]?.project_story_id || null : null;
  const t = (await client.query(`insert into work_items(project_id,session_id,external_case_id,work_type,title,description,priority,assigned_to,created_by,updated_by,metadata,origin,team_id,assigned_role,assigned_by_system,story_id,failure_count)
      values($1,$2,null,'DEFECT_FIX',$3,$4,$5,$6,$7,$7,$8::jsonb,'ACCESSIBILITY_FINDING',$9,$10,$11,$12,1) returning id,task_number,status`,
    [projectId, f.sessionId || null, title, describe(f.rule, pages), SEV_WORD[f.severity] ? f.severity : 'MEDIUM', pick.userId, userId || null, JSON.stringify(metadata),
      pick.teamId, pick.role, Boolean(pick.userId), story])).rows[0];
  await client.query('insert into work_item_history(work_item_id,event_type,old_status,new_status,performed_by,comment) values($1,$2,null,$3,$4,$5)', [t.id, 'ACCESSIBILITY_TASK_CREATED', 'PENDING', userId || null,
    'Created from the Accessibility tab: accepted. ' + (pick.userId ? 'Assigned by the system to ' + (pick.teamName ? pick.teamName + ' · ' : '') + (ROLE_LABELS[pick.role] || pick.role) + '.' : 'Not assigned: ' + pick.note)]);
  if (pick.userId) await client.query("insert into notification_outbox(project_id,user_id,channel,event_type,subject,payload_json,status) values($1,$2,'IN_APP','WORK_ITEM_ASSIGNED',$3,$4::jsonb,'PENDING')",
    [projectId, pick.userId, 'Accessibility problem to fix: ' + (f.help || f.rule), JSON.stringify({ workItemId: t.id })]);
  const who = pick.userId ? (await client.query('select display_name from users where id=$1', [pick.userId])).rows[0]?.display_name || null : null;
  return { ...t, assigned_to_name: who };
}
async function decide({ projectId, userId, key, decision, reason }) {
  key = String(key || '').slice(0, 2000); decision = String(decision || '').toUpperCase(); reason = String(reason || '').trim().slice(0, 1000);
  if (!key) throw Object.assign(new Error('Finding is missing.'), { statusCode: 400 });
  if (!['ACCEPTED', 'REJECTED', 'CLEAR'].includes(decision)) throw Object.assign(new Error('Decision must be Accept or Reject.'), { statusCode: 400 });
  if (decision === 'REJECTED' && reason.length < 3) throw Object.assign(new Error('Please write the reason.'), { statusCode: 400 });
  const all = await findings(projectId), f = all.find((x) => x.key === key);
  if (decision !== 'CLEAR' && !f) throw Object.assign(new Error('Finding not found in this project.'), { statusCode: 404 });
  const out = await db.withTransaction(async (client) => {
    await client.query('select pg_advisory_xact_lock(hashtext($1))', ['a11y-task:' + projectId + ':' + (f ? taskKeyOf(f) : key)]);
    if (decision === 'CLEAR') { await client.query('delete from accessibility_finding_decisions where project_id=$1 and finding_key=$2', [projectId, key]); return {}; }
    await client.query(`insert into accessibility_finding_decisions(project_id,finding_key,decision,reason,decided_by) values($1,$2,$3,$4,$5)
      on conflict (project_id,finding_key) do update set decision=excluded.decision,reason=excluded.reason,decided_by=excluded.decided_by,decided_at=now()`,
      [projectId, key, decision, decision === 'REJECTED' ? reason : null, userId]);
    const tk = taskKeyOf(f), open = await openTaskOf(client, projectId, tk);
    // The open pages of this rule that are accepted (this one included): they are listed in the one task of the rule.
    const sameRule = all.filter((x) => taskKeyOf(x) === tk && x.status !== 'FIXED' && (x.key === key ? decision === 'ACCEPTED' : x.decision === 'ACCEPTED'));
    if (decision === 'ACCEPTED') {
      if (!open) return { task: await createTask(client, { projectId, f, pages: sameRule, userId }), existing: false };
      const listed = new Set(open.metadata?.pages || []);
      if (!listed.has(f.page)) {
        await client.query(`update work_items set description=$2,metadata=jsonb_set(metadata,'{pages}',$3::jsonb),title=$4,updated_at=now(),updated_by=$5 where id=$1`,
          [open.id, describe(f.rule, sameRule), JSON.stringify(sameRule.map((p) => p.page).slice(0, 50)), ('Accessibility · ' + (f.help || f.rule) + ' · ' + sameRule.length + ' page' + (sameRule.length === 1 ? '' : 's')).slice(0, 500), userId]);
        await client.query('insert into work_item_history(work_item_id,event_type,old_status,new_status,performed_by,comment) values($1,$2,$3,$3,$4,$5)', [open.id, 'ACCESSIBILITY_PAGE_ADDED', open.status, userId || null, 'Also on ' + f.page + ' (accepted).']);
      }
      return { task: { id: open.id, task_number: open.task_number, status: open.status }, existing: true };
    }
    // Reject: the task is cancelled only when no other accepted page of the rule is left.
    if (!open || sameRule.length) return {};
    await client.query("update work_items set status='CANCELLED',closed_at=now(),closed_by=$2,updated_by=$2,updated_at=now() where id=$1", [open.id, userId]);
    await client.query('insert into work_item_history(work_item_id,event_type,old_status,new_status,performed_by,comment) values($1,$2,$3,$4,$5,$6)', [open.id, 'ACCESSIBILITY_REJECTED', open.status, 'CANCELLED', userId || null,
      'Rejected in the Accessibility tab: ' + reason + (/[.!?]$/.test(reason) ? '' : '.') + ' Task cancelled.']);
    return { task: { id: open.id, task_number: open.task_number, status: 'CANCELLED' } };
  });
  db.query('insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,$3,$4::jsonb)', [projectId, userId, 'ACCESSIBILITY_FINDING_' + (decision === 'CLEAR' ? 'DECISION_CLEARED' : decision),
    JSON.stringify({ key, reason: decision === 'REJECTED' ? reason : undefined, taskId: out.task?.id })]).catch(() => {});
  return out;
}

// After a website run: a task waiting for retest is closed when every accepted page of its rule is Fixed, or sent back
// to In progress when a later run still sees the rule on one of them.
async function afterRun(projectId) {
  if (!projectId || !db.isConfigured()) return { fixed: 0, back: 0 };
  const waiting = (await db.query(`select w.id,w.metadata,(select max(h.created_at) from work_item_history h where h.work_item_id=w.id and h.new_status='READY_FOR_RETEST') ready_at
    from work_items w where w.project_id=$1 and w.origin='ACCESSIBILITY_FINDING' and w.deleted_at is null and w.status='READY_FOR_RETEST'`, [projectId]).catch(() => ({ rows: [] }))).rows;
  if (!waiting.length) return { fixed: 0, back: 0 };
  const all = await findings(projectId);
  let fixed = 0, back = 0;
  for (const w of waiting) {
    const pages = all.filter((f) => taskKeyOf(f) === w.metadata?.a11yTaskKey && (w.metadata?.pages || []).includes(f.page));
    if (!pages.length || !pages.every((f) => new Date(f.lastCheckedAt) > new Date(w.ready_at || 0))) continue; // not every page re-checked yet
    const still = pages.filter((f) => f.status !== 'FIXED'), run = pages[0].lastLabel || 'Run #' + pages[0].lastRunNumber;
    await db.withTransaction(async (client) => {
      const cur = (await client.query('select status from work_items where id=$1 for update', [w.id])).rows[0];
      if (cur?.status !== 'READY_FOR_RETEST') return;
      if (!still.length) {
        await client.query("update work_items set status='COMPLETED',completed_at=now(),closed_at=now(),progress_percent=100,updated_at=now() where id=$1", [w.id]);
        await client.query('insert into work_item_history(work_item_id,event_type,old_status,new_status,performed_by,comment) values($1,$2,$3,$4,null,$5)', [w.id, 'ACCESSIBILITY_FIXED', 'READY_FOR_RETEST', 'COMPLETED', 'Not seen any more in ' + run + ': fixed. Task closed.']);
        fixed++;
      } else {
        await client.query("update work_items set status='IN_PROGRESS',failure_count=failure_count+1,updated_at=now() where id=$1", [w.id]);
        await client.query('insert into work_item_history(work_item_id,event_type,old_status,new_status,performed_by,comment) values($1,$2,$3,$4,null,$5)', [w.id, 'ACCESSIBILITY_STILL_FOUND', 'READY_FOR_RETEST', 'IN_PROGRESS', 'Still seen on ' + still.map((f) => f.page).join(', ') + '; back to In progress.']);
        back++;
      }
    });
  }
  return { fixed, back };
}

// Environment settings (project manager): on / off, level, rules to skip.
async function saveSettings({ projectId, environmentId, userId, mode, level, skip }) {
  mode = String(mode || 'ON').toUpperCase(); level = String(level || 'AA').toUpperCase();
  if (!['ON', 'OFF'].includes(mode)) throw Object.assign(new Error('Accessibility checks must be On or Off.'), { statusCode: 400 });
  if (!LEVELS.includes(level)) throw Object.assign(new Error('Level must be A or AA.'), { statusCode: 400 });
  const rules = clean(skip);
  const r = await db.query('update project_environments set a11y_mode=$1,a11y_level=$2,a11y_skip=$3::text[],updated_at=now(),updated_by=$4 where id=$5 and project_id=$6 returning name',
    [mode, level, rules, userId, environmentId, projectId]);
  if (!r.rowCount) throw Object.assign(new Error('Environment not found.'), { statusCode: 404 });
  db.query("insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,'ACCESSIBILITY_SETTINGS_CHANGED',$3::jsonb)", [projectId, userId, JSON.stringify({ environment: r.rows[0].name, mode, level, skip: rules })]).catch(() => {});
  return { mode, level, skip: rules };
}

// The WCAG rules axe-core checks (A and AA), for the "rules to skip" list and the report. axe-core is installed with the
// test engine (automation-system), so it is loaded from there.
let RULES = null;
function rules() {
  if (RULES) return RULES;
  try {
    const path = require('path');
    const axe = require(require.resolve('axe-core', { paths: [path.join(__dirname, '../../automation-system')] }));
    const wcag = (tags) => tags.filter((t) => /^wcag\d{3,5}$/.test(t)).map((t) => { const d = t.slice(4); return d[0] + '.' + d[1] + '.' + d.slice(2); });
    RULES = axe.getRules(['wcag2a', 'wcag21a', 'wcag22a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).map((r) => ({ id: r.ruleId, help: r.help,
      level: r.tags.some((t) => /^wcag2\d?aa$/.test(t)) ? 'AA' : 'A', wcag: wcag(r.tags), owner: ownerOf(r.ruleId) })).concat(SCAN_RULES.map((r) => ({ ...r, owner: ownerOf(r.id) }))).sort((a, b) => a.id.localeCompare(b.id));
  } catch { RULES = []; }
  return RULES;
}

// Accessibility report → "Write summary with AI" (only when asked, like the Security report). Sent: counts, page
// addresses, scores and rule names only (no page text, no element details, no credentials).
async function aiSummary(projectId) {
  const pg = await pages(projectId), f = (await findings(projectId)).filter((x) => x.decision !== 'REJECTED');
  if (!pg.length) return { summary: 'No page has been checked yet. Start a scan in the Accessibility tab, then ask again.', actions: [], cached: false };
  const open = f.filter((x) => x.status !== 'FIXED');
  const rules = [...open.reduce((m, x) => { const g = m.get(x.rule) || { rule: x.rule, title: x.help, wcag: x.wcag, level: x.level, severity: x.severity, fixedBy: x.owner, pages: 0 }; g.pages++; return m.set(x.rule, g); }, new Map()).values()];
  const payload = { pagesChecked: pg.length, cleanPages: pg.filter((p) => !p.failed).length,
    websiteScore: Math.round(pg.reduce((n, p) => n + p.score, 0) / pg.length), pages: pg.slice(0, 30).map((p) => ({ page: p.page, score: p.score, problems: p.failed })),
    openProblems: open.length, fixedProblems: f.filter((x) => x.status === 'FIXED').length, toCheckByPerson: open.filter((x) => x.type === 'REVIEW').length, rules: rules.slice(0, 20) };
  const SYSTEM = 'You write a short accessibility (WCAG 2.2) summary of a website test report for a project manager. Use ONLY the facts given. '
    + 'Never invent problems, pages or numbers. Plain simple English. Return JSON: {"summary": "3 to 5 short sentences", '
    + '"actions": ["up to 4 short actions in order of priority, each naming the problem and who usually fixes it"]}. '
    + 'Mention that automatic checks find only part of the problems and that the results decide, not this summary.';
  const out = await require('./securityReport').cachedAi('a11y-summary', SYSTEM, payload);
  const clip = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  return { summary: clip(out.summary, 1200), actions: (Array.isArray(out.actions) ? out.actions : []).map((a) => clip(a, 250)).filter(Boolean).slice(0, 4), cached: Boolean(out.cached) };
}

// Accessibility report → Code scans: open accessibility problems in the website's code per repository (by level and
// severity), the problem types, and the latest Accessibility check of each repository. The problems and their tasks
// stay on the Code scans tab; this is only the summary (same as the Code scans part of the Security report).
async function codeScans(projectId) {
  const q = (sql) => db.query(sql, [projectId]).then((r) => r.rows).catch(() => []);
  const OPEN = "f.status in ('OPEN','CONFIRMED','REOPENED')";
  const repos = await q(`select f.repository_id, coalesce((select s.repo_full_name from ci_scan_runs s where s.repository_id = f.repository_id order by s.created_at desc limit 1), 'Repository') repo,
      count(*) filter (where ${OPEN})::int open,
      count(*) filter (where ${OPEN} and f.cwe like '%(Level A)%')::int level_a,
      count(*) filter (where ${OPEN} and f.cwe like '%(Level AA)%')::int level_aa,
      count(*) filter (where ${OPEN} and upper(f.severity) in ('CRITICAL','HIGH'))::int high,
      count(*) filter (where ${OPEN} and upper(f.severity) = 'MEDIUM')::int medium,
      count(*) filter (where ${OPEN} and upper(f.severity) in ('LOW','INFO'))::int low,
      count(*) filter (where f.status = 'FIXED')::int fixed, count(*) filter (where f.status = 'REOPENED')::int reopened
    from ci_findings f where f.project_id = $1 and f.category = 'ACCESSIBILITY' group by 1 order by open desc`);
  const types = await q(`select f.title, min(f.cwe) wcag, count(*)::int open from ci_findings f
    where f.project_id = $1 and f.category = 'ACCESSIBILITY' and ${OPEN} group by 1 order by 3 desc, 1 limit 30`);
  const coverage = await q(`select distinct on (s.repository_id) s.repo_full_name repo, s.scan_number, s.completed_at, j.status, j.findings_count, left(coalesce(j.error,''), 160) error
    from ci_scan_runs s join ci_scan_jobs j on j.scan_run_id = s.id where s.project_id = $1 and j.category = 'ACCESSIBILITY' order by s.repository_id, s.created_at desc`);
  return { repos, types, coverage };
}

module.exports = { SCAN_RULES, isScanRule, codeScans, aiSummary, settingsFor, findings, pages, decide, afterRun, saveSettings, ownerOf, clean, rules };
