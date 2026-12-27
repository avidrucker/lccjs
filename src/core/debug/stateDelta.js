// stateDelta.js — pure machine-state diff helpers for the debug / interactive layers.
//
// Canonical home for the register/flag diff computation shared across interpreter.js
// and iinterpreter.js. Pure functions — no machine state, no I/O, no formatting —
// so both the oracle-parity debugger and the interactive TUI share the "what changed"
// computation while each renders it itself.
//
// IMPORTANT — flags/pc are NOT fully shared by design:
//   The core oracle debugger (interpreter.js) renders flags/pc *fire-once* — it shows
//   <NZCV=…>/<pc=…> when an instruction SET them (this.flagsSet / this.hasJumped),
//   not when their value changed — because that is what the real `lcc` does and the
//   output is byte-exact-tested. So interpreter.js uses ONLY diffRegisters() here.
//   The value-based diffFlags()/pcChanged() below are for the interactive TUI, which
//   highlights on value change. Do not route interpreter.js flag/pc display through
//   diffFlags() — it would break oracle parity.

'use strict';

/**
 * Compares two 8-register arrays.
 * @param {ArrayLike<number>} prevRegs r0–r7 before.
 * @param {ArrayLike<number>} currRegs r0–r7 after.
 * @returns {{i: number, oldVal: number, newVal: number}[]} The changed registers,
 *   in index order; empty when none changed.
 */
function diffRegisters(prevRegs, currRegs) {
  const changed = [];
  for (let i = 0; i < 8; i++) {
    if (prevRegs[i] !== currRegs[i]) {
      changed.push({ i, oldVal: prevRegs[i], newVal: currRegs[i] });
    }
  }
  return changed;
}

/**
 * Which flags changed value (for the interactive TUI, not the LCC-style debugger;
 * see the note at the top of this file).
 * @param {{n: number, z: number, c: number, v: number}} prevFlags
 * @param {{n: number, z: number, c: number, v: number}} currFlags
 * @returns {{n: boolean, z: boolean, c: boolean, v: boolean}} True where changed.
 */
function diffFlags(prevFlags, currFlags) {
  return {
    n: prevFlags.n !== currFlags.n,
    z: prevFlags.z !== currFlags.z,
    c: prevFlags.c !== currFlags.c,
    v: prevFlags.v !== currFlags.v,
  };
}

/**
 * True when the program counter changed value (for the interactive TUI).
 * @param {number} prevPc
 * @param {number} currPc
 * @returns {boolean}
 */
function pcChanged(prevPc, currPc) {
  return prevPc !== currPc;
}

module.exports = { diffRegisters, diffFlags, pcChanged };
