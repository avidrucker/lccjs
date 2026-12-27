# Oracle open questions

_Audience: contributors · Tier: reference_

The running list of everything that still needs checking against the OG LCC
oracle (the cuh63 `lcc` binary; see [`oracle-setup.md`](./oracle-setup.md)).
Each entry is a question that **running the binary** can answer, with a probe
to run and what each possible answer means for lccjs.

What lives elsewhere:

- [`parity_deviations.md`](./parity_deviations.md): behavior that is
  **settled**, including deliberate differences. Answers that end in a
  deliberate difference move there.
- #1406: **oracle bugs** to report to Prof. Dos Reis. Answers that reveal an
  oracle bug go there.
- [Not on this list](#not-on-this-list): questions the binary can't answer
  (questions for Prof. Dos Reis, decisions for Avi).

Created for #1611 (2026-12-24). lccjs behavior below is as of `main` at
`948c9a2`; the toolchain source (`src/core`, `src/plus`, `src/utils`, `src/cli`)
is unchanged since `167b063`, where the probe-pack baseline was recorded.

## How to work through the list in one session

1. **Set up the oracle** per [`oracle-setup.md`](./oracle-setup.md), so that
   `LCC_ORACLE=/abs/path/to/cuh63/lcc` works.
2. **Get the probe pack.** It is in PR #1594 and not on `main` yet. Until it
   merges, check out the PR branch in a separate worktree:
   ```bash
   git fetch origin review/2026-12-oracle-probes-and-fixes
   git worktree add /tmp/probes origin/review/2026-12-oracle-probes-and-fixes
   cd /tmp/probes
   ```
3. **Run every single-file probe at once** (groups A–H, 104 programs). This
   one command answers OQ-002, OQ-003, OQ-006, OQ-007, OQ-008 and OQ-009:
   ```bash
   LCC_ORACLE=/abs/path/to/cuh63/lcc \
     node public_experiments/review_2026_12_open_questions/probe.js \
     --out /tmp/oracle-run-$(date +%F).json
   ```
   The lccjs side of that run is the PR branch, which includes #1594's fixes.
   For lccjs on `167b063`, compare with the committed
   `baseline-lccjs-167b063.json`.
4. **Run the linking probes by hand** (OQ-001, OQ-004, OQ-005). The probe
   runner on the PR branch can't link multiple modules yet, so use the
   copy-paste sources in the linked issues. Each pair is
   `lcc m1.a; lcc m2.a; lcc m1.o m2.o; lcc link.e`.
5. **Do the manual entries** (OQ-010, OQ-011).
6. **Record each answer** as described below.

## Recording an answer

When the oracle answers a question:

1. Paste the oracle's output **verbatim** into the entry, with the date and
   the cuh63 version (e.g. `cuh63 6.3, 2027-01-05`). Also post it as a
   comment on the entry's issue.
2. Act on it, using the entry's "Outcomes → action" row:
   - fix or close the issue;
   - add a `parity_deviations.md` entry if lccjs will deliberately differ;
   - add an item to #1406 if it is an oracle bug.
3. Move the entry to [Answered](#answered), keeping its ID. IDs are never
   reused.

The open section only ever holds open questions. New questions get the next
free `OQ-NNN` and go into the open section at the position their unblock value
earns.

## Open questions

Ordered by what an answer unblocks: the severity of the waiting issue, and
whether lccjs code is waiting on it.

| ID | Question (short) | Unblocks | Probe |
|---|---|---|---|
| [OQ-001](#oq-001) | Are `ld x+1` / `st x` / `lea x` / `br x` against an `.extern` accepted, and what do they print? | #1604 (high) | L01–L05, manual |
| [OQ-002](#oq-002) | Flags: carry after `sub`/`cmp`, overflow with `0x8000`, shift carry at count 0, `push sp`/`pop sp` | #1602 | H01–H11 |
| [OQ-003](#oq-003) | Omitted operands: default, error, or dropped word? (`cmp r0`) | #1595, #1567 | A01–A37 |
| [OQ-004](#oq-004) | Out-of-range linked offsets: error or silent wrap? | #1603 | L07–L09, manual |
| [OQ-005](#oq-005) | `.word x-1` against an extern; is `link.e` left behind after a failed link? | #1605 | L06 + manual |
| [OQ-006](#oq-006) | Extra operands and trailing tokens: error or ignored? | #1596 | C01–C16 |
| [OQ-007](#oq-007) | Lenient number parsing (`3abc`, `2e1`, `0x1Gz`): error or prefix value? | #1597 | D01–D19 (not D09) |
| [OQ-008](#oq-008) | Confirm #1594's spec-backed fixes: 3-bit `sr2` in `cmp`, PC wrap at `0xFFFF` | #1594 (before merging) | B01–B09, G01–G02 |
| [OQ-009](#oq-009) | Which line does an undefined `.start` label report? | #1598 | F01–F03 |
| [OQ-010](#oq-010) | Does the hardcoded `SEXT_PARITY_TABLE` match the current binary? | #1402 | manual |
| [OQ-011](#oq-011) | What does the oracle do with a malformed `.o` header address? (optional) | #1606 | manual |

---

### OQ-001

**Question.** When `x` is declared `.extern`, does the oracle accept
`ld r1, x+1`, `st r1, x`, `lea r1, x` and `br x`? If so, what does the linked
program print?

**Unblocks.** #1604 (severity high). A candidate fix is ready; whether lccjs
should accept these forms at all depends on this answer.

**lccjs now.** It accepts all four and links them to the **wrong** address.
Linked output vs the same lines assembled as one file: `ld x+1` prints 0
(one file: 22); `st x` then `ld x` prints 11 (one file: 7); `lea x` then
`ldr` prints 0 (one file: 11); `br g` prints nothing (one file: 9). Bare
`ld r1, x` (control) prints 11 in both.

**Probe.** L01–L05. Sources and the table are in the #1604 body (the `m1.a` /
`m2.a` template).

**Outcomes → action.**

| Oracle | Action |
|---|---|
| Accepts, prints the one-file values | Land the #1604 fix as is. |
| Rejects some forms | Decide reject-like-oracle vs keep-accepting, using the tie-breaker in [`who_lccjs_is_for.md`](./who_lccjs_is_for.md#primary-audience--decision-tie-breaker); record the result in `parity_deviations.md`. Either way, lccjs stops emitting wrong code. |
| Accepts, prints the same wrong values | Oracle bug: add it to #1406 and a `parity_deviations.md` entry; land the fix. |

**Source.** Linker fuzzer, Dec 2026 review (module-vs-one-file equivalence).

---

### OQ-002

**Question.** Four sub-questions the ISA doc leaves open:

1. After `sub`/`cmp`, is `c` set when the first operand is below the second
   (borrow), or the opposite?
2. Is `v` set for `cmp 0, 0x8000` and clear for `cmp 0x8000, 0x8000`?
3. Does a shift by 0 keep `c` or clear it?
4. What do `pop sp` and `push sp` store?

**Unblocks.** #1602. Also informs the open `ct = 0` decision in #518.

**lccjs now.**

1. `cmp 1, 2` gives c = 0 and `cmp 2, 1` gives c = 1 (H01, H02); `cmp 5, 0`
   gives c = 0 (H03).
2. `cmp 0, 0x8000` gives v = 0 (`brlt` taken); `cmp 0x8000, 0x8000` gives
   z = 1 and v = 1 (`brlt` taken on equal operands).
3. `srl r1, 0` after c = 1 clears c (H09).
4. `pop sp` after pushing `0x1234` leaves sp = `0x1235` (H10); `push sp` from
   sp = 0 stores `0xffff` (H11).

H06–H08 are controls where every reading agrees.

**Probe.** H01–H11 (single-file run). The `FLAGS` printer prints `N Z C L`
per case.

**Outcomes → action.** For each sub-question:

| Oracle | Action |
|---|---|
| Matches lccjs | Pin it with a test citing the oracle result, and make the wording in `docs/lcc-isa.md` exact. |
| Differs | `DEV:` child of #1602 to change `setCV` / the shift or stack code; update the reference model's `AMBIGUOUS` knob to the oracle's answer. |

**Source.** Interpreter vs an independent reference model of `docs/lcc-isa.md`
(200,000 random steps), Dec 2026 review.

---

### OQ-003

**Question.** When an instruction is missing an operand, does the oracle use a
default value, report an error, or drop the word? In particular, is
`cmp r0` the same as `cmp r0, 0`?

**Unblocks.** #1595; the same question for trap mnemonics is #1567.

**lccjs now.** Three different behaviors depending on the mnemonic:

- **Answered for `cmp` (issue #1707, 2026-12-27):** LCC 6.3 and 6.5 reject `cmp r0`
  and `cmp r0,` with "Missing operand", and lccjs now does too. (Before the fix, lccjs
  assembled `cmp r0` silently as `cmp r0, 0`.) Whether an implicit `0` should exist
  as a feature is Charlie's question, issue #1708.
- `add r0, r0` reports "Missing operand", but `and r0, r1` reports
  "Bad number".
- Shift count 1 and offset6 0 are documented defaults.

**Probe.** A01–A37 (single-file run). Headline cases: A01 `cmp r0`, A02
`cmp`, A14 `add r0, r0`, A15 `and r0, r1`, A21–A25 one-operand
`mul`/`div`/`rem`/`or`/`xor`, A31–A33 operand-less `.word`/`.zero`/`.fill`.

**Outcomes → action.** Per case, the decision rule in #1595:

| Oracle | Action |
|---|---|
| `SAME` | Pin with a test or golden citing the oracle. |
| `DIFF`, not a known oracle bug | `DEV:` child ticket to match. |
| `DIFF`, a known oracle bug | `parity_deviations.md` row. |
| `DIFF` only in message wording | Note it in #1595. |

Also settle in `docs/lcc-isa.md` whether `cmp`'s second operand is optional.

**Source.** Dec 2026 review (#1594), adversarial hypothesis H-010.

---

### OQ-004

**Question.** When a pc-relative reference to an extern ends up out of range
after linking (pcoffset11 for `bl`, pcoffset9 for `ld`, or a 9-bit addend like
`x+300`), does the oracle's linker report an error (what text?) or wrap
silently?

**Unblocks.** #1603: matching error text and a new `lnk-` id, or a recorded
deviation.

**lccjs now.** Links silently; the patched field is masked (`& 0x7ff` /
`& 0x1ff`, `linker.js:291`, `:301`). For example, `bl f` with `f` 1,100 words
away links to `0x4c4d`, which targets address −946. The same code as one file
is rejected with `pcoffset11 out of range`.

**Probe.** L07–L09. Sources and the three-row table are in the #1603 body.
Note the comment there: after #1604's fix, the `x+300` case goes through the
same path.

**Outcomes → action.**

| Oracle | Action |
|---|---|
| Errors | Match its text; mint an `lnk-NNN` id (registry + `docs/error-ids.md`). |
| Wraps silently | `parity_deviations.md` entry; decide whether lccjs warns anyway (learner-facing call, see `who_lccjs_is_for.md`). |

**Source.** Linker fuzzer, Dec 2026 review (901 of 2,000 equivalence cases).

---

### OQ-005

**Question.**

1. When `m1.a` has `p: .word x-1` with `x` extern, does the linked program
   read `x-1` correctly?
2. After **any** failed link, does the oracle leave a `link.e` behind (empty
   or partial)?

**Unblocks.** #1605. (1) confirms the expected value for the RangeError fix;
(2) decides whether lccjs should delete or never create `link.e` on failure.

**lccjs now.**

1. The link crashes with an uncaught `RangeError` (`Received 65541`) from
   `writeUInt16LE`; same for a local `.word lbl-1` in a later module.
2. That crash leaves a **0-byte** `link.e`, which the next `lcc link.e` rejects
   as "not a valid LCC executable file". Behavior after other link errors
   (e.g. undefined extern, `lnk-011`) is **not yet checked** in lccjs either.

**Probe.**

1. L06 (the V-entry pair in the #1605 body); expected output 5.
2. Manual. In an empty directory, link a module with an undefined extern
   (`.extern nope` / `main: bl nope` / `halt`) against any second module, then
   run `ls -la link.e`. Do the same with lccjs.

**Outcomes → action.**

| Oracle | Action |
|---|---|
| (1) prints the one-file value | Expected value confirmed; land the `& 0xffff` fix. |
| (1) crashes or differs | Oracle bug → #1406; land the fix anyway (16-bit words). |
| (2) leaves no `link.e` | lccjs must not leave one: CLI e2e test + fix. |
| (2) leaves one | Record in `parity_deviations.md`; decide whether lccjs cleans up anyway. |

**Source.** Linker fuzzer, Dec 2026 review; the leftover `link.e` was found
while reproducing #1605.

---

### OQ-006

**Question.** Does the oracle reject operands beyond an instruction's shape and
leftover tokens after an operand, or ignore them the way lccjs does?

**Unblocks.** #1596.

**lccjs now.** Ignores them silently: `xor r0, r1, 1` → `0xa04b` (the `1` is
dropped); `add r0, r0, 1 r2` → `0x1021`; `push r0, r1` → `0xa000`;
`.word x +3` stores `x` while `.word x+3` stores `x+3`.

**Probe.** C01–C16 (single-file run); C11 is the control.

**Outcomes → action.** Decision rule as in OQ-003. If the oracle rejects
extras, lccjs checks operand count against each mnemonic's operand shape.

**Source.** Dec 2026 review (#1594), adversarial hypotheses H-007 and H-008.

---

### OQ-007

**Question.** Is the oracle as lenient as `parseInt` with malformed numbers
(`3abc` → 3, `2e1` → 2, `1.9` → 1, `0x1Gz` → 1, `.zero 3q` → 3 words)?

**Unblocks.** #1597.

**lccjs now.** Accepts every one of them silently with the prefix value.
Settled already: a leading zero is decimal (`0777` = 777; H-019, #502).

**Probe.** D01–D19 except D09, which is a regression check for the settled
leading-zero case.

**Outcomes → action.** Decision rule as in OQ-003. If the oracle rejects them,
lccjs rejects any token with characters left after the number.

**Source.** Dec 2026 review (#1594).

---

### OQ-008

**Question.** Do the oracle's results agree with two fixes #1594 made on spec
grounds alone?

1. Is `sr2` a full 3-bit field in `cmp`?
2. Does the PC wrap from `0xFFFF` to `0`?

**Unblocks.** #1594, which is waiting for review. Run this **before merging
it**, so a fix that disagrees with the oracle doesn't land.

**lccjs now (`main`).**

1. `cmp` masks `sr2` with `& 0x3`: `cmp r0, r4` assembles to `8000`, the same
   word as `cmp r0, r0`, and `cmp r0, sp` assembles to `8002` (`r2`).
   `add r0, r1, r7` encodes all 3 bits (`1047`).
2. G01 jumps to `0xFFFF` and never comes back to address 0: it runs to the
   100,000-step cap without printing. The control G02 prints `7`.

On the #1594 branch, `cmp` uses `& 0x7` and the PC wraps.

**Probe.** B01–B09, G01–G02 (single-file run).

**Outcomes → action.**

| Oracle | Action |
|---|---|
| Matches the spec (3-bit `sr2`, PC wraps) | Note the confirmation in #1594; merge. |
| Differs | Reopen the fix before merging; if the oracle is wrong per the ISA doc, #1406 + `parity_deviations.md`. |

**Source.** Dec 2026 review (#1594).

---

### OQ-009

**Question.** Which line does the oracle report for `.start nope` when `nope`
is undefined?

**Unblocks.** #1598.

**lccjs now.** It reports one line past the end of the file: a 2-line file
gives `Error on line 3 of s.a: Undefined label`, with an empty echoed source
line.

**Probe.** F01 (2-line file), F02 (`.start` on line 2 of 5), F03 (control:
label defined later).

**Outcomes → action.** If the oracle points at the `.start` line, lccjs stores
the directive's line number and reports that. If it matches lccjs, pin it with
a test citing the oracle.

**Source.** Dec 2026 review (#1594), adversarial hypothesis H-011.

---

### OQ-010

**Question.** Does `SEXT_PARITY_TABLE` (`src/core/interpreter.js`, a 15×32
matrix captured from the oracle) still match what the current binary does?

**Unblocks.** #1402, which wants a committed generator so the table can be
regenerated.

**lccjs now.** It uses the hardcoded table; nothing in the repo can
regenerate or verify it.

**Probe.** Manual, and part of #1402's work: write the generator (one `sext`
program per table cell, run through the oracle), then diff its output against
the table.

**Outcomes → action.**

| Oracle | Action |
|---|---|
| Matches | Commit the generator with a provenance comment on the table. |
| Differs | Find out whether the binary changed or the table was captured wrongly before touching it. |

Whether the oracle's `sext` semantics are *intended* is a separate question for
Prof. Dos Reis (#159), not this entry.

**Source.** #1402 (child of #1180).

---

### OQ-011

**Question.** (Optional, low value.) What does the oracle's linker do with an
object file whose header names an address outside its module (e.g. an `A`
entry past the last word)?

**Unblocks.** #1606, but only the message wording. The requirement there is
already settled: lccjs must report an error and not write a corrupt
executable, whatever the oracle does.

**lccjs now.** It usually links silently into a corrupt executable (an `A`
entry at `0x8000` grows the image to 65,551 bytes; `S` at `0xFFFF` is
accepted). It throws `RangeError` when a patched value exceeds `0xFFFF`.

**Probe.** Manual: build `bad.o` with the builder in the #1606 body, then
`lcc bad.o lib.o`.

**Outcomes → action.** Record the oracle's message in #1606. Match its wording
only if it reports something specific; otherwise keep lccjs's own message.

**Source.** Linker fuzzer, Dec 2026 review.

---

## Already settled: rerun only as regression checks

The probe pack includes these, and they are **not** open:

- **Shift/rotate counts outside 4 bits** truncate to 4 bits (`ct & 0xF`):
  oracle-verified in #512 (commit `353c280`). Probes E01–E07.
- **Leading-zero numbers are decimal** (`0777` = 777): H-019, probed in #502.
  Probe D09.
- **`sra r0, 0` at run time is a no-op**, and lccjs agrees with the oracle
  (#502; table in #518). What is still open there is a *decision* (accept,
  reject or normalize count 0), not an oracle question.

If one of these comes back different, the binary or the probe changed; open a
new entry instead of editing the settled record.

## Not on this list

These are open, but running the binary can't answer them:

- **Questions for Prof. Dos Reis.**
  - `sext` intent (#159);
  - whether a shift count of 0 was meant to be a valid encoding
    ([`research/sra-shift-by-zero-513.md`](./research/sra-shift-by-zero-513.md),
    #518);
  Tracked by #1406 and #1550. (The long-line silent-split bug from
  [`research/line-length-limit.md`](./research/line-length-limit.md) is
  settled: its report was drafted in #260, and sending it is tracked in #1406.)
- **Decisions for Avi** where the oracle behavior is already known: #1479
  (char-literal messages and unknown-escape parity), #517 (follow-ups to the
  #512 shift fix), #518 (count-0 shifts), #1481 (an `--oracle-compat` mode).

## Answered

_None yet._ Format for a moved entry:

```
### OQ-NNN — answered 2027-01-05 (cuh63 6.3)
Question: …
Oracle output (verbatim):
    …
Action taken: … (issue #…, commit …)
```

## How this list was built (2026-12-24)

- **Open issues.** 27 open issues mention "oracle" together with
  settle / unknown / unverified / probe / verify / confirm / open question. Of
  those:
  - nine are entries here (#1595–#1598, #1602–#1606), plus #1402;
  - #1594 supplied OQ-008 (probe groups B and G, which had no issue of their
    own);
  - the rest are epics, process or terminology tickets, the upstream-report
    tracker #1406, a feature (#1481), or decisions (#517, #518, #1479).
- **Docs.** A keyword scan matched 29 files. 27 were generic "open question"
  sections about process or design. The two oracle-related ones
  are `research/sra-shift-by-zero-513.md` (a question for Prof. Dos Reis, listed
  under "Not on this list") and `research/line-length-limit.md` (settled; its
  bug report was drafted in #260).
- **Probe pack.** Every group (A–H, L) in
  `public_experiments/review_2026_12_open_questions/` maps to an entry above or
  to the settled section.
- **`parity_deviations.md`.** Its "Pending parity investigations" section said
  "None pending"; it now points here.
