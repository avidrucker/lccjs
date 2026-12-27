# LCC Orchestrator Module

_Audience: contributors · Tier: reference_

`src/cli/lcc.js` is the top-level CLI orchestrator for the standard LCC.js toolchain. It coordinates assembly, linking, execution, and report generation based on the input file type.

## Role

Unlike `assembler.js` and `interpreter.js`, `lcc.js` is not intended to be the main pure reusable seam. Its job is orchestration.

Primary responsibilities:

- parse CLI options
- choose the correct toolchain path based on input type
- create and coordinate `Assembler`, `Interpreter`, and `Linker` instances
- enable report generation when appropriate
- resolve `name.nnn` only when reports are being written
- preserve current CLI-facing behavior

## Current Routing Behavior

`handleSingleFile(...)` currently routes as follows:

- `.hex` and `.bin`
  - assemble
  - then execute
- `.e`
  - execute directly
- first argument `.o`
  - link object files
- `.a` or other textual source
  - assemble
  - then execute only if the assembler produced `.e`

Preserved wrapper behavior:

- `.a` sources that assemble to `.o` are not executed
- linking object files does not require `name.nnn`
- reports are only built when the wrapper is actually writing them

## Main Methods

- `main(args)`
- `parseArguments(args)`
- `handleSingleFile(infile)`
- `linkObjectFiles(objectFiles)`
- `assembleFile()`
- `executeFile(includeSourceCode, includeComments)`
- `resolveUserName(inputFileName = this.inputFileName)`
- `buildReportArtifacts(includeSourceCode, includeComments, now)`

## Error Boundary

`lcc.js` is intentionally wrapper-oriented.

Current error helpers:

- `cliErrorExit(...)`
- `cliWrappedErrorExit(...)`

Current boundary:

- `lcc.js` owns console output and exit behavior
- lower-level reusable APIs are expected to throw typed errors
- `lcc.js` catches wrapper-facing failures and maps them to current CLI behavior

## Report and `name.nnn` Behavior

Current preserved behavior:

- `name.nnn` is only needed when `.lst` / `.bst` files are being written
- `name.nnn` resolution is cwd-based to match oracle behavior
- the wrapper can build reports using shared `src/utils/reportArtifacts.js`
- report naming and writing are wrapper-only concerns

## CLI Options

`lcc.js` currently accepts and routes these switches:

- `-d` — enter the **OG-style debugger** (oracle-parity; see below)
- `-i` — enter the **ILCC TUI** (interactive stepping UI with reverse stepping)
- `-m`
- `-r`
- `-f`
- `-x`
- `-t`
- `-nostats`
- `-h`
- `-o <outfile>` or `-o<outfile>`: name the output, like LCC 6.3/6.5 (#1669).
  - **Extension:** replaced, not kept: an executable or linked program is `.e`, an object module `.o` (`-o out` → `out.e`, `-o a.b.c` → `a.b.e`).
  - **Reports:** the `.lst`/`.bst` keep the input file's name.
  - **`.e` input:** `-o` names the executable to load and run.
  - **No name:** `Missing file name after -o` (when linking: `Missing output file name`), exit 1.
- `-l<hexloadpoint>`: load and run the program at that address, like LCC 6.3/6.5 (#1668, #1687).
  - **Value:** hex by default; decimal after `#` (`-l#256`). `-L` also works, and `-l 100` takes the next argument.
  - **Relocation:** words marked as addresses (`A` header entries, e.g. `.word label`) get the load point added.
  - **Errors:** a value with no digits, below 0 or above `ffff` prints `Bad load point specified: <arg>` and exits 1 before anything is written. A program that doesn't fit below `ffff` prints `Memory overflow` and exits 1.
- `--plain-core` — run every instruction through the readable reference `step()` loop instead of the fast core (`src/core/fastcore.js`). Results are identical; it is slower. Useful for teaching, and for ruling out the fast core when investigating a bug (#1650).

> **Two debuggers, mutually exclusive:** `-d` and `-i` enter *different* debuggers
> and cannot run together (the `-i` interactive path short-circuits first). See the
> user guide [`docs/guides/debuggers.md`](./guides/debuggers.md) and the per-command
> registry [`docs/debugger-command-registry.md`](./debugger-command-registry.md).

Some option behavior is already covered well by tests; some still need additional cleanup and documentation verification.

## Internal Dependencies

`lcc.js` coordinates:

- [assembler.js](../src/core/assembler.js)
- [interpreter.js](../src/core/interpreter.js)
- [linker.js](../src/core/linker.js)
- [reportArtifacts.js](../src/utils/reportArtifacts.js)
- [fileArtifacts.js](../src/utils/fileArtifacts.js)
- [name.js](../src/utils/name.js)

## Current Status

`lcc.js` is already relatively thin compared with `assembler.js` and `interpreter.js`, and that is the intended direction.

Still open:

- some option behavior needs deeper verification/documentation
- linker output-location behavior still needs clearer definition
- `lcc.js` should stay orchestration-only as deeper core decomposition continues

## Related Tests

- [lcc.unit.spec.js](../tests/new/lcc.unit.spec.js)
- [lcc.integration.spec.js](../tests/new/lcc.integration.spec.js)
- [lcc.oracle.e2e.spec.js](../tests/new/lcc.oracle.e2e.spec.js)
