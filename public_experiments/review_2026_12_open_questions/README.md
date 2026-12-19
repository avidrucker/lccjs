# Open questions from the December 2026 code review

_Audience: contributors · Tier: reference_

113 small programs (104 single-file, 9 two-module), each asking the oracle (cuh63 6.3 `lcc`) one question that
the December 2026 review of LCC.js could not settle from our own docs.

Prior oracle results already settle a few cases. Group E (shift counts) was
verified in #512, and D09 (leading zeros) in H-019 of
`docs/research/adversarial_hypotheses.md`. Those cases stay as regression
checks. Several other cases test hypotheses H-007, H-008, H-010 and H-011 from
that file, which were triaged in #404 but never probed. Each case's `spec`
field says which applies.

Until the oracle answers, treat every "expected" behavior here as
**unverified**. The review's fixes are split the same way: only cases whose
expected value is written in `docs/lcc-isa.md` were fixed before the oracle run.

## Files

| File | What it is |
|---|---|
| `cases.js` | The cases: id, group, the question, what our docs say (`spec`), the program |
| `probe.js` | Runs each case through the oracle and through `src/cli/lcc.js` and compares them |
| `baseline-lccjs-167b063.json` | LCC.js behavior at commit `167b063`, before any review fix |

## How to run

```bash
# oracle vs LCC.js (LCC_ORACLE may also come from ../../.env)
LCC_ORACLE=/abs/path/to/cuh63/lcc node public_experiments/review_2026_12_open_questions/probe.js

# a subset
node public_experiments/review_2026_12_open_questions/probe.js --only A01,B09,G01

# LCC.js only (no oracle needed) — refreshes a baseline
node public_experiments/review_2026_12_open_questions/probe.js --lccjs-only --out baseline.json
```

Both tools run the same way: `lcc t.a` in a fresh temp dir holding `name.nnn`,
stdin closed, 5 s timeout, output capped at 1 MB. Each line of output is
`SAME` or `DIFF` plus what differs:

| Tag | Meaning |
|---|---|
| `ASSEMBLES` | one tool wrote a `.e`, the other did not |
| `BYTES` | both wrote a `.e`, the bytes differ |
| `EXIT` | exit codes differ |
| `ERR-LINE` | the line number in "Error on line N" differs |
| `MESSAGE` | the diagnostic text differs |
| `OUTPUT` | program output differs (`kind: 'run'` cases only) |

Full per-case detail goes to `results.json`.

## Groups

| Group | Question | Cases |
|---|---|---|
| A | Omitted operands: default, error, or dropped word? (`cmp r0`, `ldr r0, fp`, shift counts, every mnemonic with too few operands) | A01–A37 |
| B | Is every register field 3 bits? (`cmp r0, r4..r7` encodes `sr2` with `& 0x3` today) | B01–B09 |
| C | Extra operands and trailing tokens (`xor r0, r1, 1`, `.word x +3`) | C01–C16 |
| D | Number parsing (`3abc`, `0x1Gz`, `1.9`, `2e1`, overflow, odd prefixes) | D01–D19 |
| E | Shift/rotate counts outside 4 bits. **Already oracle-verified** as 4-bit truncation (#512, commit `353c280`); these cases are regression checks, not open questions | E01–E07 |
| F | Line number reported for an undefined `.start` label | F01–F03 |
| G | PC wrap from `0xFFFF` to `0` at run time | G01–G02 |
| H | Flag semantics the docs leave open: carry after `sub`/`cmp` (borrow or not), overflow when the subtracted value is `0x8000`, shift carry with count 0, `push sp`/`pop sp`. Found by checking the interpreter against an independent model of `docs/lcc-isa.md` | H01–H11 |
| L | Linking (two modules: `m1.a` refers to `.extern` labels defined in `m2.a`; the runner assembles both, links `m1.o m2.o` into `link.e`, runs it). Does the oracle accept `ld x+1`, `st x`, `lea x` and `br x` against an extern, and what does it do when the linked offset is out of range (#1603)? Found by the linker fuzzer | L01–L09 |

Run-time cases print a letter or number that tells the possible behaviors apart:

- B09 prints `N` when `r4` is read and `E` when `r4` is read as `r0`.
- A37 prints `9` when later addresses still match pass-1 label values.
- G01 prints `7` only if execution wraps to address 0.
- G02 is G01 without the wrap. It must print `7` on both tools, or the run-time harness is broken.
- H01–H09 print four digits: N, Z, C, and L (`brlt` taken). Overflow is V = N xor L. H06–H08 are controls whose flags both conventions agree on. H10 prints `sp` after `pop sp`; H11 prints the word `push sp` stored, then the new `sp`.

## Harness check (2026-12-18)

The runner was checked without the oracle by pointing `LCC_ORACLE` at stand-in scripts:

- **Control:** with LCC.js itself as the "oracle", all 93 cases report `SAME`.
- **Prove:** with an LCC.js tree carrying the review's spec-backed fixes as the
  "oracle", exactly the 12 cases those fixes change report `DIFF`: A01, A03,
  A04, A34, A37, B01–B05, B09 and G01. Nothing else differs.

## After the oracle run

For each `DIFF`, either:

- fix LCC.js and add a test whose expected value is the oracle's output, or
- add a row to `docs/parity_deviations.md` if we keep the difference on purpose.

`SAME` cases that pin down a behavior our docs don't mention (most of groups
C and D) should become goldens, so the behavior can't drift later.
