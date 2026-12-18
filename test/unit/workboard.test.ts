import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { readBacklog, readBriefs } from '../../src/data/board';
import { buildBoard, laneFor, stageOf } from '../../src/data/workboard';
import { BriefView } from '../../src/data/types';
import { cleanup, makeProject, tmp } from '../helpers';
import { toView } from '../../src/views/viewModel';
import { Snapshot } from '../../src/data/types';

const NOW = Date.parse('2026-12-16T12:00:00Z');

/** A backlog and briefs in ATRIO 2.6's template shapes. */
function project26(): string {
  const root = tmp('board26-');
  const b = (p: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
    fs.writeFileSync(path.join(root, p), text);
  };
  b('board/BACKLOG.md', [
    '# Backlog',
    '',
    '## P0',
    '',
    '| Id | Item | Size | Class | Estimate central | Estimate buffered | Measured |',
    '|---|---|---|---|---|---|---|',
    '| LL-1 | **Import ledger entries from a CSV file** (brief `ll-20261214-1`) | M | standard | 180k | 260k | 170k |',
    '| LL-4 | **Lock a closed month** | S | standard | 90k | 130k | - |',
    '',
    '## P1',
    '',
    '| Id | Item | Size | Class | Estimate central | Estimate buffered | Measured |',
    '|---|---|---|---|---|---|---|',
    '| LL-3 | **Currency per entry** (brief `ll-20261216-3`) | M | high-assurance | 400k | 600k | - |',
    '| LL-5 | **Tidy the docs index** | S | fast | <central> | <buffered> | <measured> |',
    '',
  ].join('\n'));
  b('board/briefs/ll-20261214-1.md', '---\nid: ll-20261214-1\nkind: brief\ndate: 2026-12-13\nclass: standard\n---\n# Brief ll-20261214-1: import ledger entries from a CSV file\n\n## Product acceptance (CTO), 2026-12-14 17:24\n**Accepted,** on the TL\'s report.\n');
  b('board/briefs/ll-20261216-3.md', '---\nid: ll-20261216-3\nkind: brief\ndate: 2026-12-15\nclass: high-assurance\n---\n# Brief ll-20261216-3: currency per entry\n\n**Status and authority.** New work, asked by the CEO. The budget is 400k tokens central. Not authorised: a new database.\n');
  b('board/briefs/ll-20261216-3/lanes.md', '# Lanes of brief ll-20261216-3\n\n## The plan\n- **Lane C1** (worker): the field.\n- **Lane C2** (worker): the rates.\n\n## Lane states\n- **C1:** merged at 4f2a.\n- **C2:** blocked on the rate source.\n');
  return root;
}

suite('the Board', () => {
  test('a 2.6 backlog: rows join the briefs that do them; columns, stages, given and took, dates and days', async () => {
    const root = project26();
    try {
      const briefs = await readBriefs(root);
      const bl = await readBacklog(root);
      assert.strictEqual(bl.rows?.length, 4, 'the template line with <placeholders> is still a row: its item is real');
      const cards = buildBoard(briefs, bl.rows ?? [], NOW);
      const by = (id: string) => cards.find((c) => c.id === id);
      assert.deepStrictEqual(cards.map((c) => [c.id, c.column]), [
        ['LL-1', 'done'],
        ['LL-4', 'backlog'],
        ['LL-3', 'progress'],
        ['LL-5', 'backlog'],
      ]);
      const done = by('LL-1');
      assert.strictEqual(done?.brief, 'll-20261214-1', 'the row keeps its id and names the brief that did it');
      assert.strictEqual(done?.title, 'Import ledger entries from a CSV file');
      assert.strictEqual(done?.budget, '180k central, 260k buffered');
      assert.strictEqual(done?.measured, '170k');
      assert.strictEqual(done?.closed, '2026-12-14');
      assert.strictEqual(done?.closedFrom, 'record');
      assert.strictEqual(done?.days, 1);
      assert.strictEqual(done?.level, 'P0');
      const going = by('LL-3');
      assert.strictEqual(going?.stage, 'blocked');
      assert.strictEqual(going?.cls, 'high-assurance');
      assert.strictEqual(going?.days, 1, 'open for a day by today');
      assert.ok(going?.links.some((l) => l.label === 'lane file' && l.src.file === 'board/briefs/ll-20261216-3/lanes.md'));
      assert.strictEqual(going?.src.file, 'board/BACKLOG.md', 'the card opens on its backlog line');
      assert.strictEqual(going?.brief, 'll-20261216-3');
      assert.strictEqual(by('LL-4')?.stage, 'ranked');
      assert.strictEqual(by('LL-5')?.budget, undefined, 'a template placeholder is no estimate');
    } finally {
      cleanup(root);
    }
  });

  test('the sidebar\'s Backlog is the Board\'s Backlog column: an item in flight is not counted twice', async () => {
    const root = project26();
    try {
      const briefs = await readBriefs(root);
      const bl = await readBacklog(root);
      const board = buildBoard(briefs, bl.rows ?? [], NOW);
      const snap = {
        ok: true, builtAt: NOW, project: { name: 'p', root: '/x', prefix: 'll', integrationBranch: 'main' }, trusted: true,
        roles: [], needs: [], glossary: [], briefs, board, backlog: bl.items, backlogTotal: bl.total,
        activity: [], timeline: { days: [], rows: [], source: 'board' as const }, worktrees: [], warnings: [],
      } as Snapshot;
      assert.strictEqual(bl.total, 3, 'the backlog file has three open rows, one of them in flight');
      const v = toView(snap, [], { safeReset: false, claudePanelLink: false, modelSummaries: false, readTranscripts: true, delivery: 'ask' } as never);
      assert.strictEqual(v.backlogTotal, board.filter((c) => c.column === 'backlog').length);
      assert.deepStrictEqual(v.backlog.map((b) => b.num), ['LL-4', 'LL-5']);
      const one = toView(snap, [], { safeReset: false, claudePanelLink: false, modelSummaries: false, readTranscripts: true, delivery: 'ask', backlogTop: 1 } as never);
      assert.deepStrictEqual([one.backlog.length, one.backlogTotal], [1, 2], 'the sidebar shows the top few of the full count');
    } finally {
      cleanup(root);
    }
  });

  test('the brief\'s own budget stands where the backlog gives no estimate; backlog dates come from git when given', async () => {
    const root = project26();
    try {
      fs.writeFileSync(path.join(root, 'board', 'BACKLOG.md'), '# Backlog\n\n| Id | Item | Size |\n|---|---|---|\n| LL-3 | **Currency per entry** (brief `ll-20261216-3`) | M |\n| LL-9 | **A later item** | S |\n');
      const briefs = await readBriefs(root);
      const bl = await readBacklog(root);
      const cards = buildBoard(briefs, bl.rows ?? [], NOW, { backlogLines: new Map([[6, '2026-12-10']]), briefFiles: new Map() });
      assert.strictEqual(cards.find((c) => c.id === 'LL-3')?.budget, 'The budget is 400k tokens central.');
      const later = cards.find((c) => c.id === 'LL-9');
      assert.strictEqual(later?.opened, '2026-12-10');
      assert.strictEqual(later?.openedFrom, 'git');
      assert.strictEqual(later?.days, 6);
    } finally {
      cleanup(root);
    }
  });

  test('the stage of a brief in flight, from its lane file', () => {
    const b = (lanes: string[], report = false): BriefView => ({ id: 'x-20261216-1', title: 't', accepted: false, consult: false, lanes: lanes.map((s, i) => ({ name: 'L' + i, state: s, src: { file: 'f' } })), report: report ? { src: { file: 'f' } } : undefined, src: { file: 'f' } });
    assert.strictEqual(stageOf(b([])), 'briefed');
    assert.strictEqual(stageOf(b(['started in its worktree'])), 'in flight');
    assert.strictEqual(stageOf(b(['built; review running'])), 'in review');
    assert.strictEqual(stageOf(b(['merged', 'held for the CEO'])), 'held');
    assert.strictEqual(stageOf(b(['merged', 'merged'])), 'merged');
    assert.strictEqual(stageOf(b(['merged'], true)), 'reported, waiting on the CTO\'s acceptance');
  });

  test('a lane runs a backlog item only when it says so: a lane numbered for a brief is not item N\'s', async () => {
    const root = tmp('lane-for-');
    try {
      const put = (p: string, text: string) => {
        fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
        fs.writeFileSync(path.join(root, p), text);
      };
      put('board/briefs/x-20261214-1.md', '---\nid: x-20261214-1\n---\n# Brief x-20261214-1: the joint plan\n');
      put('board/briefs/x-20261214-1/lanes.md', '# Lanes\n\n## The plan\n- **Lane 1** (brief -1, high-assurance): the check.\n- **Lane 2** (brief -2, standard): the release road.\n- **Lane 3** (brief -3, standard): a new skill.\n- **Lane 83**: backlog item 83, the guard\'s scanner.\n- **Lane 84**: `issue/ll-5-84`, backlog item 84, the scanner.\n');
      const [b] = await readBriefs(root);
      assert.deepStrictEqual(b.lanes.map((l) => [l.name, l.item]), [['1', undefined], ['2', undefined], ['3', undefined], ['83', '83'], ['84', '84']]);
      assert.strictEqual(laneFor('84', [b])?.brief.id, 'x-20261214-1', 'ATRIO\'s own form: the branch, then the item');
      assert.strictEqual(laneFor('2', [b]), undefined, 'Lane 2 is brief -2\'s lane, not backlog item 2\'s');
      assert.strictEqual(laneFor('#83', [b])?.brief.id, 'x-20261214-1');
      const named = { ...b, lanes: [{ name: 'item 9', state: 's', src: { file: 'f' } }] };
      assert.strictEqual(laneFor('9', [named])?.brief.id, 'x-20261214-1', '"item 9\'s lane" in prose');
      assert.strictEqual(laneFor('83', [{ ...b, itemsListed: true }]), undefined, 'a brief that lists its items has said what it carries');
    } finally {
      cleanup(root);
    }
  });

  test('the stage: a path is not a state, but two states joined by a slash are', () => {
    const b = (s: string): BriefView => ({ id: 'x-20261216-1', title: 't', accepted: false, consult: false, lanes: [{ name: 'A', state: s, src: { file: 'f' } }], src: { file: 'f' } });
    assert.strictEqual(stageOf(b('blocked/held')), 'blocked');
    assert.strictEqual(stageOf(b('built; see board/reviews/a-review.md')), 'in flight');
    assert.strictEqual(stageOf(b('built; notes in board/reviews/')), 'in flight');
    // ATRIO main's lane K, as the lane reader cuts it at 120 characters: the path's end is lost, not a review running.
    assert.strictEqual(stageOf(b('full suite at e9f19560 passed (3720 passed, 3 skipped), so the CEO\'s go stands; merging on its verdict board/reviews/is…')), 'in flight');
  });

  test('the sample project: rows in rank order, the brief in flight in progress, accepted briefs done', async () => {
    const root = makeProject();
    try {
      const briefs = await readBriefs(root);
      const bl = await readBacklog(root);
      const cards = buildBoard(briefs, bl.rows ?? [], NOW);
      const col = (c: string) => cards.filter((x) => x.column === c).map((x) => x.id);
      assert.deepStrictEqual(col('backlog'), ['#12', '#7', '#3', '#21']);
      assert.deepStrictEqual(col('progress'), ['#9']);
      assert.ok(col('done').includes('demo-20261214-5'));
      assert.strictEqual(cards.find((c) => c.id === '#9')?.stage, 'in review');
      assert.strictEqual(cards.find((c) => c.id === '#9')?.brief, 'demo-20261215-1');
      assert.strictEqual(cards.find((c) => c.id === 'demo-20261214-5')?.closed, '2026-12-14');
      assert.ok(!cards.some((c) => c.title.includes('unranked finding')), 'a finding waiting for its rank is not on the board');
    } finally {
      cleanup(root);
    }
  });

  test('ATRIO main\'s own board: a row that only mentions a brief stays in the Backlog; a brief that names its item moves it; one card per row', async () => {
    // The shape of ATRIO's own board/BACKLOG.md and briefs on main (December 2026): the older "| # | P | Item | Size |"
    // table, rows that cite the brief a finding came from, and briefs that name their item in the title.
    const root = tmp('boardmain-');
    const b = (p: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(root, p)), { recursive: true });
      fs.writeFileSync(path.join(root, p), text);
    };
    try {
      b('board/BACKLOG.md', [
        '# Backlog',
        '',
        '**In flight:** `atrio-20261215-1`.',
        '',
        '**Accepted:** items 1 to 3 (brief `atrio-20261211-1`).',
        '',
        '| # | P | Item | Size |',
        '|---|---|---|---|',
        '| 22 | P2 | **A worker\'s merge can stall** (brief `atrio-20261213-4`: a worker ran into it while merging). The fix is a retry. | S |',
        '| 23 | P2 | **The guard names the rule it applied.** Found in brief `atrio-20261213-4` and again in `atrio-20261214-7`. | S |',
        '| 74 | P0 | **The machine\'s forbidden command forms.** | M |',
        '| 78 | P1 | **The CEO\'s new README.** | S |',
        '| 80 | P3 | **A later item.** | S |',
        '',
      ].join('\n'));
      b('board/briefs/atrio-20261213-4.md', '---\nid: atrio-20261213-4\nkind: brief\ndate: 2026-12-13\n---\n# Brief atrio-20261213-4: merges that are faster\n\n## Product acceptance (CTO), 2026-12-13 20:00\n**Accepted.**\n');
      b('board/briefs/atrio-20261214-7.md', '---\nid: atrio-20261214-7\nkind: brief\ndate: 2026-12-14\n---\n# Brief atrio-20261214-7: the before-baseline\n\n## Product acceptance (CTO), 2026-12-14 21:00\n**Accepted.**\n');
      b('board/briefs/atrio-20261215-1.md', '---\nid: atrio-20261215-1\nkind: brief\ndate: 2026-12-15\n---\n# Brief atrio-20261215-1: the forbidden command forms, refused by the guard (backlog item 74, P0)\n');
      b('board/briefs/atrio-20261215-2.md', '---\nid: atrio-20261215-2\nkind: brief\ndate: 2026-12-15\n---\n# Brief atrio-20261215-2: the CEO\'s new README (backlog item 78)\n\n## Product acceptance (CTO), 2026-12-15 08:53\n**Accepted.**\n');
      const briefs = await readBriefs(root);
      assert.deepStrictEqual(briefs.find((x) => x.id === 'atrio-20261215-1')?.items, ['74'], 'the level beside the number is not an item');
      const bl = await readBacklog(root);
      const cards = buildBoard(briefs, bl.rows ?? [], NOW);
      const col = (c: string) => cards.filter((x) => x.column === c).map((x) => x.id);
      assert.deepStrictEqual(col('backlog'), ['#22', '#23', '#80'], 'a brief a row only mentions moves nothing');
      assert.deepStrictEqual(col('progress'), ['#74']);
      assert.deepStrictEqual(col('done'), ['#78', 'atrio-20261213-4', 'atrio-20261214-7']);
      assert.strictEqual(cards.find((c) => c.id === '#74')?.brief, 'atrio-20261215-1');
      assert.strictEqual(cards.find((c) => c.id === '#78')?.title, 'The CEO\'s new README', 'the row keeps its own title');
      assert.strictEqual(new Set(cards.map((c) => c.key)).size, cards.length, 'no card twice');
    } finally {
      cleanup(root);
    }
  });
});
