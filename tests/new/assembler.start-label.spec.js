// Undefined .start label (#1645, finding F16): match LCC 6.3.
//
// Evidence (issue #1598, 2026-12-25). For a 5-line file whose `.start main`
// names a label that is never defined:
//   LCC 6.3:  "Starting assembly pass 1" / "Label on .start directive not in program",
//             exit 1, no line number (reported right after pass 1).
//   LCC 6.5:  no error; ignores the .start and runs from address 0.
//   lccjs (before): "Error on line 6 of p.a:" / "Undefined label" — line 6 does not exist.
// Avi's ruling (#1645): match LCC 6.3. Whether to add the .start line number is a
// separate open question for Charlie.

const Assembler = require('../../src/core/assembler');

const UNDEFINED_START = '   .start main\n   mov r0, 7\n   dout r0\n   nl\n   halt\n';
const MESSAGE = 'Label on .start directive not in program';

function assembleCapturing(src) {
  const printed = [];
  const spy = jest.spyOn(console, 'error').mockImplementation((m) => { printed.push(String(m)); });
  let error = null;
  let result = null;
  try {
    result = new Assembler().assembleSource(src, { inputFileName: 'p.a' });
  } catch (e) {
    error = e;
  } finally {
    spy.mockRestore();
  }
  return { printed, error, result };
}

describe('undefined .start label (red before the #1645 fix)', () => {
  test('fails with the LCC 6.3 message, no line number, no "Undefined label"', () => {
    const { printed, error } = assembleCapturing(UNDEFINED_START);
    expect(error).not.toBeNull();
    expect(error.message).toBe(MESSAGE);
    expect(printed).toEqual([MESSAGE]);
    expect(printed.join('\n')).not.toMatch(/Error on line|Undefined label/);
  });

  test('is reported after pass 1, before pass-2 errors (LCC 6.3 order)', () => {
    // A pcoffset error is a pass-2 error; LCC 6.3 still reports only the .start message.
    const src = '   .start main\n   br far\n   .zero 300\nfar: halt\n';
    const { printed, error } = assembleCapturing(src);
    expect(error.message).toBe(MESSAGE);
    expect(printed).toEqual([MESSAGE]);
  });

  test('--show-err-id style id is registered for the message', () => {
    const { lookupErrorId } = require('../../src/utils/errorIds');
    expect(lookupErrorId(MESSAGE)).toBe('asm-032');
  });
});

describe('controls (pass before and after)', () => {
  test('a defined .start label sets the start address (S header entry)', () => {
    const src = '   .start main\n   halt\nmain: mov r0, 9\n   halt\n';
    const { error, result } = assembleCapturing(src);
    expect(error).toBeNull();
    const b = result.outputBytes;
    expect(String.fromCharCode(b[1])).toBe('S');
    expect(b.readUInt16LE(2)).toBe(1);
  });

  test('no .start: no S entry, start defaults to 0', () => {
    const { error, result } = assembleCapturing('   halt\n');
    expect(error).toBeNull();
    expect(String.fromCharCode(result.outputBytes[1])).toBe('C');
  });

  test('an ordinary undefined label still reports its line and "Undefined label"', () => {
    const { printed, error } = assembleCapturing('   br nowhere\n   halt\n');
    expect(error).not.toBeNull();
    expect(printed.join('\n')).toMatch(/Error on line 1 of p\.a:[\s\S]*Undefined label/);
  });
});
