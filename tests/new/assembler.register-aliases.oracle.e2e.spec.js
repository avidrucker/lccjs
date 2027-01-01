// tests/new/assembler.register-aliases.oracle.e2e.spec.js
//
// Issue #1748: uppercase FP, SP and LR in a register slot, on LCC 6.3, LCC 6.5 and lccjs.
//
// Each case is a one-instruction program (` <instruction>\n halt\n`) assembled and run
// through each tool's CLI; the .e bytes are compared. Cases come in pairs: the alias in
// lowercase (control) and in uppercase (prove), in every operand slot a register can fill
// for the forms below. R5/R6/R7 (uppercase numbered registers) are a second control.
//
// What LCC does is read from committed goldens (tests/goldens/register-aliases/lcc-6.3 and
// lcc-6.5). Golden refresh (needs both binaries; never runs in plain `pnpm exec jest`):
//   GOLDEN_AUTO_UPDATE=1 LCC_ORACLE_63=/opt/cuh63/lcc LCC_ORACLE_65=/opt/cuh/lcc \
//     pnpm exec jest --runInBand tests/new/assembler.register-aliases.oracle.e2e.spec.js
// The refresh refuses to write lcc-6.3/ from a binary whose .bst banner isn't Ver 6.3
// (and the same for 6.5).

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { cfg } = require('../helpers/env');
const { checkBanner } = require('../helpers/oracleVersion');

const CLI = path.join(__dirname, '../../src/cli/lcc.js');
const GOLDEN_ROOT = path.resolve(__dirname, '../goldens/register-aliases');
const VERSIONS = ['6.3', '6.5'];
const ORACLE_ENV = { '6.3': 'LCC_ORACLE_63', '6.5': 'LCC_ORACLE_65' };

// Operand forms, with X marking the register slot under test. Chosen so that running the
// program can't loop or read input: no jumps, calls or traps besides the final halt.
const FORMS = [
  { form: 'add-dr', tpl: 'add X, r1, r2' },
  { form: 'add-sr1', tpl: 'add r0, X, 1' },
  { form: 'add-sr2', tpl: 'add r0, r1, X' },
  { form: 'and-sr1', tpl: 'and r0, X, r1' },
  { form: 'not-sr', tpl: 'not r0, X' },
  { form: 'cmp-sr1', tpl: 'cmp X, r1' },
  { form: 'mvr-dr', tpl: 'mvr X, r1' },
  { form: 'mvr-sr', tpl: 'mvr r1, X' },
  { form: 'push', tpl: 'push X' },
  { form: 'pop', tpl: 'pop X' },
  { form: 'ldr-base', tpl: 'ldr r0, X, 0' },
  { form: 'str-base', tpl: 'str r0, X, 0' },
];
const ALIASES = [
  { lower: 'fp', upper: 'FP', numbered: 'R5' },
  { lower: 'sp', upper: 'SP', numbered: 'R6' },
  { lower: 'lr', upper: 'LR', numbered: 'R7' },
];

// One case per (form, alias, spelling). `arm` says which role it plays.
const CASES = [];
for (const f of FORMS) {
  for (const a of ALIASES) {
    for (const [arm, reg] of [['control', a.lower], ['prove', a.upper], ['control-numbered', a.numbered]]) {
      const instr = f.tpl.replace('X', reg);
      CASES.push({ id: `${f.form}:${reg}`, form: f.form, alias: a.lower, arm, instr, src: ` ${instr}\n halt\n` });
    }
  }
}
const BY_ID = Object.fromEntries(CASES.map((c) => [c.id, c]));
const pairOf = (c, arm) => CASES.find((x) => x.form === c.form && x.alias === c.alias && x.arm === arm);

// ---------------------------------------------------------------- running a tool

function runCli(cmd, pre, c) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'regalias1748-'));
  try {
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
    fs.writeFileSync(path.join(dir, 't.a'), c.src);
    const r = spawnSync(cmd, [...pre, 't.a'], { cwd: dir, encoding: 'utf8', input: '', timeout: 20000 });
    const e = path.join(dir, 't.e');
    const bst = path.join(dir, 't.bst');
    return {
      exit: r.status,
      eHex: fs.existsSync(e) ? fs.readFileSync(e).toString('hex') : null,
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
    checkBanner(r.bstBanner, version);
    banner = r.bstBanner;
    results[c.id] = { exit: r.exit, eHex: r.eHex };
  }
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

const d = haveGoldens ? describe : describe.skip;

d('register aliases: what LCC 6.3 and 6.5 do (goldens, issue #1748)', () => {
  test.each(VERSIONS)('LCC %s goldens: banner names the version and every case is there', (v) => {
    expect(GOLD[v].meta.banner).toMatch(new RegExp(`\\bVer ${v.replace('.', '\\.')}\\b`));
    expect(Object.keys(GOLD[v].results).sort()).toEqual(CASES.map((c) => c.id).sort());
  });

  test.each(VERSIONS)('LCC %s: every case exits 0 and writes a .e file', (v) => {
    const bad = CASES.filter((c) => GOLD[v].results[c.id].exit !== 0 || !GOLD[v].results[c.id].eHex);
    expect(bad.map((c) => c.id)).toEqual([]);
  });

  test('LCC 6.3 and LCC 6.5 give the same .e bytes for every case', () => {
    const diff = CASES.filter((c) => GOLD['6.3'].results[c.id].eHex !== GOLD['6.5'].results[c.id].eHex);
    expect(diff.map((c) => c.id)).toEqual([]);
  });

  test.each(VERSIONS)('LCC %s: uppercase FP/SP/LR and R5/R6/R7 give the same bytes as lowercase fp/sp/lr', (v) => {
    const diff = CASES.filter((c) => c.arm !== 'control')
      .filter((c) => GOLD[v].results[c.id].eHex !== GOLD[v].results[pairOf(c, 'control').id].eHex);
    expect(diff.map((c) => c.id)).toEqual([]);
  });
});

d('register aliases: lccjs against LCC 6.5 (issue #1748)', () => {
  let JS;
  beforeAll(() => {
    JS = Object.fromEntries(CASES.map((c) => [c.id, runCli(process.execPath, [CLI], c)]));
  });

  const againstLcc = (arm) => () => {
    const diff = CASES.filter((c) => c.arm === arm)
      .filter((c) => JS[c.id].exit !== 0 || JS[c.id].eHex !== GOLD['6.5'].results[c.id].eHex)
      .map((c) => `${c.id}: lccjs ${JS[c.id].eHex} (exit ${JS[c.id].exit}), LCC 6.5 ${GOLD['6.5'].results[c.id].eHex}`);
    expect(diff).toEqual([]);
  };

  test('control: lowercase fp/sp/lr give LCC 6.5\'s bytes in every form', againstLcc('control'));
  test('control: uppercase R5/R6/R7 give LCC 6.5\'s bytes in every form', againstLcc('control-numbered'));
  test('prove: uppercase FP/SP/LR give LCC 6.5\'s bytes in every form', againstLcc('prove'));
});

module.exports = { CASES, BY_ID };
