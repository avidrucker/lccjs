/**
 * Shared in-memory report artifact builder for `.lst` and `.bst` content.
 *
 * This module is the pure data-pipeline layer between assembled/interpreted
 * program state and the final text content written by wrapper scripts. It
 * delegates formatting details to `genStats.js`, but keeps the higher-level
 * contract stable for callers that need deterministic report content without
 * touching the filesystem.
 */
const { generateBSTLSTContent } = require('./genStats.js');

/**
 * Builds the `.lst` and `.bst` texts in memory (no files). Pass the assembler
 * for an assembly listing, the interpreter for a run, or both.
 * @param {object} options
 * @param {object|null} [options.assembler=null] An `Assembler` after assembly.
 * @param {object|null} [options.interpreter=null] An `Interpreter` after a run.
 * @param {string} [options.userName] Shown in the report header; `ANONYMOUS` when empty.
 * @param {string} options.inputFileName
 * @param {boolean} [options.includeComments=false]
 * @param {Date} [options.now] Header timestamp (default: now).
 * @returns {{lstContent: string, bstContent: string}}
 */
function buildReportArtifacts(options) {
  const {
    assembler = null,
    interpreter = null,
    userName,
    inputFileName,
    includeComments = false,
    now,
  } = options;

  return {
    lstContent: generateBSTLSTContent({
      isBST: false,
      assembler,
      interpreter,
      userName,
      inputFileName,
      includeComments,
      now,
    }),
    bstContent: generateBSTLSTContent({
      isBST: true,
      assembler,
      interpreter,
      userName,
      inputFileName,
      includeComments,
      now,
    }),
  };
}

module.exports = {
  buildReportArtifacts,
};
