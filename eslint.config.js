// eslint.config.js — ESLint flat config for lccjs (issue #1682).
//
// Rules: ESLint's recommended set only. Any rule beyond it needs Avi's confirmation first
// (issue #1682, step 5), so none is added here yet.
//
// Run: pnpm run lint
'use strict';

const js = require('@eslint/js');
const globals = require('globals');

// The few .js files written as ES modules (import/export). Everything else is CommonJS.
const ES_MODULE_FILES = [
  'src/browser/editor.js',
  'src/lang-lcc/index.js',
  'tests/helpers/grammarTokenizer.js',
  'tests/helpers/lezerParser.js',
];

module.exports = [
  {
    // Generated or installed code, not written by hand.
    ignores: [
      'node_modules/',
      'dist/', // webpack bundles (pnpm run build:browser)
      'docs/site/', // the generated Pages site (pnpm run build:site)
      'src/lang-lcc/lcc.js', // written by lezer-generator from lcc.grammar
      'src/lang-lcc/lcc.terms.js', // written by lezer-generator from lcc.grammar
    ],
  },

  js.configs.recommended,

  // Default: CommonJS code that runs in Node (src/, scripts/, tests/, experiments, configs).
  {
    files: ['**/*.js'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
  },

  {
    files: ES_MODULE_FILES,
    languageOptions: { sourceType: 'module' },
  },

  // Code that runs in the browser (bundled by webpack).
  {
    files: ['src/browser/**/*.js', 'src/lang-lcc/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['src/browser/lcc-worker.js'],
    languageOptions: { globals: { ...globals.worker } },
  },
  {
    // Injected into reveal-md slide pages; uses the page's Reveal when it is there.
    files: ['src/browser/lcc-injector.js'],
    languageOptions: { globals: { Reveal: 'readonly' } },
  },
  {
    // The Tampermonkey userscript: runs in the browser with the userscript manager's GM API.
    files: ['docs/userscript/**/*.js'],
    languageOptions: { globals: { ...globals.browser, ...globals.greasemonkey } },
  },

  // Jest tests: Jest's globals only. eslint-plugin-jest's rules are a proposal for Avi
  // (issue #1682, step 5), so the plugin is installed but its rules are not turned on.
  {
    files: ['tests/**/*.js'],
    languageOptions: { globals: { ...globals.jest } },
  },
  {
    files: ['tests/browser/**/*.js', 'tests/e2e/**/*.js'],
    languageOptions: { globals: { ...globals.browser } },
  },
];
