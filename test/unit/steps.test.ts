import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { readStateFile } from '../../src/data/board';
import { cleanup, tmp } from '../helpers';
import { COMPACT_TEXT, StepEvidence, StepRecord, considerations, cycleStart, holdNotice, isCompactOrClear, isPrepareNotice, prepareText, refusal, saveText, stepStates, warnings } from '../../src/actions/stepRules';
import { addedLines, fromNewRecord, summaryPrompt } from '../../src/actions/explain';
import { roleCard, toView } from '../../src/views/viewModel';
import { shortTokens, tokensText } from '../../src/views/gaugeLines';
import { tokenCount } from '../../src/data/workboard';
import { RoleView, Snapshot, StateCommit } from '../../src/data/types';

const role = (over: Partial<RoleView> = {}): RoleView =>
  ({
    seat: 'tl',
    kind: 'tl',
    skill: 'atrio-tl',
    label: 'Team Lead',
    sessionId: '33333333-aaaa',
    handOffAt: 60,
    oldtonew: 'atrio-tl-oldtonew',
    activity: 'idle',
    status: '',
    gauge: { form: 'earlier', pct: 57, handedOff: false, fired: ['soon'], alarm: false, seen: {}, src: { file: 'g' } },
    ...over,
  }) as RoleView;

const now = Date.parse('2026-12-15T12:00:00Z');
const MIN = 60_000;
const ago = (min: number) => now - min * MIN;
const SID = '33333333-aaaa';

type G = NonNullable<RoleView['gauge']>;
const gauge = (over: Partial<G> = {}): G => ({ form: 'earlier', pct: 40, handedOff: false, fired: [], alarm: false, seen: {}, src: { file: 'g' }, ...over });
const handed = (min: number, over: Partial<G> = {}) => gauge({ handedOff: true, handedOffAt: ago(min), fired: ['soon'], ...over });
const transcript = (over: Partial<NonNullable<RoleView['transcript']>> = {}) => ({ found: true, messages: [], subAgents: [], recentSubAgentFiles: 0, compactions: 0, readSince: 0, ...over });
const commit = (status: StateCommit['status']): StateCommit => ({ file: 'board/state/tl.md', status });
const plain = (over: Partial<RoleView> = {}) => role({ gauge: gauge(), transcript: transcript(), stateCommit: commit('ok'), ...over });
const read: StepEvidence = { transcript: 'read' };
const states = (r: RoleView, e: StepEvidence = read) => stepStates(r, e, now).steps.map((x) => x.state);
const sent = (kind: StepRecord['kind'], min: number, over: Partial<StepRecord> = {}): StepRecord => ({ seat: 'tl', role: 'Team Lead', kind, text: '', sentAt: ago(min), sessionId: SID, outcome: 'waiting', note: '', ...over });
const worker = { id: 'a', kind: 'worker' as const, title: 'Build E1', background: false, src: { file: 't' } };
const reviewer = { id: 'b', kind: 'reviewer' as const, title: 'Review E1', background: false, src: { file: 't' } };

suite('compact-roleopt: the steps from the records', () => {
  test('the texts each step delivers, and the notice is known again in both forms', () => {
    assert.match(prepareText(60), /^Manual 55% step from the CEO/);
    assert.strictEqual(saveText('atrio-cto-oldtonew'), '/atrio-cto-oldtonew');
    assert.strictEqual(COMPACT_TEXT, '/compact');
    assert.ok(isPrepareNotice(prepareText(60)) && isPrepareNotice(prepareText(60, { form: 'v2.7' })));
    assert.ok(!isPrepareNotice('The CTO says: ' + prepareText(60)));
  });

  test('an open step that warns says so in a field of its own', () => {
    const unseen = stepStates(plain({ transcript: undefined, gauge: handed(3) }), { transcript: 'off', confirmed: { sessionId: SID, at: ago(10), cycle: 0 } as never }, now);
    assert.match(unseen.steps[1].warn ?? unseen.steps[2].warn ?? '', /cannot see/);
    const aged = stepStates(plain({ gauge: handed(600), transcript: transcript({ notice: { at: ago(700), answeredAt: ago(699) } }) }), read, now);
    assert.match(aged.steps[2].warn ?? '', /Save again/);
    assert.strictEqual(stepStates(plain(), read, now).steps.some((x) => x.warn), false);
    for (const outcome of ['waiting', 'not recorded'] as const) {
      const sentSave = stepStates(plain({ transcript: transcript({ notice: { at: ago(50), answeredAt: ago(49) } }) }), { ...read, sent: [sent('save', 5, { outcome })] }, now);
      assert.match(sentSave.steps[1].warn ?? '', /at \d\d:\d\d/, outcome);
    }
  });

  test('nothing on record: step 1 open, 2 and 3 locked with why', () => {
    const s = stepStates(plain(), read, now);
    assert.deepStrictEqual(s.steps.map((x) => x.state), ['open', 'locked', 'locked']);
    assert.match(s.steps[1].why ?? '', /Step 1 first/);
    assert.match(s.steps[2].why ?? '', /Steps 1 and 2 first/);
    assert.strictEqual(s.steps[0].confirm, undefined, 'the whole transcript was read and holds no notice');
    assert.match(refusal('save', plain(), s) ?? '', /Step 1 first/);
  });

  test('step 1: the notice arrived and the turn after it ended', () => {
    const waiting = stepStates(plain({ transcript: transcript({ notice: { at: ago(5) } }) }), read, now);
    assert.strictEqual(waiting.steps[0].state, 'open');
    assert.match(waiting.steps[0].say, /its turn has not ended/);
    const done = stepStates(plain({ transcript: transcript({ notice: { at: ago(5), answeredAt: ago(4) } }) }), read, now);
    assert.deepStrictEqual(done.steps.map((x) => x.state), ['done', 'open', 'locked']);
    assert.match(done.steps[0].say, /^Done .*turn ended/);
  });

  test('step 1: the gauge gave its own notice, in both forms of the gauge', () => {
    for (const g of [gauge({ fired: ['soon'] }), gauge({ form: 'v2.7', pct: null, cycle: 'warned' }), gauge({ form: 'v2.7', pct: null, cycle: 'at the line' })]) {
      assert.strictEqual(states(plain({ gauge: g }))[0], 'done');
    }
  });

  test('step 2: needs the hand-over and the state file committed and pushed, and says which is missing', () => {
    const noHand = stepStates(plain({ gauge: gauge({ fired: ['soon'] }) }), read, now);
    assert.match(noHand.steps[1].say, /Missing: the gauge records no hand-over/);
    assert.match(noHand.steps[1].say, /In place: board\/state\/tl\.md is committed and pushed/);
    for (const [status, words] of [['uncommitted', /not committed/], ['unpushed', /not pushed/], ['missing', /not in git/], ['no-upstream', /no upstream/], ['no-git', /git could not be read/], ['untrusted', /not trusted/]] as const) {
      const s = stepStates(plain({ gauge: handed(3), stateCommit: commit(status) }), read, now);
      assert.deepStrictEqual(s.steps.map((x) => x.state), ['done', 'open', 'locked'], status);
      assert.match(s.steps[1].say, words);
      assert.match(s.steps[2].why ?? '', words);
      assert.match(refusal('compact', plain({ gauge: handed(3), stateCommit: commit(status) }), s) ?? '', /Step 2 first/);
    }
    assert.deepStrictEqual(states(plain({ gauge: handed(3) })), ['done', 'done', 'open']);
    assert.deepStrictEqual(states(plain({ gauge: handed(3), stateCommit: undefined })), ['done', 'open', 'locked']);
  });

  test('step 2 is dated after step 1: a new notice after the hand-over starts the steps again', () => {
    const again = plain({ gauge: handed(10), transcript: transcript({ notice: { at: ago(5), answeredAt: ago(4) } }) });
    const s = stepStates(again, read, now);
    assert.deepStrictEqual(s.steps.map((x) => x.state), ['done', 'open', 'locked']);
    assert.match(s.steps[1].say, /older than your newest notice/);
    const before = plain({ gauge: handed(3), transcript: transcript({ notice: { at: ago(5), answeredAt: ago(4) } }) });
    assert.deepStrictEqual(states(before), ['done', 'done', 'open']);
  });

  test('step 3: a completed compaction starts a new cycle and clears the ticks', () => {
    const g = gauge({ handedOffAt: ago(30), seen: { 'pre-compact': ago(20), 'session-start': ago(19) } });
    const r = plain({ gauge: g, transcript: transcript({ notice: { at: ago(40), answeredAt: ago(39) } }) });
    const s = stepStates(r, { transcript: 'read', sent: [sent('compact', 21, { outcome: 'recorded' })] }, now);
    assert.deepStrictEqual(s.steps.map((x) => x.state), ['open', 'locked', 'locked']);
    assert.strictEqual(s.cycle, ago(20));
    assert.match(s.last ?? '', /compaction was recorded/);
    assert.strictEqual(cycleStart(gauge({ seen: { 'session-start': ago(1) } })), 0, 'a resume alone is no compaction');
    assert.strictEqual(cycleStart(handed(30, { seen: { 'pre-compact': ago(20), 'session-start': ago(19) } })), 0, 'the mark still stands: it did not complete');
    assert.strictEqual(cycleStart(handed(5, { seen: { 'pre-compact': ago(20), 'session-start': ago(19) } })), ago(20), 'handed over again since');
  });

  test('step 3: sent and waiting, or not recorded, as before', () => {
    const r = plain({ gauge: handed(3) });
    assert.match(stepStates(r, { transcript: 'read', sent: [sent('compact', 1)] }, now).steps[2].say, /waiting for the gauge/);
    assert.match(stepStates(r, { transcript: 'read', sent: [sent('compact', 30, { outcome: 'not recorded' })] }, now).steps[2].say, /not recorded/);
    assert.match(stepStates(plain({ gauge: handed(3, { form: 'v2.7', cycle: 'compacting' }) }), read, now).steps[2].say, /Compacting now/);
  });

  test('ticks come from the records: the same after a reload, and a sent step alone ticks nothing', () => {
    const r = plain({ gauge: handed(3) });
    assert.deepStrictEqual(stepStates(r, { transcript: 'read', sent: [sent('prepare', 9), sent('save', 4)] }, now).steps.map((x) => x.state), states(r));
    assert.deepStrictEqual(states(plain(), { transcript: 'read', sent: [sent('prepare', 2), sent('save', 1)] }), ['open', 'locked', 'locked']);
  });

  test('transcripts off or not found: says so and takes your confirmation, for this session and cycle only', () => {
    for (const [t, words] of [['off', /Reading transcripts is off/], ['missing', /No transcript/], ['untrusted', /not trusted/]] as const) {
      const s = stepStates(plain({ transcript: undefined }), { transcript: t }, now);
      assert.match(s.steps[0].say, words);
      assert.strictEqual(s.steps[0].confirm, true);
    }
    const confirmed = { sessionId: SID, cycle: 0, at: ago(2) };
    const s = stepStates(plain({ transcript: undefined }), { transcript: 'off', confirmed }, now);
    assert.deepStrictEqual(s.steps.map((x) => x.state), ['done', 'open', 'locked']);
    assert.match(s.steps[0].say, /confirmed by you/);
    assert.strictEqual(states(plain({ sessionId: 'another1' }), { transcript: 'off', confirmed })[0], 'open');
    const compacted = plain({ gauge: gauge({ seen: { 'pre-compact': ago(1), 'session-start': ago(1) } }) });
    assert.strictEqual(states(compacted, { transcript: 'off', confirmed })[0], 'open');
  });

  test('a notice that may have scrolled out: says it reads only the end; a hand-over makes step 1 needless', () => {
    const partial = transcript({ readSince: ago(1) });
    const s = stepStates(plain({ transcript: partial }), read, now);
    assert.match(s.steps[0].say, /only the end/);
    assert.strictEqual(s.steps[0].confirm, true);
    const later = stepStates(plain({ gauge: handed(3, { fired: [] }), transcript: partial }), read, now);
    assert.strictEqual(later.steps[0].state, 'done');
    assert.match(later.steps[0].say, /^Not needed: the role already handed over at \d\d:\d\d\.$/);
  });

  test('no window: all three locked, each naming why; an answer is refused too', () => {
    const r = role({ sessionId: undefined });
    const s = stepStates(r, read, now);
    assert.deepStrictEqual(s.steps.map((x) => x.state), ['locked', 'locked', 'locked']);
    for (const k of ['prepare', 'save', 'compact', 'message'] as const) {
      assert.match(refusal(k, r, s) ?? '', /No seat file/);
    }
  });

  test('compact keeps its refusals: no gauge state, no hand-over', () => {
    const r = plain({ gauge: undefined });
    assert.match(refusal('compact', r, stepStates(r, read, now)) ?? '', /no state/);
    const g = plain({ gauge: gauge({ fired: ['soon'] }) });
    assert.match(refusal('compact', g, stepStates(g, read, now)) ?? '', /no hand-over/);
  });

  test('work still running: the notice names it, for steps 2 and 3 only', () => {
    const r = plain({ transcript: transcript({ subAgents: [worker, { ...worker, id: 'c', title: 'Build E2' }, reviewer] }) });
    const h = holdNotice('save', r);
    assert.strictEqual(h?.message, 'The Team Lead still has 2 workers and 1 reviewer running. Let them finish first: their results would arrive after the hand-over.');
    assert.match(h?.detail ?? '', /worker: Build E1\nworker: Build E2\nreviewer: Review E1/);
    assert.match(holdNotice('compact', r)?.message ?? '', /after the compaction/);
    assert.strictEqual(holdNotice('prepare', r), undefined);
    assert.match(holdNotice('save', plain({ mergeInFlight: true }))?.message ?? '', /merge is not finished/);
    assert.strictEqual(holdNotice('save', plain()), undefined);
  });

  test('step 1\'s box: what it is doing, its state file, its reading, and that it boots again as the same role', () => {
    const state = { file: 'board/state/tl.md', inFlight: [{ text: 'Merge of lane E1 waits', line: 3 }], received: [{ text: 'From the CTO: hold the tag', line: 9 }], openChecklist: [] };
    const r = plain({ state, mergeInFlight: true, transcript: transcript({ subAgents: [worker], lastActivity: ago(0.1) }) });
    const text = considerations(r, read, 'Context: 57%.', stepStates(r, read, now), now);
    for (const part of [/Working now/, /1 worker:/, /merge in the project's checkout/, /Merge of lane E1 waits/, /hold the tag/, /Context: 57%/, /same role/]) {
      assert.match(text, part);
    }
    assert.match(considerations(plain({ transcript: undefined }), { transcript: 'off' }, '', stepStates(plain(), read, now), now), /cannot see its workers/);
  });

  test('warnings: a working window, a second hand-over, the unproven compaction', () => {
    assert.strictEqual(warnings('save', role({ gauge: handed(1), transcript: transcript({ lastActivity: ago(0.5) }) }), now).length, 2);
    assert.ok(warnings('compact', role(), now).some((x) => /[Nn]ot yet proven/.test(x)));
    assert.deepStrictEqual(warnings('prepare', role(), now), []);
  });
});

suite('compact-roleopt: the review\'s fixes', () => {
  const v27 = (over: Partial<G> = {}) => gauge({ form: 'v2.7', pct: null, ...over });
  const step = (r: RoleView, i: number, e: StepEvidence = read) => stepStates(r, e, now).steps[i];

  test('step 3 is locked while a compaction runs, or a sent one has no record yet; it reopens when not recorded', () => {
    const running = plain({ gauge: handed(3, { form: 'v2.7', cycle: 'compacting', seen: { 'pre-compact': ago(1) } }) });
    assert.strictEqual(step(running, 2).state, 'locked');
    assert.match(step(running, 2).why ?? '', /A compaction is running/);
    assert.match(refusal('compact', running, stepStates(running, read, now)) ?? '', /running/);
    const earlier = plain({ gauge: handed(3, { seen: { 'pre-compact': ago(1), 'session-start': ago(50) } }) });
    assert.strictEqual(step(earlier, 2).state, 'locked', 'the earlier gauge names no cycle');
    const waiting = plain({ gauge: handed(3) });
    const sentNow: StepEvidence = { transcript: 'read', sent: [sent('compact', 1)] };
    assert.strictEqual(step(waiting, 2, sentNow).state, 'locked');
    assert.match(step(waiting, 2, sentNow).why ?? '', /If no compaction is recorded by/);
    assert.strictEqual(step(waiting, 2, { transcript: 'read', sent: [sent('compact', 30, { outcome: 'not recorded' })] }).state, 'open');
    assert.strictEqual(step(plain({ gauge: handed(40, { form: 'v2.7', cycle: 'compacting', seen: { 'pre-compact': ago(25) } }) }), 2).state, 'open', 'twenty minutes with no boot: not recorded');
  });

  test('working is read from the transcript, whatever the gauge calls the state', () => {
    for (const activity of ['handed over', 'past the short-step line'] as const) {
      const r = plain({ activity, gauge: handed(1), transcript: transcript({ lastActivity: ago(0.2) }) });
      for (const k of ['save', 'compact'] as const) {
        assert.ok(warnings(k, r, now).some((x) => /is working now/.test(x)), `${k}, ${activity}`);
      }
      const box = considerations(r, read, '', stepStates(r, read, now), now);
      assert.match(box, /^Working now\./);
      assert.ok(box.includes(`The panel reads it as: ${activity}.`));
    }
    const quiet = plain({ activity: 'past the short-step line', transcript: transcript({ lastActivity: ago(5) }) });
    assert.match(considerations(quiet, read, '', stepStates(quiet, read, now), now), /^Quiet now\. The panel reads it as: past the short-step line\./);
    assert.ok(!warnings('save', quiet, now).some((x) => /working now/.test(x)));
  });

  test('step 1 shows its own evidence first; with only a hand-over it is not needed', () => {
    const notice = { at: ago(20), answeredAt: ago(19) };
    assert.match(step(plain({ gauge: handed(3), transcript: transcript({ notice }) }), 0).say, /^Done .*the window took the notice/);
    assert.match(step(plain({ gauge: handed(3) }), 0).say, /^Done.*the gauge gave the window its own/);
    const only = step(plain({ gauge: handed(3, { fired: [], form: 'v2.7', cycle: 'handed off' }) }), 0);
    assert.strictEqual(only.state, 'done');
    assert.match(only.say, /^Not needed: the role already handed over at \d\d:\d\d\.$/);
  });

  test('a cancelled /compact proves no notice; a logged warning still does', () => {
    assert.strictEqual(step(plain({ gauge: v27({ cycle: 'compacting', seen: { 'pre-compact': ago(0.1) } }) }), 0).state, 'open');
    assert.strictEqual(step(plain({ gauge: v27({ cycle: 'compacting', moves: [{ to: 'warned', event: 'warning', at: ago(9) }] }) }), 0).state, 'done');
  });

  test('a notice sent after the hand-over locks steps 2 and 3, with no transcript too, and ticks nothing', () => {
    const r = plain({ gauge: handed(120), transcript: undefined });
    const e: StepEvidence = { transcript: 'off', sent: [sent('prepare', 1, { outcome: 'no record expected' })] };
    assert.deepStrictEqual(states(r, { transcript: 'off' }), ['done', 'done', 'open']);
    assert.deepStrictEqual(states(r, e), ['open', 'locked', 'locked']);
    assert.strictEqual(step(r, 0, e).confirm, true);
    const confirmed = { ...e, confirmed: { sessionId: SID, cycle: 0, at: ago(0.5) } };
    assert.deepStrictEqual(states(r, confirmed), ['done', 'open', 'locked']);
    assert.match(step(r, 1, confirmed).say, /older than your newest notice/);
    // A transcript that still holds the notice before the hand-over does not tick the new cycle.
    const old = plain({ gauge: handed(120), transcript: transcript({ notice: { at: ago(130), answeredAt: ago(129) } }) });
    assert.deepStrictEqual(states(old, { transcript: 'read', sent: e.sent }), ['open', 'locked', 'locked']);
    // Handed over since it was sent: it locks nothing.
    assert.deepStrictEqual(states(plain({ gauge: handed(0.2) }), { transcript: 'read', sent: e.sent }), ['done', 'done', 'open']);
  });

  test('with no transcript, steps 2 and 3 say that running work cannot be seen', () => {
    const r = plain({ gauge: handed(3), transcript: undefined });
    for (const k of ['save', 'compact'] as const) {
      const h = holdNotice(k, r);
      assert.match(h?.message ?? '', /cannot see whether the Team Lead still has workers or reviewers running/);
      assert.match(h?.message ?? '', /Check the window first/);
    }
    for (const i of [1, 2]) {
      assert.match(step(r, i, { transcript: 'off' }).note ?? '', /cannot see whether workers or reviewers still run/);
    }
    assert.doesNotMatch(step(plain({ gauge: handed(3) }), 1).note ?? '', /cannot see/);
  });

  test('a done step 2 says how long ago; an old hand-over, or work since, asks for a new save first', () => {
    const fresh = stepStates(plain({ gauge: handed(5) }), read, now);
    assert.match(fresh.steps[1].say, /hand-over recorded at \d\d:\d\d \(5 min ago\)/);
    assert.strictEqual(fresh.steps[1].note, 'The gauge gives the role no further reminder once a hand-over is recorded.');
    assert.strictEqual(fresh.steps[2].say, 'Not done.');
    const old = plain({ gauge: handed(45) });
    assert.match(step(old, 2).say, /^The hand-over was recorded 45 min ago\. Save again \(step 2\)/);
    assert.match(warnings('compact', old, now)[0], /Save again/);
    const worked = plain({ gauge: handed(10), transcript: transcript({ lastActivity: ago(3) }) });
    assert.match(step(worked, 2).say, /^The Team Lead has worked since its hand-over\. Save again/);
    assert.match(warnings('compact', worked, now)[0], /worked since/);
    assert.strictEqual(step(plain({ gauge: handed(10), transcript: transcript({ lastActivity: ago(9.5) }) }), 2).say, 'Not done.', 'its closing words are not new work');
  });

  test('a committed state file whose push cannot be checked: the CEO may confirm it, for that commit and hand-over', () => {
    for (const [status, words] of [['no-remote', /no remote/], ['no-upstream', /no upstream/], ['detached', /detached HEAD/]] as const) {
      const r = plain({ gauge: handed(3), stateCommit: { ...commit(status), commit: 'abc' } });
      const open = step(r, 1);
      assert.strictEqual(open.state, 'open');
      assert.strictEqual(open.confirm, true, status);
      assert.match(open.say, words);
      const pushed = { sessionId: SID, handedOffAt: ago(3), commit: 'abc', at: ago(1) };
      const s = stepStates(r, { transcript: 'read', pushed }, now);
      assert.deepStrictEqual(s.steps.map((x) => x.state), ['done', 'done', 'open']);
      assert.match(s.steps[1].say, /the push is confirmed by you/);
      for (const other of [{ ...pushed, commit: 'def' }, { ...pushed, handedOffAt: ago(30) }, { ...pushed, sessionId: 'other' }]) {
        assert.strictEqual(step(r, 1, { transcript: 'read', pushed: other }).state, 'open');
      }
    }
    for (const status of ['uncommitted', 'unpushed', 'missing', 'ignored'] as const) {
      const s = step(plain({ gauge: handed(3), stateCommit: { ...commit(status), commit: 'abc' } }), 1, { transcript: 'read', pushed: { sessionId: SID, handedOffAt: ago(3), commit: 'abc', at: ago(1) } });
      assert.strictEqual(s.state, 'open', status);
      assert.strictEqual(s.confirm, undefined, status);
      assert.match(s.say, /ask the Team Lead to/, status);
    }
    assert.match(step(plain({ gauge: handed(3), stateCommit: commit('ignored') }), 1).say, /git ignores board\/state\/tl\.md/);
  });

  test('a message may not be /compact or /clear; a Team Lead\'s notice asks it to drain', () => {
    for (const bad of ['/compact', '  /Clear', '/compact keep the plan']) {
      assert.ok(isCompactOrClear(bad), bad);
    }
    for (const fine of ['please /compact', '/compact-roleopt', '/clearance', 'hello']) {
      assert.ok(!isCompactOrClear(fine), fine);
    }
    for (const form of ['earlier', 'v2.7'] as const) {
      const tl = prepareText(60, { form }, 'tl');
      assert.match(tl, /Start no new worker or reviewer\. Let the running ones finish, or ask them to wind down/);
      assert.ok(isPrepareNotice(tl) && !/\n/.test(tl));
      assert.doesNotMatch(prepareText(60, { form }, 'cto'), /worker/);
    }
  });
});

suite('compact-roleopt: the last review\'s fixes', () => {
  const step = (r: RoleView, i: number, e: StepEvidence = read) => stepStates(r, e, now).steps[i];
  const stateOf = async (body: string) => {
    const root = tmp('state');
    fs.mkdirSync(path.join(root, 'board', 'state'), { recursive: true });
    fs.writeFileSync(path.join(root, 'board', 'state', 'tl.md'), body);
    try {
      return await readStateFile(root, 'tl');
    } finally {
      cleanup(root);
    }
  };
  const box = (state: RoleView['state']) => {
    const r = plain({ state });
    return considerations(r, read, '', stepStates(r, read, now), now);
  };

  test('work in flight under a sub-heading is read, up to the next section', async () => {
    const s = await stateOf('## Work in flight\n\n### Benchmark\n\n- A plan waits.\n\n#### Later\n\n- A second one.\n\n## Messages received\n\n- None.\n\n## Notes\n\n- Not work.\n');
    assert.deepStrictEqual(s?.inFlight.map((x) => x.text), ['A plan waits.', 'A second one.']);
    assert.deepStrictEqual(s?.received, []);
    assert.match(box(s), /lists as in flight .*\(2\)/);
    assert.match(box(s), /lists no message as not handled/);
  });

  test('a section with words and no list item is never called empty', async () => {
    const s = await stateOf('## Work in flight\n\n### Benchmark\n\nThe run waits for a grant.\n\n## Messages received\n\nOne from the CTO, not answered.\n');
    assert.match(box(s), /has text under Work in flight that the panel did not read as a list/);
    assert.match(box(s), /has text under Messages received that the panel did not read as a list/);
    assert.doesNotMatch(box(s), /lists nothing|lists no message/);
    assert.match(box(await stateOf('## Work in flight\n\nNone.\n\n## Messages received\n\n- None.\n')), /lists nothing in flight/);
  });

  test('words above a list are not dropped without a word', async () => {
    const s = await stateOf('## Work in flight\n\nThe run waits for a grant.\n\n- A plan waits.\n');
    assert.match(box(s), /lists as in flight .*\(1\):\n  A plan waits\.\nThe section Work in flight also has text outside the list: read it there\./);
  });

  test('a list of only "None." with words under it is not called empty', async () => {
    const s = await stateOf('## Messages received\n\n- None.\n\nOne from the CTO, not answered.\n');
    assert.match(box(s), /has text under Messages received that the panel did not read as a list/);
    assert.doesNotMatch(box(s), /lists no message|section Messages received/);
  });

  test('blank lines, comments, rules, a plain "None." and continuation lines are not words outside the list', async () => {
    const s = await stateOf('## Work in flight\n\n<!-- one line -->\n<!--\nover several lines\n-->\nNone.\n\n- A plan waits,\n  for a grant.\n\n  Still the same item.\n\n---\n\n## Messages received\n\n<!--\nhow to fill this in\n-->\n- None.\n');
    assert.doesNotMatch(box(s), /outside the list|did not read as a list/);
    assert.match(box(s), /lists no message as not handled/);
  });

  test('a notice copied and never pasted stops locking once it is not recorded, where the transcript is read', () => {
    const r = plain({ gauge: handed(40) });
    const late = sent('prepare', 25, { outcome: 'not recorded', via: 'the clipboard' });
    assert.deepStrictEqual(states(r, { transcript: 'read', sent: [late] }), ['done', 'done', 'open']);
    assert.deepStrictEqual(states(r, { transcript: 'read', sent: [{ ...late, outcome: 'waiting' }] }), ['open', 'locked', 'locked']);
    assert.deepStrictEqual(states(plain({ gauge: handed(40), transcript: undefined }), { transcript: 'off', sent: [late] }), ['open', 'locked', 'locked']);
    const pasted = plain({ gauge: handed(40), transcript: transcript({ notice: { at: ago(24) } }) });
    assert.deepStrictEqual(states(pasted, { transcript: 'read', sent: [late] }), ['open', 'locked', 'locked']);
    const cut = plain({ gauge: handed(40), transcript: transcript({ readSince: ago(10) }) });
    assert.deepStrictEqual(states(cut, { transcript: 'read', sent: [late] }), ['open', 'locked', 'locked']);
  });

  test('a step is never said to be sent: copied or typed, and step 3 says when it opens again', () => {
    for (const [via, word] of [['the clipboard', 'Copied'], ["terminal 'tl'", 'Typed']]) {
      const c = step(plain({ gauge: handed(3) }), 2, { transcript: 'read', sent: [sent('compact', 1, { via })] });
      assert.match(c.say, new RegExp(`^${word} at \\d\\d:\\d\\d; waiting`));
      assert.match(c.why ?? '', new RegExp(`^${word} at \\d\\d:\\d\\d\\. If no compaction is recorded by \\d\\d:\\d\\d, step 3 opens again\\.$`));
      const rest = stepStates(plain({ gauge: handed(3) }), { transcript: 'read', sent: [sent('prepare', 1, { via }), sent('save', 1, { via })] }, now);
      assert.doesNotMatch(JSON.stringify(rest), /\bsent\b/i);
    }
  });

  test('advice to save again is not followed by "Not done."', () => {
    assert.match(step(plain({ gauge: handed(45) }), 2).say, /before you compact\.$/);
  });
});

suite('event text', () => {
  test('a new record: title, its facts and first paragraph', () => {
    const out = fromNewRecord('---\nverdict: FAIL\nmust_fix: [1]\n---\n# Review of lane X: FAIL\n\nOne block is still silent.\nIt needs a test.\n\n## More\n');
    assert.deepStrictEqual(out, ['Review of lane X: FAIL', 'verdict: FAIL; must fix: [1]', 'One block is still silent. It needs a test.']);
  });

  test('a changed record: only the prose lines the diff added', () => {
    const diff = '+++ b/x.md\n@@ -1 +1,3 @@\n+## Heading\n+| a | b |\n+- 2026-12-15: Lane E1 merged.\n-old line\n';
    assert.deepStrictEqual(addedLines(diff), ['2026-12-15: Lane E1 merged.']);
  });

  test('the summary prompt holds only the subject, the files and the record text', () => {
    const p = summaryPrompt({ id: '1', at: 0, kind: 'Review', from: 'reviewers', to: 'tl', what: 'Record the review', commit: 'abc', files: ['board/reviews/x.md'] }, { eventId: '1', short: '', long: ['line one'], from: [] });
    assert.match(p, /Commit subject: Record the review/);
    assert.match(p, /line one$/);
  });
});

suite('view data', () => {
  test('a role card carries the gauge lines and no full session id', () => {
    const c = roleCard(role());
    assert.strictEqual(c.soonAt, 55);
    assert.strictEqual(c.lineAt, 60);
    assert.strictEqual(c.session, '33333333');
  });

  test('a hand-over line of 60: the 55% line for high-volume work rides on the notice mark, no third mark', () => {
    const c = roleCard(role());
    assert.strictEqual(c.heavyAt, undefined);
    assert.deepStrictEqual(c.marks.map((m) => [m.kind, m.at]), [['soon', 55], ['line', 60]]);
    assert.match(c.marks[0].label, /^55%: .*start no long step and no high-volume task/);
    assert.strictEqual(c.past, 'Past 55%: start no long step and no high-volume task');
    assert.strictEqual(c.tokens, 'The reading gives no token count, only the percentage');
  });

  test('a hand-over line of 65: three marks, each with its words, and the line passed is said', () => {
    const g = { form: 'earlier' as const, pct: 57, usedTokens: 551190, capacity: { window: 967000, source: 'legacy' }, handedOff: false, fired: [], alarm: false, seen: {}, src: { file: 'g' } };
    const c = roleCard(role({ handOffAt: 65, gauge: g as RoleView['gauge'] }));
    assert.strictEqual(c.heavyAt, 55);
    assert.deepStrictEqual(c.marks.map((m) => [m.kind, m.at]), [['heavy', 55], ['soon', 60], ['line', 65]]);
    assert.match(c.marks[0].label, /start no high-volume task/);
    assert.match(c.marks[2].label, /hand over now \(\/atrio-tl-oldtonew\)/);
    assert.strictEqual(c.past, 'Past 55%: start no high-volume task');
    assert.strictEqual(c.tokens, '551k of 967k tokens in use');
    assert.strictEqual(roleCard(role({ handOffAt: 65, gauge: { ...g, pct: 61 } as RoleView['gauge'] })).past, 'Past 60%: start no long step');
    assert.strictEqual(roleCard(role({ handOffAt: 65, gauge: { ...g, pct: 50 } as RoleView['gauge'] })).past, undefined);
  });

  test('the high-volume line can move or be turned off', () => {
    assert.strictEqual(roleCard(role({ handOffAt: 65 }), 50).heavyAt, 50);
    assert.strictEqual(roleCard(role({ handOffAt: 65 }), 0).heavyAt, undefined);
    assert.deepStrictEqual(roleCard(role({ handOffAt: 65 }), 0).marks.map((m) => m.kind), ['soon', 'line']);
    assert.doesNotMatch(roleCard(role(), 0).marks[0].label, /high-volume/);
  });

  test('a Board card\'s estimate and cost as numbers, only when the text gives one plainly', () => {
    assert.strictEqual(tokenCount('120k central, 180k buffered'), 120_000);
    assert.strictEqual(tokenCount('20M central, 30M ceiling'), 20_000_000);
    assert.strictEqual(tokenCount('1.5M'), 1_500_000);
    assert.strictEqual(tokenCount('120,000'), 120_000);
    assert.strictEqual(tokenCount('about 90,000 tokens'), 90_000);
    assert.strictEqual(tokenCount('P1 level, granted on 2026-12-15'), undefined);
    assert.strictEqual(tokenCount(undefined), undefined);
  });

  test('tokens on hover: short numbers, and no guessed window', () => {
    assert.strictEqual(shortTokens(520000), '520k');
    assert.strictEqual(shortTokens(1_000_000), '1M');
    assert.strictEqual(shortTokens(1_250_000), '1.25M');
    assert.strictEqual(tokensText(52, 520000, 1_000_000), '520k of 1M tokens in use');
    assert.match(tokensText(52, 520000, undefined) ?? '', /^520k tokens in use; the reading gives no window size/);
    assert.strictEqual(tokensText(null, 520000, 1_000_000), undefined);
  });

  test('view data is bounded: long text is cut, old briefs counted, not sent', () => {
    const briefs = Array.from({ length: 9 }, (_, i) => ({ id: `b-${i}`, title: 't', accepted: false, consult: false, lanes: [], src: { file: 'f' } }));
    const snap = {
      ok: true, builtAt: 0, project: { name: 'p', root: '/x', prefix: 'atrio', integrationBranch: 'main' }, trusted: true,
      roles: [{ ...role(), transcript: { found: true, messages: [{ who: 'assistant' as const, text: 'x'.repeat(9000) }], subAgents: [], recentSubAgentFiles: 0, compactions: 0 } }],
      needs: [], glossary: [], board: [], briefs, backlog: [], backlogTotal: 0, activity: [], timeline: { days: [], rows: [], source: 'board' as const }, worktrees: [], warnings: [],
    } as Snapshot;
    const v = toView(snap, [], { claudePanelLink: false, modelSummaries: false, readTranscripts: true, delivery: 'ask' } as never);
    assert.strictEqual(v.inFlight.length, 6);
    assert.strictEqual(v.inFlightMore, 3);
    assert.strictEqual(v.inFlight[0].id, 'b-8');
    assert.ok(v.roles[0].messages[0].text.length < 4100);
    assert.ok(!JSON.stringify(v).includes('"/x"'), 'the root path is not sent to the webview');
  });
});
