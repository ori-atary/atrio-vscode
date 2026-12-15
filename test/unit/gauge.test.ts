import * as assert from 'assert';
import * as path from 'path';
import { machinePaths, newestForRole, parseGauge, readGauge } from '../../src/data/gauge';
import { readProject } from '../../src/data/project';
import { readSeats } from '../../src/data/seats';
import { NOW, SID, cleanup, makeMachine, makeProject } from '../helpers';

suite('gauge, seats and project', () => {
  let root: string;
  let machine: string;
  suiteSetup(() => {
    root = makeProject();
    machine = makeMachine();
  });
  suiteTeardown(() => cleanup(root, machine));

  test('machine paths follow the settings, then the environment, then the default', () => {
    assert.strictEqual(machinePaths({ claudeConfigDir: '/c', env: {} }).gaugeDir, path.join('/c', 'roleopt-state'));
    assert.strictEqual(machinePaths({ env: { CLAUDE_CONFIG_DIR: '/e', ROLEOPT_STATE_DIR: '/g' } }).gaugeDir, '/g');
  });

  test('a gauge state is read in milliseconds, with its hand-over and fault', () => {
    const g = parseGauge({ pct: 61, handed_off: true, handed_off_at: 100, seen: { 'session-start': 50 }, last_fault: { at: 10, why: 'cap' }, fired: ['soon', 3] }, 'x');
    assert.strictEqual(g?.pct, 61);
    assert.strictEqual(g?.handedOffAt, 100_000);
    assert.strictEqual(g?.seen['session-start'], 50_000);
    assert.deepStrictEqual(g?.fired, ['soon']);
    assert.strictEqual(g?.fault?.why, 'cap');
    assert.strictEqual(parseGauge('nonsense', 'x'), undefined);
  });

  test('a reading never goes past 0 to 100, and none after a compaction is null', () => {
    assert.strictEqual(parseGauge({ pct: 140 }, 'x')?.pct, 100);
    assert.strictEqual(parseGauge({ pct: null }, 'x')?.pct, null);
  });

  test('readGauge refuses a session id that could leave the folder', async () => {
    assert.strictEqual(await readGauge(path.join(machine, 'roleopt-state'), '../../etc/passwd'), undefined);
    assert.strictEqual((await readGauge(path.join(machine, 'roleopt-state'), SID.tl))?.pct, 57);
  });

  test('without a seat file, the newest state for the role is found', async () => {
    const g = await newestForRole(path.join(machine, 'roleopt-state'), 'atrio-architect');
    assert.strictEqual(g?.sessionId, SID.architect);
  });

  test('seat files and the project config', async () => {
    const seats = await readSeats(root);
    assert.deepStrictEqual(seats.map((s) => s.seat).sort(), ['architect', 'cto', 'tl']);
    assert.strictEqual(seats.find((s) => s.seat === 'tl')?.sessionId, SID.tl);
    const p = await readProject(root);
    assert.strictEqual(p.prefix, 'atrio');
    assert.strictEqual(p.version, '2.6');
    assert.strictEqual(p.integrationBranch, 'main');
    assert.strictEqual(p.roles['atrio-tl'].oldtonew, 'atrio-tl-oldtonew');
    void NOW;
  });
});
