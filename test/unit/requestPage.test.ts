// What the page of a request is built from, and what ties a sub-agent to a request: only the records, and what is
// read from a title or the Board is said to be inferred.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { lanesServing, readRequests } from '../../src/data/requests';
import { machinePaths } from '../../src/data/gauge';
import { buildSnapshot } from '../../src/data/snapshot';
import { Snapshot } from '../../src/data/types';
import { RequestContext, requestPage, requestsOfAgent } from '../../src/views/requestPage';
import { cleanup } from '../helpers';
import { ELSEWHERE, INTAKE, REVIEWER, TITLED, WORKER, requestWorld } from '../requestWorld';

suite('the page of a request: what it is built from', function () {
  this.timeout(300_000);
  let world: { workspace: string; machine: string };
  let ctx: RequestContext;
  let snapshot: Snapshot;

  suiteSetup(async () => {
    const now = Date.now();
    world = requestWorld(now);
    snapshot = await buildSnapshot({ root: world.workspace, machine: machinePaths({ claudeConfigDir: world.machine, gaugeStateDir: '' }), trusted: true, readTranscripts: true, activityHours: 48, backlogTop: 4, now });
    ctx = { snapshot, root: world.workspace, trusted: true, readTranscripts: true };
  });

  suiteTeardown(() => cleanup(world.workspace, world.machine));

  test('the record, its brief, the lanes that say they serve it with their workers, and its asks', async () => {
    const p = await requestPage(ctx, '9');
    assert.deepStrictEqual([p.record?.state, p.record?.title, p.row, p.private], ['in work', 'The board can be handed to someone as one file', undefined, false]);
    assert.strictEqual(p.record?.what, 'I want to send the whole board to an adviser.\nOne file, that opens without our tools.');
    assert.deepStrictEqual(p.briefs.map((b) => [b.id, b.state]), [['demo-20261215-1', 'in flight']]);
    assert.deepStrictEqual(p.lanes.map((l) => [l.name, l.workers.map((w) => w.tab!.replace('agent:tl:', '') + (w.inferred ? '?' : '')).sort()]), [
      ['E1', ['toolu_w1?', 'toolu_w2']],
      ['E2', ['toolu_w3?']],
    ]);
    // Recorded on E3, which serves nothing: its title does not put it on E2.
    assert.ok(!JSON.stringify(p.lanes).includes('toolu_w6'));
    assert.deepStrictEqual(p.lanes.map((l) => [l.state, l.src.line !== undefined]), [['Lane E1 built; review running.', true], [undefined, false]]);
    assert.deepStrictEqual([p.lanes[0].workers[0].title, p.lanes[0].workers[0].step], ['Lane E1: the export command', 'Run the export tests']);
    assert.deepStrictEqual(p.asks.map((a) => [a.id, a.open]), [['CEO-1', true], ['CEO-2', false]]);
  });

  test('no reviewer is listed as working on it, and at most three inferred workers to a lane', async () => {
    const many: Snapshot = JSON.parse(JSON.stringify(snapshot));
    const subs = many.roles.find((r) => r.seat === 'tl')!.transcript!.subAgents;
    const one = subs.find((a) => a.id === 'toolu_w3')!;
    for (let n = 0; n < 4; n++) {
      subs.push({ ...one, id: 'toolu_x' + n, agentId: undefined });
    }
    subs.push({ ...one, id: 'toolu_review', agentId: undefined, kind: 'reviewer' });
    const p = await requestPage({ ...ctx, snapshot: many }, '9');
    assert.strictEqual(p.lanes[1].workers.length, 3);
    assert.ok(p.lanes.every((l) => l.workers.every((w) => w.kind === 'worker')));
  });

  test('with no file, the backlog row\'s own words, its title apart, and its briefs, lanes and asks', async () => {
    const p = await requestPage(ctx, '7');
    assert.deepStrictEqual([p.record, p.row?.level, p.row?.size], [undefined, 'P1', 'M']);
    assert.deepStrictEqual([p.row!.title, p.row!.said], ['First value in ten minutes', 'a sample a new user runs.']);
    // A lane of a brief in flight that says it serves it: the agent's page links here, so it is listed here.
    assert.deepStrictEqual(p.lanes.map((l) => [l.name, l.workers.map((w) => w.tab)]), [['E2', ['agent:tl:toolu_w3']]]);
    const none = await requestPage(ctx, '4444');
    assert.deepStrictEqual([none.record, none.row, none.lanes, none.asks], [undefined, undefined, [], []]);
  });

  test('a backlog row that is no longer on its line lends the request no words', async () => {
    const moved: Snapshot = JSON.parse(JSON.stringify(snapshot));
    const rows = moved.backlog.filter((b) => b.num.replace(/^#/, '') === '7');
    const other = moved.backlog.find((b) => b.num.replace(/^#/, '') !== '7')!;
    rows.forEach((r) => (r.src = other.src));
    moved.board = moved.board?.filter((c) => c.key !== 'row:7');
    const p = await requestPage({ ...ctx, snapshot: moved }, '7');
    assert.deepStrictEqual([p.row!.title, p.row!.said], ['First value in ten minutes', undefined]);
  });

  test('a worker recorded on a lane of a brief not in flight leads to its request, and back', async () => {
    assert.deepStrictEqual(await requestsOfAgent(ctx, { agentId: INTAKE, kind: 'worker', title: 'Count the rows, step 1' }), [{ number: '21', inferred: false }]);
    const p = await requestPage(ctx, '21');
    assert.deepStrictEqual(p.lanes.map((l) => [l.name, l.state, l.workers.map((w) => [w.tab, !!w.inferred])]), [
      ['Intake', 'the supplier files load, and lane Labels stays shut until prices are checked.', [['agent:tl:toolu_w4', false]]],
    ]);
  });

  test('a title that names one lane of all read puts a live worker on it, inferred; a reviewer reviews', async () => {
    assert.deepStrictEqual(await requestsOfAgent(ctx, { agentId: 'e5e5e5e5', kind: 'worker', title: 'Build the Labels step' }), [{ number: '12', inferred: true }]);
    assert.deepStrictEqual(await requestsOfAgent(ctx, { agentId: REVIEWER, kind: 'reviewer', title: 'Review the Labels step' }), [{ number: '12', inferred: true, reviews: true }]);
    for (const none of [{ title: 'Labels and Intake together' }, { title: 'Build the Labels step', ended: true }, { title: 'Build the Labels step', kind: 'helper' }]) {
      assert.deepStrictEqual(await requestsOfAgent(ctx, { agentId: 'e5e5e5e5', kind: 'worker', ...none }), [], none.title);
    }
    assert.deepStrictEqual(await requestsOfAgent(ctx, { agentId: ELSEWHERE, kind: 'worker', title: 'Lane E2 cleanup', lane: 'E2', brief: 'demo-20261215-1' }), []);
  });

  test('a sub-agent with no id of its own never takes another\'s by its place in the list', async () => {
    const odd: Snapshot = JSON.parse(JSON.stringify(snapshot));
    const t = odd.roles.find((r) => r.seat === 'tl')!.transcript!;
    const recorded = t.subAgents.find((a) => a.id === 'toolu_w2')!;
    // Quiet ones are listed first, so the two change places between the records and the cards.
    t.subAgents = [recorded, { ...recorded, id: 'toolu_other', agentId: undefined, title: 'Something else', phase: 'quiet' }];
    const p = await requestPage({ ...ctx, snapshot: odd }, '9');
    assert.deepStrictEqual(p.lanes[0].workers.filter((w) => !w.inferred).map((w) => w.tab), ['agent:tl:toolu_w2'], 'the recorded one, and no other');
  });

  test('two thousand lanes in a file hold nothing up, and the page says what it left', async () => {
    const file = path.join(world.workspace, 'board/briefs/demo-20261216-2/lanes.md');
    const was = fs.readFileSync(file, 'utf8');
    try {
      fs.writeFileSync(file, was.replace('### Contract', () => Array.from({ length: 2000 }, (_v, i) => `- **Lane L${i}**: one.\n`).join('') + '\n### Contract') + '- 2026-12-16 13:00 UTC Lane Intake waits.\n'.repeat(1000));
      const before = Date.now();
      const p = await requestPage(ctx, '21');
      assert.ok(Date.now() - before < 15_000, `took ${Date.now() - before} ms`);
      assert.match(p.notes?.join(' ') ?? '', /more than 200 lanes; only the first 200/);
      assert.strictEqual(lanesServing(fs.readFileSync(file, 'utf8'), 'demo-20261216-2').length, 200);
    } finally {
      fs.writeFileSync(file, was);
    }
  });

  test('a request file that cannot be opened is private: its number and that it cannot be read', async () => {
    const dir = path.join(world.workspace, 'board/decisions/requests/12.md');
    fs.mkdirSync(dir);
    try {
      const requests = await readRequests(world.workspace);
      const p = await requestPage({ ...ctx, snapshot: { ...snapshot, requests } }, '12');
      assert.deepStrictEqual([p.private, p.record?.unopened, p.record?.title, p.row, p.briefs, p.lanes, p.asks], [true, true, undefined, undefined, [], [], []]);
    } finally {
      fs.rmdirSync(dir);
    }
  });

  test('the request files are read once for a snapshot', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('../../src/data/requests') as { readRequests: typeof readRequests };
    const real = mod.readRequests;
    let reads = 0;
    mod.readRequests = (root) => (reads++, real(root));
    try {
      await buildSnapshot({ root: world.workspace, machine: machinePaths({ claudeConfigDir: world.machine, gaugeStateDir: '' }), trusted: false, readTranscripts: false, activityHours: 48, backlogTop: 4 });
    } finally {
      mod.readRequests = real;
    }
    assert.strictEqual(reads, 1);
  });

  test('a private request has its number and state, and nothing that could say its words', async () => {
    const p = await requestPage(ctx, '3');
    assert.deepStrictEqual([p.private, p.record?.state, p.briefs, p.lanes, p.asks, p.row], [true, 'waiting', [], [], [], undefined]);
    assert.ok(!/SECRET/.test(JSON.stringify(p)));
    // The guard is what keeps them out: a lane, an ask, a brief and a backlog row all name this number.
    assert.ok(snapshot.asks!.asks.some((a) => a.requests.includes('3')) && snapshot.briefs.some((b) => b.items?.includes('3')) && snapshot.backlog.some((b) => b.num.replace(/^#/, '') === '3'));
  });

  test('transcripts off or an untrusted folder: the lanes and asks show, the worker by id only', async () => {
    for (const off of [{ readTranscripts: false }, { trusted: false }]) {
      const p = await requestPage({ ...ctx, ...off }, '9');
      assert.deepStrictEqual(p.lanes.map((l) => l.workers), [[{ short: WORKER.slice(0, 8) }], []]);
      assert.strictEqual(p.asks.length, 2);
      assert.deepStrictEqual(await requestsOfAgent({ ...ctx, ...off }, { agentId: WORKER }), []);
    }
  });

  test('a sub-agent is tied by its id on a lane, else by its lane, inferred; else not at all', async () => {
    assert.deepStrictEqual(await requestsOfAgent(ctx, { agentId: WORKER }), [{ number: '9', inferred: false }]);
    // Its id on the record wins over what its title says.
    assert.deepStrictEqual(await requestsOfAgent(ctx, { agentId: WORKER, lane: 'E2', brief: 'demo-20261215-1' }), [{ number: '9', inferred: false }]);
    assert.deepStrictEqual(await requestsOfAgent(ctx, { kind: 'worker', agentId: TITLED, lane: 'E2', brief: 'demo-20261215-1' }), [{ number: '9', inferred: true }, { number: '7', inferred: true }]);
    assert.deepStrictEqual(await requestsOfAgent(ctx, { kind: 'worker', agentId: TITLED, lane: 'E3', brief: 'demo-20261215-1' }), [], 'a lane that serves nothing');
    assert.deepStrictEqual(await requestsOfAgent(ctx, { kind: 'worker', agentId: TITLED, lane: 'E2' }), [{ number: '9', inferred: true }, { number: '7', inferred: true }], 'one lane of all read has that name');
    assert.deepStrictEqual(await requestsOfAgent(ctx, {}), []);
  });
});
