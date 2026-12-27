// `-o <name>` through the real CLI (issue #1669): match LCC 6.3 / LCC 6.5.
//
// Evidence: public_experiments/output_name_1669/ (probe.js + results-2026-12-26.json, and
// the edge cases recorded in its README). LCC 6.3 and 6.5 agreed on every case.
// What LCC does:
//   - The name is the next argument (`-o out.e`), or attached (`-oout.e`). The next
//     argument is taken even if it starts with '-' (`-o -r` writes `-r.e`). The last -o wins.
//   - The extension is replaced, not kept: an executable is always `.e`, an object
//     module `.o`, a linked program `.e` (`-o out`, `-o out.x` -> out.e; `-o a.b.c` -> a.b.e;
//     `-o OUT.E` -> OUT.e; `-o out` for a module -> out.o).
//   - The .lst/.bst keep the INPUT file's name (c.lst, c.bst), whatever -o says.
//   - .e input: -o names the executable to load and run. If it doesn't exist:
//     `Cannot open executable file <name>` on stdout, exit 1, with c.lst/c.bst written
//     showing 0 instructions and program size 0.
//   - No name: `Missing file name after -o` on stdout, exit 1. When linking .o files,
//     the linker prints its `Linking <file>` lines and then `Missing output file name`.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const CLI = path.join(__dirname, '../../src/cli/lcc.js');
const PROGRAMS = {
  'c.a': '    mov r0, 5\n    dout r0\n    nl\n    halt\n',
  'other.a': '    mov r0, 9\n    dout r0\n    nl\n    halt\n',
  'm1.a': '    .extern k\n    ld r0, kp\n    ldr r0, r0, 0\n    dout r0\n    nl\n    halt\nkp: .word k\n',
  'm2.a': '    .global k\nk:  .word 12\n',
  'c.hex': 'd005\nf002\nf001\nf000\n',
  'b.bin': '1101000000000101\n1111000000000010\n1111000000000001\n1111000000000000\n',
};
const BANNER = /^(Starting |lst file = |bst file = |=+ ?Output|\s*$)/;

// Runs `lcc ...args` in a fresh dir after `setup` (lists of lcc args run first, output
// ignored). Reports and the setup's own outputs are cleared so `created` is exact.
function lcc(setup, args) {
  // The dir is removed in afterAll, so read() still works inside the test body.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'o1669-'));
  fs.writeFileSync(path.join(dir, 'name.nnn'), 'TestUser\n');
  for (const [f, src] of Object.entries(PROGRAMS)) fs.writeFileSync(path.join(dir, f), src);
  const run = (a) => spawnSync(process.execPath, [CLI, ...a], { cwd: dir, encoding: 'utf8', input: '', timeout: 10000 });
  for (const s of setup) run(s);
  for (const f of fs.readdirSync(dir)) if (/\.(lst|bst)$/.test(f)) fs.rmSync(path.join(dir, f));
  const before = new Set(fs.readdirSync(dir));
  const r = run(args);
  const created = fs.readdirSync(dir).filter((f) => !before.has(f)).sort();
  const read = (f) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : null);
  const output = r.stdout.split('\n').filter((l) => !BANNER.test(l)).join('\n');
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, output, created, read };
}
afterAll(() => {
  for (const d of fs.readdirSync(os.tmpdir())) if (d.startsWith('o1669-')) fs.rmSync(path.join(os.tmpdir(), d), { recursive: true, force: true });
});

const BUILD_E = [['c.a'], ['other.a']];
const BUILD_O = [['m1.a'], ['m2.a']];

describe('.a input: -o names the executable; .lst/.bst keep the input name (red before #1669)', () => {
  test.each([
    [['c.a', '-o', 'out.e'], 'out.e'],
    [['c.a', '-oout.e'], 'out.e'],
    [['-o', 'out.e', 'c.a'], 'out.e'],
    [['c.a', '-o', 'out'], 'out.e'],
    [['c.a', '-oout'], 'out.e'],
    [['c.a', '-o', 'out.x'], 'out.e'],
    [['c.a', '-o', 'out.e.x'], 'out.e.e'],
    [['c.a', '-o', 'a.b.c'], 'a.b.e'],
    [['c.a', '-o', 'OUT.E'], 'OUT.e'],
    [['c.a', '-o', '.e'], '.e'],
    [['c.a', '-o', 'out e'], 'out e.e'],
    [['c.a', '-o', 'one.e', '-o', 'two.e'], 'two.e'],
    [['c.a', '-o', '-r'], '-r.e'],
  ])('%j writes %s', (args, exe) => {
    const r = lcc([], args);
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.output).toBe('5');
    expect(r.created).toEqual([exe, 'c.bst', 'c.lst'].sort());
  });

  test('-o out.e -r: the -r after the name still applies', () => {
    const r = lcc([], ['c.a', '-o', 'out.e', '-r']);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/Register display/);
    expect(r.created).toEqual(['c.bst', 'c.lst', 'out.e']);
  });
});

describe('.hex / .bin input: -o names the executable (checked on LCC 6.3/6.5 2026-12-26)', () => {
  test.each([
    [['c.hex', '-o', 'out'], ['c.bst', 'c.lst', 'out.e']],
    [['b.bin', '-o', 'bout.x'], ['b.bst', 'b.lst', 'bout.e']],
  ])('%j', (args, files) => {
    const r = lcc([], args);
    expect(r.status).toBe(0);
    expect(r.created).toEqual(files);
  });
});

describe('.e input: -o names the executable to load (red before #1669)', () => {
  test.each([
    [['c.e', '-o', 'other.e']],
    [['c.e', '-oother.e']],
    [['c.e', '-o', 'other']],
  ])('%j runs other.e', (args) => {
    const r = lcc(BUILD_E, args);
    expect(r.status).toBe(0);
    expect(r.output).toBe('9');
    expect(r.created).toEqual(['c.bst', 'c.lst']);
  });

  test.each([
    [['c.e', '-o', 'out.e'], 'out.e'],
    [['c.e', '-oout'], 'out.e'],
  ])('%j: executable missing', (args, name) => {
    const r = lcc(BUILD_E, args);
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe(`Cannot open executable file ${name}`);
    expect(r.stderr).toBe('');
    expect(r.created).toEqual(['c.bst', 'c.lst']);
    const bst = r.read('c.bst');
    expect(bst).toMatch(/Instructions executed\s*=\s*0 \(hex\)/);
    expect(bst).toMatch(/Program size\s*=\s*0 \(hex\)/);
  });
});

describe('object module: -o names the .o (red before #1669)', () => {
  test.each([
    [['m2.a', '-o', 'out.o']],
    [['m2.a', '-oout.o']],
    [['m2.a', '-o', 'out']],
    [['m2.a', '-o', 'out.e']],
  ])('%j writes out.o', (args) => {
    const r = lcc([], args);
    expect(r.stdout).toMatch(/^Output file out\.o needs linking$/m);
    expect(r.created).toEqual(['m2.bst', 'm2.lst', 'out.o']);
    // exit code: lccjs exits 0 here, LCC 1 (OG bug 21, an existing ruling); not changed.
    expect(r.status).toBe(0);
  });
});

describe('linking: -o names the executable, always .e (red before #1669)', () => {
  test.each([
    [['m1.o', 'm2.o', '-oprog.e'], 'prog.e'],
    [['m1.o', 'm2.o', '-o', 'prog'], 'prog.e'],
    [['m1.o', 'm2.o', '-oprog'], 'prog.e'],
    [['m1.o', 'm2.o', '-o', 'prog.x'], 'prog.e'],
    [['m1.o', 'm2.o', '-o', 'prog.o'], 'prog.e'],
    [['m1.o', 'm2.o', '-o', '-r'], '-r.e'],
  ])('%j writes %s', (args, exe) => {
    const r = lcc(BUILD_O, args);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe(`Linking m1.o\nLinking m2.o\nCreating executable file ${exe}`);
    expect(r.created).toEqual([exe]);
  });
});

describe('-o with no name: LCC message on stdout, exit 1, nothing written (red before #1669)', () => {
  test.each([
    [[], ['c.a', '-o'], 'Missing file name after -o'],
    [[], ['-o'], 'Missing file name after -o'],
    [BUILD_E, ['c.e', '-o'], 'Missing file name after -o'],
    [BUILD_O, ['m1.o', 'm2.o', '-o'], 'Linking m1.o\nLinking m2.o\nMissing output file name'],
    [BUILD_O, ['m1.o', '-o'], 'Linking m1.o\nMissing output file name'],
  ])('setup %j, args %j', (setup, args, message) => {
    const r = lcc(setup, args);
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe(message);
    expect(r.stderr).toBe('');
    expect(r.created).toEqual([]);
  });
});

describe('controls: no -o (pass before and after)', () => {
  test('c.a writes c.e', () => {
    const r = lcc([], ['c.a']);
    expect(r.status).toBe(0);
    expect(r.output).toBe('5');
    expect(r.created).toEqual(['c.bst', 'c.e', 'c.lst']);
  });
  test('c.e runs c.e', () => {
    const r = lcc(BUILD_E, ['c.e']);
    expect(r.output).toBe('5');
    expect(r.created).toEqual(['c.bst', 'c.lst']);
  });
  test('m2.a writes m2.o', () => {
    const r = lcc([], ['m2.a']);
    expect(r.created).toEqual(['m2.bst', 'm2.lst', 'm2.o']);
  });
  test('m1.o m2.o writes link.e; -o prog.e writes prog.e', () => {
    expect(lcc(BUILD_O, ['m1.o', 'm2.o']).created).toEqual(['link.e']);
    expect(lcc(BUILD_O, ['m1.o', 'm2.o', '-o', 'prog.e']).created).toEqual(['prog.e']);
  });
  test('a missing .e input keeps its own message', () => {
    const r = lcc([], ['nofile.e']);
    expect(r.status).toBe(1);
    expect(`${r.stdout}${r.stderr}`).toMatch(/Cannot open input file nofile\.e/);
  });
});
