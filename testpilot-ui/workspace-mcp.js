// Administration → MCP access tab (Admin only). MCP access is controlled in this one place:
//   MCP On / Off, whether AI tools may start code scans, every connection with Pause / Resume / Delete, and projects blocked
//   for AI tools. Only Admins can connect an AI tool (profile menu → MCP connections).
// Uses the helpers workspace.js shares as window.TestNexusWorkspace.
(function () {
  const { $, esc, api, state, actionIcon, confirmDanger, notice, dateTime, initialsOf } = window.TestNexusWorkspace || {};
  if (!api) return;
  const badge = (on, text) => '<span class="tn-rpt-badge ' + (on ? 'pass' : 'none') + '">' + esc(text) + '</span>';
  const person = (name, email) => '<span class="tn-row-person tn-person-sm"><span class="tn-avatar tn-avatar-0" aria-hidden="true">' + esc(initialsOf(name || email)) + '</span><span><strong>' + esc(name || email) + '</strong>' + (email ? '<span class="tn-member-email">' + esc(email) + '</span>' : '') + '</span></span>';
  const empty = (cols, text) => '<tr><td colspan="' + cols + '" class="tn-empty">' + esc(text) + '</td></tr>';

  // Administration tabs: Users | MCP access (MCP access only for an Admin). The chosen tab is kept for the session.
  const mcpTab = () => document.querySelector('#adminTabs [data-admin-tab="mcp"]');
  function showAdminTab(tab) {
    if (tab === 'mcp' && mcpTab()?.hidden) tab = 'users';
    for (const b of document.querySelectorAll('#adminTabs [data-admin-tab]')) { const on = b.dataset.adminTab === tab; b.classList.toggle('active', on); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; }
    $('adminPaneUsers').hidden = tab !== 'users';
    $('mcpAdminCard').hidden = tab !== 'mcp';
    try { sessionStorage.setItem('tnAdminTab', tab); } catch {}
  }
  // Inside MCP access: one list at a time (Users | Connections | Projects).
  function showPane(pane) {
    for (const b of document.querySelectorAll('[data-mcp-pane]')) b.setAttribute('aria-checked', String(b.dataset.mcpPane === pane));
    for (const p of document.querySelectorAll('[data-mcp-panel]')) p.hidden = p.dataset.mcpPanel !== pane;
  }

  async function loadMcpAdmin() {
    const card = $('mcpAdminCard');
    if (!card) return;
    const manager = String(state.user?.role || '').toUpperCase() === 'ADMIN';
    if (mcpTab()) mcpTab().hidden = !manager;
    let saved = 'users'; try { saved = sessionStorage.getItem('tnAdminTab') || 'users'; } catch {}
    showAdminTab(saved);
    if (!manager) return;
    let d;
    try { d = await api('/api/mcp/admin'); }
    catch (e) { $('mcpAdminTokens').innerHTML = empty(6, e.message); return; }
    const s = d.settings;
    lastSettings = s;
    $('mcpAdminServer').hidden = d.serverEnabled;
    $('mcpAdminState').innerHTML = badge(s.enabled, s.enabled ? 'On' : 'Off');
    $('mcpKpiEnabled').textContent = s.enabled ? 'On' : 'Off';
    $('mcpKpiEnabledIcon').className = 'tn-kpi-icon ' + (s.enabled ? 'tn-kpi-green' : 'tn-kpi-slate');
    $('mcpKpiActions').textContent = s.allow_actions ? 'Allowed' : 'Read only';
    $('mcpAdminSummary').textContent = s.updated_by_name ? 'Last changed by ' + s.updated_by_name + ', ' + dateTime(s.updated_at) : 'Not changed yet';

    // Usable = not revoked and not expired (a paused key can be resumed); working = usable and not paused.
    const live = (t) => !t.revoked_at && !(t.expires_at && new Date(t.expires_at) <= new Date());
    const working = (t) => live(t) && !t.paused_at;
    $('mcpAdminCount').textContent = d.tokens.filter(live).length;
    $('mcpKpiConnections').textContent = d.tokens.filter(working).length;
    $('mcpKpiUsers').textContent = d.admins;
    $('mcpKpiBlocked').textContent = d.projects.filter((p) => p.blocked).length;
    $('mcpNProjects').textContent = d.projects.length;
    $('mcpAdminTokens').innerHTML = d.tokens.map((t) => {
      const on = live(t);
      const status = t.revoked_at ? badge(false, t.revoked_by_name ? 'Revoked by ' + t.revoked_by_name : 'Revoked') : !on ? badge(false, 'Expired') : t.paused_at ? '<span class="tn-result new" title="Paused ' + esc(dateTime(t.paused_at)) + '">' + esc(t.paused_by_name ? 'Paused by ' + t.paused_by_name : 'Paused') + '</span>' : t.user_active === false ? badge(false, 'User deactivated') : badge(true, 'Active');
      return '<tr><td>' + person(t.user_name, t.user_email) + '</td><td><strong>' + esc(t.name) + '</strong><span class="tn-member-email">' + esc(t.token_prefix) + '…</span></td><td>' + (t.allow_actions ? 'Read and start scans' : 'Read only') + '</td><td>' + esc(dateTime(t.last_used_at)) + '</td><td>' + status + '</td><td><span class="tn-icon-actions">'
        + (on && !t.paused_at ? actionIcon('pause', 'data-mcp-admin-pause="1" data-id="' + esc(t.id) + '" data-name="' + esc(t.name) + '"', 'Pause ' + t.name)
          : (on ? actionIcon('restore', 'data-mcp-admin-pause="0" data-id="' + esc(t.id) + '" data-name="' + esc(t.name) + '"', 'Resume ' + t.name) : '') + actionIcon('remove', 'data-mcp-admin-delete="' + esc(t.id) + '" data-name="' + esc(t.name) + '"', 'Delete ' + t.name + ' from the list')) + '</span></td></tr>';
    }).join('') || empty(6, 'No AI tool is connected yet.');

    $('mcpAdminProjects').innerHTML = d.projects.map((p) => '<tr><td><strong>' + esc(p.name) + '</strong>' + (p.reference_no ? '<span class="tn-member-email">' + esc(p.reference_no) + '</span>' : '') + '</td><td>' + (p.blocked ? badge(false, 'Blocked') : badge(true, 'Allowed')) + '</td><td>'
      + (p.blocked && p.blocked_by_name ? esc(p.blocked_by_name) + '<span class="tn-member-email">' + esc(dateTime(p.blocked_at)) + '</span>' : '<span class="tn-muted">—</span>') + '</td><td><span class="tn-icon-actions">'
      + (p.blocked ? actionIcon('restore', 'data-mcp-project="' + esc(p.id) + '" data-block="0" data-name="' + esc(p.name) + '"', 'Allow AI tools for ' + p.name)
        : actionIcon('pause', 'data-mcp-project="' + esc(p.id) + '" data-block="1" data-name="' + esc(p.name) + '"', 'Block AI tools for ' + p.name)) + '</span></td></tr>').join('') || empty(4, 'No projects yet.');
  }

  let lastSettings = null;
  const modal = () => bootstrap.Modal.getOrCreateInstance($('mcpSettingsModal'));
  // Bootstrap ignores hide() while the popup is still opening: close it as soon as it has opened.
  let closeWhenShown = false;
  $('mcpSettingsModal')?.addEventListener('shown.bs.modal', () => { if (closeWhenShown) { closeWhenShown = false; modal().hide(); } });
  $('mcpSettingsModal')?.addEventListener('hidden.bs.modal', () => { closeWhenShown = false; });
  const closeModal = () => { closeWhenShown = true; modal().hide(); };
  const pick = (name, value) => { for (const r of document.querySelectorAll('input[name="' + name + '"]')) r.checked = r.value === value; };
  const picked = (name) => document.querySelector('input[name="' + name + '"]:checked')?.value;
  const formError = (m) => { $('mcpSettingsError').textContent = m || ''; $('mcpSettingsError').classList.toggle('d-none', !m); };
  function openSettings() {
    const s = lastSettings || {};
    pick('mcpEnabled', s.enabled ? 'on' : 'off');
    pick('mcpActions', s.allow_actions === false ? 'no' : 'yes');
    formError('');
    closeWhenShown = false;
    modal().show();
  }
  async function saveSettings(btn) {
    btn.disabled = true;
    try {
      await api('/api/mcp/admin/settings', { method: 'PATCH', body: JSON.stringify({ enabled: picked('mcpEnabled') === 'on', allowActions: picked('mcpActions') === 'yes' }) });
      closeModal();
      notice('MCP access settings saved.', 'success');
      await loadMcpAdmin();
    } catch (e) { formError(e.message); }
    finally { btn.disabled = false; }
  }
  $('mcpSettingsForm')?.addEventListener('submit', (e) => { e.preventDefault(); saveSettings($('mcpAdminSave')); });

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.adminTab) return showAdminTab(b.dataset.adminTab);
    if (b?.dataset.mcpPane) return showPane(b.dataset.mcpPane);
    if (!b || !b.closest('#mcpAdminCard')) return;
    try {
      if (b.id === 'mcpEditSettings') return openSettings();
      if (b.dataset.mcpProject) {
        const block = b.dataset.block === '1';
        if (block && !(await confirmDanger({ title: 'Block this project?', message: 'No AI tool will see "' + b.dataset.name + '" any more, for any user.', confirmLabel: 'Block' }))) return;
        await api('/api/mcp/admin/projects/' + encodeURIComponent(b.dataset.mcpProject), { method: 'PUT', body: JSON.stringify({ blocked: block }) });
        notice('"' + b.dataset.name + '" is ' + (block ? 'blocked for' : 'allowed for') + ' AI tools.', 'success');
        return await loadMcpAdmin();
      }
      if (b.dataset.mcpAdminDelete) {
        if (!(await confirmDanger({ title: 'Delete connection?', message: 'The connection "' + b.dataset.name + '" will be removed for good. To use TestNexus again, the user needs a new key.', confirmLabel: 'Delete' }))) return;
        await api('/api/mcp/admin/tokens/' + encodeURIComponent(b.dataset.mcpAdminDelete) + '/record', { method: 'DELETE' });
        notice('Connection deleted.', 'success');
        return await loadMcpAdmin();
      }
      if (b.dataset.mcpAdminPause) {
        const pause = b.dataset.mcpAdminPause === '1';
        await api('/api/mcp/admin/tokens/' + encodeURIComponent(b.dataset.id) + '/pause', { method: 'PUT', body: JSON.stringify({ paused: pause }) });
        notice('"' + b.dataset.name + '" is ' + (pause ? 'paused. Resume it to let the AI tool connect again.' : 'resumed.'), 'success');
        return await loadMcpAdmin();
      }
      if (b.dataset.mcpAdminRevoke) {
        if (!(await confirmDanger({ title: 'Revoke connection?', message: 'The AI tool connection "' + b.dataset.name + '" of ' + b.dataset.user + ' will stop working for good; a new key is needed. To stop it for a while, use Pause instead.', confirmLabel: 'Revoke' }))) return;
        await api('/api/mcp/admin/tokens/' + encodeURIComponent(b.dataset.mcpAdminRevoke), { method: 'DELETE' });
        notice('Connection revoked.', 'success');
        return await loadMcpAdmin();
      }
    } catch (err) { notice(err.message); }
  });

  window.loadMcpAdmin = loadMcpAdmin;
})();
