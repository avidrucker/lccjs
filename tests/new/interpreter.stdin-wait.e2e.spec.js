// While waiting for input on a stdin pipe that has no data yet, the CLI
// interpreter must not spin. Node opens a stdin pipe non-blocking, so
// fs.readSync throws EAGAIN until data arrives; the read loops retried
// immediately, holding a CPU core at ~100% for as long as the writer took
// (forever, for a pipe that never closes).
//
// CPU time is read from /proc, so this file is skipped where /proc is absent.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Assembler = require('../../src/core/assembler');

const CLI = path.resolve(__dirname, '../../src/core/interpreter.js');
const hasProc = fs.existsSync('/proc/self/stat');
const describeIfProc = hasProc ? describe : describe.skip;

// din, din, add, dout: needs two numbers from stdin.
const PROGRAM = '   din r0\n   din r1\n   add r0, r0, r1\n   dout r0\n   nl\n   halt\n';

function buildProgram() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lccjs-stdin-wait-'));
  const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
  const { outputBytes } = new Assembler().assembleSource(PROGRAM, { inputFileName: 'sum.a', outputFileName: 'sum.e' });
  spy.mockRestore();
  fs.writeFileSync(path.join(dir, 'sum.e'), Buffer.from(outputBytes));
  fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
  return dir;
}

// CPU seconds (user + system) a process has used, from /proc/<pid>/stat.
function cpuSeconds(pid) {
  const fields = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ');
  return (Number(fields[11]) + Number(fields[12])) / 100; // utime, stime (clock ticks, 100/s)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startInterpreter(dir) {
  const child = spawn(process.execPath, [CLI, 'sum.e'], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  const done = new Promise((resolve) => child.on('exit', (code) => resolve({ code, out })));
  return { child, done };
}

describeIfProc('CLI interpreter waiting on a stdin pipe', () => {
  test('control: input available at once is read and summed', async () => {
    const dir = buildProgram();
    try {
      const { child, done } = startInterpreter(dir);
      child.stdin.end('5\n7\n');
      const { out } = await done;
      expect(out).toMatch(/\b12\b/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 20000);

  test('waits without spinning, then reads input that arrives later', async () => {
    const dir = buildProgram();
    try {
      const { child, done } = startInterpreter(dir);
      await sleep(500); // let it start and reach the first din
      const before = cpuSeconds(child.pid);
      await sleep(3000); // pipe open, no data
      const used = cpuSeconds(child.pid) - before;
      child.stdin.end('5\n7\n');
      const { out } = await done;
      expect(used).toBeLessThan(0.6); // < 20% of one core over 3 s
      expect(out).toMatch(/\b12\b/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30000);

});
