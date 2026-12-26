// .word label-plus-offset with a one-sided space (#1635, finding F08).
//
// LCC 6.3 and LCC 6.5 accept every spacing of label arithmetic in .word and
// store the same value (probe on issue #1633, 2026-12-25; program
// `halt` / `x: .word 7` / `.word <spelling>`, x at address 1):
//
//   x+3 → 4   x +3 → 4   x+ 3 → 4   x + 3 → 4   x-3 → -2   x -3 → -2
//
// and, probed the same way for this fix (2026-12-25):
//   x- 3 → -2   x - 3 → -2   5 +3 → 5   x + → "Missing number"
//
// Before this fix lccjs stored 1 for `x +3` and `x -3` (offset silently dropped)
// and rejected `x+ 3` with "Bad label". The expected values below are the
// LCC 6.3/6.5 values from that probe.

const Assembler = require('../../src/core/assembler');

function assemble(spelling) {
  const src = `   halt\nx: .word 7\n   .word ${spelling}\n`;
  const r = new Assembler().assembleSource(src, { inputFileName: 'p.a' });
  const b = r.outputBytes;
  return {
    word: b.readUInt16LE(b.length - 2),   // the .word under test is the last word
    header: Array.from(b.slice(0, b.length - 6)), // everything before the 3 code words
  };
}

const HEADER_WITH_A_ENTRY = assemble('x+3').header; // 'o', 'A' 2 0, 'C' (relocation for address 2)

describe('.word label±offset: one-sided spaces (red before #1635 fix)', () => {
  test.each([
    ['x +3', 4],
    ['x+ 3', 4],
    ['x -3', 0xFFFE],
    ['x- 3', 0xFFFE],
  ])('%s stores the LCC 6.3/6.5 value', (spelling, expected) => {
    const { word, header } = assemble(spelling);
    expect(word).toBe(expected);
    // Same relocation (A) entry as the unspaced form: the word holds an address.
    expect(header).toEqual(HEADER_WITH_A_ENTRY);
  });
});

describe('controls: spellings that already worked are unchanged', () => {
  test.each([
    ['x+3', 4],
    ['x + 3', 4],
    ['x-3', 0xFFFE],
    ['x - 3', 0xFFFE],
    ['x', 1],
    ['3', 3],
    ['+3', 3],
    ['-3', 0xFFFD],
  ])('%s', (spelling, expected) => {
    expect(assemble(spelling).word).toBe(expected);
  });

  test('the A-entry control really has an A entry (guards the header comparison)', () => {
    expect(String.fromCharCode(HEADER_WITH_A_ENTRY[1])).toBe('A');
    expect(assemble('3').header).not.toEqual(HEADER_WITH_A_ENTRY);
  });

  test('a number first is unchanged: `.word 5 +3` stores 5 (as LCC 6.3/6.5 do)', () => {
    expect(assemble('5 +3').word).toBe(5);
  });

  test('`x +` still reports a missing number', () => {
    expect(() => assemble('x +')).toThrow(/Missing number/);
  });
});
