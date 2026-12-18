import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { TAIL_BYTES, findTranscript, isHarnessText, parseLines, readTranscriptView, taskEnd } from '../../src/data/transcripts';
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
      const at = new Date(NOW - 60_000).toISOString();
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
        fs.writeFileSync(path.join(dir, 'tl-session', 'subagents', `agent-${n}.jsonl`), JSON.stringify({ type: 'user', isSidechain: true, message: { role: 'user', content: prompt } }) + '\n');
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
  };

  test('a call answered "Async agent launched" runs in the background, with no flag in its input', async () => {
    const dir = tmp('transcript');
    try {
      const file = path.join(dir, 'tl-session.jsonl');
      const at = new Date(NOW - 60_000).toISOString();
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
      const at = new Date(NOW - 60_000).toISOString();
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
      const at = new Date(NOW - 60_000).toISOString();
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
      const at = new Date(NOW - 60_000).toISOString();
      const call = (id: string) => ({ type: 'tool_use', id, name: 'Agent', input: { subagent_type: 'atrio-worker', description: id, prompt: 'Build a lane' } });
      const filler = { type: 'assistant', timestamp: at, message: { content: [{ type: 'text', text: 'x'.repeat(4000) }] } };
      const note = '<task-notification>\n<tool-use-id>toolu_01F</tool-use-id>\n<status>completed</status>\n</task-notification>';
      const recs: object[] = [{ type: 'assistant', timestamp: at, message: { content: [call('toolu_01E'), call('toolu_01F')] } }, launched('toolu_01E', 'a5'), launched('toolu_01F', 'a6')];
      // More than the tail the reader takes, so both calls lie before it.
      for (let i = 0; i < Math.ceil(TAIL_BYTES / 4000) + 10; i++) {
        recs.push(filler);
      }
      recs.push({ type: 'user', timestamp: at, message: { content: note } });
      fs.writeFileSync(file, recs.map((x) => JSON.stringify(x)).join('\n') + '\n');
      writeAgent(dir, 'a5', 'Build a lane', { agentType: 'atrio-worker', description: 'Lane Harness worker (item 115)', toolUseId: 'toolu_01E', requestShape: 'background' });
      writeAgent(dir, 'a6', 'Build a lane', { agentType: 'atrio-reviewer', description: 'Review Lane GitEnv', toolUseId: 'toolu_01F', requestShape: 'background' });
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(v.subAgents.map((a) => [a.id, a.kind, a.title, a.background]), [['toolu_01E', 'worker', 'Lane Harness worker (item 115)', true]]);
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
