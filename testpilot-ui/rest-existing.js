// API testing page: "How do you want to start?" for a story that already has saved API test cases.
// Same choice and wording as the website testing page (existing-tests.js):
//   /rest.html?projectId=…&storyId=…&mode=existing   saved API test cases of the story
//   /rest.html?projectId=…&storyId=…&mode=new        fresh start (generate test cases)
// Saved cases run in the session they were saved in (one run per session) with the normal runner,
// so results are saved like every other run (Runs & reports, AI report, failed test → task).
(function () {
  if (window.__tnRestExisting) return;
  window.__tnRestExisting = true;
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') === 'existing' ? 'existing' : params.get('mode') === 'new' ? 'new' : 'ask';
  const projectId = params.get('projectId') || '', storyId = params.get('storyId') || '';
  if (mode === 'new' || !projectId || !storyId) return;

  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const setUrl = (m) => { const q = new URLSearchParams(location.search); q.set('mode', m); history.replaceState(null, '', location.pathname + '?' + q.toString()); };
  const listUrl = () => '/api/projects/' + encodeURIComponent(projectId) + '/existing-tests?target=REST&storyId=' + encodeURIComponent(storyId);
  async function call(path, opts = {}) {
    const token = sessionStorage.getItem('aiTestPilotToken') || '';
    const r = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(opts.headers || {}) } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Error(d.reply || 'Request failed (' + r.status + ').');
    return d;
  }
  // Same check wording as the page's own test cards.
  const checkText = (a) => { const v = (x) => typeof x === 'string' ? '"' + x + '"' : JSON.stringify(x); switch (a.operation) { case 'STATUS_EQUALS': return 'Status is ' + a.status; case 'HEADER_EXISTS': return 'Header ' + a.name + ' is present'; case 'HEADER_EQUALS': return 'Header ' + a.name + ' is ' + v(a.value); case 'JSON_PATH_EXISTS': return a.path + ' is present'; case 'JSON_PATH_EQUALS': return a.path + ' is ' + v(a.value); case 'JSON_PATH_NOT_NULL': return a.path + ' is not empty (null)'; case 'BODY_CONTAINS': return 'Answer contains ' + v(a.text); case 'RESPONSE_TIME_AT_MOST': return 'Answer within ' + a.milliseconds + ' ms'; default: return a.operation || 'Unknown check'; } };
  const endpoint = (tc) => { const q = new URLSearchParams(tc.apiRequest?.query || {}).toString(); return String(tc.apiRequest?.method || '') + ' ' + String(tc.apiRequest?.path || '') + (q ? '?' + q : ''); };
  // Login for this run only (the page's step 1 fields); nothing is saved.
  const authPayload = () => ({ type: $('authType')?.value || 'NONE', username: $('runtimeUser')?.value || '', secret: $('runtimeSecret')?.value || '', headerName: $('apiKeyHeader')?.value || '' });

  const style = document.createElement('style');
  style.textContent = `
#existingCases{display:grid;gap:12px;max-height:62vh;overflow:auto;padding-right:4px}
#existingCases .ex-bar{padding:10px 12px;border:1px solid #dbeafe;border-radius:10px;background:#eff6ff;font-size:12.5px;color:#1e3a8a}
#existingCases .ex-empty{padding:28px 10px;text-align:center;color:#64748b;font-size:13px}
#existingCases .case[hidden]{display:none}
body.tn-existing-mode #run,body.tn-existing-mode #cases{display:none!important}`;
  document.head.appendChild(style);

  let data = null, active = false, running = false;
  const cards = () => [...document.querySelectorAll('#existingCases .case')];
  const checks = () => [...document.querySelectorAll('#existingCases .ex-check')];

  function filter() {
    const q = ($('caseSearch')?.value || '').trim().toLowerCase(), ty = $('caseType')?.value || '', pr = $('casePriority')?.value || '';
    for (const c of cards()) c.hidden = !((!q || c.dataset.q.includes(q)) && (!ty || c.dataset.type === ty) && (!pr || c.dataset.priority === pr));
  }
  function summary() {
    if (!active) return;
    filter();
    const total = cards().length, shown = cards().filter((c) => !c.hidden).length, selected = checks().filter((c) => c.checked).length;
    if ($('selCount')) $('selCount').textContent = total ? shown + ' of ' + total + ' shown · ' + selected + ' selected' : '';
    if ($('caseCount')) { $('caseCount').textContent = total + (total === 1 ? ' test' : ' tests'); $('caseCount').classList.toggle('hidden', !total); }
    const btn = $('existingRunBtn');
    if (btn) { btn.disabled = running || !selected; btn.textContent = running ? 'Running…' : 'Start Tests' + (selected ? ' (' + selected + ')' : ''); }
  }

  function render() {
    const host = $('existingCases'); if (!host) return;
    const list = data?.cases || [];
    if (!list.length) { host.innerHTML = '<div class="ex-empty">This story has no saved API test cases that can run. Click Generate AI Test Cases to start fresh.</div>'; summary(); return; }
    host.innerHTML = '<div class="ex-bar">Saved test cases · ' + list.length + ' unique test' + (list.length === 1 ? '' : 's') + ', ready to run. No generation needed.</div>'
      + list.map((tc, i) => {
        const type = String(tc.type || 'functional').toLowerCase(), known = ['positive', 'negative', 'boundary', 'functional'].includes(type) ? type : 'functional', pr = String(tc.priority || 'medium').toLowerCase();
        const checksText = (tc.apiAssertions || []).map((a) => checkText(a || {})), n = checksText.length;
        return '<div class="case ' + known + '" data-type="' + esc(type) + '" data-priority="' + esc(pr) + '" data-q="' + esc([tc.id, tc.title, ...checksText, tc.apiRequest?.path].join(' ').toLowerCase()) + '"><div class="case-head">'
          + '<input type="checkbox" class="ex-check" value="' + i + '" aria-label="Run ' + esc(tc.id) + '" checked><div class="case-body">'
          + '<div class="case-title"><span class="case-no">' + (i + 1) + '</span>' + esc(tc.id) + ' — ' + esc(tc.title) + '</div>'
          + '<div class="case-page-context"><strong>Endpoint:</strong><code>' + esc(endpoint(tc)) + '</code></div>'
          + '<div class="case-meta"><span class="tag type-' + known + '">' + esc(type) + '</span><span class="tag">' + esc(pr) + '</span><span class="tag">' + (/^human/i.test(String(tc.source || '')) ? 'Human' : 'AI / Reviewed') + '</span><span class="tag ready">Automation Ready</span><span>' + n + ' check' + (n === 1 ? '' : 's') + '</span><span class="tag test-category">API</span></div>'
          + (n ? '<div class="expected">Expected: ' + esc(checksText.join(' · ')) + '</div>' : '')
          + '</div></div></div>';
      }).join('');
    summary();
  }

  function enter() {
    if (active) return;
    active = true;
    const cases = $('cases'); if (!cases) return;
    cases.hidden = true;
    const host = document.createElement('div'); host.id = 'existingCases'; host.innerHTML = '<div class="ex-empty">Loading saved test cases…</div>';
    cases.after(host);
    const run = $('run');
    if (run && !$('existingRunBtn')) {
      const btn = document.createElement('button'); btn.type = 'button'; btn.id = 'existingRunBtn'; btn.className = run.className; btn.textContent = 'Start Tests'; btn.disabled = true;
      run.after(btn); document.body.classList.add('tn-existing-mode'); // the page's own run button stays hidden in this mode
      btn.addEventListener('click', start);
    }
    call(listUrl()).then((d) => { data = d; render(); }).catch((e) => { host.innerHTML = '<div class="ex-empty">' + esc(e.message) + '</div>'; });
  }

  function leave() {
    if (!active) return;
    active = false;
    $('existingCases')?.remove(); $('existingRunBtn')?.remove();
    if ($('cases')) $('cases').hidden = false;
    document.body.classList.remove('tn-existing-mode');
    setUrl('new');
  }

  async function start() {
    if (running || !data) return;
    const bySession = new Map();
    for (const c of checks().filter((x) => x.checked)) { const tc = data.cases[Number(c.value)]; if (!tc) continue; if (!bySession.has(tc.sessionId)) bySession.set(tc.sessionId, []); bySession.get(tc.sessionId).push(tc.id); }
    const chosen = [...bySession.entries()], total = chosen.reduce((n, [, ids]) => n + ids.length, 0); if (!total) return;
    running = true; summary();
    if ($('runState')) $('runState').textContent = 'Running';
    let doneBefore = 0, passed = 0, failed = 0, notRun = 0; const errors = [];
    const popup = (cur, finished) => window.TNRunPopup?.show({
      title: finished ? (failed ? 'Completed with failures' : notRun ? 'Completed · ' + notRun + ' could not run' : 'Completed') : 'Running saved tests', total,
      completed: doneBefore + Number(cur?.completed || 0), passed: passed + Number(cur?.passed || 0), failed: failed + Number(cur?.failed || 0), notRun, finished,
      note: finished ? (errors.length ? 'Could not run: ' + errors[0] : 'Saved in Runs & reports.') : 'You can keep working while the tests run.',
    });
    popup(null, false);
    for (const [sessionId, ids] of chosen) {
      try {
        // Run on the environment chosen in step 1 (its address for this API), like the website page's saved tests.
        const envId = $('apiEnv')?.value || '';
        if (envId) await call('/api/projects/' + encodeURIComponent(projectId) + '/sessions/' + encodeURIComponent(sessionId) + '/environment', { method: 'POST', body: JSON.stringify({ environmentId: envId }) });
        await call('/api/test-runs/start', { method: 'POST', body: JSON.stringify({ sessionId, approvedIds: ids, apiAuth: authPayload() }) });
        let cur = {};
        for (let i = 0; i < 480; i++) {
          await new Promise((r) => setTimeout(r, 2500));
          cur = (await call('/api/test-runs/progress/' + encodeURIComponent(sessionId))).progress || {};
          popup(cur, false);
          if (cur.complete) break;
        }
        doneBefore += Number(cur.completed || ids.length); passed += Number(cur.passed || 0); failed += Number(cur.failed || 0);
      } catch (e) { errors.push(ids.join(', ') + ' — ' + e.message); doneBefore += ids.length; notRun += ids.length; }
    }
    running = false; summary(); popup({}, true);
    if ($('runState')) $('runState').textContent = failed ? 'Completed with failures' : notRun ? 'Completed · ' + notRun + ' could not run' : 'Completed';
    if ($('mTotal')) $('mTotal').textContent = doneBefore;
    if ($('mPassed')) $('mPassed').textContent = passed;
    if ($('mFailed')) $('mFailed').textContent = failed;
    if ($('mRate')) $('mRate').textContent = (doneBefore ? Math.round(passed / doneBefore * 100) : 0) + '%';
    if ($('results')) $('results').innerHTML = '<div class="status ' + (failed || notRun ? 'bad' : 'ok') + '">Saved tests finished: ' + passed + ' passed, ' + failed + ' failed' + (notRun ? ', ' + notRun + ' could not run' : '') + '.</div>'
      + (errors.length ? '<div class="sub">' + errors.map(esc).join('<br>') + '</div>' : '')
      + '<div class="sub"><a href="/workspace.html?projectId=' + encodeURIComponent(projectId) + '#executions">Open Runs &amp; reports</a> to see each run and its report.</div>';
  }

  // Filters, Select all / Deselect all and ticks act on the saved list while it is shown.
  document.addEventListener('input', (e) => { if (active && e.target.matches('#caseSearch')) setTimeout(summary, 0); });
  document.addEventListener('change', (e) => { if (active && e.target.matches('#caseType,#casePriority,.ex-check')) setTimeout(summary, 0); });
  document.addEventListener('click', (e) => {
    if (!active) return;
    if (e.target.closest('#caseReset')) setTimeout(summary, 0);
    const all = e.target.closest('#selAll'), none = e.target.closest('#selNone');
    if (all || none) setTimeout(() => { for (const c of cards()) if (!c.hidden) c.querySelector('.ex-check').checked = !!all; summary(); }, 0);
    // Generate = fresh start: leave the saved list.
    if (e.target.closest('#generate')) leave();
  }, true);

  async function ask() {
    let d; try { d = await call(listUrl()); } catch { return; }
    if (!d.cases?.length) { setUrl('new'); return; }
    const manual = d.cases.filter((x) => /^human/i.test(String(x.source || ''))).length;
    const box = document.createElement('dialog');
    box.className = 'tn-start-choice';
    box.innerHTML = '<style>.tn-start-choice{border:0;border-radius:16px;padding:0;width:min(520px,calc(100vw - 32px));box-shadow:0 24px 60px rgba(15,23,42,.3);font-family:inherit}.tn-start-choice::backdrop{background:rgba(15,23,42,.45)}.tn-start-choice .h{padding:18px 20px 6px;font-size:17px;font-weight:800;color:#0f172a}.tn-start-choice .s{padding:0 20px 14px;font-size:13px;color:#64748b}.tn-start-choice .opts{display:grid;gap:10px;padding:0 20px 20px}.tn-start-choice button{display:grid;gap:3px;text-align:left;padding:14px 16px;border:1px solid #e2e8f0;border-radius:12px;background:#fff;cursor:pointer;font:inherit}.tn-start-choice button:hover,.tn-start-choice button:focus-visible{border-color:#2563eb;background:#eff6ff;outline:0}.tn-start-choice b{font-size:14.5px;color:#0f172a}.tn-start-choice span{font-size:12.5px;color:#64748b}</style>'
      + '<div class="h">How do you want to start?</div><div class="s">This story already has saved test cases.</div>'
      + '<div class="opts"><button type="button" data-start="existing"><b>▶ Use existing test cases (' + d.cases.length + ')</b><span>Pick from the saved test cases' + (manual ? ' (' + manual + ' manual)' : '') + ' and run them. No generation needed.</span></button>'
      + '<button type="button" data-start="new"><b>✨ Fresh start</b><span>Generate new test cases with AI.</span></button></div>';
    document.body.appendChild(box);
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-start]'); if (!b) return;
      box.close(); box.remove();
      if (b.dataset.start === 'existing') { setUrl('existing'); data = d; enter(); } else setUrl('new');
    });
    box.addEventListener('cancel', () => { setUrl('new'); box.remove(); });
    box.showModal();
  }

  function boot() {
    if (mode === 'existing') setTimeout(enter, 800);
    else setTimeout(ask, 1500); // after the page has picked the story and its API
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true }); else boot();
})();
