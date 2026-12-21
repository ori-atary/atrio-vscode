import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { decisionItems, definitionOfDone, parseBrief, readBriefs, readCeoNext, readGlossary, readNeeds } from '../../src/data/board';
import { summarise } from '../../src/data/summary';
import { BacklogRow, BriefView } from '../../src/data/types';
import { cleanup, makeProject } from '../helpers';

const brief = (over: Partial<BriefView>): BriefView => ({ id: 'll-20261216-3', title: 'Monthly report exports', accepted: false, consult: false, lanes: [], src: { file: 'board/briefs/ll-20261216-3.md', line: 10 }, ...over });

suite('the CEO summary of a decision', () => {
  test('a default the record argues against is never marked, and two marks are none', () => {
    const marks = (q: string) => summarise(q, { briefs: [] }).options.filter((o) => o.recommended).map((o) => o.label);
    assert.deepStrictEqual(marks('Choose the lane: merge or do not merge. Recommended: do not merge.'), ['Do not merge']);
    assert.deepStrictEqual(marks('Choose the lane: merge or do not merge. Recommended: merge.'), ['Merge']);
    assert.deepStrictEqual(marks('Old branches (all of them): keep or delete. Recommended: do not delete.'), []);
    assert.deepStrictEqual(marks('Old branches: keep or delete? Recommended: keep, do not delete.'), ['Keep']);
    assert.deepStrictEqual(marks('Old branches: keep or delete? Recommended: keep and delete.'), []);
    for (const no of ['don\u2019t delete', 'anything but delete', 'hold off on delete', 'wait with delete', 'leave them, delete only if asked', 'delete only if asked', 'keep or delete']) {
      assert.deepStrictEqual(marks(`Old branches: keep or delete? Recommended: ${no}.`), [], no);
    }
    assert.deepStrictEqual(marks('Release: ship now, without docs or wait? Recommended: wait.'), ['Wait']);
    assert.deepStrictEqual(marks('Pick (A keep it, B delete it). Recommended: A or B.'), []);
    for (const no of ['A is wrong, B', 'A unless it breaks']) {
      assert.deepStrictEqual(marks(`Pick (A keep it, B delete it). Recommended: ${no}.`), [], no);
    }
    for (const no of ['do not wait', 'no objection', 'approve neither', 'approve nothing']) {
      assert.deepStrictEqual(marks(`Merge it? Recommended: ${no}.`), [], no);
    }
    assert.deepStrictEqual(marks('Merge it? Recommended: yes, but not yet.'), ['Yes']);
    assert.deepStrictEqual(marks('Merge it? Recommended: yes!'), ['Yes']);
    assert.deepStrictEqual(marks('Merge it? Recommended: don\u2019t.'), ['No']);
    assert.deepStrictEqual(marks('Which one? Options: A; B. Default: A.'), ['A']);
    assert.deepStrictEqual(marks('Go or wait? Recommended: go.'), ['Go']);
    assert.deepStrictEqual(marks('Old branches: keep or delete? Recommended: delete, once the release is out.'), []);
    assert.deepStrictEqual(marks('Which one? Options: plugin only; both. Default: plugin.'), ['Plugin only']);
  });

  test('a status note or an order is not the reason: it is a note, and the reason is read or missing', () => {
    const s = summarise('Go on the setup file. Reviews passed with minors. The CTO recommends yes.', { briefs: [] });
    assert.strictEqual(s.soWhat, undefined);
    assert.strictEqual(s.soWhatMissing, true);
    assert.match(s.recordAdds ?? '', /Reviews passed with minors\./);
    // The same after the default: only words that say why are its reason.
    for (const after of ['Reviews passed with minors.', 'The TL with /model x, then /atrio-tl.', 'The Architect agrees.', 'Reviews passed before noon.']) {
      const x = summarise(`Merge the guard? Recommended: yes. ${after}`, { briefs: [] });
      assert.strictEqual(x.soWhat, undefined, after);
      assert.strictEqual(x.recordAdds, after);
    }
    assert.strictEqual(summarise('Merge the guard? Recommended: yes. It affects every user.', { briefs: [] }).soWhat, 'It affects every user.');
    // A report is no reason though it holds a reason's word, nor in a decision written with "Default:".
    assert.strictEqual(summarise('Merge it? Recommended: yes. Reviews passed, so it is ready.', { briefs: [] }).soWhat, undefined);
    assert.strictEqual(summarise('Merge it? Default: yes. Reviews passed with minors.', { briefs: [], shaped: true }).recordAdds, 'Reviews passed with minors.');
    const t = summarise('Reopen the TL window? The TL with /model x, then /atrio-tl.', { briefs: [] });
    assert.strictEqual(t.soWhat, undefined);
    assert.match(t.recordAdds ?? '', /then \/atrio-tl/);
    assert.match(summarise('Merge it? The release waits on it.', { briefs: [] }).soWhat ?? '', /release waits/);
  });

  test('a brief\'s decision in the template\'s shape: options, the default marked, its reason as So what', () => {
    const b = brief({ short: 'You get the month as a file your accountant can open. Two briefs wait on it.', shortSrc: { file: 'board/briefs/ll-20261216-3.md', line: 14 } });
    const s = summarise('Which export ships first? Options: CSV first; PDF first; both together. Default: CSV first, because it is half the work and two briefs need it.', { briefs: [b], briefId: b.id, shaped: true });
    assert.strictEqual(s.feature?.name, 'Monthly report exports');
    assert.strictEqual(s.feature?.impact, 'You get the month as a file your accountant can open.');
    assert.deepStrictEqual(s.feature?.src, { file: 'board/briefs/ll-20261216-3.md', line: 14 });
    assert.strictEqual(s.what, 'Which export ships first?');
    assert.deepStrictEqual(s.options, [{ label: 'CSV first', recommended: true }, { label: 'PDF first', recommended: false }, { label: 'Both together', recommended: false }]);
    assert.strictEqual(s.soWhat, 'It is half the work and two briefs need it');
    assert.deepStrictEqual(s.derived, [], 'every part read from a labelled field');
  });

  test('a free bullet on the CEO\'s page: a yes or no, the recommendation kept, the reason marked as cut from the words', () => {
    const s = summarise('Ship the CSV export before the PDF one? The CTO recommends the CSV first: it is half the work and two briefs need it.', { briefs: [] });
    assert.strictEqual(s.feature, undefined);
    assert.strictEqual(s.what, 'Ship the CSV export before the PDF one?');
    assert.deepStrictEqual(s.options.map((o) => o.label), ['Yes', 'No']);
    assert.strictEqual(s.recommendation, 'the CSV first');
    assert.strictEqual(s.soWhat, 'It is half the work and two briefs need it.');
    assert.deepStrictEqual(s.derived.sort(), ['options', 'soWhat']);
  });

  test('"A or B?" gives two options; an open question gives none; a cited brief names the feature', () => {
    assert.deepStrictEqual(summarise('Keep Python 3.13 or move to 3.14?', { briefs: [] }).options.map((o) => o.label), ['Keep Python 3.13', 'Move to 3.14']);
    assert.deepStrictEqual(summarise('Which day suits the demo?', { briefs: [] }).options, []);
    const s = summarise('Brief ll-20261216-3 waits on the export order: CSV or PDF first?', { briefs: [brief({})] });
    assert.strictEqual(s.feature?.name, 'Monthly report exports');
    assert.ok(s.derived.includes('feature'), 'found by a cited id, not the brief\'s own decision');
  });

  test('a state line with no question: What is its sentence, marked, and never repeated as So what', () => {
    const s = summarise('Open for the CEO: the website line.', { briefs: [], inferred: true });
    assert.strictEqual(s.what, 'The website line.');
    assert.strictEqual(s.soWhat, undefined);
    assert.ok(s.derived.includes('what'));
    assert.strictEqual(s.soWhatMissing, false, 'a state line that asks nothing may be a status note: no "Not given"');
  });

  test('an ask with no reason says so: So what is marked missing, never filled in', () => {
    const recorded = summarise('Which export ships first? Options: CSV first; PDF first.', { briefs: [] });
    assert.strictEqual(recorded.soWhat, undefined);
    assert.strictEqual(recorded.soWhatMissing, true, 'a recorded decision with no reason');
    assert.ok(!recorded.derived.includes('soWhat'), 'nothing was cut from the words, so nothing is marked as cut');
    const fromState = summarise('Open for the CEO: keep the old flag?', { briefs: [], inferred: true });
    assert.strictEqual(fromState.soWhatMissing, true, 'a state line that asks a question');
    const bare = summarise('Open for the CEO: the website line.', { briefs: [] });
    assert.strictEqual(bare.soWhatMissing, true, 'a line on the CEO\'s page or in a brief is an ask by where it stands');
    const given = summarise('Ship the CSV export first? It is half the work.', { briefs: [] });
    assert.strictEqual(given.soWhat, 'It is half the work.');
    assert.strictEqual(given.soWhatMissing, false);
  });

  test('a state line that asks "whether" and gives no reason shows So what as not given', () => {
    const s = summarise('Open for the CEO: whether the export includes the reviews.', { briefs: [], inferred: true });
    assert.strictEqual(s.what, 'Whether the export includes the reviews.');
    assert.strictEqual(s.soWhat, undefined);
    assert.strictEqual(s.soWhatMissing, true);
  });

  test('no part ends in a stray "*" left by a broken bold or italic mark', () => {
    const s = summarise('Which export ships first? Options: CSV first; PDF first*. Default: CSV first*, because it is half the work*.', { briefs: [brief({ title: 'Monthly report exports*', short: 'You get the month as a file*. Two briefs wait on it.' })], briefId: 'll-20261216-3', shaped: true });
    assert.strictEqual(s.feature?.name, 'Monthly report exports');
    assert.strictEqual(s.feature?.impact, 'You get the month as a file.');
    assert.deepStrictEqual(s.options, [{ label: 'CSV first', recommended: true }, { label: 'PDF first', recommended: false }]);
    assert.strictEqual(s.recommendation, 'CSV first');
    assert.strictEqual(s.soWhat, 'It is half the work');
  });

  test('a list under "Decisions for the CEO" is one decision per item', () => {
    const items = decisionItems('**Decisions for the CEO.**\n- Which export first? Options: CSV; PDF. Default: CSV.\n- Keep the old flag or drop it?\n  It costs a day.\n\n**Out of scope.** x');
    assert.deepStrictEqual(items.map((i) => i.text), ['Which export first? Options: CSV; PDF. Default: CSV.', 'Keep the old flag or drop it? It costs a day.']);
    assert.deepStrictEqual(items.map((i) => i.line), [2, 3]);
  });
});

suite('the summary and glossary on a project', () => {
  let root: string;
  suiteSetup(() => {
    root = makeProject();
  });
  suiteTeardown(() => cleanup(root));

  test('the brief\'s decision reads as feature, effect, What, So what and Now what', async () => {
    const briefs = await readBriefs(root);
    const needs = await readNeeds(root, briefs, undefined);
    const n = needs.find((x) => x.id === 'brief:demo-20261215-1');
    const s = n?.summary;
    assert.ok(s);
    assert.strictEqual(s.feature?.name, 'The export command');
    assert.match(s.feature?.impact ?? '', /^You can hand the whole board to someone outside the project as one file\.$/);
    assert.strictEqual(s.what, 'Whether the export includes the reviews, or the briefs only.');
    assert.deepStrictEqual(s.options, [{ label: 'With the reviews', recommended: false }, { label: 'The briefs only', recommended: true }]);
    assert.match(s.soWhat ?? '', /^The reviews name people/);
    assert.strictEqual(s.soWhatMissing, false);
    assert.deepStrictEqual(s.derived, []);
  });

  test('an inferred line whose bullet names a brief borrows its feature and effect, marked as borrowed', async () => {
    const briefs = await readBriefs(root);
    const needs = await readNeeds(root, briefs, {
      file: 'board/state/cto.md',
      inFlight: [{ text: 'demo-20261215-1 (the export): lane E1 built. Open for the CEO: the docs page wording.', line: 10 }],
      received: [],
      openChecklist: [],
    });
    const s = needs.find((n) => n.id === 'cto:10:0')?.summary;
    assert.strictEqual(s?.feature?.briefId, 'demo-20261215-1');
    assert.strictEqual(s?.feature?.name, 'The export command');
    assert.match(s?.feature?.impact ?? '', /^You can hand the whole board/);
    assert.ok(s?.derived.includes('feature'));
    assert.deepStrictEqual(s?.options, [], 'an unrelated question borrows no options');
  });

  test('when its sentence matches one of that brief\'s decisions, it borrows the options too; So what stays not given', async () => {
    const b = brief({
      accepted: true,
      decisionsForCeo: { text: 'Which export ships first? Options: CSV first; PDF first. Default: CSV first.', line: 12 },
      short: 'You get the month as a file your accountant can open.',
    });
    const needs = await readNeeds(root, [b], {
      file: 'board/state/cto.md',
      inFlight: [{ text: 'll-20261216-3 is accepted. Open for the CEO: which export ships first, CSV or PDF.', line: 7 }],
      received: [],
      openChecklist: [],
    });
    assert.strictEqual(needs.length, 1);
    const s = needs[0].summary;
    assert.strictEqual(s?.feature?.name, 'Monthly report exports');
    assert.deepStrictEqual(s?.options, [{ label: 'CSV first', recommended: true }, { label: 'PDF first', recommended: false }]);
    assert.ok(s?.derived.includes('options'), 'borrowed, so marked');
    assert.strictEqual(s?.soWhat, undefined);
    assert.strictEqual(s?.soWhatMissing, true);
  });

  test('the glossary: board/GLOSSARY.md first, then the in-flight briefs\' Definitions, each with its line', async () => {
    const briefs = await readBriefs(root);
    const g = await readGlossary(root, briefs);
    assert.deepStrictEqual(g.map((t) => t.term), ['Brief', 'Gauge', 'Export', 'Lane']);
    assert.deepStrictEqual(g[0].src, { file: 'board/GLOSSARY.md', line: 5 });
    assert.strictEqual(g[3].meaning, 'One worker\'s part of a brief, in its own worktree.');
    assert.strictEqual(g[3].src.file, 'board/briefs/demo-20261215-1.md');
  });

  test('a project with no glossary has none, and a template line is not a term', async () => {
    fs.writeFileSync(path.join(root, 'board', 'GLOSSARY.md'), '# Glossary\n\n- **<term>**: <meaning>\n');
    const g = await readGlossary(root, []);
    assert.deepStrictEqual(g, []);
  });
});

// An excerpt of ATRIO's own v2.7 brief, whose Definitions are a list under a label on a line of its own.
suite('Definitions written as a list', () => {
  const ROOT = path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'definitions');
  const FILE = path.join(ROOT, 'atrio-20261216-2.md');

  test('one term per item, each with its own line, and a placeholder in code kept as written', async () => {
    const b = await parseBrief(ROOT, FILE, fs.readFileSync(FILE, 'utf8'));
    assert.deepStrictEqual(b.definitions?.map((d) => [d.term, d.line]), [
      ['Charter', 16],
      ['Case', 17],
      ['The study\'s guess', 18],
      ['The one page', 19],
      ['Assembled tree', 20],
      ['Drill', 21],
    ]);
    assert.strictEqual(b.definitions?.[0].meaning, 'the one page at <board>/CHARTER.md (consult part 2, "The charter").');
    const g = await readGlossary(ROOT, [b]);
    assert.strictEqual(g.length, 6);
    assert.strictEqual(g[0].meaning, 'The one page at <board>/CHARTER.md (consult part 2, "The charter").');
    assert.deepStrictEqual(g[0].src, { file: 'atrio-20261216-2.md', line: 16 });
  });

  test('a term that is itself a placeholder in code keeps it as written', async () => {
    const b = await parseBrief(ROOT, FILE, '# Brief x-1: t\n\n**Definitions.**\n- `<board>`: the folder that holds the board.\n- **Lane:** one worker\'s part.\n');
    assert.deepStrictEqual(b.definitions?.map((d) => [d.term, d.meaning]), [
      ['<board>', 'the folder that holds the board.'],
      ['Lane', 'one worker\'s part.'],
    ]);
  });

  test('the run-on form "Term: meaning; Term: meaning" still gives one term each', async () => {
    const b = await parseBrief(ROOT, FILE, '# Brief x-1: t\n\n**Definitions.** Export: the one JSON file; Lane: one worker\'s part of a brief.\n');
    assert.deepStrictEqual(b.definitions?.map((d) => [d.term, d.meaning, d.line]), [
      ['Export', 'the one JSON file', 3],
      ['Lane', 'one worker\'s part of a brief.', 3],
    ]);
  });
});

// The asks and lines below are ATRIO's own, from board/BOARD.md, board/BACKLOG.md and brief atrio-20261219-1 on
// 2026-12-21 (public), where every decision read "Not given" and 23 of 24 next steps were already done.
suite('So what from the brief\'s protocol and the backlog', () => {
  const release = brief({
    id: 'atrio-20261219-1',
    title: 'v2.7.1 and v2.7.2, fit for colleagues and the benchmark',
    short: 'Two releases. v2.7.1 makes v2.7 true and tighter for colleagues on Windows. v2.7.2 signs the cycle on Linux. 400M central, 550M ceiling, every window counted.',
    shortSrc: { file: 'board/briefs/atrio-20261219-1.md', line: 26 },
    decisionsForCeo: { text: 'Default: the CTO brings each one with a recommendation. Item 137\'s choice of where the records live stays open on the board.', line: 70 },
  });
  const old = brief({ id: 'atrio-20261214-11', title: 'The organisation\'s protocols', short: 'The first release.' });
  const row = (over: Partial<BacklogRow>): BacklogRow => ({ num: '137', level: 'P1', title: 'The public repository reads as reliable', size: 'L', said: 'The public repository reads as reliable (the CEO\'s request): records off main, stale branches gone. Before v3.', accepted: false, src: { file: 'board/BACKLOG.md', line: 152 }, ...over });
  const RECORDS = 'Where the records live after the tag (A a board branch, B a separate repository, C batched commits). Recommended: A, decided in the brief.';

  test('its own brief: the rest of the short version, else the Definition of Done; an accepted brief says nothing', () => {
    const ask = 'Which export ships first? Options: CSV; PDF.';
    const b = brief({ short: 'You get the month as a file. Two briefs wait on it.', done: { text: 'The file opens in a spreadsheet.', line: 20 } });
    const s = summarise(ask, { briefs: [b], briefId: b.id });
    assert.strictEqual(s.feature?.impact, 'You get the month as a file.');
    assert.strictEqual(s.soWhat, 'Two briefs wait on it.');
    assert.strictEqual(s.soWhatFrom?.said, 'its brief\'s short version');
    assert.strictEqual(s.soWhatMissing, false);
    assert.ok(!s.derived.includes('soWhat'), 'its source is named instead');
    const d = summarise(ask, { briefs: [{ ...b, short: 'You get the month as a file.' }], briefId: b.id });
    assert.strictEqual(d.soWhat, 'Before its brief is done: The file opens in a spreadsheet.');
    assert.deepStrictEqual(d.soWhatFrom?.src, { file: b.src.file, line: 20 });
    const a = summarise(ask, { briefs: [{ ...b, accepted: true }], briefId: b.id });
    assert.strictEqual(a.soWhat, undefined);
    assert.strictEqual(a.soWhatMissing, true);
    assert.strictEqual(a.stands, 'Its brief is already accepted.');
    const lane = (name: string, state: string, finish?: 'merged' | 'folded') => ({ name, state, finish, src: b.src });
    const three = { ...b, lanes: [lane('A', 'merged at 9d3a87d', 'merged'), lane('B', 'folded into A', 'folded'), lane('C', 'built at 9d3a87d; its review runs')] };
    assert.strictEqual(summarise(ask, { briefs: [three], briefId: b.id }).stands, 'Its brief is in flight: 2 of 3 lanes finished.');
  });

  test('a reason the ask gives always wins', () => {
    const s = summarise('Ship the CSV first (item 137)? It is half the work.', { briefs: [], rows: [row({})] });
    assert.strictEqual(s.soWhat, 'It is half the work.');
    assert.strictEqual(s.soWhatFrom, undefined);
  });

  test('a brief the ask only names: an id inside a branch name is not one; "keep or delete" are the options', () => {
    const s = summarise('The six unmerged remote branches (four design/*, issue/atrio-20261214-11-standard) and the 12 kept locally (their remotes deleted, atrio-20261219-1/cto/3): keep or delete. Recommendation after v2.7.1.', { briefs: [old, release] });
    assert.strictEqual(s.feature?.briefId, 'atrio-20261219-1');
    assert.strictEqual(s.soWhat, undefined, 'a named brief\'s aim is not this ask\'s reason');
    assert.strictEqual(s.soWhatMissing, true);
    assert.deepStrictEqual(s.options.map((o) => o.label), ['Keep', 'Delete']);
    assert.strictEqual(s.recordAdds, 'Recommendation after v2.7.1.');
    assert.strictEqual(s.todo, 'Choose one.');
  });

  test('the backlog item it names; one tied by the same words in a brief; an accepted row and a loose match say nothing', () => {
    const named = summarise('The public repository (item 137): a go to create Releases now. Recommended: yes.', { briefs: [], rows: [row({})] });
    assert.match(named.soWhat ?? '', /^Part of "The public repository reads as reliable" \(the CEO's request\): records off main/);
    assert.deepStrictEqual(named.options, [{ label: 'Yes', recommended: true }, { label: 'No', recommended: false }]);
    assert.strictEqual(named.todo, 'Say yes or no.');
    const tied = summarise(RECORDS, { briefs: [release], rows: [row({})] });
    assert.match(tied.soWhatFrom?.said ?? '', /^backlog item 137, which brief atrio-20261219-1 ties/);
    assert.strictEqual(tied.what, 'Where the records live after the tag.');
    assert.deepStrictEqual(tied.options.map((o) => [o.label, o.recommended]), [['A: a board branch', true], ['B: a separate repository', false], ['C: batched commits', false]]);
    assert.strictEqual(summarise(RECORDS, { briefs: [release], rows: [row({ accepted: true })] }).soWhatMissing, true);
    assert.strictEqual(summarise('Where do the logs go after the tag?', { briefs: [release], rows: [row({})] }).soWhatMissing, true);
  });

  test('several numbered asks in one line get no single answer; a state line that waits for his yes is a yes or no', () => {
    const s = summarise('Item 114: (1) the leaner cut (recommended: yes); (2) idle compaction stays on (recommended: on).', { briefs: [] });
    assert.deepStrictEqual(s.options, []);
    assert.strictEqual(s.recommendation, undefined);
    assert.match(s.todo ?? '', /^Answer each of its 2 parts/);
    const w = summarise('The live check waits for the CEO\'s yes.', { briefs: [], inferred: true });
    assert.strictEqual(w.todo, 'Say yes or no.');
    assert.match(summarise('Lane D needs the CEO to open a window.', { briefs: [], inferred: true }).todo ?? '', /says this waits on you/);
  });

  test('no choice is read into a statement, an either-or, a rule number or an article', () => {
    const labels = (q: string, inferred = false) => summarise(q, { briefs: [], inferred }).options.map((o) => o.label + (o.recommended ? '*' : ''));
    assert.deepStrictEqual(labels('Where the logs live (A here, B there). Recommended: a short trial, then B.'), ['A: here', 'B: there']);
    assert.deepStrictEqual(labels('The release no longer waits for your yes.', true), []);
    assert.deepStrictEqual(labels('The logs show two states: merged or open.'), []);
    assert.deepStrictEqual(labels('How many: one or two.'), []);
    assert.deepStrictEqual(labels('See rule (1) and rule (2) above. Ship it?'), ['Yes', 'No']);
    assert.deepStrictEqual(labels('Should a new project get a starting number (this one\'s 330,000), or none at all, given what the measurements of the last two weeks said about it?'), []);
    assert.deepStrictEqual(labels('Approve the spend: yes or no?'), ['Yes', 'No']);
    assert.deepStrictEqual(labels('Now that the trial is over: keep or delete?'), ['Keep', 'Delete']);
    assert.deepStrictEqual(labels('Ship it (yes or no)?'), ['Yes', 'No']);
    assert.deepStrictEqual(labels('Do we need two or more reviewers?'), []);
    assert.deepStrictEqual(labels('Do we ship on Friday or Monday?'), []);
    assert.deepStrictEqual(labels('Keep the page or not?'), ['Yes', 'No']);
    assert.deepStrictEqual(labels('Where the logs live (A here, B there). Recommended: b.'), ['A: here', 'B: there*']);
  });

  test('a closed line never hides what is still his: anything past its closed words that may be a step stays open', async () => {
    const root = makeProject();
    const open = async (line: string) => {
      fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), `# Board\n\n## Next for the CEO\n\n${line.split('\n').map((l) => '- ' + l).join('\n')}\n`);
      return (await readCeoNext(root)).open.map((x) => x.step);
    };
    try {
      for (const [line, want] of [
        ['Closed: the vendor call. Should we sign the contract?', ['Should we sign the contract?']],
        ['Done: lanes A and B. Lane C: ship or hold?', ['Lane C: ship or hold?']],
        ['Done: the plan agreed. You still need to approve the budget.', ['You still need to approve the budget']],
        ['Recorded: his request for X. Needs his yes on the price.', ['Needs your yes on the price']],
        ['Settled: x. Still open: the price.', ['The price']],
        ['Done: x; his step: sign in.', ['Sign in']],
        ['Done: x. His steps: approve the plan; approve the plan A.', ['Approve the plan', 'Approve the plan A']],
        ['Done: x. His step: rebase PR 12 onto PR 13.\nDone: y. His step: rebase PR 13 onto PR 12.', ['Rebase PR 12 onto PR 13', 'Rebase PR 13 onto PR 12']],
        ['Done: x. His step: use tabs instead of spaces.\nDone: y. His step: use spaces instead of tabs.', ['Use tabs instead of spaces', 'Use spaces instead of tabs']],
        ['Done: x. His step: sign in to the lab on Monday.\nDone: y. His step: sign in to the lab on Tuesday.', ['Sign in to the lab on Monday', 'Sign in to the lab on Tuesday']],
        ['Done: x. His step: sign in to the lab.\nDone: y. His step: sign in to the lab before Wednesday.', ['Sign in to the lab before Wednesday']],
        ['Done: x. His step: approve quote no. 12 from the vendor.', ['Approve quote no. 12 from the vendor']],
        ['Done: x. He does not need to wait and can approve it now.', ['He does not need to wait and can approve it now']],
        ['Done: x. His steps: approve lane K; approve lane M.', ['Approve lane K', 'Approve lane M']],
        ['Done: x. His steps: pick option A for the badge; pick option B for the badge.', ['Pick option A for the badge', 'Pick option B for the badge']],
        ['Done: x. His steps: sign in to the lab; sign out of the lab; turn on the check; turn off the check.', ['Sign in to the lab', 'Sign out of the lab', 'Turn on the check', 'Turn off the check']],
        ['Done: x. His steps: sign in before the merge; sign in after the merge.', ['Sign in before the merge', 'Sign in after the merge']],
        ['Done: x. His step: compare it vs. the old page.', ['Compare it vs. the old page']],
        ['Done: x. No decision is needed.', []],
        ['Done: x. He does not need to sign in.', []],
        ['Done: x. His step is done.', []],
        ['Done: x. Your step: open the page. Then run it.', ['Open the page', 'Then run it']],
        ['Done: x. His next step is to sign in.', ['Sign in']],
        ['Done: x. His step (before Wednesday): sign in to the lab.', ['Sign in to the lab']],
        ['Done: his go on R9; the merge go follows at the head.', ['The merge go follows at the head']],
        ['Done: the plan merged; waits for his go on the tag.', ['Waits for your go on the tag']],
        ['Done: the plan merged and waits for his go on the tag.', ['The plan merged and waits for your go on the tag']],
        ['Done: x. His step: none.', []],
        ['Done: x. Next: the TL cuts the tag.', ['The TL cuts the tag']],
        // Round 2's lines.
        ['Done: x; the TL asks him to pick A or B.', ['The TL asks him to pick A or B']],
        ['Done: x; TL holds the merge until he answers.', ['TL holds the merge until he answers']],
        ['Done: x; nothing merges before his go.', ['Nothing merges before your go']],
        ['Done: nothing yet, waits for his go.', ['Nothing yet, waits for your go']],
        ['Done: the plan is agreed; sign in to the portal before Wednesday.', ['Sign in to the portal before Wednesday']],
        ['Done: the plan. Approve the budget of 5M.', ['Approve the budget of 5M']],
        ['Done: go on v2.7.1. The v2.7.2 note is ready for approval.', ['The v2.7.2 note is ready for approval']],
        ['Done: the lab; still to do: sign in.', ['Sign in']],
        ['Done: x; the CTO asks: keep or delete?', ['The CTO asks: keep or delete?']],
        ['Done: the consult accepted; now `/autocompact 400000` in each role window.', ['/autocompact 400000 in each role window']],
        ['Done: x. His step: open TL window for the merges.', ['Open TL window for the merges']],
        ['Done: x. His step: publish the v2.7.1 note. v2.7.2\'s note waits for his go.', ['Publish the v2.7.1 note', 'v2.7.2\'s note waits for your go']],
        ['Done: the plan merged, his step: sign in.', ['The plan merged, your step: sign in']],
        ['Done: the plan, but he must approve the price.', ['The plan, but he must approve the price']],
        ['Done: a. Done: b and waits for his go.', ['B and waits for your go']],
        ['Done: x. His steps: sign in. Publish the note.', ['Sign in', 'Publish the note']],
        ['Done: x. His step: sign in on Windows lab machine.\nDone: y. His step: sign in on Linux lab machine.', ['Sign in on Windows lab machine', 'Sign in on Linux lab machine']],
        ['Done: x. His step: sign in to the lab.\nDone: y. His step: do not sign in to the lab.', ['Sign in to the lab', 'Do not sign in to the lab']],
        // Round 3's lines: an ask or an order in the closed words' own tail, and two steps that only look alike.
        ['Done: the plan drafted, approve the budget by Friday.', ['The plan drafted, approve the budget by Friday']],
        ['Done: the draft contract (approve it by Friday).', ['The draft contract (approve it by Friday)']],
        ['Done: v3 built - sign the release note.', ['v3 built - sign the release note']],
        ['Done: lane K: approve the budget.', ['Lane K: approve the budget']],
        ['Done: the portal page, please review.', ['The portal page, please review']],
        ['Done: the trial is over: keep or delete?', ['The trial is over: keep or delete?']],
        ['Done: the plan merged and ready for his go.', ['The plan merged and ready for your go']],
        ['Done: lane M, his approval required.', ['Lane M, your approval required']],
        ['Done (2026-12-20): x. His step: sign in.', ['Sign in']],
        ['Done: lane P. No step for him.', []],
        ['Done: x. His step: sign in to the lab.\nDone: y. His step: sign in to the lab and pay the invoice.', ['Sign in to the lab', 'Sign in to the lab and pay the invoice']],
        ['Done: x. His step: raise the cap from 5M to 6M.\nDone: y. His step: raise the cap from 6M to 5M.', ['Raise the cap from 5M to 6M', 'Raise the cap from 6M to 5M']],
        ['Done: x. His step: sign in. v2 builds from it; the page.', ['Sign in']],
        ['Done: x. The CEO opens a fresh window.', ['Open a fresh window']],
        ['Done: his go on the check. Done: his go on the badge.', []],
        ['Done: a. His step: publish the v2.7.1 release note.\nDone: b. His step: publish the v2.7.2 release note.', ['Publish the v2.7.1 release note', 'Publish the v2.7.2 release note']],
      ] as [string, string[]][]) {
        assert.deepStrictEqual(await open(line), want, line);
      }
      // Closed lines are all kept, whole, whatever was cut from them.
      await open('Done: x. The billing page, whenever convenient.\nDone: y.\nOpen the page: it is new.');
      assert.deepStrictEqual((await readCeoNext(root)).closed.map((x) => x.text), ['Done: x. The billing page, whenever convenient.', 'Done: y.']);
    } finally {
      cleanup(root);
    }
  });

  test('the Definition of Done in each shape the briefs use; a template line is none; the short version after a blank line', async () => {
    assert.deepStrictEqual(definitionOfDone('**Definition of Done.** Each line is met in the report:\n- The test passes\n  on both systems.\n- More.\n'), { text: 'The test passes on both systems.', line: 2 });
    assert.strictEqual(definitionOfDone('## Definition of Done\n- The command writes the file; tests pass.\n')?.text, 'The command writes the file; tests pass.');
    assert.strictEqual(definitionOfDone('**Definition of Done**: x is true.\n')?.text, 'x is true.');
    assert.deepStrictEqual(definitionOfDone('## Definition of Done\n\nThe page is\ntrue. More.\n'), { text: 'The page is true.', line: 3 });
    assert.strictEqual(definitionOfDone('**Definition of Done.** The page is true. And more.\n')?.text, 'The page is true.');
    assert.strictEqual(definitionOfDone('**Definition of Done.** <What can be observed when it is done.>\n'), undefined);
    assert.strictEqual(definitionOfDone('## Definition of Done\nEach of these is met:\n- A works.\n')?.text, 'A works.');
    assert.strictEqual(definitionOfDone('# A brief\n\ntext\n'), undefined);
    const b = await parseBrief('/x', '/x/board/briefs/a-20261219-1.md', '# Brief a-20261219-1: t\n\n**The short version.**\n\nTwo releases for two readers.\n\n**Next.** x\n');
    assert.strictEqual(b.short, 'Two releases for two readers.');
    assert.strictEqual(b.shortSrc?.line, 5);
  });

  test('Next for the CEO: closed lines are settled, and the steps they leave him stay open, once each', async () => {
    const root = makeProject();
    try {
      fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), [
        '# Board', '', '## Next for the CEO', '',
        '- Done: Wednesday\'s Linux run agreed. His step: the sign-in in the Linux lab before Wednesday. v2.7.2 builds from the plan.',
        '- Done: his choices on the report. His own steps: open the TL window (`/atrio-tl`) for the merges; the Linux lab sign-in.',
        '- Recorded: his request for a button (item 144).',
        '- Done: his go on the check. Next: the README badge.',
        '- Install the GitHub CLI and sign in: the Releases (item 137).', '',
      ].join('\n'));
      const n = await readCeoNext(root, [row({})]);
      assert.deepStrictEqual(n.open.map((x) => x.step), ['The sign-in in the Linux lab before Wednesday', 'Open the TL window (/atrio-tl) for the merges', 'The README badge', 'Install the GitHub CLI and sign in']);
      assert.deepStrictEqual(n.open[0].alsoIn, [{ file: 'board/BOARD.md', line: 6 }]);
      assert.strictEqual(n.open[1].about, undefined, 'where a step comes from is not what it is for');
      assert.strictEqual(n.open[1].from, 'your choices on the report');
      assert.strictEqual(n.open[3].about, 'The Releases (item 137).');
      assert.strictEqual(n.open[3].why?.said, 'backlog item 137');
      assert.strictEqual(n.closed.length, 4, 'every closed line is kept, whole');
    } finally {
      cleanup(root);
    }
  });
});
