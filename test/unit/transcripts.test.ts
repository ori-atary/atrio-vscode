import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { findTranscript, isHarnessText, parseLines, readTranscriptView, taskEnd } from '../../src/data/transcripts';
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
