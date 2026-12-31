// Profile menu → MCP connections (Admin only): connect an AI tool (GitHub Copilot, Claude, Cursor) to TestNexus
// through MCP in 4 steps, the same step cards as the GitHub Actions setup: 1 choose the AI tool, 2 create a key
// (shown once), 3 add TestNexus to the tool (ready file or command), 4 try it. "Your connections" lists the keys.
// Loaded on demand by the profile menus (profile-menu.js, top-bar.js); self-contained styles, same look as other popups.
(function () {
  if (window.TestNexusMcpAccess) return;
  const TOKEN_KEY = 'aiTestPilotToken';
  const ICON = {
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
    remove: '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7M10 11v5m4-5v5"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 20h14"/>',
    pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
    restore: '<path d="M3 11a9 9 0 1 1 2 6"/><path d="M3 4v7h7"/>',
    reject: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  };
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[c]);
  const icon = (name, attrs, label) => '<button type="button" class="tnm-icon' + (name === 'remove' || name === 'reject' ? ' tnm-danger' : '') + '" ' + attrs + ' aria-label="' + esc(label) + '" title="' + esc(label) + '"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + ICON[name] + '</svg></button>';
  const when = (v) => v ? new Date(v).toLocaleString(undefined, { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
  const day = (v) => v ? new Date(v).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : 'Never';

  function styles() {
    if (document.getElementById('tnMcpStyles')) return;
    const s = document.createElement('style');
    s.id = 'tnMcpStyles';
    s.textContent = `
      .tnm-dialog{width:min(800px,calc(100vw - 32px));max-height:calc(100vh - 32px);border:1px solid #e2e8f0;border-radius:14px;padding:0;box-shadow:0 24px 60px rgba(15,23,42,.3);color:#0f172a;font-family:inherit;overflow:hidden}
      .tnm-dialog::backdrop{background:rgba(15,23,42,.45)}
      .tnm-body{padding:16px 18px;max-height:calc(100vh - 34px);overflow-y:auto;overflow-x:hidden;font-size:13px;line-height:1.5}
      .tnm-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}
      .tnm-body h3{font-size:16px;font-weight:600;margin:0 0 2px}
      .tnm-muted{color:#64748b;font-size:12.5px;margin:0}
      .tnm-input,.tnm-select{box-sizing:border-box;border:1px solid #dae2ef;border-radius:9px;padding:6px 10px;font:inherit;font-size:12.5px;height:34px;background:#fff;color:#0f172a}
      .tnm-input{flex:1 1 180px;min-width:0}.tnm-select{flex:0 0 auto;max-width:100%}
      .tnm-input:focus,.tnm-select:focus{outline:none;border-color:#869fff;box-shadow:0 0 0 3px #e9edff}
      .tnm-hint{font-size:12px;color:#64748b;margin-top:4px;line-height:1.5}
      .tnm-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:34px;padding:0 14px;border-radius:8px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;white-space:nowrap}
      .tnm-primary{background:#3158ea;border:1px solid #3158ea;color:#fff}.tnm-primary:hover{background:#2346d5;border-color:#2346d5}
      .tnm-btn:disabled{opacity:.55;cursor:not-allowed}
      .tnm-icon{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;padding:6px;border:1px solid transparent;border-radius:9px;color:#36547a;background:transparent;cursor:pointer;flex-shrink:0}
      .tnm-icon:hover{background:#eaf0ff;color:#2457b4;border-color:#cfdbf5}.tnm-icon:focus-visible,.tnm-btn:focus-visible,.tnm-switch button:focus-visible,.tnm-tools input:focus-visible+span{outline:3px solid #94adff;outline-offset:2px}
      .tnm-danger{color:#b91c1c}.tnm-danger:hover{background:#fee2e2;color:#991b1b;border-color:#fecaca}
      .tnm-box{display:flex;align-items:center;gap:8px;margin-top:6px;padding:5px 5px 5px 10px;border:1px solid #e2e8f0;border-radius:9px;background:#f8fafc}
      .tnm-box code{flex:1;min-width:0;font-family:ui-monospace,Consolas,monospace;font-size:12px;overflow-wrap:anywhere;color:#0f172a}
      .tnm-note{margin-top:10px;padding:9px 12px;border:1px solid #fde68a;background:#fffbeb;color:#713f12;border-radius:8px;font-size:12.5px}
      .tnm-ok{padding:7px 10px;border:1px solid #bbf7d0;background:#f0fdf4;color:#14532d;border-radius:8px;font-size:12.5px}
      .tnm-error{color:#b91c1c;font-size:12.5px;margin-top:6px}.tnm-error:empty{display:none}
      .tnm-switch{display:inline-flex;gap:2px;margin-top:12px;padding:3px;border:1px solid #dde3ec;border-radius:10px;background:#eef1f6}
      .tnm-switch button{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 14px;border:0;border-radius:7px;background:transparent;color:#475569;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
      .tnm-switch button:hover{background:#e2e8f0;color:#0f172a}
      .tnm-switch button[aria-checked="true"]{background:#0f1f5c;color:#fff}
      .tnm-switch button span{min-width:20px;padding:0 6px;border-radius:99px;background:#e2e8f0;color:#334155;font-size:11px;line-height:18px;text-align:center}
      .tnm-switch button[aria-checked="true"] span{background:rgba(255,255,255,.2);color:#fff}
      .tnm-steps{margin-top:10px;display:flex;flex-direction:column;gap:6px}
      .tnm-step{display:flex;gap:12px;padding:8px 14px;border:1px solid #e2e8f0;border-radius:12px;background:#fff;box-shadow:0 1px 2px rgba(15,23,42,.04)}
      .tnm-num{flex:0 0 24px;height:24px;display:inline-grid;place-items:center;border-radius:50%;background:#0f1f5c;color:#fff;font-size:12px;font-weight:700}
      .tnm-stepbody{flex:1;min-width:0}.tnm-steptitle{font-weight:600;font-size:14.5px;line-height:24px;color:#0f172a;margin-bottom:2px}
      .tnm-path{font-size:12.5px;color:#475569;line-height:1.55;overflow-wrap:anywhere}.tnm-path code{font-family:ui-monospace,Consolas,monospace;font-size:11.5px}
      .tnm-tools{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 0;padding:0;border:0}
      .tnm-tools label{cursor:pointer}.tnm-tools input{position:absolute;opacity:0;pointer-events:none}
      .tnm-tools span{display:inline-flex;align-items:center;height:30px;padding:0 12px;border:1px solid #dae2ef;border-radius:99px;background:#fff;color:#334155;font-size:12.5px;font-weight:600}
      .tnm-tools label:hover span{background:#f1f5ff;border-color:#c7d2fe}
      .tnm-tools input:checked+span{background:#0f1f5c;border-color:#0f1f5c;color:#fff}
      .tnm-form{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:4px}
      .tnm-filecard{display:flex;align-items:center;gap:10px;margin-top:8px;padding:6px 8px 6px 10px;border:1px solid #e2e8f0;border-radius:9px;background:#f8fafc}
      .tnm-fileicon{flex:0 0 auto;color:#36547a}.tnm-filemeta{flex:1;min-width:0}.tnm-filemeta strong{font-family:ui-monospace,Consolas,monospace;font-size:13px}
      .tnm-filetext{margin:8px 0 0;max-height:220px;overflow-y:auto;overflow-x:hidden;white-space:pre-wrap;overflow-wrap:anywhere;font-family:ui-monospace,Consolas,monospace;font-size:11.5px;line-height:1.5;padding:10px;border:1px solid #e2e8f0;border-radius:8px;background:#fff;color:#0f172a}
      .tnm-table{width:100%;border-collapse:collapse;margin-top:10px;table-layout:fixed;font-size:12.5px}
      .tnm-table th{text-align:left;font-weight:600;color:#475569;background:#f8fafc;border-bottom:1px solid #e2e8f0;padding:6px 8px}
      .tnm-table td{border-bottom:1px solid #eef1f6;padding:6px 8px;vertical-align:middle;overflow-wrap:anywhere}
      .tnm-table th:last-child,.tnm-table td:last-child{width:84px;text-align:right;white-space:nowrap}
      .tnm-empty{margin-top:10px;padding:14px;border:1px dashed #dae2ef;border-radius:10px;text-align:center;color:#64748b;font-size:12.5px}
      .tnm-badge{display:inline-block;padding:2px 8px;border-radius:99px;font-size:11px;font-weight:700;border:1px solid}
      .tnm-on{background:#f0fdf4;border-color:#bbf7d0;color:#166534}.tnm-pause{background:#fffbeb;border-color:#fde68a;color:#b45309}.tnm-off{background:#f1f5f9;border-color:#e2e8f0;color:#475569}.tnm-act{background:#eef2ff;border-color:#c7d2fe;color:#3730a3}
      .tnm-foot{margin-top:12px;padding-top:10px;border-top:1px solid #eef1f6}
      .tnm-link{display:inline-block;margin-top:6px;padding:0;border:0;background:none;color:#3158ea;font:inherit;font-size:12px;font-weight:600;cursor:pointer;text-decoration:underline}.tnm-link:hover{color:#2346d5}.tnm-link:focus-visible{outline:3px solid #94adff;outline-offset:2px}
      .tnm-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
    `;
    document.head.appendChild(s);
  }

  async function api(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json' }, t = sessionStorage.getItem(TOKEN_KEY);
    if (t) headers.Authorization = 'Bearer ' + t;
    const r = await fetch(path, { ...opts, headers });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.reply || 'The request failed.');
    return body;
  }

  // Ready-to-copy setup for each AI tool (the token is filled in only right after it is created).
  const TOOLS = [
    ['vscode', 'VS Code (GitHub Copilot)'], ['claude-code', 'Claude Code'], ['cursor', 'Cursor'], ['claude-desktop', 'Claude Desktop'], ['other', 'Other AI tool'],
  ];
  // Arrays of plain strings on one line, so the setup stays short and needs no scrolling.
  const json = (o) => JSON.stringify(o, null, 2).replace(/\[\s+((?:"(?:[^"\\]|\\.)*",?\s*)+)\]/g, (m, inner) => '[' + inner.trim().split(/",\s*"/).join('", "') + ']');
  function setup(tool, url, token) {
    const tok = token || '<your key>';
    if (tool === 'claude-code') return { text: json({ mcpServers: { testnexus: { type: 'http', url, headers: { Authorization: 'Bearer ' + tok } } } }), cmd: 'claude mcp add --transport http testnexus ' + url + ' --header "Authorization: Bearer ' + tok + '"' };
    if (tool === 'vscode') return { where: 'Add this to .vscode/mcp.json (or run "MCP: Add Server" in VS Code), then use Copilot Chat in Agent mode:', text: json({ servers: { testnexus: { type: 'http', url, headers: { Authorization: 'Bearer ' + tok } } } }) };
    if (tool === 'cursor') return { where: 'Add this to .cursor/mcp.json (Cursor Settings → MCP):', text: json({ mcpServers: { testnexus: { url, headers: { Authorization: 'Bearer ' + tok } } } }) };
    if (tool === 'claude-desktop') return { where: 'Add this to claude_desktop_config.json (Settings → Developer → Edit Config). Needs Node.js on that computer:', text: json({ mcpServers: { testnexus: { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', 'Authorization:${TESTNEXUS_AUTH}'], env: { TESTNEXUS_AUTH: 'Bearer ' + tok } } } }) };
    return { where: 'Any AI tool that supports MCP over HTTP with a header:', text: 'Address: ' + url + '\nHeader:  Authorization: Bearer ' + tok };
  }

  // Step 3 and 4 for each AI tool: where the setup goes, the file to add (or a command) and how to check it works.
  const GUIDE = {
    vscode: { name: 'VS Code', file: 'mcp.json', path: 'Open an <b>empty folder</b> in a new VS Code window, create <code>.vscode/mcp.json</code>, paste the file and save.',
      check: 'Open <b>Copilot Chat</b> → switch to <b>Agent</b> mode → the tools icon shows <b>testnexus</b>.' },
    'claude-code': { name: 'Claude Code', file: '.mcp.json', noDownload: true, path: 'Open an <b>empty folder</b> in VS Code, create a file named <code>.mcp.json</code> in it, paste the file and save.',
      check: 'Press <b>Ctrl+Shift+P</b> → <b>Claude Code: Open in New Tab</b>; if asked to use <b>testnexus</b>, click <b>Allow</b>.' },
    cursor: { name: 'Cursor', file: 'mcp.json', path: 'Open an <b>empty folder</b> in Cursor, create <code>.cursor/mcp.json</code>, paste the file and save.',
      check: 'Open <b>Cursor Settings → MCP</b>: <b>testnexus</b> has a green dot.' },
    'claude-desktop': { name: 'Claude Desktop', file: 'claude_desktop_config.json', path: 'In Claude Desktop open <b>Settings → Developer → Edit Config</b>, paste the file and save. Needs Node.js on this computer.',
      check: 'Restart Claude Desktop: the tools icon in the chat shows <b>testnexus</b>.' },
    other: { name: 'your AI tool', path: 'Add an MCP server of type <b>HTTP</b> with this address and header:',
      check: 'Check that your AI tool lists <b>testnexus</b> as a connected tool.' },
  };
  const FILE_ICON = '<svg class="tnm-fileicon" viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/><text x="12" y="17.5" text-anchor="middle" font-size="5" font-weight="700" stroke="none" fill="currentColor">JSON</text></svg>';

  let dialog, state = { tool: localStorage.getItem('tnMcpTool') || 'vscode', tab: 'connect' };
  if (!TOOLS.some(([v]) => v === state.tool)) state.tool = 'vscode';
  function ensureDialog() {
    if (dialog) return dialog;
    styles();
    dialog = document.createElement('dialog');
    dialog.className = 'tnm-dialog';
    dialog.id = 'tnMcpDialog';
    dialog.setAttribute('aria-labelledby', 'tnMcpTitle');
    dialog.innerHTML = '<div class="tnm-body" id="tnMcpBody"></div>';
    document.body.appendChild(dialog);
    dialog.addEventListener('click', onClick);
    dialog.addEventListener('change', (e) => {
      if (e.target.name === 'tnMcpTool') { state.tool = e.target.value; localStorage.setItem('tnMcpTool', state.tool); paintTool(); }
    });
    dialog.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'tnMcpName') { e.preventDefault(); dialog.querySelector('[data-mcp-save]')?.click(); } });
    dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
    return dialog;
  }
  const body = () => dialog.querySelector('#tnMcpBody');
  const $d = (id) => dialog.querySelector('#' + id);
  const head = (sub) => '<div class="tnm-head"><div><h3 id="tnMcpTitle">MCP connections</h3>' + (sub ? '<p class="tnm-muted">' + sub + '</p>' : '') + '</div>' + icon('close', 'data-mcp-close', 'Close') + '</div>';
  const step = (n, title, inner, id) => '<div class="tnm-step"' + (id ? ' id="' + id + '"' : '') + '><span class="tnm-num" aria-hidden="true">' + n + '</span><div class="tnm-stepbody"><div class="tnm-steptitle"' + (id ? ' id="' + id + 'Title"' : '') + '>' + title + '</div>' + inner + '</div></div>';

  // Step 2 form (or, right after creating, the key shown once).
  function keyStep() {
    if (state.secret) return '<div class="tnm-ok">Key created: <b>' + esc(state.created.name) + '</b> · ' + (state.created.allow_actions ? 'read and start scans' : 'read only') + ' · expires ' + esc(day(state.created.expires_at)) + '. Copy it now: it is shown only once. It is already filled in below.</div>'
      + '<div class="tnm-box"><code id="tnMcpSecret">' + esc(state.secret) + '</code>' + icon('copy', 'data-mcp-copy="tnMcpSecret"', 'Copy the key') + '</div>';
    return '<div class="tnm-form"><label class="tnm-sr" for="tnMcpName">Name</label><input id="tnMcpName" class="tnm-input" maxlength="80" placeholder="Name, for example: My VS Code" autocomplete="off">'
      + '<label class="tnm-sr" for="tnMcpExpires">Expires</label><select id="tnMcpExpires" class="tnm-select"><option value="30" selected>Expires in 30 days</option><option value="90">Expires in 90 days</option><option value="180">Expires in 180 days</option><option value="365">Expires in 1 year</option></select>'
      + '<label class="tnm-sr" for="tnMcpAccess">Access</label><select id="tnMcpAccess" class="tnm-select"><option value="read" selected>Read only</option>' + (state.allowActions ? '<option value="actions">Read and start code scans</option>' : '') + '</select>'
      + '<button type="button" class="tnm-btn tnm-primary" data-mcp-save>Create key</button></div>'
      + '<div class="tnm-error" id="tnMcpError" role="alert"></div>'
      + '<div class="tnm-hint">The key works as you and is shown only once.' + (state.active ? ' You have ' + state.active + ' active key' + (state.active === 1 ? '' : 's') + ': use the one you copied, or create a new one.' : '') + '</div>';
  }
  // Steps 3 and 4 for the chosen tool; the key is filled in only right after it is created.
  function paintTool() {
    const g = GUIDE[state.tool], s = setup(state.tool, state.url, state.secret);
    $d('tnMcpStep3Title').textContent = 'Add TestNexus to ' + g.name;
    let inner = '<div class="tnm-path">' + g.path + '</div>';
    if (g.file) {
      const lines = s.text.split('\n').length;
      inner += '<div class="tnm-filecard">' + FILE_ICON + '<div class="tnm-filemeta"><strong>' + esc(g.file) + '</strong><div class="tnm-muted">Setup file · ' + lines + ' lines</div></div>'
        + '<span>' + icon('eye', 'data-mcp-view aria-expanded="false" aria-controls="tnMcpFileView"', 'Show the file') + (g.noDownload ? '' : icon('download', 'data-mcp-download="' + esc(g.file) + '"', 'Download the file')) + icon('copy', 'data-mcp-copy="tnMcpSetup"', 'Copy the file') + '</span></div>'
        + '<pre id="tnMcpFileView" class="tnm-filetext" hidden></pre>'
        + (s.cmd ? '<button type="button" class="tnm-link" data-mcp-alt aria-expanded="false" aria-controls="tnMcpAlt">Or use the claude command in a terminal</button><div id="tnMcpAlt" hidden><div class="tnm-box"><code id="tnMcpCmd"></code>' + icon('copy', 'data-mcp-copy="tnMcpCmd"', 'Copy the command') + '</div></div>' : '');
    } else inner += '<div class="tnm-box"><code id="tnMcpCmd"></code>' + icon('copy', 'data-mcp-copy="tnMcpSetup"', 'Copy') + '</div>';
    inner += '<textarea id="tnMcpSetup" hidden readonly></textarea>' + (state.secret ? '' : '<div class="tnm-hint">Replace <code>&lt;your key&gt;</code> with your key from step 2.</div>');
    $d('tnMcpStep3Body').innerHTML = inner;
    $d('tnMcpSetup').value = s.text;
    if ($d('tnMcpFileView')) $d('tnMcpFileView').textContent = s.text;
    if ($d('tnMcpCmd')) $d('tnMcpCmd').textContent = s.cmd || s.text;
    $d('tnMcpStep4Body').innerHTML = '<div class="tnm-path">' + g.check + ' Then ask: <b>"List my TestNexus projects"</b></div>';
  }

  function connectView(d) {
    const tools = '<fieldset class="tnm-tools"><legend class="tnm-sr">AI tool</legend>' + TOOLS.map(([v, t]) => '<label><input type="radio" name="tnMcpTool" value="' + v + '"' + (v === state.tool ? ' checked' : '') + '><span>' + esc(t) + '</span></label>').join('') + '</fieldset>';
    return '<div class="tnm-steps">'
      + step(1, 'Choose your AI tool', tools)
      + step(2, 'Create your key', keyStep(), 'tnMcpStep2')
      + step(3, '', '<div id="tnMcpStep3Body"></div>', 'tnMcpStep3')
      + step(4, 'Try it', '<div id="tnMcpStep4Body"></div>')
      + '</div>'
      + (d.local ? '<div class="tnm-hint" style="margin-top:6px">Local address (' + esc(d.mcpUrl) + '): AI tools on this computer can connect.</div>' : '');
  }
  function connectionsView(d) {
    const rows = d.tokens.map((t) => {
      const expired = t.expires_at && new Date(t.expires_at) <= new Date(), on = !t.revoked_at && !expired;
      const status = t.revoked_at ? '<span class="tnm-badge tnm-off"' + (t.revoked_by_manager ? ' title="Revoked by an Admin">Revoked by Admin' : '>Revoked') + '</span>' : expired ? '<span class="tnm-badge tnm-off">Expired</span>' : t.paused_at ? '<span class="tnm-badge tnm-pause">' + (t.paused_by_admin ? 'Paused by Admin' : 'Paused') + '</span>' : '<span class="tnm-badge tnm-on">Active</span>';
      const access = t.allow_actions ? '<span class="tnm-badge tnm-act">Read and start scans</span>' : '<span class="tnm-badge tnm-off">Read only</span>';
      return '<tr><td><b>' + esc(t.name) + '</b><div class="tnm-hint" style="margin-top:0"><code>' + esc(t.token_prefix) + '…</code></div></td><td>' + status + '</td><td>' + access + '</td><td>' + esc(when(t.last_used_at)) + '</td><td>' + esc(day(t.expires_at)) + '</td><td>'
        + (on && !t.paused_at ? icon('pause', 'data-mcp-pause="1" data-id="' + esc(t.id) + '"', 'Pause ' + t.name) : (on ? icon('restore', 'data-mcp-pause="0" data-id="' + esc(t.id) + '"', 'Resume ' + t.name) : '') + icon('remove', 'data-mcp-delete="' + esc(t.id) + '" data-name="' + esc(t.name) + '"', 'Delete ' + t.name + ' from the list')) + '</td></tr>';
    }).join('');
    return rows ? '<table class="tnm-table"><thead><tr><th style="width:28%">Name</th><th style="width:14%">Status</th><th style="width:22%">Access</th><th style="width:22%">Last used</th><th style="width:14%">Expires</th><th><span class="tnm-sr">Actions</span></th></tr></thead><tbody>' + rows + '</tbody></table>'
      + '<div class="tnm-hint">Pause a key to stop that AI tool; Resume turns it back on. To remove a key, pause it, then delete it.</div>'
      : '<div class="tnm-empty">No connections yet. Use <b>Connect</b> to add your AI tool.</div>';
  }

  async function list(keep) {
    ensureDialog();
    if (!keep) { state.secret = null; state.created = null; }
    if (!dialog.open) { body().innerHTML = head() + '<p class="tnm-muted" style="margin-top:8px">Loading…</p>'; dialog.showModal(); }
    let d;
    try { d = await api('/api/mcp/tokens'); }
    catch (e) { body().innerHTML = head() + '<div class="tnm-error">' + esc(e.message) + '</div>'; return; }
    state.url = d.mcpUrl; state.allowActions = d.allowActions !== false;
    const active = d.tokens.filter((t) => !t.revoked_at && !(t.expires_at && new Date(t.expires_at) <= new Date())).length;
    state.active = active;
    const n = (d.projects || []).length;
    const block = !d.serverEnabled ? 'The MCP connector is turned off on this server (MCP_ENABLED=false).'
      : !d.enabled ? 'MCP access is turned off for this TestNexus. An Admin can turn it on in Administration → MCP access.'
      : d.youAllowed === false ? 'Only an Admin can connect an AI tool to TestNexus through MCP.'
      : !d.canConnect ? 'There is no project that AI tools can use yet (all projects are blocked in Administration → MCP access).' : '';
    if (!keep) state.tab = block || !active ? 'connect' : 'list';
    if (block) state.tab = 'list';
    const sub = block ? 'Connect your AI tool to TestNexus.' : 'Connect your AI tool to TestNexus. It can see <b>' + n + ' project' + (n === 1 ? '' : 's') + '</b>; passwords and test data are never shared.';
    body().innerHTML = head(sub)
      + (block ? '<div class="tnm-note">' + esc(block) + '</div>' : '<div class="tnm-switch" role="radiogroup" aria-label="View"><button type="button" role="radio" data-mcp-tab="connect" aria-checked="' + (state.tab === 'connect') + '">Connect</button><button type="button" role="radio" data-mcp-tab="list" aria-checked="' + (state.tab === 'list') + '">Your connections <span>' + active + '</span></button></div>')
      + '<div id="tnMcpPane">' + (state.tab === 'connect' && !block ? connectView(d) : connectionsView(d)) + '</div>'
      + '<div class="tnm-foot tnm-hint">AI tools can only read' + (state.allowActions ? ', and start a code scan with a key that allows it' : '') + '. Nothing is changed or deleted; every use is in the audit log.</div>';
    if (state.tab === 'connect' && !block) paintTool();
  }

  async function save(btn) {
    const name = $d('tnMcpName').value.trim(), err = $d('tnMcpError');
    err.textContent = '';
    if (!name) { err.textContent = 'Enter a name for the key.'; $d('tnMcpName').focus(); return; }
    btn.disabled = true;
    try {
      const exp = $d('tnMcpExpires').value;
      const r = await api('/api/mcp/tokens', { method: 'POST', body: JSON.stringify({ name, allowActions: $d('tnMcpAccess').value === 'actions', expiresInDays: exp ? Number(exp) : null }) });
      state.secret = r.secret; state.created = r.token; state.active = (state.active || 0) + 1;
      const s2 = $d('tnMcpStep2'); s2.querySelector('.tnm-stepbody').innerHTML = '<div class="tnm-steptitle">Create your key</div>' + keyStep();
      const sw = dialog.querySelector('[data-mcp-tab="list"] span'); if (sw) sw.textContent = state.active;
      paintTool();
      dialog.querySelector('[data-mcp-copy="tnMcpSecret"]')?.focus();
    } catch (e) { err.textContent = e.message; btn.disabled = false; }
  }

  // The shared confirmation popup (confirm-dialog.js); loaded here on pages that do not have it.
  function loadConfirm() {
    if (window.TestNexusConfirm) return Promise.resolve();
    return new Promise((ok) => { const sc = document.createElement('script'); sc.src = '/confirm-dialog.js'; sc.onload = sc.onerror = () => ok(); document.head.appendChild(sc); });
  }
  async function confirmAsk(opts) {
    await loadConfirm();
    if (window.TestNexusConfirm) return window.TestNexusConfirm(opts);
    return window.confirm(opts.title + '\n\n' + opts.message);
  }

  async function copyText(b, text) {
    try { await navigator.clipboard.writeText(text); } catch { window.prompt('Copy this:', text); return; }
    const old = b.getAttribute('aria-label'); b.title = 'Copied'; b.setAttribute('aria-label', 'Copied');
    setTimeout(() => { b.title = old; b.setAttribute('aria-label', old); }, 1500);
  }
  async function onClick(e) {
    const b = e.target.closest('button');
    if (!b || !dialog.contains(b)) return;
    if (b.hasAttribute('data-mcp-close')) return dialog.close();
    if (b.dataset.mcpTab) { if (state.tab !== b.dataset.mcpTab) { state.tab = b.dataset.mcpTab; list(true); } return; }
    if (b.hasAttribute('data-mcp-save')) return save(b);
    if (b.hasAttribute('data-mcp-alt')) { const v = $d('tnMcpAlt'), open = v.hidden; v.hidden = !open; b.setAttribute('aria-expanded', String(open)); return; }
    if (b.hasAttribute('data-mcp-view')) {
      const v = $d('tnMcpFileView'), open = v.hidden; v.hidden = !open; b.setAttribute('aria-expanded', String(open));
      b.title = open ? 'Hide the file' : 'Show the file'; b.setAttribute('aria-label', b.title); return;
    }
    if (b.dataset.mcpDownload) {
      const url = URL.createObjectURL(new Blob([$d('tnMcpSetup').value + '\n'], { type: 'application/json' }));
      const a = document.createElement('a'); a.href = url; a.download = b.dataset.mcpDownload; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000); return;
    }
    if (b.dataset.mcpCopy) { const el = $d(b.dataset.mcpCopy); return copyText(b, el ? (el.value ?? el.textContent) || el.textContent : ''); }
    if (b.dataset.mcpPause) {
      try { await api('/api/mcp/tokens/' + encodeURIComponent(b.dataset.id) + '/pause', { method: 'PUT', body: JSON.stringify({ paused: b.dataset.mcpPause === '1' }) }); }
      catch (err) { window.alert(err.message); }
      state.tab = 'list';
      return list(true);
    }
    const revoke = b.dataset.mcpRevoke, del = b.dataset.mcpDelete;
    if (revoke || del) {
      const name = b.dataset.name || 'this key';
      // The confirmation is a separate popup: hide this one meanwhile, so the two are not stacked.
      dialog.close();
      const yes = await confirmAsk(revoke
        ? { title: 'Revoke key?', message: 'AI tools using "' + name + '" will stop working for good; you will need a new key. To stop it for a while, use Pause instead.', confirmLabel: 'Revoke' }
        : { title: 'Delete key?', message: '"' + name + '" will be removed for good. To use TestNexus again, the AI tool needs a new key.', confirmLabel: 'Delete' });
      if (yes) {
        try { await api('/api/mcp/tokens/' + encodeURIComponent(revoke || del) + (del ? '/record' : ''), { method: 'DELETE' }); }
        catch (err) { window.alert(err.message); }
      }
      state.tab = 'list';
      return list(true);
    }
  }

  window.TestNexusMcpAccess = { open: () => list(false) };
})();
