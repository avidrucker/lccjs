// tests/helpers/oracleVersion.js — refuse to write a version's goldens from the wrong binary.
// The .bst banner's first line names the version, e.g.
// "LCC Assemble/Link/Interpret/Debug Ver 6.5  Sun Dec 27 08:25:00 2026" (issue #1627, #1616).
function checkBanner(banner, version) {
  const m = /\bVer (\d+\.\d+)\b/.exec(banner || '');
  if (!m || m[1] !== version || !/^LCC Assemble/.test(banner)) {
    throw new Error(`refusing to write lcc-${version} goldens from a binary whose .bst banner is ${JSON.stringify(banner)}`);
  }
}
module.exports = { checkBanner };
