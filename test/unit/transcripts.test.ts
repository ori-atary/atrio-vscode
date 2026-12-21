import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { TAIL_BYTES, findTranscript, isHarnessText, parseLines, readTranscriptView, subAgentTranscript, taskEnd, taskEndIds } from '../../src/data/transcripts';
import { NOW, SID, cleanup, makeMachine, tmp } from '../helpers';

suite('transcripts', () => {
  let machine: string;
  suiteSetup(() => {
    machine = makeMachine();
  });
  suiteTeardown(() => cleanup(machine));

  test('the CTO\'s messages: typed lines and replies, not the harness\'s or meta lines', async () => {
    const v = await readTranscriptView(await findTranscript(machine, SID.cto), { now: NOW, activeMinutes: 5 });
    assert.ok(v.found);
    assert.deepStrictEqual(v.messages.map((m) => m.who), ['user', 'user', 'assistant']);
    assert.strictEqual(v.messages[1].text, 'Is the export on track?');
    assert.strictEqual(v.compactions, 1);
    assert.strictEqual(v.model, 'model-a');
  });

  test('a sub-agent\'s transcript is found again by its session and file name, and by nothing else', async () => {
    const tl = await findTranscript(machine, SID.tl);
    const want = path.join((tl as string).slice(0, -'.jsonl'.length), 'subagents', 'agent-r1.jsonl');
    assert.strictEqual(await subAgentTranscript(machine, SID.tl, 'agent-r1.jsonl'), want);
    for (const name of ['agent-nope.jsonl', '../agent-r1.jsonl', 'agent-r1.jsonl/../x', 'subagents/agent-r1.jsonl', want, 'agent-r1.meta.json', 'agent-..jsonl']) {
      assert.strictEqual(await subAgentTranscript(machine, SID.tl, name), undefined, name);
    }
    assert.strictEqual(await subAgentTranscript(machine, SID.cto, 'agent-r1.jsonl'), undefined, 'another session\'s folder');
    assert.strictEqual(await subAgentTranscript(machine, '../x', 'agent-r1.jsonl'), undefined, 'no such session');
  });

  test('the Team Lead\'s sub-agents: a foreground call without a result and a background one whose file moves', async () => {
    const v = await readTranscriptView(await findTranscript(machine, SID.tl), { now: NOW, activeMinutes: 5 });
    assert.deepStrictEqual(v.subAgents.map((a) => [a.kind, a.title, a.background]), [
      ['worker', 'Build lane E1: the export command', false],
      ['reviewer', 'Review lane E1 at 0a1b2c3d', true],
    ]);
    assert.strictEqual(v.recentSubAgentFiles, 1);
    assert.ok(!v.messages.some((m) => /side line/.test(m.text)));
  });

  test('a background call whose file has gone quiet is not running', async () => {
    const v = await readTranscriptView(await findTranscript(machine, SID.tl), { now: NOW + 3600_000, activeMinutes: 5 });
    assert.deepStrictEqual(v.subAgents.map((a) => a.kind), ['worker']);
  });

  test('a foreground call older than six hours with no result counts as stopped', async () => {
    const v = await readTranscriptView(await findTranscript(machine, SID.tl), { now: NOW + 7 * 3600_000, activeMinutes: 5 });
    assert.deepStrictEqual(v.subAgents, []);
  });

  test('foreground calls made before a compaction are forgotten; a background agent runs on across it', () => {
    const lines = [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Agent', input: {} }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b', name: 'Agent', input: { run_in_background: true } }] } },
      { type: 'system', subtype: 'compact_boundary' },
    ].map((x) => JSON.stringify(x)).join('\n');
    assert.deepStrictEqual(parseLines(lines).toolUses.map((u) => u.id), ['b']);
  });

  test('a foreground call with its result in the transcript is over, though its file is still fresh', async () => {
    const dir = tmp('transcript');
    try {
      const file = path.join(dir, 'tl-session.jsonl');
      const at = new Date(Date.now() - 60_000).toISOString();
      const call = (id: string, prompt: string) => ({ type: 'tool_use', id, name: 'Agent', input: { description: prompt, prompt, subagent_type: 'atrio-worker' } });
      fs.writeFileSync(
        file,
        [
          { type: 'assistant', timestamp: at, message: { content: [call('toolu_1', 'Build lane R1'), call('toolu_2', 'Build lane R2')] } },
          { type: 'user', timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Lane R1 built; tests pass.' }] } },
        ].map((x) => JSON.stringify(x)).join('\n') + '\n',
      );
      fs.mkdirSync(path.join(dir, 'tl-session', 'subagents'), { recursive: true });
      for (const [n, prompt] of [['1', 'Build lane R1'], ['2', 'Build lane R2']]) {
        fs.writeFileSync(path.join(dir, 'tl-session', 'subagents', `agent-${n}.jsonl`), JSON.stringify({ type: 'user', isSidechain: true, message: { role: 'user', content: prompt } }) + '\n');
      }
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(v.subAgents.map((a) => a.title), ['Build lane R2']);
    } finally {
      cleanup(dir);
    }
  });

  test('a task notification ends the background agent it names, though its file is still fresh', async () => {
    const dir = tmp('transcript');
    try {
      const file = path.join(dir, 'tl-session.jsonl');
      const at = new Date(Date.now() - 60_000).toISOString();
      const call = (id: string, prompt: string) => ({ type: 'tool_use', id, name: 'Agent', input: { description: prompt, prompt, subagent_type: 'atrio-worker', run_in_background: true } });
      const note = (id: string, status: string) =>
        `<task-notification>\n<task-id>${id.slice(-4)}</task-id>\n<tool-use-id>${id}</tool-use-id>\n<task-type>local_agent</task-type>\n<status>${status}</status>\n<summary>Agent done</summary>\n</task-notification>`;
      fs.writeFileSync(
        file,
        [
          { type: 'assistant', timestamp: at, message: { content: [call('toolu_1', 'Build lane R1'), call('toolu_2', 'Build lane R2')] } },
          { type: 'user', timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'Async agent launched successfully.' }, { type: 'tool_result', tool_use_id: 'toolu_2', content: 'Async agent launched successfully.' }] } },
          { type: 'user', timestamp: at, message: { content: note('toolu_1', 'completed') } },
        ].map((x) => JSON.stringify(x)).join('\n') + '\n',
      );
      fs.mkdirSync(path.join(dir, 'tl-session', 'subagents'), { recursive: true });
      for (const [n, prompt] of [['1', 'Build lane R1'], ['2', 'Build lane R2']]) {
        const sub = path.join(dir, 'tl-session', 'subagents', `agent-${n}.jsonl`);
        fs.writeFileSync(sub, JSON.stringify({ type: 'user', isSidechain: true, message: { role: 'user', content: prompt } }) + '\n');
        // The sub-agent's last write comes before the notice of its end.
        fs.utimesSync(sub, (Date.now() - 120_000) / 1000, (Date.now() - 120_000) / 1000);
      }
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(v.subAgents.map((a) => a.title), ['Build lane R2']);
      assert.ok(!v.messages.some((m) => /task-notification/.test(m.text)), 'the notification is the harness, not a message');
      assert.strictEqual(taskEnd(note('toolu_9', 'running')), undefined);
      assert.strictEqual(taskEnd(note('toolu_9', 'failed')), 'toolu_9');
      assert.strictEqual(taskEnd('Build lane R1'), undefined);
    } finally {
      cleanup(dir);
    }
  });

  const lastWrite = (file: string, ms: number) => fs.utimesSync(file, ms / 1000, ms / 1000);

  // The shape Claude Code writes today: no run_in_background in the input, a result at once that says the agent was
  // launched, and beside each sub-agent's transcript a meta file naming the call that started it.
  const launched = (id: string, agentId: string) => ({
    type: 'user',
    message: {
      content: [
        {
          tool_use_id: id,
          type: 'tool_result',
          content: [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${agentId} (internal ID)\nThe agent is working in the background.` }],
        },
      ],
    },
    toolUseResult: { isAsync: true, status: 'async_launched', agentId },
  });
  const writeAgent = (dir: string, agentId: string, prompt: string, meta?: Record<string, unknown>) => {
    const sub = path.join(dir, 'tl-session', 'subagents');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(sub, `agent-${agentId}.jsonl`), JSON.stringify({ type: 'user', isSidechain: true, agentId, message: { role: 'user', content: prompt } }) + '\n');
    if (meta) {
      fs.writeFileSync(path.join(sub, `agent-${agentId}.meta.json`), JSON.stringify(meta));
    }
    // Its last write two minutes ago: before any end the tests report a minute ago, as in a real record.
    lastWrite(path.join(sub, `agent-${agentId}.jsonl`), Date.now() - 120_000);
  };

  test('a call answered "Async agent launched" runs in the background, with no flag in its input', async () => {
    const dir = tmp('transcript');
    try {
      const file = path.join(dir, 'tl-session.jsonl');
      const at = new Date(Date.now() - 60_000).toISOString();
      const call = { type: 'tool_use', id: 'toolu_01A', name: 'Agent', input: { subagent_type: 'atrio-worker', description: 'Lane Q1 worker', prompt: 'Build lane Q1' } };
      fs.writeFileSync(file, [{ type: 'assistant', timestamp: at, message: { content: [call] } }, { ...launched('toolu_01A', 'a1'), timestamp: at }].map((x) => JSON.stringify(x)).join('\n') + '\n');
      writeAgent(dir, 'a1', 'Build lane Q1');
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(v.subAgents.map((a) => [a.kind, a.title, a.background]), [['worker', 'Lane Q1 worker', true]]);
    } finally {
      cleanup(dir);
    }
  });

  test('the meta file matches sub-agent to call by tool-use id, ahead of the prompt', async () => {
    const dir = tmp('transcript');
    try {
      const file = path.join(dir, 'tl-session.jsonl');
      const at = new Date(Date.now() - 60_000).toISOString();
      // Two calls with the same prompt: only the meta can tell their files apart. The first has ended.
      const call = (id: string, description: string) => ({ type: 'tool_use', id, name: 'Agent', input: { subagent_type: 'atrio-reviewer', description, prompt: 'Review the lane' } });
      const note = '<task-notification>\n<task-id>a2</task-id>\n<tool-use-id>toolu_01B</tool-use-id>\n<status>completed</status>\n</task-notification>';
      fs.writeFileSync(
        file,
        [
          { type: 'assistant', timestamp: at, message: { content: [call('toolu_01B', 'Review round 1'), call('toolu_01C', 'Review round 2')] } },
          { ...launched('toolu_01B', 'a2'), timestamp: at },
          { ...launched('toolu_01C', 'a3'), timestamp: at },
          { type: 'user', timestamp: at, message: { content: note } },
        ].map((x) => JSON.stringify(x)).join('\n') + '\n',
      );
      // Written in the opposite order to the calls, so the prompt match alone would pair them wrongly.
      writeAgent(dir, 'a3', 'Review the lane', { agentType: 'atrio-reviewer', description: 'Review round 2', toolUseId: 'toolu_01C', requestShape: 'background' });
      writeAgent(dir, 'a2', 'Review the lane', { agentType: 'atrio-reviewer', description: 'Review round 1', toolUseId: 'toolu_01B', requestShape: 'background' });
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(v.subAgents.map((a) => [a.id, a.title]), [['toolu_01C', 'Review round 2']]);
    } finally {
      cleanup(dir);
    }
  });

  test('a call the meta file calls background runs on across a compaction, before its result is in the tail', async () => {
    const dir = tmp('transcript');
    try {
      const file = path.join(dir, 'tl-session.jsonl');
      const at = new Date(Date.now() - 60_000).toISOString();
      const call = { type: 'tool_use', id: 'toolu_01D', name: 'Agent', input: { subagent_type: 'atrio-worker', description: 'Lane Q2 worker', prompt: 'Build lane Q2' } };
      fs.writeFileSync(
        file,
        [{ type: 'assistant', timestamp: at, message: { content: [call] } }, { type: 'system', subtype: 'compact_boundary', timestamp: at }].map((x) => JSON.stringify(x)).join('\n') + '\n',
      );
      writeAgent(dir, 'a4', 'Something else entirely', { agentType: 'atrio-worker', toolUseId: 'toolu_01D', requestShape: 'background' });
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(v.subAgents.map((a) => [a.title, a.background]), [['Lane Q2 worker', true]]);
    } finally {
      cleanup(dir);
    }
  });

  test('a background call made before the tail read is listed from its meta file, unless the tail reports its end', async () => {
    const dir = tmp('transcript');
    try {
      const file = path.join(dir, 'tl-session.jsonl');
      const at = new Date(Date.now() - 60_000).toISOString();
      const call = (id: string) => ({ type: 'tool_use', id, name: 'Agent', input: { subagent_type: 'atrio-worker', description: id, prompt: 'Build a lane' } });
      const filler = { type: 'assistant', timestamp: at, message: { content: [{ type: 'text', text: 'x'.repeat(4000) }] } };
      const note = '<task-notification>\n<tool-use-id>toolu_01F</tool-use-id>\n<status>completed</status>\n</task-notification>';
      const recs: object[] = [
        { type: 'assistant', timestamp: at, message: { content: [call('toolu_01E'), call('toolu_01F'), call('toolu_01G')] } },
        launched('toolu_01E', 'a5'),
        launched('toolu_01F', 'a6'),
        launched('toolu_01G', 'a.b'),
      ];
      // More than the tail the reader takes, so both calls lie before it.
      for (let i = 0; i < Math.ceil(TAIL_BYTES / 4000) + 10; i++) {
        recs.push(filler);
      }
      recs.push({ type: 'user', timestamp: at, message: { content: note } });
      fs.writeFileSync(file, recs.map((x) => JSON.stringify(x)).join('\n') + '\n');
      writeAgent(dir, 'a5', 'Build a lane', { agentType: 'atrio-worker', description: 'Lane Harness worker (item 115)', toolUseId: 'toolu_01E', requestShape: 'background' });
      writeAgent(dir, 'a6', 'Build a lane', { agentType: 'atrio-reviewer', description: 'Review Lane GitEnv', toolUseId: 'toolu_01F', requestShape: 'background' });
      // A file name the open button could not find again: listed, but with no name, so no button.
      writeAgent(dir, 'a.b', 'Build a lane', { agentType: 'atrio-worker', description: 'Lane Odd worker', toolUseId: 'toolu_01G', requestShape: 'background' });
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      const listed = [...v.subAgents].sort((x, y) => x.id.localeCompare(y.id));
      assert.deepStrictEqual(listed.map((a) => [a.id, a.kind, a.title, a.background]), [
        ['toolu_01E', 'worker', 'Lane Harness worker (item 115)', true],
        ['toolu_01G', 'worker', 'Lane Odd worker', true],
      ]);
      assert.deepStrictEqual(listed.map((a) => a.transcriptName), ['agent-a5.jsonl', undefined], 'the file name, never its folder, and only one that opens');
    } finally {
      cleanup(dir);
    }
  });

  // A worker the Team Lead woke again with SendMessage: the end of that run names the task (the sub-agent's own id)
  // and no tool-use id.
  const endByTask = (agentId: string) => `<task-notification>\n<task-id>${agentId}</task-id>\n<status>completed</status>\n<summary>Agent done</summary>\n</task-notification>`;
  const endByCall = (id: string, agentId: string) => `<task-notification>\n<task-id>${agentId}</task-id>\n<tool-use-id>${id}</tool-use-id>\n<status>completed</status>\n</task-notification>`;
  /** A Team Lead transcript whose one Agent call lies before the tail, then the given lines. */
  const longAgo = (dir: string, id: string, agentId: string, after: object[]) => {
    const file = path.join(dir, 'tl-session.jsonl');
    const old = new Date(Date.now() - 3600_000).toISOString();
    const filler = { type: 'assistant', timestamp: old, message: { content: [{ type: 'text', text: 'x'.repeat(4000) }] } };
    const recs: object[] = [
      { type: 'assistant', timestamp: old, message: { content: [{ type: 'tool_use', id, name: 'Agent', input: { subagent_type: 'atrio-worker', description: 'w', prompt: 'Build a lane' } }] } },
      { ...launched(id, agentId), timestamp: old },
    ];
    for (let i = 0; i < Math.ceil(TAIL_BYTES / 4000) + 10; i++) {
      recs.push(filler);
    }
    fs.writeFileSync(file, [...recs, ...after].map((x) => JSON.stringify(x)).join('\n') + '\n');
    return file;
  };
  const meta = (id: string, extra: object = {}) => ({ agentType: 'atrio-worker', description: 'Lane Harness worker (item 115)', toolUseId: id, spawnDepth: 1, requestShape: 'background', ...extra });
  const note = (text: string, msAgo: number) => ({ type: 'user', timestamp: new Date(Date.now() - msAgo).toISOString(), message: { content: text } });

  test('a woken worker\'s end, named by its task id alone, ends it; so does its meta\'s finished', async () => {
    const dir = tmp('transcript');
    try {
      // The meta as Claude Code leaves it at the end of the run: finished.
      let file = longAgo(dir, 'toolu_01G', 'a7', [note(endByTask('a7'), 60_000)]);
      writeAgent(dir, 'a7', 'Build a lane', meta('toolu_01G', { finished: true }));
      assert.deepStrictEqual((await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 })).subAgents, []);
      // The notice alone, with the meta not yet rewritten: the end by task id, after the file's last write, counts.
      fs.rmSync(path.join(dir, 'tl-session'), { recursive: true });
      file = longAgo(dir, 'toolu_01G', 'a7', [note(endByTask('a7'), 60_000)]);
      writeAgent(dir, 'a7', 'Build a lane', meta('toolu_01G'));
      assert.deepStrictEqual((await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 })).subAgents, []);
      assert.deepStrictEqual(taskEndIds(endByTask('a7')), ['a7']);
      assert.deepStrictEqual(taskEndIds(endByCall('toolu_01G', 'a7')), ['toolu_01G', 'a7']);
    } finally {
      cleanup(dir);
    }
  });

  test('a worker woken again after its first run ended is running: it wrote after that end, its meta not finished', async () => {
    const dir = tmp('transcript');
    try {
      const at = new Date(Date.now() - 600_000).toISOString();
      const send = { type: 'assistant', timestamp: new Date(Date.now() - 200_000).toISOString(), message: { content: [{ type: 'tool_use', id: 'toolu_01S', name: 'SendMessage', input: { to: 'a8', message: 'Round 2' } }] } };
      const file = path.join(dir, 'tl-session.jsonl');
      fs.writeFileSync(
        file,
        [
          { type: 'assistant', timestamp: at, message: { content: [{ type: 'tool_use', id: 'toolu_01H', name: 'Agent', input: { subagent_type: 'atrio-worker', description: 'Lane Q3 worker', prompt: 'Build lane Q3' } }] } },
          { ...launched('toolu_01H', 'a8'), timestamp: at },
          note(endByCall('toolu_01H', 'a8'), 240_000),
          send,
        ].map((x) => JSON.stringify(x)).join('\n') + '\n',
      );
      writeAgent(dir, 'a8', 'Build lane Q3', meta('toolu_01H'));
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(v.subAgents.map((a) => [a.id, a.title]), [['toolu_01H', 'Lane Q3 worker']]);
      // The same from an older Claude Code, with no meta: its file written after the end says it runs again.
      fs.rmSync(path.join(dir, 'tl-session', 'subagents', 'agent-a8.meta.json'));
      const w = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(w.subAgents.map((a) => a.id), ['toolu_01H']);
    } finally {
      cleanup(dir);
    }
  });

  test('a returned foreground call is over though its meta never says finished; a SendMessage after it wakes it', async () => {
    const dir = tmp('transcript');
    try {
      const file = path.join(dir, 'tl-session.jsonl');
      const at = new Date(Date.now() - 300_000).toISOString();
      const call = { type: 'tool_use', id: 'toolu_01L', name: 'Agent', input: { subagent_type: 'atrio-reviewer', description: 'Review lane Q4', prompt: 'Review lane Q4' } };
      const recs: object[] = [
        { type: 'assistant', timestamp: at, message: { content: [call] } },
        { type: 'user', timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_01L', content: [{ type: 'text', text: 'Lane Q4: PASS.' }] }] } },
      ];
      fs.writeFileSync(file, recs.map((x) => JSON.stringify(x)).join('\n') + '\n');
      // Claude Code of September and October 2026: requestShape written, finished never.
      writeAgent(dir, 'b2', 'Review lane Q4', { agentType: 'atrio-reviewer', description: 'Review lane Q4', toolUseId: 'toolu_01L', spawnDepth: 1, requestShape: 'foreground' });
      assert.deepStrictEqual((await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 })).subAgents, []);
      // The Team Lead sends it a second round: it runs again.
      const send = { type: 'assistant', timestamp: new Date(Date.now() - 180_000).toISOString(), message: { content: [{ type: 'tool_use', id: 'toolu_01M', name: 'SendMessage', input: { to: 'b2', summary: 'Round 2', message: 'Look again.' } }] } };
      fs.appendFileSync(file, JSON.stringify(send) + '\n');
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(v.subAgents.map((a) => [a.id, a.title, a.background]), [['toolu_01L', 'Review lane Q4', false]]);
    } finally {
      cleanup(dir);
    }
  });

  test('a worker\'s own sub-agent, kept in the same folder, is not the Team Lead\'s', async () => {
    const dir = tmp('transcript');
    try {
      const file = longAgo(dir, 'toolu_01J', 'a9', []);
      writeAgent(dir, 'a9', 'Build a lane', meta('toolu_01J'));
      writeAgent(dir, 'b1', 'Explore the code', meta('toolu_01K', { agentType: 'Explore', description: 'Trace the guard', parentAgentId: 'a9', spawnDepth: 2 }));
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(v.subAgents.map((a) => [a.id, a.title]), [['toolu_01J', 'Lane Harness worker (item 115)']]);
    } finally {
      cleanup(dir);
    }
  });

  test('a launched result keeps its call across a compaction; the flag written as "true" counts', () => {
    const lines = [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Agent', input: {} }] } },
      launched('a', 'x1'),
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b', name: 'Agent', input: { run_in_background: 'true' } }] } },
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'c', name: 'Agent', input: {} }] } },
      { type: 'system', subtype: 'compact_boundary' },
    ].map((x) => JSON.stringify(x)).join('\n');
    assert.deepStrictEqual(parseLines(lines).toolUses.map((u) => u.id), ['a', 'b']);
  });

  test('a cut or broken line is skipped, not fatal', () => {
    const p = parseLines('{"type":"user","message":{"content":"hi"}}\n{"type":"assist');
    assert.strictEqual(p.messages.length, 1);
  });

  test('harness wrappers are recognised', () => {
    assert.ok(isHarnessText('<command-name>/compact</command-name>'));
    assert.ok(isHarnessText('<system-reminder>x</system-reminder>'));
    assert.ok(!isHarnessText('a plain question'));
  });

  test('no transcript is said plainly', async () => {
    const v = await readTranscriptView(undefined, { now: NOW, activeMinutes: 5 });
    assert.strictEqual(v.found, false);
    assert.match(v.note ?? '', /No transcript/);
  });
});
