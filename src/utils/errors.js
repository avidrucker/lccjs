/**
 * Shared typed error classes for reusable assembler, interpreter, and linker paths.
 *
 * These error types provide a stable boundary between pure programmatic APIs
 * and the file-oriented CLI wrappers. Reusable in-memory methods throw these
 * errors directly, while wrapper entrypoints translate them into the existing
 * console output and process-exit behavior expected by integration and e2e
 * callers.
 */
class LccError extends Error {
  /**
   * @param {string} message
   * @param {object} [options]
   * @param {string} [options.explainKey] Catalog key for `--explain` (#1096).
   * @param {string} [options.id] Unique error ID shown under `--show-err-id` (#1562).
   */
  constructor(message, options = {}) {
    super(message);
    this.name = this.constructor.name;
    if (options && options.explainKey) {
      this.explainKey = options.explainKey;
    }
    // `options.id` (optional, #1562) is a unique error ID surfaced inline under
    // --show-err-id at the display seam (cliErrorExit). Independent of explainKey.
    if (options && options.id) {
      this.id = options.id;
    }
  }
}

/** The bytes aren't a valid LCC executable or object file (interpreter, picture). */
class InvalidExecutableFormatError extends LccError {}

/** An error while running a program (e.g. division by zero, bad input, unknown trap). */
class InterpreterRuntimeError extends LccError {}

// The program does not fit in memory at the requested load point: load point +
// program size > 0xFFFF (#1668). The CLI prints LCC's "Memory overflow".
class MemoryOverflowError extends InterpreterRuntimeError {}

/** An assembly error. The assembler sets `exitCode` on it. */
class AssemblerError extends LccError {}

/** A linking error, including a malformed object module. */
class LinkerError extends LccError {}

// Thrown by the test-runner spec loader (loadTestSpec) on malformed JSON or a
// spec that is missing/ill-typed required fields. Keeps the pure loader seam
// free of console output / process.exit (#1090).
class TestSpecError extends LccError {}

// Thrown by the test-runner core (runTestSpec) on a harness-level failure that
// is not a per-case test result — e.g. the spec's program file does not exist.
// The CLI maps this to exit code 2 ("your harness is broken"), distinct from a
// failing test case (exit 1). See docs/research/1044-yaml-test-runner-scope.md §5 (#1091).
class TestRunnerError extends LccError {}

// Not an error — a non-local exit used to suspend execution when
// inputBuffer is exhausted and pauseOnInput is enabled.
class InputPauseSignal {
  constructor(trapType) {
    this.trapType = trapType;
  }
}

module.exports = {
  LccError,
  AssemblerError,
  LinkerError,
  TestSpecError,
  TestRunnerError,
  InvalidExecutableFormatError,
  InterpreterRuntimeError,
  MemoryOverflowError,
  InputPauseSignal,
};
