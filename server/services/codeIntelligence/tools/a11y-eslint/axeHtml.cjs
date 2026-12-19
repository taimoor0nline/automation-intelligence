'use strict';
// HTML checker of the Code scans Accessibility check: axe-core (the same engine and version as the website
// Accessibility tab) on the repository's .html / .htm files, read with jsdom. Runs on the scanning server:
//   CI_A11Y_TOOLS=<tools folder> node axeHtml.cjs <repository folder> <output .json>
// Safe: the page's own scripts never run and nothing is downloaded (jsdom default; only axe is added to the page).
// Without a browser there is no layout or colour, so the checks that need them are off (the website scan does them).
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const [root, out] = process.argv.slice(2);
const toolsDir = process.env.CI_A11Y_TOOLS || path.join(process.env.HOME || '', 'tn-tools', 'a11y-eslint');
const req = createRequire(path.join(toolsDir, 'package.json'));
let JSDOM, VirtualConsole, axeSource;
try {
  ({ JSDOM, VirtualConsole } = req('jsdom'));
  axeSource = fs.readFileSync(req.resolve('axe-core/axe.min.js'), 'utf8');
} catch {
  console.log('TN_AXE_NOT_INSTALLED');
  process.exit(0);
}

const SKIP_DIRS = new Set(['node_modules', 'vendor', 'bower_components', 'dist', 'build', 'out', 'coverage', '.git', '.next', '.nuxt', '.svelte-kit', '.angular']);
const MAX_FILES = 500;
const MAX_BYTES = 1024 * 1024;
const TAGS = ['wcag2a', 'wcag21a', 'wcag22a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
// Need a real browser (layout, colours, loaded frames) or the whole website, not one file.
const NEED_BROWSER = ['color-contrast', 'link-in-text-block', 'scrollable-region-focusable', 'target-size', 'bypass', 'frame-focusable-content', 'css-orientation-lock'];
// Whole-page rules: only for a full page (<html>) that is not a template (its head may come from another file).
const WHOLE_PAGE = ['document-title', 'html-has-lang', 'html-lang-valid', 'valid-lang', 'html-xml-lang-mismatch'];
const TEMPLATE = /\{\{|\{%|<\?|<%|@\{|\$\{/;
const JUDGED = /\s(?:role|aria-[\w-]+|lang|xml:lang|autocomplete|content|tabindex|id|for|headers|scope)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
const judgedValues = (tag) => [...tag.matchAll(JUDGED)].map((m) => m[1]);

function walk(dir, files) {
  let list;
  try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of list) {
    if (files.length >= MAX_FILES) return;
    if (e.isSymbolicLink()) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p, files); }
    else if (/\.html?$/i.test(e.name) && !/\.min\.html?$/i.test(e.name)) files.push(p);
  }
}

// Bound attributes of templates ([alt]="x", :alt="x", v-bind:alt="x", [attr.aria-label]="x") → plain attributes, so a
// value set by code still counts. Line breaks are kept, so the line numbers stay right.
const unbind = (html) => html.replace(/(\s)(?:\[attr\.|\[|v-bind:|:)([A-Za-z][\w-]*)\]?(?=\s*=)/g, '$1$2');

async function check(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const html = unbind(raw);
  const fullPage = /<html[\s>]/i.test(html) && !TEMPLATE.test(html);
  const dom = new JSDOM(html, { includeNodeLocations: true, runScripts: 'outside-only', virtualConsole: new VirtualConsole() });
  try {
    const { window } = dom;
    window.eval(axeSource);
    const rules = {};
    for (const id of [...NEED_BROWSER, ...(fullPage ? [] : WHOLE_PAGE)]) rules[id] = { enabled: false };
    const res = await window.axe.run(window.document, { runOnly: { type: 'tag', values: TAGS }, rules, resultTypes: ['violations'] });
    const found = [];
    for (const v of res.violations) {
      for (const n of v.nodes) {
        const sel = Array.isArray(n.target) && n.target.length === 1 && typeof n.target[0] === 'string' ? n.target[0] : null;
        let el = null;
        try { el = sel ? window.document.querySelector(sel) : null; } catch { el = null; }
        // Template code in a value axe judges (role="{{ r }}", aria-expanded="<?= $x ?>", lang="{{ l }}"): the value is
        // only known when the page runs, so it is not reported. (<img src="{{ x }}"> without alt is still reported.)
        const tag = el ? (el.outerHTML.match(/^<[^>]*>/) || [''])[0] : String(n.html || '');
        if (judgedValues(tag).some((v) => TEMPLATE.test(v))) continue;
        const loc = el ? dom.nodeLocation(el) : null;
        found.push({ rule: v.id, impact: n.impact || v.impact, help: v.help, description: v.description, tags: v.tags,
          line: loc ? loc.startLine : null, html: String(n.html || '').slice(0, 300) });
      }
    }
    return found;
  } finally {
    dom.window.close();
  }
}

(async () => {
  const files = [];
  walk(root, files);
  const result = { checked: 0, unreadable: 0, tooBig: 0, findings: [] };
  for (const f of files) {
    try {
      if (fs.statSync(f).size > MAX_BYTES) { result.tooBig++; continue; }
      const found = await check(f);
      result.checked++;
      const file = path.relative(root, f).split(path.sep).join('/');
      for (const x of found) result.findings.push({ file, ...x });
    } catch {
      result.unreadable++;
    }
  }
  fs.writeFileSync(out, JSON.stringify(result));
  console.log('TN_AXE_DONE ' + result.checked);
})();
