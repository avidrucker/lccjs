// Seeded linker fuzzing (generators and checks: tests/helpers/linkFuzz.js).
// Default: 2,000 equivalence cases and 2,000 malformed-object cases.
// Longer local run:  FUZZ_CASES=20000 npx jest tests/new/linker.fuzz.spec.js
//
// A failing case prints its index; replay it with
// require('../helpers/linkFuzz').checkEquiv(index) / .checkMalformed(index).

const Linker = require('../../src/core/linker');
const { checkEquiv, checkMalformed, isKnown1603 } = require('../helpers/linkFuzz');

const CASES = Number(process.env.FUZZ_CASES) || 2000;

let spies = [];
beforeAll(() => {
  spies = ['log', 'error', 'warn'].map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
  spies.push(jest.spyOn(process.stdout, 'write').mockImplementation(() => true));
});
afterAll(() => spies.forEach((s) => s.mockRestore()));

function sweep(check, opts) {
  const found = [];
  for (let i = 0; i < CASES; i++) {
    for (const v of check(i, opts).v) {
      if (!isKnown1603(v)) found.push({ case: i, ...v });
    }
  }
  return found;
}

describe('control arm: the checks catch planted linker faults', () => {
  test('equivalence reports a relocation that is off by one', () => {
    class OffByOne extends Linker {
      adjustExternalReferences() {
        super.adjustExternalReferences();
        for (const ref of this.virtualAddressTable) this.machineCode[ref.address] = (this.machineCode[ref.address] + 1) & 0xffff;
      }
    }
    const found = [];
    for (let i = 0; i < 300 && found.length === 0; i++) {
      found.push(...checkEquiv(i, { LinkerClass: OffByOne }).v.filter((v) => v.inv === 'E-words'));
    }
    expect(found.length).toBeGreaterThan(0);
  });

  test('malformed reports an untyped exception escaping the seam', () => {
    class Leaky extends Linker {
      processModule(module) {
        if (module.headers.some((h) => h.address > module.code.length)) throw new TypeError('planted');
        return super.processModule(module);
      }
    }
    const found = [];
    for (let i = 0; i < 300 && found.length === 0; i++) {
      found.push(...checkMalformed(i, { LinkerClass: Leaky }).v.filter((v) => v.inv === 'M-crash'));
    }
    expect(found.length).toBeGreaterThan(0);
  });
});

describe('linker fuzzing', () => {
  test(`equivalence: ${CASES} multi-module programs link the same as one file (#1603 tolerated)`, () => {
    expect(sweep(checkEquiv).slice(0, 5)).toEqual([]);
  });

  test(`malformed: ${CASES} mutated object files throw only LinkerError`, () => {
    expect(sweep(checkMalformed).slice(0, 5)).toEqual([]);
  });
});
