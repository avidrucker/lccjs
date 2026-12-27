// Area 1 (issue #1695): claims LCC 6.5's own manual (cuh65 lcc.txt) makes, checked one by one.
// `claim` quotes or paraphrases the manual line; `expect` is what the manual says should happen.
const P = (...l) => l.join('\n') + '\n';
const cases = [
  // "Constants in assembly language programs" (lcc.txt ~349-380)
  { id: 'M01', claim: '#5 is decimal: add r0, r0, #5', expect: 'prints 5', src: P('    mov r0, 0', '    add r0, r0, #5', '    dout r0', '    nl', '    halt') },
  { id: 'M02', claim: 'hex with <4 digits is zero-extended: .word 0xf', expect: 'word 000f', src: P('    halt', '    .word 0xf') },
  { id: 'M03', claim: '"0X" upper case is hex: .word 0X1F', expect: 'word 001f', src: P('    halt', '    .word 0X1F') },
  { id: 'M04', claim: "'1' is ASCII 0x31: .word '1'", expect: 'word 0031', src: P('    halt', "    .word '1'") },
  { id: 'M05', claim: 'plus and minus signs with decimal only: .word -0x5 should be rejected', expect: 'error', src: P('    halt', '    .word -0x5') },
  { id: 'M06', claim: 'plus and minus signs with decimal only: .word +0x5 should be rejected', expect: 'error', src: P('    halt', '    .word +0x5') },
  { id: 'M07', claim: 'plus and minus signs with decimal only: .word -0b101 should be rejected', expect: 'error', src: P('    halt', '    .word -0b101') },
  { id: 'M08', claim: 'plus and minus signs with decimal only: mov r0, -0x5 should be rejected', expect: 'error', src: P('    mov r0, -0x5', '    halt') },
  { id: 'M09', claim: "plus and minus signs with decimal only: .word -'A' should be rejected", expect: 'error', src: P('    halt', "    .word -'A'") },
  { id: 'M10', claim: 'decimal with sign is fine: .word -5', expect: 'word fffb', src: P('    halt', '    .word -5') },
  { id: 'M11', claim: '# with sign: .word #-5', expect: 'word fffb (decimal, signed)', src: P('    halt', '    .word #-5') },
  { id: 'M12', claim: 'embedded spaces not allowed in a binary constant in a .a file: .word 0b1010 0101', expect: 'error', src: P('    halt', '    .word 0b1010 0101') },
  { id: 'M13', claim: 'embedded spaces ARE allowed in a .bin file', expect: 'runs, prints 5', files: { 't.bin': '1101 0000 0000 0101\n1111 0000 0000 0010\n1111 0000 0000 0001\n1111 0000 0000 0000\n' }, args: ['t.bin'] },
  // ".org Directive" (lcc.txt ~438-447): the example writes the address as x3020
  { id: 'M14', claim: '.org x3020 (the manual example spelling) pads to 0x3020', expect: 'pads to 0x3020', src: P('    halt', '    .org x0010', '    .word 9') },
  { id: 'M15', claim: '.org 0x10 pads to 0x10', expect: 'pads to 0x10', src: P('    halt', '    .org 0x10', '    .word 9') },
  { id: 'M16', claim: '.org resets to a HIGHER value: .org 0 after code', expect: 'error (lower)', src: P('    halt', '    halt', '    .org 0', '    .word 9') },
  { id: 'M17', claim: '.orig (named in the .org paragraph) is a directive', expect: 'same as .org', src: P('    halt', '    .orig 0x10', '    .word 9') },
  // Register aliases
  { id: 'M18', claim: 'fp, sp, lr are r5, r6, r7', expect: 'prints 1 2 3', src: P('    mov fp, 1', '    mov sp, 2', '    mov lr, 3', '    dout r5', '    nl', '    dout r6', '    nl', '    dout r7', '    nl', '    halt') },
  // Trap table and defaults
  { id: 'M19', claim: 'trap I/O register defaults to r0: dout with no operand', expect: 'prints 7', src: P('    mov r0, 7', '    dout', '    nl', '    halt') },
  { id: 'M20', claim: '"trap 2" is dout r0', expect: 'prints 7', src: P('    mov r0, 7', '    trap 2', '    nl', '    halt') },
  { id: 'M21', claim: 'udout prints unsigned', expect: 'prints 65535', src: P('    mov r0, -1', '    udout r0', '    nl', '    halt') },
  { id: 'M22', claim: 'hin: number entered without x/0x', expect: 'reads ff -> prints 255', src: P('    hin r0', '    dout r0', '    nl', '    halt'), stdin: 'ff\n' },
  { id: 'M23', claim: 'hin with a 0x prefix (manual: enter without it)', expect: 'unspecified; observe', src: P('    hin r0', '    dout r0', '    nl', '    halt'), stdin: '0xff\n' },
  { id: 'M24', claim: 'ain: character entered without quotes', expect: 'reads A -> prints 65', src: P('    ain r0', '    dout r0', '    nl', '    halt'), stdin: 'A\n' },
  { id: 'M25', claim: 'vectors b,c,d,e have mnemonics m, r, s, bp', expect: 'all four assemble to f00b f00c f00d f00e', src: P('    m', '    r', '    s', '    bp', '    halt') },
  { id: 'M26', claim: 'trap 0xa (sin)', expect: 'reads a string', src: P('    lea r0, buf', '    sin r0', '    sout r0', '    nl', '    halt', 'buf: .zero 10'), stdin: 'hi\n' },
  // Alternate mnemonics
  { id: 'M27', claim: 'bral == br, bre == brz, brne == brnz, brb == brc', expect: 'same encodings as br/brz/brnz/brc', src: P('    halt', '    bral x', '    bre x', '    brne x', '    brb x', '    br x', '    brz x', '    brnz x', '    brc x', 'x:  halt') }, // halt first: encoding only, nothing loops
  // Label operands and *
  { id: 'M28', claim: 'ld r0, x+3 / lea r0, x-5 / br sub+5 assemble', expect: 'assemble', src: P('    halt', '    ld r0, x+3', '    lea r0, x-5', '    br sub+5', 'x:  .word 1', 'sub: halt', '    .zero 8') }, // halt first: encoding only
  { id: 'M29', claim: 'ld r0, *+2 loads from 2 words after it', expect: 'prints 9', src: P('    ld r0, *+2', '    br go', '    .word 9', 'go: dout r0', '    nl', '    halt') },
  // Linking directives
  { id: 'M30', claim: '.globl is an alias of .global', expect: 'object module (.o) with a G entry, like M30b', src: P('    .globl k', 'k:  halt') },
  { id: 'M30b', claim: 'control for M30: .global k', expect: 'object module (.o) with a G entry', src: P('    .global k', 'k:  halt') },
  { id: 'M31', claim: '_start label gives the entry point', expect: 'starts at _start: prints 2', src: P('    mov r0, 1', '    dout r0', '    halt', '_start: mov r0, 2', '    dout r0', '    nl', '    halt') },
  { id: 'M32', claim: '.start s gives the entry point', expect: 'starts at s: prints 2', src: P('    .start s', '    mov r0, 1', '    dout r0', '    halt', 's:  mov r0, 2', '    dout r0', '    nl', '    halt') },
  // Command line
  { id: 'M33', claim: '-x: hout always displays four hex digits', expect: '000f', src: P('    mov r0, 15', '    hout r0', '    nl', '    halt'), args: ['t.a', '-x'] },
  { id: 'M34', claim: 'without -x hout prints minimal digits', expect: 'f', src: P('    mov r0, 15', '    hout r0', '    nl', '    halt') },
  { id: 'M35', claim: '-L (capital, used in the manual prose) sets the load point', expect: 'load point 100', src: P('    mov r0, 5', '    dout r0', '    nl', '    halt'), args: ['t.a', '-L100'] },
];
module.exports = { cases };
