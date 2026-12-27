import * as assert from 'assert';
import { Answer, Check, Seen, answerOf, answersMessage, checkAnswer } from '../../src/data/answers';
import { Ask } from '../../src/data/asks';

const ask = (extra: Partial<Ask> = {}): Ask => ({
  id: 'CEO-3',
  n: 3,
  rev: 2,
  type: 'decision',
  state: 'open',
  question: 'Where do the records live?',
  requests: [],
  print: 'q.o.r.e.m',
  more: [],
  options: [{ letter: 'A', words: 'A board branch', recommended: true }, { letter: 'B', words: 'A repository', recommended: false }],
  src: { file: 'board/BOARD.md', line: 3 },
  ...extra,
});

suite('answers', () => {
  test("the message is the plan's, byte for byte", () => {
    const got = answersMessage('atrio', [
      { id: 'CEO-1', rev: 1, letter: 'A' },
      { id: 'CEO-3', rev: 2, letter: 'B', words: 'His own words, as many lines as he likes.' },
      { id: 'CEO-7', rev: 1, words: 'For an input, or where no option fits.' },
    ], 5);
    assert.strictEqual(got, 'CEO answers (atrio): 3 of 5 open\nCEO-1 r1: A\nCEO-3 r2: B\n> His own words, as many lines as he likes.\nCEO-7 r1: words\n> For an input, or where no option fits.');
  });

  test('his words keep everything but line ends, hidden characters and outer blank lines', () => {
    const words = '\r\n  \r\n  indented\ttab  \r\n\r\n> quoted `code` <b>\u2028last\u202e\u0007\r\n\r\n';
    assert.strictEqual(
      answersMessage('atrio', [{ id: 'CEO-7', rev: 1, words }], 1),
      'CEO answers (atrio): 1 of 1 open\nCEO-7 r1: words\n>   indented\ttab  \n>\n> > quoted `code` <b>\n> last',
    );
    const long = 'x'.repeat(100_000);
    assert.ok(answersMessage('atrio', [{ id: 'CEO-7', rev: 1, words: long }], 1).endsWith(long));
    assert.strictEqual(answersMessage('atrio', [{ id: 'CEO-1', rev: 1, letter: 'A', words: ' \n ' }], 1), 'CEO answers (atrio): 1 of 1 open\nCEO-1 r1: A');
  });

  test('a broken message is never built', () => {
    const ok: Answer = { id: 'CEO-1', rev: 1, letter: 'A' };
    const bad: [string, Answer[], number][] = [
      ['atrio', [], 1],
      ['atrio', [ok, ok], 2],
      ['atrio', [{ ...ok, id: 'CEO-01' }], 1],
      ['atrio', [{ ...ok, id: 'CEO-1\nCEO-2' }], 1],
      ['atrio', [{ ...ok, rev: 0 }], 1],
      ['atrio', [{ ...ok, rev: 1.5 }], 1],
      ['atrio', [{ ...ok, letter: 'a' }], 1],
      ['atrio', [{ ...ok, letter: 'AB' }], 1],
      ['atrio', [{ id: 'CEO-1', rev: 1 }], 1],
      ['atrio', [{ id: 'CEO-1', rev: 1, words: '  \n\u200f' }], 1],
      ['a b', [ok], 1],
      ['atrio): 1', [ok], 1],
      ['', [ok], 1],
      ['atrio', [ok], 0],
    ];
    for (const [prefix, answers, open] of bad) {
      assert.throws(() => answersMessage(prefix, answers, open), JSON.stringify([prefix, answers, open]));
    }
  });

  const seen: Seen = { rev: 2, print: 'q.o.r.e.m', question: 'Where do the records live?', option: 'A repository' };

  test('a committed answer goes out only for what he saw, and says what changed', () => {
    const answer: Answer = { id: 'CEO-3', rev: 2, letter: 'B' };
    const check = (asks: Ask[], a = answer, s = seen): Check => checkAnswer(a, s, asks);
    const changed = (what: Check['what']): Check => ({ verdict: 'changed', what });
    assert.deepStrictEqual(check([ask()]), { verdict: 'holds' });
    assert.deepStrictEqual(check([]), { verdict: 'gone' });
    assert.deepStrictEqual(check([ask({ id: 'CEO-2', n: 2 })]), { verdict: 'gone' });
    // An old closed ask drops off the end of the list.
    assert.deepStrictEqual(check([ask({ id: 'CEO-31', n: 31 })]), { verdict: 'gone' }, 'a higher number says nothing of a missing one');
    assert.deepStrictEqual(check([ask({ state: 'answered' })]), { verdict: 'closed' });
    assert.deepStrictEqual(check([ask({ state: 'withdrawn', rev: 3 })]), { verdict: 'closed' });
    assert.deepStrictEqual(check([ask({ state: 'unreadable' })]), { verdict: 'unreadable' });
    assert.deepStrictEqual(check([ask(), ask()]), { verdict: 'unreadable' });
    assert.deepStrictEqual(check([ask({ rev: 3 })]), changed('revision'));
    // The answer's revision alone, with what he saw already at the ask's.
    assert.deepStrictEqual(check([ask({ rev: 3 })], answer, { ...seen, rev: 3 }), changed('revision'));
    assert.deepStrictEqual(check([ask()], answer, { ...seen, rev: 1 }), changed('revision'));
    assert.deepStrictEqual(check([ask({ print: 'x.o.r.e.m' })]), changed('question'));
    assert.deepStrictEqual(check([ask({ question: 'Where do they live?' })]), changed('question'));
    assert.deepStrictEqual(check([ask({ print: 'q.x.r.e.m' })]), changed('options'));
    assert.deepStrictEqual(check([ask({ print: 'q.o.x.e.m' })]), changed('recommendation'));
    assert.deepStrictEqual(check([ask({ print: 'q.o.r.x.m' })]), changed('exact words'));
    assert.deepStrictEqual(check([ask({ print: 'q.o.r.e.x' })]), changed('other words'));
    assert.deepStrictEqual(check([ask({ options: [{ letter: 'B', words: 'Another', recommended: false }] })]), changed('options'));
    assert.deepStrictEqual(check([ask({ options: [] })]), { verdict: 'no such option' });
  });

  test('a choice without a letter is looked for by its words', () => {
    const asks = [ask({ options: [{ words: 'Yes', recommended: true }, { words: 'No', recommended: false }] })];
    const answer = { id: 'CEO-3', rev: 2, words: 'Yes' };
    assert.strictEqual(checkAnswer(answer, { ...seen, option: 'Yes' }, asks).verdict, 'holds');
    assert.deepStrictEqual(checkAnswer(answer, { ...seen, option: 'Later' }, asks), { verdict: 'changed', what: 'options' });
    assert.strictEqual(checkAnswer(answer, { ...seen, option: undefined }, asks).verdict, 'holds');
  });

  test('one function builds the answer from what he did', () => {
    assert.deepStrictEqual(answerOf(ask(), { choice: 1 }), { id: 'CEO-3', rev: 2, letter: 'B' });
    assert.deepStrictEqual(answerOf(ask(), { choice: 0, words: 'But later.' }), { id: 'CEO-3', rev: 2, letter: 'A', words: 'But later.' });
    const yesNo = ask({ options: [{ words: 'Yes', recommended: true }, { words: 'No', recommended: false }] });
    assert.deepStrictEqual(answerOf(yesNo, { choice: 1, words: '\r\nNot yet.' }), { id: 'CEO-3', rev: 2, words: 'No\n\r\nNot yet.' });
    assert.strictEqual(answersMessage('atrio', [answerOf(yesNo, { choice: 1, words: 'Not yet.' })], 1), 'CEO answers (atrio): 1 of 1 open\nCEO-3 r2: words\n> No\n> Not yet.');
    assert.deepStrictEqual(answerOf(ask(), { words: 'Neither.' }), { id: 'CEO-3', rev: 2, words: 'Neither.' });
    for (const [a, did] of [[ask(), {}], [ask(), { words: ' \n' }], [ask(), { choice: 2 }], [ask({ state: 'unreadable' }), { choice: 0 }]] as const) {
      assert.throws(() => answerOf(a, did));
    }
  });
});
