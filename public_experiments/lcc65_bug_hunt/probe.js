#!/usr/bin/env node
// Issue #1695: run probe cases on LCC 6.5, LCC 6.3 and lccjs, the same way for each.
// A case: { id, area, claim, src (t.a text) | files {name: text}, args (default ['t.a']),
//           stdin (default ''), pre ([[args]...] run first, e.g. to build .o files) }.
// Each case runs in a fresh temp dir holding name.nnn. Recorded per tool: exit code,
// stdout, stderr, every file created (name + hex bytes for .e/.o).
// Usage: LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node probe.js <cases-file.js> [--out file.json] [--only id,id]
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const REPO = path.resolve(__dirname, '..', '..');
const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const casesFile = path.resolve(args[0]);
const { cases } = require(casesFile);
const only = opt('--only') ? new Set(opt('--only').split(',')) : null;
const outFile = opt('--out') || casesFile.replace(/\.js$/, '.results.json');
for (const v of ['LCC63', 'LCC65']) if (!process.env[v]) { console.error(`set ${v}`); process.exit(2); }
const TOOLS = { lcc65: [process.env.LCC65], lcc63: [process.env.LCC63], lccjs: [process.execPath, path.join(REPO, 'src/cli/lcc.js')] };
function run(tool, a, cwd, stdin) {
  const [cmd, ...pre] = TOOLS[tool];
  const r = spawnSync(cmd, [...pre, ...a], { cwd, encoding: 'utf8', input: stdin, timeout: 5000, maxBuffer: 1 << 20, killSignal: 'SIGKILL' });
  // Output is capped so a runaway program (e.g. an infinite loop trace) can't bloat the results.
  const cap = (t) => (t.length > 20000 ? `${t.slice(0, 20000)}\n[... ${t.length - 20000} more chars cut by probe.js]` : t);
  return { exit: r.error ? `error:${r.error.code}` : r.status, stdout: cap(r.stdout || ''), stderr: cap(r.stderr || '') };
}
const rows = [];
for (const c of cases.filter((x) => !only || only.has(x.id))) {
  const rec = { id: c.id, area: c.area, claim: c.claim, args: c.args || ['t.a'], stdin: c.stdin || '', files: c.files || { 't.a': c.src }, pre: c.pre || [] };
  for (const tool of Object.keys(TOOLS)) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'h1695-'));
    fs.writeFileSync(path.join(d, 'name.nnn'), 'TestUser\n');
    for (const [f, t] of Object.entries(rec.files)) fs.writeFileSync(path.join(d, f), t);
    for (const p of rec.pre) run(tool, p, d, '');
    const before = new Set(fs.readdirSync(d));
    const r = run(tool, rec.args, d, rec.stdin);
    const created = {};
    for (const f of fs.readdirSync(d).filter((x) => !before.has(x)).sort()) {
      created[f] = /\.(e|o)$/.test(f) ? fs.readFileSync(path.join(d, f)).toString('hex') : `${fs.statSync(path.join(d, f)).size} bytes`;
    }
    rec[tool] = { ...r, created };
    fs.rmSync(d, { recursive: true, force: true });
  }
  rows.push(rec);
}
const meta = { generatedAt: new Date().toISOString(), tools: { lcc65: process.env.LCC65, lcc63: process.env.LCC63, lccjs: 'src/cli/lcc.js' },
  lccjsCommit: spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim(), cases: rows.length };
fs.writeFileSync(outFile, JSON.stringify({ meta, results: rows }, null, 1) + '\n');
console.log(`${rows.length} cases -> ${path.relative(process.cwd(), outFile)}`);
