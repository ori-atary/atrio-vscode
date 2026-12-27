import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Ask, MAX_ASK_BYTES, MAX_CLOSED, namesAsk, readAsks } from '../../src/data/asks';
import { FIXTURES, cleanup, tmp } from '../helpers';

const by = (asks: Ask[], id: string) => asks.find((a) => a.id === id) as Ask;
const choices = (a: Ask) => a.options.map((o) => `${o.letter ?? '-'} ${o.words}${o.recommended ? ' *' : ''}`);

/** A whole ask's file, with front-matter keys and parts changed or left out. */
function file(n: number, fields: Record<string, string | undefined> = {}, parts: Record<string, string | undefined> = {}): string {
  const fm = { kind: 'ask', id: `CEO-${n}`, short: 'a question', rev: '1', type: 'decision', state: 'open', request: 'none', blocks: 'no', private: 'no', asked: '2026-12-20 10:00', ...fields };
  const body = { 'Why it matters': 'It does.', Options: '- A: One\n- B: Two', Recommended: 'A: first.', 'Waits for it': 'Nothing.', 'Goes on without it': 'All.', ...parts };
  const head = Object.entries(fm).flatMap(([k, v]) => (v === undefined ? [] : [`${k}: ${v}`]));
  const rest = Object.entries(body).flatMap(([k, v]) => (v === undefined ? [] : [`## ${k}`, v]));
  return ['---', ...head, '---', `# Question ${n}?`, ...rest, ''].join('\n');
}

suite('asks', () => {
  const made: string[] = [];
  const project = (asks: Record<string, string> | undefined, board?: string) => {
    const root = tmp('asks');
    made.push(root);
    fs.mkdirSync(path.join(root, 'board'), { recursive: true });
    if (board !== undefined) {
      fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), board);
    }
    if (asks) {
      const dir = path.join(root, 'board', 'decisions', 'asks');
      fs.mkdirSync(dir, { recursive: true });
      for (const [name, text] of Object.entries(asks)) {
        fs.writeFileSync(path.join(dir, name), text);
      }
    }
    return root;
  };
  suiteTeardown(() => cleanup(...made));

  test('the files are read whole, open ones that block first, then the newest closed', async () => {
    const r = await readAsks(path.join(FIXTURES, 'asks'));
    assert.strictEqual(r.from, 'files');
    assert.deepStrictEqual(r.asks.map((a) => [a.id, a.state, a.problem]), [
      ['CEO-2', 'open', undefined],
      ['CEO-1', 'open', undefined],
      ['CEO-3', 'open', 'It has no "short" line.'],
      ['CEO-5', 'overtaken', undefined],
      ['CEO-4', 'answered', undefined],
    ]);
    const one = by(r.asks, 'CEO-1');
    assert.deepStrictEqual([one.requests, by(r.asks, 'CEO-2').requests], [['7'], []]);
    assert.deepStrictEqual([one.rev, one.short, one.request, one.blocks, one.private], [2, 'where the export writes', '7', false, false]);
    assert.strictEqual(one.why, 'The next release waits for a place to put the file.');
    assert.deepStrictEqual(choices(one), ['A Beside the project', 'B In a folder of the board, one for each month. - the folder is made on first use *']);
    assert.deepStrictEqual([one.recommended, one.waits, one.goesOn], ['B: the files stay together.', 'Lane E2.', undefined]);
    assert.strictEqual(one.forExactly, '```\n## this is text, not a part\npath = out/export.csv\n```');
    assert.deepStrictEqual(one.src, { file: 'board/decisions/asks/CEO-1.md', line: 15 });
    assert.deepStrictEqual(choices(by(r.asks, 'CEO-2')), ['A Done *']);
    const input = by(r.asks, 'CEO-3');
    assert.deepStrictEqual([input.type, input.options, input.short, input.request], ['input', [], undefined, 'demo-20261215-1']);
    const secret = by(r.asks, 'CEO-4');
    assert.deepStrictEqual([secret.private, secret.closed, secret.rev, secret.type, secret.problem], [true, '2026-12-19 12:00', 1, 'decision', undefined]);
    assert.strictEqual(secret.question, "A private question: see the CTO's window");
    assert.deepStrictEqual(choices(secret), ['A ', 'B ']);
  });

  test('CRLF, a BOM and blank lines before the front matter change nothing', async () => {
    const root = project({ 'CEO-1.md': '\ufeff\r\n\r\n' + file(1).replace(/\n/g, '\r\n\r\n') });
    const [a] = (await readAsks(root)).asks;
    assert.strictEqual(a.problem, undefined);
    assert.deepStrictEqual(choices(a), ['A One *', 'B Two']);
    assert.strictEqual(a.question, 'Question 1?');
  });

  test('every fault of the form gives an ask that says so', async () => {
    const faults: [string, RegExp][] = [
      [file(1, { id: undefined }), /which ask it is/],
      [file(2, { id: 'CEO-20' }), /calls itself CEO-20, but its file is CEO-2\.md/],
      [file(3, { state: 'done' }), /"state"/],
      [file(4, { type: 'poll' }), /"type"/],
      [file(5, { rev: '0' }), /whole number/],
      [file(6).replace('# Question 6?', ''), /no question/],
      [file(7, {}, { Options: undefined }), /Missing: "Options"/],
      [file(8, {}, { Options: '- One\n- Two' }), /its own letter/],
      [file(9, {}, { Recommended: 'C: third.' }), /recommends C/],
      [file(10, { type: 'action' }, { Options: 'Done.' }), /its own letter/],
      [file(11) + 'x'.repeat(MAX_ASK_BYTES), /longer than 64 KB/],
      ['', /which ask it is/],
    ];
    const root = project(Object.fromEntries(faults.map(([text], i) => [`CEO-${i + 1}.md`, text])));
    const { asks } = await readAsks(root);
    assert.strictEqual(asks.length, faults.length);
    faults.forEach(([, why], i) => {
      const a = by(asks, `CEO-${i + 1}`);
      assert.strictEqual(a.state, 'unreadable', a.id);
      assert.match(a.problem ?? '', why, a.id);
    });
    assert.strictEqual(by(asks, 'CEO-5').question, 'Question 5?');
    assert.deepStrictEqual(choices(by(asks, 'CEO-3')), ['A One *', 'B Two']);
  });

  test('an ID claimed twice is said on both, and what cannot be opened is listed', async () => {
    const root = project({ 'CEO-1.md': file(1), 'CEO-2.md': file(2, { id: 'CEO-1' }), 'notes.md': 'x', 'CEO-4.txt': 'x' });
    fs.mkdirSync(path.join(root, 'board', 'decisions', 'asks', 'CEO-3.md'));
    const { asks } = await readAsks(root);
    assert.deepStrictEqual(asks.map((a) => [a.id, a.state]), [['CEO-2', 'unreadable'], ['CEO-3', 'unreadable'], ['CEO-1', 'open'], ['notes.md', 'unreadable']].sort(([a], [b]) => (a === 'notes.md' ? 1 : b === 'notes.md' ? -1 : a.localeCompare(b))));
    assert.match(by(asks, 'CEO-1').problem ?? '', /CEO-2\.md also calls itself CEO-1/);
    assert.deepStrictEqual([by(asks, 'CEO-3').problem, by(asks, 'CEO-3').question], ['The file could not be opened.', '']);
  });

  test('a full path in a record is cut to its name, and hidden characters are dropped', async () => {
    const root = project({ 'CEO-1.md': file(1, {}, { 'Why it matters': 'See C:\\Users\\someone\\secret\\plan.md \u202enow', 'For exactly': '/home/someone/run.sh' }) });
    const [a] = (await readAsks(root)).asks;
    assert.deepStrictEqual([a.why, a.forExactly], ['See plan.md now', '/home/someone/run.sh']);
  });

  test('all open asks are kept, and only the newest closed ones', async () => {
    const many: Record<string, string> = { 'CEO-1.md': file(1) };
    for (let n = 2; n <= MAX_CLOSED + 3; n++) {
      many[`CEO-${n}.md`] = file(n, { state: 'answered', closed: '2026-12-20 10:00' });
    }
    const { asks } = await readAsks(project(many));
    assert.strictEqual(asks.length, MAX_CLOSED + 1);
    assert.deepStrictEqual([asks[0].id, asks[1].id, asks[asks.length - 1].id], ['CEO-1', `CEO-${MAX_CLOSED + 3}`, 'CEO-4']);
  });

  test('every read is fresh: a change of the same size and time is seen', async () => {
    const root = project({ 'CEO-1.md': file(1, { state: 'answered', closed: '2026-12-20 10:00' }, { Answer: 'A' }) });
    const at = path.join(root, 'board', 'decisions', 'asks', 'CEO-1.md');
    const then = new Date('2026-12-20T10:00:00Z');
    fs.utimesSync(at, then, then);
    assert.strictEqual((await readAsks(root)).asks[0].answer, 'A');
    fs.writeFileSync(at, fs.readFileSync(at, 'utf8').replace(/## Answer\r?\nA/, '## Answer\nB'));
    fs.utimesSync(at, then, then);
    assert.strictEqual((await readAsks(root)).asks[0].answer, 'B');
  });

  test('an empty folder is the record: the board is not read', async () => {
    const root = project({}, '## Decisions waiting\n\n- CEO-1 (request 1): May it? Options: yes, or no.\n');
    assert.deepStrictEqual(await readAsks(root), { from: 'files', asks: [] });
  });

  test('the bullets of the board, as written today and in the settled form', async () => {
    const { from, asks } = await readAsks(path.join(FIXTURES, 'asks-board'));
    assert.strictEqual(from, 'board');
    assert.deepStrictEqual(asks.map((a) => a.problem).filter(Boolean), []);
    assert.deepStrictEqual(asks.map((a) => [a.id, a.rev, a.type, a.request, choices(a)]), [
      ['CEO-1', 1, 'decision', '41', ['- yes *', '- say what to change']],
      ['CEO-2', 1, 'decision', '23, 57', ['A yes *', 'B a staging folder', 'C leave it as it is']],
      ['CEO-3', 2, 'decision', '57', ['A a stock table *', 'B a database of their own', 'C in plain files']],
      ['CEO-5', 1, 'decision', undefined, ['- yes *', '- no']],
      ['CEO-6', 1, 'action', undefined, ['- Done *']],
      ['CEO-9', 1, 'decision', '62', ['A Yes. It opens today. *', 'B No. Say what to change.']],
      ['CEO-10', 1, 'input', '15', []],
      ['CEO-11', 1, 'input', 'demo-20261215-1', []],
      ['CEO-12', 1, 'action', undefined, ['- Done *']],
      ['CEO-13', 1, 'input', undefined, []],
    ]);
    assert.strictEqual(by(asks, 'CEO-1').question, 'May recipe cards 2.4.0 be printed and posted?');
    assert.strictEqual(by(asks, 'CEO-1').why, "you see each week's meals at a glance; the printing depends on this answer, other work continues.");
    assert.strictEqual(by(asks, 'CEO-3').question, 'Where do the recipes live?');
    assert.deepStrictEqual([by(asks, 'CEO-2').request, by(asks, 'CEO-2').requests], ['23, 57', ['23', '57']]);
    assert.strictEqual(by(asks, 'CEO-6').question, "Delete old-menus.zip in the app's folder.");
    assert.deepStrictEqual([by(asks, 'CEO-13').private, by(asks, 'CEO-13').why, by(asks, 'CEO-13').question], [true, undefined, "A private question: see the CTO's window"]);
    assert.deepStrictEqual(by(asks, 'CEO-1').src, { file: 'board/BOARD.md', line: 6 });
  });

  test('a bullet that breaks the form, or shares its ID, says so', async () => {
    const root = project(undefined, [
      '## Decisions waiting',
      '- CEO-1: May it? Options: yes, or no.',
      '- CEO-1: May the other? Options: yes, or no.',
      '- CEO-2 r0: May it? Options: yes, or no.',
      '- CEO-3: May it? Options: (A) one, (B) two. Recommended: D.',
      '- CEO-4: May it? Options: yes.',
      '- CEO-5 waits for you.',
    ].join('\r\n'));
    const { asks } = await readAsks(root);
    assert.deepStrictEqual(asks.map((a) => [a.id, a.state]), [1, 1, 2, 3, 4, 5].map((n) => [`CEO-${n}`, n === 5 ? 'open' : 'unreadable']));
    assert.match(asks[0].problem ?? '', /more than one bullet/);
    assert.match(asks[2].problem ?? '', /revision/);
    assert.match(asks[3].problem ?? '', /recommends D/);
    assert.match(asks[4].problem ?? '', /told apart/);
    assert.match(asks[5].problem ?? '', /no colon/);
  });

  test('with neither folder nor list there is no source', async () => {
    assert.deepStrictEqual(await readAsks(project(undefined, '# The board\n')), { from: 'none', asks: [] });
    assert.deepStrictEqual(await readAsks(project(undefined)), { from: 'none', asks: [] });
  });

  const one = async (text: string) => (await readAsks(project({ 'CEO-1.md': text }))).asks[0];
  const bullet = async (...rows: string[]) => (await readAsks(project(undefined, ['## Decisions waiting', ...rows, ''].join('\n')))).asks;

  test('the print changes with the question, an option, the recommendation and the exact words, and with nothing else', async () => {
    const make = (parts: Record<string, string> = {}, fields: Record<string, string> = {}) => file(1, fields, { 'For exactly': 'x'.repeat(5000) + '1', ...parts });
    const print = async (text: string) => (await one(text)).print.split('.');
    const base = await print(make());
    const differs = async (text: string) => (await print(text)).map((p, i) => p !== base[i]);
    assert.deepStrictEqual(await differs(make().replace(/\n/g, '\r\n')), [false, false, false, false, false]);
    assert.deepStrictEqual(await differs(make({ 'Why it matters': 'Other.' }, { rev: '2' })), [false, false, false, false, false]);
    assert.deepStrictEqual(await differs(make().replace('# Question 1?', '# Question  1?')), [true, false, false, false, false]);
    assert.deepStrictEqual(await differs(make({ Options: '- A: One\n- B: Two.' })), [false, true, false, false, false]);
    assert.deepStrictEqual(await differs(make({ Recommended: 'A: other.' })), [false, false, true, false, false]);
    assert.deepStrictEqual(await differs(make({ 'For exactly': 'x'.repeat(5000) + '2' })), [false, false, false, true, false]);
    assert.deepStrictEqual(await differs(make({ Note: 'More.' })), [false, false, false, false, true]);
    const [a] = await bullet('- CEO-1: May it? Options: (A) one, (B) two. Recommended: A.');
    const [b] = await bullet('- CEO-1: May it? Options: (A) one, (B) three. Recommended: A.');
    assert.notStrictEqual(a.print, b.print);
  });

  test("an option's further lines are kept at any indent; a stray line is a fault", async () => {
    const a = await one(file(1, {}, { Options: '- A: One\n but only\n\ton Mondays\n\n- B: Two' }));
    assert.deepStrictEqual(choices(a), ['A One but only on Mondays *', 'B Two']);
    assert.match((await one(file(1, {}, { Options: '- A: One\nbut only\n- B: Two' }))).problem ?? '', /its own letter/);
    const [b] = await bullet('- CEO-1: May it? Options: (A) one, (B) two', 'but only on Mondays. Recommended: A.', '', 'A paragraph after.');
    assert.deepStrictEqual(choices(b), ['A one *', 'B two but only on Mondays']);
  });

  test('another front-matter line that speaks of private hides the words', async () => {
    for (const added of ['Private: yes', '  private: yes', '- private', '**private**: yes', 'PRIVATE', '- Private : yes', 'private yes', 'Private - yes', 'private\uff1ayes', '(private): yes', '[private]: yes', '\u2022 private: yes', '\u200bprivate: yes', 'private\u200b: yes', '_private_: yes', '__private__: yes', 'private_: yes']) {
      const root = project({ 'CEO-1.md': file(1, {}, { 'Why it matters': 'SECRET' }).replace('private: no', 'private: no\n' + added).replace('Question 1?', 'SECRET?') });
      const a = (await readAsks(root)).asks[0];
      assert.deepStrictEqual([a.private, JSON.stringify(a).includes('SECRET')], [true, false], added);
    }
  });

  test('the word private in a short line or a title hides nothing', async () => {
    const root = project({ 'CEO-1.md': file(1, {}, { 'Why it matters': 'SAID' }).replace('short: a question', 'short: the private folder').replace('private: no', 'private: no\nprivate_note: x\nnote: keep private').replace('Question 1?', 'The private folder?') });
    const a = (await readAsks(root)).asks[0];
    assert.deepStrictEqual([a.private, a.question, a.why, a.short], [false, 'The private folder?', 'SAID', 'the private folder']);
  });

  test('why, waits, goes on and changes are read as written: no tag is taken out', async () => {
    const said = 'users <500 and price >20';
    const root = project({ 'CEO-1.md': file(1, {}, { 'Why it matters': said, 'Waits for it': said, 'Goes on without it': said, Changes: said }) });
    const a = (await readAsks(root)).asks[0];
    assert.deepStrictEqual([a.why, a.waits, a.goesOn, a.changes], [said, said, said, said]);
    const board = project(undefined, `## Decisions waiting\n\n- CEO-2: Which? Options: (A) x, (B) y. So what: ${said}.\n`);
    assert.strictEqual((await readAsks(board)).asks[0].why, said + '.');
  });

  test('only a plain "private: no" lets words through', async () => {
    const secret = { short: 'SECRET', request: 'SECRET', record: 'SECRET.md' };
    const parts = { 'Why it matters': 'SECRET', Options: '- A: SECRET\n- B: SECRET', Recommended: 'A: SECRET', 'For exactly': 'SECRET', Changes: 'SECRET' };
    for (const value of ['yes', 'No', 'perhaps', undefined]) {
      const a = await one(file(1, { ...secret, private: value }, parts).replace('Question 1?', 'SECRET?'));
      assert.ok(!JSON.stringify(a).includes('SECRET'), String(value));
      assert.deepStrictEqual([a.private, a.question, a.asked], [true, "A private question: see the CTO's window", '2026-12-20 10:00']);
      assert.strictEqual(a.state, value === 'yes' ? 'open' : 'unreadable', String(value));
    }
    // Given twice, the words stay hidden whatever the last line says.
    const twice = await one(file(1, secret, parts).replace('private: no', 'private: yes\nprivate: no').replace('Question 1?', 'SECRET?'));
    assert.deepStrictEqual([twice.state, twice.private, JSON.stringify(twice).includes('SECRET')], ['unreadable', true, false]);
  });

  test('what his yes covers, and his answer, are shown whole', async () => {
    const long = '/home/someone/' + 'y'.repeat(9000);
    const a = await one(file(1, { state: 'answered', closed: '2026-12-21 10:00' }, { 'For exactly': long, Answer: long }));
    assert.deepStrictEqual([a.forExactly, a.answer], [long, long]);
  });

  test('a fault leaves what he would answer unclear: the ask cannot be answered', async () => {
    const cases: [string, RegExp][] = [
      [file(1).replace('rev: 1', 'rev: 1\nrev: 2'), /rev is written twice/],
      [file(1) + '## Options\n- A: x\n', /Options is written twice/],
      [file(1) + '## Recommended\nB\n', /Recommended is written twice/],
      [file(1).replace('private: no', 'private: no\nprivate: no'), /private is written twice/],
      [file(1).replace('# Question 1?', '# Question 1?\n\n# Another?'), /second "# " line/],
      [file(1, {}, { 'Why it matters': '# Another?' }), /second "# " line/],
      [file(1, {}, { Options: '- A: One\n- A: Two' }), /same letter/],
      [file(1, {}, { Options: '- B: One\n- A: Two' }), /in order/],
      [file(1, {}, { Options: `- A: ${'y'.repeat(4001)}\n- B: Two` }), /longer than 4000/],
      [file(1).replace(/---\n# /, '# '), /no closing "---"/],
      [file(1, {}, { 'Goes on without it': '```\nnever closed' }), /never closed/],
    ];
    for (const [text, why] of cases) {
      const a = await one(text);
      assert.match(a.problem ?? '', why, String(why));
      assert.strictEqual(a.state, 'unreadable', String(why));
    }
    const many = await one(file(1, { rev: '0', type: 'poll', blocks: undefined, asked: undefined }));
    assert.strictEqual(many.problem, 'Its "type" is not one of decision, input or action. Its revision ("rev") is not a whole number from 1. And 2 more.');
  });

  test('what else the record lacks is a note: the ask stays open and answerable', async () => {
    const cases: [string, RegExp][] = [
      [file(1, { kind: undefined }), /"kind"/],
      [file(1, { kind: 'note' }), /"kind"/],
      [file(1, { short: undefined }), /"short"/],
      [file(1, { request: undefined }), /"request"/],
      [file(1, { blocks: 'maybe' }), /"blocks"/],
      [file(1, { asked: 'today' }), /"asked"/],
      [file(1, { closed: '2026-12-21 10:00' }), /open, but has a "closed"/],
      [file(1, {}, { Answer: 'A.' }), /open, but has an "Answer"/],
      [file(1, {}, { 'Waits for it': undefined }), /Missing: "Waits for it"/],
      [file(1, {}, { 'Waits for it': '' }), /"Waits for it" is empty/],
      [file(1).replace('## Why it matters\nIt does.\n', '') + '## Why it matters\nIt does.\n', /out of order/],
      [file(1) + '## Why it matters\nIt does.\n', /Why it matters is written twice/],
      [file(1) + '## Options\n- A: One\n- B: Two\n', /Options is written twice/],
      [file(1, {}, { Recommended: 'The first.' }), /names no letter/],
      [file(1, { type: 'input' }, { Options: '- A: One', Recommended: 'Nothing.' }), /list of options/],
      [file(1, { type: 'action' }, { Options: '- A: Go.', Recommended: 'Nothing.' }), /"A: Done\."/],
    ];
    for (const [text, why] of cases) {
      const a = await one(text);
      assert.match(a.problem ?? '', why, String(why));
      assert.strictEqual(a.state, 'open', String(why));
    }
    // A closed ask keeps its state whatever its fault.
    const old = await one(file(1, { state: 'answered', rev: '0' }));
    assert.strictEqual(old.state, 'answered');
    assert.match(old.problem ?? '', /revision.*"closed"/);
    assert.strictEqual((await one(file(1, { state: 'answered', closed: '2026-12-21 10:00' }, { Answer: 'A.' }))).problem, undefined);
    assert.deepStrictEqual(choices(await one(file(1, {}, { Options: '- A: Nothing.\n- B: Two' }))), ['A Nothing *', 'B Two']);
  });

  test('good forms that are no fault: a private action, a recommendation of nothing, a private one', async () => {
    const fine = async (text: string) => {
      const a = await one(text);
      assert.deepStrictEqual([a.state, a.problem], ['open', undefined]);
      return a;
    };
    await fine(file(1, { type: 'action', private: 'yes' }, { Options: '- A: Private.', Recommended: undefined }));
    await fine(file(1, {}, { Recommended: 'Nothing.' }));
    await fine(file(1, { private: 'yes' }, { Recommended: 'Private.' }));
    for (const said of ['B - why', 'B. why', '- B: why', 'B \u2014 why', '(B)']) {
      assert.deepStrictEqual(choices(await fine(file(1, {}, { Recommended: said }))), ['A One', 'B Two *'], said);
    }
    assert.match((await one(file(1, {}, { Recommended: 'C - why' }))).problem ?? '', /recommends C/);
  });

  test('every word of a file is placed or handed on, and is in the print', async () => {
    const base = await one(file(1));
    assert.deepStrictEqual(base.more, []);
    const full = file(1, {}, { 'For exactly (branch, commit)': 'main at <head>', Note: '' })
      .replace('# Question 1?', 'Before the title.\n# Question 1?\nand its second line?\n\nA paragraph\n### with a heading');
    const a = await one(full);
    assert.strictEqual(a.question, 'Question 1? and its second line?');
    assert.deepStrictEqual(a.more, [
      { text: 'Before the title.\n\nA paragraph\n### with a heading' },
      { name: 'For exactly (branch, commit)', text: 'main at <head>' },
      { name: 'Note', text: '' },
    ]);
    const print = (x: Ask) => x.print.split('.');
    assert.notStrictEqual(print(a)[0], print(base)[0]);
    assert.notStrictEqual(print(await one(full.replace('<head>', '<tail>')))[4], print(a)[4]);
    // Words in Options that are no option, an input's list, and a second part with other words.
    const b = await one(file(1, {}, { Options: '<!-- keep -->\n- A: One\n- B: Two' }));
    assert.deepStrictEqual([b.state, b.more], ['open', [{ name: 'Options', text: '<!-- keep -->' }]]);
    const c = await one(file(1, { type: 'input' }, { Options: 'Your own words, or a date.', Recommended: 'Nothing.' }));
    assert.deepStrictEqual(c.more, [{ name: 'Options', text: 'Your own words, or a date.' }]);
    const d = await one(file(1) + '## Why it matters\nOther.\n');
    assert.deepStrictEqual(d.more, [{ name: 'Why it matters', text: 'Other.' }]);
    assert.deepStrictEqual((await one(file(1, { private: 'yes' }, { Note: 'SECRET' }))).more, []);
  });

  test('a fence of any length, or of tildes, hides its "## " from the parts', async () => {
    for (const [open, inside, close] of [['````', '```', '````'], ['~~~~', '~~~', '~~~~~'], ['~~~', '```', '~~~']]) {
      const text = [open, inside, '## Answer', '# not a title', close].join('\n');
      const a = await one(file(1, {}, { 'For exactly': text }));
      assert.deepStrictEqual([a.forExactly, a.answer, a.problem, a.more], [text, undefined, undefined, []], open);
    }
  });

  test('what he answers to is shown as written', async () => {
    const options = '- A: delete C:\\a\\x\n- B: delete D:\\b\\x\n- C: count < 5 or age > 3 days\n- D: keep <board>/x and **/*.log, 2 ** 3 and __init__\n- E: **Yes** to `a **b** c`';
    const a = await one(file(1, {}, { Options: options, Recommended: 'A: C:\\a is <old>.' }).replace('Question 1?', 'Keep <board>/x in /home/someone/y?'));
    assert.deepStrictEqual(a.options.map((o) => o.words), ['delete C:\\a\\x', 'delete D:\\b\\x', 'count < 5 or age > 3 days', 'keep <board>/x and **/*.log, 2 ** 3 and __init__', 'Yes to a **b** c']);
    assert.deepStrictEqual([a.question, a.recommended], ['Keep <board>/x in /home/someone/y?', 'A: C:\\a is <old>.']);
    const long = 'z'.repeat(3000);
    assert.strictEqual((await one(file(1, {}, { Options: `- A: ${long}\n- B: Two` }))).options[0].words, long);
    const [b] = await bullet(`- CEO-1: Is <x> under ${long}? Options: (A) delete C:\\a\\x, (B) delete D:\\b\\x.`);
    assert.deepStrictEqual([b.question, b.options.map((o) => o.words)], [`Is <x> under ${long}?`, ['delete C:\\a\\x', 'delete D:\\b\\x']]);
  });

  test("an option's lines, and the question, are hashed as they stand", async () => {
    const print = async (text: string) => (await one(text)).print.split('.');
    const [two, joined] = [await one(file(1, {}, { Options: '- A: One\n  more\n- B: Two' })), await one(file(1, {}, { Options: '- A: One more\n- B: Two' }))];
    assert.deepStrictEqual(two.options, joined.options);
    assert.notStrictEqual(two.print.split('.')[1], joined.print.split('.')[1]);
    const marked = file(1).replace('Question 1?', 'May `x` go?');
    const bare = file(1).replace('Question 1?', 'May x go?');
    assert.strictEqual((await one(marked)).question, (await one(bare)).question);
    assert.notStrictEqual((await print(marked))[0], (await print(bare))[0]);
  });

  test("a bullet's print is over all of it, its action and every label too", async () => {
    const of = async (row: string) => (await bullet(row))[0];
    for (const [a, b] of [
      ['- CEO-1 (action): Delete it. Recommended: delete it. So what: large.', '- CEO-1 (action): Delete it. Recommended: delete it. So what: small.'],
      ['- CEO-1: May it? Options: yes, or no. So what: large.', '- CEO-1 (PR 9): May it? Options: yes, or no. So what: large.'],
    ]) {
      const [x, y] = [(await of(a)).print.split('.'), (await of(b)).print.split('.')];
      assert.deepStrictEqual(x.map((p, i) => p !== y[i]), [false, false, false, false, true], a);
    }
    const act = (await of('- CEO-1 (action): Delete it.')).print;
    assert.notStrictEqual((await of('- CEO-1 (action): Delete `it`.')).print.split('.')[0], act.split('.')[0]);
  });

  test("a bullet's labels in any order, its bracket, and nothing after a blank line", async () => {
    const [a] = await bullet('- CEO-1 (PR 9): May it? So what: it is large. Recommended: B. Options: (A) one, (B) two.', '', '  A paragraph of its own.');
    assert.deepStrictEqual([a.state, a.question, choices(a), a.why, a.recommended], ['open', 'May it?', ['A one', 'B two *'], 'it is large.', 'B.']);
    assert.deepStrictEqual(a.more, [{ name: 'In brackets', text: 'PR 9' }]);
    assert.match((await bullet('- CEO-1: May it? Options: (A) x, (B) y. Options: (A) z, (B) w.'))[0].problem ?? '', /twice/);
    const [b] = await bullet('- CEO-1: May it? Options: pick one, (A) x, (B) y.');
    assert.deepStrictEqual(b.more, [{ name: 'Options', text: 'pick one,' }]);
  });

  test('runs of marks in a bullet slow nothing', async () => {
    for (const mark of ['[', '<', '![', '*', ';']) {
      const run = mark.repeat(60_000 / mark.length);
      const root = project(undefined, `## Decisions waiting\n- CEO-1: May ${run} it? Options: (A) x ${run}, (B) y. Recommended: ${run}. So what: ${run}\n`);
      const from = performance.now();
      assert.strictEqual((await readAsks(root)).asks.length, 1);
      const took = performance.now() - from;
      assert.ok(took < 1000, `${mark} ${Math.round(took)} ms`);
    }
  });

  test('a file named almost like an ask is listed by its name and takes no ID', async () => {
    const root = project({ 'CEO-1.md': file(1), 'CEO-01.md': file(1), 'CEO-0.md': file(1), 'ceo-2.md': file(2), 'CEO-3.MD': file(3), 'CEO-4.md.bak': 'x' });
    const { asks } = await readAsks(root);
    assert.deepStrictEqual(asks.map((a) => [a.id, a.state]), [
      ['CEO-1', 'open'], ['CEO-0.md', 'unreadable'], ['CEO-01.md', 'unreadable'], ['CEO-3.MD', 'unreadable'], ['ceo-2.md', 'unreadable'],
    ].sort(([a], [b]) => (a === 'CEO-1' ? -1 : b === 'CEO-1' ? 1 : a.localeCompare(b))));
    assert.ok(asks.slice(1).every((a) => a.question === '' && /not CEO-<number>\.md/.test(a.problem ?? '')));
  });

  test('a bullet: lettered options of an action stay, and only a mark at an option\'s start is a letter', async () => {
    const [a] = await bullet('- CEO-1 (action): Do it how? Options: (A) by hand, (B) by script. Recommended: B.');
    assert.deepStrictEqual([a.type, choices(a)], ['action', ['A by hand', 'B by script *']]);
    const [b] = await bullet('- CEO-1: Which? Options: (A) keep lane (B) open, (C) stop it.');
    assert.deepStrictEqual(choices(b), ['A keep lane (B) open', 'C stop it']);
    assert.match(b.problem ?? '', /in order/);
    const [c] = await bullet('- CEO-1: Which? Options: (A) keep `, (B) x` as it is, or (B) drop it.');
    assert.deepStrictEqual([c.problem, choices(c)], [undefined, ['A keep , (B) x as it is', 'B drop it']]);
    assert.match((await bullet('- CEO-1: Which? Options: (B) one, (C) two.'))[0].problem ?? '', /in order/);
    assert.match((await bullet('- CEO-1: Which? Options: (A) one, (A) two.'))[0].problem ?? '', /in order/);
    assert.match((await bullet('- CEO-1: Which? Options: (A) one (B) two.'))[0].problem ?? '', /told apart/);
    const [d] = await bullet('- CEO-1: Which? Options: (A) a board branch, (B) a board branch of its own. Recommended: a board branch of the sort.');
    const [e] = await bullet('- CEO-1: Which? Options: the branch, or the branch. Recommended: the branch.');
    assert.deepStrictEqual([d.options.filter((o) => o.recommended).length <= 1, e.options.map((o) => o.recommended)], [true, [false, false]]);
  });

  test('a bullet: an option may start after a sentence, keeps its stops, and is advised by its first', async () => {
    const [a] = await bullet('- CEO-1: Which? Options: (A) Yes, for the trial. It starts on Friday and ends on Sunday. (B) No, leave it! (C) Ask? (D) Wait. Recommended: Yes, for the trial.');
    assert.deepStrictEqual([a.problem, choices(a)], [undefined, ['A Yes, for the trial. It starts on Friday and ends on Sunday. *', 'B No, leave it!', 'C Ask?', 'D Wait']]);
    assert.match((await bullet('- CEO-1: Which? Options: (A) one. (C) two.'))[0].problem ?? '', /in order/);
  });

  test('a bullet: a letter only spoken of after a sentence is no option', async () => {
    for (const offered of ['(A) Keep it, (B) Drop it. (C) was ruled out.', '(A) Merge it. (B) would then need a second review.', '(A) Merge it! (B) **would** wait.']) {
      const [a] = await bullet(`- CEO-1: Which? Options: ${offered}`);
      assert.match(a.problem ?? '', /told apart/, offered);
    }
    for (const opens of ['**No**, leave it', '2 more runs', '"Later"', '`main` only']) {
      const [a] = await bullet(`- CEO-1: Which? Options: (A) Yes. (B) ${opens}.`);
      assert.deepStrictEqual([a.problem, a.options.length], [undefined, 2], opens);
    }
  });

  test('a long run of spaces slows nothing', async () => {
    const gap = ' '.repeat(60_000);
    const root = project(undefined, `## Decisions waiting\n- CEO-1: May it? Options: (A) one${gap}more, (B) two. Recommended: one${gap}more.\n`);
    const other = project({ 'CEO-1.md': file(1, {}, { Options: `- A: one${gap}more\n- B: two` }).replace('Question 1?', `Question${gap}1?`) });
    for (const where of [root, other]) {
      const from = performance.now();
      assert.strictEqual((await readAsks(where)).asks.length, 1);
      const took = performance.now() - from;
      assert.ok(took < 1000, `${Math.round(took)} ms`);
    }
  });

  test('"brought back:" is read where a bullet opens with it, at the highest revision, a private one too', async () => {
    const changes = (text: string, fields: Record<string, string> = {}) => readAsks(project({ 'CEO-1.md': file(1, { rev: '4', ...fields }, { Changes: text }) })).then((r) => r.asks[0]);
    const bullets = '- r4 (2026-12-27 10:00): reworded.\n- r3 (2026-12-26 10:00): brought back: the plan returned.\n  It had been withdrawn.\n- r2: brought back: once.';
    assert.strictEqual((await changes(bullets)).broughtBack, 3);
    assert.strictEqual((await changes('- r2 (2026-12-20 10:00): brought back: asked for.\n  - it had ended\n- r1: first')).changes, 'r2 (2026-12-20 10:00): brought back: asked for.\n  - it had ended\nr1: first', 'no stray dash after "What changed:"');
    assert.strictEqual((await changes('- r4: brought back: no time written.')).broughtBack, 4);
    assert.strictEqual((await changes('- r3: the colour was brought back to blue.')).broughtBack, undefined);
    assert.strictEqual((await changes('- r3: reworded.\n  - r3: brought back: in an indented line.')).broughtBack, undefined);
    const hidden = await changes('- r3 (2026-12-27 10:00): brought back: Private.', { private: 'yes' });
    assert.deepStrictEqual([hidden.broughtBack, hidden.changes], [3, undefined]);
  });

  test('the fingerprint of "## Changes" moves with that part alone, and is not in the print', async () => {
    const one = async (parts: Record<string, string>) => (await readAsks(project({ 'CEO-1.md': file(1, { private: 'yes' }, parts) }))).asks[0];
    const [a, b] = [await one({ Changes: '- r1: a word.' }), await one({ Changes: '- r1: another.' })];
    assert.notStrictEqual(a.changesPrint, b.changesPrint);
    assert.strictEqual(a.print, b.print);
    assert.match(a.changesPrint ?? '', /^[0-9a-f]{64}$/);
  });

  test('a folder of asks that cannot be listed says so, and is not an empty one', async () => {
    const root = project({ 'CEO-1.md': file(1) });
    const real = fs.promises.readdir;
    fs.promises.readdir = (() => Promise.reject(new Error('no'))) as unknown as typeof real;
    try {
      assert.deepStrictEqual(await readAsks(root), { from: 'files', asks: [], unlisted: true });
    } finally {
      fs.promises.readdir = real;
    }
  });

  test('the IDs a text names', () => {
    assert.deepStrictEqual(namesAsk('Waits on CEO-3 r2, CEO-31 and (CEO-4). CEO-3.'), ['CEO-3', 'CEO-31', 'CEO-4']);
    assert.deepStrictEqual(namesAsk('CEO-31'), ['CEO-31']);
    assert.deepStrictEqual(namesAsk('XCEO-3 CEO-3a CEO-3-old board/decisions/asks/CEO-3.md CEO-3.md x\\CEO-3 CEO-0'), []);
  });
});
