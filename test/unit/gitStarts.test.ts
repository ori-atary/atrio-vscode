// How many times git is started to draw the picture, and that a kept answer is never an old one.

import * as assert from 'assert';
import * as cp from 'child_process';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { clearActivityCache, readActivity } from '../../src/data/activity';
import { fileMark, git, headStamp, stateCommit, worktrees } from '../../src/data/git';
import { buildSnapshot } from '../../src/data/snapshot';
import { readBoardDates } from '../../src/data/workboard';
import { NOW, cleanup, makeMachine, makeProject, tmp } from '../helpers';

const ENV = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid', GIT_AUTHOR_DATE: '2026-12-15T09:50:00Z', GIT_COMMITTER_DATE: '2026-12-15T09:50:00Z' };
const run = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

suite('git starts', () => {
  // The module the panel's git.ts takes execFile from, so every start passes here.
  const mod = require('child_process') as { execFile: typeof cp.execFile };
  const real = mod.execFile;
  let starts: string[][] = [];
  /** A call that names this is answered as a timed-out one, once. */
  let fail: string | undefined;
  /** Sees each start first: what it returns is the failure git is made to give. */
  let stub: ((args: string[]) => { code: number | string | null } | undefined) | undefined;
  const made: string[] = [];

  suiteSetup(() => {
    mod.execFile = ((cmd: string, args: string[], options: object, done: (e: unknown, out: string, err: string) => void) => {
      starts.push(args.slice(4));
      const failure = stub?.(args.slice(4));
      if (failure) {
        setImmediate(() => done(Object.assign(new Error('failed'), failure), '', ''));
        return undefined;
      }
      if (fail && args.includes(fail)) {
        fail = undefined;
        setImmediate(() => done(Object.assign(new Error('timed out'), { killed: true, code: null }), '', ''));
        return undefined;
      }
      return (real as (...a: unknown[]) => unknown)(cmd, args, options, done);
    }) as unknown as typeof cp.execFile;
  });
  teardown(() => {
    stub = undefined;
    fail = undefined;
  });
  suiteTeardown(() => {
    mod.execFile = real;
    cleanup(...made);
  });

  const project = () => {
    const root = makeProject();
    made.push(root);
    return root;
  };
  /** What each call started. */
  const counted = async <T>(work: () => Promise<T>): Promise<{ value: T; names: string[] }> => {
    starts = [];
    const value = await work();
    return { value, names: starts.map((a) => a.find((x) => !x.startsWith('-')) as string).sort() };
  };
  const picture = async (root: string, now: number) => ({
    activity: await readActivity(root, { hours: 48, now, branch: 'main' }),
    dates: await readBoardDates(root),
    trees: await worktrees(root),
  });
  const commit = (root: string, file: string, text: string, subject: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
    run(root, 'add', '-A');
    run(root, 'commit', '-q', '-m', subject);
  };

  test('a snapshot: a few starts cold, none with nothing moved, five after a commit', async () => {
    const root = project();
    const machine = makeMachine();
    made.push(machine);
    const snap = (now: number) => buildSnapshot({ root, machine: { claudeDir: machine, gaugeDir: path.join(machine, 'roleopt-state') }, trusted: true, readTranscripts: true, activityHours: 48, backlogTop: 10, now });
    clearActivityCache();
    const cold = await counted(() => snap(NOW));
    assert.deepStrictEqual(cold.names, ['blame', 'log', 'log', 'rev-parse', 'show', 'worktree']);
    const warm = await counted(() => snap(NOW + 1000));
    assert.deepStrictEqual(warm.names, []);
    // Past the two minutes the events are made again, from what is already known.
    const later = await counted(() => snap(NOW + 300_000));
    assert.deepStrictEqual(later.names, []);
    assert.deepStrictEqual(later.value.activity, cold.value.activity);
    assert.deepStrictEqual(later.value.board, warm.value.board);
    commit(root, 'board/briefs/demo-20261215-1/lanes.md', '# Lanes\n\n## Report\n- Done.\n', 'The lanes end');
    const moved = await counted(() => snap(NOW + 301_000));
    assert.deepStrictEqual(moved.names, ['blame', 'log', 'log', 'rev-parse', 'show']);
    assert.strictEqual(moved.value.activity.at(-1)?.kind, 'Report');
  });

  test('the events and the dates are those a fresh reading gives', async () => {
    const root = project();
    clearActivityCache();
    const first = await picture(root, NOW);
    assert.deepStrictEqual(first.activity.events.map((e) => [e.kind, e.what]), [
      ['Brief', 'Brief demo-20261215-1: the export command'],
      ['Decision', "Record the CEO's go on the export's grant"],
      ['Consult', 'Consult demo-20261214-2: where the export writes its file'],
      ['Plan', 'Lanes of brief demo-20261215-1: E1 and E2'],
      ['Review', 'Record the review of lane E1: PASS-WITH-MINORS'],
      ['Merged', 'Merge issue/demo-20261215-1-export (lane E1)'],
      ['Accepted', 'Accept brief demo-20261214-5: numbered releases'],
      ['State', 'TL state: lane E1 merged'],
    ]);
    // The dates as git itself gives them.
    const blame = run(root, 'blame', '--line-porcelain', '--', 'board/BACKLOG.md');
    assert.strictEqual(first.dates.backlogLines.size, blame.split('\n').filter((l) => l.startsWith('author-time ')).length);
    assert.ok([...first.dates.backlogLines.values()].every((d) => d === '2026-12-15'));
    assert.strictEqual(first.dates.briefFiles.get('board/briefs/demo-20261214-5.md'), '2026-12-15');
    // The same as a reading with nothing kept, at a later time and with older commits gone from the window.
    const at = Date.parse('2026-12-17T07:45:00Z');
    const kept = await picture(root, at);
    clearActivityCache();
    assert.deepStrictEqual(kept, await picture(root, at));
    assert.strictEqual(kept.activity.events.length, 5);
  });

  test('one patch asked for many commits gives each its own answer', async () => {
    const root = tmp('reports');
    made.push(root);
    run(root, 'init', '-q', '-b', 'main');
    const lanes = (n: number) => `board/briefs/x-${n}/lanes.md`;
    commit(root, lanes(1), '# Lanes\n\n## Lane states\n- A: in flight.\n', 'Lanes of x-1');
    commit(root, lanes(2), '# Lanes\n\n## Report\n- Done.\n', 'Lanes of x-2');
    // Two lanes files in one commit: only the first one's patch counts, and it has no report.
    fs.appendFileSync(path.join(root, lanes(1)), '- B: merged.\n');
    commit(root, lanes(2), '# Lanes\n\n## Report\n- Done.\n\n### Report again\n', 'Both lanes');
    commit(root, lanes(3), '# Lanes\n', 'Report: x-3');
    fs.rmSync(path.join(root, lanes(3)));
    commit(root, lanes(1), '# Lanes\n\n## Lane states\n- A: merged.\n- B: merged.\n\n## Report\n', 'The end of x-1');
    clearActivityCache();
    const got = await counted(() => readActivity(root, { hours: 24, now: NOW, branch: 'main' }));
    assert.deepStrictEqual(got.value.events.map((e) => e.kind), ['Plan', 'Report', 'Plan', 'Report', 'Report']);
    assert.deepStrictEqual(got.names, ['log', 'rev-parse', 'show']);
  });

  test('a dirty backlog is blamed again, and its new lines have their own dates', async () => {
    const root = project();
    clearActivityCache();
    const before = (await readBoardDates(root)).backlogLines;
    const file = path.join(root, 'board', 'BACKLOG.md');
    fs.writeFileSync(file, `A line not committed.\n${fs.readFileSync(file, 'utf8')}`);
    const after = await counted(() => readBoardDates(root));
    assert.deepStrictEqual(after.names, ['blame']);
    assert.strictEqual(after.value.backlogLines.size, before.size + 1);
    assert.notStrictEqual(after.value.backlogLines.get(1), '2026-12-15');
    assert.strictEqual(after.value.backlogLines.get(2), '2026-12-15');
  });

  test('a rewritten branch, a packed ref and a switch are all seen', async () => {
    const root = project();
    clearActivityCache();
    const what = async () => (await readActivity(root, { hours: 48, now: NOW, branch: 'main' })).events.at(-1)?.what;
    assert.strictEqual(await what(), 'TL state: lane E1 merged');
    run(root, 'commit', '-q', '--amend', '-m', 'TL state: said again');
    assert.strictEqual(await what(), 'TL state: said again');
    run(root, 'reset', '-q', '--hard', 'HEAD~1');
    assert.strictEqual(await what(), 'Accept brief demo-20261214-5: numbered releases');
    run(root, 'pack-refs', '--all');
    commit(root, 'board/decisions/later.md', 'A later go.\n', 'A later go');
    assert.strictEqual(await what(), 'A later go');
    const brief = async () => (await readBoardDates(root)).briefFiles.has('board/briefs/new-1.md');
    assert.strictEqual(await brief(), false);
    run(root, 'checkout', '-q', '-b', 'side');
    commit(root, 'board/briefs/new-1.md', '# A brief\n', 'On the side');
    assert.strictEqual(await brief(), true);
    run(root, 'checkout', '-q', 'main');
    assert.strictEqual(await brief(), false);
  });

  test('a worktree added, switched or removed is seen; a commit in one asks nothing', async () => {
    const root = project();
    clearActivityCache();
    const other = tmp('tree');
    made.push(other);
    const branches = async () => (await worktrees(root)).map((w) => w.branch);
    assert.deepStrictEqual(await branches(), []);
    run(root, 'worktree', 'add', '-q', '-b', 'one', path.join(other, 'w'));
    assert.deepStrictEqual(await branches(), ['one']);
    commit(path.join(other, 'w'), 'x.txt', 'x', 'In the tree');
    assert.deepStrictEqual((await counted(branches)).names, []);
    run(path.join(other, 'w'), 'switch', '-q', '-c', 'two');
    assert.deepStrictEqual(await branches(), ['two']);
    // From inside the linked worktree, its own HEAD is the one that counts.
    const day = async () => (await readBoardDates(path.join(other, 'w'))).briefFiles.has('board/briefs/w-1.md');
    assert.strictEqual(await day(), false);
    commit(path.join(other, 'w'), 'board/briefs/w-1.md', '# W\n', 'A brief in the tree');
    assert.strictEqual(await day(), true);
    // The main checkout's own branch is in no answer (git lists it first and it is left out), from either root: what is
    // kept is what git says afresh after it switches.
    const roots = [root, path.join(other, 'w')];
    const read = () => Promise.all(roots.map((r) => worktrees(r)));
    const before = await read();
    run(root, 'switch', '-q', '-c', 'elsewhere');
    const stored = await counted(read);
    clearActivityCache();
    assert.deepStrictEqual([stored.names, stored.value], [[], await read()]);
    assert.deepStrictEqual(stored.value, before);
    assert.deepStrictEqual(before.map((list) => list.map((w) => w.branch)), [['two'], ['two']]);
    run(root, 'worktree', 'remove', '--force', path.join(other, 'w'));
    assert.deepStrictEqual(await branches(), []);
  });

  test("a state file's check is kept until something it reads changes", async () => {
    const root = project();
    const remote = tmp('remote');
    made.push(remote);
    run(remote, 'init', '-q', '--bare');
    run(root, 'remote', 'add', 'origin', remote);
    run(root, 'push', '-q', '-u', 'origin', 'main');
    clearActivityCache();
    const file = 'board/state/tl.md';
    const check = () => counted(() => stateCommit(root, file));
    const first = await check();
    assert.deepStrictEqual([first.value.status, first.names], ['ok', ['ls-files', 'rev-list', 'status']]);
    assert.deepStrictEqual((await check()).names, []);
    const is = async () => (await check()).value.status;
    fs.appendFileSync(path.join(root, file), 'More.\n');
    assert.strictEqual(await is(), 'uncommitted');
    run(root, 'add', '-A');
    assert.strictEqual(await is(), 'uncommitted');
    run(root, 'commit', '-q', '-m', 'State again');
    assert.strictEqual(await is(), 'unpushed');
    run(root, 'push', '-q');
    assert.strictEqual(await is(), 'ok');
    run(root, 'branch', '--unset-upstream');
    // The config is in no stamp.
    clearActivityCache();
    assert.strictEqual(await is(), 'no-upstream');
    run(root, 'remote', 'remove', 'origin');
    assert.strictEqual(await is(), 'no-remote');
    fail = 'status';
    clearActivityCache();
    assert.strictEqual(await is(), 'no-git');
    assert.strictEqual(await is(), 'no-remote');
  });

  const pushed = () => {
    const root = project();
    const remote = tmp('remote');
    made.push(remote);
    run(remote, 'init', '-q', '--bare');
    run(root, 'remote', 'add', 'origin', remote);
    run(root, 'push', '-q', '-u', 'origin', 'main');
    clearActivityCache();
    return root;
  };
  const STATE = 'board/state/tl.md';

  test("a state file's check stands 30 seconds at most, and a press asks anew", async () => {
    const root = pushed();
    const is = async (fresh = false) => (await stateCommit(root, STATE, fresh)).status;
    assert.strictEqual(await is(), 'ok');
    // A change the stamp does not see: the config.
    run(root, 'branch', '--unset-upstream');
    assert.strictEqual(await is(), 'ok');
    assert.strictEqual(await is(true), 'no-upstream');
    run(root, 'branch', '-q', '-u', 'origin/main');
    assert.strictEqual(await is(), 'no-upstream');
    const clock = Date.now;
    Date.now = () => clock() + 31_000;
    try {
      assert.strictEqual(await is(), 'ok');
    } finally {
      Date.now = clock;
    }
  });

  test('a change to the index alone is seen', async () => {
    const root = pushed();
    assert.strictEqual((await stateCommit(root, STATE)).status, 'ok');
    run(root, 'rm', '-q', '--cached', STATE);
    assert.strictEqual((await stateCommit(root, STATE)).status, 'uncommitted');
  });

  test('a check is kept when its failures are answers, and not when git was cut or crashed', async () => {
    const root = project();
    const again = async (file = STATE) => {
      await stateCommit(root, file);
      return (await counted(() => stateCommit(root, file))).names;
    };
    // No upstream, a missing file, a detached HEAD: git says each by failing.
    clearActivityCache();
    assert.deepStrictEqual(await again(), []);
    assert.deepStrictEqual(await again('board/state/none.md'), []);
    run(root, 'checkout', '-q', '--detach');
    assert.strictEqual((await stateCommit(root, STATE)).status, 'detached');
    assert.deepStrictEqual(await again(), []);
    run(root, 'checkout', '-q', 'main');
    // A time-out (no code), and a crash at start (a large number on Windows).
    for (const [command, code] of [['ls-files', null], ['rev-list', 3221225794], ['rev-parse', 128], ['symbolic-ref', 3221225794]] as const) {
      clearActivityCache();
      let once = true;
      stub = (args) => {
        const hit = once && args.includes(command);
        once &&= !hit;
        return hit ? { code } : undefined;
      };
      assert.strictEqual((await stateCommit(root, STATE)).status, 'no-git', `${command} ${code}`);
      assert.notDeepStrictEqual((await counted(() => stateCommit(root, STATE))).names, [], `${command} ${code}`);
      assert.strictEqual(once, false, command);
    }
  });

  test('never more than three gits at once', async () => {
    const stubbed = mod.execFile;
    let now = 0;
    let most = 0;
    mod.execFile = ((_cmd: string, _args: string[], _options: object, done: (e: unknown, out: string, err: string) => void) => {
      most = Math.max(most, ++now);
      setTimeout(() => {
        now--;
        done(null, '', '');
      }, 10);
    }) as unknown as typeof cp.execFile;
    try {
      await Promise.all(Array.from({ length: 10 }, () => git('.', ['version'])));
    } finally {
      mod.execFile = stubbed;
    }
    assert.strictEqual(most, 3);
  });

  test('a .git folder with no HEAD is passed over, as git does', async () => {
    const root = project();
    const inner = path.join(root, 'board');
    fs.mkdirSync(path.join(inner, '.git'));
    assert.strictEqual(await headStamp(inner), await headStamp(root));
  });

  test('a file rewritten with its size and time put back is another file', async () => {
    const dir = tmp('mark');
    made.push(dir);
    const file = path.join(dir, 'f');
    const when = new Date('2026-12-15T09:00:00Z');
    const write = (text: string) => {
      fs.writeFileSync(file, text);
      fs.utimesSync(file, when, when);
      return fileMark(file);
    };
    const before = await write('one');
    await new Promise((r) => setTimeout(r, 50));
    assert.notStrictEqual(await write('two'), before);
  });

  test('a ref that moved inside packed-refs is seen', async () => {
    const root = project();
    clearActivityCache();
    const what = async () => (await readActivity(root, { hours: 48, now: NOW, branch: 'main' })).events.at(-1)?.what;
    run(root, 'pack-refs', '--all');
    assert.strictEqual(await what(), 'TL state: lane E1 merged');
    commit(root, 'board/decisions/later.md', 'A later go.\n', 'A later go');
    run(root, 'pack-refs', '--all');
    assert.strictEqual(await what(), 'A later go');
  });

  test('a commit landing before the log is read is not kept under the old tip', async () => {
    const root = project();
    clearActivityCache();
    let once = true;
    stub = (args) => {
      if (once && args[0] === 'log') {
        once = false;
        commit(root, 'board/decisions/later.md', 'A later go.\n', 'A later go');
      }
      return undefined;
    };
    const what = async () => (await readActivity(root, { hours: 48, now: NOW, branch: 'main' })).events.at(-1)?.what;
    assert.strictEqual(await what(), 'TL state: lane E1 merged');
    assert.strictEqual(await what(), 'A later go');
  });

  const lanes = (n: number) => `board/briefs/x-${n}/lanes.md`;
  const empty = () => {
    const root = tmp('reports');
    made.push(root);
    run(root, 'init', '-q', '-b', 'main');
    clearActivityCache();
    return root;
  };
  const kindsIn = async (root: string) => (await readActivity(root, { hours: 24, now: NOW, branch: 'main' })).events.map((e) => e.kind);

  test('a commit git cannot show costs only itself', async () => {
    const root = empty();
    for (const n of [1, 2, 3, 4, 5]) {
      commit(root, lanes(n), '## Report\n', `Lanes of x-${n}`);
    }
    const bad = run(root, 'rev-parse', 'HEAD~2').trim();
    for (const code of [128, 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER']) {
      clearActivityCache();
      stub = (args) => (args.includes('show') && args.includes(bad) ? { code } : undefined);
      assert.deepStrictEqual(await kindsIn(root), ['Report', 'Report', 'Plan', 'Report', 'Report']);
      await kindsIn(root);
      assert.deepStrictEqual(starts.filter((a) => a.includes('show')).at(-1)?.filter((a) => /^[0-9a-f]{40}$/.test(a)), [bad]);
    }
  });

  test('a git that is late or crashed is not asked again in halves, one that refuses is', async () => {
    const root = empty();
    for (const n of [1, 2, 3, 4]) {
      commit(root, lanes(n), '## Report\n', `Lanes of x-${n}`);
    }
    for (const [code, shows] of [[null, 1], [3221225794, 1], [128, 7]] as const) {
      clearActivityCache();
      stub = (args) => (args.includes('show') ? { code } : undefined);
      assert.strictEqual((await counted(() => kindsIn(root))).names.filter((n) => n === 'show').length, shows, String(code));
    }
    stub = undefined;
    assert.deepStrictEqual(await kindsIn(root), ['Report', 'Report', 'Report', 'Report']);
  });

  test('an entry whose hash is no hash is not asked about', async () => {
    const root = empty();
    // The separators of the log's format, in a subject: the rest of the line reads as another commit.
    commit(root, lanes(1), '## Report\n', 'Lanes \x1ezz\x1f1\x1fbogus');
    commit(root, lanes(2), '## Report\n', 'Lanes of x-2');
    const got = await counted(() => kindsIn(root));
    assert.deepStrictEqual(got.names, ['log', 'rev-parse', 'show']);
    assert.ok(!starts.some((a) => a.includes('zz')));
    assert.ok(got.value.includes('Report'));
  });

  test('a symlink that becomes a file has two parts in its patch, and both are read', async () => {
    const root = empty();
    const put = (mode: string, text: string, subject: string) => {
      fs.writeFileSync(path.join(root, 'blob'), text);
      const sha = run(root, 'hash-object', '-w', 'blob').trim();
      run(root, 'update-index', '--add', '--cacheinfo', `${mode},${sha},${lanes(1)}`);
      run(root, 'commit', '-q', '-m', subject);
    };
    put('120000', 'elsewhere', 'A link');
    put('100644', '## Report\n', 'The file itself');
    assert.deepStrictEqual(await kindsIn(root), ['Plan', 'Report']);
  });

  test('an answer that timed out is not kept', async () => {
    const root = project();
    clearActivityCache();
    for (const [name, read] of [
      ['blame', async () => (await readBoardDates(root)).backlogLines.size],
      ['worktree', async () => (await counted(() => worktrees(root))).value.length],
    ] as const) {
      fail = name;
      await read();
      assert.deepStrictEqual((await counted(read)).names, [name], name);
    }
    clearActivityCache();
    const kinds = async () => (await readActivity(root, { hours: 48, now: NOW, branch: 'main' })).events.map((e) => e.kind);
    fail = 'show';
    await kinds();
    const again = await counted(kinds);
    assert.deepStrictEqual(again.names, ['show']);
    assert.ok(again.value.includes('Plan'));
    fail = 'log';
    clearActivityCache();
    assert.deepStrictEqual(await kinds(), []);
    assert.strictEqual((await kinds()).length, 8);
  });
});
