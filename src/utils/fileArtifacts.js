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

function constructSiblingFileName(inputFileName, extension) {
  const parsedPath = path.parse(inputFileName);
  return path.format({ ...parsedPath, base: undefined, ext: extension });
}

function readTextInput(fileName) {
  return fs.readFileSync(fileName, 'utf-8');
}

function readBinaryInput(fileName) {
  return fs.readFileSync(fileName);
}

function writeBinaryFile(fileName, bytes) {
  fs.writeFileSync(fileName, bytes);
}

function writeTextFile(fileName, text) {
  fs.writeFileSync(fileName, text, 'utf-8');
}

function writeReportFiles(baseInputFileName, lstContent, bstContent) {
  const lstFileName = constructSiblingFileName(baseInputFileName, '.lst');
  const bstFileName = constructSiblingFileName(baseInputFileName, '.bst');

  writeTextFile(lstFileName, lstContent);
  writeTextFile(bstFileName, bstContent);

  return { lstFileName, bstFileName };
}

// The file name LCC 6.3/6.5 use for `-o <name>` (#1669): the extension, if any, is
// replaced by `ext` (.e for executables and linked programs, .o for object modules).
// "out" -> out.e, "out.x" -> out.e, "a.b.c" -> a.b.e, "OUT.E" -> OUT.e, ".e" -> .e.
// Only a dot after the last '/' counts as an extension.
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
