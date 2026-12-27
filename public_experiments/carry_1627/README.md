# Carry flag after `cmp` and `sub`: LCC 6.3 vs LCC 6.5 vs lccjs (issue #1627, finding F04)

_Audience: contributors · Tier: reference_

Run 2026-12-27 on LCC 6.3 (`/opt/cuh63/lcc`), LCC 6.5 (`/opt/cuh/lcc`), and lccjs `main` `551f706` with both interpreter cores (default and `--plain-core`). A second fresh run (`results-repro.json.gz`) matched the first in all 6,480 recorded cells: exit code, stdout, `.e` bytes and `.bst` for 405 cases × 4 tools.

## Answer

**Where:** after `cmp` and `sub` (register and immediate forms), lccjs sets C the other way from LCC. This affects 234 of the 270 `cmp`/`sub` cases. So `brc`/`brb` take the other path, and the NZCV in `-r` and the `.bst` differ.

**Why, with the rule that fits every cell (`rules.js`):**

| tool | C after `cmp`/`sub` | fits |
|---|---|---|
| LCC 6.3, LCC 6.5 | **1 when a is below b as unsigned numbers** (a borrow) | 270 / 270 |
| lccjs (both cores) | the carry out of `a + (−b)`, i.e. `a + ((−b) & 0xffff) > 0xffff` | 270 / 270 |

- LCC's own documentation describes LCC's rule. `LCCInstructionSetSummary.pdf` says `brc`/`brb` mean "branch on carry or branch on below (less than in unsigned comparison)". `lcc.txt` says "brb is equivalent to brc (branch on below, branch on carry)".
- lccjs gives `setCV` the sum `a + (−b)` (`executeCMP`/`executeSUB` in `src/core/interpreter.js`, and the cmp/sub case in `src/core/fastcore.js`). `setCV` returns that addition's carry out, which is "no borrow" in every case except `b = 0`. That's why 36 cases agree.

**Everything else agrees:**
- `.e` bytes: all 405 cases, all tools.
- N and Z after `cmp`/`sub`; registers r1–r4; exit codes.
- `add` (the control, 135 cases): C = carry out of `a + b`, V = signed overflow, on every tool.
- LCC 6.3 == LCC 6.5 on every readout; lccjs default core == `--plain-core` on every readout.

**V (finding F05, issue #1629):** lccjs also differs in V in 18 cases, exactly those with `b = 0x8000`. LCC gives the true signed overflow of `a − b`. lccjs negates `b` first, and `−0x8000` doesn't fit in 16 bits.

## `.bst`

- Raw `.bst` files differ in all 405 cases. That's layout only: column widths, trailing spaces and footer alignment, already ruled cosmetic as deviation 12.
- With spacing normalized, the `.bst` matches in all 171 cases where C agrees.
- In the 234 where C differs, only the lines that C decides differ: the printed path, the NZCV line, `r0` (it holds the address of the string printed last) and the instruction count.

**Found on the way:** after `halt`, `-r` shows `ir` = the next word in memory in LCC, but `f000` (the `halt`) in lccjs. That's in all 405 cases; issue #1718.

## Lettered demos (`demos.js`, `demos-results.json.gz`)

All 26 `demos/demoA.a` … `demoZ.a` were run with `-r` and the same stdin on all four tools.
- **The carry shows up in two:**
  - demoH: the last `sub r3, r3, 8` is 5 − 8; LCC C=1, lccjs C=0.
  - demoU: the last `cmp r1, -1` has equal operands; LCC C=0, lccjs C=1.
  - In both, the printed output is identical.
- **Every other difference is a known item:**
  - demoF, demoH, demoL and demoR fail on LCC 6.3 only, because it rejects negative `mov` immediates (`docs/cuh63-mov-immediate-bug-report.md`).
  - demoJ: lccjs stops at "Possible infinite loop", while LCC prints a trace and runs on (deviation 19).
  - demoN: LCC dies by SIGFPE; lccjs prints "Floating point exception" (`docs/pitfalls.md`, `int-001`).
  - demoG: `.bst` line break after `ain`'s echo (new, issue #1719).
- demoE's "EPIPE" on LCC 6.5 is the harness: LCC 6.5 exits without reading all of stdin. Its output matches.

## Files

| file | what |
|---|---|
| `gen.js` → `cases.json` | the 405 programs, from `tests/helpers/carryCases.js` (shared with the tests) |
| `run.js` → `results.json.gz`, `results-repro.json.gz` | runs every case with `-r` on the 4 tools (gzipped JSON; ~6 MB each unzipped) |
| `compare.js` → `compare.json`, `compare-repro.json` | per-readout differences, with self-consistency checks (brc taken ⇔ C=1, brb = brc) |
| `rules.js` | fits candidate carry rules against every cell |
| `demos.js` → `demos-results.json.gz` | the 26 lettered demos (long stdout and `.bst` kept as head + tail, with full length and sha256) |

```bash
node gen.js
LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node run.js && node compare.js && node rules.js
# second run, for reproduction:
LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node run.js --out results-repro.json.gz && node compare.js results-repro.json.gz
LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node demos.js
```

## Tests

| file | tests | what |
|---|---|---|
| `tests/new/interpreter.carry.oracle.e2e.spec.js` | 51 | the 405-case matrix in-process on both cores, plus 10 cases through the real CLI for `.e` and `.bst` |
| `tests/new/demos.flags.oracle.e2e.spec.js` | 113 | the 26 demos with `-r` through the CLI on both cores |

- **Goldens:** `tests/goldens/carry/lcc-6.3/`, `lcc-6.5/` and `demos/`. They're refreshed only under `GOLDEN_AUTO_UPDATE=1` with `LCC_ORACLE_63`/`LCC_ORACLE_65`, and a refresh refuses a binary whose banner names a different version.
- **Proof tests:** `test.failing`, red until issue #1627 is fixed. There are 6 in the matrix spec (2 per-case matrix, 4 `.bst`) and 6 in the demos spec.

**Planted bugs, all caught:**

| plant | tests failed |
|---|---|
| flip C in `setCV` | 16 matrix, many demo |
| flip C in the fast core only | 8 |
| one corrupted LCC 6.5 golden cell | 4 |
| wrong binary for a version | refresh refused, goldens unchanged |

**Planted fix** (C = a below b after `cmp`/`sub`): every #1627 proof test flipped, and only the carry demos (H, U) changed.
