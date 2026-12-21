// The Timeline as the queue, from synthetic records shaped like ATRIO's: a lane file whose "## Lanes" lists the lanes
// and whose dated state lines say where each stands, a backlog with an In flight list and a ranked table, a board
// with its spend table, and a roadmap plan in hours of running work.
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { latestLine, lineDate, readBacklog, readBriefs, recordTime } from '../../src/data/board';
import { buildBoard } from '../../src/data/workboard';
import { ageText, afterClause, buildQueue, laneWord, matchStep, queueLane, readBoardSpend } from '../../src/data/queue';
import { fromPlan } from '../../src/data/timeline';
import { BriefView, QueueLane, TimelineStep } from '../../src/data/types';
import { cleanup, tmp } from '../helpers';

const NOW = Date.parse('2026-12-19T10:00:00Z');

const BRIEF = `---
id: demo-20261216-2
kind: brief
date: 2026-12-16
items: [12, 14]
---
# Brief demo-20261216-2: v1.4, the working version (items 12, 14)
`;

const LANES = `# Lanes of brief demo-20261216-2

## Lanes
Every state bullet starts with its UTC time, then "Lane", the lane's name and a colon.
- **Lane C**: \`issue/demo-c\`.
- **Lane Gauge**: \`issue/demo-gauge\`.
- **Lane 12**: \`issue/demo-12\`, backlog item 12, the start-load audit.
- **Lane Tie**: folded into Lane Docs; no branch of its own.
- **Lane Docs**: the docs gate.
- **Lane Probes**: five probes; no branch.
- **Lane Gates**: \`issue/demo-gates\`.
- **Lane Signing**: the TL's runs; no branch.
- **Lane FU**: \`issue/demo-fu\`.
- **Lane Odd**: \`issue/demo-odd\`.
- **Lane S**: \`issue/demo-s\`.
- **Lane K**: \`issue/demo-k\`.

## Lane states
- 2026-12-17: planned. Nothing is open.
- 2026-12-18 02:20 UTC Lane C: merged at 26002e1 (2026-12-17).
- 2026-12-18 02:20 UTC Lane Tie: folded into Lane Docs; no work of its own.
- 2026-12-18 02:20 UTC Lane Signing: not yet opened; the TL's runs after Gates.
- 2026-12-18 07:27 UTC Lane 12: MERGED at 0c57a1b (from fe2870af; required check 4961 passed).
- 2026-12-18 08:18 UTC Lane Probes: DONE (records in the TL's scratch).
- 2026-12-18 08:59 UTC Lane Docs: its code part MERGED at 76c5c45 (from 88a5c6ef).
- 2026-12-18 13:16 UTC Lane Gauge: opened from main at e41ec8e; an Opus worker.
- 2026-12-18 18:42 UTC Lane Gates: MERGED at 2bf5064 (head 62e46e93, on the CEO's go).
- 2026-12-18 18:55 UTC Lane Gates: the live checks PASSED (two capped headless runs).
- 2026-12-18 22:12 UTC Lane FU: 3fc50972 FAILED its delta review (record board/reviews/x.md).
- 2026-12-18 23:00 UTC Lane Odd: the TL's call under /cto/62; one owner of the gauge at a time.
- 2026-12-18 23:10 UTC Lane S: final at ef9a3bc5, PASS-WITH-MINORS with no should-fix.
- 2026-12-18 23:11 UTC Lane K: round 2 built at 9743633d; a fresh Opus delta review is running.
- 2026-12-18 23:20 UTC Lane Docs-Text: opened from main at 1a2b3c4; a Sonnet worker. Lane Phantom follows it in prose only.
- 2026-12-18 23:21 UTC The TL: the docs text waits for Lane Ghost, which no line labels.
`;

const BACKLOG = `# Backlog

**In flight:**
- \`demo-20261216-2\`, v1.4, the working version (item 12 and the items it carries).

**Parked:** nothing.

| # | P | Item | Size |
|---|---|---|---|
| 10 | P0 | **Linux and macOS**: the installer and hooks. The TL's build after brief 4 merges, in the consult's order. | L |
| 12 | P0 | **The start-load audit** (brief demo-20261216-2). | M |
| 11 | P1 | **First value in ten minutes:** a sample repository. After item 49's plugin; shaped by item 52. | M |
| 14 | P1 | **The guard's scanner** (brief demo-20261216-2). | S |
| 13 | P1 | **A skill in a release stays linked after the way back** (install from a checkout). | S |
| 15 | P2 | **Releases**: numbered, with a note. | M |
| 16 | P2 | **CI on three runners.** | S |
| 17 | P3 | **The seventh row.** | S |
| 18 | P3 | **An accepted row.** | S |
`;

const BOARD = `# Board

Refreshed: 2026-12-19 08:00 UTC.

## In flight

- \`demo-20261216-2\`: v1.4.

## Spend against grant (tokens, central)

| Brief | Measured | Grant | Ceiling |
|---|---|---|---|
| \`demo-20261216-2\` (v1.4) | about 1.22B | forecast 1.4B to 1.55B at the tag | |
`;

const PLAN = {
  title: 'Road',
  asOf: '2026-12-17',
  lead: '**v1.4 is about 20 hours of running work away**, by my forecast. Three lanes are merged.',
  timeline: {
    axis: { mode: 'units', unitLabel: 'Hours of running work from now' },
    lanes: [
      { name: 'v1.4', rows: [
        { id: 'sk', label: 'Standard and skills merge', kind: 'scoped', start: 0, length: 1 },
        { id: 'i12', label: 'The start-load check', kind: 'scoped', start: 1, length: 2 },
        { id: 'gauge', label: 'The gauge', kind: 'scoped', start: 2, length: 4 },
        { id: 'docs', label: 'Docs, manual, newcomer test', kind: 'scoped', start: 3, length: 14 },
        { id: 'probe', label: 'Lane Probes runs', kind: 'scoped', start: 4, length: 1 },
        { id: 'rel', label: 'Release note and tag', kind: 'scoped', start: 18, length: 2 },
        { id: 'm-v14', label: 'v1.4 released', milestone: true, key: true, at: 20 },
      ] },
      { name: 'Only you can do', rows: [{ id: 'o-docs', label: 'Your go on the docs', kind: 'owner', start: 17, length: 1 }] },
    ],
  },
  spend: { unit: 'tokens', rows: [{ label: 'v1.4, everything in it', kind: 'granted', amount: 450000000, spent: 329000000, ceiling: 675000000 }] },
};

function project(): string {
  const root = tmp('queue-');
  const w = (rel: string, text: string) => {
    const f = path.join(root, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, text);
  };
  w('board/briefs/demo-20261216-2.md', BRIEF);
  w('board/briefs/demo-20261216-2/lanes.md', LANES);
  w('board/BACKLOG.md', BACKLOG.replace('| 18 | P3 | **An accepted row.** | S |', '| 18 | P3 | ~~**An accepted row.**~~ | S |'));
  w('board/BOARD.md', BOARD);
  w('board/roadmap/plan.json', JSON.stringify(PLAN, null, 2));
  return root;
}

/** The lanes of a one-brief project whose lane file lists `names` and holds these state lines, as the queue reads them. */
async function lanesOf(names: string[], states: string[], extra = ''): Promise<QueueLane[]> {
  const root = tmp('queue-lanes-');
  try {
    fs.mkdirSync(path.join(root, 'board', 'briefs', 'demo-20261216-2'), { recursive: true });
    fs.writeFileSync(path.join(root, 'board/briefs/demo-20261216-2.md'), BRIEF);
    const list = names.map((n) => `- **Lane ${n}**: \`issue/demo-${n.toLowerCase()}\`.`).join('\n');
    fs.writeFileSync(path.join(root, 'board/briefs/demo-20261216-2/lanes.md'), `# Lanes of brief demo-20261216-2\n\n## Lanes\n${list}\n${extra}\n## Lane states\n${states.map((s) => '- ' + s).join('\n')}\n`);
    const b = (await readBriefs(root)).find((x) => x.id === 'demo-20261216-2');
    assert.ok(b);
    return b.lanes.map(queueLane);
  } finally {
    cleanup(root);
  }
}

/** The lanes the panel shows as open (media/main.js folds the finished words away), each with its word. */
const openOf = (lanes: QueueLane[]) => lanes.filter((l) => !['merged', 'done', 'folded'].includes(l.word)).map((l) => `${l.name}: ${l.word}`);

async function queueOf(root: string, plan = true) {
  const briefs = await readBriefs(root);
  const backlog = await readBacklog(root);
  const board = buildBoard(briefs, backlog.rows ?? [], NOW);
  const text = fs.readFileSync(path.join(root, 'board/roadmap/plan.json'), 'utf8');
  const view = fromPlan(JSON.parse(text), text, NOW, 'board/roadmap/plan.json');
  const order = view.order;
  assert.ok(order);
  const q = buildQueue({
    now: NOW,
    briefs,
    rows: backlog.rows ?? [],
    board,
    backlogFile: 'board/BACKLOG.md',
    inFlightLine: backlog.inFlight?.line,
    plan: plan ? { data: JSON.parse(text), text, file: 'board/roadmap/plan.json', steps: order.steps, unitLabel: order.unitLabel } : undefined,
    spend: readBoardSpend(fs.readFileSync(path.join(root, 'board/BOARD.md'), 'utf8'), 'board/BOARD.md'),
  });
  return { q, steps: order.steps };
}

suite('the queue', () => {
  let root: string;
  suiteSetup(() => {
    root = project();
  });
  suiteTeardown(() => cleanup(root));

  test('state words from a lane\'s latest line, and "state not read" where no word fits', () => {
    const cases: [string, string][] = [
      ['merged at 26002e1 (2026-12-17).', 'merged'],
      ['MERGED at dc71a84 (from c2015133).', 'merged'],
      ['its code part MERGED at 76c5c45.', 'part merged'],
      ['folded into Lane Docs (/cto/37); no work of its own.', 'folded'],
      ['DONE (records in the TL\'s scratch).', 'done'],
      ['not yet opened; opens when Lane Log merges.', 'not yet opened'],
      ['3fc50972 FAILED its delta review (record x).', 'fix round'],
      ['round 3 opened on /cto/42 (lane and page faults first).', 'fix round'],
      ['fix round 1 built at 0207015 (Sonnet; 547 targeted pass).', 'fix round'],
      ['final at ef9a3bc5, PASS-WITH-MINORS with no should-fix.', 'in review'],
      ['round 2 built at 9743633d; a fresh Opus delta review is running.', 'in review'],
      ['merging on its verdict board/reviews/x.md', 'in review'],
      ['built at 8d3a893 in three phases (Opus; 176 targeted pass).', 'built'],
      ['opened from main at e41ec8e, worktree x; an Opus worker.', 'being built'],
      ['the merge at 287c2a7d was REFUSED by the merge tool.', 'state not read'],
      ['f00ba12 PASSED its review after round 1 FAILED (record x).', 'in review'],
      ['round 2 at f00ba12: FAIL (one must-fix).', 'fix round'],
      ['8d3a893 FAILed its review; the worker resumed.', 'fix round'],
      ['reopened from main at 9f9f9f9; a Sonnet worker.', 'being built'],
      ['run 3 SIGNED (/cto/90).', 'signed'],
      // A passing verdict after the word confirms it; a FAIL, a fix round, a build, a reopening or a running review wins.
      ['/cto/91: drill 4 accepted; the stranger check kept and PASSED (a fresh Sonnet reviewer).', 'accepted'],
      ['run 3 SIGNED; its review runs.', 'in review'],
      ['run 3 SIGNED; PASS-WITH-MINORS, and a delta review runs.', 'in review'],
      ['drill 4 accepted; then its rerun FAILED.', 'fix round'],
      ['run 3 SIGNED; built again at abc1234.', 'built'],
      ['run 3 SIGNED; reopened from main at 9f9f9f9.', 'being built'],
      ['accepted by the CEO on 2026-12-19.', 'accepted'],
      // The reviewer's misreads: they may read "accepted", shown as written and open, never done.
      ['/cto/88: accepted; the ledger item\'s wording is fixed first.', 'accepted'],
      ['`booted` was accepted with its checks passed.', 'accepted'],
      ['accepted by replaying the 3,340-call corpus.', 'accepted'],
      ['the CEO accepted.', 'accepted'],
      ['waits until run 3 is SIGNED.', 'state not read'],
      ['merges once it is accepted.', 'state not read'],
      ['the TL\'s runs, awaiting the key before they are signed.', 'state not read'],
      ['accepted the TL\'s five points; round 2 opened on /cto/42.', 'fix round'],
      ['the CEO accepted option (a); a fresh Opus worker runs the fold.', 'being built'],
      ['not yet signed; the run waits for the CEO\'s key.', 'state not read'],
      ['built at abc1234; to be accepted at the next review.', 'built'],
      ['drill 4 accepted; then its rerun FAILED (record x).', 'fix round'],
      ['fix round built at abc1234 (run 2 SIGNED).', 'fix round'],
      ['fix round built at abc1234, after run 2 was SIGNED.', 'fix round'],
      ['built at abc1234; FAILED its review; after the fix round, PASSED its delta review.', 'in review'],
      ['review after the rebase PASSED.', 'in review'],
      ['the live checks are running on the merged main.', 'in review'],
      ['the TL\'s live check launched on main.', 'in review'],
      ['/cto/43: DoD 4 now allows every change the one page lists; drill 4\'s fault folds into Lane 107.', 'state not read'],
      ['no state line yet', 'state not read'],
    ];
    for (const [said, word] of cases) {
      assert.strictEqual(laneWord(said), word, said);
    }
  });

  test('in progress: the In flight list\'s brief, its lanes in the lane file\'s order, each with its word and its line\'s date', async () => {
    const { q } = await queueOf(root);
    assert.deepStrictEqual(q.inFlightSrc, { file: 'board/BACKLOG.md', line: 3 });
    assert.deepStrictEqual(q.inProgress.map((b) => b.id), ['demo-20261216-2']);
    const lanes = q.inProgress[0].lanes;
    assert.deepStrictEqual(lanes.map((l) => `${l.name}: ${l.word}`), [
      'C: merged', 'Gauge: being built', '12: merged', 'Tie: folded', 'Docs: part merged', 'Probes: done', 'Gates: merged',
      'Signing: not yet opened', 'FU: fix round', 'Odd: state not read', 'S: in review', 'K: in review', 'Docs-Text: being built',
    ]);
    // A lane a state line labels in full but the list does not declare is listed after the declared ones, marked; a lane
    // named only in prose is not.
    assert.deepStrictEqual(lanes.filter((l) => l.undeclared).map((l) => l.name), ['Docs-Text']);
    const gates = lanes.find((l) => l.name === 'Gates');
    // The live checks after the merge do not undo it: the merge's own line is named.
    assert.strictEqual(gates?.at, '2026-12-18 18:55 UTC');
    assert.deepStrictEqual(gates?.merged, { at: '2026-12-18 18:42 UTC', src: { file: 'board/briefs/demo-20261216-2/lanes.md', line: 27 } });
    assert.strictEqual(lanes.find((l) => l.name === 'Odd')?.said, 'the TL\'s call under /cto/62; one owner of the gauge at a time.');
    for (const l of lanes) {
      assert.strictEqual(l.src.file, 'board/briefs/demo-20261216-2/lanes.md', l.name);
      assert.ok(l.src.line && l.src.line > 18, l.name);
      assert.match(l.at ?? '', /^2026-12-18 \d{2}:\d{2} UTC$/, l.name);
    }
  });

  test('next: the first five open rows in rank, skipping items in progress, with "after" quoted from the row and never inferred', async () => {
    const { q } = await queueOf(root);
    assert.deepStrictEqual(q.next.map((n) => n.num), ['10', '11', '13', '15', '16']);
    assert.deepStrictEqual(q.next.map((n) => [n.level, n.size]), [['P0', 'L'], ['P1', 'M'], ['P1', 'S'], ['P2', 'M'], ['P2', 'S']]);
    assert.strictEqual(q.next[0].after, 'The TL\'s build after brief 4 merges');
    assert.strictEqual(q.next[1].after, 'After item 49\'s plugin');
    // "stays linked after the way back" names no condition: nothing is quoted.
    assert.strictEqual(q.next[2].after, undefined);
    assert.strictEqual(q.next[3].after, undefined);
    assert.deepStrictEqual(q.next[0].src, { file: 'board/BACKLOG.md', line: 10 });
    assert.strictEqual(q.nextNote, 'Ranked above these but in progress, so not listed: item 12, item 14.');
    assert.strictEqual(afterClause('An Architect consult after `demo-20261213-1`, read from public sources.'), 'An Architect consult after demo-20261213-1');
  });

  test('the plan: its age, done marks only on a strong match, matched by name, and lanes at work it lacks', async () => {
    const { q, steps } = await queueOf(root);
    assert.strictEqual(q.planAge, 'as of 2026-12-17, 2 days ago');
    const by = (id: string) => steps.find((s) => s.id.endsWith(':' + id)) as TimelineStep;
    // i12 is item 12, which Lane 12 does and merged: done per the board, linked to the lane's line.
    assert.deepStrictEqual(by('i12').board, { what: 'Lane 12', word: 'merged', done: true, how: 'the item number in "i12"', src: { file: 'board/briefs/demo-20261216-2/lanes.md', line: 23 } });
    // The lane's name as the step's id, a lane still at work: matched, but not done.
    assert.strictEqual(by('gauge').board?.done, false);
    assert.strictEqual(by('gauge').board?.word, 'being built');
    // "Lane Probes" in the label.
    assert.strictEqual(by('probe').board?.what, 'Lane Probes');
    assert.strictEqual(by('probe').board?.done, true);
    // Only its code part merged: no done mark.
    assert.strictEqual(by('docs').board?.word, 'part merged');
    assert.strictEqual(by('docs').board?.done, false);
    // A weak match is no match: "sk" is neither Lane S nor Lane K; the CEO's own go is not Lane Docs' merge.
    assert.strictEqual(by('sk').board, undefined);
    assert.strictEqual(by('o-docs').board, undefined);
    assert.strictEqual(by('rel').board, undefined);
    // Every step keeps its line in the plan file.
    assert.ok(steps.every((s) => s.src?.file === 'board/roadmap/plan.json' && (s.src.line ?? 0) > 1));
    // At work and in no step: S, K and FU (Gauge has its step; Odd's state is not read, so it is not called at work).
    assert.deepStrictEqual(q.notInPlan.map((l) => l.name), ['FU', 'S', 'K', 'Docs-Text']);
    assert.match(q.planBehind?.text ?? '', /^The plan is as of 2026-12-17, older than the newest merge the board records: Lane Gates, recorded 2026-12-18 18:42 UTC\.$/);
    assert.deepStrictEqual(q.planBehind?.src, { file: 'board/briefs/demo-20261216-2/lanes.md', line: 27 });
  });

  test('a merge stands over later checks, not over a later fix round, build or reopening', async () => {
    const lanes = await lanesOf(['A', 'B', 'C', 'D'], [
      '2026-12-18 10:00 UTC Lane A: MERGED at abc1234 (head def5678).',
      '2026-12-18 11:00 UTC Lane A: the follow-up fold FAILED its review (record x).',
      '2026-12-18 10:00 UTC Lane B: merged at abc1234.',
      '2026-12-18 11:00 UTC Lane B: reopened from main at 9f9f9f9; a Sonnet worker.',
      '2026-12-18 10:00 UTC Lane C: MERGED at abc1234.',
      '2026-12-18 11:00 UTC Lane C: the live checks PASSED on the merged code.',
      '2026-12-18 10:00 UTC Lane D: MERGED at abc1234.',
      '2026-12-18 11:00 UTC Lane D: the TL\'s note on its numbers.',
    ]);
    assert.deepStrictEqual(lanes.map((l) => `${l.name}: ${l.word}${l.merged ? ' (merge on an earlier line)' : ''}`), [
      'A: fix round', 'B: being built', 'C: merged (merge on an earlier line)', 'D: merged (merge on an earlier line)',
    ]);
  });

  test('undeclared lanes: one label rule, any case, up to 25 characters; no lane from prose or from "None:"', async () => {
    const lanes = await lanesOf(['A'], [
      '2026-12-18 10:00 UTC Lane A: opened from main; a Sonnet worker.',
      '2026-12-18 11:00 UTC Lane HarnessFollowUp: opened from main at 1a2b3c4; an Opus worker.',
      '2026-12-18 12:00 UTC Lane docs-tie: opened from main at 1a2b3c4; a Sonnet worker.',
      '2026-12-18 13:00 UTC The TL: Lane Ghost follows the docs, in prose only.',
      '2026-12-18 14:00 UTC Lane ThisNameIsFarTooLongToBeALane: opened.',
    ]);
    assert.deepStrictEqual(lanes.map((l) => `${l.name}${l.undeclared ? ' (not in the list)' : ''}: ${l.word}`), [
      'A: being built', 'HarnessFollowUp (not in the list): being built', 'docs-tie (not in the list): being built',
    ]);
    // A file with no list of lanes: "None:" names no lane.
    assert.deepStrictEqual(await lanesOf([], ['None: this consult opens no lane. Its build is brief demo-20261216-2.']), []);
  });

  test('a block written newest first: the latest line is the latest by its date and time, not the last in the file', async () => {
    // The shape of ATRIO v2.7's lane file on 2026-12-19: time order, then a block written newest first.
    const lanes = await lanesOf(['Signing', 'LedgerText', 'ReleaseNote', 'Drills', 'Undated'], [
      '2026-12-19 11:10 UTC Lane Signing: the second signing run launched (12M/18M, cap $50).',
      '2026-12-19 11:21 UTC Lane Signing: the second run ended cleanly, about 9M.',
      '2026-12-19 12:05 UTC Lane LedgerText: MERGED at 5015adc (head 873ff73; required check 5646 passed).',
      '2026-12-19 12:05 UTC Lane Signing: run 3, the run that can sign, launched (12M/18M, cap $50).',
      '2026-12-19 12:31 UTC Lane Drills: drill 4 accepted; the stranger check kept and PASSED.',
      '2026-12-19 13:11 UTC Lane ReleaseNote: MERGED at 8148f29 (head 8a4aee04).',
      '2026-12-19 12:42 UTC Lane ReleaseNote: fix round built at 8a4aee0 (Sonnet, about 68k tokens).',
      '2026-12-19 12:37 UTC Lane ReleaseNote: built at 8ab1f7d (Sonnet, about 78k tokens).',
      '2026-12-19 12:31 UTC Lane ReleaseNote: opened from main at 856f0fa; a Sonnet worker.',
      '2026-12-19 12:30 UTC Lane Drills: drill 4\'s final run launched (cap $7).',
      '2026-12-19 12:18 UTC Lane Signing: run 3 SIGNED (/cto/90). The release road\'s one fresh Opus reviewer: PASS.',
      '2026-12-19 12:13 UTC Lane Signing: run 3 scored, 14 PASS.',
      '2026-12-19 11:37 UTC Lane LedgerText: fix round built at 873ff73; merging on its verdict.',
      '2026-12-19 11:26 UTC Lane Signing: run 2\'s diagnosis went to the CTO.',
      '2026-12-19 11:18 UTC Lane LedgerText: opened from main at ec13d09; a Sonnet worker.',
      '2026-12-19 11:00 UTC Lane Undated: opened from main; a worker.',
      'Lane Undated: MERGED at 1234567 (an undated line after every dated one).',
    ]);
    const by = (n: string) => lanes.find((l) => l.name === n);
    assert.deepStrictEqual(lanes.map((l) => `${l.name}: ${l.word} (${l.at ?? 'no date'})`), [
      'Signing: signed (2026-12-19 12:18 UTC)',
      'LedgerText: merged (2026-12-19 12:05 UTC)',
      'ReleaseNote: merged (2026-12-19 13:11 UTC)',
      'Drills: accepted (2026-12-19 12:31 UTC)',
      'Undated: merged (no date)',
    ]);
    assert.strictEqual(by('Signing')?.said, 'run 3 SIGNED (/cto/90).');
    assert.strictEqual(by('LedgerText')?.merged, undefined, 'the merge is the latest line, not an earlier one');
  });

  test('signed and accepted are their own open words, never done; a pass after them confirms, any other later state wins', async () => {
    const lanes = await lanesOf(['L', 'M', 'N', 'O'], [
      '2026-12-19 10:00 UTC Lane L: accepted the TL\'s five points. Round 2 opened on /cto/42.',
      '2026-12-19 10:00 UTC Lane M: drill 4 accepted. A fix round opened on /cto/95.',
      '2026-12-19 10:00 UTC Lane N: run 3 SIGNED (/cto/90). The release road\'s one fresh Opus reviewer: PASS.',
      '2026-12-19 10:00 UTC Lane O: run 3 scored, 14 PASS. Signed by the CEO.',
      // The real shapes, as ATRIO's lane file writes them (atrio-20261216-2, lines 422 and 408).
      '2026-12-19 12:18 UTC Lane P: run 3 SIGNED (`/cto/90`). The release road\'s one fresh Opus reviewer: PASS-WITH-MINORS, no must-fix (about 72k tokens); signature record `board/reviews/signing-v2.7-run3-20261219.md`; the ignored-warning leg named there as unproven live, unit tests only.',
      '2026-12-19 12:31 UTC Lane Q: `/cto/91`: drill 4 accepted; the stranger check kept and PASSED (a fresh Sonnet reviewer, about 22k tokens, read only the charter and the human\'s words; three yes, each quoting the charter). Filled into the drill\'s record.',
      '2026-12-19 10:00 UTC Lane R: run 3 SIGNED (/cto/90). Its review runs.',
      '2026-12-19 10:00 UTC Lane S: drill 4 accepted. Then its rerun FAILED.',
    ]);
    assert.deepStrictEqual(lanes.map((l) => `${l.name}: ${l.word}`), [
      'L: fix round', 'M: fix round', 'N: signed', 'O: signed', 'P: signed', 'Q: accepted', 'R: in review', 'S: fix round',
    ]);
  });

  test('a signed or accepted lane stays open: in the queue\'s open lanes and in "not in the plan", never a done mark', async () => {
    const lanes = await lanesOf(['Drills', 'Signing', 'Docs'], [
      '2026-12-19 10:00 UTC Lane Drills: drill 4 accepted; done by noon tomorrow.',
      '2026-12-19 10:00 UTC Lane Signing: run 3 SIGNED; done with the key.',
      '2026-12-19 10:00 UTC Lane Docs: MERGED at abc1234.',
    ]);
    const brief = { id: 'b', title: 'b', src: { file: 'b.md' }, lanes: lanes.map((l) => ({ name: l.name, state: l.said, full: l.said, src: l.src, ...(l.word === 'merged' ? { finish: 'merged' as const } : {}) })), consult: false, listed: true } as unknown as BriefView;
    const step: TimelineStep = { id: 'r:drills', label: 'Drills', who: 'v', kind: 'run' };
    const q = buildQueue({ now: NOW, briefs: [brief], rows: [], board: [], backlogFile: 'board/BACKLOG.md', plan: { data: {}, text: '{}', file: 'p.json', steps: [step], unitLabel: 'h' } });
    assert.deepStrictEqual(openOf(q.inProgress[0].lanes), ['Drills: accepted', 'Signing: signed']);
    assert.deepStrictEqual(q.notInPlan.map((l) => l.name), ['Signing']);
    assert.strictEqual(step.board?.done, false);
  });

  test('a finish is the line\'s own opening words, in the forms the lane files write, or a later "MERGED at <sha>"', async () => {
    const said = [
      'MERGED at abc1234 (head def5678; Estimate 3M, measured 7M: the build 5M, the review (FAIL) 1M, fix round 1 1M).',
      'merged at abc1234 (2026-12-17).',
      'merged `abc1234` (PASS-WITH-MINORS at def5678).',
      'merged abc1234 on its round-2 PASS-WITH-MINORS.',
      'merged through the merge tool.',
      '**merged at abc1234** by the merge tool.',
      'DONE (records in the scratch folder).',
      'folded into Lane Docs; no work of its own.',
      'folds into Lane Docs.',
      'review PASS at def5678: the words match. MERGED at abc1234 (squash). Its one failure is main\'s own.',
    ];
    for (const s of said) {
      const [lane] = await lanesOf(['A'], ['2026-12-19 10:00 UTC Lane A: ' + s]);
      assert.ok(['merged', 'done', 'folded'].includes(lane.word), s + ' -> ' + lane.word);
    }
  });

  test('words that only mention a finish leave the lane open', async () => {
    const said = [
      'run 3 SIGNED; done with the key.',
      'run 3 SIGNED; merged main into the branch, the worker goes on.',
      'drill 4 accepted; done by noon tomorrow.',
      'accepted: folds into the next round.',
      'built at abc1234. Lane B MERGED at abc1234.',
      'built at abc1234. It will be MERGED at abc1234 once the key is set.',
      'its code part MERGED at abc1234.',
      'merged main into the branch.',
      'done by noon tomorrow.',
      'MERGED at abc1234; reopened for one fault.',
      'MERGED at abc1234. Its Opus review runs.',
      'DONE. A fix round opened.',
      'fault 3 folds into Lane B.',
      'phase 1 MERGED at abc1234; phase 2 next.',
      'branch (1) MERGED at abc1234; branch (2) waits for the go.',
      'the first half MERGED at abc1234. The second half is being drafted.',
      'PR 9 MERGED at abc1234; PR 10 waits.',
      'MERGED at abc1234; the worker goes on.',
      'MERGED at abc1234 and pushed. Phase 2 opened from main.',
      'merged. The fix worker is still running.',
      'merged, but the required check on main is red; a fix is due.',
      'done, except the live check, which waits.',
      'DONE: phase 1. Phase 2 next.',
    ];
    for (const s of said) {
      const lanes = await lanesOf(['A', 'B'], ['2026-12-19 10:00 UTC Lane A: ' + s]);
      assert.deepStrictEqual(openOf(lanes).map((x) => x.split(':')[0]), ['A', 'B'], s);
    }
  });

  test('a later line that waits, or says the work is not finished, reopens a merge', async () => {
    for (const s of ['waits for the go on phase 2.', 'not finished: the docs are untrue.', 'one more change; a new branch from main.']) {
      const lanes = await lanesOf(['A'], ['2026-12-18 10:00 UTC Lane A: MERGED at abc1234.', '2026-12-18 11:00 UTC Lane A: ' + s]);
      assert.deepStrictEqual(openOf(lanes).map((x) => x.split(':')[0]), ['A'], s);
    }
  });

  test('a listed lane with a note after its name is that lane, and makes no other', async () => {
    const lanes = await lanesOf(['Words', 'Templates (B)'], ['2026-12-18 10:00 UTC Lane Words: built at abc1234.', '2026-12-18 11:00 UTC Lane Templates: opened from lane A\'s head.']);
    assert.deepStrictEqual(lanes.map((l) => l.name), ['Words', 'Templates']);
    const idle = await lanesOf(['Words', 'Templates (B)'], ['2026-12-18 10:00 UTC Lane Words: built at abc1234.']);
    assert.deepStrictEqual(idle.map((l) => l.name), ['Words', 'Templates']);
  });

  test('a merge stands over later passed checks only, not over a reopening, even with checks or a review after it', async () => {
    const lanes = await lanesOf(['A', 'B', 'C', 'D'], [
      '2026-12-18 10:00 UTC Lane A: MERGED at abc1234.',
      '2026-12-18 11:00 UTC Lane A: reopened for one fault.',
      '2026-12-18 12:00 UTC Lane A: its Opus review runs.',
      '2026-12-18 10:00 UTC Lane B: MERGED at abc1234.',
      '2026-12-18 11:00 UTC Lane B: the live checks PASSED (two runs).',
      '2026-12-18 10:00 UTC Lane C: MERGED at abc1234.',
      '2026-12-18 11:00 UTC Lane C: reopened for one fault.',
      '2026-12-18 12:00 UTC Lane C: the live checks PASSED.',
      '2026-12-18 10:00 UTC Lane D: MERGED at abc1234.',
      '2026-12-18 11:00 UTC Lane D: reopened for one fault.',
      '2026-12-18 12:00 UTC Lane D: MERGED at def5678.',
    ]);
    assert.deepStrictEqual(lanes.map((l) => `${l.name}: ${l.word}`), ['A: in review', 'B: merged', 'C: in review', 'D: merged']);
  });

  test('in the same minute, or on a day with a date alone, an unfinished line wins, in either place and any time zone', async () => {
    const tz = process.env.TZ;
    try {
      for (const zone of ['UTC', 'Asia/Jerusalem', 'America/New_York']) {
        process.env.TZ = zone;
        const pairs: [string, string][] = [
          ['2026-12-19:', '2026-12-19 01:00 local'],
          ['2026-12-19 01:00 local', '2026-12-19:'],
          ['2026-12-19 10:00 UTC', '2026-12-19 10:00 UTC'],
          ['2026-12-19:', '2026-12-19:'],
        ];
        for (const [merge, reopen] of pairs) {
          const two = [`${merge} Lane A: MERGED at abc1234.`, `${reopen} Lane A: reopened for one fault.`];
          for (const states of [two, [two[1], two[0]]]) {
            const [lane] = await lanesOf(['A'], states);
            assert.strictEqual(lane.word, 'being built', zone + ' ' + states.join(' / '));
          }
        }
      }
    } finally {
      if (tz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = tz;
      }
    }
  });

  test('an impossible date or time is no date, never rolled forward', async () => {
    for (const bad of ['2026-12-91', '2026-13-01', '2026-02-30', '2026-12-19 25:99 UTC']) {
      assert.strictEqual(recordTime(bad), undefined, bad);
      assert.strictEqual(lineDate(bad + ' Lane A: x'), undefined, bad);
      // Written newest first: rolled forward, the merge would read as the latest.
      const [lane] = await lanesOf(['A'], [`${bad}: Lane A: MERGED at abc1234.`, '2026-12-19 10:00 UTC Lane A: reopened for one fault.']);
      assert.strictEqual(lane.word, 'being built', bad);
    }
  });

  test('"nothing is signed" and its like do not read signed', () => {
    for (const s of ['nothing is signed.', 'the run cannot be signed.', 'run 3 isn\'t signed.', 'run 3 isn\u2019t signed.', 'run 3 must be signed.', 'run 3 should be signed by the CEO.']) {
      assert.strictEqual(laneWord(s), 'state not read', s);
    }
    assert.strictEqual(laneWord('run 3 SIGNED by the CEO.'), 'signed');
  });

  test('"Lanes A and B:" is a line for each lane, listed or not; a mention of "the gauge lane\'s" work makes none', async () => {
    for (const label of ['Lanes Spend12 and Checker7', 'Lanes Spend12, Checker7 and Docs', 'Lanes Spend12 & Checker7']) {
      const lanes = await lanesOf([], [`2026-12-19 10:00 UTC ${label}: opened at their heads; one review each running.`, '2026-12-19 11:00 UTC Notes: the gauge lane\'s brief is written.']);
      const names = label.replace('Lanes ', '').split(/, | and | & /);
      assert.deepStrictEqual(lanes.map((l) => `${l.name}: ${l.word}`), names.map((n) => `${n}: in review`), label);
    }
    const listed = await lanesOf(['A', 'B'], ['2026-12-19 10:00 UTC Lanes A and B: MERGED at abc1234.']);
    assert.deepStrictEqual(listed.map((l) => l.word), ['merged', 'merged']);
  });

  test('a "Report" heading alone finishes no lane', async () => {
    const [lane] = await lanesOf(['A'], [], '\n## Report\nThe cost.\n');
    assert.strictEqual(lane.word, 'state not read');
  });

  test('lines in one total order: a date alone sits after the timed line above it that day; times in their stated zone', () => {
    const l = (line: number, text: string) => ({ line, text });
    // 12:00, a date-only line, then 10:00: the date-only line follows 12:00, so it is the latest.
    assert.strictEqual(latestLine([l(1, '2026-12-19 12:00 UTC Lane A: x'), l(2, '2026-12-19: Lane A: y'), l(3, '2026-12-19 10:00 UTC Lane A: z')])?.line, 2);
    // Every order of the same lines gives the same answer.
    const ls = [l(1, '2026-12-19 12:00 UTC Lane A: x'), l(2, '2026-12-19: Lane A: y'), l(3, '2026-12-19 10:00 UTC Lane A: z')];
    assert.strictEqual(latestLine([ls[2], ls[0], ls[1]])?.line, 2);
    assert.strictEqual(latestLine([ls[1], ls[2], ls[0]])?.line, 2);
    const tz = process.env.TZ;
    process.env.TZ = 'Asia/Jerusalem';
    try {
      // 13:00 local is 11:00 UTC there: the 12:30 UTC line is the later, though its clock reads earlier.
      assert.strictEqual(latestLine([l(1, '2026-12-19 12:30 UTC Lane A: x'), l(2, '2026-12-19 13:00 local Lane A: y')])?.line, 1);
    } finally {
      process.env.TZ = tz;
    }
  });

  test('at equal times the later place wins; a date alone ties with any time that day', () => {
    const l = (line: number, text: string) => ({ line, text });
    assert.strictEqual(latestLine([l(1, '2026-12-19 12:00 UTC Lane A: x'), l(2, '2026-12-19 12:00 UTC Lane A: y')])?.line, 2);
    assert.strictEqual(latestLine([l(1, '2026-12-19 13:00 UTC Lane A: x'), l(2, '2026-12-19 12:00 UTC Lane A: y')])?.line, 1);
    assert.strictEqual(latestLine([l(1, '2026-12-19 13:00 UTC Lane A: x'), l(2, '2026-12-19: Lane A: y')])?.line, 2);
    assert.strictEqual(latestLine([l(1, '2026-12-20: Lane A: x'), l(2, '2026-12-19 23:00 UTC Lane A: y')])?.line, 1);
    // An undated line before the last dated one does not count as latest.
    assert.strictEqual(latestLine([l(1, 'Lane A: x'), l(2, '2026-12-19 12:00 UTC Lane A: y')])?.line, 2);
    assert.strictEqual(latestLine([l(1, 'Lane A: x'), l(2, 'Lane A: y')])?.line, 2);
  });

  test('the whole latest line gives the state: its last sentence with one, unless the first says the lane is finished', async () => {
    const lanes = await lanesOf(['X', 'Y', 'Z', 'M'], [
      '2026-12-19 00:35 UTC Lane X: branch (2) built at 69dc046 (Sonnet, 104k of context): the tests pass. Its Opus review runs.',
      '2026-12-19 00:36 UTC Lane Y: fix round 1 built at a1b2c3d. A worker had 133k of context.',
      '2026-12-19 00:37 UTC Lane Z: MERGED at cca0ce9 (head 0207015). The worker that built it is running checks elsewhere.',
      '2026-12-18 10:00 UTC Lane M: MERGED at abc1234.',
      '2026-12-18 11:00 UTC Lane M: the live checks are running on the merged main.',
    ]);
    assert.deepStrictEqual(lanes.map((l) => `${l.name}: ${l.word}${l.merged ? ' (merge on an earlier line)' : ''}`), [
      'X: in review', 'Y: fix round', 'Z: merged', 'M: merged (merge on an earlier line)',
    ]);
    // The view still shows the first sentence.
    assert.strictEqual(lanes[0].said, 'branch (2) built at 69dc046 (Sonnet, 104k of context): the tests pass.');
  });

  test('a lane\'s heading or description is not its state: only a state line gives one', async () => {
    const lanes = await lanesOf(['2'], [], '\n## Lane 2: numbered releases (a worker on Sonnet, running)\n\nIts plan.\n');
    assert.deepStrictEqual(lanes.map((l) => `${l.name}: ${l.word}`), ['2: state not read']);
    const parked = await lanesOf(['P'], [], '\n## Lane P: not yet opened\n');
    assert.deepStrictEqual(parked.map((l) => `${l.name}: ${l.word}`), ['P: not yet opened']);
  });

  test('an item number counts only written as an item; a digit inside an id names nothing', () => {
    const lane = (name: string, word: QueueLane['word'], item?: string) => ({ name, word, said: '', brief: 'b', ...(item ? { item } : {}), src: { file: 'l.md', line: 1 } });
    const row = { num: '2', level: 'P1', title: 'Two', size: 'S', accepted: true, src: { file: 'board/BACKLOG.md', line: 9 } };
    const step = (id: string, label = 'A step'): TimelineStep => ({ id: 'r:' + id, label, who: 'v', kind: 'run' });
    for (const id of ['pass2', 'd2', 'g2', 'v2-7']) {
      assert.strictEqual(matchStep(step(id), [lane('2', 'merged', '2')], [row]), undefined, id);
    }
    assert.strictEqual(matchStep(step('i2'), [lane('2', 'merged', '2')], [])?.what, 'Lane 2');
    assert.strictEqual(matchStep(step('x', 'Fix #2'), [], [row])?.what, 'item 2');
    assert.strictEqual(matchStep(step('x', 'Item 2, the start'), [], [row])?.what, 'item 2');
    assert.strictEqual(matchStep(step('2'), [lane('2', 'merged')], [])?.what, 'Lane 2');
  });

  test('two records for one step is not a strong match', () => {
    const lane = (name: string, word: QueueLane['word'], item?: string) => ({ name, word, said: '', brief: 'b', ...(item ? { item } : {}), src: { file: 'l.md', line: 1 } });
    const step: TimelineStep = { id: 'r:gauge-12', label: 'The gauge and item 12', who: 'v', kind: 'run' };
    assert.strictEqual(matchStep(step, [lane('Gauge', 'merged'), lane('12', 'merged', '12')], []), undefined);
    // A one-letter lane name matches only the whole id: "c-12" is not Lane C's.
    assert.strictEqual(matchStep({ ...step, id: 'r:c-1' }, [lane('C', 'merged')], []), undefined);
    assert.strictEqual(matchStep({ ...step, id: 'r:c' }, [lane('C', 'merged')], [])?.what, 'Lane C');
    assert.strictEqual(matchStep(step, [lane('Gauge', 'merged')], [])?.what, 'Lane Gauge');
  });

  test('forecast: only the CTO\'s figures, quoted as written with their age; no date or clock time of the panel\'s own', async () => {
    const { q } = await queueOf(root);
    assert.deepStrictEqual(q.forecast.map((f) => [f.label, f.text, f.asOf, f.age]), [
      ['The plan\'s lead', 'v1.4 is about 20 hours of running work away, by my forecast.', 'as of 2026-12-17', '2 days ago'],
      ['v1.4 released', 'at 20 on the plan\'s scale, "Hours of running work from now"', 'as of 2026-12-17', '2 days ago'],
      ['The plan\'s spend: v1.4, everything in it', 'granted, amount 450,000,000, spent 329,000,000, ceiling 675,000,000 (tokens)', 'as of 2026-12-17', '2 days ago'],
      ['Spend against grant: demo-20261216-2 (v1.4)', 'Measured: about 1.22B; Grant: forecast 1.4B to 1.55B at the tag', 'refreshed 2026-12-19 08:00 UTC', '2 hours ago'],
    ]);
    assert.ok(q.forecast.every((f) => f.src.file && f.src.line), 'every figure links to its line');
    // Every date and clock time anywhere in the queue is one a record wrote.
    const records = [LANES, BACKLOG, BOARD, JSON.stringify(PLAN)].join('\n');
    for (const m of JSON.stringify(q).matchAll(/\d{4}-\d{2}-\d{2}(?: \d{1,2}:\d{2})?|\b\d{1,2}:\d{2}\b/g)) {
      assert.ok(records.includes(m[0]), `${m[0]} is not in a record`);
    }
  });

  test('ages: by the calendar for a date, in hours for a time within two days', () => {
    assert.strictEqual(ageText('2026-12-19', NOW), 'today');
    assert.strictEqual(ageText('2026-12-18', NOW), '1 day ago');
    assert.strictEqual(ageText('2026-12-19 04:00 UTC', NOW), '6 hours ago');
    assert.strictEqual(ageText('2026-12-10 04:00 UTC', NOW), '9 days ago');
    assert.strictEqual(ageText('not a date', NOW), undefined);
  });

  test('no plan: the queue still lists in progress and next, and the forecast is the board\'s alone', async () => {
    const { q } = await queueOf(root, false);
    assert.strictEqual(q.planAge, undefined);
    assert.deepStrictEqual(q.notInPlan, []);
    assert.deepStrictEqual(q.forecast.map((f) => f.label), ['Spend against grant: demo-20261216-2 (v1.4)']);
    assert.strictEqual(q.next.length, 5);
  });
});
