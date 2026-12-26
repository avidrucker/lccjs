#!/usr/bin/env node
// Issue #1644 follow-up: label arithmetic, linking and junk shapes.
// For each programs/*.a: `lcc p.a` (assemble + run), then `lcc p.e -l1000`.
// For each programs/link_*/: `lcc m1.a`, `lcc m2.a`, `lcc m1.o m2.o`, then `lcc link.e` and `lcc link.e -l1000`.
// Records the .e header entries, the program output and exit codes per tool.
// Usage: LCC63=/opt/cuh63/lcc LCC65=/opt/cuh/lcc node run.js
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('child_process');
const HERE = __dirname; const REPO = path.resolve(HERE, '..', '..', '..');
const TOOLS = { lcc63: [process.env.LCC63], lcc65: [process.env.LCC65], lccjs: [process.execPath, path.join(REPO, 'src/cli/lcc.js')] };
const BANNER = /^(Starting |lst file = |bst file = |=+ ?Output|Loading |Creating |Linking |Assembling |\s*$)/;
function run(tool, args, cwd) {
  const [cmd, ...pre] = TOOLS[tool];
  const r = spawnSync(cmd, [...pre, ...args], { cwd, encoding: 'utf8', input: '', timeout: 5000, maxBuffer: 1 << 20, killSignal: 'SIGKILL' });
  const out = `${r.stdout || ''}${r.stderr || ''}`.split('\n').filter((l) => !BANNER.test(l)).join(' | ').trim();
  return { exit: r.status, out };
}
function header(file) {
  if (!fs.existsSync(file)) return 'no file';
  const b = fs.readFileSync(file); const items = []; let i = 1;
  while (i < b.length && b[i] !== 0x43) {
    const t = String.fromCharCode(b[i]);
    if ('ASGEeV'.includes(t) && t !== 'S' && t !== 'A') { // label-carrying entries: type, addr, NUL-terminated name
      const a = b.readUInt16LE(i + 1); let j = i + 3; let s = '';
      while (b[j] !== 0) s += String.fromCharCode(b[j++]);
      items.push(`${t} ${a.toString(16).padStart(4, '0')} ${s}`); i = j + 1;
    } else { items.push(`${t} ${b.readUInt16LE(i + 1).toString(16).padStart(4, '0')}`); i += 3; }
  }
  return items.length ? items.join(', ') : '(none)';
}
const rows = [];
const fresh = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'f1644-')); fs.writeFileSync(path.join(d, 'name.nnn'), 'TestUser\n'); return d; };
for (const f of fs.readdirSync(path.join(HERE, 'programs')).sort()) {
  const p = path.join(HERE, 'programs', f);
  for (const tool of Object.keys(TOOLS)) {
    const d = fresh();
    if (f.endsWith('.a')) {
      fs.copyFileSync(p, path.join(d, f)); const e = f.replace(/\.a$/, '.e');
      const a = run(tool, [f], d); const l = run(tool, [e, '-l1000'], d);
      rows.push({ program: f, tool, header: header(path.join(d, e)), out: a.out, exit: a.exit, outL1000: l.out });
    } else {
      for (const m of ['m1.a', 'm2.a']) fs.copyFileSync(path.join(p, m), path.join(d, m));
      run(tool, ['m1.a'], d); run(tool, ['m2.a'], d);
      const k = run(tool, ['m1.o', 'm2.o'], d);
      const a = run(tool, ['link.e'], d); const l = run(tool, ['link.e', '-l1000'], d);
      rows.push({ program: f, tool, m2Header: header(path.join(d, 'm2.o')), header: header(path.join(d, 'link.e')), linkExit: k.exit, out: a.out, exit: a.exit, outL1000: l.out });
    }
    fs.rmSync(d, { recursive: true, force: true });
  }
}
fs.writeFileSync(path.join(HERE, 'results-2026-12-26.json'), JSON.stringify(rows, null, 1) + '\n');
for (const r of rows) console.log(`${r.program.padEnd(26)} ${r.tool}  hdr=[${r.header}]${r.m2Header ? ' m2.o=[' + r.m2Header + ']' : ''}  out=${JSON.stringify(r.out)}  -l1000=${JSON.stringify(r.outL1000)}`);
