#!/usr/bin/env node
// Issue #1712: compares out-<tool><suffix>.txt cell by cell (LCC 6.3 vs 6.5, lccjs vs each)
// and checks LCC 6.3's results for selectors 0..15 / values 0..31 against lccjs's
// SEXT_PARITY_TABLE. Writes compare<suffix>.json and prints a summary.
// Usage: node compare.js [suffix]
const fs = require('fs'); const path = require('path');
const suf = process.argv[2] || '';
const { PAIRS } = require('./pairs.json');
const read = (t) => fs.readFileSync(path.join(__dirname, `out-${t}${suf}.txt`), 'utf8').trim().split('\n').map((l) => parseInt(l.trim(), 16));
const o = { lcc63: read('lcc63'), lcc65: read('lcc65'), lccjs: read('lccjs') };
const src = fs.readFileSync(path.join(__dirname, '../../src/core/interpreter.js'), 'utf8');
const TABLE = eval(src.match(/const SEXT_PARITY_TABLE = (\[[\s\S]*?\n\]);/)[1]);
const diffs = { '63vs65': [], 'jsvs63': [], 'jsvs65': [], 'tablevs63': [] };
const h = (n) => n.toString(16).padStart(4, '0');
PAIRS.forEach(([v, s], k) => {
  const cell = { value: h(v), selector: h(s) };
  if (o.lcc63[k] !== o.lcc65[k]) diffs['63vs65'].push({ ...cell, lcc63: h(o.lcc63[k]), lcc65: h(o.lcc65[k]) });
  if (o.lccjs[k] !== o.lcc63[k]) diffs.jsvs63.push({ ...cell, lccjs: h(o.lccjs[k]), lcc63: h(o.lcc63[k]) });
  if (o.lccjs[k] !== o.lcc65[k]) diffs.jsvs65.push({ ...cell, lccjs: h(o.lccjs[k]), lcc65: h(o.lcc65[k]) });
  if (s <= 15 && v <= 31 && TABLE[s][v] !== o.lcc63[k]) diffs.tablevs63.push({ ...cell, table: h(TABLE[s][v]), lcc63: h(o.lcc63[k]) });
});
const summary = { pairs: PAIRS.length, counts: Object.fromEntries(Object.entries(diffs).map(([k, d]) => [k, d.length])) };
fs.writeFileSync(path.join(__dirname, `compare${suf}.json`), JSON.stringify({ summary, diffs }, null, 1) + '\n');
console.log(JSON.stringify(summary));
for (const [k, d] of Object.entries(diffs)) if (d.length) console.log(k, 'first:', JSON.stringify(d.slice(0, 6)));
