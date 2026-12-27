/**
 * Shared filesystem artifact helpers for the file-oriented wrappers.
 *
 * This module centralizes the small set of path and file operations that are
 * still intentionally part of the CLI and wrapper layer:
 * - deriving sibling artifact names such as `.e`, `.lst`, and `.bst`
 * - reading text or binary inputs from disk
 * - writing text or binary outputs to disk
 * - writing paired report artifacts in one place
 *
 * The purpose of this module is to keep these concerns out of the reusable
 * in-memory assembly and interpretation paths while preserving the existing
 * public CLI behavior of `assembler.js`, `interpreter.js`, and `lcc.js`.
 */
const fs = require('fs');
const path = require('path');

/**
 * The same path with its extension replaced (or added when there is none):
 * `dir/prog.a` → `dir/prog.lst`. Only the last extension is replaced.
 * @param {string} inputFileName
 * @param {string} extension Including the dot, e.g. `.lst`.
 * @returns {string}
 */
function constructSiblingFileName(inputFileName, extension) {
  const parsedPath = path.parse(inputFileName);
  return path.format({ ...parsedPath, base: undefined, ext: extension });
}

/**
 * @param {string} fileName
 * @returns {string} The file's text (UTF-8).
 * @throws {Error} When the file can't be read (e.g. ENOENT).
 */
function readTextInput(fileName) {
  return fs.readFileSync(fileName, 'utf-8');
}

/**
 * @param {string} fileName
 * @returns {Buffer} The file's bytes.
 * @throws {Error} When the file can't be read (e.g. ENOENT).
 */
function readBinaryInput(fileName) {
  return fs.readFileSync(fileName);
}

/**
 * @param {string} fileName Replaced if it exists.
 * @param {Uint8Array} bytes
 * @returns {void}
 * @throws {Error} When the file can't be written (e.g. its folder doesn't exist).
 */
function writeBinaryFile(fileName, bytes) {
  fs.writeFileSync(fileName, bytes);
}

/**
 * @param {string} fileName Replaced if it exists.
 * @param {string} text Written as UTF-8.
 * @returns {void}
 * @throws {Error} When the file can't be written (e.g. its folder doesn't exist).
 */
function writeTextFile(fileName, text) {
  fs.writeFileSync(fileName, text, 'utf-8');
}

/**
 * Writes the `.lst` and `.bst` reports next to the input file, named after it.
 * @param {string} baseInputFileName The input's name, e.g. `prog.a` → `prog.lst`, `prog.bst`.
 * @param {string} lstContent
 * @param {string} bstContent
 * @returns {{lstFileName: string, bstFileName: string}} The names written.
 * @throws {Error} When a file can't be written.
 */
function writeReportFiles(baseInputFileName, lstContent, bstContent) {
  const lstFileName = constructSiblingFileName(baseInputFileName, '.lst');
  const bstFileName = constructSiblingFileName(baseInputFileName, '.bst');

  writeTextFile(lstFileName, lstContent);
  writeTextFile(bstFileName, bstContent);

  return { lstFileName, bstFileName };
}

/**
 * The file name LCC 6.3/6.5 use for `-o <name>` (#1669): the extension, if any,
 * is replaced by `ext`. Only a dot after the last `/` counts as an extension.
 * Examples: `out` → `out.e`, `out.x` → `out.e`, `a.b.c` → `a.b.e`, `OUT.E` → `OUT.e`,
 * `.e` → `.e`.
 * @param {string} requested The name given after `-o`.
 * @param {string} ext `.e` for executables and linked programs, `.o` for object modules.
 * @returns {string}
 */
function lccOutputName(requested, ext) {
  const slash = requested.lastIndexOf('/');
  const dot = requested.lastIndexOf('.');
  const base = dot > slash ? requested.slice(0, dot) : requested;
  return base + ext;
}

module.exports = {
  lccOutputName,
  constructSiblingFileName,
  readBinaryInput,
  readTextInput,
  writeBinaryFile,
  writeReportFiles,
  writeTextFile,
};
