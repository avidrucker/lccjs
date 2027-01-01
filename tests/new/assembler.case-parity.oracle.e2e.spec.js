// tests/new/assembler.case-parity.oracle.e2e.spec.js
//
// Issue #1767: does lccjs treat letter case the way LCC 6.3 and LCC 6.5 do?
// This file covers scope items 1 to 3:
//   1. mnemonics: all 61 in lccjs's instruction table;
//   2. register names r0-r7, in 12 register-slot forms;
//   3. register aliases fp/sp/lr, in the same 12 forms.
// Each is spelled lowercase (control) and UPPERCASE (prove). Mnemonics and aliases also get
// Mixed case, first letter up (prove), and aliases get last-letter-up too (fP; prove).
// Items 4-6 (directives, literal prefixes, labels) are still to be added under issue #1767.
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
const { MNEMONIC_SAMPLES, src, REGISTER_FORMS, REGISTER_NAMES, REGISTER_ALIASES, registerSrc } = require('../helpers/caseParityCases');

const CLI = path.join(__dirname, '../../src/cli/lcc.js');
const GOLDEN_ROOT = path.resolve(__dirname, '../goldens/case-parity');
const VERSIONS = ['6.3', '6.5'];
const ORACLE_ENV = { '6.3': 'LCC_ORACLE_63', '6.5': 'LCC_ORACLE_65' };

const mixed = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const mixedLast = (s) => s.slice(0, -1) + s.slice(-1).toUpperCase();
// lower is the control; every other spelling is a prove arm. A spelling that equals one
// already listed is dropped (e.g. Mixed for one-letter mnemonics, or for r5 = R5).
function spellings(word, { last = false } = {}) {
  const cands = [['lower', word.toLowerCase()], ['upper', word.toUpperCase()], ['mixed', mixed(word)]];
  if (last) cands.push(['mixed-last', mixedLast(word)]);
  const seen = new Set();
  return cands.filter(([, w]) => (seen.has(w) ? false : (seen.add(w), true)));
}

const CASES = [];
for (const s of MNEMONIC_SAMPLES) {
  for (const [spelling, word] of spellings(s.m)) {
    CASES.push({ id: `mnemonic:${s.m}:${spelling}`, group: 'mnemonic', item: s.m, spelling, word, src: src(s, word), input: s.input });
  }
}
for (const [group, names, opts] of [['register', REGISTER_NAMES, {}], ['alias', REGISTER_ALIASES, { last: true }]]) {
  for (const f of REGISTER_FORMS) {
    for (const name of names) {
      for (const [spelling, word] of spellings(name, opts)) {
        CASES.push({ id: `${group}:${f.form}:${name}:${spelling}`, group, item: `${f.form}:${name}`, spelling, word, src: registerSrc(f, word), input: '' });
      }
    }
  }
}
const GROUPS = ['mnemonic', 'register', 'alias'];
const PROVE_SPELLINGS = ['upper', 'mixed', 'mixed-last'];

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

d('case parity: what LCC 6.3 and 6.5 do (goldens, issue #1767)', () => {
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

d('case parity: lccjs against LCC 6.5 (issue #1767)', () => {
  let JS;
  beforeAll(() => {
    JS = Object.fromEntries(CASES.map((c) => [c.id, runCli(process.execPath, [CLI], c)]));
  });

  const againstLcc = (group, spellingsWanted) => () => {
    const diff = CASES.filter((c) => c.group === group && spellingsWanted.includes(c.spelling))
      .filter((c) => !same(JS[c.id], GOLD['6.5'].results[c.id]))
      .map((c) => `${c.id} (${c.word}): lccjs ${show(JS[c.id])}; LCC 6.5 ${show(GOLD['6.5'].results[c.id])}`);
    expect(diff).toEqual([]);
  };

  describe.each(GROUPS)('%s', (group) => {
    test('control: every lowercase spelling matches LCC 6.5', againstLcc(group, ['lower']));
    test('prove: every other spelling (UPPER, Mixed) matches LCC 6.5', againstLcc(group, PROVE_SPELLINGS));
  });
});

module.exports = { CASES };
