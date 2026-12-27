#!/usr/bin/env node
// Prints a results file compactly: one block per case, LCC 6.5 first; 6.3/lccjs only when they differ.
// Usage: node show.js <results.json>
const { results } = require(require('path').resolve(process.argv[2]));
const BAN = /^(Starting |lst file = |bst file = |=+ ?Output|\s*$)/;
const clip = (t) => (t.length > 300 ? `${t.slice(0, 300)} …(${t.length} chars)` : t);
const s = (x) => `exit=${x.exit} out=[${clip(x.stdout.split('\n').filter((l) => !BAN.test(l)).join(' | '))}]${x.stderr ? ' ERR=[' + x.stderr.trim().replace(/\n/g, ' | ').slice(0, 120) + ']' : ''} files=${Object.entries(x.created).map(([f, v]) => (/\.(e|o)$/.test(f) ? `${f}:${v}` : f)).join(',') || '-'}`;
for (const r of results) {
  console.log(`${r.id} ${r.claim}`);
  console.log(`   6.5 : ${s(r.lcc65)}`);
  if (s(r.lcc63) !== s(r.lcc65)) console.log(`   6.3 : ${s(r.lcc63)}`);
  if (s(r.lccjs) !== s(r.lcc65)) console.log(`   js  : ${s(r.lccjs)}`);
}
