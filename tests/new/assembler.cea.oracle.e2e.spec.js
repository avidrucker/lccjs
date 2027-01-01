// tests/new/assembler.cea.oracle.e2e.spec.js
//
// Issue #1770: do LCC 6.3, LCC 6.5 and lccjs assemble and run `cea` identically?
//
// `cea dr, imm5` ("compute effective address") puts fp + imm5 in dr. lccjs encodes it by
// calling the `add` encoder with 'fp' inserted (src/core/assembler.js, assembleCEA), i.e.
// as `add dr, fp, imm5`. LCC 6.3 and 6.5 don't document `cea` anywhere in their packages,
// so their observed behavior is the reference. It's the default expectation, not
// automatically the spec: where LCC's behavior looks like a bug, gap or unclear usage,
// that goes to its own concern ticket (issue #1767 correction comment).
//
// Case groups (each compared on exit status, .e bytes, and the program's printed output):
//   dr      destination r0-r7, fp, sp, lr
//   imm     every imm5 value -16..15
//   form    immediate spellings: hex, negative hex, binary, character literals
//   range   out-of-range immediates (expected: rejected)
//   operand wrong operand counts and kinds (no control arm)
// Known differences from LCC 6.5 are listed in KNOWN_DIFFERENCES, each with its issue.
//   run     cea then dout, so the computed value (fp + imm5) is compared
// Control arm: `add dr, fp, imm` (lccjs's documented equivalent). Prove arm: `cea dr, imm`.
//
// Goldens: tests/goldens/cea/lcc-6.3 and lcc-6.5. Refresh (needs both binaries):
//   GOLDEN_AUTO_UPDATE=1 LCC_ORACLE_63=/opt/cuh63/lcc LCC_ORACLE_65=/opt/cuh/lcc \
//     pnpm exec jest --runInBand tests/new/assembler.cea.oracle.e2e.spec.js

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { cfg } = require('../helpers/env');
const { checkBanner } = require('../helpers/oracleVersion');

const CLI = path.join(__dirname, '../../src/cli/lcc.js');
const GOLDEN_ROOT = path.resolve(__dirname, '../goldens/cea');
const VERSIONS = ['6.3', '6.5'];
const ORACLE_ENV = { '6.3': 'LCC_ORACLE_63', '6.5': 'LCC_ORACLE_65' };

// ---------------------------------------------------------------- cases

const CASES = [];
// A paired case: the same operands as `cea dr, imm` (prove) and `add dr, fp, imm` (control).
function pair(group, key, dr, imm, tail = ['halt']) {
  const body = (instr) => [instr, ...tail].map((l) => ` ${l}`).join('\n') + '\n';
  CASES.push({ id: `${group}:${key}:cea`, group, key, arm: 'prove', src: body(`cea ${dr}, ${imm}`) });
  CASES.push({ id: `${group}:${key}:add`, group, key, arm: 'control', src: body(`add ${dr}, fp, ${imm}`) });
}

for (const dr of ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'fp', 'sp', 'lr']) pair('dr', dr, dr, 1);
for (let v = -16; v <= 15; v++) pair('imm', String(v), 'r1', v);
for (const imm of ['0x3', '0xF', '0xf', '0x0', '-0x3', '-0x10', '0b11', '-0b11', "'\\n'", "'\\t'", "' '", "'A'"]) pair('form', imm, 'r1', imm);
for (const imm of ['16', '-17', '100', '-100', '0x10', '-0x11']) pair('range', imm, 'r1', imm);
for (const [key, dr, imm] of [['r0,0', 'r0', 0], ['r0,-1', 'r0', -1], ['r3,15', 'r3', 15], ['r4,-16', 'r4', -16], ['r2,7', 'r2', 7]]) {
  pair('run', key, dr, imm, [`dout ${dr}`, 'nl', 'halt']);
}
for (const [key, line] of [
  ['no-operands', 'cea'], ['one-operand', 'cea r0'], ['three-operands', 'cea r0, 3, 4'],
  ['imm-first', 'cea 3, r0'], ['register-imm', 'cea r0, r1'], ['alias-imm', 'cea r0, fp'],
  ['label-imm', 'cea r0, x'],
]) {
  CASES.push({ id: `operand:${key}:cea`, group: 'operand', key, arm: 'direct', src: ` ${line}\n halt\nx: .word 2\n` });
}
const GROUPS = ['dr', 'imm', 'form', 'range', 'run', 'operand'];

// ---------------------------------------------------------------- running a tool

function runCli(cmd, pre, c) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cea1770-'));
  try {
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
    fs.writeFileSync(path.join(dir, 't.a'), c.src);
    const r = spawnSync(cmd, [...pre, 't.a'], { cwd: dir, encoding: 'utf8', input: '', timeout: 20000 });
    const e = path.join(dir, 't.e');
    const bst = path.join(dir, 't.bst');
    const stdout = r.stdout || '';
    const marker = stdout.indexOf('====================================================== Output');
    const output = marker < 0 ? null
      : stdout.slice(marker).split('\n').slice(1).filter((l) => l !== '' && !l.startsWith('====')).join('\n');
    return {
      exit: r.status,
      eHex: fs.existsSync(e) ? fs.readFileSync(e).toString('hex') : null,
      output,
      error: `${stdout}${r.stderr || ''}`.split('\n').filter((l) => /error|Error|Bad|bad|Missing|Invalid|invalid|Undefined|range/.test(l)).join(' | ') || null,
      bstBanner: fs.existsSync(bst) ? fs.readFileSync(bst, 'utf8').split('\n')[0] : null,
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function refreshGoldens(version) {
  const bin = process.env[ORACLE_ENV[version]];
  if (!bin || !fs.existsSync(bin)) throw new Error(`GOLDEN_AUTO_UPDATE=1 needs ${ORACLE_ENV[version]} set to the LCC ${version} binary`);
  const results = {};
  let banner = null;
  for (const c of CASES) {
    const r = runCli(bin, [], c);
    if (r.bstBanner !== null) { checkBanner(r.bstBanner, version); banner = r.bstBanner; }
    results[c.id] = { exit: r.exit, eHex: r.eHex, output: r.output, error: r.error };
  }
  checkBanner(banner, version);
  const dir = path.join(GOLDEN_ROOT, `lcc-${version}`);
  fs.mkdirSync(dir, { recursive: true });
  const meta = { version, banner, cases: CASES.length, capturedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, 'cases.json'), JSON.stringify({ meta, results }, null, 1) + '\n');
}

if (cfg.goldenAutoUpdate) for (const v of VERSIONS) refreshGoldens(v);

const goldenPath = (v) => path.join(GOLDEN_ROOT, `lcc-${v}`, 'cases.json');
const haveGoldens = VERSIONS.every((v) => fs.existsSync(goldenPath(v)));
const GOLD = haveGoldens
  ? Object.fromEntries(VERSIONS.map((v) => [v, JSON.parse(fs.readFileSync(goldenPath(v), 'utf8'))]))
  : null;

// Two runs agree when both accept the line with the same .e bytes and printed output, or
// both reject it (non-zero exit). On rejection the .e file isn't compared: LCC leaves a
// 2-byte header-only .e and lccjs writes none, a documented, intentional deviation
// (docs/parity_deviations.md section 10). Error wording isn't compared either.
const same = (a, b) => (a.exit !== 0 && b.exit !== 0)
  || (a.exit === b.exit && a.eHex === b.eHex && a.output === b.output);

// Cases where lccjs is known to differ from LCC 6.5, each tied to an open issue. They're
// left out of the main arms and checked separately: that test fails once one of them
// starts matching, so this list gets updated when the issue is fixed.
const KNOWN_DIFFERENCES = {
  'form:-0x3:cea': 1700, 'form:-0x3:add': 1700, // negative hex read as 0 (issue #1700; LCC side unclear, issue #1696)
  'form:-0x10:cea': 1700, 'form:-0x10:add': 1700,
  'range:-0x11:cea': 1700, 'range:-0x11:add': 1700, // read as 0, so not rejected as out of range
  'operand:register-imm:cea': 1771, 'operand:alias-imm:cea': 1771, // register accepted as imm5 (issue #1771)
};
const show = (r) => `exit ${r.exit}, .e ${r.eHex}, output ${JSON.stringify(r.output)}`;

const d = haveGoldens ? describe : describe.skip;

d('cea: what LCC 6.3 and 6.5 do (goldens, issue #1770)', () => {
  test.each(VERSIONS)('LCC %s goldens: banner names the version and every case is there', (v) => {
    expect(GOLD[v].meta.banner).toMatch(new RegExp(`\\bVer ${v.replace('.', '\\.')}\\b`));
    expect(Object.keys(GOLD[v].results).sort()).toEqual(CASES.map((c) => c.id).sort());
  });

  test('LCC 6.3 and LCC 6.5 agree on every case', () => {
    const diff = CASES.filter((c) => !same(GOLD['6.3'].results[c.id], GOLD['6.5'].results[c.id]))
      .map((c) => `${c.id}: 6.3 ${show(GOLD['6.3'].results[c.id])}; 6.5 ${show(GOLD['6.5'].results[c.id])}`);
    expect(diff).toEqual([]);
  });

  test.each(VERSIONS)('LCC %s: cea dr, imm gives the same result as add dr, fp, imm in every paired case', (v) => {
    const diff = CASES.filter((c) => c.arm === 'prove')
      .filter((c) => !same(GOLD[v].results[c.id], GOLD[v].results[c.id.replace(/:cea$/, ':add')]))
      .map((c) => `${c.id}: cea ${show(GOLD[v].results[c.id])}; add ${show(GOLD[v].results[c.id.replace(/:cea$/, ':add')])}`);
    expect(diff).toEqual([]);
  });
});

// lccjs runs programs through src/core/fastcore.js by default and through the readable
// step() loop with --plain-core, so every case runs both ways and each is compared.
const CORES = [['fast core (default)', []], ['plain core (--plain-core)', ['--plain-core']]];

d.each(CORES)('cea: lccjs, %s, against LCC 6.5 (issue #1770)', (_name, coreArgs) => {
  let JS;
  beforeAll(() => {
    JS = Object.fromEntries(CASES.map((c) => [c.id, runCli(process.execPath, [CLI, ...coreArgs], c)]));
  });

  const againstLcc = (group, arm) => () => {
    const diff = CASES.filter((c) => c.group === group && c.arm === arm && !(c.id in KNOWN_DIFFERENCES))
      .filter((c) => !same(JS[c.id], GOLD['6.5'].results[c.id]))
      .map((c) => `${c.id}: lccjs ${show(JS[c.id])}; LCC 6.5 ${show(GOLD['6.5'].results[c.id])}`);
    expect(diff).toEqual([]);
  };

  describe.each(GROUPS.filter((g) => g !== 'operand'))('%s', (group) => {
    test('control: add dr, fp, imm matches LCC 6.5', againstLcc(group, 'control'));
    test('prove: cea dr, imm matches LCC 6.5', againstLcc(group, 'prove'));
  });
  test('operand: malformed cea lines match LCC 6.5 (accepted or rejected the same way)', againstLcc('operand', 'direct'));

  test('known differences (issues #1700, #1771) still differ from LCC 6.5', () => {
    const nowMatching = Object.keys(KNOWN_DIFFERENCES).filter((id) => same(JS[id], GOLD['6.5'].results[id]))
      .map((id) => `${id} (issue #${KNOWN_DIFFERENCES[id]}) now matches LCC 6.5: remove it from KNOWN_DIFFERENCES`);
    expect(nowMatching).toEqual([]);
  });
});

test('every KNOWN_DIFFERENCES entry names a real case', () => {
  const ids = new Set(CASES.map((c) => c.id));
  expect(Object.keys(KNOWN_DIFFERENCES).filter((id) => !ids.has(id))).toEqual([]);
});

module.exports = { CASES };
