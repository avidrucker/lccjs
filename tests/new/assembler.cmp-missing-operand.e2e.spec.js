// `cmp` with its second operand missing, through the real CLI (issue #1707): match LCC 6.5.
//
// Evidence: public_experiments/cmp_missing_operand_1707/ (probe.js, cases.js, results.json).
// LCC 6.3 and LCC 6.5 agree on every case below. What they do:
//   - `cmp r0`, `cmp r0,`, with a comment, a tab, `fp`, a label in front: the error block
//     `Error on line N of <file>:`, the source line, `Missing operand`; exit 1.
//   - `cmp r0, 0`, `cmp r0, r1`, `cmp r0, -1`, ... assemble; the .e words are listed below.
// lccjs before this fix assembled `cmp r0` as `cmp r0, 0` (word 0x8020), exit 0.
//
// Kept as lccjs already does it (not part of this issue): lccjs prints the error block on
// stderr and writes no .e on error; LCC prints on stdout and leaves a cut-short .e
// (stream audit: issue #1685).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, '../../src/cli/lcc.js');

// Assembles t.a in a fresh dir; returns exit code, stderr and the .e bytes as hex (or null).
function assemble(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cmp1707-'));
  try {
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
    fs.writeFileSync(path.join(dir, 't.a'), src);
    const r = spawnSync(process.execPath, [CLI, 't.a'], { cwd: dir, encoding: 'utf8', input: '', timeout: 10000 });
    const e = path.join(dir, 't.e');
    return { exit: r.status, stderr: r.stderr, e: fs.existsSync(e) ? fs.readFileSync(e).toString('hex') : null };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('cmp with a missing second operand is "Missing operand", like LCC 6.3/6.5 (#1707)', () => {
  // [source line as written in t.a, after 3 spaces of indent unless it has a label]
  const MISSING = [
    '   cmp r0',
    '   cmp r0,',
    '   cmp r0 ,',
    '   cmp r0 ; note',
    '   cmp r0, ; note',
    '   cmp r0;note',
    '   cmp\tr5',
    '   cmp fp',
    'top: cmp r0',
    '   cmp', // already matched LCC before the fix
  ];
  test.each(MISSING)('%j', (line) => {
    const r = assemble(`${line}\n   halt\nx: .word 3\n`);
    expect(r.stderr).toBe(`Error on line 1 of t.a:\n${line}\nMissing operand\n`);
    expect(r.exit).toBe(1);
    expect(r.e).toBeNull();
  });

  test('the error names the right line when cmp r0 is not first', () => {
    const r = assemble('   mov r0, 1\n   cmp r0\n   halt\n');
    expect(r.stderr).toBe('Error on line 2 of t.a:\n   cmp r0\nMissing operand\n');
    expect(r.exit).toBe(1);
  });
});

describe('cmp with both operands assembles the same as LCC 6.3/6.5 (controls, #1707)', () => {
  // [line, .e hex from LCC 6.5 (== LCC 6.3)], each followed by halt and x: .word 3
  const OK = [
    ['   cmp r0, 0', '6f43208000f00300'],
    ['   cmp r0, r1', '6f43018000f00300'],
    ['   cmp r0, -1', '6f433f8000f00300'],
    ['   cmp r0, r7', '6f43078000f00300'],
    ['   cmp r7, 15', '6f43ef8100f00300'],
    ['   cmp r0, -16', '6f43308000f00300'],
  ];
  test.each(OK)('%j', (line, hex) => {
    const r = assemble(`${line}\n   halt\nx: .word 3\n`);
    expect(r.exit).toBe(0);
    expect(r.e).toBe(hex);
  });

  test('cmp r0, x (a label) stays "Bad number", like LCC', () => {
    const r = assemble('   cmp r0, x\n   halt\nx: .word 3\n');
    expect(r.stderr).toBe('Error on line 1 of t.a:\n   cmp r0, x\nBad number\n');
    expect(r.exit).toBe(1);
  });
});
