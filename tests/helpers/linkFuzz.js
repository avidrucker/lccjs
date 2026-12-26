// Seeded linker fuzzing (used by tests/new/linker.fuzz.spec.js).
//
// equiv:     random multi-module programs (.globl/.extern; bl/call/jsr, ld,
//            ld x+1, st, lea, .word x, with .zero padding up to 1100 words).
//            Linked modules must equal the same lines assembled as one file
//            (same order => same layout): code words and entry point, or both
//            must fail.
// malformed: byte-level mutations of valid .o files. The linker may only
//            throw LinkerError, and any output words must be 16-bit.
//
// Every case is reproducible from its index (seed 0x11c0000+i for equiv,
// 0x0bad0000+i for malformed).
const A = require('../../src/core/assembler');
const L = require('../../src/core/linker');
const errors = require('../../src/utils/errors');

function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pick = (r, a) => a[Math.floor(r() * a.length)];
const int = (r, lo, hi) => lo + Math.floor(r() * (hi - lo + 1));

// Parse an executable/object buffer: entries before 'C', then code words.
function parseImage(buf) {
  let i = 1; const entries = [];
  while (i < buf.length) {
    const t = String.fromCharCode(buf[i++]);
    if (t === 'C') break;
    const addr = buf.readUInt16LE(i); i += 2;
    let label = null;
    if ('GEeV'.includes(t)) { label = ''; while (buf[i] !== 0) label += String.fromCharCode(buf[i++]); i++; }
    entries.push({ t, addr, label });
  }
  const words = []; for (; i + 1 < buf.length; i += 2) words.push(buf.readUInt16LE(i));
  return { entries, words };
}

// ── equivalence programs ─────────────────────────────────────────────────────
function genProgram(r) {
  const nMods = int(r, 2, 4);
  const mods = Array.from({ length: nMods }, () => ({ globals: [], externs: new Set(), lines: [] }));
  const funcs = []; const datas = [];
  // Globals in modules 1..n-1 (and sometimes in main too).
  for (let m = 1; m < nMods; m++) {
    const mod = mods[m];
    if (r() < 0.4) mod.lines.push(`   .zero ${pick(r, [1, 5, 40, 300, 1100])}`);
    const k = int(r, 1, 3);
    for (let j = 0; j < k; j++) {
      if (r() < 0.5) {
        const name = `f${m}_${j}`; funcs.push({ name, mod: m });
        mod.globals.push(name);
        mod.lines.push(`${name}: add r0, r0, ${int(r, -16, 15)}`, '   ret');
      } else {
        const name = `d${m}_${j}`; datas.push({ name, mod: m });
        mod.globals.push(name);
        mod.lines.push(`${name}: .word ${int(r, -500, 500)}`, `   .word ${int(r, 0, 9)}`);
      }
      if (r() < 0.25) mod.lines.push(`   .zero ${pick(r, [1, 3, 260, 1100])}`);
    }
  }
  // Main module: references to the globals in every supported form.
  const main = mods[0];
  main.lines.push('   .start main', 'main: mov r0, 0');
  const ptrs = [];
  const nRefs = int(r, 2, 8);
  for (let i = 0; i < nRefs; i++) {
    const f = funcs.length && r() < 0.4 ? pick(r, funcs) : null;
    const d = datas.length ? pick(r, datas) : null;
    if (f) { main.externs.add(f.name); main.lines.push(`   ${pick(r, ['bl', 'call', 'jsr'])} ${f.name}`, '   dout r0', '   nl'); continue; }
    if (!d) continue;
    main.externs.add(d.name);
    const form = pick(r, ['ld', 'ld+1', 'st', 'lea', 'word']);
    if (form === 'ld') main.lines.push(`   ld r1, ${d.name}`, '   dout r1', '   nl');
    else if (form === 'ld+1') main.lines.push(`   ld r1, ${d.name}+1`, '   dout r1', '   nl');
    else if (form === 'st') main.lines.push(`   mov r1, ${int(r, -200, 200)}`, `   st r1, ${d.name}`, `   ld r2, ${d.name}`, '   dout r2', '   nl');
    else if (form === 'lea') main.lines.push(`   lea r1, ${d.name}`, '   ldr r2, r1, 0', '   dout r2', '   nl');
    else { const p = `p${ptrs.length}`; ptrs.push(`${p}: .word ${d.name}`); main.lines.push(`   ld r1, ${p}`, '   ldr r2, r1, 0', '   dout r2', '   nl'); }
  }
  main.lines.push('   halt', ...ptrs);
  if (r() < 0.3) main.lines.push(`   .zero ${pick(r, [2, 200, 1100])}`);

  const moduleSrc = mods.map((m) => [
    ...m.globals.map((g) => `   .globl ${g}`),
    ...[...m.externs].map((e) => `   .extern ${e}`),
    ...m.lines,
  ].join('\n') + '\n');
  const single = mods.map((m) => m.lines.join('\n')).join('\n') + '\n';
  return { moduleSrc, single };
}

function assemble(src, name) {
  const a = new A();
  try { return { ok: true, r: a.assembleSource(src, { inputFileName: name, outputFileName: name.replace(/\.a$/, '.e') }), a }; }
  catch (e) { return { ok: false, e, a }; }
}
const typedAsm = (e) => e instanceof errors.LccError || (e && e.isExit);
const typedLink = (e) => e instanceof errors.LinkerError || (e && e.isExit);

function checkEquiv(i, { LinkerClass = L } = {}) {
  const r = rng(0x11c0000 + i);
  const { moduleSrc, single } = genProgram(r);
  const v = [];
  const mono = assemble(single, 'single.a');
  if (!mono.ok && !typedAsm(mono.e)) v.push({ inv: 'E-asm-crash', err: `${mono.e.constructor.name}: ${mono.e.message}` });
  const objs = moduleSrc.map((s, k) => assemble(s, `m${k}.a`));
  const objFail = objs.find((o) => !o.ok);
  if (objFail && !typedAsm(objFail.e)) v.push({ inv: 'E-obj-crash', err: `${objFail.e.constructor.name}: ${objFail.e.message}` });
  let linked = null;
  if (!objFail) {
    try { linked = new LinkerClass().linkObjectModules(objs.map((o) => Buffer.from(o.r.outputBytes))); }
    catch (e) { if (!typedLink(e)) v.push({ inv: 'E-link-crash', err: `${e.constructor.name}: ${e.message}` }); linked = { error: e.message }; }
  }
  const monoOk = mono.ok; const linkOk = !!(linked && linked.outputBytes);
  if (monoOk && linkOk) {
    const a = parseImage(Buffer.from(mono.r.outputBytes)); const b = parseImage(Buffer.from(linked.outputBytes));
    const sa = (a.entries.find((x) => x.t === 'S') || {}).addr; const sb = (b.entries.find((x) => x.t === 'S') || {}).addr;
    if (sa !== sb) v.push({ inv: 'E-start', single: sa, linked: sb });
    if (a.words.length !== b.words.length) v.push({ inv: 'E-length', single: a.words.length, linked: b.words.length });
    else {
      const k = a.words.findIndex((w, j) => w !== b.words[j]);
      if (k >= 0) {
        v.push({ inv: 'E-words', at: k, single: a.words[k].toString(16), linked: b.words[k].toString(16), differing: a.words.filter((w, j) => w !== b.words[j]).length });
      }
    }
  } else if (monoOk !== linkOk) {
    v.push({ inv: 'E-outcome', single: monoOk ? 'ok' : mono.e.message.split('\n').pop(), linked: linkOk ? 'ok' : (objFail ? 'obj: ' + objFail.e.message : linked && linked.error) });
  }
  return { v, src: { modules: moduleSrc, single } };
}

// ── malformed object files ───────────────────────────────────────────────────
function checkMalformed(i, { LinkerClass = L } = {}) {
  const r = rng(0x0bad0000 + i);
  const { moduleSrc } = genProgram(r);
  const objs = moduleSrc.map((s, k) => assemble(s, `m${k}.a`));
  if (objs.some((o) => !o.ok)) return { v: [] };
  const bufs = objs.map((o) => Buffer.from(o.r.outputBytes));
  const k = int(r, 0, bufs.length - 1);
  let b = Buffer.from(bufs[k]);
  const muts = int(r, 1, 3);
  for (let m = 0; m < muts; m++) {
    const kind = r();
    const pos = int(r, 0, Math.max(0, b.length - 1));
    if (kind < 0.35) b[pos] = int(r, 0, 255);
    else if (kind < 0.5) b = b.subarray(0, pos);
    else if (kind < 0.65) b = Buffer.concat([b.subarray(0, pos), Buffer.from([pick(r, [0x41, 0x43, 0x45, 0x47, 0x53, 0x56, 0x65, 0, 0xff])]), b.subarray(pos)]);
    else if (kind < 0.8) b = Buffer.concat([b, b.subarray(pos, pos + int(r, 1, 6))]);
    else { // corrupt an address field after a header letter
      const j = b.indexOf(pick(r, [0x41, 0x45, 0x47, 0x53, 0x56, 0x65]), 1);
      if (j > 0 && j + 2 < b.length) b.writeUInt16LE(pick(r, [0xffff, 0x8000, 0x7fff, b.length, 1000]), j + 1);
    }
  }
  bufs[k] = b;
  const v = [];
  try {
    const res = new LinkerClass().linkObjectModules(bufs);
    const img = parseImage(Buffer.from(res.outputBytes));
    const bad = img.words.findIndex((w) => !Number.isInteger(w) || w < 0 || w > 0xffff);
    if (bad >= 0) v.push({ inv: 'M-word', at: bad });
  } catch (e) {
    if (!typedLink(e)) v.push({ inv: 'M-crash', err: `${e.constructor.name}: ${e.message}`, stack: (e.stack || '').split('\n').slice(1, 3).join(' | ') });
  }
  return { v, src: { mutated: k, hex: b.toString('hex').slice(0, 200) } };
}


// #1603: the linker wraps an out-of-range external pc-relative reference
// silently, while the single-file assembler rejects it. Tolerated until the
// oracle's behavior is known.
function isKnown1603(v) {
  return v.inv === 'E-outcome' && v.linked === 'ok' && /^pcoffset(9|11) out of range/.test(String(v.single));
}

module.exports = { rng, genProgram, parseImage, assemble, checkEquiv, checkMalformed, isKnown1603 };
