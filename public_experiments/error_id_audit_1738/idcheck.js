#!/usr/bin/env node
// Issue #1738 — ID-level checks: one ID used for different messages; IDs documented in
// docs/error-ids.md or the registry that no site in src/ uses; IDs used in src/ but not
// documented. Writes idcheck.json.
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const { normalize, ASM_ERROR_IDS } = require(path.join(ROOT, 'src/utils/errorIds'));
const { sites } = require('./scan.json');
const doc = fs.readFileSync(path.join(ROOT, 'docs/error-ids.md'), 'utf8');
const documented = new Set(doc.match(/\b(asm|int|lnk)-\d{3}\b/g));
const registry = new Set(Object.values(ASM_ERROR_IDS).map((v) => v.id));
const used = {};
for (const s of sites) if (s.id && /^(asm|int|lnk)-\d{3}$/.test(s.id)) (used[s.id] = used[s.id] || new Set()).add(s.message == null ? '(built at run time)' : normalize(s.message));
// The assembler also resolves IDs by message: every registry key counts as used if some site's message maps to it.
const usedIds = new Set(Object.keys(used));
const multi = Object.entries(used).filter(([, m]) => m.size > 1).map(([id, m]) => ({ id, messages: [...m] }));
const out = {
  documented: documented.size, registry: registry.size, usedInSrc: usedIds.size,
  idsWithSeveralMessages: multi,
  documentedButNotUsed: [...documented].filter((id) => !usedIds.has(id)).sort(),
  usedButNotDocumented: [...usedIds].filter((id) => !documented.has(id)).sort(),
  registryNotDocumented: [...registry].filter((id) => !documented.has(id)).sort(),
};
fs.writeFileSync(path.join(__dirname, 'idcheck.json'), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out, null, 1));
