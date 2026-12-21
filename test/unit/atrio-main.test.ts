// The panel against ATRIO's own board on main (09217fc, 2026-12-18): the files its roles keep for their own work,
// read as they are. Each test also takes one record away, as an older project or brief would lack it, and the panel
// must degrade to what is left without a crash or an invented value.
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { canonLane, laneMentions, laneSentence, readBriefs, readCeoNext } from '../../src/data/board';
import { buildSnapshot } from '../../src/data/snapshot';
import { cleanup, makeMachine, tmp } from '../helpers';

const FIXTURE = path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'atrio-main');
const NOW = Date.parse('2026-12-18T03:00:00Z');
const BRIEF = 'board/briefs/atrio-20261216-2.md';
const LANES = 'board/briefs/atrio-20261216-2/lanes.md';

/** A fresh copy of the fixture, so a test can take a record away. */
function copy(): string {
  const root = tmp('atrio-main-');
  fs.cpSync(FIXTURE, root, { recursive: true });
  return root;
}

suite('ATRIO main\'s own board', () => {
  let machine: string;
  suiteSetup(() => {
    machine = makeMachine();
  });
  suiteTeardown(() => cleanup(machine));

  const snap = (root: string) =>
    buildSnapshot({ root, machine: { claudeDir: machine, gaugeDir: path.join(machine, 'roleopt-state') }, trusted: false, readTranscripts: false, activityHours: 24, backlogTop: 10, now: NOW });
  const inProgress = (s: { board: { id: string; column: string }[] }) => s.board.filter((c) => c.column === 'progress').map((c) => c.id).sort();

  test('lanes: the ten the lane file lists, each with its own latest state line, and no lane from passing prose', async () => {
    const root = copy();
    try {
      const b = (await readBriefs(root)).find((x) => x.id === 'atrio-20261216-2');
      assert.ok(b);
      assert.deepStrictEqual(b.lanes.map((l) => l.name), ['T', 'Gauge', 'Guard', 'S', 'K', '83', '107', 'Tie', 'Drills', 'Docs']);
      const st = (n: string) => b.lanes.find((l) => l.name === n)?.state ?? '';
      assert.match(st('T'), /^merged at 26002e1/);
      assert.match(st('Gauge'), /^merged at 7fe93ef/);
      assert.match(st('Guard'), /^merged at 78395cb/);
      assert.match(st('S'), /^final at ef9a3bc5/);
      assert.match(st('K'), /^final at e9f19560/);
      assert.match(st('83'), /^not yet opened/);
      assert.match(st('Drills'), /^not yet opened/);
      assert.doesNotMatch(st('S'), /merged main/, 'the Drills line names S in its prose, but S has its own line');
      for (const l of b.lanes) {
        assert.strictEqual(l.src.file, LANES);
      }
    } finally {
      cleanup(root);
    }
  });

  test('prose names a listed lane under its listed name; an unlisted one is dropped', () => {
    const listed = ['T', 'Gauge', 'Guard', 'S', 'K', '83'];
    assert.deepStrictEqual(laneMentions('the gauge lane, under STANDARD §6', listed), ['Gauge']);
    assert.deepStrictEqual(laneMentions("item 83's lane takes first, before the tag", listed), ['83']);
    assert.deepStrictEqual(laneMentions('on the merged main after Lanes S and K', listed), ['S', 'K']);
    assert.deepStrictEqual(laneMentions("the docs gate lane is the gate lane's last step", listed), []);
    assert.strictEqual(canonLane('item 83', listed), '83');
    assert.strictEqual(canonLane('guard', listed), 'Guard');
    assert.strictEqual(laneSentence('Lane E1 built; review running. Lane E2 waits for E1.', 'E1'), 'Lane E1 built; review running.');
    assert.strictEqual(laneSentence('Lane S final at ef9a3bc5; lane K final at ff229fc4.', 'K'), 'lane K final at ff229fc4.');
  });

  test('board: the brief\'s items: are in progress, with the lanes on its own item; rows it does not carry stay put', async () => {
    const root = copy();
    try {
      const s = await snap(root);
      assert.deepStrictEqual(inProgress(s), ['#100', '#102', '#107', '#83', '#85', '#86', '#88', '#89', '#90', '#93']);
      // 102 by the "(brief atrio-20261216-2)" its row carries; the rest by the brief's items: line. Rows 105 and 109 only
      // cite the lane file they came from, so they stay in the Backlog.
      const main = s.board.find((c) => c.id === '#89');
      assert.strictEqual(main?.lanes?.length, 10);
      for (const id of ['#94', '#101', '#105', '#108', '#109']) {
        assert.strictEqual(s.board.find((c) => c.id === id)?.column, 'backlog', id);
      }
      assert.strictEqual(main?.stage, 'in flight', 'a review file\'s path in a state line is not a review running');
    } finally {
      cleanup(root);
    }
  });

  test('board, degraded: a brief with no items: falls back to the rows that name it; with no lane file, no lanes', async () => {
    const root = copy();
    try {
      const brief = path.join(root, BRIEF);
      fs.writeFileSync(brief, fs.readFileSync(brief, 'utf8').replace(/^items:.*\r?\n/m, ''));
      fs.rmSync(path.join(root, LANES));
      const s = await snap(root);
      const ids = inProgress(s);
      for (const id of ['#83', '#85', '#86', '#88', '#89', '#90', '#93', '#102', '#107']) {
        assert.ok(ids.includes(id), id);
      }
      // Row 100's words give no lane of the brief, so only the brief's items: line can place it.
      assert.ok(!ids.includes('#100') && !ids.includes('#101') && !ids.includes('#108'));
      assert.strictEqual(s.board.find((c) => c.id === '#89')?.lanes, undefined);
      assert.deepStrictEqual(s.warnings.filter((w) => !/roleopt\.json/.test(w)), []);
    } finally {
      cleanup(root);
    }
  });

  test('timeline: board/roadmap/plan.json is read with no setting, as its steps in hours and in order, with no date', async () => {
    const root = copy();
    try {
      const t = (await snap(root)).timeline;
      assert.strictEqual(t.order?.file, 'board/roadmap/plan.json');
      assert.strictEqual(t.order?.unitLabel, 'Hours of running work from now');
      const steps = t.order?.steps ?? [];
      assert.strictEqual(steps.length, 20);
      assert.strictEqual(steps[0].label, 'Standard and skills merge');
      const ms = steps.find((x) => x.milestone);
      assert.deepStrictEqual([ms?.label, ms?.at], ['v2.7 released', 20]);
      const pos = steps.map((x) => x.from ?? x.at ?? 0);
      assert.deepStrictEqual(pos, [...pos].sort((a, b) => a - b));
      assert.doesNotMatch(JSON.stringify(steps), /\d{4}-\d{2}-\d{2}/);
    } finally {
      cleanup(root);
    }
  });

  test('timeline: the queue on main, the brief in flight and its lanes in order; no undated brief drawn on the days', async () => {
    const root = copy();
    const other = copy();
    try {
      const t = await snap(other);
      const q = t.timeline.queue;
      assert.ok(q && t.timeline.order, 'the queue and the plan\'s steps');
      assert.deepStrictEqual(q.inProgress.map((b) => b.id), ['atrio-20261216-2']);
      assert.deepStrictEqual(q.inProgress[0].lanes.map((l) => `${l.name} ${l.word}`), ['T merged', 'Gauge merged', 'Guard merged', 'S in review', 'K in review', '83 not yet opened', '107 not yet opened', 'Tie not yet opened', 'Drills not yet opened', 'Docs not yet opened']);
      assert.ok(q.inProgress[0].lanes.every((l) => l.src.file === LANES && l.src.line && l.at === '2026-12-18 02:20 UTC'));
      // Next starts at the first open ranked row the Board does not have in progress.
      assert.strictEqual(q.next[0].num, '94');
      assert.match(q.nextNote ?? '', /in progress, so not listed: item 83, /);
      // T, the gauge and the guard merged on the plan's own day, as their lines say in brackets: the plan is not behind.
      assert.strictEqual(q.planBehind, undefined);
      assert.strictEqual(q.planAge, 'as of 2026-12-17, 1 day ago');
      assert.deepStrictEqual(t.timeline.rows, []);
      assert.strictEqual(t.timeline.daysNote, 'No record dates anything in the next five days, so no days are drawn.');
      // The backlog's In flight list names nothing: nothing is in progress.
      const backlog = path.join(root, 'board', 'BACKLOG.md');
      fs.writeFileSync(backlog, fs.readFileSync(backlog, 'utf8').replace(/\*\*In flight:\*\*\r?\n- `atrio-20261216-2`[^\n]*\n/, '**In flight:**\n'));
      const s = await snap(root);
      assert.deepStrictEqual(s.timeline.queue?.inProgress, []);
      assert.deepStrictEqual(s.timeline.rows, []);
    } finally {
      cleanup(root, other);
    }
  });

  test('timeline, degraded: no plan kept in the repository draws from the board and says why', async () => {
    const root = copy();
    try {
      fs.rmSync(path.join(root, 'board', 'roadmap'), { recursive: true });
      const s = await snap(root);
      assert.strictEqual(s.timeline.order, undefined);
      assert.match(s.timeline.note ?? '', /kept at board\/roadmap\/plan\.json/);
      assert.deepStrictEqual(s.warnings.filter((w) => !/roleopt\.json/.test(w)), []);
    } finally {
      cleanup(root);
    }
  });

  test('CEO page: "Next for the CEO" is read beside "Decisions waiting", which says none', async () => {
    const root = copy();
    try {
      const s = await snap(root);
      assert.strictEqual(s.needs.length, 0);
      assert.strictEqual(s.ceoNext?.length, 3);
      assert.match(s.ceoNext?.[0].text ?? '', /^One \/atrio window, when the CTO says it is ready/);
      assert.deepStrictEqual(s.ceoNext?.[0].src, { file: 'board/BOARD.md', line: 12 });
      assert.deepStrictEqual(s.ceoNext?.map((x) => x.step), [
        'One /atrio window, when the CTO says it is ready',
        'Your go on the README, docs/vision.md and the manual\'s wording (2026-12-17-readme-vision-direction-and-human-read.md), from the docs gate',
        'Your go on the v2.7 release note, before the tag (docs/releases.md, step 3)',
      ]);
      assert.match(s.ceoNext?.[0].about ?? '', /^The three helpers /);
      assert.strictEqual(s.ceoNext?.[0].why, undefined, 'two items named: neither one says why');
      assert.deepStrictEqual(s.ceoSettled, []);
      assert.deepStrictEqual(s.ceoBlocked?.map((x) => x.text), ['Nothing blocked. The benchmark\'s runs wait for v2.7 on Linux (item 48), after the tag.']);
      assert.strictEqual(s.ceoRisks?.length, 2);
      fs.rmSync(path.join(root, 'board', 'BOARD.md'));
      assert.deepStrictEqual(await readCeoNext(root), { open: [], settled: [] });
    } finally {
      cleanup(root);
    }
  });
});
