// lcc -r / -m on the real CLI path (#1628).
//
// The -r (register display) and -m (memory display) code lived only in
// Interpreter#executeBuffer(); the CLI runs programs with interpreter.run(), so
// on the command line both flags printed nothing. The older tests in
// interpreter-output-flags.behavior.spec.js call executeBuffer() directly, which
// is why they passed while the CLI was broken. These tests run the real CLI.
//
// Expected text: LCC 6.5 and LCC 6.3 output for this program with `-r -m`,
// captured 2026-12-25 (identical in both versions, including in the .lst file).
//
// Two values on the `pc = … ir = … NZCV = …` line still differ from LCC and are
// NOT part of #1628, so that line is checked for pc and format only:
//   - NZCV: LCC shows 1010 after `cmp r1, r2` (1 vs 2), lccjs 1000 — the carry
//     question, finding F04, issue #1627.
//   - ir: LCC shows the word at the final pc (here 0000); lccjs shows the last
//     instruction run (f000, halt) — issue #1665.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, '..', '..', 'src', 'cli', 'lcc.js');
const PROGRAM = '   mov r1, 1\n   mov r2, 2\n   cmp r1, r2\n   dout r1\n   nl\n   halt\n';

// Everything LCC prints after the "==== Output" line.
const MEM_DISPLAY = [
  '---------------------------------------------- Memory display',
  '0000: d201',
  '0001: d402',
  '0002: 8042',
  '0003: f202',
  '0004: f001',
  '0005: f000',
  '--------------------------------------- End of memory display',
].join('\n');
const PC_LINE_LCC = 'pc = 0006  ir = 0000  NZCV = 1010';
// pc exact; ir and NZCV: any 4 hex digits / 4 bits (see the note above).
const PC_LINE_PATTERN = /^pc = 0006  ir = [0-9a-f]{4}  NZCV = [01]{4}$/;
const PC_LINE_PLACEHOLDER = '<pc line>';
const REG_DISPLAY = [
  '-------------------------------------------- Register display',
  PC_LINE_PLACEHOLDER,
  'r0 = 0000  r1 = 0001  r2 = 0002  r3 = 0000  ',
  'r4 = 0000  fp = 0000  sp = 0000  lr = 0000  ',
  '------------------------------------- End of register display',
].join('\n');
const LCC_AFTER_OUTPUT_R_M = `1\n\n\n${MEM_DISPLAY}\n\n${REG_DISPLAY}\n`;

// Replace the pc/ir/NZCV line with the placeholder after checking it, so the
// rest of the text can be compared exactly with LCC's.
function normalizePcLine(text) {
  const lines = text.split('\n');
  const i = lines.findIndex((l) => l.startsWith('pc = '));
  if (i === -1) return text;
  expect(lines[i]).toMatch(PC_LINE_PATTERN);
  lines[i] = PC_LINE_PLACEHOLDER;
  return lines.join('\n');
}

test('the pattern accepts LCC\'s own pc line (guards the normalization)', () => {
  expect(PC_LINE_LCC).toMatch(PC_LINE_PATTERN);
});

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcc-1628-'));
  fs.writeFileSync(path.join(dir, 'name.nnn'), 'Tester\n');
  fs.writeFileSync(path.join(dir, 'c.a'), PROGRAM);
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

function lcc(...flags) {
  const r = spawnSync(process.execPath, [CLI, 'c.a', ...flags], { cwd: dir, encoding: 'utf8', input: '' });
  const afterOutput = r.stdout.split('====================================================== Output\n')[1];
  const lst = fs.existsSync(path.join(dir, 'c.lst')) ? fs.readFileSync(path.join(dir, 'c.lst'), 'utf8') : '';
  return { status: r.status, stdout: r.stdout, afterOutput, lst };
}

describe('control: a plain run (passes before and after the fix)', () => {
  test('prints the program output and no display', () => {
    const r = lcc();
    expect(r.status).toBe(0);
    expect(r.afterOutput).toBe('1\n\n');
    expect(r.stdout).not.toMatch(/Register display|Memory display/);
    expect(r.lst).not.toMatch(/Register display|Memory display/);
  });
});

describe('prove: -r and -m print what LCC 6.3/6.5 print (red before the #1628 fix)', () => {
  test('-r -m: identical to LCC after the Output line', () => {
    const r = lcc('-r', '-m');
    expect(r.status).toBe(0);
    expect(normalizePcLine(r.afterOutput)).toBe(LCC_AFTER_OUTPUT_R_M);
  });

  test('-r alone prints the register display', () => {
    const r = lcc('-r');
    expect(normalizePcLine(r.afterOutput)).toBe(`1\n\n\n${REG_DISPLAY}\n`);
  });

  test('-m alone prints the memory display', () => {
    const r = lcc('-m');
    expect(r.afterOutput).toBe(`1\n\n\n${MEM_DISPLAY}\n`);
  });

  test('the displays are also in the .lst file, as in LCC', () => {
    const r = lcc('-r', '-m');
    expect(r.lst).toContain(MEM_DISPLAY);
    expect(normalizePcLine(r.lst)).toContain(REG_DISPLAY);
  });
});
