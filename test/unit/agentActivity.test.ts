// A sub-agent's page, read from its transcript: a shell call classed and never kept, the outcome of a test run only
// where the record says it, the counts, the phase, and a long file read once and then only for what was added. All
// on made-up files shaped like Claude Code's.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { FULL_MAX_BYTES, MAX_FILES, MAX_STEPS, counters, readAgentActivity, resetAgentReads } from '../../src/data/agentActivity';
import { classifyCommand } from '../../src/data/commands';
import { phaseOf } from '../../src/data/phase';
import { parseSubTail } from '../../src/data/subagents';
import { transcriptActivity } from '../../src/data/subprojects';
import { activityLabel } from '../../src/views/viewModel';
import { readTranscriptView, resetEndScans } from '../../src/data/transcripts';
import { cleanup, tmp } from '../helpers';

import { lastSentence, safeLine, toolStep } from '../../src/data/subagents';
import { liveSubAgents, liveSubAgentsShown } from '../../src/actions/stepRules';
import { RoleView, Snapshot, SubAgent } from '../../src/data/types';
import { AgentContext, agentPage } from '../../src/views/agentPage';
import { subAgentCards } from '../../src/views/viewModel';
const NOW = Date.parse('2026-12-15T10:00:00Z');
const line = (o: unknown) => JSON.stringify(o) + '\n';
const at = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();
let n = 0;
/** A call and, unless `result` is null, its result. */
function call(name: string, input: object, result: { error?: boolean; text?: string } | null = {}, minAgo = 5): string {
  const id = `t${++n}`;
  return (
    line({ type: 'assistant', timestamp: at(minAgo), message: { model: 'model-x', stop_reason: 'tool_use', content: [{ type: 'tool_use', id, name, input }], usage: { input_tokens: 10, cache_read_input_tokens: 1000 } } }) +
    (result ? line({ type: 'user', timestamp: at(minAgo), message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: result.error, content: result.text ?? 'OUTPUT-WORDS' }] } }) : '')
  );
}
const bash = (command: string, result?: { error?: boolean; text?: string } | null, extra: object = {}) => call('Bash', { command, ...extra }, result);
const exit1 = { error: true, text: 'Exit code 1\nOUTPUT-WORDS' };

async function read(dir: string, text: string) {
  const file = path.join(dir, `agent-${++n}.jsonl`);
  fs.writeFileSync(file, text);
  return (await readAgentActivity(file))!;
}

suite('shell commands by their class', () => {
  const kinds = (list: string[], powershell = false) => list.map((c) => [c, classifyCommand(c, powershell).kind]);
  const all = (list: string[], kind: string) => list.map((c) => [c, kind]);

  test('test runs: chained, wrapped, Windows and POSIX forms, Python, Node and the common runners', () => {
    const posix = [
      'npm test', 'cd x && npm test', 'npm run test:unit', 'npm run -s test', 'pnpm test', 'yarn test --ci', 'bun test', 'npx mocha out/test', 'npx --yes jest', 'timeout 600 npm test',
      'CI=1 npm test', 'time pytest -q', 'python -m pytest tests', 'python3 -I -m unittest', 'py -3 -m pytest', 'uv run pytest', 'poetry run pytest -x', '.venv/bin/pytest', 'python tests/test_export.py',
      'python manage.py test', 'node --test', 'node out/test/integration/runTests.js', 'node node_modules/mocha/bin/mocha.js x', './run_tests.sh', 'bash scripts/run-tests.sh', './tool.sh test',
      'go test ./...', 'cargo test', 'dotnet test', 'mvn -q test', './gradlew test', 'make test', 'bash -c "cd x && npm test"', '(cd sub && npm test)', 'echo go; npm test 2>&1 | tail -20',
    ];
    assert.deepStrictEqual(kinds(posix), all(posix, 'test'));
    const windows = [
      'cd C:\\work\\demo; npm test', '& "C:\\Python312\\python.exe" -m pytest', '.\\.venv\\Scripts\\pytest.exe', '$env:CI="1"; npx vitest run', 'npm.cmd run test', 'powershell -NoProfile -Command "npm test"', 'Set-Location x; .\\run_tests.ps1',
    ];
    assert.deepStrictEqual(kinds(windows, true), all(windows, 'test'));
  });

  test('commits, builds and searches; words inside quotes, heredocs and comments are not commands', () => {
    for (const c of ['git commit -m "x"', 'git add a && git commit -m "npm test"', 'git -C ../x -c user.name=a commit --amend', 'git commit -m "$(cat <<\'EOF\'\nnpm test\nEOF\n)"']) {
      const got = classifyCommand(c);
      assert.deepStrictEqual([got.kind, !!got.commit, !!got.test], ['commit', true, false], c);
    }
    for (const [list, kind] of [
      [['npm run build', 'npm run compile-tests', 'npm run typecheck', 'npx tsc -p . --noEmit', 'node esbuild.mjs', 'cargo build', 'go vet ./...', 'make', 'docker build .', 'eslint src'], 'build'],
      [['grep -rn "npm test" src', 'cd x && cat package.json | head -20', 'git log --grep commit', 'git status', 'ls -la', 'sed -n 1,20p a.ts', 'find . -name "*.test.ts"'], 'search'],
      [['echo "npm test"', 'git commit --dry-run', 'pytest --version', 'cat > notes.md <<EOF\nnpm test\ngit commit\nEOF', '# npm test\ncurl x', 'sed -i s/a/b/ test.js', 'mkdir tests', 'python -c "import pytest"', ''], 'other'],
    ] as const) {
      assert.deepStrictEqual(kinds([...list]), all([...list], kind));
    }
    assert.strictEqual(classifyCommand("git commit -m @'\nnpm test\n'@", true).test, undefined);
  });

  test('an error mark is the outcome only where nothing else could have set it', () => {
    const sure = (c: string) => {
      const { reads, ...rest } = classifyCommand(c).test!;
      return rest;
    };
    assert.deepStrictEqual(sure('cd x && pytest'), { ok: true, bad: true, cd: true }, 'unless the result says the cd failed');
    assert.deepStrictEqual(sure('cd x; pytest'), { ok: true, bad: true, cd: true }, 'it would have run in the wrong folder');
    for (const c of ['pytest', 'export A=1 && npx mocha', 'git status; go test ./...']) {
      assert.deepStrictEqual(sure(c), { ok: true, bad: true }, c);
    }
    assert.deepStrictEqual(sure('pytest && git commit -m x'), { ok: true, bad: false }, 'the commit may be what failed');
    assert.deepStrictEqual(sure('npm run build && pytest'), { ok: true, bad: false }, 'the build may be what failed');
    for (const c of ['pytest | tail -5', 'pytest; echo done', 'pytest || true', 'pytest &', 'ls || pytest', 'pytest\necho $?']) {
      assert.deepStrictEqual(sure(c), { ok: false, bad: false }, c);
    }
    const reads = (c: string) => classifyCommand(c).test?.reads;
    assert.deepStrictEqual(['pytest', 'pytest 2>&1 | tail -5', 'pytest | grep x', 'pytest |& head', 'pytest; cat x', 'pytest; pytest', 'pytest &'].map(reads), ['whole', 'whole', 'filtered', 'filtered', undefined, undefined, undefined]);
  });
});

suite('a sub-agent\'s page', () => {
  let dir: string;
  setup(() => {
    dir = tmp('agentpage');
    resetAgentReads();
    resetEndScans();
  });
  teardown(() => cleanup(dir));

  test('counts, files newest first, test runs and commits with only the outcome the record says', async () => {
    const edit = (f: string, result?: { error?: boolean }) => call('Edit', { file_path: f, old_string: 'OLD-WORDS', new_string: 'NEW-WORDS' }, result);
    const a = await read(
      dir,
      line({ type: 'user', timestamp: at(30), message: { content: 'Brief demo-20261215-1. PROMPT-ONLY-WORDS' } }) +
        call('Read', { file_path: '/home/someone/demo/a.ts' }) +
        call('Read', { file_path: '/home/someone/demo/b.ts' }) +
        edit('/home/someone/demo/src/engine.ts') +
        edit('C:\\Users\\someone\\demo\\src\\words.ts') +
        edit('/home/someone/demo/src/engine.ts') +
        edit('/home/someone/demo/src/refused.ts', { error: true }) +
        bash('cd /home/someone/demo && npm test --token SECRET-VALUE', exit1, { description: 'Run the unit tests' }) +
        bash('npx mocha', { error: false, text: '  3 passing (1s)' }) +
        bash('git commit -m "COMMIT-WORDS"', { error: false }) +
        bash('git commit -m x | cat', { error: false }) +
        bash('git commit -m x', { error: true, text: 'PreToolUse:Bash hook error: HOOK-WORDS' }) +
        bash('npm test', { error: true, text: 'PreToolUse:Bash hook error: HOOK-WORDS' }) +
        bash('pytest', exit1),
    );
    assert.strictEqual(a.steps, 13);
    assert.strictEqual(a.errors, 5);
    assert.deepStrictEqual(a.files, [{ name: 'engine.ts', times: 2 }, { name: 'words.ts', times: 1 }]);
    assert.strictEqual(a.filesTotal, 2);
    assert.strictEqual(a.tests.runs, 3, 'the one a hook turned away did not run');
    assert.strictEqual(a.tests.last?.outcome, 'failed');
    assert.deepStrictEqual(a.commits, { made: 1, unsure: 1 });
    assert.deepStrictEqual(a.recent.map((s) => [s.text, s.outcome, s.note]), [
      ['read 2 files', undefined, undefined],
      ['changed 2 files', undefined, undefined],
      ['changed refused.ts', 'failed', undefined],
      ['ran the tests 2 times', 'passed', undefined],
      ['committed', undefined, undefined],
      ['ran a commit', 'unknown', undefined],
      ['tried a commit', 'refused', undefined],
      ['tried to run the tests', 'refused', undefined],
      ['ran the tests', 'failed', undefined],
    ]);
    assert.deepStrictEqual([a.brief, a.firstAt, a.partial, a.tokens, a.model], ['demo-20261215-1', Date.parse(at(30)), false, 1010, 'model-x']);
    const said = JSON.stringify(a);
    for (const bad of ['PROMPT-ONLY', 'OUTPUT-WORDS', 'OLD-WORDS', 'NEW-WORDS', 'COMMIT-WORDS', 'HOOK-WORDS', 'SECRET', '--token', 'someone', 'npm', 'git ']) {
      assert.ok(!said.includes(bad), `${bad} in ${said}`);
    }
  });

  test('not on record: a pipe, the background, a time-out; no result yet while it runs', async () => {
    const last = async (text: string) => (await read(dir, text)).tests.last?.outcome;
    assert.strictEqual(await last(bash('npm test | tail -3', { error: false })), 'unknown');
    assert.strictEqual(await last(bash('npm test', { error: false }, { run_in_background: true })), 'unknown');
    assert.strictEqual(await last(bash('npm test', { error: false, text: 'Command running in background with ID: b1' })), 'unknown');
    assert.strictEqual(await last(bash('npm test', { error: true, text: 'Exit code 143\nCommand timed out' })), 'unknown');
    assert.strictEqual(await last(bash('npm test', { error: true, text: 'something else' })), 'unknown');
    assert.strictEqual(await last(bash('npm test', null)), 'running');
    const said = async (text: string) => (await read(dir, text)).latest;
    assert.strictEqual((await said(bash('npm test', null)))?.doing, 'running the tests');
    assert.strictEqual((await said(bash('git commit -m x', null)))?.doing, 'committing');
    assert.strictEqual((await said(bash('git commit -m x', exit1)))?.text, 'tried to commit');
    assert.strictEqual((await said(bash('git commit -m x')))?.text, 'committed');
  });

  test('a failed run after a cd reads failed, unless the shell says the cd did not happen', async () => {
    const last = async (tool: string, command: string, output: string) => (await read(dir, call(tool, { command }, { error: true, text: 'Exit code 1\n' + output }))).tests.last?.outcome;
    for (const [tool, command] of [['Bash', 'cd /x/demo && npm test'], ['Bash', 'pushd /x/demo && npm test'], ['Bash', 'bash -c "cd x && npm test"'], ['PowerShell', 'Set-Location C:\\x; npm test'], ['PowerShell', 'cd x && npm test']]) {
      assert.strictEqual(await last(tool, command, '2 failing\nError: ENOENT: no such file or directory, open a.json'), 'failed', command);
    }
    for (const [tool, command, output] of [
      ['Bash', 'cd nope && npm test', '/usr/bin/bash: line 1: cd: nope: No such file or directory'],
      ['Bash', 'cd a.txt && npm test', 'bash: cd: a.txt: Not a directory'],
      ['Bash', 'pushd nope && npm test', 'bash: line 1: pushd: nope: No such file or directory'],
      ['Bash', 'cd nope; npm test', 'cd: no such file or directory: nope\n2 failing'],
      ['PowerShell', 'Set-Location nope; npm test', "Set-Location : Cannot find path 'C:\\x\\nope' because it does not exist.\n2 failing"],
      ['PowerShell', 'cd nope; npm test', "cd : Cannot find \npath 'C:\\x\\nope' because it does not exist."],
      ['Bash', 'cd nope && npm test', 'The system cannot find the path specified.'],
    ]) {
      assert.strictEqual(await last(tool, command, output), 'unknown', output);
    }
    const a = await read(dir, call('Bash', { command: 'cd nope && git commit -m x' }, { error: true, text: 'Exit code 1\nbash: cd: nope: No such file or directory' }));
    assert.deepStrictEqual([a.commits, a.latest?.outcome], [{ made: 0, unsure: 1 }, 'unknown']);
    assert.ok(!JSON.stringify(a).includes('nope'));
  });

  test('the last steps are at most fifteen folded lines, and at most twelve files are named', async () => {
    let text = '';
    for (let i = 0; i < 20; i++) {
      text += call('Write', { file_path: `/x/f${i}.ts`, content: 'BODY' }) + bash('npm run build', { error: false }, { description: `Build part ${i}` });
    }
    const a = await read(dir, text);
    assert.strictEqual(a.recent.length, MAX_STEPS);
    assert.strictEqual(a.files.length, MAX_FILES);
    assert.strictEqual(a.files[0].name, 'f19.ts');
    assert.strictEqual(a.filesTotal, 20);
    assert.deepStrictEqual(a.latest, { at: Date.parse(at(5)), text: 'ran a build', note: 'Build part 19' });
  });

  test('a file is read once, then only for what was added; a half line waits; a replaced file starts again', async () => {
    const file = path.join(dir, 'agent-a.jsonl');
    const first = call('Read', { file_path: '/x/a.ts' });
    fs.writeFileSync(file, first);
    assert.strictEqual((await readAgentActivity(file))!.steps, 1);
    const bytes = counters.bytes;
    assert.strictEqual((await readAgentActivity(file))!.steps, 1);
    assert.strictEqual(counters.bytes, bytes, 'unchanged: not read again');
    const next = bash('npm test', null);
    fs.appendFileSync(file, next.slice(0, 30));
    assert.strictEqual((await readAgentActivity(file))!.steps, 1);
    fs.appendFileSync(file, next.slice(30));
    const [a, b] = await Promise.all([readAgentActivity(file), readAgentActivity(file)]);
    assert.deepStrictEqual([a!.steps, b!.steps, a!.tests.runs], [2, 2, 1]);
    assert.ok(counters.bytes - bytes < next.length + 100, 'only the new bytes');
    fs.writeFileSync(file, call('Read', { file_path: '/x/b.ts' }));
    assert.deepStrictEqual((await readAgentActivity(file))!.recent.map((s) => s.text), ['read b.ts']);
    assert.strictEqual(await readAgentActivity(path.join(dir, 'gone.jsonl')), undefined);
  });

  test('a file past the bound is read from its end only, and the counts say they are of a part', async () => {
    const file = path.join(dir, 'agent-big.jsonl');
    const filler = line({ type: 'user', message: { content: 'x'.repeat(100_000) } });
    fs.writeFileSync(file, call('Read', { file_path: '/x/early.ts' }) + filler.repeat(Math.ceil(FULL_MAX_BYTES / filler.length) + 1) + call('Read', { file_path: '/x/late.ts' }));
    const a = (await readAgentActivity(file))!;
    assert.strictEqual(a.partial, true);
    assert.deepStrictEqual(a.recent.map((s) => s.text), ['read late.ts']);
    assert.ok(counters.bytes <= FULL_MAX_BYTES, String(counters.bytes));
  });

  test('the phase: the latest work decides; a report ends its turn; a read between changes is still building', () => {
    assert.strictEqual(phaseOf([], false), undefined);
    assert.strictEqual(phaseOf(['command', 'other'], false), undefined);
    assert.strictEqual(phaseOf(['read', 'search'], false), 'reading');
    assert.strictEqual(phaseOf(['edit', 'read', 'command'], false), 'building');
    assert.strictEqual(phaseOf(['edit', 'test'], false), 'testing');
    assert.strictEqual(phaseOf(['test', 'read'], false), 'reading');
    assert.strictEqual(phaseOf(['test', 'edit'], false), 'building');
    assert.strictEqual(phaseOf(['test', 'commit'], false), 'committing');
    assert.strictEqual(phaseOf(['edit', 'report'], false), 'reporting');
    const done = line({ type: 'assistant', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] } });
    assert.strictEqual(parseSubTail(call('Edit', { file_path: '/x/a' }) + done).phase, 'reporting');
    assert.strictEqual(parseSubTail(done + call('Grep', {}, null)).phase, 'reading', 'woken again');
  });

  test('quiet is ten minutes with no write, and such a sub-agent stays listed', async () => {
    const tl = path.join(dir, 'tl.jsonl');
    const subs = path.join(dir, 'tl', 'subagents');
    fs.mkdirSync(subs, { recursive: true });
    const agents = [['now', 1], ['slow', 8], ['quiet', 14], ['gone', 7 * 60]] as const;
    fs.writeFileSync(tl, agents.map(([name]) => line({ type: 'assistant', timestamp: at(100), message: { content: [{ type: 'tool_use', id: `toolu_${name}`, name: 'Agent', input: { description: name, run_in_background: true } }] } })).join(''));
    for (const [name, minAgo] of agents) {
      const f = path.join(subs, `agent-${name}.jsonl`);
      fs.writeFileSync(f, line({ type: 'user', timestamp: at(100), message: { content: 'go' } }) + bash('npm test', null));
      fs.writeFileSync(path.join(subs, `agent-${name}.meta.json`), JSON.stringify({ toolUseId: `toolu_${name}`, requestShape: 'background' }));
      const t = new Date(NOW - minAgo * 60_000);
      fs.utimesSync(f, t, t);
    }
    const view = await readTranscriptView(tl, { now: NOW, activeMinutes: 5 });
    assert.deepStrictEqual(view.subAgents.map((a) => [a.title, a.phase]), [['now', 'testing'], ['slow', 'testing'], ['quiet', 'quiet']]);
    assert.strictEqual(view.recentSubAgentFiles, 1);
    // A quiet one is listed and counted nowhere as at work.
    assert.strictEqual(activityLabel({ activity: 'supervising', transcript: view }), 'supervising 2 other sub-agents');
    const still = { ...view, subAgents: view.subAgents.filter((a) => a.phase === 'quiet'), lastActivity: 0 };
    assert.strictEqual(transcriptActivity(still, NOW, 90), 'idle');
    const sibling = await readTranscriptView(tl, { now: NOW, activeMinutes: 5, outsideProject: true });
    assert.deepStrictEqual(sibling.subAgents.map((a) => a.title), ['now', 'slow', 'quiet'], 'a background one is listed until its end, there too');
    // A foreground call the window still waits on, quiet past the hour: said quiet, from its own file.
    fs.utimesSync(path.join(subs, 'agent-gone.jsonl'), new Date(NOW - 90 * 60_000), new Date(NOW - 90 * 60_000));
    fs.writeFileSync(path.join(subs, 'agent-gone.meta.json'), JSON.stringify({ toolUseId: 'toolu_gone' }));
    fs.writeFileSync(tl, line({ type: 'assistant', timestamp: at(100), message: { content: [{ type: 'tool_use', id: 'toolu_gone', name: 'Agent', input: { description: 'gone' } }] } }));
    const old = await readTranscriptView(tl, { now: NOW, activeMinutes: 5, dayStart: NOW - 60_000 });
    assert.deepStrictEqual(old.subAgents.filter((a) => a.title === 'gone').map((a) => a.phase), ['quiet']);
  });
});

suite('what the panel will not show, and will not claim', () => {
  test('a to-do item is checked like any other sentence', () => {
    const todo = (activeForm: string) => toolStep('TodoWrite', { todos: [{ status: 'in_progress', activeForm }] }).text;
    assert.strictEqual(todo('Run deploy --token SECRET-1 with KEY=SECRET-2'), 'its to-do list');
    assert.strictEqual(todo('Writing the tests'), 'Writing the tests');
  });

  test('a command, a key or an address is dropped whole; plain English stays', () => {
    for (const bad of [
      'Set S3_KEY=abc123', 'Use api_key=sk-live-123 for it', 'ssh root@10.0.0.5', 'cargo test', 'kubectl delete pod x', 'Then kubectl delete the pod', 'Open https://example.com/x?token=abc', 'psql postgres://u:p@h',
      'Mail someone@example.com about it', 'Log in as root@10.0.0.5', 'The password: hunter2 works', 'Run cargo test', 'sudo reboot', 'Ran ssh to the box',
    ]) {
      assert.strictEqual(safeLine(bad), '', bad);
    }
    for (const good of ['Go through the tests', 'Make the list shorter', 'Run the unit tests', 'Set up the fixtures', 'Check the export command', 'Find where the key is read', 'Commit the job runner', 'Test the password screen']) {
      assert.strictEqual(safeLine(good), good);
    }
    assert.strictEqual(safeLine('Read /home/someone/demo/notes.md'), 'Read notes.md', 'a full path is still cut to its name');
  });

  test('a block, a negation, set -e and a cd that may fail leave the outcome unsaid', () => {
    const ps = classifyCommand('npm test; if ($?) { git commit -m x }', true);
    assert.deepStrictEqual([!!ps.test, !!ps.commit, ps.commit, ps.kind], [true, true, { ok: false, bad: false, reads: 'whole' }, 'commit']);
    assert.deepStrictEqual(classifyCommand('if true; then npm test; fi').test, { ok: false, bad: false, reads: 'filtered' });
    assert.deepStrictEqual(classifyCommand('! npm test').test, { ok: false, bad: false, reads: 'whole' });
    for (const c of ['set -e; npm test; git commit -m x', 'set -euo pipefail\nnpm test\ngit commit -m x']) {
      assert.deepStrictEqual([classifyCommand(c).test, classifyCommand(c).commit], [{ ok: false, bad: false, reads: 'filtered' }, { ok: false, bad: false, reads: 'whole' }], c);
    }
    assert.deepStrictEqual(classifyCommand('cd nope && pytest').test, { ok: true, bad: true, cd: true, reads: 'whole' });
    assert.deepStrictEqual(classifyCommand('source env && pytest').test, { ok: true, bad: false, reads: 'whole' });
    assert.strictEqual(classifyCommand('pytest --co').kind, 'other');
    assert.strictEqual(phaseOf(['test', 'command'], false), 'testing');
    assert.strictEqual(phaseOf(['test', 'command', 'command', 'other'], false), undefined);
  });
});

suite('a sub-agent with no end on record', () => {
  let dir: string;
  setup(() => {
    dir = tmp('noend');
    resetEndScans();
    resetAgentReads();
  });
  teardown(() => cleanup(dir));

  /** A Team Lead's transcript with one background call, and that sub-agent's files, last written `minAgo`. */
  function world(minAgo: number): { tl: string; file: string } {
    const tl = path.join(dir, 'tl.jsonl');
    const file = path.join(dir, 'tl', 'subagents', 'agent-a.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(tl, line({ type: 'assistant', timestamp: at(minAgo + 5), message: { content: [{ type: 'tool_use', id: 'toolu_a', name: 'Agent', input: { description: 'A job', run_in_background: true } }] } }));
    fs.writeFileSync(file, line({ type: 'user', timestamp: at(minAgo + 5), message: { content: 'go' } }) + bash('npm test', null));
    fs.writeFileSync(file.replace('.jsonl', '.meta.json'), JSON.stringify({ toolUseId: 'toolu_a', requestShape: 'background' }));
    const t = new Date(NOW - minAgo * 60_000);
    fs.utimesSync(file, t, t);
    return { tl, file };
  }

  test('stays listed as quiet for six hours, not one', async () => {
    for (const [minAgo, listed] of [[64, 1], [5 * 60, 1], [7 * 60, 0]] as const) {
      resetEndScans();
      const view = await readTranscriptView(world(minAgo).tl, { now: NOW, activeMinutes: 5 });
      assert.deepStrictEqual(view.subAgents.map((a) => a.phase), Array(listed).fill('quiet'), String(minAgo));
    }
  });

  const snap = (sessionId: string, subAgents: Partial<SubAgent>[]) =>
    ({ roles: [{ seat: 'tl', label: 'Team Lead', sessionId, transcript: { found: true, messages: [], subAgents, recentSubAgentFiles: 0, compactions: 0 } }], board: [] }) as unknown as Snapshot;
  const row: Partial<SubAgent> = { id: 'toolu_a', kind: 'worker', title: 'A job', phase: 'testing', transcriptName: 'agent-a.jsonl', background: true };

  test('a finished one keeps how it ended once it leaves the list', async () => {
    const { file } = world(1);
    const ctx: AgentContext = { snapshot: snap('first', [row]), root: dir, trusted: true, readTranscripts: true, seen: new Map(), findTranscript: async () => file };
    await agentPage(ctx, 'tl', 'toolu_a');
    const ended = { ...snap('first', []) } as Snapshot;
    ended.roles[0].transcript!.endedToday = [{ id: 'toolu_a', kind: 'worker', title: 'A job', how: 'failed', at: NOW, src: { file: 't' } }];
    assert.strictEqual((await agentPage({ ...ctx, snapshot: ended }, 'tl', 'toolu_a')).ended?.how, 'failed');
    assert.deepStrictEqual((await agentPage({ ...ctx, snapshot: snap('first', []) }, 'tl', 'toolu_a')).ended, { how: 'failed', at: NOW });
    await agentPage(ctx, 'tl', 'toolu_a');
    assert.strictEqual((await agentPage({ ...ctx, snapshot: snap('first', []) }, 'tl', 'toolu_a')).ended?.how, 'unrecorded', 'woken since: the earlier end is not its end');
  });

  test('a page takes the phase from the row as it is now, and keeps its own session once the role has a new one', async () => {
    const { file } = world(1);
    const ctx: AgentContext = { snapshot: snap('first', [row]), root: dir, trusted: true, readTranscripts: true, seen: new Map(), findTranscript: async (s) => (s === 'first' ? file : undefined) };
    assert.strictEqual((await agentPage(ctx, 'tl', 'toolu_a')).agent?.phase, 'testing');
    const none = await agentPage({ ...ctx, snapshot: snap('first', [{ ...row, phase: undefined }]) }, 'tl', 'toolu_a');
    assert.strictEqual(none.agent?.phase, undefined, 'a stale phase does not stay');
    const after = await agentPage({ ...ctx, snapshot: snap('second', []) }, 'tl', 'toolu_a');
    assert.deepStrictEqual([after.ended?.how, after.agent?.transcript, after.activity?.steps], ['unrecorded', true, 1]);
  });

  test('the quiet ones come first before any cut, and a long list is not cut at twelve', () => {
    const subs = Array.from({ length: 14 }, (_, i) => ({ id: 'a' + i, kind: 'worker', title: 'Job ' + i, background: true, src: { file: 't' }, phase: i === 13 ? 'quiet' : 'building' }));
    const cards = subAgentCards({ transcript: { subAgents: subs } as unknown as RoleView['transcript'] });
    assert.deepStrictEqual([cards.subAgents.length, cards.subAgents[0].id, cards.subAgents[1].id, cards.subAgentsTotal, cards.subAgentsAtWork], [14, 'a13', 'a0', 14, 13]);
  });

  test('going quiet is not new work; the box that lists them says which are quiet', () => {
    const role = (phase: string) => ({ transcript: { subAgents: [{ kind: 'worker', title: 'A job', phase }] } }) as unknown as RoleView;
    assert.deepStrictEqual(liveSubAgents(role('quiet')), liveSubAgents(role('testing')));
    assert.deepStrictEqual(liveSubAgentsShown(role('quiet')), ['worker: A job (quiet)']);
  });
});

suite('the outcome from the result\'s own summary line', () => {
  let dir: string;
  setup(() => {
    dir = tmp('summary');
    resetAgentReads();
    resetEndScans();
  });
  teardown(() => cleanup(dir));

  const run = async (command: string, output: string, error = false, extra: object = {}) => (await read(dir, call('Bash', { command, ...extra }, { error, text: (error ? 'Exit code 1\n' : '') + output })));
  const tested = async (command: string, output: string, error = false, extra: object = {}) => (await run(command, output, error, extra)).tests.last;
  const said = async (output: string, error = false, command = 'pytest | tail -20') => {
    const t = await tested(command, output, error);
    return [t?.outcome, t?.passed, t?.failed];
  };

  test('pytest\'s, unittest\'s and mocha\'s summary; only the outcome and two numbers leave', async () => {
    for (const [output, want] of [
      ['===== 120 passed, 4 skipped in 3.20s =====', ['passed', 120, 0]],
      ['== 4 failed, 120 passed, 1 warning in 75.00s (0:01:15) ==', ['failed', 120, 4]],
      ['3 passed, 1 error in 0.50s', ['failed', 3, 1]],
      ['Ran 12 tests in 0.100s\n\nOK (skipped=2)', ['passed', 10, 0]],
      ['Ran 12 tests in 0.100s\n\nFAILED (failures=2, errors=1)', ['failed', 9, 3]],
      ['  51 passing (27s)\n  2 pending', ['passed', 51, 0]],
      ['  5 passing (1m)\n  2 failing\n\n  1) A NAME OF A TEST\n' + '      at x\n'.repeat(200), ['failed', 5, 2]],
    ] as const) {
      assert.deepStrictEqual(await said(output), [...want], output.slice(0, 60));
    }
    const a = await run('pytest', 'SECRET_NAME::test FAILED\n== 1 failed, 2 passed in 1.0s ==', true);
    assert.ok(!/SECRET|::|in 1\.0s/.test(JSON.stringify(a)), JSON.stringify(a));
    assert.deepStrictEqual(a.latest && [a.latest.outcome, a.latest.passed, a.latest.failed], ['failed', 2, 1]);
  });

  test('not a summary, not on record', async () => {
    for (const output of ['the run said 4 failed, 120 passed in 3.2s yesterday', 'we saw 2 failing', 'no tests ran in 0.01s', 'Tests: all good', 'x'.repeat(10), '== 2 passed in 1s ==\n== 1 failed in 1s ==', 'Tests  14 passed (14)', 'ok  \texample.com/x\t0.012s']) {
      assert.deepStrictEqual(await said(output), ['unknown', undefined, undefined], output.slice(0, 40));
    }
    assert.deepStrictEqual(await said('== 5 passed in 1s ==', true, 'pytest'), ['failed', undefined, undefined], 'an error exit is the run\'s, whatever it counted');
    assert.strictEqual((await tested('npm test && git push', '== 5 passed in 1s ==', true))?.outcome, 'unknown', 'the push may be what failed');
    for (const command of ['pytest > out.log; tail -3 out.log', 'pytest 2>&1 >>log', 'pytest &> all.txt']) {
      assert.strictEqual((await tested(command, '== 5 passed in 1s =='))?.outcome, 'unknown', command);
    }
    assert.strictEqual((await tested('pytest 2>/dev/null', '== 5 passed in 1s =='))?.outcome, 'passed');
    assert.strictEqual((await tested('pytest', '== 5 passed in 1s ==', false, { run_in_background: true }))?.outcome, 'unknown');
  });

  test('a commit is git\'s own line', async () => {
    const commit = async (command: string, output: string, error = false) => (await run(command, output, error)).commits;
    assert.deepStrictEqual(await commit('git commit -m x && git push', '[feature/x abc1234] BRANCH-MESSAGE\n 1 file changed', true), { made: 1, unsure: 0 });
    assert.deepStrictEqual(await commit('git commit -m x | tail -2', '[main (root-commit) 0a1b2c3] m\n 1 file changed'), { made: 1, unsure: 0 });
    assert.deepStrictEqual(await commit('git commit -m x | tail -2', 'it printed [main abc1234] in a sentence'), { made: 0, unsure: 1 });
    const a = await run('git commit -m x; echo done', '[detached HEAD abc1234] WORDS\ndone');
    assert.strictEqual(a.latest?.text, 'committed');
    assert.ok(!/abc1234|WORDS|detached/.test(JSON.stringify(a)));
  });

  test('a test script\'s exit code is not its tests\' outcome', async () => {
    for (const command of ['bash x_runtests.sh', './run_tests.sh', 'python tests/test_x.py', 'node out/test/runTests.js', './tool.sh test']) {
      assert.strictEqual((await tested(command, 'done'))?.outcome, 'unknown', command);
      assert.strictEqual((await tested(command, 'boom', true))?.outcome, 'failed', command);
    }
    assert.strictEqual((await tested('bash x_runtests.sh', '== 4 failed, 1 passed in 1s =='))?.outcome, 'failed');
  });

  test('a program held in a variable is read by its arguments', () => {
    for (const [c, ps] of [['"$PY" -m pytest -q', false], ['$PY -m unittest', false], ['${PY} -m pytest', false], ['"${PYTHON}" -I -m pytest', false], ['& $py -m pytest', true], ['& $env:PY -m pytest', true], ['cd x && "$PY" -m pytest', false]] as const) {
      assert.strictEqual(classifyCommand(c, ps).kind, 'test', c);
    }
    for (const [c, ps] of [['$PY --thing x', false], ['X=1', false], ['$env:CI="1"', true], ['if ($?) { echo hi }', true]] as const) {
      assert.strictEqual(classifyCommand(c, ps).kind, 'other', c);
    }
  });

  test('a test run inside a shell reached through wsl, ssh or docker is one', () => {
    for (const c of ['wsl -d Ubuntu -- bash -lc "cd /x && pytest -q"', 'timeout 600 wsl.exe bash -c "python3 -m pytest"', 'wsl -e python3 -m pytest', 'ssh host "cd x && pytest"', 'docker exec box sh -c "npm test"', 'docker compose run --rm web pytest']) {
      assert.strictEqual(classifyCommand(c).kind, 'test', c);
    }
    for (const c of ['ssh host ls', 'docker build .', 'docker run image', 'wsl --shutdown']) {
      assert.notStrictEqual(classifyCommand(c).kind, 'test', c);
    }
  });

  test('token shapes and addresses are dropped; plain English stays; a cut code span leaves a mark', () => {
    for (const bad of [
      'The key is sk-abcDEF123456789 now', 'Use ghp_abcdefghij0123456789 here', 'Found AKIAIOSFODNN7EXAMPLE in it', 'Got eyJhbGciOiJ9.eyJzdWIiOiIx.c2ln back', 'Sent Bearer abc123 along', 'DB_PASS: hunter2', 'The password is hunter2', 'Set FOO = bar there',
      'Log on as root@prod', 'Reach 10.1.2.3 first', 'systemctl restart it', 'Then aws s3 sync it',
    ]) {
      assert.strictEqual(safeLine(bad), '', bad);
    }
    for (const good of ['The password screen is done', 'Check the AWS bill', 'Version 1.2.3 is out', 'Ask the reviewer about the token count']) {
      assert.strictEqual(safeLine(good), good);
    }
    assert.strictEqual(lastSentence('Fixed the check in `parseThing()` for good.'), 'Fixed the check in \u2026 for good.');
  });
});

const LOG = 'a line of the log\n'.repeat(60);
const GREEN = '===== 5 passed in 1.00s =====';
const RED = '===== 1 failed, 4 passed in 1.00s =====';

type Case = [command: string, output: string, error?: boolean];

const HOSTILE: Record<string, Case> = {
  'two suites, the first green and the second red': ['pytest a; pytest b', `${GREEN}\n${RED}`, true],
  'two suites in one run, the second red': ['npm test', `${GREEN}\n${RED}`],
  'the red suite first': ['npm test', `${RED}\n${GREEN}`],
  'a red run more than 40 lines up': ['npm test', `${RED}\n${LOG}${GREEN}`],
  'two mocha runs, one of which cannot load': ['npx mocha a; npx mocha b', 'Error: Cannot find module a\n\n  5 passing (1s)'],
  'the same, the good one last': ['npx mocha a; npx mocha b', '  5 passing (1s)\nsomething went wrong'],
  'a green line, then npm error': ['npm test', `${GREEN}\nnpm error code ELIFECYCLE`],
  'an old green log before a run that cannot start': ['cat old.log; npx mocha nope', '  5 passing (1s)\nwarning: no such file'],
  'an old green log, then the run': ['tail -n 20 old.log && pytest', GREEN],
  'an old log printed through a shell': ['wsl cat old.log; pytest', GREEN],
  'a direct runner with no summary': ['pytest', 'done'],
  'cargo test that ran none': ['cargo test', 'running 0 tests\ntest result: ok. 0 passed; 0 failed'],
  'jest by exit alone': ['npx jest', 'Tests:       5 passed, 5 total'],
  'go test by exit alone': ['go test ./...', 'ok  \texample.com/x\t0.012s'],
  'a runner under a variable, no summary': ['"$VENV/bin/python" -m pytest', 'done'],
  'npm test through tail': ['npm test | tail -20', GREEN],
  'yarn test through head': ['yarn test | head -50', GREEN],
  'make test through tail': ['make test 2>&1 | tail -5', GREEN],
  'tox through tail': ['tox | tail -5', GREEN],
  'a script through tail': ['./run_tests.sh | tail -5', GREEN],
  'a shell, piped outside': ['bash -c "pytest" | tail -5', GREEN],
  'a shell, piped inside': ['bash -c "pytest | tail -5"', GREEN],
  'a log printed inside quotes': ['echo "$(cat old.log)"; pytest', GREEN],
  'a log printed after a cd inside quotes': ['echo "$(cd x && tail -3 old.log)"; pytest', GREEN],
  'a log read by the shell itself': ['echo "$(<old.log)"; pytest', GREEN],
  'a log in backticks': ['echo "`cat old.log`"; pytest', GREEN],
  'a probe passes, then the run is moved aside': ['python -m unittest', '.'.repeat(400) + '\nRan 1 test in 0.001s\n\nOK\nCommand did not complete within its 120s timeout and was moved to the background (ID: b1).'],
  'moved aside after much output': ['pytest', `${GREEN}\n${'.'.repeat(400)}\nCommand running in background with ID: b1`],
  'a script of two steps, its status echoed': ['npm test 2>&1; echo "exit: $?"', '  5 passing (1s)\nexit: 0'],
  'tox, then echo': ['tox; echo done', `${GREEN}\ndone`],
  'a script, its status echoed in PowerShell': ['npm test; echo "exit: $LASTEXITCODE"', '  5 passing (1s)\nexit: 0'],
  'an interrupted pytest': ['pytest | tail -5', `!!!!!!!!!!!! KeyboardInterrupt !!!!!!!!!!!!\n${GREEN}`],
  'an internal error': ['pytest | tail -5', `INTERNALERROR> boom\n${GREEN}`],
  'a printed status: exit': ['pytest; echo "exit: $?"', `${GREEN}\nexit: 1`],
  'a printed status: exit code': ['pytest; echo "exit code: $?"', `${GREEN}\nexit code: 2`],
  'a printed status: EXIT=': ['pytest; echo "EXIT=$?"', `${GREEN}\nEXIT=1`],
  'head before a pass': ['pytest | head -50', GREEN],
  'git show before the run': ['git show HEAD:out.txt; pytest', GREEN],
  'only the green lines kept': ['pytest | grep passed', GREEN],
  'grep passing': ['npx mocha | grep passing', '  5 passing (1s)'],
  'sed between': ['npx mocha | sed -n 1,3p', '  5 passing (1s)'],
  'sort between': ['pytest 2>&1 | sort', GREEN],
  'Select-String between': ['pytest | Select-String passed', GREEN],
  'a cut preview with a green line': ['pytest', `<persisted-output>\nPreview:\n${GREEN}\n...\n</persisted-output>`],
  'lines cut out of the middle': ['pytest', `... [120 lines truncated] ...\n${GREEN}`],
  'mocha --dry-run': ['npx mocha --dry-run', '  5 passing (1ms)'],
  'pytest --co': ['pytest --co -q', 'tests/test_a.py::test_one\n\n1 test collected in 0.01s'],
  'jest --listTests': ['npx jest --listTests', 'a.test.js'],
  'cargo test --no-run': ['cargo test --no-run', 'Finished test profile'],
  'a loop of three runs': ['for i in 1 2 3; do pytest; done', `${GREEN}`],
  'a PowerShell loop': ['1..3 | % { pytest }', GREEN],
  'a retry': ['pytest || pytest', GREEN],
  'FAILED with no Ran line': ['python -m unittest', 'FAILED (failures=2)'],
  'a FAILED line above a green summary': ['npm test', `FAILED tests/test_a.py::test_one - boom\n${GREEN}`],
  'a FAIL line': ['npm test', `FAIL src/a.test.js\n  5 passing (1s)`],
  'error at a line start': ['npm test', `error: script "lint" exited\n${GREEN}`],
  'cancelled above zero': ['npm test', `# cancelled 2\n  5 passing (1s)`],
  'errors above zero': ['npm test', `errors=3\n${GREEN}`],
  'a count of failures in another form': ['npm test', `Tests:       2 failed, 7 passed, 9 total\n  5 passing (1s)`],
  'an error mark on a green result': ['npm test', 'Exit code 1\n' + GREEN, true],
  'no tests ran': ['pytest', 'no tests ran in 0.01s'],
  'nothing passed': ['pytest', '== 3 skipped in 0.10s =='],
  'no test files': ['go test ./...', '?   example.com/x\t[no test files]'],
  'make with nothing to do': ['make test', "make: 'test' is up to date."],
  'up to date, direct runner': ['pytest', "target is up to date"],
  'a script with no summary': ['./run_tests.sh', 'done'],
  'npm test with no summary': ['npm test', 'done'],
  'make test with no summary': ['make test', 'done'],
  'tox with no summary': ['tox', 'done'],
  'a shell wrapper with no summary': ['bash -c "pytest"', 'done'],
  'Invoke-Pester with no summary': ['Invoke-Pester', 'done'],
  'written through tee': ['pytest | tee out.log | tail -3', GREEN],
  'in the background by &': ['pytest &', GREEN],
  'a job': ['Start-Job { pytest }', 'done'],
  'jest summary alone, piped': ['npx jest | tail -5', 'Tests:       5 passed, 5 total'],
};

const PLAIN: Record<string, [...Case, 'passed' | 'failed', number?, number?]> = {
  pytest: ['pytest -q', GREEN, false, 'passed', 5, 0],
  'pytest through tail': ['cd x && python -m pytest 2>&1 | tail -20', GREEN, false, 'passed', 5, 0],
  'pytest red through grep': ['pytest | grep -i failed', RED, false, 'failed', 4, 1],
  'pytest red by exit': ['pytest', 'Exit code 1\n' + RED, true, 'failed', 4, 1],
  'pytest after a heredoc': ['cat > x.py <<EOF\nx\nEOF\npytest', GREEN, false, 'passed', 5, 0],
  unittest: ['python -m unittest', 'Ran 12 tests in 0.100s\n\nOK (skipped=2)', false, 'passed', 10, 0],
  'unittest red': ['python -m unittest | tail -5', 'Ran 12 tests in 0.100s\n\nFAILED (failures=2, errors=1)', false, 'failed', 9, 3],
  mocha: ['npx mocha out', '  51 passing (27s)\n  2 pending', false, 'passed', 51, 0],
  'mocha by npm test': ['npm test', '  ✓ reports an error\n\n  51 passing (27s)', false, 'passed', 51, 0],
  'mocha red, long details': ['npm test | tail -300', '  5 passing (1m)\n  2 failing\n\n  1) a test\n' + '      at x\n'.repeat(200), false, 'failed', 5, 2],
  'a long log above one summary': ['pytest', LOG + GREEN, false, 'passed', 5, 0],
  'cargo test red by exit': ['cargo test', 'Exit code 101\ntest result: FAILED. 1 passed; 1 failed', true, 'failed'],
  'mocha through tail': ['npx mocha out | tail -5', '  5 passing (1s)', false, 'passed', 5, 0],
  'a message from a heredoc beside the run': ['pytest && git commit -m "$(cat <<EOF\nm\nEOF\n)"', GREEN, false, 'passed', 5, 0],
  'a script red by exit': ['./run_tests.sh', 'Exit code 1\nboom', true, 'failed'],
  'a green summary with a red exit': ['pytest', 'Exit code 1\n' + GREEN, true, 'failed'],
  'the run, then a commit': ['npm test && git commit -m x', GREEN, false, 'passed', 5, 0],
};

suite('the outcome of a test run: hostile results and plain ones', () => {
  let dir: string;
  suiteSetup(() => (dir = tmp('outcome')));
  suiteTeardown(() => cleanup(dir));

  const read = async (command: string, output: string, error = false) => {
    const id = `o${++n}`;
    const file = path.join(dir, `agent-${id}.jsonl`);
    fs.writeFileSync(
      file,
      line({ type: 'assistant', message: { content: [{ type: 'tool_use', id, name: command.includes('Select-String') || command.startsWith('1..') || command.startsWith('Start-Job') || command.includes('LASTEXITCODE') || command === 'Invoke-Pester' ? 'PowerShell' : 'Bash', input: { command } }] } }) +
        line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: error, content: output }] } }),
    );
    resetAgentReads();
    return (await readAgentActivity(file))!;
  };

  test('hostile results: each not on record, save those named', async () => {
    // 'none': a list-only or dry-run form is no test run at all.
    const other: Record<string, string> = {
      'mocha --dry-run': 'none',
      'pytest --co': 'none',
      'jest --listTests': 'none',
      'cargo test --no-run': 'none',
      'an error mark on a green result': 'failed',
    };
    const got: Record<string, string> = {};
    const want: Record<string, string> = {};
    for (const [name, [command, output, error]] of Object.entries(HOSTILE)) {
      got[name] = (await read(command, output, error)).tests.last?.outcome ?? 'none';
      want[name] = other[name] ?? 'unknown';
    }
    assert.deepStrictEqual(got, want);
  });

  test('plain results: the right outcome and numbers', async () => {
    const got: Record<string, unknown[]> = {};
    const want: Record<string, unknown[]> = {};
    for (const [name, [command, output, error, outcome, passed, failed]] of Object.entries(PLAIN)) {
      const t = (await read(command, output, error)).tests.last;
      got[name] = [t?.outcome, t?.passed, t?.failed];
      want[name] = [outcome, passed, failed];
    }
    assert.deepStrictEqual(got, want);
  });

  test('a commit is git\'s line only where the call holds one, else its exit where that is the commit\'s', async () => {
    const commits = async (command: string, output: string, error = false) => (await read(command, output, error)).commits.made;
    const made = '[main abc1234] m\n 1 file changed';
    assert.strictEqual(await commits('git commit -m x; echo done', made), 1);
    assert.strictEqual(await commits('git commit -m a; git commit -m b; echo done', made), 0);
    assert.strictEqual(await commits('git commit -m x && git push', 'ok'), 1);
    assert.strictEqual(await commits('git commit -m x; echo done', 'ok'), 0);
    assert.strictEqual(await commits('git commit -m x | tail -1', '[INFO 20261223] started'), 0);
    const aside = await read('pytest -q && git commit -qm x', `${'.'.repeat(400)}\nCommand was manually backgrounded by user with ID: b1`);
    assert.deepStrictEqual(aside.commits, { made: 0, unsure: 1 });
    for (const form of ['--short', '--porcelain', '--dry-run']) {
      assert.strictEqual(classifyCommand(`git commit ${form}`).commit, undefined, form);
    }
  });

  test('a path under a variable is the program named by its last part', () => {
    assert.strictEqual(classifyCommand('"$VENV/bin/python" -m pytest').kind, 'test');
    assert.strictEqual(classifyCommand('"$BIN/build"').kind, 'build');
    assert.strictEqual(classifyCommand('& $env:VENV\\Scripts\\pytest.exe', true).kind, 'test');
    assert.strictEqual(classifyCommand('"$BIN/set" x').kind, 'other');
  });
});
