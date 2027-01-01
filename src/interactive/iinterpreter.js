// iinterpreter.js — Interactive stepping debugger extending lccjs's core Interpreter
// Enables forward/backward step-through execution with time-travel via snapshot log.
//
// Architecture:
//   class IInterpreter extends Interpreter
//   - this.snapshot[]: per-instruction state delta (registers, flags, pc, ir, memory change)
//   - this.currentIteration: which snapshot index is current (0 = initial state)
//   - Efficient mode (-e): disables snapshots for long-running programs (forward-only)
//
// Entry point: src/interactive/ilcc.js (see @todo #88)
// Reference:   ItBeCharlie/interactive_lccjs/src/interactive/iinterpreter.js (~2405 lines)

'use strict';

const Interpreter = require('../core/interpreter');
const { h4, REG_ALIASES } = require('../core/debug/format');
const { diffRegisters, diffFlags } = require('../core/debug/stateDelta');
const { suggestClosest } = require('../utils/suggest');

class IInterpreter extends Interpreter {
  /**
   * Makes a core Interpreter with the debugger's state: the snapshot log for
   * stepping backward, the display settings (memory base and rows, stack anchor,
   * pane layout, code rows), and the captured program output.
   */
  constructor() {
    super();

    // Snapshot / time-travel state
    this.snapshot = [];           // Per-instruction state deltas; index 0 = initial state
    this.currentIteration = 0;   // Which snapshot index is currently active (≥ 0)
    this.memoryChange = null;     // Most-recent memory delta; set by initSnapshot() and step()
    this._stepWrites = [];        // Writes captured by storeMem() during the in-flight step()

    // Mode flags (set from CLI options in runInteractive)
    this.efficientMode = false;   // -e: disable snapshot logging (forward-only, lower memory)
    this.colorblindMode = false;  // -c: alternate ANSI color palette

    // Display configuration — mutable at runtime via prompt commands
    this.memDisplayBase = 0;      // a{hex}: base address for the memory pane
    this.memDisplayRows = 2;      // m{int}: number of rows (8 words each) in the memory pane
    this.stackAnchor = 'sp';      // s{hex|register}: anchor for the stack pane

    // Label → address map from the assembler, wired in by ilcc.js when a source
    // file was assembled this session. null when a .e was loaded directly
    // (no assembler ran, so no symbols are available). Used by the a{label}
    // memory command to resolve labels to addresses. (#1041)
    this.symbolTable = null;

    // Pane layout — l{layout} command; up to 3 columns separated by /
    // Pane chars: r=registers, c=code snippet, m=memory, o=output
    this.paneLayout = { column0: 'ro', column1: 'mc', column2: '' };

    // Number of context rows (above + below current PC) shown in the code pane.
    // c{N} sets this at runtime; c0 hides the pane (matches Charlie's convention).
    this.codeContextRows = 5;

    // Program output buffer — captures aout/dout/sout etc. for the 'o' pane
    // Populated via writeOutput() override; does NOT go to stdout during interactive mode
    this.programOutput = '';
  }

  /**
   * Captures program output for the Output pane (and `output`) instead of writing
   * it to stdout, so it doesn't break the interactive screen.
   *
   * @param {string} message
   */
  writeOutput(message) {
    this.programOutput += message;
    this.output += message;
  }

  /**
   * Captures dout, udout, hout and aout output for the Output pane, as
   * writeOutput() does (with a line ending in debug mode, as in the core).
   *
   * @param {string} message
   */
  writeDebugOutputOrElse(message) {
    const rendered = this.debugMode ? message + '\n' : message;
    this.programOutput += rendered;
    this.output += rendered;
  }

  /**
   * Records each run-time store as `{address, old, new}` before making it, so a
   * backward step can undo it wherever it lands, stack included (issue #1085).
   * One instruction can record several (sin writes a whole string). Efficient
   * mode records nothing, since it can't step backward.
   *
   * @param {number} address
   * @param {number} value
   */
  storeMem(address, value) {
    if (!this.efficientMode) {
      this._stepWrites.push({ address, old: this.mem[address], new: value });
    }
    super.storeMem(address, value);
  }

  /**
   * Records the state before the first instruction as `snapshot[0]` and resets
   * `currentIteration` to 0. Call it after loading the program (pc, registers,
   * `initialMem` set). `snapshot[0]` has no writes to undo.
   */
  initSnapshot() {
    this.snapshot = [];
    this.currentIteration = 0;
    // snapshot[0] is the pre-execution baseline; it has no write to undo. Memory
    // is restored by replaying per-step write deltas in reverse down to
    // targetIteration+1, so snapshot[0].memory.writes is never replayed — an
    // empty list is correct and sufficient (#1085).
    this.memoryChange = { writes: [] };
    const logEntry = {
      pc: this.pc,
      ir: 0,
      running: this.running,
      registers: Array.from(this.r),
      flags: { c: this.c, v: this.v, n: this.n, z: this.z },
      memory: this.memoryChange,
      programOutputLength: this.programOutput.length,
      outputLength: this.output.length,
    };
    this.snapshot.push(logEntry);
  }

  /**
   * Runs one instruction (the core's step()) and records the state after it, with
   * that step's memory writes, at `snapshot[currentIteration + 1]` (overwriting
   * it after a backward step), then advances `currentIteration`. In efficient
   * mode only the last two entries are kept while `currentIteration` keeps
   * counting, so `runInteractive`'s render reads those two slots, not
   * `snapshot[currentIteration]` (issue #1758).
   */
  step() {
    // 1. Reset the per-step write log; storeMem() appends to it during execution.
    this._stepWrites = [];

    // 2. Execute the instruction (stores are captured via storeMem()).
    super.step();

    // 3. Record this step's memory writes as the delta.
    this.memoryChange = { writes: this._stepWrites };

    // 4. Build the log entry for this step
    const logEntry = {
      pc: this.pc,
      ir: this.ir,
      running: this.running,
      registers: Array.from(this.r),
      flags: { c: this.c, v: this.v, n: this.n, z: this.z },
      memory: this.memoryChange,
      programOutputLength: this.programOutput.length,
      outputLength: this.output.length,
    };

    // 6. Append / overwrite snapshot at the next position
    const nextIdx = this.currentIteration + 1;
    if (!this.efficientMode) {
      if (nextIdx >= this.snapshot.length) {
        this.snapshot.push(logEntry);
      } else {
        // Re-stepping already-snapshotted territory (after backward step + re-forward)
        this.snapshot[nextIdx] = logEntry;
      }
    } else {
      // Efficient mode: keep only the two most-recent entries (prev + current)
      if (this.snapshot.length < 2) {
        this.snapshot.push(logEntry);
      } else {
        this.snapshot[0] = this.snapshot[1];
        this.snapshot[1] = logEntry;
      }
    }
    this.currentIteration = nextIdx;
  }

  /**
   * Steps forward `stepNumber` instructions (stopping when the program halts) or,
   * when negative, back to `snapshot[currentIteration + stepNumber]` (at least
   * 0). 0 does nothing. Backward steps are ignored in efficient mode.
   *
   * @param {number} stepNumber
   */
  handleSteps(stepNumber) {
    if (stepNumber === 0) return; // re-display without stepping

    if (stepNumber > 0) {
      for (let i = 0; i < stepNumber && this.running; i++) {
        this.step();
      }
    } else {
      if (this.efficientMode) return; // backward not supported in efficient mode
      const newIteration = Math.max(this.currentIteration + stepNumber, 0);
      this.restorePrevState(newIteration);
      this.currentIteration = newIteration;
    }
  }

  /**
   * Restores the state recorded in `snapshot[targetIteration]`: pc, running,
   * flags and registers from the entry; memory by undoing each later step's
   * writes, newest first (a step's own writes produced its state, so they stay);
   * program output cut back to its length then. Input already read isn't put
   * back (issue #1129).
   *
   * @param {number} targetIteration
   */
  restorePrevState(targetIteration) {
    const log = this.snapshot[targetIteration];

    // Restore CPU
    this.pc = log.pc;
    this.running = log.running !== undefined ? log.running : true;
    this.c = log.flags.c;
    this.v = log.flags.v;
    this.n = log.flags.n;
    this.z = log.flags.z;
    for (let i = 0; i < 8; i++) this.r[i] = log.registers[i];

    // Restore memory by undoing each step's writes from currentIteration down to
    // targetIteration+1.
    for (let i = this.currentIteration; i > targetIteration; i--) {
      this.restorePrevMemory(i);
    }

    this.programOutput = this.programOutput.slice(0, log.programOutputLength || 0);
    this.output = this.output.slice(0, log.outputLength || 0);
  }

  /**
   * Undoes the writes recorded in `snapshot[state]`, in reverse order, so two
   * stores to the same address in one step restore the earliest old value.
   *
   * @param {number} state
   */
  restorePrevMemory(state) {
    const entry = this.snapshot[state];
    const writes = entry && entry.memory && entry.memory.writes;
    if (!writes) return;
    for (let i = writes.length - 1; i >= 0; i--) {
      this.mem[writes[i].address] = writes[i].old;
    }
  }

  /**
   * The register text: r0–lr in two rows, then pc and ir, then NZCV. Values
   * that changed since `prevSnapshot` are bright green, or marked `*` in
   * colorblind mode (`-c`); with no `prevSnapshot`, nothing is marked.
   *
   * @param {object|undefined} prevSnapshot
   * @param {object} currSnapshot
   * @returns {string}
   */
  displayRegisters(prevSnapshot, currSnapshot) {
    const prev = prevSnapshot;
    const curr = currSnapshot;

    // Shared "what changed" computation (same as the core debugger). When there is
    // no previous snapshot (initial state) nothing is highlighted.
    const changedRegs = prev
      ? new Set(diffRegisters(prev.registers, curr.registers).map((d) => d.i))
      : new Set();
    const changedFlags = prev
      ? diffFlags(prev.flags, curr.flags)
      : { n: false, z: false, c: false, v: false };

    const fmt = (name, idx) => {
      const val = h4(curr.registers[idx]);
      if (changedRegs.has(idx)) {
        return this.colorblindMode
          ? `*${name}: ${val}`
          : `${name}: \x1b[92m${val}\x1b[0m`;
      }
      return `${name}: ${val}`;
    };

    const fmtFlag = (name, flagKey, newVal) => {
      if (changedFlags[flagKey]) {
        return this.colorblindMode
          ? `*${name}:${newVal}`
          : `${name}:\x1b[92m${newVal}\x1b[0m`;
      }
      return `${name}:${newVal}`;
    };

    const lines = [
      `${fmt('r0',0)}  ${fmt('r1',1)}  ${fmt('r2',2)}  ${fmt('r3',3)}`,
      `${fmt('r4',4)}  ${fmt('fp',5)}  ${fmt('sp',6)}  ${fmt('lr',7)}`,
      `pc: ${h4(curr.pc)}  ir: ${h4(curr.ir)}`,
    ];

    const nzcv = ['n','z','c','v']
      .map((f) => fmtFlag(f.toUpperCase(), f, curr.flags[f]))
      .join(' ');
    lines.push(`NZCV: ${nzcv}`);

    return lines.join('\n');
  }

  /**
   * The memory text: `rows` lines of 8 words from `baseAddr`, each `ADDR: w0 … w7`
   * in 4-digit hex, stopping at 0xFFFF.
   *
   * @param {number} baseAddr
   * @param {number} rows
   * @returns {string}
   */
  displayMemory(baseAddr, rows) {
    let output = '';
    for (let row = 0; row < rows; row++) {
      const rowAddr = baseAddr + row * 8;
      if (rowAddr > 0xFFFF) break;
      const words = [];
      for (let col = 0; col < 8; col++) {
        const addr = rowAddr + col;
        if (addr > 0xFFFF) break;
        words.push(h4(this.mem[addr]));
      }
      output += `${h4(rowAddr)}: ${words.join(' ')}\n`;
    }
    return output;
  }

  /**
   * The stack text: 8 words starting 4 below the anchor (not below 0), with sp
   * marked `>` and `<- sp`.
   *
   * @param {number|string} anchor An address, a register name (`r0`–`r7`, `fp`,
   *   `sp`, `lr`), or hex text. Anything else reads as NaN, which shows the
   *   stack at 0.
   * @returns {string}
   */
  displayStack(anchor) {
    let baseAddr;
    if (typeof anchor === 'number') {
      baseAddr = anchor & 0xFFFF;
    } else if (Object.prototype.hasOwnProperty.call(REG_ALIASES, anchor)) {
      baseAddr = this.r[REG_ALIASES[anchor]] & 0xFFFF;
    } else {
      baseAddr = parseInt(anchor, 16) & 0xFFFF;
    }

    const sp = this.r[6] & 0xFFFF;
    const DISPLAY_ROWS = 8;
    const startAddr = Math.max(0, baseAddr - Math.floor(DISPLAY_ROWS / 2));
    let output = `Stack @ ${anchor} (${h4(baseAddr)}):\n`;
    for (let i = 0; i < DISPLAY_ROWS; i++) {
      const addr = startAddr + i;
      if (addr > 0xFFFF) break;
      const val = h4(this.mem[addr]);
      const marker = addr === sp ? '>' : ' ';
      const label = addr === sp ? '  <- sp' : '';
      output += `${marker} ${h4(addr)}: ${val}${label}\n`;
    }
    return output;
  }

  /**
   * The source lines around pc, `contextRows` above and below, the pc line marked
   * `->`. Without a source map (an `.e` file loaded directly) or when pc isn't a
   * code-producing line, a one-line `[no source …]` / `[source unknown …]` note.
   *
   * @param {{addressToLine: Map<number, {lineNumber: number, sourceLine: string}>, allLines: string[]}|null} sourceMap
   * @param {number} [contextRows=3]
   * @returns {string}
   */
  displayCodeSnippet(sourceMap, contextRows = 3) {
    if (!sourceMap || !sourceMap.addressToLine || !sourceMap.allLines) {
      return `   [no source — PC: ${this.pc.toString(16).padStart(4, '0')}]\n`;
    }

    const entry = sourceMap.addressToLine.get(this.pc);
    if (!entry) {
      // PC is between code-producing lines (e.g. data word, or past end of program)
      return `   [source unknown — PC: ${this.pc.toString(16).padStart(4, '0')}]\n`;
    }

    const { lineNumber } = entry; // 1-indexed
    const allLines = sourceMap.allLines;
    const totalLines = allLines.length;

    const firstLine = Math.max(0, lineNumber - 1 - contextRows);     // 0-indexed
    const lastLine  = Math.min(totalLines - 1, lineNumber - 1 + contextRows); // 0-indexed

    let output = '';
    for (let i = firstLine; i <= lastLine; i++) {
      const lineNum1 = i + 1; // back to 1-indexed for display
      const marker   = (lineNum1 === lineNumber) ? '->' : '  ';
      const lineStr  = (allLines[i] !== undefined) ? allLines[i] : '';
      output += `${marker} ${String(lineNum1).padStart(4)}: ${lineStr}\n`;
    }
    return output;
  }

  // ─── Box rendering helpers ────────────────────────────────────────────────
  // All pane lines are exactly 48 visible characters wide so columns can be
  // placed side-by-side without misalignment.

  /**
   * @param {string} title
   * @returns {string} A 48-character box top with the title centred.
   */
  _boxTop(title) {
    const label = `┤ ${title} ├`;
    const inner = 46; // chars between ┌ and ┐
    const dashes = inner - label.length;
    const left = Math.floor(dashes / 2);
    const right = dashes - left;
    return `┌${'─'.repeat(left)}${label}${'─'.repeat(right)}┐`;
  }

  /**
   * @returns {string} A 48-character box bottom.
   */
  _boxBottom() {
    return `└${'─'.repeat(46)}┘`;
  }

  /**
   * @param {string} str
   * @returns {number} Its length without ANSI color codes.
   */
  _visibleLen(str) {
    return str.replace(/\x1b\[[0-9;]*m/g, '').length;
  }

  /**
   * Puts `content` in a 48-character `│ … │` line, padded by its visible length
   * so colored text lines up. Longer content isn't cut.
   *
   * @param {string} content
   * @returns {string}
   */
  _boxLine(content) {
    const vis = this._visibleLen(content);
    const pad = Math.max(0, 44 - vis);
    return `│ ${content}${' '.repeat(pad)} │`;
  }

  // ─── Pane rendering methods (each returns string[]) ───────────────────────

  /**
   * @param {object|undefined} prevSnap
   * @param {object} currSnap
   * @returns {string[]} The Registers box: registers and stack.
   */
  registerPane(prevSnap, currSnap) {
    const text = this.displayRegisters(prevSnap, currSnap) + '\n' +
                 this.displayStack(this.stackAnchor);
    const lines = text.split('\n').filter((l) => l !== '');
    return [this._boxTop('Registers'), ...lines.map((l) => this._boxLine(l)), this._boxBottom()];
  }

  /**
   * @param {object|null} sourceMap
   * @returns {string[]} The Code Snippet box, or [] with no source map or when
   *   `codeContextRows` is 0.
   */
  codePane(sourceMap) {
    if (!sourceMap || this.codeContextRows === 0) return [];
    const text = this.displayCodeSnippet(sourceMap, this.codeContextRows);
    const lines = text.split('\n').filter((l) => l !== '');
    return [this._boxTop('Code Snippet'), ...lines.map((l) => this._boxLine(l)), this._boxBottom()];
  }

  /**
   * @returns {string[]} The Memory box, from `memDisplayBase`, `memDisplayRows`
   *   rows.
   */
  memoryPane() {
    const text = this.displayMemory(this.memDisplayBase, this.memDisplayRows);
    const lines = text.split('\n').filter((l) => l !== '');
    return [this._boxTop('Memory'), ...lines.map((l) => this._boxLine(l)), this._boxBottom()];
  }

  /**
   * @returns {string[]} The Output box: the captured program output, one box
   *   line per output line, without a trailing empty line or carriage returns.
   */
  outputPane() {
    const raw = this.programOutput || '';
    const lines = raw.split('\n');
    // Drop a trailing empty string from split so we don't show a blank final row
    if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    return [
      this._boxTop('Output'),
      ...lines.map((l) => this._boxLine(l.replace(/\r/g, ''))),
      this._boxBottom(),
    ];
  }

  /**
   * @param {string} paneId `r`, `c`, `m` or `o`; anything else gives [].
   * @param {object|undefined} prevSnap
   * @param {object} currSnap
   * @param {object|null} sourceMap
   * @returns {string[]}
   */
  paneLines(paneId, prevSnap, currSnap, sourceMap) {
    switch (paneId) {
      case 'r': return this.registerPane(prevSnap, currSnap);
      case 'c': return this.codePane(sourceMap);
      case 'm': return this.memoryPane();
      case 'o': return this.outputPane();
      default:  return [];
    }
  }

  // ─── Multi-column display ─────────────────────────────────────────────────

  /**
   * Writes the panes to stdout in up to three side-by-side columns, as
   * `paneLayout` says, padding a shorter column with blanks.
   *
   * @param {object|undefined} prevSnap
   * @param {object} currSnap
   * @param {object|null} sourceMap
   * @returns {number} The number of lines written plus 1, for clearLines() before
   *   the next render.
   */
  displayInteractiveMode(prevSnap, currSnap, sourceMap) {
    const BLANK = ' '.repeat(48);
    const columns = [[], [], []];

    for (let i = 0; i < 3; i++) {
      const tokens = this.paneLayout[`column${i}`] || '';
      for (const ch of tokens) {
        columns[i].push(...this.paneLines(ch, prevSnap, currSnap, sourceMap));
      }
    }

    const height = Math.max(columns[0].length, columns[1].length, columns[2].length);
    let out = '\n';
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < 3; col++) {
        if (columns[col][row] !== undefined) {
          out += columns[col][row];
        } else if (columns[col].length > 0) {
          out += BLANK;
        }
      }
      out += '\n';
    }

    process.stdout.write(out);
    return (out.match(/\n/g) || []).length + 1; // +1 for console.log trailing newline
  }

  /**
   * Reads an `l` command's layout, such as `ro/mc` or `r/c/mo`: up to 3 columns
   * separated by `/`, each made of `r`, `c`, `m`, `o`.
   *
   * @param {string} inputLine
   * @returns {{error: string, paneLayout: {column0: string, column1: string, column2: string}}}
   *   `error` is empty when the layout is valid.
   */
  handlePaneLayout(inputLine) {
    const result = { error: '', paneLayout: { column0: '', column1: '', column2: '' } };
    const parts = inputLine.split('/');
    if (parts.length > 3) {
      result.error = 'Layout supports at most 3 columns (separated by /).';
      return result;
    }
    for (let i = 0; i < parts.length; i++) {
      for (const ch of parts[i]) {
        if (!'rcmo'.includes(ch)) {
          result.error = `'${ch}' is not a valid pane identifier. Use r, c, m, or o.`;
          return result;
        }
        result.paneLayout[`column${i}`] += ch;
      }
    }
    return result;
  }

  /**
   * Moves the cursor up `n` lines and clears to the end of the screen.
   *
   * @param {number} n
   */
  clearLines(n) {
    if (n > 0) {
      process.stdout.write(`\x1b[${n}A`);
      process.stdout.write('\x1b[0J');
    }
  }

  /**
   * Reads one prompt line, then drops the line ending readLineFromStdin() leaves
   * at the front of the input buffer for `ain`, since no `ain` reads happen
   * between commands.
   *
   * @returns {{inputLine: string, isSimulated: boolean, isEOF?: boolean}}
   */
  _readCommand() {
    const result = this.readLineFromStdin();
    if (this.inputBuffer && this.inputBuffer[0] === '\n') {
      this.inputBuffer = this.inputBuffer.slice(1);
    }
    return result;
  }

  /**
   * The interactive prompt loop. Records the starting state, draws the panes,
   * then reads `Input: ` lines until `q`. Each command goes to the first
   * COMMAND_REGISTRY entry that matches it (issue #1342); an unmatched one
   * prints `Unknown command`. Commands: `{N}` / `{-N}` step forward / back,
   * Enter repeats the last step count, `0` redraws, `a{hex|label}`, `m{N}`,
   * `c{N}`, `s{anchor}`, `l{layout}`, `h`, `q`.
   *
   * @param {object|null} sourceMap null when an `.e` file was loaded directly.
   */
  runInteractive(sourceMap) {
    this.initSnapshot();
    this.spInitial = this.r[6];

    let newlineCount = 0;

    const render = () => {
      // Efficient mode keeps only the last two entries (see step()), so read
      // those two slots instead of indexing by currentIteration, as Charlie's
      // interactive_lccjs does with stateUpdates(0, 1) (issue #1758).
      const currIdx = this.efficientMode ? this.snapshot.length - 1 : this.currentIteration;
      const prevIdx = Math.max(0, currIdx - 1);
      const prev = this.snapshot[prevIdx];
      const curr = this.snapshot[currIdx];
      this.clearLines(newlineCount);
      newlineCount = this.displayInteractiveMode(prev, curr, sourceMap);
      if (!this.running) {
        process.stdout.write('--- Program halted. Step back with -N, or quit with q. ---\n');
        newlineCount++;
      }
    };

    render();
    process.stdout.write("Enter 'h' for help.\n");
    newlineCount++;

    let lastStep = 1;

    // Dispatch is data-driven from COMMAND_REGISTRY (#1342): the first entry
    // whose match() accepts `cmd` handles it and returns an `effect` describing
    // the loop-state side-effects. This is the single source of truth that
    // displayHelp() is also generated from, so the two cannot drift, and the
    // collision guard prevents two commands claiming the same key.
    while (true) {
      process.stdout.write('Input: ');
      const { inputLine } = this._readCommand();
      const cmd = inputLine.trim();

      let handled = false;
      for (const entry of COMMAND_REGISTRY) {
        const m = matchCommand(cmd, entry);
        if (!m.matched) continue;
        const effect = entry.run(this, m.arg, lastStep) || {};
        if (effect.break) return;                          // q
        if (effect.output) process.stdout.write(effect.output);
        if (effect.resetNewline) newlineCount = 0;
        if (effect.incNewline) newlineCount++;
        if (effect.setLastStep !== undefined) lastStep = effect.setLastStep;
        if (effect.render) render();
        handled = true;
        break;
      }

      if (!handled) {
        process.stdout.write(`Unknown command: ${cmd}. Enter 'h' for help.\n`);
        newlineCount++;
      }
    }
  }

  /**
   * Reads an `a` command's argument: a label in the symbol table first (so a
   * label named `face` isn't read as 0xface), then hex (issue #1041).
   *
   * @param {string} arg
   * @returns {{address: number|null, error: string|null}} Both null for an empty
   *   argument; an error, with a "Did you mean" when possible, for anything else.
   */
  resolveMemAddress(arg) {
    if (!arg) return { address: null, error: null };

    const table = this.symbolTable;
    if (table && Object.prototype.hasOwnProperty.call(table, arg)) {
      return { address: table[arg] & 0xFFFF, error: null };
    }

    const n = parseInt(arg, 16);
    if (!isNaN(n)) {
      return { address: n & 0xFFFF, error: null };
    }

    let msg = `Error: '${arg}' is not a known label or hex address.`;
    if (table) {
      const suggestion = suggestClosest(arg, Object.keys(table));
      if (suggestion) msg += ` Did you mean '${suggestion}'?`;
    }
    return { address: null, error: msg };
  }

  /**
   * The help text, built from COMMAND_REGISTRY in reading order (steps first), so
   * it can't drift from the commands (issue #1342).
   *
   * @returns {string}
   */
  displayHelp() {
    // Rendered in a reader-friendly order (steps first), decoupled from dispatch
    // precedence. The parity guard (command-registry.spec.js) fails if a command
    // is omitted here, so this list cannot silently drift from the registry.
    const HELP_ORDER = ['{N}', '0', '<enter>', 'a', 'm', 'c', 's', 'l', 'h', 'q'];
    const ordered = COMMAND_REGISTRY
      .filter((e) => e.helpLabel)
      .slice()
      .sort((a, b) => HELP_ORDER.indexOf(a.key) - HELP_ORDER.indexOf(b.key));
    const lines = ['ilcc interactive commands:'];
    for (const entry of ordered) {
      lines.push(`  ${entry.helpLabel.padEnd(11)} ${entry.help}`);
      if (entry.helpExtra) lines.push(...entry.helpExtra);
    }
    return lines.join('\n') + '\n';
  }
}

// ── Interactive command registry (#1342) ────────────────────────────────────
// Single source of truth for the ilcc `-i` TUI command surface; drives both the
// runInteractive() dispatch and the generated displayHelp(). Mirrors the
// assembler's `_instructionTable` idiom. Provenance per
// docs/debugger-command-registry.md (CH = Charlie's interactive_lccjs, which
// lccjs's ILCC is derived from). `test` points to the proving spec file or a
// `pending(#child)` marker (coverage guard, #1343).
//
// Entry: { key, match: 'exact'|'prefix'|'numeric'|'empty', minLen?, aliases?,
//          helpLabel, help, helpExtra?, provenance, test,
//          run(interp, arg, lastStep) -> effect }
// effect: { render?, output?, incNewline?, resetNewline?, setLastStep?, break? }
const COMMAND_REGISTRY = [
  {
    key: 'q', match: 'exact', helpLabel: 'q', help: 'quit',
    provenance: 'CH', test: 'interactive.unit.spec.js',
    run: () => ({ break: true }),
  },
  {
    key: 'h', match: 'exact', helpLabel: 'h', help: 'show this help',
    provenance: 'CH', test: 'interactive.unit.spec.js',
    run: (interp) => ({ output: interp.displayHelp(), resetNewline: true }),
  },
  {
    key: '0', match: 'exact', helpLabel: '0', help: 're-display without stepping',
    provenance: 'CH', test: 'interactive.unit.spec.js',
    run: () => ({ render: true }),
  },
  {
    key: 'a', match: 'prefix', helpLabel: 'a{hex|label}',
    help: 'set memory base address  (e.g. a0010, amyData)',
    provenance: 'CH', test: 'interactive.unit.spec.js',
    run: (interp, arg) => {
      const { address, error } = interp.resolveMemAddress(arg.trim());
      if (error) return { output: error + '\n', incNewline: true };
      if (address !== null) interp.memDisplayBase = address;
      return { render: true };
    },
  },
  {
    key: 'm', match: 'prefix', helpLabel: 'm{N}',
    help: 'set memory row count     (e.g. m4)',
    provenance: 'CH', test: 'interactive.unit.spec.js',
    run: (interp, arg) => {
      const n = parseInt(arg);
      if (!isNaN(n) && n >= 0) interp.memDisplayRows = n;
      return { render: true };
    },
  },
  {
    key: 's', match: 'prefix', minLen: 2, helpLabel: 's{anchor}',
    help: 'set stack anchor         (e.g. ssp, sfff2)',
    provenance: 'CH', test: 'interactive.unit.spec.js',
    run: (interp, arg) => { interp.stackAnchor = arg; return { render: true }; },
  },
  {
    key: 'c', match: 'prefix', helpLabel: 'c{N}',
    help: 'set code context rows    (e.g. c5, c0=hide)',
    provenance: 'CH', test: 'interactive.unit.spec.js',
    run: (interp, arg) => {
      if (arg === '') {
        interp.codeContextRows = 0;
      } else {
        const n = parseInt(arg, 10);
        if (!isNaN(n) && n >= 0) {
          interp.codeContextRows = n;
        } else {
          return {
            output: 'Error: c{N} expects a non-negative integer (e.g. c5, c0).\n',
            incNewline: true,
          };
        }
      }
      return { render: true };
    },
  },
  {
    key: 'l', match: 'prefix', helpLabel: 'l{layout}',
    help: 'set pane layout          (e.g. lro/mc, lr/c/mo)',
    helpExtra: [
      '              panes: r=registers  c=code  m=memory  o=output',
      '              use / to separate columns  (up to 3)',
    ],
    provenance: 'CH', test: 'interactive.unit.spec.js',
    run: (interp, arg) => {
      const result = interp.handlePaneLayout(arg);
      if (result.error) return { output: `Error: ${result.error}\n`, incNewline: true };
      interp.paneLayout = result.paneLayout;
      return { render: true };
    },
  },
  {
    key: '{N}', match: 'numeric', helpLabel: '{N}', help: 'step forward N instructions',
    helpExtra: [
      '  {-N}        step backward N instructions (time-travel re-simulation)',
      '              rewind restores registers, memory & output; consumed input is not rewound',
    ],
    provenance: 'CH', test: 'interactive.unit.spec.js',
    run: (interp, cmd) => {
      const n = parseInt(cmd, 10);
      const setLastStep = n !== 0 ? n : undefined;
      if (n > 0 && !interp.running) {
        return {
          output: 'Program has halted. Step back with -N first.\n',
          incNewline: true, setLastStep,
        };
      }
      interp.handleSteps(n);
      return { render: true, setLastStep };
    },
  },
  {
    key: '<enter>', match: 'empty', helpLabel: '<enter>', help: 'repeat last step count',
    provenance: 'CH', test: 'interactive.unit.spec.js',
    run: (interp, _arg, lastStep) => {
      if (lastStep > 0 && !interp.running) {
        return { output: 'Program has halted. Step back with -N first.\n', incNewline: true };
      }
      interp.handleSteps(lastStep);
      return { render: true };
    },
  },
];

/**
 * Whether a command line matches a registry entry, and its argument. An exact
 * alias always matches; otherwise by the entry's `match`: `exact` (the key),
 * `empty` (blank line), `numeric` (anything `parseInt` reads as a number, so
 * `5abc` is 5), or `prefix` (starts with the key and is at least `minLen` long;
 * the argument is the rest).
 *
 * @param {string} cmd The trimmed line.
 * @param {object} entry A COMMAND_REGISTRY entry.
 * @returns {{matched: boolean, arg?: string}}
 */
function matchCommand(cmd, entry) {
  // Exact aliases (#1531): an entry may carry `aliases: [...]` — extra tokens that
  // dispatch to the same `run` as the primary key. The collision guard already
  // reserves them; honor them here so they actually route (exact match, no arg),
  // regardless of the entry's primary match mode.
  if (entry.aliases && entry.aliases.includes(cmd)) {
    return { matched: true, arg: '' };
  }
  switch (entry.match) {
    case 'exact':
      return cmd === entry.key ? { matched: true, arg: '' } : { matched: false };
    case 'empty':
      return cmd === '' ? { matched: true, arg: '' } : { matched: false };
    case 'numeric':
      return !Number.isNaN(parseInt(cmd, 10)) ? { matched: true, arg: cmd } : { matched: false };
    case 'prefix': {
      const minLen = entry.minLen || 1;
      if (cmd.startsWith(entry.key) && cmd.length >= minLen) {
        return { matched: true, arg: cmd.slice(entry.key.length) };
      }
      return { matched: false };
    }
    default:
      return { matched: false };
  }
}

/**
 * Throws when two entries, or their aliases, claim the same key (issue #1342).
 * Runs when the module loads.
 *
 * @param {object[]} registry
 * @returns {object[]} The same registry.
 */
function validateCommandRegistry(registry) {
  const seen = new Set();
  for (const entry of registry) {
    for (const k of [entry.key, ...(entry.aliases || [])]) {
      if (seen.has(k)) {
        throw new Error(`ilcc COMMAND_REGISTRY: duplicate command key '${k}'`);
      }
      seen.add(k);
    }
  }
  return registry;
}
validateCommandRegistry(COMMAND_REGISTRY);

IInterpreter.COMMAND_REGISTRY = COMMAND_REGISTRY;
IInterpreter.matchCommand = matchCommand;
IInterpreter.validateCommandRegistry = validateCommandRegistry;

module.exports = IInterpreter;
