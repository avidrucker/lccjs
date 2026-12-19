# IDEAS

_Audience: contributors, teachers · Tier: reference_

Ideas worth keeping that are not yet issues. An entry is a sketch: the
problem, goals, prior art, a possible design, and the open questions. Nothing
here is decided. To act on one, file a SPIKE issue that cites the entry, and
link the issue back here.

Entry format: `## IDEA-NNN: title`, then **Status**, **Goals**, the body, and
**Open questions**.

---

## IDEA-001: A testing library for LCC assembly programs — constraints, requirements, and bulk grading

**Status:** idea (December 2026). Not scoped. Builds on the existing test
runner (`src/testrunner/`, #1044; spec formats #1090 JSON and #1114 fenced).

### Goals

1. **TDD exercise series.** A sequence of small exercises in the style of
   Exercism and 4Clojure: the learner gets a failing spec, writes LCC assembly
   until it passes, and moves on.
2. **Bulk grading.** Charlie (`@ItBeCharlie`) can run one spec over a folder
   of student submissions and get one report: who passed what, with points.

### What exists today

The runner checks behavior only through I/O. Each case gives `input`,
`expected_output`, and optionally `exit_code` and `timeout_sec`. The runner
assembles the program in memory and runs it with `readStdin: false`, so input
past the end of `input` reads as end-of-file. Nothing checks the source, the
registers, memory, the stack or the cost.

### The idea: three layers of checks on top of I/O

**1. Source checks (static: read the `.a` file, do not run it)**

- **Size:** lines, in four flavors that must be named explicitly: all lines,
  non-blank lines, instruction lines, comment lines. Also words emitted to the
  `.e` file.
- **Mnemonic use:**
  - never use `X`;
  - use `X` exactly / at most / at least / fewer than / more than `N` times;
  - use only these mnemonics (an allow-list);
  - must use `X` (e.g. "solve this with `push`/`pop`").
- **Mnemonic families** rather than single names: "no multiply/divide family
  (`mul`, `div`, `rem`)", "no trap except `halt`, `dout`, `nl`", "at least one
  branch". The shared ISA table (`src/core/isa.js`, PR #1600) already knows
  each mnemonic's form, so families can come from it instead of hand-written
  lists.
- **Structure:**
  - label `sum` must exist;
  - the program must have `.start`;
  - `f` must be `.globl`;
  - no `.word` / `.string` tables (stops hard-coding the answer);
  - every subroutine label is preceded by a comment.

**2. Run checks (dynamic: run in the interpreter, then inspect)**

- **Output and exit code** (exists today).
- **Cost:**
  - executed instructions at most `N` (the interpreter already counts
    `instructionsExecuted` and honors `maxSteps`);
  - how many times a given mnemonic was executed (e.g. `mul` executed 0
    times, which can't be hidden behind a macro or a jump table).
- **Registers at halt:** `r0 == 42`; also "unchanged", e.g. `r4`/`fp` hold
  their initial value.
- **Memory:**
  - the word at label `result` equals 42;
  - the array at `buf` equals `[1, 2, 3]`;
  - no write outside an allowed region;
  - no write into the code region (self-modifying code).
- **Stack:**
  - balanced (`sp` at halt equals the initial `sp`);
  - maximum depth at most `N` words;
  - `fp` restored.
- **Flags:** for exercises about `cmp` / carry / overflow.
- **Termination:** must halt within `N` steps. That gives a clear "your
  program did not stop" message instead of a timeout.

**3. Subroutine tests (call one routine, not the whole program)**

The runner sets up registers, memory and the stack, calls label `f` the way
the LCC calling convention says, and stops when `f` returns. Then it checks
the return value, the registers that must be preserved, the stack, and memory.
This makes small, focused TDD steps possible ("write `strlen`") without a
`main` that prints. It is also the biggest piece of work: it needs a caller
stub and a rule for "returned".

**Requirements and rubric (for grading)**

- **Points per check**, and required vs bonus checks.
- **Visible vs hidden cases:** students see some; the grader runs all.
- **Feedback per check:** a hint written by the teacher, shown on failure
  (e.g. "use a loop: your solution has no backward branch").
- **Progressive unlock** (Exercism style): only the first failing check is
  shown, so the learner does one thing at a time.
- **Reference program comparison:** the teacher supplies a correct `.a`. The
  runner compares the student's program with it on N seeded random inputs
  (output, registers, memory). A spec doesn't have to list every expected
  value, and the random inputs catch hard-coded answers.

### Prior art to draw on

| Tool | What to take from it |
|---|---|
| **lc3tools** (Chirag Sakhuja; Georgia Tech fork `gt-cs2110/lc3tools`) | A C++ unit-test API for LC-3 graders: set memory and registers, run, check. Its README lists a grader document for batch grading in a class. |
| **pylc3.autograder** (complx-tools) | Ten examples: values at labels, arrays, strings, console I/O, structs, linked lists, calling-convention subroutine tests (including recursive ones, checking that the routine calls others with correct arguments), and register-passed parameters. Writes JSON; a separate script turns assertions into points. |
| **LC3Spec** (Ruby gem) | An RSpec-like DSL: `set_breakpoint`, `continue`, `expect_register R0, 0`. Readable for learners. |
| **KLC3** (Zikai Liu, UIUC) | Symbolic/concolic execution against a "gold" program: it finds an input where the student's program differs and gives that input back as feedback. The far end of reference program comparison. |
| **nand2tetris `.tst` / `.cmp`** | A tiny script language: `load`, `set`, `eval`/`ticktock`, `output-list`, then a compare file checked line by line. A proven format for a whole course. |
| **Exercism x86-64 / MIPS / WebAssembly tracks** | x86-64 tests are C (Unity) calling the student's NASM functions. Only the first test is on; the learner enables the next by deleting `TEST_IGNORE()`. This is the TDD progression we want. |
| **4Clojure** | Fill in the blank (`__`) in a fixed expression. For assembly: a template `.a` with marked regions; a check that only the marked regions changed. |
| **Zachtronics games** (TIS-100, SHENZHEN I/O; from memory) | After solving, the learner sees histograms of cycles, size and instructions used. Optimization becomes a game. That maps to our cost checks. |

### A possible surface (sketch only)

The fenced format (#1114) gets an optional `checks` block next to the I/O
cases. Every comparison is spelled out in words, so a learner never has to
know what `<=` means for "lines":

```
## checks
source.lines.instructions   at most 40
source.uses mul             exactly 0      hint: build multiplication from add and shifts
source.uses family:branch   at least 1
run.steps                   at most 500
run.reg r0 at halt          equals 42
run.mem result              equals 42
run.stack                   balanced
run.stack.depth             at most 8
```

Comparators, all named: `exactly`, `at most`, `at least`, `fewer than`,
`more than`, `between A and B`, `never` (= exactly 0).

A JS API for power users and our own tests could mirror it:
`expect(program).toUse('mul').atMost(0)`.

**Bulk mode.** `lcc --test spec.md submissions/` writes one row per student
and check (pass/fail, points, steps, the failing message) as CSV and JSON.
Gradescope's `results.json` would be a third output, if Charlie uses it.

### What we can reuse

- **Spec loading:** `specLoader.js` (JSON + fenced) gets the new `checks`
  field, with the same `TestSpecError` validation.
- **Running:** `runner.js` and `executeBuffer` (pure, in-memory, `maxSteps`,
  `readStdin: false`). Pure seams mean the same checks can run in the browser
  playground, which an exercise site needs.
- **Static scan:** the assembler's pass 1 (symbol table, per-line mnemonic)
  or the Lezer grammar in `src/lang-lcc/`; `isa.js` for families.
- **Dynamic tracing:** a hook in `step()` (or a subclass, as `ilcc` does) to
  count mnemonics, track `sp`, and record memory writes. Cost matters: run
  checks only when a spec asks for them (the batch interpreter runs at about
  30 M instructions/s today).

### Open questions

1. **Written vs encoded.** Does "uses `X`" count the source mnemonic or the
   instruction it encodes to? `call`, `jsr` and `bl` are one instruction;
   `cmp` and others are aliases. Families blur this further. Proposal: count
   as written by default and offer `encoded` explicitly. That needs a
   decision.
2. **Line definitions.** Is a label on its own line an instruction line? A
   line with only a comment? A `.word`? Each flavor needs one definition,
   used everywhere.
3. **The LCC calling convention** for subroutine tests. Which registers are
   callee-saved, where arguments go, how "returned" is detected (`ret` to the
   stub's address?). Probably worth a short doc of its own first.
4. **LCC+ (`.ap`).** Same checks, or a subset?
5. **Hidden cases and cheating.** Reference program comparison on random
   inputs is the main defense. Do we also want duplicate-submission detection
   (hash of the normalized source or of the `.e`) for Charlie?
6. **Who writes specs?** If teachers write them, are specs trusted input?
   Student code only ever runs inside the interpreter, which has no file or
   network access.
7. **Order of work.** Suggested first slice:
   - source `uses` and `lines`;
   - `run.steps`;
   - registers and memory at halt;
   - the bulk CSV/JSON report.

   Then the stack checks, then subroutine tests, then reference program
   comparison.
