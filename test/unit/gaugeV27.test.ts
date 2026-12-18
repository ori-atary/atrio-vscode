// The two gauge forms. The v2.7 fixture (test/fixtures/gauge-v27) is shaped as roleopt_gauge.py v2.7 writes its state
// (_run_core: `lines`, `reading`, `capacity`, `cycle`) and its event log (_append: one JSON object a line, keys sorted,
// with at, event, from, to, reading, lines, detail), taken from a run of the gauge's own cycle test harness
// (test_roleopt_cycle.py) with the times and paths made neutral. It holds a gate 4 refusal and a compaction tried
// twice, neither of which is a move.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { agoText, gaugeForm, parseGauge, readGauge, readMoves, whenText } from '../../src/data/gauge';
import { activityOf } from '../../src/data/snapshot';
import { prepareText } from '../../src/actions/stepRules';
import { activityLabel, roleCard, windowSize } from '../../src/views/viewModel';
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
    assert.match(act('booting').note ?? '', new RegExp(`^booted at ${clockOf('2026-12-18T23:02:03Z')} \\(18 min ago\\)`), 'a boot 18 minutes old with no end on record');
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

suite('the gauge: fix round 1', () => {
  const NOW_ = Date.parse('2026-12-18T23:20:00Z');
  const bootAt = (msAgo: number) => [{ at: NOW_ - msAgo, event: 'session-start', from: 'compacting' as const, to: 'booting' as const }];
  const booting = (msAgo: number, readAgo: number | undefined, over: Record<string, unknown> = {}) => {
    const g = v27({ cycle: 'booting', seen: { prompt: (NOW_ - 60_000) / 1000 }, reading: readAgo === undefined ? undefined : { used: 140000, at: (NOW_ - readAgo) / 1000 }, ...over });
    g.moves = bootAt(msAgo);
    return g;
  };

  test('a boot the gauge never saw end is not "booting" for hours: the transcript\'s word, and the boot\'s age said', () => {
    const a = activityOf(role(booting(7 * 3600_000, 60_000), { transcript: transcript(0, NOW_ - 600_000) }), NOW_, 90);
    assert.strictEqual(a.activity, 'idle');
    assert.match(a.note ?? '', /^booted at (\d+ [A-Z][a-z]{2} )?\d\d:\d\d \(7 h ago\); the gauge has no record of the boot ending$/);
    const busy = activityOf(role(booting(7 * 3600_000, 60_000), { transcript: transcript(0, NOW_ - 5_000) }), NOW_, 90);
    assert.strictEqual(busy.activity, 'working');
    const sup = activityOf(role(booting(7 * 3600_000, undefined), { transcript: transcript(2, NOW_ - 600_000) }), NOW_, 90);
    assert.strictEqual(sup.activity, 'supervising', 'old enough on its own, with no reading since');
    assert.match(sup.note ?? '', /no record of the boot ending/);
  });

  test('a reading after the boot began, in a quiet window: the boot\'s turn has ended', () => {
    const a = activityOf(role(booting(5 * 60_000, 2 * 60_000), { transcript: transcript(0, NOW_ - 120_000) }), NOW_, 90);
    assert.strictEqual(a.activity, 'idle');
    assert.match(a.note ?? '', /\(5 min ago\); the gauge has no record of the boot ending/);
  });

  test('a boot in progress still reads "booting", with no note', () => {
    const a = activityOf(role(booting(3 * 60_000, 20_000), { transcript: transcript(0, NOW_ - 10_000) }), NOW_, 90);
    assert.strictEqual(a.activity, 'booting');
    assert.strictEqual(a.note, undefined);
    assert.strictEqual(activityOf(role(booting(2 * 60_000, undefined)), NOW_, 90).activity, 'booting');
  });

  test('times older than today carry the date', () => {
    const now = new Date(2026, 11, 18, 23, 20).getTime();
    assert.strictEqual(whenText(new Date(2026, 11, 18, 15, 49).getTime(), now), '15:49');
    assert.strictEqual(whenText(new Date(2026, 11, 17, 15, 49).getTime(), now), '17 Dec 15:49');
    assert.strictEqual(whenText(new Date(2025, 11, 17, 15, 49).getTime(), now), '17 Dec 2025 15:49');
    assert.strictEqual(agoText(now - 7 * 3600_000, now), '7 h ago');
    const a = activityOf(role(booting(30 * 3600_000, undefined)), NOW_, 90);
    assert.match(a.note ?? '', /^booted at \d+ [A-Z][a-z]{2} \d\d:\d\d \(30 h ago\)/);
  });

  test('a resume keeps a valid reading: stale only when older than the last compaction', () => {
    const g = v27({ cycle: 'booting', seen: { 'pre-compact': 1000, 'session-start': 9000 }, reading: { used: 140000, at: 5000 } });
    assert.strictEqual(g.staleReading, undefined);
    assert.strictEqual(roleCard(role(g)).readingText, '140k tokens');
    assert.strictEqual(v27({ cycle: 'booting', seen: { 'pre-compact': 6000, 'session-start': 9000 }, reading: { used: 558551, at: 5000 } }).staleReading, true);
  });

  test('a window that has handed over is not told to hand over: both forms', () => {
    const at = new Date(2026, 11, 18, 22, 57).getTime();
    const g = v27({ cycle: 'handed off', handed_off: true, handed_off_at: at / 1000, reading: { used: 560000, at: at / 1000 } });
    const c = roleCard(role(g));
    assert.match(c.past ?? '', /^Handed over at (\d+ [A-Z][a-z]{2} )?22:57; the compaction comes next$/);
    assert.doesNotMatch(c.past ?? '', /hand over at the next safe step/);
    const old = parseGauge({ ...EARLIER, pct: 61, handed_off: true, handed_off_at: at / 1000 }, 'g');
    const e = roleCard(role(old));
    assert.match(e.past ?? '', /^Handed over at .*22:57; the compaction comes next$/);
    assert.doesNotMatch(e.past ?? '', /hand over now/);
    assert.strictEqual(roleCard(role(parseGauge({ ...EARLIER, pct: 61 }, 'g'))).past, 'Past 60%: hand over now (/demo-tl-oldtonew)');
  });

  test('the earlier form keeps its old wording; the v2.7 bar is a meter in tokens', () => {
    assert.strictEqual(windowSize({ window: 400000, source: 'project' }), '400k tokens, from project');
    assert.match(windowSize({ window: 400000, source: 'project' }, 'v2.7') ?? '', /autocompact setting/);
    const c = roleCard(role(v27()));
    assert.strictEqual(c.meterMax, 967000);
    assert.strictEqual(c.meterNow, 160000);
  });

  test('a v2.7 state with lines but no cycle is read as v2.7, by its token reading, not as a boot with no reading', () => {
    const g = parseGauge({ ...STATE, cycle: undefined, seen: { 'session-start': (NOW_ - 60_000) / 1000 } }, 'g') as GaugeReading;
    assert.strictEqual(g.form, 'v2.7');
    const a = activityOf(role(g, { transcript: transcript(0, NOW_ - 600_000) }), NOW_, 90);
    assert.strictEqual(a.activity, 'idle');
    assert.doesNotMatch(a.status, /no reading yet/);
    assert.strictEqual(roleCard(role(g)).readingText, '160k tokens');
  });
});

suite('the gauge: fix round 2, the boot\'s start', () => {
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  const ev = (msAgo: number, event: string, from: string | null, to: string) => JSON.stringify({ at: iso(now - msAgo), detail: {}, event, from, to });
  const quiet = { found: true, lastActivity: now - 600_000, messages: [], subAgents: [], recentSubAgentFiles: 0, compactions: 0 };
  const busy = { ...quiet, lastActivity: now - 5_000 };

  test('a resume during a boot starts the boot again, as the gauge\'s boot_log takes it, though it is no move', async () => {
    const dir = tmp('v27-resume-');
    try {
      const sid = 'resume00-0000-4000-8000-000000000001';
      fs.writeFileSync(path.join(dir, `${sid}.events.jsonl`), [ev(5 * 3600_000, 'session-start', 'compacting', 'booting'), ev(60_000, 'session-start', 'booting', 'booting')].join('\n') + '\n');
      fs.writeFileSync(path.join(dir, `${sid}.json`), JSON.stringify({ ...STATE, cycle: 'booting', seen: { prompt: (now - 30_000) / 1000 }, reading: { used: 140000, at: (now - 30_000) / 1000 } }));
      const g = (await readGauge(dir, sid)) as GaugeReading;
      assert.deepStrictEqual(g.moves?.map((m) => m.from), ['compacting'], 'the resume is not a move');
      assert.strictEqual(g.bootStartedAt, Date.parse(iso(now - 60_000)));
      const a = activityOf(role(g, { transcript: busy }), now, 90);
      assert.strictEqual(a.activity, 'booting');
      assert.strictEqual(a.note, undefined);
      assert.match(a.status, new RegExp(`^Booting at ${whenText(Date.parse(iso(now - 60_000)), now)}:`));
    } finally {
      cleanup(dir);
    }
  });

  test('with no transcript to say the window is quiet, only the 15-minute rule ends a boot', () => {
    const g = v27({ cycle: 'booting', seen: {}, reading: { used: 140000, at: (now - 30_000) / 1000 } });
    g.moves = [{ at: now - 120_000, event: 'session-start', from: 'compacting', to: 'booting' }];
    assert.strictEqual(activityOf(role(g), now, 90).activity, 'booting', 'transcripts off');
    assert.strictEqual(activityOf(role(g, { transcript: { ...quiet, found: false } }), now, 90).activity, 'booting', 'no transcript found');
    assert.strictEqual(activityOf(role(g, { transcript: quiet }), now, 90).activity, 'idle', 'a quiet transcript ends it');
    g.moves = [{ at: now - 20 * 60_000, event: 'session-start', from: 'compacting', to: 'booting' }];
    assert.strictEqual(activityOf(role(g), now, 90).activity, 'idle');
  });

  test('with no log and no session start, the last reading bounds the boot, so it cannot read booting forever', () => {
    const at = (msAgo: number) => {
      const g = v27({ cycle: 'booting', seen: { prompt: (now - msAgo) / 1000 }, reading: { used: 140000, at: (now - msAgo) / 1000 } });
      g.moves = [];
      return activityOf(role(g, { transcript: quiet }), now, 90);
    };
    assert.strictEqual(at(60_000).activity, 'booting');
    const old = at(20 * 60_000);
    assert.strictEqual(old.activity, 'idle');
    assert.match(old.note ?? '', /^booted at or before (\d+ [A-Z][a-z]{2} )?\d\d:\d\d \(20 min ago\); the gauge has no record of the boot ending$/);
  });
});
