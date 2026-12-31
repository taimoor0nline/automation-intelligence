const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');

// Sign-in roles. ADMIN runs the whole portal (users, projects, Administration, MCP). MANAGER is a project manager:
// full rights only inside the projects they are a member of. QA and DEV work inside their projects.
const ROLES = new Set(['DEV','QA','MANAGER','ADMIN']);
const JWT_SECRET = process.env.JWT_SECRET || 'change-me-in-production';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';

function normalizeRole(role) {
  const value = String(role || '').toUpperCase();
  if (!ROLES.has(value)) throw new Error('Role must be DEV, QA, MANAGER or ADMIN.');
  return value;
}

async function createUser({ email, displayName, password, role }) {
  if (!db.isConfigured()) throw new Error('PostgreSQL is required for user management.');
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !password || !displayName) throw new Error('Email, display name, and password are required.');
  const passwordHash = await bcrypt.hash(String(password), 12);
  const result = await db.query(
    `insert into users(email, display_name, password_hash, role)
     values($1,$2,$3,$4)
     returning id,email,display_name,role,is_active,created_at`,
    [normalizedEmail, String(displayName).trim(), passwordHash, normalizeRole(role)]
  );
  return result.rows[0];
}

async function authenticate(email, password) {
  if (!db.isConfigured()) throw new Error('PostgreSQL is required for authentication.');
  const result = await db.query(
    `select id,email,display_name,password_hash,role,is_active from users where email=$1`,
    [String(email || '').trim().toLowerCase()]
  );
  const user = result.rows[0];
  if (!user || !user.is_active || !(await bcrypt.compare(String(password || ''), user.password_hash))) {
    return null;
  }
  const token = jwt.sign(
    { sub: user.id, email: user.email, name: user.display_name, role: user.role },
    JWT_SECRET,
    { expiresIn: JWT_EXPIRES_IN }
  );
  return { token, user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role } };
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

function optionalAuth(req, _res, next) {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) return next();
  try { req.user = verifyToken(auth.slice(7)); } catch {}
  next();
}

// Deactivated accounts and role changes (Users page) work on the next request, not only at the next sign-in:
// the sign-in token keeps the role it was made with, so the current role is read from the users table.
const activeCache = new Map();
function forgetUserStatus(userId) { activeCache.delete(String(userId)); }
async function currentStatus(userId) {
  const key = String(userId || ''), hit = activeCache.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit;
  const r = await db.query('select is_active,role::text as role from users where id=$1', [key]);
  const status = { active: !r.rowCount || r.rows[0].is_active !== false, role: r.rows[0]?.role || null, at: Date.now() };
  activeCache.set(key, status);
  return status;
}
function requireAuth(req, res, next) {
  const auth = String(req.headers.authorization || '');
  if (!auth.startsWith('Bearer ')) return res.status(401).json({ reply: 'Authentication required.' });
  try {
    req.user = verifyToken(auth.slice(7));
  } catch {
    return res.status(401).json({ reply: 'Invalid or expired authentication token.' });
  }
  if (!db.isConfigured()) return next();
  currentStatus(req.user.sub)
    .then((status) => {
      if (!status.active) return res.status(401).json({ reply: 'This account has been deactivated.' });
      if (status.role) req.user.role = status.role;
      next();
    })
    .catch(() => next()); // a status lookup problem never blocks a valid sign-in
}

// An Admin passes every role check (the Admin has full control of the portal).
function requireRole(...roles) {
  const allowed = new Set(roles.map((r) => String(r).toUpperCase()));
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ reply: 'Authentication required.' });
    const role = String(req.user.role || '').toUpperCase();
    if (role !== 'ADMIN' && !allowed.has(role)) return res.status(403).json({ reply: 'Insufficient role permission.' });
    next();
  };
}

module.exports = { createUser, authenticate, verifyToken, optionalAuth, requireAuth, requireRole, normalizeRole, forgetUserStatus };
