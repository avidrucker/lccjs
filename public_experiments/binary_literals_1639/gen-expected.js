#!/usr/bin/env node
// Builds expected-lcc65.json (the test oracle for tests/new/assembler.binary-literals.spec.js)
// from the committed LCC run results. Each expected case is LCC 6.5's result: the code
// words after the 'C' header byte (success) or the error message and line (failure).
// Header entries (S/A/...) are not compared: the A-entry quirk is tracked separately (README).
const fs = require('fs');
const path = require('path');
const files = ['results-2026-12-26.json', 'results-E-2026-12-26.json', 'results-F-2026-12-26.json'];
const all = files.flatMap((f) => require(path.join(__dirname, f)).results);

// Cases whose LCC-vs-lccjs difference is not about binary parsing.
const excluded = {
  A25: 'the program itself is invalid (.org backward)',
  A26: 'ld numeric operand: LCC uses it as the raw offset, lccjs as an address; the same for decimal (E01)',
  A27: 'br numeric target: message differs for decimal too',
  A28: 'bl numeric target: message differs for decimal too',
  A29: 'lea numeric operand: as A26 (E03)',
  C03: 'decimal control', C04: 'hex control', C06: 'hex control', C11: 'hex control',
  C14: 'hex control', C16: 'hex control',
  C17: 'hex .word range (issue 1638)',
  C18: '.zero with count 0: LCC 6.3 and 6.5 differ; not binary-specific',
  E01: 'decimal control', E02: 'hex control', E03: 'decimal control', E04: 'decimal control',
  E05: 'decimal control', E06: 'decimal control', E07: 'hex control',
  E15: 'decimal .word range (issue 1638)', E16: 'hex .word range (issue 1638)',
  E18: 'empty 0b in ld: LCC says "Bad label" (empty-0b concern, see README)',
  F01: 'decimal control', F02: 'hex control', F16: 'decimal control',
};

function codeWords(eHex) {
  const b = Buffer.from(eHex, 'hex');
  let i = 1;
  while (b[i] !== 0x43) i += 3; // header entries are 1 type byte + 2 address bytes
  return b.slice(i + 1).toString('hex');
}

const cases = [];
for (const r of all) {
  if (excluded[r.id]) continue;
  const o = r.lcc65;
  const e = { id: r.id, question: r.question, src: r.src };
  if (o.status === 0) {
    e.code = codeWords(o.eHex);
    if (r.kind === 'run') e.output = o.output;
  } else {
    e.error = o.message;
    e.line = o.line;
  }
  if (!r.lcc63EqualsLcc65) e.lcc63 = r.lcc63.status === 0 ? 'same result' : `error: ${r.lcc63.message}`;
  cases.push(e);
}
const out = { source: `gen-expected.js from ${files.join(', ')} (LCC 6.5 = /opt/cuh/lcc)`, excluded, cases };
fs.writeFileSync(path.join(__dirname, 'expected-lcc65.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`${cases.length} expected cases (${cases.filter((c) => c.error).length} errors), ${Object.keys(excluded).length} excluded`);
