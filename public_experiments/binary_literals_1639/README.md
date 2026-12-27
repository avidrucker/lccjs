# Binary literals in LCC 6.3 and LCC 6.5 (issue #1639, finding F12)

_Audience: contributors · Tier: reference_

LCC 6.3 and 6.5 accept `0b` binary literals. Both manuals document the prefix and the zero-extension to 16 bits (`lcc.txt`, "Constants in assembly language programs"); an earlier version of this README wrongly said they don't (#1704). These probes map the details the manuals leave out, so that lccjs can match.

## Files

| File | What it is |
|---|---|
| `cases.js` | 122 small programs in seven groups: A (every place a number is accepted), B (spelling), C (range per field), D (errors), E (decimal/hex controls and long bit strings), F (relocation entries and the 16-digit limit), R (program output) |
| `probe.js` | Runs each case through LCC 6.3, LCC 6.5 and lccjs the same way (`lcc t.a` in a fresh temp dir with a `name.nnn`) and records exit code, `.e` bytes, files written, the first error's line and message, and program output |
| `results-2026-12-26.json` | Groups A–D and R, run 2026-12-26 on lccjs `9b9adfe` (before the fix) |
| `results-E-2026-12-26.json`, `results-F-2026-12-26.json` | Groups E and F, same day and commit |
| `gen-expected.js` | Builds `expected-lcc65.json` from the results: LCC 6.5's code words, or its error message and line, per case |
| `expected-lcc65.json` | The expected values `tests/new/assembler.binary-literals.spec.js` checks lccjs against |

## How to run

```bash
LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node public_experiments/binary_literals_1639/probe.js --out results.json
node public_experiments/binary_literals_1639/probe.js --lccjs-only           # no LCC binaries needed
node public_experiments/binary_literals_1639/gen-expected.js                 # rebuild expected-lcc65.json
```

## What LCC does (6.3 == 6.5 on every binary-parsing case)

- **Where:** everywhere a number is accepted.
  - `.word`/`.fill`; `.zero`/`.blkw`/`.space` counts; `.org`;
  - `mov`/`mvi` (imm9), `add`/`sub`/`and`/`cmp` (imm5), `ldr`/`str`/`jmp`/`ret` (offset6);
  - shift counts; label offsets (`x+0b1`, `x-0b1`), location-counter offsets (`*+0b10`);
  - numeric operands of `ld`/`lea`.
- **Spelling:**
  - `0b` and `0B` both work.
  - A leading `-` or `+` works: `-0b101` is -5.
  - Leading zeros are fine.
- **16-digit limit:** only the first 16 characters after `0b` are read.
  - A character other than 0/1 among them gives `Bad bit in binary number`, with exit 1.
  - Anything after the 16th character is ignored, even a bad digit:
    - 16 ones then `2` is `0xFFFF`;
    - `0b0` + 16 ones is `0x7FFF`;
    - `0b1` + 32 zeros is `0x8000`.
- **Empty `0b`:** reads as 0 (`.word 0b`, `add r0, r0, 0b`, `mov r0, 0b`).
- **Range:** the value is checked like decimal. `add r0, r0, 0b11111` is 31: `imm5 out of range`, as for `0x1f`. It is not -1.

## Differences found that are not about binary parsing

These are recorded here, not fixed by issue #1639. Each has its own ticket or deviation:

1. **Relocation (`A`) entries:**
   - LCC writes an `A` header entry for `.word` when its operand is directly followed by another character: `.word 1;c`, `.word 0x1;c`, `.word 0b1;c`.
   - The same happens for some binary forms: empty `0b`, `0b 101`, `-0b`, and digits past the 16th.
   - lccjs writes none. The words are the same, so this only matters when the program is loaded somewhere other than address 0 (`-l`, issue #1668) or linked.
   - Tracked on issue #1644 (finding F15).
2. **Empty `0b` as an address:** `ld r0, 0b` is `Bad label` in LCC, while `.word 0b` is 0. lccjs reads it as 0 at every site. Noted on issue #1644.
3. **Numeric `ld`/`lea` operand:**
   - LCC uses the number as the raw pc-offset field: `ld r0, 3` encodes offset 3.
   - lccjs treats it as an address and computes an offset to it (offset 2 at address 0).
   - This is the same for decimal and hex (E01–E03). Issue #1674.
4. **`.word` range:**
   - `.word 65536` and `.word 0x10000` are `Bad number` in LCC, but lccjs stores 0.
   - `.word 0x1ffff` is the same. That's issue #1638.
5. **`.zero 0`:** LCC 6.5 accepts it; LCC 6.3 says `Only positive integers allowed`; lccjs says `Bad number`. Issue #1675.
6. **Negative `mov` immediates:** LCC 6.3 rejects every negative `mov` value (`mov r0, -5` too); LCC 6.5 and lccjs accept them. See `docs/cuh63-mov-immediate-bug-report.md`.
7. **imm9 message:** LCC 6.5 says `imm9 out of range`; LCC 6.3 and lccjs say `mov immediate value out of range`.
8. **Partial files on error:** LCC leaves a partial `.e`/`.lst`/`.bst`, but lccjs leaves none. This is deviation 10 in `docs/parity_deviations.md`, already ruled.
