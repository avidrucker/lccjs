// Issue #1738 — runtime recorder. Loaded two ways while the full test suite runs:
//   * as a Jest setupFile (patches the errors/cliExit modules in each test file's registry)
//   * via NODE_OPTIONS=--require for every node child process the tests spawn (the real CLI)
// It records every LccError-family error at construction (class, message, id, explainKey)
// and every cliErrorExit / cliWrappedErrorExit / fatalExit call, appending JSON lines to
// $ERROR_AUDIT_OUT. It changes no behavior: the recorded value is stored and returned as usual.
'use strict';
const fs = require('fs');
const path = require('path');
const OUT = process.env.ERROR_AUDIT_OUT;
const SRC = path.resolve(__dirname, '..', '..', 'src');
if (OUT) {
  // Fuzz suites raise errors by the hundred thousand, so keep no references: each
  // distinct (kind, class, message with digits masked, id) is written once.
  const seen = new Set();
  let pending = [];
  const keyOf = (r) => [r.kind, r.class || '', String(r.message).replace(/[0-9]+/g, '#').slice(0, 200), r.id || ''].join('|');
  const flush = () => {
    if (!pending.length) return;
    const batch = pending; pending = [];
    const out = [];
    for (const item of batch) {
      const e = item.err;
      const r = e ? { kind: 'error', class: e.constructor && e.constructor.name, message: e.message, id: e.id || null, explainKey: e.explainKey || null } : item;
      const k = keyOf(r);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(JSON.stringify(r));
    }
    if (out.length) fs.appendFileSync(OUT, out.join('\n') + '\n');
  };
  let scheduled = false; // at most one queued flush: a long synchronous loop can raise millions of errors
  const recorded = { push: (x) => { pending.push(x); if (pending.length > 5000) flush(); } };
  process.on('exit', flush);
  const patchErrors = (mod) => {
    if (!mod || !mod.LccError || mod.LccError.prototype.__audit) return;
    Object.defineProperty(mod.LccError.prototype, '__audit', { value: true });
    // LccError's constructor always assigns this.name; record the error there, and write it
    // out on a microtask, after the constructor has also set id/explainKey.
    Object.defineProperty(mod.LccError.prototype, 'name', {
      configurable: true,
      get() { return this.__name; },
      set(v) { Object.defineProperty(this, '__name', { value: v, writable: true, configurable: true }); recorded.push({ err: this }); if (!scheduled) { scheduled = true; Promise.resolve().then(() => { scheduled = false; flush(); }); } },
    });
  };
  const patchCliExit = (mod) => {
    if (!mod || mod.__audit) return;
    Object.defineProperty(mod, '__audit', { value: true });
    for (const name of ['cliErrorExit', 'cliWrappedErrorExit', 'fatalExit']) {
      const orig = mod[name];
      if (typeof orig !== 'function') continue;
      mod[name] = function (...args) {
        const rec = { kind: name, message: name === 'cliWrappedErrorExit' ? `${args[0]} ${args[1] && args[1].message}` : String(args[0]),
          id: name === 'cliErrorExit' ? (args[3] || null) : name === 'cliWrappedErrorExit' ? ((args[1] && args[1].id) || null) : null };
        recorded.push(rec); flush();
        return orig.apply(this, args);
      };
    }
  };
  // Jest: patch now (same module registry as the test file that loads this setupFile).
  if (typeof jest !== 'undefined') {
    patchErrors(require(path.join(SRC, 'utils/errors')));
    patchCliExit(require(path.join(SRC, 'utils/cliExit')));
  } else {
    // Plain node (CLI child processes): patch each module when it's first loaded.
    const Module = require('module');
    const load = Module._load;
    Module._load = function (request, parent, isMain) {
      const m = load.apply(this, arguments);
      try {
        const file = Module._resolveFilename(request, parent, isMain);
        if (file === path.join(SRC, 'utils/errors.js')) patchErrors(m);
        if (file === path.join(SRC, 'utils/cliExit.js')) patchCliExit(m);
      } catch { /* not a resolvable file */ }
      return m;
    };
  }
}
