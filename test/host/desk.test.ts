// The desk's wiring: a view's messages reach the stored answers, both views redraw, the box and the clipboard are VS
// Code's, and the three places that count what waits agree. The desk's own rules are in test/unit/desk.test.ts.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { FakeView, Uri, context, host } from './fakeVscode';
import { cleanup, tmp } from '../helpers';
import type { PanelApi } from '../../src/extension';
import type { ViewData } from '../../src/views/viewModel';
import type { Memory } from '../../src/data/since';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { statusText } = require('../../src/views/statusBar') as typeof import('../../src/views/statusBar');

const until = async (cond: () => boolean, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(cond(), 'it did not come about');
};

suite('host: the desk', function () {
  this.timeout(90_000);
  let root: string;
  let api: PanelApi;
  let ctx: ReturnType<typeof context>;
  const sidebar = new FakeView();

  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };

  suiteSetup(async () => {
    root = tmp('desk-host');
    put('.claude/roleopt.json', '{"roles":{"demo-cto":{}}}');
    put('board/BOARD.md', '# Board\n\n## Decisions waiting\n\n- May we buy the thing?\n');
    for (const n of [1, 2]) {
      put(
        `board/decisions/asks/CEO-${n}.md`,
        `---\nkind: ask\nid: CEO-${n}\nrev: 1\ntype: decision\nstate: open\nrequest: none\nblocks: no\nprivate: no\nasked: 2026-12-20 10:00\n---\n# Which ${n}?\n## Why it matters\nIt does.\n## Options\n- A: One\n- B: Two\n## Recommended\nA: first.\n## Waits for it\nNothing.\n## Goes on without it\nAll.\n`,
      );
    }
    host.workspaceFolders = [{ uri: Uri.file(root), name: 'desk', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': path.join(root, 'none') };
    host.panels = [];
    host.statusItems = [];
    host.log = [];
    host.trusted = false;
    host.clipboard = '';
    host.reset();
    ctx = context(EXT);
    api = await ext.activate(ctx as never);
    host.viewProviders.get('atrio.sidebar')?.resolveWebviewView(sidebar);
    api.openTab('ceo');
  });

  suiteTeardown(() => {
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
    host.trusted = true;
    cleanup(root);
  });

  const posted = (v: { posted: unknown[] }) => (v.posted.filter((m) => (m as { type?: string }).type === 'data').pop() as { data: ViewData }).data;
  const tab = () => host.panels[0].webview;

  test('the counts agree in the tab, the sidebar and the status bar', () => {
    // The views add the desk's asks to the listed needs they are sent.
    assert.strictEqual(api.mainData()?.waitingTotal, 1);
    assert.strictEqual(api.sidebarData()?.waitingTotal, 1);
    assert.strictEqual(api.sidebarData()?.desk?.open.length, 2);
    assert.match(api.statusText() ?? '', /\$\(bell\) 3$/);
  });

  test('Commit in one view shows in both; Submit copies after the box; Take back', async () => {
    const print = api.sidebarData()?.desk?.open[0].print as string;
    sidebar.webview.send({ type: 'commitAnswer', id: 'CEO-1', print, choice: 1 });
    await until(() => posted(sidebar.webview).desk?.ready === 1 && posted(tab()).desk?.ready === 1);
    assert.strictEqual(posted(tab()).desk?.open[0].mark?.choice, 'B: Two');
    assert.match(api.statusText() ?? '', /\$\(bell\) 2 {2}\| {2}1 answer ready to submit$/);

    host.buttonAnswers = ['Copy'];
    tab().send({ type: 'submitAnswers' });
    await until(() => posted(sidebar.webview).desk?.submitted === 1);
    assert.strictEqual(host.clipboard, 'CEO answers (demo): 1 of 2 open\nCEO-1 r1: B');
    const box = host.prompts.find((p) => p.detail);
    assert.ok(box?.detail?.endsWith(host.clipboard));
    assert.strictEqual(box?.modal, true, 'nothing else can be pressed while the message is read');
    assert.ok(host.prompts.some((p) => /window and press Enter.*not known/.test(p.message)));

    host.clipboard = '';
    host.buttonAnswers = [undefined];
    tab().send({ type: 'copyAnswersAgain' });
    await until(() => host.prompts.filter((p) => p.detail).length === 2);
    assert.strictEqual(host.clipboard, '');

    // A long message opens as a document of the panel's own: read-only, and nothing to save.
    sidebar.webview.send({ type: 'commitAnswer', id: 'CEO-2', print, choice: 0, words: 'line\n'.repeat(40) });
    await until(() => host.prompts.some((p) => /question changed/.test(p.message)));
    const other = api.sidebarData()?.desk?.open[1].print as string;
    sidebar.webview.send({ type: 'commitAnswer', id: 'CEO-2', print: other, choice: 0, words: 'line\n'.repeat(40) });
    await until(() => posted(tab()).desk?.ready === 1);
    host.buttonAnswers = ['Read it whole'];
    host.shownDocs = [];
    tab().send({ type: 'submitAnswers' });
    await until(() => host.shownDocs.length === 1);
    assert.match(host.shownDocs[0].file, /answers-1\.txt$/);
    assert.strictEqual(host.clipboard, '');

    put('board/decisions/asks/CEO-3.md', 'nonsense');
    await api.refresh();
    assert.match(api.statusText() ?? '', /\$\(bell\) \d+ {2}\| {2}1 ask cannot be read/);

    tab().send({ type: 'takeBack', id: 'CEO-1' });
    await until(() => !posted(tab()).desk?.open[0].mark);
    assert.ok(!host.log.join('\n').includes(print), 'no print in the log');
  });
});

suite('host: what moved since the last look', function () {
  this.timeout(90_000);
  let root: string;
  let api: PanelApi;
  let ctx: ReturnType<typeof context>;
  let sidebar: FakeView;

  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  const ask = (n: number, state = 'open', rev = 1, changes?: string) =>
    put(
      `board/decisions/asks/CEO-${n}.md`,
      `---\nkind: ask\nid: CEO-${n}\nrev: ${rev}\ntype: decision\nstate: ${state}\nrequest: none\nblocks: no\nprivate: no\nasked: 2026-12-20 10:00\n${state === 'open' ? '' : 'closed: 2026-12-26 09:00\n'}---\n# Which ${n}?\n## Options\n- A: One\n- B: Two\n## Recommended\nA: first.\n${changes ? `## Changes\n${changes}\n` : ''}${state === 'open' ? '' : '## Answer\nNot needed now.\n'}`,
    );
  const start = async () => {
    host.statusItems = [];
    host.panels = [];
    api = await ext.activate(ctx as never);
    sidebar = new FakeView();
    host.viewProviders.get('atrio.sidebar')?.resolveWebviewView(sidebar);
  };
  const stop = () => {
    for (const d of ctx.subscriptions.splice(0)) {
      d.dispose();
    }
  };

  suiteSetup(async () => {
    root = tmp('since-host');
    put('.claude/roleopt.json', '{"roles":{"demo-cto":{}}}');
    put('board/BOARD.md', '# Board\n');
    [1, 2, 3].forEach((n) => ask(n));
    host.workspaceFolders = [{ uri: Uri.file(root), name: 'since', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': path.join(root, 'none') };
    host.trusted = false;
    host.reset();
    ctx = context(EXT);
    await start();
  });

  suiteTeardown(() => {
    stop();
    host.trusted = true;
    cleanup(root);
  });

  const desk = () => (sidebar.webview.posted.filter((m) => (m as { type?: string }).type === 'data').pop() as { data: ViewData }).data.desk!;
  const marks = () => desk().open.map((c) => c.since);
  const press = (id: string) => {
    const c = desk().open.find((x) => x.id === id)!;
    return { id, rev: c.rev, print: c.print };
  };
  /** The marks the CEO page was last sent. */
  const onPage = () => (host.panels[0].webview.posted.filter((m) => (m as { type?: string }).type === 'data').pop() as { data: ViewData }).data.desk!.open.map((c) => c.since);
  const tooltip = () => (host.statusItems[0].tooltip as { value: string }).value;

  test('the first meeting marks nothing; what moves is marked in the first view drawn, and counted', async () => {
    assert.deepStrictEqual(marks(), [undefined, undefined, undefined]);
    assert.doesNotMatch(api.statusText() ?? '', /change/);
    ask(1, 'open', 2);
    ask(3, 'withdrawn');
    ask(4);
    await api.refresh();
    assert.deepStrictEqual(marks(), ['changed', undefined, 'new'], 'noted before the view drew');
    assert.deepStrictEqual(desk().dropped.map((d) => [d.id, d.how, d.why]), [['CEO-3', 'withdrawn', 'Not needed now.']]);
    assert.match(api.statusText() ?? '', /\$\(bell\) 3 {2}\| {2}3 changes$/);
    assert.match(tooltip(), /Since you last looked: CEO-1 changed, CEO-4 new, CEO-3 dropped\./);
    // The bar of a machine with a role window is put together on another path.
    const snap = api.snapshot()!;
    const seated = { ...snap, roles: [{ ...snap.roles[0], sessionId: 'made-up' }] };
    const looked = ctx.workspaceState.get<Record<string, Memory>>('atrio.lastLook')![snap.project.root];
    assert.match(statusText(seated, 55, {}, { memory: looked }), /\$\(bell\) 3 {2}\| {2}3 changes$/);
  });

  test('the same after a reload, with what changed while the window was closed', async () => {
    stop();
    ask(2, 'open', 2);
    await start();
    assert.deepStrictEqual(marks(), ['changed', 'changed', 'new']);
    assert.deepStrictEqual(desk().dropped.map((d) => d.id), ['CEO-3']);
    api.openTab('ceo');
    assert.deepStrictEqual(onPage(), ['changed', 'changed', 'new']);
  });

  test('the presses: a stale or odd one changes nothing; committing is a look; the dropped line is its own', async () => {
    sidebar.webview.send({ type: 'sawAsk', ...press('CEO-1'), rev: 1 });
    sidebar.webview.send({ type: 'sawAll', asks: 'all' });
    sidebar.webview.send({ type: 'sawDropped', ids: ['CEO-9'] });
    sidebar.webview.send({ type: 'sawAsk', ...press('CEO-1') });
    await until(() => desk().since.changed === 1);
    assert.deepStrictEqual(marks(), [undefined, 'changed', 'new']);
    assert.deepStrictEqual(onPage(), marks(), 'the page is drawn again after a look');
    assert.strictEqual(desk().dropped.length, 1);
    sidebar.webview.send({ type: 'commitAnswer', id: 'CEO-2', print: press('CEO-2').print, choice: 0 });
    await until(() => desk().since.changed === 0 && desk().ready === 1);
    assert.match(api.statusText() ?? '', /\| {2}2 changes/);
    sidebar.webview.send({ type: 'sawAll', asks: [press('CEO-4')] });
    await until(() => desk().since.new === 0);
    assert.match(api.statusText() ?? '', /\| {2}1 change(?!s)/);
    sidebar.webview.send({ type: 'sawDropped', ids: ['CEO-3'] });
    // Still sent, so that it stays in sight, but no longer counted.
    await until(() => !!desk().dropped[0]?.seen);
    assert.doesNotMatch(api.statusText() ?? '', /change/);
    assert.doesNotMatch(tooltip(), /Since you last looked/);
  });

  test('closed and open again while running: the committed answer is held and the ask is back, over a reload too', async () => {
    ask(2, 'answered', 2);
    await api.refresh();
    ask(2, 'open', 2);
    await api.refresh();
    const card = () => desk().open.find((c) => c.id === 'CEO-2')!;
    const reopened = 'This question was closed after you answered, and is open again.';
    assert.deepStrictEqual([card().since, card().mark?.state, card().mark?.held], ['back', 'held', reopened]);
    stop();
    await start();
    assert.deepStrictEqual([card().since, card().mark?.held], ['back', reopened]);
  });

  test('a reading that changes nothing on the screen still ends an answer given while the one before was built', async () => {
    ask(4, 'answered');
    await api.refresh();
    // As the storage would hold it: committed while that reading was in hand, so it did not end it.
    const project = api.snapshot()!.project.root;
    const all = ctx.workspaceState.get<Record<string, { answers: Record<string, unknown> }>>('atrio.answers')!;
    const entry = () => ctx.workspaceState.get<typeof all>('atrio.answers')![project].answers['CEO-4'] as { ended?: true };
    all[project].answers['CEO-4'] = { answer: { id: 'CEO-4', rev: 1, letter: 'A' }, seen: { rev: 1, print: 'p', question: 'Which 4?', from: 'files' }, at: Date.now() };
    assert.strictEqual(entry().ended, undefined);
    await api.refresh();
    assert.strictEqual(entry().ended, true);
  });

  test('the CEO\'s own project files are never written', () => {
    assert.deepStrictEqual(fs.readdirSync(path.join(root, 'board')).sort(), ['BOARD.md', 'decisions']);
  });
});
