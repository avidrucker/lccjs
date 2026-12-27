# `-o` output names in LCC 6.3, LCC 6.5 and lccjs (issue #1669)

_Audience: contributors · Tier: reference_

`probe.js` runs 22 `-o` cases (`.a`, `.e`, object-module and link inputs) on all three tools. `results-2026-12-26.json` was run on lccjs `main` `fe17839`, before the fix. More edge cases were run by hand the same day; their results are in the table below. **LCC 6.3 and LCC 6.5 agreed on every case.**

```bash
LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node public_experiments/output_name_1669/probe.js --out results.json
```

## What LCC does

| case | LCC 6.3 / 6.5 |
|---|---|
| `c.a -o out.e`, `c.a -oout.e`, `-o out.e c.a` | writes `out.e`, `c.lst`, `c.bst`; runs it |
| `-o out`, `-o out.x` / `-o out.e.x` / `-o a.b.c` / `-o OUT.E` / `-o .e` | `out.e` / `out.e.e` / `a.b.e` / `OUT.e` / `.e`: the extension is replaced |
| `-o one.e -o two.e` | `two.e`: the last one wins |
| `-o -r` | writes `-r.e`: the next argument is the name, even with a `-` |
| `c.hex -o out`, `b.bin -o bout.x` | `out.e`, `bout.e` |
| `m2.a -o out.o` / `-o out` / `-o out.e` (object module) | `out.o`; `Output file out.o needs linking` |
| `m1.o m2.o -o prog` / `prog.x` / `prog.o` / `-oprog` | `prog.e`; `Creating executable file prog.e` |
| `c.e -o other.e` / `-o other` | loads and runs `other.e`; reports are `c.lst`/`c.bst` |
| `c.e -o missing.e` | `Cannot open executable file missing.e` (stdout), exit 1; writes `c.lst`/`c.bst` (0 executed, size 0) |
| `c.a -o`, `-o`, `c.e -o` | `Missing file name after -o` (stdout), exit 1, nothing written |
| `m1.o m2.o -o`, `m1.o -o` | `Linking m1.o` … then `Missing output file name` (stdout), exit 1 |
| `c.a -o sub/out.e`, `sub/` missing | `Cannot open output file sub/out.e`, exit 1 (not covered by issue #1669) |
| `-o c.a` (no input file left) | exits 1 with no output (not covered by issue #1669; issue #1685) |
