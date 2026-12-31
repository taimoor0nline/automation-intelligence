'use strict';
// Code Intelligence classification (requirements 2.3 and 2.7):
//   owaspOf(finding)   → OWASP Top 10 (2021) category, from the CWE (and the finding type when there is no CWE).
//   confidenceOf(...)  → HIGH / MEDIUM / LOW: how sure the scanner is.
// Only well-known CWE → OWASP links are listed. A finding without a known link gets no OWASP category
// (shown as "—"): TestNexus does not guess.

const OWASP = {
  A01: 'A01:2021 Broken Access Control',
  A02: 'A02:2021 Cryptographic Failures',
  A03: 'A03:2021 Injection',
  A04: 'A04:2021 Insecure Design',
  A05: 'A05:2021 Security Misconfiguration',
  A06: 'A06:2021 Vulnerable and Outdated Components',
  A07: 'A07:2021 Identification and Authentication Failures',
  A08: 'A08:2021 Software and Data Integrity Failures',
  A09: 'A09:2021 Security Logging and Monitoring Failures',
  A10: 'A10:2021 Server-Side Request Forgery',
};

// CWE number → OWASP Top 10 2021 (from the OWASP Top 10 2021 CWE lists).
const CWE_TO_OWASP = {
  // A01 Broken Access Control
  22: 'A01', 23: 'A01', 35: 'A01', 59: 'A01', 200: 'A01', 201: 'A01', 219: 'A01', 264: 'A01', 275: 'A01', 276: 'A01', 284: 'A01', 285: 'A01',
  352: 'A01', 359: 'A01', 377: 'A01', 402: 'A01', 425: 'A01', 441: 'A01', 497: 'A01', 538: 'A01', 540: 'A01', 548: 'A01', 552: 'A01',
  566: 'A01', 601: 'A01', 639: 'A01', 651: 'A01', 668: 'A01', 706: 'A01', 862: 'A01', 863: 'A01', 913: 'A01', 922: 'A01', 1275: 'A01',
  // A02 Cryptographic Failures
  261: 'A02', 296: 'A02', 310: 'A02', 319: 'A02', 321: 'A02', 322: 'A02', 323: 'A02', 324: 'A02', 325: 'A02', 326: 'A02', 327: 'A02',
  328: 'A02', 329: 'A02', 330: 'A02', 331: 'A02', 335: 'A02', 336: 'A02', 337: 'A02', 338: 'A02', 340: 'A02', 347: 'A02', 523: 'A02',
  720: 'A02', 757: 'A02', 759: 'A02', 760: 'A02', 780: 'A02', 818: 'A02', 916: 'A02',
  // A03 Injection
  20: 'A03', 74: 'A03', 75: 'A03', 77: 'A03', 78: 'A03', 79: 'A03', 80: 'A03', 83: 'A03', 87: 'A03', 88: 'A03', 89: 'A03', 90: 'A03',
  91: 'A03', 93: 'A03', 94: 'A03', 95: 'A03', 96: 'A03', 97: 'A03', 98: 'A03', 99: 'A03', 113: 'A03', 116: 'A03', 138: 'A03', 184: 'A03',
  470: 'A03', 471: 'A03', 564: 'A03', 610: 'A03', 643: 'A03', 644: 'A03', 652: 'A03', 917: 'A03', 1336: 'A03',
  // A04 Insecure Design
  73: 'A04', 183: 'A04', 209: 'A04', 213: 'A04', 235: 'A04', 256: 'A04', 257: 'A04', 266: 'A04', 269: 'A04', 280: 'A04', 311: 'A04',
  312: 'A04', 313: 'A04', 316: 'A04', 419: 'A04', 430: 'A04', 434: 'A04', 444: 'A04', 451: 'A04', 472: 'A04', 501: 'A04', 522: 'A04',
  525: 'A04', 539: 'A04', 579: 'A04', 598: 'A04', 602: 'A04', 642: 'A04', 646: 'A04', 650: 'A04', 653: 'A04', 656: 'A04', 657: 'A04',
  799: 'A04', 807: 'A04', 840: 'A04', 841: 'A04', 927: 'A04', 1021: 'A04', 1173: 'A04',
  // A05 Security Misconfiguration
  2: 'A05', 11: 'A05', 13: 'A05', 15: 'A05', 16: 'A05', 260: 'A05', 315: 'A05', 520: 'A05', 526: 'A05', 537: 'A05', 541: 'A05', 547: 'A05',
  611: 'A05', 614: 'A05', 756: 'A05', 776: 'A05', 942: 'A05', 1004: 'A05', 1032: 'A05', 1174: 'A05',
  // A06 Vulnerable and Outdated Components
  937: 'A06', 1035: 'A06', 1104: 'A06',
  // A07 Identification and Authentication Failures
  255: 'A07', 259: 'A07', 287: 'A07', 288: 'A07', 290: 'A07', 294: 'A07', 295: 'A07', 297: 'A07', 300: 'A07', 302: 'A07', 304: 'A07',
  306: 'A07', 307: 'A07', 346: 'A07', 384: 'A07', 521: 'A07', 613: 'A07', 620: 'A07', 640: 'A07', 798: 'A07', 940: 'A07', 1216: 'A07',
  // A08 Software and Data Integrity Failures
  345: 'A08', 353: 'A08', 426: 'A08', 494: 'A08', 502: 'A08', 565: 'A08', 784: 'A08', 829: 'A08', 830: 'A08', 915: 'A08',
  // A09 Security Logging and Monitoring Failures
  117: 'A09', 223: 'A09', 532: 'A09', 778: 'A09',
  // A10 Server-Side Request Forgery
  918: 'A10',
};

// First CWE number in a text like "CWE-89: Improper Neutralization…" or "CWE-79".
function cweNumber(cwe) {
  const m = String(cwe || '').match(/CWE[-\s]?(\d{1,5})/i);
  return m ? Number(m[1]) : null;
}

function owaspOf(f) {
  const n = cweNumber(f?.cwe);
  const code = (n && CWE_TO_OWASP[n]) || null;
  if (code) return OWASP[code];
  const cat = String(f?.category || '').toUpperCase();
  // Without a CWE the type itself is clear for these:
  if (cat === 'SCA') return OWASP.A06;                       // a known vulnerable library version
  if (cat === 'SECRETS') return OWASP.A07;                   // hard-coded credential (CWE-798)
  if (cat === 'IAC' || cat === 'CONTAINER') return OWASP.A05; // a configuration problem
  return null;
}

// Confidence from the scanner's own data.
function confidenceOf(scanner, raw) {
  const s = String(scanner || '');
  if (s === 'OpenGrep') {
    const c = String(raw?.extra?.metadata?.confidence || '').toUpperCase();
    return ['HIGH', 'MEDIUM', 'LOW'].includes(c) ? c : 'MEDIUM';
  }
  if (s === 'Gitleaks') return 'MEDIUM'; // suspected secret; never verified by logging in
  if (s === 'Trivy') return 'HIGH';      // exact package version / definite misconfiguration
  if (s === 'Lizard') return 'HIGH';     // measured: complexity, length, parameters, identical code
  return null;
}

// Security area of a finding (requirement 2.7 "Related functional security tests"): the same areas the website security test
// cases use (securityTaxonomy.js), so a code finding can show the project's website tests for the same kind of problem.
// Only clear CWE links are listed; anything else has no area (no related tests shown, never guessed).
const CWE_TO_AREA = {
  XSS: [79, 80, 83, 87, 116],
  SQL_COMMAND_INJECTION: [77, 78, 88, 89, 90, 91, 94, 95, 564, 917, 943],
  CSRF: [352],
  AUTHENTICATION: [255, 259, 287, 288, 290, 294, 306, 307, 521, 522, 620, 640, 798, 1216],
  ACCESS_CONTROL: [22, 23, 284, 285, 425, 639, 862, 863],
  SESSION_MANAGEMENT: [384, 613],
  COOKIES: [614, 1004, 1275],
  FILE_UPLOAD: [434],
  INPUT_VALIDATION: [20, 73, 611, 776, 918, 502],
  SENSITIVE_DATA_EXPOSURE: [200, 201, 312, 315, 359, 538, 598],
  ERROR_INFORMATION_LEAKAGE: [209, 210, 211],
  LOGGING_AUDIT: [117, 532, 778],
  TLS_TRANSPORT: [295, 297, 319, 326, 327, 328],
  CORS: [942],
  SECURITY_HEADERS: [693, 1021],
  RATE_LIMITING: [770, 799],
};
const AREA_OF_CWE = Object.fromEntries(Object.entries(CWE_TO_AREA).flatMap(([area, list]) => list.map((n) => [n, area])));
function securityAreaOf(f) {
  const cat = String(f?.category || '').toUpperCase();
  if (cat === 'QUALITY' || cat === 'ACCESSIBILITY') return null; // code quality and accessibility are not security problems
  const n = cweNumber(f?.cwe);
  if (n && AREA_OF_CWE[n]) return AREA_OF_CWE[n];
  if (cat === 'SCA' || (cat === 'CONTAINER' && f?.cve)) return 'DEPENDENCY_VULNERABILITY_SCAN';
  if (cat === 'SECRETS') return 'SENSITIVE_DATA_EXPOSURE';
  return null;
}

module.exports = { OWASP, CWE_TO_OWASP, cweNumber, owaspOf, confidenceOf, securityAreaOf };
