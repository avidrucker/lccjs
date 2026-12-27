#!/usr/bin/env node

// assembler.js
// LCC.js Assembler

/*
 * The Assembler class performs a two-pass assembly process:
 * Pass 1: Parses the source lines, builds the symbol table, and handles labels.
 * Pass 2: Generates machine code based on the symbol table and source lines.
*/

const fs = require('fs');
const path = require('path');
const { buildReportArtifacts } = require('../utils/reportArtifacts');
const {
  constructSiblingFileName,
  lccOutputName,
  readTextInput,
  writeReportFiles,
} = require('../utils/fileArtifacts');
const { AssemblerError } = require('../utils/errors');
const {
  OPCODE_BL: OP_BL, OPCODE_CMP: OP_CMP, OPCODE_EXT: OP_EXT, OPCODE_JMP: OP_JMP,
  OPCODE_MVI: OP_MVI, OPCODE_TRAP: OP_TRAP, EOP_MVR,
} = require('./constants');
const { put, INSTRUCTIONS, BRANCH_CODES } = require('./isa');
// ISA rows by mnemonic (cea reuses the add row).
const ISA_ROW = Object.fromEntries(INSTRUCTIONS.map((row) => [row.mnemonic, row]));
// For each operand form, how to make an instance's encoder for a row.
const FORM_ENCODERS = {
  branch:      (a, row) => (ops) => a.assembleBR(row.mnemonic, ops),
  move:        (a, row) => (ops) => a.assembleMOV(row.mnemonic, ops),
  alu3:        (a, row) => (ops) => a.assembleAluThree(row, ops),
  cmp:         (a) => (ops) => a.assembleCMP(ops),
  regPair:     (a, row) => (ops) => a.assembleRegPair(row, ops),
  shift:       (a, row) => (ops) => a.assembleShift(row, ops),
  stack:       (a, row) => (ops) => a.assembleStack(row, ops),
  pcRel9:      (a, row) => (ops) => a.assemblePcRel9(row, ops),
  memOffset6:  (a, row) => (ops) => a.assembleMemOffset6(row, ops),
  cea:         (a) => (ops) => a.assembleCEA(ops),
  bl:          (a) => (ops) => a.assembleBL(ops),
  baseOffset6: (a, row) => (ops) => a.assembleBaseOffset6(row, ops),
  ret:         (a) => (ops) => a.assembleRET(ops),
  // halt and nl take no operand: their machine word is a constant.
  trap:        (a, row) => (row.constant
    ? (_ops) => OP_TRAP | put('trapvec', row.vector)
    : (ops) => a.assembleTrap(ops, row.vector)),
};
const CORE_TABLE_SPEC = INSTRUCTIONS.map((row) => {
  const bind = FORM_ENCODERS[row.form];
  if (!bind) throw new Error(`isa.js row '${row.mnemonic}' has unknown form '${row.form}'`);
  return { row, bind };
});

const { fatalExit, cliErrorExit } = require('../utils/cliExit');
const { suggestClosest } = require('../utils/suggest');
const { formatExplanation } = require('../utils/explanations');
const { lookupErrorId } = require('../utils/errorIds');
const { isBinaryLiteralForm, parseBinaryLiteral } = require('../utils/binaryLiteral');

/**
 * Set to false to match original LCC behavior of reporting only
 * a single error at a time.
 *
 * NOTE: this is an ASSEMBLER-ONLY switch. The linker has no equivalent —
 * `Linker.error()` always throws on the first error (unconditional fail-fast).
 * Flipping this to `true` would make the assembler collect-and-continue while
 * the linker keeps aborting, diverging the two halves from each other AND from
 * the oracle's one-error-at-a-time reporting. See docs/project-gotchas.md §9.
 *  */
const REPORT_MULTI_ERRORS = false;

class Assembler {
  constructor() {
    /**
     * Genuinely constant / built-once configuration. These are NOT per-run
     * state, so resetAssemblyState() deliberately leaves them untouched.
     *
     * defaultLoadPoint: the fixed default for loadPoint (always 0; reset reads
     *   it, so it must be assigned BEFORE the resetAssemblyState() call below).
     * _instructionTable: the core mnemonic dispatch table, built once.
     */
    this.defaultLoadPoint = 0;
    this._instructionTable = this._buildCoreTable();

    // Every per-run field is initialized in ONE place — resetAssemblyState() —
    // so the constructor and the reset path cannot drift apart and leak a prior
    // run's value into a reused instance. That dual-list drift was the root
    // cause of #1238 (listingLoadPoint) and #1277 (verbose/explain/userName);
    // see #1423. The field-by-field docs live on resetAssemblyState().
    this.resetAssemblyState();
  }

  _buildCoreTable() {
    // One entry per row of INSTRUCTIONS (src/core/isa.js), in its order. The
    // row's form picks the encoder (resolved once, in CORE_TABLE_SPEC); the
    // row itself carries the opcode, eopcode, trap vector or condition code.
    const table = {};
    for (let i = 0; i < CORE_TABLE_SPEC.length; i++) {
      const { row, bind } = CORE_TABLE_SPEC[i];
      table[row.mnemonic] = { encoder: bind(this, row), operandShape: row.shape };
    }
    return table;
  }



  /**
   * Adds the given address to the adjustmentEntries array if it is not already included.
   *
   * @param {number} address - The address to be added to the adjustmentEntries array.
   */
  handleAdjustmentEntry(address) {
    if (!this.adjustmentEntries.includes(address)) {
      this.adjustmentEntries.push(address);
    }
  }

  // Reset all per-run assembler state so the core logic can be reused
  // without depending on a fresh class instance or any filesystem setup.
  resetAssemblyState() {
    this.symbolTable = {};
    this.locCtr = 0;
    this.lineNum = 0;
    this.sourceLines = [];
    this.errorFlag = false;
    this.pass = 1;
    this.labels = new Set();
    this.errors = [];
    this.outputBuffer = [];
    // File naming is per-run input (set by lcc.js / the assembleSource options).
    // Cleared here so a reused instance does not carry a prior run's names; the
    // assembleSource() destructuring captures the option defaults BEFORE calling
    // this reset, so the re-supplied values survive. Previously these were only
    // initialized in the constructor — the asymmetry #1423 closed.
    this.inputFileName = '';
    this.outputFileName = '';
    this.outFile = null;
    this.listing = [];
    this.loadPoint = this.defaultLoadPoint;
    // listingLoadPoint is a per-run display offset (the -l<hex> value). It is
    // cleared here so a reused instance does not leak a prior run's -l into a
    // later assembly; callers (CLI/in-memory) re-supply it via the
    // assembleSource() listingLoadPoint option. (#1238)
    this.listingLoadPoint = 0;
    // Caller-provided display/identity config (set by lcc.js before main()):
    // verbose/explain flags and the resolved userName. Like listingLoadPoint,
    // these are per-run inputs, not derived state — cleared here so a reused
    // instance does not leak a prior run's value, and re-applied per-call via
    // the assembleSource() options below (default off / null). main() threads
    // the CLI-wired values through those options so they survive this reset.
    // (#1277, identical shape to the #1238 listingLoadPoint fix)
    this.verboseModeOn = false;
    this.explainModeOn = false;
    this.showErrIdOn = false;   // #1552: inline error IDs via --show-err-id
    this.userName = null;
    this.programSize = 0;
    this.startLabel = null;
    this.startAddress = null;
    this.isObjectModule = false;
    this.globalLabels = new Set();
    this.externLabels = new Set();
    this.externalReferences = [];
    this.adjustmentEntries = [];
    this.throwOnAssemblyError = false;
    this.sourceMap = null;
  }

  createAssemblyError(message, exitCode = 1) {
    const error = new AssemblerError(message);
    error.exitCode = exitCode;
    return error;
  }

  /**
   * Validates the raw source line length before any comment stripping or tokenization.
   * The 300-character limit counts the raw line including comments — confirmed correct
   * by the #244 oracle probe (docs/research/line-length-limit.md): OG LCC has no
   * length diagnostic and instead silently splits lines past its 298-char buffer,
   * parsing the overflow as bogus source. This explicit cap is an intentional,
   * fail-fast deviation (docs/parity_deviations.md BY DESIGN #7), not a port of an
   * oracle limit; keeping 300 over the oracle's 298 is deliberate.
   *
   * @param {string} line - The raw source line.
   */
  validateLineLength(line) {
    if (line.length > 300) {
      this.abortAssembly('Line exceeds maximum length of 300 characters', 1);
    }
  }

  abortAssembly(message, code = 1) {
    if (this.throwOnAssemblyError) {
      throw this.createAssemblyError(message, code);
    }

    fatalExit(message, code);
  }

  // Capture the current in-memory assembly state in a structured result so
  // callers can consume assembled output without depending on instance mutation.
  createAssemblyResult({ buildReports = false, userName, includeComments = false, now } = {}) {
    let reports = { lst: null, bst: null };

    if (buildReports) {
      if (!userName) {
        throw this.createAssemblyError('userName is required when buildReports is true', 1);
      }

      const { lstContent, bstContent } = this.buildReportArtifacts(userName, includeComments, now);
      reports = {
        lst: lstContent,
        bst: bstContent,
      };
    }

    return {
      inputFileName: this.inputFileName,
      outputFileName: this.outputFileName,
      isObjectModule: this.isObjectModule,
      startAddress: this.startAddress,
      loadPoint: this.loadPoint,
      symbolTable: { ...this.symbolTable },
      listing: this.listing.map(entry => ({ ...entry })),
      outputBuffer: this.outputBuffer.slice(),
      outputBytes: this.toOutputBuffer(),
      reports,
      sourceMap: this.sourceMap,
    };
  }

  // Emit a progress/banner line WITHOUT coupling the pure seam to the console.
  // The CLI wrapper (main()) sets this.onProgress = console.log; in-process and
  // browser callers leave it null, so assembleSource() produces no stdout noise.
  // Keeps the "Starting assembly pass N" oracle-parity output on the CLI. (#1397)
  emitProgress(message) {
    if (typeof this.onProgress === 'function') {
      this.onProgress(message);
    }
  }

  /**
   * One line of the assembly listing, recorded in pass 2.
   * @typedef {object} ListingEntry
   * @property {number} lineNum Source line number (1-based).
   * @property {number} locCtr Address of the line's first word.
   * @property {string} sourceLine The line as written.
   * @property {number[]} codeWords Words the line produced (empty for none).
   * @property {string|null} label
   * @property {string|null} mnemonic
   * @property {string[]} operands
   * @property {string} comment
   */

  /**
   * What `assembleSource` returns for a `.a` file.
   * @typedef {object} AssemblyResult
   * @property {string} inputFileName
   * @property {string} outputFileName The `.e` name, or `.o` for an object module.
   * @property {boolean} isObjectModule True when the source makes a `.o` that needs linking.
   * @property {number} startAddress Where execution starts (`.start` label, else 0).
   * @property {number} loadPoint
   * @property {Object<string, number>} symbolTable Label → address (a copy).
   * @property {ListingEntry[]} listing Copies of the listing entries.
   * @property {number[]} outputBuffer The assembled words (a copy).
   * @property {Buffer} outputBytes The bytes of the `.e`/`.o` file: header, then code.
   * @property {{lst: string|null, bst: string|null}} reports Report texts when
   *   `buildReports` is true, otherwise both null.
   * @property {{addressToLine: Map<number, {lineNumber: number, sourceLine: string}>,
   *   allLines: string[]}} sourceMap Address → source line, for the debugger.
   */

  /**
   * Assembles LCC source held in memory. This is the assembler's pure entry point
   * (the CLI's `main()` reads the file and calls this).
   *
   * Current behavior that breaks the pure-seam rule is tracked in issue #1727:
   * for `.hex`/`.bin` input this logs a "Loading …" line and returns `undefined`,
   * and each assembly error is also printed with `console.error` before it throws.
   *
   * @param {string} sourceCode The whole source file's text.
   * @param {object} [options]
   * @param {string} [options.inputFileName] Name used in messages; its extension
   *   picks the format (`.a` assembles; `.hex`/`.bin` load words; anything else is
   *   rejected). Defaults to the instance's current name.
   * @param {string} [options.outputFileName]
   * @param {number} [options.listingLoadPoint=0] Display-only `-l` offset for the listing.
   * @param {boolean} [options.verboseModeOn=false]
   * @param {boolean} [options.explainModeOn=false] Add `--explain` text to errors.
   * @param {boolean} [options.showErrIdOn=false] Add error IDs to errors.
   * @param {boolean} [options.throwOnAssemblyError=true] Throw on error. When false,
   *   an error ends the process instead (CLI behavior).
   * @param {boolean} [options.buildReports=false] Also build the `.lst`/`.bst` texts.
   * @param {string} [options.userName] Required when `buildReports` is true.
   * @param {boolean} [options.includeComments=false] Keep comments in the reports.
   * @param {Date} [options.now] Timestamp for the report header (default: now).
   * @param {((message: string) => void)|null} [options.onProgress=null] Receives the
   *   "Starting assembly pass N" lines; null keeps them silent.
   * @returns {AssemblyResult|undefined} The result for `.a` input; `undefined` for
   *   `.hex`/`.bin` input (issue #1727).
   * @throws {AssemblerError} On any assembly error, with `exitCode` (1, or 0 for an
   *   empty file), when `throwOnAssemblyError` is true. Also when `buildReports`
   *   is true without `userName`.
   */
  assembleSource(sourceCode, options = {}) {
    const {
      inputFileName = this.inputFileName,
      outputFileName = this.outputFileName,
      listingLoadPoint = 0,
      verboseModeOn = false,
      explainModeOn = false,
      showErrIdOn = false,
      throwOnAssemblyError = true,
      buildReports = false,
      userName,
      includeComments = false,
      now,
      // Optional progress sink for the pass banners. Defaults to null so the
      // pure seam stays console-silent for in-process/browser/test callers; the
      // CLI (main()) wires this to console.log to preserve the oracle-parity
      // "Starting assembly pass N" stdout. (#1397)
      onProgress = null,
    } = options;

    this.resetAssemblyState();
    this.inputFileName = inputFileName;
    this.outputFileName = outputFileName;
    // Re-apply the display-only -l offset after the reset. Defaults to 0 (no
    // offset) so an omitted option means "this run has no -l", never an
    // inherited value from a prior assembly on the same instance. (#1238)
    this.listingLoadPoint = listingLoadPoint;
    // Re-apply the caller-provided display/identity config after the reset, for
    // the same reason as listingLoadPoint: an omitted option means "this run has
    // none", never a value inherited from a prior assembly on the same instance.
    // userName must survive because main()'s object-module report consumes
    // this.userName after assembleSource() returns. (#1277)
    this.verboseModeOn = verboseModeOn;
    this.explainModeOn = explainModeOn;
    this.showErrIdOn = showErrIdOn;
    this.userName = userName ?? null;
    // Per-call progress sink; re-applied after the reset like the other caller
    // config. Omitted → null → emitProgress() is a no-op (seam stays silent). (#1397)
    this.onProgress = onProgress;
    this.sourceLines = sourceCode.split('\n');
    this.throwOnAssemblyError = throwOnAssemblyError;

    try {
      const extension = path.extname(this.inputFileName).toLowerCase();

      // If the file ends in ".bin", parse it as raw binary instead of doing normal assembly.
      // This keeps the core parsing path reusable while preserving the existing CLI behavior.
      if (extension === '.bin') {
        this.parseBinFile();
        // Note: The original LCC does not print any message for .bin files (as of 12/2024).
        console.log(`Loading ${this.inputFileName} (no assembly pass) — ${this.outputBuffer.length} word(s)`);
        // Construct output filename with .e extension.
        this.outputFileName = this.constructOutputFileName(this.inputFileName, '.e');
        return;
      }

      // If the file ends in ".hex", parse it as raw hexadecimal instead of doing normal assembly.
      if (extension === '.hex') {
        this.parseHexFile();
        // Note: The original LCC does not print any message for .hex files (as of 12/2024).
        console.log(`Loading ${this.inputFileName} (no assembly pass) — ${this.outputBuffer.length} word(s)`);
        this.outputFileName = this.constructOutputFileName(this.inputFileName, '.e');
        return;
      }

      // Note: Treating only .a files as valid assembly files is
      //       a unique LCC.js behavior as of 12/2024. The official
      //       LCC behavior is to treat all non .bin, .hex, .o, and
      //       .e files as assembly files.
      if (extension !== '.a') {
        if (extension === '.ap') {
          this.abortAssembly('Error: .ap files are not supported by assembler.js - Did you mean to use assemblerPlus.js?', 1);
        }
        // custom lcc.js behavior: print an error and exit if the
        // file extension is not recognized as a supported type
        // (currently only .a, .bin, and .hex are supported)
        this.abortAssembly('Unsupported file type', 1);
      }

      // If a .a file, proceed with the normal two-pass assembly flow.
      // Construct the default output file name by replacing the extension with '.e'.
      this.outputFileName = this.constructOutputFileName(this.inputFileName, '.e');

      // Perform Pass 1.
      this.emitProgress('Starting assembly pass 1');
      this.pass = 1;
      this.performPass();

      if (this.locCtr === 0) {
        this.abortAssembly('Empty file', 0);
      }

      if (this.errorFlag) {
        this.abortAssembly('Errors encountered during Pass 1.', 1);
      }

      // Undefined .start label (#1645): LCC 6.3 reports it right after pass 1,
      // before any pass-2 error, as one message with no line number. (LCC 6.5
      // accepts it silently; lccjs follows 6.3 here — see parity_deviations.md.)
      if (this.startLabel !== null && !this.symbolTable.hasOwnProperty(this.startLabel)) {
        this.unlocatedError('Label on .start directive not in program', 'START_LABEL_NOT_IN_PROGRAM');
      }

      // Rewind source lines for Pass 2.
      this.emitProgress('Starting assembly pass 2');
      this.pass = 2;
      this.locCtr = 0;
      this.lineNum = 0;
      this.performPass();

      // Build sourceMap: address → {lineNumber, sourceLine} for every code-producing line.
      // Used by IInterpreter.displayCodeSnippet() to show source context around the current PC.
      this.sourceMap = {
        addressToLine: new Map(),
        allLines: this.sourceLines.slice(),
      };
      for (const entry of this.listing) {
        if (entry.codeWords && entry.codeWords.length > 0) {
          this.sourceMap.addressToLine.set(entry.locCtr, {
            lineNumber: entry.lineNum,
            sourceLine: entry.sourceLine,
          });
        }
      }

      // After Pass 2, object modules switch from .e output to .o output.
      if (this.isObjectModule) {
        this.outputFileName = this.constructOutputFileName(this.inputFileName, '.o');
      }

      if (this.errorFlag) {
        // Close the output file only if it was opened earlier in the run.
        if (this.outFile !== null) {
          fs.closeSync(this.outFile);
        }
        this.abortAssembly('Errors encountered during Pass 2.', 1);
      }

      // Resolve the start label to an address before serializing the output file.
      if (this.startLabel !== null) {
        // Defined by now: an undefined .start label already failed after pass 1.
        this.startAddress = this.symbolTable[this.startLabel];
      } else {
        // If no .start directive is present, default the start address to 0.
        this.startAddress = 0;
      }

      return this.createAssemblyResult({
        buildReports,
        userName,
        includeComments,
        now,
      });
    } finally {
      this.throwOnAssemblyError = false;
    }
  }

  // Build the listing/statistics file contents without writing them to disk.
  // This lets tests and future wrappers verify output in memory.
  buildReportArtifacts(userName, includeComments = false, now) {
    return buildReportArtifacts({
      assembler: this,
      userName,
      inputFileName: this.inputFileName,
      includeComments,
      now,
    });
  }

  buildOutputFileChunks(secondIntroHeader = '') {
    const chunks = [Buffer.from('o', 'ascii')];

    // Custom LCC.js behavior as of 12/2024:
    // Write the second intro header if it is provided.
    // This enables extensions that need special header entries.
    if (secondIntroHeader !== '') {
      chunks.push(Buffer.from(secondIntroHeader, 'ascii'));
    }

    // Collect all header entries before serializing them so they can be sorted
    // and returned either to the file-writing path or an in-memory caller.
    let headerEntries = [];

    // Add 'S' entry if present.
    if (this.startLabel !== null && this.startAddress !== null) {
      headerEntries.push({ type: 'S', address: this.startAddress });
    }

    // Collect 'G' entries.
    for (let label of this.globalLabels) {
      const address = this.symbolTable[label];
      headerEntries.push({ type: 'G', address: address, label: label });
    }

    // Collect external references ('E', 'e', 'V').
    for (let ref of this.externalReferences) {
      headerEntries.push({ type: ref.type, address: ref.address, label: ref.label });
    }

    // Collect 'A' entries.
    for (let address of this.adjustmentEntries) {
      headerEntries.push({ type: 'A', address: address });
    }

    // Sort header entries by address so the serialized output matches the existing file format.
    headerEntries.sort((a, b) => a.address - b.address);

    // Serialize the header entries into byte chunks.
    for (let entry of headerEntries) {
      switch (entry.type) {
        case 'S': {
          const buffer = Buffer.alloc(3);
          buffer.write('S', 0, 'ascii');
          buffer.writeUInt16LE(entry.address, 1);
          chunks.push(buffer);
          break;
        }
        case 'G':
        case 'E':
        case 'e':
        case 'V': {
          const buffer = Buffer.alloc(3 + entry.label.length + 1);
          buffer.write(entry.type, 0, 'ascii');
          buffer.writeUInt16LE(entry.address, 1);
          buffer.write(entry.label, 3, 'ascii');
          buffer.writeUInt8(0, 3 + entry.label.length);
          chunks.push(buffer);
          break;
        }
        case 'A': {
          const buffer = Buffer.alloc(3);
          buffer.write('A', 0, 'ascii');
          buffer.writeUInt16LE(entry.address, 1);
          chunks.push(buffer);
          break;
        }
        default:
          // Should not reach here.
          this.error('invalid header entry error');
          break;
      }
    }

    // Write the code start marker 'C'.
    chunks.push(Buffer.from('C', 'ascii'));

    // Write machine code words.
    const codeBuffer = Buffer.alloc(this.outputBuffer.length * 2);
    for (let i = 0; i < this.outputBuffer.length; i++) {
      codeBuffer.writeUInt16LE(this.outputBuffer[i], i * 2);
    }
    chunks.push(codeBuffer);

    return chunks;
  }

  toOutputBuffer(secondIntroHeader = '') {
    return Buffer.concat(this.buildOutputFileChunks(secondIntroHeader));
  }

  main(args) {
    args = args || process.argv.slice(2);

    // Check if inputFileName is already set (e.g., set by lcc.js before calling main())
    if (!this.inputFileName) {
      if (args.length === 0) {
        // No args: print usage to stdout and exit 0 (help, not error)
        console.log('Usage: assembler.js <input filename>');
        fatalExit('Usage: assembler.js <input filename>', 0);
      } else if (args.length !== 1) {
        // Wrong number of args: print error to stderr and exit 1
        cliErrorExit('Usage: assembler.js <input filename>', 1);
      }
      this.inputFileName = args[0];
    }

    // Read the source code from the input file
    let sourceCode;
    try {
      sourceCode = readTextInput(this.inputFileName);
    } catch (err) {
      cliErrorExit(`Cannot open input file ${this.inputFileName}`, 1); // , err: ${err}
    }

    this.assembleSource(sourceCode, {
      inputFileName: this.inputFileName,
      outputFileName: this.outputFileName,
      // Thread the CLI-wired -l<hex> value (set on the instance by lcc.js before
      // main()) through as a per-call option so resetAssemblyState() inside
      // assembleSource() does not wipe it. (#1238)
      listingLoadPoint: this.listingLoadPoint,
      // Same for the -v/--explain flags and the resolved userName: lcc.js sets
      // them on the instance before main(); thread them through so the internal
      // reset re-applies rather than wipes them. (#1277)
      verboseModeOn: this.verboseModeOn,
      explainModeOn: this.explainModeOn,
      showErrIdOn: this.showErrIdOn,   // #1552 — same survive-the-reset thread
      userName: this.userName,
      throwOnAssemblyError: false,
      // CLI path prints the pass banners to stdout, matching the oracle's
      // default-mode output. The pure seam stays silent for in-process callers
      // (which omit this). (#1397)
      onProgress: (msg) => console.log(msg),
    });

    // Write the assembled output file after the in-memory assembly pass completes.
    this.writeOutputFile();

    // After writing the output file, handle the additional object-module artifacts.
    if (this.isObjectModule) {
      console.log(`Output file ${this.outputFileName} needs linking`);

      // Generate .lst and .bst files.
      const { lstContent, bstContent } = this.buildReportArtifacts(this.userName);

      // Write the .lst and .bst files.
      const { lstFileName, bstFileName } = writeReportFiles(this.inputFileName, lstContent, bstContent);

      console.log(`lst file = ${lstFileName}`);
      console.log(`bst file = ${bstFileName}`);
    }

  }

  writeOutputFile(secondIntroHeader = '') {
    // Open the output file for writing
    try {
      this.outFile = fs.openSync(this.outputFileName, 'w');
    } catch (err) {
      cliErrorExit(`Cannot open output file ${this.outputFileName}`, 1);
    }
  
    // Reuse the same serialized chunks that the in-memory API exposes.
    for (const chunk of this.buildOutputFileChunks(secondIntroHeader)) {
      fs.writeSync(this.outFile, chunk);
    }
  
    // Close the output file
    fs.closeSync(this.outFile);
  }  

  constructOutputFileName(inputFileName, extension) {
    // -o <name> from the CLI (#1669): LCC names the output after it, with the
    // extension replaced. Without -o: the input file's name, as before.
    if (this.requestedOutputName !== undefined) {
      return lccOutputName(this.requestedOutputName, extension);
    }
    return constructSiblingFileName(inputFileName, extension);
  }

  // validates that a label either starts at the beginning of a line
  // or is terminated with a colon, or both
  isValidLabelDef(tokens, originalLine) {
    return (tokens[0].endsWith(':') || !this.isWhitespace(originalLine[0]));
  }

  // validates that a label starts with a letter, _, $, or @, and is 
  // (optionally) followed by letters, digits, _, $, or @
  isValidLabel(label) {
    // Example pattern: starts with letter, _, $, @; followed by letters, digits, _, $, @
    return /^[A-Za-z_$@][A-Za-z0-9_$@]*$/.test(label);
  }

  /*
  * performPass currently handles multiple responsibilities:
  * - Reading lines from the source file.
  * - Tokenizing each line.
  * - Handling labels, directives, and instructions.
  * - Updating the location counter.
  */
  performPass() {
    // At the beginning of Pass 1 capture where in locCtr-space code starts.
    // locCtr is always 0 here (reset before pass 1) so this equals defaultLoadPoint
    // (also 0).  Kept separate so programSize = locCtr - loadPoint is correct for
    // programs that begin at a non-zero locCtr via .org.
    if (this.pass === 1) {
      this.loadPoint = this.defaultLoadPoint;
    }

    if (this.pass === 2) {
      this.outputBuffer = [];
    }

    for (let line of this.sourceLines) {
      this.lineNum++;
      let originalLine = line;
      this.currentLine = originalLine; // Store current line for error reporting
      this.validateLineLength(originalLine);
      
      // Create listing entry
      const listingEntry = {
        lineNum: this.lineNum,
        locCtr: this.locCtr,
        sourceLine: originalLine,
        codeWords: [],
        label: null,
        mnemonic: null,
        operands: [],
        comment: ''
      };
      this.currentListingEntry = listingEntry;

      // Extract the comment substring (everything after the comment ';'), if any.
      // Skip any ';' that falls inside a string/char literal so `.string "a;b"`
      // keeps its semicolon as data, matching the oracle (#1473).
      let comment = '';
      let semicolonIndex = this.findCommentIndex(line);
      if (semicolonIndex !== -1) {
        // everything after ';'
        comment = line.substring(semicolonIndex + 1).trim();
        // Remove the comment and trim whitespace
        line = line.substring(0, semicolonIndex).trim();
      } else {
        line = line.trim();
      }
      // Store the comment in the listing entry
      listingEntry.comment = comment;
      if (line === '') {
        // Empty line after removing comments
        if (this.pass === 2) {
          this.listing.push(listingEntry);
        }
        continue;
      }

      // Tokenize the line
      let tokens = this.tokenizeLine(line);
      if (tokens.length === 0) {
        if (this.pass === 2) {
          this.listing.push(listingEntry);
        }
        continue;
      }

      let label = null;
      let mnemonic = null;
      let operands = [];

      // console.log("Tokens: ", tokens);

      // Check if line starts with a label
      if (tokens.length > 0 && this.isValidLabelDef(tokens, originalLine)) {
        // Remove the trailing colon from the label if the colon exists
        label = tokens.shift();
        if(label.endsWith(':')) {
          label = label.slice(0, -1); 
        }
        if (!this.isValidLabel(label)) {
          this.error('Bad label', null, 'BAD_LABEL'); // `Invalid label format: ${label}` — id asm-001 via registry (#1553)
        }
        if (this.pass === 1) {
          if (this.labels.has(label)) {
            this.error('Duplicate label', null, 'DUPLICATE_LABEL'); // `Duplicate label: ${label}` — id asm-002 via registry (#1553)
          } else {
            this.symbolTable[label] = this.locCtr;
            this.labels.add(label);
          }
        }
      }

      if (tokens.length > 0) {
        mnemonic = tokens.shift().toLowerCase();
      } else {
        if (this.pass === 2) {
          this.listing.push(listingEntry);
        }
        continue; // No mnemonic, skip line
      }

      operands = tokens;

      // Update listingEntry
      listingEntry.label = label;
      listingEntry.mnemonic = mnemonic;
      listingEntry.operands = operands;

      // Handle directives and instructions
      if (mnemonic.startsWith('.')) {
        // Directive
        this.handleDirective(mnemonic, operands);
      } else {
        // Instruction
        this.handleInstruction(mnemonic, operands);
      }

      if (this.locCtr > 65536) {
        this.error('Program too big', null, 'PROGRAM_TOO_BIG'); // id asm-003 via registry (#1553)
        return;
      }

      // At the end of processing the line
      if (this.pass === 2) {
        this.listing.push(listingEntry);
      }
    }

    // At the end of Pass 2
    if (this.pass === 2) {
      this.programSize = this.locCtr - this.loadPoint;

      //// possible bug/strange lcc behavior:
      //// remove a single empty line from the listing
      //// if it is the last line
      // console.log("last line of file is: '", this.listing[this.listing.length - 1], "'");
      if(this.listing[this.listing.length - 1].sourceLine.trim() === '') {
        this.listing.pop();
      }
    }
  }

  parseHexFile() {
    this.outputBuffer = [];
    this.locCtr = 0;
    this.loadPoint = this.defaultLoadPoint;
    for (let lineNum = 0; lineNum < this.sourceLines.length; lineNum++) {
      this.lineNum++;
      let line = this.sourceLines[lineNum];
      this.currentLine = line; // For error messages
      this.validateLineLength(line);

      const listingEntry = {
        lineNum: this.lineNum,
        locCtr: this.locCtr,
        sourceLine: line,
        macWord: '',
        comment: ''
      }

      // Extract the comment substring (everything after ';'), if any
      let comment = '';
      let semicolonIndex = line.indexOf(';');
      if (semicolonIndex !== -1) {
        // everything after ';'
        comment = line.substring(semicolonIndex + 1).trim();
      }
      // Store the comment in the listing entry
      listingEntry.comment = comment;

      // Remove everything after semicolon
      if (line.indexOf(';') !== -1) {
        line = line.substring(0, line.indexOf(';'));
      }
      // Trim and remove all internal spaces
      line = line.trim().replace(/\s+/g, '');
      if (line.length === 0) {
        continue; // empty or comment-only line
      }
  
      // Now we should have a 16-bit hexadecimal string
      // For example: "4B1F"
      if (!/^[0-9A-Fa-f]+$/.test(line)) {
        this.abortAssembly(`Error: line ${lineNum+1} in .hex file is not purely hexadecimal: "${line}"`, 1);
      }
      if (line.length !== 4) {
        this.abortAssembly(`Error: line ${lineNum+1} in .hex file does not have exactly 4 nibbles: "${line}"`, 1);
      }
  
      // Convert the binary string to a number
      let wordValue = parseInt(line, 16);
  
      // Push the parsed word into outputBuffer
      this.outputBuffer.push(wordValue & 0xFFFF);
      this.locCtr++;

      // Store the machine word in the listing entry
      listingEntry.macWord = wordValue;

      // Store the listing entry
      this.listing.push(listingEntry);
    }

    // Note: Reporting an empty hex file is custom LCC.js behavior in 12/2024
    //       (this does not match current official LCC behavior)
    if (this.locCtr === 0) {
      this.abortAssembly('Empty file', 0); // No instructions or data found in source file
    }
  
    // If you want a "startAddress = 0" by default, do that here
    this.startAddress = 0;     // or your choice
    this.startLabel = null;    // No .start directive in raw hex files
  }

  parseBinFile() {
    this.outputBuffer = [];     // Prepare output buffer
    this.locCtr = 0;
    this.loadPoint = this.defaultLoadPoint;
    for (let lineNum = 0; lineNum < this.sourceLines.length; lineNum++) {
      this.lineNum++;
      let line = this.sourceLines[lineNum];
      this.currentLine = line; // For error messages
      this.validateLineLength(line);

      const listingEntry = {
        lineNum: this.lineNum,
        locCtr: this.locCtr,
        sourceLine: line,
        macWord: '',
        comment: ''
      }

      // Extract the comment substring (everything after ';'), if any
      let comment = '';
      let semicolonIndex = line.indexOf(';');
      if (semicolonIndex !== -1) {
        // everything after ';'
        comment = line.substring(semicolonIndex + 1).trim();
      }
      // Store the comment in the listing entry
      listingEntry.comment = comment;

      // Remove everything after semicolon
      if (line.indexOf(';') !== -1) {
        line = line.substring(0, line.indexOf(';'));
      }
      // Trim and remove all internal spaces
      line = line.trim().replace(/\s+/g, '');
      if (line.length === 0) {
        continue; // empty or comment-only line
      }
  
      // Now we should have a 16-bit binary string
      // For example: "0010000000000101"
      if (!/^[01]+$/.test(line)) {
        this.abortAssembly(`Error: line ${lineNum+1} in .bin file is not purely binary: "${line}"`, 1);
      }
      if (line.length !== 16) {
        this.abortAssembly(`Error: line ${lineNum+1} in .bin file does not have exactly 16 bits: "${line}"`, 1);
      }
  
      // Convert the binary string to a number
      let wordValue = parseInt(line, 2);
  
      // Push the parsed word into outputBuffer
      this.outputBuffer.push(wordValue & 0xFFFF);
      this.locCtr++;

      // Store the machine word in the listing entry
      listingEntry.macWord = wordValue;

      // Store the listing entry
      this.listing.push(listingEntry);
    }

    // Note: The reporting of an empty bin file is custom LCC.js behavior in 12/2024
    //       (it does not currently match official LCC behavior)
    if (this.locCtr === 0) {
      this.abortAssembly('Empty file', 0); // No instructions or data found in source file
    }
  
    // If you want a "startAddress = 0" by default, do that here
    this.startAddress = 0;     // or your choice
    this.startLabel = null;    // No .start directive in raw bin files
  } 

  // Return the index of the line-comment ';' that is NOT inside a string or
  // char literal, or -1 if the line has no comment. Mirrors tokenizeLine's
  // string/escape tracking so comment-stripping and tokenizing agree (#1473).
  findCommentIndex(line) {
    let inString = false;
    let stringDelimiter = '';
    let escape = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (!inString) {
        if (char === '"' || char === "'") {
          inString = true;
          stringDelimiter = char;
        } else if (char === ';') {
          return i;
        }
      } else if (escape) {
        escape = false;
      } else if (char === '\\') {
        escape = true;
      } else if (char === stringDelimiter) {
        inString = false;
      }
    }
    return -1;
  }

  tokenizeLine(line) {
    let tokens = [];
    let currentToken = '';
    let inString = false;
    let stringDelimiter = '';
    let escape = false; // Flag to indicate escape character
  
    for (let i = 0; i < line.length; i++) {
      let char = line[i];
      if (!inString) {
        if (char === '"' || char === "'") {
          inString = true;
          stringDelimiter = char;
          currentToken += char;
        } else if (this.isWhitespace(char)) {
          if (currentToken !== '') {
            tokens.push(currentToken);
            currentToken = '';
          }
        } else if (char === ',' && !inString) {
          if (currentToken !== '') {
            tokens.push(currentToken);
            currentToken = '';
          }
        } else if (char === ':') {
          if (currentToken !== '') {
            currentToken += char;
            tokens.push(currentToken);
            currentToken = '';
          }
          // Ignore colon
        } else {
          currentToken += char;
        }
      } else {
        currentToken += char;
        if (escape) {
          escape = false; // Reset escape flag
          continue;
        }
        if (char === '\\') {
          escape = true; // Next character is escaped
        } else if (char === stringDelimiter) {
          inString = false;
          tokens.push(currentToken);
          currentToken = '';
        }
      }
    }
  
    if (currentToken !== '') {
      tokens.push(currentToken);
    }
  
    return tokens;
  }  

  isWhitespace(char) {
    return /\s/.test(char);
  }

  isStringLiteral(str) {
    return /^"(.*)"$/.test(str) || /^'(.*)'$/.test(str);
  }

  parseString(str) {
    let result = '';
    for (let i = 0; i < str.length; i++) {
      if (str[i] === '\\') {
        i++; // Move to the next character to check the escape sequence
        if (i >= str.length) {
          this.failAssembly(`Missing terminating quote`, 1);
        }
        switch (str[i]) {
          case 'n':
            result += '\n';
            break;
          case 't':
            result += '\t';
            break;
          case '\\':
            result += '\\';
            break;
          case '"':
            result += '"';
            break;
          case 'r':
            result += '\r';
            break;
          // Add more escape sequences as needed
          default:
            this.error(`Unknown escape sequence: \\${str[i]}`);
            return null;
        }
      } else {
        result += str[i];
      }
    }
    return result;
  }

  _getValidDirectives() {
    return [
      '.start', '.org', '.orig', '.globl', '.global',
      '.extern', '.blkw', '.space', '.zero',
      '.fill', '.word', '.stringz', '.asciz', '.string',
    ];
  }

  handleDirective(mnemonic, operands) {
    mnemonic = mnemonic.toLowerCase();
    switch (mnemonic) {
      case '.start':
        
        if(operands[0] === null || operands[0] === undefined) {
          this.failAssembly("Missing operand", 1);
        }

        if(!this.isValidLabel(operands[0])) {
          this.failAssembly("Bad operand--not a valid label", 1, null, 'BAD_OPERAND_LABEL');
        }

        this.startLabel = operands[0];
        // Note: startAddress will be resolved after Pass 2 when all symbols are known
        break;
      case '.org':
      case '.orig':

        if (operands[0] === null || operands[0] === undefined) {
          this.failAssembly('Missing operand', 1);
        }

        const orgAddress = this.parseNumber(operands[0]);
        if (isNaN(orgAddress)) {
          // Custom LCC.js behavior: keep the .org-specific error wording rather
          // than the shorter oracle message ("Bad number") for non-numeric args.
          this.failAssembly('Invalid number for .org directive', 1, null, 'ORG_DIRECTIVE');
        }

        if (orgAddress < 0 || orgAddress > 0xFFFF) {
          this.failAssembly('Bad number', 1);
        }

        if (orgAddress < this.locCtr) {
          this.failAssembly('Backward address on .org', 1, null, 'ORG_DIRECTIVE');
        }

        if (this.pass === 2) {
          while (this.locCtr < orgAddress) {
            this.writeMachineWord(0);
            this.locCtr += 1;
          }
        } else {
          this.locCtr = orgAddress;
        }
        break;
      case '.globl':
      case '.global':
        
        if(operands[0] === null || operands[0] === undefined) {
          this.failAssembly("Missing operand", 1);
        }

        if(!this.isValidLabel(operands[0])) {
          this.failAssembly("Bad operand--not a valid label", 1, null, 'BAD_OPERAND_LABEL');
        }

        this.isObjectModule = true; // Set flag to produce .o file
        let globalLabel = operands[0];
      
        if (this.pass === 1) {
          // Record the address of the global label
          if (!this.symbolTable.hasOwnProperty(globalLabel)) {
            this.symbolTable[globalLabel] = this.locCtr;
          }
          this.globalLabels.add(globalLabel);
        }
        break;
      case '.extern':
        
        if(operands[0] === null || operands[0] === undefined) {
          this.failAssembly("Missing operand", 1);
        }

        if(!this.isValidLabel(operands[0])) {
          this.failAssembly("Bad operand--not a valid label", 1, null, 'BAD_OPERAND_LABEL');
        }

        this.isObjectModule = true; // Set flag to produce .o file
        let externLabel = operands[0];
        this.externLabels.add(externLabel);
        break;
      case '.blkw':
      case '.space':
      case '.zero':

        if(operands[0] === null || operands[0] === undefined) {
          this.failAssembly("Missing operand", 1);
        }

        // A 0b count is read as binary, like LCC 6.3/6.5 (#1639); otherwise decimal as before.
        let num = isBinaryLiteralForm(operands[0]) ? this.parseNumber(operands[0]) : parseInt(operands[0], 10);
        if (isNaN(num)) {
          this.failAssembly("Bad number", 1);
        }

        // Note: in the original LCC (as of 12/2024), the .zero directive arguments
        // are not checked for negativity, so this currently is a custom LCC.js behavior
        if(num < 1 || num > (65536 - this.locCtr)) {
          this.failAssembly("Bad number", 1);
        }

        if (this.pass === 2) {
          for (let i = 0; i < num; i++) {
            this.writeMachineWord(0);
          }
        }
        this.locCtr += num;
        break;
      case '.fill':
      case '.word':
        if(operands[0] === null || operands[0] === undefined) {
          this.failAssembly("Missing operand", 1);
        }

        if(this.isOperator(operands[0]) && (operands[1] === null || operands[1] === undefined)) {
          this.failAssembly("Missing operand", 1);
        }

        // Accepted .word operand forms (tokenizer splits on whitespace/comma,
        // not on +/- so unspaced label+offset is a single token):
        //   .word N          literal number
        //   .word label      label address
        //   .word label+N    one token (parseLabelWithOffset extracts offset)
        //   .word label + N  three tokens (3-operand block below joins them)
        //   .word +          → Missing operand (caught above at line 1087)
        //   .word label +N   two tokens: rejoined to label+N below (#1635)
        //   .word label+ N   two tokens: rejoined to label+N below (#1635)
        if (this.pass === 2) {
          // Label with a one-sided space around +/- (#1635): `x +3`, `x -3`
          // arrive as [x, +3] and `x+ 3`, `x- 3` as [x+, 3]. Rejoin them so the
          // offset is applied, as LCC 6.3/6.5 do. Only when the first token is
          // a label: `.word 5 +3` stays 5, matching LCC.
          if (!this.isNumLiteral(operands[0]) && operands[1] && !operands[2] &&
              (/^[+-]./.test(operands[1]) || /.[+-]$/.test(operands[0]))) {
            operands = [operands[0] + operands[1]];
          }

          let label = operands[0];

          // if not a number castable literal, then operands[0] is a label
          if(!this.isNumLiteral(operands[0]) && operands[1] && operands[2]) {

            // if operands[2] is not a literal value, then it isn't a valid offset
            if(!this.isNumLiteral(operands[2])) {
              this.failAssembly(`Bad number`, 1); // : ${operands[2]}
            }

            label = operands[0] + operands[1] + operands[2];
          }

          if((operands[1] && this.isOperator(operands[1])) && 
          (operands[2] === null || operands[2] === undefined)) {      
            this.failAssembly('Missing number', 1);
          }

          let value = this.evaluateOperand(label, 'V'); // Pass 'V' as usageType
          if (value === null) {
            this.failAssembly(`Bad number`, 1); // : ${value}
          }
      
          // see if operand is label +/- offset
          const parsed = this.parseLabelWithOffset(label);

          if (parsed && this.symbolTable.hasOwnProperty(parsed.label)) {
            // It's a local label with offset, so record an A-entry
            this.handleAdjustmentEntry(this.locCtr);
          }

          if(parsed && (parsed.offset > 65535 || parsed.offset < -32768)) {
            this.failAssembly(`Bad number`, 1); // 'Data does not fit in 16 bits' // : ${parsed.offset}
          }

          this.writeMachineWord(value & 0xFFFF);
        }
        this.locCtr += 1;
        break;
      case '.stringz':
      case '.asciz':
      case '.string':

        if(operands[0] === null || operands[0] === undefined) {
          this.failAssembly("Missing operand", 1);
        }

        let strOperand = operands[0];

        if(strOperand && strOperand.length > 0) {
          if(strOperand[0] !== '"') {
            this.failAssembly("String constant missing leading quote", 1);
          }
        }

        if (!this.isStringLiteral(strOperand)) {
          this.failAssembly(`Missing terminating quote`, 1);
        }
        // Extract the string without quotes
        let strContent = strOperand.slice(1, -1);
        strContent = this.parseString(strContent);

        if (this.pass === 1) {
          // Update location counter: length of string + 1 for null terminator
          this.locCtr += strContent.length + 1;
        } else if (this.pass === 2) {
          // Write each character's ASCII code to output
          for (let i = 0; i < strContent.length; i++) {
            let asciiValue = strContent.charCodeAt(i);
            this.writeMachineWord(asciiValue);
            this.locCtr += 1; // Increment locCtr after writing each word
          }
          // Write null terminator
          this.writeMachineWord(0);
          this.locCtr += 1; // Increment locCtr for null terminator
        }
        break;
      default: {
        let msg = 'Invalid operation';
        if (this.verboseModeOn) {
          const suggestion = suggestClosest(mnemonic, this._getValidDirectives());
          if (suggestion) msg += `. Did you mean '${suggestion}'?`;
        }
        this.failAssembly(msg, 1, null, 'INVALID_OPERATION');
        break;
      }
    }
  }

  handleInstruction(mnemonic, operands) {
    if (this.pass === 1) {
      this.locCtr += 1;
      return;
    }

    const desc = this._instructionTable[mnemonic.toLowerCase()];
    if (!desc) {
      let msg = 'Invalid operation';
      if (this.verboseModeOn) {
        const suggestion = suggestClosest(mnemonic, Object.keys(this._instructionTable));
        if (suggestion) msg += `. Did you mean '${suggestion}'?`;
      }
      this.error(msg, null, 'INVALID_OPERATION');
      return;
    }
    const errorsBefore = this.errors.length;
    const machineWord = desc.encoder(operands);
    if (machineWord === null && this.errors.length === errorsBefore) {
      // An encoder bailed out without saying why. No core encoder does this;
      // fail loudly rather than drop the instruction.
      this.error('No machine word produced (internal assembler error)');
    }
    // Always emit the one word pass 1 reserved (a placeholder after a reported
    // error), so pass-2 addresses never drift from pass-1 label values when a
    // caller collects errors instead of aborting.
    this.writeMachineWord(machineWord === null ? 0 : machineWord);
    this.locCtr += 1;
  }

  writeMachineWord(word) {
    if (this.pass === 2) {
      this.outputBuffer.push(word & 0xFFFF); // Ensure 16-bit word
      if (this.currentListingEntry) {
        this.currentListingEntry.codeWords.push(word & 0xFFFF);
      }
    }
  }

  // cmp sr1, sr2|imm5
  assembleCMP(operands) {
    let sr1 = this.getRegister(operands[0]);
    if (sr1 === null) {
      this.failAssembly('Missing operand', 1);
    }
    let sr2orImm5 = operands[1];
    // LCC 6.3 and 6.5 reject `cmp r0` and `cmp r0,` with "Missing operand" (#1707).
    if (sr2orImm5 === null || sr2orImm5 === undefined) {
      this.failAssembly('Missing operand', 1);
    }
    let macword = OP_CMP | put('reg6', sr1);

    if(!this.isRegister(sr2orImm5)) {
      // compare with immediate
      let imm5 = this.evaluateImmediate(sr2orImm5, -16, 15, "imm5", 'IMM5_RANGE');
      macword |= put('bit5', 1) | put('imm5', imm5);
    } else {
      // compare with register
      let sr2 = this.getRegister(sr2orImm5);
      if (sr2 === null) return null;
      macword |= put('sr2', sr2);
    }
    return macword;
  }

  // `label` or `label + N` written as three tokens (label, operator, number),
  // starting at operands[i]: returns the label expression to evaluate.
  joinLabelOffset(operands, i) {
    let label = operands[i];
    if (!this.isNumLiteral(operands[i]) && operands[i + 1] && operands[i + 2]) {
      // if operands[i + 2] is not a literal value, then it isn't a valid offset
      if (!this.isNumLiteral(operands[i + 2])) {
        this.failAssembly('Bad number', 1);
      }
      label = operands[i] + operands[i + 1] + operands[i + 2];
    }
    if ((operands[i + 1] && this.isOperator(operands[i + 1])) &&
        (operands[i + 2] === null || operands[i + 2] === undefined)) {
      this.failAssembly('Missing number', 1);
    }
    return label;
  }

  // br / brz / ... label
  assembleBR(mnemonic, operands) {
    let macword = put('reg9', BRANCH_CODES[mnemonic.toLowerCase()]);
    if (operands[0] === null || operands[0] === undefined) {
      this.failAssembly('Missing operand', 1);
    }
    if (this.isNumLiteral(operands[0])) {
      this.failAssembly('Bad label', 1, null, 'BAD_LABEL');
    }
    const label = this.joinLabelOffset(operands, 0);
    let address = this.evaluateOperand(label, 'e');
    if (address === null) {
      // Dead in single-error mode: evaluateOperand already throws 'Undefined label'
      // before returning null. Kept as guard for any future multi-error-mode path.
      this.failAssembly('Undefined label', 1, null, 'UNDEFINED_LABEL');
    }
    const addend = this.externAddend(label);
    let pcoffset9 = addend !== null ? addend : address - this.locCtr - 1;
    if (addend === null && (pcoffset9 < -256 || pcoffset9 > 255)) {
      this.error('pcoffset9 out of range', null, 'PCOFFSET9_RANGE'); // for branch instruction
      return null;
    }
    macword |= put('pcoffset9', pcoffset9);
    return macword;
  }

  // add / sub / and: dr, sr1, sr2|imm5
  assembleAluThree(row, operands) {
    const m = row.mnemonic;
    let dr = this.getRegister(operands[0]);
    let sr1 = this.getRegister(operands[1]);
    if (dr === null || sr1 === null) {
      // The wording differs by mnemonic. Kept as it was; which one the oracle
      // uses is open in #1595.
      if (m === 'and') {
        this.failAssembly('Missing operand', 1);
      } else {
        this.failAssembly('Missing register', 1, null, 'REGISTER');
      }
    }
    let sr2orImm5 = operands[2];
    // Only add rejects a missing third operand up front; sub and and reach the
    // immediate path with it (#1595).
    if (m === 'add' && (sr2orImm5 === null || sr2orImm5 === undefined)) {
      this.failAssembly('Missing operand', 1);
    }
    let macword = row.opcode | put('reg9', dr) | put('reg6', sr1);
    if (this.isRegister(sr2orImm5)) {
      macword |= put('sr2', this.getRegister(sr2orImm5));
    } else {
      let imm5 = this.evaluateImmediate(sr2orImm5, -16, 15, 'imm5', 'IMM5_RANGE');
      // and also rejects undefined, which evaluateImmediate can return only when
      // a subclass collects errors instead of aborting.
      if (imm5 === null || (m === 'and' && imm5 === undefined)) {
        this.failAssembly('Bad number', 1);
      }
      macword |= put('bit5', 1) | put('imm5', imm5);
    }
    return macword;
  }

  // cea dr, imm5 = add dr, fp, imm5
  assembleCEA(operands) {
    let dr = operands[0];
    let imm5op = operands[1];

    return this.assembleAluThree(ISA_ROW.add, [dr, 'fp', imm5op]);
  }

  // not / or / xor / sext / mul / div / rem: dr, sr
  assembleRegPair(row, operands) {
    let dr = this.getRegister(operands[0]);
    let sr1 = this.getRegister(operands[1]);
    if (dr === null || sr1 === null) {
      this.failAssembly('Missing register', 1, null, 'REGISTER');
    }
    return row.opcode | put('reg9', dr) | put('reg6', sr1) | (row.eop || 0);
  }

  // srl / sra / sll / rol / ror: sr[, ct]. The count defaults to 1 and is masked
  // to 4 bits, matching the oracle (#512).
  assembleShift(row, operands) {
    let sr = this.getRegister(operands[0]);
    if (sr === null) {
      this.failAssembly('Missing register', 1, null, 'REGISTER');
    }
    let ct = null;
    if (operands[1]) ct = this.evaluateImmediateNaive(operands[1]);
    if (ct === null) ct = 1;
    return row.opcode | put('reg9', sr) | put('ct', ct) | row.eop;
  }

  // push sr / pop dr
  assembleStack(row, operands) {
    let r = this.getRegister(operands[0]);
    if (r === null) {
      this.failAssembly('Missing register', 1, null, 'REGISTER');
    }
    return row.opcode | put('reg9', r) | row.eop;
  }

  // ld / st / lea: register, label (pc-relative 9-bit offset)
  assemblePcRel9(row, operands) {
    const m = row.mnemonic;
    let r = this.getRegister(operands[0]);
    if (r === null) {
      this.failAssembly('Missing operand', 1);
    }
    if (operands[1] === null || operands[1] === undefined) {
      this.failAssembly('Missing operand', 1);
    }
    const label = this.joinLabelOffset(operands, 1);
    let address = this.evaluateOperand(label, 'e'); // Pass 'e' as usageType
    if (address === null) {
      this.failAssembly('Bad label', 1, null, 'BAD_LABEL');
    }
    // An external label leaves only its addend in the field (see
    // externAddend). Otherwise the three differ, kept as they were: lea aborts
    // on an out-of-range offset while ld and st report it and continue.
    let pcoffset9;
    const addend = this.externAddend(label);
    if (addend !== null) {
      pcoffset9 = addend;
      // Do NOT add an 'A' entry here
    } else {
      pcoffset9 = address - this.locCtr - 1;
      if (pcoffset9 < -256 || pcoffset9 > 255) {
        if (m === 'ld') {
          this.error('pcoffset9 out of range for ld', null, 'PCOFFSET9_RANGE');
          return null;
        }
        if (m === 'st') {
          this.error('pcoffset9 out of range for st', null, 'PCOFFSET9_RANGE');
          return null;
        }
        this.failAssembly('pcoffset9 out of range', 1, null, 'PCOFFSET9_RANGE');
      }
    }
    return row.opcode | put('reg9', r) | put('pcoffset9', pcoffset9);
  }

  /**
   * For a 9-bit pc-relative operand that names an external label (`x` or
   * `x+n`), returns the addend n that goes in the field; otherwise null.
   *
   * The linker resolves an 'e' entry as
   *   field = (field + Gaddr - refAddr - 1) & 0x1ff
   * so the field must hold the addend alone. Computing it pc-relatively, as
   * for a local label, would put `n - locCtr - 1` there and the linked word
   * would point somewhere else. A local definition wins over .extern, as in
   * evaluateOperand.
   *
   * @param {string} operand - label expression as joined by joinLabelOffset
   * @returns {number|null}
   */
  externAddend(operand) {
    const parsed = this.parseLabelWithOffset(operand);
    if (parsed === null) return null;
    if (this.symbolTable.hasOwnProperty(parsed.label)) return null;
    if (!this.externLabels.has(parsed.label)) return null;
    return parsed.offset;
  }

  // bl / call / jsr label (pc-relative 11-bit offset)
  assembleBL(operands) {
    let label = operands[0];

    if(!this.isValidLabel(label)) {
      this.failAssembly('Bad label', 1, null, 'BAD_LABEL'); // : ${label}
    }

    let address = this.evaluateOperand(label, 'E'); // Pass 'E' as usageType
    if (address === null) {
      this.failAssembly('Bad label', 1, null, 'BAD_LABEL');
    }

    let isExternal = this.externLabels.has(label);
    let pcoffset11;

    if (isExternal) {
      pcoffset11 = 0; // Placeholder offset
      // Do NOT add an 'A' entry here
    } else {
      pcoffset11 = address - this.locCtr - 1;
      if (pcoffset11 < -1024 || pcoffset11 > 1023) {
        this.error('pcoffset11 out of range', null, 'PCOFFSET11_RANGE');
        return null;
      }
    }
    return OP_BL | put('bit11', 1) | put('pcoffset11', pcoffset11);
  }

  // blr / jsrr / jmp: baser[, offset6]
  assembleBaseOffset6(row, operands) {
    let baser = this.getRegister(operands[0]);
    if (baser === null) {
      // Oracle (cuh63 6.3) says "Missing operand" for 'jmp' with no register.
      // Earlier notes said oracle segfaults here; oracle testing confirms it prints
      // "Missing operand". Our behavior now matches.
      this.failAssembly('Missing operand', 1);
    }
    let offset6 = 0;
    if (operands[1]) {
      offset6 = this.evaluateImmediate(operands[1], -32, 31, "offset6");
    }
    return row.opcode | put('reg6', baser) | put('offset6', offset6);
  }

  // ldr / str: register, baser, offset6
  assembleMemOffset6(row, operands) {
    let r = this.getRegister(operands[0]);
    let baser = this.getRegister(operands[1]);
    if (r === null || baser === null) {
      this.failAssembly('Missing register', 1, null, 'REGISTER');
    }
    // docs/lcc-isa.md: an omitted offset6 defaults to 0 (as for blr/jmp/ret).
    let offset6 = operands[2] === undefined ? 0 : this.evaluateImmediate(operands[2], -32, 31, 'offset6');
    if (offset6 === null) return null;
    return row.opcode | put('reg9', r) | put('reg6', baser) | put('offset6', offset6);
  }

  // ret[ offset6] = jmp lr, offset6
  assembleRET(operands) {
    let baser = 7; // LR register
    let offset6 = 0;
    if (operands[0]) {
      offset6 = this.evaluateImmediate(operands[0], -32, 31, "offset6");
    }
    return OP_JMP | put('reg6', baser) | put('offset6', offset6);
  }

  assembleMOV(mnemonic, operands) {
    let dr = this.getRegister(operands[0]);
    if (dr === null) {
      this.failAssembly('Missing register', 1, null, 'REGISTER');
    }

    if (mnemonic === 'mov') {
      // Determine if operands[1] is a register or immediate
      if (this.isRegister(operands[1])) {
        // Translate to 'mvr dr, sr'
        let sr = this.getRegister(operands[1]);
        // mvr: opcode 0xA000, eopcode 12
        let macword = OP_EXT | put('reg9', dr) | put('reg6', sr) | EOP_MVR;
        return macword;
      } else {
        // Translate to 'mvi dr, imm9' — same range (-256..255) and machine code as mvi.
        // Charlie confirmed: mov dr, imm9 is a pseudo-instruction for mvi dr, imm9.
        // The oracle's rejection of negatives is a known oracle bug (OB-001).
        let imm9 = this.evaluateImmediate(operands[1], -256, 255, "mov immediate value", 'IMM9_RANGE');
        if (imm9 === null) {
          this.failAssembly('Missing number', 1);
        }
        // mvi: opcode 0xD000
        let macword = OP_MVI | put('reg9', dr) | put('imm9', imm9);
        return macword;
      }
    } else if (mnemonic === 'mvi') {

      // mvi dr, imm9
      let imm9 =  this.evaluateImmediate(operands[1], -256, 255, "mvi immediate", 'IMM9_RANGE'); // this.evaluateImmediate(operands[1], -256, 255);
      if (imm9 === null) {
        this.failAssembly('Missing number', 1);
      }
      let macword = OP_MVI | put('reg9', dr) | put('imm9', imm9);
      return macword;
    } else if (mnemonic === 'mvr') {
      // mvr dr, sr1
      let sr1 = this.getRegister(operands[1]);
      if (sr1 === null) {
        this.failAssembly('Missing register', 1, null, 'REGISTER');
      }
      // Ensure eopcode 12 is set
      let macword = OP_EXT | put('reg9', dr) | put('reg6', sr1) | EOP_MVR;
      return macword;
    } else {
      this.error(`Invalid mnemonic: ${mnemonic}`);
      return null;
    }
  }

  assembleTrap(operands, trapVector) {
    let sr = 0; // Default to r0
    if (operands[0]) {
      sr = this.getRegister(operands[0]);
      if (sr === null) {
        this.failAssembly('Bad register', 1, null, 'REGISTER');
      }
    } 
    let macword = OP_TRAP | put('reg9', sr) | put('trapvec', trapVector);
    return macword;
  }


  getRegister(regStr) {

    if(regStr === null || regStr === undefined) {
      return null;
    }

    if (!this.isRegister(regStr)) {
      let msg = 'Bad register';
      if (this.verboseModeOn) {
        const suggestion = suggestClosest(regStr, ['r0','r1','r2','r3','r4','r5','r6','r7','fp','sp','lr']);
        if (suggestion) msg += `. Did you mean '${suggestion}'?`;
      }
      this.failAssembly(msg, 1,
        { found: this.determineOperandType(regStr), expected: 'register' }, 'REGISTER');
    }
    if (regStr === "fp") {
      regStr = "r5";
    } else if (regStr === "sp") {
      regStr = "r6";
    } else if (regStr === "lr") {
      regStr = "r7";
    }

    return parseInt(regStr.substr(1), 10);
  }

  isCharLiteral(str) {
    // A char literal is a single quote, at least one content unit (an escape
    // pair `\.` or a non-backslash, non-quote char), then a closing quote.
    // Multi-character content is accepted so OG LCC's first-char-wins semantics
    // can apply (e.g. 'ab', '/;', '//'); see parseCharLiteral (#1475).
    const match = /^'(?:\\.|[^\\']).*'$/.test(str);
    return match;
  }

  // True if the operand looks like an attempted character literal that is not
  // well-formed — i.e. it contains a single quote but isCharLiteral() rejects
  // it (e.g. the '' / ' fragments left when the tokenizer splits a bare-quote
  // literal like '''). Lets evaluateOperand emit 'malformed character literal'
  // instead of the misleading 'Bad label'. lccjs parity deviation (#1482).
  looksLikeMalformedCharLiteral(operand) {
    return typeof operand === 'string' && operand.includes("'") && !this.isCharLiteral(operand);
  }

  parseCharLiteral(str) {
    // Remove the single quotes
    let charContent = str.slice(1, -1);

    if (charContent.length === 1) {
      // Simple character
      return charContent.charCodeAt(0);
    } else if (charContent.startsWith('\\')) {
      // Escape sequence
      switch (charContent) {
        case '\\n':
          return '\n'.charCodeAt(0);
        case '\\t':
          return '\t'.charCodeAt(0);
        case '\\r':
          return '\r'.charCodeAt(0);
        case '\\\\':
          return '\\'.charCodeAt(0);
        case "\\'":
          return "'".charCodeAt(0);
        case '\\"':
          return '"'.charCodeAt(0);
        default:
          // Unknown escape (e.g. '\;'): lccjs fails loud rather than matching
          // the oracle's silent NUL, a deliberate divergence (parity deviation
          // #15). Whether to soften this is a documented human decision (#1476).
          this.error(`Invalid escape sequence: ${charContent}`);
          return null;
      }
    } else {
      // Multi-character literal with no leading escape (e.g. 'ab', '/;', '//',
      // '/n', '/\'). OG LCC silently uses the FIRST character and ignores the
      // rest ('ab'->97, '/;'->47). lccjs deliberately rejects it so a learner
      // sees the typo instead of a silent truncation — a documented parity
      // deviation. The OG first-char-wins value returns under the deferred
      // --oracle-compat mode (#1481). See docs/parity_deviations.md (#1482).
      this.error(`Character literal must contain exactly one character: '${charContent}'`,
        null, 'MULTICHAR_CHAR_LITERAL');
      return null;
    }
  }

  isRegister(regStr) {
    return /^(r[0-7]|fp|sp|lr)$/i.test(regStr);
  }

  isOperator(op) {
    return op === '+' || op === '-';
  }

  parseLabelWithOffset(operand) {
    // This regex matches:
    //   1) A label: starting with letter, '_', '$', '@', followed by letters, digits, '_', '$', '@'
    //   2) An optional offset: a plus or minus sign, optional spaces, then digits
    //
    // Examples matched:
    //   "myVar"          -> label = "myVar", offset = null
    //   "myVar+2"        -> label = "myVar", offset = 2
    //   "myVar - 3"      -> label = "myVar", offset = -3
    //   "x+10"           -> label = "x", offset = 10
    //   "label- 5"       -> label = "label", offset = -5
    //   "x+0b11"         -> label = "x", offset = 3 (binary offset, #1639)
    const labelOffsetPattern = /^([A-Za-z_$@][A-Za-z0-9_$@]*)\s*([+\-]\s*(?:0[bB]\S*|\d+))?$/;
    
    let match = operand.match(labelOffsetPattern);
    if (!match) {
      return null; // Not a label with optional offset
    }
  
    let label = match[1];
    let offsetStr = match[2]; // something like "+2" or "- 3"
    
    let offset = 0;
    if (offsetStr) {
      // Remove spaces and parse the number
      offsetStr = offsetStr.replace(/\s+/g, '');
      if (isBinaryLiteralForm(offsetStr)) {
        // Pure here (called more than once per operand); evaluateOperand reports a bad digit.
        const bin = parseBinaryLiteral(offsetStr);
        if (bin.badBit) return { label, offset: 0, badBinaryOffset: true };
        offset = bin.value;
      } else {
        offset = parseInt(offsetStr, 10); // parse "+2" or "-3"
      }
      if (isNaN(offset)) {
        // Should never happen if regex matched, but just in case:
        return null;
      }
    }
  
    return { label, offset };
  }

  parseNumber(valueStr) {
    let value;

    if(valueStr === null || valueStr === undefined) {
      return null;
    }

    // Handle character literals
    if (this.isCharLiteral(valueStr)) {
      value = this.parseCharLiteral(valueStr);
      if (value === null) {
        return NaN; // Signal an error
      }
    } else if (isBinaryLiteralForm(valueStr)) {
      // 0b binary literal, read the way LCC 6.3/6.5 read it (#1639).
      value = this.binaryLiteralValue(valueStr);
    } else if (valueStr.startsWith('0x') || valueStr.startsWith('0X')) {
      value = parseInt(valueStr, 16);
      // note: the LCC doesn't currently support negative hex numbers
      // } else if (valueStr.startsWith('-0x') || valueStr.startsWith('-0X')) {
      //   value = -parseInt(valueStr.substr(3), 16);
    } else {
      value = parseInt(valueStr, 10);
    }
    return value;
  }

  // Value of a 0b literal (see src/utils/binaryLiteral.js for LCC's rules). A bad
  // digit is reported here with LCC's message; in multi-error mode the literal
  // then counts as 0 so the caller does not add a second "Bad number" (#1639).
  binaryLiteralValue(str) {
    const parsed = parseBinaryLiteral(str);
    if (parsed.badBit) {
      this.error('Bad bit in binary number', null, 'BAD_BINARY_DIGIT');
      return 0;
    }
    return parsed.value;
  }

  handleExternalReference(label, usageType) {
    // Records an external label reference for the linker to resolve.
    // Callers guard with `externLabels.has(label)` before calling here, so
    // `label` is always a declared .extern symbol at this point.
    //
    // Undefined-label detection for non-extern operands is handled in
    // evaluateOperand (throws 'Undefined label').
    // Undefined external symbols (used but never defined in any linked module)
    // is a linker-level concern, not detectable here.
    // #1474: record EVERY reference site — do NOT dedupe by (label, type). The
    // original LCC object format emits one relocation entry per use-site; the old
    // `.some(...)` guard kept only the first, so a symbol referenced more than
    // once left all later sites unrelocated — a silent no-op for `bl` and a wrong
    // (unrelocated) address for `ld`/`st`. The linker already patches every entry.
    this.externalReferences.push({
      label: label,
      type: usageType,
      address: this.locCtr // location counter of THIS use-site
    });
  }

  /**
   * Classifies the raw syntactic type of an operand token WITHOUT evaluating it.
   * This is the foundation for per-mnemonic type-validation schemas.
   *
   * Returned types:
   *   'char'  – character literal, e.g. 'a' or '\n'
   *   'num'   – numeric literal (decimal or hex), e.g. 42 or 0x2a or -3
   *   'star'  – current-PC marker, * or *+N / *-N
   *   'label' – symbolic label reference, possibly with offset (e.g. foo, foo+3)
   *
   * Future: callers may pass an `allowedTypes` array (e.g. ['num', 'char', 'label'])
   * built from a per-mnemonic schema; evaluateOperand would call this method and
   * throw a typed error on mismatch. This requires oracle research to determine
   * which operand type mismatches the LCC rejects. See core-behavior-matrix.md
   * → "Operand type checking" for the current Research status.
   *
   * @param {string} operand - The raw operand token (not yet evaluated).
   * @returns {'char' | 'num' | 'star' | 'label'}
   */
  determineOperandType(operand) {
    if (this.isCharLiteral(operand)) return 'char';
    if (operand.length > 0 && operand[0] === '*') return 'star';
    if (isBinaryLiteralForm(operand)) return 'num'; // no parse: it would report a bad digit again
    const n = this.parseNumber(operand);
    if (n !== null && !isNaN(n)) return 'num';
    return 'label';
  }

  /**
   * Evaluates an operand and returns its corresponding value.
   * The operand can be a pure number, a label with an optional offset, or a plain label.
   * Additionally, the operand can be a location marker indicated with the '*' character.
   *
   * Currently accepts any syntactic form (num, char, label, star) for any mnemonic.
   * Use determineOperandType() before calling here to inspect the raw form when
   * per-mnemonic type schemas are eventually enforced.
   *
   * @param {string} operand - The operand to evaluate.
   * @param {string} usageType - The context in which the operand is used (e.g., for external references).
   * @returns {number|null} - The evaluated value of the operand, or null if the operand is undefined.
   */
  evaluateOperand(operand, usageType) {
    // First, try to parse as a pure number
    let value = this.parseNumber(operand);
    if (!isNaN(value)) {
      return value;
    }
  
    // If not a pure number, check if it's a label with optional offset
    let parsed = this.parseLabelWithOffset(operand);
    if (parsed !== null) {
      // It's a label and possibly an offset
      const { label, offset } = parsed;
      if (parsed.badBinaryOffset) {
        this.error('Bad bit in binary number', null, 'BAD_BINARY_DIGIT');
        return 0;
      }
  
      if (this.symbolTable.hasOwnProperty(label)) {
        // Local label known
        return this.symbolTable[label] + offset;
      } else if (this.externLabels.has(label)) {
        // External label: create external reference if needed and return placeholder (0 + offset)
        this.handleExternalReference(label, usageType);
        return 0 + offset;
      } else {
        let msg = 'Undefined label';
        if (this.verboseModeOn && this.pass === 2) {
          const suggestion = suggestClosest(label, Object.keys(this.symbolTable));
          if (suggestion) msg += `. Did you mean '${suggestion}'?`;
        }
        this.error(msg, null, 'UNDEFINED_LABEL');
        return null;
      }
  
    } else {
      // If we get here, it's neither a pure number nor a label-with-offset.
      // Maybe it's just a plain label that we haven't seen? Check that scenario:
      if (this.symbolTable.hasOwnProperty(operand)) {
        return this.symbolTable[operand];
      } else if (this.externLabels.has(operand)) {
        // External symbol, return 0 placeholder
        this.handleExternalReference(operand, usageType);
        return 0;
      } else {
        // check for * (current location counter)
        if(operand[0] === '*') {
          if(operand[1] === '+' || operand[1] === '-') {
            let offset = this.parseNumber(operand.slice(1));
            if(isNaN(offset)) {
              this.error(`Bad number`);
              return null;
            }
            return this.locCtr + offset;
          } else {
            return this.locCtr;
          }
        } else {
          // inspect to see if it was an invalid number
          // inspect to see if it was an invalid label
          if(operand[0] === '0' && operand[1] === 'x' && !this.isValidHexNumber(operand)) {
            this.failAssembly(`Bad number`, 1);
          } else if (this.looksLikeMalformedCharLiteral(operand)) {
            // e.g. the '' / ' fragments the tokenizer leaves when a bare-quote
            // literal like ''' is split. Give a clear message rather than the
            // misleading 'Bad label'. lccjs parity deviation (#1482).
            this.failAssembly(`malformed character literal`, 1, null, 'MALFORMED_CHAR_LITERAL');
          } else if (!this.isValidLabel(operand)) {
            this.failAssembly(`Bad label`, 1);
          } else {
            this.failAssembly(`Unspecified label error for: ${operand}`, 1); // this.error(`Undefined label: ${operand}`);
          }
        }
      }
    }
  }  

  isValidHexNumber(str) {
    return /^0x[0-9A-Fa-f]+$/.test(str);
  }

  // returns true if operand is either a char (which has an ascii value) 
  // or a number (i.e. neither a string nor a label)
  isNumLiteral(operand) {
    return this.isCharLiteral(operand) || !isNaN(operand) || this.isValidHexNumber(operand) ||
      isBinaryLiteralForm(operand);
  }

  evaluateImmediate(valueStr, min, max, type='', explainKey=null) {
    let value = this.parseNumber(valueStr);

    if (isNaN(value)) {
      this.failAssembly(`Bad number`, 1,
        { found: this.determineOperandType(valueStr), expected: 'num' });
    }

    if (value < min || value > max) {
      // this.error(`Immediate value out of range: ${valueStr}`);
      this.error(`${type} out of range`, null, explainKey);
      return null;
    }
    return value;
  }

  // function which simply returns the value if it is a number.
  // capped at 16 bits. Some instructions do not check for out of bounds numbers.
  evaluateImmediateNaive(valueStr) {
    if(valueStr === null || valueStr === undefined) {
      return null;
    }
    let value = this.parseNumber(valueStr);
    if (isNaN(value)) {
      this.failAssembly('Bad number', 1,
        { found: this.determineOperandType(valueStr), expected: 'num' });
    }
    return value & 0xFFFF;
  }

  failAssembly(message, code = 1, verboseContext = null, explainKey = null) {
    this.error(message, verboseContext, explainKey);

    if (REPORT_MULTI_ERRORS) {
      this.abortAssembly(message, code);
    }
  }

  // `explainKey` (optional) selects a --explain catalog entry appended after the
  // diagnostic when explain mode is on. It is added last, so it composes with —
  // and never replaces — a verbose suggestClosest "Did you mean?" suffix already
  // baked into `message`. When explain mode is off (or the key is null) the
  // returned string is byte-for-byte the pre-#1096 format.
  formatAssemblerError(message, verboseContext = null, explainKey = null, id = null) {
    const explainBlock = this.explainModeOn ? formatExplanation(explainKey) : null;
    const explainClause = explainBlock ? `\n${explainBlock}` : '';
    // Inline error ID (#1552/#1553): shown only under --show-err-id, independent of
    // --explain. The id is an explicit per-site override OR, failing that, resolved from
    // the central registry by message (#1553) — so failAssembly sites (no `id` param) get
    // ids too. Off by default ⇒ the `Error ` prefix is byte-identical to before.
    const resolvedId = id || lookupErrorId(message);
    const idClause = (this.showErrIdOn && resolvedId) ? `[${resolvedId}] ` : '';
    if (this.verboseModeOn) {
      const typeClause = verboseContext
        ? `\nfound: ${verboseContext.found}, expected: ${verboseContext.expected}`
        : '';
      return `[assembler] Error ${idClause}on line ${this.lineNum} of ${this.inputFileName}:\n    ${this.currentLine}\n${message}${typeClause}${explainClause}`;
    }
    return `Error ${idClause}on line ${this.lineNum} of ${this.inputFileName}:\n${this.currentLine}\n${message}${explainClause}`;
  }

  // An assembly error that belongs to no single source line (#1645): printed as
  // the bare message (no "Error on line N of file:" header), with the same
  // --show-err-id prefix and --explain block as located errors. Always stops
  // assembly, like LCC 6.3 does for these.
  unlocatedError(message, explainKey = null) {
    const resolvedId = lookupErrorId(message);
    const idClause = (this.showErrIdOn && resolvedId) ? `[${resolvedId}] ` : '';
    const explainBlock = this.explainModeOn ? formatExplanation(explainKey) : null;
    const errorMsg = `${idClause}${message}${explainBlock ? `\n${explainBlock}` : ''}`;
    console.error(errorMsg);
    this.errors.push(errorMsg);
    this.errorFlag = true;
    this.abortAssembly(message, 1);
  }

  error(message, verboseContext = null, explainKey = null, id = null) {
    const errorMsg = this.formatAssemblerError(message, verboseContext, explainKey, id);
    console.error(errorMsg);
    this.errors.push(errorMsg);
    this.errorFlag = true;

    // If we're not reporting multiple errors, exit immediately
    // Note: This matches the behavior in the original LCC of reporting only 1 error at a time
    if(!REPORT_MULTI_ERRORS) {
      this.abortAssembly(message, 1);
    }
  }
}

module.exports = Assembler;

// Instantiate and run the assembler if this script is run directly
if (require.main === module) {
  const assembler = new Assembler();
  assembler.main();
}
