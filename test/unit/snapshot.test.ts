import * as assert from 'assert';
import * as path from 'path';
import { activityOf, buildSnapshot } from '../../src/data/snapshot';
import { RoleView } from '../../src/data/types';
import { NOW, cleanup, makeMachine, makeOrg, makeProject } from '../helpers';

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
      ['Team Lead', 57, 'supervising'],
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
    // Each string is looked at as it is, not in JSON: JSON doubles a backslash, so a Windows path never matched there
    // and this test passed on Windows while the path was in the snapshot.
    const fs = await import('fs');
    // As given, as resolved (macOS /var is /private/var), and with forward slashes (a Windows path in a URI's form).
    // Windows paths compare without case (VS Code writes the drive letter in lower case).
    const fold = (t: string) => (process.platform === 'win32' ? t.toLowerCase() : t);
    // A sub-project's folder lies beside the project's: neither it nor their parent may show in the sub-projects' field.
    const org = makeOrg(machine);
    const forms = [...new Set([machine, fs.realpathSync(machine)].flatMap((m) => [m, m.replace(/\\/g, '/')]).map(fold))];
    const leaks: string[] = [];
    const walk = (x: unknown, at: string): void => {
      if (typeof x === 'string') {
        if (forms.some((f) => fold(x).includes(f))) {
          leaks.push(at);
        }
      } else if (x && typeof x === 'object') {
        for (const [k, v] of Object.entries(x)) {
          walk(v, `${at}.${k}`);
        }
      }
    };
    const s = await build();
    walk(s, 'snapshot');
    assert.deepStrictEqual(leaks, [], 'the machine folder path leaked');

    const sub = await buildSnapshot({ root: org.root, machine: { claudeDir: machine, gaugeDir: path.join(machine, 'roleopt-state') }, trusted: true, readTranscripts: true, activityHours: 24, backlogTop: 4, now: NOW });
    assert.strictEqual(sub.subprojects?.[0].window.found, true);
    forms.push(...[org.parent, fs.realpathSync(org.parent)].flatMap((m) => [m, m.replace(/\\/g, '/')]).map(fold));
    walk(sub.subprojects, 'subprojects');
    assert.deepStrictEqual(leaks, [], 'a path leaked from a sub-project');
    cleanup(org.parent);
    assert.deepStrictEqual(s.roles[2].transcript?.subAgents.map((a) => a.transcriptName), [undefined, 'agent-r1.jsonl'], 'a file name, not a path');
  });

  test('activity: a fault outranks everything; a hand-over shows; no reading is said plainly', () => {
    const role = (g: Partial<NonNullable<RoleView['gauge']>> | undefined): RoleView =>
      ({ seat: 'cto', kind: 'cto', skill: 'atrio-cto', label: 'CTO', sessionId: 'abcdefgh', handOffAt: 60, oldtonew: 'x', activity: 'no seat', status: '', gauge: g && { form: 'earlier', pct: 10, handedOff: false, fired: [], alarm: false, seen: {}, src: { file: 'g' }, ...g } }) as RoleView;
    assert.strictEqual(activityOf(role({ fault: { why: 'cap' } }), NOW, 90).activity, 'gauge fault');
    assert.strictEqual(activityOf(role({ handedOff: true }), NOW, 90).activity, 'handed over');
    assert.strictEqual(activityOf(role({ pct: null, seen: { 'session-start': NOW - 60_000 } }), NOW, 90).activity, 'booting');
    assert.strictEqual(activityOf(role(undefined), NOW, 90).activity, 'no reading');
    assert.strictEqual(activityOf({ ...role(undefined), sessionId: undefined }, NOW, 90).activity, 'no seat');
  });

  test('activity: a quiet window with a live sub-agent is supervising; working wins; idle only with nothing open', () => {
    const agent = { id: 'a1', kind: 'worker' as const, title: 'Lane E1', background: true, src: { file: 'transcript (this machine)' } };
    const role = (lastActivity: number, subAgents: (typeof agent)[]): RoleView =>
      ({
        seat: 'tl', kind: 'tl', skill: 'atrio-tl', label: 'Team Lead', sessionId: 'abcdefgh', handOffAt: 60, oldtonew: 'x', activity: 'no seat', status: '',
        gauge: { form: 'earlier', pct: 10, handedOff: false, fired: [], alarm: false, seen: {}, src: { file: 'g' } },
        transcript: { found: true, lastActivity, messages: [], subAgents, recentSubAgentFiles: subAgents.length, compactions: 0 },
      }) as RoleView;
    assert.strictEqual(activityOf(role(NOW - 600_000, [agent]), NOW, 90).activity, 'supervising');
    assert.strictEqual(activityOf(role(NOW - 10_000, [agent]), NOW, 90).activity, 'working', 'the window itself is active');
    assert.strictEqual(activityOf(role(NOW - 600_000, []), NOW, 90).activity, 'idle');
  });

  test('a broken record is a warning, never a failed snapshot', async () => {
    const fs = await import('fs');
    fs.writeFileSync(path.join(root, '.claude', 'atrio', 'seats', 'tl.json'), '{ broken');
    const s = await build();
    assert.ok(s.ok);
    assert.ok(s.warnings.some((w) => /seats\/tl\.json/.test(w)), s.warnings.join(' | '));
  });
});
