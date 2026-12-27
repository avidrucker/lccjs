# `sext`: LCC 6.3 vs LCC 6.5 vs lccjs (issue #1712)

_Audience: contributors · Tier: reference_

**Question:** does LCC 6.5's `sext` behave differently from LCC 6.3's? The context is issue #159, where Prof. Dos Reis's reply on `sext` semantics has been awaited since 2026-05-29.

## Files

| file | what |
|---|---|
| `gen.js` | writes `sweep.a` and `pairs.json`: `sext r0, r1` for 38 values × 29 selectors = 1,102 pairs, each result printed with `hout` |
| `run.sh` | runs `sweep.a -x` on LCC 6.3, LCC 6.5 and lccjs; saves `out-<tool>.txt`, `sweep-<tool>.e`, `exit-<tool>.txt` |
| `compare.js` | compares cell by cell → `compare.json` (6.3 vs 6.5, lccjs vs each, and lccjs's `SEXT_PARITY_TABLE` vs 6.3) |
| `*-repro*` | a second, fresh run: identical to the first in every output line and every `.e` byte |

**The sweep:**
- **Values:** 0–31, `0x00ff`, `0x0100`, `0x1234`, `0x7fff`, `0x8000`, `0xffff`.
- **Selectors:** 0–15, `0x10`, `0x11`, `0x1f`, `0x20`, `0x3f`, `0x7f`, `0xff`, `0x1ff`, `0x5555`, `0x7fff`, `0x8000`, `0xaaaa`, `0xffff`.

Run on 2026-12-27 against lccjs `main` `fe17839`.

```bash
node gen.js > sweep.a && LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc ./run.sh && node compare.js
```

## Results (observed; reproduced)

1. **LCC 6.5 == LCC 6.3 on all 1,102 cells.** The `.e` files are byte-identical too. No change to `sext` between the versions.
2. **lccjs's `SEXT_PARITY_TABLE` matches LCC 6.3** on every cell it covers (selectors 0–15, values 0–31).
3. **lccjs matches LCC** for selectors 0–15 at every tested value, including values above 31, which lccjs looks up by their low 5 bits. It also matches for every `2^k−1` mask (`0x1f` … `0xffff`).
4. **lccjs differs from LCC on 113 cells, all with selectors that aren't 0–15 and aren't `2^k−1` masks:**

   | selector | cells that differ |
   |---|---|
   | `0x5555` | 30 |
   | `0xaaaa` | 32 |
   | `0x10` | 17 |
   | `0x11` | 17 |
   | `0x20` | 16 |
   | `0x8000` | 1 |

   For example: value `0x0008`, selector `0x0010` → LCC `ffef`, lccjs `0000`. Full list in `compare.json`.

## Not covered

- The NZCV flags `sext` sets (n, z) weren't captured.
- **Why** LCC produces these values is not inferred here. That's Prof. Dos Reis's question (issue #159).
