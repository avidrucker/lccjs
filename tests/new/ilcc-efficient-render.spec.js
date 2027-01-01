// ilcc-efficient-render.spec.js — issue #1758: does `ilcc -e` (efficient mode)
// render the current state after more than two steps?
//
// Each pair has a control arm (efficient mode off) and a prove arm (efficient
// mode on). Same program, same keystrokes; only the mode differs.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const IInterpreter = require('../../src/interactive/iinterpreter');

// mvi r0, 1  →  mvi r1, 2  →  mvi r2, 3  →  halt   (the program in issue #1758)
//   0xD001 = MVI r0, 1 (opcode=13, dr=0, imm8=1)
//   0xD202 = MVI r1, 2 (dr=1)
//   0xD403 = MVI r2, 3 (dr=2)
//   0xF000 = HALT
const THREE_MVI_EXE = Buffer.from([
  0x6f, 0x43, 0x01, 0xd0, 0x02, 0xd2, 0x03, 0xd4, 0x00, 0xf0,
]);
const THREE_MVI_SRC = ' mvi r0, 1\n mvi r1, 2\n mvi r2, 3\n halt\n';
const THREE_STEPS = '1\n1\n1\nq\n';

const ROOT = path.join(__dirname, '..', '..');
const ILCC = path.join(ROOT, 'src', 'interactive', 'ilcc.js');

describe('issue #1758: direct call, three forward steps through runInteractive()', () => {
  let stdoutSpy;

  beforeEach(() => {
    stdoutSpy = jest.spyOn(process.stdout, 'write').mockImplementation(() => {});
  });

  afterEach(() => {
    stdoutSpy.mockRestore();
  });

  /** Runs the prompt loop and returns every `curr` snapshot passed to the renderer. */
  function renderedCurrents(efficientMode) {
    const interp = new IInterpreter();
    interp.loadExecutableBuffer(THREE_MVI_EXE);
    interp.initialMem = interp.mem.slice();
    interp.efficientMode = efficientMode;
    interp.inputBuffer = THREE_STEPS;
    const currents = [];
    const original = interp.displayInteractiveMode.bind(interp);
    interp.displayInteractiveMode = (prev, curr, sourceMap) => {
      currents.push(curr);
      return original(prev, curr, sourceMap);
    };
    interp.runInteractive(null);
    return currents;
  }

  test('control (efficient mode off): 4 renders, the last shows r0=1, r1=2, r2=3', () => {
    const currents = renderedCurrents(false);
    expect(currents).toHaveLength(4);
    expect(currents[3].registers.slice(0, 3)).toEqual([1, 2, 3]);
  });

  test('prove (efficient mode on): 4 renders, the last shows r0=1, r1=2, r2=3', () => {
    let currents;
    expect(() => { currents = renderedCurrents(true); }).not.toThrow();
    expect(currents).toHaveLength(4);
    expect(currents[3].registers.slice(0, 3)).toEqual([1, 2, 3]);
  });
});

describe('issue #1758: piped CLI, `node src/interactive/ilcc.js t.a` with keystrokes 1, 1, 1, q', () => {
  let dir;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ilcc-1758-'));
    fs.writeFileSync(path.join(dir, 't.a'), THREE_MVI_SRC);
    fs.writeFileSync(path.join(dir, 'name.nnn'), 'Tester\n');
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function runCli(extraArgs) {
    return spawnSync(process.execPath, [ILCC, 't.a', ...extraArgs], {
      cwd: dir,
      input: THREE_STEPS,
      encoding: 'utf8',
      timeout: 20000,
    });
  }

  test('control (no -e): exits 0 with 4 Input: prompts and no TypeError', () => {
    const res = runCli([]);
    expect(res.stderr).not.toMatch(/TypeError/);
    expect(res.status).toBe(0);
    expect((res.stdout.match(/Input: /g) || []).length).toBe(4);
  });

  test('prove (-e): exits 0 with 4 Input: prompts and no TypeError', () => {
    const res = runCli(['-e']);
    expect(res.stderr).not.toMatch(/TypeError/);
    expect(res.status).toBe(0);
    expect((res.stdout.match(/Input: /g) || []).length).toBe(4);
  });
});
