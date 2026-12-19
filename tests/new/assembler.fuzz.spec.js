// Seeded assembler fuzzing (generators and invariants: tests/helpers/asmFuzz.js).
// Every case is reproducible from its index. Default: 3,000 cases (half
// generated from a token grammar, half mutated from the repo's own .a files).
// Longer local run:  FUZZ_CASES=40000 npx jest tests/new/assembler.fuzz.spec.js
//
// A failing case prints its index and source; replay it with
// require('../helpers/asmFuzz').caseSource(index).

const fs = require('fs');
const { caseSource, checkInvariants, makeTmpDir, ProbeAssembler } = require('../helpers/asmFuzz');

const CASES = Number(process.env.FUZZ_CASES) || 3000;

let tmpDir;
let logSpy; let errSpy; let warnSpy; let outSpy;
beforeAll(() => {
  tmpDir = makeTmpDir();
  logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
  errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  outSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
});
afterAll(() => {
  [logSpy, errSpy, warnSpy, outSpy].forEach((s) => s.mockRestore());
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('assembler fuzzing', () => {
  test('control: the invariant checks report a planted pass-2 drift', () => {
    // Pass 2 advances one extra word after every .zero: I3 (pass ends differ)
    // and I4 (L1's line address differs from its symbol) must both fire.
    class Drift extends ProbeAssembler {
      handleDirective(...args) {
        const result = super.handleDirective(...args);
        if (this.pass === 2 && /^\s*\.zero/.test(this.sourceLines[this.lineNum - 1] || '')) {
          this.writeMachineWord(0);
          this.locCtr += 1;
        }
        return result;
      }
    }
    const src = '   .zero 2\nL1: .word 5\n   ld r0, L1\n   halt\n';
    const { violations } = checkInvariants(src, tmpDir, { AssemblerClass: Drift });
    const kinds = violations.map((v) => v.inv);
    expect(kinds).toContain('I3');
    expect(kinds).toContain('I4');
    expect(kinds).not.toContain('I1'); // the planted drift itself must not crash
  });

  test('control: a sane program has no violations and assembles', () => {
    const r = checkInvariants('L1: .word 5\n   ld r0, L1\n   dout r0\n   halt\n', tmpDir);
    expect(r).toEqual({ violations: [], assembled: true });
  });

  test(`${CASES} seeded cases satisfy every invariant`, () => {
    const found = [];
    let assembled = 0;
    for (let i = 0; i < CASES && found.length < 10; i++) {
      const src = caseSource(i);
      const r = checkInvariants(src, tmpDir);
      if (r.assembled) assembled++;
      for (const v of r.violations) found.push({ case: i, ...v, src: src.slice(0, 300) });
    }
    expect(found).toEqual([]);
    // Guard against a generator that stops producing valid programs.
    expect(assembled).toBeGreaterThan(CASES * 0.08);
  }, 120000);
});
