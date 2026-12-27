#!/usr/bin/env node
// Issue #1627 (added by Avi, 2026-12-27): runs every lettered demo (demos/demoA.a ..
// demoZ.a) with -r on LCC 6.3, LCC 6.5, lccjs and lccjs --plain-core, each in a fresh dir,
// all with the same stdin (STDIN below). Saves exit, stdout, .e hex, .bst text, like run.js.
// Usage: LCC63=... LCC65=... node demos.js [--out demos-results.json]
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const REPO = path.resolve(__dirname, '..', '..');
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : 'demos-results.json.gz';
for (const v of ['LCC63', 'LCC65']) if (!process.env[v]) { console.error(`set ${v}`); process.exit(2); }
const CLI = path.join(REPO, 'src/cli/lcc.js');
const TOOLS = { lcc63: [process.env.LCC63], lcc65: [process.env.LCC65], lccjs: [process.execPath, CLI], lccjsPlain: [process.execPath, CLI, '--plain-core'] };
// demoE: LCC 6.5 exits without reading all of stdin, so writing it can hit EPIPE; that is
// reported as exit 'error:EPIPE' and the program's output is still recorded.
const STDIN = 'Hello\n12\n7f\nA\nworld\n-3\n5\nB\nabc\n9\n';
const demos = fs.readdirSync(path.join(REPO, 'demos')).filter((f) => /^demo[A-Z]\.a$/.test(f)).sort();
const results = [];
for (const f of demos) {
  const rec = { id: f.replace(/\.a$/, ''), file: `demos/${f}` };
  for (const [tool, [cmd, ...pre]] of Object.entries(TOOLS)) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'd1627-'));
    fs.writeFileSync(path.join(d, 'name.nnn'), 'TestUser\n');
    fs.copyFileSync(path.join(REPO, 'demos', f), path.join(d, f));
    const r = spawnSync(cmd, [...pre, f, '-r'], { cwd: d, encoding: 'utf8', input: STDIN, timeout: 60000, killSignal: 'SIGKILL', maxBuffer: 256 << 20 });
    const base = f.replace(/\.a$/, '');
    const e = path.join(d, `${base}.e`); const bst = path.join(d, `${base}.bst`);
    const bstText = fs.existsSync(bst) ? fs.readFileSync(bst, 'utf8') : null;
    // Long outputs (demoJ prints ~850,000 lines on LCC) are stored as head + tail + sha256.
    const keep = (t) => (t.length > 8000 ? `${t.slice(0, 4000)}\n[... ${t.length - 8000} chars cut by demos.js ...]\n${t.slice(-4000)}` : t);
    const sha = require('crypto').createHash('sha256').update(r.stdout || '').digest('hex');
    rec[tool] = { exit: r.error ? `error:${r.error.code}` : r.status, stdoutLength: (r.stdout || '').length, stdoutSha256: sha, stdout: keep(r.stdout || ''), stderr: keep(r.stderr || ''),
      e: fs.existsSync(e) ? fs.readFileSync(e).toString('hex') : null,
      bstBanner: bstText ? bstText.split('\n')[0] : null, bstLength: bstText ? bstText.length : null,
      bstSha256: bstText ? require('crypto').createHash('sha256').update(bstText).digest('hex') : null,
      bst: bstText ? keep(bstText.split('\n').slice(1).join('\n')) : null };
    fs.rmSync(d, { recursive: true, force: true });
  }
  results.push(rec);
}
const git = spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim();
fs.writeFileSync(out, require('zlib').gzipSync(JSON.stringify({ meta: { at: new Date().toISOString(), lccjsCommit: git, stdin: STDIN, tools: { lcc63: process.env.LCC63, lcc65: process.env.LCC65 } }, results }, null, 1) + '\n', { level: 9 }));
console.log(`${results.length} demos -> ${out}`);
