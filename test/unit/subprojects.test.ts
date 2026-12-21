import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { buildSnapshot } from '../../src/data/snapshot';
import { COMMAND_HEAD_BYTES, commandsIn, contextIn, findWindow, folderSlug, parseSubProjects, plainRepository, slugMatches, windowCache, withoutPaths } from '../../src/data/subprojects';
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
      { name: 'The tool', repository: 'sample-tool', command: '/tool-tl', badRepository: undefined, src: { file: 'board/BOARD.md', line: 9 } },
      { name: 'A bad one', repository: undefined, command: '/bad-tl', badRepository: true, src: { file: 'board/BOARD.md', line: 10 } },
      { name: 'sample-docs', repository: 'sample-docs', command: undefined, badRepository: undefined, src: { file: 'board/BOARD.md', line: 11 } },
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

  const find = () => findWindow(dir, folder, '/tool-tl');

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

  test('the head is read once when it is whole, again while the file is short, and only its head is searched', async () => {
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
    // Past the head, a command no longer says how the session started.
    writeSession(dir, folder, 'bbbbbbbb-2', ['x'.repeat(COMMAND_HEAD_BYTES), commandLine(folder, '/tool-tl', 1)]);
    assert.strictEqual((await find())?.sessionId, 'aaaaaaaa-1');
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
