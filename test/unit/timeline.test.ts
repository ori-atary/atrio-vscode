import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { readBriefs, readNeeds, readStateFile } from '../../src/data/board';
import { datesIn, dayIndex, dayLabels, fromBoard, fromRoadmap } from '../../src/data/timeline';
import { NOW, cleanup, makeProject, tmp } from '../helpers';

suite('timeline', () => {
  let root: string;
  suiteSetup(() => {
    root = makeProject();
  });
  suiteTeardown(() => cleanup(root));

  test('five days from today, labelled by weekday and date', () => {
    assert.deepStrictEqual(dayLabels(NOW), ['Tue 15', 'Wed 16', 'Thu 17', 'Fri 18', 'Sat 19']);
    assert.strictEqual(dayIndex('2026-12-17', NOW), 2);
    assert.strictEqual(dayIndex('not a date', NOW), undefined);
  });

  test('dates in prose: ISO and "Dec 17" both count', () => {
    assert.deepStrictEqual(datesIn('merge planned for 2026-12-16, then the tag on Dec 17', NOW), [1, 2]);
  });

  test('from the board: what waits on the CEO today, open briefs today, dated lines as planned milestones', async () => {
    const briefs = await readBriefs(root);
    const cto = await readStateFile(root, 'cto');
    const tl = await readStateFile(root, 'tl');
    const needs = await readNeeds(root, briefs, cto);
    const t = fromBoard(NOW, briefs, needs, [{ role: 'CTO', state: cto }, { role: 'Team Lead', state: tl }]);
    assert.strictEqual(t.source, 'board');
    const you = t.rows.find((r) => r.kind === 'you');
    assert.ok(you && you.start === 0);
    const brief = t.rows.find((r) => r.id === 'brief:demo-20261215-1');
    assert.ok(brief && brief.kind === 'run' && brief.start === 0 && brief.end === 0);
    const later = t.rows.filter((r) => r.milestone).map((r) => [r.who, r.start]);
    assert.deepStrictEqual(later, [['CTO', 2], ['Team Lead', 1]]);
    assert.match(t.note ?? '', /No roadmap plan is set/);
    assert.match(t.note ?? '', /briefs in flight are drawn on today only.*; later days show only what a state file dates\.$/);
  });

  test('from the board, nothing dated: the note says no row is drawn, not what the days show', () => {
    const t = fromBoard(NOW, [], [], [{ role: 'CTO', state: undefined }]);
    assert.deepStrictEqual(t.rows, []);
    assert.doesNotMatch(t.note ?? '', /drawn on today|days show|later days/);
    assert.match(t.note ?? '', /No row is drawn on the days: nothing on the board is dated\.$/);
  });

  test('a dated plan file draws real bars, clipped to the five days', async () => {
    const dir = tmp('plan');
    const file = path.join(dir, 'plan.json');
    fs.writeFileSync(file, JSON.stringify({ timeline: { axis: { mode: 'dates' }, lanes: [
      { name: 'TL', rows: [{ id: 'a', label: 'Export', start: '2026-12-14', end: '2026-12-16', kind: 'scoped' }] },
      { name: 'CTO', rows: [
        { id: 'b', label: 'Release', start: '2026-12-18', end: '2026-12-25', kind: 'estimate' },
        { id: 'c', label: 'Far away', start: '2027-02-01', end: '2027-02-02' },
        { id: 'd', label: 'Tag', milestone: true, at: '2026-12-17', key: true },
      ] },
    ] } }));
    const t = await fromRoadmap(file, NOW);
    cleanup(dir);
    assert.strictEqual(t?.source, 'roadmap');
    assert.deepStrictEqual(t?.rows.map((r) => [r.label, r.start, r.end, r.kind]), [['Export', 0, 1, 'run'], ['Release', 3, 4, 'plan'], ['Tag', 2, 2, 'you']]);
  });

  test('a plan that counts hours, not dates, says so and draws nothing', async () => {
    const dir = tmp('plan');
    const file = path.join(dir, 'plan.json');
    fs.writeFileSync(file, JSON.stringify({ timeline: { axis: { mode: 'hours' }, lanes: [] } }));
    const t = await fromRoadmap(file, NOW);
    cleanup(dir);
    assert.deepStrictEqual(t?.rows, []);
    assert.match(t?.note ?? '', /hours/);
  });

  test('a plan file that is not JSON is undefined, never a crash', async () => {
    const dir = tmp('plan');
    const file = path.join(dir, 'plan.json');
    fs.writeFileSync(file, '{ not json');
    assert.strictEqual(await fromRoadmap(file, NOW), undefined);
    cleanup(dir);
  });
});
