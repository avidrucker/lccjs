// The disassembler throws a TypeError when it decodes a word whose branch or
// data target lies past the end of the program (#1601). Found by assembler
// fuzzing: each program below assembles cleanly. The cases are test.failing
// until #1601 picks an output for out-of-range targets.

const fs = require('fs');
const os = require('os');
const path = require('path');
const Assembler = require('../../src/core/assembler');
const Disassembler = require('../../src/extra/disassembler');

function disassembleSource(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lccjs-dis-oor-'));
  const log = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const { outputBytes } = new Assembler().assembleSource(src, { inputFileName: 't.a', outputFileName: 't.e' });
    const file = path.join(dir, 't.e');
    fs.writeFileSync(file, Buffer.from(outputBytes));
    new Disassembler().disassemble(file);
  } finally {
    log.mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe('disassembler: targets past the end of the program', () => {
  test('control: data after halt is treated as data and disassembles', () => {
    expect(() => disassembleSource('   ld r0, t\n   halt\nt: .word 3\n   .word 300\n')).not.toThrow();
  });

  test('control: data skipped by .start disassembles', () => {
    expect(() => disassembleSource('   .start main\nt: .word 300\nmain: ld r0, t\n   halt\n')).not.toThrow();
  });

  test.failing.each([
    ['.word 100 (brz +100)', '   .word 100\n'],
    ['.zero 10 (last brz +0 targets address 10)', '   .zero 10\n'],
    ['data first, no .start', 't: .word 300\nmain: ld r0, t\n   halt\n'],
  ])('%s does not throw (#1601)', (_name, src) => {
    expect(() => disassembleSource(src)).not.toThrow();
  });
});
