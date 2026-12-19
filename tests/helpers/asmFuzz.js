// Seeded assembler fuzzing: program generators and invariant checks, shared by
// tests/new/assembler.fuzz.spec.js. Case i is always generated from seed
// (SEED_BASE + i), so any reported case can be replayed exactly.

const fs = require('fs');
const os = require('os');
const path = require('path');
const Assembler = require('../../src/core/assembler');
const Interpreter = require('../../src/core/interpreter');
const Disassembler = require('../../src/extra/disassembler');
const { INSTRUCTIONS } = require('../../src/core/isa');
const errors = require('../../src/utils/errors');

const ROOT = path.resolve(__dirname, '../..');
const SEED_BASE = 0x5eed0000;

// mulberry32: small, fast, deterministic.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, a) => a[Math.floor(r() * a.length)];

// ── grammar mode: lines built from valid, near-valid and malformed tokens ────
const MNEMONICS = INSTRUCTIONS.map((x) => x.mnemonic);
const DIRECTIVES = ['.start', '.org', '.orig', '.globl', '.global', '.extern', '.blkw', '.space',
  '.zero', '.fill', '.word', '.stringz', '.asciz', '.string'];
const NEAR = ['ad', 'addd', 'ADD', 'Add', 'bralx', 'jmpp', 'brzz', '.wordx', '.', 'halt:', 'l0'];
const REGS = ['r0', 'r1', 'r3', 'r4', 'r5', 'r6', 'r7', 'fp', 'sp', 'lr', 'R3', 'FP', 'r8', 'r-1', 'r'];
const NUMS = ['0', '1', '-1', '5', '15', '16', '-16', '-17', '31', '32', '-32', '-33', '255', '256', '-256',
  '-257', '32767', '32768', '-32768', '65535', '65536', '0x0', '0x7fff', '0xffff', '0x10000', '0b101',
  '0X1f', '0x', "'a'", "' '", "'\\n'", "''", "'ab'", '3abc', '1.5', '2e1', '--1', '+5', '-0', '00012'];
const LABELS = ['L0', 'L1', 'L2', 'L3', 'nope', 'L1+2', 'L1-1', 'L0+0', 'main', '_x', 'L1+', '1bad'];
const STRS = ['"hi"', '""', '"a\\"b"', '"abc', '"x y"', '"\\n"'];
const ATOMS = [...REGS, ...NUMS, ...LABELS, ...STRS, '', ',', '+', '-', ';', '*'];
const SEPS = [', ', ',', ' ', ',,', '\t', ' , '];

function genLine(r) {
  let s = '';
  if (r() < 0.25) s += pick(r, ['L0', 'L1', 'L2', 'L3', 'main', '_x', '1bad', 'L0']) + pick(r, [':', ':', '', ' :']);
  s += pick(r, [' ', '   ', '\t', '']);
  const q = r();
  s += q < 0.7 ? pick(r, MNEMONICS) : q < 0.9 ? pick(r, DIRECTIVES) : pick(r, NEAR);
  const atoms = [];
  const n = Math.floor(r() * 4.4);
  for (let i = 0; i < n; i++) {
    const t = r();
    atoms.push(t < 0.35 ? pick(r, REGS) : t < 0.65 ? pick(r, NUMS) : t < 0.85 ? pick(r, LABELS)
      : t < 0.93 ? pick(r, STRS) : pick(r, ATOMS));
  }
  if (atoms.length) s += ' ' + atoms.reduce((acc, a, i) => (i ? acc + pick(r, SEPS) : '') + a, '');
  if (r() < 0.1) s += pick(r, [' ; c', ';', ' // c', '; "quoted"']);
  return s;
}

function genProgram(r) {
  const lines = [];
  const n = 1 + Math.floor(r() * 12);
  for (let i = 0; i < n; i++) lines.push(genLine(r));
  for (const L of ['L0', 'L1', 'L2']) {
    if (r() < 0.7) {
      lines.splice(Math.floor(r() * (lines.length + 1)), 0,
        `${L}: ${pick(r, ['.word 1', 'halt', 'add r0, r0, 1', '.zero 2', 'nl'])}`);
    }
  }
  if (r() < 0.8) lines.push('   halt');
  return lines.join(pick(r, ['\n', '\n', '\n', '\r\n'])) + (r() < 0.9 ? '\n' : '');
}

// ── mutation mode: small edits to the repo's own .a files ────────────────────
let sources = null;
function repoSources() {
  if (sources) return sources;
  const acc = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', '.git', '.claude', '.claire', 'dist', 'site'].includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.a')) acc.push(p);
    }
  };
  walk(ROOT);
  sources = acc.sort()
    .map((f) => ({ file: path.relative(ROOT, f), src: fs.readFileSync(f, 'utf8') }))
    .filter((x) => x.src.length < 20000);
  return sources;
}
const CHARS = ' \t,;:+-\'"rR0123456789xX.abfhlpsz\n';

function mutateProgram(r) {
  const base = pick(r, repoSources());
  const lines = base.src.split('\n');
  const k = 1 + Math.floor(r() * 4);
  for (let i = 0; i < k; i++) {
    const li = Math.floor(r() * lines.length);
    const line = lines[li] || '';
    const m = r();
    if (m < 0.2 && line.length) { const c = Math.floor(r() * line.length); lines[li] = line.slice(0, c) + line.slice(c + 1); }
    else if (m < 0.4) { const c = Math.floor(r() * (line.length + 1)); lines[li] = line.slice(0, c) + pick(r, CHARS) + line.slice(c); }
    else if (m < 0.5) lines.splice(li, 0, line);
    else if (m < 0.6) lines.splice(li, 1);
    else if (m < 0.8) lines[li] = line.replace(/-?\b(0x[0-9a-fA-F]+|\d+)\b/, () => pick(r, NUMS));
    else if (m < 0.9) lines[li] = line.replace(/\br[0-7]\b|\bfp\b|\bsp\b|\blr\b/, () => pick(r, REGS));
    else lines.splice(li, 0, genLine(r));
  }
  return lines.join('\n');
}

/** Source for fuzz case i: even cases from the grammar, odd ones mutated. */
function caseSource(i) {
  const r = rng(SEED_BASE + i);
  return i % 2 === 0 ? genProgram(r) : mutateProgram(r);
}

// ── invariants ───────────────────────────────────────────────────────────────
class ProbeAssembler extends Assembler {
  performPass() {
    super.performPass();
    if (this.pass === 1) this._pass1End = this.locCtr;
    else this._pass2End = this.locCtr;
  }
}
const isTyped = (e) => e instanceof errors.LccError || e instanceof errors.InputPauseSignal;

function assemble(src, AssemblerClass = ProbeAssembler) {
  const a = new AssemblerClass();
  try {
    return { ok: true, a, r: a.assembleSource(src, { inputFileName: 't.a', outputFileName: 't.e' }) };
  } catch (e) {
    return { ok: false, a, e };
  }
}
const outcome = (x) => (x.ok ? 'OK ' + Buffer.from(x.r.outputBytes).toString('hex') : 'ERR ' + (x.e && x.e.message));
const describeError = (e) => `${e && e.constructor && e.constructor.name}: ${e && e.message}`;

// #1601: the disassembler throws this TypeError for targets past the end of
// the program. Tolerated here (and tracked there) so other failures still show.
const isKnownDisassemblerCrash = (e) => e instanceof TypeError && /setting 'label'/.test(e.message);

/**
 * Check one source against the invariants. AssemblerClass must extend
 * ProbeAssembler (it records where each pass ends). Returns a list of violations:
 *  I1 a failed assembly throws an LccError, never a raw JS error
 *  I2 every emitted word is an integer in 0..0xFFFF
 *  I3 pass 1 and pass 2 end at the same location counter
 *  I4 each label's symbol-table address equals its line's pass-2 address
 *  I5 assembling the same source twice gives the same outcome
 *  I6 the interpreter, run up to 5,000 steps on the output, throws only typed errors
 *  I7 the disassembler throws nothing but fatalExit's error on the output
 */
function checkInvariants(src, tmpDir, { AssemblerClass = ProbeAssembler } = {}) {
  const v = [];
  const x = assemble(src, AssemblerClass);
  if (!x.ok && !isTyped(x.e)) v.push({ inv: 'I1', error: describeError(x.e) });
  if (x.ok) {
    const words = x.r.outputBuffer || [];
    const bad = words.findIndex((w) => !Number.isInteger(w) || w < 0 || w > 0xffff);
    if (bad >= 0) v.push({ inv: 'I2', index: bad, word: words[bad] });
    if (x.a._pass1End !== x.a._pass2End) v.push({ inv: 'I3', pass1: x.a._pass1End, pass2: x.a._pass2End });
    for (const entry of x.a.listing || []) {
      const m = /^([A-Za-z_$@][\w$@]*):?(?=\s|$)/.exec(entry.sourceLine || '');
      if (!m || !(m[1] in (x.a.symbolTable || {}))) continue;
      if (x.a.symbolTable[m[1]] !== entry.locCtr) {
        v.push({ inv: 'I4', label: m[1], symbol: x.a.symbolTable[m[1]], lineAddress: entry.locCtr });
      }
    }
  }
  const y = assemble(src, AssemblerClass);
  if (outcome(x) !== outcome(y)) v.push({ inv: 'I5', first: outcome(x).slice(0, 80), second: outcome(y).slice(0, 80) });
  if (x.ok && !x.a.isObjectModule) {
    try {
      new Interpreter({ write: () => {} })
        .executeBuffer(x.r.outputBytes, { maxSteps: 5000, inputBuffer: '', pauseOnInput: true });
    } catch (e) {
      if (!isTyped(e)) v.push({ inv: 'I6', error: describeError(e) });
    }
    const file = path.join(tmpDir, 'fuzz.e');
    fs.writeFileSync(file, Buffer.from(x.r.outputBytes));
    try {
      new Disassembler().disassemble(file);
    } catch (e) {
      // In Jest, fatalExit throws an Error whose message is the diagnostic.
      if (!isKnownDisassemblerCrash(e) && (e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError)) {
        v.push({ inv: 'I7', error: describeError(e) });
      }
    }
  }
  return { violations: v, assembled: x.ok };
}

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lccjs-asmfuzz-'));
}

module.exports = { caseSource, checkInvariants, makeTmpDir, rng, SEED_BASE, ProbeAssembler };
