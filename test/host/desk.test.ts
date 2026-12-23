// The desk's wiring: a view's messages reach the stored answers, both views redraw, the box and the clipboard are VS
// Code's, and the three places that count what waits agree. The desk's own rules are in test/unit/desk.test.ts.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { FakeView, Uri, context, host } from './fakeVscode';
import { cleanup, tmp } from '../helpers';
import type { PanelApi } from '../../src/extension';
import type { ViewData } from '../../src/views/viewModel';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');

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
