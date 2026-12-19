// A header entry's address must lie inside its own module. Before this check a
// malformed object (an address past the module's code) reached
// Buffer#writeUInt16LE and escaped the pure seam as a RangeError (or silently
// grew the image with holes). The pure seam's contract is to throw LinkerError
// (CLAUDE.md "pure seams"). Found by the linker fuzzer (review 2026-12).
//
// S and G may equal the code length: the assembler emits that for a label
// placed after the last word (e.g. `.globl end` / `end:` at end of module).
// Relocation entries (E, e, V, A) patch a word, so they must name one.
const Linker = require('../../src/core/linker');
const { LinkerError } = require('../../src/utils/errors');

// 'o' + entries + 'C' + words. entry: [type, address, label?]
function obj(entries, words) {
  const parts = [Buffer.from('o')];
  for (const [t, addr, label] of entries) {
    const b = Buffer.alloc(3); b.write(t, 0, 'ascii'); b.writeUInt16LE(addr, 1);
    parts.push(b);
    if (label !== undefined) parts.push(Buffer.from(label + '\0', 'ascii'));
  }
  parts.push(Buffer.from('C'));
  const code = Buffer.alloc(words.length * 2);
  words.forEach((w, i) => code.writeUInt16LE(w, i * 2));
  parts.push(code);
  return parts.length && Buffer.concat(parts);
}

const MAIN = (extra = []) => obj([['S', 0], ['e', 0, 'x'], ...extra], [0x2200, 0xf000]); // ld r1, x ; halt
const LIB = (extra = []) => obj([['G', 0, 'x'], ...extra], [11, 22]);

function link(...bufs) { return new Linker().linkObjectModules(bufs); }
function thrown(fn) { try { fn(); return null; } catch (e) { return e; } }

describe('control arm: in-range headers link', () => {
  test('minimal two-module link', () => {
    expect(() => link(MAIN(), LIB())).not.toThrow();
  });
  test('relocation on the last word, G and S at the code length', () => {
    expect(() => link(
      MAIN([['A', 1]]),
      LIB([['G', 2, 'end'], ['V', 1, 'x']]),
    )).not.toThrow();
    expect(() => link(obj([['S', 2]], [0xf000, 0xf000]))).not.toThrow();
  });
});

describe('prove arm: out-of-module header addresses throw LinkerError (lnk-012)', () => {
  const CASES = {
    'A past end':          () => link(MAIN([['A', 2]]), LIB()),
    'V past end':          () => link(MAIN(), LIB([['V', 2, 'x']])),
    'e past end':          () => link(obj([['S', 0], ['e', 5, 'x']], [0x2200, 0xf000]), LIB()),
    'E past end':          () => link(obj([['S', 0], ['E', 0xffff, 'x']], [0x2200, 0xf000]), LIB()),
    'G past end':          () => link(MAIN(), LIB([['G', 3, 'y']])),
    'S past end':          () => link(obj([['S', 0xffff]], [0xf000]), LIB()),
    'A past end, 2nd mod': () => link(MAIN(), LIB([['A', 0x8000]])),
  };
  for (const [name, fn] of Object.entries(CASES)) {
    test(name, () => {
      const e = thrown(fn);
      expect(e).toBeInstanceOf(LinkerError);
      // id lnk-012 rides on the this.error call site (registry-scanned)
      expect(e.message).toMatch(/^Header address out of range: /);
    });
  }
});
