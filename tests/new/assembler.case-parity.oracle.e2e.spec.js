// tests/new/assembler.case-parity.oracle.e2e.spec.js
//
// Issue #1767: does lccjs treat letter case the way LCC 6.3 and LCC 6.5 do?
// This file covers scope item 1, mnemonics: every one of the 61 in lccjs's instruction
// table, each spelled lowercase (control), UPPERCASE and Mixed case (prove arms). The
// other scope items (register names, aliases in Mixed case, directives, literal prefixes,
// labels) are still to be added under issue #1767.
//
// Each case is a small program (tests/helpers/caseParityCases.js) assembled and run
// through each tool's CLI. Exit status and .e bytes are compared. Nothing here assumes
// case-insensitivity. What LCC 6.3 and 6.5 do (including rejecting a spelling) is the
// default expected result, not automatically the spec: where LCC's behavior looks like a
// bug, a gap or is unclear (as with sext, issue #1713), it goes to its own concern ticket
// and to Avi instead of being locked in here (issue #1767 correction comment).
//
// What LCC does is read from committed goldens (tests/goldens/case-parity/lcc-6.3 and
// lcc-6.5). Golden refresh (needs both binaries; never runs in plain `pnpm exec jest`):
//   GOLDEN_AUTO_UPDATE=1 LCC_ORACLE_63=/opt/cuh63/lcc LCC_ORACLE_65=/opt/cuh/lcc \
//     pnpm exec jest --runInBand tests/new/assembler.case-parity.oracle.e2e.spec.js
// The refresh refuses to write lcc-6.3/ from a binary whose .bst banner isn't Ver 6.3
// (and the same for 6.5).

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { cfg } = require('../helpers/env');
const { checkBanner } = require('../helpers/oracleVersion');
const { MNEMONIC_SAMPLES, src } = require('../helpers/caseParityCases');

const CLI = path.join(__dirname, '../../src/cli/lcc.js');
const GOLDEN_ROOT = path.resolve(__dirname, '../goldens/case-parity');
const VERSIONS = ['6.3', '6.5'];
const ORACLE_ENV = { '6.3': 'LCC_ORACLE_63', '6.5': 'LCC_ORACLE_65' };

const mixed = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// lower is the control; UPPER and Mixed are prove arms (Mixed is dropped where it equals
// UPPER, as for the one-letter mnemonics m, r and s).
function spellings(word) {
  const out = [['lower', word.toLowerCase()], ['upper', word.toUpperCase()]];
  if (mixed(word) !== word.toUpperCase()) out.push(['mixed', mixed(word)]);
  return out;
}

const CASES = [];
for (const s of MNEMONIC_SAMPLES) {
  for (const [spelling, word] of spellings(s.m)) {
    CASES.push({ id: `mnemonic:${s.m}:${spelling}`, group: 'mnemonic', item: s.m, spelling, word, src: src(s, word), input: s.input });
  }
}

// ---------------------------------------------------------------- running a tool

function runCli(cmd, pre, c) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caseparity1767-'));
  try {
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
    fs.writeFileSync(path.join(dir, 't.a'), c.src);
    const r = spawnSync(cmd, [...pre, 't.a'], { cwd: dir, encoding: 'utf8', input: c.input, timeout: 20000 });
    const e = path.join(dir, 't.e');
    const bst = path.join(dir, 't.bst');
    return {
      exit: r.status,
      eHex: fs.existsSync(e) ? fs.readFileSync(e).toString('hex') : null,
      bstBanner: fs.existsSync(bst) ? fs.readFileSync(bst, 'utf8').split('\n')[0] : null,
      out: `${r.stdout || ''}${r.stderr || ''}`.split('\n').filter((l) => /error|Error|Bad|bad|Missing|Invalid|invalid|Undefined/.test(l)).join('\n') || null,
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
    results[c.id] = { exit: r.exit, eHex: r.eHex, out: r.out };
  }
  checkBanner(banner, version); // at least one case must have produced a banner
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
const same = (a, b) => a.exit === b.exit && a.eHex === b.eHex;
const show = (r) => `exit ${r.exit}, .e ${r.eHex}`;

const d = haveGoldens ? describe : describe.skip;

d('case parity, mnemonics: what LCC 6.3 and 6.5 do (goldens, issue #1767)', () => {
  test.each(VERSIONS)('LCC %s goldens: banner names the version and every case is there', (v) => {
    expect(GOLD[v].meta.banner).toMatch(new RegExp(`\\bVer ${v.replace('.', '\\.')}\\b`));
    expect(Object.keys(GOLD[v].results).sort()).toEqual(CASES.map((c) => c.id).sort());
  });

  test.each(VERSIONS)('LCC %s: every lowercase sample exits 0 and writes a .e file', (v) => {
    const bad = CASES.filter((c) => c.spelling === 'lower')
      .filter((c) => GOLD[v].results[c.id].exit !== 0 || !GOLD[v].results[c.id].eHex);
    expect(bad.map((c) => c.id)).toEqual([]);
  });

  test('LCC 6.3 and LCC 6.5 agree on exit status and .e bytes for every case', () => {
    const diff = CASES.filter((c) => !same(GOLD['6.3'].results[c.id], GOLD['6.5'].results[c.id]))
      .map((c) => `${c.id}: 6.3 ${show(GOLD['6.3'].results[c.id])}; 6.5 ${show(GOLD['6.5'].results[c.id])}`);
    expect(diff).toEqual([]);
  });
});

d('case parity, mnemonics: lccjs against LCC 6.5 (issue #1767)', () => {
  let JS;
  beforeAll(() => {
    JS = Object.fromEntries(CASES.map((c) => [c.id, runCli(process.execPath, [CLI], c)]));
  });

  const againstLcc = (spelling) => () => {
    const diff = CASES.filter((c) => c.spelling === spelling)
      .filter((c) => !same(JS[c.id], GOLD['6.5'].results[c.id]))
      .map((c) => `${c.id} (${c.word}): lccjs ${show(JS[c.id])}; LCC 6.5 ${show(GOLD['6.5'].results[c.id])}`);
    expect(diff).toEqual([]);
  };

  test('control: every lowercase mnemonic matches LCC 6.5', againstLcc('lower'));
  test('prove: every UPPERCASE mnemonic matches LCC 6.5', againstLcc('upper'));
  test('prove: every Mixed-case mnemonic matches LCC 6.5', againstLcc('mixed'));
});

module.exports = { CASES };
