// Independent reference model of one LCC instruction step, written from
// docs/lcc-isa.md (not from src/core/interpreter.js). Used to check the
// interpreter's semantics instruction by instruction.
//
// State: { r: number[8] (0..0xFFFF), mem: Map(address -> word) | sparse obj,
//          pc, n, z, c, v }. step(state, word) returns a new state, or
// { error: 'div0' } for division by zero.
//
// Where docs/lcc-isa.md leaves a detail open, this model makes the choice noted
// in AMBIGUOUS below; a disagreement there needs the oracle, not a fix.

const AMBIGUOUS = {
  // brc/brb means "carry / below, i.e. less than unsigned", so after sub and
  // cmp, c = 1 exactly when the first operand is below the second (borrow).
  subCarryIsBorrow: true,
  // Shift with ct = 0: the doc says "c = last out"; with no bit out, c is left
  // unchanged here.
  shiftZeroKeepsCarry: true,
  // blr: "lr = pc; pc = baser + offset6" read in order, so blr lr jumps to the
  // new lr (the return address) + offset6.
  blrReadsBaserAfterLr: true,
  // push sp stores the value sp had before the decrement; pop sp leaves sp
  // equal to the popped value ("dr = mem[sp++]": the assignment happens last).
  pushReadsSourceFirst: true,
  popAssignsLast: true,
};

const W = 0xffff;
const s16 = (x) => ((x & W) ^ 0x8000) - 0x8000;   // as signed 16-bit
const sx = (x, bits) => ((x & ((1 << bits) - 1)) ^ (1 << (bits - 1))) - (1 << (bits - 1));

function nz(st, res) {
  st.n = (res & 0x8000) ? 1 : 0;
  st.z = (res & W) === 0 ? 1 : 0;
}

function addFlags(st, a, b, res) {
  nz(st, res);
  st.c = (a + b) > W ? 1 : 0;
  st.v = ((a ^ res) & (b ^ res) & 0x8000) ? 1 : 0; // operands same sign, result different
}

function subFlags(st, a, b, res) {
  nz(st, res);
  st.c = a < b ? 1 : 0;                               // borrow (see AMBIGUOUS)
  st.v = ((a ^ b) & (a ^ res) & 0x8000) ? 1 : 0;      // operands differ in sign, result sign != a
}

/** Execute one instruction `word` fetched at state.pc. */
function step(state, word) {
  const st = { r: state.r.slice(), mem: { ...state.mem }, pc: state.pc, n: state.n, z: state.z, c: state.c, v: state.v };
  const memRead = (a) => st.mem[a & W] ?? 0;
  const memWrite = (a, val) => { st.mem[a & W] = val & W; };
  const opcode = word >> 12;
  const reg9 = (word >> 9) & 7;
  const reg6 = (word >> 6) & 7;
  st.pc = (st.pc + 1) & W;                            // pc points at the next word during execution

  switch (opcode) {
    case 0x0: { // br
      const { n, z, c, v } = st;
      const take = [z === 1, z === 0, n === 1, n === z, n !== v, n === v && z === 0, c === 1, true][reg9];
      if (take) st.pc = (st.pc + sx(word, 9)) & W;
      break;
    }
    case 0x1: case 0xB: case 0x5: { // add, sub, and
      const a = st.r[reg6];
      const b = (word & 0x20) ? (sx(word, 5) & W) : st.r[word & 7];
      let res;
      if (opcode === 0x1) { res = (a + b) & W; addFlags(st, a, b, res); }
      else if (opcode === 0xB) { res = (a - b) & W; subFlags(st, a, b, res); }
      else { res = a & b; nz(st, res); }
      st.r[reg9] = res;
      break;
    }
    case 0x8: { // cmp
      const a = st.r[reg6];
      const b = (word & 0x20) ? (sx(word, 5) & W) : st.r[word & 7];
      subFlags(st, a, b, (a - b) & W);
      break;
    }
    case 0x2: st.r[reg9] = memRead(st.pc + sx(word, 9)); break;            // ld
    case 0x3: memWrite(st.pc + sx(word, 9), st.r[reg9]); break;            // st
    case 0x4: { // bl / blr
      if (word & 0x800) { st.r[7] = st.pc; st.pc = (st.pc + sx(word, 11)) & W; }
      else {
        if (AMBIGUOUS.blrReadsBaserAfterLr) { st.r[7] = st.pc; st.pc = (st.r[reg6] + sx(word, 6)) & W; }
        else { const t = (st.r[reg6] + sx(word, 6)) & W; st.r[7] = st.pc; st.pc = t; }
      }
      break;
    }
    case 0x6: st.r[reg9] = memRead(st.r[reg6] + sx(word, 6)); break;       // ldr
    case 0x7: memWrite(st.r[reg6] + sx(word, 6), st.r[reg9]); break;       // str
    case 0x9: { const res = (~st.r[reg6]) & W; st.r[reg9] = res; nz(st, res); break; } // not
    case 0xC: st.pc = (st.r[reg6] + sx(word, 6)) & W; break;               // jmp / ret
    case 0xD: st.r[reg9] = sx(word, 9) & W; break;                         // mvi
    case 0xE: st.r[reg9] = (st.pc + sx(word, 9)) & W; break;               // lea
    case 0xA: return ext(st, word, reg9, reg6);
    default: return { skip: 'trap' };
  }
  return st;
}

function ext(st, word, reg9, reg6) {
  const eop = word & 0x1f;
  const ct = (word >> 5) & 0xf;
  const a = st.r[reg9];
  const b = st.r[reg6];
  switch (eop) {
    case 0: { // push
      const val = st.r[reg9];
      st.r[6] = (st.r[6] - 1) & W;
      st.mem[st.r[6]] = AMBIGUOUS.pushReadsSourceFirst ? val : st.r[reg9];
      return st;
    }
    case 1: { // pop
      const val = st.mem[st.r[6]] ?? 0;
      st.r[6] = (st.r[6] + 1) & W;
      st.r[reg9] = val;
      return st;
    }
    case 2: case 3: case 4: case 5: case 6: { // srl sra sll rol ror
      let res; let c = st.c;
      if (ct === 0) { res = a; if (!AMBIGUOUS.shiftZeroKeepsCarry) c = 0; }
      else if (eop === 2) { res = a >>> ct; c = (a >>> (ct - 1)) & 1; }
      else if (eop === 3) { res = (s16(a) >> ct) & W; c = (s16(a) >> (ct - 1)) & 1; }
      else if (eop === 4) { res = (a << ct) & W; c = (a >>> (16 - ct)) & 1; }
      else if (eop === 5) { res = ((a << ct) | (a >>> (16 - ct))) & W; c = res & 1; }
      else { res = ((a >>> ct) | (a << (16 - ct))) & W; c = (res >>> 15) & 1; }
      st.r[reg9] = res; nz(st, res); st.c = c;
      return st;
    }
    case 7: { const res = Math.imul(s16(a), s16(b)) & W; st.r[reg9] = res; nz(st, res); return st; }  // mul
    case 8: case 9: { // div, rem (C semantics: truncate toward zero; rem takes the dividend's sign)
      if (b === 0) return { error: 'div0' };
      const q = s16(a) / s16(b);
      const res = (eop === 8 ? Math.trunc(q) : s16(a) % s16(b)) & W;
      st.r[reg9] = res; nz(st, res);
      return st;
    }
    case 10: { const res = a | b; st.r[reg9] = res; nz(st, res); return st; } // or
    case 11: { const res = a ^ b; st.r[reg9] = res; nz(st, res); return st; } // xor
    case 12: st.r[reg9] = b; return st;                                       // mvr
    case 13: return { skip: 'sext (oracle-derived table, #159)' };
    default: return { skip: `eopcode ${eop}` };
  }
}

module.exports = { step, AMBIGUOUS, s16, sx };
