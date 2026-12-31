// TestNexus AI — automation support file
// Global behaviour for deterministic browser automation specs.

require("cypress-axe");

let currentRuntimeItem = null;

function boolEnv(name, fallback = false) {
  const raw = Cypress.env(name);
  if (raw == null || raw === "") return fallback;
  return !["false", "0", "no", "off"].includes(String(raw).toLowerCase());
}

function boundedNumberEnv(name, fallback, min, max) {
  const value = Number(Cypress.env(name));
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(value, max));
}

function getDemoStepDelayMs() { return boundedNumberEnv("DEMO_STEP_DELAY_MS", 0, 0, 3000); }
function getCompletionPauseMs() { return boundedNumberEnv("TEST_COMPLETION_PAUSE_MS", 5000, 0, 30000); }

function withDemoDelay(chain) {
  const delayMs = getDemoStepDelayMs();
  if (!delayMs) return chain;
  return chain.then((subject) => Cypress.Promise.delay(delayMs).then(() => subject));
}

// ---- Page settling + self-healing element lookup ----
// Modern apps (React/Next.js/Vue/Angular) keep re-drawing the page for a moment after it loads
// (hydration). Typing or clicking in that window can hit an element that is about to be replaced,
// which fails with "the subject is no longer attached to the DOM". Before the first interaction on
// each page we wait until it is loaded, has stopped changing, and the browser is idle.
const SETTLE_QUIET_MS = 300;   // no element added/removed for this long = settled
const SETTLE_MAX_MS = 2500;    // never wait longer than this per page (stays under Cypress's 4s step timeout)

function waitUntilSettled(win) {
  return new Cypress.Promise((resolve) => {
    if (!win || win.__tnSettled) return resolve();
    const doc = win.document;
    if (!win.__tnMutationObserver && win.MutationObserver && doc?.documentElement) {
      win.__tnLastMutation = Date.now();
      win.__tnMutationObserver = new win.MutationObserver(() => { win.__tnLastMutation = Date.now(); });
      try { win.__tnMutationObserver.observe(doc.documentElement, { childList: true, subtree: true }); } catch {}
    }
    const started = Date.now();
    const finish = () => { win.__tnSettled = true; try { win.__tnMutationObserver?.disconnect(); } catch {} resolve(); };
    const idle = (fn) => (typeof win.requestIdleCallback === "function" ? win.requestIdleCallback(fn, { timeout: 300 }) : win.setTimeout(fn, 50));
    const check = () => {
      const timedOut = Date.now() - started >= SETTLE_MAX_MS;
      const loaded = doc?.readyState === "complete";
      const quiet = Date.now() - (win.__tnLastMutation || started) >= SETTLE_QUIET_MS;
      if (timedOut) return finish();
      if (loaded && quiet) return idle(() => idle(finish)); // two idle turns: hydration work has run
      win.setTimeout(check, 50);
    };
    check();
  });
}


// Rebuild a lookup for an element the page replaced: the original query if Cypress kept it, else id/name.
function selectorForDetached(subject) {
  if (subject?.selector) return String(subject.selector);
  const el = subject?.[0];
  if (!el?.getAttribute) return null;
  const tag = String(el.tagName || "").toLowerCase();
  if (el.id) return `#${Cypress.$.escapeSelector(el.id)}`;
  const name = el.getAttribute("name");
  if (name) return `${tag}[name="${name.replace(/"/g, '\\"')}"]`;
  return null;
}

function isDetached(subject) {
  const el = subject?.[0];
  return Boolean(el && el.nodeType === 1 && !el.isConnected);
}

// If the page swapped the element out, re-find it right now (synchronously, no extra Cypress command).
// Only a single, unambiguous match is used; otherwise Cypress reports its normal error.
function freshSubject(subject) {
  if (!isDetached(subject)) return subject;
  const selector = selectorForDetached(subject);
  if (!selector) return subject;
  const doc = (typeof cy.state === "function" && cy.state("document")) || subject?.[0]?.ownerDocument;
  const found = doc ? Cypress.$(selector, doc) : null;
  if (!found || found.length !== 1) return subject;
  Cypress.log({ name: "self-heal", message: `re-found ${selector} after the page re-rendered it` });
  return found;
}

function safeEvidenceName(title) {
  const raw = String(title || "test");
  const id = raw.match(/TC(?:\d{3}|-H\d{3})/i)?.[0]?.toUpperCase() || "TEST";
  const suffix = raw.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70);
  return `${id}-${suffix || "completion"}`;
}

function loginRuntime() {
  return {
    loginPath: Cypress.env("LOGIN_PATH") || "/",
    successPath: Cypress.env("LOGIN_SUCCESS_PATH") || "",
    usernameSelector: Cypress.env("LOGIN_USERNAME_SELECTOR"),
    passwordSelector: Cypress.env("LOGIN_PASSWORD_SELECTOR"),
    submitSelector: Cypress.env("LOGIN_SUBMIT_SELECTOR"),
  };
}

function performGroundedLogin(username, password) {
  const runtime = loginRuntime();
  if (!username || !password) throw new Error("Runtime login credentials are not configured for this test run.");
  if (!runtime.usernameSelector || !runtime.passwordSelector || !runtime.submitSelector) throw new Error("Runtime login controls were not grounded from page discovery.");
  cy.visit(runtime.loginPath);
  cy.get(runtime.usernameSelector).clear({ log: false }).type(String(username), { log: false });
  cy.get(runtime.passwordSelector).clear({ log: false }).type(String(password), { log: false });
  cy.get(runtime.submitSelector).click();
  if (runtime.successPath && runtime.successPath !== runtime.loginPath) cy.location("pathname", { timeout: 15000 }).should("eq", runtime.successPath);
}

function configuredActors() {
  const raw = Cypress.env("TEST_ACTORS_JSON");
  if (!raw) return {};
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch { throw new Error("Runtime test actor configuration is malformed."); }
}

function parseJsonEnv(name, fallback = {}) {
  const raw = Cypress.env(name);
  if (!raw) return fallback;
  if (typeof raw === "object") return raw;
  try { return JSON.parse(String(raw)); }
  catch { throw new Error(`${name} is malformed JSON.`); }
}

function enterpriseSsoConfig(provider) {
  const all = parseJsonEnv("ENTERPRISE_SSO_CONFIG_JSON", {});
  const key = String(provider || "ENTERPRISE").trim().toUpperCase();
  const cfg = all[key] || all.default || all;
  if (!cfg || typeof cfg !== "object") throw new Error(`Enterprise SSO configuration is missing for ${key}.`);
  const origin = String(cfg.origin || "").trim();
  if (!/^https?:\/\/[^/]+$/i.test(origin)) throw new Error(`Enterprise SSO origin must be an exact origin for ${key}.`);
  return { key, ...cfg, origin };
}

function installBrowserEvidence(win) {
  if (!win || win.__testNexusEvidenceInstalled) return;
  win.__testNexusEvidenceInstalled = true;
  win.__testNexusConsoleErrors = [];
  win.__testNexusConsoleWarnings = [];
  win.__testNexusRuntimeErrors = [];
  const originalError = win.console?.error?.bind(win.console);
  const originalWarn = win.console?.warn?.bind(win.console);
  if (win.console) {
    win.console.error = (...args) => { try { win.__testNexusConsoleErrors.push(args.map(String).join(" ").slice(0, 2000)); } catch {} return originalError?.(...args); };
    win.console.warn = (...args) => { try { win.__testNexusConsoleWarnings.push(args.map(String).join(" ").slice(0, 2000)); } catch {} return originalWarn?.(...args); };
  }
  win.addEventListener?.("error", (event) => { try { win.__testNexusRuntimeErrors.push(String(event?.error?.message || event?.message || "window error").slice(0, 2000)); } catch {} });
  win.addEventListener?.("unhandledrejection", (event) => { try { win.__testNexusRuntimeErrors.push(String(event?.reason?.message || event?.reason || "unhandled rejection").slice(0, 2000)); } catch {} });
}

Cypress.on("window:before:load", (win) => { if (boolEnv("CAPTURE_BROWSER_EVIDENCE", true)) installBrowserEvidence(win); });

Cypress.on("fail", (err) => {
  if (currentRuntimeItem?.itemId) {
    const marker = `[TN_ITEM=${currentRuntimeItem.itemId};KIND=${currentRuntimeItem.kind};OP=${currentRuntimeItem.operation}]`;
    if (!String(err.message || "").includes(marker)) err.message = `${marker} ${err.message || "Automation command failed."}`;
  }
  throw err;
});

Cypress.Commands.add("testNexusSetCurrentItem", (item) => {
  currentRuntimeItem = item && typeof item === "object" ? { ...item } : null;
  return cy.wrap(null, { log: false });
});

Cypress.Commands.add("loginWithRuntimeCredentials", () => performGroundedLogin(Cypress.env("TEST_USERNAME"), Cypress.env("TEST_PASSWORD")));

Cypress.Commands.add("typeRuntimeCredential", (selector, credential) => {
  const kind = String(credential || "").trim().toLowerCase();
  const value = kind === "username" ? Cypress.env("TEST_USERNAME") : kind === "password" ? Cypress.env("TEST_PASSWORD") : null;
  if (!selector || !value) throw new Error(`Runtime ${kind || "credential"} is not configured for this test run.`);
  cy.get(String(selector)).clear({ log: false }).type(String(value), { log: false });
});

Cypress.Commands.add("loginAsTestActor", (actorRef) => {
  const ref = String(actorRef || "").trim();
  const actor = configuredActors()[ref] || null;
  if (!ref || !actor?.username || !actor?.password) throw new Error(`Runtime credentials are not configured for test actor ${ref || "(missing)"}.`);
  cy.clearCookies({ log: false });
  cy.clearLocalStorage({ log: false });
  cy.window({ log: false }).then((win) => { try { win.sessionStorage.clear(); } catch {} });
  performGroundedLogin(actor.username, actor.password);
});

Cypress.Commands.add("loginEnterpriseSso", (provider = "ENTERPRISE") => {
  const cfg = enterpriseSsoConfig(provider);
  const username = Cypress.env("TEST_USERNAME");
  const password = Cypress.env("TEST_PASSWORD");
  if (!username || !password) throw new Error(`Enterprise SSO ${cfg.key} requires configured runtime username/password test credentials.`);

  const execute = () => {
    if (cfg.startPath) cy.visit(String(cfg.startPath));
    if (cfg.triggerSelector) cy.get(String(cfg.triggerSelector)).should("have.length", 1).click();

    const mfa = cfg.mfa && typeof cfg.mfa === "object" ? cfg.mfa : null;
    const args = {
      username: String(username),
      password: String(password),
      usernameSelector: String(cfg.usernameSelector || ""),
      usernameSubmitSelector: String(cfg.usernameSubmitSelector || cfg.submitSelector || ""),
      passwordSelector: String(cfg.passwordSelector || ""),
      passwordSubmitSelector: String(cfg.passwordSubmitSelector || cfg.submitSelector || ""),
      continueSelector: String(cfg.continueSelector || ""),
      originPath: String(cfg.originPath || ""),
      mfa: mfa ? {
        selector: String(mfa.selector || ""),
        submitSelector: String(mfa.submitSelector || ""),
        accountRef: String(mfa.accountRef || ""),
        action: String(mfa.action || "get-code"),
        resultField: String(mfa.resultField || "code"),
        timeoutMs: Math.max(1000, Math.min(Number(mfa.timeoutMs || 30000), 120000)),
        required: mfa.required !== false,
      } : null,
    };
    if (!args.usernameSelector || !args.passwordSelector || !args.passwordSubmitSelector) throw new Error(`Enterprise SSO ${cfg.key} requires configured username/password/submit selectors; TestNexus will not invent identity-provider selectors.`);
    if (args.mfa?.required && (!args.mfa.selector || !args.mfa.submitSelector || !args.mfa.accountRef)) throw new Error(`Enterprise SSO ${cfg.key} MFA requires selector, submitSelector and approved accountRef configuration.`);

    cy.origin(cfg.origin, { args }, ({ username, password, usernameSelector, usernameSubmitSelector, passwordSelector, passwordSubmitSelector, continueSelector, originPath, mfa }) => {
      if (originPath) cy.visit(originPath);
      cy.get(usernameSelector).should("have.length", 1).clear({ log: false }).type(username, { log: false });
      if (usernameSubmitSelector) cy.get(usernameSubmitSelector).should("have.length", 1).click();
      cy.get(passwordSelector, { timeout: 20000 }).should("have.length", 1).clear({ log: false }).type(password, { log: false });
      cy.get(passwordSubmitSelector).should("have.length", 1).click();

      if (mfa?.required) {
        cy.get(mfa.selector, { timeout: mfa.timeoutMs }).should("have.length", 1).and("be.visible");
        cy.task("testNexusEnterpriseAdapter", {
          capability: "MFA_OTP",
          action: mfa.action,
          payload: { accountRef: mfa.accountRef },
        }, { log: false }).then((result) => {
          const code = result && (result[mfa.resultField] ?? result.code ?? result.otp ?? result.value);
          if (!code) throw new Error("MFA_OTP adapter did not return an approved test-account code.");
          cy.get(mfa.selector).clear({ log: false }).type(String(code), { log: false });
          cy.get(mfa.submitSelector).should("have.length", 1).click();
        });
      }

      if (continueSelector) {
        cy.get("body").then(($body) => {
          const $continue = $body.find(continueSelector);
          if ($continue.length === 1 && $continue.is(":visible")) cy.wrap($continue).click();
        });
      }
    });

    if (cfg.returnPath) cy.location("pathname", { timeout: Number(cfg.returnTimeoutMs || 30000) }).should("eq", String(cfg.returnPath));
  };

  if (cfg.cacheSession === true) {
    cy.session([cfg.key, String(username)], execute, {
      cacheAcrossSpecs: false,
      validate: () => {
        if (cfg.sessionCookie) cy.getCookie(String(cfg.sessionCookie)).should("exist");
        else if (cfg.returnPath) cy.location("pathname").should("eq", String(cfg.returnPath));
      },
    });
  } else execute();
});

Cypress.Commands.add("pressNativeKey", (key) => {
  const name = String(key || "").trim().toUpperCase();
  const keys = Cypress.Keyboard?.Keys || {};
  const aliases = {
    TAB: keys.TAB, ENTER: keys.ENTER, ESC: keys.ESC, ESCAPE: keys.ESC,
    UP: keys.UP, DOWN: keys.DOWN, LEFT: keys.LEFT, RIGHT: keys.RIGHT,
    HOME: keys.HOME, END: keys.END, PAGEUP: keys.PAGEUP, PAGEDOWN: keys.PAGEDOWN,
  };
  const resolved = aliases[name];
  if (!resolved || typeof cy.press !== "function") throw new Error(`Native key ${name || "(missing)"} is not supported by the installed automation runtime.`);
  cy.press(resolved, { log: false });
});

["click", "type", "select", "check", "uncheck", "clear"].forEach((commandName) => {
  Cypress.Commands.overwrite(commandName, (originalFn, subject, ...args) =>
    withDemoDelay(originalFn(freshSubject(subject), ...args)));
});
// After opening or reloading a page, wait until it has settled before the next step.
// The wait is plain browser code inside the visit/reload promise: issuing Cypress commands here
// (e.g. cy.window()) would deadlock, because they can only start after visit itself has finished.
Cypress.Commands.overwrite("visit", (originalFn, url, options) =>
  withDemoDelay(originalFn(url, options)).then((win) => waitUntilSettled(win).then(() => win)));

// ---- Sensitive data in requests (requirement: "make sure the user is not sending a password or API keys in headers") ----
// Every request the website sends during a test is looked at (passive: it is never changed or stopped).
// Only the header / parameter NAME, the method and the address WITHOUT its query values are recorded — never a value.
let sensitiveFindings = [];
const SENSITIVE_HEADER = /(^|[-_])(password|passwd|pwd|passcode|secret|client[-_]?secret|private[-_]?key)([-_]|$)/i;
const KEY_HEADER = /(^|[-_])(api[-_]?key|apikey|access[-_]?key|api[-_]?token|auth[-_]?token|access[-_]?token|x[-_]?token)([-_]|$)/i;
const SENSITIVE_PARAM = /^(password|passwd|pwd|pass|passcode|secret|client[_-]?secret|api[_-]?key|apikey|access[_-]?key|access[_-]?token|auth[_-]?token|token|key)$/i;
const LOCAL_HOST = /^(localhost|127\.|0\.0\.0\.0|\[::1\]$)/i;
// The browser's own background services (autofill, updates, safe browsing, sync …) send their own built-in keys.
// They are not the website under test, so they are skipped.
const BROWSER_SERVICE_HOST = /(^|\.)((content-autofill|optimizationguide-pa|update|safebrowsing|clientservices|chromesyncpasswords-pa|passwordsleakcheck-pa|android|accounts)\.googleapis\.com|clients\d*\.google\.com|gvt\d\.com|edge\.microsoft\.com|msedge\.net)$/i;
function noteSensitive(item) {
  const key = [item.kind, item.name, item.method, item.address].join("|");
  if (sensitiveFindings.length < 50 && !sensitiveFindings.some((x) => x.key === key)) sensitiveFindings.push({ ...item, key });
}
function checkRequestForSensitiveData(req) {
  let u;
  try { u = new URL(req.url); } catch { return; }
  if (u.pathname.startsWith("/__cypress/") || u.pathname.startsWith("/__/")) return;
  if (BROWSER_SERVICE_HOST.test(u.hostname)) return;
  // Only requests made by a web page: those carry a Referer, Origin or Sec-Fetch-Site header. Requests without
  // any of them come from the browser itself (background services), not from the website.
  const h = req.headers || {};
  if (!h.referer && !h.origin && !h["sec-fetch-site"]) return;
  const method = String(req.method || "GET").toUpperCase(), address = (u.origin + u.pathname).slice(0, 300);
  let carriesLogin = false;
  for (const [rawName, rawValue] of Object.entries(req.headers || {})) {
    const name = String(rawName).toLowerCase(), value = String(Array.isArray(rawValue) ? rawValue[0] : rawValue || "").trim();
    if (!value) continue;
    if (name === "authorization") {
      carriesLogin = true;
      if (/^basic\s+/i.test(value)) {
        let decoded = "";
        try { decoded = atob(value.replace(/^basic\s+/i, "")); } catch {}
        if (decoded.includes(":")) noteSensitive({ kind: "BASIC_AUTH", severity: "HIGH", name: "Authorization", method, address });
      }
    } else if (name === "cookie") carriesLogin = true;
    else if (SENSITIVE_HEADER.test(name)) { carriesLogin = true; noteSensitive({ kind: "PASSWORD_HEADER", severity: "HIGH", name: String(rawName).slice(0, 80), method, address }); }
    else if (KEY_HEADER.test(name) && value.length >= 8) { carriesLogin = true; noteSensitive({ kind: "KEY_HEADER", severity: "MEDIUM", name: String(rawName).slice(0, 80), method, address }); }
  }
  for (const [param, value] of u.searchParams) {
    if (value && SENSITIVE_PARAM.test(param)) { carriesLogin = true; noteSensitive({ kind: "URL_PARAM", severity: "MEDIUM", name: param.slice(0, 80), method, address }); }
  }
  const body = typeof req.body === "string" ? req.body : (req.body && typeof req.body === "object" ? JSON.stringify(req.body) : "");
  if (/(^|["'&?\s])(password|passwd|pwd)["']?\s*[=:]/i.test(body.slice(0, 20000))) carriesLogin = true;
  if (carriesLogin && u.protocol === "http:" && !LOCAL_HOST.test(u.hostname)) noteSensitive({ kind: "NO_HTTPS", severity: "HIGH", name: "http", method, address });
}

// ---- Security response headers (requirement: "headers security", OWASP A05) ----
// Responses of the website under test (same address as the run's base URL; other sites are skipped) are checked for
// missing security headers, revealing server versions, unsafe cookies (only the cookie NAME is recorded, never its
// value) and an open CORS policy. Page headers are checked on HTML pages; each problem is noted once per site.
const siteOrigin = () => { try { return new URL(Cypress.config("baseUrl")).origin; } catch { return null; } };
// Checks the project skips for this application (environment setting "Security checks to skip", requirement 3.5 exceptions).
const skippedChecks = () => new Set(String(Cypress.env("SECURITY_SKIP_CHECKS") || "").split(",").map((x) => x.trim()).filter(Boolean));
function noteSiteProblem(item, origin) {
  if (skippedChecks().has(item.kind)) return;
  const key = [item.kind, item.name, origin].join("|");
  if (sensitiveFindings.length < 80 && !sensitiveFindings.some((x) => x.key === key)) sensitiveFindings.push({ ...item, key });
}
// A "sensitive" response (requirement 3.5 Cache-Control where sensitive content is involved): it belongs to a logged-in
// request (cookie / Authorization header) or it sets a cookie. Such pages and API answers must not be cached.
const isSensitiveResponse = (req, get) => Boolean((req.headers || {}).cookie || (req.headers || {}).authorization || get("set-cookie"));
// Effective CSP (requirement 3.5 "effective configuration"): which directive controls scripts, and is it weak?
function weakCsp(csp) {
  const dir = {};
  for (const part of csp.split(";")) { const [k, ...v] = part.trim().split(/\s+/); if (k) dir[k.toLowerCase()] = v.join(" ").toLowerCase(); }
  const scripts = dir["script-src"] ?? dir["default-src"];
  if (scripts == null) return "no script-src / default-src";
  if (/'unsafe-inline'/.test(scripts) && !/'nonce-|'sha(256|384|512)-|'strict-dynamic'/.test(scripts)) return "'unsafe-inline' scripts";
  if (/'unsafe-eval'/.test(scripts)) return "'unsafe-eval'";
  if (/(^|\s)(\*|https?:|data:)(\s|$)/.test(scripts)) return "scripts from any site";
  return null;
}
function checkResponseSecurity(req, res) {
  let u;
  try { u = new URL(req.url); } catch { return; }
  const site = siteOrigin();
  if ((site && u.origin !== site) || u.pathname.startsWith("/__")) return;
  const h = res.headers || {};
  const get = (n) => { const v = h[n]; return String(Array.isArray(v) ? v.join(", ") : v || "").trim(); };
  const method = String(req.method || "GET").toUpperCase(), address = (u.origin + u.pathname).slice(0, 300), https = u.protocol === "https:";
  const note = (kind, severity, name) => noteSiteProblem({ kind, severity, name, method, address }, u.origin);
  const ok = res.statusCode >= 200 && res.statusCode < 400, type = get("content-type").toLowerCase();
  if (ok && /text\/html/.test(type)) {
    // Presence and effective value of each page header.
    const csp = get("content-security-policy");
    if (!csp) note(get("content-security-policy-report-only") ? "CSP_REPORT_ONLY" : "NO_CSP", get("content-security-policy-report-only") ? "LOW" : "MEDIUM", "Content-Security-Policy");
    else { const weak = weakCsp(csp); if (weak) note("WEAK_CSP", "MEDIUM", weak); }
    const xfo = get("x-frame-options").toUpperCase();
    if (!/frame-ancestors/i.test(csp) && !/^(DENY|SAMEORIGIN)$/.test(xfo)) note("NO_FRAME_PROTECTION", "MEDIUM", xfo ? "X-Frame-Options: " + xfo.slice(0, 40) : "X-Frame-Options");
    if (get("x-content-type-options").toLowerCase() !== "nosniff") note("NO_NOSNIFF", "LOW", "X-Content-Type-Options");
    const rp = get("referrer-policy").toLowerCase();
    if (!rp) note("NO_REFERRER_POLICY", "LOW", "Referrer-Policy");
    else if (/unsafe-url|no-referrer-when-downgrade/.test(rp)) note("WEAK_REFERRER_POLICY", "LOW", "Referrer-Policy: " + rp.slice(0, 40));
    if (!get("permissions-policy")) note("NO_PERMISSIONS_POLICY", "LOW", "Permissions-Policy");
    if (https) {
      const hsts = get("strict-transport-security"), age = Number((hsts.match(/max-age\s*=\s*(\d+)/i) || [])[1] || 0);
      if (!hsts) note("NO_HSTS", "MEDIUM", "Strict-Transport-Security");
      else if (age < 15552000) note("WEAK_HSTS", "LOW", "max-age " + age + " s");
    }
  }
  // Pages and API answers of a logged-in user must not be stored in browser or proxy caches.
  if (ok && /text\/html|json/.test(type) && isSensitiveResponse(req, get) && !/no-store|private/i.test(get("cache-control"))) note("CACHEABLE_SENSITIVE", "MEDIUM", "Cache-Control");
  if (get("x-powered-by")) note("SERVER_INFO", "LOW", "X-Powered-By");
  if (/\d/.test(get("server"))) note("SERVER_INFO", "LOW", "Server");
  const cookies = Array.isArray(h["set-cookie"]) ? h["set-cookie"] : h["set-cookie"] ? [h["set-cookie"]] : [];
  for (const raw of cookies) {
    const c = String(raw), name = c.split("=")[0].trim().slice(0, 80), value = c.split(";")[0].slice(name.length + 1);
    if (!name) continue;
    let plain = value; try { plain = decodeURIComponent(value); } catch {}
    if (!/;\s*httponly/i.test(c)) note("COOKIE_NO_HTTPONLY", "MEDIUM", name);
    if (https && !/;\s*secure/i.test(c)) note("COOKIE_NO_SECURE", "MEDIUM", name);
    if (!/;\s*samesite=/i.test(c)) note("COOKIE_NO_SAMESITE", "LOW", name);
    else if (/;\s*samesite=none/i.test(c) && !/;\s*secure/i.test(c)) note("COOKIE_SAMESITE_NONE", "MEDIUM", name);
    // Cookie scope (requirement 3.6): Domain= opens the cookie to every sub-domain of that domain.
    const domain = (c.match(/;\s*domain=([^;]+)/i) || [])[1];
    if (domain && domain.trim().replace(/^\./, "").toLowerCase() !== u.hostname.toLowerCase()) note("COOKIE_WIDE_SCOPE", "LOW", name);
    // Sensitive data in cookies (requirement 3.6): the value is checked here and never recorded (only the cookie name).
    if (/pass(word|wd)?|pwd|secret|ssn|cvv|card/i.test(name) || /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(plain) || /^\d{13,19}$/.test(plain)) note("COOKIE_SENSITIVE_DATA", "MEDIUM", name);
  }
  const acao = get("access-control-allow-origin"), creds = get("access-control-allow-credentials").toLowerCase() === "true";
  if (acao === "*" && creds) note("CORS_ANY_ORIGIN", "HIGH", "Access-Control-Allow-Origin");
  if (acao.toLowerCase() === "null") note("CORS_NULL_ORIGIN", "MEDIUM", "Access-Control-Allow-Origin: null");
}

beforeEach(function () {
  sensitiveFindings = [];
  // "ALL" = security testing is off for this environment, or the project's emergency stop is on (section 6).
  if (boolEnv("CHECK_SENSITIVE_REQUESTS", true) && !skippedChecks().has("ALL")) {
    cy.intercept({ url: /.*/ }, (req) => {
      try { checkRequestForSensitiveData(req); } catch {}
      req.on("response", (res) => { try { checkResponseSecurity(req, res); } catch {} });
    });
  }
});

beforeEach(function () {
  currentRuntimeItem = null;
  const title = this.currentTest?.fullTitle?.() || this.currentTest?.title || "test";
  const testCaseId = String(title).match(/TC(?:\d{3}|-H\d{3})/i)?.[0]?.toUpperCase() || "";
  cy.task("markTestStarted", { testTitle: String(title), testCaseId }, { log: false });
  cy.task("testNexusRuntimeEvent", {
    kind: "TEST", phase: "STARTED", testCaseId, testTitle: String(title),
    browser: Cypress.browser?.name || null, browserVersion: Cypress.browser?.version || null,
  }, { log: false });
});

// ---- Accessibility (WCAG 2.2, axe-core) ----
// When the environment has accessibility checks on, the page each test ends on is checked once per spec (pages of the
// website under test only). Only rule ids, counts and element selectors are recorded, never the page text. A problem
// in the check itself never fails the test.
let axeSource = null;
const A11Y_CHECKED = new Set();
const a11yConfig = () => { try { const c = JSON.parse(String(Cypress.env("A11Y_CONFIG_JSON") || "")); return c && c.on ? c : null; } catch { return null; } };
const A11Y_TAGS = { A: ["wcag2a", "wcag21a", "wcag22a"], AA: ["wcag2a", "wcag21a", "wcag22a", "wcag2aa", "wcag21aa", "wcag22aa"] };
// "wcag143" → "1.4.3", "wcag1412" → "1.4.12"
const wcagNumbers = (tags) => tags.filter((t) => /^wcag\d{3,5}$/.test(t)).map((t) => { const d = t.slice(4); return d[0] + "." + d[1] + "." + d.slice(2); });
function runAxe(win, cfg) {
  return new Cypress.Promise((resolve) => {
    try {
      const site = siteOrigin(), loc = win.location;
      if (!loc || !/^https?:$/.test(loc.protocol) || (site && loc.origin !== site) || !win.document || !win.document.body) return resolve(null);
      if (A11Y_CHECKED.has(loc.pathname)) return resolve(null);
      if (!win.axe) { if (!axeSource) return resolve(null); win.eval(axeSource); }
      const skip = new Set(Array.isArray(cfg.skip) ? cfg.skip : []);
      const timer = setTimeout(() => resolve(null), 20000);
      win.axe.run(win.document, { runOnly: { type: "tag", values: A11Y_TAGS[cfg.level] || A11Y_TAGS.AA }, resultTypes: ["violations", "incomplete"] }).then((r) => {
        clearTimeout(timer);
        const map = (x, status) => ({ rule: x.id, status, impact: x.impact || (status === "REVIEW" ? "moderate" : "serious"), help: x.help, helpUrl: x.helpUrl,
          wcag: wcagNumbers(x.tags || []), level: (x.tags || []).some((t) => /^wcag2\d?aa$/.test(t)) ? "AA" : "A", count: (x.nodes || []).length || 1,
          targets: (x.nodes || []).slice(0, 5).map((n) => [].concat(n.target || []).join(" ")) });
        A11Y_CHECKED.add(loc.pathname);
        resolve({ page: loc.pathname, pageTitle: win.document.title, passes: (r.passes || []).length,
          results: [...(r.violations || []).filter((x) => !skip.has(x.id)).map((x) => map(x, "FAIL")), ...(r.incomplete || []).filter((x) => !skip.has(x.id)).map((x) => map(x, "REVIEW"))] });
      }, () => { clearTimeout(timer); resolve(null); });
    } catch { resolve(null); }
  });
}
// Accessibility scan (Accessibility tab → New scan): the scan spec checks every page it opens with the same check.
Cypress.testNexusA11yCheck = (win) => { const cfg = a11yConfig(); return cfg ? runAxe(win, cfg) : Cypress.Promise.resolve(null); };
// ---- TestNexus page checks (WCAG criteria axe-core cannot check) · Accessibility scans only ----
// Keyboard test (2.1.1, 2.1.2, 2.4.3, 2.4.7, 2.4.11, 3.2.1): presses the real Tab key through the page like a keyboard
// or screen reader user, and records where the focus goes. Then: the page at phone width (1.4.10), form field borders
// (1.4.11), things that need dragging (2.5.7), and the menu order and link names compared with the pages checked before
// in the same scan (3.2.3, 3.2.4). It never clicks, types or presses Enter, so nothing is sent or changed. Only element
// selectors are recorded.
const KB = {
  "keyboard-reach": { level: "A", wcag: ["2.1.1"], impact: "serious", help: "Every button, link and field must be reachable and usable with the Tab key", url: "https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html" },
  "keyboard-form-submit": { level: "A", wcag: ["2.1.1"], impact: "moderate", help: "Forms must be possible to send with the keyboard (a Submit button, so Enter works)", url: "https://www.w3.org/WAI/WCAG22/Understanding/keyboard.html" },
  "keyboard-trap": { level: "A", wcag: ["2.1.2"], impact: "critical", help: "Keyboard focus must not get stuck (Tab must always move on)", url: "https://www.w3.org/WAI/WCAG22/Understanding/no-keyboard-trap.html" },
  "keyboard-focus-order": { level: "A", wcag: ["2.4.3"], impact: "moderate", help: "The Tab order must be sensible (no tabindex above 0, no jumps back up the page)", url: "https://www.w3.org/WAI/WCAG22/Understanding/focus-order.html" },
  "keyboard-focus-visible": { level: "AA", wcag: ["2.4.7"], impact: "serious", help: "The item that has keyboard focus must be visible (outline or highlight)", url: "https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html" },
  "keyboard-focus-hidden": { level: "AA", wcag: ["2.4.11"], impact: "serious", help: "The item that has keyboard focus must not be hidden behind a sticky header, footer or banner", url: "https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html" },
  "keyboard-focus-change": { level: "A", wcag: ["3.2.1"], impact: "serious", help: "Moving to an item with the Tab key must not open another page by itself", url: "https://www.w3.org/WAI/WCAG22/Understanding/on-focus.html" },
  "page-reflow": { level: "AA", wcag: ["1.4.10"], impact: "serious", help: "The page must work at phone width (320 pixels) without scrolling sideways", url: "https://www.w3.org/WAI/WCAG22/Understanding/reflow.html" },
  "control-contrast": { level: "AA", wcag: ["1.4.11"], impact: "serious", help: "Form fields must have a visible border or background (contrast 3:1 with the page)", url: "https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html" },
  "dragging-alternative": { level: "AA", wcag: ["2.5.7"], impact: "moderate", help: "Anything done by dragging must also be possible with a simple click or tap", url: "https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html" },
  "consistent-navigation": { level: "AA", wcag: ["3.2.3"], impact: "moderate", help: "The menu must keep the same order on every page", url: "https://www.w3.org/WAI/WCAG22/Understanding/consistent-navigation.html" },
  "consistent-names": { level: "AA", wcag: ["3.2.4"], impact: "moderate", help: "The same link must have the same name on every page", url: "https://www.w3.org/WAI/WCAG22/Understanding/consistent-identification.html" },
};
// The menu and link names of the pages checked before in this scan (3.2.3, 3.2.4); one scan = one spec.
const KB_SITE = { nav: null, names: new Map() };
// Colours: "rgb(…)" / "rgba(…)" → {r,g,b,a}; null when the browser gives another format (then the check is skipped).
function kbRgb(v) { const m = String(v || "").match(/^rgba?\(([^)]+)\)$/); if (!m) return null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return p.length < 3 || p.some((x) => !Number.isFinite(x)) ? null : { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; }
function kbMix(c, under) { return { r: c.r * c.a + under.r * (1 - c.a), g: c.g * c.a + under.g * (1 - c.a), b: c.b * c.a + under.b * (1 - c.a), a: 1 }; }
function kbRatio(x, y) { const l = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); }; const a = l(x), b = l(y); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }
// The colour behind an element: its parents' background colours (white when none); null behind a picture (cannot tell).
function kbBackOf(win, el) {
  const layers = [];
  for (let n = el; n; n = n.parentElement) {
    const cs = win.getComputedStyle(n);
    if (cs.backgroundImage && cs.backgroundImage !== "none") return null;
    const c = kbRgb(cs.backgroundColor);
    if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; }
  }
  return layers.reverse().reduce((out, c) => kbMix(c, out), { r: 255, g: 255, b: 255, a: 1 });
}
// How a form field is told apart from the page: "ok", "low" (border or fill below 3:1) or "none" (no border, same colour).
function kbFieldEdge(win, el) {
  const cs = win.getComputedStyle(el), back = el.parentElement ? kbBackOf(win, el.parentElement) : null;
  if (!back || (cs.backgroundImage && cs.backgroundImage !== "none") || (cs.boxShadow && cs.boxShadow !== "none") || (cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) > 0)) return "ok"; // cannot tell, or shown another way
  const own = kbRgb(cs.backgroundColor); if (!own && cs.backgroundColor) return "ok";
  const fill = own && own.a > 0 ? kbMix(own, back) : back, fillRatio = kbRatio(fill, back);
  if (fillRatio >= 3) return "ok";
  let any = false, best = 0;
  for (const side of ["Top", "Right", "Bottom", "Left"]) {
    if (cs["border" + side + "Style"] === "none" || cs["border" + side + "Style"] === "hidden" || parseFloat(cs["border" + side + "Width"]) < 1) continue;
    const c = kbRgb(cs["border" + side + "Color"]); if (!c) return "ok";
    if (c.a <= 0) continue;
    any = true; best = Math.max(best, kbRatio(kbMix(c, back), back));
  }
  if (any) return best >= 3 ? "ok" : "low";
  return fillRatio > 1.1 ? "low" : "none";
}
// Covered completely by a sticky or fixed part of the page (header, footer, cookie banner…) while it has focus (2.4.11).
function kbHidden(win, el) {
  try {
    const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4) return false;
    const pts = [[r.left + r.width / 2, r.top + r.height / 2], [r.left + 2, r.top + 2], [r.right - 2, r.top + 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.bottom - 2]];
    return pts.every(([x, y]) => {
      if (x < 0 || y < 0 || x >= win.innerWidth || y >= win.innerHeight) return false;
      const hit = win.document.elementFromPoint(x, y);
      if (!hit || hit === el || el.contains(hit) || hit.contains(el)) return false;
      for (let n = hit; n && n !== win.document.body; n = n.parentElement) { const p = win.getComputedStyle(n).position; if (p === "fixed" || p === "sticky") return true; }
      return false;
    });
  } catch { return false; }
}
// At phone width (320 px): the outermost parts that stick out on the right when the page scrolls sideways (1.4.10).
// Only data tables, code, maps and videos may scroll in two directions: then a person checks it.
function kbReflow(win) {
  const doc = win.document, root = doc.documentElement, width = root.clientWidth;
  // A few pixels too wide hide nothing: only a real sideways scroll (more than 8 px) counts.
  if (Math.max(root.scrollWidth, doc.body ? doc.body.scrollWidth : 0) - width <= 8) return { list: [], review: false };
  const wide = [...doc.body.querySelectorAll("*")].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > width + 2 && kbShown(win, el) && win.getComputedStyle(el).position !== "fixed"; });
  const set = new Set(wide), top = wide.filter((el) => !set.has(el.parentElement));
  const two = (el) => /^(TABLE|PRE|CANVAS|IFRAME|VIDEO)$/.test(el.tagName) || Boolean(el.querySelector("table,pre,canvas"));
  return { list: (top.length ? top : [doc.body]).slice(0, 5).map((el) => kbKey(win, el)), review: !top.length || top.every(two) }; // nothing found sticking out: a person checks
}
const KB_MAX_TABS = 80;
function kbKey(win, el) {
  try {
    if (el.id && win.document.querySelectorAll("#" + win.CSS.escape(el.id)).length === 1) return "#" + el.id;
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 4 && n !== win.document.body; n = n.parentElement) {
      if (n.id && win.document.querySelectorAll("#" + win.CSS.escape(n.id)).length === 1) { parts.unshift("#" + n.id); break; }
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [n];
      parts.unshift(n.tagName.toLowerCase() + (same.length > 1 ? ":nth-of-type(" + (same.indexOf(n) + 1) + ")" : ""));
    }
    return parts.join(" > ") || String(el.tagName || "element").toLowerCase();
  } catch { return String(el.tagName || "element").toLowerCase(); }
}
function kbShown(win, el) {
  if (!el.getClientRects().length) return false;
  const cs = win.getComputedStyle(el);
  return cs.visibility !== "hidden" && cs.display !== "none" && !el.closest("[inert]");
}
// How the element looks: compared before and after it gets focus (the element, its ::before/::after and its parent).
function kbLook(win, el) {
  const sig = (cs) => cs ? [cs.outlineStyle, cs.outlineWidth, cs.outlineColor, cs.boxShadow, cs.borderTopColor, cs.borderBottomColor, cs.borderBottomWidth, cs.backgroundColor, cs.color, cs.textDecorationLine, cs.opacity].join("|") : "";
  try { return [sig(win.getComputedStyle(el)), sig(win.getComputedStyle(el, "::before")), sig(win.getComputedStyle(el, "::after")), el.parentElement ? sig(win.getComputedStyle(el.parentElement)) : ""].join("#"); } catch { return ""; }
}
function kbSnapshot(win) {
  const doc = win.document;
  const all = [...doc.querySelectorAll('a[href],area[href],button,input,select,textarea,iframe,summary,[tabindex],[contenteditable]:not([contenteditable="false"]),audio[controls],video[controls]')];
  const radios = new Set();
  const tabbable = all.filter((el) => {
    if (el.tabIndex < 0 || el.disabled || (el.tagName === "INPUT" && el.type === "hidden") || !kbShown(win, el)) return false;
    // A radio group is one Tab stop (the arrow keys move inside it).
    if (el.tagName === "INPUT" && el.type === "radio" && el.name) { const g = (el.form ? el.form.id || "f" : "doc") + "|" + el.name; if (radios.has(g)) return false; radios.add(g); }
    return true;
  });
  const positive = tabbable.filter((el) => el.tabIndex > 0);
  const ordered = [...positive.slice().sort((a, b) => a.tabIndex - b.tabIndex), ...tabbable.filter((el) => el.tabIndex === 0)];
  const looks = new Map(ordered.map((el) => [el, kbLook(win, el)]));
  // Clickable with a mouse but not reachable with Tab (a div with onclick, role="button" without tabindex…).
  const NATIVE = /^(A|BUTTON|INPUT|SELECT|TEXTAREA|SUMMARY|IFRAME|AREA)$/;
  const focusableInside = (el) => el.querySelector('a[href],button,input:not([type=hidden]),select,textarea,[tabindex]:not([tabindex="-1"])');
  const clickable = [...doc.querySelectorAll('[onclick],[role="button"],[role="link"],[role="checkbox"],[role="switch"]')].filter((el) =>
    el !== doc.body && el !== doc.documentElement && !NATIVE.test(el.tagName) && el.tabIndex < 0 && el.getAttribute("aria-disabled") !== "true" && kbShown(win, el) && !focusableInside(el) && !el.closest("a[href],button"));
  // Forms with more than one field and no Submit button cannot be sent with Enter.
  const forms = [...doc.forms].filter((f) => {
    if (!kbShown(win, f)) return false;
    const fields = [...f.querySelectorAll("input,select,textarea")].filter((x) => !/^(hidden|submit|button|reset|image|checkbox|radio)$/i.test(x.type || "") && kbShown(win, x));
    const submit = f.querySelector('button:not([type]),button[type="submit"],input[type="submit"],input[type="image"]') || (f.id && doc.querySelector('[type="submit"][form="' + f.id + '"]'));
    return fields.length > 1 && !submit;
  });
  // Form fields (text fields, lists, and check boxes drawn by the website) and how they stand out from the page.
  const TEXTLIKE = /^(text|email|password|search|tel|url|number|date|datetime-local|month|week|time)$/i;
  const edges = [...doc.querySelectorAll("input,select,textarea")].filter((el) => !el.disabled && kbShown(win, el) && (el.tagName !== "INPUT" || TEXTLIKE.test(el.type || "text")
    || (/^(checkbox|radio)$/i.test(el.type) && win.getComputedStyle(el).appearance === "none"))).slice(0, 60).map((el) => ({ key: kbKey(win, el), edge: kbFieldEdge(win, el) }));
  // Things that are moved by dragging (drag and drop, sortable lists).
  const drag = [...doc.querySelectorAll('[draggable="true"],[data-rbd-draggable-id],[data-rfd-draggable-id],.ui-draggable,.ui-sortable-handle,.cdk-drag,.sortable-handle,[data-swapy-item]')]
    .filter((el) => kbShown(win, el)).map((el) => kbKey(win, el));
  // The main menu (first visible nav) in order, and the names of the links in the menu, header and footer.
  const pathOf = (a) => { const h = a.getAttribute("href") || ""; if (/^(#|javascript:|mailto:|tel:)/i.test(h)) return null; try { const u = new URL(h, win.location.href); return u.origin === win.location.origin ? u.pathname + u.search : u.href; } catch { return null; } };
  const nameOf = (el) => (el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").replace(/\d+/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const navEl = [...doc.querySelectorAll('nav,[role="navigation"]')].find((n) => kbShown(win, n));
  const nav = navEl ? { key: kbKey(win, navEl), links: [...new Set([...navEl.querySelectorAll("a[href]")].filter((a) => kbShown(win, a)).map(pathOf).filter(Boolean))] } : null;
  const named = [...doc.querySelectorAll('nav a[href],[role="navigation"] a[href],header a[href],footer a[href],[role="banner"] a[href],[role="contentinfo"] a[href]')]
    .filter((a) => kbShown(win, a)).map((a) => ({ path: pathOf(a), name: nameOf(a), key: kbKey(win, a) })).filter((x) => x.path && x.name);
  return { win, items: ordered.map((el) => ({ el, key: kbKey(win, el) })), looks, positive: positive.map((el) => kbKey(win, el)), clickable: clickable.map((el) => kbKey(win, el)), forms: forms.map((f) => kbKey(win, f)),
    fieldsNone: edges.filter((x) => x.edge === "none").map((x) => x.key), fieldsLow: edges.filter((x) => x.edge === "low").map((x) => x.key), drag, nav, named };
}
function kbRecord(win, info, walk, state) {
  // Tab opened another page by itself (3.2.1): the item after the last one reached did it.
  if (String(win.location.href).split("#")[0] !== state.href) {
    const i = walk.length ? info.items.findIndex((it) => it.key === walk[walk.length - 1].key) + 1 : 0;
    state.done = true; state.reason = "NAV"; state.nav = [(info.items[i] || info.items[0] || { key: "body" }).key]; return;
  }
  const doc = win.document;
  let a = doc.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; // inside a web component
  if (!a || a === doc.body || a === doc.documentElement) {
    if (walk.length) { state.done = true; state.reason = "END"; } // Tab left the page after the last item
    else if (++state.misses >= 2) { state.done = true; state.reason = "NOFOCUS"; }
    return;
  }
  const key = kbKey(win, a), r = a.getBoundingClientRect();
  const before = info.looks.get(a), shown = before === undefined ? true : kbLook(win, a) !== before || win.getComputedStyle(a).outlineStyle === "auto";
  const prev = walk[walk.length - 1];
  if (prev && prev.key === key) {
    if (info.items.length === 1) { state.done = true; state.reason = "CYCLE"; return; } // the only item: Tab comes back to it
    // Tab moves inside some fields (a date field's day, month and year) or inside a frame: not stuck.
    if (a.tagName === "IFRAME") return;
    const limit = a.tagName === "INPUT" && /^(date|time|datetime-local|month|week)$/i.test(a.type || "") ? 10 : 2;
    if (++state.same >= limit) { state.done = true; state.reason = "TRAP"; state.trap = [key]; } // Tab pressed again and again, focus did not move
    return;
  }
  state.same = 0;
  const at = walk.findIndex((w) => w.key === key);
  if (at === 0) { state.done = true; state.reason = "CYCLE"; return; } // back at the first item: went round once
  if (at > 0) { state.done = true; state.reason = "LOOP"; state.trap = walk.slice(at).map((w) => w.key); return; } // goes round a part of the page only
  walk.push({ key, top: r.top + win.scrollY, shown, hidden: kbHidden(win, a) });
}
function kbResults(info, walk, state, cfg) {
  const skip = new Set(Array.isArray(cfg.skip) ? cfg.skip : []), aa = cfg.level !== "A", results = [];
  let passes = 0;
  const add = (rule, list, status = "FAIL") => {
    if (skip.has(rule) || (KB[rule].level === "AA" && !aa)) return;
    const uniq = [...new Set(list)];
    if (!uniq.length) { passes++; return; }
    results.push({ rule, status, impact: status === "REVIEW" ? "moderate" : KB[rule].impact, help: KB[rule].help, helpUrl: KB[rule].url, wcag: KB[rule].wcag, level: KB[rule].level, count: uniq.length, targets: uniq.slice(0, 5) });
  };
  const walked = info.items.length && state.reason !== "NOFOCUS"; // Tab moved the focus (the walk is valid)
  const complete = walked && (state.reason === "END" || state.reason === "CYCLE");
  const seen = new Set(walk.map((w) => w.key));
  add("keyboard-reach", [...(complete ? info.items.filter((it) => !seen.has(it.key)).map((it) => it.key) : []), ...info.clickable]);
  add("keyboard-form-submit", info.forms);
  if (walked) {
    if (state.reason === "TRAP") add("keyboard-trap", state.trap);
    else if (state.reason === "LOOP") add("keyboard-trap", state.trap, "REVIEW"); // may be an open popup: check that Escape closes it
    else if (state.reason !== "NAV") add("keyboard-trap", []);
    const jumps = walk.filter((w, i) => i > 0 && w.top < walk[i - 1].top - 400).map((w) => w.key);
    add("keyboard-focus-order", info.positive);
    if (jumps.length && !skip.has("keyboard-focus-order")) add("keyboard-focus-order", jumps, "REVIEW");
    add("keyboard-focus-visible", walk.filter((w) => !w.shown).map((w) => w.key));
    add("keyboard-focus-hidden", walk.filter((w) => w.hidden).map((w) => w.key));
    add("keyboard-focus-change", state.reason === "NAV" ? state.nav : []);
  } else if (info.positive.length) add("keyboard-focus-order", info.positive);
  if (state.reflow) add("page-reflow", state.reflow.list, state.reflow.review ? "REVIEW" : "FAIL");
  if (info.fieldsNone.length) add("control-contrast", info.fieldsNone);
  else if (info.fieldsLow.length) add("control-contrast", info.fieldsLow, "REVIEW"); // a light border: a person decides
  else if (info.edgesChecked) add("control-contrast", []);
  add("dragging-alternative", info.drag, "REVIEW"); // dragging is allowed when there is also a click way: a person checks
  // Menu order and link names: compared with the first pages of this scan that had them (no result on that first page).
  if (info.nav && info.nav.links.length > 1) {
    if (!KB_SITE.nav) KB_SITE.nav = info.nav.links;
    else {
      const common = info.nav.links.filter((l) => KB_SITE.nav.includes(l)), before = KB_SITE.nav.filter((l) => common.includes(l));
      if (common.length > 1) add("consistent-navigation", common.join("|") !== before.join("|") ? [info.nav.key] : []);
    }
  }
  if (info.named.length) {
    const here = new Map();
    for (const x of info.named) { const g = here.get(x.path) || { names: new Set(), key: x.key }; g.names.add(x.name); here.set(x.path, g); }
    const compared = [], diff = [];
    for (const [path, g] of here) {
      const was = KB_SITE.names.get(path);
      if (!was) { KB_SITE.names.set(path, g.names); continue; }
      compared.push(path);
      if (![...g.names].some((n) => was.has(n))) diff.push(g.key);
    }
    if (compared.length) add("consistent-names", diff);
  }
  return { results, passes };
}
// Scan spec: Cypress.testNexusKeyboardCheck() after the axe check of a page → yields { results, passes } (null when off).
Cypress.testNexusKeyboardCheck = () => {
  const cfg = a11yConfig();
  if (!cfg) return cy.wrap(null, { log: false });
  let info = null;
  const walk = [], state = { done: false, reason: "", misses: 0, same: 0, trap: [], href: "", reflow: null };
  return cy.window({ log: false }).then((win) => {
    info = kbSnapshot(win);
    info.edgesChecked = win.document.querySelector("input,select,textarea") !== null;
    state.href = String(win.location.href).split("#")[0];
    try { if (win.document.activeElement && win.document.activeElement.blur) win.document.activeElement.blur(); win.focus(); } catch {}
  }).then(() => {
    const parts = info.items.filter((it) => it.el.tagName === "INPUT" && /^(date|time|datetime-local|month|week)$/i.test(it.el.type || "")).length * 10; // extra presses for date fields
    const max = Math.min(info.items.length + 5 + parts, KB_MAX_TABS);
    const step = (i) => {
      if (state.done) return;
      if (i >= max) { state.reason = state.reason || "LIMIT"; return; }
      cy.press(Cypress.Keyboard.Keys.TAB, { log: false });
      cy.window({ log: false }).then((win) => { try { kbRecord(win, info, walk, state); } catch { state.done = true; state.reason = "ERROR"; } });
      cy.then(() => step(i + 1));
    };
    if (info.items.length) step(0);
  }).then(() => {
    // Phone width (320 px), then back to the normal size. Not when Tab opened another page, or at level A.
    if (state.reason === "NAV" || cfg.level === "A" || (Array.isArray(cfg.skip) && cfg.skip.includes("page-reflow"))) return;
    const w = Cypress.config("viewportWidth"), h = Cypress.config("viewportHeight");
    cy.viewport(320, 640, { log: false });
    cy.wait(400, { log: false });
    cy.window({ log: false }).then((win) => { try { state.reflow = kbReflow(win); } catch { state.reflow = null; } });
    cy.viewport(w, h, { log: false });
  }).then(() => { try { return kbResults(info, walk, state, cfg); } catch { return null; } });
};
before(function () {
  if (a11yConfig()) cy.task("testNexusAxeSource", null, { log: false }).then((src) => { axeSource = src || null; });
});
afterEach(function () {
  const cfg = a11yConfig();
  if (!cfg) return;
  const title = this.currentTest?.fullTitle?.() || this.currentTest?.title || "test";
  cy.window({ log: false }).then((win) => runAxe(win, cfg)).then((res) => {
    if (res) cy.task("testNexusAccessibility", { testTitle: String(title), ...res }, { log: false });
  });
});

afterEach(function () {
  const screenshotEachTest = boolEnv("SCREENSHOT_EACH_TEST", true);
  const completionPauseMs = getCompletionPauseMs();
  const title = this.currentTest?.fullTitle?.() || this.currentTest?.title || "test";
  const testCaseId = String(title).match(/TC(?:\d{3}|-H\d{3})/i)?.[0]?.toUpperCase() || "";
  const state = String(this.currentTest?.state || "unknown");

  if (boolEnv("CAPTURE_BROWSER_EVIDENCE", true)) {
    cy.window({ log: false }).then((win) => {
      const resources = Array.from(win.performance?.getEntriesByType?.("resource") || []).slice(-200).map((entry) => ({
        name: String(entry.name || "").slice(0, 1500),
        initiatorType: String(entry.initiatorType || ""),
        durationMs: Number.isFinite(Number(entry.duration)) ? Math.round(Number(entry.duration)) : null,
      }));
      cy.task("testNexusRuntimeEvent", {
        kind: "BROWSER_EVIDENCE", phase: "CAPTURED", testCaseId,
        url: String(win.location?.href || ""),
        consoleErrors: Array.isArray(win.__testNexusConsoleErrors) ? win.__testNexusConsoleErrors.slice(-50) : [],
        consoleWarnings: Array.isArray(win.__testNexusConsoleWarnings) ? win.__testNexusConsoleWarnings.slice(-50) : [],
        runtimeErrors: Array.isArray(win.__testNexusRuntimeErrors) ? win.__testNexusRuntimeErrors.slice(-50) : [],
        resources,
      }, { log: false });
    });
  }

  cy.task("testNexusRuntimeEvent", { kind: "TEST", phase: "FINISHED", testCaseId, testTitle: String(title), state }, { log: false });
  // Sensitive data found in this test's requests (names only), attached to the test's result.
  cy.task("testNexusSensitiveRequests", { testTitle: String(title), testCaseId, findings: sensitiveFindings.map(({ key, ...x }) => x) }, { log: false });
  if (screenshotEachTest) cy.screenshot(safeEvidenceName(title), { capture: "viewport", overwrite: true, log: false });
  if (completionPauseMs > 0) cy.wait(completionPauseMs, { log: false });
  else {
    const demoDelayMs = getDemoStepDelayMs();
    if (demoDelayMs > 0) cy.wait(Math.max(300, Math.min(demoDelayMs, 1200)), { log: false });
  }
  currentRuntimeItem = null;
});
