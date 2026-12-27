#!/usr/bin/env node
// Issue #1627: writes cases.json (405 programs) from tests/helpers/carryCases.js, the same
// generator the tests use. See that file for what each program does.
const fs = require('fs');
const { carryCases } = require('../../tests/helpers/carryCases');
const cases = carryCases();
fs.writeFileSync('cases.json', JSON.stringify(cases, null, 1) + '\n');
console.log(`${cases.length} cases -> cases.json`);
