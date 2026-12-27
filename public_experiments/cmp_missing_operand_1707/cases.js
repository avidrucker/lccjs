// Issue #1707: missing trailing operands, three-way. Each program: the line, then halt, both indented
// (a token in column 1 is a label).
const LINES = [
  // the bug and its controls
  'cmp r0', 'cmp r0,', 'cmp', 'cmp r0, 0', 'cmp r0, r1', 'cmp r0, -1',
  // siblings: three-operand ALU
  'add r0, r1', 'add r0, r1,', 'sub r0, r1', 'sub r0, r1,', 'and r0, r1', 'and r0, r1,',
  // two-operand register forms
  'mul r0', 'div r0', 'rem r0', 'or r0', 'xor r0', 'sext r0', 'mvr r0', 'not r0',
  'mul r0,', 'or r0,', 'sext r0,', 'mvr r0,', 'not r0,',
  // register + immediate / label
  'mov r0', 'mov r0,', 'mvi r0', 'mvi r0,', 'ld r0', 'ld r0,', 'st r0', 'st r0,', 'lea r0', 'lea r0,',
  'ldr r0, fp', 'ldr r0, fp,', 'str r0, fp', 'str r0, fp,',
  // shifts and rotates (count is optional by design?)
  'srl r0', 'sra r0', 'sll r0', 'rol r0', 'ror r0', 'srl r0,',
  // jumps / calls
  'jsrr', 'blr', 'ret', 'jmp',
];
exports.cases = LINES.map((line, i) => ({ id: `C${String(i + 1).padStart(2, '0')}`, area: 'operands', claim: line, src: `   ${line}\n   halt\n` }));
// More cmp forms for the tests (exact spacing, comments, labels, other registers).
const MORE = ['cmp r0 ; note', 'cmp r0, ; note', 'cmp r0;note', 'cmp\tr5', 'cmp fp', 'cmp r0 ,', 'cmp r0, r7', 'cmp r7, 15', 'cmp r0, -16', 'cmp r0, x'];
exports.cases.push(...MORE.map((line, i) => ({ id: `D${String(i + 1).padStart(2, '0')}`, area: 'cmp', claim: line, src: `   ${line}\n   halt\nx: .word 3\n` })));
exports.cases.push({ id: 'E01', area: 'cmp', claim: 'label then cmp r0', src: 'top: cmp r0\n   halt\n' });
// The exact programs used by the control tests in tests/new/assembler.cmp-missing-operand.e2e.spec.js.
const OK = ['cmp r0, 0', 'cmp r0, r1', 'cmp r0, -1'];
exports.cases.push(...OK.map((line, i) => ({ id: `F${String(i + 1).padStart(2, '0')}`, area: 'cmp', claim: line, src: `   ${line}\n   halt\nx: .word 3\n` })));
exports.cases.push({ id: 'F04', area: 'cmp', claim: 'cmp r0 on line 2', src: '   mov r0, 1\n   cmp r0\n   halt\n' });
