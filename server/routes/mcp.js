'use strict';
// MCP connector: AI tools (Claude, GitHub Copilot, Cursor) connect to TestNexus at /mcp.
// MCP access is for Admins only, controlled in Administration → MCP access:
//   MCP On / Off (Off for a new TestNexus), whether AI tools may start code scans, blocked projects, and every
//   connection with Pause / Resume / Delete. QA, Developers and Viewers have no MCP access.
//   An Admin connects their own AI tool (profile menu → MCP connections) with a personal token. A connection sees
//   every project except blocked ones (the same as the website for an Admin). No MCP setting inside a project.
//   AI tools: POST /mcp with "Authorization: Bearer tnmcp_…" (MCP Streamable HTTP, one request at a time).
// MCP_ENABLED=false (server .env) turns the connector off on the whole server.
const crypto = require('crypto');
const express = require('express');
const db = require('../db');
const { requireAuth } = require('../services/authService');
const mcp = require('../services/mcpServer');

const router = express.Router();
const ENABLED = () => String(process.env.MCP_ENABLED ?? 'true').toLowerCase() !== 'false';
const isId = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(v || ''));
const fail = (status, message) => Object.assign(new Error(message), { statusCode: status });
const NEEDS_MIGRATION = (e) => /user_mcp_tokens|mcp_settings|mcp_blocked_projects|revoked_by|paused_at|paused_by/.test(String(e?.message)) && /does not exist/.test(String(e?.message));
const respond = (res, e) => {
  if (NEEDS_MIGRATION(e)) e = fail(409, 'This server needs the database update (npm run db:migrate).');
  if (!e.statusCode) console.error('[mcp access]', e.message);
  res.status(e.statusCode || 500).json({ ok: false, reply: e.statusCode ? e.message : 'Unable to process the MCP access request.' });
};
// Hex only, like the GitHub Actions keys: the reply filter never changes it.
const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');
const baseUrl = (req) => String(process.env.PUBLIC_BASE_URL || (req.protocol + '://' + req.get('host'))).replace(/\/+$/, '');
const isLocal = (base) => /^https?:\/\/(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(base);
const EXPIRY_DAYS = [30, 90, 180, 365];
const MAX_ACTIVE = 10;
// Pause ($3 true) or resume ($3 false) a key that is not revoked or expired; who paused it is kept.
const PAUSE_SQL = 'update user_mcp_tokens set paused_at=case when $3::boolean then coalesce(paused_at,now()) else null end,paused_by=case when $3::boolean then coalesce(paused_by,$2) else null end where id=$1 and revoked_at is null and (expires_at is null or expires_at>now())';
const isAdmin = (user) => String(user?.role || '').toUpperCase() === 'ADMIN';
const settings = async () => (await db.query('select s.enabled,s.allow_actions,s.updated_at,u.display_name updated_by_name from mcp_settings s left join users u on u.id=s.updated_by where s.id=1')).rows[0] || { enabled: false, allow_actions: true };
// Only an Admin may connect an AI tool through MCP.
const userAllowed = (role) => isAdmin({ role });
const NOT_ADMIN = 'Only an Admin can connect an AI tool to TestNexus through MCP.';
const audit = (projectId, actorId, type, metadata) => db.query('insert into project_audit_events(project_id,actor_id,event_type,metadata) values($1,$2,$3,$4::jsonb)', [projectId, actorId || null, type, JSON.stringify(metadata)]).catch(() => {});

// ---- Everyone: their own connections (MCP connections) ----
router.get('/api/mcp/tokens', requireAuth, async (req, res) => {
  try {
    const [tokens, s, projects] = await Promise.all([
      db.query('select id,name,token_prefix,allow_actions,expires_at,created_at,last_used_at,revoked_at,paused_at,(revoked_by is not null and revoked_by<>user_id) revoked_by_manager,(paused_by is not null and paused_by<>user_id) paused_by_admin from user_mcp_tokens where user_id=$1 order by revoked_at is not null,created_at desc', [req.user.sub]),
      settings(), mcp.visibleProjects(req.user)]);
    const allowed = userAllowed(req.user.role);
    const base = baseUrl(req);
    res.json({ ok: true, enabled: ENABLED() && s.enabled, serverEnabled: ENABLED(), allowActions: s.allow_actions, youAllowed: allowed, tokens: tokens.rows,
      projects: projects.map((p) => ({ id: p.id, name: p.name })), canConnect: allowed && projects.length > 0, mcpUrl: base + '/mcp', local: isLocal(base) });
  } catch (e) { respond(res, e); }
});

router.post('/api/mcp/tokens', requireAuth, async (req, res) => {
  try {
    if (!ENABLED()) throw fail(409, 'The MCP connector is turned off on this server (MCP_ENABLED).');
    const s = await settings();
    if (!s.enabled) throw fail(409, 'MCP access is turned off for this TestNexus. An Admin can turn it on in Administration → MCP access.');
    if (!userAllowed(req.user.role)) throw fail(403, NOT_ADMIN);
    if (!(await mcp.visibleProjects(req.user)).length) throw fail(403, 'There is no project that AI tools can use yet (all projects are blocked).');
    const name = String(req.body?.name || '').trim().slice(0, 80);
    if (!name) throw fail(400, 'Enter a name for the token, for example the AI tool it is for.');
    const days = req.body?.expiresInDays == null || req.body.expiresInDays === '' ? null : Number(req.body.expiresInDays);
    if (days !== null && !EXPIRY_DAYS.includes(days)) throw fail(400, 'Choose when the token expires.');
    const active = (await db.query('select count(*)::int n from user_mcp_tokens where user_id=$1 and revoked_at is null and (expires_at is null or expires_at>now())', [req.user.sub])).rows[0].n;
    if (active >= MAX_ACTIVE) throw fail(400, 'You already have ' + MAX_ACTIVE + ' active keys. Pause one and delete it first.');
    const token = 'tnmcp_' + crypto.randomBytes(20).toString('hex');
    const row = (await db.query(`insert into user_mcp_tokens(user_id,name,token_prefix,token_hash,allow_actions,expires_at) values($1,$2,$3,$4,$5,case when $6::int is null then null else now()+make_interval(days=>$6::int) end)
      returning id,name,token_prefix,allow_actions,expires_at,created_at`, [req.user.sub, name, token.slice(0, 12), hash(token), req.body?.allowActions === true, days])).rows[0];
    res.status(201).json({ ok: true, token: row, secret: token });
  } catch (e) { respond(res, e); }
});

router.delete('/api/mcp/tokens/:id', requireAuth, async (req, res) => {
  try {
    if (!isId(req.params.id)) throw fail(400, 'Invalid token ID.');
    const r = await db.query('update user_mcp_tokens set revoked_at=now(),revoked_by=$2 where id=$1 and user_id=$2 and revoked_at is null returning id', [req.params.id, req.user.sub]);
    if (!r.rowCount) throw fail(404, 'Token not found or already revoked.');
    res.json({ ok: true });
  } catch (e) { respond(res, e); }
});

// Pause or resume an own key: a paused key is refused until it is resumed (Delete is permanent).
router.put('/api/mcp/tokens/:id/pause', requireAuth, async (req, res) => {
  try {
    if (!isId(req.params.id)) throw fail(400, 'Invalid token ID.');
    if (typeof req.body?.paused !== 'boolean') throw fail(400, 'Choose pause or resume.');
    const r = await db.query(PAUSE_SQL + ' and user_id=$2 returning id,paused_at', [req.params.id, req.user.sub, req.body.paused]);
    if (!r.rowCount) throw fail(404, 'Key not found, revoked or expired.');
    res.json({ ok: true, paused: !!r.rows[0].paused_at });
  } catch (e) { respond(res, e); }
});

// Delete a revoked or expired token from the list (an active token must be revoked first).
router.delete('/api/mcp/tokens/:id/record', requireAuth, async (req, res) => {
  try {
    if (!isId(req.params.id)) throw fail(400, 'Invalid token ID.');
    const r = await db.query('delete from user_mcp_tokens where id=$1 and user_id=$2 and (revoked_at is not null or paused_at is not null or expires_at<=now()) returning id', [req.params.id, req.user.sub]);
    if (!r.rowCount) throw fail(404, 'Key not found or still active. Pause it first.');
    res.json({ ok: true });
  } catch (e) { respond(res, e); }
});

// ---- Admin: Administration → MCP access ----
function adminOnly(req) { if (!isAdmin(req.user)) throw fail(403, 'Only an Admin can manage MCP access.'); }
router.get('/api/mcp/admin', requireAuth, async (req, res) => {
  try {
    adminOnly(req);
    const [s, tokens, projects] = await Promise.all([
      settings(),
      db.query(`select k.id,k.name,k.token_prefix,k.allow_actions,k.expires_at,k.created_at,k.last_used_at,k.revoked_at,k.paused_at,u.display_name user_name,u.email user_email,u.is_active user_active,rb.display_name revoked_by_name,pb.display_name paused_by_name
        from user_mcp_tokens k join users u on u.id=k.user_id left join users rb on rb.id=k.revoked_by left join users pb on pb.id=k.paused_by order by k.revoked_at is not null,k.last_used_at desc nulls last,k.created_at desc limit 500`),
      db.query(`select p.id,p.name,p.reference_no,b.project_id is not null blocked,b.created_at blocked_at,bu.display_name blocked_by_name
        from projects p left join mcp_blocked_projects b on b.project_id=p.id left join users bu on bu.id=b.blocked_by order by p.name`)]);
    const admins = (await db.query("select count(*)::int n from users where is_active=true and role::text='ADMIN'")).rows[0].n;
    res.json({ ok: true, serverEnabled: ENABLED(), settings: s, admins, tokens: tokens.rows, projects: projects.rows });
  } catch (e) { respond(res, e); }
});

router.patch('/api/mcp/admin/settings', requireAuth, async (req, res) => {
  try {
    adminOnly(req);
    const enabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : null;
    const allowActions = typeof req.body?.allowActions === 'boolean' ? req.body.allowActions : null;
    if (enabled === null && allowActions === null) throw fail(400, 'Nothing to change.');
    const r = await db.query(`insert into mcp_settings(id,enabled,allow_actions,updated_by,updated_at) values(1,coalesce($1,false),coalesce($2,true),$3,now())
      on conflict (id) do update set enabled=coalesce($1,mcp_settings.enabled),allow_actions=coalesce($2,mcp_settings.allow_actions),updated_by=$3,updated_at=now()
      returning enabled,allow_actions,updated_at`, [enabled, allowActions, req.user.sub]);
    res.json({ ok: true, settings: r.rows[0] });
  } catch (e) { respond(res, e); }
});

// Block a project for AI tools (for example a confidential client project), or allow it again.
router.put('/api/mcp/admin/projects/:projectId', requireAuth, async (req, res) => {
  try {
    adminOnly(req);
    const projectId = req.params.projectId;
    if (!isId(projectId)) throw fail(400, 'Invalid project ID.');
    if (typeof req.body?.blocked !== 'boolean') throw fail(400, 'Choose blocked or allowed.');
    if (!(await db.query('select 1 from projects where id=$1', [projectId])).rowCount) throw fail(404, 'Project not found.');
    if (req.body.blocked) await db.query('insert into mcp_blocked_projects(project_id,blocked_by) values($1,$2) on conflict do nothing', [projectId, req.user.sub]);
    else await db.query('delete from mcp_blocked_projects where project_id=$1', [projectId]);
    await audit(projectId, req.user.sub, 'MCP_ACCESS_CHANGED', { blocked: req.body.blocked });
    res.json({ ok: true, blocked: req.body.blocked });
  } catch (e) { respond(res, e); }
});

router.delete('/api/mcp/admin/tokens/:id', requireAuth, async (req, res) => {
  try {
    adminOnly(req);
    if (!isId(req.params.id)) throw fail(400, 'Invalid token ID.');
    const r = await db.query('update user_mcp_tokens set revoked_at=now(),revoked_by=$2 where id=$1 and revoked_at is null returning id', [req.params.id, req.user.sub]);
    if (!r.rowCount) throw fail(404, 'Connection not found or already revoked.');
    res.json({ ok: true });
  } catch (e) { respond(res, e); }
});

// Pause or resume any connection (Admin).
router.put('/api/mcp/admin/tokens/:id/pause', requireAuth, async (req, res) => {
  try {
    adminOnly(req);
    if (!isId(req.params.id)) throw fail(400, 'Invalid token ID.');
    if (typeof req.body?.paused !== 'boolean') throw fail(400, 'Choose pause or resume.');
    const r = await db.query(PAUSE_SQL + ' returning id,paused_at', [req.params.id, req.user.sub, req.body.paused]);
    if (!r.rowCount) throw fail(404, 'Connection not found, revoked or expired.');
    res.json({ ok: true, paused: !!r.rows[0].paused_at });
  } catch (e) { respond(res, e); }
});

// Delete a revoked or expired connection from the list (an active one must be revoked first).
router.delete('/api/mcp/admin/tokens/:id/record', requireAuth, async (req, res) => {
  try {
    adminOnly(req);
    if (!isId(req.params.id)) throw fail(400, 'Invalid token ID.');
    const r = await db.query('delete from user_mcp_tokens where id=$1 and (revoked_at is not null or paused_at is not null or expires_at<=now()) returning id', [req.params.id]);
    if (!r.rowCount) throw fail(404, 'Connection not found or still active. Pause it first.');
    res.json({ ok: true });
  } catch (e) { respond(res, e); }
});

// ---- AI tools: the MCP address ----
// A simple limit per token: 120 requests a minute (an AI tool makes a few per question).
const hits = new Map();
function tooMany(id) {
  const now = Date.now(), h = hits.get(id) || { at: now, n: 0 };
  if (now - h.at > 60000) { h.at = now; h.n = 0; }
  h.n += 1; hits.set(id, h);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.at > 60000) hits.delete(k);
  return h.n > 120;
}
const rpcError = (res, status, message, extra = {}) => res.status(status).set(extra).json({ jsonrpc: '2.0', error: { code: -32001, message }, id: null });

async function tokenAuth(req, res, next) {
  try {
    if (!ENABLED()) return rpcError(res, 404, 'The MCP connector is turned off on this TestNexus server.');
    const auth = String(req.headers.authorization || '');
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    const challenge = { 'WWW-Authenticate': 'Bearer realm="TestNexus MCP"' };
    if (!/^tnmcp_[0-9a-f]{40}$/.test(token)) return rpcError(res, 401, 'TestNexus MCP token missing or wrong. Create one in TestNexus: your name (top right) → MCP connections.', challenge);
    const s = await settings();
    if (!s.enabled) return rpcError(res, 403, 'MCP access is turned off for this TestNexus (Administration → MCP access).');
    const t = (await db.query(`update user_mcp_tokens k set last_used_at=now() from users u where k.token_hash=$1 and u.id=k.user_id and k.revoked_at is null and k.paused_at is null and (k.expires_at is null or k.expires_at>now())
      returning k.id,k.name,k.allow_actions,u.id user_id,u.email,u.display_name,u.role,u.is_active`, [hash(token)])).rows[0];
    if (!t && (await db.query('select 1 from user_mcp_tokens where token_hash=$1 and paused_at is not null and revoked_at is null and (expires_at is null or expires_at>now())', [hash(token)])).rowCount)
      return rpcError(res, 403, 'This TestNexus MCP key is paused. Resume it in TestNexus: your name (top right) → MCP connections.');
    if (!t) return rpcError(res, 401, 'This TestNexus MCP token was revoked, has expired or does not exist. Create a new one in MCP connections.', challenge);
    if (t.is_active === false) return rpcError(res, 401, 'This TestNexus account has been deactivated.', challenge);
    if (!userAllowed(t.role)) return rpcError(res, 403, NOT_ADMIN);
    if (tooMany(t.id)) return rpcError(res, 429, 'Too many requests with this token. Wait a minute.');
    req.mcp = { token: { id: t.id, name: t.name, allow_actions: t.allow_actions }, user: { sub: t.user_id, email: t.email, name: t.display_name, role: t.role }, settings: s };
    next();
  } catch (e) {
    if (NEEDS_MIGRATION(e)) return rpcError(res, 503, 'TestNexus needs its database update (npm run db:migrate).');
    console.error('[mcp auth]', e.message);
    rpcError(res, 500, 'TestNexus could not check the token.');
  }
}

router.post('/mcp', tokenAuth, async (req, res) => {
  const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const server = mcp.create({ ...req.mcp, baseUrl: baseUrl(req) });
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error('[mcp]', e.message);
    if (!res.headersSent) rpcError(res, 500, 'TestNexus could not handle the MCP request.');
  }
});
// One request at a time (no open stream, no session to end).
router.all('/mcp', (req, res) => res.status(405).set('Allow', 'POST').json({ jsonrpc: '2.0', error: { code: -32000, message: 'Use POST for the TestNexus MCP connector.' }, id: null }));

module.exports = router;
