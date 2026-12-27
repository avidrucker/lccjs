#!/usr/bin/env node
// Issue #1738 — static inventory: runs the shared scanner (scripts/error-id-scan.js) over
// src/ and writes scan.json. Usage: node scan.js [repoRoot]
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(process.argv[2] || path.join(__dirname, '..', '..'));
const { scanErrorSites } = require(path.join(ROOT, 'scripts/error-id-scan.js'));
const sites = scanErrorSites(ROOT);
fs.writeFileSync(path.join(__dirname, 'scan.json'), JSON.stringify({ root: ROOT, sites }, null, 1) + '\n');
const by = {};
for (const s of sites) { by[s.kind] = by[s.kind] || { total: 0, withId: 0 }; by[s.kind].total++; if (s.id) by[s.kind].withId++; }
console.log(`${sites.length} sites`);
for (const [k, v] of Object.entries(by).sort((a, b) => b[1].total - a[1].total)) console.log(`${String(v.total).padStart(4)} ${String(v.withId).padStart(4)} with id   ${k}`);
