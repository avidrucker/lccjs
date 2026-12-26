// sout, the s/m dump traps and the -m memory display wrote one chunk per
// character / per line. Through the CLI each chunk is a process.stdout.write:
// a 1.18 MB sout workload spent 84% of its CPU time in writeUtf8String
// (700 ms to /dev/null, ~2 s through a pipe, vs 80 ms in-process). Each now
// builds its text and writes it once. The bytes must not change.
const Assembler = require('../../src/core/assembler');
const Interpreter = require('../../src/core/interpreter');

function asm(src) {
  return Buffer.from(new Assembler().assembleSource(src, { inputFileName: 't.a', outputFileName: 't.e' }).outputBytes);
}

// Runs a program with a write spy; returns the chunks the interpreter wrote.
function chunks(src, opts = {}) {
  const writes = [];
  const it = new Interpreter({ write: (m) => { writes.push(m); } });
  it.executeBuffer(asm(src), { maxSteps: 100000, inputBuffer: '', pauseOnInput: true, readStdin: false, ...opts });
  return { writes, text: writes.join(''), output: it.output };
}

const MSG = 'the quick brown fox\n';

describe('control arm: writes that were already one chunk', () => {
  test('dout writes one chunk', () => {
    const r = chunks('   mov r0, 42\n   dout r0\n   halt\n');
    expect(r.writes).toEqual(['42']);
  });
  test('the spy sees every byte: joined chunks equal the output buffer', () => {
    const r = chunks(`   lea r0, s\n   sout r0\n   mov r0, 7\n   dout r0\n   halt\ns: .string "${MSG.replace('\n', '\\n')}"\n`);
    expect(r.text).toBe(r.output);
    expect(r.text).toBe(`${MSG}7`);
  });
});

describe('prove arm: one write per trap, same bytes', () => {
  test('sout of a 20-character string', () => {
    const r = chunks(`   lea r0, s\n   sout r0\n   halt\ns: .string "${MSG.replace('\n', '\\n')}"\n`);
    expect(r.text).toBe(MSG);
    expect(r.writes).toHaveLength(1);
  });

  test('sout of an empty string writes nothing', () => {
    const r = chunks('   lea r0, s\n   sout r0\n   halt\ns: .word 0\n');
    expect(r.writes).toEqual([]);
  });

  test('s (stack dump) with three words and fp marked', () => {
    const r = chunks('   mov r1, 5\n   push r1\n   push r1\n   mov fp, sp\n   push r1\n   s\n   halt\n');
    expect(r.text).toBe('Stack:\nfffd: 0005\nfffe: 0005 <--- fp\nffff: 0005\n');
    expect(r.writes).toHaveLength(1);
  });

  test('s with an empty stack', () => {
    const r = chunks('   s\n   halt\n');
    expect(r.text).toBe('Stack empty\n');
    expect(r.writes).toHaveLength(1);
  });

  test('m (memory dump) of a 3-word program', () => {
    const r = chunks('   m\n   halt\n   .word 0x1234\n');
    expect(r.text).toBe('0000: f00b\n0001: f000\n0002: 1234\n');
    expect(r.writes).toHaveLength(1);
  });

  test('-m memory display after the run', () => {
    const r = chunks('   halt\n   .word 0xbeef\n', { runtimeOptions: { memDisplay: true } });
    expect(r.text).toBe(
      '\n---------------------------------------------- Memory display\n'
      + '0000: f000\n0001: beef\n'
      + '--------------------------------------- End of memory display\n',
    );
    expect(r.writes).toHaveLength(1);
  });
});
