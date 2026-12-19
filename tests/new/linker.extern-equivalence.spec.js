// Linking invariant: splitting a program into modules with .globl/.extern must
// not change it. The same lines assembled as ONE file (same order, so the same
// layout) must give the same code words, entry point and output as the linked
// modules.
//
// The linker patches a 9-bit external reference as
//   field = (field + Gaddr - refAddr - 1) & 0x1ff        (linker.js)
// so the assembler must leave only the addend (the +n of `x+n`) in the field.
// Found by the linker fuzzer (review 2026-12); see the PR for the run counts.
const { Assembler: _A } = { Assembler: require('../../src/core/assembler') };
const Linker = require('../../src/core/linker');
const Interpreter = require('../../src/core/interpreter');

const Assembler = _A;

function assemble(src, name) {
  const a = new Assembler();
  return Buffer.from(a.assembleSource(src, {
    inputFileName: name, outputFileName: name.replace(/\.a$/, '.e'),
  }).outputBytes);
}

// Header entries, then 'C', then little-endian code words.
function image(buf) {
  let i = 1;
  let start = 0;
  while (buf[i] !== 0x43) {
    const t = String.fromCharCode(buf[i++]);
    const addr = buf.readUInt16LE(i); i += 2;
    if (t === 'S') start = addr;
    if ('GEeV'.includes(t)) { while (buf[i] !== 0) i++; i++; }
  }
  i++;
  const words = [];
  for (; i + 1 < buf.length; i += 2) words.push(buf.readUInt16LE(i));
  return { start, words };
}

function run(buf) {
  const it = new Interpreter();
  const res = it.executeBuffer(buf, { maxSteps: 10000, inputBuffer: '', pauseOnInput: true, readStdin: false });
  return res.output;
}

const LIB = ['x: .word 11', '   .word 22', 'f: add r0, r0, 5', '   ret', 'g: mov r0, 9', '   ret'];

function build(body, pad) {
  const main = ['   .start main', `   .zero ${pad}`, 'main: mov r0, 0', ...body, '   nl', '   halt'];
  const single = [...main, ...LIB].join('\n') + '\n';
  const m1 = ['   .extern x', '   .extern f', '   .extern g', ...main].join('\n') + '\n';
  const m2 = ['   .globl x', '   .globl f', '   .globl g', ...LIB].join('\n') + '\n';
  const one = assemble(single, 'single.a');
  const linked = new Linker().linkObjectModules([assemble(m1, 'm1.a'), assemble(m2, 'm2.a')]).outputBytes;
  return { one, linked: Buffer.from(linked) };
}

function expectSame(body, pad) {
  const { one, linked } = build(body, pad);
  expect(image(linked)).toEqual(image(one));
  expect(run(linked)).toBe(run(one));
}

const PADS = [1, 5, 200];

describe('control arm: reference forms that already link the same as one file', () => {
  const CONTROL = {
    'ld r, x':     ['   ld r1, x', '   dout r1'],
    '.word x':     ['   ld r1, p', '   ldr r2, r1, 0', '   dout r2', '   br q', 'p: .word x', 'q: nl'],
    '.word x+1':   ['   ld r1, p', '   ldr r2, r1, 0', '   dout r2', '   br q', 'p: .word x+1', 'q: nl'],
    'bl f':        ['   mov r0, 1', '   bl f', '   dout r0'],
  };
  for (const [form, body] of Object.entries(CONTROL)) {
    test.each(PADS)(`${form} (pad %i)`, (pad) => expectSame(body, pad));
  }

  test('the comparison is not vacuous: a real difference is detected', () => {
    const a = build(['   ld r1, x', '   dout r1'], 5);
    const b = build(['   ld r1, x+1', '   dout r1'], 5).one; // reads 22, not 11
    expect(image(b)).not.toEqual(image(a.one));
    expect(run(b)).not.toBe(run(a.one));
  });
});

describe('prove arm: 9-bit references to an external label carry only the addend', () => {
  const PROVE = {
    'ld r, x+1':  ['   ld r1, x+1', '   dout r1'],
    'ld r, x-2':  ['   ld r1, x-2', '   ld r1, x', '   dout r1'],
    'st r, x':    ['   mov r1, 7', '   st r1, x', '   ld r2, x', '   dout r2'],
    'st r, x+1':  ['   mov r1, -3', '   st r1, x+1', '   ld r2, x+1', '   dout r2'],
    'lea r, x':   ['   lea r1, x', '   ldr r2, r1, 0', '   dout r2'],
    'lea r, x+1': ['   lea r1, x+1', '   ldr r2, r1, 0', '   dout r2'],
    'br g':       ['   mov r0, 2', '   lea lr, back', '   br g', 'back: dout r0'],
    'brz g':      ['   mov r0, 0', '   lea lr, back', '   brz g', 'back: dout r0'],
  };
  for (const [form, body] of Object.entries(PROVE)) {
    test.each(PADS)(`${form} (pad %i)`, (pad) => expectSame(body, pad));
  }
});

describe('16-bit relocation: patched words wrap like the single-file assembler', () => {
  // .word x-1 to an extern: V entry, stored addend 0xffff, +Gaddr overflows.
  test('.word <extern>-1 links (V entry)', () => {
    const body = ['   ld r1, p', '   ldr r2, r1, 1', '   dout r2', '   br q', 'p: .word x-1', 'q: nl'];
    expectSame(body, 5);
  });

  // .word lbl-1 to a local label at relative address 0 of a later module:
  // A entry, stored 0xffff, +moduleStart overflows.
  test('.word <local>-1 in a later module links (A entry)', () => {
    const mainA = '   .start main\nmain: ld r1, p\n   ldr r2, r1, 1\n   dout r2\n   nl\n   halt\n   .extern p\n';
    const libA = 'lbl: .word 33\n   .globl p\np: .word lbl-1\n';
    const single = mainA.replace('   .extern p\n', '') + libA.replace('   .globl p\n', '');
    const one = assemble(single, 'single.a');
    const linked = Buffer.from(new Linker().linkObjectModules([assemble(mainA, 'm1.a'), assemble(libA, 'm2.a')]).outputBytes);
    expect(image(linked)).toEqual(image(one));
    expect(run(linked)).toBe(run(one));
  });
});
