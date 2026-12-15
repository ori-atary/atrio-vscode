import * as assert from 'assert';
import * as path from 'path';
import { activityOf, buildSnapshot } from '../../src/data/snapshot';
import { RoleView } from '../../src/data/types';
import { NOW, cleanup, makeMachine, makeProject } from '../helpers';

suite('snapshot', () => {
  let root: string;
  let machine: string;
  suiteSetup(() => {
    root = makeProject();
    machine = makeMachine();
  });
  suiteTeardown(() => cleanup(root, machine));

  const build = (trusted = true) =>
    buildSnapshot({ root, machine: { claudeDir: machine, gaugeDir: path.join(machine, 'roleopt-state') }, trusted, readTranscripts: true, activityHours: 24, backlogTop: 4, now: NOW });

  test('the whole picture, from the sample project', async () => {
    const s = await build();
    assert.ok(s.ok);
    assert.deepStrictEqual(s.roles.map((r) => [r.label, r.gauge?.pct, r.activity]), [
      ['CTO', 42, 'idle'],
      ['Architect', 18, 'idle'],
      ['Team Lead', 57, 'idle'],
    ]);
    assert.strictEqual(s.roles[0].status, 'The export brief is out.');
    assert.strictEqual(s.roles[2].transcript?.subAgents.length, 2);
    assert.strictEqual(s.backlog.length, 4);
    assert.strictEqual(s.backlogTotal, 5);
    assert.strictEqual(s.activity.length, 8);
    assert.strictEqual(s.project.version, '2.6');
    assert.deepStrictEqual(s.guard, { hookInSettings: true, interpreterSet: true, src: { file: '.claude/settings.json' } });
    assert.strictEqual(s.ceoPage?.url, 'https://claude.ai/artifact/SampleCeoPage01');
    assert.deepStrictEqual(s.warnings, []);
  });

  test('an untrusted folder runs no git: no activity, and a note that says why', async () => {
    const s = await build(false);
    assert.deepStrictEqual(s.activity, []);
    assert.match(s.activityNote ?? '', /not trusted/);
  });

  test('no absolute path from the machine reaches the snapshot', async () => {
    const s = JSON.stringify(await build());
    assert.ok(!s.includes(machine), 'the machine folder path leaked');
  });

  test('activity: a fault outranks everything; a hand-over shows; no reading is said plainly', () => {
    const role = (g: Partial<NonNullable<RoleView['gauge']>> | undefined): RoleView =>
      ({ seat: 'cto', kind: 'cto', skill: 'atrio-cto', label: 'CTO', sessionId: 'abcdefgh', handOffAt: 60, oldtonew: 'x', activity: 'no seat', status: '', gauge: g && { pct: 10, handedOff: false, fired: [], alarm: false, seen: {}, src: { file: 'g' }, ...g } }) as RoleView;
    assert.strictEqual(activityOf(role({ fault: { why: 'cap' } }), NOW, 90).activity, 'gauge fault');
    assert.strictEqual(activityOf(role({ handedOff: true }), NOW, 90).activity, 'handed over');
    assert.strictEqual(activityOf(role({ pct: null, seen: { 'session-start': NOW - 60_000 } }), NOW, 90).activity, 'booting again');
    assert.strictEqual(activityOf(role(undefined), NOW, 90).activity, 'no reading');
    assert.strictEqual(activityOf({ ...role(undefined), sessionId: undefined }, NOW, 90).activity, 'no seat');
  });

  test('a broken record is a warning, never a failed snapshot', async () => {
    const fs = await import('fs');
    fs.writeFileSync(path.join(root, '.claude', 'atrio', 'seats', 'tl.json'), '{ broken');
    const s = await build();
    assert.ok(s.ok);
    assert.ok(s.warnings.some((w) => /seats\/tl\.json/.test(w)), s.warnings.join(' | '));
  });
});
