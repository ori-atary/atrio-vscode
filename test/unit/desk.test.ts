import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { ANSWERS_KEY, AnswerDesk, StoredAnswer } from '../../src/actions/answerDesk';
import { buildSnapshot } from '../../src/data/snapshot';
import { machinePaths } from '../../src/data/gauge';
import { Settings } from '../../src/settings';
import { movedOf, readyCount, unreadableText, waitingCount } from '../../src/views/desk';
import { toView } from '../../src/views/viewModel';
import { everyAsk, MAX_CLOSED } from '../../src/data/asks';
import { droppedOf, Memory, remember } from '../../src/data/since';
import { cleanup, tmp } from '../helpers';

const DAY = 86_400_000;
const SETTINGS = { heavyWorkAt: 55, backlogTop: 4, activityHours: 48, delivery: 'ask', readTranscripts: false, grillMe: false, claudePanelLink: false, modelSummaries: false } as unknown as Settings;

function askFile(n: number, fields: Record<string, string> = {}, parts: Record<string, string> = {}): string {
  const fm = { kind: 'ask', id: `CEO-${n}`, rev: '1', type: 'decision', state: 'open', request: 'none', blocks: 'no', private: 'no', asked: '2026-12-20 10:00', ...fields };
  const body = { 'Why it matters': 'It does.', Options: '- A: One\n- B: Two', Recommended: 'A: first.', 'Waits for it': 'Nothing.', 'Goes on without it': 'All.', ...parts };
  return ['---', ...Object.entries(fm).map(([k, v]) => `${k}: ${v}`), '---', `# Question ${n}?`, ...Object.entries(body).flatMap(([k, v]) => [`## ${k}`, v]), ''].join('\n');
}
const closedFile = (n: number, state = 'answered') => askFile(n, { state, closed: '2026-12-23 09:00' }, { Answer: 'A.' });

suite('desk: the list, Commit and Submit', function () {
  this.timeout(60_000);
  const made: string[] = [];
  suiteTeardown(() => cleanup(...made));

  function put(root: string, file: string, text: string): void {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  const ask = (root: string, n: number, fields?: Record<string, string>, parts?: Record<string, string>) => put(root, `board/decisions/asks/CEO-${n}.md`, askFile(n, fields, parts));

  function project(asks = 5, roleopt = true): string {
    const root = tmp('desk');
    made.push(root);
    put(root, 'board/BACKLOG.md', '# Backlog\n');
    if (roleopt) {
      put(root, '.claude/roleopt.json', '{"roles":{"demo-cto":{}}}');
    }
    for (let n = 1; n <= asks; n++) {
      ask(root, n);
    }
    return root;
  }

  function memento() {
    const map = new Map<string, unknown>();
    return {
      map,
      get: <T>(k: string) => map.get(k) as T | undefined,
      update: async (k: string, v: unknown) => void map.set(k, JSON.parse(JSON.stringify(v))),
    };
  }

  function desk(root: string, state = memento()) {
    const h = {
      state,
      clipboard: [] as string[],
      boxes: [] as { title: string; detail: string; buttons: string[] }[],
      said: [] as string[],
      warned: [] as string[],
      opened: [] as string[],
      stale: 0,
      whileCopy: undefined as undefined | (() => unknown),
      press: 'Copy' as string | undefined,
      whileOpen: undefined as undefined | (() => unknown),
      broken: false,
      cto: true,
      now: Date.parse('2026-12-23T10:00:00Z'),
    };
    const d = new AnswerDesk({
      root,
      state,
      ui: {
        async box(title, detail, buttons) {
          h.boxes.push({ title, detail, buttons });
          await h.whileOpen?.();
          return h.press;
        },
        say: (m) => void h.said.push(m),
        warn: (m) => void h.warned.push(m),
        open: async (t) => void h.opened.push(t),
      },
      async copy(t) {
        if (h.broken) {
          throw new Error('no clipboard');
        }
        h.clipboard.push(t);
        await h.whileCopy?.();
      },
      stale: () => void h.stale++,
      ctoKnown: async () => h.cto,
      now: () => h.now,
    });
    return Object.assign(h, { d });
  }

  const snap = (root: string) => buildSnapshot({ root, machine: machinePaths({ claudeConfigDir: path.join(root, 'none'), gaugeStateDir: '' }), trusted: false, readTranscripts: false, activityHours: 48, backlogTop: 4 });
  const view = async (root: string, entries: Record<string, StoredAnswer> = {}) => toView(await snap(root), [], SETTINGS, 1, {}, {}, entries);
  const print = async (root: string, id: string) => (await view(root)).desk?.open.find((c) => c.id === id)?.print as string;
  async function commit(h: ReturnType<typeof desk>, root: string, n: number, choice: number | undefined, words?: string) {
    await h.d.commit({ id: `CEO-${n}`, print: await print(root, `CEO-${n}`), choice, words });
  }

  async function three(root: string, h = desk(root)) {
    await commit(h, root, 3, 1, 'Because.\n\nAnd this.');
    await commit(h, root, 1, 0);
    await commit(h, root, 5, undefined, 'Neither.');
    return h;
  }
  const MESSAGE = 'CEO answers (demo): 3 of 5 open\nCEO-1 r1: A\nCEO-3 r1: B\n> Because.\n>\n> And this.\nCEO-5 r1: words\n> Neither.';

  test('five open, three committed: one Submit gives one message and leaves two', async () => {
    const root = project();
    const h = await three(root);
    assert.strictEqual(h.warned.length, 0);
    assert.strictEqual((await view(root, h.d.entries())).desk?.message, MESSAGE, 'the panel shows what Submit would copy');
    await h.d.submit();
    assert.deepStrictEqual(h.clipboard, [MESSAGE]);
    assert.ok(h.boxes[0].detail.endsWith(MESSAGE), 'the whole message is in the box');
    assert.deepStrictEqual(h.boxes[0].buttons, ['Copy']);
    assert.match(h.said[0], /paste it into the CTO's window and press Enter/i);
    const d = (await view(root, h.d.entries())).desk;
    assert.deepStrictEqual([d?.ready, d?.submitted, d?.open.filter((c) => !c.mark).map((c) => c.id)], [0, 3, ['CEO-2', 'CEO-4']]);
    assert.strictEqual(d?.message, '');
    assert.strictEqual(d?.open[2].mark?.choice, 'B: Two');
    await h.d.submit();
    assert.strictEqual(h.clipboard.length, 1, 'a submitted answer is not in the next message');
    assert.match(h.warned.pop() as string, /no answer is committed/);
  });

  test('a reload keeps committed answers; the same ID in two projects stays apart', async () => {
    const [a, b] = [project(), project()];
    const state = memento();
    await commit(desk(a, state), a, 1, 0);
    await commit(desk(b, state), b, 1, 1);
    const again = desk(a, state);
    assert.strictEqual(again.d.entries()['CEO-1'].choice, 'A: One');
    assert.strictEqual(desk(b, state).d.entries()['CEO-1'].choice, 'B: Two');
    await again.d.submit();
    assert.deepStrictEqual(again.clipboard, ['CEO answers (demo): 1 of 5 open\nCEO-1 r1: A']);
    assert.strictEqual(desk(b, state).d.entries()['CEO-1'].submittedAt, undefined);
  });

  test('an ask that changes between Commit and Submit is held, named and left out', async () => {
    const root = project();
    const h = await three(root);
    ask(root, 1, { rev: '2' }, { Changes: 'B is dearer now.' });
    ask(root, 3, {}, { Options: '- A: One\n- B: Twice' });
    await h.d.submit();
    assert.deepStrictEqual(h.clipboard, ['CEO answers (demo): 1 of 5 open\nCEO-5 r1: words\n> Neither.']);
    assert.ok(h.boxes[0].detail.includes('CEO-1: The question changed since you answered (r1 to r2).\nCEO-3: An option changed since you answered.'));
    const cards = (await view(root, h.d.entries())).desk?.open ?? [];
    assert.deepStrictEqual(cards.filter((c) => c.mark?.state === 'held').map((c) => [c.id, c.mark?.changes]), [['CEO-1', 'B is dearer now.'], ['CEO-3', undefined]]);
    await h.d.submit();
    assert.match(h.warned.pop() as string, /^Nothing was copied: CEO-1: The question changed.*CEO-3: An option/);
    assert.strictEqual(h.clipboard.length, 1);
  });

  test('a change while the box is open: nothing is copied or marked', async () => {
    const root = project();
    const h = await three(root);
    h.whileOpen = () => ask(root, 3, {}, { Recommended: 'B: second thoughts.' });
    await h.d.submit();
    assert.deepStrictEqual(h.clipboard, []);
    assert.match(h.warned.pop() as string, /changed while the box was open/);
    assert.ok(Object.values(h.d.entries()).every((s) => s.submittedAt === undefined));
    h.whileOpen = () => h.d.takeBack('CEO-1');
    await h.d.submit();
    assert.deepStrictEqual(h.clipboard, []);
  });

  test('a cancelled box and a clipboard that fails mark nothing', async () => {
    const root = project();
    const h = await three(root);
    h.press = undefined;
    await h.d.submit();
    h.press = 'Copy';
    h.broken = true;
    await h.d.submit();
    assert.deepStrictEqual(h.clipboard, []);
    assert.match(h.warned.pop() as string, /nothing is marked/);
    assert.ok(Object.values(h.d.entries()).every((s) => s.submittedAt === undefined));
  });

  test('a long message can be read whole first, and nothing is copied by that', async () => {
    const root = project();
    const h = desk(root);
    await commit(h, root, 1, 0, Array.from({ length: 40 }, (_x, i) => `line ${i}`).join('\n'));
    h.press = 'Read it whole';
    await h.d.submit();
    assert.deepStrictEqual(h.boxes[0].buttons, ['Copy', 'Read it whole']);
    assert.ok(h.opened[0].endsWith('> line 39'));
    assert.deepStrictEqual(h.clipboard, []);
  });

  test('never two submits at once; the CTO\'s window unknown is said and still copies', async () => {
    const root = project();
    const h = await three(root);
    h.cto = false;
    h.whileOpen = () => h.d.submit();
    await h.d.submit();
    assert.strictEqual(h.boxes.length, 1);
    assert.strictEqual(h.clipboard.length, 1);
    assert.match(h.boxes[0].detail, /window is not known/);
    assert.match(h.said[h.said.length - 1], /window is not known/);
  });

  test('an ask that closes: a submitted answer is done, a committed one is a stray until taken back', async () => {
    const root = project();
    const h = desk(root);
    await commit(h, root, 1, 0);
    await h.d.submit();
    await commit(h, root, 2, 1, 'mine');
    await commit(h, root, 3, 0);
    put(root, 'board/decisions/asks/CEO-1.md', closedFile(1));
    put(root, 'board/decisions/asks/CEO-2.md', closedFile(2));
    fs.rmSync(path.join(root, 'board/decisions/asks/CEO-3.md'));
    const d = (await view(root, h.d.entries())).desk;
    assert.deepStrictEqual(d?.strays.map((m) => [m.id, m.state, m.held]).sort(), [
      ['CEO-2', 'held', 'This ask is closed: answered on 23 Dec.'],
      // A file that is gone says nothing of how its ask ended.
      ['CEO-3', 'held', 'This ask is no longer on record.'],
    ]);
    assert.strictEqual(d?.strays.find((m) => m.id === 'CEO-2')?.words, 'mine');
    assert.strictEqual(d?.closed.find((c) => c.id === 'CEO-1')?.mark?.state, 'submitted');
    assert.deepStrictEqual([d?.closedTotal, d?.open.length, d?.submitted], [2, 2, 0]);
    await h.d.copyAgain();
    assert.match(h.warned.pop() as string, /no submitted answer is waiting/);
    await h.d.takeBack('CEO-2');
    assert.strictEqual((await view(root, h.d.entries())).desk?.strays.length, 1);
    // A committed answer is never dropped with age; a submitted one is, after 30 days.
    h.now += 31 * DAY;
    assert.deepStrictEqual(Object.keys(h.d.entries()), ['CEO-3']);
    await h.d.copyAgain();
    assert.match(h.warned.pop() as string, /no submitted answer is waiting/);
  });

  test('Copy again is one message of all submitted, unrecorded answers that hold; a second Submit names the first', async () => {
    const root = project();
    const h = desk(root);
    await commit(h, root, 1, 0);
    await h.d.submit();
    await commit(h, root, 2, 1);
    await h.d.submit();
    assert.match(h.boxes[1].detail, /CEO-1, submitted at \d\d:\d\d, is not recorded yet and not in this message\./);
    await commit(h, root, 3, 0);
    await h.d.submit();
    await h.d.copyAgain();
    assert.strictEqual(h.clipboard[3], 'CEO answers (demo): 3 of 5 open\nCEO-1 r1: A\nCEO-2 r1: B\nCEO-3 r1: A');
    assert.ok(h.boxes[3].detail.includes('CEO-2 Question 2? -> B: Two'), h.boxes[3].detail);
    ask(root, 1, { rev: '2' });
    put(root, 'board/decisions/asks/CEO-2.md', closedFile(2));
    await h.d.takeBack('CEO-3');
    assert.match(h.said[h.said.length - 1], /already pasted still counts/);
    await commit(h, root, 4, 0);
    await h.d.submit();
    await h.d.copyAgain();
    assert.strictEqual(h.clipboard[5], 'CEO answers (demo): 1 of 4 open\nCEO-4 r1: A', 'CEO-2 is recorded, CEO-1 left out, CEO-3 taken back');
    assert.ok(h.boxes[5].detail.includes('Left out, as they no longer hold:\nCEO-1: The question changed since you answered (r1 to r2).'));
    h.press = undefined;
    await h.d.copyAgain();
    assert.strictEqual(h.clipboard.length, 6);
  });

  test('the box lists each answer above the message, names what is picked and not committed, and counts all of it', async () => {
    const root = project();
    const h = desk(root);
    await commit(h, root, 1, 0, 'word '.repeat(40));
    await h.d.submit(['CEO-4', 'CEO-4', 'CEO-99', '../x', 7]);
    const detail = h.boxes[0].detail;
    assert.ok(detail.includes('CEO-1 Question 1? -> A: One \u00b7 "word word'));
    assert.ok(detail.indexOf('\u2026"') < detail.indexOf('The whole message:'), 'his words are shortened in the list');
    assert.ok(detail.endsWith(h.clipboard[0]));
    assert.ok(detail.includes('1 answer picked but not committed: CEO-4. Not in this message.'));
    assert.ok(!detail.includes('CEO-99'));
    await h.d.submit({ length: 1 });
    assert.match(h.warned.pop() as string, /no answer is committed\.$/);
    await h.d.submit(['CEO-4']);
    assert.match(h.warned.pop() as string, /picked but not committed: CEO-4\.$/);
    // A short message in a box that is long with its notes can still be read whole.
    for (let n = 6; n <= 30; n++) {
      ask(root, n);
    }
    await commit(h, root, 2, 0);
    for (let n = 6; n <= 30; n++) {
      await commit(h, root, n, 0);
      await h.d.submit();
    }
    assert.deepStrictEqual(h.boxes[h.boxes.length - 1].buttons, ['Copy', 'Read it whole']);
  });

  test('his own words are never taken for the line that names what is not committed', async () => {
    const root = project();
    const h = desk(root);
    await commit(h, root, 1, undefined, 'picked but not committed');
    await h.d.submit(['CEO-1']);
    const note = h.boxes[0].detail.split('\n').find((l) => l.startsWith('CEO-1: your new pick'))!;
    assert.ok(note && !note.endsWith('Not in this message.'), note);
  });

  test('a refusal asks for the records again; an answer committed again while it is copied is not marked', async () => {
    const root = project();
    const h = desk(root);
    await h.d.commit({ id: 'CEO-1', print: 'stale', choice: 0 });
    assert.strictEqual(h.stale, 1);
    await commit(h, root, 1, 0);
    h.whileCopy = () => commit(h, root, 1, 1);
    await h.d.submit();
    assert.strictEqual(h.d.entries()['CEO-1'].answer.letter, 'B');
    assert.strictEqual(h.d.entries()['CEO-1'].submittedAt, undefined);
  });

  test('a submitted answer whose bullet is taken off the board is recorded: nothing under the list, nothing counted', async () => {
    const bullets = [1, 2, 3].map((n) => `- CEO-${n} r1: Which ${n}? Options: (A) left, (B) right. Recommended: A.`);
    const board = (rows: string[]) => `# Board\n\n## Decisions waiting\n\n${rows.join('\n')}\n`;
    for (const gone of [[1, 2, 3], [1], [3]]) {
      const root = project(0);
      put(root, 'board/BOARD.md', board(bullets));
      const h = desk(root);
      for (const n of [1, 2, 3]) {
        await commit(h, root, n, 0);
      }
      await h.d.submit();
      put(root, 'board/BOARD.md', board(bullets.filter((_b, i) => !gone.includes(i + 1))));
      const d = (await view(root, h.d.entries())).desk;
      assert.deepStrictEqual([d?.strays ?? [], d?.ready ?? 0, d?.submitted ?? 0], [[], 0, 3 - gone.length], String(gone));
      await h.d.copyAgain();
      assert.strictEqual(h.clipboard.length, gone.length < 3 ? 2 : 1, String(gone));
      put(root, 'board/BOARD.md', board(bullets));
      // Back again: those whose bullet was seen to leave the list do not stand again by themselves.
      const back = (await view(root, h.d.entries())).desk?.open.map((c) => c.mark?.state);
      assert.deepStrictEqual(back, [1, 2, 3].map((n) => (gone.includes(n) ? 'held' : 'submitted')), String(gone));
    }
    // One not submitted, and one he saw in a file, are still said to be gone.
    const root = project(0);
    put(root, 'board/BOARD.md', board(bullets));
    const h = desk(root);
    await commit(h, root, 3, 0);
    put(root, 'board/BOARD.md', board(bullets.slice(0, 2)));
    const files = project(2);
    const f = desk(files);
    await commit(f, files, 2, 0);
    await f.d.submit();
    fs.rmSync(path.join(files, 'board/decisions/asks/CEO-2.md'));
    for (const [where, who] of [[root, h], [files, f]] as const) {
      assert.deepStrictEqual((await view(where, who.d.entries())).desk?.strays.map((m) => m.held), ['This ask is no longer on record.']);
    }
  });

  test('a submitted answer to a bullet that is gone is recorded, also once the project has files', async () => {
    const root = project(0);
    put(root, 'board/BOARD.md', '# Board\n\n## Decisions waiting\n\n- CEO-3 r1: Which? Options: (A) left, (B) right.\n');
    const h = desk(root);
    await commit(h, root, 3, 0);
    await h.d.submit();
    put(root, 'board/BOARD.md', '# Board\n');
    ask(root, 1);
    const d = (await view(root, h.d.entries())).desk;
    assert.deepStrictEqual([d?.strays, d?.submitted], [[], 0]);
    await commit(h, root, 1, 0);
    await h.d.submit();
    assert.ok(!h.boxes.at(-1)!.detail.includes('CEO-3'));
  });

  test('bullets that become files: a submitted answer stays so but is not copied again, a committed one is held', async () => {
    const root = project(0);
    put(root, 'board/BOARD.md', '# Board\n\n## Decisions waiting\n\n- CEO-1 r1: Which way? Options: (A) left, (B) right. Recommended: A.\n- CEO-2 r1: Which day? Options: (A) today, (B) later.\n- CEO-3 r1: Which hour? Options: (A) one, (B) two.\n');
    const h = desk(root);
    await commit(h, root, 1, 0);
    await h.d.submit();
    await commit(h, root, 2, 0);
    // The same words for A, and still nothing of them is compared.
    ask(root, 1, undefined, { Options: '- A: Left\n- B: Right' });
    ask(root, 2);
    ask(root, 3);
    const sent = 'ATRIO now keeps this question in a file of its own. If you have not pasted the message yet, look at it once more and commit again.';
    const cards = (await view(root, h.d.entries())).desk?.open ?? [];
    assert.deepStrictEqual(cards.slice(0, 2).map((c) => [c.mark?.state, c.mark?.held]), [
      ['submitted', sent],
      ['held', 'ATRIO now keeps this question in a file of its own. Look at it once more and commit again.'],
    ]);
    await h.d.copyAgain();
    assert.strictEqual(h.clipboard.length, 1);
    assert.strictEqual(h.warned.pop(), `Nothing was copied: CEO-1: ${sent}`);
    await commit(h, root, 3, 0);
    await h.d.submit();
    await h.d.copyAgain();
    assert.strictEqual(h.clipboard.at(-1), 'CEO answers (demo): 1 of 3 open\nCEO-3 r1: A');
    assert.ok(h.boxes.at(-1)!.detail.includes(`Left out, as they no longer hold:\nCEO-1: ${sent}`));
    await commit(h, root, 2, 0);
    assert.strictEqual((await view(root, h.d.entries())).desk?.open[1].mark?.state, 'committed');
  });

  const REOPENED = 'This question was closed after you answered, and is open again.';
  const marks = async (root: string, h: ReturnType<typeof desk>) => (await view(root, h.d.entries())).desk?.open.map((c) => [c.mark?.state, c.mark?.held]);

  test('an answer whose ask was seen to end is held when the ask is open again, at the same revision and words', async () => {
    for (const state of ['answered', 'withdrawn', 'overtaken']) {
      const root = project(2);
      const h = desk(root);
      await commit(h, root, 1, 0);
      await h.d.submit();
      await commit(h, root, 2, 0);
      put(root, 'board/decisions/asks/CEO-1.md', closedFile(1, state));
      put(root, 'board/decisions/asks/CEO-2.md', closedFile(2, state));
      await h.d.see(await snap(root));
      ask(root, 1);
      ask(root, 2);
      assert.deepStrictEqual(await marks(root, h), [['held', REOPENED], ['held', REOPENED]], state);
      const s = await snap(root);
      assert.strictEqual(waitingCount(s, h.d.entries()), 2, 'open again, so it counts');
      await h.d.submit();
      await h.d.copyAgain();
      assert.strictEqual(h.clipboard.length, 1, 'only the first Submit copied anything');
      // Committed anew, it goes.
      await commit(h, root, 2, 0);
      assert.strictEqual((await view(root, h.d.entries())).desk?.ready, 1);
    }
  });

  test('a missing file, or one that cannot be read, has not ended', async () => {
    const root = project(2);
    const h = desk(root);
    await commit(h, root, 1, 0);
    await commit(h, root, 2, 0);
    fs.rmSync(path.join(root, 'board/decisions/asks/CEO-1.md'));
    put(root, 'board/decisions/asks/CEO-2.md', 'nonsense');
    await h.d.see(await snap(root));
    ask(root, 1);
    ask(root, 2);
    assert.deepStrictEqual(await marks(root, h), [['committed', undefined], ['committed', undefined]]);
  });

  test('where bullets are the record, the last one leaving a list that was read ends it; no list ends nothing', async () => {
    const bullet = '- CEO-1 r1: Which way? Options: (A) left, (B) right.';
    for (const [without, state] of [['## Decisions waiting\n', 'held'], ['## Something else\n', 'committed']]) {
      const root = project(0);
      put(root, 'board/BOARD.md', `# Board\n\n## Decisions waiting\n\n${bullet}\n`);
      const h = desk(root);
      await commit(h, root, 1, 0);
      put(root, 'board/BOARD.md', `# Board\n\n${without}`);
      await h.d.see(await snap(root));
      put(root, 'board/BOARD.md', `# Board\n\n## Decisions waiting\n\n${bullet}\n`);
      assert.strictEqual((await view(root, h.d.entries())).desk?.open[0].mark?.state, state);
    }
  });

  test('closed and reopened while nothing watched: the record of changes tells; an answer kept by 0.8.0 is not held for it', async () => {
    const root = project(2);
    const state = memento();
    const h = desk(root, state);
    await commit(h, root, 1, 0);
    await commit(h, root, 2, 0);
    const kept = state.map.get(ANSWERS_KEY) as Record<string, { answers: Record<string, StoredAnswer> }>;
    delete kept[root].answers['CEO-2'].seen.changesPrint;
    for (const n of [1, 2]) {
      ask(root, n, {}, { Changes: '- r1 (2026-12-22 10:00): brought back: asked again.' });
    }
    const got = await marks(root, desk(root, state));
    assert.deepStrictEqual(got?.map((g) => g[0]), ['held', 'committed']);
    assert.match(got?.[0][1] ?? '', /record of what changed/);
  });

  test('a question in a brief leaves the list once its answer stands behind it, and only then', async () => {
    const root = project(0);
    const brief = (items: string[]) => put(root, 'board/briefs/demo-20261220-1.md', `---\nid: demo-20261220-1\n---\n# Brief demo-20261220-1: A thing\n\n**Decisions for the CEO.**\n${items.map((i) => `- ${i}`).join('\n')}\n`);
    const listed = async () => (await snap(root)).needs.map((n) => n.question.replace('Brief demo-20261220-1: ', ''));
    const answered = [
      'Which colour? Answered (2026-12-21): blue.',
      'Which day? **Answered (2026-12-21 10:00, in the window):** Thursday.',
    ];
    const open = [
      'Which shop? Answered (2026-12-21): the old one?',
      'Which van? Answered (2026-12-21):',
      'Which road? Answered: the north one.',
      'Which hour? Answered on 2026-12-21: noon.',
      'Which hat? Not yet answered (2026-12-21): none.',
    ];
    brief([...answered, ...open]);
    assert.deepStrictEqual(await listed(), open.map((o) => o.replace(/\*/g, '')));
    // A state line repeating an answered question asks nothing new; one that only points at a brief with nothing left
    // to ask is listed as it stands.
    put(root, 'board/state/cto.md', '# CTO\n\n## Work in flight\n\n- demo-20261220-1: one question waits for the CEO.\n');
    brief([answered[0]]);
    assert.deepStrictEqual((await listed()).length, 1);
  });

  test('a dropped ask says why on the card of his answer; "What changed" does not stand there', async () => {
    const root = project(3);
    const h = desk(root);
    for (const n of [1, 2, 3]) {
      await commit(h, root, n, 0);
    }
    const changes = '- r1: something was reworded.';
    put(root, 'board/decisions/asks/CEO-1.md', askFile(1, { state: 'withdrawn', closed: '2026-12-26 09:00' }, { Answer: 'The plan was dropped.', Changes: changes }));
    put(root, 'board/decisions/asks/CEO-2.md', askFile(2, { state: 'overtaken', private: 'yes', closed: '2026-12-26 09:00' }, { Answer: 'A secret reason.' }));
    put(root, 'board/decisions/asks/CEO-3.md', askFile(3, { state: 'open' }, { Changes: changes }));
    const strays = (await view(root, h.d.entries())).desk?.strays ?? [];
    const by = (id: string) => strays.find((m) => m.id === id);
    assert.deepStrictEqual([by('CEO-1')?.held, by('CEO-1')?.why, by('CEO-1')?.changes], ['This ask is closed: withdrawn on 26 Dec.', 'The plan was dropped.', undefined]);
    assert.strictEqual(by('CEO-2')?.why, undefined);
    assert.ok(!JSON.stringify(strays).includes('secret'));
  });

  const BULLET = '- CEO-1 r1: Which way? Options: (A) left, (B) right.';
  const onBoard = (rows: string[]) => `# Board\n\n## Decisions waiting\n\n${rows.join('\n')}\n`;

  test('an answer to a bullet that was seen to leave is held also where the ask is a file by now', async () => {
    const root = project(0);
    put(root, 'board/BOARD.md', onBoard([BULLET]));
    const h = desk(root);
    await commit(h, root, 1, 0);
    await h.d.submit();
    put(root, 'board/BOARD.md', onBoard([]));
    await h.d.see(await snap(root));
    ask(root, 1);
    assert.deepStrictEqual(await marks(root, h), [['held', REOPENED]]);
    assert.strictEqual(waitingCount(await snap(root), h.d.entries()), 1);
  });

  test('a missing file ends no answer given to a bullet, and an empty board none given to a file', async () => {
    const root = project(0);
    put(root, 'board/BOARD.md', onBoard([BULLET]));
    const h = desk(root);
    await commit(h, root, 1, 0);
    fs.mkdirSync(path.join(root, 'board/decisions/asks'), { recursive: true });
    await h.d.see(await snap(root));
    assert.strictEqual(h.d.entries()['CEO-1'].ended, undefined);
    const files = project(1);
    const f = desk(files);
    await commit(f, files, 1, 0);
    fs.rmSync(path.join(files, 'board/decisions'), { recursive: true });
    put(files, 'board/BOARD.md', onBoard([]));
    await f.d.see(await snap(files));
    assert.strictEqual(f.d.entries()['CEO-1'].ended, undefined);
  });

  test('a reading that began before the answer was given does not end it', async () => {
    const root = project(1);
    const h = desk(root);
    put(root, 'board/decisions/asks/CEO-1.md', closedFile(1));
    const stale = await snap(root);
    ask(root, 1);
    h.now = stale.builtAt + 1000;
    await commit(h, root, 1, 0);
    await h.d.see(stale);
    assert.strictEqual(h.d.entries()['CEO-1'].ended, undefined);
    await h.d.see({ ...stale, builtAt: h.now + 1 });
    assert.strictEqual(h.d.entries()['CEO-1'].ended, true);
  });

  test('a closed ask past the reader\'s limit is on record: never taken for a missing file', async () => {
    const root = project(2);
    const h = desk(root);
    for (const n of [1, 2]) {
      await commit(h, root, n, 0);
    }
    await h.d.submit();
    const s = await snap(root);
    const looked = remember(undefined, s.asks!.asks);
    for (let n = 3; n < 3 + MAX_CLOSED; n++) {
      put(root, `board/decisions/asks/CEO-${n}.md`, closedFile(n));
    }
    put(root, 'board/decisions/asks/CEO-1.md', closedFile(1));
    put(root, 'board/decisions/asks/CEO-2.md', askFile(2, { state: 'withdrawn', private: 'yes', closed: '2026-12-23 09:00' }, { Answer: 'A.' }));
    const full = await snap(root);
    assert.strictEqual(full.asks?.asks.length, MAX_CLOSED);
    const now = remember(looked, everyAsk(full.asks));
    assert.deepStrictEqual(droppedOf(now, everyAsk(full.asks)), [{ id: 'CEO-2', how: 'withdrawn', closed: '2026-12-23 09:00', private: true }]);
    // What the views are given, from a memory that last saw both open: the answered one is not told as gone.
    const open = { 'CEO-1': { rev: 1, print: 'p', closed: true as const }, 'CEO-2': { rev: 1, print: 'p', closed: true as const } };
    assert.deepStrictEqual(movedOf(full, { memory: open }).dropped.map((x) => [x.id, x.how]), [['CEO-2', 'withdrawn']]);
    await h.d.see(full);
    assert.deepStrictEqual([h.d.entries()['CEO-1'].ended, h.d.entries()['CEO-2'].ended], [true, true]);
    const d = (await view(root, h.d.entries())).desk;
    assert.deepStrictEqual([d?.closedTotal, d?.strays.map((m) => m.held)], [MAX_CLOSED, ['This ask is closed: withdrawn on 23 Dec.']]);
    // It turned private: not what he was shown before.
    assert.match(d?.strays[0].question ?? '', /^A private question/);
    ask(root, 1);
    ask(root, 2);
    await h.d.copyAgain();
    assert.strictEqual(h.clipboard.length, 1, 'neither old answer is copied again');
  });

  test('a question stays listed in any writing but the one strict form of an answer', async () => {
    const root = project(0);
    const brief = (body: string) => put(root, 'board/briefs/demo-20261220-1.md', `---\nid: demo-20261220-1\n---\n# Brief demo-20261220-1: A thing\n\n**Decisions for the CEO.**\n${body}\n`);
    const count = async () => (await snap(root)).needs.length;
    const A = 'Answered (2026-12-21): blue.';
    const stay = [
      `Which colour\u061f ${A.replace('blue.', 'blue\u061f')}`,
      `Which colour? Answered (2026-12-21): blue\uff1f`,
      `Which colour\u2047 Which size\u2047 ${A}`,
      `Which colour? And which size? ${A}`,
      `(1) Which colour, and (2) which size? ${A}`,
      `${A.replace('Answered', 'Which colour? Answered')} Still open: choose the size, S or M.`,
      `Pick the colour. Pick the size. ${A}`,
      `Which colour? Default: blue, or is it green? ${A}`,
      `_Which colour?_ Which size? ${A}`,
      `Which colour?; which size? ${A}`,
      `\u00abWhich colour?\u00bb which size? ${A}`,
      `Which colour?And which size? ${A}`,
      `Which colour? Answered (2026-12-21): ${'blue and '.repeat(600)}blue.`,
    ];
    for (const body of stay) {
      brief(body);
      assert.strictEqual(await count(), 1, body.slice(0, 80));
    }
    for (const body of [
      'Which colour? Asked 14:07. Default: yes. Answered (2026-12-21 15:00): blue, as in `logo.v2.svg`.',
      'Pick a colour for the logo. Recommended: blue. Answered (2026-12-21): blue.',
    ]) {
      brief(body);
      assert.strictEqual(await count(), 0, body);
    }
  });

  test('an answered question takes a state line with it only where the words are the same', async () => {
    const root = project(0);
    put(root, 'board/briefs/demo-20261220-1.md', '---\nid: demo-20261220-1\n---\n# Brief demo-20261220-1: A thing\n\n**Decisions for the CEO.**\n- Approve the hosting vendor contract as it waits for the CEO? Answered (2026-12-21): yes.\n- Which day?\n');
    const state = (line: string) => put(root, 'board/state/cto.md', `# CTO\n\n## Work in flight\n\n- ${line}\n`);
    const listed = async () => (await snap(root)).needs.length;
    state('Approve the hosting vendor contract as it waits for the CEO?');
    assert.strictEqual(await listed(), 1, 'the open one alone');
    state('demo-20261220-1 waits for the CEO: approve the hosting vendor contract renewal at double the price?');
    assert.strictEqual(await listed(), 2);
  });

  test('the dropped line says nothing where no list was read', async () => {
    const s = await snap(project(1));
    const looked = { memory: { 'CEO-9': { rev: 1, print: 'p', closed: true as const } } };
    assert.strictEqual(movedOf(s, looked).dropped.length, 1);
    for (const asksRead of [undefined, 'board' as const]) {
      assert.strictEqual(movedOf({ ...s, asksRead }, looked).dropped.length, 0);
    }
  });

  test('the desk has the marks and the dropped ones, also with no ask open, and the views get no more than the mark', async () => {
    const root = project(2);
    const s = await snap(root);
    const looked = remember(undefined, s.asks!.asks);
    ask(root, 1, { rev: '2' }, { Changes: '- r2: brought back: again.' });
    put(root, 'board/decisions/asks/CEO-2.md', closedFile(2, 'withdrawn'));
    ask(root, 3);
    const look = async (memory: Memory) => toView(await snap(root), [], SETTINGS, 1, {}, {}, {}, { memory }).desk;
    let now = remember(looked, (await snap(root)).asks!.asks);
    const d = await look(now);
    assert.deepStrictEqual(d?.open.map((c) => [c.id, c.since]), [['CEO-1', 'back'], ['CEO-3', 'new']]);
    assert.deepStrictEqual([d?.since, d?.dropped.map((x) => [x.id, x.how, x.why])], [{ new: 1, changed: 0, back: 1 }, [['CEO-2', 'withdrawn', 'A.']]]);
    assert.ok(d?.open.every((c) => c.broughtBack === undefined && c.changesPrint === undefined));
    // Only a dropped one left to tell, and its file gone: still a desk.
    for (const n of [1, 2, 3]) {
      fs.rmSync(path.join(root, `board/decisions/asks/CEO-${n}.md`), { force: true });
    }
    now = { 'CEO-2': { rev: 1, print: 'p', closed: true } };
    assert.deepStrictEqual((await look(now))?.dropped, [{ id: 'CEO-2', how: 'gone' }]);
  });

  test('Copy again checks once more after the box', async () => {
    const root = project(2);
    const h = desk(root);
    await commit(h, root, 1, 0);
    await commit(h, root, 2, 0);
    await h.d.submit();
    h.whileOpen = () => ask(root, 2, { rev: '2' });
    await h.d.copyAgain();
    assert.strictEqual(h.clipboard.length, 1);
    assert.match(h.warned.pop() as string, /changed while the box was open/);
  });

  test('the box says of an ask already in the message that it carries the committed answer', async () => {
    const root = project(3);
    const h = desk(root);
    await commit(h, root, 1, 0);
    await h.d.submit(['CEO-1', 'CEO-3']);
    const detail = h.boxes[0].detail;
    assert.ok(detail.includes('CEO-1: your new pick is not committed. The message carries your committed answer, A: One.'), detail);
    assert.ok(detail.includes('1 answer picked but not committed: CEO-3. Not in this message.'));
    assert.ok(!/CEO-1[^\n]*Not in this message/.test(detail));
  });

  test('an ask that turned private shows only its ID and his own answer', async () => {
    const root = project(1);
    const h = desk(root);
    await commit(h, root, 1, 1, 'mine');
    ask(root, 1, { private: 'yes' });
    const m = (await view(root, h.d.entries())).desk?.open[0].mark;
    assert.deepStrictEqual([m?.state, m?.question, m?.choice, m?.words, m?.changes], ['held', "A private question: see the CTO's window", 'B', 'mine', undefined]);
  });

  test('Submit is refused where the project\'s own name is not known', async () => {
    const root = project(2, false);
    const h = desk(root);
    await commit(h, root, 1, 0);
    assert.match((await view(root, h.d.entries())).desk?.noSubmit ?? '', /own name/);
    await h.d.submit();
    assert.deepStrictEqual([h.clipboard, h.boxes.length], [[], 0]);
    assert.match(h.warned[0], /own name/);
  });

  test('messages from a view are checked: nothing odd is stored', async () => {
    const root = project(2);
    ask(root, 2, { state: 'answered', closed: '2026-12-23 09:00' }, { Answer: 'A.' });
    const h = desk(root);
    const p = await print(root, 'CEO-1');
    const bad: object[] = [
      {},
      { id: '__proto__', print: p, choice: 0 },
      { id: 'CEO-1/../x', print: p, choice: 0 },
      { id: 'CEO-1', choice: 0 },
      { id: 'CEO-1', print: p, choice: '0' },
      { id: 'CEO-1', print: p, choice: -1 },
      { id: 'CEO-1', print: p, choice: 7 },
      { id: 'CEO-1', print: p, words: { toString: 1 } },
      { id: 'CEO-1', print: p },
      { id: 'CEO-1', print: p, words: ' \n ' },
      { id: 'CEO-1', print: p, words: 'x'.repeat(20_001) },
      { id: 'CEO-1', print: p + 'x', choice: 0 },
      { id: 'CEO-2', print: p, choice: 0 },
      { id: 'CEO-9', print: p, choice: 0 },
    ];
    for (const m of bad) {
      await h.d.commit(m);
    }
    await h.d.takeBack({});
    await h.d.takeBack('constructor');
    assert.strictEqual(h.warned.length, bad.length);
    assert.ok(h.warned.every((w) => w.startsWith('Nothing was committed: ')));
    assert.ok(!h.warned.join().includes(p), 'no print in what is said');
    assert.strictEqual(h.state.map.get(ANSWERS_KEY), undefined);
    await h.d.commit({ id: 'CEO-1', print: p, words: 'x'.repeat(20_000) });
    assert.strictEqual(h.d.entries()['CEO-1'].words?.length, 20_000);
  });

  test('lines that name an ask fold into it; a board that turns from bullets to files', async () => {
    const root = project(0);
    put(root, 'board/BOARD.md', '# Board\n\n## Decisions waiting\n\n- CEO-1 r1: Which way? Options: (A) left, (B) right. Recommended: A.\n- CEO-2 r1: Which day? Options: (A) today, (B) later.\n- May we buy the thing?\n');
    put(root, 'board/state/cto.md', '# State\n\n## Work in flight\n\n- CEO-1 waits for the CEO.\n- Which vendor waits for the CEO.\n');
    put(root, 'board/briefs/demo-20261220-1.md', '# Brief demo-20261220-1: a thing\n\n**Decisions for the CEO.**\n1. CEO-2: the day.\n2. Whether to name it.\n');
    const before = await view(root);
    assert.strictEqual(before.desk?.from, 'board');
    assert.deepStrictEqual(before.desk?.open.map((c) => [c.id, c.alsoIn?.map((s) => s.file)]), [
      ['CEO-1', ['board/state/cto.md']],
      ['CEO-2', ['board/briefs/demo-20261220-1.md']],
    ]);
    assert.strictEqual(before.needs.length, 3);
    assert.ok(before.needs.every((n) => !/CEO-\d/.test(n.question)));
    assert.deepStrictEqual([before.waitingTotal, before.needsTotal], [1, 3]);

    ask(root, 1);
    put(root, 'board/decisions/asks/CEO-2.md', closedFile(2));
    const s = await snap(root);
    const after = toView(s, [], SETTINGS);
    assert.strictEqual(after.desk?.from, 'files');
    assert.deepStrictEqual(after.desk?.open.map((c) => c.id), ['CEO-1']);
    assert.deepStrictEqual(after.desk?.closed[0].alsoIn?.map((x) => x.file), ['board/BOARD.md', 'board/briefs/demo-20261220-1.md']);
    assert.ok(after.needs.every((n) => !/CEO-\d/.test(n.question)));
    assert.deepStrictEqual([after.waitingTotal, waitingCount(s)], [1, 2]);
  });

  test('a line folds into an ask, open or closed, only where it opens with its ID or "Answered", or has its question word for word', async () => {
    const root = project(0);
    ask(root, 1);
    put(root, 'board/decisions/asks/CEO-1.md', askFile(1).replace('# Question 1?', '# Which cloud vendor should we pay?'));
    put(root, 'board/decisions/asks/CEO-2.md', closedFile(2));
    put(root, 'board/state/cto.md', [
      '# State', '', '## Work in flight', '',
      '- 2026-12-23 10:00 CEO-2 waits for the CEO.',
      '- Answered: what waits for the CEO in CEO-2.',
      '- The CEO decides which cloud vendor we pay, as CEO-1 asks.',
      '- After CEO-2, which colour waits for the CEO.',
      '- After CEO-1, which day waits for the CEO.', '',
    ].join('\n'));
    put(root, 'board/briefs/demo-20261220-1.md', '# Brief demo-20261220-1: a thing\n\n**Decisions for the CEO.**\n1. CEO-2: the day.\n2. After CEO-2, which font?\n3. **Which cloud  vendor should we PAY** (CEO-1)\n');
    const v = await view(root);
    const asked = v.needs.map((n) => n.question).join('\n');
    // A line that only shares words with the ask stays where it is seen.
    assert.strictEqual(v.needs.length, 4, asked);
    for (const word of [/which colour/i, /which day/i, /which font/i, /decides which cloud/i]) {
      assert.match(asked, word);
    }
    assert.strictEqual(v.desk?.closed[0].alsoIn?.length, 3);
    assert.strictEqual(v.desk?.open[0].alsoIn?.length, 1);
  });

  test('what waits: one of each kind, counted the same by the status bar and from the cards', async () => {
    const root = project(4);
    put(root, 'board/BOARD.md', '# Board\n\n## Decisions waiting\n\n- May we?\n');
    put(root, 'board/decisions/asks/CEO-5.md', 'nonsense');
    const h = desk(root);
    await commit(h, root, 1, 0);
    await h.d.submit();
    await commit(h, root, 2, 0);
    await commit(h, root, 3, 0);
    ask(root, 3, { rev: '2' });
    const s = await snap(root);
    const v = toView(s, [], SETTINGS, 1, {}, {}, h.d.entries());
    assert.deepStrictEqual(v.desk?.open.map((c) => c.mark?.state), ['submitted', 'committed', 'held', undefined, undefined]);
    // As the views count: the listed needs, and the cards with no answer of his on its way.
    const fromCards = v.waitingTotal + (v.desk?.open.filter((c) => c.state !== 'unreadable' && (!c.mark || c.mark.state === 'held')).length ?? 0);
    assert.deepStrictEqual([fromCards, waitingCount(s, h.d.entries()), readyCount(s, h.d.entries()), v.desk?.ready], [3, 3, 1, 1]);
    assert.strictEqual(unreadableText(s), '1 ask cannot be read; the CTO must repair its record');
  });

  test('a commit gets a time of its own; a record the panel would not open is no link', async () => {
    const root = project(1);
    ask(root, 1, { record: '../outside.md' });
    const h = desk(root);
    await commit(h, root, 1, 0);
    const first = h.d.entries()['CEO-1'].at;
    await commit(h, root, 1, 0);
    assert.ok(h.d.entries()['CEO-1'].at > first);
    assert.strictEqual((await view(root)).desk?.open[0].record, undefined);
    ask(root, 1, { record: 'board/decisions/2026-12-20-a.md' });
    assert.strictEqual((await view(root)).desk?.open[0].record, 'board/decisions/2026-12-20-a.md');
  });

  test('links to the Board, an unreadable file and folder, and no desk without an ask', async () => {
    const root = project(0);
    assert.strictEqual((await view(root)).desk, undefined);
    put(root, 'board/BOARD.md', '# Board\n\n## Decisions waiting\n\n- May we?\n');
    assert.strictEqual((await view(root)).desk, undefined);
    put(root, 'board/BACKLOG.md', '# Backlog\n\n| # | Level | Item | Size |\n|---|---|---|---|\n| 176 | P1 | A thing | 10k |\n');
    ask(root, 1, { request: '176, 9' });
    put(root, 'board/decisions/asks/CEO-2.md', 'nonsense');
    const d = (await view(root)).desk;
    assert.deepStrictEqual(d?.open[0].links, [{ label: 'Request 176', request: '176', boardKey: 'row:176' }, { label: 'Request 9', request: '9' }]);
    assert.strictEqual(d?.open[1].state, 'unreadable');
    assert.ok((await snap(root)).warnings.some((w) => w === "One ask's record cannot be read; the list says why."));
    fs.rmSync(path.join(root, 'board/decisions/asks'), { recursive: true });
    put(root, 'board/decisions/asks', 'a file, not a folder');
    assert.ok((await snap(root)).warnings.some((w) => /not a folder/.test(w)));
  });
});
