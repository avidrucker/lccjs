#!/usr/bin/env node
// Issue #1627: compares results.json per readout and writes compare.json.
// Readouts: brc path, brb path, NZCV (from -r), registers r0-r4 (from -r), .e bytes, .bst body.
// Also checks each tool against itself: brc taken <=> C=1, and brb path == brc path.
const fs = require('fs');
const file = process.argv[2] || 'results.json.gz';
const raw = fs.readFileSync(file);
const { results } = JSON.parse((file.endsWith('.gz') ? require('zlib').gunzipSync(raw) : raw).toString('utf8'));
const TOOLS = ['lcc63', 'lcc65', 'lccjs', 'lccjsPlain'];
function parse(t) {
  const s = t.stdout;
  const path = (m) => (s.match(new RegExp(`${m} (TAKEN|NOT TAKEN)`, 'g')) || []);
  const brc = path('brc'), brb = path('brb');
  const nzcv = (s.match(/NZCV = ([01]{4})/) || [])[1] || null;
  const regs = {};
  for (const [, k, v] of s.matchAll(/\b(r[0-4]) = ([0-9a-f]{4})/g)) regs[k] = v;
  const ir = (s.match(/\bir = ([0-9a-f]{4})/) || [])[1] || null;
  // .bst with layout normalized (deviation 12: spacing is BY DESIGN cosmetic): runs of
  // spaces collapsed, lines trimmed. The ir value is compared separately as its own readout,
  // so it is masked here.
  const bstNorm = t.bst === null ? null : t.bst.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).join('\n').replace(/\bir = [0-9a-f]{4}/g, 'ir = ####');
  return { ir, bstNorm, exit: t.exit, brc: brc.length === 1 ? brc[0].slice(4) : `BAD(${brc.length})`, brb: brb.length === 1 ? brb[0].slice(4) : `BAD(${brb.length})`, nzcv, regs, e: t.e, bst: t.bst };
}
const pairs = [['lcc63', 'lcc65'], ['lccjs', 'lcc65'], ['lccjs', 'lcc63'], ['lccjsPlain', 'lccjs']];
const READOUTS = ['exit', 'brc', 'brb', 'nzcv', 'N', 'Z', 'C', 'V', 'r3', 'ir', 'e', 'bst', 'bstNorm'];
const counts = {}; const diffs = {}; const selfBad = [];
for (const p of pairs) for (const r of READOUTS) counts[`${p.join('vs')}.${r}`] = 0;
const byKind = {};
for (const c of results) {
  const P = Object.fromEntries(TOOLS.map((t) => [t, parse(c[t])]));
  for (const t of TOOLS) {
    const x = P[t];
    const cbit = x.nzcv ? x.nzcv[2] : '?';
    if (x.exit !== 0 || x.brc.startsWith('BAD') || x.brb.startsWith('BAD') || (x.brc === 'TAKEN') !== (cbit === '1') || x.brb !== x.brc) selfBad.push(`${c.id} ${t} exit=${x.exit} brc=${x.brc} brb=${x.brb} nzcv=${x.nzcv}`);
  }
  const get = (x, r) => (r === 'N' || r === 'Z' || r === 'C' || r === 'V' ? (x.nzcv || '????')['NZCV'.indexOf(r)] : r === 'r3' ? x.regs.r3 : x[r]);
  for (const [a, b] of pairs) for (const r of READOUTS) {
    if (get(P[a], r) !== get(P[b], r)) {
      const k = `${a}vs${b}.${r}`; counts[k]++;
      (diffs[k] = diffs[k] || []).push(`${c.id} ${c.kind} a=${c.a} b=${c.b}: ${a}=${r === 'bst' || r === 'bstNorm' || r === 'e' ? '…' : get(P[a], r)} ${b}=${r === 'bst' || r === 'bstNorm' || r === 'e' ? '…' : get(P[b], r)}`);
      if (a === 'lccjs' && b === 'lcc65') { byKind[`${c.kind}.${r}`] = (byKind[`${c.kind}.${r}`] || 0) + 1; }
    }
  }
}
const kinds = {}; for (const c of results) kinds[c.kind] = (kinds[c.kind] || 0) + 1;
const out = { file, cases: results.length, kinds, counts, lccjsVs65ByKind: byKind, selfInconsistent: selfBad, diffs };
fs.writeFileSync(file.replace(/results/, 'compare').replace(/\.gz$/, ''), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify({ cases: out.cases, kinds, nonzero: Object.fromEntries(Object.entries(counts).filter(([, v]) => v)), lccjsVs65ByKind: byKind, selfInconsistent: selfBad.length }, null, 1));
