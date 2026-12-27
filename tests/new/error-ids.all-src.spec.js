// tests/new/error-ids.all-src.spec.js — guard: every error lccjs reports has a numbered ID,
// across all of src/ (issue #1738).
//
// scripts/error-id-scan.js finds every error-reporting site in src/ (thrown *Error
// classes, the assembler/linker error helpers, cliErrorExit, fatalExit, console.error) and
// the ID each carries. Sites known to have no ID yet are listed, each with its ticket, in
// scripts/error-id-known-gaps.json. This test fails when:
//   - a site reports an error without an ID and isn't on that list (a new gap), or
//   - a listed gap no longer exists (it was fixed: remove its entry, so the list only shrinks).
//
// It can't see IDs lost after a site sets them (e.g. issue #1734, linker errors dropping
// theirs when rethrown); those need runtime tests (issue #1737). The scanner's own
// control/prove arms below run it on planted source in a temp folder.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { scanErrorSites, isInternal, siteKey } = require('../../scripts/error-id-scan');

const ROOT = path.join(__dirname, '..', '..');
const KNOWN = require('../../scripts/error-id-known-gaps.json').gaps;
const GAP_TICKETS = new Set([1742, 1743, 1744, 1745, 1746]);

function gapCounts(root, lookup) {
  const counts = {};
  for (const s of scanErrorSites(root, lookup ? { lookupErrorId: lookup } : {})) {
    if (s.id || isInternal(s)) continue;
    const k = siteKey(s);
    counts[k] = (counts[k] || 0) + 1;
  }
  return counts;
}

describe('every error in src/ has an ID, or is a known gap with a ticket (#1738)', () => {
  const current = gapCounts(ROOT);

  test('no error-reporting site without an ID beyond the known gaps', () => {
    const unlisted = Object.entries(current)
      .filter(([k, n]) => !KNOWN[k] || n > KNOWN[k].count)
      .map(([k, n]) => `${k} (×${n}, listed ×${KNOWN[k] ? KNOWN[k].count : 0})`);
    expect(unlisted).toEqual([]);
  });

  test('every known gap still exists (remove an entry when its site gets an ID)', () => {
    const fixed = Object.entries(KNOWN)
      .filter(([k, v]) => (current[k] || 0) < v.count)
      .map(([k, v]) => `${k} (listed ×${v.count}, found ×${current[k] || 0})`);
    expect(fixed).toEqual([]);
  });

  test('every known gap names one of the gap tickets', () => {
    const bad = Object.entries(KNOWN).filter(([, v]) => !GAP_TICKETS.has(v.issue)).map(([k]) => k);
    expect(bad).toEqual([]);
  });

  test('the scan parses every file in src/ (none skipped as unparseable)', () => {
    const failures = scanErrorSites(ROOT).filter((s) => s.kind === 'PARSE-FAILURE');
    expect(failures).toEqual([]);
  });
});

describe('the scanner itself: control and prove arms on planted source (#1738)', () => {
  let dir;
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  const lookup = (m) => (m === 'Bad label' ? 'asm-001' : null);
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'errid1738-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('control: errors that carry an ID are not reported', () => {
    write('src/core/linker.js', "class L { a() { this.error('Multiple entry points', 'MULTIPLE_ENTRY', 'lnk-008'); } }\n");
    write('src/core/interpreter.js', "throw new InterpreterRuntimeError('Division by zero', { id: 'int-001' });\ncliErrorExit('x', 1, null, 'int-002');\n");
    write('src/core/assembler.js', "class A { a() { this.error('Bad label'); } }\n");
    expect(gapCounts(dir, lookup)).toEqual({});
  });

  test('prove: each kind of error without an ID is reported', () => {
    write('src/core/linker.js', "class L { a() { this.error('planted linker error'); } }\nthrow new LinkerError('planted throw');\n");
    write('src/core/interpreter.js', "throw new InterpreterRuntimeError('planted', { explainKey: 'K' });\ncliErrorExit('planted cli');\nfatalExit('planted exit');\nconsole.error('planted print');\n");
    write('src/core/assembler.js', "class A { a() { this.error('planted, not in registry'); } }\n");
    write('src/testrunner/x.js', "throw new TestSpecError(`planted ${1}`);\n");
    expect(Object.keys(gapCounts(dir, lookup)).sort()).toEqual([
      'src/core/assembler.js | assembler this.error | planted, not in registry',
      'src/core/interpreter.js | cliErrorExit | planted cli',
      'src/core/interpreter.js | console.error | planted print',
      'src/core/interpreter.js | fatalExit | planted exit',
      'src/core/interpreter.js | new InterpreterRuntimeError | planted',
      'src/core/linker.js | linker this.error | planted linker error',
      'src/core/linker.js | new LinkerError | planted throw',
      'src/testrunner/x.js | new TestSpecError | planted ${…}',
    ]);
  });

  test('prove: internal self-checks (plain Error) are not counted as user errors', () => {
    write('src/utils/table.js', "throw new Error('table is malformed');\n");
    expect(gapCounts(dir, lookup)).toEqual({});
  });
});
