'use strict';
// CI-006 adapter registry + CI-009 normalization. Each adapter runs one scanner on the checked-out source
// ($HOME/tnscans/<runId>/src) and returns findings in one format:
//   {category, scanner, ruleId, title, severity, cwe, cve, filePath, line, packageName, installedVersion, fixedVersion, message, key}
// "key" is the stable part used for the fingerprint (no line numbers, so a moved line is not a new finding).
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const runner = require('./runner');

const TIMEOUT_MS = Math.max(60, Number(process.env.CI_SCAN_TIMEOUT_SECONDS || 900)) * 1000;
const RULES_DIR = process.env.CI_OPENGREP_RULES || '$HOME/tn-rules';
const SEVERITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
const clean = (v, max = 2000) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const rel = (p) => String(p || '').replace(/^\.\//, '').replace(/^\/+/, '');

// Source file extension → OpenGrep rule folder (only folders for languages found in the repository are used).
const RULE_FOLDERS = { php: 'php', js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'typescript',
  py: 'python', java: 'java', kt: 'kotlin', cs: 'csharp', go: 'go', rb: 'ruby', rs: 'rust', swift: 'swift', scala: 'scala', c: 'c', h: 'c',
};
// TestNexus's own rules (server/services/codeIntelligence/rules) for files the installed rules cannot read:
// SQL scripts, Vue single-file components and C++ (the C rules only read .c / .h).
const EXTRA_RULES = { sql: 'sql.yml', vue: 'vue.yml', cpp: 'cpp.yml', cc: 'cpp.yml', cxx: 'cpp.yml', hpp: 'cpp.yml', hh: 'cpp.yml', hxx: 'cpp.yml' };
const EXTRA_LABEL = { 'sql.yml': 'SQL', 'vue.yml': 'Vue', 'cpp.yml': 'C++', 'headers.yml': 'passwords and keys in request headers / web addresses', 'gitlab-ci.yml': 'GitLab CI file', 'authz.yml': 'access checks (admin routes, user-sent roles, login tokens, CSRF)' };
const EXTRA_DIR = path.join(__dirname, 'rules');
// Source-code file types: used to report languages that have no SAST rules at all (not config, docs or images).
const CODE_EXTENSIONS = new Set(['php', 'js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'java', 'kt', 'cs', 'go', 'rb', 'rs', 'swift', 'scala', 'c', 'h',
  'cpp', 'cc', 'cxx', 'hpp', 'hh', 'hxx', 'vue', 'sql', 'dart', 'lua', 'pl', 'r', 'm', 'ex', 'exs', 'erl', 'clj', 'groovy', 'vb', 'fs', 'svelte']);
const { confidenceOf } = require('./classification');
// Every secret finding is a hard-coded credential / key / token.
const SECRET_CWE = 'CWE-798: Use of Hard-coded Credentials';
// Requirement: a password / key / token written in today's code is Critical (the build fails) and the fix is a secret store such as
// Azure Key Vault; no password found = nothing reported here. Only in old git history stays High: a new commit cannot remove it.
const SECRET_FIX = ' Fix: move it out of the code to a secret store such as Azure Key Vault (or GitHub Secrets / AWS Secrets Manager), read it from there when the app runs, and change (rotate) it.';
const HARDCODED_CREDENTIAL_CWE = /CWE-(798|259|321)\b/i; // hard-coded credentials / password / crypto key
// CI/CD files → their rule folder (requirement 2.3 "Insecure CI/CD configuration"). Only GitHub Actions: the installed
// GitLab folder has correctness rules only, so GitLab CI files use TestNexus's own basic rules (rules/gitlab-ci.yml).
const CI_RULES = { 'yaml/github-actions': 'GitHub Actions workflows' };
const label = (f) => CI_RULES[f] || f;
// Languages that TestNexus's quality rules (rules/quality.yml) read.
const QUALITY_RULE_LANGS = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'py', 'java']);
// Languages that the header rules (rules/headers.yml: passwords / keys in request headers and web addresses) read.
const HEADER_RULE_LANGS = new Set(['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'vue', 'py', 'java', 'kt', 'php', 'cs', 'go', 'rb']);
// Languages that the access-check rules (rules/authz.yml: missing / weak authorization and login-token checks) read.
const AUTHZ_RULE_LANGS = new Set(['js', 'mjs', 'cjs', 'ts', 'py', 'php', 'java', 'kt', 'cs', 'go']);

async function version(dir, cmd) {
  const r = await runner.runScript(dir, 'version-' + cmd.split(' ')[0], cmd + ' 2>/dev/null | head -1', 60000);
  return clean(r.stdout, 60).replace(/^Version:\s*/i, '') || null;
}
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
function failure(r, name) { return r.timedOut ? name + ' took longer than the scan time limit.' : name + ' failed: ' + clean(r.stderr || r.stdout, 300); }

// CI-005 (basic): which languages are in the repository, by file extension (dependency folders skipped).
async function detectLanguages(runId, dir) {
  const r = await runner.runScript(dir, 'detect', 'cd "$HOME/tnscans/' + runId + '/src" && find . -type f -not -path "*/node_modules/*" -not -path "*/vendor/*" -not -path "*/.git/*" | sed -n "s/.*\\.\\([A-Za-z0-9]*\\)$/\\1/p" | tr "A-Z" "a-z" | sort | uniq -c | sort -rn | head -40', 120000);
  const counts = {};
  for (const line of r.stdout.split('\n')) { const m = line.trim().match(/^(\d+)\s+(\S+)$/); if (m) counts[m[2]] = Number(m[1]); }
  return counts;
}

// OpenGrep with the rule folders of the languages found. part: 'SECURITY' (the SAST check) or 'QUALITY' (Code quality).
async function runRules(runId, dir, ctx, part) {
  const wanted = [...new Set(Object.keys(ctx.languages).map((e) => RULE_FOLDERS[e]).filter(Boolean))];
  const ciFiles = await runner.runScript(dir, 'ci-files', 'cd "$HOME/tnscans/' + runId + '/src" && { ls .github/workflows 2>/dev/null | grep -qiE "\\.ya?ml$" && echo github; [ -f .gitlab-ci.yml ] && echo gitlab; }; true', 60000);
  if (part === 'SECURITY' && /github/.test(ciFiles.stdout)) wanted.push('yaml/github-actions');
  const gitlabCi = part === 'SECURITY' && /gitlab/.test(ciFiles.stdout);
  // Only rule folders that are really installed are used; the others are reported as "not covered"
  // (requirement: do not claim coverage where rules are missing).
  const have = wanted.length ? await runner.runScript(dir, 'rule-folders', wanted.map((f) => '[ -d "' + RULES_DIR + '/' + f + '" ] && echo ' + f).join('\n') + '\ntrue', 60000) : { stdout: '' };
  const installed = new Set(have.stdout.split(/\s+/).filter(Boolean));
  const folders = wanted.filter((f) => installed.has(f));
  const noRules = wanted.filter((f) => !installed.has(f));
  const extras = (part === 'QUALITY'
    ? (Object.keys(ctx.languages).some((e) => QUALITY_RULE_LANGS.has(e)) ? ['quality.yml'] : [])
    : [...new Set([...Object.keys(ctx.languages).map((e) => EXTRA_RULES[e]),
      Object.keys(ctx.languages).some((e) => HEADER_RULE_LANGS.has(e)) ? 'headers.yml' : null, gitlabCi ? 'gitlab-ci.yml' : null, Object.keys(ctx.languages).some((e) => AUTHZ_RULE_LANGS.has(e)) ? 'authz.yml' : null].filter(Boolean))]).filter((f) => fs.existsSync(path.join(EXTRA_DIR, f)));
  const unknown = Object.keys(ctx.languages).filter((e) => CODE_EXTENSIONS.has(e) && !RULE_FOLDERS[e] && !EXTRA_RULES[e]);
  const notCovered = [...noRules.map((f) => label(f) + ' (no rules installed)'), ...unknown.map((e) => '.' + e + ' files (no rules for this language)')];
  if (!folders.length && !extras.length) return { skipped: 'No ' + (part === 'QUALITY' ? 'code quality' : 'SAST') + ' rules for the languages in this repository' + (notCovered.length ? ': ' + notCovered.join(', ') : '') + '.' };
  const out = path.join(dir, part === 'QUALITY' ? 'opengrep-quality.json' : 'opengrep.json');
  const cfg = [...folders.map((f) => '--config "' + RULES_DIR + '/' + f + '"'), ...extras.map((f) => '--config ' + runner.q(runner.hostPath(path.join(EXTRA_DIR, f))))].join(' ');
  const r = await runner.runScript(dir, part === 'QUALITY' ? 'opengrep-quality' : 'opengrep', 'cd "$HOME/tnscans/' + runId + '/src" && opengrep scan --quiet --json --output ' + runner.q(runner.hostPath(out)) + ' ' + cfg + ' --exclude node_modules --exclude vendor .', TIMEOUT_MS);
  const d = readJson(out);
  if (!d) throw new Error(failure(r, 'OpenGrep'));
  const sev = { ERROR: 'HIGH', WARNING: 'MEDIUM', INFO: 'LOW' };
  // Security rules → SAST; correctness / best practice / maintainability / performance rules → Code quality
  // (requirement 2.6: quality findings are kept apart from security vulnerabilities). A rule without a category counts as security.
  const isSecurity = (x) => { const c = String(x.extra?.metadata?.category || 'security').toLowerCase(); return c === 'security'; };
  return { findings: (d.results || []).filter((x) => isSecurity(x) === (part === 'SECURITY')).map((x) => {
    const meta = x.extra?.metadata || {};
    const cwe = Array.isArray(meta.cwe) ? meta.cwe[0] : meta.cwe;
    const rule = String(x.check_id || '').split('.').pop();
    const credential = part === 'SECURITY' && HARDCODED_CREDENTIAL_CWE.test(String(cwe || ''));
    return { category: part === 'QUALITY' ? 'QUALITY' : 'SAST', scanner: 'OpenGrep', ruleId: rule, title: clean(rule.replace(/[-_]/g, ' '), 200), severity: credential ? 'CRITICAL' : (sev[x.extra?.severity] || 'MEDIUM'),
      cwe: cwe ? clean(cwe, 120) : null, filePath: rel(x.path), line: x.start?.line || null, message: clean(x.extra?.message, 1000) + (credential ? SECRET_FIX : ''),
      confidence: confidenceOf('OpenGrep', x),
      key: [rule, rel(x.path), clean(x.extra?.lines, 300)].join('|') };
  }), note: [folders.length ? 'Rules: ' + folders.map(label).join(', ') : '', extras.length ? (part === 'QUALITY' ? 'Error handling and resource leaks: basic TestNexus rules (limited)' : 'Limited coverage (basic TestNexus rules only, not a full rule set): ' + extras.map((f) => EXTRA_LABEL[f]).join(', ')) : ''].filter(Boolean).join(' · ') + (notCovered.length ? ' · Not covered: ' + notCovered.join(', ') : '') };
}

// Accessibility in code (requirement: "Accessibility in code scan as well"): TestNexus's own WCAG rules (rules/a11y.yml) on
// HTML, React (JSX/TSX), Vue, Svelte, Angular (incl. inline templates in .ts), PHP / Laravel, .NET (Razor) pages and
// CSS. Only problems that can be seen in the code itself (missing alt text, names, labels, mouse-only clicks, wrong
// ARIA, page language, removed focus outline); colour contrast and similar need the running page and stay with the
// website Accessibility check. The WCAG criterion + level (A / AA) is kept in the cwe field.
const A11Y_LANGS = new Set(['html', 'htm', 'jsx', 'tsx', 'js', 'ts', 'vue', 'svelte', 'php', 'cshtml', 'razor', 'css', 'scss', 'sass', 'less']);
// A fixed attribute value of the matched tag (e.g. the id of a field, the for of a label).
function a11yTagValue(x, attr) {
  const lines = String(x.extra?.lines || '');
  const tag = lines.slice(Math.max(0, (x.start?.col || 1) - 1)).match(/^<[a-z]+\b(?:[=?-]>|[^>])*>/);
  const m = tag && tag[0].match(new RegExp('(?<![\\w:.[-])(?:' + attr + ')\\s*=\\s*["\']([A-Za-z_][\\w:.-]*)["\']'));
  return m ? m[1] : null;
}
// Values of one attribute in each of the given files ("file\0value"), read on the scanner host.
async function a11yFileValues(runId, dir, files, attr, name) {
  const pattern = '(^|[^[:alnum:]_.:-])(' + attr + ')[[:space:]]*=[[:space:]]*[{]?[[:space:]]*["\'][^"\']+';
  const g = await runner.runScript(dir, name, 'cd "$HOME/tnscans/' + runId + '/src" && grep -HoE ' + runner.q(pattern) + ' -- ' + files.map((f) => runner.q(f)).join(' ') + '; true', 120000);
  const values = new Set();
  for (const line of String(g.stdout || '').split(/\r?\n/)) {
    // "file:for="id" — the file is one of those asked for (a file name may itself contain ":").
    const file = files.filter((f) => line.startsWith(f + ':')).sort((a, b) => b.length - a.length)[0];
    const m = file && line.slice(file.length + 1).match(/["']([^"']+)$/);
    if (m) values.add(file + '\0' + m[1].trim());
  }
  return values;
}
// Checks a rule cannot do alone, because they need the rest of the file (read here while the code is still there):
//   • check_label_for: a field with a fixed id counts as labelled when a <label for="that id"> (htmlFor in React)
//     is in the same file;
//   • check_for_target: a <label for="x"> is fine when an element in the same file has id="x".
async function a11yFileChecks(runId, dir, results) {
  const filesOf = (flag) => [...new Set(results.filter((x) => x.extra?.metadata?.[flag]).map((x) => String(x.path)))].slice(0, 500);
  const labelFiles = filesOf('check_label_for'), idFiles = filesOf('check_for_target');
  const labels = labelFiles.length ? await a11yFileValues(runId, dir, labelFiles, 'htmlFor|for', 'a11y-labels') : new Set();
  const ids = idFiles.length ? await a11yFileValues(runId, dir, idFiles, 'id', 'a11y-ids') : new Set();
  return results.filter((x) => {
    const meta = x.extra?.metadata || {};
    if (meta.check_label_for) { const id = a11yTagValue(x, 'id'); return !id || !labels.has(String(x.path) + '\0' + id); }
    if (meta.check_for_target) { const target = a11yTagValue(x, 'htmlFor|for'); return !target || !ids.has(String(x.path) + '\0' + target); }
    return true;
  });
}
async function runA11y(runId, dir, ctx) {
  const found = Object.keys(ctx.languages).filter((e) => A11Y_LANGS.has(e));
  const ruleFile = path.join(EXTRA_DIR, 'a11y.yml');
  if (!found.length) return { skipped: 'No website files (HTML, CSS, React, Vue, Svelte, Angular, PHP, .NET Razor) in this repository.' };
  if (!fs.existsSync(ruleFile)) return { skipped: 'Accessibility rules are not installed.' };
  const out = path.join(dir, 'opengrep-a11y.json');
  const r = await runner.runScript(dir, 'opengrep-a11y', 'cd "$HOME/tnscans/' + runId + '/src" && opengrep scan --quiet --json --output ' + runner.q(runner.hostPath(out))
    + ' --config ' + runner.q(runner.hostPath(ruleFile)) + ' --exclude node_modules --exclude vendor --exclude dist --exclude build --exclude "*.min.js" .', TIMEOUT_MS);
  const d = readJson(out);
  if (!d) throw new Error(failure(r, 'OpenGrep'));
  const sev = { ERROR: 'HIGH', WARNING: 'MEDIUM', INFO: 'LOW' };
  const results = await a11yFileChecks(runId, dir,(d.results || []).filter((x) => String(x.extra?.metadata?.category || '').toLowerCase() === 'accessibility'));
  const own = results.map((x) => {
    const meta = x.extra?.metadata || {};
    // same_as: shown as that rule (one problem type for the user, found two ways).
    const rule = String(meta.same_as || String(x.check_id || '').split('.').pop());
    return { category: 'ACCESSIBILITY', scanner: 'OpenGrep', ruleId: rule, title: a11yTitle(rule), severity: sev[x.extra?.severity] || 'MEDIUM',
      cwe: meta.wcag ? clean('WCAG ' + meta.wcag + (meta.level ? ' (Level ' + meta.level + ')' : ''), 120) : null,
      filePath: rel(x.path), line: x.start?.line || null, message: clean(x.extra?.message, 1000),
      confidence: confidenceOf('OpenGrep', x),
      key: [rule, rel(x.path), clean(x.extra?.lines, 300)].join('|') };
  });
  // The official checkers of React / Vue / Angular, when installed on the scanning server. The same problem found by
  // both (same type, file and line) is kept once; each finds problems the other misses, so both are used.
  const fw = await runFrameworkA11y(runId, dir, ctx.languages).catch((e) => ({ findings: [], note: 'Official checkers could not run: ' + clean(e.message, 200) }));
  // A whole-page problem (no language, no title) is one per file, whichever line each checker points at.
  const PAGE_TYPES = new Set(['a11y-html-missing-lang', 'a11y-page-missing-title']);
  const dupKey = (f) => [f.ruleId, f.filePath, PAGE_TYPES.has(f.ruleId) ? 'page' : f.line].join('|');
  const seen = new Set(own.map(dupKey));
  const extra = fw.findings.filter((f) => { const k = dupKey(f); if (seen.has(k)) return false; seen.add(k); return true; });
  return { findings: [...own, ...extra],
    note: 'WCAG A / AA problems visible in the code: TestNexus rules on ' + found.map((e) => '.' + e).join(', ') + ' files' + (fw.note ? ' · ' + fw.note : '') + '. Colour contrast and other visual checks: website Accessibility tab.' };
}

// "a11y-img-missing-alt" → "img missing alt" (the problem's title in the findings list).
const a11yTitle = (rule) => clean(String(rule).replace(/^a11y-/, '').replace(/[-_]/g, ' '), 200);

// Official accessibility checkers, installed on the scanning server by tools/a11y-eslint/install.sh:
//  • React / Vue / Angular: ESLint + jsx-a11y / vuejs-accessibility / angular-eslint. TestNexus's own ESLint setting is
//    used (never the repository's), inline "eslint-disable" comments are ignored, only WCAG A / AA rules are on.
//  • HTML (.html / .htm, not in Angular projects, whose templates the Angular checker reads): axe-core, the same engine
//    and version as the website Accessibility tab, on each file (tools/a11y-eslint/axeHtml.cjs; page scripts never run).
// Like CI_OPENGREP_RULES: "$HOME/…" is allowed (expanded on the scanner host), so only " ` \ are removed.
const A11Y_TOOLS_DIR = () => '"' + String(process.env.CI_A11Y_TOOLS || '$HOME/tn-tools/a11y-eslint').replace(/["`\\]/g, '') + '"';
const A11Y_ESLINT_CONFIG = path.join(__dirname, 'tools', 'a11y-eslint', 'eslint.config.mjs');
const A11Y_AXE_SCRIPT = path.join(__dirname, 'tools', 'a11y-eslint', 'axeHtml.cjs');
const FRAMEWORK_LANGS = new Set(['jsx', 'tsx', 'js', 'mjs', 'cjs', 'ts', 'vue', 'html', 'htm']);
async function runFrameworkA11y(runId, dir, languages) {
  if (!Object.keys(languages).some((e) => FRAMEWORK_LANGS.has(e))) return { findings: [] };
  const out = path.join(dir, 'eslint-a11y.json');
  const axeOut = path.join(dir, 'axe-a11y.json');
  const html = languages.html || languages.htm ? 1 : 0;
  const code = ['jsx', 'tsx', 'js', 'mjs', 'cjs', 'ts', 'mts', 'cts', 'vue'].some((e) => languages[e]) ? 1 : 0;
  const src = '"$HOME/tnscans/' + runId + '/src"';
  // Angular project = an angular.json (or @angular/core in a package.json) near the top of the repository.
  const r = await runner.runScript(dir, 'eslint-a11y', [
    'export PATH="$HOME/.local/bin:$PATH"', 'T=' + A11Y_TOOLS_DIR(),
    'if ! command -v node >/dev/null; then echo TN_NOT_INSTALLED; exit 0; fi',
    'cd ' + src,
    'NG=0; if [ -n "$(find . -maxdepth 3 -name angular.json -not -path "*/node_modules/*" | head -1)" ] || grep -qs \'"@angular/core"\' package.json; then NG=1; fi',
    'echo "TN_ANGULAR=$NG"',
    // React project = .jsx / .tsx files, "react" in a package.json, or files that import React (plain JavaScript is not React).
    'RX=0; if [ -n "$(find . -maxdepth 6 \\( -name "*.jsx" -o -name "*.tsx" \\) -not -path "*/node_modules/*" | head -1)" ] || grep -qs \'"react"\' package.json */package.json || grep -rqsP --include="*.js" --include="*.mjs" --include="*.cjs" --exclude-dir=node_modules "from [\\x27\\x22]react[\\x27\\x22]|require\\([\\x27\\x22]react[\\x27\\x22]\\)" .; then RX=1; fi',
    'echo "TN_REACT=$RX"',
    // ESLint only when there is React / Vue / Angular code (a repository of only HTML files has nothing for it).
    'if [ ' + code + ' = 0 ] && [ "$NG" = 0 ]; then echo TN_ESLINT_NO_FILES',
    'elif [ -f "$T/node_modules/eslint/bin/eslint.js" ]; then',
    '  CI_A11Y_TOOLS="$T" TN_A11Y_ANGULAR=$NG node --max-old-space-size=2048 "$T/node_modules/eslint/bin/eslint.js" -c ' + runner.q(runner.hostPath(A11Y_ESLINT_CONFIG))
      + ' --no-inline-config --no-warn-ignored --no-error-on-unmatched-pattern -f json -o ' + runner.q(runner.hostPath(out)) + ' .',
    '  echo "TN_EXIT=$?"',
    'else echo TN_ESLINT_NOT_INSTALLED; fi',
    'if [ ' + html + ' = 1 ] && [ "$NG" = 0 ]; then',
    '  CI_A11Y_TOOLS="$T" node --max-old-space-size=2048 ' + runner.q(runner.hostPath(A11Y_AXE_SCRIPT)) + ' . ' + runner.q(runner.hostPath(axeOut)),
    'fi',
  ].join('\n'), TIMEOUT_MS);
  if (/TN_NOT_INSTALLED/.test(r.stdout)) return { findings: [], note: 'Official React / Vue / Angular / HTML checkers are not installed on the scanning server (TestNexus rules only)' };
  const { typeOf, axeTypeOf } = require('./tools/a11y-eslint/rulesMap');
  const findings = [], notes = [];

  // React / Vue / Angular (ESLint). ESLint exit 2 = it could not run (setting or crash), not "problems found".
  const d = readJson(out);
  if (/TN_ESLINT_NO_FILES/.test(r.stdout)) { /* no React / Vue / Angular code */ }
  else if (/TN_ESLINT_NOT_INSTALLED/.test(r.stdout)) notes.push('React / Vue / Angular checkers are not installed on the scanning server');
  else if (!Array.isArray(d)) notes.push('React / Vue / Angular checkers could not run: ' + clean(/TN_EXIT=2/.test(r.stdout) ? (r.stderr || r.stdout) : 'no result', 200));
  else {
    const angular = /TN_ANGULAR=1/.test(r.stdout);
    const used = new Set();
    let checked = 0, unreadable = 0;
    for (const file of d) {
      const filePath = rel(String(file.filePath || '').replace(/^.*?\/tnscans\/[^/]+\/src\//, ''));
      if ((file.messages || []).some((m) => m.fatal)) { unreadable++; continue; }
      checked++;
      const lines = typeof file.source === 'string' ? file.source.split('\n') : null;
      for (const m of file.messages || []) {
        const t = typeOf(m.ruleId, m.message);
        if (!t) continue;
        used.add(t.framework);
        const code = lines && m.line ? lines[m.line - 1] : '';
        findings.push({ category: 'ACCESSIBILITY', scanner: 'ESLint', ruleId: t.type, title: a11yTitle(t.type), severity: t.severity,
          cwe: clean('WCAG ' + t.wcag + ' (Level ' + t.level + ')', 120), filePath, line: m.line || null, message: clean(t.message, 1000), confidence: 'HIGH',
          key: [t.type, filePath, clean(code, 300) || 'line ' + m.line].join('|') });
      }
    }
    // Name only the checkers that had files to read (React: .jsx/.tsx/.js of a React project, Vue: .vue, Angular: templates).
    const exts = new Set(d.filter((f) => !(f.messages || []).some((m) => m.fatal)).map((f) => String(f.filePath || '').split('.').pop().toLowerCase()));
    const react = /TN_REACT=1/.test(r.stdout) || used.has('React');
    const kinds = [react && ['jsx', 'tsx', 'js', 'mjs', 'cjs'].some((e) => exts.has(e)) ? 'React' : null, exts.has('vue') ? 'Vue' : null, angular && (exts.has('html') || used.has('Angular')) ? 'Angular' : null].filter(Boolean);
    if (kinds.length) notes.push('Official ' + kinds.join(' / ') + ' accessibility checkers: ' + checked + ' file' + (checked === 1 ? '' : 's') + ' checked'
      + (unreadable ? ', ' + unreadable + ' could not be read (TestNexus rules still checked them)' : ''));
  }

  // HTML (axe-core).
  if (/TN_AXE_NOT_INSTALLED/.test(r.stdout)) notes.push('HTML checker is not installed on the scanning server');
  else if (/TN_AXE_DONE/.test(r.stdout)) {
    const a = readJson(axeOut);
    if (!a || !Array.isArray(a.findings)) notes.push('HTML checker could not run');
    else {
      for (const x of a.findings) {
        const t = axeTypeOf(x.rule, x.tags || [], x.impact, x.help, x.description);
        const filePath = rel(x.file);
        findings.push({ category: 'ACCESSIBILITY', scanner: 'axe-core', ruleId: t.type, title: a11yTitle(t.type), severity: t.severity,
          cwe: clean('WCAG ' + t.wcag + ' (Level ' + t.level + ')', 120), filePath, line: x.line || null, message: clean(t.message, 1000), confidence: 'HIGH',
          key: [t.type, filePath, clean(x.html, 300) || 'line ' + x.line].join('|') });
      }
      if (a.checked) notes.push('Official HTML checker (same engine as the website Accessibility scan): ' + a.checked + ' file' + (a.checked === 1 ? '' : 's') + ' checked'
        + (a.unreadable ? ', ' + a.unreadable + ' could not be read' : '') + (a.tooBig ? ', ' + a.tooBig + ' too big (over 1 MB)' : ''));
    }
  } else if (html && !/TN_ANGULAR=1/.test(r.stdout)) notes.push('HTML checker could not run');
  return { findings, note: notes.join(' · ') || undefined };
}

// Code quality measures: complex functions, long functions, too many parameters (Lizard) and duplicate code (TestNexus).
const QUALITY_LIMITS = () => ({
  complexity: Math.max(5, Number(process.env.CI_QUALITY_MAX_COMPLEXITY || 15)),
  lines: Math.max(20, Number(process.env.CI_QUALITY_MAX_FUNCTION_LINES || 100)),
  params: Math.max(3, Number(process.env.CI_QUALITY_MAX_PARAMETERS || 6)),
  duplicateLines: Math.max(4, Number(process.env.CI_QUALITY_MIN_DUPLICATE_LINES || 8)),
});
const LIZARD_EXCLUDE = ['./node_modules/*', '*/node_modules/*', './vendor/*', '*/vendor/*', './.git/*', './dist/*', './build/*', '*.min.js'].map((p) => '-x ' + runner.q(p)).join(' ');
function csvRow(line) {
  const out = []; let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') quoted = false; else cur += ch; }
    else if (ch === '"') quoted = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out;
}
async function measureQuality(runId, dir) {
  const L = QUALITY_LIMITS(), findings = [], notes = [];
  const src = 'cd "$HOME/tnscans/' + runId + '/src" && ';
  // 1. Functions (Lizard): complexity (decision paths), length and number of parameters.
  const has = await runner.runScript(dir, 'lizard-check', 'command -v lizard >/dev/null 2>&1 && echo yes; true', 60000);
  if (!/yes/.test(has.stdout)) notes.push('Complexity, long functions and parameters: not available on this scanning server');
  else {
    const csv = path.join(dir, 'lizard.csv');
    const r1 = await runner.runScript(dir, 'lizard', src + 'lizard --csv ' + LIZARD_EXCLUDE + ' . > ' + runner.q(runner.hostPath(csv)), TIMEOUT_MS);
    let text = ''; try { text = fs.readFileSync(csv, 'utf8'); } catch {}
    if (!text && r1.code !== 0) throw new Error(failure(r1, 'Code quality measure'));
    let functions = 0;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      const c = csvRow(line); // NLOC, CCN, token, PARAM, length, location, file, function, long_name, start, end
      if (c.length < 11 || !/^\d+$/.test(c[1])) continue;
      functions++;
      const ccn = Number(c[1]), params = Number(c[3]), length = Number(c[4]), file = rel(c[6]), fn = clean(c[7], 120), start = Number(c[9]) || null;
      const add = (ruleId, title, severity, cwe, message) => findings.push({ category: 'QUALITY', scanner: 'Lizard', ruleId, title, severity, cwe, filePath: file, line: start,
        message, confidence: confidenceOf('Lizard'), key: [ruleId, file, fn].join('|') });
      if (ccn > L.complexity) add('high-complexity', 'Complex function: ' + fn, ccn >= L.complexity * 2 ? 'MEDIUM' : 'LOW', 'CWE-1121: Excessive McCabe Cyclomatic Complexity',
        fn + ' has ' + ccn + ' decision paths (limit ' + L.complexity + '). It is hard to read, test and change safely: split it into smaller functions.');
      if (length > L.lines) add('long-function', 'Long function: ' + fn, 'LOW', null,
        fn + ' is ' + length + ' lines long (limit ' + L.lines + '). Long functions are hard to understand and test: move parts into smaller functions.');
      if (params > L.params) add('too-many-parameters', 'Too many parameters: ' + fn, 'LOW', 'CWE-1064: Invokable Control Element with Signature Containing an Excessive Number of Parameters',
        fn + ' takes ' + params + ' parameters (limit ' + L.params + '). Calls are easy to get wrong: group related values into an object.');
    }
    notes.push('Functions measured: ' + functions + ' (limits: ' + L.complexity + ' decision paths, ' + L.lines + ' lines, ' + L.params + ' parameters)');
  }
  // 2. Duplicate code (TestNexus tools/duplicates.py): the same block of lines in several places.
  const dupOut = path.join(dir, 'duplicates.json');
  const r2 = await runner.runScript(dir, 'duplicates', src + 'python3 ' + runner.q(runner.hostPath(path.join(__dirname, 'tools', 'duplicates.py'))) + ' . ' + L.duplicateLines + ' > ' + runner.q(runner.hostPath(dupOut)), TIMEOUT_MS);
  const dup = readJson(dupOut);
  if (!dup) notes.push('Duplicate code: not checked (' + clean(r2.stderr || 'python3 is needed on the scanning server', 120) + ')');
  else {
    for (const b of dup.blocks || []) {
      const places = b.places || [];
      if (places.length < 2) continue;
      const others = places.slice(1).map((p) => p.file + ' lines ' + p.start + '–' + p.end).join(', ') + (b.placeCount > places.length ? ' and ' + (b.placeCount - places.length) + ' more' : '');
      findings.push({ category: 'QUALITY', scanner: 'TestNexus', ruleId: 'duplicate-code', title: 'Duplicate code (' + (b.placeCount || places.length) + ' places)', severity: 'LOW',
        cwe: 'CWE-1041: Use of Redundant Code', filePath: rel(places[0].file), line: places[0].start, confidence: 'HIGH',
        message: 'The same code (' + (places[0].end - places[0].start + 1) + ' lines) is also in: ' + clean(others, 800) + '. A fix in one copy is easily missed in the others: move the code into one shared function.',
        key: ['duplicate-code', ...places.map((p) => p.file).sort(), b.lines].join('|') });
    }
    const n = (dup.blocks || []).length, pct = dup.codeLines ? Math.round((dup.duplicateLines / dup.codeLines) * 1000) / 10 : 0;
    notes.push('Duplicate code: ' + n + ' block' + (n === 1 ? '' : 's') + ' of ' + L.duplicateLines + '+ lines (' + pct + '% of the code)' + (dup.more ? ', first 300 listed' : ''));
  }
  // 3. Unused code (TestNexus tools/deadcode.py): functions / classes whose name is used nowhere else in the code.
  const deadOut = path.join(dir, 'deadcode.json');
  const r3 = await runner.runScript(dir, 'deadcode', src + 'python3 ' + runner.q(runner.hostPath(path.join(__dirname, 'tools', 'deadcode.py'))) + ' . > ' + runner.q(runner.hostPath(deadOut)), TIMEOUT_MS);
  const dead = readJson(deadOut);
  if (!dead) notes.push('Unused code: not checked (' + clean(r3.stderr || 'python3 is needed on the scanning server', 120) + ')');
  else {
    for (const x of dead.items || []) {
      findings.push({ category: 'QUALITY', scanner: 'TestNexus', ruleId: 'unused-code', title: 'Possibly unused ' + x.kind + ': ' + clean(x.name, 120), severity: 'LOW',
        cwe: 'CWE-561: Dead Code', filePath: rel(x.file), line: x.line || null, confidence: x.language === 'Python' ? 'MEDIUM' : 'LOW',
        message: 'The ' + x.kind + ' ' + clean(x.name, 120) + ' (' + x.language + ') is not used anywhere else in this repository. If nothing calls it (a framework, configuration or another project), remove it: unused code still has to be maintained and checked.',
        key: ['unused-code', rel(x.file), x.name].join('|') });
    }
    const n = (dead.items || []).length;
    notes.push('Unused code (basic TestNexus check, limited: Python, JavaScript / TypeScript, PHP, Go): ' + n + ' possibly unused' + (dead.more ? ', first 300 listed' : ''));
  }
  return { findings, note: notes.join(' · ') };
}

const ADAPTERS = {
  // SAST — OpenGrep security rules for the languages found (+ GitHub Actions workflows).
  SAST: {
    scanner: 'OpenGrep',
    run: (runId, dir, ctx) => runRules(runId, dir, ctx, 'SECURITY'),
  },
  // AI code review (requirement 2.1) — the configured AI reviews the most security-relevant files (aiCodeReview.js).
  AI_REVIEW: {
    scanner: 'AI review',
    run: (runId, dir) => require('./aiCodeReview').review(runId, dir),
  },
  // Code quality (requirement 2.6) — kept apart from security: OpenGrep non-security rules + TestNexus error-handling /
  // resource-leak rules, and Lizard measures (complexity, long functions, parameters, duplicate code).
  QUALITY: {
    scanner: 'Lizard',
    async run(runId, dir, ctx) {
      const rules = await runRules(runId, dir, ctx, 'QUALITY');
      const measures = await measureQuality(runId, dir);
      return { findings: [...(rules.findings || []), ...measures.findings], note: [rules.note || rules.skipped, measures.note].filter(Boolean).join(' · ') };
    },
  },
  // Accessibility in code — WCAG A / AA problems in front-end code (TestNexus rules, run by OpenGrep).
  ACCESSIBILITY: {
    scanner: 'OpenGrep',
    run: (runId, dir, ctx) => runA11y(runId, dir, ctx),
  },
  // Secrets — Gitleaks; values are always redacted, the raw secret is never stored or shown.
  // Custom rules / allowlist (requirement 2.4):
  //   • the repository's own .gitleaks.toml / .gitleaksignore are used as they are (when no project allowlist is set);
  //   • CI_GITLEAKS_CONFIG = a company rule file on the scanner host (extra rules); it extends the built-in rules;
  //   • the project's Secret allowlist (paths and known test values) is added on top.
  // History (optional): the last N commits are checked too; a secret that was removed later is still exposed.
  SECRETS: {
    scanner: 'Gitleaks',
    async run(runId, dir, ctx = {}) {
      const out = path.join(dir, 'gitleaks.json');
      const cfg = gitleaksConfig(dir, ctx.allowlist || []);
      const cfgArg = cfg ? '--config ' + runner.q(runner.hostPath(cfg)) + ' ' : '';
      const r = await runner.runScript(dir, 'gitleaks', 'cd "$HOME/tnscans/' + runId + '/src" && gitleaks dir . ' + cfgArg + '--redact --no-banner --log-level error --report-format json --report-path ' + runner.q(runner.hostPath(out)), TIMEOUT_MS);
      const d = readJson(out);
      if (!Array.isArray(d)) throw new Error(failure(r, 'Gitleaks'));
      const findings = d.map((x) => ({ category: 'SECRETS', scanner: 'Gitleaks', ruleId: clean(x.RuleID, 120), title: 'Possible secret: ' + clean(x.Description || x.RuleID, 160),
        severity: 'CRITICAL', cwe: SECRET_CWE, filePath: rel(x.File), line: x.StartLine || null, confidence: confidenceOf('Gitleaks', x),
        message: 'Suspected ' + clean(x.RuleID, 80) + ' value written in this file (value hidden). Not verified: TestNexus never tries to use a found secret.' + SECRET_FIX,
        key: [x.RuleID, rel(x.File), x.StartLine].join('|') }));
      const notes = [];
      if (ctx.allowlist?.length) notes.push('Project allowlist: ' + ctx.allowlist.length + ' rule' + (ctx.allowlist.length === 1 ? '' : 's'));
      if (process.env.CI_GITLEAKS_CONFIG) notes.push('Company secret rules used');
      if (ctx.history) {
        const outH = path.join(dir, 'gitleaks-history.json');
        const rh = await runner.runScript(dir, 'gitleaks-history', 'cd "$HOME/tnscans/' + runId + '/history" && gitleaks git . ' + cfgArg + '--log-opts="scan" --redact --no-banner --log-level error --report-format json --report-path ' + runner.q(runner.hostPath(outH)), TIMEOUT_MS);
        const h = readJson(outH);
        if (!Array.isArray(h)) throw new Error(failure(rh, 'Gitleaks (git history)'));
        // A secret still in today's code is already reported above; history adds only the ones in older commits.
        const now = new Set(findings.map((f) => f.ruleId + '|' + f.filePath));
        let added = 0;
        for (const x of h) {
          const file = rel(x.File), commit = clean(x.Commit, 40).slice(0, 12);
          if (now.has(clean(x.RuleID, 120) + '|' + file)) continue;
          findings.push({ category: 'SECRETS', scanner: 'Gitleaks', ruleId: clean(x.RuleID, 120), title: 'Secret in git history: ' + clean(x.Description || x.RuleID, 150),
            severity: 'HIGH', cwe: SECRET_CWE, filePath: file, line: null, commit, confidence: confidenceOf('Gitleaks', x),
            message: 'Suspected ' + clean(x.RuleID, 80) + ' value in commit ' + commit.slice(0, 7) + ' (' + file + (x.StartLine ? ', line ' + x.StartLine : '') + ', value hidden). '
              + 'It is still in the git history even if the file changed later: if it is real, change (rotate) it, and keep secrets in a secret store such as Azure Key Vault.',
            key: ['history', x.RuleID, file, commit].join('|') });
          added++;
        }
        notes.push('Git history: last ' + (ctx.historyCommits || '?') + ' commit' + (ctx.historyCommits === 1 ? '' : 's') + ' checked, ' + added + ' older secret' + (added === 1 ? '' : 's'));
      }
      return { findings, note: notes.join(' · ') || null };
    },
  },
  // SCA + configuration — Trivy: vulnerable packages, and Dockerfile / Kubernetes / IaC misconfigurations.
  SCA: {
    scanner: 'Trivy',
    async run(runId, dir) {
      const out = path.join(dir, 'trivy.json');
      const cmd = (extra) => 'cd "$HOME/tnscans/' + runId + '/src" && trivy fs . --scanners vuln,misconfig --quiet --format json ' + extra + '--output ' + runner.q(runner.hostPath(out));
      let r = await runner.runScript(dir, 'trivy', cmd(''), TIMEOUT_MS);
      let d = readJson(out), dbNote = null;
      // Trivy downloads a fresh vulnerability database before scanning. When that download fails (network / mirror
      // timeout), scan again with the database saved on the scanner host and say so, instead of failing the check.
      if (!d && /DB error|failed to download (vulnerability|artifact)|OCI artifact|mirror\.gcr\.io|ghcr\.io/i.test(r.stderr + r.stdout)) {
        const saved = await trivyDbDate(dir);
        if (saved) {
          r = await runner.runScript(dir, 'trivy-saved-db', cmd('--skip-db-update --skip-check-update '), TIMEOUT_MS);
          d = readJson(out);
          if (d) dbNote = 'Vulnerability database update failed; used the saved database from ' + saved + '.';
        }
      }
      if (!d) throw new Error(failure(r, 'Trivy'));
      const findings = [];
      for (const res of d.Results || []) {
        for (const v of res.Vulnerabilities || []) {
          findings.push({ category: 'SCA', scanner: 'Trivy', ruleId: v.VulnerabilityID, title: clean(v.Title || v.VulnerabilityID, 200), severity: SEVERITIES.includes(v.Severity) ? v.Severity : 'INFO',
            cve: v.VulnerabilityID, cwe: Array.isArray(v.CweIDs) ? v.CweIDs[0] : null, filePath: rel(res.Target), packageName: v.PkgName, installedVersion: v.InstalledVersion,
            fixedVersion: v.FixedVersion || null, message: clean(v.Description, 1000), confidence: confidenceOf('Trivy', v), key: [v.VulnerabilityID, v.PkgName, v.InstalledVersion, rel(res.Target)].join('|') });
        }
        for (const m of res.Misconfigurations || []) {
          const type = String(res.Type || m.Type || '').toLowerCase();
          findings.push({ category: type.includes('docker') ? 'CONTAINER' : 'IAC', scanner: 'Trivy', ruleId: m.ID || m.AVDID, title: clean(m.Title, 200),
            severity: SEVERITIES.includes(m.Severity) ? m.Severity : 'LOW', filePath: rel(res.Target), line: m.CauseMetadata?.StartLine || null,
            message: clean([m.Message, m.Resolution].filter(Boolean).join(' Fix: '), 1000), confidence: confidenceOf('Trivy', m), key: [m.ID || m.AVDID, rel(res.Target)].join('|') });
        }
      }
      const images = await scanBaseImages(runId, dir, Boolean(dbNote));
      findings.push(...images.findings);
      return { findings, note: [dbNote, images.note].filter(Boolean).join(' · ') || null };
    },
  },
};

// ---- Container image vulnerabilities (requirement 2.3 "Container vulnerabilities") ----
// The base images named in the repository's Dockerfiles (FROM lines) are downloaded straight from their registry
// (no Docker needed) and checked for known HIGH / CRITICAL vulnerabilities in their operating system packages and
// libraries. Limits: CI_IMAGE_SCAN_MAX images (default 3), CI_IMAGE_SCAN_TIMEOUT_SECONDS each (default 300).
// CI_IMAGE_SCAN=false turns it off. Build stages (FROM builder), "scratch" and images built from variables are skipped.
async function scanBaseImages(runId, dir, savedDb) {
  if (String(process.env.CI_IMAGE_SCAN || 'true').toLowerCase() === 'false') return { findings: [], note: 'Base images: not checked (turned off on this server)' };
  const max = Math.max(1, Math.min(Number(process.env.CI_IMAGE_SCAN_MAX || 3), 10));
  const timeout = Math.max(60, Number(process.env.CI_IMAGE_SCAN_TIMEOUT_SECONDS || 300)) * 1000;
  // Only vulnerabilities that already have a fix (a developer can act on them); CI_IMAGE_SCAN_INCLUDE_UNFIXED=true lists all.
  const unfixed = String(process.env.CI_IMAGE_SCAN_INCLUDE_UNFIXED || '').toLowerCase() === 'true';
  const list = await runner.runScript(dir, 'dockerfiles', 'cd "$HOME/tnscans/' + runId + '/src" && find . -type f \\( -iname "Dockerfile" -o -iname "Dockerfile.*" -o -iname "*.dockerfile" \\) -not -path "*/node_modules/*" -not -path "*/vendor/*" | head -20 | while IFS= read -r f; do grep -inE "^[[:space:]]*FROM[[:space:]]" "$f" | sed "s#^#$f:#"; done; true', 60000);
  const stages = new Set(), wanted = new Map();
  for (const line of list.stdout.split('\n')) {
    const m = line.match(/^(.+?):(\d+):\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i);
    if (!m) continue;
    const [, file, lineNo, image, alias] = m;
    if (alias) stages.add(alias.toLowerCase());
    if (/^scratch$/i.test(image) || /\$/.test(image) || stages.has(image.toLowerCase()) && !image.includes('/') && !image.includes(':')) continue;
    if (!/^[\w.\-/:@]+$/.test(image)) continue;
    if (!wanted.has(image)) wanted.set(image, { file: rel(file), line: Number(lineNo) });
  }
  if (!wanted.size) return { findings: [], note: null };
  const findings = [], checked = [], failed = [];
  for (const [image, at] of [...wanted].slice(0, max)) {
    const out = path.join(dir, 'trivy-image-' + checked.length + failed.length + '.json');
    const r = await runner.runScript(dir, 'trivy-image', 'trivy image --scanners vuln --severity HIGH,CRITICAL --image-src remote --quiet --format json '
      + (unfixed ? '' : '--ignore-unfixed ') + (savedDb ? '--skip-db-update ' : '') + '--output ' + runner.q(runner.hostPath(out)) + ' ' + runner.q(image), timeout);
    const d = readJson(out);
    if (!d) { failed.push(image); console.warn('[code-intelligence] base image ' + image + ' not checked: ' + clean(r.stderr || r.stdout, 200)); continue; }
    checked.push(image);
    for (const res of d.Results || []) {
      for (const v of res.Vulnerabilities || []) {
        findings.push({ category: 'CONTAINER', scanner: 'Trivy', ruleId: v.VulnerabilityID, title: clean('Base image ' + image + ': ' + (v.Title || v.VulnerabilityID), 200),
          severity: SEVERITIES.includes(v.Severity) ? v.Severity : 'HIGH', cve: v.VulnerabilityID, cwe: Array.isArray(v.CweIDs) ? v.CweIDs[0] : null,
          filePath: at.file, line: at.line, packageName: v.PkgName, installedVersion: v.InstalledVersion, fixedVersion: v.FixedVersion || null,
          message: clean('In the base image ' + image + ' (' + (res.Target || 'image') + '): ' + (v.Description || '') + (v.FixedVersion ? ' Fix: use a newer base image that has ' + v.PkgName + ' ' + v.FixedVersion + ' or later.' : ' No fixed version yet: consider a smaller or different base image.'), 1000),
          confidence: confidenceOf('Trivy', v), key: ['image', v.VulnerabilityID, v.PkgName, v.InstalledVersion, image].join('|') });
      }
    }
  }
  const skipped = wanted.size - checked.length - failed.length;
  return { findings, note: 'Base images checked (high / critical' + (unfixed ? '' : ', with a fix') + '): ' + (checked.length ? checked.join(', ') : 'none')
    + (failed.length ? ' · could not download: ' + failed.join(', ') : '') + (skipped > 0 ? ' · ' + skipped + ' more not checked (limit ' + max + ')' : '') };
}

// Gitleaks config for this scan, or null to use Gitleaks' own (default rules + the repository's .gitleaks.toml).
// Built only when there is a project allowlist or a company rule file. Patterns are written as TOML literal strings.
function gitleaksConfig(dir, allowlist) {
  const company = String(process.env.CI_GITLEAKS_CONFIG || '').trim();
  const usable = (allowlist || []).filter((a) => a && a.pattern && !String(a.pattern).includes("'''"));
  if (!company && !usable.length) return null;
  const lit = (v) => "'''" + String(v) + "'''";
  const paths = usable.filter((a) => a.kind === 'PATH').map((a) => lit(a.pattern));
  const values = usable.filter((a) => a.kind === 'VALUE').map((a) => lit(a.pattern));
  const toml = ['# Written by TestNexus for one scan.', '[extend]', company ? 'path = ' + JSON.stringify(company) : 'useDefault = true', ''];
  if (paths.length || values.length) {
    toml.push('[allowlist]', 'description = "TestNexus project allowlist"');
    if (paths.length) toml.push('paths = [' + paths.join(', ') + ']');
    if (values.length) toml.push('regexes = [' + values.join(', ') + ']');
  }
  const file = path.join(dir, 'gitleaks-testnexus.toml');
  fs.writeFileSync(file, toml.join('\n') + '\n', 'utf8');
  return file;
}

// Date of the vulnerability database Trivy has saved on the scanner host ("19 Nov 2026"), or null when there is none.
async function trivyDbDate(dir) {
  const r = await runner.runScript(dir, 'trivy-db', 'trivy --version 2>/dev/null', 60000).catch(() => ({ stdout: '' }));
  const m = String(r.stdout).match(/Vulnerability DB:[\s\S]*?UpdatedAt:\s*(\d{4}-\d{2}-\d{2})/);
  if (!m) return null;
  return new Date(m[1] + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

// Rule version of a check (requirement 2.5: scanner and rule versions kept for reproducibility). Saved with the scanner
// version of the check's job. Code rules: the installed rule set's commit and date + a short hash of TestNexus's own
// rule files; libraries: the vulnerability database date; secrets: the scanner's built-in rules (+ company rules).
function fileHash(files) {
  const h = crypto.createHash('sha256');
  for (const f of files) { try { h.update(path.basename(f)).update(fs.readFileSync(f)); } catch {} }
  return h.digest('hex').slice(0, 8);
}
async function ruleVersion(category, dir) {
  if (category === 'SAST' || category === 'QUALITY') {
    const r = await runner.runScript(dir, 'rules-version', 'cd "' + RULES_DIR + '" 2>/dev/null && git log -1 --format="%h %cs" 2>/dev/null; true', 60000).catch(() => ({ stdout: '' }));
    const own = category === 'QUALITY'
      ? [path.join(EXTRA_DIR, 'quality.yml'), path.join(__dirname, 'tools', 'duplicates.py'), path.join(__dirname, 'tools', 'deadcode.py')]
      : Object.keys(EXTRA_LABEL).map((f) => path.join(EXTRA_DIR, f));
    return 'rules ' + (clean(r.stdout, 40) || 'unknown') + ' · TestNexus rules ' + fileHash(own);
  }
  if (category === 'ACCESSIBILITY') {
    const tools = path.join(__dirname, 'tools', 'a11y-eslint');
    let fw = '';
    try { const p = JSON.parse(fs.readFileSync(path.join(tools, 'package.json'), 'utf8')).dependencies; fw = ' · React checker ' + p['eslint-plugin-jsx-a11y'] + ', Vue checker ' + p['eslint-plugin-vuejs-accessibility'] + ', Angular checker ' + p['@angular-eslint/eslint-plugin-template'] + ', HTML checker ' + p['axe-core']; } catch {}
    return 'TestNexus accessibility rules ' + fileHash([path.join(EXTRA_DIR, 'a11y.yml'), path.join(tools, 'eslint.config.mjs'), path.join(tools, 'rulesMap.js'), path.join(tools, 'axeHtml.cjs')]) + fw;
  }
  if (category === 'SCA') { const d = await trivyDbDate(dir); return d ? 'vulnerability database ' + d : null; }
  if (category === 'AI_REVIEW') return 'AI model tier ' + require('./aiCodeReview').MODEL_TIER;
  if (category === 'SECRETS') {
    const company = String(process.env.CI_GITLEAKS_CONFIG || '').trim();
    return 'built-in rules' + (company ? ' + company rules ' + fileHash([company]) : '');
  }
  return null;
}

// ---- Code snippets for AI on demand: ~16 lines around each finding, read before the scanned code is deleted ----
// Secrets never leave the scanner host in clear: a Secrets finding's own line is replaced, and anything that looks
// like a password / key / token value is masked in every snippet.
const SNIPPET_BEFORE = 8, SNIPPET_AFTER = 8, SNIPPET_MAX = 800;
function maskSecrets(line) {
  return String(line)
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----.*/g, '[private key hidden]')
    // "Bearer abc1…" / "Basic …" / "Token …" header values (first, so the next rule cannot hide only the word "Bearer").
    .replace(/\b(bearer|basic|token)(\s+)(?=[^"'`\s,;)]*\d)[^"'`\s,;)]{6,}/gi, '$1$2****')
    // name = value: the value is hidden, except a code reference without quotes (settings.API_KEY, os.getenv(…),
    // config('x')): that is not a secret, and hiding it would make it look hard-coded.
    .replace(/((?:pass(?:word|wd)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|auth)[\w-]*["']?\s*(?:=>|[:=])\s*)(["']?)([^"'\s,;)]{4,})\2/gi,
      (m, pre, q, value) => (!q && /^[A-Za-z_$][\w$]*(?:(?:\.[A-Za-z_$][\w$]*)+\(?|\()$/.test(value) ? m : pre + q + '****' + q))
    // Header / login values: Basic-auth "user:pass", auth=("user", "pass"), ?api_key=… in addresses.
    .replace(/((?:btoa|b64encode|base64_encode|encodeToString|ToBase64String)\s*\(\s*(?:b|Encoding\.\w+\.GetBytes\(\s*)?)(["'])[^"']*\2/gi, '$1$2****$2')
    .replace(/((?:HTTPBasicAuth|HTTPDigestAuth|\bauth\s*=)\s*\()[^)]*\)/g, '$1****)')
    .replace(/([?&](?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|token|password|passwd|pwd|secret|client[_-]?secret)=)[^&"'`\s]+/gi, '$1****')
    .replace(/\b[A-Za-z0-9_\-+/=]{32,}\b/g, '****');
}
async function captureSnippets(runId, dir, findings) {
  const wanted = new Map();
  for (const f of findings) {
    if (!f.filePath || !f.line || f.category === 'SCA' || f.commit) continue; // history findings: today's file is not that commit
    const key = f.filePath + '\u0000' + f.line;
    if (!wanted.has(key) && wanted.size < SNIPPET_MAX) wanted.set(key, { path: f.filePath, line: Number(f.line) });
  }
  if (!wanted.size) return 0;
  const list = path.join(dir, 'snippets.list'), out = path.join(dir, 'snippets.txt');
  fs.writeFileSync(list, [...wanted.values()].map((w) => w.line + '\t' + w.path).join('\n') + '\n', 'utf8');
  await runner.runScript(dir, 'snippets',
    'cd "$HOME/tnscans/' + runId + '/src" || exit 1\n' +
    'while IFS=$\'\\t\' read -r ln p; do\n' +
    '  [ -z "$ln" ] && continue\n' +
    '  s=$(( ln > ' + SNIPPET_BEFORE + ' ? ln - ' + SNIPPET_BEFORE + ' : 1 )); e=$(( ln + ' + SNIPPET_AFTER + ' ))\n' +
    '  printf "@@@\\t%s\\t%s\\t%s\\n" "$ln" "$s" "$p"\n' +
    '  case "$p" in /*|*..*) continue;; esac\n' + // only files inside the checked-out code
    '  [ -f "$p" ] && sed -n "${s},${e}p" -- "$p" | cut -c1-220\n' +
    'done < ' + runner.q(runner.hostPath(list)) + ' > ' + runner.q(runner.hostPath(out)), 5 * 60 * 1000);
  let text = '';
  try { text = fs.readFileSync(out, 'utf8'); } catch { return 0; }
  const blocks = new Map();
  let cur = null;
  for (const raw of text.split('\n')) {
    if (raw.startsWith('@@@\t')) { const [, ln, s, p] = raw.split('\t'); cur = { key: p + '\u0000' + ln, line: Number(ln), start: Number(s), lines: [] }; blocks.set(cur.key, cur); continue; }
    if (cur) cur.lines.push(raw);
  }
  let n = 0;
  for (const f of findings) {
    const b = blocks.get(f.filePath + '\u0000' + f.line);
    if (!b || !b.lines.length) continue;
    const lines = b.lines.slice(0, SNIPPET_BEFORE + SNIPPET_AFTER + 1).map((l, i) =>
      f.category === 'SECRETS' && b.start + i === b.line ? '[secret value hidden by TestNexus]' : maskSecrets(l));
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    f.snippet = lines.join('\n').slice(0, 4000);
    f.snippetStart = b.start;
    n++;
  }
  return n;
}

// Story checks → adapters.
const CHECK_TO_ADAPTER = { CODE_SAST: 'SAST', CODE_SECRETS: 'SECRETS', CODE_SCA: 'SCA', CODE_QUALITY: 'QUALITY', CODE_AI_REVIEW: 'AI_REVIEW', CODE_ACCESSIBILITY: 'ACCESSIBILITY' };
const NOT_AVAILABLE = {};
const VERSION_CMD = { SAST: 'opengrep --version', SECRETS: 'gitleaks version', SCA: 'trivy --version', QUALITY: 'lizard --version', ACCESSIBILITY: 'opengrep --version' };

module.exports = { ADAPTERS, CHECK_TO_ADAPTER, NOT_AVAILABLE, VERSION_CMD, detectLanguages, version, captureSnippets, maskSecrets, trivyDbDate, ruleVersion };
