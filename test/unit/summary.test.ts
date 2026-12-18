import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { decisionItems, parseBrief, readBriefs, readGlossary, readNeeds } from '../../src/data/board';
import { summarise } from '../../src/data/summary';
import { BriefView } from '../../src/data/types';
import { cleanup, makeProject } from '../helpers';

const brief = (over: Partial<BriefView>): BriefView => ({ id: 'll-20261216-3', title: 'Monthly report exports', accepted: false, consult: false, lanes: [], src: { file: 'board/briefs/ll-20261216-3.md', line: 10 }, ...over });

suite('the CEO summary of a decision', () => {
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
