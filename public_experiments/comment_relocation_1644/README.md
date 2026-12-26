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
