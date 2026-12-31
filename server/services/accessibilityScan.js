'use strict';
// Accessibility tab → "+ New scan": checks the website page by page without a story.
//  - One page: opens that address and checks it.
//  - Whole website: opens the start page and follows the links of the same website, checking every page it reaches
//    (at most MAX_PAGES). Links that log out or delete something are never opened. It only reads pages.
// When the environment needs a login, the scan first logs in with the environment's test user (the same login step the
// tests use), so the pages behind the login are checked too. The checked pages are saved on the scan and count like a
// test run for the Accessibility findings (Open / Fixed / Came back).
const db = require('../db');
const vault = require('./credentialVault');
const A = require('./accessibility');

const MAX_PAGES = 50;
const STALE_MINUTES = 20; // a scan still "running" after this (TestNexus restarted) is shown as failed
const fail = (code, message) => Object.assign(new Error(message), { statusCode: code });

function cleanPath(value) {
  let v = String(value || '/').trim();
  if (/^https?:\/\//i.test(v)) { try { const u = new URL(v); v = u.pathname + u.search; } catch { throw fail(400, 'The page address is not valid.'); } }
  if (!v.startsWith('/')) v = '/' + v;
  if (v.length > 300 || /\s/.test(v)) throw fail(400, 'The page address is not valid. Example: /feedback');
  return v;
}

// "Log in first as": a test user (role) of the environment, or nobody. Without a choice, the first test user when the
// environment needs a login.
function credentialsOf(env, role) {
  const users = (Array.isArray(env.test_users) ? env.test_users : []).filter((u) => u.passwordEncrypted && u.username);
  if (role === 'NONE' || (!role && !env.login_required)) return null;
  try {
    const user = role ? users.find((u) => String(u.role || '').toLowerCase() === String(role).toLowerCase()) : users[0];
    if (role && !user) throw fail(400, 'This environment has no test user "' + role + '".');
    if (user) return { username: user.username, password: vault.decrypt(user.passwordEncrypted) };
    if (env.test_username && env.test_password_encrypted) return { username: env.test_username, password: vault.decrypt(env.test_password_encrypted) };
  } catch (e) { if (e.statusCode === 400) throw e; throw fail(409, 'The saved test password cannot be read. Re-enter it in the environment settings.'); }
  return null;
}

// The Cypress spec of a scan: one test that opens page after page and checks each one.
function specOf({ pages, whole, login }) {
  const cfg = JSON.stringify({ pages, whole, login, max: MAX_PAGES });
  return `describe('TestNexus accessibility scan', () => {
  it('TestNexus accessibility scan', function () {
    Cypress.on('uncaught:exception', () => false); // a script error of the website does not stop the scan
    const title = this.test.fullTitle(), cfg = ${cfg};
    const queue = [...cfg.pages], seen = new Set(cfg.pages);
    const NEVER = /(log-?out|sign-?out|log-?off|delete|remove|destroy|unsubscribe|deactivate)/i;
    const FILE = /\\.(pdf|zip|rar|png|jpe?g|gif|svg|webp|ico|docx?|xlsx?|pptx?|csv|txt|json|xml|mp4|mp3|wav|css|js|map)$/i;
    let count = 0;
    // Log in like a person: the visible password field, the user field of the same form, then its submit button.
    if (cfg.login) {
      cy.visit('/', { failOnStatusCode: false });
      cy.get('input[type=password]:visible', { timeout: 15000 }).first().then(($pass) => {
        const $form = $pass.closest('form'), $scope = $form.length ? $form : Cypress.$('body');
        const $user = $scope.find('input[type=email],input[type=text],input:not([type])').filter(':visible').first();
        if ($user.length) cy.wrap($user).clear({ log: false }).type(String(Cypress.env('TEST_USERNAME')), { log: false });
        cy.wrap($pass).clear({ log: false }).type(String(Cypress.env('TEST_PASSWORD')), { log: false });
        const $btn = $scope.find('button[type=submit],input[type=submit]').filter(':visible').first();
        const $any = $btn.length ? $btn : $scope.find('button').filter(':visible').filter((i, b) => /log ?in|sign ?in|continue|submit/i.test(b.textContent || b.value || '')).first();
        if ($any.length) cy.wrap($any).click(); else cy.wrap($pass).type('{enter}', { log: false });
      });
      cy.get('input[type=password]:visible', { timeout: 15000 }).should('not.exist'); // logged in (the login form is gone)
    }
    const next = () => {
      if (!queue.length || count >= cfg.max) return;
      const path = queue.shift(); count++;
      cy.visit(path, { failOnStatusCode: false });
      // The automatic rules (axe-core), then the keyboard test (Tab key) on the same page; saved together.
      cy.window({ log: false }).then((win) => Cypress.testNexusA11yCheck(win)).then((res) => {
        if (!res) return;
        const save = (kb) => { if (kb) { res.results.push(...kb.results); res.passes += kb.passes; res.keyboard = true; } cy.task('testNexusAccessibility', { testTitle: title, ...res }, { log: false }); };
        if (typeof Cypress.testNexusKeyboardCheck === 'function') Cypress.testNexusKeyboardCheck().then(save); else save(null);
      });
      if (cfg.whole) cy.document({ log: false }).then((doc) => {
        const here = doc.location;
        doc.querySelectorAll('a[href]').forEach((a) => {
          try {
            const u = new URL(a.getAttribute('href'), here.href);
            if (u.origin !== here.origin || !/^https?:$/.test(u.protocol) || FILE.test(u.pathname) || NEVER.test(u.pathname)) return;
            if (!seen.has(u.pathname)) { seen.add(u.pathname); queue.push(u.pathname); }
          } catch {}
        });
      });
      cy.then(next);
    };
    next();
  });
});`;
}

async function list(projectId) {
  await db.query(`update accessibility_scans set status='FAILED',error='The scan stopped (TestNexus was restarted).',completed_at=now()
    where project_id=$1 and status='RUNNING' and started_at < now() - ($2 || ' minutes')::interval`, [projectId, String(STALE_MINUTES)]).catch(() => {});
  return (await db.query(`select s.id,s.scan_number,s.attempt,s.environment,s.environment_id,s.mode,s.start_path,s.level,s.status,s.error,s.started_at,s.completed_at,s.login_as,
      (select r.scan_number from accessibility_scans r where r.id=s.repeat_of) repeat_of_number,
      (select coalesce(jsonb_agg(p->>'page'),'[]'::jsonb) from jsonb_array_elements(s.pages) p) page_list,
      (select coalesce(jsonb_agg(distinct (r->>'rule')||'|'||(p->>'page')),'[]'::jsonb) from jsonb_array_elements(s.pages) p, jsonb_array_elements(coalesce(p->'results','[]'::jsonb)) r where r->>'status'='FAIL') problem_keys,
      jsonb_array_length(s.pages) pages_checked,u.display_name started_by_name,
      (select coalesce(sum(jsonb_array_length(p->'results')),0) from jsonb_array_elements(s.pages) p) problems
    from accessibility_scans s left join users u on u.id=s.started_by where s.project_id=$1 order by s.started_at desc limit 200`, [projectId]).catch(() => ({ rows: [] }))).rows;
}

// Scans → "Scan again": the same environment, pages and login user as an earlier scan.
async function again({ projectId, scanId, userId }) {
  const old = (await db.query('select * from accessibility_scans where id=$1 and project_id=$2', [scanId, projectId])).rows[0];
  if (!old) throw fail(404, 'Scan not found.');
  if (!old.environment_id) throw fail(409, 'The environment of this scan was deleted.');
  // Scans made before the login user was saved on the scan: it is in the audit event of that scan.
  if (!old.login_as) old.login_as = (await db.query(`select metadata->>'loginAs' l from project_audit_events where project_id=$1 and event_type='ACCESSIBILITY_SCAN_STARTED'
    and (metadata->>'scan')::int=$2 order by created_at asc limit 1`, [projectId, old.scan_number]).catch(() => ({ rows: [] }))).rows[0]?.l || null;
  return start({ projectId, environmentId: old.environment_id, userId, mode: old.mode, paths: String(old.start_path).split(String.fromCharCode(10)), loginAs: !old.login_as || old.login_as === 'DEFAULT' ? '' : old.login_as, repeatOf: old.id });
}

async function start({ projectId, environmentId, userId, mode, paths, loginAs, repeatOf }) {
  mode = String(mode || 'WHOLE').toUpperCase();
  if (!['WHOLE', 'PAGE'].includes(mode)) throw fail(400, 'Choose the whole website or chosen pages.');
  // Whole website: one start page (default "/"). Chosen pages: one address per line.
  const list = (Array.isArray(paths) ? paths : String(paths || '').split(/[\r\n,]+/)).map((x) => String(x).trim()).filter(Boolean);
  if (mode === 'PAGE' && !list.length) throw fail(400, 'Write at least one page address. Example: /feedback');
  const pages = [...new Set((mode === 'WHOLE' ? [list[0] || '/'] : list).map(cleanPath))];
  if (pages.length > MAX_PAGES) throw fail(400, 'At most ' + MAX_PAGES + ' pages in one scan.');
  const startPath = pages.join('\n');
  const env = (await db.query(`select e.*,p.a11y_paused_at from project_environments e join projects p on p.id=e.project_id where e.id=$1 and e.project_id=$2`, [environmentId, projectId])).rows[0];
  if (!env) throw fail(404, 'Environment not found.');
  if (!env.is_active) throw fail(409, 'This environment is disabled.');
  if (env.a11y_paused_at) throw fail(409, 'Accessibility testing is paused for this project. Turn it on first.');
  if (!/^https?:\/\//i.test(env.base_url || '')) throw fail(409, 'This environment has no website address.');
  const credentials = credentialsOf(env, loginAs ? String(loginAs).slice(0, 60) : '');
  const settings = { on: true, level: env.a11y_level === 'A' ? 'A' : 'AA', skip: A.clean(env.a11y_skip) };
  const scan = await db.withTransaction(async (client) => {
    await client.query('select pg_advisory_xact_lock(hashtext($1))', ['a11y-scan:' + projectId]);
    if ((await client.query("select 1 from accessibility_scans where project_id=$1 and status='RUNNING' and started_at > now() - ($2 || ' minutes')::interval", [projectId, String(STALE_MINUTES)])).rowCount)
      throw fail(409, 'A scan is already running for this project. Wait until it finishes.');
    // A repeat keeps the scan number and counts the attempt; a new setup gets the next scan number.
    const root = repeatOf ? (await client.query('select scan_number from accessibility_scans where id=$1 and project_id=$2', [repeatOf, projectId])).rows[0] : null;
    const n = root ? root.scan_number : (await client.query('select coalesce(max(scan_number),0)+1 n from accessibility_scans where project_id=$1', [projectId])).rows[0].n;
    const attempt = root ? (await client.query('select coalesce(max(attempt),0)+1 a from accessibility_scans where project_id=$1 and scan_number=$2', [projectId, n])).rows[0].a : 1;
    return (await client.query(`insert into accessibility_scans(project_id,scan_number,environment_id,environment,mode,start_path,level,started_by,login_as,repeat_of,attempt)
      values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *`, [projectId, n, env.id, env.name, mode, startPath, settings.level, userId,
      loginAs ? String(loginAs).slice(0, 60) : (credentials ? 'DEFAULT' : 'NONE'), repeatOf || null, attempt])).rows[0];
  });
  db.query("insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,'ACCESSIBILITY_SCAN_STARTED',$3::jsonb)",
    [projectId, userId, JSON.stringify({ scan: scan.scan_number, attempt: scan.attempt, environment: env.name, mode, pages, loginAs: loginAs || undefined })]).catch(() => {});
  // The scan runs in the background; the tab shows "Scanning…" until it is done.
  run(scan, env, settings, credentials).catch(() => {});
  return scan;
}

async function run(scan, env, settings, credentials) {
  let pages = [], error = null;
  try {
    const { executeSingleGeneratedSpec } = require('./singleSpecRunner');
    const exec = await executeSingleGeneratedSpec({ script: specOf({ pages: String(scan.start_path).split('\n'), whole: scan.mode === 'WHOLE', login: Boolean(credentials) }) },
      { baseUrl: String(env.base_url).replace(/\/+$/, ''), credentials: credentials || undefined, securitySkip: ['ALL'], a11y: settings },
      { approvedIds: [], video: false, headed: false, screenshotEachTest: false, screenshotOnRunFailure: false, completionPauseMs: 0, timeoutMs: 600000 });
    for (const t of exec?.summary?.tests || []) pages.push(...(t.evidence?.accessibility || []));
    if (!exec?.ok) error = /BUSY/i.test(String(exec?.error)) ? 'Another test run is using the browser. Try again when it is finished.' : String(exec?.error || 'The scan could not run.').slice(0, 500);
    else if (!pages.length) error = 'No page could be checked. Check the website address' + (credentials ? ' and the test user' : '') + ' of the environment.';
  } catch (e) { error = String(e?.message || e).slice(0, 500); }
  await db.query(`update accessibility_scans set status=$2,pages=$3::jsonb,error=$4,completed_at=now() where id=$1`,
    [scan.id, pages.length ? 'DONE' : 'FAILED', JSON.stringify(pages), pages.length ? (error ? 'Stopped early: ' + error : null) : error]).catch(() => {});
  // Tasks waiting for a retest: a scan re-checks their pages like a test run.
  if (pages.length) A.afterRun(scan.project_id).catch(() => {});
}

// One attempt with everything it found (Scans → 👁 → attempt 👁).
async function one(projectId, scanId) {
  const r = (await db.query(`select s.id,s.scan_number,s.attempt,s.environment,s.mode,s.start_path,s.status,s.error,s.pages,s.started_at,s.completed_at,s.login_as,u.display_name started_by_name
    from accessibility_scans s left join users u on u.id=s.started_by where s.id=$1 and s.project_id=$2`, [scanId, projectId])).rows[0];
  if (!r) throw fail(404, 'Scan not found.');
  return r;
}

module.exports = { list, one, start, again, specOf, MAX_PAGES };
