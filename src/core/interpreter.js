#!/usr/bin/env node

// interpreter.js

const fs = require('fs');
const path = require('path');
const { buildReportArtifacts } = require('../utils/reportArtifacts');
const { InvalidExecutableFormatError, InterpreterRuntimeError, MemoryOverflowError, InputPauseSignal } = require('../utils/errors');
const {
  constructSiblingFileName,
  readBinaryInput,
  writeReportFiles,
} = require('../utils/fileArtifacts');
const { h4 } = require('./debug/format');
const { diffRegisters } = require('./debug/stateDelta');
const { canUseFastCore, runFastBatch } = require('./fastcore');
const {
  OPCODE_BR, OPCODE_ADD, OPCODE_LD, OPCODE_ST, OPCODE_BL, OPCODE_AND,
  OPCODE_LDR, OPCODE_STR, OPCODE_CMP, OPCODE_NOT, OPCODE_EXT, OPCODE_SUB,
  OPCODE_JMP, OPCODE_MVI, OPCODE_LEA, OPCODE_TRAP,
  EOP_PUSH, EOP_POP, EOP_SRL, EOP_SRA, EOP_SLL, EOP_ROL, EOP_ROR,
  EOP_MUL, EOP_DIV, EOP_REM, EOP_OR, EOP_XOR, EOP_MVR, EOP_SEXT,
  TRAP_SOUND, TRAP_SOUND_LITERAL_FLAG,
} = require('./constants');
const { field, BRANCH_NAMES, EXT_NAMES, TRAPS_BY_VECTOR, OPCODE_NAMES } = require('./isa');
const { waitForStdin } = require('../utils/stdinWait');
// Sound subsystem shared with LCC+ (#1503); core uses it only when --sounds-on is set (#1504).
const soundEngine = require('./soundEngine');

const newline = (typeof process !== 'undefined' && process.platform === 'win32') ? '\r\n' : '\n';

const MAX_MEMORY = 65536; // 2^16

// Oracle LCC treats field selectors 0..15 for `sext` as named field modes,
// not as raw bit-width values. Selectors larger than 0x0f still behave like
// raw masks (for example 0x001f sign-extends a 5-bit field).
const SEXT_PARITY_TABLE = [
  [0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000, 0x0000],
  [0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff, 0x0000, 0xffff],
  [0x0000, 0xfffd, 0x0002, 0xffff, 0x0000, 0xfffd, 0x0002, 0xffff, 0x0000, 0xfffd, 0x0002, 0xffff, 0x0000, 0xfffd, 0x0002, 0xffff, 0x0000, 0xfffd, 0x0002, 0xffff, 0x0000, 0xfffd, 0x0002, 0xffff, 0x0000, 0xfffd, 0x0002, 0xffff, 0x0000, 0xfffd, 0x0002, 0xffff],
  [0x0000, 0x0001, 0xfffe, 0xffff, 0x0000, 0x0001, 0xfffe, 0xffff, 0x0000, 0x0001, 0xfffe, 0xffff, 0x0000, 0x0001, 0xfffe, 0xffff, 0x0000, 0x0001, 0xfffe, 0xffff, 0x0000, 0x0001, 0xfffe, 0xffff, 0x0000, 0x0001, 0xfffe, 0xffff, 0x0000, 0x0001, 0xfffe, 0xffff],
  [0x0000, 0x0000, 0xfffb, 0xfffb, 0x0004, 0x0004, 0xffff, 0xffff, 0x0000, 0x0000, 0xfffb, 0xfffb, 0x0004, 0x0004, 0xffff, 0xffff, 0x0000, 0x0000, 0xfffb, 0xfffb, 0x0004, 0x0004, 0xffff, 0xffff, 0x0000, 0x0000, 0xfffb, 0xfffb, 0x0004, 0x0004, 0xffff, 0xffff],
  [0x0000, 0xfffb, 0xfffa, 0xfffb, 0x0004, 0xffff, 0xfffe, 0xffff, 0x0000, 0xfffb, 0xfffa, 0xfffb, 0x0004, 0xffff, 0xfffe, 0xffff, 0x0000, 0xfffb, 0xfffa, 0xfffb, 0x0004, 0xffff, 0xfffe, 0xffff, 0x0000, 0xfffb, 0xfffa, 0xfffb, 0x0004, 0xffff, 0xfffe, 0xffff],
  [0x0000, 0xfff9, 0xfffb, 0xfffb, 0x0004, 0xfffd, 0xffff, 0xffff, 0x0000, 0xfff9, 0xfffb, 0xfffb, 0x0004, 0xfffd, 0xffff, 0xffff, 0x0000, 0xfff9, 0xfffb, 0xfffb, 0x0004, 0xfffd, 0xffff, 0xffff, 0x0000, 0xfff9, 0xfffb, 0xfffb, 0x0004, 0xfffd, 0xffff, 0xffff],
  [0x0000, 0x0001, 0x0002, 0x0003, 0xfffc, 0xfffd, 0xfffe, 0xffff, 0x0000, 0x0001, 0x0002, 0x0003, 0xfffc, 0xfffd, 0xfffe, 0xffff, 0x0000, 0x0001, 0x0002, 0x0003, 0xfffc, 0xfffd, 0xfffe, 0xffff, 0x0000, 0x0001, 0x0002, 0x0003, 0xfffc, 0xfffd, 0xfffe, 0xffff],
  [0x0000, 0x0000, 0x0000, 0x0000, 0xfff7, 0xfff7, 0xfff7, 0xfff7, 0x0008, 0x0008, 0x0008, 0x0008, 0xffff, 0xffff, 0xffff, 0xffff, 0x0000, 0x0000, 0x0000, 0x0000, 0xfff7, 0xfff7, 0xfff7, 0xfff7, 0x0008, 0x0008, 0x0008, 0x0008, 0xffff, 0xffff, 0xffff, 0xffff],
  [0x0000, 0xfff7, 0x0000, 0xfff7, 0xfff6, 0xfff7, 0xfff6, 0xfff7, 0x0008, 0xffff, 0x0008, 0xffff, 0xfffe, 0xffff, 0xfffe, 0xffff, 0x0000, 0xfff7, 0x0000, 0xfff7, 0xfff6, 0xfff7, 0xfff6, 0xfff7, 0x0008, 0xffff, 0x0008, 0xffff, 0xfffe, 0xffff, 0xfffe, 0xffff],
  [0x0000, 0xfff5, 0x0002, 0xfff7, 0xfff5, 0xfff5, 0xfff7, 0xfff7, 0x0008, 0xfffd, 0x000a, 0xffff, 0xfffd, 0xfffd, 0xffff, 0xffff, 0x0000, 0xfff5, 0x0002, 0xfff7, 0xfff5, 0xfff5, 0xfff7, 0xfff7, 0x0008, 0xfffd, 0x000a, 0xffff, 0xfffd, 0xfffd, 0xffff, 0xffff],
  [0x0000, 0x0001, 0xfff6, 0xfff7, 0xfff4, 0xfff5, 0xfff6, 0xfff7, 0x0008, 0x0009, 0xfffe, 0xffff, 0xfffc, 0xfffd, 0xfffe, 0xffff, 0x0000, 0x0001, 0xfff6, 0xfff7, 0xfff4, 0xfff5, 0xfff6, 0xfff7, 0x0008, 0x0009, 0xfffe, 0xffff, 0xfffc, 0xfffd, 0xfffe, 0xffff],
  [0x0000, 0x0000, 0xfff3, 0xfff3, 0xfff7, 0xfff7, 0xfff7, 0xfff7, 0x0008, 0x0008, 0xfffb, 0xfffb, 0xffff, 0xffff, 0xffff, 0xffff, 0x0000, 0x0000, 0xfff3, 0xfff3, 0xfff7, 0xfff7, 0xfff7, 0xfff7, 0x0008, 0x0008, 0xfffb, 0xfffb, 0xffff, 0xffff, 0xffff, 0xffff],
  [0x0000, 0xfff3, 0xfff2, 0xfff3, 0xfff6, 0xfff7, 0xfff6, 0xfff7, 0x0008, 0xfffb, 0xfffa, 0xfffb, 0xfffe, 0xffff, 0xfffe, 0xffff, 0x0000, 0xfff3, 0xfff2, 0xfff3, 0xfff6, 0xfff7, 0xfff6, 0xfff7, 0x0008, 0xfffb, 0xfffa, 0xfffb, 0xfffe, 0xffff, 0xfffe, 0xffff],
  [0x0000, 0xfff1, 0xfff3, 0xfff3, 0xfff5, 0xfff5, 0xfff7, 0xfff7, 0x0008, 0xfff9, 0xfffb, 0xfffb, 0xfffd, 0xfffd, 0xffff, 0xffff, 0x0000, 0xfff1, 0xfff3, 0xfff3, 0xfff5, 0xfff5, 0xfff7, 0xfff7, 0x0008, 0xfff9, 0xfffb, 0xfffb, 0xfffd, 0xfffd, 0xffff, 0xffff],
  [0x0000, 0x0001, 0x0002, 0x0003, 0x0004, 0x0005, 0x0006, 0x0007, 0xfff8, 0xfff9, 0xfffa, 0xfffb, 0xfffc, 0xfffd, 0xfffe, 0xffff, 0x0000, 0x0001, 0x0002, 0x0003, 0x0004, 0x0005, 0x0006, 0x0007, 0xfff8, 0xfff9, 0xfffa, 0xfffb, 0xfffc, 0xfffd, 0xfffe, 0xffff],
];

const { isTestMode, fatalExit, cliErrorExit } = require('../utils/cliExit');
const { formatFlagDiagnostics } = require('../utils/flagDiagnostics');

// decode() is pure, so its result for each of the 65,536 instruction words can
// be computed once and reused. Shared by every instance; filled lazily by step().
const DECODE_CACHE = new Array(0x10000);

class Interpreter {
  /**
   * Makes an interpreter with zeroed memory and registers. Each field is
   * described where it's set below.
   *
   * Grouping these ~50 flat fields into sub-objects was scoped as issue #255 and
   * closed as too large (see docs/research/interpreter-state-grouping-contract.md);
   * issue #1352 tracks a new approach.
   *
   * @param {object} [options]
   * @param {(message: string) => void} [options.write] Receives program output
   *   (default: `process.stdout.write`). The browser passes its own.
   * @param {boolean} [options.echoInput=true] Echo input taken from `inputBuffer`.
   * @param {boolean} [options.soundsOn=false] Enable the sound trap (0xF8).
   */
  constructor(options = {}) {
    /**
     * Memory (16-bit unsigned integers)
     */
    this.mem = new Uint16Array(65536);

    /**
     * Registers r0 to r7 (16-bit signed integers)
     */
    this.r = new Uint16Array(8);

    /**
     * Program Counter
     */
    this.pc = 0;

    /**
     * Instruction Register
     */
    this.ir = 0;

    /**
     * Negative flag
     */
    this.n = 0;

    /**
     * Zero flag
     */
    this.z = 0;

    /**
     * Carry flag
     */
    this.c = 0;

    /**
     * Overflow flag
     */
    this.v = 0;

    /**
     * Whether the interpreter is currently running
     */
    this.running = true;

    /**
     * Output string
     */
    this.output = '';

    /**
     * Output callback — routes user-visible program output.
     * Browser consumers pass {write: m => (domBuffer += m)} to capture output
     * without monkey-patching process.stdout.
     */
    this._write = options.write ?? (m => (typeof process !== 'undefined' && process.stdout) ? process.stdout.write(m) : undefined);

    /**
     * Echo simulated (inputBuffer) input back to stdout, mirroring a terminal
     * session where typed characters appear on screen (2024 behavior, relied on
     * by the oracle/e2e corpus). Default ON. The test-runner (#1328) sets this
     * false so a non-TTY autograder run captures only the program's own output,
     * not its echoed input. Real-stdin reads (fs.readSync) never echo regardless.
     */
    this.echoInput = options.echoInput !== false;

    /**
     * Input buffer for SIN (if needed)
     */
    this.inputBuffer = '';

    /**
     * When true, readLineFromStdin/readCharFromStdin throw InputPauseSignal
     * instead of blocking on fs.readSync when inputBuffer is exhausted.
     */
    this._pauseOnInput = false;

    /**
     * When false, an exhausted inputBuffer reads as end-of-file instead of
     * falling back to the process's real stdin (see executeBuffer readStdin).
     */
    this._readStdin = true;

    /**
     * Options from lcc.js
     */
    this.options = {};

    /**
     * --sounds-on (#1504): enables the LCC+ sound trap (0xF8) in core LCC,
     * delegating to the shared SoundEngine. OFF by default — when false, 0xF8
     * stays an unknown core trap (behavior byte-identical to before this flag).
     * lcc.js also sets this directly after construction.
     */
    this.soundsOn = !!options.soundsOn;

    /**
     * For program statistics
     */
    this.instructionsExecuted = 0;

    /**
     * For program statistics
     */
    this.maxStackSize = 0;

    /**
     * Default load point is 0
     */
    this.loadPoint = 0;

    /**
     * For tracking stack size
     */
    this.spInitial = 0;

    /**
     * Keep track of the highest memory address used
     */
    this.memMax = 0;

    /**
     * Name of the input file
     */
    this.inputFileName = '';

    /**
     * Whether to generate .lst and .bst files
     */
    this.generateStats = false;

    /**
     * Header entries extracted from the executable
     */
    this.headerLines = [];

    /**
     * Debug mode flag
     */
    this.debugMode = false;

    /**
     * Flag to track jump/branch instruction executions
     */
    this.hasJumped = false;

    /**
     * Whether infinite-loop detection is allowed to enter symbolic debugger mode
     */
    this.allowRuntimeDebugging = false;

    /**
     * When true, the unified step-cap check in run() is skipped entirely.
     * Useful for long-running .ap programs where the cap would produce a
     * spurious "Possible infinite loop" error.
     */
    this.disableInfiniteLoopDetection = false;

    /**
     * When true, emit a trace line (address + source text) before each
     * instruction and a diff line (changed registers/flags/pc) after it.
     * Controlled by the -t CLI flag.  Parallel to debugMode but non-interactive.
     */
    this.traceMode = false;

    /**
     * When true, runtime errors include PC, opcode, and register state.
     * Set via the -v/--verbose CLI flag.
     */
    this.verboseModeOn = false;

    /**
     * PC-to-source-line map produced by the assembler after pass 2.
     * Shape: { addressToLine: Map<addr, {lineNumber, sourceLine}>, allLines: string[] }
     * Only populated by lcc.js when -t is used and an assembler ran first.
     */
    this.sourceMap = null;

    /**
     * Active breakpoint address (null = no breakpoint).
     * Set by the 'b {addr}' debugger command; cleared on hit or 'b' (no arg).
     */
    this.debugBreakpoint = null;
    // Fast core (src/core/fastcore.js) is used automatically when safe; set
    // false to force the readable reference step() loop (CLI: --plain-core).
    this.useFastCore = true;

    /**
     * Step-count state for the `integer n` debugger command (oracle parity).
     * `debugStepCount` is the count set by the last `n` (default 1); after a step
     * command, `debugRunRemaining` instructions auto-run (state shown, no prompt)
     * before debug() prompts again. (#1349)
     */
    this.debugStepCount = 1;
    this.debugRunRemaining = 0;
  }

  /**
   * Clears all per-run execution state (memory, registers, flags, counters,
   * header lines, `initialMem`), so one instance can run several programs without
   * the file-based entry points. Leaves the configuration fields (`options`,
   * `loadPoint`, `inputBuffer`, the debug and trace flags, `sourceMap`) alone.
   */
  resetExecutionState() {
    this.mem = new Uint16Array(65536); // Memory (16-bit unsigned integers)
    this.r = new Uint16Array(8);       // Registers r0 to r7 (16-bit words, stored unsigned)
    this.pc = 0;                       // Program Counter
    this.ir = 0;                       // Instruction Register
    this.n = 0;                        // Negative flag
    this.z = 0;                        // Zero flag
    this.c = 0;                        // Carry flag
    this.v = 0;                        // Overflow flag
    this.running = true;
    this.output = '';                  // Output string
    this.maxStepsReached = false;      // Set true when maxSteps cap is hit
    this.instructionsExecuted = 0;     // For program statistics
    this.maxStackSize = 0;             // For program statistics
    this.spInitial = 0;                // For tracking stack size
    this.memMax = 0;                   // Keep track of the highest memory address used
    this.headerLines = [];
    this.hasJumped = false;            // Flag to track jump/branch instruction executions
    this.initialMem = null;
    this.allowRuntimeDebugging = false;
  }

  /**
   * Captures the current execution state as a result object, so callers don't
   * depend on reading the instance's fields. Memory, registers and header lines
   * are copies.
   *
   * @param {object} [options]
   * @param {boolean} [options.buildReports=false] Also build the `.lst`/`.bst` texts.
   * @param {string} [options.userName] Required when `buildReports` is true.
   * @param {string} [options.inputFileName=this.inputFileName]
   * @param {Date} [options.now]
   * @returns {ExecutionResult}
   * @throws {InterpreterRuntimeError} When `buildReports` is true without `userName`.
   */
  createExecutionResult({ buildReports = false, userName, inputFileName = this.inputFileName, now } = {}) {
    let reports = { lst: null, bst: null };

    if (buildReports) {
      if (!userName) {
        throw new InterpreterRuntimeError('userName is required when buildReports is true');
      }

      const { lstContent, bstContent } = this.buildReportArtifacts(userName, inputFileName, now);
      reports = {
        lst: lstContent,
        bst: bstContent,
      };
    }

    return {
      inputFileName,
      output: this.output,
      maxStepsReached: this.maxStepsReached,
      mem: this.mem.slice(),
      registers: this.r.slice(),
      pc: this.pc,
      instructionsExecuted: this.instructionsExecuted,
      maxStackSize: this.maxStackSize,
      loadPoint: this.loadPoint,
      memMax: this.memMax,
      headerLines: [...this.headerLines],
      reports,
    };
  }

  /**
   * Whether a suspected infinite loop or a `bp` trap may open the interactive
   * debugger: only when `allowRuntimeDebugging` is on, stdin is a terminal, and
   * this isn't a Jest run. In-memory and test callers never block on a prompt.
   *
   * @returns {boolean}
   */
  canEnterInteractiveDebugger() {
    return this.allowRuntimeDebugging && process.stdin.isTTY && !isTestMode;
  }

  /**
   * Prints the displays LCC prints after a program ends: `-m` (memory from the
   * load point to `memMax`) and `-r` (pc, ir, NZCV and the registers). Both run
   * paths call it: executeBuffer() and the CLI after run() (issue #1628, when the
   * CLI path skipped it). resume() doesn't (issue #1752).
   *
   * @param {{memDisplay?: boolean, regDisplay?: boolean}} [runtimeOptions=this.options]
   */
  writePostRunDisplays(runtimeOptions = this.options) {
    if (runtimeOptions.memDisplay) {
      let text = '\n---------------------------------------------- Memory display\n';
      for (let addr = this.loadPoint; addr <= this.memMax; addr++) {
        const word = this.mem[addr];
        text += `${addr.toString(16).padStart(4, '0')}: ${word.toString(16).padStart(4, '0')}\n`;
      }
      text += '--------------------------------------- End of memory display\n';
      this.writeOutput(text); // one write (see executeSOUT)
    }
    if (runtimeOptions.regDisplay) {
      const nzcv = `${this.n}${this.z}${this.c}${this.v}`;
      this.writeOutput('\n-------------------------------------------- Register display\n');
      this.writeOutput(`pc = ${h4(this.pc)}  ir = ${h4(this.ir)}  NZCV = ${nzcv}\n`);
      this.writeOutput(`r0 = ${h4(this.r[0])}  r1 = ${h4(this.r[1])}  r2 = ${h4(this.r[2])}  r3 = ${h4(this.r[3])}  \n`);
      this.writeOutput(`r4 = ${h4(this.r[4])}  fp = ${h4(this.r[5])}  sp = ${h4(this.r[6])}  lr = ${h4(this.r[7])}  \n`);
      this.writeOutput('------------------------------------- End of register display\n');
    }
  }

  /**
   * What `executeBuffer` returns when the program finishes.
   * @typedef {object} ExecutionResult
   * @property {string} inputFileName
   * @property {string} output Everything the program wrote (also sent to the
   *   instance's `write` sink as it ran).
   * @property {boolean} maxStepsReached True when the run stopped at `maxSteps`.
   * @property {Uint16Array} mem All 65,536 memory words after the run (a copy).
   * @property {Uint16Array} registers r0–r7 after the run (a copy).
   * @property {number} pc
   * @property {number} instructionsExecuted
   * @property {number} maxStackSize
   * @property {number} loadPoint
   * @property {number} memMax Highest address the program occupies.
   * @property {string[]} headerLines The executable's header entries, as text.
   * @property {{lst: string|null, bst: string|null}} reports Report texts when
   *   `buildReports` is true, otherwise both null.
   */

  /**
   * Runs an executable (`.e` file bytes) held in memory, with no files on disk.
   * This is the interpreter's pure entry point. Program output goes to the
   * `write` sink given to the constructor (default: `process.stdout.write`) and is
   * also collected in the result's `output`.
   *
   * @param {Buffer} buffer The executable's bytes; must start with `o`. A plain
   *   Uint8Array fails (`buffer.readUInt16LE is not a function`; observed 2026-12-27).
   * @param {object} [options]
   * @param {string} [options.inputFileName] Name used in messages and reports.
   * @param {number} [options.loadPoint] Address to load at (`-l`); the program
   *   must fit below 0x10000.
   * @param {boolean} [options.allowDebugOnInfiniteLoop=false] Allow the interactive
   *   debugger on a suspected infinite loop (real CLI runs only).
   * @param {string} [options.inputBuffer] Input for the input traps (`sin`, `din`,
   *   `hin`, `ain`), used before stdin.
   * @param {object} [options.runtimeOptions] CLI display options, e.g. `regDisplay`
   *   (`-r`) and `memDisplay` (`-m`), printed after the run.
   * @param {boolean} [options.buildReports=false] Also build the `.lst`/`.bst` texts.
   * @param {string} [options.userName] Required when `buildReports` is true.
   * @param {Date} [options.now] Timestamp for the report header.
   * @param {boolean} [options.pauseOnInput=false] When the input runs out, return
   *   `{status: 'waiting-for-input', trapType}` instead of reading stdin.
   * @param {boolean} [options.readStdin=true] False: once `inputBuffer` is used up,
   *   input traps see end-of-file instead of reading the real stdin.
   * @param {number} [options.maxSteps=0] Stop after this many instructions (0: no limit).
   * @returns {ExecutionResult|{status: 'waiting-for-input', trapType: string}}
   * @throws {InvalidExecutableFormatError} When `buffer` doesn't start with `o`.
   * @throws {MemoryOverflowError} When the program doesn't fit at `loadPoint`.
   * @throws {InterpreterRuntimeError} On a runtime error (e.g. division by zero, an
   *   unknown trap, bad input), or when `buildReports` is true without `userName`.
   */
  executeBuffer(buffer, options = {}) {
    const {
      inputFileName = this.inputFileName,
      loadPoint = this.loadPoint,
      allowDebugOnInfiniteLoop = false,
      inputBuffer = this.inputBuffer,
      runtimeOptions = this.options,
      buildReports = false,
      userName,
      now,
      pauseOnInput = false,
      // false: once inputBuffer is exhausted, input traps see end-of-file
      // instead of reading the process's real stdin. The test runner uses this
      // so a case's result never depends on how the grader's stdin is wired.
      readStdin = true,
      maxSteps = 0,
    } = options;

    this.inputFileName = inputFileName;
    this.loadPoint = loadPoint;
    this.inputBuffer = inputBuffer;
    this.options = runtimeOptions;
    this._pauseOnInput = pauseOnInput;
    this._readStdin = readStdin;
    this._resumeArgs = { buildReports, userName, now };
    this.maxSteps = maxSteps;

    this.resetExecutionState();
    this.allowRuntimeDebugging = allowDebugOnInfiniteLoop;

    // Check file signature
    if (buffer[0] !== 'o'.charCodeAt(0)) {
      throw new InvalidExecutableFormatError(`${this.inputFileName} is not in lcc format`, { explainKey: 'NOT_LCC_FORMAT', id: 'int-010' });
    }

    // Load the executable into memory
    this.loadExecutableBuffer(buffer);

    // Capture the initial memory state
    this.initialMem = this.mem.slice(); // Makes a copy of the memory array

    // Run the interpreter
    try {
      try {
        this.run();
        // Post-run displays (oracle parity: -m and -r flags)
        this.writePostRunDisplays(runtimeOptions);
      } finally {
        this.allowRuntimeDebugging = false;
      }
    } catch (e) {
      if (e instanceof InputPauseSignal) {
        return { status: 'waiting-for-input', trapType: e.trapType };
      }
      throw e;
    }

    return this.createExecutionResult({
      buildReports,
      userName,
      inputFileName: this.inputFileName,
      now,
    });
  }

  /**
   * Continues a run that executeBuffer() paused with `pauseOnInput`: appends
   * `moreInput` to the input and runs on from the input trap that paused, which
   * runs again. Unlike executeBuffer(), it doesn't print the `-r`/`-m` displays
   * (issue #1752).
   *
   * @param {string} [moreInput='']
   * @returns {ExecutionResult|{status: 'waiting-for-input', trapType: string}}
   *   Another pause when the input runs out again.
   */
  resume(moreInput = '') {
    if (moreInput) {
      this.inputBuffer = (this.inputBuffer || '') + moreInput;
    }
    const { buildReports, userName, now } = this._resumeArgs || {};
    try {
      try {
        this.run();
      } finally {
        this.allowRuntimeDebugging = false;
      }
    } catch (e) {
      if (e instanceof InputPauseSignal) {
        return { status: 'waiting-for-input', trapType: e.trapType };
      }
      throw e;
    }
    return this.createExecutionResult({ buildReports, userName, now });
  }

  /**
   * Builds the `.lst` and `.bst` texts in memory without writing them.
   * Delegates to src/utils/reportArtifacts.js.
   *
   * @param {string} userName
   * @param {string} [inputFileName=this.inputFileName]
   * @param {Date} [now]
   * @returns {{lstContent: string, bstContent: string}}
   */
  buildReportArtifacts(userName, inputFileName = this.inputFileName, now) {
    return buildReportArtifacts({
      interpreter: this,
      userName,
      inputFileName,
      now,
    });
  }

  /**
   * The command-line entry point, `node src/core/interpreter.js <file.e> [options]`.
   * (lcc.js runs `.e` files through loadExecutableFile() and run() instead.)
   *
   * Options: `-nostats` (no `.lst`/`.bst`; when run directly the default writes
   * them), `-d` (debugger), `-L <hex>` or `-L<hex>` (load point), `--max-steps <n>`.
   * `-f` is accepted and reported as a documented deviation; other flags get a
   * warning on stderr and are ignored (issue #1375). The file must end in `.e`.
   *
   * Errors print to stderr and exit 1: no file, a second file, a non-`.e` file, an
   * unreadable file, a file not starting with `o`, and any runtime error
   * (`Runtime Error: <message>`).
   *
   * @param {string[]} [args=process.argv.slice(2)]
   */
  main(args) {
    args = args || process.argv.slice(2);

    if (args.length < 1) {
      cliErrorExit('Usage: node interpreter.js <input filename> [options]', 1);
    }

    // Parse arguments. Unknown / deviated flags are collected and reported as
    // non-blocking warnings after the loop (consistent with lcc/ilcc, #1373/#1375).
    const unknownFlags = [];
    const deviatedFlags = [];
    let i = 0;
    while (i < args.length) {
      let arg = args[i];
      if (arg.startsWith('-')) {
        // Option

        if (arg === '-nostats') {
          this.generateStats = false;
        } else if (arg === '-d') {
          this.debugMode = true;
        } else if (arg.startsWith('-L')) {
          // Load point option
          let loadPointStr = arg.substring(2);
          if (loadPointStr === '') {
            // Load point value is in the next argument
            i++;
            if (i >= args.length) {
              cliErrorExit('Error: -L option requires a value', 1);
            }
            loadPointStr = args[i];
          }
          // Parse load point value (hexadecimal)
          this.loadPoint = parseInt(loadPointStr, 16);
          if (isNaN(this.loadPoint)) {
            cliErrorExit(`Invalid load point value: ${loadPointStr}`, 1);
          }
        } else if (arg === '--max-steps') {
          i++;
          if (i >= args.length) {
            cliErrorExit('Error: --max-steps requires a value', 1);
          }
          const n = parseInt(args[i], 10);
          if (isNaN(n)) {
            cliErrorExit(`Invalid --max-steps value: ${args[i]}`, 1);
          }
          this.maxSteps = n;
        } else if (arg === '-f') {
          // Known LCCjs flag, but a deliberate no-op (LCCjs never truncates
          // listing lines) — reported as a documented deviation. (#1375/#1371)
          deviatedFlags.push('-f');
        } else {
          // Unknown flag — collect and warn after the loop, don't abort (#1375).
          unknownFlags.push(arg);
        }
      } else {
        // Assume it's the input file name
        if (!this.inputFileName) {
          this.inputFileName = arg;
          const extension = path.extname(this.inputFileName).toLowerCase();
          // Note: This is custom behavior in interpreter.js (not the official LCC)
          //       to check specifically for .e files, since the LCC interpreter is
          //       accessed by default when running .e files, or when assembling and
          //       running .a files all at once.
          if (extension !== '.e') {
            cliErrorExit('Unsupported file type for interpreter.js (expected .e)', 1);
          }
        } else {
          cliErrorExit(`Unexpected argument: ${arg}`, 1);
        }
      }
      i++;
    }

    // Report unknown / deviated flags as non-blocking warnings (#1375).
    for (const line of formatFlagDiagnostics({ unknown: unknownFlags, deviated: deviatedFlags })) {
      process.stderr.write(line + '\n');
    }

    if (!this.inputFileName) {
      cliErrorExit('No input file specified.', 1);
    }

    // this prints out when called by interpreter.js
    console.log(`Starting interpretation of ${this.inputFileName}`);

    // Open and read the executable file
    let buffer;
    try {
      buffer = readBinaryInput(this.inputFileName);
    } catch (err) {
      cliErrorExit(`Cannot open input file ${this.inputFileName}`, 1); // , err: ${err}
    }

    // Check file signature before printing any report filenames so direct CLI behavior
    // stays aligned with the pre-refactor interpreter flow.
    if (buffer[0] !== 'o'.charCodeAt(0)) {
      // `${this.inputFileName} is not a valid LCC executable file: missing 'o' signature`
      cliErrorExit(`${this.inputFileName} is not in lcc format`, 1);
    }

    // Prepare .lst and .bst file names
    const lstFileName = this.constructBSTLSTFileName(this.inputFileName, false);
    const bstFileName = this.constructBSTLSTFileName(this.inputFileName, true);
    console.log(`lst file = ${lstFileName}`);
    console.log(`bst file = ${bstFileName}`);
    console.log('====================================================== Output');

    // Run the interpreter
    try {
      this.executeBuffer(buffer, {
        inputFileName: this.inputFileName,
        loadPoint: this.loadPoint,
        allowDebugOnInfiniteLoop: true,
        maxSteps: this.maxSteps,
      });
      if (this.generateStats) {
        console.log(); // Ensure cursor moves to the next line
      }
    } catch (error) {
      if (error.message === `${this.inputFileName} is not in lcc format`) {
        // `${this.inputFileName} is not a valid LCC executable file: missing 'o' signature`
        cliErrorExit(`${this.inputFileName} is not in lcc format`, 1);
      }
      // Forward the typed error's explainKey (so --explain works for runtime errors too,
      // additive) and its id (surfaced inline under --show-err-id). Default text unchanged. (#1562)
      cliErrorExit(`Runtime Error: ${error.message}`, 1, error && error.explainKey, error && error.id);
    }

    // Generate .lst and .bst files if required
    if (this.generateStats) {
      // userName is pre-resolved by the caller (e.g. lcc.js) and set via this.userName.
      const { lstContent, bstContent } = this.buildReportArtifacts(this.userName, this.inputFileName);

      // Write the .lst and .bst files
      writeReportFiles(this.inputFileName, lstContent, bstContent);
    }
  }

  /**
   * @param {string} inputFileName
   * @param {boolean} isBST
   * @returns {string} `inputFileName` with its extension replaced by `.bst` or `.lst`.
   */
  constructBSTLSTFileName(inputFileName, isBST) {
    return constructSiblingFileName(inputFileName, isBST ? '.bst' : '.lst');
  }

  /**
   * Reads an executable from disk and loads it; used by lcc.js. The file must
   * contain an `o` and, after it, a `C` (not necessarily as the first byte;
   * loadExecutableBuffer then requires `o` first). Checks the program fits at the
   * load point before printing `Starting interpretation of <file>`; one that
   * doesn't fit throws MemoryOverflowError. Other errors print to stderr and exit 1.
   *
   * @param {string} fileName
   */
  loadExecutableFile(fileName) {
    let buffer;
    try {
      buffer = readBinaryInput(fileName);
    } catch (err) {
      cliErrorExit(`Cannot open input file ${fileName}`, 1);
    }

    // Check file signature: look for "o" followed by "C" anywhere in the buffer
    let foundO = false;
    let foundC = false;

    for (let offset = 0; offset < buffer.length; offset++) {
      const char = String.fromCharCode(buffer[offset]);

      // Look for the starting "o"
      if (!foundO && char === 'o') {
        foundO = true;
      }
      // Once "o" is found, look for the "C" as the end of the header
      else if (foundO && char === 'C') {
        foundC = true;
        break;
      }
    }

    // If either "o" or "C" was not found in the expected order, throw an error.
    // Carry the NOT_LCC_FORMAT explain key so `--explain` surfaces the "what
    // makes a file runnable" guidance here (the wording is unchanged; #1247/#1245).
    if (!foundO || !foundC) {
      cliErrorExit(`${fileName} is not a valid LCC executable file`, 1, 'NOT_LCC_FORMAT', 'int-016');
    }

    // A program that doesn't fit at the load point is rejected before the banner,
    // like LCC 6.3/6.5, which print only "Memory overflow" (#1668).
    this.checkFitsAtLoadPoint(buffer);

    // this prints out when called by lcc.js
    console.log(`Starting interpretation of ${fileName}`);

    // Load the executable into memory
    try {
      this.loadExecutableBuffer(buffer);
    } catch (error) {
      // Forward any explain key the typed error carries (e.g. BAD_EXE_HEADER on a
      // truncated/corrupt header) so `--explain` renders the block here (#1247/#1245).
      cliErrorExit(error.message, 1, error && error.explainKey, error && error.id);
    }

    this.initialMem = this.mem.slice(); // Makes a copy of the memory array
  }

  /**
   * Throws when the program's words don't fit between the load point and 0xFFFE:
   * LCC 6.3 and 6.5 reject load point + size > 0xFFFF (issue #1668). At load
   * point 0 it checks nothing. It reads the header only far enough to find the
   * code (`S`, `A`, `G` entries) and leaves any other entry for
   * loadExecutableBuffer to report.
   *
   * @param {Buffer} buffer
   * @throws {MemoryOverflowError}
   */
  checkFitsAtLoadPoint(buffer) {
    if (!this.loadPoint) return;
    let offset = 1; // past 'o'
    while (offset < buffer.length) {
      const entry = String.fromCharCode(buffer[offset++]);
      if (entry === 'C') break;
      if (entry === 'S' || entry === 'A') { offset += 2; continue; }
      if (entry === 'G') {
        offset += 2;
        while (offset < buffer.length && buffer[offset] !== 0) offset++;
        offset++;
        continue;
      }
      return; // unknown entry: loadExecutableBuffer reports it
    }
    const words = Math.floor(Math.max(0, buffer.length - offset) / 2);
    if (this.loadPoint + words > 0xFFFF) {
      throw new MemoryOverflowError('Memory overflow');
    }
  }

  /**
   * Loads an executable's bytes: reads the header (`S`, `G`, `A` entries, up to
   * `C`) into `headerLines`, copies the words to memory from the load point, sets
   * `memMax`, adds the load point to each word an `A` entry marks (as LCC 6.3 and
   * 6.5 do; issue #1687), and sets pc to load point + start address.
   *
   * @param {Buffer} buffer
   * @throws {InvalidExecutableFormatError} When the first byte isn't `o`, a header
   *   entry is cut short, or an entry type isn't `S`, `G`, `A` or `C`.
   */
  loadExecutableBuffer(buffer) {
    let offset = 0;

    // Read file signature
    if (buffer[offset++] !== 'o'.charCodeAt(0)) {
      this.raiseRuntimeError(new InvalidExecutableFormatError('Invalid file signature: missing "o"', { explainKey: 'NOT_LCC_FORMAT', id: 'int-011' }));
    }

    // Do not store the 'o' signature in headerLines

    let startAddress = 0; // Default start address
    const relocationAddresses = []; // A entries: words holding an address (#1687)

    // Read header entries until 'C' is encountered
    while (offset < buffer.length) {
      const entryChar = String.fromCharCode(buffer[offset++]);

      if (entryChar === 'C') {
        // Start of code
        // Do not store 'C' in headerLines
        break;
      } else if (entryChar === 'S') {
        // Start address entry: read two bytes as little endian
        if (offset + 1 >= buffer.length) {
          this.raiseRuntimeError(new InvalidExecutableFormatError('Incomplete start address in header', { explainKey: 'BAD_EXE_HEADER', id: 'int-012' }));
        }
        startAddress = buffer.readUInt16LE(offset);
        offset += 2;
        this.headerLines.push(`S ${startAddress.toString(16).padStart(4, '0')}`);
      } else if (entryChar === 'G') {
        // Skip 'G' entry: Read address and label
        if (offset + 1 >= buffer.length) {
          this.raiseRuntimeError(new InvalidExecutableFormatError('Incomplete G entry in header', { explainKey: 'BAD_EXE_HEADER', id: 'int-013' }));
        }
        const address = buffer.readUInt16LE(offset);
        offset += 2;
        let label = '';
        while (offset < buffer.length) {
          const charCode = buffer[offset++];
          if (charCode === 0) break;
          label += String.fromCharCode(charCode);
        }
        this.headerLines.push(`G ${address.toString(16).padStart(4, '0')} ${label}`);
      } else if (entryChar === 'A') {
        // Skip 'A' entry: Read address
        if (offset + 1 >= buffer.length) {
          this.raiseRuntimeError(new InvalidExecutableFormatError('Incomplete A entry in header', { explainKey: 'BAD_EXE_HEADER', id: 'int-014' }));
        }
        const address = buffer.readUInt16LE(offset);
        offset += 2;
        this.headerLines.push(`A ${address.toString(16).padStart(4, '0')}`);
        relocationAddresses.push(address);
      } else {
        // Skip unknown entries or handle as needed
        this.raiseRuntimeError(new InvalidExecutableFormatError(`Unknown header entry: '${entryChar}'`, { explainKey: 'BAD_EXE_HEADER', id: 'int-015' }));
      }
    }

    // Read machine code into memory starting at this.loadPoint
    let memIndex = this.loadPoint; // Start loading at loadPoint
    while (offset + 1 < buffer.length) {
      const instruction = buffer.readUInt16LE(offset);
      offset += 2;
      this.mem[memIndex++] = instruction;
    }

    this.memMax = memIndex - 1; // Last memory address used

    // Relocate: each A entry marks a word holding a program address, so add the
    // load point to it, as LCC 6.3/6.5 do (#1687). A no-op at load point 0.
    if (this.loadPoint) {
      for (const address of relocationAddresses) {
        const at = (this.loadPoint + address) & 0xFFFF;
        this.mem[at] = (this.mem[at] + this.loadPoint) & 0xFFFF;
      }
    }

    // Set PC to loadPoint + startAddress
    this.pc = (this.loadPoint + startAddress) & 0xFFFF;
  }

  /**
   * Runs until the program stops (halt, `q` in the debugger, an error) or hits
   * the step cap.
   *
   * The cap is `maxSteps` when positive; none when `maxSteps` is `Infinity` or -1
   * or `disableInfiniteLoopDetection` is set; otherwise 500,000. At the cap it sets
   * `maxStepsReached` and stops quietly, or, when canEnterInteractiveDebugger(),
   * prints `Possible infinite loop` and opens the debugger. Steps taken in the
   * debugger don't count.
   *
   * Instructions run in batches through src/core/fastcore.js when nothing needs
   * each step: `useFastCore` on, no debugger, trace or breakpoint, and `step` and
   * `storeMem` not overridden. Otherwise step() runs one at a time.
   *
   * @throws {InterpreterRuntimeError}
   */
  run() {
    this.spInitial = this.r[6];

    const DEFAULT_CAP = 500000;
    let limit;
    if (this.disableInfiniteLoopDetection) {
      limit = 0;
    } else if (this.maxSteps === Infinity || this.maxSteps === -1) {
      limit = 0;
    } else if (this.maxSteps > 0) {
      limit = this.maxSteps;
    } else {
      limit = DEFAULT_CAP;
    }

    let steps = 0;
    while (this.running) {
      // Fast path (src/core/fastcore.js): same results as calling step() in a
      // loop, used only while no debugger/trace/breakpoint/override needs each
      // step, and only below the step cap — reaching the cap is handled below
      // exactly as before. `useFastCore = false` (CLI: --plain-core) turns it off.
      if ((limit === 0 || steps < limit) && canUseFastCore(this, Interpreter)) {
        steps += runFastBatch(this, limit === 0 ? 0 : limit - steps, Interpreter);
        continue;
      }
      if (!this.debugMode && limit > 0 && ++steps > limit) {
        this.maxStepsReached = true;
        if (this.canEnterInteractiveDebugger()) {
          console.error("Possible infinite loop");
          this.debugMode = true;
        } else {
          this.running = false;
          break;
        }
      }
      this.step();
    }
  }

  /**
   * Pure instruction decode: maps a 16-bit instruction word to its field
   * breakdown. Reads only `ir` (and the pure `signExtend` helper) and writes
   * nothing to `this`, so it is deterministic and unit-testable in isolation
   * (e.g. `decode(0x1283)` yields the field set for `add r1, r2, r3`). step()
   * publishes the result onto the instance the execute* handlers read from.
   */
  decode(ir) {
    // Field positions and widths come from isa.js, shared with the assembler
    // and disassembler.
    const reg9 = field('reg9', ir);            // dr / sr / code (bits 11-9)
    const reg6 = field('reg6', ir);            // sr1 / baser (bits 8-6)
    const pcoffset9 = field('pcoffset9', ir);  // bits 8-0, sign-extended
    return {
      opcode: field('opcode', ir),             // bits 15-12
      code: reg9, dr: reg9, sr: reg9,          // bits 11-9 (three aliases)
      sr1: reg6, baser: reg6,                  // bits 8-6 (two aliases)
      sr2: field('sr2', ir),                   // bits 2-0
      bit5: field('bit5', ir),
      bit11: field('bit11', ir),
      imm5: field('imm5', ir),                 // bits 4-0, sign-extended
      pcoffset9,
      imm9: pcoffset9,                         // alias of pcoffset9
      pcoffset11: field('pcoffset11', ir),     // bits 10-0, sign-extended
      offset6: field('offset6', ir),           // bits 5-0, sign-extended
      eopcode: field('eopcode', ir),           // bits 4-0
      trapvec: field('trapvec', ir),           // bits 7-0
    };
  }

  // @todo #252:45m/DEV decomplect: lift traceMode source-emit + the post-execute register/flag diff printer (diffRegisters) out of this execution core into an observer that step() calls (step returns a delta). Blocked by #251. See #246 H1b
  /**
   * Runs one instruction: fetches the word at pc, advances pc (wrapping at
   * 0xFFFF), decodes it (cached per word unless a subclass overrides decode()),
   * and executes it. Before it: the `-t` trace line, the breakpoint check, and
   * the debugger prompt in debug mode. After it, in debug or trace mode: the
   * changed registers, NZCV and pc. Then it counts the instruction and updates
   * `maxStackSize` (0xFFFF - sp + 1, or 0 when sp is 0).
   *
   * @throws {InterpreterRuntimeError}
   */
  step() {
    // Fetch instruction
    // The pc is 16 bits: fetching the word at 0xFFFF leaves pc = 0.
    const fetchAddr = this.pc;
    this.ir = this.mem[fetchAddr];
    this.pc = (fetchAddr + 1) & 0xFFFF;
    // Decode the instruction word into a plain value (pure — writes nothing to
    // `this`), then publish those fields onto the instance the handlers read.
    // The base decode() is cached per word; a subclass that overrides decode()
    // bypasses the cache. Fields are copied one by one rather than with
    // Object.assign, which allocated a fresh object every step.
    const d = this.decode === Interpreter.prototype.decode
      ? (DECODE_CACHE[this.ir] || (DECODE_CACHE[this.ir] = this.decode(this.ir)))
      : this.decode(this.ir);
    this.opcode = d.opcode;
    this.code = d.code; this.dr = d.dr; this.sr = d.sr;
    this.sr1 = d.sr1; this.baser = d.baser; this.sr2 = d.sr2;
    this.bit5 = d.bit5; this.bit11 = d.bit11;
    this.imm5 = d.imm5; this.pcoffset9 = d.pcoffset9; this.imm9 = d.imm9;
    this.pcoffset11 = d.pcoffset11; this.offset6 = d.offset6;
    this.eopcode = d.eopcode; this.trapvec = d.trapvec;

    if (this.traceMode) {
      // Emit "  addr:   source text" before executing the instruction.
      const addr = fetchAddr;
      const entry = this.sourceMap && this.sourceMap.addressToLine.get(addr);
      const sourceLine = entry ? entry.sourceLine : '(unknown)';
      process.stdout.write(`${addr.toString(16).padStart(3, ' ')}:   ${sourceLine}\n`);
    }

    // Breakpoint check: if a breakpoint is set and current PC matches, re-enter
    // the interactive debugger (even if debugMode was disabled by 'g').
    if (this.debugBreakpoint !== null && fetchAddr === this.debugBreakpoint) {
      this.debugMode = true;
    }

    if (this.debugMode) {
      // debugMode is safe in tests: readLineFromStdin() reads from inputBuffer
      // when set, so tests can drive the debugger by pre-loading inputBuffer
      // with commands (e.g. 'q\n' to quit immediately).
      this.debug();
    }

    // Snapshot r0–r7 only when the trace/debug diff printer below will run.
    // A `bp` trap can switch debugMode on mid-instruction; it changes no
    // registers, so the printer treats a missing snapshot as "no changes".
    const prevRegs = (this.debugMode || this.traceMode) ? this.r.slice() : null;
    const prevPC = this.pc; // saves the previous PC value

    // Execute instruction
    switch (this.opcode) {
      case 0: // BR
        this.executeBR();
        break;
      case 1: // ADD
        this.executeADD();
        break;
      case 2: // LD
        this.executeLD();
        break;
      case 3: // ST
        this.executeST();
        break;
      case 4: // BL or BLR
        this.executeBLorBLR();
        break;
      case 5: // AND
        this.executeAND();
        break;
      case 6: // LDR
        this.executeLDR();
        break;
      case 7: // STR
        this.executeSTR();
        break;
      case 8: // CMP
        this.executeCMP();
        break;
      case 9: // NOT
        this.executeNOT();
        break;
      case 10: // PUSH, POP, SRL, SRA, SLL, ROL, ROR, MUL, DIV, REM, OR, XOR, MVR, SEXT
        this.executeCase10();
        break;
      case 11: // SUB
        this.executeSUB();
        break;
      case 12: // JMP/RET
        this.executeJMP();
        break;
      case 13: // MVI
        this.executeMVI();
        break;
      case 14: // LEA
        this.executeLEA();
        break;
      case 15: // TRAP
        this.executeTRAP();
        break;
      default:
        // Unreachable: opcode is (ir >> 12) & 0xF, and all 16 values (0-15) have a
        // case above. Kept as a defensive guard; the reachable UNKNOWN_OPCODE path
        // is the extended-opcode default in executeCase10() (#1245 decision A).
        this.raiseRuntimeError(new InterpreterRuntimeError(`Unknown opcode: ${this.opcode}`, { explainKey: 'UNKNOWN_OPCODE', id: 'int-002' }));
    }

    // if any registers changed or flags were set, print them out
    // traceMode uses the same diff format as debugMode but writes to stdout only
    // (not to this.output, which is reserved for program I/O in the .lst reports)
    if ((this.debugMode || this.traceMode) && this.running) {
      let regsOrFlagsOutput = '';

      for (const { i, oldVal, newVal } of (prevRegs ? diffRegisters(prevRegs, this.r) : [])) {
        const hexOld = oldVal.toString(16).padStart(1, '0');
        const hexNew = newVal.toString(16).padStart(1, '0');
        regsOrFlagsOutput += `     <r${i} = ${hexOld}/${hexNew}>`;
      }

      const [n, z, c, v] = [this.n, this.z, this.c, this.v];

      if (this.flagsSet) {
        if (regsOrFlagsOutput.trim() !== '') {
          regsOrFlagsOutput += ' '; // a 1 space inbetween regs and flags
        } else {
          regsOrFlagsOutput += '     '; // add 5 spaces to pad flags
        }
        regsOrFlagsOutput += `<NZCV = ${n}${z}${c}${v}>`;
        this.flagsSet = false; // Reset the flag set
      }

      if (this.hasJumped) {
        if (regsOrFlagsOutput.trim() === '') {
          regsOrFlagsOutput += '     '; // add 5 spaces to pad flags
        }
        regsOrFlagsOutput += `<pc = ${prevPC.toString(16)}/${this.pc.toString(16)}>`;
        this.hasJumped = false; // Reset the jump flag
      }

      if (regsOrFlagsOutput.trim() !== '') {
        if (this.debugMode) {
          this.writeDebugOutput(regsOrFlagsOutput);
        } else {
          // traceMode: stdout only — don't accumulate in this.output
          process.stdout.write(regsOrFlagsOutput + '\n');
        }
      }

    }

    this.instructionsExecuted++;

    // Track max stack size
    let sp = this.r[6];
    let stackSize = sp === 0 ? 0 : MAX_MEMORY - sp;
    if (stackSize > this.maxStackSize) {
      this.maxStackSize = stackSize;
    }
  }

  /**
   * The uppercase name of an instruction word, for the debugger prompt; names
   * come from isa.js. Two quirks are kept as they are: a trap is named by the low
   * 4 bits of its vector, and a branch's name comes from `this.code` (set by
   * step()), not from `hex`.
   *
   * @param {number} hex
   * @returns {string} Such as `ADD`, `JMP/RET`, or `Unknown(<hex>)`.
   */
  hexToMnemonic(hex) {
    // Names come from isa.js. Two long-standing quirks are kept as they are:
    //  - trap names are looked up by the low 4 bits of the vector, not 8, so a
    //    vector above 0x0F is named after its low nibble;
    //  - branch names come from this.code (published by step()), not from hex.
    const unknown = `Unknown(${hex.toString(16)})`;
    const opcode = field('opcode', hex);
    if (opcode === OPCODE_EXT >> 12) {
      const name = EXT_NAMES[field('eopcode', hex)];
      return name ? name.toUpperCase() : unknown;
    }
    if (opcode === OPCODE_TRAP >> 12) {
      const trap = TRAPS_BY_VECTOR[hex & 0x000F];
      return trap ? trap.mnemonic.toUpperCase() : unknown;
    }
    if (opcode === OPCODE_BR >> 12) {
      const name = BRANCH_NAMES[this.code];
      return name ? name.toUpperCase() : unknown;
    }
    if (opcode === OPCODE_JMP >> 12) return 'JMP/RET';
    return OPCODE_NAMES[opcode].toUpperCase();
  }


  /**
   * Formats `line: source` in hex. Has no callers in src/ or tests/ (observed
   * 2026-12-27).
   *
   * @param {number} line
   * @param {number} source
   * @returns {string}
   */
  formatDebugState(line, source) {
    return `${line.toString(16).padStart(3, ' ')}: ${source.toString(16).padStart(4, '0')}`;
  }

  /**
   * The interactive debugger, called by step() before each instruction in debug
   * mode. Prints a breakpoint banner on reaching the breakpoint, then prompts
   * `<mnemonic>>>> ` and reads a command:
   *
   * - Enter: run the step count's worth of instructions, showing each.
   * - `n` (a decimal number): set the step count to n and run.
   * - `g`: leave debug mode and run on. `q`: stop the program.
   * - `b <hex>`: set a breakpoint; `b`: cancel it.
   * - `r`: registers. `m`: all memory. `m <hex> [n]`: n words at an address.
   * - `s`: the stack. `i`: the next instruction. `h`: help.
   * - `c <reg|label|hex> <hex>`: change a register or memory word; `c` or `c x`
   *   alone prints `Missing operand` (LCC segfaults; issue #1349).
   *
   * Any other input runs this one instruction (Enter runs the step count).
   */
  debug() {
    // Address of the instruction just fetched (pc wraps at 0xFFFF).
    const addr = (this.pc - 1) & 0xFFFF;
    const mnemonic = this.hexToMnemonic(this.ir);

    // Breakpoint banner: printed once when execution stops at the breakpoint address.
    if (addr === this.debugBreakpoint) {
      this.writeDebugOutput('Breakpoint at');
      const bpEntry = this.sourceMap && this.sourceMap.addressToLine.get(addr);
      const bpText  = bpEntry ? bpEntry.sourceLine : this.mem[addr].toString(16).padStart(4, '0');
      this.writeDebugOutput(`    ${bpText}`);
      this.debugBreakpoint = null; // clear breakpoint after first hit
      this.debugRunRemaining = 0;  // a breakpoint interrupts a multi-step batch
    }

    // Mid-batch of an `integer n` / step-count run: show state and execute this
    // instruction without prompting, until the batch is exhausted. (#1349)
    if (this.debugRunRemaining > 0) {
      this.debugRunRemaining--;
      this._debugShowState(addr);
      return;
    }

    while (true) {
      process.stdout.write(`${mnemonic.toLowerCase()}>>> `);
      const { inputLine } = this.readLineFromStdin();
      const input  = inputLine.trim();
      const cmd    = input.toLowerCase();

      // ── step (empty Enter): run step-count instructions ────────────────
      if (cmd === '') {
        this.debugRunRemaining = Math.max(0, (this.debugStepCount || 1) - 1);
        this._debugShowState(addr);
        return; // execute the instruction
      }

      // ── integer n: set step count to n (decimal) and run n instructions ─
      // Oracle treats a bare number at the prompt as a decimal step count.
      if (/^\d+$/.test(input)) {
        const n = parseInt(input, 10);
        if (n > 0) {
          this.debugStepCount = n;
          this.debugRunRemaining = n - 1;
        }
        this._debugShowState(addr);
        return; // execute the first instruction of the batch
      }

      // ── quit ───────────────────────────────────────────────────────────
      if (cmd === 'q') {
        this.running = false;
        return;
      }

      // ── continue to end without further debug prompts ──────────────────
      if (cmd === 'g') {
        this.debugMode = false;
        return; // execute instruction; loop won't call debug() again
      }

      // ── breakpoint: b {addr} = set; b = cancel ────────────────────────
      if (cmd === 'b') {
        this.debugBreakpoint = null;
        continue;
      }
      const bMatch = cmd.match(/^b\s+([0-9a-f]+)$/);
      if (bMatch) {
        this.debugBreakpoint = parseInt(bMatch[1], 16);
        continue;
      }

      // ── display registers ──────────────────────────────────────────────
      if (cmd === 'r') {
        this._debugShowRegs();
        continue;
      }

      // ── display memory (m, m addr, m addr n) ──────────────────────────
      if (cmd === 'm') {
        this._debugShowAllMem();
        continue;
      }
      const mMatch = cmd.match(/^m\s+([0-9a-f]+)(?:\s+(\d+))?$/);
      if (mMatch) {
        const memAddr = parseInt(mMatch[1], 16);
        const count   = mMatch[2] ? parseInt(mMatch[2]) : 1;
        this._debugShowMem(memAddr, count);
        continue;
      }

      // ── display next instruction source text (no exec) ─────────────────
      if (cmd === 'i') {
        const entry = this.sourceMap && this.sourceMap.addressToLine.get(addr);
        const text  = entry ? entry.sourceLine : this.mem[addr].toString(16).padStart(4, '0');
        this.writeDebugOutput(`    ${text}`);
        continue;
      }

      // ── help ───────────────────────────────────────────────────────────
      if (cmd === 'h') {
        this.writeDebugOutput('hit Enter key              run step-count instructions');
        this.writeDebugOutput('integer n                  set step count to n, run');
        this.writeDebugOutput('b <label|addr> or b        set brkpt at <label|addr> or cancel brkpt');
        this.writeDebugOutput('c <regname|lab|addr> val   set <reg|loc at label|loc at addr> to val');
        this.writeDebugOutput('g                          set step count to infinity, run');
        this.writeDebugOutput('h                          help screen');
        this.writeDebugOutput('i                          display next instruction');
        this.writeDebugOutput('m                          display all memory');
        this.writeDebugOutput('m <label|label n>          display <one word|n words> at label|');
        this.writeDebugOutput('m <addr|<addr n>           display <one word|n words> at addr');
        this.writeDebugOutput('q                          quit');
        this.writeDebugOutput('r                          display all regs');
        continue;
      }

      // ── display stack (s) ──────────────────────────────────────────────
      if (cmd === 's') {
        const sp = this.r[6] & 0xFFFF;
        if (sp === 0) {
          this.writeDebugOutput('Stack empty');
        } else {
          this.writeDebugOutput('Stack:');
          for (let a = 0xFFFF; a >= sp; a--) {
            this.writeDebugOutput(`${a.toString(16).padStart(4, '0')}: ${this.mem[a].toString(16).padStart(4, '0')}`);
          }
        }
        continue;
      }

      // ── change value: c <loc> <val> ───────────────────────────────────
      // loc = register (r0-r7 / fp / sp / lr), a label, or a hex address.
      // Value is hex (like other debugger numbers). The Oracle segfaults on a
      // bare `c`; lccjs validates and prints "Missing operand" instead. (#1349)
      if (cmd === 'c' || /^c\s+\S+$/.test(cmd)) {
        this.writeDebugOutput('Missing operand');
        continue;
      }
      const cMatch = cmd.match(/^c\s+(\S+)\s+(\S+)$/);
      if (cMatch) {
        const loc    = cMatch[1];
        const rawVal = parseInt(cMatch[2], 16);
        if (Number.isNaN(rawVal)) { this.writeDebugOutput('Missing operand'); continue; }
        const val = rawVal & 0xFFFF;
        const regIdx = this._debugResolveRegister(loc);
        if (regIdx !== null) { this.r[regIdx] = val; continue; }
        const memAddr = this._debugResolveAddress(loc);
        if (memAddr !== null) { this.mem[memAddr] = val; continue; }
        this.writeDebugOutput('Error: Undefined label'); // matches the Oracle
        continue;
      }

      // ── step with state (unrecognized input, for backward compat) ───────
      this._debugShowState(addr);
      return;
    }
  }

  /**
   * @param {string} name
   * @returns {number|null} 0–7 for `r0`–`r7`, `fp`, `sp` or `lr`; otherwise null.
   */
  _debugResolveRegister(name) {
    const m = /^r([0-7])$/.exec(name);
    if (m) return parseInt(m[1], 10);
    if (name === 'fp') return 5;
    if (name === 'sp') return 6;
    if (name === 'lr') return 7;
    return null;
  }

  /**
   * Reads a debugger address: a known symbol first, then `0x` hex, then a token
   * starting with a digit as hex. A token starting with a letter that isn't a
   * symbol is an undefined label, as in LCC (issue #1349).
   *
   * @param {string} loc
   * @returns {number|null}
   */
  _debugResolveAddress(loc) {
    if (this.symbolTable && Object.prototype.hasOwnProperty.call(this.symbolTable, loc)) {
      return this.symbolTable[loc] & 0xFFFF;
    }
    if (/^0x[0-9a-f]+$/i.test(loc)) return parseInt(loc, 16) & 0xFFFF;
    if (/^[0-9][0-9a-f]*$/i.test(loc)) return parseInt(loc, 16) & 0xFFFF;
    return null;
  }

  /**
   * Prints `<addr>:     <source line>` (the word in hex when there's no source
   * map entry).
   *
   * @param {number} addr
   */
  _debugShowState(addr) {
    const entry = this.sourceMap && this.sourceMap.addressToLine.get(addr);
    const text  = entry ? entry.sourceLine : this.mem[addr].toString(16).padStart(4, '0');
    this.writeDebugOutput(`${addr.toString(16).padStart(2, ' ')}:     ${text}`);
  }

  /**
   * Prints pc, ir, NZCV and the eight registers in LCC's layout.
   */
  _debugShowRegs() {
    const nzcv = `${this.n}${this.z}${this.c}${this.v}`;
    this.writeDebugOutput(`pc = ${h4(this.pc)}  ir = ${h4(this.ir)}  NZCV = ${nzcv}`);
    this.writeDebugOutput(`r0 = ${h4(this.r[0])}  r1 = ${h4(this.r[1])}  r2 = ${h4(this.r[2])}  r3 = ${h4(this.r[3])}  `);
    this.writeDebugOutput(`r4 = ${h4(this.r[4])}  fp = ${h4(this.r[5])}  sp = ${h4(this.r[6])}  lr = ${h4(this.r[7])}  `);
  }

  /**
   * Prints each word from the load point to `memMax`.
   */
  _debugShowAllMem() {
    const base = this.loadPoint || 0;
    for (let a = base; a <= this.memMax; a++) {
      this.writeDebugOutput(`${a.toString(16).padStart(4, '0')}: ${this.mem[a].toString(16).padStart(4, '0')}`);
    }
  }

  /**
   * Prints `count` words from `addr`, wrapping at 0xFFFF.
   *
   * @param {number} addr
   * @param {number} count
   */
  _debugShowMem(addr, count) {
    for (let i = 0; i < count; i++) {
      const a = (addr + i) & 0xFFFF;
      this.writeDebugOutput(`${a.toString(16).padStart(4, '0')}: ${this.mem[a].toString(16).padStart(4, '0')}`);
    }
  }

  /**
   * `cmp sr1, sr2|imm5`: sets NZCV from sr1 - (sr2 or imm5) and stores nothing.
   * The carry differs from LCC's in some cases (issue #1721).
   */
  executeCMP() {
    if (this.bit5 === 0) {
        // Register mode
        const x = this.toSigned16(this.r[this.sr1]);
        const y = this.toSigned16(this.r[this.sr2]);
        const negY = -y;
        const sum = x + negY;
        const result = sum & 0xFFFF;
        this.setNZ(result);
        this.setCV(sum, x, negY);
    } else {
        // Immediate mode
        const x = this.toSigned16(this.r[this.sr1]);
        const y = this.toSigned16(this.imm5);
        const negY = -y;
        const sum = x + negY;
        const result = sum & 0xFFFF;
        this.setNZ(result);
        this.setCV(sum, x, negY);
    }
  }

  /**
   * Branches by pcoffset9 when the condition holds: z (brz), not z (brnz), n
   * (brn), n == z (brp), n != v (brlt), n == v and not z (brgt), c (brc/brb), or
   * always (br).
   */
  executeBR() {
    let conditionMet = false;
    switch (this.code) {
      case 0: // brz/bre
        conditionMet = this.z === 1;
        break;
      case 1: // brnz/brne
        conditionMet = this.z === 0;
        break;
      case 2: // brn
        conditionMet = this.n === 1;
        break;
      case 3: // brp
        conditionMet = this.n === this.z;
        break;
      case 4: // brlt
        conditionMet = this.n !== this.v;
        break;
      case 5: // brgt
        conditionMet = this.n === this.v && this.z === 0;
        break;
      case 6: // brc/brb
        conditionMet = this.c === 1;
        break;
      case 7: // br/bral
        conditionMet = true;
        break;
    }
    if (conditionMet) {
      this.pc = (this.pc + this.pcoffset9) & 0xFFFF;
    }
    this.hasJumped = conditionMet; // Set flag to indicate a jump/branch was executed
  }

  /**
   * The extended opcodes (opcode 10), chosen by eopcode: push, pop, the shifts and
   * rotates (count from bits 8–5), mul, div, rem, or, xor, mvr, sext.
   *
   * div and rem are signed and truncate toward zero, as in C (issue #1237); a zero
   * divisor is `Floating point exception`. An unknown eopcode is an error here,
   * where LCC 6.3 exits silently.
   *
   * @throws {InterpreterRuntimeError}
   */
  executeCase10() {
    // ct is a 4-bit shift count field (if omitted at the assembly level, it defaults to 1). 
    const ct = (this.ir >> 5) & 0xF;

    switch (this.eopcode) {
      case EOP_PUSH: // PUSH // mem[--sp] = sr
        // decrement stack pointer and store value
        this.r[6] = (this.r[6] - 1) & 0xFFFF;
        // save source register to memory at address pointed at by stack pointer
        this.storeMem(this.r[6], this.r[this.sr]);
        break;
      case EOP_POP: // POP // dr = mem[sp++];
        // load value from memory at address pointed at by stack pointer to destination
        this.r[this.dr] = this.mem[this.r[6]];
        // increment stack pointer (to deallocate stack memory)
        this.r[6] = (this.r[6] + 1) & 0xFFFF;
        break;
      /*
      The shift instructions move the contents of the source register either 
      left or right, depending on the specific instruction. The first operand 
      in a shift assembly language instruction specifies the register to be 
      shifted, while the second operand indicates the shift count, which is 
      the number of positions to shift. The shift count must be a value 
      between 0 and 15, and if it is not provided, it defaults to 1.

      The SRL (shift right logical) instruction shifts bits to the right, 
      inserting a 0 on the left to ensure the sign bit becomes 0, regardless 
      of its previous state. The SRA (shift right arithmetic) instruction 
      also shifts bits to the right but preserves the sign bit by copying it 
      into the leftmost position. The SLL (shift left logical) instruction 
      shifts bits to the left, inserting a 0 on the right. For all shift 
      instructions, the c flag is set to the last bit shifted out of the 
      register, and the n and z flags are updated to reflect the state of 
      the register after the shift. For instance, the instruction srl r1, 1
       shifts the contents of r1 one position to the right, inserting a 0 on 
       the left.
      */
      // ct=0 corner: ct-1 becomes -1; JS evaluates >> -1 as >> 31.
      // This is safe because this.r[this.sr] is a Uint16Array element (0–65535),
      // so bit 31 is always 0 → c=0, which is the correct carry for a zero-shift.
      // The value-shift operations (>>>0, >>0, <<0) are all no-ops. No guard needed.
      case EOP_SRL: // SRL
        this.c = (this.r[this.sr] >> (ct - 1)) & 1; // Store the last bit shifted out
        this.r[this.sr] = (this.r[this.sr] >>> ct); // Unsigned right shift (injects 0's from the left)
        this.setNZ(this.r[this.sr]); // Update flags
        break;
      case EOP_SRA: // SRA
        this.c = (this.r[this.sr] >> (ct - 1)) & 1; // Store the last bit shifted out
        const signBit = (this.r[this.sr] & 0x8000) ? 0xFFFF << (16 - ct) : 0; // Extend sign bit
        this.r[this.sr] = (this.r[this.sr] >> ct) | signBit; // Shift right with sign extension
        this.setNZ(this.r[this.sr]); // Update flags
        break;
      case EOP_SLL: // SLL
        this.c = (this.r[this.sr] >> (16 - ct)) & 1; // Store the last bit shifted out
        this.r[this.sr] = (this.r[this.sr] << ct) & 0xFFFF; // Logical shift left (mask to 16 bits)
        this.setNZ(this.r[this.sr]); // Update flags
        break;
      case EOP_ROL: // ROL
        this.c = (this.r[this.sr] >> (16 - ct)) & 1;
        this.r[this.sr] = (this.r[this.sr] << ct) | (this.r[this.sr] >> (16 - ct));
        this.setNZ(this.r[this.sr]);
        break;
      case EOP_ROR: // ROR
        this.c = (this.r[this.sr] >> (ct - 1)) & 1;
        this.r[this.sr] = (this.r[this.sr] >> ct) | (this.r[this.sr] << (16 - ct));
        this.setNZ(this.r[this.sr]);
        break;
      case EOP_MUL: // MUL
        this.r[this.dr] = (this.r[this.dr] * this.r[this.sr1]) & 0xFFFF;
        this.setNZ(this.r[this.dr]);
        break;
      case EOP_DIV: // DIV
        if (this.r[this.sr1] === 0) {
          this.raiseRuntimeError(new InterpreterRuntimeError('Floating point exception', { explainKey: 'DIV_BY_ZERO', id: 'int-001' })); // int-001 (registry; #1562/#1554)
        }
        // Signed 16-bit division, truncating toward zero (C semantics; oracle parity #1237).
        // Registers are Uint16Array, so operate on the signed view then mask back.
        this.r[this.dr] = Math.trunc(this.toSigned16(this.r[this.dr]) / this.toSigned16(this.r[this.sr1])) & 0xFFFF;
        this.setNZ(this.r[this.dr]);
        break;
      case EOP_REM: // REM
        if (this.r[this.sr1] === 0) {
          this.raiseRuntimeError(new InterpreterRuntimeError('Floating point exception', { explainKey: 'DIV_BY_ZERO', id: 'int-001' })); // int-001 (registry; #1562/#1554)
        }
        // Signed 16-bit remainder; result takes the sign of the dividend (C semantics; oracle parity #1237).
        this.r[this.dr] = (this.toSigned16(this.r[this.dr]) % this.toSigned16(this.r[this.sr1])) & 0xFFFF;
        this.setNZ(this.r[this.dr]);
        break;
      case EOP_OR: // OR
        this.r[this.dr] = this.r[this.dr] | this.r[this.sr1];
        this.setNZ(this.r[this.dr]);
        break;
      case EOP_XOR: // XOR
        this.r[this.dr] = this.r[this.dr] ^ this.r[this.sr1];
        this.setNZ(this.r[this.dr]);
        break;
      case EOP_MVR: // MVR
        this.r[this.dr] = this.r[this.sr1];
        break;
      case EOP_SEXT: // SEXT
        this.r[this.dr] = this.executeSEXT(this.r[this.dr], this.r[this.sr1]);
        this.setNZ(this.r[this.dr]);
        break;
      default:
        // Oracle (cuh63 6.3): silently exits (undefined behavior) for unknown eocodes.
        // LCC.js intentionally throws to surface invalid binaries rather than silently ignoring.
        this.raiseRuntimeError(new InterpreterRuntimeError(`Unknown extended opcode: ${this.eopcode}`, { explainKey: 'UNKNOWN_OPCODE', id: 'int-003' }));
    }
  }

  /**
   * `add dr, sr1, sr2|imm5`: sets NZCV. The carry is the unsigned carry out of bit
   * 15 (checked against every imm5 and 16.8 million register pairs, 2026-12-27).
   */
  executeADD() {
    if (this.bit5 === 0) {
      // Register mode
      const result = (this.r[this.sr1] + this.r[this.sr2]) & 0xFFFF;
      this.setNZ(result);
      this.setCV(result, this.r[this.sr1], this.r[this.sr2]);
      this.r[this.dr] = result;
    } else {
      // Immediate mode
      const result = (this.r[this.sr1] + this.imm5) & 0xFFFF;
      this.setNZ(result);
      this.setCV(result, this.r[this.sr1], this.imm5);
      this.r[this.dr] = result;
    }
  }

  /**
   * `sub dr, sr1, sr2|imm5`: sets NZCV, computed as sr1 + (-y). The carry differs
   * from LCC's in some cases (issue #1721).
   */
  executeSUB() {
    if (this.bit5 === 0) {
        // Register mode
        const x = this.toSigned16(this.r[this.sr1]);
        const y = this.toSigned16(this.r[this.sr2]);
        const negY = -y;
        const sum = x + negY;
        const result = sum & 0xFFFF;
        this.setNZ(result);
        this.setCV(sum, x, negY);
        this.r[this.dr] = result;
    } else {
        // Immediate mode
        const x = this.toSigned16(this.r[this.sr1]);
        const y = this.toSigned16(this.imm5);
        const negY = -y;
        const sum = x + negY;
        const result = sum & 0xFFFF;
        this.setNZ(result);
        this.setCV(sum, x, negY);
        this.r[this.dr] = result;
    }
  }

  /**
   * `and dr, sr1, sr2|imm5` (imm5 sign-extended): sets N and Z.
   */
  executeAND() {
    if (this.bit5 !== 0) {
      this.r[this.dr] = this.r[this.sr1] & this.imm5;
    } else {
      this.r[this.dr] = this.r[this.sr1] & this.r[this.sr2];
    }
    this.setNZ(this.r[this.dr]);
  }

  /**
   * `not dr, sr1`: sets N and Z.
   */
  executeNOT() {
    this.r[this.dr] = (~this.r[this.sr1]) & 0xFFFF;
    this.setNZ(this.r[this.dr]);
  }

  /**
   * `ld dr, label`: loads the word at pc + pcoffset9. Sets no flags.
   */
  executeLD() {
    const address = (this.pc + this.pcoffset9) & 0xFFFF;
    this.r[this.dr] = this.mem[address];
  }

  /**
   * Writes one memory word. Every store at run time (st, str, push, the input
   * traps) goes through here, so a subclass can watch them: the interactive
   * debugger overrides it to log old values for stepping backward, anywhere in
   * memory (issue #1085). Loading the program writes memory directly instead.
   *
   * @param {number} address
   * @param {number} value
   */
  storeMem(address, value) {
    this.mem[address] = value;
  }

  /**
   * `st sr, label`: stores at pc + pcoffset9 and raises `memMax` to that address
   * when higher (str and push don't).
   */
  executeST() {
    const address = (this.pc + this.pcoffset9) & 0xFFFF;
    this.storeMem(address, this.r[this.sr]);
    if (address > this.memMax) this.memMax = address;
  }

  /**
   * `mvi dr, imm9`: sets no flags.
   */
  executeMVI() {
    this.r[this.dr] = this.imm9;
  }

  /**
   * `lea dr, label`: dr = pc + pcoffset9. Sets no flags.
   */
  executeLEA() {
    this.r[this.dr] = (this.pc + this.pcoffset9) & 0xFFFF;
  }

  /**
   * `ldr dr, baser, offset6`: loads the word at baser + offset6.
   */
  executeLDR() {
    const address = (this.r[this.baser] + this.offset6) & 0xFFFF;
    this.r[this.dr] = this.mem[address];
  }

  /**
   * `str sr, baser, offset6`: stores at baser + offset6.
   */
  executeSTR() {
    const address = (this.r[this.baser] + this.offset6) & 0xFFFF;
    this.storeMem(address, this.r[this.sr]);
  }

  /**
   * `jmp baser, offset6` (and `ret`): pc = baser + offset6.
   */
  executeJMP() {
    this.pc = (this.r[this.baser] + this.offset6) & 0xFFFF;
    this.hasJumped = true; // Set flag to indicate a jump was executed
  }

  /**
   * `bl label` (bit 11 set): lr = pc, pc += pcoffset11. `blr baser, offset6`:
   * lr = pc, pc = baser + offset6.
   */
  executeBLorBLR() {
    if (this.bit11 !== 0) {
      // BL (Branch and Link)
      this.r[7] = this.pc;
      this.pc = (this.pc + this.pcoffset11) & 0xFFFF;
    } else {
      // BLR (Branch and Link Register)
      this.r[7] = this.pc;
      this.pc = (this.r[this.baser] + this.offset6) & 0xFFFF;
    }
    this.hasJumped = true; // Set flag to indicate a jump was executed
  }

  /**
   * `sout`: writes the 0-terminated string at the address in sr, in one write
   * (one write per character was slow through the CLI).
   */
  executeSOUT() {
    let address = this.r[this.sr];
    let charCode = this.mem[address];
    let text = '';
    while (charCode !== 0) {
      text += String.fromCharCode(charCode);
      address = (address + 1) & 0xFFFF;
      charCode = this.mem[address];
    }
    if (text !== '') this.writeOutput(text);
  }

  /**
   * Reads one line of input for din, hin, sin and the debugger prompt.
   *
   * From `inputBuffer` first (CRLF read as LF), echoed when `echoInput` is on.
   * After a non-empty line, its line ending is left at the front of the buffer
   * for a following `ain`, as LCC does; executeSIN() skips it. When the buffer is empty: with `pauseOnInput`,
   * backs pc up to the trap and throws InputPauseSignal; with `readStdin` off,
   * returns end-of-file; otherwise reads the real stdin byte by byte, waiting
   * rather than spinning when no data is ready yet.
   *
   * @returns {{inputLine: string, isSimulated: boolean, isEOF?: boolean}}
   *   `isSimulated` is true when the line came from `inputBuffer`.
   * @throws {InputPauseSignal}
   */
  readLineFromStdin() {
    if (this.inputBuffer && this.inputBuffer.length > 0) {
      // Use the inputBuffer to simulate user input
      this.inputBuffer = this.inputBuffer.replace(/\r\n/g, '\n');
      const newlineIndex = this.inputBuffer.indexOf('\n');
      let inputLine = '';
      if (newlineIndex !== -1) {
        inputLine = this.inputBuffer.slice(0, newlineIndex);
        this.inputBuffer = newlineIndex > 0
          ? this.inputBuffer.slice(newlineIndex)
          : this.inputBuffer.slice(newlineIndex + 1);
      } else {
        inputLine = this.inputBuffer;
        this.inputBuffer = '';
      }
      // Echo the simulated input back to output and stdout (gated by echoInput;
      // the test-runner disables it so an autograder captures only the program's
      // own output, not its echoed input, #1328).
      ///// this.writeOutput(inputLine + '\n');
      if (this.echoInput) this.writeOutput(inputLine);
      return { inputLine, isSimulated: true };
    } else if (this._pauseOnInput) {
      // Back up PC so the TRAP instruction re-executes after resume().
      this.pc--;
      const trapType = { 7: 'din', 8: 'hin', 10: 'sin' }[this.trapvec] ?? 'din';
      throw new InputPauseSignal(trapType);
    } else if (!this._readStdin) {
      // Same result as a real stdin at end-of-file.
      return { inputLine: '', isSimulated: false, isEOF: true };
    } else {
      // Original code for reading from stdin
      let input = '';
      let buffer = Buffer.alloc(1);
      let fd = process.stdin.fd;

      while (true) {
        try {
          let bytesRead = fs.readSync(fd, buffer, 0, 1, null);
          if (bytesRead === 0) {
            return { inputLine: '', isSimulated: false, isEOF: true };
          }
          let char = buffer.toString('utf8');
          
          // If it's a UNIX newline, put it back for ain to read (OG LCC parity).
          if (char === '\n') {
            this.inputBuffer = '\n' + (this.inputBuffer || '');
            break;
          }

          // If it's '\r', check whether the next char is '\n'.
          if (char === '\r') {
            const nextBytes = fs.readSync(fd, buffer, 0, 1, null);
            if (nextBytes > 0) {
              const nextChar = buffer.toString('utf8', 0, nextBytes);
              // If nextChar is not '\n', we treat this '\r' as a line terminator
              // and the nextChar is actually the start of the next line.
              if (nextChar !== '\n') {
                input += nextChar; // Or handle it differently if you prefer
              }
            }
            break;
          }

          input += char;
        } catch (err) {
          if (err.code === 'EAGAIN') {
            // A non-blocking stdin pipe with no data yet: wait, then retry,
            // instead of spinning a CPU core.
            waitForStdin();
            continue;
          } else {
            throw err;
          }
        }
      }
      input = input.replace(/\r$/, '');
      return { inputLine: input, isSimulated: false };
    }
  }

  /**
   * Reads one character for `ain`, from `inputBuffer` first (echoed with a line
   * ending when `echoInput` is on), then as readLineFromStdin() does.
   *
   * @returns {{char: string, isSimulated: boolean, isEOF?: boolean}}
   * @throws {InputPauseSignal}
   */
  readCharFromStdin() {
    if (this.inputBuffer && this.inputBuffer.length > 0) {
      let ainChar = this.inputBuffer.charAt(0);
      this.inputBuffer = this.inputBuffer.slice(1);
      // Echo the simulated input back to output and stdout (gated by echoInput, #1328)
      if (this.echoInput) this.writeOutput(ainChar + newline);
      return { char: ainChar, isSimulated: true };
    } else if (this._pauseOnInput) {
      this.pc--;
      throw new InputPauseSignal('ain');
    } else if (!this._readStdin) {
      // Same result as a real stdin at end-of-file.
      return { char: '', isSimulated: false, isEOF: true };
    } else {
      // Read one character from stdin
      let ainBuffer = Buffer.alloc(1);
      let fd = process.stdin.fd;
      let ainBytesRead = 0;

      // Keep trying to read until we get a character
      while (ainBytesRead === 0) {
        try {
          ainBytesRead = fs.readSync(fd, ainBuffer, 0, 1, null);
          if (ainBytesRead === 0) {
            return { char: '', isSimulated: false, isEOF: true };
          }
        } catch (err) {
          if (err.code === 'EAGAIN') {
            waitForStdin(); // no data yet: wait, then retry (see readLineFromStdin)
            continue;
          } else {
            throw err;
          }
        }
      }

      // If we got here, we successfully read a character
      let ainChar = ainBuffer.toString('utf8');
      return { char: ainChar, isSimulated: false };
    }
  }

  /**
   * `sin sr`: reads a line into memory at the address in sr, 0-terminated.
   * End of input is `sin: unexpected EOF on stdin`.
   *
   * @throws {InterpreterRuntimeError}
   */
  executeSIN() {
    // Skip a leading '\n' left by the previous line-read trap for ain parity.
    // The debug prompt also uses readLineFromStdin and intentionally sends '\n'
    // as an empty-Enter step command, so this skip must live here rather than
    // in readLineFromStdin itself.
    if (this.inputBuffer && this.inputBuffer.startsWith('\n')) {
      this.inputBuffer = this.inputBuffer.slice(1);
    }
    let address = this.r[this.sr];
    // Destructure isEOF so we can throw consistently with din/hin/ain.
    let { inputLine: input, isSimulated, isEOF } = this.readLineFromStdin();

    if (isEOF) {
      this.raiseRuntimeError(new InterpreterRuntimeError('sin: unexpected EOF on stdin', { explainKey: 'EOF_ON_STDIN', id: 'int-004' }));
    }

    for (let i = 0; i < input.length; i++) {
      this.storeMem(address, input.charCodeAt(i));
      address = (address + 1) & 0xFFFF;
    }
    // Null-terminate the string
    this.storeMem(address, 0);

    // add newline here if input is simulated (the echoed "Enter"); gated by
    // echoInput so the test-runner's autograder captures only program output (#1328)
    if (isSimulated) {
      if (this.echoInput) this.writeOutput(newline);
    } else //// else, add input to the output buffer w/ newline delimeter
    {
      this.output += input + newline;
    }
  }

  /**
   * The `m` trap: writes each word from address 0 (not the load point, unlike
   * `-m`) to `memMax`.
   */
  executeM() {
    // One write for the whole dump (see executeSOUT).
    let text = '';
    for (let addr = 0; addr <= this.memMax; addr++) {
      const content = this.mem[addr];
      text += `${addr.toString(16).padStart(4, '0')}: ${content.toString(16).padStart(4, '0')}${newline}`;
    }
    if (text !== '') this.writeOutput(text);
  }

  /**
   * The `r` trap: writes pc, ir, NZCV and the registers. `ir` is the word at pc,
   * which is the next instruction, not the trap; LCC 6.3 and 6.5 print the same
   * (observed 2026-12-27).
   */
  executeR() {
    const pcStr = this.pc.toString(16).padStart(4, '0');
    const irValue = this.mem[(this.pc) & 0xFFFF];
    const irStr = irValue.toString(16).padStart(4, '0');
    const nzcvStr = `${this.n}${this.z}${this.c}${this.v}`.padStart(4, '0');
    let output = `pc = ${pcStr}  ir = ${irStr}  NZCV = ${nzcvStr}${newline}`;
    // First line: r0 to r3
    for (let i = 0; i <= 3; i++) {
      const regStr = this.r[i].toString(16).padStart(4, '0');
      output += `r${i} = ${regStr}  `;
    }
    output += newline;
    // Second line: r4, fp, sp, lr
    const r4Str = this.r[4].toString(16).padStart(4, '0');
    const fpStr = this.r[5].toString(16).padStart(4, '0');
    const spStr = this.r[6].toString(16).padStart(4, '0');
    const lrStr = this.r[7].toString(16).padStart(4, '0');
    output += `r4 = ${r4Str}  fp = ${fpStr}  sp = ${spStr}  lr = ${lrStr}  ${newline}`;
    this.writeOutput(output);
  }

  /**
   * The `s` trap: writes `Stack empty` when sp is where it was when the run
   * started, otherwise each word from sp to 0xFFFF, marking fp.
   */
  executeS() {
    let sp = this.r[6];
    let fp = this.r[5];

    if (sp === this.spInitial) {
      this.writeOutput(`Stack empty${newline}`);
      return;
    } else {
      // One write for the whole dump (see executeSOUT).
      let text = `Stack:${newline}`;
      for (let addr = sp; addr < MAX_MEMORY; addr++) {
        let value = this.mem[addr];
        let addrStr = addr.toString(16).padStart(4, '0');
        let valueStr = value.toString(16).padStart(4, '0');
        let line = `${addrStr}: ${valueStr}`;
        if (addr === fp) {
          line += ' <--- fp';
        }
        text += line + newline;
      }
      this.writeOutput(text);
    }
  }

  /**
   * The `bp` trap. Without `allowRuntimeDebugging` it's an error (`software
   * breakpoint`). Otherwise it writes `software breakpoint` and, when
   * canEnterInteractiveDebugger(), opens the debugger.
   *
   * @throws {InterpreterRuntimeError}
   */
  handleSoftwareBreakpoint() {
    const breakpointMessage = `software breakpoint${newline}`;

    if (!this.allowRuntimeDebugging) {
      this.raiseRuntimeError(new InterpreterRuntimeError('software breakpoint', { id: 'int-009' }));
      return;
    }

    this.writeOutput(breakpointMessage);

    if (this.canEnterInteractiveDebugger()) {
      this.debugMode = true;
    }
  }


  /**
   * Writes a debugger line to `process.stdout` (not the `write` sink) with a
   * line ending, and adds `message` to `output` without one.
   */
  writeDebugOutput(message) {
    process.stdout.write(message + "\n");
    this.output += message;
  }

  /**
   * Writes program output to the `write` sink and adds it to `output`.
   *
   * @param {string} message
   */
  writeOutput(message) {
    this._write(message);
    this.output += message;
  }

  /**
   * Writes dout, udout, hout and aout output to the `write` sink, with a line
   * ending in debug mode only. Overridden by the interactive debugger.
   *
   * @param {string} message
   */
  writeDebugOutputOrElse(message) {
    if(this.debugMode) {
      this._write(message + "\n");
    } else {
      this._write(message);
    }
    this.output += message;
  }

  /**
   * Runs a trap by vector: halt, nl, dout, udout, hout (`-x` pads it to 4 digits),
   * aout, sout, din, hin, ain, sin, m, r, s, bp; sound (0xF8) only with
   * `--sounds-on`. din and hin skip blank lines and re-prompt on a bad number
   * (`Invalid dec constant. Re-enter:`, `Invalid hex constant. Re-enter:`); end
   * of input is an error. Any other
   * vector prints `Error on line 0 of <file>` and a blank line to stderr, then
   * raises `Trap vector out of range`.
   *
   * @throws {InterpreterRuntimeError}
   */
  executeTRAP() {
    switch (this.trapvec) {
      case 0: // HALT
        this.running = false;
        break;
      case 1: // NL
        this.writeOutput(newline);
        break;
      case 2:// DOUT
        let value = this.r[this.sr];
        // Convert unsigned 16-bit to signed 16-bit
        if (value & 0x8000) {
          value -= 0x10000;
        }
        const doutStr = `${value}`;
        this.writeDebugOutputOrElse(doutStr);
        break;
      case 3: // UDOUT
        // print as unsigned decimal
        const udoutStr = `${this.r[this.sr] & 0xFFFF}`;
        this.writeDebugOutputOrElse(udoutStr);
        break;
      case 4: // HOUT
        // print as hexadecimal; -x flag (options.hexOutput) forces 4-digit zero-padded output
        const houtRaw = this.r[this.sr].toString(16).toLowerCase();
        const houtStr = this.options.hexOutput ? houtRaw.padStart(4, '0') : houtRaw;
        this.writeDebugOutputOrElse(houtStr);
        break;
      case 5: // AOUT
        // print as ASCII character
        const aoutChar = String.fromCharCode(this.r[this.sr] & 0xFF);
        this.writeDebugOutputOrElse(aoutChar);
        break;
      case 6: // SOUT
        // print string at address
        this.executeSOUT();
        if(this.debugMode) {
          this.writeDebugOutput("");
        }
        break;
      case 7: // DIN
        while (true) {
          let { inputLine: dinInput, isSimulated, isEOF } = this.readLineFromStdin();

          if (isEOF) {
            this.raiseRuntimeError(new InterpreterRuntimeError('din: unexpected EOF on stdin', { explainKey: 'EOF_ON_STDIN', id: 'int-005' }));
          }
          if (dinInput.trim() === '') {
            continue;
          }

          let dinValue = parseInt(dinInput, 10);
          if (isNaN(dinValue)) {
            const errorMsg = `Invalid dec constant. Re-enter:${newline}`;
            this.writeOutput(errorMsg);
            continue;
          } else {
            this.r[this.dr] = dinValue & 0xFFFF;
            // No need to echo input here; already handled in readLineFromStdin()
            //// unless input is simulated
            if (isSimulated) {
              this.writeOutput(newline);
            } else {
              // add input to the output buffer w/ newline delimeter
              this.output += dinInput + newline;
            }
            break;
          }
        }
        break;
      case 8: // HIN
        while (true) {
          let { inputLine: hinInput, isSimulated, isEOF: hinEOF } = this.readLineFromStdin();

          if (hinEOF) {
            this.raiseRuntimeError(new InterpreterRuntimeError('hin: unexpected EOF on stdin', { explainKey: 'EOF_ON_STDIN', id: 'int-006' }));
          }
          if (hinInput.trim() === '') {
            continue;
          }

          let hinValue = parseInt(hinInput, 16);
          if (isNaN(hinValue)) {
            const errorMsg = `Invalid hex constant. Re-enter:${newline}`;
            this.writeOutput(errorMsg);
            continue;
          } else {
            this.r[this.dr] = hinValue & 0xFFFF;
            // No need to echo input here; already handled in readLineFromStdin()
            //// unless input is simulated
            if (isSimulated) {
              this.writeOutput(newline);
            } else {
              this.output += hinInput + newline;
            }
            break;
          }
        }
        break;
      case 9: // AIN
        let { char: ainChar, isSimulated, isEOF: ainEOF } = this.readCharFromStdin();
        if (ainEOF) {
          this.raiseRuntimeError(new InterpreterRuntimeError('ain: unexpected EOF on stdin', { explainKey: 'EOF_ON_STDIN', id: 'int-007' }));
        }
        this.r[this.dr] = ainChar.charCodeAt(0);
        // No need to echo input here; already handled in readCharFromStdin()
        break;
      case 10: // SIN
        // read a line of input from the user
        this.executeSIN();
        break;
      case 11: // m
        this.executeM();
        break;
      case 12: // r
        this.executeR();
        break;
      case 13: // s
        this.executeS();
        break;
      case 14: // bp
        this.handleSoftwareBreakpoint();
        break;
      case TRAP_SOUND: // sound (0xF8) — gated behind --sounds-on (#1504); LCC+ has it natively
        if (this.soundsOn) {
          this.executeSound();
          break;
        }
        // falls through: with --sounds-on off, 0xF8 stays an unknown core trap
      default:
        // `Unknown TRAP vector: ${this.trapvec}`
        console.error(`Error on line 0 of ${this.inputFileName}`);
        console.error();
        this.raiseRuntimeError(new InterpreterRuntimeError('Trap vector out of range', { explainKey: 'TRAP_VECTOR_RANGE', id: 'int-008' })); // : ${this.trapvec}
    }
  }

  /**
   * The sound trap (with `--sounds-on`): plays the slot named by sr (the literal
   * form) or by the value in r[sr], through the shared SoundEngine, which falls
   * back to the ASCII bell (issue #1504).
   */
  executeSound() {
    const slotIndex = (this.ir & TRAP_SOUND_LITERAL_FLAG) ? this.sr : this.r[this.sr];
    soundEngine.playSlot(slotIndex);
  }

  /**
   * @param {number} value
   * @returns {number} The low 16 bits as a signed number, -32768..32767.
   */
  toSigned16(value) {
    value &= 0xFFFF; // Ensure 16-bit value
    if (value & 0x8000) {
        return value - 0x10000; // Convert to negative value
    } else {
        return value;
    }
  }

  /**
   * Sets N and Z from a 16-bit result and marks the flags as changed for the
   * debugger's display.
   *
   * @param {number} value
   */
  setNZ(value) {
    this.flagsSet = true; // Set the flag set indicator
    value = this.toSigned16(value);
    if (value < 0) {
        this.n = 1;
        this.z = 0;
    } else if (value === 0) {
        this.n = 0;
        this.z = 1;
    } else {
        this.n = 0;
        this.z = 0;
    }
  }

  /**
   * Sets C and V for `x + y` = `sum` (each read as signed 16-bit). V: x and y
   * have the same sign and `sum` doesn't. C: 1 when both are negative, 0 when
   * both aren't, else 1 when `sum` isn't negative. Called with `-y` for sub and
   * cmp (issue #1721).
   *
   * @param {number} sum
   * @param {number} x
   * @param {number} y
   */
  setCV(sum, x, y) {
    this.flagsSet = true; // Set the flag set indicator
    // Convert values to signed 16-bit integers
    sum = this.toSigned16(sum);
    x = this.toSigned16(x);
    y = this.toSigned16(y);

    // Initialize flags
    this.c = 0;
    this.v = 0;

    // Carry flag logic
    if (x >= 0 && y >= 0) {
        this.c = 0;
    } else if (x < 0 && y < 0) {
        this.c = 1;
    } else if (sum >= 0) {
        this.c = 1;
    } else {
        this.c = 0;
    }

    // Overflow flag logic
    if ((x < 0 && y >= 0) || (x >= 0 && y < 0)) {
        this.v = 0;
    } else if ((sum < 0 && x >= 0) || (sum >= 0 && x < 0)) {
        this.v = 1;
    } else {
        this.v = 0;
    }
  }

  /**
   * Sign-extends the low `bitWidth` bits, returning a negative number when the
   * sign bit is set. Has no callers in src/ or tests/; decode() uses isa.js's
   * field() (observed 2026-12-27).
   *
   * @param {number} value
   * @param {number} bitWidth
   * @returns {number}
   */
  signExtend(value, bitWidth) {
    const signBit = 1 << (bitWidth - 1);
    const mask = (1 << bitWidth) - 1;
    value = value & mask; // Mask the value to the specified bit width
    if (value & signBit) {
        // Negative number, extend the sign bits
        value |= ~mask;
    }
    return value;
  }

  /**
   * Sign-extends `value & mask` from the mask's highest set bit, for sext
   * selectors above 0x0F.
   *
   * @param {number} value
   * @param {number} mask
   * @returns {number} A 16-bit word; 0 when the mask is 0.
   */
  signExtendMaskedValue(value, mask) {
    value &= 0xFFFF;
    mask &= 0xFFFF;

    if (mask === 0) {
      return 0;
    }

    const signBit = 1 << (31 - Math.clz32(mask));
    let result = value & mask;

    if (result & signBit) {
      result |= ~mask;
    }

    return result & 0xFFFF;
  }

  /**
   * The value of `sext`. Selectors 0–15 use the table LCC 6.3 matches (the low 5
   * bits of `value` index it); larger selectors act as masks.
   *
   * @param {number} value
   * @param {number} fieldSelector The sr1 register's value.
   * @returns {number}
   */
  executeSEXT(value, fieldSelector) {
    value &= 0xFFFF;
    fieldSelector &= 0xFFFF;

    // Oracle demoU-style field selectors 0..15 follow a dedicated field-number
    // mapping rather than the raw mask behavior used by larger masks such as 0x1f.
    if (fieldSelector <= 0x0F) {
      return SEXT_PARITY_TABLE[fieldSelector][value & 0x1F];
    }

    return this.signExtendMaskedValue(value, fieldSelector);
  }

  /**
   * Stops the run and throws `error` (wrapped in InterpreterRuntimeError when
   * it isn't an Error). With `-v`, first prints a context line to stderr; today
   * that line names the next instruction and prints the registers as 0s
   * (issue #1751).
   *
   * @param {*} error
   * @returns {never}
   * @throws {Error}
   */
  raiseRuntimeError(error) {
    this.running = false;

    if (!(error instanceof Error)) {
      error = new InterpreterRuntimeError(String(error));
    }

    if (this.verboseModeOn) {
      const pc = `PC=0x${(this.pc || 0).toString(16).padStart(4, '0')}`;
      const regs = this.r
        ? this.r.map((v, i) => `r${i}=0x${(v || 0).toString(16).padStart(4, '0')}`).join(' ')
        : '';
      const mapEntry = this.sourceMap && this.sourceMap.addressToLine &&
        this.sourceMap.addressToLine.get(this.pc);
      const srcLine = mapEntry
        ? ` | line ${mapEntry.lineNumber}: ${mapEntry.sourceLine.trim()}`
        : '';
      console.error(`[interpreter] ${pc} ${regs}${srcLine}`);
    }

    throw error;
  }
}

// Instantiate and run the interpreter if this script is run directly
if (require.main === module) {
  const interpreter = new Interpreter();
  interpreter.generateStats = true; // Set to generate .lst and .bst files
  interpreter.main();
}

module.exports = Interpreter;
