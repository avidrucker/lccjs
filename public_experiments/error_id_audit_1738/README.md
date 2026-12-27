# Error-ID audit (issue #1738)

**Question:** which errors that lccjs reports have no numbered ID (`asm-NNN`, `int-NNN`, `lnk-NNN`)?

**Scope:** all of `src/` on `main` @ b1d74e3, 2026-12-27. Errors only; warnings are not included.

## Method

The audit checks two ways: statically (what the source says) and at run time (what the full test suite actually raises).

### 1. Static scan

**What it does:** `scripts/error-id-scan.js` parses every file in `src/` with espree (ESLint's parser). It skips the two files lezer-generator writes. It records every error-reporting site and the ID that site gives.

**Sites it records:**
- `new <class named *Error>(msg, {id})`;
- the assembler's error helpers, where the ID is explicit or found by looking the message up in `src/utils/errorIds.js`;
- the linker's `this.error` (its 3rd argument is the ID);
- `raiseRuntimeError`;
- `cliErrorExit`, `cliWrappedErrorExit`, `fatalExit` and `console.error`.

**How to run it:** `node scan.js` → `scan.json`.

### 2. Run-time recording

**What it does:** `hook.js` records each error as it is created. It defines a `name` setter on `LccError.prototype`, which every lccjs error class runs when it is created, and it wraps the three CLI exit helpers.

It is enabled only by `ERROR_AUDIT_OUT=<file>`. It loads in Jest (`--setupFilesAfterEnv`) and in child processes (`NODE_OPTIONS=--require`).

**Command used:**

```bash
ERROR_AUDIT_OUT=/tmp/audit1738.jsonl \
NODE_OPTIONS="$NODE_OPTIONS --require $PWD/public_experiments/error_id_audit_1738/hook.js" \
pnpm exec jest --runInBand tests/new \
  --setupFilesAfterEnv ./public_experiments/error_id_audit_1738/hook.js
```

**Observed result:** 147 suites and 2,984 tests passed, as on `main` without the hook.

**Output:** `runtime.jsonl` holds 545 distinct records, deduplicated by kind, class, message (digits masked) and ID.

**Note on `NODE_OPTIONS`:** keep the existing value and append to it, as the command does. Replacing it dropped this sandbox's `--max-old-space-size=8192`. The assembler fuzz test then ran out of memory even with the recorder off, so the crash wasn't the recorder's fault.

### 3. Reports

- `node report.js` → `inventory.md` (every site, grouped by file) and `gaps.json` (sites without an ID).
- `node idcheck.js` → `idcheck.json`: the IDs in use compared with `docs/error-ids.md`.

## Results (observed)

| | sites |
|---|---|
| error-reporting sites in `src/` | 298 |
| with an ID | 112 |
| without an ID | 175 |
| internal self-checks (`new Error`, `cliExit.js` itself; a bug in lccjs, not a user's error) | 11 |

The 175 sites without an ID are split into five gap tickets:

| ticket | part | sites | needs a decision |
|---|---|---|---|
| issue #1742 | command-line errors (`lcc.js`, the standalone mains, `ilcc`, extra tools) | 52 | yes: a new prefix |
| issue #1743 | core assembler and interpreter | 34 | no: `asm-`/`int-` |
| issue #1744 | LCC+ | 50 | yes: reuse or a new prefix |
| issue #1745 | `--test` runner | 26 | yes: a new prefix |
| issue #1746 | `picture.js`, `hexDisplay.js`, `name.js` | 13 | yes |

**ID check:**
- 61 IDs documented, 56 used in `src/`.
- No ID is used but undocumented, and no ID is used with more than one meaning.
- `asm-011` and `asm-027`–`asm-030` have no literal site in `src/`. They are reached through the registry lookup of a message, and the run-time recording shows each one raised.

**Not covered by the static scan:** an ID can be set and then lost later. For example, linker errors lose their ID when they are rethrown (issue #1734). The recording confirms this: `bad.o not a linkable file` arrives at the CLI with no ID. Tests for this are issue #1737.

## The guard

`tests/new/error-ids.all-src.spec.js` runs the scanner on every `pnpm test`. Known gaps are listed in `scripts/error-id-known-gaps.json`:
- 162 keys, written by `make-known-gaps.js`;
- keyed by file, kind and message, not by line;
- each key names its gap ticket.

**When the guard fails:**
- **A new error has no ID** and isn't listed.
- **A listed gap no longer exists.** Remove its entry, so the list only shrinks.
- **An entry names a ticket that isn't one of the five gap tickets.**
- **A file in `src/` doesn't parse.**

**Control and prove arms:**
- **Control:** planted source whose errors carry IDs reports nothing.
- **Prove:** each kind of error without an ID is reported.
- **Plain `Error`:** treated as an internal self-check.

**Also proved on the real repo (by hand, then reverted):**
- Adding `throw new LinkerError("planted without id")` to `src/core/linker.js` failed the first test.
- Giving `Memory overflow` an ID without updating the list failed the second test.

**When fixing a gap ticket:** give the site its ID, remove its entry from `scripts/error-id-known-gaps.json` (or re-run `make-known-gaps.js` and check the diff), and add the ID to `docs/error-ids.md`.

The older `scripts/check-error-ids.js` still checks only the assembler's registry and is unchanged.
