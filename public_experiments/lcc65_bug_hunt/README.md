# LCC 6.5 bug hunt (issue #1695)

_Audience: contributors · Tier: reference_

A deliberate search for bugs in LCC 6.5, area by area. The rules for what counts as a bug, decided before testing, are in issue #1695. A difference from lccjs alone is filed as a **concern** to research (Avi, 2026-12-26), not as an LCC bug.

## How to run

```bash
LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node probe.js <area-file.js> [--out file.json] [--only id,id]
node show.js <area-file.results.json>     # compact view: LCC 6.5 first; 6.3 and lccjs only where they differ
```

`probe.js` runs each case in a fresh temp dir with a `name.nnn` on LCC 6.5, LCC 6.3 and lccjs (`src/cli/lcc.js`), in that order. It records:
- the exit code;
- stdout and stderr, each capped at 20,000 characters so a runaway loop can't bloat the file;
- every file created, with `.e`/`.o` bytes in hex.

A candidate counts only after a **separate fresh re-run** reproduces it (the `*.repro.results.json` files).

## Areas

| area | file | status |
|---|---|---|
| 1. Claims in LCC 6.5's own manual (`lcc.txt`) | `area01_manual_claims.js` | run 2026-12-26 on lccjs `main` `fe17839`; 15 candidates re-run, all reproduced |

## Area 1 results

**LCC 6.5 bug candidates**, against its own manual. LCC 6.3 behaves the same unless noted.
- **Signs on hex and binary constants are accepted:** `.word -0x5` → `fffb`, `.word +0x5`, `.word -0b101`, `mov r0, -0x5`. The manual says signs are for decimal constants only (M05–M08).
- **A binary constant with an embedded space** in a `.a` file (`.word 0b1010 0101`) is silently assembled as `0b1010` = 10. The manual says spaces are not allowed (M12).
- **Manual text errors:**
  - The `.org` example uses `x3020`, which LCC rejects (`Bad number`) (M14). The same paragraph says `.orig`, which LCC does accept (M17).
  - The trap table describes `sin` as "like sin but for input".

**Already known, not re-filed:**
- `.globl` doesn't make an object module (issue #1406, M30/M30b).
- `bp` doesn't enter the debugger off a terminal (deviation 22, issue #504, M25).

**lccjs differences (concerns):**
- `#5` decimal constants are rejected (M01).
- `.word -0x5`/`+0x5` and `mov r0, -0x5` silently become 0 (M05, M06, M08).
- `trap 2` is rejected (M20).
- The `_start` entry-point label is ignored (M31).
- Error wording differs for `-'A'`, `#-5` and `.org x0010` (M09, M11, M14).

Everything else in area 1 matched the manual on LCC 6.5: M02–M04, M10, M13, M15, M16, M18, M19, M21–M24, M26–M29, M32–M35.
