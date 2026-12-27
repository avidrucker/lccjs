# `-l` load point in LCC 6.3, LCC 6.5 and lccjs (issues #1668, #1687)

_Audience: contributors · Tier: reference_

`probe.js` runs `programs/c.a` (4 words) and `programs/rel.a` (13 words, with a `.word x` relocation entry) with 25 flag sets, as `.a` and as `.e`, on all three tools: 300 runs. `results-2026-12-26.json` was run on lccjs `main` `072fb6f`, before the fix. **LCC 6.3 and LCC 6.5 agreed on every run.**

```bash
LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node public_experiments/load_point_1668/probe.js --out results.json
```

## What LCC does

- **Value:** hex by default; decimal after `#`. It's read like C's `strtol`:
  - optional sign, and optional `0x` for hex;
  - then as many digits as parse, so `-l1z` is 1.
- **Forms:** `-L` works. `-l` alone takes the next argument (`-l 100`). With several `-l` flags, the last one wins.
- **Bad value:** no digits, a negative value or a value above `ffff`.
  - It prints `Bad load point specified: <arg>` on stdout. With `-l` as the last argument, it prints just `Bad load point specified`.
  - Exit 1; nothing is assembled or written.
- **Doesn't fit:** load point + size > `ffff`, i.e. the last word would land at `ffff`.
  - It prints `Memory overflow` on stdout and exits 1, and the program doesn't run.
  - The `.e` (for `.a` input), `.lst` and `.bst` are still written, showing 0 instructions executed.
- **Valid:** the code is loaded at the load point, every `A`-entry word gets the load point added, and the footer shows `Load point = <hex>`.
  - `rel.a -l100` prints 7, 267, 267; without `-l` it prints 7, 11, 11.

## Quirk not copied by lccjs

An invalid `-l` **after** a valid one (`-l100 -lzz`, `-l0 -lzz`) runs at load point 0 with no error in LCC. `-lzz` alone, or first, is an error. lccjs always reports the bad value.
