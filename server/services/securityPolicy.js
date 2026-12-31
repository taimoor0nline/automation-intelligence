'use strict';
// Security header / cookie policy per environment (requirement 3.5 "configurable security policies and application-specific
// exceptions"). A project manager can skip single checks for one application, e.g. a page that is meant to be framed
// by a partner site (clickjacking check) or a public site without logins (cookie checks). Skipped checks are not
// reported for runs in that environment. Requests that send secrets (passwords / keys in headers) are never skippable.
const db = require('../db');

const SKIPPABLE = Object.freeze({
  NO_CSP: 'Content-Security-Policy missing',
  CSP_REPORT_ONLY: 'Content-Security-Policy only in report-only mode',
  WEAK_CSP: 'Weak Content-Security-Policy',
  NO_FRAME_PROTECTION: 'Clickjacking protection (X-Frame-Options / frame-ancestors)',
  NO_NOSNIFF: 'X-Content-Type-Options: nosniff',
  NO_REFERRER_POLICY: 'Referrer-Policy missing',
  WEAK_REFERRER_POLICY: 'Weak Referrer-Policy',
  NO_PERMISSIONS_POLICY: 'Permissions-Policy missing',
  NO_HSTS: 'Strict-Transport-Security (HSTS) missing',
  WEAK_HSTS: 'Short HSTS max-age',
  CACHEABLE_SENSITIVE: 'Cache-Control on logged-in pages',
  SERVER_INFO: 'Server software revealed (X-Powered-By / Server)',
  COOKIE_NO_HTTPONLY: 'Cookie without HttpOnly',
  COOKIE_NO_SECURE: 'Cookie without Secure',
  COOKIE_NO_SAMESITE: 'Cookie without SameSite',
  COOKIE_SAMESITE_NONE: 'Cookie SameSite=None without Secure',
  COOKIE_WIDE_SCOPE: 'Cookie shared with sub-domains (Domain=)',
  COOKIE_SENSITIVE_DATA: 'Sensitive data in a cookie',
  CORS_ANY_ORIGIN: 'CORS: any site with login credentials',
  CORS_NULL_ORIGIN: 'CORS: "null" origin allowed',
});

// Only known check names are kept.
const clean = (list) => [...new Set((Array.isArray(list) ? list : []).map((x) => String(x).toUpperCase()).filter((x) => SKIPPABLE[x]))];

// The checks to skip for a run: the environment of the session (same project and environment name). Never fails a run.
// When security testing is OFF for the environment, or the project's emergency stop is on, every check is skipped.
async function skipFor(session) {
  try {
    if (!session?.projectId || !session?.environment) return [];
    const r = await db.query(`select e.security_skip,e.security_mode,p.security_stopped_at from project_environments e join projects p on p.id=e.project_id
      where e.project_id=$1 and lower(e.name)=lower($2) limit 1`, [session.projectId, String(session.environment)]);
    const row = r.rows[0];
    if (row && (row.security_mode === 'OFF' || row.security_stopped_at)) return ['ALL']; // no security checks at all
    return clean(row?.security_skip);
  } catch { return []; } // e.g. migration 069 / 070 not applied yet
}

// ---------------- Security execution controls (requirement section 6) ----------------
const MODES = ['OFF', 'PASSIVE', 'ACTIVE'];
const DEFAULT_LIMITS = Object.freeze({ maxRequests: 500, requestsPerSecond: 5, maxConcurrency: 2, timeoutMinutes: 30 });
const LIMIT_RANGE = { maxRequests: [1, 20000], requestsPerSecond: [1, 50], maxConcurrency: [1, 10], timeoutMinutes: [1, 240] };
function cleanLimits(v = {}) {
  const out = {};
  for (const [k, [lo, hi]] of Object.entries(LIMIT_RANGE)) {
    const n = Math.round(Number(v?.[k] ?? DEFAULT_LIMITS[k]));
    out[k] = Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : DEFAULT_LIMITS[k];
  }
  return out;
}
// "app.example.com", "*.example.com" or a full address → host pattern; anything else is refused.
function cleanHosts(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : String(list || '').split(/[\s,]+/)) {
    let v = String(raw || '').trim().toLowerCase();
    if (!v) continue;
    try { if (/^https?:\/\//.test(v)) v = new URL(v).host; } catch { continue; }
    if (/^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/.test(v) && !out.includes(v)) out.push(v);
  }
  return out.slice(0, 50);
}
const hostAllowed = (host, patterns) => patterns.some((p) => (p.startsWith('*.') ? host.endsWith(p.slice(1)) && host !== p.slice(2) : host === p));

// The controls of one environment (with the project's emergency stop).
async function controlsOf(projectId, environmentId) {
  const r = await db.query(`select e.id,e.name,e.base_url,e.stage_type,e.security_mode,e.security_allowed_hosts,e.security_limits,e.security_allow_destructive,
      e.security_approved_at,e.security_approval_note,u.display_name approved_by_name,p.security_stopped_at,su.display_name stopped_by_name
    from project_environments e join projects p on p.id=e.project_id left join users u on u.id=e.security_approved_by left join users su on su.id=p.security_stopped_by
    where e.project_id=$1 and e.id=$2`, [projectId, environmentId]);
  const e = r.rows[0];
  if (!e) return null;
  let ownHost = null; try { ownHost = new URL(e.base_url).host.toLowerCase(); } catch {}
  const hosts = cleanHosts(e.security_allowed_hosts);
  return { environmentId: e.id, environment: e.name, stage: e.stage_type, mode: MODES.includes(e.security_mode) ? e.security_mode : 'PASSIVE',
    allowedHosts: hosts.length ? hosts : ownHost ? [ownHost] : [], limits: cleanLimits(e.security_limits), allowDestructive: Boolean(e.security_allow_destructive),
    approval: e.security_approved_at ? { at: e.security_approved_at, by: e.approved_by_name || null, note: e.security_approval_note || '' } : null,
    stopped: e.security_stopped_at ? { at: e.security_stopped_at, by: e.stopped_by_name || null } : null };
}

// The guard every ACTIVE security test must pass before it sends anything (M4 onwards). Throws with the reason.
//   level: 'PASSIVE' (only watching) or 'ACTIVE' (sends test attacks); destructive: changes or deletes data.
async function assertAllowed({ projectId, environmentId, url, level = 'ACTIVE', destructive = false }) {
  const c = await controlsOf(projectId, environmentId);
  const no = (msg) => { throw Object.assign(new Error(msg), { statusCode: 403, code: 'SECURITY_TEST_BLOCKED' }); };
  if (!c) no('Environment not found.');
  if (c.stopped) no('Security testing is stopped for this project (emergency stop on ' + new Date(c.stopped.at).toISOString().slice(0, 16).replace('T', ' ') + '). Lift the stop first.');
  if (c.mode === 'OFF') no('Security testing is turned off for the environment "' + c.environment + '".');
  if (level === 'ACTIVE') {
    if (c.mode !== 'ACTIVE') no('Active security tests are not allowed for "' + c.environment + '": its mode is Passive. A project manager must switch it to Active with an approval.');
    if (!c.approval) no('Active security testing for "' + c.environment + '" has no recorded approval.');
    if (destructive && !c.allowDestructive) no('This scenario can change or delete data, and destructive tests are not allowed for "' + c.environment + '".');
  }
  if (url) {
    let host = ''; try { host = new URL(url).host.toLowerCase(); } catch { no('Not a valid address: ' + String(url).slice(0, 100)); }
    if (!hostAllowed(host, c.allowedHosts)) no('The address ' + host + ' is not an approved target for "' + c.environment + '" (approved: ' + (c.allowedHosts.join(', ') || 'none') + ').');
  }
  return c;
}

// Request budget for one active security run: stops it when a limit is reached (count, speed, time). recheck (optional):
// called every 20 requests (e.g. () => assertAllowed(...)) so an emergency stop or a mode change also stops a running test.
function createBudget(limits, recheck = null) {
  const L = cleanLimits(limits), started = Date.now(), recent = [];
  let used = 0;
  return {
    limits: L,
    async take() {
      if (Date.now() - started > L.timeoutMinutes * 60000) throw Object.assign(new Error('Security test time limit reached (' + L.timeoutMinutes + ' min).'), { code: 'SECURITY_LIMIT' });
      if (used >= L.maxRequests) throw Object.assign(new Error('Security test request limit reached (' + L.maxRequests + ').'), { code: 'SECURITY_LIMIT' });
      const now = Date.now();
      while (recent.length && now - recent[0] > 1000) recent.shift();
      if (recent.length >= L.requestsPerSecond) await new Promise((f) => setTimeout(f, 1000 - (now - recent[0])));
      if (recheck && used > 0 && used % 20 === 0) await recheck();
      recent.push(Date.now()); used++;
    },
    used: () => used,
  };
}

module.exports = { SKIPPABLE, clean, skipFor, MODES, DEFAULT_LIMITS, cleanLimits, cleanHosts, hostAllowed, controlsOf, assertAllowed, createBudget };
