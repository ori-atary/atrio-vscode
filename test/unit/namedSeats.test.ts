// A role with no seat file takes the newest gauge state of its command, which a named Team Lead shares with the plain
// one. These records are made up: the plain Team Lead's window and a second one, the newest, that a test ties to a seat.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { buildSnapshot } from '../../src/data/snapshot';
import { NOW, OTHER, SID, cleanup, makeMachine, makeProject, secondTl, seatFile } from '../helpers';

suite('named seats', () => {
  let root: string;
  let machine: string;
  suiteSetup(() => {
    root = makeProject();
  });
  suiteTeardown(() => cleanup(root));
  setup(() => {
    fs.rmSync(path.join(root, '.claude', 'atrio', 'seats'), { recursive: true, force: true });
    machine = makeMachine();
    secondTl(machine);
  });
  teardown(() => cleanup(machine));

  const roles = async () => {
    const s = await buildSnapshot({ root, machine: { claudeDir: machine, gaugeDir: path.join(machine, 'roleopt-state') }, trusted: false, readTranscripts: false, activityHours: 24, backlogTop: 4, now: NOW });
    return Object.fromEntries(s.roles.map((r) => [r.seat, r]));
  };

  const withheld = (r: Awaited<ReturnType<typeof roles>>[string], why: RegExp) => {
    assert.deepStrictEqual([r.sessionId, r.gauge, r.activity], [undefined, undefined, 'no seat']);
    assert.match(r.status, why);
    assert.strictEqual(r.noWindow, r.status);
  };

  test('a named Team Lead seated and the plain one not: its newest window is not shown as the plain one\'s', async () => {
    seatFile(root, 'tl-backend', { session_id: OTHER });
    const r = await roles();
    withheld(r.tl, /a named Team Lead's seat file here/);
    assert.deepStrictEqual([r['tl-backend'].sessionId, r['tl-backend'].label], [OTHER, 'Team Lead (backend)']);
  });

  test('the same with the newest window only in the named seat\'s replaced list', async () => {
    seatFile(root, 'tl-backend', { session_id: 'bbbbbbbb-0000-0000', replaced: [OTHER] });
    withheld((await roles()).tl, /a named Team Lead's seat file here/);
  });

  test('a window any seat file names, held or replaced, is passed over for the next newest', async () => {
    seatFile(root, 'cto', { session_id: 'bbbbbbbb-0000-0000', replaced: [OTHER] });
    assert.strictEqual((await roles()).tl.sessionId, SID.tl);
    seatFile(root, 'cto', { session_id: OTHER });
    assert.strictEqual((await roles()).tl.sessionId, SID.tl);
  });

  test('with every window of the command named by a seat file, the role has none', async () => {
    seatFile(root, 'cto', { session_id: OTHER, replaced: [SID.tl] });
    const r = (await roles()).tl;
    assert.deepStrictEqual([r.sessionId, r.status, r.noWindow], [undefined, 'No seat file names a window for this role.', undefined]);
  });

  test('a seat file that cannot be read: the plain Team Lead gets no window, the other roles still do', async () => {
    for (const text of ['{ broken', JSON.stringify({ session_id: 'not an id' })]) {
      seatFile(root, 'architect', text);
      const r = await roles();
      withheld(r.tl, /a seat file that cannot be read/);
      assert.strictEqual(r.cto.sessionId, SID.cto);
    }
  });

  // Guards today's behaviour.
  test('both seated: each card has its own window and its own name', async () => {
    seatFile(root, 'tl', { session_id: SID.tl });
    seatFile(root, 'tl-backend', { session_id: OTHER });
    const r = await roles();
    assert.deepStrictEqual([r.tl, r['tl-backend']].map((x) => [x.label, x.sessionId, x.noWindow]), [
      ['Team Lead', SID.tl, undefined],
      ['Team Lead (backend)', OTHER, undefined],
    ]);
  });

  // Guards today's behaviour.
  test('one Team Lead with no seat file takes the newest window, also beside a file whose name is no seat', async () => {
    assert.strictEqual((await roles()).tl.sessionId, OTHER);
    seatFile(root, 'tl-Back', { session_id: OTHER });
    seatFile(root, 'tl-a-b', '{ broken');
    const r = await roles();
    assert.deepStrictEqual(Object.keys(r), ['cto', 'architect', 'tl']);
    assert.strictEqual(r.tl.sessionId, OTHER);
  });
});
