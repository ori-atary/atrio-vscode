import * as assert from 'assert';
import { parseLog, readActivity } from '../../src/data/activity';
import { ActivityEvent } from '../../src/data/types';
import { NOW, cleanup, makeProject } from '../helpers';

suite('activity from git', () => {
  let root: string;
  let events: ActivityEvent[];
  suiteSetup(async () => {
    root = makeProject();
    events = (await readActivity(root, { hours: 24, now: NOW, branch: 'main' })).events;
  });
  suiteTeardown(() => cleanup(root));

  const find = (re: RegExp) => events.find((e) => re.test(e.what)) as ActivityEvent;

  test('every kind of move is placed by the record it touched', () => {
    const got = (re: RegExp) => {
      const e = find(re);
      return e && [e.kind, e.from, e.to];
    };
    assert.deepStrictEqual(got(/^Brief demo-20261215-1/), ['Brief', 'cto', 'tl']);
    assert.deepStrictEqual(got(/CEO's go/), ['Decision', 'ceo', 'cto']);
    assert.deepStrictEqual(got(/^Consult/), ['Consult', 'architect', 'cto']);
    assert.deepStrictEqual(got(/^Lanes of brief/), ['Plan', 'tl', 'workers']);
    assert.deepStrictEqual(got(/^Record the review/), ['Review', 'reviewers', 'tl']);
    assert.deepStrictEqual(got(/^Merge issue/), ['Merged', 'tl', 'cto']);
    assert.deepStrictEqual(got(/^Accept brief/), ['Accepted', 'cto', 'ceo']);
    assert.deepStrictEqual(got(/^TL state/), ['State', 'tl', 'tl']);
  });

  test('a review carries its verdict; events are oldest first and dated', () => {
    assert.strictEqual(find(/^Record the review/).verdict, 'PASS-WITH-MINORS');
    const at = events.map((e) => e.at);
    assert.deepStrictEqual(at, [...at].sort((a, b) => a - b));
    assert.strictEqual(find(/^Merge issue/).at, Date.parse('2026-12-15T09:20:00Z'));
  });

  test('a commit on the branch alone is not an event on main', () => {
    assert.ok(!events.some((e) => e.what === 'Add the export command'));
  });

  test('the window keeps only the hours asked for', async () => {
    const recent = (await readActivity(root, { hours: 1, now: NOW, branch: 'main' })).events;
    assert.deepStrictEqual(recent.map((e) => e.kind), ['Review', 'Merged', 'Accepted', 'State']);
  });

  test('a branch that does not exist is a note, not a crash', async () => {
    const r = await readActivity(root, { hours: 24, now: NOW, branch: 'no-such-branch' });
    assert.deepStrictEqual(r.events, []);
    assert.ok(r.note);
  });

  test('the log parser reads the record separators and the file list', () => {
    const out = '\x1eabc\x1f100\x1fA subject\x1fp1 p2\n\nA\tboard/x.md\nM\tdocs/y.md\n';
    const c = parseLog(out);
    assert.strictEqual(c.length, 1);
    assert.strictEqual(c[0].parents, 2);
    assert.deepStrictEqual(c[0].files.map((f) => f.file), ['board/x.md', 'docs/y.md']);
  });
});
