// The two gauge forms. The v2.7 fixture (test/fixtures/gauge-v27) is shaped as roleopt_gauge.py v2.7 writes its state
// (_run_core: `lines`, `reading`, `capacity`, `cycle`) and its event log (_append: one JSON object a line, keys sorted,
// with at, event, from, to, reading, lines, detail), taken from a run of the gauge's own cycle test harness
// (test_roleopt_cycle.py) with the times and paths made neutral. It holds a gate 4 refusal and a compaction tried
// twice, neither of which is a move.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { gaugeForm, parseGauge, readGauge, readMoves } from '../../src/data/gauge';
import { activityOf } from '../../src/data/snapshot';
import { prepareText } from '../../src/actions/stepRules';
import { activityLabel, roleCard } from '../../src/views/viewModel';
import { crossedTokens, groupedTokens, namedMarks } from '../../src/views/gaugeLines';
import { GaugeReading, RoleView } from '../../src/data/types';
import { FIXTURES, cleanup, tmp } from '../helpers';

const DIR = path.join(FIXTURES, 'gauge-v27');
const SID = 'v27aaaaa-0000-4000-8000-000000000001';
const STATE = JSON.parse(fs.readFileSync(path.join(DIR, `${SID}.json`), 'utf8')) as Record<string, unknown>;
const EARLIER = { pct: 57, reading: { used: 551190, at: 1797634000 }, capacity: { window: 967000, compacts_at: 65, source: 'legacy' }, fired: ['soon'], handed_off: false, seen: {} };
const PERCENT = /\b(55|60|65) ?%/;
const ANY_PERCENT = /\d ?%/;
const clockOf = (iso: string) => {
  const d = new Date(Date.parse(iso));
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function v27(over: Record<string, unknown> = {}): GaugeReading {
  const g = parseGauge({ ...STATE, ...over }, 'gauge state v27aaaaa');
  assert.ok(g);
  return g;
}

function role(g: GaugeReading | undefined, over: Partial<RoleView> = {}): RoleView {
  return {
    seat: 'tl',
    kind: 'tl',
    skill: 'demo-tl',
    label: 'Team Lead',
    sessionId: SID,
    handOffAt: 60,
    oldtonew: 'demo-tl-oldtonew',
    activity: 'idle',
    status: '',
    gauge: g,
    ...over,
  };
}

const agents = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `a${i}`, kind: 'worker' as const, title: `Lane ${i} worker`, background: true, src: { file: 'transcript (this machine)' } }));
const transcript = (subs: number, lastActivity = 0) => ({ found: true, lastActivity, messages: [], subAgents: agents(subs), recentSubAgentFiles: subs, compactions: 1 });

suite('the gauge: both forms', () => {
  test('which form: lines in tokens or a cycle state make v2.7; a percent alone is the earlier gauge', () => {
    assert.strictEqual(gaugeForm(STATE), 'v2.7');
    assert.strictEqual(gaugeForm(EARLIER), 'earlier');
    assert.strictEqual(gaugeForm({ cycle: 'booting', role: 'demo-tl' }), 'v2.7', 'a first boot, before any reading');
    assert.strictEqual(gaugeForm({ cycle: 'something else', pct: 3 }), 'earlier');
    assert.strictEqual(parseGauge(EARLIER, 'x')?.form, 'earlier');
    assert.strictEqual(parseGauge(EARLIER, 'x')?.pct, 57);
  });

  test('a v2.7 state: the lines and the reading in tokens, the cycle, and no percent', () => {
    const g = v27();
    assert.strictEqual(g.form, 'v2.7');
    assert.strictEqual(g.pct, null);
    assert.deepStrictEqual(g.lines, { warning: 508550, handOver: 558550, compaction: 594550, setting: 628550, gap: 34000, belowFloor: false });
    assert.strictEqual(g.usedTokens, 160000);
    assert.strictEqual(g.cycle, 'working');
    assert.strictEqual(g.capacity?.window, 967000);
    assert.strictEqual(g.staleReading, undefined);
    assert.strictEqual(g.handedOff, false);
  });

  test('a reading from before a compaction is not the window\'s context now: compacting, or booting after it', () => {
    assert.strictEqual(v27({ cycle: 'compacting' }).staleReading, true);
    const seen = { 'pre-compact': 100, 'session-start': 200 };
    assert.strictEqual(v27({ cycle: 'booting', seen, reading: { used: 558551, at: 90 } }).staleReading, true);
    assert.strictEqual(v27({ cycle: 'booting', seen, reading: { used: 140000, at: 210 } }).staleReading, undefined, 'read again after the boot');
    assert.strictEqual(v27({ cycle: 'booting', seen: { 'session-start': 200 }, reading: { used: 9, at: 90 } }).staleReading, undefined, 'a resume, not a compaction');
  });

  test('the event log: the cycle\'s moves in order, each with its time; a refusal and a second try are not moves', async () => {
    const g = await readGauge(DIR, SID);
    assert.ok(g?.moves);
    assert.deepStrictEqual(g.moves.map((m) => m.to), ['booting', 'working', 'warned', 'at the line', 'handed off', 'compacting', 'booting', 'working']);
    assert.deepStrictEqual(g.moves.map((m) => m.event), ['boot', 'booted', 'warning', 'hand-over line', 'handed-off', 'compaction', 'session-start', 'booted']);
    assert.strictEqual(g.moves[4].at, Date.parse('2026-12-18T22:57:12Z'));
    assert.strictEqual(g.moves[0].from, undefined, 'the first boot has no state before it');
    assert.strictEqual(g.moves[2].reading, 508551);
    assert.strictEqual(g.movesNote, undefined);
    assert.strictEqual(g.eventsSrc?.file, 'gauge event log v27aaaaa');
    assert.ok(!JSON.stringify(g).includes(DIR), 'no machine path in the reading');
  });

  test('the event log read is bounded and forgiving: missing, cut short, odd lines, the gauge\'s own spacing', async () => {
    const dir = tmp('v27-log-');
    try {
      const missing = await readMoves(path.join(dir, 'none.events.jsonl'));
      assert.deepStrictEqual(missing.moves, []);
      assert.match(missing.note ?? '', /No event log/);

      const file = path.join(dir, 'x.events.jsonl');
      fs.writeFileSync(
        file,
        '{"at": "2026-12-18T22:50:00Z", "detail": {}, "event": "warning", "from": "working", "lines": null, "reading": 508551, "to": "warned"}\n' +
          '[1, 2]\n' +
          '{"at": "2026-12-18T22:50:00Z", "detail": {"by": "warning"}, "event": "unexpected", "from": "booting", "to": "warned"}\n' +
          '{"at": "2026-12-18T22:57:12Z", "detail": {}, "event": "handed-off", "from": "warned", "to": "handed off"}\n' +
          '{"at": "2026-12-18T22:58:40Z", "event": "compac',
      );
      const cut = await readMoves(file);
      assert.deepStrictEqual(cut.moves.map((m) => m.to), ['warned', 'handed off'], 'the unexpected line repeats a move');
      assert.match(cut.note ?? '', /2 lines of the log could not be read/);

      // A long log: only its end is read, and the first line of that end, cut, is dropped.
      const line = (i: number) => JSON.stringify({ at: `2026-12-18T22:${String(i % 60).padStart(2, '0')}:00Z`, event: 'warning', from: i % 2 ? 'warned' : 'working', to: i % 2 ? 'working' : 'warned', detail: {} });
      fs.writeFileSync(file, Array.from({ length: 2000 }, (_, i) => line(i)).join('\n') + '\n');
      const long = await readMoves(file, 4096);
      assert.strictEqual(long.moves.length, 8);
      assert.match(long.note ?? '', /end of a long log/);
      assert.doesNotMatch(long.note ?? '', /could not be read/, 'the cut first line is dropped, not counted');
    } finally {
      cleanup(dir);
    }
  });

  test('marks: the gauge\'s own lines by name, placed by tokens over the window; the hover gives name and tokens', () => {
    const c = roleCard(role(v27()));
    assert.strictEqual(c.form, 'v2.7');
    assert.deepStrictEqual(c.marks.map((m) => m.kind), ['soon', 'line', 'compaction', 'setting']);
    assert.deepStrictEqual(c.marks.map((m) => m.label), [
      'the short-step line: 508,550 tokens',
      'the hand-over line: 558,550 tokens',
      'the compaction point: 594,550 tokens',
      'the auto-compact setting: 628,550 tokens',
    ]);
    assert.deepStrictEqual(c.marks.map((m) => m.at), [52.6, 57.8, 61.5, 65]);
    assert.strictEqual(c.readingText, '160k tokens');
    assert.strictEqual(c.pct, 16.5, 'a place on the bar, for its fill only');
    assert.strictEqual(c.past, undefined);
    assert.strictEqual(groupedTokens(330000), '330,000');
  });

  test('no percent is printed for a v2.7 seat, and atrio.heavyWorkAt does not apply to it', () => {
    for (const used of [160000, 520000, 560000, 600000, 640000]) {
      const c = roleCard(role(v27({ reading: { used, at: 1797634260 } })), 50);
      const printed = JSON.stringify({ ...c, marks: c.marks.map((m) => ({ ...m, at: undefined })), pct: undefined, soonAt: undefined, lineAt: undefined });
      assert.doesNotMatch(printed, ANY_PERCENT, printed);
      assert.strictEqual(c.heavyAt, undefined);
      assert.ok(!c.marks.some((m) => m.kind === 'heavy'));
    }
    assert.match(roleCard(role(v27())).lineText, /^The hand-over line at 558,550 tokens; the short-step line at 508,550 tokens/);
  });

  test('the line passed is named under the bar', () => {
    const at = (used: number) => roleCard(role(v27({ reading: { used, at: 1797634260 } }))).past;
    assert.strictEqual(at(500000), undefined);
    assert.strictEqual(at(520000), 'Past the short-step line: start no long step');
    assert.strictEqual(at(560000), 'Past the hand-over line: hand over at the next safe step (/demo-tl-oldtonew)');
    assert.match(at(600000) ?? '', /^Past the compaction point/);
    assert.strictEqual(roleCard(role(v27({ cycle: 'compacting', reading: { used: 600000, at: 1 } }))).past, undefined, 'no current reading, no line passed');
    assert.strictEqual(crossedTokens(undefined, namedMarks(v27().lines, 967000, 'x')), undefined);
  });

  test('with no current reading, the cycle\'s word takes the reading\'s place', () => {
    const c = roleCard(role(v27({ cycle: 'compacting' })));
    assert.strictEqual(c.pct, null);
    assert.strictEqual(c.readingText, undefined);
    assert.strictEqual(c.noReadingText, 'compacting');
    assert.match(c.gaugeHead ?? '', /^No reading since the compaction/);
    const first = roleCard(role(parseGauge({ cycle: 'booting', role: 'demo-tl' }, 'g')));
    assert.deepStrictEqual(first.marks, []);
    assert.strictEqual(first.noReadingText, 'booting');
    assert.match(first.lineText, /^No lines yet/);
  });

  test('the role\'s tab gets the form and the cycle\'s last moves', async () => {
    const g = await readGauge(DIR, SID);
    const c = roleCard(role(g));
    assert.match(c.formText ?? '', /^v2\.7 gauge/);
    assert.strictEqual(c.cycleWord, 'working');
    assert.deepStrictEqual(c.moves?.slice(4).map((m) => m.word), ['handed off', 'compacting', 'booting', 'working']);
    assert.deepStrictEqual(c.moves?.map((m) => m.word).slice(2, 4), ['past the short-step line', 'at the hand-over line']);
    assert.strictEqual(c.movesSrc?.file, 'gauge event log v27aaaaa');
    const old = roleCard(role(parseGauge(EARLIER, 'g')));
    assert.strictEqual(old.form, 'earlier');
    assert.match(old.formText ?? '', /^earlier gauge/);
    assert.strictEqual(old.lineText, '60% (notice at 55%)');
    assert.strictEqual(old.moves, undefined);
  });

  test('activity from the cycle: past the short-step line, at the hand-over line, handed over, compacting, booting', async () => {
    const g = (await readGauge(DIR, SID)) as GaugeReading;
    const now = Date.parse('2026-12-18T23:20:00Z');
    const act = (cycle: string, over: Partial<RoleView> = {}) => activityOf(role({ ...g, cycle: cycle as GaugeReading['cycle'] }, { kind: 'cto', label: 'CTO', ...over }), now, 90);
    assert.strictEqual(act('warned').activity, 'past the short-step line');
    assert.strictEqual(act('at the line').activity, 'at the hand-over line');
    const handed = act('handed off');
    assert.strictEqual(handed.activity, 'handed over');
    assert.strictEqual(handed.status, `Handed over in place at ${clockOf('2026-12-18T22:57:12Z')}; the compaction comes next.`);
    assert.strictEqual(act('compacting').activity, 'compacting');
    assert.match(act('booting').status, new RegExp(`^Booting at ${clockOf('2026-12-18T23:02:03Z')}`));
    assert.strictEqual(act('working', { transcript: transcript(0, now - 10_000) }).activity, 'working');
    assert.strictEqual(act('working', { transcript: transcript(0, now - 600_000) }).activity, 'idle');
    assert.strictEqual(act('working', { kind: 'tl', transcript: transcript(2, now - 600_000) }).activity, 'supervising');
    assert.strictEqual(activityOf(role({ ...g, fault: { why: 'cap' } }), now, 90).activity, 'gauge fault', 'a fault still outranks the cycle');
  });

  test('a Team Lead past the short-step line with live sub-agents is draining them', async () => {
    const g = (await readGauge(DIR, SID)) as GaugeReading;
    const now = Date.parse('2026-12-18T23:20:00Z');
    for (const cycle of ['warned', 'at the line'] as const) {
      const r = role({ ...g, cycle }, { transcript: transcript(2, now - 5_000) });
      const a = activityOf(r, now, 90);
      assert.strictEqual(a.activity, 'draining');
      assert.strictEqual(activityLabel({ ...r, activity: a.activity }), 'draining 2 sub-agents');
    }
    const one = role({ ...g, cycle: 'warned' }, { transcript: transcript(1) });
    assert.strictEqual(activityLabel({ ...one, activity: activityOf(one, now, 90).activity }), 'draining 1 sub-agent');
    const none = role({ ...g, cycle: 'warned' }, { transcript: transcript(0) });
    assert.strictEqual(activityOf(none, now, 90).activity, 'past the short-step line');
  });

  test('the Prepare step names the line for a v2.7 seat, and keeps its percent for the earlier form', () => {
    const t = prepareText(60, v27());
    assert.doesNotMatch(t, ANY_PERCENT);
    assert.match(t, /short-step line/);
    assert.match(prepareText(60), /^Manual 55% step from the CEO/);
    assert.match(prepareText(60, parseGauge(EARLIER, 'g')), /^Manual 55% step/);
    assert.doesNotMatch(prepareText(60, v27()), PERCENT);
  });
});
