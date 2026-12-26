// 0b binary literals (issue #1639, finding F12): match LCC 6.3 / LCC 6.5.
//
// Evidence: public_experiments/binary_literals_1639/ (probe.js runs each case through
// LCC 6.3, LCC 6.5 and lccjs; gen-expected.js turns the LCC 6.5 results into
// expected-lcc65.json, which this file reads). LCC 6.3 and 6.5 agree on every
// binary-parsing case; where they differ (negative `mov` immediates, the imm9 message)
// they differ for decimal and hex too, and lccjs keeps its existing behavior for those.
//
// The rules LCC follows (6.3 == 6.5):
//   - `0b`/`0B` prefix, optional leading `-` or `+`.
//   - Only the first 16 characters after the prefix count. A character other than
//     0/1 among them is "Bad bit in binary number"; anything after them is ignored
//     (0b + 17 ones is 0xFFFF; 0b0 + 16 ones is 0x7FFF; 16 ones then `2` is 0xFFFF).
//   - `0b` with no digits is 0.
//   - The value is then range-checked like decimal: imm5 `0b11111` is 31, out of range.
//
// Compared per case: the code words after the .e header's 'C' byte, or the error
// message and line. Header entries are not compared (README: the A-entry quirk).

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Assembler = require('../../src/core/assembler');

const EXPECTED = require('../../public_experiments/binary_literals_1639/expected-lcc65.json');

// LCC 6.5 words its imm9 range error "imm9 out of range"; LCC 6.3 and lccjs say
// "mov immediate value out of range" for the same value in hex (C11) too. Not a
// binary question, so the binary case keeps lccjs's existing hex wording.
const MESSAGE_OVERRIDE = {
  C10: 'mov immediate value out of range',
  C12: 'mov immediate value out of range',
};

function assemble(src) {
  const printed = [];
  const spy = jest.spyOn(console, 'error').mockImplementation((m) => { printed.push(String(m)); });
  let error = null;
  let result = null;
  try {
    result = new Assembler().assembleSource(src, { inputFileName: 't.a' });
  } catch (e) {
    error = e;
  } finally {
    spy.mockRestore();
  }
  return { printed, error, result };
}

function codeWords(bytes) {
  const b = Buffer.from(bytes);
  let i = 1;
  while (b[i] !== 0x43) i += 3;
  return b.slice(i + 1).toString('hex');
}

describe('binary literals match LCC 6.5 (red before the #1639 fix)', () => {
  test.each(EXPECTED.cases.map((c) => [c.id, c.question, c]))('%s %s', (id, _q, c) => {
    const { printed, error, result } = assemble(c.src);
    if (c.error) {
      expect(error).not.toBeNull();
      expect(printed[0]).toMatch(new RegExp(`on line ${c.line} of t\\.a`));
      expect(error.message).toBe(MESSAGE_OVERRIDE[id] || c.error);
    } else {
      expect(error).toBeNull();
      expect(codeWords(result.outputBytes)).toBe(c.code);
    }
  });
});

describe('a binary literal means the same as its decimal value at every site (lccjs)', () => {
  // These sites differ from LCC for decimal too (A26/A29/A27 in the README); the
  // binary form must at least do exactly what the decimal form does.
  test.each([
    ['ld r0, 0b11', 'ld r0, 3'],
    ['lea r0, 0b11', 'lea r0, 3'],
    ['ld r0, *+0b10', 'ld r0, *+2'],
    ['.word *+0b1', '.word *+1'],
  ])('%s == %s', (bin, dec) => {
    const a = assemble(`   ${bin}\n   halt\n   .word 7\n`);
    const b = assemble(`   ${dec}\n   halt\n   .word 7\n`);
    expect(a.error).toBeNull();
    expect(Buffer.from(a.result.outputBytes).toString('hex')).toBe(Buffer.from(b.result.outputBytes).toString('hex'));
  });
});

describe('controls (pass before and after)', () => {
  test.each([
    ['.word 5', '0500'],
    ['.word 0x5', '0500'],
    ['.word -5', 'fbff'],
    [".word 'A'", '4100'],
    ['.word 0', '0000'],
  ])('%s is unchanged', (line, word) => {
    const { error, result } = assemble(`   halt\n   ${line}\n`);
    expect(error).toBeNull();
    expect(codeWords(result.outputBytes)).toBe(`00f0${word}`);
  });

  test('a label that merely starts with b is still a label', () => {
    const { error, result } = assemble('   ld r0, b0b1\n   halt\nb0b1: .word 3\n');
    expect(error).toBeNull();
    expect(codeWords(result.outputBytes)).toBe('012000f00300');
  });

  test('the error id is registered', () => {
    const { lookupErrorId } = require('../../src/utils/errorIds');
    expect(lookupErrorId('Bad bit in binary number')).toBe('asm-033');
  });
});

describe('program output through the real CLI matches LCC 6.5', () => {
  const runCases = EXPECTED.cases.filter((c) => c.output !== undefined);
  test.each(runCases.map((c) => [c.id, c.question, c]))('%s %s', (_id, _q, c) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bin1639-'));
    try {
      fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
      fs.writeFileSync(path.join(dir, 't.a'), c.src);
      const res = spawnSync(process.execPath, [path.join(__dirname, '../../src/cli/lcc.js'), 't.a'], {
        cwd: dir, encoding: 'utf8', input: '', timeout: 10000,
      });
      expect(res.status).toBe(0);
      const BANNER = /^(Starting |lst file = |bst file = |=+ ?Output|Loading |Creating |Linking |\s*$)/;
      const output = res.stdout.split('\n').filter((l) => !BANNER.test(l)).join('\n').trim();
      expect(output).toBe(c.output);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
