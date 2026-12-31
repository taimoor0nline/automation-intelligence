/**
 * AI TestPilot — Demo Target Application
 * "Customer Feedback Form"
 *
 * Flow:
 *   /        -> Login page
 *   /login  -> Login API
 *   /feedback -> Customer Feedback Form
 *
 * The application intentionally contains two defects
 * so the generated automation suite has something real to catch.
 */

const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.DEMO_APP_PORT || 4000;
const HOST = process.env.DEMO_APP_HOST || "0.0.0.0";

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

app.use(express.static(path.join(__dirname, "public")));

/**
 * Login page
 */
app.get("/", (req, res) => {
  // An anonymous session before login (like many real sites); a correct login REPLACES it (session fixation test).
  if (!/(?:^|;\s*)demo_sid=/.test(String(req.headers.cookie || ""))) {
    const sid = require("crypto").randomBytes(18).toString("hex");
    SESSIONS.set(sid, "");
    res.setHeader("Set-Cookie", "demo_sid=" + sid + "; Path=/; HttpOnly; SameSite=Lax");
  }
  res.sendFile(path.join(__dirname, "public", "login.html"));
});

/**
 * Login API
 *
 * Demo credentials:
 *   admin / admin123        (role Admin)
 *   customer / customer123  (role Customer)
 * A successful login sets a session cookie (demo_sid) used by the access-control pages below.
 */
const USERS = {
  admin: { password: "admin123", role: "Admin" },
  customer: { password: "customer123", role: "Customer" },
};
const SESSIONS = new Map(); // session id -> user name (memory only; cleared when the demo app restarts)
function currentUser(req) {
  const sid = String(req.headers.cookie || "").split(";").map((c) => c.trim().split("=")).find(([k]) => k === "demo_sid")?.[1];
  const name = sid && SESSIONS.get(sid);
  return name ? { name, role: USERS[name].role } : null;
}

app.post("/api/login", (req, res) => {
  const { username, password } = req.body;

  if (USERS[username] && USERS[username].password === password) {
    const sid = require("crypto").randomBytes(18).toString("hex");
    SESSIONS.set(sid, username);
    res.setHeader("Set-Cookie", `demo_sid=${sid}; Path=/; HttpOnly; SameSite=Lax`);
    return res.json({
      ok: true,
      message: "Login successful.",
      redirect: "/feedback",
    });
  }

  return res.status(401).json({
    ok: false,
    message: "Invalid username or password.",
  });
});

app.get("/logout", (req, res) => {
  const sid = String(req.headers.cookie || "").match(/(?:^|;\s*)demo_sid=([^;]+)/)?.[1];
  if (sid) SESSIONS.delete(sid);
  res.setHeader("Set-Cookie", "demo_sid=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
  res.redirect("/");
});

/**
 * Access-control pages for TestNexus security tests (known secure AND known vulnerable behaviour, on purpose):
 *   /admin           Admin only                         -> SECURE (Customer gets 403)
 *   /admin/reports   any logged-in user, NO role check  -> VULNERABLE (Customer can open it)
 *   /orders/:id      only the order's owner             -> SECURE (other users get 403)
 *   /invoices/:id    any logged-in user, NO owner check -> VULNERABLE (IDOR: Customer can open the admin's invoice)
 * Not logged in: every page sends the visitor to the login page.
 */
const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1>${body}<p><a href="/logout">Log out</a></p></body></html>`;
const deny = (res) => res.status(403).send(page("Access denied", "<p>You are not allowed to open this page.</p>"));
const RECORDS = {
  1: { owner: "customer", amount: "120.00 EUR" },
  2: { owner: "admin", amount: "9,800.00 EUR" },
};
function needLogin(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.redirect("/");
  req.user = user;
  next();
}
app.get("/admin", needLogin, (req, res) => {
  if (req.user.role !== "Admin") return deny(res);
  res.send(page("Admin panel", "<p>User management, settings and reports.</p>"));
});
app.get("/admin/reports", needLogin, (req, res) => {
  // Known defect (on purpose): no role check, so a Customer can see the admin reports.
  res.send(page("Admin reports", "<p>Revenue this month: 48,200.00 EUR. Customers: 1,204.</p>"));
});
app.get("/orders/:id", needLogin, (req, res) => {
  const r = RECORDS[req.params.id];
  if (!r) return res.status(404).send(page("Not found", "<p>No such order.</p>"));
  if (r.owner !== req.user.name) return deny(res);
  res.send(page("Order " + req.params.id, `<p>Owner: ${r.owner} · Total: ${r.amount}</p>`));
});
/**
 * API examples for TestNexus API security tests (known secure AND known vulnerable, on purpose):
 *   /api/me          the logged-in user, safe fields only            -> SECURE
 *   /api/profile     also returns the password hash                   -> VULNERABLE (excessive data exposure)
 *   /api/v2/orders   current API version (login needed)
 *   /api/v1/orders   OLD version still switched on, no login check   -> VULNERABLE (deprecated API still live)
 *   /api/v0/orders   old version removed (404)                        -> SECURE
 */
const apiLogin = (req, res, next) => { const user = currentUser(req); if (!user) return res.status(401).json({ ok: false, message: "Login required." }); req.user = user; next(); };
app.get("/api/me", apiLogin, (req, res) => res.json({ username: req.user.name, role: req.user.role }));
app.get("/api/profile", apiLogin, (req, res) => res.json({ username: req.user.name, role: req.user.role, email: req.user.name + "@demo.test",
  passwordHash: "$2b$10$demoOnlyNotARealHashDemoOnlyNotARealHashAbc" }));
app.get("/api/v2/orders", apiLogin, (req, res) => res.json(Object.entries(RECORDS).filter(([, r]) => r.owner === req.user.name).map(([id, r]) => ({ id: Number(id), total: r.amount }))));
app.get("/api/v1/orders", (req, res) => res.json(Object.entries(RECORDS).map(([id, r]) => ({ id: Number(id), owner: r.owner, total: r.amount }))));

/**
 * Injection examples for TestNexus M6 tests (known vulnerable AND known secure, on purpose). Everything is simulated
 * in memory: no real database, no real files are read, nothing is stored.
 *   /search?q=                 shows the search text WITHOUT escaping      -> VULNERABLE (reflected XSS)
 *   /search-safe?q=            escapes the search text                     -> SECURE
 *   /api/products?category=    builds a fake SQL query from the text       -> VULNERABLE (SQL injection, simulated)
 *   /api/products-safe?category= uses the text as a plain value           -> SECURE
 *   /go?to=                    redirects anywhere                          -> VULNERABLE (open redirect)
 *   /go-safe?to=               only redirects inside this site             -> SECURE
 *   /download?file=            "reads" a file by name, no path check       -> VULNERABLE (path traversal, simulated)
 *   /download-safe?file=       only plain file names                       -> SECURE
 *   /account                   change-email form; session cookie is SameSite=Lax -> SECURE (CSRF)
 */
const htmlEscape = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
app.get("/search", (req, res) => res.send(page("Search", `<p>Results for: ${req.query.q || ""}</p><p>No products found.</p>`)));
app.get("/search-safe", (req, res) => res.send(page("Search", `<p>Results for: ${htmlEscape(req.query.q || "")}</p><p>No products found.</p>`)));
const PRODUCTS = [
  { id: 1, name: "Notebook", category: "books" }, { id: 2, name: "Novel", category: "books" },
  { id: 3, name: "Headphones", category: "audio" }, { id: 4, name: "Speaker", category: "audio" }, { id: 5, name: "Lamp", category: "home" },
];
// Simulates: SELECT * FROM products WHERE category = '<text>'  (the text is pasted into the query — the classic mistake)
app.get("/api/products", (req, res) => {
  const t = String(req.query.category ?? "");
  const m = t.match(/^([^']*)'\s+(AND|OR)\s+'([^']*)'\s*=\s*'([^']*)$/i);
  if (m) {
    const cond = m[3] === m[4];
    const rows = PRODUCTS.filter((p) => (m[2].toUpperCase() === "AND" ? p.category === m[1] && cond : p.category === m[1] || cond));
    return res.json(rows);
  }
  if (t.includes("'")) return res.status(500).json({ error: "SQL syntax error near '" + t.slice(0, 40) + "'" });
  res.json(PRODUCTS.filter((p) => p.category === t));
});
app.get("/api/products-safe", (req, res) => res.json(PRODUCTS.filter((p) => p.category === String(req.query.category ?? ""))));
app.get("/go", (req, res) => res.redirect(String(req.query.to || "/")));
app.get("/go-safe", (req, res) => { const to = String(req.query.to || "/"); res.redirect(/^\/(?!\/)/.test(to) ? to : "/"); });
const FILES = { "terms.txt": "Terms of use: demo only.", "price-list.txt": "Notebook 3.50 EUR" };
app.get("/download", (req, res) => {
  const f = String(req.query.file || "");
  if (/\.\.[\\/]/.test(f) && /etc[\\/]passwd/i.test(f)) return res.type("text/plain").send("root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\n");
  if (/\.\.[\\/]/.test(f) && /win\.ini/i.test(f)) return res.type("text/plain").send("; for 16-bit app support\n[fonts]\n[extensions]\n");
  if (!FILES[f]) return res.status(404).type("text/plain").send("File not found.");
  res.type("text/plain").send(FILES[f]);
});
app.get("/download-safe", (req, res) => {
  const f = String(req.query.file || "");
  if (!/^[\w.-]+$/.test(f) || !FILES[f]) return res.status(404).type("text/plain").send("File not found.");
  res.type("text/plain").send(FILES[f]);
});
app.get("/account", needLogin, (req, res) => res.send(page("My account", `<p>Signed in as ${htmlEscape(req.user.name)}</p><form method="post" action="/account/email"><label>New email <input name="email" type="email"></label><button type="submit">Change email</button></form>`)));
app.post("/account/email", needLogin, (req, res) => res.send(page("My account", "<p>Email changed (demo: nothing is stored).</p>")));

/**
 * Data-changing examples for TestNexus tests that need "Allow tests that change data" (known vulnerable AND secure).
 * Everything lives in memory and is reset when the demo app restarts.
 *   /api/notes/:id        any logged-in user may PUT / PATCH / DELETE      -> VULNERABLE (wrong methods allowed)
 *   /api/notes-safe/:id   only Admin may change; others get 403            -> SECURE
 *   /api/settings         PATCH copies EVERY field, also "role"            -> VULNERABLE (mass assignment)
 *   /api/settings-safe    PATCH accepts only theme and language            -> SECURE
 *   /upload               accepts any file and serves it back as is        -> VULNERABLE (file upload)
 *   /upload-safe          only real PNG / JPEG images under 1 MB           -> SECURE
 *   /logout-weak          only deletes the cookie, the session stays valid -> VULNERABLE (session reuse); /logout is SECURE
 *   /api/search-limited   at most 10 calls per minute (then 429)           -> SECURE (rate limit); /api/products has none
 */
const NOTES = { 1: "Team meeting notes", 2: "Price list draft" }, NOTES_SAFE = { 1: "Team meeting notes", 2: "Price list draft" };
app.get("/api/notes/:id", apiLogin, (req, res) => (NOTES[req.params.id] !== undefined ? res.json({ id: Number(req.params.id), text: NOTES[req.params.id] }) : res.status(404).json({ message: "Not found." })));
for (const m of ["put", "patch", "delete"]) {
  app[m]("/api/notes/:id", apiLogin, (req, res) => { if (m === "delete") delete NOTES[req.params.id]; else NOTES[req.params.id] = String(req.body?.text ?? NOTES[req.params.id] ?? ""); res.json({ ok: true }); });
  app[m]("/api/notes-safe/:id", apiLogin, (req, res) => { if (req.user.role !== "Admin") return res.status(403).json({ message: "Only an admin can change notes." }); if (m === "delete") delete NOTES_SAFE[req.params.id]; else NOTES_SAFE[req.params.id] = String(req.body?.text ?? ""); res.json({ ok: true }); });
}
app.get("/api/notes-safe/:id", apiLogin, (req, res) => (NOTES_SAFE[req.params.id] !== undefined ? res.json({ id: Number(req.params.id), text: NOTES_SAFE[req.params.id] }) : res.status(404).json({ message: "Not found." })));
const SETTINGS = {}, SETTINGS_SAFE = {};
const settingsOf = (store, user) => (store[user.name] ||= { theme: "light", language: "en", role: user.role });
app.get("/api/settings", apiLogin, (req, res) => res.json(settingsOf(SETTINGS, req.user)));
app.patch("/api/settings", apiLogin, (req, res) => res.json(Object.assign(settingsOf(SETTINGS, req.user), req.body || {})));
app.get("/api/settings-safe", apiLogin, (req, res) => res.json(settingsOf(SETTINGS_SAFE, req.user)));
app.patch("/api/settings-safe", apiLogin, (req, res) => { const s = settingsOf(SETTINGS_SAFE, req.user); for (const k of ["theme", "language"]) if (req.body?.[k] !== undefined) s[k] = String(req.body[k]).slice(0, 20); res.json(s); });
// Minimal multipart reader for one file (demo only).
function oneFile(req) {
  const type = String(req.headers["content-type"] || ""), boundary = (type.match(/boundary=(?:"([^"]+)"|([^;]+))/) || [])[1] || (type.match(/boundary=([^;]+)/) || [])[1];
  if (!boundary || !Buffer.isBuffer(req.body)) return null;
  const text = req.body.toString("latin1"), part = text.split("--" + boundary).find((p) => /filename="/.test(p));
  if (!part) return null;
  const name = (part.match(/filename="([^"]*)"/) || [])[1] || "", start = part.indexOf("\r\n\r\n") + 4, end = part.lastIndexOf("\r\n");
  return { name, content: Buffer.from(part.slice(start, end), "latin1") };
}
const UPLOADS = {}, TYPES = { html: "text/html", htm: "text/html", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", txt: "text/plain", php: "text/plain" };
const raw = express.raw({ type: "multipart/form-data", limit: "2mb" });
app.post("/upload", raw, (req, res) => {
  const f = oneFile(req); if (!f) return res.status(400).json({ ok: false, message: "No file." });
  const name = Date.now() + "-" + f.name.replace(/[^\w.-]/g, "_"); UPLOADS[name] = f.content;
  res.json({ ok: true, url: "/uploads/" + name });
});
app.get("/uploads/:name", (req, res) => { const c = UPLOADS[req.params.name]; if (!c) return res.status(404).send("Not found."); res.type(TYPES[(req.params.name.split(".").pop() || "").toLowerCase()] || "application/octet-stream").send(c); });
app.post("/upload-safe", raw, (req, res) => {
  const f = oneFile(req); if (!f) return res.status(400).json({ ok: false, message: "No file." });
  const ext = (f.name.split(".").pop() || "").toLowerCase(), png = f.content.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), jpg = f.content.slice(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]));
  if (!((ext === "png" && png) || ((ext === "jpg" || ext === "jpeg") && jpg)) || f.content.length > 1024 * 1024) return res.status(415).json({ ok: false, message: "Only PNG or JPEG images up to 1 MB." });
  res.json({ ok: true });
});
app.get("/logout-weak", (req, res) => { res.setHeader("Set-Cookie", "demo_sid=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"); res.redirect("/"); });
const HITS = new Map();
app.get("/api/search-limited", (req, res) => {
  const now = Date.now(), key = req.ip, list = (HITS.get(key) || []).filter((t) => now - t < 60000);
  if (list.length >= 10) { res.setHeader("Retry-After", "60"); return res.status(429).json({ message: "Too many requests." }); }
  list.push(now); HITS.set(key, list); res.json(PRODUCTS.slice(0, 2));
});

/**
 * Token-based API (Authorization: Bearer <JWT>) for TestNexus token tests (known vulnerable AND secure):
 *   POST /api/token-login            {username,password} -> {token} valid 1 hour
 *   GET  /tokens                     DEMO helper page: ready tokens to copy (valid and EXPIRED) — demo only!
 *   GET  /api/token/orders           valid, NOT expired token needed               -> SECURE
 *   GET  /api/token/orders-weak      checks the signature but IGNORES the expiry   -> VULNERABLE (expired token works)
 *   GET  /api/token/admin/stats      token with role Admin needed                  -> SECURE
 *   GET  /api/token/admin/users      any valid token, NO role check                -> VULNERABLE (Customer token works)
 */
const JWT_SECRET = "demo-only-secret-not-for-production";
const b64u = (v) => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
function signToken(name, seconds) {
  const head = b64u({ alg: "HS256", typ: "JWT" }), body = b64u({ sub: name, role: USERS[name].role, exp: Math.floor(Date.now() / 1000) + seconds });
  return head + "." + body + "." + require("crypto").createHmac("sha256", JWT_SECRET).update(head + "." + body).digest("base64url");
}
function readToken(req, { checkExpiry }) {
  const t = String(req.headers.authorization || "").replace(/^Bearer\s+/i, ""), [h, b, sig] = t.split(".");
  if (!h || !b || !sig || require("crypto").createHmac("sha256", JWT_SECRET).update(h + "." + b).digest("base64url") !== sig) return null;
  const claims = JSON.parse(Buffer.from(b, "base64url").toString("utf8"));
  if (checkExpiry && claims.exp * 1000 < Date.now()) return null;
  return claims;
}
const tokenAuth = (opts) => (req, res, next) => { const c = readToken(req, opts); if (!c) return res.status(401).json({ message: "Valid token required." }); req.claims = c; next(); };
app.post("/api/token-login", (req, res) => {
  const { username, password } = req.body || {};
  if (!USERS[username] || USERS[username].password !== password) return res.status(401).json({ message: "Invalid username or password." });
  res.json({ token: signToken(username, 3600), expiresIn: 3600 });
});
app.get("/tokens", (req, res) => res.send(page("Demo tokens (demo only)", `<p>Copy a token into TestNexus → Environments → test users → API token.</p>
<p><b>Customer, valid for 1 day:</b><br><textarea rows="3" cols="100" readonly>${signToken("customer", 86400)}</textarea></p>
<p><b>Customer, EXPIRED 1 hour ago:</b><br><textarea rows="3" cols="100" readonly>${signToken("customer", -3600)}</textarea></p>
<p><b>Admin, valid for 1 day:</b><br><textarea rows="3" cols="100" readonly>${signToken("admin", 86400)}</textarea></p>`)));
app.get("/api/token/orders", tokenAuth({ checkExpiry: true }), (req, res) => res.json(Object.entries(RECORDS).filter(([, r]) => r.owner === req.claims.sub).map(([id, r]) => ({ id: Number(id), total: r.amount }))));
app.get("/api/token/orders-weak", tokenAuth({ checkExpiry: false }), (req, res) => res.json(Object.entries(RECORDS).filter(([, r]) => r.owner === req.claims.sub).map(([id, r]) => ({ id: Number(id), total: r.amount }))));
app.get("/api/token/admin/stats", tokenAuth({ checkExpiry: true }), (req, res) => (req.claims.role === "Admin" ? res.json({ customers: 1204, revenue: "48,200.00 EUR" }) : res.status(403).json({ message: "Admins only." })));
app.get("/api/token/admin/users", tokenAuth({ checkExpiry: true }), (req, res) => res.json(Object.entries(USERS).map(([name, u]) => ({ name, role: u.role }))));

/**
 * More API examples (M5, requirement 3.8), known vulnerable AND secure:
 *   POST /api/orders-create        no input checks: {} is "saved", broken input crashes (500) -> VULNERABLE (request validation)
 *   POST /api/feedback             checks every field (400 with errors)                       -> SECURE
 *   GET  /api/customers?limit=     returns as many records as asked; -1 crashes              -> VULNERABLE (paging abuse)
 *   GET  /api/customers-safe?limit= at most 100 records; bad values get 400                  -> SECURE
 *   GET  /api/catalog?debug=true   debug switch adds internal fields                         -> VULNERABLE (parameter tampering)
 *   GET  /api/catalog-safe         ignores unknown switches                                  -> SECURE
 *   GET  /openapi.json             the API description (Swagger): imported in TestNexus → Project → APIs, and used by the schema test (/api/me matches; /api/profile does not)
 */
app.post("/api/orders-create", (req, res) => {
  const b = req.body || {};
  if (typeof b.name === "string" && b.name.length > 50000) throw new Error("demo: name too long for the database column");
  if (b.items !== undefined && !Array.isArray(b.items)) return res.status(500).json({ error: "TypeError: b.items.map is not a function" });
  res.status(201).json({ ok: true, id: Math.floor(Math.random() * 9000) + 1000 });
});
const CUSTOMERS = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: "Customer " + (i + 1) }));
app.get("/api/customers", (req, res) => {
  const limit = Number(req.query.limit ?? 10);
  if (limit < 0) return res.status(500).json({ error: "RangeError: Invalid array length" });
  res.json(CUSTOMERS(Math.min(limit, 20000)));
});
app.get("/api/customers-safe", (req, res) => {
  const limit = Number(req.query.limit ?? 10);
  if (!Number.isInteger(limit) || limit < 1) return res.status(400).json({ error: "limit must be a whole number from 1 to 100" });
  res.json(CUSTOMERS(Math.min(limit, 100)));
});
const CATALOG = [{ id: 1, name: "Notebook", price: "3.50 EUR" }, { id: 2, name: "Lamp", price: "24.00 EUR" }];
app.get("/api/catalog", (req, res) => res.json(req.query.debug === "true" ? CATALOG.map((p) => ({ ...p, internalCost: "1.10 EUR", supplier: "ACME Ltd", margin: "68%" })) : CATALOG));
app.get("/api/catalog-safe", (req, res) => res.json(CATALOG));
app.get("/openapi.json", (req, res) => res.json({
  openapi: "3.0.3", info: { title: "Demo API", version: "1.0" },
  paths: {
    "/api/me": { get: { summary: "Signed-in user (needs login)", responses: { 200: { content: { "application/json": { schema: { $ref: "#/components/schemas/Me" } } } } } } },
    "/api/profile": { get: { summary: "Signed-in user profile (needs login)", responses: { 200: { content: { "application/json": { schema: { $ref: "#/components/schemas/Profile" } } } } } } },
    "/api/catalog-safe": { get: { summary: "List products", responses: { 200: { content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/Product" } } } } } } } },
    // Functional API testing (Project → APIs → Import from Swagger). The three paths above stay as they are for the schema test.
    "/api/login": { post: { summary: "Sign in", requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["username", "password"], properties: { username: { type: "string" }, password: { type: "string" } } }, example: { username: "admin", password: "admin123" } } } }, responses: { 200: { description: "Signed in" }, 401: { description: "Wrong user name or password" } } } },
    "/api/products-safe": { get: { summary: "Products by category", parameters: [{ name: "category", in: "query", required: true, schema: { type: "string", enum: ["books", "audio", "home"] }, example: "books" }], responses: { 200: { description: "Products of the category (empty list for an unknown one)" } } } },
    "/api/customers-safe": { get: { summary: "List customers (at most 100)", parameters: [{ name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 }, example: 5 }], responses: { 200: { description: "Customers" }, 400: { description: "limit is not a whole number from 1 to 100" } } } },
    "/portal/api/products": { get: { summary: "Portal: products by category", parameters: [{ name: "category", in: "query", schema: { type: "string", enum: ["seating", "desks", "storage", "lighting"] }, example: "seating" }], responses: { 200: { description: "Products (all of them when no category is given)" } } } },
    "/portal/api/stock": { get: { summary: "Portal: stock by warehouse", parameters: [{ name: "warehouse", in: "query", required: true, schema: { type: "string" }, example: "Hamburg" }], responses: { 200: { description: "Stock of the warehouse (empty list for an unknown one)" } } } },
  },
  components: { schemas: {
    Me: { type: "object", required: ["username", "role"], additionalProperties: false, properties: { username: { type: "string" }, role: { type: "string", enum: ["Admin", "Customer"] } } },
    Profile: { type: "object", required: ["username", "role", "email"], additionalProperties: false, properties: { username: { type: "string" }, role: { type: "string" }, email: { type: "string" } } },
    Product: { type: "object", required: ["id", "name", "price"], additionalProperties: false, properties: { id: { type: "integer" }, name: { type: "string" }, price: { type: "string" } } },
  } },
}));
// Errors thrown in a route (e.g. /api/orders-create) answer 500 like a real crashed handler.
app.use((err, req, res, next) => { if (err && err.type === "entity.parse.failed") return res.status(400).json({ error: "Broken JSON." }); res.status(err && (err.status || err.statusCode) || 500).json({ error: String(err && err.message || err) }); });

/**
 * M6 completion examples (requirement 3.4 / 3.6 / 3.7 / 3.10), known vulnerable AND secure — all SIMULATED in memory:
 * no real command, template engine, database, network call or file read happens.
 *   /ping?host=            "runs" ping with the text: $((a*b)) after ; | && is computed  -> VULNERABLE (command injection)
 *   /ping-safe?host=       host name checked                                          -> SECURE
 *   /greet?name=           text goes through a "template": {{a*b}} is computed        -> VULNERABLE (SSTI)
 *   /greet-safe?name=      text escaped                                               -> SECURE
 *   /api/users-find?username=   username[$ne]=x is used as a query operator           -> VULNERABLE (NoSQL injection)
 *   /api/users-find-safe?username= value forced to text                                -> SECURE
 *   /fetch?url=            "fetches" any address, also internal ones                   -> VULNERABLE (SSRF)
 *   /fetch-safe?url=       only https://example.com/                                  -> SECURE
 *   /api/cors-open         reflects any Origin with credentials                       -> VULNERABLE (CORS); /api/me has no CORS -> SECURE
 *   POST /api/import-xml   expands external entities (file:///etc/passwd)            -> VULNERABLE (XXE)
 *   POST /api/import-xml-safe  refuses DOCTYPE                                        -> SECURE
 *   /dom#text, /dom-safe#text  text from the address put into the page by script      -> VULNERABLE / SECURE (DOM XSS)
 *   /guestbook, /guestbook-safe  messages shown raw / escaped                          -> VULNERABLE / SECURE (stored XSS)
 *   /account-token, /account-token-safe  form with a CSRF token not checked / checked  -> VULNERABLE / SECURE
 */
const product = (t) => { const m = String(t).match(/\$\(\((\d+)\*(\d+)\)\)/); return m ? Number(m[1]) * Number(m[2]) : null; };
app.get("/ping", (req, res) => {
  const h = String(req.query.host || ""), injected = /[;|&]|\$\(/.test(h) ? product(h) : null;
  res.type("text/plain").send("PING " + h.split(/[;|&$]/)[0] + ": 3 packets transmitted, 3 received\n" + (injected !== null ? "tnx" + injected + "\n" : ""));
});
app.get("/ping-safe", (req, res) => { const h = String(req.query.host || ""); if (!/^[\w.-]+$/.test(h)) return res.status(400).type("text/plain").send("Invalid host name."); res.type("text/plain").send("PING " + h + ": 3 packets transmitted, 3 received\n"); });
app.get("/greet", (req, res) => res.send(page("Hello", "<p>Hello " + String(req.query.name || "").replace(/\{\{\s*(\d+)\s*\*\s*(\d+)\s*\}\}/g, (m, a, b) => String(Number(a) * Number(b))) + "</p>")));
app.get("/greet-safe", (req, res) => res.send(page("Hello", "<p>Hello " + htmlEscape(req.query.name || "") + "</p>")));
const DIRECTORY = [{ username: "admin", role: "Admin" }, { username: "customer", role: "Customer" }, { username: "support", role: "Support" }];
app.get("/api/users-find", (req, res) => {
  const q = req.query.username;
  if (q && typeof q === "object") return res.json(DIRECTORY.filter((u) => ("$ne" in q ? u.username !== q.$ne : "$eq" in q ? u.username === q.$eq : false)));
  res.json(DIRECTORY.filter((u) => u.username === q));
});
app.get("/api/users-find-safe", (req, res) => res.json(DIRECTORY.filter((u) => u.username === String(req.query.username ?? ""))));
app.get("/fetch", (req, res) => {
  let host = ""; try { host = new URL(String(req.query.url || "")).hostname; } catch { return res.status(400).send("Bad address."); }
  if (host === "169.254.169.254") return res.type("text/plain").send("ami-id\ninstance-id\nlocal-hostname\niam/security-credentials/\n");
  if (host === "127.0.0.1" || host === "localhost") return res.type("text/plain").send("Internal admin console (localhost only)\n");
  res.type("text/plain").send("Fetched " + host + " (demo).\n");
});
app.get("/fetch-safe", (req, res) => { const u = String(req.query.url || ""); if (!u.startsWith("https://example.com/")) return res.status(400).type("text/plain").send("Only https://example.com/ may be fetched."); res.type("text/plain").send("Fetched example.com (demo).\n"); });
app.get("/api/cors-open", (req, res) => { if (req.headers.origin) { res.setHeader("Access-Control-Allow-Origin", req.headers.origin); res.setHeader("Access-Control-Allow-Credentials", "true"); } res.json({ ok: true }); });
app.options("/api/cors-open", (req, res) => { res.setHeader("Access-Control-Allow-Origin", req.headers.origin || "*"); res.setHeader("Access-Control-Allow-Credentials", "true"); res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE"); res.sendStatus(204); });
const xmlBody = express.text({ type: ["application/xml", "text/xml"], limit: "100kb" });
app.post("/api/import-xml", xmlBody, (req, res) => {
  const x = String(req.body || "");
  if (/<!ENTITY[^>]+SYSTEM\s+["']file:\/\/\/etc\/passwd["']/i.test(x)) return res.type("text/plain").send("Imported: root:x:0:0:root:/root:/bin/bash\n");
  if (/<!ENTITY[^>]+SYSTEM\s+["']file:\/\/\/c:\/windows\/win\.ini["']/i.test(x)) return res.type("text/plain").send("Imported: ; for 16-bit app support\n[fonts]\n");
  res.type("text/plain").send("Imported 1 record.\n");
});
app.post("/api/import-xml-safe", xmlBody, (req, res) => (/<!DOCTYPE/i.test(String(req.body || "")) ? res.status(400).type("text/plain").send("DOCTYPE is not allowed.") : res.type("text/plain").send("Imported 1 record.\n")));
app.get("/dom", (req, res) => res.send(page("Welcome", `<p id="out"></p><script>document.getElementById("out").innerHTML = "Hello " + decodeURIComponent(location.hash.slice(1));</script>`)));
app.get("/dom-safe", (req, res) => res.send(page("Welcome", `<p id="out"></p><script>document.getElementById("out").textContent = "Hello " + decodeURIComponent(location.hash.slice(1));</script>`)));
const BOOK = [], BOOK_SAFE = [];
const bookPage = (list, safe, action) => page("Guestbook", list.map((m) => "<p>" + (safe ? htmlEscape(m) : m) + "</p>").join("") + `<form method="post" action="${action}"><label>Message <textarea name="message"></textarea></label><button type="submit">Post</button></form>`);
app.get("/guestbook", (req, res) => res.send(bookPage(BOOK, false, "/guestbook")));
app.post("/guestbook", (req, res) => { BOOK.push(String(req.body?.message || "").slice(0, 500)); res.redirect("/guestbook"); });
app.get("/guestbook-safe", (req, res) => res.send(bookPage(BOOK_SAFE, true, "/guestbook-safe")));
app.post("/guestbook-safe", (req, res) => { BOOK_SAFE.push(String(req.body?.message || "").slice(0, 500)); res.redirect("/guestbook-safe"); });
const CSRF = new Map();
const tokenForm = (req, res, action) => { const t = require("crypto").randomBytes(12).toString("hex"); CSRF.set(req.user.name, t); res.send(page("My account", `<form method="post" action="${action}"><input type="hidden" name="csrf_token" value="${t}"><label>New email <input name="email" type="email"></label><button type="submit">Change email</button></form>`)); };
app.get("/account-token", needLogin, (req, res) => tokenForm(req, res, "/account-token"));
app.post("/account-token", needLogin, (req, res) => res.send(page("My account", "<p>Email changed (demo: the token was NOT checked).</p>")));
app.get("/account-token-safe", needLogin, (req, res) => tokenForm(req, res, "/account-token-safe"));
app.post("/account-token-safe", needLogin, (req, res) => (req.body?.csrf_token && req.body.csrf_token === CSRF.get(req.user.name) ? res.send(page("My account", "<p>Email changed (demo: nothing is stored).</p>")) : res.status(403).send(page("Access denied", "<p>Invalid CSRF token.</p>"))));

/**
 * M7 business logic examples for TestNexus (known VULNERABLE and SECURE pairs; log in as customer / customer123).
 *   POST /api/shop/checkout        trusts price, quantity and discount sent by the browser       -> VULNERABLE (BIZ-001)
 *   POST /api/shop/checkout-safe   price from the catalogue, quantity 1-10, no free discount     -> SECURE
 *   POST /api/shop/pay             every request is a new payment (paid twice)                    -> VULNERABLE (BIZ-002)
 *   POST /api/shop/pay-safe        one payment per order (409), same Idempotency-Key = same answer -> SECURE
 *   POST /api/expenses             create an expense; /:id/approve and /:id/pay need no checks    -> VULNERABLE (BIZ-003)
 *   POST /api/expenses-safe        creator cannot approve, only Admin; pay only after approval   -> SECURE
 *   PATCH /api/expenses/:id        status can be set directly; -safe refuses the status field    -> VULNERABLE / SECURE
 *   GET|PATCH /api/addresses/:id   any user can change anyone's address; -safe checks the owner  -> VULNERABLE / SECURE (BIZ-004)
 */
const CATALOGUE = { 1: { name: "Notebook", price: 25 }, 2: { name: "Headphones", price: 80 } };
let shopSeq = 1000;
const num = (v) => (typeof v === "number" ? v : Number(v));
app.post("/api/shop/checkout", apiLogin, (req, res) => {
  const b = req.body || {}, price = num(b.price ?? CATALOGUE[b.productId]?.price ?? 0), quantity = num(b.quantity ?? 1), discount = num(b.discountPercent ?? 0);
  res.status(201).json({ id: ++shopSeq, productId: b.productId, quantity, price, discountPercent: discount, total: Math.round(price * quantity * (100 - discount)) / 100 });
});
app.post("/api/shop/checkout-safe", apiLogin, (req, res) => {
  const b = req.body || {}, item = CATALOGUE[b.productId], quantity = num(b.quantity ?? 1);
  if (!item) return res.status(400).json({ ok: false, message: "Unknown product." });
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10) return res.status(400).json({ ok: false, message: "Quantity must be 1 to 10." });
  if (b.discountPercent !== undefined && num(b.discountPercent) !== 0) return res.status(403).json({ ok: false, message: "Discounts are set by the shop, not by the browser." });
  res.status(201).json({ id: ++shopSeq, productId: b.productId, quantity, price: item.price, total: item.price * quantity });
});
const PAYMENTS = {}, PAID = {}, PAY_KEYS = {};
app.post("/api/shop/pay", apiLogin, (req, res) => { const id = "PAY-" + (++shopSeq); PAYMENTS[id] = { orderId: req.body?.orderId, amount: req.body?.amount }; res.status(201).json({ id, orderId: req.body?.orderId, amount: req.body?.amount, status: "PAID" }); });
app.post("/api/shop/pay-safe", apiLogin, (req, res) => {
  const key = req.get("Idempotency-Key"), orderId = String(req.body?.orderId ?? "");
  if (key && PAY_KEYS[key]) return res.status(200).json(PAY_KEYS[key]);
  if (PAID[req.user.name + ":" + orderId]) return res.status(409).json({ ok: false, message: "This order is already paid." });
  const out = { id: "PAY-" + (++shopSeq), orderId, amount: req.body?.amount, status: "PAID" };
  PAID[req.user.name + ":" + orderId] = true; if (key) PAY_KEYS[key] = out;
  res.status(201).json(out);
});
const EXPENSES = {};
const newExpense = (req, res) => { const id = ++shopSeq; EXPENSES[id] = { id, owner: req.user.name, amount: num(req.body?.amount || 0), note: String(req.body?.note || ""), status: "SUBMITTED" }; res.status(201).json(EXPENSES[id]); };
const expenseOf = (req, res) => { const e = EXPENSES[req.params.id]; if (!e) res.status(404).json({ ok: false, message: "Expense not found." }); return e; };
app.post("/api/expenses", apiLogin, newExpense);
app.post("/api/expenses/:id/approve", apiLogin, (req, res) => { const e = expenseOf(req, res); if (!e) return; e.status = "APPROVED"; e.approvedBy = req.user.name; res.json(e); });
app.post("/api/expenses/:id/pay", apiLogin, (req, res) => { const e = expenseOf(req, res); if (!e) return; e.status = "PAID"; res.json(e); });
app.patch("/api/expenses/:id", apiLogin, (req, res) => { const e = expenseOf(req, res); if (!e) return; Object.assign(e, req.body || {}); res.json(e); });
app.post("/api/expenses-safe", apiLogin, newExpense);
app.post("/api/expenses-safe/:id/approve", apiLogin, (req, res) => {
  const e = expenseOf(req, res); if (!e) return;
  if (e.owner === req.user.name) return res.status(403).json({ ok: false, message: "You cannot approve your own expense." });
  if (req.user.role !== "Admin") return res.status(403).json({ ok: false, message: "Only a manager can approve." });
  e.status = "APPROVED"; e.approvedBy = req.user.name; res.json(e);
});
app.post("/api/expenses-safe/:id/pay", apiLogin, (req, res) => { const e = expenseOf(req, res); if (!e) return; if (e.status !== "APPROVED") return res.status(409).json({ ok: false, message: "The expense must be approved first." }); e.status = "PAID"; res.json(e); });
app.patch("/api/expenses-safe/:id", apiLogin, (req, res) => {
  const e = expenseOf(req, res); if (!e) return;
  if (e.owner !== req.user.name) return res.status(403).json({ ok: false, message: "Not your expense." });
  if ("status" in (req.body || {}) || "approvedBy" in (req.body || {})) return res.status(403).json({ ok: false, message: "The status changes only through the approval steps." });
  if (req.body?.note !== undefined) e.note = String(req.body.note); res.json(e);
});
const ADDRESSES = { 1: { id: 1, owner: "admin", city: "Berlin", street: "Admin Street 1" }, 2: { id: 2, owner: "customer", city: "Lahore", street: "Customer Road 2" } };
const addressOf = (req, res, ownerOnly) => { const a = ADDRESSES[req.params.id]; if (!a) { res.status(404).json({ ok: false, message: "Address not found." }); return null; } if (ownerOnly && a.owner !== req.user.name) { res.status(403).json({ ok: false, message: "Not your address." }); return null; } return a; };
const changeAddress = (ownerOnly) => (req, res) => { const a = addressOf(req, res, ownerOnly); if (!a) return; for (const k of ["city", "street"]) if (req.body?.[k] !== undefined) a[k] = String(req.body[k]); res.json(a); };
app.get("/api/addresses/:id", apiLogin, (req, res) => { const a = addressOf(req, res, false); if (a) res.json(a); });
app.patch("/api/addresses/:id", apiLogin, changeAddress(false));
app.put("/api/addresses/:id", apiLogin, changeAddress(false));
app.get("/api/addresses-safe/:id", apiLogin, (req, res) => { const a = addressOf(req, res, true); if (a) res.json(a); });
app.patch("/api/addresses-safe/:id", apiLogin, changeAddress(true));
app.put("/api/addresses-safe/:id", apiLogin, changeAddress(true));

/**
 * Login security examples for TestNexus (requirement 3.2), each with a known VULNERABLE and a known SECURE version:
 *   POST /api/login                 no lockout: any number of wrong passwords      -> VULNERABLE (AUTH-003)
 *   POST /api/login-locking         locks the user for 5 minutes after 5 failures  -> SECURE
 *   POST /api/forgot-password       says "no account with that name"               -> VULNERABLE (AUTH-004, account discovery)
 *   POST /api/forgot-password-safe  same answer for every name                     -> SECURE
 *   GET  /reset-password?token=     any old token is accepted                      -> VULNERABLE (AUTH-004, old link)
 *   GET  /reset-password-safe?token= unknown / used / expired token refused        -> SECURE
 *   POST /api/register              accepts any password (123456, password …)     -> VULNERABLE (AUTH-005)
 *   POST /api/register-safe         10+ characters, letters and digits, not common, not the name -> SECURE
 *   POST /api/login-mfa             password step; then POST /api/mfa {"code":"123456"}
 *   GET  /mfa-area                  opens after the password alone                 -> VULNERABLE (AUTH-006, MFA skipped)
 *   GET  /mfa-area-safe             needs the code step too                        -> SECURE
 */
const LOCKS = {};
app.post("/api/login-locking", (req, res) => {
  const { username, password } = req.body || {}, k = String(username || ""), l = (LOCKS[k] ||= { fails: 0, until: 0 });
  if (l.until > Date.now()) return res.status(423).json({ ok: false, message: "Account locked after too many failed attempts. Try again in 5 minutes." });
  if (USERS[k] && USERS[k].password === password) { l.fails = 0; const sid = require("crypto").randomBytes(18).toString("hex"); SESSIONS.set(sid, k); res.setHeader("Set-Cookie", "demo_sid=" + sid + "; Path=/; HttpOnly; SameSite=Lax"); return res.json({ ok: true, message: "Login successful." }); }
  if (++l.fails >= 5) { l.until = Date.now() + 5 * 60 * 1000; l.fails = 0; }
  res.status(401).json({ ok: false, message: "Invalid username or password." });
});
app.post("/api/forgot-password", (req, res) => {
  const name = String(req.body?.username || req.body?.email || "");
  if (!USERS[name]) return res.status(404).json({ ok: false, message: "No account with that name." });
  res.json({ ok: true, message: "A reset link was sent to the account's email address." });
});
app.post("/api/forgot-password-safe", (req, res) => res.json({ ok: true, message: "If an account with that name exists, a reset link was sent." }));
app.get("/reset-password", (req, res) => res.send(page("Choose a new password", "<form method=\"post\"><input type=\"password\" name=\"password\"><button>Save</button></form>")));
const RESET_TOKENS = {};
app.get("/reset-password-safe", (req, res) => { const t = RESET_TOKENS[String(req.query.token || "")]; if (!t || t.used || t.expires < Date.now()) return res.status(400).send(page("Link expired", "<p>This reset link has expired or was already used. Ask for a new one.</p>")); res.send(page("Choose a new password", "<form method=\"post\"><input type=\"password\" name=\"password\"><button>Save</button></form>")); });
const REGISTERED = {};
app.post("/api/register", (req, res) => { const u = String(req.body?.username || ""); if (!u) return res.status(400).json({ ok: false, message: "Username is required." }); REGISTERED[u] = true; res.status(201).json({ ok: true, username: u }); });
const COMMON = ["123456", "12345678", "password", "password1", "qwerty", "111111", "abc123", "letmein", "admin123"];
app.post("/api/register-safe", (req, res) => {
  const u = String(req.body?.username || ""), p = String(req.body?.password || "");
  if (!u) return res.status(400).json({ ok: false, message: "Username is required." });
  if (p.length < 10 || !/[A-Za-z]/.test(p) || !/\d/.test(p) || COMMON.includes(p.toLowerCase()) || p.toLowerCase().includes(u.toLowerCase())) return res.status(400).json({ ok: false, message: "The password must have at least 10 characters with letters and digits, and must not be common or contain the user name." });
  REGISTERED[u] = true; res.status(201).json({ ok: true, username: u });
});
const MFA_PENDING = new Set(), MFA_DONE = new Set();
const sidOf = (req) => String(req.headers.cookie || "").match(/(?:^|;\s*)demo_sid=([^;]+)/)?.[1];
app.post("/api/login-mfa", (req, res) => {
  const { username, password } = req.body || {};
  if (!USERS[username] || USERS[username].password !== password) return res.status(401).json({ ok: false, message: "Invalid username or password." });
  const sid = require("crypto").randomBytes(18).toString("hex"); SESSIONS.set(sid, username); MFA_PENDING.add(sid);
  res.setHeader("Set-Cookie", "demo_sid=" + sid + "; Path=/; HttpOnly; SameSite=Lax");
  res.json({ ok: true, mfaRequired: true, message: "Enter the 6-digit verification code.", next: "/api/mfa" });
});
app.post("/api/mfa", (req, res) => { const sid = sidOf(req); if (!sid || !MFA_PENDING.has(sid)) return res.status(401).json({ ok: false }); if (String(req.body?.code) !== "123456") return res.status(401).json({ ok: false, message: "Wrong code." }); MFA_PENDING.delete(sid); MFA_DONE.add(sid); res.json({ ok: true }); });
app.get("/mfa-area", (req, res) => { const u = currentUser(req); if (!u) return res.redirect("/"); res.send(page("Secure area", "<p>Account settings of " + htmlEscape(u.name) + ".</p>")); });
app.get("/mfa-area-safe", (req, res) => { const u = currentUser(req), sid = sidOf(req); if (!u) return res.redirect("/"); if (!MFA_DONE.has(sid)) return res.status(401).send(page("Verification needed", "<p>Enter your verification code first.</p>")); res.send(page("Secure area", "<p>Account settings of " + htmlEscape(u.name) + ".</p>")); });

app.get("/invoices/:id", needLogin, (req, res) => {
  const r = RECORDS[req.params.id];
  if (!r) return res.status(404).send(page("Not found", "<p>No such invoice.</p>"));
  // Known defect (on purpose): no owner check, so any logged-in user can open any invoice (IDOR).
  res.send(page("Invoice " + req.params.id, `<p>Owner: ${r.owner} · Amount: ${r.amount}</p>`));
});

/**
 * Feedback page
 */
app.get("/feedback", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "feedback.html"));
});

function isValidEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

function isValidUrl(v) {
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Feedback API
 */
app.post("/api/feedback", (req, res) => {
  const b = req.body;
  const errors = {};

  if (
    !b.fullName ||
    b.fullName.trim().length < 2 ||
    b.fullName.trim().length > 80
  ) {
    errors.fullName = !b.fullName
      ? "Full name is required."
      : "Full name must be between 2 and 80 characters.";
  }

  if (!b.email) {
    errors.email = "Email address is required.";
  } else if (!isValidEmail(b.email)) {
    errors.email = "Please enter a valid email address.";
  }

  const age = Number(b.age);

  if (!b.age) {
    errors.age = "Age is required.";
  }

  // ----------------------------------------------------
  // DEMO DEFECT #1 — INTENTIONAL
  // Specification requires 18–100.
  // BUG: 17 incorrectly passes because condition is < 17.
  // ----------------------------------------------------
  else if (age < 17 || age > 100) {
    errors.age = "Age must be between 18 and 100.";
  }

  // Website is optional, but if provided must be valid.
  //
  // ----------------------------------------------------
  // DEMO DEFECT #2 — INTENTIONAL
  // Validation is skipped for values without a dot.
  // Therefore "abc" incorrectly passes.
  // ----------------------------------------------------
  if (b.website && b.website.includes(".") && !isValidUrl(b.website)) {
    errors.website = "Please enter a valid website URL.";
  }

  if (!b.category || b.category === "") {
    errors.category = "Feedback category is required.";
  }

  if (!b.contactMethod) {
    errors.contactMethod =
      "Please select a preferred contact method.";
  }

  const products = Array.isArray(b.products)
    ? b.products
    : b.products
    ? [b.products]
    : [];

  if (products.length === 0) {
    errors.products =
      "Please select at least one product or service.";
  }

  const rating = Number(b.rating);

  if (!b.rating) {
    errors.rating = "Rating is required.";
  } else if (rating < 1 || rating > 10) {
    errors.rating = "Rating must be between 1 and 10.";
  }

  if (
    !b.subject ||
    b.subject.trim().length < 5 ||
    b.subject.trim().length > 100
  ) {
    errors.subject =
      "Subject must be between 5 and 100 characters.";
  }

  if (!b.feedback || b.feedback.trim().length < 10) {
    errors.feedback =
      "Feedback must contain at least 10 characters.";
  } else if (b.feedback.trim().length > 500) {
    errors.feedback =
      "Feedback cannot exceed 500 characters.";
  }

  if (!b.consent) {
    errors.consent =
      "You must provide consent before submitting feedback.";
  }

  if (Object.keys(errors).length > 0) {
    return res.status(400).json({
      ok: false,
      errors,
    });
  }

  const ref = `FB-${new Date()
    .toISOString()
    .slice(0, 10)
    .replace(/-/g, "")}-${String(
    Math.floor(Math.random() * 9000) + 1000
  )}`;

  return res.json({
    ok: true,
    message: "Thank you for your feedback.",
    reference: ref,
  });
});

// Northgate Supply: a realistic customer portal for the active security tests (/portal), see portal.js.
require("./portal")(app, { USERS, SESSIONS, currentUser });

app.listen(PORT, HOST, () => {
  console.log(`[demo-app] Listening on ${HOST}:${PORT}`);
  console.log(`[demo-app] Customer Feedback Form available at http://${HOST}:${PORT}/feedback`);
  console.log(`[demo-app] Login page available at http://${HOST}:${PORT}/`);
});

module.exports = app;