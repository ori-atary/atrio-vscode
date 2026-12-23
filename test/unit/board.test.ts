import * as assert from 'assert';
import { acceptedList, briefOrder, decisionsForCeo, inFlight, isAccepted, readBacklog, readBriefs, readCeoPage, readNeeds, readStateFile, sentencesOf } from '../../src/data/board';
import { BriefView } from '../../src/data/types';
import * as fs from 'fs';
import * as path from 'path';
import { windowSize } from '../../src/views/viewModel';
import { cleanup, makeProject, tmp } from '../helpers';

/** A need's id without the part that follows its words. */
const kindOf = (id: string) => id.replace(/:[0-9a-f]{12}$/, '');

suite('board records', () => {
  let root: string;
  suiteSetup(() => {
    root = makeProject();
  });
  suiteTeardown(() => cleanup(root));

  test('briefs: title without its id, lanes from the plan, state from the latest dated line', async () => {
    const briefs = await readBriefs(root);
    const b = briefs.find((x) => x.id === 'demo-20261215-1') as BriefView;
    assert.strictEqual(b.title, 'the export command');
    assert.strictEqual(b.cls, 'standard');
    assert.deepStrictEqual(b.lanes.map((l) => l.name), ['E1', 'E2']);
    assert.match(b.latest?.text ?? '', /Lane E1 built/);
    assert.strictEqual(b.accepted, false);
    assert.match(b.decisionsForCeo?.text ?? '', /includes the reviews/);
  });

  test('acceptance in each shape the board has used counts; a held-open note does not', () => {
    assert.ok(isAccepted('## Product acceptance (CTO), 2026-12-14\n**Accepted,** on the report.'));
    assert.ok(isAccepted('## Acceptance\n2026-12-13: **accepted** on the report.'));
    assert.ok(isAccepted('## Rulings\n- x/cto/3 (ruling, acceptance): the answer is accepted.'));
    assert.ok(!isAccepted('## Held open at acceptance\nnothing yet'));
  });

  test('a bold "Accepted" in a lane\'s bullet is not the brief\'s acceptance', () => {
    // The shape of a long brief in flight: a ruling on a lane's scope, with a bold "Accepted" heading its list.
    const brief = [
      '---',
      'id: demo-20261216-2',
      '---',
      '# Brief demo-20261216-2: the working version',
      '',
      '## Lanes',
      '',
      '**Scope `demo-20261216-2/cto/36`** (05:42 local; the CTO, on the TL\'s draft):',
      '- **Accepted, the TL\'s five points:**',
      '  1. No new flag.',
      '  2. The helpers lose two tools.',
      '- **Held, one point:** the manual waits.',
      '',
    ].join('\n');
    assert.ok(!isAccepted(brief));
    assert.ok(isAccepted(brief + '\n## Product acceptance (CTO), 2026-12-19 10:00\n**Accepted,** on the TL\'s report.\n'));
    assert.ok(!isAccepted('## Lane T accepted (2026-12-12; product acceptance of one lane)\nLane T only.'));
  });

  test('the backlog\'s In flight list alone decides; a parked brief and one it does not name are not in flight', async () => {
    const dir = tmp('backlog');
    try {
      const briefs = path.join(dir, 'board', 'briefs');
      fs.mkdirSync(briefs, { recursive: true });
      const write = (id: string, date: string, body = '') =>
        fs.writeFileSync(path.join(briefs, `${id}.md`), `---\nid: ${id}\nfrom: CTO\nto: TL\ndate: ${date}\n---\n# Brief ${id}: ${id}\n\n## Outcome\nA thing.\n${body}`);
      write('demo-20261211-2', '2026-12-11');
      write('demo-20261211-3', '2026-12-11');
      write('demo-20261211-4', '2026-12-11');
      write('demo-20261216-2', '2026-12-16', '\n**Scope:**\n- **Accepted, the TL\'s points:**\n  1. One.\n');
      fs.writeFileSync(
        path.join(dir, 'board', 'BACKLOG.md'),
        [
          '# Backlog',
          '',
          'Ranked by the CTO, in rank order.',
          '',
          '**In flight:**',
          '- `demo-20261216-2`, the working version (item 89 and the items it carries).',
          '',
          '**Parked, to be re-ranked:** `demo-20261211-2` (lane T accepted; lanes P and V not run since 2026-12-12). It',
          'has not moved since.',
          '',
          '**Accepted:** `demo-20261211-4`, the rename (merged abc1234; item 3 done; accepted 2026-12-12); `demo-20261211-9`, the',
          'guards (2026-12-12, with `demo-20261211-3` as its named escape).',
          '',
          '| # | P | Item | Size |',
          '|---|---|---|---|',
          '| 1 | P1 | **A thing.** | S |',
          '',
        ].join('\n'),
      );
      const read = await readBriefs(dir);
      assert.deepStrictEqual(read.filter(inFlight).map((b) => b.id), ['demo-20261216-2']);
      assert.deepStrictEqual(read.filter((b) => b.accepted).map((b) => b.id), ['demo-20261211-4'], 'accepted by the backlog\'s list, by the id that opens an entry');
      assert.deepStrictEqual(acceptedList(fs.readFileSync(path.join(dir, 'board', 'BACKLOG.md'), 'utf8')), ['demo-20261211-4', 'demo-20261211-9']);
      // The backlog's real shapes: a "; " inside brackets is not a new entry, and a line may open with bold words.
      const para = [
        '**Accepted:** `demo-20261214-1`, the guard (merged 5ee8642; `demo-20261214-7` had the baseline; accepted 2026-12-14); `demo-20261214-2`,',
        'numbered releases (merged 8d247d8); `demo-20261214-11`, the standard v2.6 (merged a5a127c;',
        '**released as v2.6**, tagged on a5a127c); `demo-20261213-4`, faster merges.',
        '',
        '**Done:** `demo-20261214-6`, the adoption guide.',
      ].join('\n');
      assert.deepStrictEqual(acceptedList(para), ['demo-20261214-1', 'demo-20261214-2', 'demo-20261214-11', 'demo-20261213-4']);
      // A bracket left unclosed does not hide the entries on the lines after it.
      const open = ['**Accepted:** `demo-20261212-3`, the name map (merged ca41d9c, accepted 2026-12-12; `demo-20261212-1`, the record rule;', '`demo-20261211-4`, the rename (2026-12-12).'].join('\n');
      assert.deepStrictEqual(acceptedList(open), ['demo-20261212-3', 'demo-20261211-4']);
      const midLine = ['**Accepted:** `demo-20261212-3`, the name map (merged ca41d9c, accepted 2026-12-12', 'and more; `demo-20261211-4`, the rename (2026-12-12).'].join('\n');
      assert.deepStrictEqual(acceptedList(midLine), ['demo-20261212-3', 'demo-20261211-4']);
    } finally {
      cleanup(dir);
    }
  });

  test('in flight: not accepted, and a consult only until its answer is on file', async () => {
    const briefs = await readBriefs(root);
    assert.deepStrictEqual(briefs.filter(inFlight).map((b) => b.id), ['demo-20261215-1']);
    const consult = briefs.find((b) => b.id === 'demo-20261214-2') as BriefView;
    assert.strictEqual(consult.consult, true);
    assert.strictEqual(consult.answered?.file, 'docs/consults/demo-20261214-2.md');
    assert.strictEqual(consult.title, 'where the export writes its file');
  });

  test('briefs are ordered by date, then by number (so -10 follows -9)', () => {
    const b = (id: string, date: string) => ({ id, date }) as BriefView;
    const sorted = [b('a-20261214-10', '2026-12-14'), b('a-20261214-9', '2026-12-14'), b('a-20261213-1', '2026-12-13')].sort(briefOrder);
    assert.deepStrictEqual(sorted.map((x) => x.id), ['a-20261213-1', 'a-20261214-9', 'a-20261214-10']);
  });

  test('backlog: ranked rows in document order, the unranked findings left out', async () => {
    const bl = await readBacklog(root);
    assert.deepStrictEqual(bl.items.map((i) => i.num), ['12', '7', '9', '3', '21']);
    assert.strictEqual(bl.total, 5);
    assert.strictEqual(bl.items[0].level, 'P0');
    assert.strictEqual(bl.items[1].title, 'First value in ten minutes');
    assert.strictEqual(bl.items[0].src.line, 10);
  });

  test('state file: last event, work in flight, open checklist only', async () => {
    const s = await readStateFile(root, 'cto');
    assert.match(s?.lastEvent?.text ?? '', /export brief is out/);
    assert.strictEqual(s?.inFlight.length, 3);
    assert.strictEqual(s?.received.length, 1);
    assert.deepStrictEqual(s?.openChecklist.map((c) => c.text), ['Rank the finding in the backlog.']);
  });

  test('needs: the open brief\'s decisions first, then forward-looking lines of the CTO\'s state, marked inferred', async () => {
    const briefs = await readBriefs(root);
    const needs = await readNeeds(root, briefs, await readStateFile(root, 'cto'));
    assert.match(needs[0].question, /^Brief demo-20261215-1: Whether the export includes the reviews/);
    assert.ok(!needs[0].inferred);
    const inferred = needs.filter((n) => n.inferred).map((n) => n.question);
    assert.ok(inferred.some((q) => /waits for you/.test(q)));
    assert.ok(!inferred.some((q) => /go 2026-12-14-go-release/.test(q)), 'a go already given is history, not a wait');
  });

  test('needs: a state line that asks the brief\'s own question folds into the brief\'s card, which names it', async () => {
    const needs = await readNeeds(root, await readBriefs(root), await readStateFile(root, 'cto'));
    assert.deepStrictEqual(needs.map((n) => kindOf(n.id)), ['brief:demo-20261215-1', 'cto']);
    assert.deepStrictEqual(needs[0].alsoIn, [{ file: 'board/state/cto.md', line: 10 }]);
    assert.strictEqual(needs[1].alsoIn, undefined);
  });

  test('needs: a sentence that names the brief but asks a question of its own is listed, not folded', async () => {
    const briefs = await readBriefs(root);
    const cto = await readStateFile(root, 'cto');
    assert.ok(cto);
    cto.inFlight.push({ text: 'demo-20261215-1: Open for the CEO: whether we double the cloud budget for March.', line: 13 });
    const needs = await readNeeds(root, briefs, cto);
    assert.strictEqual(needs.length, 3);
    assert.deepStrictEqual(needs[0].alsoIn, [{ file: 'board/state/cto.md', line: 10 }]);
    const own = needs.find((n) => n.src.line === 13);
    assert.ok(own?.inferred);
    assert.match(own.question, /double the cloud budget/);
    assert.strictEqual(own.summary?.feature?.briefId, 'demo-20261215-1');
  });

  test('needs: a bullet naming the brief with an unrelated question stays its own inferred item', async () => {
    const briefs = await readBriefs(root);
    const needs = await readNeeds(root, briefs, {
      file: 'board/state/cto.md',
      inFlight: [{ text: 'demo-20261215-1 (the export): lane E1 built. Open for the CEO: the docs page wording.', line: 10 }],
      received: [],
      openChecklist: [],
    });
    assert.deepStrictEqual(needs.map((n) => kindOf(n.id)), ['brief:demo-20261215-1', 'cto']);
    assert.strictEqual(needs[0].alsoIn, undefined);
    assert.strictEqual(needs[1].question, 'Open for the CEO: the docs page wording.');
  });

  test('needs: "him" and "his" read "you" and "your" only inside the waiting phrase, and never in the record\'s words', async () => {
    const needs = await readNeeds(root, [], {
      file: 'board/state/cto.md',
      inFlight: [{ text: 'Ask him about the docs; the tag waits for him. His evening list has the tag.', line: 4 }],
      received: [],
      openChecklist: [],
    });
    assert.deepStrictEqual(needs.map((n) => n.question), ['Ask him about the docs; the tag waits for you.', 'Your evening list has the tag.']);
    assert.strictEqual(needs[0].detail, 'Ask him about the docs; the tag waits for him. His evening list has the tag.');
  });

  test('needs: a whole sentence, never a clause cut off at a semicolon or a file name', async () => {
    assert.deepStrictEqual(sentencesOf('Open for the CEO: "it" or "them" in CLAUDE.md L6; the website line. Next one.'), [
      'Open for the CEO: "it" or "them" in CLAUDE.md L6; the website line.',
      'Next one.',
    ]);
    assert.deepStrictEqual(sentencesOf('Ceilings to 1.5x; v2.6 is out. 3 items wait.'), ['Ceilings to 1.5x; v2.6 is out.', '3 items wait.']);
    const needs = await readNeeds(root, [], {
      file: 'board/state/cto.md',
      inFlight: [{ text: 'Overnight: the CEO away; ceilings to 1.5x; gated merges and the tag wait for him.', line: 3 }],
      received: [],
      openChecklist: [],
    } as never);
    assert.deepStrictEqual(needs.map((n) => n.question), ['Overnight: the CEO away; ceilings to 1.5x; gated merges and the tag wait for you.']);
  });

  test('the CEO page: the CTO\'s "CEO pages" line when there is no BOARD.md', async () => {
    const fs = await import('fs');
    const page = await readCeoPage(root, fs.readFileSync(`${root}/board/state/cto.md`, 'utf8'));
    assert.strictEqual(page?.url, 'https://claude.ai/artifact/SampleCeoPage01');
  });

  test('decisions for the CEO: none when the paragraph says none', () => {
    assert.strictEqual(decisionsForCeo('**Decisions for the CEO.** None.\n'), undefined);
  });
});

// The forms ATRIO 2.6's own templates give a fresh project (atrio_adopt.py board), as a live run wrote them.
suite('board records in ATRIO 2.6 template form', () => {
  let root: string;
  const put = (rel: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  };
  suiteSetup(() => {
    root = tmp('template-board');
    put('board/BACKLOG.md', [
      '# Backlog', '', '## P1', '',
      '| Id | Item | Size | Class | Estimate central | Estimate buffered | Measured |',
      '|---|---|---|---|---|---|---|',
      '| LL-1 | Import entries from a CSV file (brief ll-1, accepted) | M | standard | 180k | 260k | 170k |',
      '| LL-2 | A monthly summary report (brief ll-2) | M | standard | 150k | 220k | |',
      '| LL-3 | Currency per entry | L | high-assurance | 400k | 600k | - |', '',
    ].join('\n'));
    put('board/briefs/ll-2.md', '---\nid: ll-2\nkind: brief\n---\n# Brief ll-2: a monthly summary report\n\n**Decisions for the CEO.** Whether empty months show as zero.\n');
    put('board/briefs/ll-2/lanes.md', '# Lanes of brief ll-2\n\n## Lane states\n- R1 sums: in flight, .worktrees/ll-2-sums.\n- R2 command: waits on R1.\n');
    put('board/state/cto.md', '# State of the CTO\n\n## Work in flight, with agent task ids and brief ids\n- ll-2 (LL-2, monthly summary): brief out to the TL; one question waits for the CEO.\n- ll-9 waits for him: a go on the release.\n');
  });
  suiteTeardown(() => cleanup(root));

  test('an accepted row, with its measured cost written, stays in the file but is not open work', async () => {
    const bl = await readBacklog(root);
    assert.deepStrictEqual(bl.items.map((i) => i.num), ['LL-2', 'LL-3']);
    assert.strictEqual(bl.total, 2);
    assert.strictEqual(bl.accepted, 1);
  });

  test('lanes named "R1 sums:" in the lane states, each with its own state', async () => {
    const b = (await readBriefs(root)).find((x) => x.id === 'll-2') as BriefView;
    assert.deepStrictEqual(b.lanes.map((l) => [l.name, l.state]), [
      ['R1', 'in flight, .worktrees/ll-2-sums.'],
      ['R2', 'waits on R1.'],
    ]);
  });

  test('a placeholder in code in a state line keeps its brackets in the question, the record\'s words and the summary', async () => {
    put('board/state/tl-x.md', '# State\n\n## Work in flight\n- The installer at `<root>/install.py` waits for his go, because the old one breaks `<root>/skills/`.\n');
    const needs = await readNeeds(root, [], await readStateFile(root, 'tl-x'));
    assert.strictEqual(needs[0].question, 'The installer at <root>/install.py waits for your go, because the old one breaks <root>/skills/.');
    assert.strictEqual(needs[0].detail, 'The installer at <root>/install.py waits for his go, because the old one breaks <root>/skills/.');
    assert.match(needs[0].summary?.what ?? '', /<root>\/install\.py/);
  });

  test('a lane file that lists no lanes: a lane of another brief named in its prose is not one of its lanes', async () => {
    put('board/briefs/ll-5.md', '---\nid: ll-5\nkind: brief\n---\n# Brief ll-5: the yearly view\n');
    put('board/briefs/ll-5/lanes.md', '# Lanes of brief ll-5\n\n## Lane states\n- A: built, review running.\n- A merged. Lane P of brief 2 rebases onto it before it merges.\n- Lane Q (brief 3) waits for it too.\n');
    const b = (await readBriefs(root)).find((x) => x.id === 'll-5') as BriefView;
    assert.deepStrictEqual(b.lanes.map((l) => l.name), ['A']);
  });

  test('a state line that only repeats a brief\'s own question is not a second need; an id keeps its case', async () => {
    const needs = await readNeeds(root, await readBriefs(root), await readStateFile(root, 'cto'));
    assert.strictEqual(kindOf(needs[0].id), 'brief:ll-2');
    assert.strictEqual(needs.length, 2);
    assert.match(needs[1].question, /^ll-9 waits for you/);
  });

  test('a state line that names a brief whose question is on a card is named on that card, once per line', async () => {
    const briefs = await readBriefs(root);
    const needs = await readNeeds(root, briefs, await readStateFile(root, 'cto'));
    assert.deepStrictEqual(needs[0].alsoIn, [{ file: 'board/state/cto.md', line: 4 }]);
    const twice = await readNeeds(root, briefs, {
      file: 'board/state/cto.md',
      inFlight: [{ text: 'll-2 waits for the CEO. The ll-2 decision still waits on the CEO.', line: 6 }],
      received: [],
      openChecklist: [],
    });
    assert.deepStrictEqual(twice.map((n) => kindOf(n.id)), ['brief:ll-2']);
    assert.deepStrictEqual(twice[0].alsoIn, [{ file: 'board/state/cto.md', line: 6 }]);
  });

  test('a sentence naming a brief folds as a pointer only when nothing but generic words is left; else it is listed', async () => {
    const needs = await readNeeds(root, await readBriefs(root), {
      file: 'board/state/cto.md',
      inFlight: [
        { text: 'll-2: one question waits for the CEO.', line: 4 },
        { text: 'll-2: the CEO decides which cloud vendor we pay.', line: 5 },
        { text: 'll-2 needs the CEO to approve a second reviewer.', line: 6 },
        { text: 'll-2: Open for the CEO: whether we double the cloud budget.', line: 7 },
        { text: 'll-2: one question waits for the CEO; the CEO decides the vendor.', line: 8 },
        { text: 'll-2: one question waits for the CEO; the budget doubles in March, if he agrees.', line: 9 },
      ],
      received: [],
      openChecklist: [],
    });
    assert.deepStrictEqual(needs[0].alsoIn, [{ file: 'board/state/cto.md', line: 4 }]);
    assert.deepStrictEqual(needs.slice(1).map((n) => [n.src.line, n.inferred]), [[5, true], [6, true], [7, true], [8, true], [9, true]]);
    // Before the wait: a status clause is not read, but one that asks or speaks of the CEO may be the ask itself.
    const before = await readNeeds(root, await readBriefs(root), {
      file: 'board/state/cto.md',
      inFlight: [
        { text: 'll-2: whether we drop the export; one question waits for the CEO.', line: 10 },
        { text: 'll-2: the CEO must pick a cloud vendor; one question waits for the CEO.', line: 11 },
        { text: 'll-2: brief out to the TL; one question waits for the CEO.', line: 12 },
      ],
      received: [],
      openChecklist: [],
    });
    assert.deepStrictEqual(before[0].alsoIn, [{ file: 'board/state/cto.md', line: 12 }]);
    assert.deepStrictEqual(before.slice(1).map((n) => [n.src.line, n.inferred]), [[10, true], [11, true]]);
  });

  test('the window size says what a percent is a percent of, and where the number came from', () => {
    assert.strictEqual(windowSize({ window: 400_000, compactsAt: 65, source: 'legacy', note: 'profile value not set' }),
      "400k tokens, compacts at 65%, from the project's .claude/roleopt.json (the installation profile sets no value for this seat yet)");
    assert.strictEqual(windowSize({ window: 1_000_000, compactsAt: 90, source: 'profile' }), '1000k tokens, compacts at 90%, from the installation profile');
    assert.strictEqual(windowSize(undefined), undefined);
  });
});

suite('a need\'s id follows its question, not its place', () => {
  let root: string;
  suiteSetup(() => {
    root = tmp('ids');
  });
  suiteTeardown(() => cleanup(root));

  const ids = async (decisions: string[], state: string[] = []) => {
    fs.mkdirSync(path.join(root, 'board'), { recursive: true });
    fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), ['# Board', '', '## Decisions waiting', '', ...decisions, ''].join('\n'));
    const cto = { file: 'board/state/cto.md', inFlight: state.map((text, i) => ({ text, line: i + 4 })), received: [], openChecklist: [] };
    return new Map((await readNeeds(root, [], cto)).map((n) => [n.question, n.id]));
  };
  const A = 'CEO-1 (request 178): May we publish the page?';
  const B = 'Which colour is the button?';

  test('the same question on another line keeps its id; another question on its line gets another', async () => {
    const was = await ids(['- ' + A, '- ' + B]);
    const shifted = await ids(['- A new question first?', '- ' + A, '- ' + B]);
    assert.strictEqual(shifted.get(A), was.get(A));
    assert.strictEqual(shifted.get(B), was.get(B));
    assert.strictEqual(new Set(shifted.values()).size, 3);
    const replaced = await ids(['- Do we hire a second tester?', '- ' + B]);
    assert.ok(![...was.values()].includes(replaced.get('Do we hire a second tester?') as string));
  });

  test('a reworded ask under the same permanent ID is another id', async () => {
    const was = await ids(['- ' + A]);
    const reworded = 'CEO-1 (request 178): May we publish the page and its pictures?';
    assert.notStrictEqual((await ids(['- ' + reworded])).get(reworded), was.get(A));
  });

  test('a state line\'s ask keeps its id when the line moves', async () => {
    const ask = 'Open for the CEO: the docs page wording.';
    const was = await ids([], [ask]);
    const moved = await ids([], ['Open for the CEO: the price of the plan.', ask]);
    assert.strictEqual(moved.get(ask), was.get(ask));
    assert.strictEqual(new Set(moved.values()).size, 2);
  });
});
