// docs/lcc-isa.md: "offset6 defaults to 0 if omitted in an assembly language
// instruction". ldr/str must emit the instruction with offset 0, exactly as
// blr/jmp/ret already do, and must not drop the word (which shifted every
// later address away from the label values pass 1 assigned).

const Assembler = require('../../src/core/assembler');

function words(src) {
  const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    return new Assembler().assembleSource(src, { inputFileName: 't.a', outputFileName: 't.e' }).outputBuffer;
  } finally {
    spy.mockRestore();
  }
}

describe('omitted offset6 defaults to 0', () => {
  test('control: explicit offset 0 on ldr/str', () => {
    expect(words('   ldr r0, fp, 0\n   str r0, fp, 0\n   halt\n')).toEqual([0x6140, 0x7140, 0xf000]);
  });

  test('control: blr and jmp already default an omitted offset6 to 0', () => {
    expect(words('   blr r1\n   jmp r1\n   halt\n')).toEqual([0x4040, 0xc040, 0xf000]);
  });

  test('ldr r0, fp is ldr r0, fp, 0', () => {
    expect(words('   ldr r0, fp\n   halt\n')).toEqual([0x6140, 0xf000]);
  });

  test('str r0, fp is str r0, fp, 0', () => {
    expect(words('   str r0, fp\n   halt\n')).toEqual([0x7140, 0xf000]);
  });

  test('later pc-relative references still reach their labels', () => {
    // str at 0, x at 1, ld at 2: ld's offset is 1 - (2 + 1) = -2 -> 0x1fe.
    expect(words('   str r0, fp\nx: .word 7\n   ld r1, x\n   halt\n'))
      .toEqual([0x7140, 0x0007, 0x23fe, 0xf000]);
  });
});
