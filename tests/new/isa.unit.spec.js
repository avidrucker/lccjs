// src/core/isa.js is the single description of the instruction set that the
// assembler, interpreter and disassembler share. These tests check that the
// table is internally consistent and that the three tools agree through it:
// a word the assembler emits decodes to the same fields in the interpreter and
// disassembles back to the same mnemonic and operands.

const isa = require('../../src/core/isa');
const Assembler = require('../../src/core/assembler');
const Interpreter = require('../../src/core/interpreter');
const Disassembler = require('../../src/extra/disassembler');

function quietly(fn) {
  const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
  try { return fn(); } finally { spy.mockRestore(); }
}
// Assemble one instruction at address 0; return its machine word.
function encode(line) {
  return quietly(() => new Assembler()
    .assembleSource(`   ${line}\n   halt\n`, { inputFileName: 't.a', outputFileName: 't.e' })
    .outputBuffer[0]);
}
const decode = (word) => Interpreter.prototype.decode.call(new Interpreter(), word);
const disassemble = (word) => new Disassembler().disassembleInstruction(0, word);

describe('field() and put()', () => {
  test.each(Object.keys(isa.FIELDS))('%s: put then field returns every in-range value', (name) => {
    const { width, signed } = isa.FIELDS[name];
    const lo = signed ? -(1 << (width - 1)) : 0;
    const hi = signed ? (1 << (width - 1)) - 1 : (1 << width) - 1;
    const bad = [];
    for (let v = lo; v <= hi; v++) {
      const word = isa.put(name, v);
      if (isa.field(name, word) !== v || word > 0xffff || word < 0) bad.push(v);
    }
    expect(bad).toEqual([]);
  });

  test.each(Object.keys(isa.FIELDS))('%s: put touches no bit outside the field', (name) => {
    const { lo, width } = isa.FIELDS[name];
    const mask = ((1 << width) - 1) << lo;
    expect(isa.put(name, -1) & ~mask).toBe(0);
    expect(isa.put(name, -1)).toBe(mask);
  });

  test('every register field is 3 bits wide', () => {
    for (const name of ['reg9', 'reg6', 'sr2']) expect(isa.FIELDS[name].width).toBe(3);
  });
});

describe('INSTRUCTIONS', () => {
  test('every row is in the assembler table with the same operand shape, in the same order', () => {
    const table = new Assembler()._instructionTable;
    expect(Object.keys(table)).toEqual(isa.INSTRUCTIONS.map((r) => r.mnemonic));
    for (const row of isa.INSTRUCTIONS) expect(table[row.mnemonic].operandShape).toBe(row.shape);
  });

  test('mnemonics are unique', () => {
    const names = isa.INSTRUCTIONS.map((r) => r.mnemonic);
    expect(new Set(names).size).toBe(names.length);
  });

  test('branch names cover condition codes 0-7, one canonical name each', () => {
    expect(isa.BRANCH_NAMES).toEqual(['brz', 'brnz', 'brn', 'brp', 'brlt', 'brgt', 'brc', 'br']);
    for (const [name, code] of Object.entries(isa.BRANCH_CODES)) {
      expect(isa.BRANCH_CODES[isa.BRANCH_NAMES[code]]).toBe(code);
      expect(code).toBeGreaterThanOrEqual(0);
      expect(name).toMatch(/^br/);
    }
  });

  test('extended-group eopcodes are 0-13 with no gaps', () => {
    expect(Object.keys(isa.EXT_NAMES).map(Number)).toEqual([...Array(14).keys()]);
  });

  test('core trap vectors are 0-14 with no gaps', () => {
    expect(Object.keys(isa.TRAPS_BY_VECTOR).map(Number)).toEqual([...Array(15).keys()]);
  });
});

// One sample line per canonical mnemonic, with the fields its word must hold.
// Registers are chosen so every 3-bit register field holds a value >= 4.
const SAMPLES = [
  ['add r5, r6, r7',  { opcode: 1, dr: 5, sr1: 6, sr2: 7, bit5: 0 }, 'add', 'fp, sp, lr'],
  ['add r4, r5, -16', { opcode: 1, dr: 4, sr1: 5, imm5: -16, bit5: 1 }, 'add', 'r4, fp, -16'],
  ['sub r7, r6, 15',  { opcode: 11, dr: 7, sr1: 6, imm5: 15, bit5: 1 }, 'sub', 'lr, sp, 15'],
  ['and r6, r4, r5',  { opcode: 5, dr: 6, sr1: 4, sr2: 5, bit5: 0 }, 'and', 'sp, r4, fp'],
  ['cmp r6, r7',      { opcode: 8, sr1: 6, sr2: 7, bit5: 0 }, 'cmp', 'sp, lr'],
  ['cmp r5, -3',      { opcode: 8, sr1: 5, imm5: -3, bit5: 1 }, 'cmp', 'fp, -3'],
  ['not r4, r7',      { opcode: 9, dr: 4, sr1: 7 }, 'not', 'r4, lr'],
  ['mvi r7, -256',    { opcode: 13, dr: 7, imm9: -256 }, 'mvi', 'lr, -256'],
  ['ldr r6, r5, -32', { opcode: 6, dr: 6, baser: 5, offset6: -32 }, 'ldr', 'sp, fp, -32'],
  ['str r7, r4, 31',  { opcode: 7, sr: 7, baser: 4, offset6: 31 }, 'str', 'lr, r4, 31'],
  ['jmp r6, 5',       { opcode: 12, baser: 6, offset6: 5 }, 'jmp', 'sp, 5'],
  ['blr r5, -2',      { opcode: 4, bit11: 0, baser: 5, offset6: -2 }, 'blr', 'fp, -2'],
  ['ret',             { opcode: 12, baser: 7, offset6: 0 }, 'ret', ''],
  ['push r7',         { opcode: 10, sr: 7, eopcode: 0 }, 'push', 'lr'],
  ['pop r6',          { opcode: 10, dr: 6, eopcode: 1 }, 'pop', 'sp'],
  ['mul r4, r5',      { opcode: 10, dr: 4, sr1: 5, eopcode: 7 }, 'mul', 'r4, fp'],
  ['div r5, r6',      { opcode: 10, dr: 5, sr1: 6, eopcode: 8 }, 'div', 'fp, sp'],
  ['rem r6, r7',      { opcode: 10, dr: 6, sr1: 7, eopcode: 9 }, 'rem', 'sp, lr'],
  ['or r7, r4',       { opcode: 10, dr: 7, sr1: 4, eopcode: 10 }, 'or', 'lr, r4'],
  ['xor r4, r6',      { opcode: 10, dr: 4, sr1: 6, eopcode: 11 }, 'xor', 'r4, sp'],
  ['mvr r5, r7',      { opcode: 10, dr: 5, sr1: 7, eopcode: 12 }, 'mvr', 'fp, lr'],
  ['sext r6, r5',     { opcode: 10, dr: 6, sr1: 5, eopcode: 13 }, 'sext', 'sp, fp'],
  ['dout r7',         { opcode: 15, sr: 7, trapvec: 2 }, 'dout', 'lr'],
  ['sin r4',          { opcode: 15, sr: 4, trapvec: 10 }, 'sin', 'r4'],
  ['halt',            { opcode: 15, trapvec: 0 }, 'halt', ''],
  ['bp',              { opcode: 15, trapvec: 14 }, 'bp', ''],
];
// Shifts carry a 4-bit count in bits 8-5 that decode() does not expose by name.
const SHIFT_SAMPLES = ['srl', 'sra', 'sll', 'rol', 'ror'].map((m, i) => [m, 2 + i]);

describe('assembler, interpreter and disassembler agree through isa.js', () => {
  test.each(SAMPLES)('%s', (line, fields, mnemonic, operands) => {
    const word = encode(line);
    const d = decode(word);
    for (const [k, v] of Object.entries(fields)) expect([k, d[k]]).toEqual([k, v]);
    expect(disassemble(word)).toEqual({ mnemonic, operands });
  });

  test.each(SHIFT_SAMPLES)('%s r6, 9 keeps register, count and eopcode', (m, eop) => {
    const word = encode(`${m} r6, 9`);
    expect(isa.field('opcode', word)).toBe(10);
    expect(isa.field('reg9', word)).toBe(6);
    expect(isa.field('ct', word)).toBe(9);
    expect(isa.field('eopcode', word)).toBe(eop);
    expect(disassemble(word).mnemonic).toBe(m);
  });

  test('aliases encode the same word as their canonical mnemonic', () => {
    const pairs = [['bre', 'brz'], ['brne', 'brnz'], ['brb', 'brc'], ['bral', 'br'],
      ['jsrr r5', 'blr r5'], ['call x', 'bl x'], ['jsr x', 'bl x']];
    const wordOf = (line) => quietly(() => new Assembler()
      .assembleSource(`   ${line.includes(' ') ? line : line + ' x'}\nx: halt\n`, { inputFileName: 't.a', outputFileName: 't.e' })
      .outputBuffer[0]);
    for (const [alias, canonical] of pairs) expect([alias, wordOf(alias)]).toEqual([alias, wordOf(canonical)]);
  });
});

describe('disassembled text reassembles to the same word', () => {
  // Forms with no label operand, so the disassembler's text is valid source.
  test.each(SAMPLES.filter(([line]) => !/^(halt|bp)$/.test(line)))('%s', (line) => {
    const word = encode(line);
    const { mnemonic, operands } = disassemble(word);
    expect(encode(`${mnemonic} ${operands}`.trim())).toBe(word);
  });

  // Known gap: the disassembler prints shifts without their count, so
  // #1599: `srl r6, 9` came back as `srl sp`, which reassembles with the
  // default count of 1. The disassembler now prints the count, always (count 1
  // included: explicit beats relying on the assembler default).
  test.each(SHIFT_SAMPLES)('%s r6, 9 round-trips (count printed)', (m) => {
    const word = encode(`${m} r6, 9`);
    const { mnemonic, operands } = disassemble(word);
    expect(operands).toBe('sp, 9');
    expect(encode(`${mnemonic} ${operands}`)).toBe(word);
  });

  const SHIFT_COUNTS = SHIFT_SAMPLES.flatMap(([m]) => Array.from({ length: 16 }, (_, ct) => [m, ct]));
  test.each(SHIFT_COUNTS)('%s r1, %i round-trips', (m, ct) => {
    const word = encode(`${m} r1, ${ct}`);
    const { mnemonic, operands } = disassemble(word);
    expect([mnemonic, operands]).toEqual([m, `r1, ${ct}`]);
    expect(encode(`${mnemonic} ${operands}`)).toBe(word);
  });

  // Control: the other extended forms print as before (one or two registers).
  test.each([
    ['push r3', 'push', 'r3'], ['pop r3', 'pop', 'r3'],
    ['mul r1, r2', 'mul', 'r1, r2'], ['div r1, r2', 'div', 'r1, r2'], ['rem r1, r2', 'rem', 'r1, r2'],
    ['or r1, r2', 'or', 'r1, r2'], ['xor r1, r2', 'xor', 'r1, r2'], ['mvr r1, r2', 'mvr', 'r1, r2'],
    ['sext r1, r2', 'sext', 'r1, r2'],
  ])('control: %s prints unchanged and round-trips', (line, mnemonic, operands) => {
    const word = encode(line);
    expect(disassemble(word)).toEqual({ mnemonic, operands });
    expect(encode(`${mnemonic} ${operands}`)).toBe(word);
  });
});
