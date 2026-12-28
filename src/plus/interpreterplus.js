#!/usr/bin/env node

// interpreterplus.js

const fs = require('fs');
const path = require('path');
// const ansiEscapes = require('ansi-escapes');
const Interpreter = require('../core/interpreter.js');
const { canUseFastCore, runFastBatch } = require('../core/fastcore');
const { InvalidExecutableFormatError } = require('../utils/errors');

// Shared exit logic (isTestMode throw-vs-exit); wrapped below to add stdin cleanup.
// maybeExplain renders the `--explain` block for an error's explainKey, gated on
// the module-level cliExit flag the lccplus driver flips via setExplainMode (#1102).
const { fatalExit: exitProcess, maybeExplain } = require('../utils/cliExit');
const { TRAP_HALT, TRAP_BP } = require('../core/constants');
const {
  TRAP_CLEAR, TRAP_SLEEP, TRAP_NBAIN, TRAP_CURSOR,
  TRAP_SRAND, TRAP_MILLIS, TRAP_RESETC,
  TRAP_SOUND, TRAP_SOUND_LITERAL_FLAG, TRAP_WHO, TRAP_BOOP,
  EOP_RAND,
} = require('./constants');

// Number of interpreter steps executed per setImmediate tick in runAsync().
// Tuned for reasonable UI responsiveness in .ap games; adjust if lag is observed.
const ASYNC_BATCH_SIZE = 500;
// Sound subsystem extracted to the shared SoundEngine (#1503, ADR 1502 §Q4) so core
// LCC can reuse it without copy-paste. SOUND_SLOTS is re-exported below (same array)
// for back-compat with InterpreterPlus.SOUND_SLOTS consumers.
const {
  SOUND_SLOTS,
  playSoundFile,
  playSlot,
  loadDotenvOnce,
} = require('../core/soundEngine');

/**
 * On a terminal: leaves raw mode, pauses stdin and shows the cursor. Off a
 * terminal it does nothing, so no escape code reaches piped output.
 */
function resetProcessStdin() {
  // setRawMode is TTY-only; off a TTY there is no raw mode to leave and no
  // terminal cursor to restore (the escape would leak into piped output).
  // This chokepoint is reached via fatalExit/exit-handler/HALT/Ctrl-C.
  if (!process.stdin.isTTY) return;
  process.stdin.setRawMode(false);
  process.stdin.pause();
  // process.stdout.write(ansiEscapes.cursorShow); // show cursor
  process.stdout.write('\u001B[?25h'); // show cursor
  }

/**
 * Restores the terminal before a runtime error prints (issue #1032): leaves raw
 * mode when stdin is a terminal; when stdout is one, shows the cursor and, if
 * the program cleared the screen or moved the cursor, starts a new line.
 *
 * @param {boolean} screenManipulated
 */
function restoreTerminal(screenManipulated) {
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(false);
    process.stdin.pause();
  }
  if (process.stdout.isTTY) {
    process.stdout.write('\u001B[?25h'); // show cursor (undo a `cursor` hide)
    if (screenManipulated) {
      // After clear / cursor moves the cursor may sit mid-screen; move to a
      // fresh line so the message prints below the program's output.
      process.stdout.write('\n');
    }
  }
}

/**
 * The shared fatalExit, after resetProcessStdin().
 *
 * @param {string} message
 * @param {number} [code=1]
 * @returns {never}
 */
function fatalExit(message, code = 1) {
  resetProcessStdin();
  exitProcess(message, code);
}

class InterpreterPlus extends Interpreter {
  /**
   * Makes a core Interpreter for `.ep` files: loads `.env` once (for the sound
   * and boop settings), turns off the infinite-loop cap (LCC+ programs are often
   * endless game loops), and starts with an empty key queue and a seed of 0.
   */
  constructor() {
    super();
    loadDotenvOnce();
    this.keyQueue = []; // For non-blocking input
    this.nonBlockingInput = true; // Default to non-blocking
    this.seed = 0; // Seed for random number generator
    // .ap programs run indefinitely by design (game loops); disable the
    // maxSteps-based infinite-loop detection inherited from Interpreter.
    this.disableInfiniteLoopDetection = true;
    // Tracks whether the program cleared the screen or moved/hid the cursor, so
    // a runtime error can restore the terminal before printing (#1032).
    this.screenManipulated = false;
  }

  /**
   * Adds an extension module's trap handlers, each bound to this instance.
   * executeTRAP() checks them before any built-in trap.
   *
   * @param {{trapHandlers?: Object<string, Function>}} ext Trap vector → handler.
   */
  registerExtension(ext) {
    this._extTrapHandlers = this._extTrapHandlers || {};
    for (const [vec, fn] of Object.entries(ext.trapHandlers || {})) {
      this._extTrapHandlers[Number(vec)] = fn.bind(this);
    }
  }

  /**
   * The command-line entry point for `.ep` files; lccplus.js calls it too.
   * Options: `-L <hex>` / `-L<hex>` (load point; see issue #1755); any other switch
   * is `Bad command line switch`. The file must
   * end in `.ep` and start with `op`. On a terminal, puts stdin in raw mode and
   * queues each key for `nbain` (Enter as `\n`; Ctrl-C exits). Then starts the
   * run loop, which goes on after this returns. Errors print to stderr and exit 1.
   *
   * @param {string[]} [args=process.argv.slice(2)]
   */
  main(args) {
    args = args || process.argv.slice(2);

    if (args.length < 1) {
      console.error('Usage: node interpreterplus.js <input filename> [options]');
      fatalExit('Usage: node interpreterplus.js <input filename> [options]', 1);
    }

    // parse args, same as parent
    let i = 0;
    while (i < args.length) {
      let arg = args[i];
      if (arg.startsWith('-')) {
        // same logic for -nostats, etc.
        if (arg.startsWith('-L')) {
          // load point logic
          let loadPointStr = arg.substring(2);
          if (!loadPointStr) {
            i++;
            if (i >= args.length) {
              console.error('Error: -L option requires a value');
              fatalExit('Error: -L option requires a value', 1);
            }
            loadPointStr = args[i];
          }
          this.loadPoint = parseInt(loadPointStr, 16);
          if (isNaN(this.loadPoint)) {
            console.error(`Invalid load point value: ${loadPointStr}`);
            fatalExit(`Invalid load point value: ${loadPointStr}`, 1);
          }
        } else {
          console.error(`Bad command line switch: ${arg}`);
          fatalExit(`Bad command line switch: ${arg}`, 1);
        }
      } else {
        if (!this.inputFileName) {
          this.inputFileName = arg;
        } else {
          console.error(`Unexpected argument: ${arg}`);
          fatalExit(`Unexpected argument: ${arg}`, 1);
        }
      }
      i++;
    }

    if (!this.inputFileName) {
      console.error('No input file specified.');
      fatalExit('No input file specified.', 1);
    }

    // Only allow .ep files
    const extension = path.extname(this.inputFileName).toLowerCase();
    if (extension !== '.ep') {
      console.error('Unsupported file type for LCC+ (expected .ep)');
      fatalExit('Unsupported file type', 1);
    }

    console.log(`Starting interpretation of ${this.inputFileName} (LCC+)`);

    let buffer;
    try {
      buffer = fs.readFileSync(this.inputFileName);
    } catch (err) {
      console.error(`Cannot open input file ${this.inputFileName}`);
      fatalExit(`Cannot open input file ${this.inputFileName}`, 1);
    }

    // check that first two chars are 'o' and 'p'
    if (buffer[0] !== 'o'.charCodeAt(0) || buffer[1] !== 'p'.charCodeAt(0)) {
      console.error(`${this.inputFileName} is not in LCC+ format (missing 'op')`);
      fatalExit('Not an LCC+ .ep file', 1);
    }

    // We don't skip the 'o' and 'p' bytes
    let offset = 0;
    const realBuffer = buffer.slice(offset);

    // Now let parent's loadExecutableBuffer handle from that point on.
    // It raises typed InvalidExecutableFormatError (carrying NOT_LCC_FORMAT /
    // BAD_EXE_HEADER explain keys) on a corrupt header, which throws — route it
    // through the same funnel runtime faults use so `--explain` renders the block
    // here, mirroring the core driver's try/catch at interpreter.js (#1273).
    try {
      this.loadExecutableBuffer(realBuffer, 'p');
    } catch (error) {
      this.handleRuntimeError(error);
    }

    this.initialMem = this.mem.slice(); // copy memory

    // set up input
    // Off a TTY (piped input, redirect, CI), setRawMode does not exist and there
    // is no live keyboard to read. Skip raw-mode + the data listener entirely;
    // the keyQueue then stays empty, so nbain returns 0 ("no key") on every poll
    // (its existing empty-queue branch). Write-only programs run to completion;
    // input-driven programs simply see no keypresses.
    if (this.nonBlockingInput && process.stdin.isTTY) {
      // set up raw mode for non-blocking input
      process.stdin.setRawMode(true);
      process.stdin.setEncoding('utf8');
      process.stdin.resume();

      process.on('exit', () => {
        resetProcessStdin();
      });
  
      // Each "data" event might contain multiple characters if typed quickly
      process.stdin.on('data', (chunk) => {
        for (const char of chunk) {
          if (char === '\u0003') { // Ctrl-C
            resetProcessStdin();
            process.exit(); // Exit the process
          }
          // for the Enter key
          else if (char === '\r' || char === '\n') {
            this.keyQueue.push('\n');
          }

          else {
            // For arrows, ctrl, etc., you'll get escape sequences
            // e.g. '\u001b[A' for arrow-up. For normal keys, char is straightforward.
            this.keyQueue.push(char);
          }
        }
      });
    }

    // run
    try {
      this.startNonBlockingLoop();
    } catch (error) {
      // Belt-and-suspenders: runBatch catches its own throws (below), so this
      // only fires if startNonBlockingLoop throws *before* entering runBatch's
      // try. Route it through the same funnel for one consistent error contract.
      this.handleRuntimeError(error);
    }
  }

  /**
   * Runs the program in batches of 500 instructions, one batch per
   * `setImmediate` tick, so key events and timers get a turn between batches. A
   * runtime error in any batch goes to handleRuntimeError() (issue #1031).
   */
  startNonBlockingLoop() {
    this.running = true;

    const runBatch = () => {
      if (!this.running) return;
      // The loop runs across many setImmediate ticks; a throw in any tick but
      // the first would escape main()'s try/catch and become an uncaught
      // exception (Node dumps a raw stack trace). Wrapping the per-tick stepping
      // funnels every batch's errors into one handler. (#1031)
      try {
        // Same batch size either way; the fast core (#1650) is used only when
        // no debugger/trace/breakpoint/override needs each step.
        let done = 0;
        while (done < ASYNC_BATCH_SIZE && this.running) {
          if (canUseFastCore(this, Interpreter)) {
            done += runFastBatch(this, ASYNC_BATCH_SIZE - done, Interpreter);
          } else {
            this.step();
            done++;
          }
        }
      } catch (error) {
        this.handleRuntimeError(error);
        return; // do not schedule another tick after a fatal runtime error
      }
      setImmediate(runBatch);
    };

    runBatch();
  }

  /**
   * Stops the run, restores the terminal, prints `Runtime Error: <message>` (and,
   * under `--explain`, the error's explanation), then exits 1. Under `-v` it first
   * prints the same context line as the core's raiseRuntimeError(), from the same
   * code, so issue #1751 applies (read, not run).
   *
   * @param {*} error
   * @returns {never}
   */
  handleRuntimeError(error) {
    this.running = false;
    // Restore screen-manipulated state first (show cursor, leave raw mode, drop
    // to a fresh line) so the message isn't clobbered by a hidden cursor or a
    // cleared/repositioned screen the program left behind (#1032).
    restoreTerminal(this.screenManipulated);

    const message = `Runtime Error: ${error && error.message ? error.message : error}`;

    // Verbose enrichment: mirror core Interpreter.raiseRuntimeError() verbose output.
    // Shows PC, register dump, and source line from sourceMap if available.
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

    console.error(message);
    // The inherited runtime errors (DIV_BY_ZERO, UNKNOWN_OPCODE, EOF_ON_STDIN, …)
    // carry an explainKey; render its `--explain` block before exiting so .ap
    // runtime faults are explained just like core .e runs (#1102, mirrors the
    // core interpreter's cliErrorExit(..., explainKey) funnel).
    maybeExplain(error && error.explainKey);
    fatalExit(message, 1);
  }

  /**
   * Loads an `.ep` file's bytes like the core loader, also requiring `p` as the
   * second byte when `secondIntroHeader` is given. Unlike the core loader, it
   * doesn't relocate `A`-marked words at a nonzero load point or check that the
   * program fits (issue #1755), and its errors carry no IDs (issue #1744).
   *
   * @param {Buffer} buffer
   * @param {string} [secondIntroHeader=''] `p` for an `.ep` file.
   * @throws {InvalidExecutableFormatError}
   */
  loadExecutableBuffer(buffer, secondIntroHeader = '') {
    let offset = 0;

    // Read file signature
    if (buffer[offset++] !== 'o'.charCodeAt(0)) {
      this.raiseRuntimeError(new InvalidExecutableFormatError('Invalid file signature: missing "o"', { explainKey: 'NOT_LCC_FORMAT' }));
    }

    if (secondIntroHeader !== '' && buffer[offset++] !== 'p'.charCodeAt(0)) {
      this.raiseRuntimeError(new InvalidExecutableFormatError('Invalid file signature: missing "p"', { explainKey: 'NOT_LCC_FORMAT' }));
    }

    // Do not store the 'o' or 'p' signatures in headerLines

    let startAddress = 0; // Default start address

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
          this.raiseRuntimeError(new InvalidExecutableFormatError('Incomplete start address in header', { explainKey: 'BAD_EXE_HEADER' }));
        }
        startAddress = buffer.readUInt16LE(offset);
        offset += 2;
        this.headerLines.push(`S ${startAddress.toString(16).padStart(4, '0')}`);
      } else if (entryChar === 'G') {
        // Skip 'G' entry: Read address and label
        if (offset + 1 >= buffer.length) {
          this.raiseRuntimeError(new InvalidExecutableFormatError('Incomplete G entry in header', { explainKey: 'BAD_EXE_HEADER' }));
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
          this.raiseRuntimeError(new InvalidExecutableFormatError('Incomplete A entry in header', { explainKey: 'BAD_EXE_HEADER' }));
        }
        const address = buffer.readUInt16LE(offset);
        offset += 2;
        this.headerLines.push(`A ${address.toString(16).padStart(4, '0')}`);
      } else {
        // Skip unknown entries or handle as needed
        this.raiseRuntimeError(new InvalidExecutableFormatError(`Unknown header entry: '${entryChar}'`, { explainKey: 'BAD_EXE_HEADER' }));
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

    // for debugging purposes
    // console.log(`All instructions: ${this.loadPoint.toString(16).padStart(4, '0')} - ${this.memMax.toString(16).padStart(4, '0')}`);
    // for (let i = this.loadPoint; i <= this.memMax; i++) {
    //   console.log(`${i.toString(16).padStart(4, '0')}: ${this.mem[i].toString(16).padStart(4, '0')}`);
    // }

    // Set PC to loadPoint + startAddress
    this.pc = (this.loadPoint + startAddress) & 0xFFFF;
  }

  /**
   * Runs an extension handler for the vector if one is registered; otherwise the
   * LCC+ traps (halt also restores the terminal; bp waits for a key; clear,
   * sleep, nbain, cursor, srand, millis, resetc, sound, who, boop); any other
   * vector goes to the core's executeTRAP().
   */
  executeTRAP() {
    if (this._extTrapHandlers && this._extTrapHandlers[this.trapvec]) {
      return this._extTrapHandlers[this.trapvec]();
    }
    switch (this.trapvec) {
      // Keep parent's existing trap handling
      // but we add back the ones we removed from parent:
      case TRAP_HALT: // HALT
        this.running = false;
        // turn off raw mode for non-blocking input
        resetProcessStdin();
        break;
      case TRAP_BP: // bp breakpoint
        this.executeLccPlusBreakpoint();
        break;
      case TRAP_CLEAR: // clear
        this.executeClear();
        break;
      case TRAP_SLEEP: // sleep
        this.executeSleep();
        break;
      case TRAP_NBAIN: // nbain
        this.executeNonBlockingAsciiInput();
        break;
      case TRAP_CURSOR: // cursor
        this.executeToggleCursor();
        break;
      case TRAP_SRAND: // srand
        this.executeSrand();
        break;
      case TRAP_MILLIS: // millis
        this.executeMillis();
        break;
      case TRAP_RESETC: // resetc
        this.executeResetCursor();
        break;
      case TRAP_SOUND: // sound r0..r4
        this.executeSound();
        break;
      case TRAP_WHO: // who / whodis
        this.executeWho();
        break;
      case TRAP_BOOP: // boop
        this.executeBoop();
        break;
      default:
        // If it's not a known LCC+ trap, call parent's method
        super.executeTRAP();
    }
  }

  /**
   * The `bp` trap in LCC+: pauses the run until a key is pressed. Off a terminal
   * it prints `lcc+: breakpoint hit off-TTY …` and exits 1.
   */
  executeLccPlusBreakpoint() {
    if (!process.stdin.isTTY) {
      process.stderr.write('lcc+: breakpoint hit off-TTY — interactive terminal required; exiting.\n');
      fatalExit('breakpoint hit off-TTY', 1);
      return;
    }
    this.running = false;
    process.stdin.once('data', () => {
      this.running = true;
      this.startNonBlockingLoop();
    });
  }

  /**
   * Runs `rand` (`EOP_RAND`); any other extended opcode goes to the core.
   */
  executeCase10() {
    switch (this.eopcode) {
      case EOP_RAND: // rand
        this.executeRand();
        break;
      default:
        // If it's not EOP_RAND, call parent's method
        super.executeCase10();
    }
  }

  /**
   * The `clear` trap: clears the console.
   */
  executeClear() {
    console.clear();
    this.screenManipulated = true; // so a later runtime error restores first (#1032)
  }

  /**
   * The `sleep` trap: pauses the run for the number of milliseconds in sr, then
   * resumes the loop.
   */
  executeSleep() {
    const milliseconds = this.r[this.sr];
    // Stop the stepping, resume after setTimeout
    this.running = false;
    setTimeout(() => {
      if (!this.running) {
        this.running = true;
        this.startNonBlockingLoop();
      }
    }, milliseconds);
  }  

  /**
   * The `nbain` trap: dr = the oldest queued key's character code, or 0 when no
   * key is waiting. Never waits.
   */
  executeNonBlockingAsciiInput() {
    // If the queue has data, pop the oldest key,
    // otherwise return 0 (or -1) to signify "no key"
    if (this.keyQueue.length > 0) {
      const nextKey = this.keyQueue.shift();
      // We'll store the ASCII code in register DR
      this.r[this.dr] = nextKey.charCodeAt(0);
    } else {
      // No key in queue
      this.r[this.dr] = 0; 
    }
  }

  /**
   * The `cursor` trap: hides the cursor when the register is 0, otherwise shows
   * it. Does nothing when stdout isn't a terminal.
   */
  executeToggleCursor() {
    // by default, in the beginning of all programs, the cursor is visible
    // if the passed in register is 0, hide the cursor
    // if the passed in register is non-zero, show the cursor
    if (!process.stdout.isTTY) return; // escape targets stdout — guard on stdout, not stdin
    if (this.r[this.dr] === 0) {
      process.stdout.write('\u001B[?25l');
      this.screenManipulated = true; // hidden cursor must be restored on error (#1032)
      //process.stdout.write(ansiEscapes.cursorHide); // hide cursor
    } else {
      process.stdout.write('\u001B[?25h'); // show cursor
      // process.stdout.write(ansiEscapes.cursorShow); // show cursor
    }
  }

  /**
   * The `srand` trap: sets the random seed to the value in sr.
   */
  executeSrand() {
    // seed the random number generator
    // with the value in the passed in source register
    this.seed = this.r[this.sr];
  }

  /**
   * `rand dr, sr`: advances the seed and sets dr to a number between the two
   * registers' values, inclusive (compared as unsigned). The seed step is an LCG
   * (a = 48271, c = 10139, m = 2^16) and then three xorshifts; the `>> 17` one
   * always gives 0 on a 16-bit seed, so it changes nothing.
   */
  executeRand() {
    // Linear Congruential Generator (LCG) constants
    const a = 48271;    // Multiplier (commonly used LCG constant)
    const c = 10139;    // Increment (another standard value)
    const m = 0x10000;  // Modulus (2^16 for 16-bit)

    // Update seed using LCG formula, then apply three xorshift mixing steps
    this.seed = (a * this.seed + c) % m;
    this.seed ^= (this.seed << 13) & 0xFFFF;  // XOR shift left by 13
    this.seed ^= (this.seed >> 17) & 0xFFFF;  // XOR shift right by 17
    this.seed ^= (this.seed << 5) & 0xFFFF;   // XOR shift left by 5
    // console.log("new seed: " + this.seed);
    let range;
    if (this.r[this.dr] <= this.r[this.sr1]) {
      range = this.r[this.sr1] - this.r[this.dr] + 1;
      this.r[this.dr] = (this.seed % range) + this.r[this.dr];
    } else {
      range = this.r[this.dr] - this.r[this.sr1] + 1;
      this.r[this.dr] = (this.seed % range) + this.r[this.sr1];
    }
  }

  /**
   * The `millis` trap: dr = the milliseconds part (0–999) of the current time.
   */
  executeMillis() {
    this.r[this.dr] = Date.now() % 1000;
  }

  /**
   * The `resetc` trap: moves the cursor to the top left. Does nothing when stdout
   * isn't a terminal.
   */
  executeResetCursor() {
    if (!process.stdout.isTTY) return; // escape targets stdout — guard on stdout, not stdin
    process.stdout.write('\u001B[H'); // move cursor to home
    this.screenManipulated = true; // cursor moved — restore before an error print (#1032)
  }

  /**
   * The sound trap: plays the slot given by the instruction (literal form) or by
   * the value in r[sr], through the shared SoundEngine with this instance's
   * playSoundFile().
   */
  executeSound() {
    const slotIndex = (this.ir & TRAP_SOUND_LITERAL_FLAG) ? this.sr : this.r[this.sr];
    // Delegate the slot-resolve / play / BEL decision to the shared engine (#1504),
    // injecting this.playSoundFile so the instance seam (stubbable in tests) is kept.
    playSlot(slotIndex, (filePath) => this.playSoundFile(filePath));
  }

  /**
   * Plays a sound file through the SoundEngine; a seam tests can replace.
   *
   * @param {string} filePath
   * @returns {*} Whatever the SoundEngine's playSoundFile returns.
   */
  playSoundFile(filePath) {
    return playSoundFile(filePath);
  }

  /**
   * The `who`/`whodis` trap: writes the contents of `name.nnn` in the current
   * folder, trimmed and without a line ending; nothing when the file is missing.
   */
  executeWho() {
    try {
      const name = fs.readFileSync('name.nnn', 'utf8').trim();
      process.stdout.write(name);
    } catch (_) {
      // name.nnn absent
    }
  }

  /**
   * The `boop` trap: writes bopMessage() to stdout (issue #1490).
   */
  executeBoop() {
    process.stdout.write(this.bopMessage());
  }

  /**
   * The text `boop` writes: `LCCPLUS_BOOP_MESSAGE` (from the environment or
   * `.env`) and a line ending, or `Boop!\n` when it's unset or empty
   * (issue #1511).
   *
   * @returns {string}
   */
  bopMessage() {
    loadDotenvOnce();
    const custom = process.env.LCCPLUS_BOOP_MESSAGE;
    if (custom == null || custom === '') return 'Boop!\n';
    return `${custom}\n`;
  }
}

// If run directly
if (require.main === module) {
  const interpPlus = new InterpreterPlus();
  interpPlus.generateStats = false; // default to no stats
  interpPlus.main();
}

module.exports = InterpreterPlus;
module.exports.SOUND_SLOTS = SOUND_SLOTS;
