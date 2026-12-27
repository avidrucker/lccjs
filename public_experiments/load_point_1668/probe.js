#!/usr/bin/env node
// Issue #1668: how `-l<load point>` behaves in LCC 6.3, LCC 6.5 and lccjs.
// For each program in programs/ and each flag below, runs `lcc <prog>.a <flag>` and
// `lcc <prog>.e <flag>` (the .e built by a plain `lcc <prog>.a` of the same tool) in a
// fresh dir with name.nnn, stdin empty, 5 s timeout. Records exit code, stdout, stderr,
// files written, and the .bst "Load point" line.
// Usage: LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node probe.js [--out results.json]
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const HERE = __dirname; const REPO = path.resolve(HERE, '..', '..');
const TOOLS = { lcc63: [process.env.LCC63], lcc65: [process.env.LCC65], lccjs: [process.execPath, path.join(REPO, 'src/cli/lcc.js')] };
const FLAGS = [[], ['-l100'], ['-l0'], ['-lff'], ['-lFF'], ['-l0100'], ['-l#256'], ['-l#0'],
  ['-l'], ['-lzz'], ['-l1z'], ['-l#'], ['-l#abc'], ['-l-1'], ['-l10000'], ['-l#65536'],
  ['-lFFFF'], ['-lFFF0'], ['-lFFF2'], ['-lFFF3'], ['-lFFFA'], ['-lFFFB'], ['-lFFFC'], ['-l', '100'], ['-l100', '-l200']];
const BANNER = /^(Starting |lst file = |bst file = |=+ ?Output|\s*$)/;
const outFile = (() => { const i = process.argv.indexOf('--out'); return i > 0 ? process.argv[i + 1] : path.join(HERE, 'results.json'); })();
function run(tool, args, cwd) {
  const [cmd, ...pre] = TOOLS[tool];
  const r = spawnSync(cmd, [...pre, ...args], { cwd, encoding: 'utf8', input: '', timeout: 5000, maxBuffer: 1 << 20, killSignal: 'SIGKILL' });
  return { exit: r.error ? 'timeout' : r.status, stdout: (r.stdout || '').split('\n').filter((l) => !BANNER.test(l)).join(' | '), stderr: (r.stderr || '').trim().replace(/\n/g, ' | ') };
}
const rows = [];
for (const prog of fs.readdirSync(path.join(HERE, 'programs')).filter((f) => f.endsWith('.a')).sort()) {
  const base = prog.replace(/\.a$/, '');
  for (const flags of FLAGS) {
    for (const input of ['.a', '.e']) {
      for (const tool of Object.keys(TOOLS)) {
        const d = fs.mkdtempSync(path.join(os.tmpdir(), 'lp1668-'));
        fs.writeFileSync(path.join(d, 'name.nnn'), 'TestUser\n');
        fs.copyFileSync(path.join(HERE, 'programs', prog), path.join(d, prog));
        if (input === '.e') { run(tool, [prog], d); for (const x of ['.lst', '.bst']) fs.rmSync(path.join(d, base + x), { force: true }); }
        const before = new Set(fs.readdirSync(d));
        const r = run(tool, [base + input, ...flags], d);
        const written = fs.readdirSync(d).filter((f) => !before.has(f)).sort();
        const bstPath = path.join(d, base + '.bst');
        const lp = fs.existsSync(bstPath) ? (fs.readFileSync(bstPath, 'utf8').match(/Load point\s*=.*$/m) || [null])[0] : null;
        rows.push({ prog, input, flags: flags.join(' ') || '(none)', tool, ...r, written, bstLoadPoint: lp && lp.replace(/\s+/g, ' ') });
        fs.rmSync(d, { recursive: true, force: true });
      }
    }
  }
}
fs.writeFileSync(outFile, JSON.stringify(rows, null, 1) + '\n');
console.log(`${rows.length} runs -> ${path.relative(process.cwd(), outFile)}`);
