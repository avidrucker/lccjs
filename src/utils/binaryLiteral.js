// 0b binary literals, as LCC 6.3 and LCC 6.5 read them (issue #1639, finding F12).
// Pure: no console output, no throwing; the assembler reports the error.
//
// Rules (probe results in public_experiments/binary_literals_1639/, 6.3 == 6.5):
//   - Form: optional '-' or '+', then '0b' or '0B', then the digits.
//   - Only the first 16 characters after the prefix are read. A character other
//     than '0' or '1' among them is an error ("Bad bit in binary number").
//     Characters after the first 16 are ignored, whatever they are.
//   - No digits at all ('0b') reads as 0.
// Callers range-check the result the same way as a decimal value.

const BINARY_FORM = /^[+-]?0[bB]/;
const MAX_DIGITS = 16;

/**
 * True when the token is written as a binary literal: an optional sign, then
 * `0b` or `0B`. It doesn't check the digits; `parseBinaryLiteral` does.
 * @param {unknown} str
 * @returns {boolean}
 */
function isBinaryLiteralForm(str) {
  return typeof str === 'string' && BINARY_FORM.test(str);
}

/**
 * @param {string} str - an operand token such as '0b101', '-0B1' or '+0b0011'.
 * @returns {null | {value: number|null, badBit: boolean}} null when str is not a
 *   binary literal at all; badBit true (value null) when one of the first 16
 *   characters after the prefix is not 0 or 1.
 */
function parseBinaryLiteral(str) {
  if (!isBinaryLiteralForm(str)) return null;
  const negative = str[0] === '-';
  const signed = str[0] === '-' || str[0] === '+';
  const digits = str.slice(signed ? 3 : 2, (signed ? 3 : 2) + MAX_DIGITS);
  let value = 0;
  for (const ch of digits) {
    if (ch !== '0' && ch !== '1') return { value: null, badBit: true };
    value = value * 2 + (ch === '1' ? 1 : 0);
  }
  return { value: negative && value !== 0 ? -value : value, badBit: false };
}

module.exports = { isBinaryLiteralForm, parseBinaryLiteral, BINARY_MAX_DIGITS: MAX_DIGITS };
