'use strict';
// Security scenarios as normal test cases (requirement 3.1 "extend the existing functional testing process" and 7 "security
// scenario selection, generated test cases, test execution, security evidence"). A test case with
//   securityScenario: { id, version, targets: ['/account', …] }
// is a real, executable security test: it is Automation Ready through the TestNexus security engine (not the Cypress
// compiler), and "Run Approved Tests" runs it with that engine and its safety controls (requirement section 6).
// Installed as the outermost readiness layer, after the other startup layers (testCaseScopeFilter.js).
const feasibility = require('./testCaseFeasibility');

let installed = false;
const isSecurityCase = (tc) => Boolean(tc && typeof tc === 'object' && tc.securityScenario && tc.securityScenario.id);

function securityReadiness(tc) {
  const sc = tc.securityScenario;
  const targets = Array.isArray(sc.targets) ? sc.targets.filter(Boolean) : [];
  const needsTargets = !['TLS-001', 'SESS-002', 'SESS-003', 'RULE'].includes(sc.baseCheck || sc.id);
  if (needsTargets && !targets.length) {
    return { status: feasibility.INVALID_TEST_CASE, automatable: false, reasonCode: 'SECURITY_SCENARIO_NO_TARGETS',
      reason: 'Security scenario ' + sc.id + ' needs at least one address to check (Test data → addresses).', reasons: [],
      resolutionType: feasibility.RESOLUTION_USER_INPUT_REQUIRED, evidence: [] };
  }
  if (/^AUTHZ-|^BIZ-|^AUTH-00[3-6]$|^(MASS-001|SESS-001|TOKEN-001|SESS-002|SESS-003)$/.test(String(sc.baseCheck || sc.id)) && !String(sc.role || '').trim()) {
    return { status: feasibility.INVALID_TEST_CASE, automatable: false, reasonCode: 'SECURITY_SCENARIO_NO_ROLE',
      reason: 'Access-control scenario ' + sc.id + ' needs the role to log in as (Security story → Log in as).', reasons: [],
      resolutionType: feasibility.RESOLUTION_USER_INPUT_REQUIRED, evidence: [] };
  }
  return { status: feasibility.READY, automatable: true, reasonCode: 'SECURITY_SCENARIO',
    reason: 'Security scenario ' + sc.id + ' v' + (sc.version || 1) + ' runs through the TestNexus security engine, only on an environment set to Active with recorded permission. Automation Ready means executable; it does not predict the result.',
    reasons: [], resolutionType: feasibility.RESOLUTION_NONE, evidence: [(targets.length ? targets.length + ' address(es) to check' : 'Checks the environment address')],
    securityScenario: { id: sc.id, version: sc.version || 1 } };
}

function install() {
  if (installed) return;
  installed = true;
  const previous = feasibility.assessTestCases;
  feasibility.assessTestCases = function securityScenarioAssess(testCases = [], context = {}) {
    const list = Array.isArray(testCases) ? testCases : [];
    if (!list.some(isSecurityCase)) return previous(testCases, context);
    // Security cases are judged here; every other case goes through the normal layers, in the same order.
    const others = previous(list.filter((tc) => !isSecurityCase(tc)), context);
    let i = 0;
    return list.map((tc) => (isSecurityCase(tc) ? { ...tc, automationReadiness: securityReadiness(tc) } : others[i++]));
  };
  const previousClassify = feasibility.classifyTestCase;
  feasibility.classifyTestCase = function securityScenarioClassify(testCase, context = {}) {
    return isSecurityCase(testCase) ? securityReadiness(testCase) : previousClassify(testCase, context);
  };
}

module.exports = { install, isSecurityCase, securityReadiness };
