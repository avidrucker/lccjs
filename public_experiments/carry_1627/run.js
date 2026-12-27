#!/usr/bin/env node
// Issue #1627: runs every case in cases.json with -r on LCC 6.3, LCC 6.5, lccjs (default
// core) and lccjs --plain-core, each in a fresh dir. Saves per tool: exit, stdout, the
// .e bytes (hex) and the .bst text (its first line, the banner with version and date, is
// kept separately). Usage: LCC63=... LCC65=... node run.js [--out results.json]
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const REPO = path.resolve(__dirname, '..', '..');
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'results.json.gz';
for (const v of ['LCC63', 'LCC65']) if (!process.env[v]) { console.error(`set ${v}`); process.exit(2); }
const CLI = path.join(REPO, 'src/cli/lcc.js');
const TOOLS = {
  lcc63: [process.env.LCC63], lcc65: [process.env.LCC65],
  lccjs: [process.execPath, CLI], lccjsPlain: [process.execPath, CLI, '--plain-core'],
};
const cases = require(path.resolve('cases.json'));
const results = [];
for (const c of cases) {
  const rec = { id: c.id, kind: c.kind, a: c.a, b: c.b, op: c.op };
  for (const [tool, [cmd, ...pre]] of Object.entries(TOOLS)) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'c1627-'));
    fs.writeFileSync(path.join(d, 'name.nnn'), 'TestUser\n');
    fs.writeFileSync(path.join(d, 't.a'), c.src);
    const r = spawnSync(cmd, [...pre, 't.a', '-r'], { cwd: d, encoding: 'utf8', input: '', timeout: 10000 });
    const e = path.join(d, 't.e'); const bst = path.join(d, 't.bst');
    const bstText = fs.existsSync(bst) ? fs.readFileSync(bst, 'utf8') : null;
    rec[tool] = {
      exit: r.status, stdout: r.stdout, stderr: r.stderr,
      e: fs.existsSync(e) ? fs.readFileSync(e).toString('hex') : null,
      bstBanner: bstText ? bstText.split('\n')[0] : null,
      bst: bstText ? bstText.split('\n').slice(1).join('\n') : null,
    };
    fs.rmSync(d, { recursive: true, force: true });
  }
  results.push(rec);
}
const git = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim();
fs.writeFileSync(out, require('zlib').gzipSync(JSON.stringify({ meta: { at: new Date().toISOString(), lccjsCommit: git, tools: { lcc63: process.env.LCC63, lcc65: process.env.LCC65 } }, results }, null, 1) + '\n', { level: 9 }));
console.log(`${results.length} cases -> ${out}`);
