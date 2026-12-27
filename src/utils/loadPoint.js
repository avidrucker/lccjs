// `-l<load point>` values, read the way LCC 6.3 and LCC 6.5 read them (issue #1668).
// Pure: no console output, no exiting; the CLI reports the error.
//
// Rules (probe results in public_experiments/load_point_1668/, 6.3 == 6.5):
//   - Hex by default (`100` is 256); decimal after a leading `#` (`#256`).
//   - Read like C's strtol: optional leading spaces, an optional sign, for hex an
//     optional `0x`/`0X`, then as many digits as parse. Anything after them is
//     ignored (`1z` is 1).
//   - No digits at all, a negative value, or a value above 0xFFFF is invalid.

const MAX_LOAD_POINT = 0xFFFF;

/**
 * @param {string} text - the value part of the flag, e.g. '100', '#256', '0x100'.
 * @returns {number|null} the load point, or null when LCC rejects it.
 */
function parseLoadPoint(text) {
  if (typeof text !== 'string') return null;
  let s = text;
  let base = 16;
  if (s.startsWith('#')) { base = 10; s = s.slice(1); }
  const m = base === 16
    ? s.match(/^\s*([+-]?)(?:0[xX](?=[0-9a-fA-F]))?([0-9a-fA-F]+)/)
    : s.match(/^\s*([+-]?)([0-9]+)/);
  if (!m) return null;
  const magnitude = parseInt(m[2], base);
  const value = m[1] === '-' ? -magnitude : magnitude;
  if (value < 0 || value > MAX_LOAD_POINT) return null;
  return value === 0 ? 0 : value; // never -0
}

module.exports = { parseLoadPoint, MAX_LOAD_POINT };
