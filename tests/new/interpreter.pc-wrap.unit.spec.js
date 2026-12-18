// The PC is a 16-bit register: fetching the word at 0xFFFF must leave pc = 0,
// as every other pc write in the interpreter already masks with & 0xFFFF.
// Without the mask, execution ran on through mem[0x10000...] (undefined)
// until the step cap and ended with exit 0 and no output.
// Not yet checked against the oracle: see public_experiments/
// review_2026_12_open_questions cases G01/G02.

const Assembler = require('../../src/core/assembler');
const Interpreter = require('../../src/core/interpreter');

const PROGRAM = (jump) => [
  '   ld r1, flag', '   cmp r1, 0', '   brnz done',   // second pass: flag set -> done
  '   mov r1, 1', '   st r1, flag',
  '   mov r0, -1', '   add r2, r2, 1',                // r0 = 0xFFFF; clear Z so brz at 0xFFFF falls through
  jump,
  'done: mov r0, 7', '   dout', '   halt', 'flag: .word 0', '',
].join('\n');

function run(src) {
  const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
  const { outputBytes } = new Assembler().assembleSource(src, { inputFileName: 't.a', outputFileName: 't.e' });
  spy.mockRestore();
  const it = new Interpreter({ write: () => {} });
  it.executeBuffer(outputBytes, { maxSteps: 100000 });
  return it;
}

describe('pc wraps from 0xFFFF to 0', () => {
  test('control: the same program without the jump prints 7 and halts', () => {
    const it = run(PROGRAM('   br done'));
    expect(it.output).toBe('7');
    expect(it.maxStepsReached).toBe(false);
  });

  test('jumping to 0xFFFF wraps to address 0 and the program finishes', () => {
    const it = run(PROGRAM('   jmp r0'));
    expect(it.maxStepsReached).toBe(false);
    expect(it.pc).toBeLessThanOrEqual(0xffff);
    expect(it.output).toBe('7');
  });
});
