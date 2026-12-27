// tests/helpers/demoRuns.js — run a lettered demo (demos/demoA.a .. demoZ.a) with -r and
// collect readouts. Used by tests/new/demos.flags.oracle.e2e.spec.js (issue #1627).
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const DEMOS_DIR = path.resolve(__dirname, '../../demos');
const LETTERED = fs.readdirSync(DEMOS_DIR).filter((f) => /^demo[A-Z]\.a$/.test(f)).map((f) => f.slice(0, -2)).sort();
// The same stdin for every tool. Demos that read input take what they need from it.
const STDIN = 'Hello\n12\n7f\nA\nworld\n-3\n5\nB\nabc\n9\n';

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

// The part of a run's text from the "Output" banner on, spacing normalized
// (deviation 12) and ir masked (issue #1718).
function tail(text) {
  const i = text.indexOf('====== Output');
  if (i < 0) return null;
  return text.slice(i).split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).join('\n')
    .replace(/\bir = [0-9a-f]{4}/g, 'ir = ####');
}

function readoutsOf(r) {
  const out = r.stdout || '';
  const prog = (() => {
    const i = out.indexOf('====== Output');
    if (i < 0) return null;
    const rest = out.slice(out.indexOf('\n', i) + 1);
    const j = rest.indexOf('-------------------------------------------- Register display');
    return j < 0 ? rest : rest.slice(0, j);
  })();
  const nzcv = (out.match(/NZCV = ([01]{4})/) || [])[1] || null;
  const regs = (out.match(/(r0 = [0-9a-f]{4}.*\n.*lr = [0-9a-f]{4})/) || [])[1] || null;
  return {
    exit: r.exit,
    eHex: r.eHex,
    outputSha: prog === null ? null : sha(prog),
    outputLength: prog === null ? null : prog.length,
    nzcv,
    regs: regs && regs.replace(/\s+/g, ' ').trim(),
    bstTailSha: r.bst === null ? null : sha(tail(r.bst) || ''),
  };
}

// Runs one demo with `cmd ...pre demoX.a -r` in a fresh dir.
function runDemo(cmd, pre, name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demo1627-'));
  try {
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
    fs.copyFileSync(path.join(DEMOS_DIR, `${name}.a`), path.join(dir, `${name}.a`));
    const r = spawnSync(cmd, [...pre, `${name}.a`, '-r'], {
      cwd: dir, encoding: 'utf8', input: STDIN, timeout: 120000, killSignal: 'SIGKILL', maxBuffer: 256 << 20,
    });
    const e = path.join(dir, `${name}.e`);
    const bst = path.join(dir, `${name}.bst`);
    const bstText = fs.existsSync(bst) ? fs.readFileSync(bst, 'utf8') : null;
    // A signal (e.g. LCC's SIGFPE on division by zero) is recorded by name.
    const exit = r.status !== null ? r.status : `signal:${r.signal}`;
    return {
      exit, stdout: r.stdout || '',
      eHex: fs.existsSync(e) ? fs.readFileSync(e).toString('hex') : null,
      bstBanner: bstText === null ? null : bstText.split('\n')[0],
      bst: bstText === null ? null : bstText.split('\n').slice(1).join('\n'),
    };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { LETTERED, STDIN, runDemo, readoutsOf };
