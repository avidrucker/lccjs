// tests/helpers/carryCases.js — the carry-flag matrix for issue #1627 (finding F04).
//
// One program per case. Each program loads a and b, then runs the operation three times:
// before `brc`, before `brb`, and last before `halt`, so the `-r` register display shows
// the operation's own flags. It prints "brc TAKEN|NOT TAKEN" and "brb TAKEN|NOT TAKEN".
//
// Shared by tests/new/interpreter.carry.oracle.e2e.spec.js and
// public_experiments/carry_1627/gen.js, so both run the same programs.

const VALUES = [0x0000, 0x0001, 0x0002, 0x0005, 0x7fff, 0x8000, 0x8001, 0xfffe, 0xffff];
const IMMEDIATES = [-16, -1, 0, 1, 2, 15];

const hex4 = (x) => `0x${x.toString(16).padStart(4, '0')}`;

function program(a, b, op) {
  return [
    '   ld r1, a', '   ld r2, b',
    `   ${op}`, '   brc t1', '   lea r0, n1', '   sout r0', '   br d1', 't1: lea r0, y1', '   sout r0', 'd1: nl',
    `   ${op}`, '   brb t2', '   lea r0, n2', '   sout r0', '   br d2', 't2: lea r0, y2', '   sout r0', 'd2: nl',
    `   ${op}`, '   halt',
    `a: .word ${a}`, `b: .word ${b}`,
    'y1: .string "brc TAKEN"', 'n1: .string "brc NOT TAKEN"',
    'y2: .string "brb TAKEN"', 'n2: .string "brb NOT TAKEN"', '',
  ].join('\n');
}

// 405 cases: cmp, sub and add, each in register form (9 x 9 values) and immediate form
// (9 values x 6 immediates). IDs are stable: R/I = cmp, S/T = sub, A/B = add.
function carryCases() {
  const cases = [];
  let n = 0;
  const add = (prefix, kind, a, b, op) => {
    const id = `${prefix}${String(++n).padStart(3, '0')}`;
    cases.push({ id, kind, a, b, op, src: program(a, b, op) });
  };
  for (const a of VALUES) for (const b of VALUES) add('R', 'cmp-reg', hex4(a), hex4(b), 'cmp r1, r2');
  for (const a of VALUES) for (const i of IMMEDIATES) add('I', 'cmp-imm', hex4(a), String(i), `cmp r1, ${i}`);
  for (const a of VALUES) for (const b of VALUES) add('S', 'sub-reg', hex4(a), hex4(b), 'sub r3, r1, r2');
  for (const a of VALUES) for (const i of IMMEDIATES) add('T', 'sub-imm', hex4(a), String(i), `sub r3, r1, ${i}`);
  for (const a of VALUES) for (const b of VALUES) add('A', 'add-reg', hex4(a), hex4(b), 'add r3, r1, r2');
  for (const a of VALUES) for (const i of IMMEDIATES) add('B', 'add-imm', hex4(a), String(i), `add r3, r1, ${i}`);
  return cases;
}

// The operands as 16-bit unsigned numbers (an immediate is sign-extended to 16 bits).
const operandValue = (s) => (s.startsWith('0x') ? parseInt(s, 16) : (Number(s) & 0xffff));
const toSigned = (x) => (x >= 0x8000 ? x - 0x10000 : x);
const outOfRange = (x) => x > 32767 || x < -32768;
const isSubtract = (c) => /^(cmp|sub)/.test(c.kind);

// Readouts from a run's stdout (with -r): the two printed paths, NZCV, r0-r4, ir.
function readouts(stdout) {
  const path = (m) => {
    const hits = stdout.match(new RegExp(`${m} (TAKEN|NOT TAKEN)`, 'g')) || [];
    return hits.length === 1 ? hits[0].slice(4) : `BAD(${hits.length})`;
  };
  const nzcv = (stdout.match(/NZCV = ([01]{4})/) || [])[1] || null;
  const regs = {};
  for (const [, k, v] of stdout.matchAll(/\b(r[0-4]) = ([0-9a-f]{4})/g)) regs[k] = v;
  const ir = (stdout.match(/\bir = ([0-9a-f]{4})/) || [])[1] || null;
  const bit = (i) => (nzcv ? nzcv[i] : null);
  return { brc: path('brc'), brb: path('brb'), nzcv, N: bit(0), Z: bit(1), C: bit(2), V: bit(3), regs, ir };
}

// Rules, each checked against every observed cell (public_experiments/carry_1627/rules.js).
const RULES = {
  // LCC 6.3 / 6.5, cmp and sub: C = 1 when a is below b as unsigned numbers (a borrow).
  // This is what LCC's documentation says brc/brb mean: "branch on below".
  lccSubCarry: (a, b) => a < b,
  // lccjs today, cmp and sub: C = carry out of a + (-b), i.e. a + ((-b) & 0xffff) > 0xffff
  // (setCV is given the sum of a and -b).
  lccjsSubCarry: (a, b) => a + ((-b) & 0xffff) > 0xffff,
  // All tools, add: C = carry out of a + b.
  addCarry: (a, b) => a + b > 0xffff,
  // LCC, cmp and sub: V = signed overflow of a - b.
  lccSubOverflow: (a, b) => outOfRange(toSigned(a) - toSigned(b)),
  // lccjs today, cmp and sub: V = signed overflow of a + (-b) with -b cut to 16 bits, so
  // b = 0x8000 negates to itself (finding F05, issue #1629).
  lccjsSubOverflow: (a, b) => outOfRange(toSigned(a) + toSigned((-b) & 0xffff)),
  // All tools, add: V = signed overflow of a + b.
  addOverflow: (a, b) => outOfRange(toSigned(a) + toSigned(b)),
};

// Whitespace-normalized .bst body (deviation 12: .bst spacing is BY DESIGN cosmetic),
// with the `ir = ` value masked: ir after halt is its own concern, issue #1718.
const normalizeBst = (bst) => bst.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).join('\n')
  .replace(/\bir = [0-9a-f]{4}/g, 'ir = ####');

module.exports = { carryCases, operandValue, readouts, RULES, isSubtract, normalizeBst, toSigned };
