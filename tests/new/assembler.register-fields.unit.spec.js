// Every register field is 3 bits (docs/lcc-isa.md: "dr, sr, sr1, sr2, baser —
// 3-bit register fields"). Each register-register form is assembled for every
// register combination and decoded with the interpreter's own decode(), so the
// assembler and interpreter must agree on every field.

const Assembler = require('../../src/core/assembler');
const Interpreter = require('../../src/core/interpreter');

const REGS = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'];
const ALIASES = { fp: 5, sp: 6, lr: 7 };

function encode(line) {
  const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const r = new Assembler().assembleSource(`   ${line}\n   halt\n`, { inputFileName: 't.a', outputFileName: 't.e' });
    return r.outputBuffer[0];
  } finally {
    spy.mockRestore();
  }
}
const decode = (word) => Interpreter.prototype.decode.call(new Interpreter(), word);

function mismatches(mnemonic, withDr) {
  const bad = [];
  for (let a = 0; a < 8; a++) {
    for (let b = 0; b < 8; b++) {
      const line = withDr
        ? `${mnemonic} r1, ${REGS[a]}, ${REGS[b]}`
        : `${mnemonic} ${REGS[a]}, ${REGS[b]}`;
      const d = decode(encode(line));
      if (d.sr1 !== a || d.sr2 !== b || d.bit5 !== 0 || (withDr && d.dr !== 1)) {
        bad.push(`${line} -> sr1=${d.sr1} sr2=${d.sr2}`);
      }
    }
  }
  return bad;
}

describe('register-register forms keep all 3 bits of every register', () => {
  // Controls: forms already encoded correctly. They show the harness can pass.
  test.each(['add', 'and', 'sub'])('control: %s dr, sr1, sr2', (m) => {
    expect(mismatches(m, true)).toEqual([]);
  });

  test('cmp sr1, sr2 for all 64 register pairs', () => {
    expect(mismatches('cmp', false)).toEqual([]);
  });

  test.each(Object.entries(ALIASES))('cmp r0, %s encodes sr2 = %i', (alias, n) => {
    expect(decode(encode(`cmp r0, ${alias}`)).sr2).toBe(n);
  });
});
