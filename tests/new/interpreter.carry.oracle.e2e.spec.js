// tests/new/interpreter.carry.oracle.e2e.spec.js
//
// Issue #1627 (finding F04): the carry flag after cmp and sub, on LCC 6.3, LCC 6.5 and lccjs.
//
// WHAT LCC DOES (observed; goldens under tests/goldens/carry/lcc-6.3 and lcc-6.5):
//   cmp/sub set C = 1 exactly when a is below b as unsigned numbers (a borrow). That is
//   what LCC's own documentation says brc/brb mean: "branch on below (less than in
//   unsigned comparison)". LCC 6.3 and 6.5 agree on every case.
// WHAT LCCJS DOES TODAY (both cores):
//   cmp/sub set C = the carry out of a + (-b) (setCV is handed a + (-b)), which is the
//   opposite convention except when b = 0. So brc/brb take the other path in 234 of the
//   270 cmp/sub cases. add, N, Z and the results agree everywhere.
// Also covered: V after cmp/sub when b = 0x8000 (finding F05, issue #1629).
//
// The matrix (405 cases, tests/helpers/carryCases.js) runs lccjs in-process on both cores.
// A smaller set runs through the real CLI to compare the .e bytes and the .bst.
//
// Golden refresh (needs both binaries; never runs in plain `npm test`):
//   GOLDEN_AUTO_UPDATE=1 LCC_ORACLE_63=/opt/cuh63/lcc LCC_ORACLE_65=/opt/cuh/lcc \
//     npm test -- --runTestsByPath tests/new/interpreter.carry.oracle.e2e.spec.js
// The refresh refuses to write lcc-6.3/ from a binary whose banner isn't Ver 6.3 (and the
// same for 6.5).
//
// Evidence and rule fitting: public_experiments/carry_1627/.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { cfg } = require('../helpers/env');
const { checkBanner } = require('../helpers/oracleVersion');
const { carryCases, operandValue, readouts, RULES, isSubtract, normalizeBst } = require('../helpers/carryCases');
const Assembler = require('../../src/core/assembler');
const Interpreter = require('../../src/core/interpreter');

const CLI = path.join(__dirname, '../../src/cli/lcc.js');
const GOLDEN_ROOT = path.resolve(__dirname, '../goldens/carry');
const VERSIONS = ['6.3', '6.5'];
const ORACLE_ENV = { '6.3': 'LCC_ORACLE_63', '6.5': 'LCC_ORACLE_65' };
const CASES = carryCases();
const BY_ID = Object.fromEntries(CASES.map((c) => [c.id, c]));
const find = (kind, a, b) => CASES.find((c) => c.kind === kind && c.a === a && c.b === b).id;

// Cases also run through the real CLI, for the .e bytes and the .bst.
const CLI_SET = [
  find('cmp-reg', '0x0001', '0x0002'), // differs: LCC C=1 (1 is below 2), lccjs C=0
  find('cmp-reg', '0x0002', '0x0001'), // differs: LCC C=0, lccjs C=1
  find('cmp-reg', '0x0002', '0x0002'), // differs: equal operands
  find('cmp-imm', '0x0001', '2'), //      differs: immediate form
  find('cmp-imm', '0x0002', '1'), //      differs: immediate form
  find('sub-reg', '0x0001', '0x0002'), // differs: sub sets C the same way as cmp
  find('cmp-reg', '0x0005', '0x0000'), // agrees: b = 0, C=0 in both rules
  find('cmp-reg', '0x0000', '0x8000'), // differs in C and in V (issue #1629)
  find('add-reg', '0xffff', '0x0001'), // agrees: add carry out, C=1
  find('add-reg', '0x0001', '0x0001'), // agrees: add, C=0
];

// ---------------------------------------------------------------- running a tool

function runCli(cmd, pre, c) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'carry1627-'));
  try {
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
    fs.writeFileSync(path.join(dir, 't.a'), c.src);
    const r = spawnSync(cmd, [...pre, 't.a', '-r'], { cwd: dir, encoding: 'utf8', input: '', timeout: 20000 });
    const e = path.join(dir, 't.e');
    const bst = path.join(dir, 't.bst');
    const bstText = fs.existsSync(bst) ? fs.readFileSync(bst, 'utf8') : null;
    return {
      exit: r.status, stdout: r.stdout,
      eHex: fs.existsSync(e) ? fs.readFileSync(e).toString('hex') : null,
      bstBanner: bstText === null ? null : bstText.split('\n')[0],
      bst: bstText === null ? null : bstText.split('\n').slice(1).join('\n'),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runLccjsInProcess(c, fastCore) {
  const asm = new Assembler();
  const { outputBytes } = asm.assembleSource(c.src, { inputFileName: 't.a' });
  const it = new Interpreter({ write: () => {} });
  it.useFastCore = fastCore;
  const r = it.executeBuffer(Buffer.from(outputBytes), { inputFileName: 't.e', runtimeOptions: { regDisplay: true }, readStdin: false });
  return { exit: 0, stdout: r.output };
}

// ---------------------------------------------------------------- golden refresh

function refreshGoldens(version) {
  const bin = process.env[ORACLE_ENV[version]];
  if (!bin || !fs.existsSync(bin)) throw new Error(`GOLDEN_AUTO_UPDATE=1 needs ${ORACLE_ENV[version]} set to the LCC ${version} binary`);
  const matrix = {};
  const cli = {};
  let banner = null;
  for (const c of CASES) {
    const r = runCli(bin, [], c);
    checkBanner(r.bstBanner, version);
    banner = r.bstBanner;
    matrix[c.id] = { exit: r.exit, stdout: r.stdout };
    if (CLI_SET.includes(c.id)) cli[c.id] = r;
  }
  const dir = path.join(GOLDEN_ROOT, `lcc-${version}`);
  fs.mkdirSync(dir, { recursive: true });
  const meta = { version, banner, cases: CASES.length, capturedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(dir, 'matrix.json'), JSON.stringify({ meta, results: matrix }, null, 1) + '\n');
  fs.writeFileSync(path.join(dir, 'cli.json'), JSON.stringify({ meta, results: cli }, null, 1) + '\n');
}

if (cfg.goldenAutoUpdate) for (const v of VERSIONS) refreshGoldens(v);

const goldenPath = (v, f) => path.join(GOLDEN_ROOT, `lcc-${v}`, f);
const haveGoldens = VERSIONS.every((v) => fs.existsSync(goldenPath(v, 'matrix.json')) && fs.existsSync(goldenPath(v, 'cli.json')));
const GOLD = haveGoldens ? Object.fromEntries(VERSIONS.map((v) => [v, {
  matrix: JSON.parse(fs.readFileSync(goldenPath(v, 'matrix.json'), 'utf8')),
  cli: JSON.parse(fs.readFileSync(goldenPath(v, 'cli.json'), 'utf8')),
}])) : null;

// ---------------------------------------------------------------- helpers for the checks

const ab = (c) => [operandValue(c.a), operandValue(c.b)];
const bit = (x) => (x ? '1' : '0');
// Ids where a readout differs between two result maps (id -> readouts).
function mismatches(x, y, key) {
  return CASES.filter((c) => x[c.id][key] !== y[c.id][key]).map((c) => c.id);
}
// Self-consistency of one tool: exit 0, one path each, brb path == brc path, brc taken <=> C=1.
function inconsistent(rd) {
  return CASES.filter((c) => {
    const r = rd[c.id];
    return r.brc.startsWith('BAD') || r.brb.startsWith('BAD') || r.brb !== r.brc || (r.brc === 'TAKEN') !== (r.C === '1');
  }).map((c) => c.id);
}
// Ids where a flag doesn't follow a rule (rule chosen per case).
function ruleBreaks(rd, flag, ruleFor) {
  return CASES.filter((c) => {
    const rule = ruleFor(c);
    return rule && rd[c.id][flag] !== bit(rule(...ab(c)));
  }).map((c) => c.id);
}
const regsBut0 = (r) => ['r1', 'r2', 'r3', 'r4'].map((k) => r.regs[k]).join(' ');

// ---------------------------------------------------------------- tests

test('version guard: accepts the matching banner and refuses any other', () => {
  expect(() => checkBanner('LCC Assemble/Link/Interpret/Debug Ver 6.3  Sun Dec 27 08:25:00 2026', '6.3')).not.toThrow();
  expect(() => checkBanner('LCC Assemble/Link/Interpret/Debug Ver 6.5  Sun Dec 27 08:25:00 2026', '6.5')).not.toThrow();
  expect(() => checkBanner('LCC Assemble/Link/Interpret/Debug Ver 6.5  Sun Dec 27 08:25:00 2026', '6.3')).toThrow(/refusing/);
  expect(() => checkBanner('LCC Assemble/Link/Interpret/Debug Ver 6.3  Sun Dec 27 08:25:00 2026', '6.5')).toThrow(/refusing/);
  expect(() => checkBanner('LCC.js Assemble/Link/Interpret/Debug Ver 0.1  Sun, Dec 27, 2026', '6.5')).toThrow(/refusing/);
  expect(() => checkBanner(null, '6.5')).toThrow(/refusing/);
});

const d = haveGoldens ? describe : describe.skip;

d('carry after cmp/sub: what LCC 6.3 and 6.5 do (goldens, #1627)', () => {
  const RD = haveGoldens ? Object.fromEntries(VERSIONS.map((v) => [v, Object.fromEntries(
    Object.entries(GOLD[v].matrix.results).map(([id, r]) => [id, { exit: r.exit, ...readouts(r.stdout) }]))])) : null;

  test.each(VERSIONS)('LCC %s goldens: banner names the version and every case is there', (v) => {
    expect(GOLD[v].matrix.meta.banner).toMatch(new RegExp(`\\bVer ${v.replace('.', '\\.')}\\b`));
    expect(Object.keys(GOLD[v].matrix.results).sort()).toEqual(CASES.map((c) => c.id).sort());
    expect(Object.keys(GOLD[v].cli.results).sort()).toEqual([...CLI_SET].sort());
  });

  test.each(VERSIONS)('LCC %s: every run exits 0 and its branches agree with the C it shows', (v) => {
    expect(CASES.filter((c) => RD[v][c.id].exit !== 0).map((c) => c.id)).toEqual([]);
    expect(inconsistent(RD[v])).toEqual([]);
  });

  test('LCC 6.3 and LCC 6.5 agree on every readout of every case', () => {
    for (const key of ['brc', 'brb', 'nzcv']) expect([key, mismatches(RD['6.3'], RD['6.5'], key)]).toEqual([key, []]);
    expect(CASES.filter((c) => JSON.stringify(RD['6.3'][c.id].regs) !== JSON.stringify(RD['6.5'][c.id].regs))).toEqual([]);
  });

  test.each(VERSIONS)('LCC %s, cmp/sub: C = 1 exactly when a is below b (unsigned borrow), all 270 cases', (v) => {
    expect(CASES.filter(isSubtract)).toHaveLength(270);
    expect(ruleBreaks(RD[v], 'C', (c) => isSubtract(c) && RULES.lccSubCarry)).toEqual([]);
  });

  test.each(VERSIONS)('LCC %s, cmp/sub: V = signed overflow of a - b; N, Z from a - b', (v) => {
    expect(ruleBreaks(RD[v], 'V', (c) => isSubtract(c) && RULES.lccSubOverflow)).toEqual([]);
    expect(ruleBreaks(RD[v], 'N', (c) => isSubtract(c) && ((a, b) => ((a - b) & 0x8000) !== 0))).toEqual([]);
    expect(ruleBreaks(RD[v], 'Z', (c) => isSubtract(c) && ((a, b) => ((a - b) & 0xffff) === 0))).toEqual([]);
  });

  test.each(VERSIONS)('LCC %s, add (control): C = carry out of a + b, V = signed overflow', (v) => {
    expect(ruleBreaks(RD[v], 'C', (c) => !isSubtract(c) && RULES.addCarry)).toEqual([]);
    expect(ruleBreaks(RD[v], 'V', (c) => !isSubtract(c) && RULES.addOverflow)).toEqual([]);
  });
});

describe.each([['default core', true], ['--plain-core', false]])('carry after cmp/sub: what lccjs does today, %s (#1627)', (name, fast) => {
  let RD;
  beforeAll(() => {
    RD = Object.fromEntries(CASES.map((c) => [c.id, { exit: 0, ...readouts(runLccjsInProcess(c, fast).stdout) }]));
  });

  test('its branches agree with the C it shows', () => {
    expect(inconsistent(RD)).toEqual([]);
  });

  test('cmp/sub: C = carry out of a + (-b), all 270 cases (the convention that differs from LCC)', () => {
    expect(ruleBreaks(RD, 'C', (c) => isSubtract(c) && RULES.lccjsSubCarry)).toEqual([]);
  });

  test('cmp/sub: V = overflow of a + (-b) with -b cut to 16 bits (finding F05, issue #1629)', () => {
    expect(ruleBreaks(RD, 'V', (c) => isSubtract(c) && RULES.lccjsSubOverflow)).toEqual([]);
  });

  test('add (control): C = carry out of a + b, V = signed overflow, same as LCC', () => {
    expect(ruleBreaks(RD, 'C', (c) => !isSubtract(c) && RULES.addCarry)).toEqual([]);
    expect(ruleBreaks(RD, 'V', (c) => !isSubtract(c) && RULES.addOverflow)).toEqual([]);
  });
});

d('carry after cmp/sub: lccjs vs LCC, case by case (#1627)', () => {
  let JS; let PLAIN; let RD;
  beforeAll(() => {
    JS = Object.fromEntries(CASES.map((c) => [c.id, readouts(runLccjsInProcess(c, true).stdout)]));
    PLAIN = Object.fromEntries(CASES.map((c) => [c.id, readouts(runLccjsInProcess(c, false).stdout)]));
    RD = Object.fromEntries(VERSIONS.map((v) => [v, Object.fromEntries(
      Object.entries(GOLD[v].matrix.results).map(([id, r]) => [id, readouts(r.stdout)]))]));
  });
  // Predicted from the two rules alone, not from any run: where LCC's borrow and lccjs's
  // carry-of-a+(-b) disagree.
  const PREDICTED_C = CASES.filter((c) => isSubtract(c) && RULES.lccSubCarry(...ab(c)) !== RULES.lccjsSubCarry(...ab(c))).map((c) => c.id);
  const PREDICTED_V = CASES.filter((c) => isSubtract(c) && RULES.lccSubOverflow(...ab(c)) !== RULES.lccjsSubOverflow(...ab(c))).map((c) => c.id);

  test('the two lccjs cores agree on every readout', () => {
    for (const key of ['brc', 'brb', 'nzcv', 'ir']) expect([key, mismatches(JS, PLAIN, key)]).toEqual([key, []]);
  });

  test('the rules predict 234 C differences (all cmp/sub) and 18 V differences (b = 0x8000)', () => {
    expect(PREDICTED_C).toHaveLength(234);
    expect(PREDICTED_V).toHaveLength(18);
    expect(PREDICTED_V.every((id) => BY_ID[id].b === '0x8000')).toBe(true);
  });

  describe.each(VERSIONS)('against LCC %s', (v) => {
    test('N, Z and r1-r4 match on all 405 cases', () => {
      for (const key of ['N', 'Z']) expect([key, mismatches(JS, RD[v], key)]).toEqual([key, []]);
      expect(CASES.filter((c) => regsBut0(JS[c.id]) !== regsBut0(RD[v][c.id])).map((c) => c.id)).toEqual([]);
    });

    test('add (control): every readout matches on all 135 add cases', () => {
      const adds = CASES.filter((c) => !isSubtract(c));
      expect(adds).toHaveLength(135);
      for (const key of ['brc', 'brb', 'nzcv']) expect([key, adds.filter((c) => JS[c.id][key] !== RD[v][c.id][key]).map((c) => c.id)]).toEqual([key, []]);
    });

    test('C, brc and brb differ in exactly the 234 predicted cases, and nowhere else', () => {
      for (const key of ['C', 'brc', 'brb']) expect([key, mismatches(JS, RD[v], key)]).toEqual([key, PREDICTED_C]);
    });

    test('V differs in exactly the 18 predicted cases (issue #1629)', () => {
      expect(mismatches(JS, RD[v], 'V')).toEqual(PREDICTED_V);
    });

    // Red while issue #1627 is open: this is the proof test for a fix.
    test.failing('C, brc and brb match on every case (fails until issue #1627 is fixed)', () => {
      for (const key of ['C', 'brc', 'brb']) expect([key, mismatches(JS, RD[v], key)]).toEqual([key, []]);
    });

    // Red while issue #1629 is open.
    test.failing('V matches on every case (fails until issue #1629 is fixed)', () => {
      expect(mismatches(JS, RD[v], 'V')).toEqual([]);
    });
  });
});

d('carry after cmp/sub: .e bytes and .bst through the real CLI (#1627)', () => {
  const LCCJS = { 'default core': [process.execPath, [CLI]], '--plain-core': [process.execPath, [CLI, '--plain-core']] };
  const runs = {};
  beforeAll(() => {
    for (const [name, [cmd, pre]] of Object.entries(LCCJS)) {
      runs[name] = Object.fromEntries(CLI_SET.map((id) => [id, runCli(cmd, pre, BY_ID[id])]));
    }
  });
  const differs = (id) => isSubtract(BY_ID[id]) && RULES.lccSubCarry(...ab(BY_ID[id])) !== RULES.lccjsSubCarry(...ab(BY_ID[id]));
  const AGREE = CLI_SET.filter((id) => !differs(id));
  const DIFFER = CLI_SET.filter(differs);
  // Of those, the ones whose V also differs (b = 0x8000, issue #1629) can't match LCC after a
  // carry fix alone, so the #1627 proof test leaves them out.
  const vDiffers = (id) => isSubtract(BY_ID[id]) && RULES.lccSubOverflow(...ab(BY_ID[id])) !== RULES.lccjsSubOverflow(...ab(BY_ID[id]));
  const DIFFER_C_ONLY = DIFFER.filter((id) => !vDiffers(id));
  const rows = (names) => names.flatMap((n) => VERSIONS.map((v) => [n, v]));
  const NAMES = Object.keys(LCCJS);

  test('the CLI set has cases on both sides', () => {
    expect(AGREE.length).toBeGreaterThanOrEqual(3);
    expect(DIFFER.length).toBeGreaterThanOrEqual(6);
    expect(DIFFER_C_ONLY.length).toBe(DIFFER.length - 1); // cmp 0, 0x8000 is the V case
  });

  test.each(rows(NAMES))('%s: the .e file is byte-identical to LCC %s for every case', (n, v) => {
    for (const id of CLI_SET) expect([id, runs[n][id].eHex]).toEqual([id, GOLD[v].cli.results[id].eHex]);
  });

  test.each(rows(NAMES))('%s: the .bst matches LCC %s (spacing normalized, ir masked) where the carry agrees', (n, v) => {
    for (const id of AGREE) expect([id, normalizeBst(runs[n][id].bst)]).toEqual([id, normalizeBst(GOLD[v].cli.results[id].bst)]);
  });

  // Where the carry differs, the .bst differs only in lines that follow from it: the two
  // printed paths, the NZCV line, r0 (it holds the address of the string printed last) and
  // the instruction count (the paths have different lengths).
  test.each(rows(NAMES))('%s: where the carry differs, the .bst differs from LCC %s only in the lines the carry decides', (n, v) => {
    for (const id of DIFFER) {
      const ours = normalizeBst(runs[n][id].bst).split('\n');
      const theirs = normalizeBst(GOLD[v].cli.results[id].bst).split('\n');
      expect(ours.length).toBe(theirs.length);
      const changed = ours.map((l, i) => (l === theirs[i] ? null : l)).filter((l) => l !== null);
      expect(changed.length).toBeGreaterThan(0);
      for (const l of changed) expect([id, l]).toEqual([id, expect.stringMatching(/^(brc (NOT )?TAKEN|brb (NOT )?TAKEN|pc = .* NZCV = [01]{4}|r0 = .*|Instructions executed = .*)$/)]);
    }
  });

  test.failing.each(rows(NAMES))('%s: the .bst matches LCC %s where the carry differs (fails until issue #1627 is fixed)', (n, v) => {
    for (const id of DIFFER_C_ONLY) expect([id, normalizeBst(runs[n][id].bst)]).toEqual([id, normalizeBst(GOLD[v].cli.results[id].bst)]);
  });
});
