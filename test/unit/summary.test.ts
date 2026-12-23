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
    // The reason stated outright, wherever it stands; "not because" and "because of" give none.
    assert.strictEqual(summarise('One sentence in the setup text: early, because it must merge before the final runs (docs/a.md). Recommended: yes.', { briefs: [] }).soWhat, 'It must merge before the final runs (docs/a.md)');
    assert.strictEqual(summarise('Merge it? Otherwise the release waits.', { briefs: [] }).soWhat, 'Otherwise the release waits');
    assert.strictEqual(summarise('Merge it? So what: every user gets it.', { briefs: [] }).soWhat, 'Every user gets it');
    assert.strictEqual(summarise('Merge it, not because it is late? Recommended: yes.', { briefs: [] }).soWhat, undefined);
    for (const no of ['Merge it because of cost?', 'Merge it, unless otherwise agreed?', 'Merge it? The CTO otherwise agrees.', 'Merge it? It is not mainly because it is late.', 'Buy it? Nobody left because it was late.', 'Buy it? No user left because it was late.', 'Buy it? If it fails because the disk is full, we wait.', 'Is it slow because the disk is full?', 'Merge it? You can say otherwise by Friday.']) {
      assert.strictEqual(summarise(no, { briefs: [] }).soWhat, undefined, no);
    }
    // Never the ask's other words, and they stay on the card.
    assert.match(summarise(`Merge it? Default: yes. Why: it saves a week. ${'It is long and wordy. '.repeat(18)}You must sign the invoice by Friday.`, { briefs: [] }).recordAdds ?? '', /You must sign the invoice by Friday\.$/, 'a reason cut at its length hides nothing');
    for (const [ask, adds] of [
      ['Merge it? Option B costs $400 a month. The recommended path is untested on macOS.', 'Option B costs $400 a month. The recommended path is untested on macOS.'],
      ['Merge it? The default branch is unprotected.', 'The default branch is unprotected.'],
      ['Merge it? Because the lab is down.', undefined],
      ['Merge it? Default: yes. Why: it saves a week.', undefined],
      ['Merge it? Default: yes, because it saves a week.', undefined],
      // A sentence of which the card shows only a part stays whole in the note.
      ['Buy it? You must sign the invoice by Friday because the old licence ends.', 'You must sign the invoice by Friday because the old licence ends.'],
      ['Pay it? The invoice is $400 and is due Friday, otherwise the service stops.', 'The invoice is $400 and is due Friday, otherwise the service stops.'],
      ['Merge it? The build is red on macOS, so recommended: no.', 'The build is red on macOS, so recommended: no.'],
      ['Merge it? The lab is down until Monday and the CTO recommends waiting.', 'The lab is down until Monday and the CTO recommends waiting.'],
      ['Which plan? The vendor closes on Friday, so the options: keep it; drop it.', 'The vendor closes on Friday, so the options: keep it; drop it.'],
      ['Which plan? Options: keep A; use the default branch, which costs $400 a month; drop it.', 'Options: keep A; use the default branch, which costs $400 a month; drop it.'],
      ['Which plan? Options: keep A; drop it. Default: keep A.', undefined],
      ['Which one? Options: A; B; C; D; E; F; G.', 'Options: A; B; C; D; E; F; G.'],
      ['Keep it or drop it? Tests pass. Recommended: keep it. It costs a day.', 'Tests pass. It costs a day.'],
    ] as [string, string | undefined][]) {
      assert.strictEqual(summarise(ask, { briefs: [] }).recordAdds, ask && adds, ask);
    }
    assert.strictEqual(summarise('Merge it? Recommended: yes. Reviews passed, so it is ready.', { briefs: [] }).soWhat, undefined);
    assert.strictEqual(summarise('Merge it? Default: yes. Reviews passed with minors.', { briefs: [], shaped: true }).recordAdds, 'Reviews passed with minors.');
    const t = summarise('Reopen the TL window? The TL with /model x, then /atrio-tl.', { briefs: [] });
    assert.strictEqual(t.soWhat, undefined);
    assert.match(t.recordAdds ?? '', /then \/atrio-tl/);
    assert.strictEqual(summarise('New models? Asked 2026-12-22. The models themselves are decided.', { briefs: [] }).recordAdds, 'Asked 2026-12-22. The models themselves are decided.');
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
    const given = summarise('Ship the CSV export first, because it is half the work?', { briefs: [] });
    assert.strictEqual(given.soWhat, 'It is half the work');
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
    const n = needs.find((x) => x.id.startsWith('brief:demo-20261215-1:'));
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
    const s = needs.find((n) => n.id.startsWith('cto:') && n.src.line === 10)?.summary;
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
    const s = summarise('Ship the CSV first (item 137)? Recommended: yes, because it is half the work.', { briefs: [], rows: [row({})] });
    assert.strictEqual(s.soWhat, 'It is half the work');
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
    assert.deepStrictEqual(summarise('Ship both? (1) one. (2) two. Recommended: yes.', { briefs: [] }).options, []);
    const s = summarise('Item 114: (1) the leaner cut (recommended: yes); (2) idle compaction stays on (recommended: on).', { briefs: [] });
    assert.deepStrictEqual(s.options, []);
    assert.strictEqual(s.recommendation, undefined);
    assert.match(s.todo ?? '', /^Answer each of its 2 parts/);
    const w = summarise('The live check waits for the CEO\'s yes.', { briefs: [], inferred: true });
    assert.strictEqual(w.todo, 'Say yes or no.');
    assert.match(summarise('Lane D needs the CEO to open a window.', { briefs: [], inferred: true }).todo ?? '', /Named in the CTO's state/);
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

  test('a long decision is read to its last word, on the board and in a brief', async () => {
    const root = makeProject();
    try {
      const long = `Ship it? ${'word '.repeat(300)}end.`;
      assert.strictEqual(decisionItems(`**Decisions for the CEO.**\n- ${long}\n`)[0].text, long);
      fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), `# Board\n\n## Decisions waiting\n\n- ${long}\n`);
      assert.strictEqual((await readNeeds(root, [], undefined))[0].question, long);
    } finally {
      cleanup(root);
    }
  });

  test('Next for the CEO: every line is kept whole, the plain steps first; only the same text is one line', async () => {
    const root = makeProject();
    try {
      const lines = [
        'Done: x. His step: open the lab. Then sign in and type yes.',
        'Done: the badge added.',
        'The Linux lab sign-in.',
        'The Windows lab sign-in.',
        'The sign-in in the Linux lab before Wednesday.',
        'The Linux lab sign-in.',
      ];
      fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), `# Board\n\n## Next for the CEO\n\n${lines.map((l) => '- ' + l).join('\n')}\n`);
      const n = await readCeoNext(root);
      assert.deepStrictEqual(n.map((x) => x.step), ['The Linux lab sign-in', 'The Windows lab sign-in', 'The sign-in in the Linux lab before Wednesday', 'Done: x. Your step: open the lab. Then sign in and type yes.', 'Done: the badge added.'], 'the plain steps first');
      assert.deepStrictEqual(n[0].alsoIn, [{ file: 'board/BOARD.md', line: 10 }], 'only the same text is one line');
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

  test('Next for the CEO: a step, what it is about, and why it matters from the one backlog item it names', async () => {
    const root = makeProject();
    try {
      fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), '# Board\n\n## Next for the CEO\n\n- Install the GitHub CLI and sign in: the Releases (item 137).\n- Done: his choices, items 137 and 138.\n');
      const n = await readCeoNext(root, [row({})]);
      assert.strictEqual(n[0].step, 'Install the GitHub CLI and sign in');
      assert.strictEqual(n[0].about, 'The Releases (item 137).');
      assert.strictEqual(n[0].why?.said, 'backlog item 137');
      assert.strictEqual(n[1].saysDone, true);
      assert.strictEqual(n[1].why, undefined, 'two items: no one of them says why');
    } finally {
      cleanup(root);
    }
  });
});

// The lines below are shaped as ATRIO's own board, brief and CTO state were on 2026-12-22 (public).
suite('only what waits is said to wait, and no reason is made up', () => {
  const rows: BacklogRow[] = [{ num: '22', level: 'P2', title: 'A first outside user', size: 'M', said: 'A first outside user: someone who did not build it installs it.', accepted: false, src: { file: 'board/BACKLOG.md', line: 40 } }];
  const project = (board: string) => {
    const root = makeProject();
    fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), board);
    return root;
  };

  test('only the board\'s "Decisions waiting" list is listed as waiting; a brief\'s and a state file\'s questions are not', async () => {
    const root = project('# Board\n\n## Decisions waiting\n\n- The unmerged remote branches: keep or delete. Recommendation after v2.7.1.\n');
    try {
      const needs = await readNeeds(root, await readBriefs(root), { file: 'board/state/cto.md', inFlight: [{ text: 'Open for the CEO: the AGENTS.md text.', line: 25 }], received: [], openChecklist: [] });
      assert.deepStrictEqual(needs.map((n) => [n.id.split(':')[0], !!n.listed]), [['board', true], ['brief', false], ['cto', false]]);
    } finally {
      cleanup(root);
    }
  });

  test('"None open." gives no card, on the board, in a brief\'s prose or as its list; a question that opens with "None" stays', async () => {
    const root = project('# Board\n\n## Decisions waiting\n\n- None open.\n- None of the old branches is merged: delete them?\n');
    try {
      assert.deepStrictEqual((await readNeeds(root, [], undefined)).map((n) => n.question), ['None of the old branches is merged: delete them?']);
      const section = async (body: string) => (await parseBrief(root, path.join(root, 'board', 'briefs', 'a-20261222-6.md'), `# Brief a-20261222-6: t\n\n**Decisions for the CEO.**${body}\n\n**Messages.** x\n`)).decisionsForCeo;
      assert.strictEqual(await section(' None open. The one there was, he answered yes on 2026-12-22.'), undefined);
      assert.strictEqual(await section('\n- None open.'), undefined);
      assert.strictEqual(await section('\n1. None open. He applied it.'), undefined);
      assert.ok(await section('\n- None open on lane A.\n- Ship lane B?'));
    } finally {
      cleanup(root);
    }
  });

  test('a sentence that opens "Default:" or "Recommended:" is never What', () => {
    const s = summarise('Default: the CTO brings each one with a recommendation. Item 137\'s choice of where the records live stays open on the board.', { briefs: [] });
    assert.strictEqual(s.what, 'Item 137\'s choice of where the records live stays open on the board.');
    assert.strictEqual(summarise('Recommended: yes. The AGENTS.md text of PR 14.', { briefs: [] }).what, 'The AGENTS.md text of PR 14.');
    const only = summarise('Default: yes. Recommended: after the tag.', { briefs: [] });
    assert.strictEqual(only.what, 'No question is written: the record gives only a default.');
    assert.match(only.recordAdds ?? '', /after the tag/, 'its words stay on the card');
  });

  test('a backlog item gives a card\'s So what only when the question\'s own sentence names it', () => {
    const passing = summarise('Merge the wording now? The rest goes to item 22.', { briefs: [], rows });
    assert.strictEqual(passing.soWhat, undefined);
    assert.strictEqual(passing.soWhatMissing, true);
    assert.match(summarise('Start item 22 now? It can wait.', { briefs: [], rows }).soWhat ?? '', /^Part of "A first outside user"/);
  });

  test('a step\'s own "So what:" is its reason, in its words, and is not said twice; else the named item, never "Part of"', async () => {
    const root = project([
      '# Board',
      '',
      '## Next for the CEO',
      '',
      '- A fresh `/bench-tl` window, and close the old one: its next brief is ready, 20M / 30M. So what: the benchmark stands still until it opens.',
      '- The small mend to `check.yml` (item 22): the exact text comes to him. So what: releases stop waiting.',
      '- At the tag: the first outside user (item 22).',
      '',
    ].join('\n'));
    try {
      const [bench, mend, tag] = await readCeoNext(root, rows);
      assert.deepStrictEqual([bench.step, bench.about, bench.soWhat], ['A fresh /bench-tl window, and close the old one', 'Its next brief is ready, 20M / 30M.', 'the benchmark stands still until it opens.']);
      assert.deepStrictEqual([mend.about, mend.soWhat, mend.why], ['The exact text comes to him.', 'releases stop waiting.', undefined], 'its own reason, not the item\'s');
      assert.match(tag.why?.text ?? '', /^Item 22, which it names: "A first outside user"/);
      assert.strictEqual(tag.soWhat, undefined);
    } finally {
      cleanup(root);
    }
  });
});

suite('after the review: an empty board line, and a "So what:" after a quotation', () => {
  test('a line that opens "None open" or "Nothing" is left out only when the rest asks nothing', async () => {
    const root = makeProject();
    try {
      fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), [
        '# Board',
        '',
        '## Decisions waiting',
        '',
        '- None open. The one there was is answered.',
        '- Nothing (the go was given).',
        '- None open. But shall the branches go?',
        '- Nothing (keep or drop the old flag)',
        '- Nothing yet: whether the tag waits is yours to say.',
        '',
      ].join('\n'));
      assert.deepStrictEqual((await readNeeds(root, [], undefined)).map((n) => n.src.line), [7, 8, 9]);
    } finally {
      cleanup(root);
    }
  });

  test('"So what:" is read after a closing quotation mark or bracket', async () => {
    const root = makeProject();
    try {
      const lines = ['Name it "the pilot" So what: a.', "Name it 'the pilot' So what: b.", 'Name it \u201cthe pilot\u201d So what: c.', 'Name it (the pilot) So what: d.', 'Name it [the pilot] So what: e.'];
      fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), `# Board\n\n## Next for the CEO\n\n${lines.map((l) => '- ' + l).join('\n')}\n`);
      assert.deepStrictEqual((await readCeoNext(root)).map((x) => x.soWhat), ['a.', 'b.', 'c.', 'd.', 'e.']);
    } finally {
      cleanup(root);
    }
  });
});
