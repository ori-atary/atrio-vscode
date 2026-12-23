import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { readAsks } from '../../src/data/asks';
import { lanesServing, readRequests, requestView } from '../../src/data/requests';
import { FIXTURES, cleanup, tmp } from '../helpers';

const ROOT = path.join(FIXTURES, 'requests');
const BRIEF = 'demo-20261222-1';
const lanesText = () => fs.readFileSync(path.join(ROOT, 'board', 'briefs', BRIEF, 'lanes.md'), 'utf8');

suite('requests', () => {
  const made: string[] = [];
  const project = (files: Record<string, string>) => {
    const root = tmp('requests');
    made.push(root);
    const dir = path.join(root, 'board', 'decisions', 'requests');
    fs.mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), text);
    }
    return root;
  };
  suiteTeardown(() => cleanup(...made));

  test('a request is read with his words as he wrote them', async () => {
    const [seven] = await readRequests(ROOT);
    assert.deepStrictEqual(seven, {
      number: '7',
      state: 'in work',
      title: 'The export can be read by a person',
      asked: '2026-12-20',
      briefs: ['demo-20261222-1', 'demo-20261222-2'],
      private: false,
      what: 'I want to open the export\nand understand it.\n\nWithout a program.',
      why: 'The CEO reads it himself.',
      doneWhen: '- He reads one export.\n- No column is a number only.',
      result: 'Nothing yet.',
      src: { file: 'board/decisions/requests/7.md', line: 10 },
    });
  });

  test('a private request passes no text on', async () => {
    const eight = (await readRequests(ROOT))[1];
    assert.deepStrictEqual(eight, { number: '8', state: 'done', briefs: [], private: true, src: { file: 'board/decisions/requests/8.md', line: 9 } });
  });

  test('a file that breaks the form says so, and is never left out', async () => {
    const good = fs.readFileSync(path.join(ROOT, 'board', 'decisions', 'requests', '7.md'), 'utf8').replace(/\r?\n/g, '\n');
    const as = (n: number, from: string | RegExp, to: string) => good.replace('request: 7', `request: ${n}`).replace(from, to);
    const root = project({
      '1.md': good,
      '2.md': as(2, 'state: in work', 'state: going'),
      '3.md': as(3, '2026-12-20', 'today'),
      '4.md': as(4, 'demo-20261222-2', '../x'),
      '5.md': as(5, /## Why[^#]*/, ''),
      '6.md': as(6, 'private: no', 'private: perhaps'),
      '9.md': '',
      'notes.md': 'x',
    });
    const all = await readRequests(root);
    // Unreadable only where the number, the state or privacy is unclear; a slip elsewhere is a note, and the words stay.
    assert.deepStrictEqual(all.map((r) => [r.number, r.state]), [['1', 'unreadable'], ['2', 'unreadable'], ['3', 'in work'], ['4', 'in work'], ['5', 'in work'], ['6', 'unreadable'], ['9', 'unreadable'], ['notes.md', 'unreadable']]);
    assert.ok(all.slice(2, 5).every((r) => !!r.what && !!r.doneWhen && !!r.title));
    [/another request/, /"state"/, /"asked"/, /"briefs"/, /Missing: "Why"/, /"private"/, /which request/].forEach((why, i) => assert.match(all[i].problem ?? '', why));
    assert.strictEqual(all[5].what, undefined);
    assert.strictEqual(all[5].title, undefined);
    assert.deepStrictEqual(await readRequests(tmp('none')), []);
  });

  test('a key or part given twice, and a missing kind', async () => {
    const good = fs.readFileSync(path.join(ROOT, 'board', 'decisions', 'requests', '7.md'), 'utf8').replace(/\r?\n/g, '\n');
    const as = (n: number, from: string, to: string) => good.replace('request: 7', `request: ${n}`).replace(from, to);
    const root = project({
      '1.md': as(1, 'private: no', 'private: yes\nprivate: no'),
      '2.md': as(2, 'state: in work', 'state: done\nstate: in work'),
      '3.md': as(3, '## Why', '## Done when\nOther.\n\n## Why'),
      '4.md': as(4, 'state: in work', 'state: in work\nstate: in work'),
      '5.md': as(5, 'kind: request\n', ''),
    });
    const all = await readRequests(root);
    assert.deepStrictEqual(all.map((r) => r.state), ['unreadable', 'unreadable', 'in work', 'in work', 'in work']);
    assert.deepStrictEqual([all[0].private, all[0].title, all[0].what], [true, undefined, undefined]);
    [/private is written twice/, /state is written twice/, /Done when is written twice/, /state is written twice/, /"kind"/].forEach((why, i) => assert.match(all[i].problem ?? '', why));
  });

  test('a time beside "asked", "briefs: none" and a missing or empty part are notes', async () => {
    const good = fs.readFileSync(path.join(ROOT, 'board', 'decisions', 'requests', '7.md'), 'utf8').replace(/\r?\n/g, '\n');
    const text = good.replace('2026-12-20', '2026-12-20 10:30').replace(/briefs: .*/, 'briefs: none').replace(/## Why[^#]*/, '## Why\n\n');
    const [r] = await readRequests(project({ '7.md': text }));
    assert.deepStrictEqual([r.state, r.asked, r.briefs, r.private], ['in work', '2026-12-20', [], false]);
    assert.ok(r.what && r.doneWhen);
    for (const why of [/"asked"/, /"briefs"/, /Empty: "Why"/]) {
      assert.match(r.problem ?? '', why);
    }
  });

  test('the word private in a value or a title hides nothing', async () => {
    const good = fs.readFileSync(path.join(ROOT, 'board', 'decisions', 'requests', '7.md'), 'utf8').replace(/\r?\n/g, '\n');
    const [r] = await readRequests(project({ '7.md': good.replace('private: no', 'private: no\nshort: keep private things apart').replace(/^# .*$/m, '# The private folder') }));
    assert.deepStrictEqual([r.private, r.title], [false, 'The private folder']);
  });

  test('a request file with another name is listed by it', async () => {
    const all = await readRequests(project({ '07.md': 'SECRET', '22a.md': 'SECRET', '3.MD': 'SECRET' }));
    assert.deepStrictEqual(all.map((r) => [r.number, r.state, r.title]), [['07.md', 'unreadable', undefined], ['22a.md', 'unreadable', undefined], ['3.MD', 'unreadable', undefined]]);
    assert.ok(all.every((r) => /not <number>\.md/.test(r.problem ?? '') && !JSON.stringify(r).includes('SECRET')));
  });

  test('runs of marks in a lanes file slow nothing', () => {
    for (const mark of ['[', '<', '![']) {
      const text = `### Contract: lane A\n## Lane states\n- 2026-12-23 08:00 UTC Lane A, worker 11111111. ${mark.repeat(60_000 / mark.length)}\n`;
      const from = performance.now();
      assert.strictEqual(lanesServing(text, BRIEF)[0].worker, '11111111');
      assert.ok(performance.now() - from < 1000, mark);
    }
  });

  test('the lanes: what each serves and who works on it', () => {
    assert.deepStrictEqual(lanesServing(lanesText().replace(/\r?\n/g, '\r\n'), BRIEF), [
      { brief: BRIEF, name: 'Read1', serves: ['7', '9'], worker: 'a1b2c3d4e5f60718b', earlier: ['a1b2c3d4e5f60718a'], state: { text: 'Lane Read1 runs again, worker a1b2c3d4e5f60718b.', line: 15 } },
      { brief: BRIEF, name: 'Read2', serves: [], earlier: [] },
      { brief: BRIEF, name: 'Read3', serves: ['7'], worker: 'a9999999999999999', earlier: [], state: { text: 'worker a9999999999999999 started.', line: 19 } },
    ]);
  });

  test('lines written oldest first give the same current worker', () => {
    const [l] = lanesServing('### Contract: lane A\n## Lane states\n- 2026-12-23 08:00 UTC Lane A, worker 11111111.\n- 2026-12-23 09:00 UTC Lane A, worker 22222222.\n', BRIEF);
    assert.deepStrictEqual([l.worker, l.earlier], ['22222222', ['11111111']]);
  });

  test('a worker is tied only when the line names exactly one declared lane, however it names it', () => {
    const head = '### Contract: lane Alpha\n- Serves: 172 173\n### Contract: lane Beta\n## Lane states\n';
    const tied = (line: string) => lanesServing(`${head}- 2026-12-23 08:00 UTC ${line}\n`, BRIEF).map((l) => l.worker);
    assert.deepStrictEqual(lanesServing(head, BRIEF)[0].serves, ['172', '173']);
    assert.deepStrictEqual(tied('Lane Alpha runs, worker 11111111.'), ['11111111', undefined]);
    assert.deepStrictEqual(tied('Alpha runs beside lane Other, worker 11111111.'), [undefined, undefined]);
    assert.deepStrictEqual(tied('The check of lane Alpha went to worker 11111111.'), [undefined, undefined]);
    assert.deepStrictEqual(tied('Lane Alpha runs, worker 11111111; Beta waits.'), ['11111111', undefined]);
    assert.deepStrictEqual(tied('Lane Alpha runs, worker 11111111 (after Beta).'), [undefined, undefined]);
    assert.deepStrictEqual(tied('The worker 11111111 began.'), [undefined, undefined]);
  });

  test('"Lane X" further on ties too, a bare name never, and two lanes tie none', () => {
    const tied = (line: string) =>
      lanesServing(`### Contract: lane Menu1\n### Contract: lane Menu2\n## Lane states\n- 2026-12-23 08:00 UTC ${line}\n`, BRIEF).map((l) => l.worker);
    assert.deepStrictEqual(tied('Brief taken (`demo-20261220-1`). Lane Menu1 runs, worker a1b2c3d4.'), ['a1b2c3d4', undefined]);
    assert.deepStrictEqual(tied('Brief taken. Menu1 runs, worker a1b2c3d4.'), [undefined, undefined]);
    assert.deepStrictEqual(tied('Lane Menu1 waits for Menu2, worker a1b2c3d4.'), [undefined, undefined]);
  });

  test('a line that opens with a lane is its state, and its workers stand before another lane is named', () => {
    const of = (line: string) =>
      lanesServing(`### Contract: lane Intake\n### Contract: lane Labels\n## Lane states\n- 2026-12-23 08:00 UTC ${line}\n`, BRIEF).map((l) => [!!l.state, l.worker, l.earlier]);
    assert.deepStrictEqual(of('Lane Intake: a new worker bbbb1111 fixes row 4; lane Labels stays shut.'), [[true, 'bbbb1111', []], [false, undefined, []]]);
    assert.deepStrictEqual(of('Lane Intake: worker aaaa1111 is done; lane Labels has worker bbbb2222.'), [[true, 'aaaa1111', []], [false, undefined, []]]);
    assert.deepStrictEqual(of('Lane Intake is merged; worker bbbb2222 starts lane Labels.'), [[true, undefined, []], [false, undefined, []]]);
    assert.deepStrictEqual(of('Lane Intake: worker bbbb2222 (lane Labels) goes on.'), [[true, undefined, []], [false, undefined, []]]);
    assert.deepStrictEqual(of('Lane Intake: worker aaaa1111 is done. Lane Labels is next.'), [[true, 'aaaa1111', []], [false, undefined, []]]);
    assert.deepStrictEqual(of('Lane Intake: Labels is over, worker cccc3333.'), [[true, undefined, []], [false, undefined, []]]);
  });

  test('"state" in any case and "request: #7" are read', async () => {
    const good = fs.readFileSync(path.join(ROOT, 'board', 'decisions', 'requests', '7.md'), 'utf8').replace(/\r?\n/g, '\n');
    const [r] = await readRequests(project({ '7.md': good.replace('request: 7', 'request: #7').replace('state: in work', 'state: In Work') }));
    assert.deepStrictEqual([r.state, r.problem], ['in work', undefined]);
  });

  test('the plan\'s list declares lanes too', () => {
    const text = '# Lanes of the brief\n\n- **A** (part one) and **Gamma** (part two)\n\n## Lane states\n- A worker 11111111 began.\n- Lane A, worker 22222222.\n- **Gamma** runs, worker 33333333.\n';
    assert.deepStrictEqual(lanesServing(text, BRIEF).map((l) => [l.name, l.worker, l.earlier]), [['A', '22222222', []], ['Gamma', '33333333', []]]);
  });

  test('a lane named like an ordinary word is tied only where the line names it as a lane', () => {
    const head = ['Run', 'Words', 'Task'].map((n) => `### Contract: lane ${n}`).join('\n') + '\n## Lane states\n';
    const tied = (line: string) => lanesServing(`${head}- 2026-12-23 08:00 UTC ${line}\n`, BRIEF).filter((l) => l.worker).map((l) => l.name);
    assert.deepStrictEqual(tied('Lane Run starts, worker 11111111.'), ['Run']);
    assert.deepStrictEqual(tied('**Words** starts, worker 11111111.'), ['Words']);
    assert.deepStrictEqual(tied('Task: worker 11111111 has it.'), ['Task']);
    assert.deepStrictEqual(tied('Lane Run runs the words of each task again, worker 11111111.'), ['Run']);
    assert.deepStrictEqual(tied('Run the checks again, said the CEO; worker 11111111.'), []);
    assert.deepStrictEqual(tied('Words of the review are in, and worker 11111111 reads them.'), []);
    assert.deepStrictEqual(tied('The new worker 11111111 takes the Task.'), []);
    assert.deepStrictEqual(tied('Lane Run: the Task is done, worker 11111111.'), []);
    assert.deepStrictEqual(tied('**Words** waits (Run first), worker 11111111.'), []);
  });

  test('an earlier worker is listed once', () => {
    const rows = ['22222222', '11111111', '22222222', '11111111'].map((w, i) => `- 2026-12-23 0${9 - i}:00 UTC Lane A, worker ${w}.`);
    const [l] = lanesServing(['### Contract: lane A', '## Lane states', ...rows].join('\n'), BRIEF);
    assert.deepStrictEqual([l.worker, l.earlier], ['22222222', ['11111111']]);
  });

  test('another front-matter line that speaks of private hides a request\'s words', async () => {
    const good = fs.readFileSync(path.join(ROOT, 'board', 'decisions', 'requests', '7.md'), 'utf8').replace(/\r\n/g, '\n');
    for (const added of ['Private: yes', '- private', '**private**: yes', 'private yes']) {
      const [r] = await readRequests(project({ '7.md': good.replace('private: no', 'private: no\n' + added) }));
      assert.deepStrictEqual([r.private, r.what, r.title], [true, undefined, undefined], added);
    }
  });

  test('only a plain "private: no" lets a request\'s words through, and his words are whole', async () => {
    const good = fs.readFileSync(path.join(ROOT, 'board', 'decisions', 'requests', '7.md'), 'utf8').replace(/\r?\n/g, '\n');
    const long = '/home/someone/' + 'y'.repeat(9000);
    const root = project({
      '7.md': good.replace('> and understand it.', `> ${long}`),
      '8.md': good.replace('request: 7', 'request: 8').replace('private: no', 'private: No'),
      '9.md': good.replace('request: 7', 'request: 9').replace('private: no\n', ''),
      '10.md': good.replace('request: 7', 'request: 10').replace('private: no\n---', 'private: no'),
    });
    const all = await readRequests(root);
    assert.ok(all[0].what?.includes(long));
    assert.deepStrictEqual(all.slice(1, 3).map((r) => [r.private, r.title, r.what, r.state]), [[true, undefined, undefined, 'unreadable'], [true, undefined, undefined, 'unreadable']]);
    assert.match(all[3].problem ?? '', /no closing/);
  });

  test("a request's lanes and asks, by its number and its briefs", async () => {
    const asks = (await readAsks(path.join(FIXTURES, 'asks'))).asks;
    const lanes = lanesServing(lanesText(), BRIEF);
    const v = requestView('7', await readRequests(ROOT), lanes, asks);
    assert.strictEqual(v.request?.title, 'The export can be read by a person');
    assert.deepStrictEqual(v.briefs, ['demo-20261222-1', 'demo-20261222-2']);
    assert.deepStrictEqual(v.lanes.map((l) => Object.keys(l).includes('serves') || l.name), ['Read1', 'Read3']);
    assert.deepStrictEqual(v.asks.map((a) => a.id), ['CEO-1']);
    const bare = requestView('9', [], lanes, asks);
    assert.deepStrictEqual([bare.request, bare.briefs, bare.lanes.map((l) => l.name), bare.asks.map((a) => a.id)], [undefined, [BRIEF], ['Read1'], ['CEO-5']]);
    const byBrief = requestView('1', [], [{ brief: 'demo-20261215-1', name: 'E', serves: ['1'], earlier: [] }], asks);
    assert.deepStrictEqual(byBrief.asks.map((a) => a.id), ['CEO-3']);
  });
});
