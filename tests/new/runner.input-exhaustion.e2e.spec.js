// A test case that supplies less input than the program reads must give the
// same result however the grader's own stdin is connected. Before the fix, the
// interpreter fell back to a blocking read on the real stdin once the case's
// input ran out, so an autograder whose stdin stayed open (a CI pipe) hung
// until the job was killed; maxSteps cannot interrupt a blocking read.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RUNNER = path.resolve(__dirname, '../../src/testrunner/runner');
// Reads two numbers; each case below supplies only one.
const PROGRAM = '   din r0\n   din r1\n   add r0, r0, r1\n   dout r0\n   nl\n   halt\n';

// Run one spec in a child process whose stdin is either closed or an open,
// silent pipe. Resolves { timedOut, results }.
function runInChild(stdinMode, timeoutMs = 10000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lccjs-runner-eof-'));
  fs.writeFileSync(path.join(dir, 'sum.a'), PROGRAM);
  const script = `
    const { runTestSpec } = require(${JSON.stringify(RUNNER)});
    const results = runTestSpec({ program: ${JSON.stringify(path.join(dir, 'sum.a'))},
      tests: [{ name: 'one number', input: '5\\n', expected_output: '5', timeout_sec: 2 }] });
    process.stderr.write('RESULT ' + JSON.stringify(results) + '\\n');
    process.exit(0);`;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', script], {
      stdio: [stdinMode === 'closed' ? 'ignore' : 'pipe', 'ignore', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); }, timeoutMs);
    child.on('exit', () => {
      clearTimeout(timer);
      fs.rmSync(dir, { recursive: true, force: true });
      const m = /RESULT (.*)/.exec(err);
      resolve({ timedOut: !m, results: m ? JSON.parse(m[1]) : null, stderr: err.slice(0, 500) });
    });
    // stdinMode 'open': keep the pipe open and never write to it.
  });
}

describe('test runner: input shorter than the program reads', () => {
  test('control: with stdin closed the run finishes', async () => {
    const r = await runInChild('closed');
    expect(r.timedOut).toBe(false);
    expect(r.results).toHaveLength(1);
  }, 20000);

  test('with stdin an open, silent pipe the run finishes with the same result', async () => {
    const closed = await runInChild('closed');
    const open = await runInChild('open');
    expect(open.timedOut).toBe(false);
    expect(open.results).toEqual(closed.results);
  }, 30000);
});
