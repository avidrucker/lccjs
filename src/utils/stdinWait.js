'use strict';

// Synchronous stdin reads (fs.readSync on fd 0) throw EAGAIN while a
// non-blocking stdin pipe has no data yet. Callers retry; this sleeps the
// thread briefly between retries so the wait does not spin a CPU core.
// 5 ms is imperceptible for typed input.
const STDIN_RETRY_MS = 5;
const cell = new Int32Array(new SharedArrayBuffer(4));

/**
 * Blocks the thread for `ms` milliseconds (no busy loop), between retries of a
 * synchronous stdin read that threw EAGAIN.
 * @param {number} [ms=STDIN_RETRY_MS]
 * @returns {void}
 */
function waitForStdin(ms = STDIN_RETRY_MS) {
  Atomics.wait(cell, 0, 0, ms);
}

module.exports = { waitForStdin, STDIN_RETRY_MS };
