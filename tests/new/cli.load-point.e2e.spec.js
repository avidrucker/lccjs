// `-l<load point>` through the real CLI (issues #1668 and #1687): match LCC 6.3 / LCC 6.5.
//
// Evidence: public_experiments/load_point_1668/ (probe.js, results-2026-12-26.json).
// LCC 6.3 and 6.5 agreed on all 300 runs. What they do:
//   - The value is hex (`-l100`), or decimal after `#` (`-l#256`). Like C's strtol:
//     an optional sign and `0x`, then as many digits as parse (`-l1z` is 1).
//     `-L` works too. `-l` alone takes the next argument as the value.
//   - No digits, a negative value or one above 0xFFFF: `Bad load point specified: <arg>`
//     (or just `Bad load point specified` when `-l` is the last argument), on stdout,
//     exit 1, before anything is assembled: no files are written.
//   - A program that doesn't fit below 0xFFFF (load point + size > 0xFFFF):
//     `Memory overflow` on stdout, exit 1, program not run (the .e, .lst and .bst
//     are still written).
//   - A valid load point loads the code there, adds it to every A-entry word, and the
//     report footer says `Load point = <hex> (hex)`.
//
// Not copied (judgement, flagged for Avi): in LCC, an invalid `-l` that follows a valid
// one (`-l100 -lzz`) silently sets the load point to 0 with no error. lccjs reports it.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, '../../src/cli/lcc.js');
const C_A = '    mov r0, 5\n    dout r0\n    nl\n    halt\n'; // 4 words
const REL_A = [ // 13 words; prints the word at p's target (7), p itself, then lea x
  '    ld r1, p', '    ldr r0, r1, 0', '    dout r0', '    nl',
  '    mov r0, r1', '    dout r0', '    nl',
  '    lea r0, x', '    dout r0', '    nl', '    halt',
  'x:  .word 7', 'p:  .word x', '',
].join('\n');

const BANNER = /^(Starting |lst file = |bst file = |=+ ?Output|\s*$)/;

// Runs `lcc <file> ...flags` in a fresh dir. input '.e' first builds the .e with a plain run.
function lcc(src, input, flags) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lp1668-'));
  try {
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
    fs.writeFileSync(path.join(dir, 'p.a'), src);
    const run = (args) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', input: '', timeout: 10000 });
    if (input === '.e') {
      run(['p.a']);
      fs.rmSync(path.join(dir, 'p.lst'), { force: true });
      fs.rmSync(path.join(dir, 'p.bst'), { force: true });
    }
    const before = new Set(fs.readdirSync(dir));
    const r = run([`p${input}`, ...flags]);
    const written = fs.readdirSync(dir).filter((f) => !before.has(f)).sort();
    const bst = fs.existsSync(path.join(dir, 'p.bst')) ? fs.readFileSync(path.join(dir, 'p.bst'), 'utf8') : null;
    const output = r.stdout.split('\n').filter((l) => !BANNER.test(l)).join('\n');
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, output, written, bst };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const loadPointLine = (bst) => (bst && (bst.match(/Load point\s*=\s*(\S+) \(hex\)/) || [])[1]) || null;

describe('bad load point: LCC message on stdout, exit 1, nothing written (red before #1668)', () => {
  const cases = [
    [['-l'], 'Bad load point specified'],
    [['-lzz'], 'Bad load point specified: -lzz'],
    [['-l#'], 'Bad load point specified: -l#'],
    [['-l#abc'], 'Bad load point specified: -l#abc'],
    [['-l-1'], 'Bad load point specified: -l-1'],
    [['-l#-1'], 'Bad load point specified: -l#-1'],
    [['-l10000'], 'Bad load point specified: -l10000'],
    [['-l#65536'], 'Bad load point specified: -l#65536'],
    [['-l', '-r'], 'Bad load point specified: -r'],
    [['-lzz', '-l100'], 'Bad load point specified: -lzz'],
    [['-l100', '-l10000'], 'Bad load point specified: -l10000'],
  ];
  for (const input of ['.a', '.e']) {
    test.each(cases)(`p${input} %j`, (flags, message) => {
      const r = lcc(C_A, input, flags);
      expect(r.status).toBe(1);
      expect(r.stdout.trim()).toBe(message);
      expect(r.stderr).toBe('');
      expect(r.written).toEqual([]);
    });
  }
});

describe('memory overflow: "Memory overflow" on stdout, exit 1, program not run (red before #1668)', () => {
  const cases = [
    [C_A, ['-lFFFC']], [C_A, ['-lFFFF']], [C_A, ['-l#65532']],
    [REL_A, ['-lFFF3']], [REL_A, ['-lFFFA']],
  ];
  for (const input of ['.a', '.e']) {
    test.each(cases.map(([src, f]) => [f.join(' '), src, f]))(`p${input} %s`, (_name, src, flags) => {
      const r = lcc(src, input, flags);
      expect(r.status).toBe(1);
      expect(r.stdout.trim().split('\n').pop()).toBe('Memory overflow');
      expect(r.stdout).not.toMatch(/Starting interpretation/);
      expect(r.output).toBe('Memory overflow'); // no program output
      expect(r.written).toEqual(input === '.a' ? ['p.bst', 'p.e', 'p.lst'] : ['p.bst', 'p.lst']);
    });
  }

  // LCC's report on overflow: 0 instructions executed; program size = the assembled
  // size for .a input, 0 for .e input (the program was never loaded).
  test.each([['.a', '4'], ['.e', '0']])('p%s -lFFFC report: 0 executed, program size %s', (input, size) => {
    const r = lcc(C_A, input, ['-lFFFC']);
    expect(r.bst).toMatch(/Instructions executed\s*=\s*0 \(hex\)/);
    expect((r.bst.match(/Program size\s*=\s*(\S+) \(hex\)/) || [])[1]).toBe(size);
    expect(loadPointLine(r.bst)).toBe('fffc');
  });
});

describe('valid load point: relocated run and report footer (red before #1687)', () => {
  const cases = [
    // [program, flags, expected output, expected footer load point (hex)]
    [REL_A, ['-l100'], '7\n267\n267', '100'],
    [REL_A, ['-l#256'], '7\n267\n267', '100'],
    [REL_A, ['-l0100'], '7\n267\n267', '100'],
    [REL_A, ['-l+100'], '7\n267\n267', '100'],
    [REL_A, ['-l0x100'], '7\n267\n267', '100'],
    [REL_A, ['-L100'], '7\n267\n267', '100'],
    [REL_A, ['-l', '100'], '7\n267\n267', '100'],
    [REL_A, ['-l100', '-l200'], '7\n523\n523', '200'],
    [REL_A, ['-lff'], '7\n266\n266', 'ff'],
    [REL_A, ['-l1z'], '7\n12\n12', '1'],
    [REL_A, ['-l#1z'], '7\n12\n12', '1'],
    [REL_A, ['-lFFF0'], '7\n-5\n-5', 'fff0'],
    [REL_A, ['-lFFF2'], '7\n-3\n-3', 'fff2'], // last word at 0xFFFE: fits
    [C_A, ['-lFFFB'], '5', 'fffb'], // last word at 0xFFFE: fits
  ];
  for (const input of ['.a', '.e']) {
    test.each(cases.map(([src, f, out, lp]) => [f.join(' '), src, f, out, lp]))(`p${input} %s`, (_name, src, flags, out, lp) => {
      const r = lcc(src, input, flags);
      expect(r.status).toBe(0);
      expect(r.output).toBe(out);
      expect(loadPointLine(r.bst)).toBe(lp);
    });
  }
});

describe('controls: no -l and -l0 (pass before and after)', () => {
  for (const input of ['.a', '.e']) {
    test.each([[[]], [['-l0']], [['-l#0']]])(`p${input} %j`, (flags) => {
      const r = lcc(REL_A, input, flags);
      expect(r.status).toBe(0);
      expect(r.output).toBe('7\n11\n11');
      expect(loadPointLine(r.bst)).toBe('0');
    });
  }
});

describe('not copied from LCC: an invalid -l after a valid one', () => {
  // LCC 6.3/6.5 run at load point 0 with no error here; lccjs reports the bad value.
  test('-l100 -lzz is a bad load point', () => {
    const r = lcc(C_A, '.a', ['-l100', '-lzz']);
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe('Bad load point specified: -lzz');
    expect(r.written).toEqual([]);
  });
});
