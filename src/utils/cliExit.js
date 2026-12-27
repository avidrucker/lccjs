// cliExit.js — shared CLI exit/error scaffolding for the toolchain's wrapper paths.
//
// Centralised here so `isTestMode` + `fatalExit` / `cliErrorExit` / `cliWrappedErrorExit`
// stay consistent across assembler, interpreter, linker, lcc, ilcc, and the plus
// subclasses — edit the exit contract in one place, not eight.
//
// These belong on the **wrapper side** of the pure-seam boundary documented in
// docs/core-behavior-matrix.md: they own console output and process exit. The pure
// in-memory APIs (assembleSource, executeBuffer, …) throw typed errors instead and
// never reach here. Under Jest, `isTestMode` flips `fatalExit` from `process.exit`
// to a thrown Error so the harness survives and tests can assert on the failure.

'use strict';

const { formatExplanation } = require('./explanations');

/**
 * True when running under Jest (a crude check: Jest defines a global `it`).
 * Then `fatalExit` throws instead of ending the process.
 * @type {boolean}
 */
const isTestMode = (typeof global.it === 'function');

// --explain mode (#1096). Off by default; the CLI driver flips it on when
// `--explain` is parsed. When on, the exit helpers append an explanation block
// for any error that carries a stable `explainKey`. Gated so default (and
// oracle-parity) output is byte-for-byte unchanged.
let explainModeOn = false;
/**
 * Turns `--explain` mode on or off for this process.
 * @param {unknown} on Truthy turns it on.
 * @returns {void}
 */
function setExplainMode(on) {
  explainModeOn = !!on;
}

// --show-err-id mode (#1562). Off by default; the CLI driver flips it on when
// `--show-err-id` is parsed. When on, cliErrorExit renders a unique error ID inline as
// `Error [int-NNN]: <message>`. Gated so default (and oracle-parity) output is unchanged.
let showErrIdOn = false;
/**
 * Turns `--show-err-id` mode on or off for this process.
 * @param {unknown} on Truthy turns it on.
 * @returns {void}
 */
function setShowErrId(on) {
  showErrIdOn = !!on;
}

/**
 * Puts an error ID in a message, as `Error [id]: <message>`, when `--show-err-id`
 * is on. A leading "Runtime Error: " is dropped first so the lead-in isn't doubled.
 * @param {string} message
 * @param {string|null|undefined} id e.g. `int-010`.
 * @returns {string} The message unchanged when the mode is off or `id` is empty.
 */
function withErrorId(message, id) {
  if (!showErrIdOn || !id) return message;
  const core = String(message).replace(/^Runtime Error: /, '');
  return `Error [${id}]: ${core}`;
}

/**
 * Prints the explanation for `explainKey` to stderr when `--explain` is on and
 * the key has an entry. Does nothing otherwise.
 * @param {string|null|undefined} explainKey
 * @returns {void}
 */
function maybeExplain(explainKey) {
  if (!explainModeOn || !explainKey) return;
  const block = formatExplanation(explainKey);
  if (block) console.error(block);
}

/**
 * Ends the process with `code`. Under Jest it throws instead, so tests survive.
 * It prints nothing itself; callers print the message first.
 * @param {string} message Used only as the thrown error's message under Jest.
 * @param {number} [code=1] Exit code.
 * @returns {never}
 * @throws {Error} Under Jest only.
 */
function fatalExit(message, code = 1) {
  if (isTestMode) {
    throw new Error(message);
  } else {
    process.exit(code);
  }
}

/**
 * Prints an error to stderr (with its ID under `--show-err-id`, and its
 * explanation under `--explain`), then ends the process via `fatalExit`.
 * @param {string} message
 * @param {number} [code=1] Exit code.
 * @param {string|null} [explainKey=null]
 * @param {string|null} [id=null]
 * @returns {never}
 */
function cliErrorExit(message, code = 1, explainKey = null, id = null) {
  console.error(withErrorId(message, id));
  maybeExplain(explainKey);
  fatalExit(message, code); // throw/exit text stays the ORIGINAL message (parity, #1562)
}

/**
 * Prints a caught error as `<prefix> <error.message>` to stderr (or
 * `Error [id]: <message>` under `--show-err-id` when the error has an ID), adds
 * its explanation under `--explain`, then ends the process via `fatalExit`.
 * @param {string} prefix e.g. `Error running t.e:`.
 * @param {{message: string, id?: string, explainKey?: string}} error
 * @param {number} [code=1] Exit code.
 * @returns {never}
 */
function cliWrappedErrorExit(prefix, error, code = 1) {
  const id = error && error.id;
  if (showErrIdOn && id) {
    // Under --show-err-id, converge on the consistent `Error [id]: <message>` form
    // (the "<prefix> running <file>:" wrapper is dropped in favor of the citable id). (#1562)
    console.error(withErrorId(error.message, id));
  } else {
    console.error(prefix, error.message); // default — byte-identical
  }
  maybeExplain(error && error.explainKey);
  fatalExit(`${prefix} ${error.message}`, code); // throw/exit text unchanged (parity)
}

module.exports = {
  isTestMode,
  fatalExit,
  cliErrorExit,
  cliWrappedErrorExit,
  setExplainMode,
  maybeExplain,
  setShowErrId,
  withErrorId,
};
