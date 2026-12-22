import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { buildSnapshot } from '../../src/data/snapshot';
import { COMMAND_HEAD_BYTES, commandsIn, contextIn, folderSlug, parseSubProjects, plainRepository, readSubProjects, searchWindows, slugMatches, teamRows, windowCache, withoutPaths } from '../../src/data/subprojects';
import { NOW, SUB_SID, cleanup, commandLine, makeMachine, makeOrg, tmp, writeSession } from '../helpers';

const TABLE = `# Board

## Sub-projects (this project only)

Each has its own lead.

| Messages begin | \`Repository\` | Sub-project | Note | TL command, in its own folder |
|---|---|---|---|---|
| "a:" | \`sample-tool\` | The **tool** | x | \`/tool-tl\`, in its own folder |
| "b:" | ../outside | A bad one | | \`/bad-tl\` |
| "c:" | \`sample-docs\` |
| | | | | |

## Blocked

| Sub-project | Repository |
|---|---|
| Not this | other |
`;

suite('sub-projects: the table', () => {
  test('columns are found by their headings, in any order, with backticks, extra and missing cells', () => {
    assert.deepStrictEqual(parseSubProjects(TABLE), [
      { name: 'The tool', repository: 'sample-tool', command: '/tool-tl', builtIn: undefined, badRepository: undefined, src: { file: 'board/BOARD.md', line: 9 } },
      { name: 'A bad one', repository: undefined, command: '/bad-tl', builtIn: undefined, badRepository: true, src: { file: 'board/BOARD.md', line: 10 } },
      { name: 'sample-docs', repository: 'sample-docs', command: undefined, builtIn: undefined, badRepository: undefined, src: { file: 'board/BOARD.md', line: 11 } },
    ]);
  });

  test('no section, or no table in it, is an empty list', () => {
    assert.deepStrictEqual(parseSubProjects('# Board\n\n| Sub-project | Repository |\n|---|---|\n| a | b |\n'), []);
    assert.deepStrictEqual(parseSubProjects('## Sub-projects\n\nNone yet.\n'), []);
  });

  test('only one plain folder name may touch a path', () => {
    for (const bad of ['.', '..', 'a/b', 'a\\b', '../a', 'C:', '', 'a b']) {
      assert.ok(!plainRepository(bad), bad);
    }
    assert.ok(plainRepository('sample-tool_2.x'));
  });
});

suite('sub-projects: the window', () => {
  let dir: string;
  let folder: string;
  setup(() => {
    windowCache.reset();
    dir = tmp('claude');
    folder = path.join(tmp('org'), 'sample-tool');
    fs.mkdirSync(folder);
  });
  teardown(() => cleanup(dir, path.dirname(folder)));

  const find = async () => (await searchWindows(dir, folder, '/tool-tl', NOW)).window;

  test('the command is the user\'s own entry, not the same words elsewhere', () => {
    const tag = '<command-name>/tool-tl</command-name>';
    const line = (o: object) => JSON.stringify({ cwd: folder, timestamp: new Date(NOW).toISOString(), ...o });
    const quoted = [
      line({ type: 'user', message: { content: `Look for ${tag} in the file.` } }),
      line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: tag }] } }),
      line({ type: 'user', isCompactSummary: true, message: { content: tag } }),
      line({ type: 'user', isSidechain: true, message: { content: tag } }),
      line({ type: 'user', isMeta: true, message: { content: tag } }),
      line({ type: 'assistant', message: { content: [{ type: 'text', text: tag }] } }),
      line({ type: 'attachment', attachment: { content: tag } }),
    ];
    assert.deepStrictEqual(commandsIn(quoted.join('\n')), []);
    const own = line({ type: 'user', message: { content: `<command-message>tool-tl</command-message>\n${tag}` } });
    const array = line({ type: 'user', message: { content: [{ type: 'text', text: 'a file is open' }, { type: 'text', text: `${tag}\n<command-args></command-args>` }] } });
    assert.deepStrictEqual(commandsIn([own, array].join('\n')).map((c) => c.name), ['/tool-tl', '/tool-tl']);
  });

  test('a session that began with /clear is found, and the newest start wins over the newest write', async () => {
    writeSession(dir, folder, 'aaaaaaaa-1', [commandLine(folder, '/tool-tl', 600)], 1);
    writeSession(dir, folder, 'bbbbbbbb-2', [commandLine(folder, '/clear', 300), commandLine(folder, '/tool-tl', 299)], 100);
    writeSession(dir, folder, 'cccccccc-3', [commandLine(folder, '/other-tl', 5)], 0);
    assert.strictEqual((await find())?.sessionId, 'bbbbbbbb-2');
  });

  test('a longer folder name, a worktree, and a folder with the same slug are not the folder', async () => {
    writeSession(dir, `${folder}-old`, 'aaaaaaaa-1', [commandLine(`${folder}-old`, '/tool-tl', 5)]);
    const worktree = path.join(folder, '.worktrees', 'x');
    writeSession(dir, worktree, 'bbbbbbbb-2', [commandLine(worktree, '/tool-tl', 5)]);
    const twin = folder.replace(/sample-tool$/, 'sample_tool');
    assert.strictEqual(folderSlug(twin), folderSlug(folder));
    writeSession(dir, folder, 'cccccccc-3', [commandLine(twin, '/tool-tl', 5)]);
    assert.strictEqual(await find(), undefined);
  });

  test('the slug: the drive letter in either case on Windows, a long name by its start', () => {
    assert.strictEqual(folderSlug('D:\\Work\\a.b'), 'D--Work-a-b');
    assert.strictEqual(slugMatches('d--Work-a', 'D:\\Work\\a'), process.platform === 'win32');
    assert.ok(!slugMatches('-home-x-repo-old', '/home/x/repo'));
    const long = `/home/${'y'.repeat(300)}`;
    assert.ok(slugMatches(`${folderSlug(long).slice(0, 200)}-1a2b3c`, long));
  });

  test('the head is read once when it is whole, and again while the file is short', async () => {
    const small = writeSession(dir, folder, 'aaaaaaaa-1', [commandLine(folder, '/clear', 50)]);
    assert.strictEqual(await find(), undefined);
    assert.strictEqual(await find(), undefined);
    assert.strictEqual(windowCache.headReads, 1);
    fs.appendFileSync(small, commandLine(folder, '/tool-tl', 40) + '\n');
    assert.strictEqual((await find())?.sessionId, 'aaaaaaaa-1');
    assert.strictEqual(windowCache.headReads, 2);
    fs.appendFileSync(small, `${'x'.repeat(COMMAND_HEAD_BYTES)}\n`);
    await find();
    fs.appendFileSync(small, 'more\n');
    await find();
    assert.strictEqual(windowCache.headReads, 3);
  });

  test('a command past the part read is not looked for, however lately the session was written', async () => {
    writeSession(dir, folder, 'aaaaaaaa-1', [commandLine(folder, '/clear', 200), 'x'.repeat(COMMAND_HEAD_BYTES), commandLine(folder, '/tool-tl', 50)]);
    assert.strictEqual(await find(), undefined);
  });

  test('only an active session of this very folder counts as another window at work here', async () => {
    const twin = folder.replace(/sample-tool$/, 'sample_tool');
    writeSession(dir, folder, 'aaaaaaaa-1', [commandLine(twin, '/other', 5)], 5);
    assert.strictEqual((await searchWindows(dir, folder, '/tool-tl', NOW)).otherActive, false);
  });

  test('a session last written before the best command was typed is not read', async () => {
    writeSession(dir, folder, 'aaaaaaaa-1', [commandLine(folder, '/tool-tl', 20)], 10);
    writeSession(dir, folder, 'bbbbbbbb-2', [commandLine(folder, '/tool-tl', 300)], 100);
    assert.strictEqual((await find())?.sessionId, 'aaaaaaaa-1');
    assert.strictEqual(windowCache.headReads, 1);
  });

  test('every session of the folder is searched, not only the few written last', async () => {
    for (let i = 1; i <= 6; i++) {
      writeSession(dir, folder, `aaaaaaaa-${i}`, [commandLine(folder, '/other', 40 + i)], 40 + i);
    }
    writeSession(dir, folder, 'bbbbbbbb-7', [commandLine(folder, '/tool-tl', 100)], 90);
    assert.strictEqual((await find())?.sessionId, 'bbbbbbbb-7');
  });

  test('a first line cut in the middle is passed over', () => {
    const whole = JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 7 } } });
    const cut = '_tokens":900}},"usage":{"input_tokens":900}}';
    assert.strictEqual(contextIn([cut, whole].join('\n'))?.tokens, 7);
    assert.strictEqual(contextIn([cut, JSON.stringify({ type: 'user' })].join('\n')), undefined);
  });

  test('a folder known here is cut, whatever its root', () => {
    assert.strictEqual(withoutPaths('see /projects/org/sample-tool/src/notes.md now', ['/projects/org/sample-tool']), 'see notes.md now');
  });

  test('a long dotted word does not slow the search for web addresses', () => {
    const word = 'a.'.repeat(40_000);
    const before = Date.now();
    assert.strictEqual(withoutPaths(word, []), word);
    assert.ok(Date.now() - before < 1000, `took ${Date.now() - before} ms`);
  });

  test('a path with spaces in quotes, a file address and other roots are cut; ordinary text is left', () => {
    const cut = (s: string) => withoutPaths(s, []);
    assert.strictEqual(cut('open `D:\\My Work\\client x\\f.md` now'), 'open `f.md` now');
    assert.strictEqual(cut('see file:///D:/a/b.md.'), 'see b.md.');
    assert.strictEqual(cut('in /e/Work/client/x.md and /data/client/y.md'), 'in x.md and y.md');
    for (const plainText of ['and/or', 'ruling /cto/64', 'src/data/x.ts', 'a/b/c', 'ssh://host/e/x']) {
      assert.strictEqual(cut(plainText), plainText);
    }
  });

  test('context is the last assistant usage, and none straight after a compaction', () => {
    const a = (n: number, extra: object = {}) => JSON.stringify({ type: 'assistant', ...extra, message: { usage: { input_tokens: n, cache_read_input_tokens: 10 } } });
    assert.strictEqual(contextIn([a(1), a(2), a(900, { isSidechain: true })].join('\n'))?.tokens, 12);
    assert.strictEqual(contextIn([a(1), JSON.stringify({ type: 'system', subtype: 'compact_boundary' })].join('\n')), undefined);
  });

  test('full paths are cut from every string; a web address is left', () => {
    const got = withoutPaths({ a: [`see ${folder}${path.sep}notes.md and https://example.com/home/page, then /home/someone/x.txt`] }, [folder]);
    assert.strictEqual(got.a[0], 'see notes.md and https://example.com/home/page, then x.txt');
  });
});

suite('sub-projects: the rows as read', () => {
  let parent: string;
  let dir: string;
  let root: string;
  setup(() => {
    windowCache.reset();
    parent = tmp('org');
    dir = tmp('claude');
    root = path.join(parent, 'sample-hub');
    fs.mkdirSync(path.join(root, 'board'), { recursive: true });
  });
  teardown(() => cleanup(parent, dir));

  const board = (...rows: [string, string][]) =>
    fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), `## Sub-projects\n\n| Sub-project | Repository | TL command |\n|---|---|---|\n${rows.map(([r, c]) => `| n | ${r} | ${c} |`).join('\n')}\n`);
  const read = (now = NOW, more: { outside?: string[]; warnings?: string[] } = {}) => readSubProjects({ root, claudeDir: dir, now, trusted: true, readTranscripts: true, ...more });
  const sibling = (name: string) => {
    const f = path.join(parent, name);
    fs.mkdirSync(f);
    return f;
  };
  const say = (minAgo: number, tokens = 5, content: object[] = [{ type: 'text', text: 'Reviewing.' }]) =>
    JSON.stringify({ type: 'assistant', timestamp: new Date(NOW - minAgo * 60_000).toISOString(), message: { role: 'assistant', usage: { input_tokens: tokens }, content } });

  test('a command of Claude Code itself names no window, and the row says so', async () => {
    const f = sibling('sample-tool');
    writeSession(dir, f, 'aaaaaaaa-1', [commandLine(f, '/clear', 50), say(40)]);
    for (const command of ['/clear', '/Compact', '/model', '/resume', '/init']) {
      board(['sample-tool', command]);
      const [p] = await read();
      assert.deepStrictEqual([p.command, p.window.found], [undefined, false], command);
      assert.match(p.status, /Claude Code's own commands/);
    }
  });

  test('only a folder of exactly that name, and at most twenty rows', async () => {
    sibling('sample-tool');
    board(['Sample-Tool', '/a-tl']);
    assert.strictEqual((await read())[0].folder, 'not on this machine');
    board(...Array.from({ length: 25 }, (): [string, string] => ['sample-tool', '/a-tl']));
    assert.strictEqual((await read()).length, 20);
  });

  test('in a worktree, a folder not beside it is not claimed missing from the machine', async () => {
    board(['sample-tool', '/a-tl']);
    fs.writeFileSync(path.join(root, '.git'), 'gitdir: elsewhere\n');
    const [p] = await read();
    assert.strictEqual(p.folder, 'not found beside this folder');
    assert.doesNotMatch(p.status, /on this machine/);
  });

  test('a linked sibling is refused; a state file or agent definition linked out of the sibling is not read', async () => {
    const secret = path.join(parent, 'elsewhere');
    fs.mkdirSync(path.join(secret, 'state'), { recursive: true });
    fs.mkdirSync(path.join(secret, 'agents'));
    fs.writeFileSync(path.join(secret, 'state', 'tl.md'), 'Last event covered: hidden words.\n');
    fs.writeFileSync(path.join(secret, 'agents', 'w.md'), '---\nautoCompactWindow: 5000\n---\n');
    fs.symlinkSync(secret, path.join(parent, 'linked'), 'junction');
    const f = sibling('sample-tool');
    fs.symlinkSync(secret, path.join(f, 'board'), 'junction');
    fs.mkdirSync(path.join(f, '.claude'));
    fs.symlinkSync(path.join(secret, 'agents'), path.join(f, '.claude', 'agents'), 'junction');
    const file = writeSession(dir, f, 'aaaaaaaa-1', [
      commandLine(f, '/a-tl', 50),
      say(1, 5, [{ type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'Build', prompt: 'p', subagent_type: 'w' } }]),
    ], 1);
    const subs = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
    fs.mkdirSync(subs, { recursive: true });
    const agent = path.join(subs, 'agent-x.jsonl');
    fs.writeFileSync(agent, say(1) + '\n');
    fs.writeFileSync(path.join(subs, 'agent-x.meta.json'), JSON.stringify({ toolUseId: 't1', agentType: 'w' }));
    fs.utimesSync(agent, new Date(NOW), new Date(NOW));
    board(['linked', '/a-tl'], ['sample-tool', '/a-tl']);
    const [linked, tool] = await read();
    assert.deepStrictEqual([linked.folder, linked.state], ['a link, not read', undefined]);
    assert.match(linked.status, /link/);
    assert.strictEqual(tool.state, undefined);
    assert.strictEqual(tool.transcript?.subAgents.length, 1);
    assert.strictEqual(tool.transcript?.subAgents[0].context?.cap, undefined);
  });

  test('a window closed on an unanswered call is not supervising: it says when it was last seen', async () => {
    const f = sibling('sample-tool');
    writeSession(dir, f, 'aaaaaaaa-1', [commandLine(f, '/a-tl', 400), say(180, 5, [{ type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'Review it', prompt: 'p' } }])], 180);
    board(['sample-tool', '/a-tl']);
    const [p] = await read();
    assert.deepStrictEqual([p.activity, p.activityNote, p.transcript?.subAgents], ['idle', 'last seen 3 h ago', []]);
  });

  test('nothing found says what was searched, and that another window is active there', async () => {
    const f = sibling('sample-tool');
    board(['sample-tool', '/a-tl']);
    assert.match((await read())[0].window.why, /^No window was found\. There is no session/);
    writeSession(dir, f, 'aaaaaaaa-1', [commandLine(f, '/other', 300)], 300);
    assert.match((await read())[0].window.why, /^No window was found: \/a-tl was not found in the part that was read, the first 256 KB of 1 session /);
    writeSession(dir, f, 'bbbbbbbb-2', [commandLine(f, '/other', 5)], 5);
    assert.match((await read())[0].status, /^A window is active in this folder: \/a-tl was not found in the part that was read/);
  });

  test('a quiet window with a later one beside it is not passed off as the live one', async () => {
    const f = sibling('sample-tool');
    board(['sample-tool', '/a-tl']);
    writeSession(dir, f, 'aaaaaaaa-1', [commandLine(f, '/a-tl', 400), say(180)], 180);
    // A session written before the window chosen raises no doubt: only a later one does.
    writeSession(dir, f, 'dddddddd-4', [commandLine(f, '/clear', 500)], 450);
    const alone = (await read())[0];
    assert.deepStrictEqual([alone.status, alone.doubt, alone.window.why.includes('not known whose')], ['Reviewing.', undefined, false]);
    assert.match(alone.window.why, /in which \/a-tl was found, the one where it is latest\.$/);
    // Another folder's session that shares the slug is not this folder's.
    writeSession(dir, f, 'cccccccc-3', [commandLine(f.replace(/sample-tool$/, 'sample_tool'), '/other', 5)], 5);
    assert.strictEqual((await read())[0].status, 'Reviewing.');
    writeSession(dir, f, 'bbbbbbbb-2', [commandLine(f, '/clear', 100)], 100);
    const [written] = await read();
    assert.strictEqual(written.status, 'Another window of this folder was written after this one, and it is not known whose.');
    assert.ok(written.window.why.endsWith(written.status));
    assert.strictEqual(written.statusSrc, undefined);
    writeSession(dir, f, 'bbbbbbbb-2', [commandLine(f, '/clear', 100)], 2);
    const [active] = await read();
    assert.strictEqual(active.status, 'Another window is active in this folder, and it is not known whose.');
    assert.ok(active.window.why.endsWith(active.status));
    // A window written a moment ago is not doubted for another written after it.
    writeSession(dir, f, 'aaaaaaaa-1', [commandLine(f, '/a-tl', 400), say(10)], 10);
    assert.strictEqual((await read())[0].status, 'Reviewing.');
  });

  test('a window that waits on a working sub-agent keeps its line, with the other window beside it', async () => {
    const f = sibling('sample-tool');
    board(['sample-tool', '/a-tl']);
    const file = writeSession(dir, f, 'aaaaaaaa-1', [
      commandLine(f, '/a-tl', 400),
      say(180, 5, [{ type: 'text', text: 'Waiting on the build.' }, { type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'Build', prompt: 'p' } }]),
    ], 180);
    const subs = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
    fs.mkdirSync(subs, { recursive: true });
    fs.writeFileSync(path.join(subs, 'agent-x.jsonl'), say(1) + '\n');
    fs.writeFileSync(path.join(subs, 'agent-x.meta.json'), JSON.stringify({ toolUseId: 't1' }));
    fs.utimesSync(path.join(subs, 'agent-x.jsonl'), new Date(NOW - 60_000), new Date(NOW - 60_000));
    writeSession(dir, f, 'bbbbbbbb-2', [commandLine(f, '/clear', 100)], 2);
    const [p] = await read();
    assert.deepStrictEqual(
      [p.activity, p.status, p.doubt],
      ['supervising', 'Waiting on the build.', 'Another window is active in this folder, and it is not known whose.'],
    );
  });

  test('two windows started with the same command are said to be', async () => {
    const f = sibling('sample-tool');
    board(['sample-tool', '/a-tl']);
    writeSession(dir, f, 'aaaaaaaa-1', [commandLine(f, '/a-tl', 400), say(180)], 180);
    writeSession(dir, f, 'bbbbbbbb-2', [commandLine(f, '/a-tl', 500), say(2)], 2);
    const [p] = await read();
    assert.deepStrictEqual([p.window.sessionId, p.status], ['aaaaaaaa-1', 'Another window of this folder, started with the same command, is active, and which of the two is the Team Lead\'s is not known.']);
    writeSession(dir, f, 'bbbbbbbb-2', [commandLine(f, '/a-tl', 500), say(100)], 100);
    assert.match((await read())[0].status, /started with the same command, was written after this one/);
  });

  test('a repeated folder and command is one Team Lead, found or not, and says "window" only when one was', async () => {
    sibling('sample-tool');
    board(['sample-tool', '/a-tl'], ['sample-tool', '/a-tl']);
    const [first, again] = await read();
    assert.deepStrictEqual([first.window.found, again.window.found, again.sameAs], [false, false, 'n']);
    assert.strictEqual(again.status, 'The same Team Lead as the row "n": the same folder and command.');
    assert.deepStrictEqual(teamRows([first, again]), [first]);
    // With nothing read outside the project the two are still one.
    const unread = await readSubProjects({ root, claudeDir: dir, now: NOW, trusted: false, readTranscripts: true });
    assert.deepStrictEqual(teamRows(unread).length, 1);
  });

  test('two commands found in one session are one window: the row whose command was typed later has it', async () => {
    const f = sibling('sample-tool');
    for (const [earlier, later] of [['/a-tl', '/b-tl'], ['/b-tl', '/a-tl']]) {
      writeSession(dir, f, 'aaaaaaaa-1', [commandLine(f, earlier, 50), commandLine(f, later, 45), say(40)]);
      for (const table of [['/a-tl', '/b-tl'], ['/b-tl', '/a-tl']]) {
        windowCache.reset();
        board(...table.map((command): [string, string] => ['sample-tool', command]));
        const rows = await read();
        const said = `typed ${earlier} then ${later}, table ${table.join(' ')}`;
        assert.deepStrictEqual(rows.map((p) => p.command), table, said);
        assert.deepStrictEqual(teamRows(rows).map((p) => [p.command, p.window.found]), [[later, true]], said);
        const other = rows.find((p) => p.command === earlier);
        assert.deepStrictEqual([other?.window.found, other?.sameAs, other?.transcript, other?.context], [false, 'n', undefined, undefined], said);
        assert.strictEqual(other?.status, 'The same window as the row "n": both commands were found in one session, and that row\'s was typed later.', said);
      }
    }
  });

  test('a folder named like a root keeps its state file\'s name, and each row its own file', async () => {
    for (const name of ['data', 'workspace', 'c']) {
      const f = sibling(name);
      fs.mkdirSync(path.join(f, 'board', 'state'), { recursive: true });
      fs.writeFileSync(path.join(f, 'board', 'state', 'tl.md'), 'Last event covered: built.\n');
    }
    board(['data', '/a-tl'], ['workspace', '/a-tl'], ['c', '/a-tl']);
    const got = await read();
    assert.deepStrictEqual(got.map((p) => [p.state?.file, p.statusSrc?.file]), ['data', 'workspace', 'c'].map((n) => [`../${n}/board/state/tl.md`, `../${n}/board/state/tl.md`]));
  });

  test('a state file reached through a link, even within its own folder, is not read', async () => {
    const f = sibling('sample-tool');
    fs.mkdirSync(path.join(f, 'other'));
    fs.writeFileSync(path.join(f, 'other', 'tl.md'), 'Last event covered: another file.\n');
    fs.mkdirSync(path.join(f, 'board'));
    fs.symlinkSync(path.join(f, 'other'), path.join(f, 'board', 'state'), 'junction');
    board(['sample-tool', '/a-tl']);
    assert.strictEqual((await read())[0].state, undefined);
  });

  test('the project\'s own folder is known by its real path, not only its name', async () => {
    fs.symlinkSync(root, path.join(parent, 'sample-alias'), 'junction');
    board(['sample-hub', '/a-tl']);
    const [p] = await readSubProjects({ root: path.join(parent, 'sample-alias'), claudeDir: dir, now: NOW, trusted: true, readTranscripts: true });
    assert.strictEqual(p.folder, 'the project\'s own folder');
  });

  test('the window\'s messages are not kept, only its latest line', async () => {
    const f = sibling('sample-tool');
    writeSession(dir, f, 'aaaaaaaa-1', [commandLine(f, '/a-tl', 50), say(30, 5, [{ type: 'text', text: 'First line.\n\nA second paragraph nobody keeps.' }])]);
    board(['sample-tool', '/a-tl']);
    const [p] = await read();
    assert.deepStrictEqual([p.transcript?.found, p.transcript?.messages, p.status], [true, [], 'First line.']);
    assert.doesNotMatch(JSON.stringify(p), /nobody keeps/);
  });

  test('one window, one row: the project\'s own folder is refused, and a repeated row says so', async () => {
    const f = sibling('sample-tool');
    writeSession(dir, f, 'aaaaaaaa-1', [commandLine(f, '/a-tl', 50), say(40)]);
    writeSession(dir, root, 'bbbbbbbb-2', [commandLine(root, '/a-tl', 50), say(40)]);
    board(['sample-hub', '/a-tl'], ['sample-tool', '/a-tl'], ['sample-tool', '/a-tl'], ['sample-tool', '/b-tl']);
    const [own, first, again, other] = await read();
    assert.deepStrictEqual([own.folder, own.window.found, own.transcript], ['the project\'s own folder', false, undefined]);
    assert.match(own.status, /own folder/);
    assert.strictEqual(first.window.found, true);
    assert.deepStrictEqual([again.window.found, again.context, again.transcript], [false, undefined, undefined]);
    assert.strictEqual(again.status, 'The same window as the row "n": the same folder and command.');
    assert.doesNotMatch(other.status, /same window/);
  });

  test('a row that cannot be read does not take the others with it', async () => {
    for (const name of ['sample-bad', 'sample-tool']) {
      const f = sibling(name);
      fs.mkdirSync(path.join(f, 'board', 'state'), { recursive: true });
      fs.writeFileSync(path.join(f, 'board', 'state', 'tl.md'), 'Last event covered: built.\n');
    }
    board(['sample-bad', '/a-tl'], ['sample-tool', '/a-tl']);
    const outside: string[] = [];
    outside.push = (file: string) => {
      if (file.includes('sample-bad')) {
        throw new Error(`cannot open '${file}'`);
      }
      return Array.prototype.push.call(outside, file);
    };
    const warnings: string[] = [];
    const [bad, tool] = await read(NOW, { outside, warnings });
    assert.deepStrictEqual([bad.folder, bad.status], ['not read', 'This row could not be read.']);
    assert.strictEqual(tool.status, 'built.');
    assert.deepStrictEqual(warnings, ['The sub-project "n" could not be read: cannot open \'tl.md\'']);
  });

  test('the context follows the file as it grows', async () => {
    const f = sibling('sample-tool');
    const file = writeSession(dir, f, 'aaaaaaaa-1', [commandLine(f, '/a-tl', 50), say(40, 100)]);
    board(['sample-tool', '/a-tl']);
    assert.strictEqual((await read())[0].context?.tokens, 100);
    fs.appendFileSync(file, say(1, 200) + '\n');
    assert.strictEqual((await read())[0].context?.tokens, 200);
  });
});

suite('sub-projects: the snapshot', () => {
  let org: ReturnType<typeof makeOrg>;
  let machine: string;
  suiteSetup(() => {
    windowCache.reset();
    machine = makeMachine();
    org = makeOrg(machine);
  });
  suiteTeardown(() => cleanup(org.parent, machine));

  const build = (over: { trusted?: boolean; readTranscripts?: boolean; outside?: string[] } = {}) =>
    buildSnapshot({ root: org.root, machine: { claudeDir: machine, gaugeDir: path.join(machine, 'roleopt-state') }, trusted: true, readTranscripts: true, activityHours: 24, backlogTop: 4, now: NOW, ...over });

  test('each row: the folder, the window marked inferred, its activity, sub-agents, context, line and state', async () => {
    const outside: string[] = [];
    const s = await build({ outside });
    assert.deepStrictEqual(s.warnings, []);
    assert.strictEqual(s.roles.length, 3, 'not mixed into the roles');
    const [tool, docs, gone] = s.subprojects ?? [];
    assert.deepStrictEqual(
      [tool.name, tool.folder, tool.window.found, tool.window.inferred, tool.window.sessionId, tool.activity],
      ['The tool', 'found', true, true, SUB_SID, 'supervising'],
    );
    assert.deepStrictEqual(tool.transcript?.subAgents.map((a) => [a.title, a.kind]), [['Build the parser', 'worker']]);
    assert.deepStrictEqual(tool.transcript?.endedToday?.map((a) => a.title), ['Review the parser']);
    assert.strictEqual(tool.context?.tokens, 1234);
    assert.strictEqual(tool.status, 'The parser is being built in notes.md.');
    assert.deepStrictEqual(tool.transcript?.messages, []);
    assert.strictEqual(tool.state?.file, '../sample-tool/board/state/tl.md');
    assert.deepStrictEqual([docs.folder, docs.window.found, docs.activity], ['found', false, undefined]);
    assert.match(docs.status, /No window was found/);
    assert.deepStrictEqual([gone.folder, gone.status.includes('no folder')], ['not on this machine', true]);
    assert.ok(outside.some((f) => f.endsWith(`${SUB_SID}.jsonl`)), 'the window is watched');
  });

  test('an untrusted folder, or transcripts off, reads nothing outside the project', async () => {
    for (const over of [{ trusted: false }, { readTranscripts: false }]) {
      windowCache.reset();
      const outside: string[] = [];
      const s = await build({ ...over, outside });
      assert.deepStrictEqual(s.subprojects?.map((p) => [p.folder, p.window.found, p.state, p.transcript]), Array(3).fill(['not read', false, undefined, undefined]));
      assert.strictEqual(windowCache.headReads, 0);
      assert.ok(!outside.some((f) => f.startsWith(org.parent) || f.includes(SUB_SID)));
    }
  });
});
