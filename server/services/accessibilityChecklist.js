'use strict';
// WCAG 2.2 checklist (Accessibility tab → WCAG checklist, and the Accessibility report): all 55 success criteria of
// levels A and AA, each with how it is checked and its result for the project:
//   • website scan / test runs: the automatic rules (axe-core) and TestNexus's own page checks (keyboard test etc.);
//   • code scan: the accessibility rules of Code scans;
//   • a person: what no tool can judge (captions are correct, error messages help…). A person can also confirm any
//     criterion the tools passed (for example that alt texts really describe the images).
// Which criteria the tools cover is read from the rules themselves, so a new rule shows up here by itself.
const fs = require('fs');
const path = require('path');
const db = require('../db');

const C = (id, level, name, check) => ({ id, level, name, check });
const CRITERIA = [
  C('1.1.1', 'A', 'Non-text Content', 'Images, icons and image buttons have a text that says what they show or do (decoration has alt="").'),
  C('1.2.1', 'A', 'Audio-only and Video-only (Prerecorded)', 'Audio-only has a transcript; video without sound has a text or audio description.'),
  C('1.2.2', 'A', 'Captions (Prerecorded)', 'Videos with speech have correct captions.'),
  C('1.2.3', 'A', 'Audio Description or Media Alternative (Prerecorded)', 'Videos have an audio description, or a full text version of what is shown.'),
  C('1.3.1', 'A', 'Info and Relationships', 'Headings, lists, tables and form labels are real HTML structure, not only how they look.'),
  C('1.3.2', 'A', 'Meaningful Sequence', 'The reading order (as a screen reader reads it) makes sense.'),
  C('1.3.3', 'A', 'Sensory Characteristics', 'Instructions do not depend only on shape, colour, size, place or sound ("click the round button on the right").'),
  C('1.4.1', 'A', 'Use of Color', 'Colour is not the only way to show something (errors, required fields, links in text).'),
  C('1.4.2', 'A', 'Audio Control', 'Sound that plays by itself for more than 3 seconds can be paused, stopped or turned down.'),
  C('2.1.1', 'A', 'Keyboard', 'Everything can be done with the keyboard alone.'),
  C('2.1.2', 'A', 'No Keyboard Trap', 'Keyboard focus never gets stuck; Tab (or Escape) always moves on.'),
  C('2.1.4', 'A', 'Character Key Shortcuts', 'Single-key shortcuts (a letter or number alone) can be turned off or changed, or work only when the item has focus.'),
  C('2.2.1', 'A', 'Timing Adjustable', 'Time limits (session time-out, timed forms) can be turned off, changed or extended, with a warning first.'),
  C('2.2.2', 'A', 'Pause, Stop, Hide', 'Moving, blinking, scrolling or auto-updating content (sliders, tickers) can be paused or stopped.'),
  C('2.3.1', 'A', 'Three Flashes or Below Threshold', 'Nothing flashes more than 3 times a second.'),
  C('2.4.1', 'A', 'Bypass Blocks', 'A "Skip to content" link or landmarks let users skip the repeated menu.'),
  C('2.4.2', 'A', 'Page Titled', 'Each page has a title that says what it is.'),
  C('2.4.3', 'A', 'Focus Order', 'The Tab order follows the meaning of the page.'),
  C('2.4.4', 'A', 'Link Purpose (In Context)', 'Each link text (with its sentence) says where the link goes.'),
  C('2.5.1', 'A', 'Pointer Gestures', 'Pinch, swipe or two-finger gestures also have a simple tap or click way.'),
  C('2.5.2', 'A', 'Pointer Cancellation', 'Actions happen when the mouse or finger is released, so a slip can be cancelled by moving away.'),
  C('2.5.3', 'A', 'Label in Name', 'The visible text of a button or link is part of its name for screen readers and voice control.'),
  C('2.5.4', 'A', 'Motion Actuation', 'Shake or tilt actions also have a button, and can be turned off.'),
  C('3.1.1', 'A', 'Language of Page', 'The page language is set (lang on <html>).'),
  C('3.2.1', 'A', 'On Focus', 'Moving to an item (Tab) does not open another page or send a form by itself.'),
  C('3.2.2', 'A', 'On Input', 'Changing a field or list does not open another page or send the form by itself, without a warning first.'),
  C('3.2.6', 'A', 'Consistent Help', 'Help (contact details, chat, FAQ link) is in the same place on every page.'),
  C('3.3.1', 'A', 'Error Identification', 'Form errors are shown in text and say which field is wrong (not only a red border).'),
  C('3.3.2', 'A', 'Labels or Instructions', 'Fields have labels, and instructions where needed (format, required).'),
  C('3.3.7', 'A', 'Redundant Entry', 'Users are not asked to type the same information twice in one process (it is filled in or can be chosen).'),
  C('4.1.2', 'A', 'Name, Role, Value', 'Custom controls have a name, role and state that screen readers can read.'),
  C('1.2.4', 'AA', 'Captions (Live)', 'Live video with speech has live captions.'),
  C('1.2.5', 'AA', 'Audio Description (Prerecorded)', 'Videos have an audio description of important things that are only shown.'),
  C('1.3.4', 'AA', 'Orientation', 'The website works in portrait and landscape.'),
  C('1.3.5', 'AA', 'Identify Input Purpose', 'Personal data fields (name, email, phone, address) have the right autocomplete value.'),
  C('1.4.3', 'AA', 'Contrast (Minimum)', 'Text has contrast of at least 4.5:1 with its background (3:1 for large text).'),
  C('1.4.4', 'AA', 'Resize Text', 'Text can be zoomed to 200 % without losing content or functions.'),
  C('1.4.5', 'AA', 'Images of Text', 'Real text is used, not pictures of text (logos are fine).'),
  C('1.4.10', 'AA', 'Reflow', 'The page works at phone width (320 pixels) without scrolling sideways.'),
  C('1.4.11', 'AA', 'Non-text Contrast', 'Field borders, icons and focus outlines have contrast of at least 3:1.'),
  C('1.4.12', 'AA', 'Text Spacing', 'Nothing is cut off or overlaps when line, word and letter spacing are made larger.'),
  C('1.4.13', 'AA', 'Content on Hover or Focus', 'Tooltips and pop-ups shown on hover or focus can be closed with Escape, can be hovered, and stay until closed.'),
  C('2.4.5', 'AA', 'Multiple Ways', 'There is more than one way to find a page (menu, search, site map).'),
  C('2.4.6', 'AA', 'Headings and Labels', 'Headings and labels describe their content.'),
  C('2.4.7', 'AA', 'Focus Visible', 'The item that has keyboard focus can be seen.'),
  C('2.4.11', 'AA', 'Focus Not Obscured (Minimum)', 'The item that has keyboard focus is not hidden behind a sticky header, footer or banner.'),
  C('2.5.7', 'AA', 'Dragging Movements', 'Anything done by dragging can also be done with a simple click or tap.'),
  C('2.5.8', 'AA', 'Target Size (Minimum)', 'Buttons and links are at least 24 × 24 pixels, or have enough space around them.'),
  C('3.1.2', 'AA', 'Language of Parts', 'Text in another language is marked with its language.'),
  C('3.2.3', 'AA', 'Consistent Navigation', 'Menus are in the same order on every page.'),
  C('3.2.4', 'AA', 'Consistent Identification', 'The same function has the same name and icon on every page.'),
  C('3.3.3', 'AA', 'Error Suggestion', 'Error messages say how to fix the problem, when this is known.'),
  C('3.3.4', 'AA', 'Error Prevention (Legal, Financial, Data)', 'Orders, payments and changes to data can be checked, corrected or undone before they are final.'),
  C('3.3.8', 'AA', 'Accessible Authentication (Minimum)', 'Logging in needs no puzzle or memory test: paste and password managers work, or there is another way.'),
  C('4.1.3', 'AA', 'Status Messages', 'Messages like "Saved", "Added to cart" or "3 results" are read by screen readers without moving the focus.'),
];
const IDS = new Set(CRITERIA.map((c) => c.id));
const RESULTS = ['PASS', 'FAIL', 'NA'];

// Criteria a set of rules covers: "1.4.10" style numbers found in their WCAG fields (only the 55 of A and AA).
const numbersIn = (text) => [...String(text || '').matchAll(/\b([1-4]\.\d\.\d{1,2})\b/g)].map((m) => m[1]).filter((n) => IDS.has(n));
let CODE = null;
function codeCriteria() {
  if (CODE) return CODE;
  CODE = new Set();
  try {
    const yml = fs.readFileSync(path.join(__dirname, 'codeIntelligence/rules/a11y.yml'), 'utf8');
    for (const line of yml.split(/\r?\n/)) if (/^\s*metadata:.*\bwcag\s*:/.test(line)) numbersIn(line.match(/wcag\s*:\s*"([^"]*)"/)?.[1]).forEach((n) => CODE.add(n));
    const { TYPES } = require('./codeIntelligence/tools/a11y-eslint/rulesMap');
    for (const t of Object.values(TYPES)) numbersIn(t.wcag).forEach((n) => CODE.add(n));
  } catch { /* rules not installed: no code coverage shown */ }
  return CODE;
}
// Website criteria: the rules of the Accessibility check; scanOnly = only Accessibility scans run them (not test runs).
function webCriteria() {
  const A11y = require('./accessibility'), map = new Map();
  for (const r of A11y.rules()) for (const n of (r.wcag || []).filter((x) => IDS.has(x))) {
    const g = map.get(n) || { rules: [], scanOnly: true };
    g.rules.push(r.id); if (!A11y.isScanRule(r.id)) g.scanOnly = false;
    map.set(n, g);
  }
  return map;
}

async function list(projectId) {
  const A11y = require('./accessibility');
  const q = (sql) => db.query(sql, [projectId]).then((r) => r.rows).catch(() => []);
  const [findings, pages, scans, person, code, codeRuns] = await Promise.all([
    A11y.findings(projectId).catch(() => []),
    A11y.pages(projectId).catch(() => []),
    q(`select count(*)::int n from accessibility_scans where project_id = $1 and completed_at is not null and jsonb_array_length(pages) > 0`),
    q(`select c.criterion, c.result, c.note, c.checked_at, u.display_name checked_by_name from accessibility_checklist c left join users u on u.id = c.checked_by where c.project_id = $1`),
    q(`select f.cwe from ci_findings f where f.project_id = $1 and f.category = 'ACCESSIBILITY' and f.status in ('OPEN','CONFIRMED','REOPENED')`),
    q(`select count(*)::int n from ci_scan_jobs j join ci_scan_runs s on s.id = j.scan_run_id where s.project_id = $1 and j.category = 'ACCESSIBILITY' and j.status = 'COMPLETED'`),
  ]);
  const web = webCriteria(), codeSet = codeCriteria();
  const webChecked = pages.length > 0, scanChecked = Number(scans[0]?.n) > 0, codeChecked = Number(codeRuns[0]?.n) > 0;
  const byPerson = new Map(person.map((p) => [p.criterion, p]));
  // Open website problems per criterion: a real problem (or a "Please check" accepted as one), and spots still to decide.
  const webProblems = new Map(), webToCheck = new Map();
  for (const f of findings) {
    if (f.status === 'FIXED' || f.decision === 'REJECTED') continue;
    const into = f.type === 'FAIL' || f.decision === 'ACCEPTED' ? webProblems : webToCheck;
    for (const n of (f.wcag || []).filter((x) => IDS.has(x))) into.set(n, (into.get(n) || 0) + 1);
  }
  const codeProblems = new Map();
  for (const f of code) for (const n of numbersIn(f.cwe)) codeProblems.set(n, (codeProblems.get(n) || 0) + 1);

  const rows = CRITERIA.map((c) => {
    const w = web.get(c.id), byCode = codeSet.has(c.id);
    const how = [...(w ? ['WEBSITE'] : []), ...(byCode ? ['CODE'] : []), 'PERSON'];
    const autoChecked = Boolean((w && (w.scanOnly ? scanChecked : webChecked)) || (byCode && codeChecked));
    const problems = (webProblems.get(c.id) || 0) + (codeProblems.get(c.id) || 0), toCheck = webToCheck.get(c.id) || 0;
    const p = byPerson.get(c.id);
    // A person's result decides; otherwise open problems, then spots to decide, then the automatic checks' pass.
    const result = p ? p.result : problems ? 'PROBLEMS' : toCheck ? 'TO_CHECK' : autoChecked ? 'PASSED_AUTO' : 'NOT_CHECKED';
    return { ...c, how, automatic: how.length > 1, scanOnly: Boolean(w && w.scanOnly), result,
      websiteProblems: webProblems.get(c.id) || 0, codeProblems: codeProblems.get(c.id) || 0, toCheck, autoChecked,
      person: p ? { result: p.result, note: p.note || '', at: p.checked_at, by: p.checked_by_name || null } : null };
  });
  const count = (fn) => rows.filter(fn).length;
  return { rows, summary: { total: rows.length, automatic: count((r) => r.automatic), personOnly: count((r) => !r.automatic),
    passed: count((r) => r.result === 'PASS' || r.result === 'PASSED_AUTO'), failed: count((r) => r.result === 'FAIL' || r.result === 'PROBLEMS'),
    toCheck: count((r) => r.result === 'TO_CHECK'), notApplicable: count((r) => r.result === 'NA'), notChecked: count((r) => r.result === 'NOT_CHECKED'),
    byPerson: person.length, webChecked, scanChecked, codeChecked } };
}

// A person's result for one criterion (PASS / FAIL / NA, with a note); result "" or null removes it.
async function save(args) {
  try { return await saveOne(args); } catch (e) {
    if (e.code === '42P01') { const m = new Error('The WCAG checklist needs a database update first: run npm run db:migrate.'); m.statusCode = 400; throw m; }
    throw e;
  }
}
async function saveOne({ projectId, criterion, result, note, userId }) {
  const id = String(criterion || '').trim();
  if (!IDS.has(id)) { const e = new Error('Unknown WCAG criterion.'); e.statusCode = 400; throw e; }
  const r = String(result || '').toUpperCase();
  if (!r) { await db.query('delete from accessibility_checklist where project_id = $1 and criterion = $2', [projectId, id]); return null; }
  if (!RESULTS.includes(r)) { const e = new Error('Result must be Pass, Fail or Not applicable.'); e.statusCode = 400; throw e; }
  const text = String(note || '').replace(/\s+/g, ' ').trim().slice(0, 1000) || null;
  if (r === 'FAIL' && !text) { const e = new Error('Write what is wrong, so the team can fix it.'); e.statusCode = 400; throw e; }
  await db.query(`insert into accessibility_checklist (project_id, criterion, result, note, checked_by, checked_at) values ($1, $2, $3, $4, $5, now())
    on conflict (project_id, criterion) do update set result = excluded.result, note = excluded.note, checked_by = excluded.checked_by, checked_at = now()`, [projectId, id, r, text, userId]);
  return { criterion: id, result: r, note: text };
}

module.exports = { CRITERIA, list, save };
