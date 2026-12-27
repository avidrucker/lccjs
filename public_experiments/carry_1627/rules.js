#!/usr/bin/env node
// Issue #1627: tests candidate carry rules for cmp/sub against every observed cell.
// A rule "fits" a tool only if it predicts that tool's C on every cmp/sub case.
const fs = require('fs');
const file = process.argv[2] || 'results.json.gz';
const raw = fs.readFileSync(file);
const { results } = JSON.parse((file.endsWith('.gz') ? require('zlib').gunzipSync(raw) : raw).toString('utf8'));
const C = (t) => (t.stdout.match(/NZCV = ([01]{4})/) || [])[1][2] === '1';
const val = (s) => (s.startsWith('0x') ? parseInt(s, 16) : (Number(s) & 0xffff));
const RULES = {
  'borrow: a <u b (unsigned a below b)': (a, b) => a < b,
  'carry out of a + ~b + 1 (no-borrow, a >=u b)': (a, b) => a >= b,
  'carry out of a + (-b & 0xffff), no +1 (b=0 gives a+0, no carry)': (a, b) => a + ((-b) & 0xffff) > 0xffff,
};
const rows = results.filter((c) => /^(cmp|sub)/.test(c.kind));
for (const [name, f] of Object.entries(RULES)) {
  const fit = {};
  for (const t of ['lcc63', 'lcc65', 'lccjs']) fit[t] = rows.filter((c) => f(val(c.a), val(c.b)) === C(c[t])).length;
  console.log(`${String(fit.lcc63).padStart(3)} ${String(fit.lcc65).padStart(3)} ${String(fit.lccjs).padStart(3)} / ${rows.length}  ${name}`);
}
console.log('(columns: cells where the rule predicts C correctly for lcc63, lcc65, lccjs)');
