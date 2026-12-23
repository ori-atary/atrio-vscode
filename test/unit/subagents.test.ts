// A sub-agent read from its own files: the latest step in safe words, the context it holds against the cap its
// definition declares, lane and brief inferred and marked so, and those ended today with how each ended. All on
// synthetic files shaped like Claude Code's.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { briefFromPrompt, laneFromTitle, noFullPaths, parseSubTail, readCap, safeLine, toolStep, usageTokens } from '../../src/data/subagents';
import { MAX_ENDED, TAIL_BYTES, readTranscriptView, resetEndScans, scanEnds, kindOf } from '../../src/data/transcripts';
import { SubAgentCard, withLanes } from '../../src/views/viewModel';
import { BoardCard } from '../../src/data/types';
import { cleanup, tmp } from '../helpers';

const line = (o: unknown) => JSON.stringify(o) + '\n';

suite('sub-agents', () => {
  test('a Bash step is its description, never its command; a file is its base name, never its path', () => {
    const bash = toolStep('Bash', { command: 'curl -H "Authorization: token-ABC" https://x.invalid && rm -rf /home/someone/work', description: 'Run the unit tests in D:\\work\\demo\\out' });
    assert.deepStrictEqual(bash, { tool: 'Bash', text: 'Run the unit tests in out' });
    assert.strictEqual(toolStep('Bash', { command: 'ls /home/someone' }).text, '', 'no description: nothing to say but the tool');
    assert.strictEqual(toolStep('Bash', { command: 'x', description: 'Push issue/demo-1 with --force' }).text, '', 'a description that reads as a command is not shown');
    for (const [tool, file] of [['Read', 'C:\\Users\\someone\\demo\\src\\a.ts'], ['Edit', '/home/someone/demo/src/a.ts'], ['Write', 'D:/demo/src/a.ts']]) {
      assert.deepStrictEqual(toolStep(tool, { file_path: file, content: 'SECRET body' }), { tool, text: 'a.ts' });
    }
    assert.deepStrictEqual(toolStep('Agent', { description: 'Check the export', prompt: 'PROMPT-ONLY' }), { tool: 'Agent', text: 'Check the export' });
    assert.deepStrictEqual(toolStep('Grep', { pattern: 'password=.*', path: '/home/someone' }), { tool: 'Grep', text: 'searching the files' });
    assert.deepStrictEqual(toolStep('WebFetch', { url: 'https://example.invalid/a/b?q=secret' }), { tool: 'WebFetch', text: 'a page on example.invalid' });
    assert.strictEqual(noFullPaths('see /tmp/x/y.md and C:\\a\\b.txt.'), 'see y.md and b.txt.');
    assert.strictEqual(noFullPaths('/Volumes/Work/a.md, /workspace/b.md, $HOME/c.md, ${HOME}/d.md, %USERPROFILE%\\e.md'), 'a.md, b.md, c.md, d.md, e.md');
  });

  test('the latest step is the last tool call or sentence, one line clipped at about 120 characters, with its time', () => {
    const at = (m: number) => new Date(Date.UTC(2026, 11, 15, 9, m)).toISOString();
    const long = 'The tests pass. ' + 'Now the reviewer reads the change in full and records what it found, '.repeat(4) + 'at /home/someone/demo/notes.md';
    const tail =
      line({ type: 'assistant', timestamp: at(1), message: { model: 'model-x', content: [{ type: 'tool_use', name: 'Bash', input: { command: 'make secret', description: 'Build it' } }], usage: { input_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 10 } } }) +
      line({ type: 'user', timestamp: at(2), message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'COMMAND OUTPUT /home/someone/secret' }] } }) +
      line({ type: 'assistant', timestamp: at(3), message: { model: 'model-y', content: [{ type: 'thinking', thinking: 'THINKING' }, { type: 'text', text: long }], usage: { input_tokens: 2, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300 } } }) +
      '{"cut line';
    const d = parseSubTail(tail);
    assert.strictEqual(d.model, 'model-y');
    assert.strictEqual(d.tokens, 2302);
    assert.strictEqual(d.tokensAt, Date.parse(at(3)));
    assert.ok(d.step && d.step.tool === undefined, JSON.stringify(d.step));
    assert.ok(d.step!.text.length <= 120, d.step!.text);
    assert.ok(d.step!.text.startsWith('Now the reviewer reads'), d.step!.text);
    assert.ok(!/someone|THINKING|COMMAND|secret/i.test(JSON.stringify(d)), JSON.stringify(d));
  });

  test('a step with nothing safe to say falls back to the last one that has, with its own time; else the tool alone', () => {
    const at = (m: number) => new Date(Date.UTC(2026, 11, 15, 9, m)).toISOString();
    const call = (m: number, name: string, input: object) => line({ type: 'assistant', timestamp: at(m), message: { content: [{ type: 'tool_use', name, input }] } });
    const said = (m: number, text: string) => line({ type: 'assistant', timestamp: at(m), message: { content: [{ type: 'text', text }] } });
    // An older call with a description, then one without: the older one, at its own time.
    assert.deepStrictEqual(parseSubTail(call(1, 'Bash', { command: 'npm test', description: 'Run the tests' }) + call(2, 'Bash', { command: 'git status' })).step, { tool: 'Bash', text: 'Run the tests', at: Date.parse(at(1)) });
    // Only calls with nothing to say: the last tool's name and time.
    assert.deepStrictEqual(parseSubTail(call(1, 'Bash', { command: 'a' }) + call(2, 'Bash', { command: 'b' })).step, { tool: 'Bash', text: '', at: Date.parse(at(2)) });
    // A sentence that carries a command is passed over for the safe one before it; code spans go whole.
    const s = parseSubTail(said(3, 'The lane is built and its tests pass. The branch is ready, so I pushed with git push origin issue/demo-20261215-1-export.')).step;
    assert.deepStrictEqual(s, { text: 'The lane is built and its tests pass.', at: Date.parse(at(3)) });
    assert.deepStrictEqual(parseSubTail(said(3, 'Pushed it with `git push origin issue/x --force` just now.')).step, { text: 'Pushed it with \u2026 just now.', at: Date.parse(at(3)) });
    for (const bad of ['Ran npm run build for it.', 'Now run --watch on it.', 'Committed on design/0.4.0-agents.', 'Set ATRIO_PY=python and went on.', 'git rebase main']) {
      assert.strictEqual(parseSubTail(call(1, 'Read', { file_path: '/home/someone/a.ts' }) + said(2, bad)).step?.text, 'a.ts', bad);
    }
  });

  test('an end notification that has left the tail is still found, and one added later; a replaced file starts again', async () => {
    const dir = tmp('endscan');
    try {
      resetEndScans();
      const file = path.join(dir, 'tl.jsonl');
      const subs = path.join(dir, 'tl', 'subagents');
      fs.mkdirSync(subs, { recursive: true });
      const now = Date.parse('2026-12-15T10:00:00Z');
      const note = (id: string, status: string, minAgo: number) =>
        line({ type: 'user', timestamp: new Date(now - minAgo * 60_000).toISOString(), message: { role: 'user', content: `<task-notification> <task-id>${id}</task-id> <tool-use-id>toolu_${id}</tool-use-id> <status>${status}</status> </task-notification>` } });
      const filler = line({ type: 'assistant', timestamp: new Date(now - 20 * 60_000).toISOString(), message: { content: [{ type: 'text', text: 'x'.repeat(4000) }] } });
      // The notification, then more than the tail of later lines.
      fs.writeFileSync(file, note('old', 'failed', 30) + filler.repeat(Math.ceil((TAIL_BYTES * 1.5) / filler.length)));
      for (const [id, minAgo] of [['old', 30], ['new', 10]] as const) {
        fs.writeFileSync(path.join(subs, `agent-${id}.jsonl`), line({ type: 'user', isSidechain: true, timestamp: new Date(now - 40 * 60_000).toISOString(), message: { role: 'user', content: 'go' } }));
        fs.writeFileSync(path.join(subs, `agent-${id}.meta.json`), JSON.stringify({ agentType: 'demo-worker', description: `Lane ${id} worker`, toolUseId: `toolu_${id}`, requestShape: 'background', finished: true }));
        const t = new Date(now - minAgo * 60_000);
        fs.utimesSync(path.join(subs, `agent-${id}.jsonl`), t, t);
      }
      const read = async () => (await readTranscriptView(file, { now, activeMinutes: 5, dayStart: now - 3600_000 })).endedToday?.map((a) => [a.title, a.how]);
      assert.deepStrictEqual(await read(), [['Lane new worker', 'finished'], ['Lane old worker', 'failed']], 'beyond the tail, found by the first scan');
      // A later notification, written after the tail has moved on: the next read scans only what was added.
      fs.appendFileSync(file, note('new', 'killed', 9) + filler.repeat(Math.ceil((TAIL_BYTES * 1.5) / filler.length)));
      assert.deepStrictEqual(await read(), [['Lane new worker', 'killed'], ['Lane old worker', 'failed']]);
      // A line still being written is read whole the next time.
      const half = note('late', 'stopped', 8);
      fs.appendFileSync(file, half.slice(0, 40));
      assert.ok(!(await scanEnds(file)).has('late'));
      fs.appendFileSync(file, half.slice(40));
      assert.strictEqual((await scanEnds(file)).get('late')?.status, 'stopped');
      // A busy window's notification is queued first (a queue-operation line): the end counts from there.
      fs.appendFileSync(file, line({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date(now - 7 * 60_000).toISOString(), content: '<task-notification>\n<task-id>q1</task-id>\n<tool-use-id>toolu_q1</tool-use-id>\n<status>failed</status>\n</task-notification>' }));
      assert.strictEqual((await scanEnds(file)).get('toolu_q1')?.status, 'failed');
      const tail = (await import('../../src/data/transcripts')).parseLines(fs.readFileSync(file, 'utf8').split('\n').slice(-3).join('\n'));
      assert.strictEqual(tail.endStatus.get('q1'), 'failed', 'and in the tail read');
      // The file replaced by a shorter one: what was found in the old one goes.
      fs.writeFileSync(file, note('other', 'completed', 5));
      const ends = await scanEnds(file);
      assert.deepStrictEqual([...ends.keys()].sort(), ['other', 'toolu_other']);
    } finally {
      cleanup(dir);
    }
  });

  test('usage: input, cache read and cache written add up; nothing is no usage', () => {
    assert.strictEqual(usageTokens({ input_tokens: 2, cache_read_input_tokens: 61467, cache_creation_input_tokens: 946, output_tokens: 99 }), 62415);
    assert.strictEqual(usageTokens({ output_tokens: 9 }), undefined);
    assert.strictEqual(usageTokens(undefined), undefined);
  });

  test('the cap is the definition\'s autoCompactWindow, with its line; no key or no file is no cap, never a guess', async () => {
    const root = tmp('agents');
    try {
      const dir = path.join(root, '.claude', 'agents');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'demo-worker.md'), '---\nname: demo-worker\ndescription: >\n  Builds one lane.\nmodel: sonnet\nautoCompactWindow: 684000\n---\n# Worker\n');
      fs.writeFileSync(path.join(dir, 'demo-helper.md'), '---\nname: demo-helper\nmodel: sonnet\n---\nautoCompactWindow: 999\n');
      assert.deepStrictEqual(await readCap(root, 'demo-worker'), { cap: 684000, src: { file: '.claude/agents/demo-worker.md', line: 6 } });
      assert.deepStrictEqual(await readCap(root, 'demo-helper'), { src: { file: '.claude/agents/demo-helper.md' } }, 'a key after the frontmatter is not the frontmatter\'s');
      assert.deepStrictEqual(await readCap(root, 'demo-missing'), {});
      assert.deepStrictEqual(await readCap(root, '../demo-worker'), {});
      assert.deepStrictEqual(await readCap(root, undefined), {});
    } finally {
      cleanup(root);
    }
  });

  test('lane from the title, brief from the prompt\'s first lines', () => {
    assert.strictEqual(laneFromTitle('Lane Gates phase 1 worker'), 'Gates');
    assert.strictEqual(laneFromTitle('Review Lane GitEnv at cf8c5c90'), 'GitEnv');
    assert.strictEqual(laneFromTitle('Item 128 delta review'), undefined);
    assert.strictEqual(laneFromTitle('Review the lane file'), undefined);
    assert.strictEqual(briefFromPrompt('Delta review for brief atrio-20261216-2, backlog item 128.\nMore.'), 'atrio-20261216-2');
    assert.strictEqual(briefFromPrompt('Branch `issue/ceo-trio-20261211-2-export`, head 3fc5097.'), 'ceo-trio-20261211-2');
    assert.strictEqual(briefFromPrompt('Your brief is the file brief.md.\nRead it.\nFollow it.\nThe brief is demo-20261215-1.'), undefined, 'only the first lines');
  });

  test('a lane the title does not say is matched to a lane on the Board, never a bare number; all marked inferred', () => {
    const card: BoardCard = {
      key: 'row:89', id: '89', title: 'v2.7', column: 'progress', stage: 'in flight', brief: 'demo-20261216-2', src: { file: 'board/BACKLOG.md', line: 3 }, links: [],
      lanes: [{ name: 'GaugeFU', state: 'in review', src: { file: 'x' } }, { name: '128', state: 'merged', src: { file: 'x' } }],
    };
    const sub = (title: string, lane?: string): SubAgentCard => ({ id: title, kind: 'worker', title, background: true, transcript: true, lane, laneFrom: lane ? ('title' as const) : undefined, briefFrom: undefined });
    const out = withLanes({ subAgents: [sub('GaugeFU fix round 1'), sub('Item 128 delta review'), sub('Lane GaugeFU review', 'GaugeFU')], endedToday: [] }, [card]);
    assert.deepStrictEqual(out.subAgents.map((a) => [a.lane, a.laneFrom, a.boardKey, a.brief, a.briefFrom]), [
      ['GaugeFU', 'board', 'row:89', 'demo-20261216-2', 'board'],
      [undefined, undefined, undefined, undefined, undefined],
      ['GaugeFU', 'title', 'row:89', 'demo-20261216-2', 'board'],
    ]);
  });

  suite('read from a session\'s files', () => {
    let dir: string;
    let root: string;
    let file: string;
    const now = Date.parse('2026-12-15T10:00:00Z');
    const iso = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
    const SECRET = 'PROMPT-ONLY-WORDS';

    suiteSetup(() => {
      dir = tmp('subsession');
      root = tmp('subroot');
      fs.mkdirSync(path.join(root, '.claude', 'agents'), { recursive: true });
      fs.writeFileSync(path.join(root, '.claude', 'agents', 'demo-reviewer.md'), '---\nname: demo-reviewer\nautoCompactWindow: 400000\n---\n');
      fs.writeFileSync(path.join(root, '.claude', 'agents', 'demo-worker.md'), '---\nname: demo-worker\nmodel: sonnet\n---\n');
      file = path.join(dir, 'tl.jsonl');
      const subs = path.join(dir, 'tl', 'subagents');
      fs.mkdirSync(subs, { recursive: true });
      const note = (id: string, status: string, minAgo: number) =>
        line({ type: 'user', timestamp: iso(minAgo), message: { role: 'user', content: `<task-notification> <task-id>${id}</task-id> <tool-use-id>toolu_${id}</tool-use-id> <status>${status}</status> <summary>Agent finished</summary> </task-notification>` } });
      const call = (id: string, description: string, type: string, prompt: string, minAgo: number) =>
        line({ type: 'assistant', timestamp: iso(minAgo), message: { content: [{ type: 'tool_use', id: `toolu_${id}`, name: 'Agent', input: { description, subagent_type: type, prompt, run_in_background: true } }] } });
      fs.writeFileSync(
        file,
        call('live', 'Lane Export phase 1 worker', 'demo-worker', `Build Lane Export for brief demo-20261215-1.\n${SECRET} and the rest of the brief.`, 30) +
          call('rev', 'Review Lane Export at 0a1b2c3d', 'demo-reviewer', `Review for brief demo-20261215-1.\n${SECRET}`, 25) +
          note('c1', 'completed', 50) +
          note('f1', 'failed', 40) +
          note('k1', 'killed', 35) +
          note('s1', 'stopped', 33),
      );
      const write = (id: string, meta: object, lines: string, minAgo: number) => {
        fs.writeFileSync(path.join(subs, `agent-${id}.jsonl`), lines);
        fs.writeFileSync(path.join(subs, `agent-${id}.meta.json`), JSON.stringify({ toolUseId: `toolu_${id}`, requestShape: 'background', spawnDepth: 1, ...meta }));
        const t = new Date(now - minAgo * 60_000);
        fs.utimesSync(path.join(subs, `agent-${id}.jsonl`), t, t);
      };
      const first = (text: string, minAgo: number) => line({ type: 'user', isSidechain: true, timestamp: iso(minAgo), message: { role: 'user', content: text } });
      const said = (content: unknown[], minAgo: number, usage?: object, model = 'model-w') =>
        line({ type: 'assistant', isSidechain: true, timestamp: iso(minAgo), message: { model, content, usage } });
      write('live', { agentType: 'demo-worker', description: 'Lane Export phase 1 worker', model: 'sonnet' },
        first(`Build Lane Export for brief demo-20261215-1.\n${SECRET}`, 30) +
          said([{ type: 'tool_use', name: 'Edit', input: { file_path: '/home/someone/demo/src/export.ts', old_string: SECRET, new_string: 'x' } }], 3, { input_tokens: 1, cache_read_input_tokens: 50000, cache_creation_input_tokens: 500 }) +
          said([{ type: 'tool_use', name: 'Bash', input: { command: `echo ${SECRET} > /home/someone/x`, description: 'Run the export tests' } }], 1, { input_tokens: 2, cache_read_input_tokens: 60000, cache_creation_input_tokens: 1000 }), 1);
      write('rev', { agentType: 'demo-reviewer', description: 'Review Lane Export at 0a1b2c3d', model: 'opus' },
        first(`Review for brief demo-20261215-1.\n${SECRET}`, 25) + said([{ type: 'text', text: 'Reading the diff now.' }], 2, { input_tokens: 3, cache_read_input_tokens: 100000, cache_creation_input_tokens: 0 }, 'model-r'), 2);
      write('c1', { agentType: 'demo-worker', description: 'Lane Import worker', finished: true }, first('c1', 60), 50);
      write('f1', { agentType: 'demo-reviewer', description: 'Review Lane Import', finished: true }, first('f1', 45), 40);
      write('k1', { agentType: 'demo-worker', description: 'Lane Gates fix round 1', finished: true }, first('k1', 38), 35);
      write('s1', { agentType: 'demo-helper', description: 'Look up the grant', finished: true }, first('s1', 34), 33);
      write('m1', { agentType: 'demo-worker', description: 'Item 128 delta review', finished: true }, first('m1', 31), 30);
    });
    suiteTeardown(() => cleanup(dir, root));

    test('each live sub-agent: model, lane, brief, running since, last write, latest step, context against its cap', async () => {
      const v = await readTranscriptView(file, { now, activeMinutes: 5, projectRoot: root, dayStart: now - 6 * 3600_000 });
      const live = v.subAgents.map((a) => ({ kind: a.kind, lane: a.lane, brief: a.brief, model: a.model, from: a.modelFrom, step: a.step, ctx: a.context, started: a.startedAt, written: a.lastWrite }));
      assert.deepStrictEqual(live, [
        {
          kind: 'worker', lane: 'Export', brief: 'demo-20261215-1', model: 'model-w', from: 'transcript', started: now - 30 * 60_000, written: now - 60_000,
          step: { tool: 'Bash', text: 'Run the export tests', at: now - 60_000 },
          ctx: { tokens: 61002, at: now - 60_000, cap: undefined, capSrc: { file: '.claude/agents/demo-worker.md' } },
        },
        {
          kind: 'reviewer', lane: 'Export', brief: 'demo-20261215-1', model: 'model-r', from: 'transcript', started: now - 25 * 60_000, written: now - 2 * 60_000,
          step: { text: 'Reading the diff now.', at: now - 2 * 60_000 },
          ctx: { tokens: 100003, at: now - 2 * 60_000, cap: 400000, capSrc: { file: '.claude/agents/demo-reviewer.md', line: 3 } },
        },
      ]);
    });

    test('ended today: each status as the notification says, "finished" where only the meta does; newest first', async () => {
      const v = await readTranscriptView(file, { now, activeMinutes: 5, projectRoot: root, dayStart: now - 6 * 3600_000 });
      assert.deepStrictEqual((v.endedToday ?? []).map((a) => [a.title, a.kind, a.lane, a.how, a.at]), [
        ['Item 128 delta review', 'worker', undefined, 'finished', now - 30 * 60_000],
        ['Look up the grant', 'helper', undefined, 'stopped', now - 33 * 60_000],
        ['Lane Gates fix round 1', 'worker', 'Gates', 'killed', now - 35 * 60_000],
        ['Review Lane Import', 'reviewer', 'Import', 'failed', now - 40 * 60_000],
        ['Lane Import worker', 'worker', 'Import', 'completed', now - 50 * 60_000],
      ]);
      const later = await readTranscriptView(file, { now, activeMinutes: 5, projectRoot: root, dayStart: now - 34 * 60_000 });
      assert.deepStrictEqual((later.endedToday ?? []).map((a) => a.title), ['Item 128 delta review', 'Look up the grant'], 'only those of today');
      assert.strictEqual(MAX_ENDED, 20);
    });

    test('nothing read keeps the prompt, a command or a full path', async () => {
      const v = await readTranscriptView(file, { now, activeMinutes: 5, projectRoot: root, dayStart: now - 6 * 3600_000 });
      const shown = JSON.stringify(v);
      assert.ok(!shown.includes(SECRET), 'no prompt text');
      assert.ok(!/someone|echo /.test(shown), 'no command and no full path');
    });
  });
});

suite('sub-agents: a reviewer run as a general agent', () => {
  test('its title says so, and the kind is marked as read from it', () => {
    for (const title of ['Review lane E1', 'Fresh review of the fix round', 'Delta re-review', 'Item 12 delta review', 'Lane E1 review round 2']) {
      for (const type of [undefined, 'general-purpose']) {
        assert.deepStrictEqual(kindOf(type, title), { kind: 'reviewer', kindFrom: 'title' }, title);
      }
    }
  });

  test('a review with a colon or a bracket after it counts', () => {
    for (const title of ['Security review: the export scripts', 'Code review: correctness and robustness', 'L4 fresh review (the parser)']) {
      assert.deepStrictEqual(kindOf('general-purpose', title), { kind: 'reviewer', kindFrom: 'title' }, title);
    }
  });

  test('work after, from or for a review is not a review, and a title the rule cannot tell is missed', () => {
    for (const title of [
      'The reader: three follow-ups from re-review',
      'Fixes from the review',
      'Lane E1: fix round after review',
      'Open the PR for review',
      'Notes after the review: the export',
      // A miss, and meant as one: the words in the middle of a title are not read.
      'Part A: review the reader',
    ]) {
      assert.deepStrictEqual(kindOf('general-purpose', title), { kind: 'other' }, title);
    }
  });

  test('a title that only mentions a review, or a type that says something, is left as it is', () => {
    for (const title of ['Fix round after the review', 'Address the review', 'Review findings fix', 'Build the review page', 'Build the parser']) {
      assert.deepStrictEqual(kindOf('general-purpose', title), { kind: 'other' }, title);
    }
    assert.deepStrictEqual(kindOf('Explore', 'Review the parser'), { kind: 'other' });
    assert.deepStrictEqual(kindOf('sample-worker', 'Review the parser'), { kind: 'worker' });
    assert.deepStrictEqual(kindOf('sample-reviewer', 'Look at it'), { kind: 'reviewer' });
  });
});

suite('sub-agents: words that are never shown', () => {
  test('keys and tokens by their shape or their name, a long mixed word, a git command in a sentence', () => {
    // Plainly made up, and split so that no scanner takes one for a key.
    const tokens = ['xo' + 'xb-1111-fake', 'glp' + 'at-fake1111', 'np' + 'm_fake1111', 'AI' + 'zaFake1111', 'sk_' + 'live_fake11', 'AS' + 'IAFAKE11111111FAKE'];
    for (const bad of [
      ...tokens.map((t) => `Use ${t} here`),
      'client_' + 'secret: x', 'access' + 'Token: x', 'The secret is x', 'The token is x', 'Got q7w8e9r0t1y2u3i4o5p6 back', 'Then git push origin main to share it',
    ]) {
      assert.strictEqual(safeLine(bad), '', bad);
    }
    for (const good of ['Merged 0a1b2c3d4e5f60718293a4b5c6d7e8f901234567 today', 'Work on atrio-vscode-20261215-12 now', 'Read the git history first', 'Count the tokens in the context']) {
      assert.strictEqual(safeLine(good), good);
    }
  });

  test('white space is collapsed before the cut, and a word the cut goes through is dropped', () => {
    assert.strictEqual(safeLine('Read' + ' \n'.repeat(3000) + 'root@prod'), '');
    assert.strictEqual(safeLine('/tmp/' + 'd/'.repeat(993) + 'f.ts ' + 'xo' + 'xb-1111-fake'), 'f.ts');
  });

  test('a very long text is cut before it is checked', () => {
    const from = Date.now();
    safeLine('PASS'.repeat(25_000));
    assert.ok(Date.now() - from < 150, `${Date.now() - from} ms`);
  });
});
