// The interpreter, checked one instruction at a time against an independent
// reference model written from docs/lcc-isa.md (tests/helpers/lccModel.js).
// Each case sets random registers, flags, pc and nearby memory, executes one
// random non-trap instruction in both, and compares the whole resulting state.
//
// Excluded until the oracle settles them (#1602): carry after sub/cmp, overflow
// when the subtracted value is 0x8000, shift carry with count 0, push sp and
// pop sp. sext is not modelled (oracle-derived table, #159).

const Interpreter = require('../../src/core/interpreter');
const { step } = require('../helpers/lccModel');
const { rng } = require('../helpers/asmFuzz');

const CASES = Number(process.env.MODEL_CASES) || 30000;
const EDGE = [0, 1, 2, 0x7fff, 0x8000, 0x8001, 0xffff, 0xfffe, 0x00ff, 0x0100, 15, 16, 0x4000];

function randomCase(r) {
  const w16 = () => (r() < 0.4 ? EDGE[Math.floor(r() * EDGE.length)] : Math.floor(r() * 0x10000));
  let word = Math.floor(r() * 0xF000);                                  // any opcode but trap
  if ((word >> 12) === 0xA) word = (word & ~0x1f) | Math.floor(r() * 14); // valid eopcodes only
  const state = {
    r: Array.from({ length: 8 }, w16), mem: {}, pc: Math.floor(r() * 0x10000),
    n: r() < 0.5 ? 1 : 0, z: r() < 0.5 ? 1 : 0, c: r() < 0.5 ? 1 : 0, v: r() < 0.5 ? 1 : 0,
  };
  const pcTarget = state.pc + 1 + ((word << 23) >> 23);
  for (const base of [pcTarget, ...state.r]) for (let d = -2; d <= 2; d++) state.mem[(base + d) & 0xffff] = w16();
  state.mem[state.pc] = word;
  return { word, state };
}

function runInterpreter(state) {
  const it = new Interpreter({ write: () => {} });
  it.running = true;
  for (let k = 0; k < 8; k++) it.r[k] = state.r[k];
  for (const [a, v] of Object.entries(state.mem)) it.mem[a] = v;
  Object.assign(it, { pc: state.pc, n: state.n, z: state.z, c: state.c, v: state.v });
  try {
    it.step();
  } catch (e) {
    return { error: e.message };
  }
  return { r: Array.from(it.r), mem: it.mem, pc: it.pc, n: it.n, z: it.z, c: it.c, v: it.v };
}

// Which parts of the state to leave out of the comparison for this word (#1602).
function exclusions(word, state) {
  const op = word >> 12;
  const ex = new Set();
  if (op === 0xB || op === 0x8) {                       // sub, cmp
    ex.add('c');
    const b = (word & 0x20) ? (((word & 0x1f) ^ 0x10) - 0x10) & 0xffff : state.r[word & 7];
    if (b === 0x8000) ex.add('v');
  }
  if (op === 0xA) {
    const eop = word & 0x1f; const reg9 = (word >> 9) & 7; const ct = (word >> 5) & 0xf;
    if (eop >= 2 && eop <= 6 && ct === 0) ex.add('c');  // shift count 0
    if (eop === 0 && reg9 === 6) ex.add('mem');         // push sp
    if (eop === 1 && reg9 === 6) ex.add('r6');          // pop sp
  }
  return ex;
}

function compare(word, state) {
  const expected = step(state, word);
  if (expected.skip) return null;
  const got = runInterpreter(state);
  if (expected.error || got.error) {
    return (expected.error && got.error) ? [] : [`error: model=${expected.error || 'none'} interpreter=${got.error || 'none'}`];
  }
  const ex = exclusions(word, state);
  const diffs = [];
  for (let k = 0; k < 8; k++) if (!ex.has(`r${k}`) && expected.r[k] !== got.r[k]) diffs.push(`r${k}`);
  for (const f of ['pc', 'n', 'z', 'c', 'v']) if (!ex.has(f) && expected[f] !== got[f]) diffs.push(f);
  if (!ex.has('mem')) {
    for (const [a, v] of Object.entries(expected.mem)) if (got.mem[a] !== v) { diffs.push(`mem[${Number(a).toString(16)}]`); break; }
  }
  return diffs;
}

describe('reference model (controls)', () => {
  const base = { r: [0, 0, 0, 0, 0, 0, 0, 0], mem: {}, pc: 0, n: 0, z: 0, c: 0, v: 0 };
  const withRegs = (vals) => ({ ...base, r: Object.assign([0, 0, 0, 0, 0, 0, 0, 0], vals) });

  test('add 0x7fff + 1 sets n and v, not c; add 0xffff + 1 sets z and c, not v', () => {
    const a = step(withRegs({ 1: 0x7fff, 2: 1 }), 0x1042);    // add r0, r1, r2
    expect([a.r[0], a.n, a.z, a.c, a.v]).toEqual([0x8000, 1, 0, 0, 1]);
    const b = step(withRegs({ 1: 0xffff, 2: 1 }), 0x1042);
    expect([b.r[0], b.n, b.z, b.c, b.v]).toEqual([0, 0, 1, 1, 0]);
  });

  test('brlt is taken for -1 < 1 and not for 1 < -1 (after cmp)', () => {
    const lt = step(withRegs({ 1: 0xffff, 2: 1 }), 0x8042);   // cmp r1, r2
    const gt = step(withRegs({ 1: 1, 2: 0xffff }), 0x8042);
    expect(lt.n !== lt.v).toBe(true);
    expect(gt.n !== gt.v).toBe(false);
  });

  test('div truncates toward zero and rem takes the dividend sign; div by zero is an error', () => {
    const d = step(withRegs({ 0: (-7) & 0xffff, 1: 2 }), 0xA048);  // div r0, r1
    expect(d.r[0]).toBe((-3) & 0xffff);
    const m = step(withRegs({ 0: (-7) & 0xffff, 1: 2 }), 0xA049);  // rem r0, r1
    expect(m.r[0]).toBe((-1) & 0xffff);
    expect(step(withRegs({ 0: 5, 1: 0 }), 0xA048)).toEqual({ error: 'div0' });
  });

  test('the comparison detects a planted difference', () => {
    // An interpreter whose `and` result is off by one must be reported.
    const real = Interpreter.prototype.step;
    const word = 0x5042; // and r0, r1, r2
    const state = { ...withRegs({ 1: 0xff0f, 2: 0x0ff0 }), mem: { 0: word } };
    try {
      Interpreter.prototype.step = function planted() { real.call(this); this.r[0] = (this.r[0] + 1) & 0xffff; };
      expect(compare(word, state)).toContain('r0');
    } finally {
      Interpreter.prototype.step = real;
    }
    expect(compare(word, state)).toEqual([]);
  });
});

describe('interpreter matches the reference model', () => {
  test(`${CASES} random single steps agree (outside the #1602 exclusions)`, () => {
    const r = rng(0x10dec0de);
    const found = [];
    let compared = 0;
    for (let i = 0; i < CASES && found.length < 10; i++) {
      const { word, state } = randomCase(r);
      const diffs = compare(word, state);
      if (diffs === null) continue;
      compared++;
      if (diffs.length) {
        found.push({ case: i, word: word.toString(16), diffs, regs: state.r.map((x) => x.toString(16)), nzcv: `${state.n}${state.z}${state.c}${state.v}` });
      }
    }
    expect(found).toEqual([]);
    expect(compared).toBeGreaterThan(CASES * 0.9);
  }, 60000);
});
