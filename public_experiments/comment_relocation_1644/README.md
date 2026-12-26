# Does a comment's spacing change the `.e` file? (issue #1644, finding F15)

_Audience: contributors · Tier: reference_

The same program in versions that differ only in comments, run on LCC 6.3, LCC 6.5 and lccjs (`main` `9b9adfe`), on 2026-12-26.

## Programs (`programs/`)

All start with demoA's comment line.

| program | code | comments |
|---|---|---|
| `demoA_plain` / `_spaced` / `_tight` | demoA: `mov`, `dout`, `nl`, `halt` | none / ` ;c` after each line / `;c` touching each line |
| `demoAword_plain` / `_spaced` / `_tight` | `ld r0, x`, `dout`, `nl`, `halt`, `x: .word 1` | the same three |
| `demoAword_wordonly_tight` | as above | `;c` touching the `.word` line only |
| `demoAword_allbutword_tight` | as above | `;c` touching every line, but ` ;c` (space) on `.word` |

`run.sh` runs each as `lcc <file>.a` in a fresh directory. Everything each tool wrote is in `results/<tool>/<program>/`: `.e`, `.lst`, `.bst`, stdout, stderr and the exit code.

## Results (LCC 6.3 == LCC 6.5 throughout)

| program | `.e` from LCC 6.3 and 6.5 | `.e` from lccjs |
|---|---|---|
| demoA, all three | `6f 43 05d0 02f0 01f0 00f0` (identical) | identical to LCC |
| demoAword `_plain`, `_spaced` | `6f 43 0320 02f0 01f0 00f0 0100` | identical to LCC |
| demoAword `_tight` | `6f **41 0400** 43 0320 …` (extra `A 0004` entry) | no extra entry |
| `_wordonly_tight` | extra `A 0004` entry | no extra entry |
| `_allbutword_tight` | no extra entry | no extra entry |

- **What changes:** a comment touching the code (no space before `;`) adds a relocation entry (`A 0004`) to LCC's `.e` header, but only on a `.word` line.
  - The `.bst`/`.lst` show it in the Header section as `A     0004`.
  - The code words, the output (`1`) and the exit code are the same in every version.
- **No effect** after instructions (`mov`, `dout`, `nl`, `halt`, `ld`) or with a space before the `;`.
- **Why it matters:** the entry marks the constant `1` as an address. Loaded at `-l1000`, LCC's `demoAword_tight.e` prints **4097** (`0x1001`) instead of 1, in both 6.3 and 6.5. `demoAword_plain.e` prints 1.
- **lccjs** writes the same `.e` for all versions, with no entry. Its listing columns differ from LCC's, but that's not about comments.

## Follow-up: label arithmetic, linking, junk shapes (`followup/`)

`followup/run.js` runs `followup/programs/` on all three tools. Single files: `lcc p.a`, then `lcc p.e -l1000`. Two-module programs: `lcc m1.a`, `lcc m2.a`, `lcc m1.o m2.o`, then `lcc link.e` (and `-l1000`). Results are in `followup/results-2026-12-26.json`. LCC 6.3 == LCC 6.5 in every row.

The single-file programs are `ld r0, k` / `dout` / `nl` / `halt` / `x: .word 100` / `k: <line>`, so `x` is address 4 and `k` is address 5.

| `k:` line | LCC: extra `A 0005`? | LCC output, load 0 / `-l1000` | lccjs output |
|---|---|---|---|
| `.word 12`, `12 junk`, `12<tab>junk`, `12 ;c` | no | 12 / 12 | 12 |
| `.word 12junk`, `12;c`, `0xczz`, `12junk ;c` | **yes** | 12 / **4108** | 12 |
| `.word -12junk` | **yes** | -12 / **4084** | -12 |
| `.word x+12`, `x+12;c`, `x+12 ;c`, `x+12junk` | `A 0005` in all (correct: it's an address) | 16 / 4112 | 16; **`x+12junk` is `Bad label`** |
| `mov r0, 12junk`, `mov r0, 12;c` (instructions) | no | 12 / 12 | 12 |

**Linking:** `m1` reads the word `k` that `m2` defines with `.word <value>`. The linker places `m2` after `m1` (6 words).

| `m2` value | LCC `m2.o` header | LCC output from `lcc link.e` | lccjs |
|---|---|---|---|
| `12`, `12 junk` | `G k` | 12 | 12 |
| `12junk`, `12;c` | `G k`, **`A 0000`** | **18** (12 + 6), with no `-l` at all | 12 |

**Conclusions:**
- The trigger is any non-space character directly after a `.word` number.
- A label expression is already relocatable, so it gains no extra entry.
- In a linked program the constant is shifted by its module's offset, even without `-l`.
- Separately, lccjs rejects `.word x+12junk` (`Bad label`), while LCC accepts it as `x+12`. That's issue #1678.
