// tests/new/demos.flags.oracle.e2e.spec.js
//
// Every lettered demo (demos/demoA.a .. demoZ.a, all 26) run with -r through the real CLI
// on both lccjs cores, against goldens from LCC 6.3 and LCC 6.5 (issue #1627; demos added
// at Avi's request, 2026-12-27). Unlike tests/new/interpreter.oracle.e2e.spec.js, this
// compares the flags (NZCV) and registers after the run, so a change to how flags are set
// shows up in real programs.
//
// Readouts per demo: exit code, .e bytes, program output (sha256), NZCV, registers, and the
// .bst from its Output banner on (spacing normalized, deviation 12; ir masked, issue #1718).
// Every readout must match the golden unless KNOWN below lists it with its reason; a KNOWN
// difference must still be there (so a fix is noticed and the list updated).
//
// Golden refresh (needs both binaries):
//   GOLDEN_AUTO_UPDATE=1 LCC_ORACLE_63=/opt/cuh63/lcc LCC_ORACLE_65=/opt/cuh/lcc \
//     npm test -- --runTestsByPath tests/new/demos.flags.oracle.e2e.spec.js

const fs = require('fs');
const path = require('path');
const { cfg } = require('../helpers/env');
const { checkBanner } = require('../helpers/oracleVersion');
const { LETTERED, runDemo, readoutsOf } = require('../helpers/demoRuns');

const CLI = path.join(__dirname, '../../src/cli/lcc.js');
const GOLDEN_DIR = path.resolve(__dirname, '../goldens/carry/demos');
const VERSIONS = ['6.3', '6.5'];
const ORACLE_ENV = { '6.3': 'LCC_ORACLE_63', '6.5': 'LCC_ORACLE_65' };
const READOUTS = ['exit', 'eHex', 'outputSha', 'nzcv', 'regs', 'bstTailSha'];

// Known differences: demo -> version -> { readouts, why, issue? }.
const CARRY = { readouts: ['nzcv', 'bstTailSha'], why: 'last cmp/sub sets C the other way (issue #1627)', carry: true };
const BOTH = (x) => ({ '6.3': x, '6.5': x });
const MOV63 = { readouts: ['exit', 'eHex', 'outputSha', 'nzcv', 'regs', 'bstTailSha'], why: 'LCC 6.3 rejects a negative mov immediate (docs/cuh63-mov-immediate-bug-report.md); compared against LCC 6.5 only', skip: true };
const KNOWN = {
  demoF: { '6.3': MOV63 },
  demoG: BOTH({ readouts: ['bstTailSha'], why: ".bst line break after ain's echo (issue #1719); stdout identical" }),
  demoH: { '6.3': MOV63, '6.5': CARRY },
  // lccjs stops at its "Possible infinite loop" check (r0 = 1703); LCC prints a step trace
  // there and then runs on to halt (r0 = ffff). The end states aren't comparable (their NZCV
  // matched only by chance), so only the exit code and .e bytes are compared (deviation 19).
  demoJ: BOTH({ onlyCompare: ['exit', 'eHex'], why: 'lccjs stops at "Possible infinite loop"; LCC traces and runs on (deviation 19)' }),
  demoL: { '6.3': MOV63 },
  demoN: BOTH({ readouts: ['exit', 'outputSha', 'bstTailSha'], why: 'LCC dies by SIGFPE on division by zero; lccjs prints "Floating point exception", exit 1 (docs/pitfalls.md, int-001)' }),
  demoR: { '6.3': MOV63 },
  demoU: BOTH(CARRY),
};
const known = (demo, v) => (KNOWN[demo] && KNOWN[demo][v]) || null;

function refreshGoldens(version) {
  const bin = process.env[ORACLE_ENV[version]];
  if (!bin || !fs.existsSync(bin)) throw new Error(`GOLDEN_AUTO_UPDATE=1 needs ${ORACLE_ENV[version]} set to the LCC ${version} binary`);
  const results = {};
  let banner = null;
  for (const d of LETTERED) {
    const r = runDemo(bin, [], d);
    // A run that dies before writing its .bst (demoN on LCC: SIGFPE) has no banner to check.
    if (r.bstBanner) { checkBanner(r.bstBanner, version); banner = r.bstBanner; }
    results[d] = readoutsOf(r);
  }
  checkBanner(banner, version);
  fs.mkdirSync(GOLDEN_DIR, { recursive: true });
  const meta = { version, banner, demos: LETTERED.length, capturedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(GOLDEN_DIR, `lcc-${version}.json`), JSON.stringify({ meta, results }, null, 1) + '\n');
}

if (cfg.goldenAutoUpdate) for (const v of VERSIONS) refreshGoldens(v);

const goldenFile = (v) => path.join(GOLDEN_DIR, `lcc-${v}.json`);
const haveGoldens = VERSIONS.every((v) => fs.existsSync(goldenFile(v)));
const GOLD = haveGoldens ? Object.fromEntries(VERSIONS.map((v) => [v, JSON.parse(fs.readFileSync(goldenFile(v), 'utf8'))])) : null;
const d = haveGoldens ? describe : describe.skip;

d('lettered demos with -r: lccjs vs LCC 6.3 and 6.5 (#1627)', () => {
  const CORES = { 'default core': [CLI], '--plain-core': [CLI, '--plain-core'] };
  const R = {};
  beforeAll(() => {
    for (const [name, pre] of Object.entries(CORES)) {
      R[name] = Object.fromEntries(LETTERED.map((demo) => [demo, readoutsOf(runDemo(process.execPath, pre, demo))]));
    }
  });

  test('there are 26 lettered demos and both goldens cover them, from the right versions', () => {
    expect(LETTERED).toHaveLength(26);
    for (const v of VERSIONS) {
      expect(GOLD[v].meta.banner).toMatch(new RegExp(`^LCC Assemble.*\\bVer ${v.replace('.', '\\.')}\\b`));
      expect(Object.keys(GOLD[v].results).sort()).toEqual(LETTERED);
    }
  });

  test('the two lccjs cores agree on every readout of every demo', () => {
    for (const demo of LETTERED) {
      expect([demo, R['--plain-core'][demo]]).toEqual([demo, R['default core'][demo]]);
    }
  });

  const rows = Object.keys(CORES).flatMap((core) => VERSIONS.flatMap((v) => LETTERED.map((demo) => [core, v, demo])));

  test.each(rows)('%s vs LCC %s, %s: readouts match, except the listed known differences', (core, v, demo) => {
    const k = known(demo, v);
    if (k && k.skip) {
      expect(GOLD[v].results[demo].exit).not.toBe(0); // the reason to skip is still true
      return;
    }
    const ours = R[core][demo];
    const theirs = GOLD[v].results[demo];
    const compared = k && k.onlyCompare ? k.onlyCompare : READOUTS;
    const expectedDiff = k && k.readouts ? k.readouts : [];
    const diff = compared.filter((key) => ours[key] !== theirs[key]);
    expect(diff).toEqual(expectedDiff);
    // demoJ: what makes the end states incomparable must still hold.
    if (k && k.onlyCompare) expect(ours.regs).not.toBe(theirs.regs);
  });

  // The carry is the only thing between demoH/demoU and LCC: red until issue #1627 is fixed.
  const carryRows = Object.keys(CORES).flatMap((core) => VERSIONS.flatMap((v) => Object.keys(KNOWN)
    .filter((demo) => known(demo, v) && known(demo, v).carry).map((demo) => [core, v, demo])));
  test('the carry rows are demoH (6.5) and demoU (6.3, 6.5) on both cores', () => {
    expect(carryRows.map((r) => r.join(' '))).toEqual([
      'default core 6.3 demoU', 'default core 6.5 demoH', 'default core 6.5 demoU',
      '--plain-core 6.3 demoU', '--plain-core 6.5 demoH', '--plain-core 6.5 demoU',
    ]);
  });
  test.failing.each(carryRows)('%s vs LCC %s, %s: NZCV and .bst match (fails until issue #1627 is fixed)', (core, v, demo) => {
    expect(READOUTS.filter((key) => R[core][demo][key] !== GOLD[v].results[demo][key])).toEqual([]);
  });
});
