// step() publishes decode() fields from a per-word cache instead of calling
// Object.assign(this, this.decode(ir)) every step. These tests check that the
// published fields are exactly decode()'s, for every 16-bit word, on the first
// (cold cache) and second (warm cache) visit, and that a subclass overriding
// decode() still gets its own decode.

const Interpreter = require('../../src/core/interpreter');

// An interpreter whose execute* handlers do nothing, so step() can be driven
// over arbitrary words (traps, halts, jumps) without side effects.
function inertInterpreter(Klass = Interpreter) {
  const it = new Klass();
  for (const name of Object.getOwnPropertyNames(Interpreter.prototype)) {
    if (name.startsWith('execute')) it[name] = () => {};
  }
  it.running = true;
  return it;
}

function stepWord(it, word) {
  it.mem[0] = word;
  it.pc = 0;
  it.step();
}

function publishedMismatches(it, word) {
  const expected = Interpreter.prototype.decode.call(it, word);
  return Object.keys(expected).filter((k) => it[k] !== expected[k]);
}

describe('step() decode cache', () => {
  test('control: the field comparison detects an unpublished decode', () => {
    // Nothing has been stepped, so a word with non-zero fields must mismatch.
    const it = inertInterpreter();
    expect(publishedMismatches(it, 0xffff).length).toBeGreaterThan(0);
  });

  test('every word publishes exactly decode() fields, cold and warm', () => {
    const it = inertInterpreter();
    for (const pass of ['cold', 'warm']) {
      const bad = [];
      for (let w = 0; w <= 0xffff; w++) {
        stepWord(it, w);
        const m = publishedMismatches(it, w);
        if (m.length) bad.push({ pass, word: w.toString(16), fields: m });
        if (bad.length > 5) break;
      }
      expect(bad).toEqual([]);
    }
  });

  test('a subclass that overrides decode() is not served cached values', () => {
    class Marked extends Interpreter {
      decode(ir) { return { ...super.decode(ir), imm5: 99 }; }
    }
    const base = inertInterpreter();
    stepWord(base, 0x1021); // warms the shared cache for this word
    const marked = inertInterpreter(Marked);
    stepWord(marked, 0x1021);
    expect(base.imm5).toBe(1);
    expect(marked.imm5).toBe(99);
  });
});

describe('step() register snapshot', () => {
  // `bp` switches debugMode on mid-instruction, after step() decided whether to
  // snapshot registers. The diff printer must cope with the missing snapshot.
  const Assembler = require('../../src/core/assembler');

  function runBpEnteringDebugger() {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    const { outputBytes } = new Assembler().assembleSource('   bp\n   halt\n', { inputFileName: 't.a', outputFileName: 't.e' });
    console.log.mockRestore();
    const it = new Interpreter({ write: () => {} });
    it.canEnterInteractiveDebugger = () => true;   // as on a TTY outside tests
    it.debug = function () { this.running = false; }; // quit at the first prompt
    it.writeDebugOutput = () => {};
    it.executeBuffer(outputBytes, { allowDebugOnInfiniteLoop: true });
    return it;
  }

  test('control: bp really does switch debugMode on mid-step here', () => {
    const it = runBpEnteringDebugger();
    expect(it.debugMode).toBe(true);
  });

  test('bp entering the debugger mid-step does not throw', () => {
    expect(() => runBpEnteringDebugger()).not.toThrow();
  });
});
