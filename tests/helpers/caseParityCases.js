// tests/helpers/caseParityCases.js: sample programs for the case-parity suite (issue #1767), one per mnemonic. `M` marks the mnemonic.
// Lines starting with a label are written at column 0; all others are indented.
const TAIL = ['halt', 'next: halt', 'd: .word 5', 'buf: .zero 8', 'msg: .string "hi"'];
const S = (m, lines, input = '') => ({ m, lines, input });
const MNEMONIC_SAMPLES = [
  S('add', ['M r0, r1, 1']), S('and', ['M r0, r1, r2']), S('sub', ['M r0, r1, 1']),
  S('ain', ['M r0'], 'A\n'), S('aout', ['mvi r0, 65', 'M r0']),
  S('din', ['M r0'], '7\n'), S('dout', ['M r0']), S('udout', ['M r0']),
  S('hin', ['M r0'], 'a\n'), S('hout', ['M r0']),
  S('sin', ['lea r0, buf', 'M r0'], 'hi\n'), S('sout', ['lea r0, msg', 'M r0']),
  S('nl', ['M']), S('m', ['M']), S('r', ['M']), S('s', ['M']), S('halt', ['M']),
  ...['br', 'bral', 'brb', 'brc', 'bre', 'brgt', 'brlt', 'brn', 'brne', 'brnz', 'brp', 'brz'].map((b) => S(b, ['M next'])),
  S('bp', ['M']), // breakpoint trap, no operand (f00e)
  S('bl', ['M next']), S('call', ['M next']), S('jsr', ['M next']),
  S('blr', ['lea r1, next', 'M r1']), S('jsrr', ['lea r1, next', 'M r1']), S('jmp', ['lea r1, next', 'M r1']),
  S('ret', ['bl sub', 'halt', 'sub: M']),
  S('cea', ['M r0, 3']), S('cmp', ['M r0, r1']),
  S('div', ['mvi r1, 2', 'M r0, r1']), S('mul', ['mvi r1, 2', 'M r0, r1']), S('rem', ['mvi r1, 2', 'M r0, r1']),
  S('ld', ['M r0, d']), S('st', ['M r0, d']), S('lea', ['M r0, d']),
  S('ldr', ['lea r1, d', 'M r0, r1, 0']), S('str', ['lea r1, d', 'M r0, r1, 0']),
  S('mov', ['M r0, r1']), S('mvi', ['M r0, 5']), S('mvr', ['M r0, r1']),
  S('not', ['M r0, r1']), S('or', ['M r0, r1']), S('xor', ['M r0, r1']), S('sext', ['M r0, r1']),
  S('push', ['M r0']), S('pop', ['push r0', 'M r0']),
  S('rol', ['M r0, 1']), S('ror', ['M r0, 1']), S('sll', ['M r0, 1']), S('srl', ['M r0, 1']), S('sra', ['M r0, 1']),
];
const src = (sample, spelled) => [...sample.lines, ...TAIL]
  .map((l) => l.replace(/\bM\b/, spelled))
  .map((l) => (/^[A-Za-z_]\w*:/.test(l) ? l : ' ' + l)).join('\n') + '\n';

// Register-slot forms for scope items 2 and 3 (issue #1767); `X` marks the register slot.
// The same 12 forms as issue #1748's test. No jumps, calls or input traps, so running the
// program can't loop or block.
const REGISTER_FORMS = [
  { form: 'add-dr', tpl: 'add X, r1, r2' },
  { form: 'add-sr1', tpl: 'add r0, X, 1' },
  { form: 'add-sr2', tpl: 'add r0, r1, X' },
  { form: 'and-sr1', tpl: 'and r0, X, r1' },
  { form: 'not-sr', tpl: 'not r0, X' },
  { form: 'cmp-sr1', tpl: 'cmp X, r1' },
  { form: 'mvr-dr', tpl: 'mvr X, r1' },
  { form: 'mvr-sr', tpl: 'mvr r1, X' },
  { form: 'push', tpl: 'push X' },
  { form: 'pop', tpl: 'pop X' },
  { form: 'ldr-base', tpl: 'ldr r0, X, 0' },
  { form: 'str-base', tpl: 'str r0, X, 0' },
];
const REGISTER_NAMES = ['r0', 'r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7'];
const REGISTER_ALIASES = ['fp', 'sp', 'lr'];
const registerSrc = (form, reg) => ` ${form.tpl.replace('X', reg)}\n halt\n`;
module.exports = { MNEMONIC_SAMPLES, src, REGISTER_FORMS, REGISTER_NAMES, REGISTER_ALIASES, registerSrc };
