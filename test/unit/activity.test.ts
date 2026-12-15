import * as assert from 'assert';
import { parseLog, readActivity } from '../../src/data/activity';
import { ActivityEvent } from '../../src/data/types';
import { NOW, cleanup, makeProject, tmp } from '../helpers';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';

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

  test('a folder with no history says why, in words, not as a git error', async () => {
    const plainDir = tmp('notgit');
    const fresh = tmp('fresh');
    try {
      execFileSync('git', ['init', '-q'], { cwd: fresh });
      const a = await readActivity(plainDir, { hours: 24, now: NOW, branch: 'main' });
      assert.match(a.note ?? '', /not a git repository/);
      const b = await readActivity(fresh, { hours: 24, now: NOW, branch: 'main' });
      assert.match(b.note ?? '', /no main branch with a commit/);
      assert.ok(!/git -c|Command failed/.test((a.note ?? '') + (b.note ?? '')));
    } finally {
      cleanup(plainDir, fresh);
    }
  });

  test('the history is read again when the branch moves, and kept while it does not', async () => {
    const first = await readActivity(root, { hours: 48, now: NOW, branch: 'main' });
    const again = await readActivity(root, { hours: 48, now: NOW + 1000, branch: 'main' });
    assert.strictEqual(again, first, 'same tip, within two minutes: the same reading');
    fs.writeFileSync(path.join(root, 'board', 'decisions', '2026-12-15-later.md'), 'A later go.\n');
    const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_AUTHOR_DATE: '2026-12-15T09:50:00Z', GIT_COMMITTER_DATE: '2026-12-15T09:50:00Z' };
    execFileSync('git', ['-c', 'commit.gpgsign=false', 'add', '-A'], { cwd: root, env });
    execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'Record a later go'], { cwd: root, env });
    const moved = await readActivity(root, { hours: 48, now: NOW + 2000, branch: 'main' });
    assert.strictEqual(moved.events.length, first.events.length + 1);
    assert.strictEqual(moved.events[moved.events.length - 1].what, 'Record a later go');
  });

  test('the log parser reads the record separators and the file list', () => {
    const out = '\x1eabc\x1f100\x1fA subject\x1fp1 p2\n\nA\tboard/x.md\nM\tdocs/y.md\n';
    const c = parseLog(out);
    assert.strictEqual(c.length, 1);
    assert.strictEqual(c[0].parents, 2);
    assert.deepStrictEqual(c[0].files.map((f) => f.file), ['board/x.md', 'docs/y.md']);
  });
});
