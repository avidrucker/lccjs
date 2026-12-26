// Open questions from the December 2026 code review, written as oracle probes.
//
// Each case is one small program. `src` is the complete .a file. Programs that
// are only about encoding end in `halt` (data directives sit after the `halt`)
// so a run cannot loop.
//
// Fields:
//   id        stable id, used in results files
//   group     finding the case belongs to (see README.md)
//   question  what the oracle result decides
//   spec      what our own docs say today ("silent" = no doc covers it)
//   src       program text
//   stdin     optional input for programs that read
//
// `kind: 'run'` marks cases whose program OUTPUT matters, not only the .e bytes.

const I = (line) => `   ${line}\n   halt\n`;          // instruction, then halt
const D = (line) => `   halt\n   ${line}\n`;          // halt, then a data directive
const P = (...lines) => lines.join('\n') + '\n';      // a whole program

// Prints four characters after the operation under test, using only branches,
// mvi and aout (none of which change flags): N (brn), Z (brz), C (brc), and
// L (brlt taken, i.e. n != v). Each prints 1 or 0. v = N xor L.
const FLAGS = [
  '   brn f_n1', "   mov r0, '0'", '   br f_n2', "f_n1: mov r0, '1'", 'f_n2: aout',
  '   brz f_z1', "   mov r0, '0'", '   br f_z2', "f_z1: mov r0, '1'", 'f_z2: aout',
  '   brc f_c1', "   mov r0, '0'", '   br f_c2', "f_c1: mov r0, '1'", 'f_c2: aout',
  '   brlt f_l1', "   mov r0, '0'", '   br f_l2', "f_l1: mov r0, '1'", 'f_l2: aout',
  '   nl', '   halt',
];
// Load a and b into r1 and r2 (from .word, so any 16-bit value), run op, print flags.
const FLAG_PROGRAM = (op, a, b) => P('   ld r1, fa', '   ld r2, fb', `   ${op}`, ...FLAGS, `fa: .word ${a}`, `fb: .word ${b}`);


// Two-module programs for group L. `body` is the code after `main: mov r0, 0`;
// `pad` words sit before x/f in m2.a (out-of-range probes use a large pad).
const LIB = (pad) => P('   .global x', '   .global f', '   .global g', `   .zero ${pad}`,
  'x: .word 11', '   .word 22', 'f: add r0, r0, 5', '   ret', 'g: mov r0, 9', '   ret');
const MAIN = (...body) => P('   .extern x', '   .extern f', '   .extern g', '   .start main',
  '   .zero 3', 'main: mov r0, 0', ...body, '   nl', '   halt');
const L_ = (id, question, body, pad = 1) => ({
  id, group: 'L', kind: 'run', question,
  spec: 'silent (lccjs: same code as one-file assembly; see tests/new/linker.extern-equivalence.spec.js)',
  modules: { 'm1.a': MAIN(...body), 'm2.a': LIB(pad) },
});
const LINK_CASES = [
  L_('L01', 'control: ld r, <extern> (prints 11)', ['   ld r1, x', '   dout r1']),
  L_('L02', 'ld r, <extern>+1: accepted? addend kept? (lccjs prints 22)', ['   ld r1, x+1', '   dout r1']),
  L_('L03', 'st r, <extern>: accepted? stores to x? (lccjs prints 7)', ['   mov r1, 7', '   st r1, x', '   ld r2, x', '   dout r2']),
  L_('L04', 'lea r, <extern>: accepted? (lccjs prints 11)', ['   lea r1, x', '   ldr r2, r1, 0', '   dout r2']),
  L_('L05', 'br <extern>: accepted? lands on g? (lccjs prints 9)', ['   lea lr, back', '   br g', 'back: dout r0']),
  L_('L06', '.word <extern>-1 in m1: links? (lccjs prints 11)', ['   ld r1, p', '   ldr r2, r1, 1', '   dout r2', '   br q', 'p: .word x-1', 'q: nl']),
  L_('L07', 'bl to an extern 1100 words away: error text, or silent wrap? (#1603; lccjs links silently)', ['   bl f', '   dout r0'], 1100),
  L_('L08', 'ld from an extern 300 words away: error text, or silent wrap? (#1603; lccjs links silently)', ['   ld r1, x', '   dout r1'], 300),
  L_('L09', 'ld r, <extern>+300 (addend past 9 bits): error, or wrap? (#1603)', ['   ld r1, x+300', '   dout r1']),
];

const cases = [
  // ── A. Omitted operands: default, error, or drop? ──────────────────────────
  { id: 'A01', group: 'A', question: 'cmp with one operand: error, or cmp r0, 0?', spec: 'silent (instruction table: sr2|imm5 required)', src: I('cmp r0') },
  { id: 'A02', group: 'A', question: 'cmp with no operands', spec: 'silent', src: I('cmp') },
  { id: 'A03', group: 'A', question: 'ldr with offset6 omitted encodes offset 0', spec: 'lcc-isa.md: offset6 defaults to 0', src: I('ldr r0, fp') },
  { id: 'A04', group: 'A', question: 'str with offset6 omitted encodes offset 0', spec: 'lcc-isa.md: offset6 defaults to 0', src: I('str r0, fp') },
  { id: 'A05', group: 'A', question: 'ldr with only dr', spec: 'silent', src: I('ldr r0') },
  { id: 'A06', group: 'A', question: 'ld with no label', spec: 'silent', src: I('ld r0') },
  { id: 'A07', group: 'A', question: 'jmp with offset omitted', spec: 'lcc-isa.md: offset6 defaults to 0', src: I('jmp r1') },
  { id: 'A08', group: 'A', question: 'blr with offset omitted', spec: 'lcc-isa.md: offset6 defaults to 0', src: I('blr r1') },
  { id: 'A09', group: 'A', question: 'srl with count omitted', spec: 'lcc-isa.md: ct defaults to 1', src: I('srl r0') },
  { id: 'A10', group: 'A', question: 'sra with count omitted', spec: 'lcc-isa.md: ct defaults to 1', src: I('sra r0') },
  { id: 'A11', group: 'A', question: 'sll with count omitted', spec: 'lcc-isa.md: ct defaults to 1', src: I('sll r0') },
  { id: 'A12', group: 'A', question: 'rol with count omitted', spec: 'lcc-isa.md: ct defaults to 1', src: I('rol r0') },
  { id: 'A13', group: 'A', question: 'ror with count omitted', spec: 'lcc-isa.md: ct defaults to 1', src: I('ror r0') },
  { id: 'A14', group: 'A', question: 'add with third operand missing', spec: 'silent; adversarial hypothesis H-010 (unprobed)', src: I('add r0, r0') },
  { id: 'A15', group: 'A', question: 'and with third operand missing (lccjs says "Bad number", add says "Missing operand")', spec: 'silent; adversarial hypothesis H-010 (unprobed)', src: I('and r0, r1') },
  { id: 'A16', group: 'A', question: 'sub with third operand missing', spec: 'silent; adversarial hypothesis H-010 (unprobed)', src: I('sub r0, r1') },
  { id: 'A17', group: 'A', question: 'not with one operand', spec: 'silent', src: I('not r0') },
  { id: 'A18', group: 'A', question: 'sext with one operand', spec: 'silent', src: I('sext r0') },
  { id: 'A19', group: 'A', question: 'push with no register', spec: 'silent', src: I('push') },
  { id: 'A20', group: 'A', question: 'pop with no register', spec: 'silent', src: I('pop') },
  { id: 'A21', group: 'A', question: 'mul with one operand', spec: 'silent', src: I('mul r0') },
  { id: 'A22', group: 'A', question: 'div with one operand', spec: 'silent', src: I('div r0') },
  { id: 'A23', group: 'A', question: 'rem with one operand', spec: 'silent', src: I('rem r0') },
  { id: 'A24', group: 'A', question: 'or with one operand', spec: 'silent', src: I('or r0') },
  { id: 'A25', group: 'A', question: 'xor with one operand', spec: 'silent', src: I('xor r0') },
  { id: 'A26', group: 'A', question: 'mvr with one operand', spec: 'silent', src: I('mvr r0') },
  { id: 'A27', group: 'A', question: 'lea with no label', spec: 'silent', src: I('lea r0') },
  { id: 'A28', group: 'A', question: 'bl with no label', spec: 'silent', src: I('bl') },
  { id: 'A29', group: 'A', question: 'br with no label', spec: 'silent', src: I('br') },
  { id: 'A30', group: 'A', question: 'mvi with no immediate', spec: 'silent', src: I('mvi r0') },
  { id: 'A31', group: 'A', question: '.word with no operand', spec: 'silent', src: D('.word') },
  { id: 'A32', group: 'A', question: '.zero with no operand', spec: 'silent', src: D('.zero') },
  { id: 'A33', group: 'A', question: '.fill with no operand', spec: 'silent', src: D('.fill') },
  { id: 'A34', group: 'A', question: 'cmp with trailing comma and no second operand', spec: 'silent', src: I('cmp r0,') },
  { id: 'A35', group: 'A', question: 'add with an empty middle operand', spec: 'silent; adversarial hypothesis H-008 (unprobed)', src: I('add r0,,r1') },
  { id: 'A36', group: 'A', question: 'add with trailing comma, third operand missing', spec: 'silent; adversarial hypothesis H-008 (unprobed)', src: I('add r0, r0,') },
  {
    id: 'A37', group: 'A', kind: 'run',
    question: 'after "str r0, fp", does a later ld still reach its label? (prints 9 if addresses line up)',
    spec: 'lcc-isa.md: offset6 defaults to 0',
    src: P('   str r0, fp', '   ld r0, x', '   dout', '   nl', '   halt', 'x: .word 9'),
  },

  // ── B. Register fields: every 3-bit register in every slot ────────────────
  { id: 'B01', group: 'B', question: 'cmp register form with r4 as sr2', spec: 'lcc-isa.md: sr2 is 3 bits', src: I('cmp r0, r4') },
  { id: 'B02', group: 'B', question: 'cmp register form with fp (r5) as sr2', spec: 'lcc-isa.md: sr2 is 3 bits', src: I('cmp r0, fp') },
  { id: 'B03', group: 'B', question: 'cmp register form with sp (r6) as sr2', spec: 'lcc-isa.md: sr2 is 3 bits', src: I('cmp r0, sp') },
  { id: 'B04', group: 'B', question: 'cmp register form with lr (r7) as sr2', spec: 'lcc-isa.md: sr2 is 3 bits', src: I('cmp r0, lr') },
  { id: 'B05', group: 'B', question: 'cmp r7, r7', spec: 'lcc-isa.md: sr2 is 3 bits', src: I('cmp r7, r7') },
  { id: 'B06', group: 'B', question: 'add register form with r7 as sr2', spec: 'lcc-isa.md: sr2 is 3 bits', src: I('add r0, r1, r7') },
  { id: 'B07', group: 'B', question: 'and register form with r6 as sr2', spec: 'lcc-isa.md: sr2 is 3 bits', src: I('and r0, r1, r6') },
  { id: 'B08', group: 'B', question: 'sub register form with fp as sr2', spec: 'lcc-isa.md: sr2 is 3 bits', src: I('sub r0, r1, fp') },
  {
    id: 'B09', group: 'B', kind: 'run',
    // r1 = r0 = 5, r4 = 7. Comparing against r4 gives "not equal" -> N.
    // If sr2 is masked to 2 bits, r4 reads as r0 -> "equal" -> E.
    question: 'cmp r1, r4 compares against r4 at run time (N = r4 read; E = r4 read as r0)',
    spec: 'lcc-isa.md: sr2 is 3 bits',
    src: P('   mov r1, 5', '   mov r0, 5', '   mov r4, 7', '   cmp r1, r4', '   brz same', "   mov r0, 'N'", '   aout', '   nl', '   halt', "same: mov r0, 'E'", '   aout', '   nl', '   halt'),
  },

  // ── C. Extra operands and trailing tokens ─────────────────────────────────
  { id: 'C01', group: 'C', question: 'xor with a third (immediate) operand', spec: 'silent', src: I('xor r0, r1, 1') },
  { id: 'C02', group: 'C', question: 'add with a fourth token after the immediate', spec: 'silent', src: I('add r0, r0, 1 r2') },
  { id: 'C03', group: 'C', question: 'push with two registers', spec: 'silent', src: I('push r0, r1') },
  { id: 'C04', group: 'C', question: 'dout with two registers', spec: 'silent', src: I('dout r1, r2') },
  { id: 'C05', group: 'C', question: 'nl with a register operand', spec: 'silent', src: I('nl r0') },
  { id: 'C06', group: 'C', question: 'ret with an offset and a junk token', spec: 'silent', src: I('ret 0 junk') },
  { id: 'C07', group: 'C', question: 'not with three registers', spec: 'silent', src: I('not r0, r1, r2') },
  { id: 'C08', group: 'C', question: 'br with the label repeated', spec: 'silent', src: P('x: br x x', '   halt') },
  { id: 'C09', group: 'C', question: '.word x +3 (space before +)', spec: 'silent; adversarial hypothesis H-007 (unprobed)', src: P('   halt', 'x: .word x +3') },
  { id: 'C10', group: 'C', question: '.word x + 3 (spaces both sides)', spec: 'silent; adversarial hypothesis H-007 (unprobed)', src: P('   halt', 'x: .word x + 3') },
  { id: 'C11', group: 'C', question: '.word x+3 (control: no spaces)', spec: 'documented label+offset form', src: P('   halt', 'x: .word x+3') },
  { id: 'C12', group: 'C', question: '.word with two values', spec: 'silent', src: D('.word 5 6') },
  { id: 'C13', group: 'C', question: '.zero with two values', spec: 'silent', src: D('.zero 2 3') },
  { id: 'C14', group: 'C', question: 'ld with an extra offset operand', spec: 'silent', src: P('   ld r0, x, 5', '   halt', 'x: .word 1') },
  { id: 'C15', group: 'C', question: 'mov with an extra operand', spec: 'silent', src: I('mov r0, 5, 6') },
  { id: 'C16', group: 'C', question: 'halt with an operand', spec: 'silent', src: '   halt r3\n' },

  // ── D. Number parsing ─────────────────────────────────────────────────────
  { id: 'D01', group: 'D', question: 'decimal with trailing letters', spec: 'silent', src: I('add r0, r0, 3abc') },
  { id: 'D02', group: 'D', question: 'hex with a non-hex digit', spec: 'silent', src: I('mov r0, 0x1Gz') },
  { id: 'D03', group: 'D', question: '.word with trailing letters', spec: 'silent', src: D('.word 12junk') },
  { id: 'D04', group: 'D', question: 'decimal fraction', spec: 'silent', src: I('add r0, r0, 1.9') },
  { id: 'D05', group: 'D', question: 'exponent notation', spec: 'silent', src: I('ldr r0, fp, 2e1') },
  { id: 'D06', group: 'D', question: '.zero with trailing letter', spec: 'silent', src: D('.zero 3q') },
  { id: 'D07', group: 'D', question: 'bare 0x prefix', spec: 'silent', src: I('mov r0, 0x') },
  { id: 'D08', group: 'D', question: 'uppercase 0X prefix', spec: 'silent', src: I('mov r0, 0X1f') },
  { id: 'D09', group: 'D', question: 'leading zeros (octal or decimal?)', spec: 'oracle-verified (H-019, #502): leading zeros are decimal (0777 = 777); regression check', src: I('mov r0, 00012') },
  { id: 'D10', group: 'D', question: 'binary literal with a bad digit', spec: 'silent', src: I('mov r0, 0b102') },
  { id: 'D11', group: 'D', question: 'double minus', spec: 'silent', src: I('mov r0, --1') },
  { id: 'D12', group: 'D', question: 'minus separated from digits', spec: 'silent', src: I('mov r0, - 1') },
  { id: 'D13', group: 'D', question: '.word 65536 (one past 16 bits)', spec: 'silent', src: D('.word 65536') },
  { id: 'D14', group: 'D', question: '.word -32769 (one below signed 16 bits)', spec: 'silent', src: D('.word -32769') },
  { id: 'D15', group: 'D', question: '.word 0x10000', spec: 'silent', src: D('.word 0x10000') },
  { id: 'D16', group: 'D', question: 'imm5 given as hex 0x1f (31: out of range, or -1?)', spec: 'silent', src: I('add r0, r0, 0x1f') },
  { id: 'D17', group: 'D', question: 'two-character char literal', spec: 'silent', src: I("mov r0, 'AB'") },
  { id: 'D18', group: 'D', question: 'escaped newline char literal', spec: 'silent', src: I("mov r0, '\\n'") },
  { id: 'D19', group: 'D', question: 'hex with trailing letters past valid digits', spec: 'silent', src: D('.word 0xffzz') },

  // ── E. Shift and rotate counts (ct is 4 bits) ─────────────────────────────
  { id: 'E01', group: 'E', question: 'srl count 15 (largest that fits)', spec: 'lcc-isa.md: ct is 4 bits; oracle-verified range handling (#512)', src: I('srl r0, 15') },
  { id: 'E02', group: 'E', question: 'srl count 16 (one too big)', spec: 'oracle-verified (#512, 353c280): count masked to 4 bits, srl r0, 16 = 0xA002; regression check', src: I('srl r0, 16') },
  { id: 'E03', group: 'E', question: 'srl count 20', spec: 'oracle-verified (#512, 353c280): count masked to 4 bits, srl r0, 16 = 0xA002; regression check', src: I('srl r0, 20') },
  { id: 'E04', group: 'E', question: 'sll count 16 (wraps to 0 in lccjs today)', spec: 'oracle-verified (#512, 353c280): count masked to 4 bits, srl r0, 16 = 0xA002; regression check', src: I('sll r0, 16') },
  { id: 'E05', group: 'E', question: 'rol count -1', spec: 'oracle-verified (#512, 353c280): count masked to 4 bits, srl r0, 16 = 0xA002; regression check', src: I('rol r0, -1') },
  { id: 'E06', group: 'E', question: 'ror count 100', spec: 'oracle-verified (#512, 353c280): count masked to 4 bits, srl r0, 16 = 0xA002; regression check', src: I('ror r0, 100') },
  { id: 'E07', group: 'E', question: 'srl with a register as the count', spec: 'silent', src: I('srl r0, r1') },

  // ── F. .start diagnostics ─────────────────────────────────────────────────
  { id: 'F01', group: 'F', question: 'undefined .start label: which line is reported?', spec: 'silent; adversarial hypothesis H-011 (unprobed)', src: P('   .start nope', '   halt') },
  { id: 'F02', group: 'F', question: 'undefined .start label in a longer file: line number pattern', spec: 'silent; adversarial hypothesis H-011 (unprobed)', src: P('   mov r0, 1', '   .start nope', '   mov r0, 2', '   halt', '; end') },
  { id: 'F03', group: 'F', question: '.start label defined after use (control)', spec: 'supported', src: P('   .start main', '   halt', "main: mov r0, 'S'", '   aout', '   nl', '   halt') },

  // ── G. Run-time behavior ──────────────────────────────────────────────────
  {
    id: 'G01', group: 'G', kind: 'run',
    question: 'PC wraps from 0xFFFF to 0 (prints 7 on the second pass)',
    spec: 'silent (16-bit machine)',
    src: P('   ld r1, flag', '   cmp r1, 0', '   brnz done', '   mov r1, 1', '   st r1, flag',
      '   mov r0, -1', '   add r2, r2, 1', '   jmp r0',
      'done: mov r0, 7', '   dout', '   nl', '   halt', 'flag: .word 0'),
  },
  {
    id: 'G02', group: 'G', kind: 'run',
    question: 'PC wrap control: same program, branch instead of jump to 0xFFFF',
    spec: 'control',
    src: P('   ld r1, flag', '   cmp r1, 0', '   brnz done', '   mov r1, 1', '   st r1, flag',
      '   br done',
      'done: mov r0, 7', '   dout', '   nl', '   halt', 'flag: .word 0'),
  },

  // ── H. Flag semantics the docs leave open ────────────────────────────────
  // Output is four digits: N Z C L (L = brlt taken). See FLAGS above.
  { id: 'H01', group: 'H', kind: 'run', question: 'cmp 1, 2: is c set when the first operand is below the second (borrow) or clear?', spec: 'lcc-isa.md: brc = "carry / below, i.e. less than unsigned"', src: FLAG_PROGRAM('cmp r1, r2', 1, 2) },
  { id: 'H02', group: 'H', kind: 'run', question: 'cmp 2, 1: c with no borrow', spec: 'lcc-isa.md: brc = below', src: FLAG_PROGRAM('cmp r1, r2', 2, 1) },
  { id: 'H03', group: 'H', kind: 'run', question: 'cmp 5, 0: c when subtracting zero (LCC.js gives 0, unlike either usual convention for "no borrow")', spec: 'silent', src: FLAG_PROGRAM('cmp r1, r2', 5, 0) },
  { id: 'H04', group: 'H', kind: 'run', question: 'cmp 0, 0x8000: v (0 - (-32768) overflows) and whether brlt is taken (LCC.js: taken, i.e. 0 < -32768)', spec: 'lcc-isa.md: brlt = "less than, signed"', src: FLAG_PROGRAM('cmp r1, r2', 0, '0x8000') },
  { id: 'H05', group: 'H', kind: 'run', question: 'cmp 0x8000, 0x8000: v for an equal pair (LCC.js sets v = 1)', spec: 'lcc-isa.md: brlt = less than, signed', src: FLAG_PROGRAM('cmp r1, r2', '0x8000', '0x8000') },
  { id: 'H06', group: 'H', kind: 'run', question: 'sub 0x8000 - 1: classic signed overflow (control)', spec: 'nzcv', src: FLAG_PROGRAM('sub r3, r1, r2', '0x8000', 1) },
  { id: 'H07', group: 'H', kind: 'run', question: 'add 0x7fff + 1: signed overflow, no carry (control)', spec: 'nzcv', src: FLAG_PROGRAM('add r3, r1, r2', '0x7fff', 1) },
  { id: 'H08', group: 'H', kind: 'run', question: 'add 0xffff + 1: carry out, no overflow (control)', spec: 'nzcv', src: FLAG_PROGRAM('add r3, r1, r2', '0xffff', 1) },
  { id: 'H09', group: 'H', kind: 'run', question: 'srl with count 0 after c = 1: is c kept or cleared? (scoped oracle probe "shift carry at ct=0")', spec: 'lcc-isa.md: c = last bit out', src: P('   ld r1, fa', '   ld r2, fb', '   add r3, r1, r2', '   srl r1, 0', ...FLAGS, 'fa: .word 0xffff', 'fb: .word 1') },
  {
    id: 'H10', group: 'H', kind: 'run',
    question: 'pop sp: is sp the popped value, or the popped value + 1? (prints sp after popping 0x1234)',
    spec: 'lcc-isa.md: "dr = mem[sp++]"',
    src: P('   ld r1, v', '   push r1', '   pop sp', '   mov r0, sp', '   hout r0', '   nl', '   halt', 'v: .word 0x1234'),
  },
  {
    id: 'H11', group: 'H', kind: 'run',
    question: 'push sp: does it store sp before or after the decrement? (prints the stored word and the new sp)',
    spec: 'lcc-isa.md: "mem[--sp] = sr"',
    src: P('   push sp', '   ldr r0, sp, 0', '   hout r0', '   nl', '   mov r0, sp', '   hout r0', '   nl', '   halt'),
  },

  // ── L: linking (multi-module; `modules` instead of `src`) ─────────────────
  // m2.a defines x (.word 11, .word 22) and f/g; m1.a references them. The
  // lccjs fuzz finding: linked code must equal the same lines as one file.
  ...LINK_CASES,
];

module.exports = { cases };
