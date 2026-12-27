#!/usr/bin/env node
// Issue #1738 — writes scripts/error-id-known-gaps.json: every site in src/ that reports a
// user-facing error without an ID, keyed without its line number, with the ticket that
// will give it one. The guard (tests/new/error-ids.all-src.spec.js) fails on any site not
// listed here, and on any listed entry that no longer exists (so the list only shrinks).
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { scanErrorSites, isInternal, siteKey } = require(path.join(ROOT, 'scripts/error-id-scan.js'));
const CORE = ['src/core/assembler.js', 'src/core/interpreter.js', 'src/core/linker.js'];
// The gap tickets filed by the audit (2026-12-27).
function ticketFor(s) {
  if (s.file.startsWith('src/plus/')) return 1744;
  if (s.file.startsWith('src/testrunner/')) return 1745;
  if (/^src\/utils\/(picture|hexDisplay|name)\.js$/.test(s.file)) return 1746;
  if (s.file.startsWith('src/cli/') || s.file.startsWith('src/interactive/') || s.file.startsWith('src/extra/')) return 1742;
  if (CORE.includes(s.file)) {
    const cliSide = s.kind === 'cliErrorExit' || (s.kind === 'fatalExit' && s.file === 'src/core/assembler.js') || (s.kind === 'console.error' && s.file === 'src/core/linker.js');
    return cliSide ? 1742 : 1743;
  }
  throw new Error(`no gap ticket for ${s.file} (${s.kind})`);
}
const gaps = {};
for (const s of scanErrorSites(ROOT)) {
  if (s.id || isInternal(s)) continue;
  const k = siteKey(s);
  gaps[k] = gaps[k] || { count: 0, issue: ticketFor(s) };
  gaps[k].count++;
}
const sorted = Object.fromEntries(Object.keys(gaps).sort().map((k) => [k, gaps[k]]));
const out = {
  _doc: 'Known sites that report an error without an ID, each with the ticket that will give it one (issue #1738). Keys: "file | kind | message" (no line numbers). Remove an entry when its site gets an ID; never add one without a ticket.',
  gaps: sorted,
};
fs.writeFileSync(path.join(ROOT, 'scripts/error-id-known-gaps.json'), JSON.stringify(out, null, 2) + '\n');
const per = {};
for (const v of Object.values(sorted)) per[v.issue] = (per[v.issue] || 0) + v.count;
console.log(`${Object.keys(sorted).length} keys, ${Object.values(sorted).reduce((a, v) => a + v.count, 0)} sites`, per);
