#!/usr/bin/env node
// Runs every case in cases.js through the oracle (cuh63 `lcc`) and through
// LCC.js (`src/cli/lcc.js`), the same way: `lcc t.a` in a fresh temp dir that
// holds a name.nnn, stdin closed, 5 s timeout. Records, per tool:
//   status  exit code (null = killed by timeout)
//   eHex    the emitted t.e as hex (null = no .e written)
//   line    the line number in the first "Error on line N" message
//   message the diagnostic text (line after the echoed source line)
//   output  stdout with tool banners removed (program output, for kind:'run')
//
// Usage:
//   LCC_ORACLE=/abs/path/to/cuh63/lcc node probe.js            # oracle vs LCC.js
//   node probe.js --lccjs-only                                  # LCC.js baseline only
//   node probe.js --only A01,B09                                # a subset
//   node probe.js --out results.json                            # choose results file
//
// LCC_ORACLE can also be set in ../../.env.
// Exit code: 0 = ran; 2 = LCC_ORACLE missing (and --lccjs-only not given).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { cases } = require('./cases');

const REPO = path.resolve(__dirname, '..', '..');
const LCCJS_CLI = path.join(REPO, 'src/cli/lcc.js');
const TIMEOUT_MS = 5000;
const MAX_BUFFER = 1024 * 1024; // the oracle's debug dump can flood; cap it

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };

const lccjsOnly = flag('--lccjs-only');
const only = opt('--only') ? new Set(opt('--only').split(',')) : null;
const outFile = opt('--out') || path.join(__dirname, lccjsOnly ? 'results-lccjs-only.json' : 'results.json');

function readOracleFromEnvFile() {
  const envPath = path.join(REPO, '.env');
  if (!fs.existsSync(envPath)) return '';
  const m = fs.readFileSync(envPath, 'utf8').match(/^LCC_ORACLE=(.*)$/m);
  return m ? m[1].trim() : '';
}
const ORACLE = process.env.LCC_ORACLE || readOracleFromEnvFile();
if (!lccjsOnly && !ORACLE) {
  console.error('Set LCC_ORACLE (env or ../../.env) to the cuh63 lcc binary, or pass --lccjs-only.');
  process.exit(2);
}

// Lines either tool prints around the program's own output.
const BANNER = /^(Starting |lst file = |bst file = |=+ ?Output|Loading |Creating |Linking |\s*$)/;

function parseRun(res, dir, eName = 't.e') {
  const ePath = path.join(dir, eName);
  const eHex = fs.existsSync(ePath) ? fs.readFileSync(ePath).toString('hex') : null;
  const all = `${res.stdout || ''}\n${res.stderr || ''}`;
  const lines = all.split('\n');
  let line = null;
  let message = null;
  const errIdx = lines.findIndex((l) => /error/i.test(l));
  if (errIdx >= 0) {
    const m = lines[errIdx].match(/line (\d+)/i);
    line = m ? Number(m[1]) : null;
    // "Error on line N of f:" / echoed source / message  — fall back to the error line itself.
    message = (m ? lines[errIdx + 2] : lines[errIdx]) ?? null;
    if (message !== null) message = message.trim();
  }
  const output = (res.stdout || '').split('\n').filter((l) => !BANNER.test(l)).join('\n').trim();
  return {
    status: res.error && res.error.code === 'ETIMEDOUT' ? null : res.status,
    timedOut: !!(res.error && res.error.code === 'ETIMEDOUT'),
    eHex,
    line,
    message,
    output,
  };
}

// Multi-module case (`modules`: { 'm1.a': src, ... }): assemble each module,
// link the .o files (both tools write link.e), then for kind 'run' execute
// link.e. Exit codes are not trusted between steps (the oracle exits 1 after a
// successful .o assemble, OG bug #21); each step must leave its artifact.
// The record is the first step that left no artifact, else the last step;
// `step` names it and eHex is link.e.
function runModules(cmd, cmdArgs, c, dir) {
  const spawn = (files) => spawnSync(cmd, [...cmdArgs, ...files], {
    cwd: dir, encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER,
    input: c.stdin || '', killSignal: 'SIGKILL',
  });
  const names = Object.keys(c.modules);
  for (const [name, src] of Object.entries(c.modules)) fs.writeFileSync(path.join(dir, name), src);
  for (const name of names) {
    const res = spawn([name]);
    if (!fs.existsSync(path.join(dir, name.replace(/\.a$/, '.o')))) return { step: `assemble ${name}`, ...parseRun(res, dir, 'link.e') };
  }
  const link = spawn(names.map((n) => n.replace(/\.a$/, '.o')));
  const linked = { step: 'link', ...parseRun(link, dir, 'link.e') };
  if (linked.eHex === null || c.kind !== 'run') return linked;
  const run = parseRun(spawn(['link.e']), dir, 'link.e');
  return { ...run, step: 'run', eHex: linked.eHex };
}

function runTool(cmd, cmdArgs, c) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rev2612-'));
  try {
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
    if (c.modules) return runModules(cmd, cmdArgs, c, dir);
    fs.writeFileSync(path.join(dir, 't.a'), c.src);
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
    const res = spawnSync(cmd, [...cmdArgs, 't.a'], {
      cwd: dir, encoding: 'utf8', timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER,
      input: c.stdin || '', killSignal: 'SIGKILL',
    });
    return parseRun(res, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function compare(o, j, c) {
  const diffs = [];
  if ((o.eHex === null) !== (j.eHex === null)) diffs.push('ASSEMBLES');
  else if (o.eHex !== j.eHex) diffs.push('BYTES');
  if (o.status !== j.status) diffs.push('EXIT');
  if ((o.step || '') !== (j.step || '')) diffs.push('STEP');
  if (o.line !== j.line) diffs.push('ERR-LINE');
  if ((o.message || '') !== (j.message || '')) diffs.push('MESSAGE');
  if (c.kind === 'run' && o.output !== j.output) diffs.push('OUTPUT');
  return diffs;
}

const selected = cases.filter((c) => !only || only.has(c.id));
const results = [];
const short = (r) => (r.eHex === null ? `no .e (exit ${r.status})` : `${r.eHex.slice(-16)} (exit ${r.status})`);

for (const c of selected) {
  const lccjs = runTool(process.execPath, [LCCJS_CLI], c);
  const oracle = lccjsOnly ? null : runTool(ORACLE, [], c);
  const diffs = oracle ? compare(oracle, lccjs, c) : null;
  results.push({ id: c.id, group: c.group, kind: c.kind || 'asm', question: c.question, spec: c.spec, src: c.src, modules: c.modules, oracle, lccjs, diffs });

  if (oracle) {
    console.log(`${c.id} ${diffs.length ? 'DIFF ' + diffs.join(',') : 'SAME'}  ${c.question}`);
    if (diffs.length) {
      console.log(`     oracle: ${short(oracle)}${oracle.message ? '  msg: ' + oracle.message : ''}${c.kind === 'run' ? '  out: ' + JSON.stringify(oracle.output) : ''}`);
      console.log(`     lccjs : ${short(lccjs)}${lccjs.message ? '  msg: ' + lccjs.message : ''}${c.kind === 'run' ? '  out: ' + JSON.stringify(lccjs.output) : ''}`);
    }
  } else {
    console.log(`${c.id} ${short(lccjs)}${lccjs.message ? '  msg: ' + lccjs.message : ''}${c.kind === 'run' ? '  out: ' + JSON.stringify(lccjs.output) : ''}  | ${c.question}`);
  }
}

const meta = {
  generatedAt: new Date().toISOString(),
  oracle: lccjsOnly ? null : ORACLE,
  lccjsCommit: spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO, encoding: 'utf8' }).stdout.trim() || null,
  cases: selected.length,
  differing: lccjsOnly ? null : results.filter((r) => r.diffs.length).length,
};
fs.writeFileSync(outFile, JSON.stringify({ meta, results }, null, 2) + '\n');
console.log(`\n${meta.cases} cases${lccjsOnly ? '' : `, ${meta.differing} differ`}. Results: ${path.relative(process.cwd(), outFile)}`);
