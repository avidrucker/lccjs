'use strict';
// fastcore.js — an optional fast execution loop for the LCC interpreter.
//
// The readable reference is Interpreter#step() in interpreter.js: it is what
// students read to learn how LCC executes. This module is a speed-only copy of
// that behavior for long runs. It must never change what a program does:
// tests/new/fastcore.parity.spec.js runs programs through both loops and
// requires identical output, registers, flags, memory and counters.
//
// Credit: the technique (CPU state hoisted into locals, inline decode in one
// switch, no per-step allocation, used only when no per-step hook is active) is
// Andrew McDonald's `_runFastBatch` from lccTycoon
// (github.com/AndrewMcDonald-Dev/lccTycoon), used with his permission
// (lccjs issue #1650). This version is rewritten against lccjs's current step()
// and hands every rare instruction to the reference handlers.
//
// What runs here vs. in the reference handlers:
//   inline (hot):   BR, ADD, LD, ST, BL/BLR, AND, LDR, STR, CMP, NOT, SUB, JMP/RET,
//                   MVI, LEA — each mirrors its execute*() method line for line,
//                   using the same setNZ()/setCV() flag helpers.
//   delegated:      opcode 10 (push/pop/shifts/mul/div/rem/or/xor/mvr/sext) and
//                   15 (traps: all I/O, halt, LCC+ extensions). Before calling a
//                   handler, the loop publishes pc/ir/decoded fields onto the
//                   interpreter exactly as step() does, then reloads pc after.

/**
 * True when nothing needs to observe individual steps, so the fast loop gives
 * the same result as calling step() repeatedly. The debugger, trace output,
 * breakpoints, and any subclass that overrides step() or storeMem() (e.g. the
 * interactive debugger's undo log) all force the reference loop.
 * @param {object} it An `Interpreter` (or subclass) instance.
 * @param {Function} Interpreter The `Interpreter` class itself, passed in to
 *   avoid a circular require; used to detect overridden `step`/`storeMem`.
 * @returns {boolean}
 */
function canUseFastCore(it, Interpreter) {
  return (
    it.useFastCore !== false &&
    !it.debugMode &&
    !it.traceMode &&
    it.debugBreakpoint === null &&
    it.step === Interpreter.prototype.step &&
    it.storeMem === Interpreter.prototype.storeMem
  );
}

/**
 * Execute up to `maxSteps` instructions (0 = until the program stops running).
 * Returns the number of instructions executed. Stops early when `it.running`
 * becomes false (halt, error) or when a delegated handler turns on a per-step
 * hook (e.g. a trap entering debug mode), so the caller can switch loops.
 * Call it only when `canUseFastCore` is true.
 * @param {object} it An `Interpreter` instance; its pc, registers, flags, memory
 *   and counters are updated in place.
 * @param {number} maxSteps 0 (or less) for no limit.
 * @param {Function} Interpreter The `Interpreter` class (see `canUseFastCore`).
 * @returns {number} Instructions executed in this batch.
 * @throws {InterpreterRuntimeError} Whatever a delegated handler throws (e.g.
 *   division by zero in opcode 10, bad input in a trap).
 */
function runFastBatch(it, maxSteps, Interpreter) {
  const mem = it.mem;
  const r = it.r;
  const unlimited = maxSteps <= 0;
  let pc = it.pc;
  let count = 0;

  while (it.running && (unlimited || count < maxSteps)) {
    // Fetch exactly as step() does (pc is not masked here in step() either).
    // Near the top of memory, let the reference step() handle the oddities.
    if (pc >= 0xFFFF) {
      it.pc = pc;
      it.step();
      pc = it.pc;
      count++;
      if (!canUseFastCore(it, Interpreter)) break;
      continue;
    }

    const ir = mem[pc++];
    const opcode = ir >>> 12;
    const reg9 = (ir >>> 9) & 7;           // dr / sr / branch code
    const reg6 = (ir >>> 6) & 7;           // sr1 / baser
    it.ir = ir;

    switch (opcode) {
      case 0: { // BR
        let taken;
        switch (reg9) {
          case 0: taken = it.z === 1; break;                  // brz/bre
          case 1: taken = it.z === 0; break;                  // brnz/brne
          case 2: taken = it.n === 1; break;                  // brn
          case 3: taken = it.n === it.z; break;               // brp
          case 4: taken = it.n !== it.v; break;               // brlt
          case 5: taken = it.n === it.v && it.z === 0; break; // brgt
          case 6: taken = it.c === 1; break;                  // brc/brb
          default: taken = true;                              // br/bral
        }
        if (taken) pc = (pc + ((ir << 23) >> 23)) & 0xFFFF;
        it.hasJumped = taken;
        break;
      }
      case 1: { // ADD
        const x = r[reg6];
        const y = (ir & 0x20) ? ((ir << 27) >> 27) : r[ir & 7];
        const result = (x + y) & 0xFFFF;
        it.setNZ(result);
        it.setCV(result, x, y);
        r[reg9] = result;
        break;
      }
      case 2: // LD
        r[reg9] = mem[(pc + ((ir << 23) >> 23)) & 0xFFFF];
        break;
      case 3: { // ST
        const address = (pc + ((ir << 23) >> 23)) & 0xFFFF;
        mem[address] = r[reg9];
        if (address > it.memMax) it.memMax = address;
        break;
      }
      case 4: // BL / BLR
        r[7] = pc;
        pc = (ir & 0x800)
          ? (pc + ((ir << 21) >> 21)) & 0xFFFF
          : (r[reg6] + ((ir << 26) >> 26)) & 0xFFFF;
        it.hasJumped = true;
        break;
      case 5: // AND
        r[reg9] = (ir & 0x20) ? (r[reg6] & ((ir << 27) >> 27)) : (r[reg6] & r[ir & 7]);
        it.setNZ(r[reg9]);
        break;
      case 6: // LDR
        r[reg9] = mem[(r[reg6] + ((ir << 26) >> 26)) & 0xFFFF];
        break;
      case 7: // STR
        mem[(r[reg6] + ((ir << 26) >> 26)) & 0xFFFF] = r[reg9];
        break;
      case 8:    // CMP
      case 11: { // SUB
        const x = it.toSigned16(r[reg6]);
        const y = it.toSigned16((ir & 0x20) ? ((ir << 27) >> 27) : r[ir & 7]);
        const negY = -y;
        const sum = x + negY;
        const result = sum & 0xFFFF;
        it.setNZ(result);
        it.setCV(sum, x, negY);
        if (opcode === 11) r[reg9] = result;
        break;
      }
      case 9: // NOT
        r[reg9] = (~r[reg6]) & 0xFFFF;
        it.setNZ(r[reg9]);
        break;
      case 12: // JMP / RET
        pc = (r[reg6] + ((ir << 26) >> 26)) & 0xFFFF;
        it.hasJumped = true;
        break;
      case 13: // MVI
        r[reg9] = (ir << 23) >> 23;
        break;
      case 14: // LEA
        r[reg9] = (pc + ((ir << 23) >> 23)) & 0xFFFF;
        break;
      default: { // 10 (extended ops) and 15 (traps): the reference handlers
        it.pc = pc;
        Object.assign(it, it.decode(ir));
        if (opcode === 10) it.executeCase10();
        else it.executeTRAP();
        pc = it.pc;
        break;
      }
    }

    // Per-step bookkeeping that step() does after every instruction.
    it.instructionsExecuted++;
    const sp = r[6];
    const stackSize = sp === 0 ? 0 : 65536 - sp;
    if (stackSize > it.maxStackSize) it.maxStackSize = stackSize;
    count++;

    if ((opcode === 10 || opcode === 15) && !canUseFastCore(it, Interpreter)) break;
  }

  // Leave the interpreter exactly as step() would have: pc, and the decoded
  // fields of the last instruction published on the instance.
  it.pc = pc;
  if (count > 0) Object.assign(it, it.decode(it.ir));
  return count;
}

module.exports = { canUseFastCore, runFastBatch };
