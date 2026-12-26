#!/usr/bin/env node
// Compare the ORACLE side of two probe.js result files, probe by probe.
//   node compare-oracle-runs.js older.json newer.json
// Used for issue #1617 (LCC 6.3 -> 6.5). Fields compared: status, eHex, line,
// message, output, step. Outputs longer than 400 characters are compared as
// (first 400 characters, total length), because the committed result files
// store long outputs trimmed that way ("…[trimmed: N chars total]").
const fs = require('fs');

const [fa, fb] = process.argv.slice(2);
if (!fa || !fb) { console.error('usage: compare-oracle-runs.js older.json newer.json'); process.exit(2); }
const load = (f) => JSON.parse(fs.readFileSync(f, 'utf8')).results;

function outputKey(s) {
  if (s == null) return s;
  const m = /…\[trimmed: (\d+) chars total\]$/.exec(s);
  const total = m ? Number(m[1]) : s.length;
  return `${s.slice(0, 400)}|len=${total}`;
}
const FIELDS = ['status', 'eHex', 'line', 'message', 'output', 'step'];
const key = (o, k) => JSON.stringify(k === 'output' ? outputKey(o[k]) : o[k]);

const a = load(fa);
const b = new Map(load(fb).map((x) => [x.id, x]));
const differ = [];
let same = 0;
for (const x of a) {
  const y = b.get(x.id);
  if (!y) { differ.push({ id: x.id, fields: ['missing in second file'] }); continue; }
  const fields = FIELDS.filter((k) => key(x.oracle, k) !== key(y.oracle, k));
  if (fields.length) differ.push({ id: x.id, question: x.question, fields, a: x.oracle, b: y.oracle });
  else same++;
}
const short = (o) => `status=${o.status} e=${o.eHex || 'none'}${o.line != null ? ` line=${o.line}` : ''} `
  + `message=${JSON.stringify(o.message || '')} output=${JSON.stringify(outputKey(o.output || '').slice(0, 80))}`;
console.log(`${same} same, ${differ.length} differ`);
for (const d of differ) {
  console.log(`${d.id} [${d.fields.join(', ')}] ${d.question || ''}`);
  if (d.a) { console.log(`  ${fa}: ${short(d.a)}`); console.log(`  ${fb}: ${short(d.b)}`); }
}
