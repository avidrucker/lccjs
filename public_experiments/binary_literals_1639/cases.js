// Issue #1639 (finding F12): where, and how, LCC 6.3 / LCC 6.5 accept 0b
// binary literals. Each case is one small program; probe.js runs it through
// LCC 6.3, LCC 6.5 and lccjs the same way and records exit code, .e bytes,
// error line/message and (kind 'run') program output.
//
// Groups:
//   A  every place a literal is accepted (sites)
//   B  spelling: case, sign, leading zeros, empty, junk, spaces
//   C  range per field (binary vs the same value in decimal and hex)
//   D  errors: message, line number, files written
//   R  run: the value the program actually sees

const I = (line) => `   ${line}\n   halt\n`;                 // instruction, then halt
const D = (line) => `   halt\n   ${line}\n`;                 // halt, then a data directive
const P = (...lines) => lines.join('\n') + '\n';             // a whole program
const RUN = (setup) => P(`   ${setup}`, '   dout r0', '   nl', '   halt');

const cases = [
  // ---- A: sites -----------------------------------------------------------
  { id: 'A01', group: 'A', question: '.word 0b101', src: D('.word 0b101') },
  { id: 'A02', group: 'A', question: '.fill 0b101', src: D('.fill 0b101') },
  { id: 'A03', group: 'A', question: '.zero 0b11 (count)', src: D('.zero 0b11') },
  { id: 'A04', group: 'A', question: '.blkw 0b11 (count)', src: D('.blkw 0b11') },
  { id: 'A05', group: 'A', question: '.space 0b11 (count)', src: D('.space 0b11') },
  { id: 'A06', group: 'A', question: 'mov r0, 0b101 (imm9)', src: I('mov r0, 0b101') },
  { id: 'A07', group: 'A', question: 'mvi r0, 0b101', src: I('mvi r0, 0b101') },
  { id: 'A08', group: 'A', question: 'add r0, r0, 0b101 (imm5)', src: I('add r0, r0, 0b101') },
  { id: 'A09', group: 'A', question: 'sub r0, r0, 0b11', src: I('sub r0, r0, 0b11') },
  { id: 'A10', group: 'A', question: 'and r0, r0, 0b11', src: I('and r0, r0, 0b11') },
  { id: 'A11', group: 'A', question: 'cmp r0, 0b11', src: I('cmp r0, 0b11') },
  { id: 'A12', group: 'A', question: 'ldr r0, fp, 0b11 (offset6)', src: I('ldr r0, fp, 0b11') },
  { id: 'A13', group: 'A', question: 'str r0, fp, 0b11 (offset6)', src: I('str r0, fp, 0b11') },
  { id: 'A14', group: 'A', question: 'jmp lr, 0b1 (offset6)', src: P('   jmp lr, 0b1', '   halt') },
  { id: 'A15', group: 'A', question: 'ret 0b1 (offset6)', src: P('   ret 0b1', '   halt') },
  { id: 'A16', group: 'A', question: 'sll r0, 0b11 (shift count)', src: I('sll r0, 0b11') },
  { id: 'A17', group: 'A', question: 'srl r0, 0b11', src: I('srl r0, 0b11') },
  { id: 'A18', group: 'A', question: 'sra r0, 0b11', src: I('sra r0, 0b11') },
  { id: 'A19', group: 'A', question: 'rol r0, 0b11', src: I('rol r0, 0b11') },
  { id: 'A20', group: 'A', question: 'ror r0, 0b11', src: I('ror r0, 0b11') },
  { id: 'A21', group: 'A', question: 'ld r0, x+0b1 (label offset)', src: P('   ld r0, x+0b1', '   halt', 'x: .word 1', '   .word 2') },
  { id: 'A22', group: 'A', question: '.word x+0b1 (label offset in .word)', src: P('   halt', 'x: .word x+0b1') },
  { id: 'A23', group: 'A', question: 'ld r0, *+0b10 (location-counter offset)', src: P('   ld r0, *+0b10', '   halt', '   .word 7') },
  { id: 'A24', group: 'A', question: '.word *+0b1', src: P('   halt', '   .word *+0b1') },
  { id: 'A25', group: 'A', question: '.org 0b100', src: P('   halt', '   .org 0b100', '   .word 9') },
  { id: 'A26', group: 'A', question: 'ld r0, 0b11 (numeric address)', src: I('ld r0, 0b11') },
  { id: 'A27', group: 'A', question: 'br 0b11 (numeric target)', src: I('br 0b11') },
  { id: 'A28', group: 'A', question: 'bl 0b11 (numeric target)', src: I('bl 0b11') },
  { id: 'A29', group: 'A', question: 'lea r0, 0b11', src: I('lea r0, 0b11') },
  { id: 'A30', group: 'A', question: '.word x-0b1', src: P('   halt', 'x: .word x-0b1') },

  // ---- B: spelling --------------------------------------------------------
  { id: 'B01', group: 'B', question: 'uppercase 0B101', src: D('.word 0B101') },
  { id: 'B02', group: 'B', question: '-0b101 in .word', src: D('.word -0b101') },
  { id: 'B03', group: 'B', question: '+0b101 in .word', src: D('.word +0b101') },
  { id: 'B04', group: 'B', question: 'leading zeros 0b0001', src: D('.word 0b0001') },
  { id: 'B05', group: 'B', question: 'empty 0b', src: D('.word 0b') },
  { id: 'B06', group: 'B', question: '16-bit max 0b1111111111111111', src: D('.word 0b1111111111111111') },
  { id: 'B07', group: 'B', question: '17 bits 0b11111111111111111', src: D('.word 0b11111111111111111') },
  { id: 'B08', group: 'B', question: 'trailing junk 0b101x', src: D('.word 0b101x') },
  { id: 'B09', group: 'B', question: 'bad digit 0b102', src: D('.word 0b102') },
  { id: 'B10', group: 'B', question: 'bad digit first 0b2', src: D('.word 0b2') },
  { id: 'B11', group: 'B', question: 'hex digit 0b10a', src: D('.word 0b10a') },
  { id: 'B12', group: 'B', question: 'space inside 0b 101', src: D('.word 0b 101') },
  { id: 'B13', group: 'B', question: '-0B1 (sign + uppercase)', src: D('.word -0B1') },
  { id: 'B14', group: 'B', question: 'mov r0, -0b101 (negative imm9)', src: I('mov r0, -0b101') },
  { id: 'B15', group: 'B', question: 'add r0, r0, -0b1 (negative imm5)', src: I('add r0, r0, -0b1') },
  { id: 'B16', group: 'B', question: 'ldr r0, fp, -0b11 (negative offset6)', src: I('ldr r0, fp, -0b11') },
  { id: 'B17', group: 'B', question: 'zero 0b0', src: D('.word 0b0') },
  { id: 'B18', group: 'B', question: '0b with underscore 0b1_0', src: D('.word 0b1_0') },
  { id: 'B19', group: 'B', question: 'double prefix 0b0b1', src: D('.word 0b0b1') },
  { id: 'B20', group: 'B', question: 'trailing junk in imm5: add r0, r0, 0b1x', src: I('add r0, r0, 0b1x') },

  // ---- C: range -----------------------------------------------------------
  { id: 'C01', group: 'C', question: 'imm5 0b1111 (15, max)', src: I('add r0, r0, 0b1111') },
  { id: 'C02', group: 'C', question: 'imm5 0b10000 (16)', src: I('add r0, r0, 0b10000') },
  { id: 'C03', group: 'C', question: 'imm5 decimal 16 (control for C02)', src: I('add r0, r0, 16') },
  { id: 'C04', group: 'C', question: 'imm5 hex 0x10 (control for C02)', src: I('add r0, r0, 0x10') },
  { id: 'C05', group: 'C', question: 'imm5 0b11111 (31 or -1?)', src: I('add r0, r0, 0b11111') },
  { id: 'C06', group: 'C', question: 'imm5 hex 0x1f (control for C05)', src: I('add r0, r0, 0x1f') },
  { id: 'C07', group: 'C', question: 'imm5 -0b10000 (-16, min)', src: I('add r0, r0, -0b10000') },
  { id: 'C08', group: 'C', question: 'imm5 -0b10001 (-17)', src: I('add r0, r0, -0b10001') },
  { id: 'C09', group: 'C', question: 'imm9 0b11111111 (255, max)', src: I('mov r0, 0b11111111') },
  { id: 'C10', group: 'C', question: 'imm9 0b100000000 (256)', src: I('mov r0, 0b100000000') },
  { id: 'C11', group: 'C', question: 'imm9 hex 0x100 (control for C10)', src: I('mov r0, 0x100') },
  { id: 'C12', group: 'C', question: 'imm9 0b111111111 (511)', src: I('mov r0, 0b111111111') },
  { id: 'C13', group: 'C', question: 'offset6 0b100000 (32)', src: I('ldr r0, fp, 0b100000') },
  { id: 'C14', group: 'C', question: 'offset6 hex 0x20 (control for C13)', src: I('ldr r0, fp, 0x20') },
  { id: 'C15', group: 'C', question: 'shift 0b10000 (16)', src: I('sll r0, 0b10000') },
  { id: 'C16', group: 'C', question: 'shift hex 0x10 (control for C15)', src: I('sll r0, 0x10') },
  { id: 'C17', group: 'C', question: '.word hex 0x1ffff (control for B07)', src: D('.word 0x1ffff') },
  { id: 'C18', group: 'C', question: '.zero 0b0 (count 0)', src: D('.zero 0b0') },

  // ---- D: errors ----------------------------------------------------------
  { id: 'D01', group: 'D', question: 'bad bit on line 3: message and line number', src: P('   halt', '   .word 1', '   .word 0b12', '   .word 2') },
  { id: 'D02', group: 'D', question: 'bad bit in mov: message', src: P('   mov r0, 0b2', '   halt') },
  { id: 'D03', group: 'D', question: 'bad bit in add imm5: message', src: P('   add r0, r0, 0b2', '   halt') },
  { id: 'D04', group: 'D', question: 'bad bit in label offset x+0b2', src: P('   halt', 'x: .word x+0b2') },
  { id: 'D05', group: 'D', question: 'bad bit in .zero count', src: D('.zero 0b2') },
  { id: 'D06', group: 'D', question: 'two bad lines: which is reported', src: P('   halt', '   .word 0b2', '   .word 0b3') },

  // ---- R: run (value the program sees) -------------------------------------
  { id: 'R01', group: 'R', kind: 'run', question: 'mov r0, 0b101; dout', src: RUN('mov r0, 0b101') },
  { id: 'R02', group: 'R', kind: 'run', question: 'mov r0, -0b101; dout', src: RUN('mov r0, -0b101') },
  { id: 'R03', group: 'R', kind: 'run', question: 'ld r0, x where x: .word 0b1111111111111111; dout', src: P('   ld r0, x', '   dout r0', '   nl', '   halt', 'x: .word 0b1111111111111111') },
  { id: 'R04', group: 'R', kind: 'run', question: 'mov r0, 1; add r0, r0, 0b1111; dout', src: P('   mov r0, 1', '   add r0, r0, 0b1111', '   dout r0', '   nl', '   halt') },
  // ---- E: controls (same value in decimal / hex) and wide bit strings -----
  { id: 'E01', group: 'E', question: 'ld r0, 3 (decimal control for A26)', src: I('ld r0, 3') },
  { id: 'E02', group: 'E', question: 'ld r0, 0x3 (hex control for A26)', src: I('ld r0, 0x3') },
  { id: 'E03', group: 'E', question: 'lea r0, 3 (decimal control for A29)', src: I('lea r0, 3') },
  { id: 'E04', group: 'E', question: 'ld r0, *+2 (decimal control for A23)', src: P('   ld r0, *+2', '   halt', '   .word 7') },
  { id: 'E05', group: 'E', question: '.word *+1 (decimal control for A24)', src: P('   halt', '   .word *+1') },
  { id: 'E06', group: 'E', question: 'mov r0, -5 (decimal control for B14)', src: I('mov r0, -5') },
  { id: 'E07', group: 'E', question: 'mov r0, -0x5 (hex control for B14)', src: I('mov r0, -0x5') },
  { id: 'E08', group: 'E', question: 'mvi r0, -0b101', src: I('mvi r0, -0b101') },
  { id: 'E09', group: 'E', question: 'mov r0, -0b1', src: I('mov r0, -0b1') },
  { id: 'E10', group: 'E', question: 'mov r0, -0b0', src: I('mov r0, -0b0') },
  { id: 'E11', group: 'E', question: '17 bits 0b10000000000000000 (0x10000)', src: D('.word 0b10000000000000000') },
  { id: 'E12', group: 'E', question: '17 bits 0b10000000000000001 (0x10001)', src: D('.word 0b10000000000000001') },
  { id: 'E13', group: 'E', question: '33 bits 0b1 + 32 zeros', src: D('.word 0b1' + '0'.repeat(32)) },
  { id: 'E14', group: 'E', question: '40 ones', src: D('.word 0b' + '1'.repeat(40)) },
  { id: 'E15', group: 'E', question: '.word 65536 (decimal control for E11)', src: D('.word 65536') },
  { id: 'E16', group: 'E', question: '.word 0x10000 (hex control for E11)', src: D('.word 0x10000') },
  { id: 'E17', group: 'E', question: '-0b with 17 bits: -0b10000000000000001', src: D('.word -0b10000000000000001') },
  { id: 'E18', group: 'E', question: 'ld r0, 0b (empty, numeric address)', src: I('ld r0, 0b') },
  { id: 'E19', group: 'E', question: 'add r0, r0, 0b (empty imm5)', src: I('add r0, r0, 0b') },
  { id: 'E20', group: 'E', question: 'mov r0, 0b (empty imm9)', src: I('mov r0, 0b') },
  { id: 'E21', group: 'E', question: '.word -0b (empty, negative)', src: D('.word -0b') },
  { id: 'E22', group: 'E', question: '.word x+0b (empty offset)', src: P('   halt', 'x: .word x+0b') },
  { id: 'E23', group: 'E', question: 'imm5 0b01111 (leading zero, 15)', src: I('add r0, r0, 0b01111') },
  { id: 'E24', group: 'E', question: 'mov r0, -0b100000000 (-256, min imm9)', src: I('mov r0, -0b100000000') },
  { id: 'E25', group: 'E', question: 'cmp r0, -0b1', src: I('cmp r0, -0b1') },
  { id: 'E26', group: 'E', question: '.word 0b1 ; comment right after', src: D('.word 0b1;c') },
  { id: 'E27', group: 'E', question: 'mov r0,0b11 (no space after comma)', src: I('mov r0,0b11') },
  { id: 'E28', group: 'E', question: 'add r0,r0,0b11 (no spaces)', src: I('add r0,r0,0b11') },
  // ---- F: relocation-entry trigger and the 16-digit cut ---------------------
  { id: 'F01', group: 'F', question: '.word 1;c (decimal control for E26)', src: D('.word 1;c') },
  { id: 'F02', group: 'F', question: '.word 0x1;c (hex control for E26)', src: D('.word 0x1;c') },
  { id: 'F03', group: 'F', question: '.word 0b1 ;c (space before comment)', src: D('.word 0b1 ;c') },
  { id: 'F04', group: 'F', question: '.word 0b1 + trailing space', src: D('.word 0b1 ') },
  { id: 'F05', group: 'F', question: '.word 0b1 + trailing tab', src: D('.word 0b1\t') },
  { id: 'F06', group: 'F', question: '16 ones then 2 (bad digit after 16)', src: D('.word 0b' + '1'.repeat(16) + '2') },
  { id: 'F07', group: 'F', question: '17 ones then 2', src: D('.word 0b' + '1'.repeat(17) + '2') },
  { id: 'F08', group: 'F', question: '15 ones then 2', src: D('.word 0b' + '1'.repeat(15) + '2') },
  { id: 'F09', group: 'F', question: '0b0 + 16 ones (17 digits, leading zero)', src: D('.word 0b0' + '1'.repeat(16)) },
  { id: 'F10', group: 'F', question: '0b00 + 16 ones (18 digits)', src: D('.word 0b00' + '1'.repeat(16)) },
  { id: 'F11', group: 'F', question: 'imm5 0b + 20 zeros + 1', src: I('add r0, r0, 0b' + '0'.repeat(20) + '1') },
  { id: 'F12', group: 'F', question: '.word 0b101;c in run: dout value', kind: 'run', src: P('   ld r0, x', '   dout r0', '   nl', '   halt', 'x: .word 0b101;c') },
  { id: 'F13', group: 'F', question: '.word 0b101 ;c in run', kind: 'run', src: P('   ld r0, x', '   dout r0', '   nl', '   halt', 'x: .word 0b101 ;c') },
  { id: 'F14', group: 'F', question: 'mov r0, 0b1;c', src: P('   mov r0, 0b1;c', '   halt') },
  { id: 'F15', group: 'F', question: '.word 0b1 x (junk after space)', src: D('.word 0b1 x') },
  { id: 'F16', group: 'F', question: '.word 1 x (decimal control for F15)', src: D('.word 1 x') },
];

module.exports = { cases };
