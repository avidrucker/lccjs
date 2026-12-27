'use strict';

// LCC instruction-set facts, shared by the assembler, the interpreter and the
// disassembler. Before this module each tool spelled out the bit layouts and
// the name tables itself; a field-width slip in one copy (cmp's sr2 masked to
// 2 bits in the assembler while the interpreter decoded 3) went unnoticed.
//
// This module holds ISA facts only. How a tool reports a malformed operand
// (error wording, defaults) stays in that tool.
//
// Reference: docs/lcc-isa.md.

const {
  OPCODE_BR, OPCODE_ADD, OPCODE_LD, OPCODE_ST, OPCODE_BL, OPCODE_AND,
  OPCODE_LDR, OPCODE_STR, OPCODE_CMP, OPCODE_NOT, OPCODE_EXT, OPCODE_SUB,
  OPCODE_JMP, OPCODE_MVI, OPCODE_LEA, OPCODE_TRAP,
  TRAP_HALT, TRAP_NL, TRAP_DOUT, TRAP_UDOUT, TRAP_HOUT, TRAP_AOUT, TRAP_SOUT,
  TRAP_DIN, TRAP_HIN, TRAP_AIN, TRAP_SIN, TRAP_M, TRAP_R, TRAP_S, TRAP_BP,
  EOP_PUSH, EOP_POP, EOP_SRL, EOP_SRA, EOP_SLL, EOP_ROL, EOP_ROR,
  EOP_MUL, EOP_DIV, EOP_REM, EOP_OR, EOP_XOR, EOP_MVR, EOP_SEXT,
} = require('./constants');

// ── Bit fields ────────────────────────────────────────────────────────────────
// Every field of a 16-bit instruction word: lowest bit, width, and whether the
// value is a two's-complement number. Register fields are all 3 bits.
const FIELDS = Object.freeze({
  opcode:     Object.freeze({ lo: 12, width: 4 }),
  reg9:       Object.freeze({ lo: 9,  width: 3 }),   // dr / sr / branch condition code
  reg6:       Object.freeze({ lo: 6,  width: 3 }),   // sr1 / baser
  sr2:        Object.freeze({ lo: 0,  width: 3 }),
  bit5:       Object.freeze({ lo: 5,  width: 1 }),   // 1 = imm5 form of add/sub/and/cmp
  bit11:      Object.freeze({ lo: 11, width: 1 }),   // 1 = bl, 0 = blr
  imm5:       Object.freeze({ lo: 0,  width: 5,  signed: true }),
  offset6:    Object.freeze({ lo: 0,  width: 6,  signed: true }),
  pcoffset9:  Object.freeze({ lo: 0,  width: 9,  signed: true }),
  imm9:       Object.freeze({ lo: 0,  width: 9,  signed: true }),  // same bits as pcoffset9 (mvi)
  pcoffset11: Object.freeze({ lo: 0,  width: 11, signed: true }),
  ct:         Object.freeze({ lo: 5,  width: 4 }),   // shift/rotate count
  eopcode:    Object.freeze({ lo: 0,  width: 5 }),
  trapvec:    Object.freeze({ lo: 0,  width: 8 }),
});

/**
 * Sign-extend the low `width` bits of `value`.
 * @param {number} value Bits above `width` are ignored.
 * @param {number} width 1–16.
 * @returns {number} In -2^(width-1) .. 2^(width-1) - 1.
 */
function signExtend(value, width) {
  const signBit = 1 << (width - 1);
  const v = value & ((1 << width) - 1);
  return (v & signBit) ? v - (1 << width) : v;
}

/**
 * Read field `name` out of a 16-bit word (sign-extended if the field is signed).
 * @param {string} name A key of `FIELDS`, e.g. `imm5`.
 * @param {number} word
 * @returns {number}
 */
function field(name, word) {
  const f = FIELDS[name];
  const raw = (word >> f.lo) & ((1 << f.width) - 1);
  return f.signed ? signExtend(raw, f.width) : raw;
}

/**
 * Place `value` into field `name`: masked to the field's width, then shifted.
 * Out-of-range values are cut to the field's width without an error.
 * @param {string} name A key of `FIELDS`, e.g. `imm5`.
 * @param {number} value
 * @returns {number} The field's bits in position, for OR-ing into a word.
 */
function put(name, value) {
  const f = FIELDS[name];
  return (value & ((1 << f.width) - 1)) << f.lo;
}

// ── Instructions ──────────────────────────────────────────────────────────────
// One row per assembler mnemonic. `form` groups mnemonics that share an
// operand layout; the assembler picks its encoder by form. `alias: true` marks
// a second spelling of the same machine instruction (never used for naming a
// decoded word). `shape` is the operand shape shown in assembler diagnostics.
const R = (row) => Object.freeze(row);
const INSTRUCTIONS = Object.freeze([
  // Rows are in the order the assembler's table has always used (suggestion
  // tie-breaks follow key order).

  // Branches: opcode 0, condition code in bits 11-9.
  R({ mnemonic: 'br',   form: 'branch', opcode: OPCODE_BR, code: 7, shape: 'label' }),
  R({ mnemonic: 'bral', form: 'branch', opcode: OPCODE_BR, code: 7, shape: 'label', alias: true }),
  R({ mnemonic: 'brz',  form: 'branch', opcode: OPCODE_BR, code: 0, shape: 'label' }),
  R({ mnemonic: 'bre',  form: 'branch', opcode: OPCODE_BR, code: 0, shape: 'label', alias: true }),
  R({ mnemonic: 'brnz', form: 'branch', opcode: OPCODE_BR, code: 1, shape: 'label' }),
  R({ mnemonic: 'brne', form: 'branch', opcode: OPCODE_BR, code: 1, shape: 'label', alias: true }),
  R({ mnemonic: 'brn',  form: 'branch', opcode: OPCODE_BR, code: 2, shape: 'label' }),
  R({ mnemonic: 'brp',  form: 'branch', opcode: OPCODE_BR, code: 3, shape: 'label' }),
  R({ mnemonic: 'brlt', form: 'branch', opcode: OPCODE_BR, code: 4, shape: 'label' }),
  R({ mnemonic: 'brgt', form: 'branch', opcode: OPCODE_BR, code: 5, shape: 'label' }),
  R({ mnemonic: 'brc',  form: 'branch', opcode: OPCODE_BR, code: 6, shape: 'label' }),
  R({ mnemonic: 'brb',  form: 'branch', opcode: OPCODE_BR, code: 6, shape: 'label', alias: true }),

  // Moves. `mov` is a pseudo-instruction: mvr for a register, mvi for a number.
  R({ mnemonic: 'mov',  form: 'move', shape: 'dr, sr|imm9' }),
  R({ mnemonic: 'mvi',  form: 'move', opcode: OPCODE_MVI, shape: 'dr, imm9' }),
  R({ mnemonic: 'mvr',  form: 'move', opcode: OPCODE_EXT, eop: EOP_MVR, shape: 'dr, sr' }),

  // Arithmetic and logic. add/sub/and: dr, sr1, sr2|imm5; cmp: sr1, sr2|imm5;
  // the rest: dr, sr (two registers in bits 11-9 and 8-6).
  R({ mnemonic: 'add',  form: 'alu3', opcode: OPCODE_ADD, shape: 'dr, sr1, sr2|imm5' }),
  R({ mnemonic: 'sub',  form: 'alu3', opcode: OPCODE_SUB, shape: 'dr, sr1, sr2|imm5' }),
  R({ mnemonic: 'cmp',  form: 'cmp',  opcode: OPCODE_CMP, shape: 'sr1, sr2|imm5' }),
  R({ mnemonic: 'and',  form: 'alu3', opcode: OPCODE_AND, shape: 'dr, sr1, sr2|imm5' }),
  R({ mnemonic: 'not',  form: 'regPair', opcode: OPCODE_NOT, shape: 'dr, sr' }),
  R({ mnemonic: 'or',   form: 'regPair', opcode: OPCODE_EXT, eop: EOP_OR,   shape: 'dr, sr' }),
  R({ mnemonic: 'xor',  form: 'regPair', opcode: OPCODE_EXT, eop: EOP_XOR,  shape: 'dr, sr' }),
  R({ mnemonic: 'sext', form: 'regPair', opcode: OPCODE_EXT, eop: EOP_SEXT, shape: 'dr, sr' }),
  R({ mnemonic: 'mul',  form: 'regPair', opcode: OPCODE_EXT, eop: EOP_MUL,  shape: 'dr, sr' }),
  R({ mnemonic: 'div',  form: 'regPair', opcode: OPCODE_EXT, eop: EOP_DIV,  shape: 'dr, sr' }),
  R({ mnemonic: 'rem',  form: 'regPair', opcode: OPCODE_EXT, eop: EOP_REM,  shape: 'dr, sr' }),

  // Shifts and rotates: sr[, ct].
  R({ mnemonic: 'srl',  form: 'shift', opcode: OPCODE_EXT, eop: EOP_SRL, shape: 'sr[, ct]' }),
  R({ mnemonic: 'sra',  form: 'shift', opcode: OPCODE_EXT, eop: EOP_SRA, shape: 'sr[, ct]' }),
  R({ mnemonic: 'sll',  form: 'shift', opcode: OPCODE_EXT, eop: EOP_SLL, shape: 'sr[, ct]' }),
  R({ mnemonic: 'rol',  form: 'shift', opcode: OPCODE_EXT, eop: EOP_ROL, shape: 'sr[, ct]' }),
  R({ mnemonic: 'ror',  form: 'shift', opcode: OPCODE_EXT, eop: EOP_ROR, shape: 'sr[, ct]' }),

  // Stack: one register in bits 11-9.
  R({ mnemonic: 'push', form: 'stack', opcode: OPCODE_EXT, eop: EOP_PUSH, shape: 'sr' }),
  R({ mnemonic: 'pop',  form: 'stack', opcode: OPCODE_EXT, eop: EOP_POP,  shape: 'dr' }),

  // Memory. ld/st/lea: register + label (pc-relative 9-bit offset);
  // ldr/str: register + base register + offset6; cea dr, imm5 is add dr, fp, imm5.
  R({ mnemonic: 'ld',   form: 'pcRel9', opcode: OPCODE_LD,  shape: 'dr, label' }),
  R({ mnemonic: 'st',   form: 'pcRel9', opcode: OPCODE_ST,  shape: 'sr, label' }),
  R({ mnemonic: 'ldr',  form: 'memOffset6', opcode: OPCODE_LDR, shape: 'dr, baser, offset6' }),
  R({ mnemonic: 'str',  form: 'memOffset6', opcode: OPCODE_STR, shape: 'sr, baser, offset6' }),
  R({ mnemonic: 'lea',  form: 'pcRel9', opcode: OPCODE_LEA, shape: 'dr, label' }),
  R({ mnemonic: 'cea',  form: 'cea', opcode: OPCODE_ADD, shape: 'dr, imm5' }),

  // Calls and jumps.
  R({ mnemonic: 'call', form: 'bl', opcode: OPCODE_BL, shape: 'label', alias: true }),
  R({ mnemonic: 'jsr',  form: 'bl', opcode: OPCODE_BL, shape: 'label', alias: true }),
  R({ mnemonic: 'bl',   form: 'bl', opcode: OPCODE_BL, shape: 'label' }),
  R({ mnemonic: 'jsrr', form: 'baseOffset6', opcode: OPCODE_BL,  shape: 'baser[, offset6]', alias: true }),
  R({ mnemonic: 'blr',  form: 'baseOffset6', opcode: OPCODE_BL,  shape: 'baser[, offset6]' }),
  R({ mnemonic: 'jmp',  form: 'baseOffset6', opcode: OPCODE_JMP, shape: 'baser[, offset6]' }),
  R({ mnemonic: 'ret',  form: 'ret', opcode: OPCODE_JMP, shape: '[offset6]' }),

  // Traps: opcode 15, vector in bits 7-0. `register` = the register in bits
  // 11-9 is meaningful and the disassembler prints it. m, r and s accept an
  // optional register in the assembler, but have always disassembled bare.
  R({ mnemonic: 'halt',  form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_HALT,  shape: '(none)', constant: true }),
  R({ mnemonic: 'nl',    form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_NL,    shape: '(none)', constant: true }),
  R({ mnemonic: 'dout',  form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_DOUT,  shape: '[sr]', register: true }),
  R({ mnemonic: 'udout', form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_UDOUT, shape: '[sr]', register: true }),
  R({ mnemonic: 'hout',  form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_HOUT,  shape: '[sr]', register: true }),
  R({ mnemonic: 'aout',  form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_AOUT,  shape: '[sr]', register: true }),
  R({ mnemonic: 'sout',  form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_SOUT,  shape: '[sr]', register: true }),
  R({ mnemonic: 'din',   form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_DIN,   shape: '[sr]', register: true }),
  R({ mnemonic: 'hin',   form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_HIN,   shape: '[sr]', register: true }),
  R({ mnemonic: 'ain',   form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_AIN,   shape: '[sr]', register: true }),
  R({ mnemonic: 'sin',   form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_SIN,   shape: '[sr]', register: true }),
  R({ mnemonic: 'm',     form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_M,     shape: '[sr]' }),
  R({ mnemonic: 'r',     form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_R,     shape: '[sr]' }),
  R({ mnemonic: 's',     form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_S,     shape: '[sr]' }),
  R({ mnemonic: 'bp',    form: 'trap', opcode: OPCODE_TRAP, vector: TRAP_BP,    shape: '(none)' }),
]);

// ── Name tables derived from INSTRUCTIONS ────────────────────────────────────
const canonical = INSTRUCTIONS.filter((i) => !i.alias);

/** Branch condition code (0-7) by mnemonic, aliases included. */
const BRANCH_CODES = Object.freeze(Object.fromEntries(
  INSTRUCTIONS.filter((i) => i.form === 'branch').map((i) => [i.mnemonic, i.code])));

/** Canonical branch mnemonic by condition code (index 0-7). */
const BRANCH_NAMES = Object.freeze(
  canonical.filter((i) => i.form === 'branch').sort((a, b) => a.code - b.code).map((i) => i.mnemonic));

/** Extended-group (opcode 10) mnemonic by eopcode. */
const EXT_NAMES = Object.freeze(Object.fromEntries(
  canonical.filter((i) => i.opcode === OPCODE_EXT && i.eop !== undefined).map((i) => [i.eop, i.mnemonic])));

/** Extended-group row by eopcode. */
const EXT_BY_EOP = Object.freeze(Object.fromEntries(
  canonical.filter((i) => i.opcode === OPCODE_EXT && i.eop !== undefined).map((i) => [i.eop, i])));

/** Core trap row by vector. */
const TRAPS_BY_VECTOR = Object.freeze(Object.fromEntries(
  INSTRUCTIONS.filter((i) => i.form === 'trap').map((i) => [i.vector, i])));

/** Primary mnemonic for each opcode (index 0-15); `ext` and `trap` are groups. */
const OPCODE_NAMES = Object.freeze(['br', 'add', 'ld', 'st', 'bl', 'and', 'ldr', 'str',
  'cmp', 'not', 'ext', 'sub', 'jmp', 'mvi', 'lea', 'trap']);

module.exports = {
  FIELDS, signExtend, field, put,
  INSTRUCTIONS, BRANCH_CODES, BRANCH_NAMES, EXT_NAMES, EXT_BY_EOP, TRAPS_BY_VECTOR, OPCODE_NAMES,
};
