// scripts/error-id-scan.js — finds every place in src/ that reports an error, and the ID
// each one carries (issue #1738). Used by tests/new/error-ids.all-src.spec.js (the guard)
// and public_experiments/error_id_audit_1738/ (the audit).
//
// Parses each file with espree (ESLint's parser) and records each error-reporting call:
//   new <any class named *Error>(msg, {id})  id from the options object
//   new Error(msg)                           no id mechanism (internal self-checks)
//   this.error / failAssembly / unlocatedError / abortAssembly / createAssemblyError
//                                            assembler: explicit id arg, else registry lookup
//                                            linker: 3rd arg is the id
//   this.raiseRuntimeError(x)                only when x is not a `new …Error(...)` (counted above)
//   cliErrorExit(msg, code, explainKey, id)  4th arg
//   cliWrappedErrorExit(prefix, err)         the id travels on err
//   fatalExit(msg)                           ends the process; no id parameter
//   console.error(...)                       a printed diagnostic; no id parameter
'use strict';

const fs = require('fs');
const path = require('path');
const espree = require(require.resolve('espree', { paths: [require.resolve('eslint')] }));

// Written by lezer-generator, not by hand (same ignore as eslint.config.js).
const GENERATED = new Set(['src/lang-lcc/lcc.js', 'src/lang-lcc/lcc.terms.js']);
const ASM_HELPERS = new Set(['error', 'failAssembly', 'unlocatedError', 'abortAssembly', 'createAssemblyError']);

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return files(p);
    return /\.js$/.test(e.name) ? [p] : [];
  });
}

function text(node) {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral') return node.quasis.map((q) => q.value.cooked).join('${…}');
  return null; // built at run time
}
function idFromOptions(node) {
  if (!node || node.type !== 'ObjectExpression') return { id: null, how: node ? 'options not a literal object' : 'no options' };
  const p = node.properties.find((q) => q.key && (q.key.name === 'id' || q.key.value === 'id'));
  if (!p) return { id: null, how: 'options without id' };
  return p.value.type === 'Literal' ? { id: p.value.value, how: 'options.id' } : { id: '(dynamic)', how: 'options.id (dynamic)' };
}
function argId(node) {
  if (!node) return null;
  if (node.type === 'Literal') return node.value;
  return '(dynamic)';
}
function calleeName(c) {
  if (c.type === 'Identifier') return c.name;
  if (c.type === 'MemberExpression' && !c.computed) {
    const obj = c.object.type === 'ThisExpression' ? 'this' : c.object.type === 'Identifier' ? c.object.name : '?';
    return `${obj}.${c.property.name}`;
  }
  return '?';
}
function walk(node, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node);
  for (const k of Object.keys(node)) {
    const v = node[k];
    if (Array.isArray(v)) v.forEach((c) => walk(c, visit));
    else if (v && typeof v.type === 'string') walk(v, visit);
  }
}

/**
 * Every error-reporting site under `<root>/src`.
 * @param {string} root A directory containing `src/`.
 * @param {object} [options]
 * @param {(message: string) => string|null} [options.lookupErrorId] Assembler message → ID
 *   (default: `<root>/src/utils/errorIds.js`'s `lookupErrorId`).
 * @returns {{file: string, line: number, kind: string, message: string|null,
 *   id: string|null, how: string}[]} Sorted by file, then line.
 */
function scanErrorSites(root, options = {}) {
  const lookupErrorId = options.lookupErrorId || require(path.join(root, 'src/utils/errorIds')).lookupErrorId;
  const sites = [];
  for (const abs of files(path.join(root, 'src'))) {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    if (GENERATED.has(rel)) continue;
    const src = fs.readFileSync(abs, 'utf8');
    let ast;
    try {
      ast = espree.parse(src, { ecmaVersion: 'latest', sourceType: /^\s*(import|export)\s/m.test(src) ? 'module' : 'script', loc: true });
    } catch (e) {
      sites.push({ file: rel, line: e.lineNumber, kind: 'PARSE-FAILURE', message: e.message, id: null, how: 'n/a' });
      continue;
    }
    const isAssembler = /assembler(plus)?\.js$/.test(rel);
    const isLinker = /linker\.js$/.test(rel);
    walk(ast, (n) => {
      const line = n.loc && n.loc.start.line;
      if (n.type === 'NewExpression' && n.callee.type === 'Identifier' && /Error$/.test(n.callee.name) && n.callee.name !== 'TypeError' && n.callee.name !== 'RangeError') {
        const msg = text(n.arguments[0]);
        if (n.callee.name === 'Error') { sites.push({ file: rel, line, kind: 'new Error', message: msg, id: null, how: 'plain Error: no id field' }); return; }
        const { id, how } = idFromOptions(n.arguments[1]);
        sites.push({ file: rel, line, kind: `new ${n.callee.name}`, message: msg, id, how });
        return;
      }
      if (n.type !== 'CallExpression') return;
      const name = calleeName(n.callee);
      const a = n.arguments;
      if (isAssembler && name.startsWith('this.') && ASM_HELPERS.has(name.slice(5))) {
        const msg = text(a[0]);
        const explicit = name === 'this.error' ? argId(a[3]) : null;
        const looked = msg !== null ? lookupErrorId(msg) : null;
        sites.push({ file: rel, line, kind: `assembler ${name}`, message: msg, id: explicit || looked, how: explicit ? 'explicit id arg' : looked ? 'registry lookup of the message' : msg === null ? 'message built at run time' : 'message not in registry' });
      } else if (isLinker && name === 'this.error') {
        sites.push({ file: rel, line, kind: 'linker this.error', message: text(a[0]), id: argId(a[2]), how: '3rd arg (thrown error drops it: issue #1734)' });
      } else if (name === 'this.raiseRuntimeError' && !(a[0] && a[0].type === 'NewExpression')) {
        sites.push({ file: rel, line, kind: 'raiseRuntimeError(value)', message: text(a[0]), id: a[0] && a[0].type === 'Identifier' ? '(passes through)' : null, how: a[0] && a[0].type === 'Identifier' ? 'rethrows a caught error' : 'wrapped as InterpreterRuntimeError without id' });
      } else if (name === 'cliErrorExit') {
        sites.push({ file: rel, line, kind: 'cliErrorExit', message: text(a[0]), id: argId(a[3]), how: '4th arg' });
      } else if (name === 'cliWrappedErrorExit') {
        sites.push({ file: rel, line, kind: 'cliWrappedErrorExit', message: text(a[0]), id: '(passes through)', how: 'id travels on the error' });
      } else if (name === 'fatalExit') {
        sites.push({ file: rel, line, kind: 'fatalExit', message: text(a[0]), id: null, how: 'no id parameter' });
      } else if (name === 'console.error') {
        sites.push({ file: rel, line, kind: 'console.error', message: text(a[0]), id: null, how: 'printed; no id parameter' });
      }
    });
  }
  return sites.sort((x, y) => x.file.localeCompare(y.file) || x.line - y.line);
}

/** True for internal self-checks (a bug in lccjs's own tables), not a user's error. */
function isInternal(site) {
  return site.kind === 'new Error' || site.file === 'src/utils/cliExit.js';
}

/** Stable key for a site, without its line number (lines move; messages don't). */
function siteKey(site) {
  return `${site.file} | ${site.kind} | ${site.message == null ? '(built at run time)' : site.message}`;
}

module.exports = { scanErrorSites, isInternal, siteKey };
