// Parity tests for src/core/fastcore.js (#1650).
//
// The fast core must never change what a program does. Every case below runs the
// same program twice — once with the fast core (the default) and once with
// `useFastCore = false` (the readable reference step() loop) — and requires the
// complete observable state to match: output, registers, flags, pc/ir, every
// memory word, step/stack/memMax counters, running/maxStepsReached, the debug
// bookkeeping flags, and any thrown error.
//
// Non-vacuity: the last describe block plants a one-character bug in a copy of
// the fast core and shows this same comparison catches it. That also proves the
// fast core really runs in these cases (a bug in code that never ran could not
// change any result).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..', '..');
const DEMOS = path.join(ROOT, 'demos');
const FASTCORE = path.join(ROOT, 'src', 'core', 'fastcore.js');

// Enough lines for every demo that reads input (din/ain/sin).
const INPUT = '5\n7\nhello\n-3\n42\nworld\n1\n2\n3\n4\nx\ny\n';

function loadModules() {
  return {
    Assembler: require('../../src/core/assembler'),
    Interpreter: require('../../src/core/interpreter'),
  };
}

function snapshot(it, result, error) {
  return {
    output: result ? result.output : it.output,
    error: error ? `${error.name}: ${error.message}` : null,
    pc: it.pc,
    ir: it.ir,
    regs: Array.from(it.r),
    nzcv: [it.n, it.z, it.c, it.v],
    memSha: crypto.createHash('sha256').update(Buffer.from(it.mem.buffer)).digest('hex'),
    instructionsExecuted: it.instructionsExecuted,
    maxStackSize: it.maxStackSize,
    memMax: it.memMax,
    running: it.running,
    maxStepsReached: it.maxStepsReached,
    flagsSet: it.flagsSet,
    hasJumped: it.hasJumped,
    decoded: [it.opcode, it.dr, it.sr1, it.sr2, it.imm5, it.pcoffset9, it.eopcode, it.trapvec],
  };
}

function runOnce(Interpreter, bytes, { fast, maxSteps, inputFileName = 'p.e' }) {
  const it = new Interpreter();
  it.useFastCore = fast;
  let result = null;
  let error = null;
  try {
    result = it.executeBuffer(Buffer.from(bytes), { inputFileName, inputBuffer: INPUT, maxSteps });
  } catch (e) {
    error = e;
  }
  return snapshot(it, result, error);
}

function bothCores(Interpreter, bytes, opts) {
  return {
    fast: runOnce(Interpreter, bytes, { ...opts, fast: true }),
    plain: runOnce(Interpreter, bytes, { ...opts, fast: false }),
  };
}

// Deterministic PRNG (mulberry32) so random programs are reproducible.
function rng(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomExecutable(seed, words) {
  const rand = rng(seed);
  const bytes = [0x6f, 0x43]; // 'o' 'C': executable header, code follows
  for (let i = 0; i < words; i++) {
    let w = Math.floor(rand() * 0x10000);
    // Most random trap words are invalid vectors and end the run at once; keep
    // about a quarter of them so runs also get deep into the other opcodes.
    if ((w >>> 12) === 15 && rand() < 0.75) w &= 0x0FFF;
    bytes.push(w & 0xFF, w >>> 8);
  }
  return bytes;
}

let stdoutSpy;
beforeEach(() => {
  stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
});
afterEach(() => {
  stdoutSpy.mockRestore();
});

describe('fast core matches the reference step() loop', () => {
  const { Assembler, Interpreter } = loadModules();

  const demoFiles = fs.readdirSync(DEMOS)
    .filter((f) => f.endsWith('.a'))
    .filter((f) => !/^\s*\.(global|globl|extern)\b/m.test(fs.readFileSync(path.join(DEMOS, f), 'utf8')))
    .sort();

  test('the demo corpus is non-trivial (guards against an empty test.each)', () => {
    expect(demoFiles.length).toBeGreaterThanOrEqual(25);
  });

  test.each(demoFiles)('demos/%s', (file) => {
    const src = fs.readFileSync(path.join(DEMOS, file), 'utf8');
    let bytes;
    try {
      bytes = new Assembler().assembleSource(src, { inputFileName: file }).outputBytes;
    } catch (e) {
      return; // demos that intentionally fail to assemble have nothing to run
    }
    const { fast, plain } = bothCores(Interpreter, bytes, { maxSteps: 200000, inputFileName: file });
    expect(fast).toEqual(plain);
  });

  test('300 seeded random programs (every opcode, including delegated 10 and 15)', () => {
    const opcodesSeen = new Set();
    for (let seed = 1; seed <= 300; seed++) {
      const bytes = randomExecutable(seed, 64);
      for (let i = 2; i < bytes.length; i += 2) opcodesSeen.add(bytes[i + 1] >>> 4);
      const { fast, plain } = bothCores(Interpreter, bytes, { maxSteps: 3000 });
      if (JSON.stringify(fast) !== JSON.stringify(plain)) {
        throw new Error(`seed ${seed} differs:\nfast  ${JSON.stringify(fast)}\nplain ${JSON.stringify(plain)}`);
      }
    }
    expect(opcodesSeen.size).toBe(16);
  });

  test('step cap: stopping exactly at maxSteps is identical', () => {
    // loop: br loop — never halts, so the cap decides where it stops
    const bytes = [0x6f, 0x43, 0xff, 0x0f];
    for (const maxSteps of [1, 2, 999, 1000, 1001]) {
      const { fast, plain } = bothCores(Interpreter, bytes, { maxSteps });
      expect(fast).toEqual(plain);
      expect(fast.instructionsExecuted).toBe(maxSteps);
      expect(fast.maxStepsReached).toBe(true);
    }
  });
});

describe('fast core in LCC+ (InterpreterPlus, traps handled by its executeTRAP)', () => {
  test('srand/rand and arithmetic: batch equals step-by-step', () => {
    const AssemblerPlus = require('../../src/plus/assemblerplus');
    const InterpreterPlus = require('../../src/plus/interpreterplus');
    const Interpreter = require('../../src/core/interpreter');
    const { runFastBatch } = require('../../src/core/fastcore');
    const src = [
      '        .lccplus',
      '        mov r0, 17',
      '        srand r0',
      '        mov r3, 50',
      'loop:   rand r1, r2',
      '        add r4, r4, r1',
      '        sub r3, r3, 1',
      '        brnz loop',
      '        halt',
    ].join('\n');
    const asm = new AssemblerPlus();
    // In-memory assembleSource() rejects a .ap name (the CLI routes .ap files);
    // AssemblerPlus still assembles the LCC+ mnemonics from a .a name.
    const bytes = asm.assembleSource(src, { inputFileName: 'p.a' }).outputBytes;

    const run = (fast) => {
      const it = new InterpreterPlus();
      it.loadExecutableBuffer(Buffer.from(bytes));
      it.running = true;
      let steps = 0;
      if (fast) steps = runFastBatch(it, 10000, Interpreter);
      else while (it.running && steps < 10000) { it.step(); steps++; }
      return { steps, ...snapshot(it, null, null) };
    };
    const fast = run(true);
    const plain = run(false);
    expect(fast).toEqual(plain);
    expect(fast.running).toBe(false); // reached halt
    expect(fast.steps).toBeGreaterThan(100);
  });
});

describe('non-vacuity: a planted fast-core bug is caught', () => {
  test('ADD result off by one in the fast core only -> parity fails', () => {
    const original = fs.readFileSync(FASTCORE, 'utf8');
    const target = 'const result = (x + y) & 0xFFFF;';
    expect(original.split(target).length - 1).toBe(1); // the plant site exists exactly once
    const broken = original.replace(target, 'const result = (x + y + 1) & 0xFFFF;');

    jest.isolateModules(() => {
      jest.doMock('../../src/core/fastcore', () => {
        const m = { exports: {} };
        new Function('module', 'exports', 'require', broken)(m, m.exports, require);
        return m.exports;
      });
      const { Assembler, Interpreter } = loadModules();
      const src = '    mov r0, 5\n    add r0, r0, 1\n    dout r0\n    halt\n';
      const bytes = new Assembler().assembleSource(src, { inputFileName: 'add.a' }).outputBytes;
      // Control arm: with the fast core off, the broken copy is never used.
      const plainA = runOnce(Interpreter, bytes, { fast: false, maxSteps: 1000 });
      const plainB = runOnce(Interpreter, bytes, { fast: false, maxSteps: 1000 });
      expect(plainA).toEqual(plainB);
      // Prove arm: with it on, the planted bug changes the result.
      const fast = runOnce(Interpreter, bytes, { fast: true, maxSteps: 1000 });
      expect(plainA.output).toBe('6');
      expect(fast).not.toEqual(plainA);
      expect(fast.output).toBe('7');
    });
    jest.dontMock('../../src/core/fastcore');
  });
});

describe('--plain-core CLI flag', () => {
  test('accepted (no unknown-flag warning) and gives the same program output', () => {
    const { spawnSync } = require('child_process');
    const os = require('os');
    stdoutSpy.mockRestore(); // this test reads a child process, not our stdout
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lcc-plaincore-'));
    try {
      fs.writeFileSync(path.join(dir, 'name.nnn'), 'Tester\n');
      fs.writeFileSync(path.join(dir, 'p.a'), '    mov r0, 5\n    add r0, r0, 1\n    dout r0\n    nl\n    halt\n');
      const cli = path.join(ROOT, 'src', 'cli', 'lcc.js');
      const run = (...flags) => spawnSync(process.execPath, [cli, 'p.a', ...flags], { cwd: dir, encoding: 'utf8', input: '' });
      const fast = run();
      const plain = run('--plain-core');
      expect(plain.status).toBe(0);
      expect(fast.status).toBe(0);
      expect(plain.stdout + plain.stderr).not.toMatch(/unknown|unrecognized/i);
      const outputOf = (r) => r.stdout.split('Output')[1];
      expect(outputOf(plain)).toBe(outputOf(fast));
      expect(outputOf(plain)).toMatch(/\n6\n/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    }
  });
});
