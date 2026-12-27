#!/usr/bin/env node
// Issue #1669: what `-o` does in LCC 6.3, LCC 6.5 and lccjs.
// Each case runs in a fresh dir holding name.nnn and the programs/ files. `setup` commands
// run first (same tool, output ignored); then the case command is run and recorded:
// exit code, stdout, stderr, and every file created or changed (by name).
// Usage: LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node probe.js [--out results.json]
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const HERE = __dirname; const REPO = path.resolve(HERE, '..', '..');
const TOOLS = { lcc63: [process.env.LCC63], lcc65: [process.env.LCC65], lccjs: [process.execPath, path.join(REPO, 'src/cli/lcc.js')] };
const CASES = [
  // [id, setup commands, case command]
  ['a-none', [], ['c.a']],
  ['a-sep', [], ['c.a', '-o', 'out.e']],
  ['a-attached', [], ['c.a', '-oout.e']],
  ['a-before-input', [], ['-o', 'out.e', 'c.a']],
  ['a-noext', [], ['c.a', '-o', 'out']],
  ['a-noext-attached', [], ['c.a', '-oout']],
  ['a-otherext', [], ['c.a', '-o', 'out.x']],
  ['a-twice', [], ['c.a', '-o', 'one.e', '-o', 'two.e']],
  ['a-missing', [], ['c.a', '-o']],
  ['a-missing-before', [], ['-o', 'c.a']],
  ['a-flag-as-name', [], ['c.a', '-o', '-r']],
  ['a-with-r', [], ['c.a', '-o', 'out.e', '-r']],
  ['e-sep', [['c.a']], ['c.e', '-o', 'out.e']],
  ['e-attached', [['c.a']], ['c.e', '-oout.e']],
  ['obj-none', [], ['m2.a']],
  ['obj-sep', [], ['m2.a', '-o', 'out.o']],
  ['obj-attached', [], ['m2.a', '-oout.o']],
  ['link-none', [['m1.a'], ['m2.a']], ['m1.o', 'm2.o']],
  ['link-sep', [['m1.a'], ['m2.a']], ['m1.o', 'm2.o', '-o', 'prog.e']],
  ['link-attached', [['m1.a'], ['m2.a']], ['m1.o', 'm2.o', '-oprog.e']],
  ['link-noext', [['m1.a'], ['m2.a']], ['m1.o', 'm2.o', '-o', 'prog']],
  ['link-missing', [['m1.a'], ['m2.a']], ['m1.o', 'm2.o', '-o']],
];
const outFile = (() => { const i = process.argv.indexOf('--out'); return i > 0 ? process.argv[i + 1] : path.join(HERE, 'results.json'); })();
function run(tool, args, cwd) {
  const [cmd, ...pre] = TOOLS[tool];
  const r = spawnSync(cmd, [...pre, ...args], { cwd, encoding: 'utf8', input: '', timeout: 5000, maxBuffer: 1 << 20, killSignal: 'SIGKILL' });
  return { exit: r.error ? 'timeout' : r.status, stdout: (r.stdout || '').trimEnd(), stderr: (r.stderr || '').trimEnd() };
}
const snap = (d) => Object.fromEntries(fs.readdirSync(d).map((f) => [f, fs.readFileSync(path.join(d, f)).toString('hex')]));
const rows = [];
for (const [id, setup, args] of CASES) {
  for (const tool of Object.keys(TOOLS)) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'o1669-'));
    fs.writeFileSync(path.join(d, 'name.nnn'), 'TestUser\n');
    for (const f of fs.readdirSync(path.join(HERE, 'programs'))) fs.copyFileSync(path.join(HERE, 'programs', f), path.join(d, f));
    for (const s of setup) run(tool, s, d);
    for (const f of fs.readdirSync(d)) if (/\.(lst|bst)$/.test(f)) fs.rmSync(path.join(d, f));
    const before = snap(d);
    const r = run(tool, args, d);
    const after = snap(d);
    const created = Object.keys(after).filter((f) => !(f in before)).sort();
    const changed = Object.keys(after).filter((f) => f in before && before[f] !== after[f]).sort();
    rows.push({ id, args: args.join(' '), tool, ...r, created, changed });
    fs.rmSync(d, { recursive: true, force: true });
  }
}
fs.writeFileSync(outFile, JSON.stringify(rows, null, 1) + '\n');
console.log(`${rows.length} runs -> ${path.relative(process.cwd(), outFile)}`);
