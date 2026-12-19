'use strict';
// The framework accessibility checkers' rules (React jsx-a11y, Vue vuejs-accessibility, Angular template) → the
// TestNexus accessibility problem types. The same problem found by TestNexus's own rules (rules/a11y.yml) and by a
// framework checker has the same type, so it is shown once. Each type: WCAG criterion + level, severity, and a
// plain message (what is wrong and how to fix it). Rules of the same name in several checkers mean the same thing.

const T = {
  'a11y-img-missing-alt': { wcag: '1.1.1 Non-text Content', level: 'A', severity: 'HIGH', message: 'This image has no alt text, so screen reader users do not know what it shows. Add alt="short description", or alt="" if the image is only decoration.' },
  'a11y-redundant-alt': { wcag: '1.1.1 Non-text Content', level: 'A', severity: 'LOW', message: 'The alt text says "image", "photo" or "picture". Screen readers already say it is an image, so this word adds nothing. Describe what the image shows instead.' },
  'a11y-input-missing-label': { wcag: '1.3.1 Info and Relationships / 4.1.2 Name, Role, Value', level: 'A', severity: 'HIGH', message: 'This form field has no label that a screen reader can read. Placeholder text is not a label. Add a visible <label for="field-id"> or an aria-label.' },
  'a11y-label-for-missing-field': { wcag: '1.3.1 Info and Relationships', level: 'A', severity: 'MEDIUM', message: 'This label is not connected to a form field. Give the field an id and the label for="that id" (htmlFor in React), or put the field inside the label.' },
  'a11y-button-without-name': { wcag: '4.1.2 Name, Role, Value', level: 'A', severity: 'HIGH', message: 'This button or control has no text or label, so screen reader users do not know what it does. Add visible text or an aria-label (e.g. aria-label="Delete").' },
  'a11y-link-without-name': { wcag: '2.4.4 Link Purpose (In Context)', level: 'A', severity: 'HIGH', message: 'This link has no text, so screen reader users do not know where it goes. Add link text or an aria-label.' },
  'a11y-unclear-link-text': { wcag: '2.4.4 Link Purpose (In Context)', level: 'A', severity: 'LOW', message: 'The link text ("click here", "here", "more", "link" …) does not say where the link goes. Screen reader users often list all links, and these all sound the same. Use text that names the target, e.g. "Download the price list".' },
  'a11y-link-used-as-button': { wcag: '4.1.2 Name, Role, Value', level: 'A', severity: 'MEDIUM', message: 'This link does not go anywhere (no real href, "#" or javascript:) and only runs code when clicked, so it is really a button. Use a <button type="button">, or give the link a real address.' },
  'a11y-click-without-keyboard': { wcag: '2.1.1 Keyboard', level: 'A', severity: 'HIGH', message: 'A click handler is on an element that is not a button or link, with no keyboard support. Keyboard users cannot reach or use it. Use a <button>, or add role="button", tabindex="0" and a key handler (Enter / Space).' },
  'a11y-role-not-focusable': { wcag: '2.1.1 Keyboard', level: 'A', severity: 'HIGH', message: 'This element acts as a control (button, link, checkbox, tab …) but the keyboard cannot reach it. Use the real element, or add tabindex="0".' },
  'a11y-hover-only': { wcag: '2.1.1 Keyboard', level: 'A', severity: 'MEDIUM', message: 'Something happens on mouse hover (mouseover / mouseout), but not on keyboard focus (focus / blur). Keyboard users never see it. Add the same action on focus and blur.' },
  'a11y-positive-tabindex': { wcag: '2.4.3 Focus Order', level: 'A', severity: 'MEDIUM', message: 'tabindex is above 0, which changes the normal Tab order and confuses keyboard users. Use tabindex="0" (or -1), and order the elements in the code instead.' },
  'a11y-aria-hidden-on-focusable': { wcag: '4.1.2 Name, Role, Value', level: 'A', severity: 'HIGH', message: 'This element is hidden from screen readers (aria-hidden="true" or role="presentation") but can still get keyboard focus, so focus lands on something that says nothing. Remove the hiding, or take it out of the Tab order.' },
  'a11y-invalid-role': { wcag: '4.1.2 Name, Role, Value', level: 'A', severity: 'MEDIUM', message: 'This role is not a valid ARIA role (spelling?), so assistive technology ignores it. Use a valid role such as button, link, dialog, navigation or tab.' },
  'a11y-invalid-aria': { wcag: '4.1.2 Name, Role, Value', level: 'A', severity: 'MEDIUM', message: 'An aria-* attribute is wrong here: the name is misspelled, the value is not allowed, or this element / role does not support it. Assistive technology ignores or misreads it. Use a valid ARIA attribute and value for this element.' },
  'a11y-wrong-role-for-element': { wcag: '4.1.2 Name, Role, Value', level: 'A', severity: 'MEDIUM', message: 'The role does not match the element: an interactive element (button, link, field) was given a non-interactive role, or a plain element was given an interactive role without behaving like one. Screen readers announce the wrong thing. Use the element that fits, or remove the role.' },
  'a11y-role-missing-state': { wcag: '4.1.2 Name, Role, Value', level: 'A', severity: 'HIGH', message: 'This element has an ARIA role but not the attributes that role needs (e.g. aria-checked for a checkbox or switch, aria-valuenow for a slider), so screen reader users cannot hear its state or value. Add them, or use the real HTML element.' },
  'a11y-html-missing-lang': { wcag: '3.1.1 Language of Page', level: 'A', severity: 'HIGH', message: 'The page has no language (lang on <html>), so screen readers may read it in the wrong language. Add lang, e.g. <html lang="en">.' },
  'a11y-invalid-lang': { wcag: '3.1.1 Language of Page', level: 'A', severity: 'HIGH', message: 'The language is not a valid language code, so screen readers cannot use it. Use a code such as lang="en", "en-US", "ur" or "ar".' },
  'a11y-iframe-missing-title': { wcag: '4.1.2 Name, Role, Value', level: 'A', severity: 'MEDIUM', message: 'This iframe has no title, so screen reader users do not know what the embedded content is. Add title="…".' },
  'a11y-video-missing-captions': { wcag: '1.2.2 Captions (Prerecorded)', level: 'A', severity: 'MEDIUM', message: 'This video or audio has no captions track (<track kind="captions">), so deaf or hard-of-hearing users cannot follow what is said. Add captions. If it has no speech, this is a false alarm.' },
  'a11y-moving-text': { wcag: '2.2.2 Pause, Stop, Hide', level: 'A', severity: 'HIGH', message: '<marquee> or <blink> makes text move or flash, and users cannot stop it. Use normal text.' },
  'a11y-empty-heading': { wcag: '2.4.6 Headings and Labels', level: 'AA', severity: 'MEDIUM', message: 'This heading is empty. Screen reader users jump between headings to find their way, and an empty one says nothing. Put text in it, or remove it.' },
  'a11y-invalid-table-scope': { wcag: '1.3.1 Info and Relationships', level: 'A', severity: 'LOW', message: 'scope is used on a cell that is not a header cell (<th>), so screen readers get wrong table structure. Use scope only on <th> (scope="col" or "row").' },
  'a11y-invalid-autocomplete': { wcag: '1.3.5 Identify Input Purpose', level: 'AA', severity: 'LOW', message: 'The autocomplete value is not a valid one, so browsers and assistive tools cannot fill the field in. Use a standard value such as "email", "tel", "given-name", "street-address", "postal-code".' },
  // Also used for the HTML checker (axe-core): the same types as TestNexus's own rules (rules/a11y.yml).
  'a11y-page-missing-title': { wcag: '2.4.2 Page Titled', level: 'A', severity: 'MEDIUM', message: 'This page has no <title>. The title is the first thing a screen reader says and is shown in the browser tab. Add a short, unique <title>.' },
  'a11y-zoom-disabled': { wcag: '1.4.4 Resize Text', level: 'AA', severity: 'HIGH', message: 'The page blocks zooming (user-scalable=no or maximum-scale=1). People with low vision cannot enlarge the text. Remove these from the viewport meta tag.' },
  'a11y-meta-refresh': { wcag: '2.2.1 Timing Adjustable', level: 'A', severity: 'MEDIUM', message: 'The page reloads or redirects by itself after a delay (meta refresh). Users who read slowly or use a screen reader lose their place, and they cannot stop it. Remove the timed refresh, or let the user choose to refresh.' },
  'a11y-area-missing-alt': { wcag: '1.1.1 Non-text Content', level: 'A', severity: 'HIGH', message: 'This clickable area of an image map has no alt text, so screen reader users do not know where it goes. Add alt="…" that says where the link leads.' },
  'a11y-autoplay-with-sound': { wcag: '1.4.2 Audio Control', level: 'A', severity: 'MEDIUM', message: 'This video or audio plays by itself with sound. Sound that starts on its own makes it hard for screen reader users to hear their reader. Add muted, or let the user start it (with controls).' },
};

// Angular "elements-content": the element is in its message (<h2>, <a>, <button>).
const byElement = (message) => (/<h[1-6]\b/i.test(message) ? 'a11y-empty-heading' : /<a\b/i.test(message) ? 'a11y-link-without-name' : 'a11y-button-without-name');
// "interactive-supports-focus": with a role → a control the keyboard cannot reach; without → a click on a plain element.
const byRole = (message) => (/\brole\b/i.test(message) ? 'a11y-role-not-focusable' : 'a11y-click-without-keyboard');

// Rule name (without the checker's prefix) → TestNexus problem type.
const RULE_TYPE = {
  'alt-text': 'a11y-img-missing-alt',
  'img-redundant-alt': 'a11y-redundant-alt',
  'anchor-has-content': 'a11y-link-without-name',
  'anchor-ambiguous-text': 'a11y-unclear-link-text',
  'anchor-is-valid': 'a11y-link-used-as-button',
  'aria-activedescendant-has-tabindex': 'a11y-role-not-focusable',
  'aria-props': 'a11y-invalid-aria',
  'aria-proptypes': 'a11y-invalid-aria',
  'aria-unsupported-elements': 'a11y-invalid-aria',
  'role-supports-aria-props': 'a11y-invalid-aria',
  'valid-aria': 'a11y-invalid-aria',
  'aria-role': 'a11y-invalid-role',
  'autocomplete-valid': 'a11y-invalid-autocomplete',
  'click-events-have-key-events': 'a11y-click-without-keyboard',
  'no-static-element-interactions': 'a11y-click-without-keyboard',
  'no-noninteractive-element-interactions': 'a11y-click-without-keyboard',
  'interactive-supports-focus': byRole,
  'control-has-associated-label': 'a11y-button-without-name',
  'elements-content': byElement,
  'heading-has-content': 'a11y-empty-heading',
  'html-has-lang': 'a11y-html-missing-lang',
  'lang': 'a11y-invalid-lang',
  'iframe-has-title': 'a11y-iframe-missing-title',
  'label-has-associated-control': 'a11y-label-for-missing-field',
  'label-has-for': 'a11y-label-for-missing-field',
  'form-control-has-label': 'a11y-input-missing-label',
  'media-has-caption': 'a11y-video-missing-captions',
  'mouse-events-have-key-events': 'a11y-hover-only',
  'no-aria-hidden-on-focusable': 'a11y-aria-hidden-on-focusable',
  'no-role-presentation-on-focusable': 'a11y-aria-hidden-on-focusable',
  'no-distracting-elements': 'a11y-moving-text',
  'no-interactive-element-to-noninteractive-role': 'a11y-wrong-role-for-element',
  'no-noninteractive-element-to-interactive-role': 'a11y-wrong-role-for-element',
  'role-has-required-aria-props': 'a11y-role-missing-state',
  'role-has-required-aria': 'a11y-role-missing-state',
  'scope': 'a11y-invalid-table-scope',
  'table-scope': 'a11y-invalid-table-scope',
  'tabindex-no-positive': 'a11y-positive-tabindex',
};
// Which checker a rule id belongs to (shown in the note, never as a tool name in the problem itself).
const CHECKER = [['jsx-a11y/', 'React'], ['vuejs-accessibility/', 'Vue'], ['@angular-eslint/template/', 'Angular']];

// ESLint message → { type, ...T[type] } or null (rule not used / not mapped).
function typeOf(ruleId, message) {
  const c = CHECKER.find(([p]) => String(ruleId || '').startsWith(p));
  if (!c) return null;
  const to = RULE_TYPE[String(ruleId).slice(c[0].length)];
  const type = typeof to === 'function' ? to(String(message || '')) : to;
  return type && T[type] ? { type, framework: c[1], ...T[type] } : null;
}

// HTML checker (axe-core, the same engine and version as the website Accessibility tab) rule → TestNexus problem type.
// A rule with the same meaning as a TestNexus rule gets its type (shown once when both find it); any other axe rule
// keeps its own name ("a11y-" + axe rule), with the WCAG criterion and level from axe's own tags.
const AXE_TYPE = {
  'image-alt': 'a11y-img-missing-alt', 'input-image-alt': 'a11y-img-missing-alt', 'role-img-alt': 'a11y-img-missing-alt', 'svg-img-alt': 'a11y-img-missing-alt', 'object-alt': 'a11y-img-missing-alt',
  'area-alt': 'a11y-area-missing-alt',
  'label': 'a11y-input-missing-label', 'select-name': 'a11y-input-missing-label', 'aria-input-field-name': 'a11y-input-missing-label', 'aria-toggle-field-name': 'a11y-input-missing-label',
  'button-name': 'a11y-button-without-name', 'input-button-name': 'a11y-button-without-name', 'aria-command-name': 'a11y-button-without-name', 'summary-name': 'a11y-button-without-name',
  'link-name': 'a11y-link-without-name',
  'html-has-lang': 'a11y-html-missing-lang', 'html-lang-valid': 'a11y-invalid-lang', 'valid-lang': 'a11y-invalid-lang', 'html-xml-lang-mismatch': 'a11y-invalid-lang',
  'document-title': 'a11y-page-missing-title', 'frame-title': 'a11y-iframe-missing-title',
  'video-caption': 'a11y-video-missing-captions', 'no-autoplay-audio': 'a11y-autoplay-with-sound',
  'meta-refresh': 'a11y-meta-refresh', 'meta-viewport': 'a11y-zoom-disabled', 'marquee': 'a11y-moving-text', 'blink': 'a11y-moving-text',
  'aria-hidden-focus': 'a11y-aria-hidden-on-focusable', 'aria-roles': 'a11y-invalid-role', 'aria-required-attr': 'a11y-role-missing-state',
  'aria-allowed-attr': 'a11y-invalid-aria', 'aria-valid-attr': 'a11y-invalid-aria', 'aria-valid-attr-value': 'a11y-invalid-aria', 'aria-prohibited-attr': 'a11y-invalid-aria', 'aria-conditional-attr': 'a11y-invalid-aria',
  'autocomplete-valid': 'a11y-invalid-autocomplete',
};
const AXE_SEVERITY = { critical: 'HIGH', serious: 'HIGH', moderate: 'MEDIUM', minor: 'LOW' };
// axe violation → { type, wcag, level, severity, message }. tags "wcag111" → "1.1.1"; wcag2aa / 21aa / 22aa → level AA.
function axeTypeOf(ruleId, tags = [], impact, help, description) {
  const type = AXE_TYPE[ruleId];
  if (type && T[type]) return { type, ...T[type] };
  const nums = tags.map((t) => /^wcag(\d)(\d)(\d+)$/.exec(t)).filter(Boolean).map((m) => m[1] + '.' + m[2] + '.' + m[3]);
  return { type: 'a11y-' + ruleId, wcag: nums.join(' / ') || '—', level: tags.some((t) => /^wcag2\d?aa$/.test(t)) ? 'AA' : 'A',
    severity: AXE_SEVERITY[impact] || 'MEDIUM', message: [help, description].filter(Boolean).join('. ') };
}

module.exports = { TYPES: T, RULE_TYPE, typeOf, AXE_TYPE, axeTypeOf };
