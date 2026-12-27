import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { LAST_LOOK_KEY, LastLook } from '../../src/actions/lastLook';
import { Ask } from '../../src/data/asks';
import { droppedOf, lookAt, lookAtDropped, Memory, remember, sinceOf } from '../../src/data/since';
import { machinePaths } from '../../src/data/gauge';
import { buildSnapshot } from '../../src/data/snapshot';
import { Snapshot } from '../../src/data/types';
import { cleanup, tmp } from '../helpers';

const ask = (n: number, more: Partial<Ask> = {}): Ask => ({
  id: `CEO-${n}`, n, rev: 1, type: 'decision', state: 'open', question: `Question ${n}?`, options: [], more: [], requests: [], print: 'p', src: { file: 'x' }, ...more,
});
const marks = (memory: Memory, asks: Ask[]) => asks.map((a) => sinceOf(memory, a));
const after = (...readings: Ask[][]) => readings.reduce<Memory | undefined>((m, asks) => remember(m, asks), undefined) as Memory;
const looked = (memory: Memory, a: Ask) => lookAt(memory, [a], a.id, a.rev, a.print) as Memory;

suite('since: what moved since the last look', () => {
  test('the first time the project is met, what is there counts as looked at', () => {
    const asks = [ask(1), ask(2, { state: 'withdrawn' }), ask(3, { rev: 3, broughtBack: 3 })];
    const m = after(asks);
    assert.deepStrictEqual(marks(m, asks), [undefined, undefined, undefined]);
    assert.deepStrictEqual(droppedOf(m, asks), []);
  });

  test('new until looked at; changed where the revision or the print differs; a press must name what is there', () => {
    let m = after([ask(1)], [ask(1), ask(2)]);
    assert.strictEqual(sinceOf(m, ask(2)), 'new');
    assert.strictEqual(lookAt(m, [ask(2)], 'CEO-2', 2, 'p'), undefined);
    assert.strictEqual(lookAt(m, [ask(2)], 'CEO-2', 1, 'q'), undefined);
    assert.strictEqual(lookAt(m, [ask(2, { state: 'withdrawn' })], 'CEO-2', 1, 'p'), undefined);
    m = looked(m, ask(2));
    assert.strictEqual(sinceOf(m, ask(2)), undefined);
    assert.deepStrictEqual([sinceOf(m, ask(2, { rev: 2 })), sinceOf(m, ask(2, { print: 'q' }))], ['changed', 'changed']);
  });

  test('back: seen closed since the last look, until it is looked at', () => {
    for (const state of ['answered', 'withdrawn', 'overtaken'] as const) {
      let m = after([ask(1)], [ask(1, { state })], [ask(1)]);
      assert.strictEqual(sinceOf(m, ask(1)), 'back', state);
      m = looked(m, ask(1));
      assert.strictEqual(sinceOf(m, ask(1)), undefined);
    }
  });

  test('back: a "brought back" revision higher than the one looked at, also where it was changed after it', () => {
    const r4 = ask(1, { rev: 4, broughtBack: 3 });
    assert.strictEqual(sinceOf(after([ask(1)], [r4]), r4), 'back', 'back in r3, changed in r4, r1 looked at');
    const seen = looked(after([ask(1)], [ask(1, { rev: 3, broughtBack: 3 })]), ask(1, { rev: 3, broughtBack: 3 }));
    assert.strictEqual(sinceOf(remember(seen, [r4]), r4), 'changed', 'r3 was looked at');
  });

  test('back where it was never looked at: by the revision it was shown open at; never shown, it is new', () => {
    const r1 = [ask(9)];
    const shown = after(r1, [...r1, ask(1, { rev: 2 })]);
    assert.strictEqual(sinceOf(shown, ask(1, { rev: 2 })), 'new');
    const back = ask(1, { rev: 3, broughtBack: 3 });
    let m = remember(shown, [...r1, back]);
    assert.strictEqual(sinceOf(m, back), 'back');
    // A further reading must not lose it.
    const later = ask(1, { rev: 4, broughtBack: 3 });
    m = remember(remember(m, [...r1, back]), [...r1, later]);
    assert.strictEqual(sinceOf(m, later), 'back');
    const never = ask(2, { rev: 3, broughtBack: 3 });
    assert.strictEqual(sinceOf(after(r1, [never], [never]), never), 'new');
  });

  test('an ask that cannot be read gets no mark, and what is remembered of it stays', () => {
    const m = after([ask(1)]);
    const unread = ask(1, { state: 'unreadable', rev: 2 });
    assert.deepStrictEqual(remember(m, [unread]), m);
    assert.strictEqual(sinceOf(m, unread), undefined);
  });

  test('a line that names a revision above the ask\'s own leaves no mark that stays', () => {
    const slip = ask(1, { rev: 2, broughtBack: 3 });
    let m = after([slip]);
    assert.strictEqual(sinceOf(m, slip), undefined);
    const next = ask(1, { rev: 2, broughtBack: 3, print: 'q' });
    m = looked(remember(m, [next]), next);
    assert.strictEqual(sinceOf(remember(m, [next]), next), undefined);
  });

  test('dropped: withdrawn, overtaken or gone, after being shown open; not answered, not never shown', () => {
    const open = [1, 2, 3, 4].map((n) => ask(n));
    const now = [
      ask(1, { state: 'withdrawn', closed: '2026-12-26 09:00', answer: 'Not needed.' }),
      ask(2, { state: 'overtaken', private: true, question: 'hidden' }),
      ask(3, { state: 'answered' }),
      ask(5, { state: 'withdrawn' }),
    ];
    const m = after(open, now);
    assert.deepStrictEqual(droppedOf(m, now), [
      { id: 'CEO-1', how: 'withdrawn', closed: '2026-12-26 09:00', question: 'Question 1?', why: 'Not needed.' },
      { id: 'CEO-2', how: 'overtaken', private: true },
      { id: 'CEO-4', how: 'gone' },
    ]);
    assert.ok(!/Question|Not needed|hidden/.test(JSON.stringify(m)), 'no word of a record is kept');
  });

  test('a settled one is not told as dropped when its file goes later', () => {
    const m = after([ask(1)], [ask(1, { state: 'answered' })], []);
    assert.deepStrictEqual([droppedOf(m, []), m], [[], {}]);
  });

  test('one back before the dropped line is opened leaves it; one looked at is not told again, and a gone one is forgotten', () => {
    const open = [ask(1), ask(2), ask(3)];
    const down = [ask(1, { state: 'withdrawn' }), ask(2, { state: 'withdrawn' })];
    let m = after(open, down);
    m = remember(m, [ask(1), down[1]]);
    assert.deepStrictEqual(droppedOf(m, [ask(1), down[1]]).map((d) => d.id), ['CEO-2', 'CEO-3']);
    assert.strictEqual(sinceOf(m, ask(1)), 'back');
    assert.deepStrictEqual(lookAtDropped(m, down, ['CEO-9']), m, 'not one that was shown');
    m = lookAtDropped(m, [ask(1), down[1]], ['CEO-2', 'CEO-3']);
    assert.deepStrictEqual([droppedOf(m, [ask(1), down[1]]), 'CEO-3' in m], [[], false]);
    assert.strictEqual(sinceOf(m, ask(2)), 'back');
    assert.ok(!('CEO-2' in remember(m, [ask(1)])), 'off the record and told');
  });

  test('dropped, looked at, open again and dropped again: told again', () => {
    const down = [ask(1, { state: 'withdrawn' })];
    const m = lookAtDropped(after([ask(1)], down), down, ['CEO-1']);
    assert.deepStrictEqual(droppedOf(remember(remember(m, [ask(1)]), down), down).map((d) => d.id), ['CEO-1']);
  });

});

suite('since: what is kept, and the presses', () => {
  const made: string[] = [];
  suiteTeardown(() => cleanup(...made));
  const snapshot = (asks: Ask[], more: Partial<Snapshot> = {}) => ({ ok: true, asksRead: 'files', asks: { from: 'files', asks, requests: [] }, ...more }) as unknown as Snapshot;
  function memento() {
    const map = new Map<string, unknown>();
    return { map, get: <T>(k: string) => map.get(k) as T | undefined, update: async (k: string, v: unknown) => void map.set(k, v) };
  }

  test('a reading that failed changes nothing; each project has its own', async () => {
    const state = memento();
    const a = new LastLook('a', state);
    await a.see(snapshot([], { ok: false }));
    await a.see(snapshot([], { asksRead: undefined }));
    assert.strictEqual(a.memory(), undefined);
    await a.see(snapshot([ask(1)]));
    const kept = a.memory();
    await a.see(snapshot([], { ok: false }));
    await a.see(snapshot([], { asksRead: undefined }));
    assert.deepStrictEqual(a.memory(), kept);
    await new LastLook('b', state).see(snapshot([]));
    assert.deepStrictEqual(Object.keys(state.map.get(LAST_LOOK_KEY) as object), ['a', 'b']);
  });

  test('a page with no list, and a folder that cannot be listed, read no list', async () => {
    const root = tmp('since');
    made.push(root);
    fs.mkdirSync(path.join(root, 'board'), { recursive: true });
    const read = async () => (await buildSnapshot({ root, machine: machinePaths({ claudeConfigDir: path.join(root, 'none'), gaugeStateDir: '' }), trusted: false, readTranscripts: false, activityHours: 1, backlogTop: 1 })).asksRead;
    fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), '# Board\n');
    assert.strictEqual(await read(), undefined);
    fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), '# Board\n\n## Decisions waiting\n');
    assert.strictEqual(await read(), 'board');
    fs.mkdirSync(path.join(root, 'board', 'decisions', 'asks'), { recursive: true });
    assert.strictEqual(await read(), 'files');
    const real = fs.promises.readdir;
    fs.promises.readdir = ((p: string, o?: never) => (p.endsWith('asks') ? Promise.reject(new Error('no')) : real(p, o))) as unknown as typeof real;
    try {
      assert.strictEqual(await read(), undefined);
    } finally {
      fs.promises.readdir = real;
    }
    fs.rmSync(path.join(root, 'board', 'decisions', 'asks'), { recursive: true });
    fs.writeFileSync(path.join(root, 'board', 'decisions', 'asks'), '');
    assert.strictEqual(await read(), undefined, 'something else where the folder belongs');
  });

  test('the opened ones are sent as they stand now, marked seen, until a new start or until they are no longer dropped', async () => {
    const state = memento();
    const look = new LastLook('a', state);
    await look.see(snapshot([ask(1), ask(2), ask(3)]));
    const gone = snapshot([ask(1, { state: 'withdrawn' }), ask(2, { state: 'overtaken' })]);
    await look.see(gone);
    await look.sawDropped(gone, { ids: ['CEO-1', 'CEO-2', 'CEO-3'] });
    const sent = (asks: Ask[], by = look) => droppedOf(by.looked()!.memory, asks, by.looked()!.told).map((d) => [d.id, d.how, d.private, d.seen]);
    assert.deepStrictEqual(sent(gone.asks!.asks), [['CEO-1', 'withdrawn', undefined, true], ['CEO-2', 'overtaken', undefined, true], ['CEO-3', 'gone', undefined, true]]);
    assert.deepStrictEqual(sent(gone.asks!.asks, new LastLook('a', state)), [], 'after a new start');
    // Turned private, settled, and back.
    const hidden = ask(1, { state: 'withdrawn', private: true });
    assert.deepStrictEqual(sent([hidden])[0], ['CEO-1', 'withdrawn', true, true]);
    await look.see(snapshot([ask(1), ask(2, { state: 'answered' }), ask(3)]));
    await look.see(gone);
    assert.deepStrictEqual(sent(gone.asks!.asks).map((d) => [d[0], d[3]]), [['CEO-1', undefined], ['CEO-3', undefined]]);
  });

  test('a damaged entry is left out and written anew; a storage of another form is a first meeting', async () => {
    const state = memento();
    const look = new LastLook('a', state);
    const asks = [ask(1), ask(2)];
    state.map.set(LAST_LOOK_KEY, { a: { 'CEO-1': { rev: 1, print: 'p' }, 'CEO-9': null, 'CEO-8': 'x', 'CEO-7': { rev: '1' }, 'CEO-6': { closed: 1 }, odd: {} } });
    assert.deepStrictEqual(look.memory(), { 'CEO-1': { rev: 1, print: 'p' } });
    await look.see(snapshot(asks));
    assert.deepStrictEqual(Object.keys(look.memory()!), ['CEO-1', 'CEO-2']);
    for (const whole of ['text', 7, null, [], { a: 'text' }, { a: null }]) {
      state.map.set(LAST_LOOK_KEY, whole);
      await look.see(snapshot(asks));
      assert.deepStrictEqual(asks.map((a) => sinceOf(look.memory()!, a)), [undefined, undefined], JSON.stringify(whole));
    }
  });

  test('where bullets are the record nothing is remembered or marked, and a press does nothing', async () => {
    const state = memento();
    const look = new LastLook('a', state);
    const board = (asks: Ask[]) => snapshot(asks, { asksRead: 'board' });
    await look.see(board([ask(1)]));
    assert.strictEqual(look.memory(), undefined);
    await look.see(snapshot([ask(1), ask(2)]));
    const kept = look.memory();
    // The folder of the files gone for one reading: nothing changes, also not by a press on what is shown then.
    await look.see(board([ask(1, { rev: 9 })]));
    await look.sawAsk(board([ask(1, { rev: 9 })]), { id: 'CEO-1', rev: 9, print: 'p' });
    assert.deepStrictEqual(look.memory(), kept);
  });

  test('a press is data: an odd one changes nothing, and Mark all as seen leaves the dropped', async () => {
    const state = memento();
    const look = new LastLook('a', state);
    const open = [ask(1), ask(2), ask(3)];
    await look.see(snapshot(open));
    const now = snapshot([ask(1, { rev: 2 }), ask(2, { rev: 2 }), ask(3, { state: 'withdrawn' })]);
    await look.see(now);
    const kept = JSON.stringify(look.memory());
    const good = { id: 'CEO-1', rev: 2, print: 'p' };
    for (const bad of [undefined, {}, { ...good, id: '__proto__' }, { ...good, rev: '2' }, { ...good, rev: 1 }, { ...good, print: 'x'.repeat(1001) }]) {
      await look.sawAsk(now, bad);
      await look.sawAll(now, { asks: [bad] });
    }
    for (const asks of [undefined, 'x', Array(501).fill(good)]) {
      await look.sawAll(now, { asks });
      await look.sawDropped(now, { ids: Array.isArray(asks) ? asks.map(() => 'CEO-3') : asks });
    }
    // Too long is refused even where it would match.
    const long = 'x'.repeat(1001);
    await look.sawAsk(snapshot([ask(1, { rev: 2, print: long })]), { ...good, print: long });
    await look.sawAsk(snapshot([ask(1, { rev: 2 })], { ok: false }), good);
    assert.strictEqual(JSON.stringify(look.memory()), kept);
    let told = 0;
    look.onDidChange(() => told++);
    await look.sawAll(now, { asks: [good, { id: 'CEO-2', rev: 2, print: 'p' }] });
    assert.strictEqual(told, 1);
    assert.deepStrictEqual(now.asks?.asks.map((a) => sinceOf(look.memory()!, a)), [undefined, undefined, undefined]);
    assert.strictEqual(droppedOf(look.memory()!, now.asks!.asks).length, 1);
    await look.sawDropped(now, { ids: ['CEO-3'] });
    assert.strictEqual(droppedOf(look.memory()!, now.asks!.asks).length, 0);
  });
});
