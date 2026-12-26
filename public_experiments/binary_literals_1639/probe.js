#!/usr/bin/env node
// Issue #1639: runs every case in cases.js through LCC 6.3, LCC 6.5 and lccjs
// (src/cli/lcc.js) the same way: `lcc t.a` in a fresh temp dir holding a
// name.nnn, 5 s timeout. Records per tool: exit code, t.e bytes (hex), files
// written, the first error's line number and message, and (kind 'run') the
// program's output with tool banners removed.
//
// Usage:
//   LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node probe.js [--only A01,B02] [--out results.json]
//   node probe.js --lccjs-only            # no LCC binaries needed
//
// Output: a summary line per case on stdout, full records in the --out file
// (default results.json next to this script).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { cases } = require('./cases');

const REPO = path.resolve(__dirname, '..', '..');
const LCCJS_CLI = path.join(REPO, 'src/cli/lcc.js');
const TIMEOUT_MS = 5000;
const MAX_BUFFER = 1024 * 1024;

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const lccjsOnly = args.includes('--lccjs-only');
const only = opt('--only') ? new Set(opt('--only').split(',')) : null;
const outFile = opt('--out') || path.join(__dirname, lccjsOnly ? 'results-lccjs-only.json' : 'results.json');

const TOOLS = [];
if (!lccjsOnly) {
  for (const [name, env] of [['lcc63', 'LCC63'], ['lcc65', 'LCC65']]) {
    if (!process.env[env]) { console.error(`Set ${env} to the LCC binary, or pass --lccjs-only.`); process.exit(2); }
    TOOLS.push({ name, cmd: process.env[env], args: [] });
  }
}
TOOLS.push({ name: 'lccjs', cmd: process.execPath, args: [LCCJS_CLI] });

const BANNER = /^(Starting |lst file = |bst file = |=+ ?Output|Loading |Creating |Linking |\s*$)/;

function runTool(tool, c) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bin1639-'));
  try {
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
    fs.writeFileSync(path.join(dir, 't.a'), c.src);
    const res = spawnSync(tool.cmd, [...tool.args, 't.a'], {
      cwd: dir, encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, input: '', killSignal: 'SIGKILL',
    });
    const ePath = path.join(dir, 't.e');
    const eHex = fs.existsSync(ePath) ? fs.readFileSync(ePath).toString('hex') : null;
    const files = fs.readdirSync(dir).filter((f) => f !== 't.a' && f !== 'name.nnn').sort();
    const lines = `${res.stdout || ''}\n${res.stderr || ''}`.split('\n');
    let line = null; let message = null;
    const errIdx = lines.findIndex((l) => /error/i.test(l));
    if (errIdx >= 0) {
      const m = lines[errIdx].match(/line (\d+)/i);
      line = m ? Number(m[1]) : null;
      message = ((m ? lines[errIdx + 2] : lines[errIdx]) ?? '').trim() || null;
    }
    const output = (res.stdout || '').split('\n').filter((l) => !BANNER.test(l)).join('\n').trim();
    const timedOut = !!(res.error && res.error.code === 'ETIMEDOUT');
    return { status: timedOut ? null : res.status, timedOut, eHex, files, line, message, output, raw: `${res.stdout || ''}${res.stderr ? '\n[stderr]\n' + res.stderr : ''}` };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Compared fields: exit code, whether a .e exists and its bytes, error line, error message, and output for 'run'.
function key(r, c) {
  return JSON.stringify([r.status, r.eHex, r.line, r.message, c.kind === 'run' ? r.output : null]);
}
const short = (r) => `${r.eHex === null ? 'no .e' : r.eHex.slice(-12)} exit ${r.status}${r.line ? ' line ' + r.line : ''}${r.message ? ' "' + r.message + '"' : ''}`;

const results = [];
for (const c of cases.filter((x) => !only || only.has(x.id))) {
  const rec = { id: c.id, group: c.group, kind: c.kind || 'asm', question: c.question, src: c.src };
  for (const t of TOOLS) rec[t.name] = runTool(t, c);
  if (!lccjsOnly) {
    rec.lcc63EqualsLcc65 = key(rec.lcc63, c) === key(rec.lcc65, c);
    rec.lccjsEqualsLcc65 = key(rec.lccjs, c) === key(rec.lcc65, c);
    const tag = `${rec.lcc63EqualsLcc65 ? '' : '[6.3!=6.5] '}${rec.lccjsEqualsLcc65 ? 'SAME' : 'DIFF'}`;
    console.log(`${c.id} ${tag}  ${c.question}`);
    console.log(`     6.5  : ${short(rec.lcc65)}${c.kind === 'run' ? '  out ' + JSON.stringify(rec.lcc65.output) : ''}`);
    if (!rec.lcc63EqualsLcc65) console.log(`     6.3  : ${short(rec.lcc63)}`);
    if (!rec.lccjsEqualsLcc65) console.log(`     lccjs: ${short(rec.lccjs)}${c.kind === 'run' ? '  out ' + JSON.stringify(rec.lccjs.output) : ''}`);
  } else {
    console.log(`${c.id} lccjs: ${short(rec.lccjs)}  | ${c.question}`);
  }
  results.push(rec);
}
const meta = {
  generatedAt: new Date().toISOString(),
  tools: Object.fromEntries(TOOLS.map((t) => [t.name, t.cmd === process.execPath ? 'src/cli/lcc.js' : t.cmd])),
  lccjsCommit: spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim() || null,
  cases: results.length,
  lccjsDiffers: lccjsOnly ? null : results.filter((r) => !r.lccjsEqualsLcc65).length,
  lcc63DiffersFrom65: lccjsOnly ? null : results.filter((r) => !r.lcc63EqualsLcc65).length,
};
fs.writeFileSync(outFile, JSON.stringify({ meta, results }, null, 2) + '\n');
console.log(`\n${meta.cases} cases; lccjs differs from 6.5 in ${meta.lccjsDiffers}; 6.3 differs from 6.5 in ${meta.lcc63DiffersFrom65}. Results: ${path.relative(process.cwd(), outFile)}`);
