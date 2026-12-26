// The disassembler threw a TypeError when it decoded a word whose branch or
// data target lies outside the program (#1601). Found by assembler fuzzing:
// each program below assembles cleanly; the word is data reached as code.
//
// Chosen output (#1601, option 2 + comment; "prefer inspectable/explicit over
// clever", docs/who_lccjs_is_for.md): such a word is printed as `.word N`, the
// same signed decimal form as other data words, followed by a comment naming
// what it would decode to. The disassembly then reassembles to the same words.

const fs = require('fs');
const os = require('os');
const path = require('path');
const Assembler = require('../../src/core/assembler');
const Disassembler = require('../../src/extra/disassembler');

function assemble(src) {
  return Buffer.from(new Assembler().assembleSource(src, { inputFileName: 't.a', outputFileName: 't.e' }).outputBytes);
}

// Code words of an executable (after the 'C' marker).
function words(buf) {
  let i = 1;
  while (buf[i] !== 0x43) {
    const t = String.fromCharCode(buf[i++]);
    i += 2;
    if ('GEeV'.includes(t)) { while (buf[i] !== 0) i++; i++; }
  }
  i++;
  const out = [];
  for (; i + 1 < buf.length; i += 2) out.push(buf.readUInt16LE(i));
  return out;
}

// Returns the lines printed after "Final Disassembled Code:".
function disassembleSource(src) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lccjs-dis-oor-'));
  const printed = [];
  const log = jest.spyOn(console, 'log').mockImplementation((...a) => { printed.push(a.join(' ')); });
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const file = path.join(dir, 't.e');
    fs.writeFileSync(file, assemble(src));
    new Disassembler().disassemble(file);
  } finally {
    log.mockRestore();
    warn.mockRestore();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const text = printed.join('\n').split('\n');
  return text.slice(text.indexOf('Final Disassembled Code:') + 1);
}

const roundTrip = (src) => words(assemble(disassembleSource(src).join('\n') + '\n'));

describe('control arm: in-program targets (unchanged)', () => {
  test('data after halt is treated as data and disassembles', () => {
    expect(() => disassembleSource('   ld r0, t\n   halt\nt: .word 3\n   .word 300\n')).not.toThrow();
  });

  test('data skipped by .start disassembles', () => {
    expect(() => disassembleSource('   .start main\nt: .word 300\nmain: ld r0, t\n   halt\n')).not.toThrow();
  });

  test('an in-range branch is still printed as a labeled branch, and round-trips', () => {
    const src = '   brz next\nnext: halt\n';
    const lines = disassembleSource(src);
    expect(lines.some((l) => /^\s*brz\s+@L\d+$/.test(l))).toBe(true);
    expect(roundTrip(src)).toEqual(words(assemble(src)));
  });
});

describe('prove arm: targets outside the program (#1601)', () => {
  const CASES = [
    // [name, source, expected .word line (regex)]
    ['.word 100 (brz to 101)', '   .word 100\n', /^\s*\.word 100 ; decodes as brz to address 101, outside the program$/],
    ['.zero 10 (last brz targets address 10)', '   .zero 10\n', /^@L\d+:\s+\.word 0 ; decodes as brz to address 10, outside the program$/],
    // 300 = 0x012c: pcoffset9 0x12c is -212 signed, so the target is 1 - 212 = 0xff2d.
    ['data first, no .start (brz to 65325)', 't: .word 300\nmain: ld r0, t\n   halt\n', /^@D\d+:\s+\.word 300 ; decodes as brz to address 65325, outside the program$/],
    ['ld with an out-of-range data target (0x20c8)', '   .word 0x20c8\n', /^\s*\.word 8392 ; decodes as ld to address 201, outside the program$/],
    ['bl with an out-of-range target (0x4964)', '   .word 0x4964\n', /^\s*\.word 18788 ; decodes as bl to address 357, outside the program$/],
  ];

  test.each(CASES)('%s: prints the word as .word with a comment', (_name, src, line) => {
    const lines = disassembleSource(src);
    expect(lines.filter((l) => line.test(l))).toHaveLength(1);
  });

  test.each(CASES)('%s: the disassembly reassembles to the same words', (_name, src) => {
    expect(roundTrip(src)).toEqual(words(assemble(src)));
  });
});
