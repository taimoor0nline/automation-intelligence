const { defineConfig } = require("cypress");
const fs = require("fs");
const path = require("path");
const { createAdvancedTasks } = require("./advanced-capabilities");
const { createRuntimeEvidenceTasks } = require("./runtime-evidence-tasks");

function boolEnv(value, fallback) {
  if (value == null || value === "") return fallback;
  return !["false", "0", "no", "off"].includes(String(value).toLowerCase());
}

function numberEnv(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function configuredBaseUrl() {
  // Hidden discovery visits an absolute target URL from the discovery contract. It must
  // not anchor Cypress's own runner to the application origin (for example
  // https://target.example/__/...), because application proxies/security policies can
  // block or crash that internal runner route before the discovery spec starts.
  if (boolEnv(process.env.CYPRESS_DISCOVERY_ENABLED, false)) return null;
  return process.env.AUTOMATION_BASE_URL || process.env.TEST_BASE_URL || "http://localhost:4000";
}

function parseJsonEnv(name, fallback) {
  const raw = String(process.env[name] || "").trim();
  if (!raw) return fallback;
  try { return JSON.parse(raw); }
  catch (err) { throw new Error(`${name} is invalid JSON: ${err.message}`); }
}

function clientCertificatesFromEnv() {
  const configured = parseJsonEnv("AUTOMATION_CLIENT_CERTIFICATES_JSON", []);
  if (!Array.isArray(configured)) throw new Error("AUTOMATION_CLIENT_CERTIFICATES_JSON must be a JSON array.");
  return configured.slice(0, 20).map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error(`Client certificate entry ${index + 1} must be an object.`);
    const url = String(entry.url || "").trim();
    if (!/^https:\/\//i.test(url)) throw new Error(`Client certificate entry ${index + 1} requires an https:// URL pattern.`);
    const certs = Array.isArray(entry.certs) ? entry.certs : [];
    if (!certs.length) throw new Error(`Client certificate entry ${index + 1} requires at least one certificate definition.`);
    return {
      url,
      ca: Array.isArray(entry.ca) ? entry.ca.map(String).filter(Boolean).slice(0, 10) : [],
      certs: certs.slice(0, 10).map((cert, certIndex) => {
        if (!cert || typeof cert !== "object" || Array.isArray(cert)) throw new Error(`Client certificate entry ${index + 1}.${certIndex + 1} is invalid.`);
        if (cert.pfx) return { pfx: String(cert.pfx), ...(cert.passphrase ? { passphrase: String(cert.passphrase) } : {}) };
        if (cert.cert && cert.key) return { cert: String(cert.cert), key: String(cert.key), ...(cert.passphrase ? { passphrase: String(cert.passphrase) } : {}) };
        throw new Error(`Client certificate entry ${index + 1}.${certIndex + 1} requires either pfx or cert+key.`);
      }),
    };
  });
}

const RESULT_FILE = process.env.AUTOMATION_RESULT_FILE || path.join(__dirname, "artifacts", "latest-run-result.json");
const LIVE_INFO_FILE = process.env.AUTOMATION_CDP_INFO_FILE || path.join(__dirname, "artifacts", "live-browser-cdp.json");
const LIVE_STATE_FILE = process.env.AUTOMATION_LIVE_STATE_FILE || path.join(__dirname, "artifacts", "live-browser-state.json");
const AUTOMATION_RUN_ID = String(process.env.AUTOMATION_RUN_ID || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);

function runtimeEnv(existing = {}) {
  return {
    ...(existing || {}),
    TEST_USERNAME: process.env.TEST_USERNAME || existing.TEST_USERNAME || "",
    TEST_PASSWORD: process.env.TEST_PASSWORD || existing.TEST_PASSWORD || "",
    TEST_ACTORS_JSON: process.env.TEST_ACTORS_JSON || existing.TEST_ACTORS_JSON || "{}",
    SECURITY_SKIP_CHECKS: process.env.SECURITY_SKIP_CHECKS || existing.SECURITY_SKIP_CHECKS || "",
    // Accessibility checks of this environment ({on, level, skip}); empty = off.
    A11Y_CONFIG_JSON: process.env.A11Y_CONFIG_JSON || existing.A11Y_CONFIG_JSON || "",
    TEST_API_TOKEN: process.env.TEST_API_TOKEN || existing.TEST_API_TOKEN || "",
    LOGIN_PATH: process.env.LOGIN_PATH || existing.LOGIN_PATH || "/",
    LOGIN_USERNAME_SELECTOR: process.env.LOGIN_USERNAME_SELECTOR || existing.LOGIN_USERNAME_SELECTOR || "",
    LOGIN_PASSWORD_SELECTOR: process.env.LOGIN_PASSWORD_SELECTOR || existing.LOGIN_PASSWORD_SELECTOR || "",
    LOGIN_SUBMIT_SELECTOR: process.env.LOGIN_SUBMIT_SELECTOR || existing.LOGIN_SUBMIT_SELECTOR || "",
    REST_AUTH_TYPE: process.env.REST_AUTH_TYPE || existing.REST_AUTH_TYPE || "NONE",
    REST_AUTH_USERNAME: process.env.REST_AUTH_USERNAME || existing.REST_AUTH_USERNAME || "",
    REST_AUTH_SECRET: process.env.REST_AUTH_SECRET || existing.REST_AUTH_SECRET || "",
    REST_AUTH_HEADER: process.env.REST_AUTH_HEADER || existing.REST_AUTH_HEADER || "",
    ENTERPRISE_SSO_CONFIG_JSON: process.env.AUTOMATION_ENTERPRISE_SSO_CONFIG_JSON || existing.ENTERPRISE_SSO_CONFIG_JSON || "{}",
    CAPTURE_BROWSER_EVIDENCE: boolEnv(process.env.AUTOMATION_CAPTURE_BROWSER_EVIDENCE, existing.CAPTURE_BROWSER_EVIDENCE ?? true),
    DISCOVERY_ENABLED: boolEnv(process.env.CYPRESS_DISCOVERY_ENABLED, Boolean(existing.DISCOVERY_ENABLED)),
    DISCOVERY_TARGET_URLS_JSON: process.env.CYPRESS_DISCOVERY_TARGET_URLS_JSON || existing.DISCOVERY_TARGET_URLS_JSON || "[]",
    DISCOVERY_OUTPUT_FILE: process.env.CYPRESS_DISCOVERY_OUTPUT_FILE || existing.DISCOVERY_OUTPUT_FILE || "",
    DISCOVERY_PAGE_SCOPE: process.env.CYPRESS_DISCOVERY_PAGE_SCOPE || existing.DISCOVERY_PAGE_SCOPE || "ALL_DISCOVERED_PAGES",
    DISCOVERY_MAX_PAGES: Math.max(1, Math.min(numberEnv(process.env.CYPRESS_DISCOVERY_MAX_PAGES, Number(existing.DISCOVERY_MAX_PAGES) || 6), 12)),
    DEMO_STEP_DELAY_MS: Math.max(0, Math.min(numberEnv(process.env.DEMO_STEP_DELAY_MS, Number(existing.DEMO_STEP_DELAY_MS) || 0), 3000)),
    SCREENSHOT_EACH_TEST: boolEnv(process.env.AUTOMATION_SCREENSHOT_EACH_TEST, existing.SCREENSHOT_EACH_TEST ?? true),
    TEST_COMPLETION_PAUSE_MS: Math.max(0, Math.min(numberEnv(process.env.AUTOMATION_TEST_COMPLETION_PAUSE_MS, Number(existing.TEST_COMPLETION_PAUSE_MS) || 5000), 30000)),
  };
}

function writeJsonAtomic(filePath, payload) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tempFile = `${filePath}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(payload, null, 2), "utf8");
    fs.renameSync(tempFile, filePath);
    return true;
  } catch (err) {
    console.warn(`[automation-engine] Could not write ${path.basename(filePath)}: ${err.message}`);
    return false;
  }
}

function publishLiveState(status, details = {}) {
  if (!boolEnv(process.env.AUTOMATION_LIVE_STREAM, false)) return;
  writeJsonAtomic(LIVE_STATE_FILE, {
    status,
    at: new Date().toISOString(),
    runId: AUTOMATION_RUN_ID || null,
    ...details,
  });
}

function errorFromAttempt(test, attempt) {
  const error = attempt?.error || null;
  const message = error?.message || test?.displayError || null;
  if (!message && !error?.stack) return null;
  return {
    message: String(message || error?.stack || "Test failed."),
    stack: error?.stack ? String(error.stack) : null,
  };
}

function normalizeCypressTest(test) {
  const attempts = Array.isArray(test?.attempts) ? test.attempts : [];
  const attempt = attempts.length ? attempts[attempts.length - 1] : {};
  const rawState = String(test?.state || attempt?.state || "").toLowerCase();
  const state = ["passed", "failed", "pending", "skipped"].includes(rawState) ? rawState : "pending";
  const title = Array.isArray(test?.title)
    ? test.title.filter(Boolean).join(" ")
    : String(test?.title || "");
  const duration = Number(attempt?.duration ?? test?.duration);
  return {
    title,
    state,
    durationMs: Number.isFinite(duration) ? Math.round(duration) : null,
    err: state === "failed" ? errorFromAttempt(test, attempt) : null,
  };
}

// Sensitive data found in each test's requests (header / parameter names only, never values), by test title.
const SENSITIVE_BY_TITLE = new Map();
// Access-control security results of a test (role used, address, status, verdict), by test title.
const SECURITY_BY_TITLE = new Map();
// Accessibility results (WCAG, axe-core) of the pages a test ended on, by test title: rule ids, counts and selectors only.
const A11Y_BY_TITLE = new Map();

function finalSpecPayload(results) {
  const tests = (Array.isArray(results?.tests) ? results.tests : []).map(normalizeCypressTest).map((test) => {
    const found = SENSITIVE_BY_TITLE.get(test.title), security = SECURITY_BY_TITLE.get(test.title);
    const out = found && found.length ? { ...test, sensitiveData: found } : test;
    const a11y = A11Y_BY_TITLE.get(test.title);
    const withSec = security ? { ...out, securityResults: security } : out;
    return a11y ? { ...withSec, accessibility: a11y } : withSec;
  });
  const stats = results?.stats || {};
  const passed = Number.isFinite(Number(stats.passes)) ? Number(stats.passes) : tests.filter((test) => test.state === "passed").length;
  const failed = Number.isFinite(Number(stats.failures)) ? Number(stats.failures) : tests.filter((test) => test.state === "failed").length;
  const pending = Number.isFinite(Number(stats.pending)) ? Number(stats.pending) : tests.filter((test) => test.state === "pending").length;
  const skipped = Number.isFinite(Number(stats.skipped)) ? Number(stats.skipped) : tests.filter((test) => test.state === "skipped").length;
  return {
    source: "cypress-after-spec-final",
    total: Number.isFinite(Number(stats.tests)) ? Number(stats.tests) : tests.length,
    passed,
    failed,
    pending,
    skipped,
    durationMs: Number.isFinite(Number(stats.duration)) ? Math.round(Number(stats.duration)) : null,
    tests,
  };
}

module.exports = defineConfig({
  allowCypressEnv: true,
  experimentalMemoryManagement: true,
  numTestsKeptInMemory: 0,
  clientCertificates: clientCertificatesFromEnv(),
  experimentalModifyObstructiveThirdPartyCode: boolEnv(process.env.AUTOMATION_MODIFY_OBSTRUCTIVE_THIRD_PARTY_CODE, false),
  e2e: {
    testIsolation: true,
    baseUrl: configuredBaseUrl(),
    specPattern: "tests/e2e/**/*.cy.js",
    supportFile: "tests/support/e2e.js",
    includeShadowDom: true,
    videosFolder: "artifacts/videos",
    screenshotsFolder: "artifacts/screenshots",
    downloadsFolder: "artifacts/downloads",
    video: boolEnv(process.env.AUTOMATION_VIDEO, false),
    screenshotOnRunFailure: boolEnv(process.env.AUTOMATION_SCREENSHOT_ON_FAILURE, true),
    env: runtimeEnv(),
    setupNodeEvents(on, config) {
      config.env = runtimeEnv(config.env || {});

      on("task", {
        markTestStarted(details = {}) {
          publishLiveState("running", {
            browser: String(details.browser || config.browser?.name || "chrome"),
            testTitle: String(details.testTitle || ""),
            testCaseId: String(details.testCaseId || ""),
          });
          return null;
        },
        testNexusSecurityResults(details = {}) {
          const results = (Array.isArray(details.results) ? details.results : []).slice(0, 50).map((x) => ({
            target: String(x.target || "").slice(0, 300), verdict: String(x.verdict || "").slice(0, 20), message: String(x.message || "").slice(0, 300),
            evidence: {
              role: String(x.evidence?.role || "").slice(0, 60), status: Number(x.evidence?.status) || null, redirectTo: String(x.evidence?.redirectTo || "").slice(0, 300) || null,
              title: String(x.evidence?.title || "").slice(0, 120) || null, size: Number(x.evidence?.size) || 0, loginForm: Boolean(x.evidence?.loginForm), denied: Boolean(x.evidence?.denied),
              secretFields: (Array.isArray(x.evidence?.secretFields) ? x.evidence.secretFields : []).slice(0, 20).map((k) => String(k).slice(0, 40)),
            },
          }));
          SECURITY_BY_TITLE.set(String(details.testTitle || ""), results);
          return null;
        },
        // axe-core source for the accessibility check (read once per spec, put into the page by the support file).
        testNexusAxeSource() {
          try { return fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"); } catch { return ""; }
        },
        testNexusAccessibility(details = {}) {
          const clip = (v, n) => String(v || "").slice(0, n);
          const page = {
            page: clip(details.page, 300), title: clip(details.pageTitle, 120), passes: Math.max(0, Number(details.passes) || 0),
            keyboard: details.keyboard === true, // the keyboard test (Tab key) ran on this page (Accessibility scans)
            results: (Array.isArray(details.results) ? details.results : []).slice(0, 60).map((x) => ({
              rule: clip(x.rule, 60), status: x.status === "REVIEW" ? "REVIEW" : "FAIL", impact: clip(x.impact, 12), help: clip(x.help, 200), helpUrl: clip(x.helpUrl, 200),
              wcag: (Array.isArray(x.wcag) ? x.wcag : []).slice(0, 6).map((t) => clip(t, 12)), level: clip(x.level, 4), count: Math.max(1, Number(x.count) || 1),
              targets: (Array.isArray(x.targets) ? x.targets : []).slice(0, 5).map((t) => clip(t, 160)),
            })),
          };
          const key = String(details.testTitle || ""), list = A11Y_BY_TITLE.get(key) || [];
          if (!list.some((p) => p.page === page.page)) list.push(page);
          A11Y_BY_TITLE.set(key, list.slice(0, /^TestNexus accessibility scan/.test(key) ? 100 : 10)); // a scan checks many pages in one test
          return null;
        },
        testNexusSensitiveRequests(details = {}) {
          const findings = (Array.isArray(details.findings) ? details.findings : []).slice(0, 80).map((x) => ({
            kind: String(x.kind || "").slice(0, 30), severity: String(x.severity || "").slice(0, 10), name: String(x.name || "").slice(0, 80),
            method: String(x.method || "").slice(0, 10), address: String(x.address || "").split("?")[0].slice(0, 300),
          }));
          SENSITIVE_BY_TITLE.set(String(details.testTitle || ""), findings);
          return null;
        },
        ...createAdvancedTasks(),
        ...createRuntimeEvidenceTasks(),
      });

      on("before:browser:launch", (browser, launchOptions) => {
        const discoveryMode = boolEnv(process.env.CYPRESS_DISCOVERY_ENABLED, false);

        // Hidden rendered discovery owns the Cypress process tree directly. Do not
        // add execution-only Chromium switches here: Electron does not support
        // launchOptions.args, and local Chrome policies can reject unfamiliar
        // switches. Discovery must be as close as possible to a clean browser launch.
        if (!discoveryMode && browser.family === "chromium" && browser.name !== "electron" && AUTOMATION_RUN_ID) {
          const marker = `--ai-testpilot-run-id=${AUTOMATION_RUN_ID}`;
          if (!launchOptions.args.includes(marker)) launchOptions.args.push(marker);
        }

        if (!discoveryMode && browser.family === "chromium" && browser.name !== "electron" && boolEnv(process.env.AUTOMATION_FAKE_MEDIA_PERMISSIONS, false)) {
          for (const arg of ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"]) {
            if (!launchOptions.args.includes(arg)) launchOptions.args.push(arg);
          }
        }

        const streamingEnabled = !discoveryMode && boolEnv(process.env.AUTOMATION_LIVE_STREAM, false);
        if (!streamingEnabled || browser.family !== "chromium" || browser.name === "electron") return launchOptions;

        const fallbackPort = Math.max(1024, Math.min(numberEnv(process.env.AUTOMATION_LIVE_STREAM_PORT, 9223), 65535));
        const existingIndex = launchOptions.args.findIndex((arg) => String(arg).startsWith("--remote-debugging-port="));
        let debugPort = null;

        if (existingIndex >= 0) {
          const existingArg = String(launchOptions.args[existingIndex]);
          const parsed = Number(existingArg.split("=")[1]);
          if (Number.isFinite(parsed) && parsed > 0) debugPort = parsed;
        }

        if (!debugPort) {
          debugPort = fallbackPort;
          launchOptions.args.push(`--remote-debugging-port=${debugPort}`);
        }

        if (!launchOptions.args.some((arg) => String(arg).startsWith("--remote-debugging-address="))) {
          launchOptions.args.push("--remote-debugging-address=127.0.0.1");
        }

        writeJsonAtomic(LIVE_INFO_FILE, { port: debugPort, browser: browser.name, runId: AUTOMATION_RUN_ID || null, at: new Date().toISOString() });
        publishLiveState("preparing", { browser: browser.name, port: debugPort, passed: 0, failed: 0, total: 0 });

        console.log(`[automation-engine] Live browser stream prepared on Chrome DevTools port ${debugPort}; waiting for the first test to start.`);
        return launchOptions;
      });

      on("after:spec", (_spec, results) => {
        if (!results) return;
        const payload = finalSpecPayload(results);
        if (writeJsonAtomic(RESULT_FILE, payload)) {
          console.log(`[automation-result] Final spec results captured: ${payload.passed} passed, ${payload.failed} failed.`);
        }
        publishLiveState("finalizing", {
          passed: payload.passed,
          failed: payload.failed,
          total: payload.total,
        });
        console.log(`[automation-engine] Spec teardown finished: ${payload.passed} passed, ${payload.failed} failed`);
      });

      on("after:run", (results) => {
        const passed = Number(results?.totalPassed || 0);
        const failed = Number(results?.totalFailed || 0);
        const total = Number(results?.totalTests || (passed + failed + Number(results?.totalPending || 0)));
        publishLiveState("finished", { passed, failed, total });
        try { fs.rmSync(LIVE_INFO_FILE, { force: true }); } catch {}
        console.log(`[automation-engine] Run teardown finished: ${passed} passed, ${failed} failed`);
      });
      return config;
    },
  },
});