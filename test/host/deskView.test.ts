// The CEO's asks as the two views draw them, in jsdom, from made-up data (test/fixtures/desk.json, a whole ViewData
// with a desk): the cards, Commit, Submit, what is kept while it is typed, the closed ones and the sidebar.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { FIXTURES } from '../helpers';

const EXT = path.resolve(__dirname, '..', '..', '..');
const media = (f: string) => fs.readFileSync(path.join(EXT, 'media', f), 'utf8');
const DESK = fs.readFileSync(path.join(FIXTURES, 'desk.json'), 'utf8');
/** A fresh copy of the made-up data each time. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const data = (): any => JSON.parse(DESK);

function page(script: 'main.js' | 'sidebar.js', state?: unknown) {
  const posted: Record<string, unknown>[] = [];
  const errors: string[] = [];
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window as unknown as Record<string, unknown> & { eval(s: string): unknown; addEventListener: Window['addEventListener'] };
  let saved = state;
  /** Every write of the view's state, so that what stood there only for a moment is seen too. */
  const writes: string[] = [];
  w.acquireVsCodeApi = () => ({ postMessage: (m: unknown) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => saved, setState: (s: unknown) => (saved = JSON.parse(writes[writes.push(JSON.stringify(s)) - 1])) });
  w.addEventListener('error', (e: ErrorEvent) => errors.push(String(e.error?.stack ?? e.message)));
  w.eval(media('common.js') + '\n;\n' + media(script));
  const doc = dom.window.document;
  const $ = <T extends Element = HTMLElement>(sel: string) => doc.querySelector(sel) as unknown as T;
  const all = (sel: string) => [...doc.querySelectorAll<HTMLElement>(sel)];
  const card = (id: string) => $('[data-ask="' + id + '"]');
  const button = (label: string, within: ParentNode = doc) => {
    const b = [...within.querySelectorAll('button')].find((x) => x.textContent === label);
    assert.ok(b, 'a button ' + label);
    return b as HTMLButtonElement;
  };
  const send = (d: unknown) => {
    dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: JSON.parse(JSON.stringify({ type: 'data', data: d, tab: script === 'main.js' && first ? 'ceo' : undefined })) }));
    first = false;
    assert.deepStrictEqual(errors, []);
  };
  let first = true;
  const type = (ta: HTMLTextAreaElement, text: string) => {
    ta.value = text;
    ta.dispatchEvent(new dom.window.Event('input'));
  };
  return { doc, posted, writes, send, $, all, card, button, type, box: (id: string) => $<HTMLTextAreaElement>('[data-ask="' + id + '"] textarea'), state: () => saved, text: () => doc.getElementById('app')?.textContent ?? '' };
}

function open(script: 'main.js' | 'sidebar.js' = 'main.js', d = data()) {
  const p = page(script);
  p.send(d);
  p.posted.length = 0;
  return p;
}

const markOf = (d: ReturnType<typeof data>, id: string, m: object) => {
  d.desk.open.find((a: { id: string }) => a.id === id).mark = Object.assign({ id, rev: 1, question: '', at: 1, state: 'committed' }, m);
  return d;
};

/** Made-up data with marks, their counts and two dropped asks, one of them private. */
function moved() {
  const d = data();
  const mark = (id: string, since: string) => (d.desk.open.find((a: { id: string }) => a.id === id).since = since);
  mark('CEO-3', 'changed');
  mark('CEO-4', 'new');
  mark('CEO-6', 'changed');
  mark('CEO-9', 'back');
  d.desk.since = { new: 1, changed: 2, back: 1 };
  d.desk.dropped = [
    { id: 'CEO-12', question: 'Should the kettle be replaced?', how: 'withdrawn', closed: '2026-12-26', why: 'The old one was repaired.' },
    // The host sends no words of a private one; the view must not show them if it ever did.
    { id: 'CEO-13', private: true, question: 'Hidden words', how: 'overtaken', closed: '2026-12-25', why: 'Hidden reason' },
  ];
  return d;
}

const seen = (d: ReturnType<typeof data>, id: string) => {
  const a = d.desk.open.find((x: { id: string }) => x.id === id);
  return { type: 'sawAsk', id, rev: a.rev, print: a.print };
};

suite('the desk: the CEO\'s asks in the views', () => {
  test('the CEO page opens with one sentence, Submit, and the asks: to answer first, then committed, then submitted', () => {
    const p = open();
    assert.strictEqual(p.$('.lead').textContent, '7 asks need your answer, 2 of them hold up work. 1 ask cannot be read; the CTO must repair its record. 1 answer is ready to submit.');
    assert.ok(p.all('.tab').some((t) => t.textContent === 'CEO page (7)'), 'six asks still to answer and one question with no ID');
    assert.strictEqual(p.$('.page.ceo h1').nextElementSibling, p.$('.lead'));
    assert.strictEqual(p.$('.lead').nextElementSibling, p.$('.desk-cols'));
    assert.deepStrictEqual(p.all('[data-ask]').map((c) => c.dataset.ask), ['CEO-3', 'CEO-7', 'CEO-2', 'CEO-4', 'CEO-5', 'CEO-9', 'CEO-10', 'CEO-6', 'CEO-8']);
    assert.strictEqual(p.all('.deskbar .btn.primary').length, 1);
    assert.strictEqual(p.all('.desk-card .primary').length, 0);
    p.button('Submit committed answers (1)').click();
    p.button('Copy submitted answers again (1)').click();
    assert.deepStrictEqual(p.posted, [{ type: 'submitAnswers' }, { type: 'copyAnswersAgain' }]);
    assert.ok(p.text().includes('1 submitted, not recorded yet'));
    assert.doesNotMatch(p.text(), /\b(he|desk|print|mark|held)\b/i, 'plain words only, and said to him as you');
  });

  test('a card: its head, the question, why, the options, the reason, the records, and each kind', () => {
    const p = open();
    const c = p.card('CEO-3');
    assert.strictEqual(c.querySelector('.ask-head')?.textContent, 'CEO-3r2DecisionHolds up work');
    assert.strictEqual(c.querySelector('h3')?.textContent, 'Where should the help pages live?');
    for (const want of ['The new pages are written', 'Why it is recommended: they can then be corrected']) {
      assert.ok(c.textContent?.includes(want), want);
    }
    assert.strictEqual(c.querySelector('.ask-rest')?.textContent, 'Request 176 \u00b7 record \u00b7 decision \u00b7 Also in demo-20261221-2.md:14');
    assert.deepStrictEqual([...c.querySelectorAll('.waits')].map((x) => x.textContent), ['Waits: Publishing the help pages.', 'Goes on: The work on the next release.']);
    assert.strictEqual(c.querySelector('label')?.textContent, 'In your own words, if you like');
    assert.deepStrictEqual([...c.querySelectorAll('.choice')].map((b) => b.textContent), ['A: inside the product\'s repository', 'B: a repository of their own Recommended', 'C: leave them on the old site for now']);
    assert.strictEqual(p.card('CEO-2').querySelector('.ask-head')?.textContent, 'CEO-2Your input');
    assert.strictEqual(p.card('CEO-2').querySelector('label')?.textContent, 'In your own words');
    assert.strictEqual(p.box('CEO-2').rows, 2);
    assert.strictEqual(p.box('CEO-3').rows, 2, 'open at rest');
    assert.strictEqual(p.card('CEO-2').querySelectorAll('.choice').length, 0);
    assert.strictEqual(p.card('CEO-7').querySelector('.tag')?.textContent, 'Only you can do');
    assert.strictEqual(p.card('CEO-7').querySelector('.choice')?.textContent, 'Done');
    assert.ok(!/recommended/i.test(p.card('CEO-7').textContent ?? ''));
    assert.ok(p.card('CEO-7').textContent?.includes('Only the account holder can.'));
    assert.deepStrictEqual([...p.card('CEO-4').querySelectorAll('.choice')].map((b) => b.textContent), ['A', 'B']);
    assert.strictEqual(p.card('CEO-5').querySelector('pre')?.textContent, data().desk.open[4].forExactly, 'shown exactly, no path shortened');
    p.button('Request 176', c).click();
    p.button('record', c).click();
    p.button('decision', c).click();
    assert.deepStrictEqual(p.posted, [{ type: 'openTab', tab: 'request:176' }, { type: 'open', src: { file: 'board/decisions/asks/CEO-3.md', line: 1 } }, { type: 'open', src: { file: 'board/decisions/2026-12-21-help-pages.md' } }]);
  });

  test('options select one at a time, a second press clears; Commit sends the choice and words with the card\'s print', () => {
    const p = open();
    const choice = (i: number) => p.card('CEO-3').querySelectorAll<HTMLButtonElement>('.choice')[i];
    const commit = () => p.button('Commit', p.card('CEO-3'));
    const pressed = () => [...p.card('CEO-3').querySelectorAll('.choice')].map((b) => b.getAttribute('aria-checked'));
    assert.ok(commit().disabled);
    choice(0).click();
    choice(1).click();
    assert.deepStrictEqual(pressed(), ['false', 'true', 'false']);
    assert.ok(!commit().disabled);
    choice(1).click();
    assert.deepStrictEqual(pressed(), ['false', 'false', 'false']);
    assert.ok(commit().disabled);
    p.type(p.box('CEO-3'), '   ');
    assert.ok(commit().disabled, 'blank words are none');
    choice(1).click();
    p.type(p.box('CEO-3'), 'Name it help.');
    assert.deepStrictEqual(p.posted, [], 'nothing is sent by choosing or typing');
    commit().click();
    const print = data().desk.open[0].print;
    assert.deepStrictEqual(p.posted, [{ type: 'commitAnswer', id: 'CEO-3', print, choice: 1, words: 'Name it help.' }]);
    // Refused, or not yet shown: the draft is still there.
    p.send(data());
    assert.strictEqual(p.box('CEO-3').value, 'Name it help.');
    assert.deepStrictEqual(pressed(), ['false', 'true', 'false']);
    p.send(markOf(data(), 'CEO-3', { choice: 'B: a repository of their own', words: 'Name it help.' }));
    assert.strictEqual(p.card('CEO-3').querySelector('.done-line')?.textContent, '\u2713CEO-3 \u00b7 Committed: B: a repository of their own \u00b7 \u201cName it help.\u201d');
    assert.strictEqual(p.box('CEO-3'), null);
    assert.deepStrictEqual((p.state() as { drafts: object }).drafts, {});
    assert.strictEqual(p.$('[aria-live]').textContent, 'CEO-3: Committed. CEO-7 is next.');
    assert.strictEqual(p.doc.activeElement, p.card('CEO-7'));
    assert.deepStrictEqual(p.all('[data-ask]').map((c) => c.dataset.ask).slice(-3), ['CEO-3', 'CEO-6', 'CEO-8'], 'it moved to the committed');
  });

  test('a committed and a submitted answer are a line, with Change and Take back; the committed one holds until committed again', () => {
    const p = open();
    assert.strictEqual(p.card('CEO-6').querySelector('.done-line')?.textContent, '\u2713CEO-6 \u00b7 Committed: B: Thursday \u00b7 \u201cNot before 10:00, please.\u201d');
    assert.strictEqual(p.card('CEO-8').querySelector('.done-line')?.textContent, '\u2713CEO-8 \u00b7 Submitted at 10:42, not recorded yet \u00b7 A: yes');
    p.button('Change', p.card('CEO-6')).click();
    assert.strictEqual(p.box('CEO-6').value, 'Not before 10:00, please.');
    assert.strictEqual(p.doc.activeElement, p.box('CEO-6'));
    assert.deepStrictEqual([...p.card('CEO-6').querySelectorAll('.choice')].map((b) => b.getAttribute('aria-checked')), ['false', 'true']);
    assert.ok(p.text().includes('Your committed answer stands until you commit again.'));
    assert.deepStrictEqual(p.posted, []);
    p.button('Keep it as it was', p.card('CEO-6')).click();
    assert.ok(p.card('CEO-6').querySelector('.done-line'));
    p.button('Take back', p.card('CEO-8')).click();
    assert.deepStrictEqual(p.posted, [{ type: 'takeBack', id: 'CEO-8' }]);
    const after = data();
    delete after.desk.open[6].mark;
    p.send(after);
    assert.strictEqual(p.all('[data-ask]')[5].dataset.ask, 'CEO-8', 'back among those to answer, in the list\'s order');
    assert.ok(p.card('CEO-8').querySelector('.choice'), 'open again');
  });

  test('taking a committed answer back puts the words back in the box', () => {
    const p = open();
    p.button('Take back', p.card('CEO-6')).click();
    const after = data();
    delete after.desk.open[5].mark;
    p.send(after);
    assert.strictEqual(p.box('CEO-6').value, 'Not before 10:00, please.');
  });

  test('an answer whose question changed is open, says why, keeps the words, and is committed again on the new text', () => {
    const p = open();
    const c = p.card('CEO-9');
    assert.ok(c.classList.contains('again'));
    for (const want of ['The options changed since you answered (r1 to r2).', 'What changed: The service raised its price', 'What you had answered: A: up to 20 dollars \u00b7 \u201cNo more than that.\u201d']) {
      assert.ok(c.textContent?.includes(want), want);
    }
    assert.strictEqual(p.box('CEO-9').value, 'No more than that.');
    assert.strictEqual(c.querySelectorAll('[aria-checked="true"]').length, 0, 'the choice is made again on the new text');
    p.button('Commit again', c).click();
    assert.deepStrictEqual(p.posted, [{ type: 'commitAnswer', id: 'CEO-9', print: data().desk.open[7].print, words: 'No more than that.' }]);
  });

  test('the ask changes while you type: the words stay, the card says so, the old choice is not carried over', () => {
    const p = open();
    p.card('CEO-3').querySelectorAll<HTMLButtonElement>('.choice')[0].click();
    p.type(p.box('CEO-3'), 'Half a sentence');
    p.box('CEO-3').focus();
    p.box('CEO-3').setSelectionRange(4, 4);
    const d = data();
    d.desk.open[0].print = 'new';
    d.desk.open[0].options.reverse();
    p.send(d);
    assert.strictEqual(p.box('CEO-3').value, 'Half a sentence');
    assert.strictEqual(p.doc.activeElement, p.box('CEO-3'));
    assert.strictEqual(p.box('CEO-3').selectionStart, 4);
    assert.ok(p.card('CEO-3').textContent?.includes('The question changed while you were answering.'));
    assert.ok(p.card('CEO-3').textContent?.includes('When you began, it read: Where should the help pages live?'));
    assert.strictEqual(p.card('CEO-3').querySelectorAll('[aria-checked="true"]').length, 0);
    assert.strictEqual(p.card('CEO-3').querySelector('.commit')?.textContent, 'I have read the change: keep my words');
    // A pick on the new text before that does not move the words to it.
    p.card('CEO-3').querySelectorAll<HTMLButtonElement>('.choice')[0].click();
    assert.strictEqual(p.card('CEO-3').querySelector('.commit')?.textContent, 'I have read the change: keep my words');
    p.button('I have read the change: keep my words', p.card('CEO-3')).focus();
    p.button('I have read the change: keep my words', p.card('CEO-3')).click();
    assert.deepStrictEqual(p.posted, [], 'it only rebinds');
    assert.strictEqual(p.doc.activeElement, p.card('CEO-3'), 'not on a button that Enter would press');
    p.button('Commit', p.card('CEO-3')).click();
    assert.deepStrictEqual(p.posted, [{ type: 'commitAnswer', id: 'CEO-3', print: 'new', choice: 0, words: 'Half a sentence' }]);
  });

  test('nothing typed is lost by a tab change, a reload or the ask closing, and none shows on another project', () => {
    const p = open();
    p.type(p.box('CEO-2'), 'Welcome.');
    p.all('.tab').find((t) => t.textContent === 'Board')?.click();
    p.all('.tab').find((t) => t.textContent?.startsWith('CEO page'))?.click();
    assert.strictEqual(p.box('CEO-2').value, 'Welcome.');
    const again = page('main.js', p.state());
    again.send(data());
    assert.strictEqual(again.box('CEO-2').value, 'Welcome.');
    const other = data();
    other.project.folder = 'other';
    again.send(other);
    assert.strictEqual(again.box('CEO-2').value, '', 'another project\'s CEO-2');
    const gone = data();
    gone.desk.open.splice(2, 1);
    again.send(gone);
    const stray = again.$('[data-stray="CEO-2"]');
    assert.ok(stray.textContent?.includes('Welcome.'));
    again.button('Discard these words', stray).click();
    assert.strictEqual(again.$('[data-stray="CEO-2"]'), null);
  });

  test('Submit is refused with its reason', () => {
    const none = data();
    none.desk.ready = none.desk.submitted = 0;
    let p = open('main.js', none);
    assert.ok(p.button('Submit committed answers').disabled);
    assert.strictEqual(p.$('#desk-why').textContent, 'Commit an answer first.');
    assert.ok(!p.text().includes('Copy submitted answers again'));
    const unnamed = data();
    unnamed.desk.noSubmit = 'The project\'s name is not known, so nothing can be submitted.';
    p = open('main.js', unnamed);
    assert.ok(p.button('Submit committed answers (1)').disabled);
    assert.strictEqual(p.$('#desk-why').textContent, unnamed.desk.noSubmit);
  });

  test('strays, the unreadable ask, the closed asks and the questions with no ID', () => {
    const p = open();
    const stray = p.$('[data-stray="CEO-11"]');
    for (const want of ['Closed on 22 Dec: withdrawn', 'Yes, for French first.', 'Should we hire a translator?']) {
      assert.ok(stray.textContent?.includes(want), want);
    }
    p.button('Take back', stray).click();
    assert.deepStrictEqual(p.posted, [{ type: 'takeBack', id: 'CEO-11' }]);
    const bad = p.card('CEO-10');
    assert.ok(bad.textContent?.includes('Its record cannot be read') && bad.textContent.includes('It recommends C'));
    assert.ok(!bad.querySelector('textarea, .commit'));
    assert.ok(p.button('record', bad));
    const fold = p.$('details[data-fold="closed"]');
    assert.strictEqual(fold.querySelector('summary')?.textContent, 'Closed asks (12)');
    assert.ok(!fold.hasAttribute('open'));
    for (const want of ['CEO-11', 'Withdrawn on 22 Dec 2026', 'No longer needed', 'Answered on 19 Dec 2026', 'The newest 2 of 12']) {
      assert.ok(fold.textContent?.includes(want), want);
    }
    const headings = p.all('.page.ceo h2').map((h) => h.textContent);
    assert.deepStrictEqual(headings, ['Also asked, with no ID']);
    assert.ok(p.$('[data-need="board:12"]').compareDocumentPosition(fold) & 2, 'after the asks');
  });

  test('a record\'s words are text, never markup', () => {
    const d = data();
    const bad = '<img src=x onerror="window.__owned=1">';
    Object.assign(d.desk.open[0], { question: bad, why: bad, waits: bad, forExactly: bad });
    d.desk.open[0].options[0].words = bad;
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const p = open(script, d);
      if (script === 'sidebar.js') {
        p.$('.ask-line').click();
      }
      assert.ok(p.text().includes(bad));
      assert.strictEqual(p.all('img').length, 0);
    }
  });

  test('the sidebar: the counts, a line per ask, one open at a time with the same card, ticks, the rest in words, Submit', () => {
    const d = data();
    d.desk.open[0].blocks = true;
    const p = open('sidebar.js', d);
    assert.strictEqual(p.$('.headline').textContent, '7 to answer \u00b7 2 hold up work \u00b7 1 cannot be read \u00b7 1 to submit');
    const lines = () => p.all('.ask-line');
    assert.strictEqual(lines().length, 4);
    assert.strictEqual(lines()[0].textContent, '\u25b8CEO-3Where should the help pages live?holds up work');
    assert.ok(p.text().includes('and 5 more on the CEO page: 1 committed answer, 1 answer to look at again'));
    assert.ok(p.button('Submit committed answers (1)'));
    lines()[0].click();
    assert.strictEqual(p.all('.desk-card').length, 1);
    assert.strictEqual(lines()[0].textContent, '\u25beCEO-3r2Decisionholds up work', 'the line is the head');
    assert.strictEqual(p.card('CEO-3').querySelector('.ask-head'), null);
    assert.strictEqual(p.card('CEO-3').querySelector('h3')?.textContent, 'Where should the help pages live?');
    p.button('Add your own words', p.card('CEO-3')).click();
    p.type(p.box('CEO-3'), 'Soon.');
    lines()[1].click();
    assert.strictEqual(p.all('.desk-card').length, 1);
    assert.ok(p.card('CEO-7'));
    lines()[0].click();
    assert.strictEqual(p.box('CEO-3').value, 'Soon.');
    // An open ask that the order moves past the first four stays, with what is typed in it.
    const moved = data();
    moved.desk.open.push(moved.desk.open.shift());
    p.send(moved);
    assert.strictEqual(p.box('CEO-3').value, 'Soon.');
    const ticked = open('sidebar.js', Object.assign(data(), { desk: Object.assign(data().desk, { open: data().desk.open.slice(5, 7) }) }));
    assert.deepStrictEqual(ticked.all('.ask-line').map((l) => [!!l.querySelector('.tick'), /committed|submitted/.exec(l.textContent ?? '')?.[0]]), [[true, 'committed'], [true, 'submitted']]);
  });

  test('in the sidebar a commit folds the card and the focus goes to the next ask that needs you', () => {
    const p = open('sidebar.js');
    p.$('.ask-line').click();
    p.card('CEO-3').querySelectorAll<HTMLButtonElement>('.choice')[1].click();
    p.button('Commit', p.card('CEO-3')).click();
    p.send(markOf(data(), 'CEO-3', { choice: 'B: a repository of their own' }));
    assert.strictEqual(p.all('.desk-card').length, 0);
    assert.strictEqual((p.doc.activeElement as HTMLElement).dataset.key, 'desk:CEO-7:line');
  });

  test('with nothing left to answer it says so, and what is ready', () => {
    const d = data();
    d.needs = [];
    d.needsTotal = d.waitingTotal = 0;
    d.desk.open = d.desk.open.slice(5, 7);
    d.desk.strays = [];
    d.desk.ready = 3;
    const p = open('main.js', d);
    assert.strictEqual(p.$('.lead').textContent, 'Nothing needs your answer. 3 answers are ready to submit.');
    assert.ok(p.all('.tab').some((t) => t.textContent === 'CEO page'), 'no number on the tab');
    assert.strictEqual(open('sidebar.js', d).$('.headline').textContent, '3 to submit');
  });

  test('words go out with the print they were typed under, and the focus leaves Commit', () => {
    const p = open();
    p.type(p.box('CEO-2'), 'For the old text.');
    const d = data();
    const before = d.desk.open[2].print;
    d.desk.open[2].print = 'other';
    d.desk.open[2].question = 'Something else?';
    p.send(d);
    assert.ok(![...p.card('CEO-2').querySelectorAll('button')].some((b) => b.textContent === 'Commit'));
    assert.ok(p.card('CEO-2').textContent?.includes('When you began, it read: ' + data().desk.open[2].question));
    const q = open();
    q.type(q.box('CEO-2'), 'Words.');
    q.button('Commit', q.card('CEO-2')).focus();
    q.button('Commit', q.card('CEO-2')).click();
    assert.strictEqual(q.doc.activeElement, q.card('CEO-2'));
    assert.strictEqual((q.posted[0] as { print: string }).print, before);
  });

  test('a draft goes only when what is committed is its own; typing on keeps it; focus is not taken', () => {
    const p = open();
    p.type(p.box('CEO-2'), 'One.');
    p.button('Commit', p.card('CEO-2')).click();
    p.send(markOf(data(), 'CEO-2', { words: 'Something else.', at: 5 }));
    assert.strictEqual(Object.keys((p.state() as { drafts: object }).drafts).length, 1, 'another answer is not his draft');
    const q = open();
    q.type(q.box('CEO-2'), 'One.');
    q.button('Commit', q.card('CEO-2')).click();
    q.type(q.box('CEO-2'), 'One. And two.');
    q.send(markOf(data(), 'CEO-2', { words: 'One.', at: 5 }));
    assert.strictEqual(q.box('CEO-2').value, 'One. And two.');
    q.send(data());
    assert.strictEqual(q.box('CEO-2').value, 'One. And two.');
    const r = open();
    r.type(r.box('CEO-2'), 'One.');
    r.button('Commit', r.card('CEO-2')).click();
    const elsewhere = r.all('.tab')[0] as HTMLButtonElement;
    elsewhere.focus();
    r.send(markOf(data(), 'CEO-2', { words: 'One.', at: 5 }));
    assert.strictEqual(r.doc.activeElement?.getAttribute('data-ask'), null, 'the focus is not taken to the next ask');
  });

  test('the live region stands before anything is said', () => {
    const p = page('main.js');
    assert.strictEqual(p.$('[role="status"][aria-live]').textContent, '');
  });

  test('what is picked and not committed is said at the bar and goes with Submit', () => {
    const p = open();
    assert.strictEqual(p.$('.uncommitted').textContent, '');
    p.type(p.box('CEO-2'), 'Soon.');
    assert.strictEqual(p.$('.uncommitted').textContent, '1 answer picked but not committed: CEO-2');
    p.card('CEO-4').querySelectorAll<HTMLButtonElement>('.choice')[0].click();
    assert.strictEqual(p.$('.uncommitted').textContent, '2 answers picked but not committed: CEO-2, CEO-4');
    p.button('Submit committed answers (1)').click();
    assert.deepStrictEqual(p.posted, [{ type: 'submitAnswers', uncommitted: ['CEO-2', 'CEO-4'] }]);
  });

  test('the question is on the committed and submitted card, whole when opened, in both views', () => {
    const p = open();
    for (const id of ['CEO-6', 'CEO-8']) {
      const q = () => p.card(id).querySelector<HTMLButtonElement>('.q-line');
      assert.strictEqual(q()?.textContent, data().desk.open.find((a: { id: string }) => a.id === id).question);
      q()?.click();
      assert.ok(q()?.classList.contains('whole'));
      assert.strictEqual(q()?.getAttribute('aria-expanded'), 'true');
    }
    const d = data();
    d.desk.open = d.desk.open.slice(5, 7);
    const s = open('sidebar.js', d);
    s.$('.ask-line').click();
    assert.strictEqual(s.card('CEO-6').querySelector('.q-line')?.textContent, d.desk.open[0].question);
  });

  test('a draft stays in the view that holds it: the sidebar shows its own strays and unread asks', () => {
    const p = open('sidebar.js');
    p.$('.ask-line').click();
    p.button('Add your own words', p.card('CEO-3')).click();
    p.type(p.box('CEO-3'), 'Mine.');
    const gone = data();
    gone.desk.open.shift();
    p.send(gone);
    const stray = p.$('[data-draft="CEO-3"]');
    assert.ok(stray.textContent?.includes('Mine.'));
    assert.ok(!p.text().includes('no longer open: see the CEO page') || p.text().includes('1 answer to a question'), 'only the host\'s strays are on the CEO page');
    p.button('Discard these words', stray).click();
    assert.strictEqual(p.$('[data-draft]'), null);
    // A draft of an ask beyond the first four keeps that ask in sight.
    const q = open('sidebar.js');
    q.all('.ask-line')[3].click();
    const id = q.$('.desk-card').dataset.ask as string;
    q.card(id).querySelector<HTMLButtonElement>('.choice')?.click();
    const moved = data();
    moved.desk.open.push(...moved.desk.open.splice(moved.desk.open.findIndex((a: { id: string }) => a.id === id), 1));
    q.all('.ask-line')[3].click();
    q.send(moved);
    assert.ok(q.all('[data-key="desk:' + id + ':line"]').length, 'still listed');
  });

  test('the blocking count is of those that still need you, in the rest of the sidebar too', () => {
    const d = markOf(data(), 'CEO-6', { state: 'committed' });
    d.desk.open.find((a: { id: string }) => a.id === 'CEO-6').blocks = true;
    const p = open('sidebar.js', d);
    assert.ok(p.$('.headline').textContent?.includes('2 hold up work'));
    assert.ok(!/and \d+ more on the CEO page: \d+ holds? up work/.test(p.text()), p.text());
  });

  test('the parts with other names, and the note of a small fault, on an open card', () => {
    const d = data();
    Object.assign(d.desk.open[0], { more: [{ name: 'Costs', text: 'line one\n  C:/a/path kept' }], problem: 'It has an extra line.' });
    const c = open('main.js', d).card('CEO-3');
    assert.strictEqual(c.querySelector('pre.exact')?.textContent, 'line one\n  C:/a/path kept');
    assert.ok(c.textContent?.includes('Costs'));
    assert.ok(c.textContent?.includes('The record has a small fault: It has an extra line.'));
    assert.ok((c.querySelector('pre.exact')?.compareDocumentPosition(c.querySelector('.choices') as Node) ?? 0) & 4, 'before the options');
    assert.ok(c.querySelector('.choice'), 'still answerable');
  });

  test('the options are one radio group: whole rows with what each means, side by side where short; arrows move', () => {
    const d = data();
    d.desk.open[0].options[0].words = 'Inside the product. One place to look after, but a correction waits';
    const p = open('main.js', d);
    const group = p.card('CEO-3').querySelector('[role="radiogroup"]') as HTMLElement;
    assert.ok(group.classList.contains('rows'));
    const radios = [...group.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
    assert.strictEqual(radios[0].querySelector('b')?.textContent, 'A: Inside the product.', 'no full stop is lost');
    assert.strictEqual(radios[0].querySelector('.means')?.textContent, 'One place to look after, but a correction waits');
    assert.deepStrictEqual(radios.map((r) => r.tabIndex), [0, -1, -1]);
    radios[0].focus();
    radios[0].dispatchEvent(new (p.doc.defaultView as unknown as { KeyboardEvent: typeof KeyboardEvent }).KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    assert.strictEqual(p.doc.activeElement, radios[1]);
    assert.strictEqual(radios[1].getAttribute('aria-checked'), 'false', 'arrows only move');
    assert.ok(!(p.card('CEO-6').querySelector('.options')) && !p.card('CEO-7').querySelector('.options.rows'), 'short ones stay side by side');
  });

  test('Clear this answer is there only for what is picked or written and not committed', () => {
    const p = open();
    const clear = () => p.card('CEO-3').querySelector('[data-key="desk:CEO-3:clear"]') as HTMLButtonElement;
    assert.ok(clear().hidden);
    p.type(p.box('CEO-3'), 'x');
    assert.ok(!clear().hidden);
    p.card('CEO-3').querySelectorAll<HTMLButtonElement>('.choice')[1].click();
    clear().click();
    assert.strictEqual(p.box('CEO-3').value, '');
    assert.strictEqual(p.card('CEO-3').querySelectorAll('[aria-checked="true"]').length, 0);
    assert.ok(clear().hidden);
  });

  test('the sidebar keeps the words behind its button, and draws the options the same way', () => {
    const p = open('sidebar.js');
    p.$('.ask-line').click();
    assert.strictEqual(p.box('CEO-3'), null);
    assert.ok(p.card('CEO-3').querySelector('[role="radiogroup"]'));
    p.button('Add your own words', p.card('CEO-3')).click();
    assert.strictEqual(p.doc.activeElement, p.box('CEO-3'));
  });

  test('a long part is folded under its name with its first line; a short one shows', () => {
    const d = data();
    d.desk.open[0].more = [{ name: 'Figures', text: 'First line.\nTwo.\nThree.\nFour.' }, { name: 'Note', text: 'Short.' }];
    const p = open('main.js', d);
    assert.ok(p.card('CEO-3').textContent?.includes('First line.') && !p.card('CEO-3').textContent?.includes('Four.'));
    assert.ok(p.card('CEO-3').textContent?.includes('Short.'));
    p.button('\u25b8 Figures', p.card('CEO-3')).click();
    assert.ok(p.card('CEO-3').textContent?.includes('Four.'));
  });

  test('the panel: the count, every open ask with its mark, a press goes to the card; the message as the host built it', () => {
    const d = data();
    d.desk.message = 'CEO answers (demo): 1 of 9 open\nCEO-6 r1: B';
    const p = open('main.js', d);
    assert.strictEqual(p.$('.panel-count').textContent, '1 of 7 committed');
    assert.deepStrictEqual(p.all('.panel-ask').map((b) => b.querySelector('b')?.textContent), d.desk.open.map((a: { id: string }) => a.id));
    assert.deepStrictEqual(['CEO-6', 'CEO-8', 'CEO-9'].map((id) => p.$('[data-key="panel:' + id + '"] .panel-mark').textContent), ['\u2713', 'copied', '\u26a0']);
    assert.match(p.$('[data-key="panel:CEO-8"]').getAttribute('aria-label') ?? '', /, submitted$/);
    const message = p.$<HTMLTextAreaElement>('.panel-message textarea');
    assert.ok(message.readOnly);
    assert.strictEqual(message.value, d.desk.message);
    p.$('[data-key="panel:CEO-6"]').click();
    assert.strictEqual(p.doc.activeElement, p.card('CEO-6'));
    assert.strictEqual(p.card('CEO-6').querySelector('.q-line')?.getAttribute('aria-expanded'), 'true');
    p.button('Show the message').click();
    assert.ok(p.$('.panel-message').classList.contains('open'));
    assert.deepStrictEqual(p.posted, []);
  });

  test('the bar says of an ask already in the message that it carries the committed answer', () => {
    const p = open();
    p.button('Change', p.card('CEO-6')).click();
    p.card('CEO-6').querySelectorAll<HTMLButtonElement>('.choice')[0].click();
    assert.ok(p.$('.uncommitted').textContent?.startsWith('CEO-6: your new pick is not committed. The message carries your committed answer, B: Thursday.'), p.$('.uncommitted').textContent ?? '');
    p.type(p.box('CEO-2'), 'Soon.');
    assert.ok(p.$('.uncommitted').textContent?.endsWith(' 1 answer picked but not committed: CEO-2'));
  });

  test('a stray pick with no letter is shown whole, one with a letter by its letter', () => {
    for (const [words, want] of [['Publish at 17:00', 'Publish at 17:00'], ['Yes: all of it', 'Yes: all of it']]) {
      const d = data();
      d.desk.open[0].options = [{ words, recommended: false }, { words: 'No', recommended: false }];
      const p = open('main.js', d);
      p.card('CEO-3').querySelector<HTMLButtonElement>('.choice')!.click();
      const gone = data();
      gone.desk.open.shift();
      p.send(gone);
      assert.strictEqual(p.$('[data-draft="CEO-3"] .warn').nextElementSibling?.textContent, want);
    }
    const p = open();
    p.card('CEO-3').querySelector<HTMLButtonElement>('.choice')!.click();
    const gone = data();
    gone.desk.open.shift();
    p.send(gone);
    assert.strictEqual(p.$('[data-draft="CEO-3"] .warn').nextElementSibling?.textContent, 'A');
  });

  test('advice that only says the recommended option again has no line of its own, in both views', () => {
    const line = (script: 'main.js' | 'sidebar.js', recommended: string) => {
      const d = data();
      d.desk.open = [d.desk.open[0]];
      d.desk.open[0].options = [{ words: 'Yes, for the trial. It is taken out after.', recommended: true }, { words: 'No', recommended: false }];
      d.desk.open[0].recommended = recommended;
      const p = open(script, d);
      if (script === 'sidebar.js') {
        p.$('.ask-line').click();
      }
      return /Why it is recommended: /.test(p.card('CEO-3').textContent ?? '');
    };
    for (const script of ['main.js', 'sidebar.js'] as const) {
      for (const same of ['Yes, for the trial.', 'A: Yes, for the trial', '(A) Yes, for the trial. It is taken out after.']) {
        assert.strictEqual(line(script, same), false, same);
      }
      assert.strictEqual(line(script, 'Yes, for the trial. They are slow without it.'), true);
      assert.strictEqual(line(script, 'Yes'), true);
    }
  });

  test('a full stop ends an option\'s words only where it ends a sentence', () => {
    const head = (words: string) => {
      const d = data();
      d.desk.open[0].options[0].words = words;
      return open('main.js', d).card('CEO-3').querySelector('.choice b')?.textContent;
    };
    for (const words of [
      'Move to St. Mary Street', 'Ask Dr. Levy first', 'Pay Acme Inc. Today', 'Red vs. Blue', 'Cups, plates etc. All of them', 'Take approx. 5 days', 'Use e.g. Python',
      'Open on Dec. 24', 'Open on 24. December', 'Room No. 5 is free', 'Mr. and Mrs. Cohen', 'Keep it. and no more',
    ]) {
      assert.strictEqual(head(words), 'A: ' + words);
    }
    assert.strictEqual(head('Ship 2.4.1. It is ready.'), 'A: Ship 2.4.1.');
    assert.strictEqual(head('Yes, at 09:15. The shop opens then.'), 'A: Yes, at 09:15.');
    assert.strictEqual(head('No. Keep it'), 'A: No.');
    assert.strictEqual(head('Move. "Now" is the word'), 'A: Move.');
    assert.strictEqual(head('Wait. 3 days are enough'), 'A: Wait.');
  });

  test('from revision 2 on, what changed stands on the open card in one line, answered or not', () => {
    const d = data();
    Object.assign(d.desk.open[0], { rev: 2, changes: 'The price rose.' });
    Object.assign(d.desk.open[2], { rev: 1, changes: 'Nothing to see.' });
    const p = open('main.js', d);
    assert.strictEqual(p.card('CEO-3').querySelector('.changes')?.textContent, 'What changed: The price rose.');
    assert.strictEqual(p.card('CEO-2').querySelector('.changes'), null);
  });

  test('Take back on an unreadable ask puts the words back when it can be read again', () => {
    const d = markOf(data(), 'CEO-10', { state: 'held', words: 'My words.', question: 'Old?', held: 'The record cannot be read.' });
    const p = open('main.js', d);
    p.button('Take back', p.card('CEO-10')).click();
    const back = data();
    const ask = back.desk.open.find((a: { id: string }) => a.id === 'CEO-10');
    Object.assign(ask, { state: 'open', type: 'input', question: 'Readable again?', options: [] });
    delete ask.mark;
    p.send(back);
    assert.strictEqual(p.box('CEO-10').value, 'My words.');
  });

  test('a submitted answer Copy again leaves out says so on its card, and is not in the count', () => {
    const d = data();
    d.desk.open.find((a: { id: string }) => a.id === 'CEO-8').mark.held = 'ATRIO now keeps this question in a file of its own.';
    const p = open('main.js', d);
    assert.ok(p.card('CEO-8').textContent?.includes('ATRIO now keeps this question in a file of its own.'));
    assert.ok(p.button('Change', p.card('CEO-8')));
    assert.ok(p.text().includes('1 submitted, not recorded yet'));
    assert.ok(!p.text().includes('Copy submitted answers again'));
  });

  test('an ask that turned private is not shown in the words it had', () => {
    const p = open();
    p.type(p.box('CEO-2'), 'Mine.');
    const d = data();
    const before = d.desk.open[2].question;
    Object.assign(d.desk.open[2], { private: true, print: 'other', question: "A private question: see the CTO's window" });
    p.send(d);
    assert.ok(!p.card('CEO-2').textContent?.includes(before));
  });

  test('Submit stands under the count, above the list, and the panel takes the height left from where it stands', () => {
    const p = open();
    const panel = p.$('.deskpanel');
    assert.deepStrictEqual([...panel.children].slice(0, 3).map((c) => c.className.split(' ')[0]), ['panel-count', 'deskbar', 'plain']);
    assert.ok(panel.querySelector('.deskbar .uncommitted'));
    panel.getBoundingClientRect = () => ({ top: 180 }) as DOMRect;
    p.doc.defaultView!.dispatchEvent(new (p.doc.defaultView as unknown as { Event: typeof Event }).Event('scroll'));
    assert.strictEqual(panel.style.getPropertyValue('--top'), '180px');
    const css = media('panel.css');
    assert.match(css, /max-height: calc\(100vh - var\(--top/);
    assert.match(css, /max-height: 399px\) \{\s*\.panel-message \{ display: none; \}/);
    assert.match(css, /max-width: 899px\) \{\s*\.deskpanel\.message-open \{ position: static; \}/);
    p.button('Show the message').click();
    assert.ok(p.$('.deskpanel').classList.contains('message-open'));
  });

  test('without a desk neither view shows any of it', () => {
    const d = data();
    delete d.desk;
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const p = open(script, d);
      assert.strictEqual(p.all('.deskbar, [data-ask], .desk-item').length, 0);
      assert.ok(!p.text().includes('Also asked, with no ID'));
    }
  });

  test('marks and the sentence on the CEO page, each in a word and named; a private ask is marked too', () => {
    const p = open('main.js', moved());
    assert.strictEqual(p.$('.since-line span').textContent, 'Since you last looked: 1 new, 2 changed, 1 back.');
    assert.strictEqual(p.$('.lead').nextElementSibling, p.$('.since-line'), 'over the list');
    assert.ok(p.$('.since-line').compareDocumentPosition(p.$('.desk-cols')) & 4);
    assert.deepStrictEqual(p.all('.desk-card .since').map((b) => [b.closest<HTMLElement>('[data-ask]')!.dataset.ask, b.textContent]),
      [['CEO-3', 'Changed'], ['CEO-4', 'New'], ['CEO-9', 'Back again'], ['CEO-6', 'Changed']]);
    const mark = p.card('CEO-4').querySelector<HTMLButtonElement>('.since')!;
    assert.strictEqual(mark.tagName, 'BUTTON');
    assert.strictEqual(mark.getAttribute('aria-label'), 'CEO-4: New. Press to mark it as seen');
    assert.strictEqual(p.$('[data-key="panel:CEO-9"] .since').textContent, 'Back again');
    assert.match(p.$('[data-key="panel:CEO-9"]').getAttribute('aria-label') ?? '', /, back again$/);
    mark.click();
    assert.deepStrictEqual(p.posted, [seen(moved(), 'CEO-4')], 'the mark itself, once, though it stands in the card');
  });

  test('where nothing moved nothing is added, also with no counts from an older host', () => {
    const zero = data();
    zero.desk.since = { new: 0, changed: 0, back: 0 };
    zero.desk.dropped = [];
    for (const script of ['main.js', 'sidebar.js'] as const) {
      // The fixture itself is an older host's: it has neither field.
      for (const d of [data(), zero]) {
        const p = open(script, d);
        assert.strictEqual(p.all('.since-line, .dropped, .since').length, 0);
        assert.ok(!/since you last looked|mark all/i.test(p.text()));
        assert.strictEqual(p.$('[role="status"]').textContent, '');
        p.all('.desk-card, .ask-line')[0].click();
        assert.ok(p.posted.every((m) => !String(m.type).startsWith('saw')), 'an unmarked ask says nothing');
      }
    }
  });

  test('a press on a marked card is a look and still does its own work; focus and words stay, and it is told once', () => {
    const p = open('main.js', moved());
    const radio = () => p.card('CEO-3').querySelectorAll<HTMLButtonElement>('.choice')[1];
    radio().focus();
    radio().click();
    assert.strictEqual(radio().getAttribute('aria-checked'), 'true', 'the pick is not lost');
    assert.deepStrictEqual(p.posted, [seen(moved(), 'CEO-3')]);
    radio().click();
    radio().click();
    p.card('CEO-3').querySelector<HTMLElement>('h3')!.click();
    assert.strictEqual(p.posted.length, 1, 'once until the host has answered');
    p.type(p.box('CEO-3'), 'Half');
    p.box('CEO-3').focus();
    p.box('CEO-3').setSelectionRange(2, 2);
    const after = moved();
    delete after.desk.open[0].since;
    p.send(after);
    assert.strictEqual(p.card('CEO-3').querySelector('.since'), null);
    assert.strictEqual(p.box('CEO-3').value, 'Half');
    assert.strictEqual(p.doc.activeElement, p.box('CEO-3'));
    assert.strictEqual(p.box('CEO-3').selectionStart, 2);
    assert.strictEqual(radio().getAttribute('aria-checked'), 'true');
    assert.strictEqual(p.posted.length, 1);
  });

  test('typing in a marked card, a link in it, its row in the panel and a committed line are looks; a mark that stays is told again', () => {
    const p = open('main.js', moved());
    p.type(p.box('CEO-3'), 'x');
    assert.deepStrictEqual(p.posted, [seen(moved(), 'CEO-3')]);
    p.posted.length = 0;
    p.button('record', p.card('CEO-4')).click();
    assert.deepStrictEqual(p.posted[0], seen(moved(), 'CEO-4'), 'a link stops the click on its way up, and is a press all the same');
    p.posted.length = 0;
    p.$('[data-key="panel:CEO-9"]').click();
    assert.deepStrictEqual(p.posted, [seen(moved(), 'CEO-9')], 'the focus on the card adds nothing');
    p.posted.length = 0;
    p.card('CEO-6').querySelector<HTMLElement>('.done-line')!.click();
    assert.deepStrictEqual(p.posted, [seen(moved(), 'CEO-6')]);
    p.posted.length = 0;
    // The host left the mark, as where the press named a revision that was gone: the next press is told.
    const again = moved();
    p.send(again);
    p.card('CEO-3').querySelector<HTMLElement>('h3')!.click();
    assert.deepStrictEqual(p.posted, [seen(again, 'CEO-3')]);
  });

  test('the focus the view moves to the next card after Commit is no look', () => {
    const d = moved();
    d.desk.open.find((a: { id: string }) => a.id === 'CEO-7').since = 'new';
    const p = open('main.js', d);
    p.card('CEO-3').querySelectorAll<HTMLButtonElement>('.choice')[1].click();
    p.button('Commit', p.card('CEO-3')).click();
    const after = markOf(moved(), 'CEO-3', { choice: 'B: a repository of their own' });
    delete after.desk.open[0].since;
    after.desk.open.find((a: { id: string }) => a.id === 'CEO-7').since = 'new';
    after.desk.since = { new: 2, changed: 1, back: 1 };
    p.posted.length = 0;
    p.send(after);
    assert.strictEqual(p.doc.activeElement, p.card('CEO-7'));
    assert.deepStrictEqual(p.posted, []);
    assert.strictEqual(p.$('[role="status"]').textContent, 'CEO-3: Committed. CEO-7 is next. Since you last looked: 2 new, 1 changed, 1 back.', 'neither is lost');
  });

  test('the sidebar: opening a line is the look, the mark beside it is one too, and the rest says how many are marked', () => {
    const d = moved();
    const p = open('sidebar.js', d);
    assert.strictEqual(p.$('.since-line span').textContent, 'Since you last looked: 1 new, 2 changed, 1 back.');
    assert.ok(p.$('.since-line').compareDocumentPosition(p.$('.desk-item')) & 4, 'over the list');
    const item = (id: string) => p.$('[data-key="desk:' + id + ':line"]').parentElement!;
    const mark = item('CEO-4').querySelector<HTMLButtonElement>(':scope > .since')!;
    assert.strictEqual(mark.textContent, 'New');
    assert.strictEqual(mark.getAttribute('aria-label'), 'CEO-4: New. Press to mark it as seen');
    assert.strictEqual(p.all('button button').length, 0);
    assert.match(p.text(), /and 5 more on the CEO page: 1 committed answer, 1 answer to look at again, 1 changed, 1 back/);
    mark.focus();
    mark.click();
    assert.deepStrictEqual(p.posted, [seen(d, 'CEO-4')]);
    assert.strictEqual(p.all('.desk-card').length, 0, 'the mark opens nothing');
    const after = moved();
    delete after.desk.open[3].since;
    p.send(after);
    assert.strictEqual(item('CEO-4').querySelector('.since'), null);
    assert.strictEqual((p.doc.activeElement as HTMLElement).dataset.key, 'desk:CEO-4:line', 'the focus goes to the line');
    p.posted.length = 0;
    const line = () => p.$<HTMLButtonElement>('[data-key="desk:CEO-3:line"]');
    line().click();
    assert.deepStrictEqual(p.posted, [seen(d, 'CEO-3')]);
    assert.strictEqual(p.all('.desk-card').length, 1);
    assert.strictEqual(p.all('.desk-card .since').length, 0, 'the line has the mark');
    p.send(moved());
    p.posted.length = 0;
    line().click();
    assert.deepStrictEqual(p.posted, [], 'folding is no look');
    line().click();
    p.posted.length = 0;
    p.send(moved());
    p.card('CEO-3').querySelectorAll<HTMLButtonElement>('.choice')[0].click();
    assert.deepStrictEqual(p.posted, [seen(d, 'CEO-3')], 'a press in the open card, marked while it was open');
  });

  test('a narrow sidebar: a held line with a mark keeps its words, the mark beside it, and both may wrap', () => {
    const d = moved();
    d.desk.open = d.desk.open.filter((a: { id: string }) => a.id === 'CEO-9');
    d.desk.open[0].blocks = true;
    const p = open('sidebar.js', d);
    const line = p.$('.ask-line');
    assert.ok(line.textContent?.includes('look again') && line.textContent.includes('holds up work'));
    assert.strictEqual(line.nextElementSibling?.textContent, 'Back again');
    line.click();
    assert.ok(p.card('CEO-9').textContent?.includes('The options changed since you answered'));
    const css = media('panel.css');
    assert.match(css, /\.desk-item \{ display: flex; flex-wrap: wrap;/);
    assert.match(css, /\.desk-item > \.ask-line \{ flex: 1 1 0; width: auto; min-width: 0; \}/);
    assert.match(css, /\.desk-item > \.desk-card \{ flex: 0 0 100%;/);
    assert.match(css, /\.since-line \{ display: flex; flex-wrap: wrap;/);
  });

  test('Mark all as seen sends the marked open asks as shown, not the dropped ones, once', () => {
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const d = moved();
      const p = open(script, d);
      const all = () => p.button('Mark all as seen');
      all().focus();
      all().click();
      all().click();
      const asks = ['CEO-3', 'CEO-4', 'CEO-6', 'CEO-9'].map((id) => d.desk.open.find((a: { id: string }) => a.id === id)).map((a) => ({ id: a.id, rev: a.rev, print: a.print }));
      assert.deepStrictEqual(p.posted, [{ type: 'sawAll', asks }]);
      const after = data();
      after.desk.since = { new: 0, changed: 0, back: 0 };
      after.desk.dropped = d.desk.dropped;
      p.send(after);
      assert.strictEqual(p.all('.since-line, .since').length, 0);
      assert.ok(p.$('.dropped'), 'the dropped line stays until opened');
      assert.ok((p.doc.activeElement as HTMLElement).matches('.ask-line, .desk-card'), 'the focus is not dropped with the button');
    }
  });

  test('the dropped line opens in place and is told at the press; a private one shows its ID and how it ended only', () => {
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const p = open(script, moved());
      const head = () => p.$<HTMLButtonElement>('.dropped button');
      assert.strictEqual(head().textContent, '\u25b8 Dropped since you last looked (2)');
      assert.strictEqual(head().getAttribute('aria-expanded'), 'false');
      assert.strictEqual(p.all('[data-dropped]').length, 0);
      assert.ok(head().compareDocumentPosition(p.$('.desk-cols, .desk-item')) & 4, 'above the asks');
      head().focus();
      head().click();
      assert.deepStrictEqual(p.posted, [{ type: 'sawDropped', ids: ['CEO-12', 'CEO-13'] }]);
      assert.strictEqual(p.doc.activeElement, head());
      assert.strictEqual(head().getAttribute('aria-expanded'), 'true');
      assert.deepStrictEqual(p.all('[data-dropped]').map((l) => l.textContent),
        ['CEO-12 Should the kettle be replaced?Withdrawn on 26 Dec 2026The old one was repaired.', 'CEO-13 privateOvertaken by events']);
    }
  });

  test('a dropped ask\'s card of your answer says why, in place of what an earlier revision changed', () => {
    const d = data();
    Object.assign(d.desk.strays[0], { held: 'Withdrawn on 26 Dec.', changes: 'The price rose.', why: 'The service was closed.' });
    const p = open('main.js', d);
    const stray = () => p.$('[data-stray="CEO-11"]').textContent ?? '';
    assert.ok(stray().includes('Withdrawn on 26 Dec.') && stray().includes('The service was closed.'), stray());
    assert.ok(!stray().includes('The price rose.'));
    delete d.desk.strays[0].why;
    delete d.desk.strays[0].changes;
    p.send(d);
    assert.ok(!stray().includes('The service was closed.'));
  });

  test('the sentence is said once when it changes, not at each redraw, and not over another tab', () => {
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const p = open(script, moved());
      const region = p.$('[role="status"]');
      assert.strictEqual(region.textContent, 'Since you last looked: 1 new, 2 changed, 1 back.');
      region.textContent = '';
      p.send(moved());
      p.$('.dropped button').click();
      assert.strictEqual(region.textContent, '');
      const less = moved();
      less.desk.since = { new: 0, changed: 1, back: 0 };
      p.send(less);
      assert.strictEqual(region.textContent, 'Since you last looked: 1 changed.');
    }
    const q = page('main.js');
    q.send(data());
    q.all('.tab').find((t) => t.textContent === 'Board')!.click();
    q.send(moved());
    assert.strictEqual(q.$('[role="status"]').textContent, '');
    q.all('.tab').find((t) => t.textContent?.startsWith('CEO page'))!.click();
    assert.strictEqual(q.$('[role="status"]').textContent, 'Since you last looked: 1 new, 2 changed, 1 back.');
  });

  const PROJECT = 'demo|demo|';
  /** As the host sends them after a press: the same entries, seen. */
  const told = (more: object = {}) => {
    const d = moved();
    d.desk.dropped = d.desk.dropped.map((x: object) => Object.assign({}, x, { seen: true }, more));
    return d;
  };
  const opened = (p: { state(): unknown }) => (p.state() as { dropped?: Record<string, string[]> }).dropped?.[PROJECT];
  const ids = (p: { all(sel: string): HTMLElement[] }) => p.all('[data-dropped]').map((l) => l.dataset.dropped);

  test('of a dropped ask the saved state holds its ID, and no word', () => {
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const p = open(script, moved());
      p.$('.dropped button').click();
      p.send(told());
      assert.deepStrictEqual(opened(p), ['CEO-12', 'CEO-13']);
      for (const saved of [...p.writes, JSON.stringify(p.state())]) {
        assert.ok(!/kettle|repaired|hidden|withdrawn|overtaken|2026-12-2/i.test(saved), saved);
      }
    }
  });

  test('the open line shows what the host sends as it stands now, also after a reload; folding drops the keys', () => {
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const p = open(script, moved());
      const head = () => p.$<HTMLButtonElement>('.dropped button');
      head().click();
      // It turned private, and ended another way: nothing the view had before stands beside what is sent now.
      p.send(told({ private: true, how: 'overtaken' }));
      assert.deepStrictEqual(p.all('[data-dropped]').map((l) => l.textContent), ['CEO-12 privateOvertaken by events', 'CEO-13 privateOvertaken by events']);
      assert.strictEqual(head().textContent, '\u25be Dropped since you last looked (2)');
      const again = page(script, p.state());
      again.send(told());
      assert.deepStrictEqual(ids(again), ['CEO-12', 'CEO-13']);
      head().click();
      assert.strictEqual(p.$('.dropped'), null, 'all seen: no line');
      assert.strictEqual(opened(p), undefined);
    }
  });

  test('only what was not seen is counted and told; one seen earlier is not shown again', () => {
    const d = moved();
    d.desk.dropped[0].seen = true;
    const p = open('sidebar.js', d);
    assert.strictEqual(p.$('.dropped button').textContent, '\u25b8 Dropped since you last looked (1)');
    p.$('.dropped button').click();
    assert.deepStrictEqual(p.posted, [{ type: 'sawDropped', ids: ['CEO-13'] }]);
    assert.deepStrictEqual(ids(p), ['CEO-13']);
    assert.strictEqual(open('sidebar.js', told()).$('.dropped'), null);
  });

  test('one dropped while the line is open joins it, is not told, and brings the line back after folding', () => {
    const p = open('sidebar.js', moved());
    const head = () => p.$<HTMLButtonElement>('.dropped button');
    head().click();
    p.posted.length = 0;
    const more = told();
    more.desk.dropped.push({ id: 'CEO-14', how: 'gone' });
    p.send(more);
    assert.deepStrictEqual(ids(p), ['CEO-12', 'CEO-13', 'CEO-14']);
    assert.strictEqual(p.$('[data-dropped="CEO-14"]').textContent, 'CEO-14 No longer on record');
    assert.deepStrictEqual(p.posted, []);
    assert.strictEqual(opened(p)?.length, 2);
    head().click();
    assert.strictEqual(head().textContent, '\u25b8 Dropped since you last looked (1)');
  });

  test('a line left open is folded at the next start where nothing of what it showed is sent any more', () => {
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const p = open(script, moved());
      p.$('.dropped button').click();
      // A new start: none of the seen ones is sent, and another ask was dropped since.
      const later = moved();
      later.desk.dropped = [{ id: 'CEO-14', how: 'gone' }];
      const again = page(script, p.state());
      again.send(later);
      again.posted.length = 0;
      const head = again.$<HTMLButtonElement>('.dropped button');
      assert.strictEqual(head.getAttribute('aria-expanded'), 'false');
      assert.strictEqual(opened(again), undefined);
      head.click();
      assert.deepStrictEqual(again.posted, [{ type: 'sawDropped', ids: ['CEO-14'] }]);
    }
  });

  test('a failed reading while the keyboard is on the dropped line throws nothing', () => {
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const p = open(script, moved());
      p.$<HTMLButtonElement>('.dropped button').focus();
      const failed = data();
      delete failed.desk;
      failed.ok = false;
      // `send` asserts that the page raised no error.
      p.send(failed);
    }
  });

  test('an entry that leaves the host\'s list leaves the line; with nothing left the line and its keys go', () => {
    const p = open('sidebar.js', moved());
    p.$('.dropped button').click();
    const one = told();
    one.desk.dropped.shift();
    p.send(one);
    assert.deepStrictEqual(ids(p), ['CEO-13']);
    // As after a restart of VS Code: the host sends none of the seen ones.
    const none = moved();
    none.desk.dropped = [];
    p.send(none);
    assert.strictEqual(p.$('.dropped'), null);
    assert.strictEqual(opened(p), undefined);
  });

  test('what is opened is kept by project: another one\'s line is not open', () => {
    const p = open('sidebar.js', moved());
    p.$('.dropped button').click();
    const other = moved();
    other.project.folder = 'other';
    p.send(other);
    assert.strictEqual(p.$('.dropped button').getAttribute('aria-expanded'), 'false');
    p.send(told());
    assert.deepStrictEqual(ids(p), ['CEO-12', 'CEO-13'], 'back, it is as it was left');
  });

  test('where the dropped line goes from under the keyboard, the focus goes to the heading and stays there', () => {
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const only = told();
      Object.assign(only.desk, { open: [], strays: [], closed: [], closedTotal: 0, ready: 0, submitted: 0, since: { new: 0, changed: 0, back: 0 } });
      // With asks and without any.
      for (const after of [told(), only]) {
        const before = JSON.parse(JSON.stringify(after));
        before.desk.dropped = moved().desk.dropped;
        const p = open(script, before);
        const head = () => p.$<HTMLButtonElement>('.dropped button');
        head().click();
        p.send(after);
        head().focus();
        head().click();
        assert.strictEqual(p.$('.dropped'), null);
        const heading = () => p.$(script === 'main.js' ? '#app h1' : '#app h2');
        assert.strictEqual(p.doc.activeElement, heading());
        assert.strictEqual(heading().getAttribute('tabindex'), '-1');
        p.send(after);
        assert.strictEqual(p.doc.activeElement, heading(), 'through a redraw too');
      }
    }
  });

  test('the region stops saying the sentence once all is seen, and a failed reading says nothing again', () => {
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const p = open(script, moved());
      const region = p.$('[role="status"]');
      const failed = data();
      delete failed.desk;
      failed.ok = false;
      region.textContent = '';
      p.send(failed);
      p.send(moved());
      assert.strictEqual(region.textContent, '');
      const less = moved();
      less.desk.since = { new: 1, changed: 0, back: 0 };
      p.send(less);
      p.send(data());
      assert.strictEqual(region.textContent, '');
    }
    const q = open('main.js', moved());
    q.all('.tab').find((t) => t.textContent === 'Board')!.click();
    q.send(data());
    assert.strictEqual(q.$('[role="status"]').textContent, '', 'also over another tab');
  });

  test('a drag that leaves words of a marked card selected is no look; a press on its button still is', () => {
    const p = open('main.js', moved());
    const title = p.card('CEO-3').querySelector<HTMLElement>('h3')!;
    const selection = p.doc.defaultView!.getSelection()!;
    selection.selectAllChildren(title);
    title.click();
    assert.deepStrictEqual(p.posted, []);
    p.card('CEO-3').querySelectorAll<HTMLButtonElement>('.choice')[0].click();
    assert.deepStrictEqual(p.posted, [seen(moved(), 'CEO-3')]);
    // Words selected outside the card are not this press's doing.
    selection.selectAllChildren(p.$('.lead'));
    p.card('CEO-4').querySelector<HTMLElement>('h3')!.click();
    assert.strictEqual(p.posted.length, 2);
  });

  test('an ask that comes back as it was, marked again, can be told as seen again, by a press and by Mark all', () => {
    for (const script of ['main.js', 'sidebar.js'] as const) {
      const marked = (since?: string) => {
        const d = data();
        d.desk.open[0].since = since;
        d.desk.since = { new: since === 'new' ? 1 : 0, changed: 0, back: since === 'back' ? 1 : 0 };
        return d;
      };
      const p = open(script, marked('new'));
      for (const press of [() => p.$('.since').click(), () => p.button('Mark all as seen').click()]) {
        p.send(marked('new'));
        p.posted.length = 0;
        press();
        assert.strictEqual(p.posted.length, 1);
        p.send(marked());
        p.send(marked('back'));
        press();
        assert.strictEqual(p.posted.length, 2, 'told again');
        assert.deepStrictEqual(p.posted[1], p.posted[0], 'the same revision and words');
      }
    }
  });
});
