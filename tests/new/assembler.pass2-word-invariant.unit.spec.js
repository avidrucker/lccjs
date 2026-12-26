// Pass 1 reserves one word per instruction. Pass 2 must emit exactly that
// word (or a placeholder when an error was reported), so pass-2 addresses
// always equal the label values pass 1 assigned. Before this invariant, an
// encoder returning null emitted nothing and did not advance locCtr:
//  - with no error reported, the instruction vanished silently;
//  - in a subclass that collects errors instead of aborting (multi-error
//    reporting), every later address drifted and produced cascading errors.

const Assembler = require('../../src/core/assembler');

function quietly(fn) {
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  const err = jest.spyOn(console, 'error').mockImplementation(() => {});
  try { return fn(); } finally { log.mockRestore(); err.mockRestore(); }
}
const opts = { inputFileName: 't.a', outputFileName: 't.e' };

describe('an encoder that returns null without reporting an error', () => {
  // Extension seam: subclasses (e.g. AssemblerPlus) register encoders here.
  function withNullEncoder() {
    const a = new Assembler();
    a._instructionTable.zzz = { encoder: () => null, operandShape: '' };
    return a;
  }

  test('control: a registered encoder that returns a word is emitted', () => {
    const a = new Assembler();
    a._instructionTable.zzz = { encoder: () => 0x1234, operandShape: '' };
    expect(quietly(() => a.assembleSource('   zzz\n   halt\n', opts)).outputBuffer).toEqual([0x1234, 0xf000]);
  });

  test('fails assembly instead of silently dropping the instruction', () => {
    expect(() => quietly(() => withNullEncoder().assembleSource('   zzz\n   halt\n', opts)))
      .toThrow(/no machine word/i);
  });
});

describe('a subclass that collects errors instead of aborting', () => {
  class CollectingAssembler extends Assembler {
    error(message) { this.errors.push(message); this.errorFlag = true; }
  }
  // ldr's offset6 is out of range, so its encoder reports an error and returns
  // null. x is at address 1 and ld is at 2, so ld's offset must be -2 (0x1fe).
  const SRC = '   ldr r0, fp, 99\nx: .word 7\n   ld r1, x\n   halt\n';

  test('control: with a valid offset there are no errors and ld reaches x', () => {
    const a = new CollectingAssembler();
    const r = quietly(() => a.assembleSource(SRC.replace('99', '1'), opts));
    expect(a.errors).toEqual([]);
    expect(r.outputBuffer[2]).toBe(0x23fe);
  });

  test('one bad instruction yields one error and later addresses stay aligned', () => {
    // assembleSource() still throws at the end of pass 2 when errors were
    // collected; a collecting caller reads the pass-2 state after catching it.
    const a = new CollectingAssembler();
    expect(() => quietly(() => a.assembleSource(SRC, opts))).toThrow(/Errors encountered during Pass 2/);
    expect(a.errors).toHaveLength(1);
    expect(a.errors[0]).toMatch(/offset6 out of range/);
    expect(a.outputBuffer).toHaveLength(4);
    expect(a.outputBuffer[2]).toBe(0x23fe);
  });
});
