import * as assert from 'assert';
import { findTranscript, isHarnessText, parseLines, readTranscriptView } from '../../src/data/transcripts';
import { NOW, SID, cleanup, makeMachine } from '../helpers';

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

  test('calls made before a compaction are forgotten', () => {
    const lines = [
      { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'a', name: 'Agent', input: {} }] } },
      { type: 'system', subtype: 'compact_boundary' },
    ].map((x) => JSON.stringify(x)).join('\n');
    assert.strictEqual(parseLines(lines).toolUses.length, 0);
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
