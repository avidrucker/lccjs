# `cmp` with a missing second operand (issue #1707)

_Audience: contributors · Tier: reference_

Three-way probe on LCC 6.3 (`/opt/cuh63/lcc`), LCC 6.5 (`/opt/cuh/lcc`) and lccjs, run on 2026-12-27.

```bash
LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node probe.js cases.js --out results.json && node table.js
LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc ./bare_crash.sh
```

## Files

| file | what |
|---|---|
| `cases.js` | 66 one-line programs: the cmp forms, controls, sibling mnemonics with a missing trailing operand, and the exact programs the tests use |
| `probe.js` | the three-way harness from issue #1695: exit code, output, files created, `.e` bytes |
| `table.js` | prints one row per case |
| `results.json` | the observed results |
| `bare_crash.sh`, `bare_crash.txt` | the LCC 6.5 segfault, issue #1716 |

Instructions are indented: a token in column 1 is a label. My first run forgot that and is not kept.

## Results (observed)

**`cmp`** (LCC 6.3 == LCC 6.5 on every case):
- `cmp r0`, `cmp r0,`, `cmp r0 ,`, with a comment, a tab, `fp`, or a label in front → `Missing operand`, exit 1.
- lccjs before the fix assembled all of these, e.g. `cmp r0` as `0x8020` (`cmp r0, 0`), exit 0.
- Controls `cmp r0, 0` / `r1` / `-1` / `r7` / `cmp r7, 15` / `cmp r0, -16` give the same `.e` on all three tools; `cmp r0, x` (a label) is `Bad number` on all three.

**Siblings with a missing last operand.** No other mnemonic silently fills in a value. The only differences are message wording, noted on issue #1595:
- `sub r0, r1` and `and r0, r1`: LCC says `Missing operand`, lccjs says `Bad number`.
- bare `jsrr`: LCC says `Bad register`, lccjs says `Missing operand`.

**Documented defaults, same on all three:** shifts and rotates with no count (`srl r0` → count 1), and `ldr`/`str` with no offset (offset 0).

**LCC 6.5 crashes** (segfault, exit 139) on bare `blr`, `jmp`, `ldr` and `str`; LCC 6.3 says `Missing operand`. Filed as issue #1716.
