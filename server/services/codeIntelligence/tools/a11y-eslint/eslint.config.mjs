// TestNexus Code scans · Accessibility: the official accessibility checkers of each framework, run by ESLint on the
// scanning server (installed by install.sh into CI_A11Y_TOOLS, default $HOME/tn-tools/a11y-eslint).
//   React / Next.js (.jsx .tsx .js)  → eslint-plugin-jsx-a11y
//   Vue / Nuxt (.vue)                → eslint-plugin-vuejs-accessibility
//   Angular (templates in .html and inline templates in *.component.ts, only in an Angular project) → @angular-eslint
// Only the rules that check a WCAG A / AA success criterion are on (see a11yEslintMap.js); "best practice only" rules
// (autofocus, accesskey, redundant roles …) are off, so every problem shown is a WCAG A / AA problem.
// This file is TestNexus's own: the repository's own ESLint configuration and plugins are never loaded or run.
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';

const toolsDir = process.env.CI_A11Y_TOOLS || path.join(os.homedir(), 'tn-tools', 'a11y-eslint');
const load = createRequire(path.join(toolsDir, 'package.json'));
const jsxA11y = load('eslint-plugin-jsx-a11y');
const vueA11y = load('eslint-plugin-vuejs-accessibility');
const vueParser = load('vue-eslint-parser');
const tsParser = load('@typescript-eslint/parser');
const ngTemplate = load('@angular-eslint/eslint-plugin-template');
const ngParser = load('@angular-eslint/template-parser');
const angular = process.env.TN_A11Y_ANGULAR === '1';

const REACT_RULES = ['alt-text', 'anchor-ambiguous-text', 'anchor-has-content', 'anchor-is-valid', 'aria-activedescendant-has-tabindex',
  'aria-props', 'aria-proptypes', 'aria-role', 'aria-unsupported-elements', 'autocomplete-valid', 'click-events-have-key-events',
  'control-has-associated-label', 'heading-has-content', 'html-has-lang', 'iframe-has-title', 'img-redundant-alt', 'interactive-supports-focus',
  'label-has-associated-control', 'lang', 'media-has-caption', 'mouse-events-have-key-events', 'no-aria-hidden-on-focusable',
  'no-distracting-elements', 'no-interactive-element-to-noninteractive-role', 'no-noninteractive-element-interactions',
  'no-noninteractive-element-to-interactive-role', 'no-static-element-interactions', 'role-has-required-aria-props',
  'role-supports-aria-props', 'scope', 'tabindex-no-positive'];
const VUE_RULES = ['alt-text', 'anchor-has-content', 'aria-props', 'aria-role', 'aria-unsupported-elements', 'click-events-have-key-events',
  'form-control-has-label', 'heading-has-content', 'iframe-has-title', 'interactive-supports-focus', 'label-has-for', 'media-has-caption',
  'mouse-events-have-key-events', 'no-aria-hidden-on-focusable', 'no-distracting-elements', 'no-role-presentation-on-focusable',
  'no-static-element-interactions', 'role-has-required-aria-props', 'tabindex-no-positive'];
const ANGULAR_RULES = ['alt-text', 'click-events-have-key-events', 'elements-content', 'interactive-supports-focus', 'label-has-associated-control',
  'mouse-events-have-key-events', 'no-distracting-elements', 'role-has-required-aria', 'table-scope', 'valid-aria'];
// The options of the framework's own recommended setting are kept; the rule is turned on as an error.
const on = (prefix, names, recommended = {}) => Object.fromEntries(names.map((n) => {
  const r = recommended[prefix + '/' + n];
  return [prefix + '/' + n, Array.isArray(r) ? ['error', ...r.slice(1)] : 'error'];
}));
const vueRecommended = Object.assign({}, ...vueA11y.configs['flat/recommended'].map((c) => c.rules || {}));

const config = [
  { ignores: ['**/node_modules/**', '**/vendor/**', '**/dist/**', '**/build/**', '**/.next/**', '**/.nuxt/**', '**/out/**', '**/coverage/**', '**/*.min.js'] },
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
  {
    files: ['**/*.jsx', '**/*.js', '**/*.mjs', '**/*.cjs'],
    plugins: { 'jsx-a11y': jsxA11y },
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } } },
    rules: on('jsx-a11y', REACT_RULES, jsxA11y.flatConfigs.recommended.rules),
  },
  {
    files: ['**/*.tsx'],
    plugins: { 'jsx-a11y': jsxA11y },
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true }, sourceType: 'module' } },
    rules: on('jsx-a11y', REACT_RULES, jsxA11y.flatConfigs.recommended.rules),
  },
  // Plain TypeScript has no JSX (and "<Type>value" would not parse with JSX on): read only for Angular inline templates.
  {
    files: ['**/*.ts', '**/*.mts', '**/*.cts'],
    languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: false }, sourceType: 'module' } },
  },
  {
    files: ['**/*.vue'],
    plugins: { 'vuejs-accessibility': vueA11y },
    languageOptions: { parser: vueParser, parserOptions: { parser: tsParser, ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } } },
    rules: on('vuejs-accessibility', VUE_RULES, vueRecommended),
  },
];
if (angular) {
  config.push(
    // Inline templates (template: `…`) of Angular components are read as templates too.
    { files: ['**/*.component.ts'], processor: ngTemplate.processors['extract-inline-html'] },
    {
      files: ['**/*.html'],
      plugins: { '@angular-eslint/template': ngTemplate },
      languageOptions: { parser: ngParser },
      rules: on('@angular-eslint/template', ANGULAR_RULES),
    },
  );
}
export default config;
