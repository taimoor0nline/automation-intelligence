const fs = require("fs");
const path = require("path");
const { randomUUID } = require("crypto");
const { spawn, execFile } = require("child_process");
const { cleanupAutomationBrowsers } = require("./browserProcessCleanup");
const browserLease = require('./browserExecutionLease');

const AUTOMATION_DIR = path.join(__dirname, "..", "..", "automation-system");
const SPEC_DIR = path.join(AUTOMATION_DIR, "tests", "e2e", "generated");
const ARTIFACT_DIR = path.join(AUTOMATION_DIR, "artifacts");
const VIDEO_DIR = path.join(ARTIFACT_DIR, "videos");
const SCREENSHOT_DIR = path.join(ARTIFACT_DIR, "screenshots");
const PROGRESS_DIR = path.join(ARTIFACT_DIR, "progress");
const ENGINE_CONFIG = path.join(AUTOMATION_DIR, "engine.config.js");
const REPORTER_PATH = path.join(AUTOMATION_DIR, "reporters", "result-file-reporter.js");
const RESULT_FILE = path.join(ARTIFACT_DIR, "latest-run-result.json");
const TEST_ID_REGEX = /TC(?:\d{3}|-H\d{3})/i;
const activeExecutions = new Map();

function boolEnv(value, fallback) {
  if (value == null || value === "") return fallback;
  return !["false", "0", "no", "off"].includes(String(value).toLowerCase());
}

function numberEnv(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tcIdFromText(value) {
  return String(value || "").match(TEST_ID_REGEX)?.[0]?.toUpperCase() || null;
}

function prepareSpec(generated) {
  fs.rmSync(SPEC_DIR, { recursive: true, force: true });
  fs.mkdirSync(SPEC_DIR, { recursive: true });

  const fileName = "ai-generated.cy.js";
  const specPath = path.join(SPEC_DIR, fileName);
  fs.writeFileSync(specPath, generated.script, "utf8");

  if (!fs.existsSync(specPath)) throw new Error(`Generated automation spec was not written: ${specPath}`);

  return {
    fileName,
    specPath,
    automationRelativeSpecPath: path.relative(AUTOMATION_DIR, specPath).replace(/\\/g, "/"),
  };
}

function removeOldArtifacts(progressFile) {
  fs.rmSync(VIDEO_DIR, { recursive: true, force: true });
  fs.rmSync(SCREENSHOT_DIR, { recursive: true, force: true });
  fs.rmSync(RESULT_FILE, { force: true });
  fs.rmSync(`${RESULT_FILE}.tmp`, { force: true });
  if (progressFile) {
    fs.rmSync(progressFile, { force: true });
    fs.rmSync(`${progressFile}.tmp`, { force: true });
  }
}

function findFiles(root, extension) {
  if (!fs.existsSync(root)) return [];
  const out = [];
  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && full.toLowerCase().endsWith(extension)) out.push(full);
    }
  }
  return out;
}

function collectArtifacts(tests, forcedTeardown) {
  const screenshotsByTestCase = {};
  for (const filePath of findFiles(SCREENSHOT_DIR, ".png")) {
    const id = tcIdFromText(filePath);
    if (id) screenshotsByTestCase[id] = path.resolve(filePath);
  }
  const videoFiles = forcedTeardown ? [] : findFiles(VIDEO_DIR, ".mp4");
  const sharedVideo = videoFiles.length ? path.resolve(videoFiles[0]) : null;
  const videosByTestCase = {};
  // Video is evidence for every test (passed and failed), whenever video recording is on (AUTOMATION_VIDEO=true).
  for (const test of tests) if (test.testCaseId && sharedVideo) videosByTestCase[test.testCaseId] = sharedVideo;
  return { sharedVideo, videosByTestCase, screenshotsByTestCase };
}

function summarizeReporterResult(raw, browser, forcedTeardown) {
  const tests = (raw.tests || []).map((test) => {
    const testCaseId = tcIdFromText(test.title);
    const failed = test.state === "failed";
    return {
      title: test.title,
      testCaseId,
      pass: test.state === "passed",
      fail: failed,
      state: test.state,
      durationMs: Number.isFinite(Number(test.durationMs)) ? Math.round(Number(test.durationMs)) : null,
      err: test.err?.message ? { message: test.err.message } : null,
      evidence: {},
      sensitiveData: Array.isArray(test.sensitiveData) ? test.sensitiveData.slice(0, 80) : [],
      securityResults: Array.isArray(test.securityResults) ? test.securityResults.slice(0, 50) : null,
      accessibility: Array.isArray(test.accessibility) ? test.accessibility.slice(0, 10) : null,
    };
  });

  const artifacts = collectArtifacts(tests, forcedTeardown);
  for (const test of tests) {
    test.evidence = {
      videoAvailable: Boolean(test.testCaseId && artifacts.videosByTestCase[test.testCaseId]),
      screenshotAvailable: Boolean(test.testCaseId && artifacts.screenshotsByTestCase[test.testCaseId]),
      videoScope: test.fail && artifacts.sharedVideo ? "full-run" : null,
      // Passwords / API keys / tokens the website sent in request headers or addresses during this test (names only).
      ...(test.sensitiveData.length ? { sensitiveData: test.sensitiveData } : {}),
      // Access-control security results (role, address, verdict) of a security test run in the browser.
      ...(test.securityResults ? { securityResults: test.securityResults } : {}),
      // Accessibility (WCAG, axe-core) of the pages this test ended on: rule ids, counts and selectors only.
      ...(test.accessibility ? { accessibility: test.accessibility } : {}),
    };
    delete test.sensitiveData; delete test.securityResults; delete test.accessibility;
  }

  return {
    summary: {
      total: Number(raw.total || tests.length),
      passed: Number(raw.passed || 0),
      failed: Number(raw.failed || 0),
      pending: Number(raw.pending || 0),
      skipped: Number(raw.skipped || 0),
      durationMs: Number.isFinite(Number(raw.durationMs)) ? Math.round(Number(raw.durationMs)) : null,
      browser,
      tests,
      forcedTeardown,
    },
    artifacts,
  };
}

function normalizeLiveProgress(raw, browser, expectedTotal) {
  const tests = (raw?.tests || []).map((test) => {
    const testCaseId = tcIdFromText(test.title);
    return {
      title: String(test.title || ""),
      testCaseId,
      pass: test.state === "passed",
      fail: test.state === "failed",
      state: String(test.state || "unknown"),
      durationMs: Number.isFinite(Number(test.durationMs)) ? Math.round(Number(test.durationMs)) : null,
      err: test.err?.message ? { message: String(test.err.message) } : null,
      evidence: {},
    };
  });
  return {
    complete: Boolean(raw?.complete),
    total: Number(expectedTotal || tests.length),
    completed: tests.length,
    passed: tests.filter((test) => test.pass).length,
    failed: tests.filter((test) => test.fail).length,
    pending: Math.max(0, Number(expectedTotal || tests.length) - tests.length),
    durationMs: Number.isFinite(Number(raw?.durationMs)) ? Math.round(Number(raw.durationMs)) : null,
    browser,
    tests,
    updatedAt: raw?.updatedAt || new Date().toISOString(),
  };
}

function killProcessTree(pid) {
  if (!pid) return Promise.resolve();
  if (process.platform === "win32") {
    return new Promise((resolve) => {
      execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
    });
  }
  try { process.kill(pid, "SIGTERM"); } catch {}
  return Promise.resolve();
}

function cancellationError(control) {
  const err = new Error(control?.cancelReason || "Automation execution cancelled by user.");
  err.code = "AUTOMATION_CANCELLED";
  return err;
}

function getActiveExecution(runId) {
  const control = activeExecutions.get(String(runId || ""));
  if (!control) return null;
  return {
    runId: control.runId,
    cancelRequested: Boolean(control.cancelRequested),
    startedAt: control.startedAt,
    childPid: control.childPid || null,
  };
}

async function cancelActiveExecution(runId, reason = "Automation execution cancelled by user.") {
  const key = String(runId || "");
  const control = activeExecutions.get(key);
  if (!control) return { cancelled: false, runId: key || null, state: "NOT_RUNNING" };
  control.cancelRequested = true;
  control.cancelReason = reason;
  if (control.childPid) await killProcessTree(control.childPid);
  await cleanupAutomationBrowsers({ runId: control.runId, reason: `cancel request ${control.runId}`, log: true });
  return { cancelled: true, runId: control.runId, state: "CANCELLING" };
}

function configuredActorCredentialCount(executionContext = {}) {
  return Object.values(executionContext.actorCredentials || {}).filter((item) => item?.username && item?.password).length;
}

function validateRuntimeContext(executionContext = {}) {
  if (String(executionContext.targetType || 'WEB').toUpperCase() === 'REST') {
    const auth = executionContext.apiAuth || { type: 'NONE' };
    const type = String(auth.type || 'NONE').toUpperCase();
    if (!['NONE','BASIC','BEARER','API_KEY_HEADER'].includes(type)) throw new Error(`Unsupported REST authentication type: ${type}.`);
    if (type !== 'NONE' && !auth.secret) throw new Error('REST authentication secret is missing before API execution.');
    if (type === 'BASIC' && !auth.username) throw new Error('REST basic-auth username is missing before API execution.');
    if (type === 'API_KEY_HEADER' && !auth.headerName) throw new Error('REST API-key header name is missing before API execution.');
    console.log(`[runtime-preflight] target=REST auth=${type} base-url=${executionContext.baseUrl || '(missing)'}`);
    return;
  }

  const credentialsPresent = Boolean(executionContext.credentials?.username && executionContext.credentials?.password);
  const selectorsPresent = Boolean(
    executionContext.loginSelectors?.username &&
    executionContext.loginSelectors?.password &&
    executionContext.loginSelectors?.submit
  );
  const actorCount = configuredActorCredentialCount(executionContext);

  console.log(
    `[runtime-preflight] credentials=${credentialsPresent ? "present" : "missing"} ` +
    `actors=${actorCount} ` +
    `login-controls=${selectorsPresent ? "grounded" : "missing"} ` +
    `login-path=${executionContext.loginPath || "/"}`
  );

  if (executionContext.hasCredentials && !credentialsPresent) {
    throw new Error("Runtime credentials were expected by readiness validation but are missing before automation execution.");
  }
  if ((executionContext.hasCredentials || actorCount > 0) && !selectorsPresent) {
    throw new Error("Runtime login controls were expected but are missing before automation execution.");
  }
}

async function runAutomationCli({ prepared, executionContext, browser, headed, demoStepDelayMs, video, screenshotOnRunFailure, screenshotEachTest, completionPauseMs, runId, progressFile, expectedTotal, onProgress, control, timeoutMs }) {
  const cypressBin = path.join(AUTOMATION_DIR, "node_modules", "cypress", "bin", "cypress");
  if (!fs.existsSync(cypressBin)) throw new Error("Automation engine dependency is not installed inside automation-system/. Run: cd automation-system && npm install.");
  if (!fs.existsSync(REPORTER_PATH)) throw new Error(`Automation result reporter is missing: ${REPORTER_PATH}`);
  if (control?.cancelRequested) throw cancellationError(control);

  validateRuntimeContext(executionContext);

  const args = [
    cypressBin,
    "run",
    "--project", AUTOMATION_DIR,
    "--config-file", ENGINE_CONFIG,
    "--spec", prepared.automationRelativeSpecPath,
    "--browser", browser,
    "--reporter", REPORTER_PATH,
  ];
  if (headed) args.push("--headed", "--no-runner-ui");
  else args.push("--headless");

  const apiAuth = executionContext.apiAuth || {};
  const env = {
    ...process.env,
    AUTOMATION_RUN_ID: runId,
    AUTOMATION_RESULT_FILE: RESULT_FILE,
    AUTOMATION_PROGRESS_FILE: progressFile,
    AUTOMATION_BASE_URL: executionContext.baseUrl || process.env.TEST_BASE_URL || "http://localhost:4000",
    AUTOMATION_VIDEO: String(video),
    AUTOMATION_SCREENSHOT_ON_FAILURE: String(screenshotOnRunFailure),
    AUTOMATION_SCREENSHOT_EACH_TEST: String(screenshotEachTest),
    AUTOMATION_TEST_COMPLETION_PAUSE_MS: String(completionPauseMs),
    TEST_USERNAME: executionContext.credentials?.username || "",
    TEST_PASSWORD: executionContext.credentials?.password || "",
    // Security business rules: extra test users for "as <Role>:" steps (the spec finds the login form itself).
    TEST_ACTORS_JSON: JSON.stringify(executionContext.actorCredentials || executionContext.securityActors || {}),
    // Security header / cookie checks this environment skips (environment setting, requirement 3.5 exceptions).
    SECURITY_SKIP_CHECKS: (Array.isArray(executionContext.securitySkip) ? executionContext.securitySkip : []).join(","),
    // Accessibility checks of the environment ({on, level, skip}); empty = off (e.g. security test runs).
    A11Y_CONFIG_JSON: executionContext.a11y?.on ? JSON.stringify(executionContext.a11y) : "",
    // API token of a security test user (Authorization: Bearer); empty for normal runs.
    TEST_API_TOKEN: executionContext.apiToken || "",
    LOGIN_PATH: executionContext.loginPath || "/",
    LOGIN_USERNAME_SELECTOR: executionContext.loginSelectors?.username || "",
    LOGIN_PASSWORD_SELECTOR: executionContext.loginSelectors?.password || "",
    LOGIN_SUBMIT_SELECTOR: executionContext.loginSelectors?.submit || "",
    REST_AUTH_TYPE: String(apiAuth.type || 'NONE').toUpperCase(),
    REST_AUTH_USERNAME: apiAuth.username || '',
    REST_AUTH_SECRET: apiAuth.secret || '',
    REST_AUTH_HEADER: apiAuth.headerName || '',
    DEMO_STEP_DELAY_MS: String(demoStepDelayMs),
  };

  let child = null;
  let closed = false;
  let exitCode = null;
  let lastProgressCount = -1;
  try {
    child = spawn(process.execPath, args, {
      cwd: AUTOMATION_DIR,
      env,
      windowsHide: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    if (control) control.childPid = child.pid;
    child.stdout.on("data", (chunk) => process.stdout.write(chunk));
    child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    child.on("close", (code) => { closed = true; exitCode = code; });

    const overallTimeoutMs = Math.max(30000, Math.min(numberEnv(timeoutMs, numberEnv(process.env.AUTOMATION_ENGINE_TIMEOUT_MS, 120000)), 600000)); // a longer limit for an accessibility scan
    const exitGraceMs = Math.max(1000, Math.min(numberEnv(process.env.AUTOMATION_ENGINE_EXIT_GRACE_MS, 5000), 30000));
    const startedAt = Date.now();
    let reporterResult = null;

    while (Date.now() - startedAt < overallTimeoutMs) {
      if (control?.cancelRequested) {
        await killProcessTree(child.pid);
        throw cancellationError(control);
      }
      if (progressFile && fs.existsSync(progressFile)) {
        try {
          const rawProgress = JSON.parse(fs.readFileSync(progressFile, "utf8"));
          const progress = normalizeLiveProgress(rawProgress, browser, expectedTotal);
          if (progress.completed !== lastProgressCount) {
            lastProgressCount = progress.completed;
            if (typeof onProgress === "function") onProgress(progress);
          }
        } catch {}
      }
      if (fs.existsSync(RESULT_FILE)) {
        try { reporterResult = JSON.parse(fs.readFileSync(RESULT_FILE, "utf8")); break; } catch {}
      }
      if (closed) break;
      await delay(150);
    }

    if (control?.cancelRequested) {
      await killProcessTree(child.pid);
      throw cancellationError(control);
    }

    if (!reporterResult) {
      await killProcessTree(child.pid);
      throw new Error(closed
        ? `Automation engine exited before producing test results (exit code ${exitCode}).`
        : `Automation engine did not produce test results within ${Math.round(overallTimeoutMs / 1000)}s.`);
    }

    console.log(`[single-spec-runner] Test results captured before teardown: ${reporterResult.passed} passed, ${reporterResult.failed} failed.`);
    const graceStartedAt = Date.now();
    while (!closed && Date.now() - graceStartedAt < exitGraceMs) {
      if (control?.cancelRequested) {
        await killProcessTree(child.pid);
        throw cancellationError(control);
      }
      await delay(200);
    }

    let forcedTeardown = false;
    if (!closed) {
      forcedTeardown = true;
      console.warn(`[single-spec-runner] Browser teardown exceeded ${exitGraceMs}ms; closing the automation process tree so analytics can continue.`);
      await killProcessTree(child.pid);
      await delay(750);
    } else {
      console.log(`[single-spec-runner] Automation process exited cleanly with code ${exitCode}.`);
    }

    return { reporterResult, forcedTeardown };
  } finally {
    if (control) control.childPid = null;
    if (child && !closed) await killProcessTree(child.pid);
    await cleanupAutomationBrowsers({ runId, reason: `post-run ${runId}`, log: true });
  }
}

async function executeSingleGeneratedSpec(generated, executionContext = {}, options = {}) {
  let prepared = null;
  const runId = `run-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const progressFile = path.join(PROGRESS_DIR, `${runId}.json`);
  const control = {
    runId,
    childPid: null,
    cancelRequested: false,
    cancelReason: null,
    startedAt: new Date().toISOString(),
  };
  let lease = null;
  try {
    lease = browserLease.acquire('NORMAL', runId);
    activeExecutions.set(runId, control);
    prepared = prepareSpec(generated);
    const headed = options.headed == null ? boolEnv(process.env.AUTOMATION_HEADED, true) : Boolean(options.headed);
    const browser = options.browser || process.env.AUTOMATION_BROWSER || "chrome";
    const demoStepDelayMs = Math.max(0, Math.min(numberEnv(options.demoStepDelayMs, numberEnv(process.env.AUTOMATION_STEP_DELAY_MS, 0)), 3000));
    const video = options.video == null ? boolEnv(process.env.AUTOMATION_VIDEO, true) : Boolean(options.video);
    const screenshotOnRunFailure = options.screenshotOnRunFailure == null ? boolEnv(process.env.AUTOMATION_SCREENSHOT_ON_FAILURE, true) : Boolean(options.screenshotOnRunFailure);
    const screenshotEachTest = options.screenshotEachTest == null ? boolEnv(process.env.AUTOMATION_SCREENSHOT_EACH_TEST, true) : Boolean(options.screenshotEachTest);
    const completionPauseMs = Math.max(0, Math.min(numberEnv(options.completionPauseMs, numberEnv(process.env.AUTOMATION_TEST_COMPLETION_PAUSE_MS, 5000)), 30000));
    const expectedTotal = Array.isArray(options.approvedIds) ? options.approvedIds.length : 0;

    removeOldArtifacts(progressFile);
    fs.mkdirSync(PROGRESS_DIR, { recursive: true });
    console.log(`[single-spec-runner] Running one spec containing all approved cases in ${browser} (${headed ? "headed" : "headless"})` + (demoStepDelayMs ? ` with ${demoStepDelayMs}ms demo step delay` : ""));
    console.log(`[single-spec-runner] Run ownership id: ${runId}`);
    console.log(`[single-spec-runner] Spec: ${prepared.automationRelativeSpecPath}`);
    console.log("[single-spec-runner] Results are captured incrementally after each test while the same browser session continues.");

    if (typeof options.onStart === "function") options.onStart({ runId, browser, total: expectedTotal });
    const run = await runAutomationCli({
      prepared,
      executionContext,
      browser,
      headed,
      demoStepDelayMs,
      video,
      screenshotOnRunFailure,
      screenshotEachTest,
      completionPauseMs,
      runId,
      progressFile,
      expectedTotal,
      onProgress: options.onProgress,
      control,
      timeoutMs: options.timeoutMs,
    });
    const summarized = summarizeReporterResult(run.reporterResult, browser, run.forcedTeardown);
    // The passive security checks really ran for these tests (not switched off / skipped / security testing paused):
    // the Security tab uses it to mark a warning Fixed only when a later checked run no longer shows it.
    const passiveChecked = process.env.CYPRESS_CHECK_SENSITIVE_REQUESTS !== "false" && !(Array.isArray(executionContext?.securitySkip) && executionContext.securitySkip.includes("ALL"));
    if (passiveChecked) for (const t of summarized.summary.tests || []) if (t.evidence) t.evidence.passiveChecked = true;
    if (typeof options.onProgress === "function") {
      options.onProgress({
        ...summarized.summary,
        completed: summarized.summary.tests.length,
        complete: true,
        updatedAt: new Date().toISOString(),
      });
    }
    return { ok: true, runId, specPath: prepared.specPath, summary: summarized.summary, artifacts: summarized.artifacts, error: null };
  } catch (err) {
    // A failed acquisition never owns a browser. Do not run cleanup against
    // another request's active Cypress process when the shared engine is busy.
    if (err?.code === 'AUTOMATION_ENGINE_BUSY') {
      return { ok: false, cancelled: false, busy: true, runId, specPath: null, summary: null, artifacts: null, error: err.message };
    }
    const cancelled = err?.code === "AUTOMATION_CANCELLED";
    if (cancelled) console.log(`[single-spec-runner] ${runId} cancelled by user request.`);
    else console.error("[single-spec-runner] Automation execution failed:", err);
    await cleanupAutomationBrowsers({ runId, reason: `${cancelled ? "cancelled" : "failed"} run ${runId}`, log: true });
    return { ok: false, cancelled, runId, specPath: prepared?.specPath || null, summary: null, artifacts: null, error: err.message || String(err) };
  } finally {
    if (activeExecutions.get(runId) === control) activeExecutions.delete(runId);
    browserLease.release(lease);
  }
}

module.exports = { executeSingleGeneratedSpec, cancelActiveExecution, getActiveExecution, hasActiveExecutions: () => activeExecutions.size > 0 };
