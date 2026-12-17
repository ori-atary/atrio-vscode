import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { decisionItems, readBriefs, readGlossary, readNeeds } from '../../src/data/board';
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
