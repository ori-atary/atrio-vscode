// The page of a request through the extension and its webview script: opened by its number, drawn in jsdom, the ways
// to it and back. Made-up files only.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { FakePanel, Uri, context, host } from './fakeVscode';
import { cleanup } from '../helpers';
import { requestWorld } from '../requestWorld';
import type { PanelApi } from '../../src/extension';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');
const media = (f: string) => fs.readFileSync(path.join(EXT, 'media', f), 'utf8');

function page() {
  const posted: Record<string, unknown>[] = [];
  const errors: string[] = [];
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { runScripts: 'outside-only' });
  const w = dom.window as unknown as Record<string, unknown> & { eval(s: string): unknown; addEventListener: Window['addEventListener'] };
  w.acquireVsCodeApi = () => ({ postMessage: (m: unknown) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined });
  w.addEventListener('error', (e: ErrorEvent) => errors.push(String(e.error?.stack ?? e.message)));
  w.eval(media('common.js') + '\n;\n' + media('main.js'));
  const doc = dom.window.document;
  return {
    doc,
    posted,
    errors,
    send: (m: unknown) => dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: JSON.parse(JSON.stringify(m)) })),
    text: () => doc.getElementById('app')?.textContent ?? '',
    buttons: (label: string | RegExp) => [...doc.querySelectorAll('button')].filter((b) => (typeof label === 'string' ? b.textContent === label : label.test(b.textContent ?? ''))),
  };
}

suite('the page of a request', function () {
  this.timeout(300_000);
  let world: { workspace: string; machine: string };
  let api: PanelApi;
  let ctx: ReturnType<typeof context>;
  let panel: FakePanel;

  const until = async (cond: () => boolean) => {
    const end = Date.now() + 60_000;
    while (!cond()) {
      assert.ok(Date.now() < end, 'timed out');
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  /** What the view asked for, carried to the extension, and the page it then gets, drawn. */
  const go = async (ask: Record<string, unknown>) => {
    const tab = ask.tab as string;
    panel.webview.send(ask);
    const of = () => (tab.startsWith('request:') ? api.mainRequestPage() : tab.startsWith('agent:') ? api.mainAgentPage() : undefined);
    await until(() => api.mainTab() === tab && (!/^(agent|request):/.test(tab) || of()?.tab === tab));
    const p = page();
    p.send({ type: 'data', data: api.mainData(), tab, focus: api.mainFocus() });
    if (of()) {
      p.send({ type: tab.startsWith('agent:') ? 'agentPage' : 'requestPage', data: of() });
    }
    assert.deepStrictEqual(p.errors, []);
    return p;
  };
  const open = (tab: string) => go({ type: 'openTab', tab });
  const press = async (p: ReturnType<typeof page>, label: string | RegExp) => {
    const [b] = p.buttons(label);
    assert.ok(b, 'a button ' + label + ' in ' + p.text());
    p.posted.length = 0;
    (b as HTMLElement).click();
    const ask = p.posted.find((m) => m.type === 'openTab') ?? p.posted.find((m) => m.type === 'tabShown' && /^(agent|request):/.test(m.tab as string));
    assert.ok(ask, JSON.stringify(p.posted));
    return go({ ...ask, type: 'openTab' });
  };

  suiteSetup(async () => {
    world = requestWorld(Date.now());
    host.reset();
    host.workspaceFolders = [{ uri: Uri.file(world.workspace), name: 'sample', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': world.machine };
    host.panels = [];
    host.trusted = true;
    ctx = context(EXT);
    api = (await ext.activate(ctx as never)) as PanelApi;
    await api.refresh();
    await require('vscode').commands.executeCommand('atrio.openMap');
    panel = host.panels[host.panels.length - 1] as FakePanel;
  });

  suiteTeardown(() => {
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
    cleanup(world.workspace, world.machine);
  });

  test('its head, his words, who works on it, its asks, its records', async () => {
    const p = await open('request:9');
    assert.strictEqual(p.doc.querySelector('.page h1')?.textContent, 'Request 9');
    assert.strictEqual(p.doc.querySelector('.page .stage')?.textContent, 'in work');
    assert.ok(p.text().includes('asked on 14 Dec 2026'));
    assert.match(p.doc.querySelector('blockquote')?.textContent ?? '', /send the whole board/);
    assert.deepStrictEqual([...p.doc.querySelectorAll('.page h3')].map((x) => x.textContent), ['What was asked', 'Why', 'Done when', 'Result', 'Who works on it now', 'Asks', 'Closed (1)', 'Briefs and records']);
    assert.ok(p.text().includes('Nothing yet.'));
    assert.strictEqual(p.doc.querySelectorAll('.req-lanes > li').length, 2);
    assert.match(p.text(), /worker: Lane E1: the export command \u00b7 (\w+: )?Run the export tests/);
    assert.match(p.doc.querySelectorAll('.req-lanes > li')[1].textContent ?? '', /Lane E2: the docs page.*inferred|inferred.*Run the export tests/);
    assert.ok(!(p.doc.querySelector('details[data-fold]') as HTMLDetailsElement).open);
    assert.ok(p.doc.querySelector('.tabs')?.textContent?.includes('Request 9'));
    p.posted.length = 0;
    (p.buttons('the request\'s record')[0] as HTMLElement).click();
    assert.deepStrictEqual(p.posted, [{ type: 'open', src: { file: 'board/decisions/requests/9.md', line: 10 } }]);
  });

  test('no file: what the backlog says, and one line that says so', async () => {
    const p = await open('request:7');
    assert.ok(p.text().includes('This request has no page of its own yet; this is what the backlog says.'));
    assert.strictEqual(p.doc.querySelector('.req-title')?.textContent, 'First value in ten minutes');
    assert.deepStrictEqual([...p.doc.querySelectorAll('.page h3')].map((x) => x.textContent), ['What the backlog says', 'Who works on it now', 'Briefs and records']);
    assert.ok(p.text().includes('a sample a new user runs.'));
    assert.ok(!p.text().includes('What was asked') && !p.text().includes('Result'));
  });

  test('private: its number, state, and that its words are private', async () => {
    const p = await open('request:3');
    assert.ok(p.text().includes('Its words are private.') && p.text().includes('waiting'));
    assert.ok(!/SECRET/.test(p.text() + JSON.stringify(api.mainRequestPage())));
  });

  test('a worker\'s page to its request and back; an inferred tie says so', async () => {
    const worker = await open('agent:tl:toolu_w2');
    assert.strictEqual(worker.doc.querySelector('.agent-requests')?.textContent, 'Works on request 9');
    const request = await press(worker, 'request 9');
    assert.strictEqual(request.doc.querySelector('.page h1')?.textContent, 'Request 9');
    const back = await press(request, /^worker: Lane E1: the export command$/);
    assert.strictEqual(back.doc.querySelector('.agent-title')?.textContent?.includes('Lane E1: the export command'), true);
    const titled = await open('agent:tl:toolu_w3');
    assert.strictEqual(titled.doc.querySelector('.agent-requests')?.textContent, 'Works on request 9inferred, request 7inferred');
  });

  test('the ways to it: an ask\'s card and a Board card\'s number; from the request back to the ask', async () => {
    const ceo = await open('ceo');
    const card = await press(ceo, 'Request 9');
    assert.strictEqual(card.doc.querySelector('.page h1')?.textContent, 'Request 9');
    const board = await open('board');
    const number = board.doc.querySelector('.bcard[data-key="row:7"] .breq') as HTMLElement;
    assert.ok(number);
    assert.strictEqual(number.parentElement?.closest('button'), null, 'no button inside a button');
    board.posted.length = 0;
    number.click();
    assert.deepStrictEqual(board.posted, [{ type: 'tabShown', tab: 'request:7' }]);
    const request = await open('request:9');
    const asked = await press(request, 'CEO-1');
    assert.strictEqual((asked.doc.activeElement as HTMLElement).dataset.ask, 'CEO-1');
  });

  test('the heading says "now" only while something runs, and "worked" once done; a lane with no line says so', async () => {
    const p = await open('request:9');
    const data = api.mainRequestPage()!;
    const headings = (d: object) => {
      p.send({ type: 'requestPage', data: d });
      return [...p.doc.querySelectorAll('.page h3')].map((x) => x.textContent);
    };
    assert.ok(p.text().includes('state not read'));
    assert.ok(headings(data).includes('Who works on it now'));
    assert.ok(headings({ ...data, lanes: data.lanes.map((l) => ({ ...l, workers: [{ short: 'a1b2c3d4' }] })) }).includes('Lanes and workers'));
    for (const state of ['done', 'dropped']) {
      assert.ok(headings({ ...data, record: { ...data.record, state } }).includes('Who worked on it'), state);
    }
    p.send({ type: 'requestPage', data: { ...data, record: { state: 'unreadable', unopened: true, private: true, src: data.record!.src }, private: true, lanes: [], asks: [], briefs: [] } });
    assert.strictEqual(p.doc.querySelector('.page')?.textContent, 'Request 9its record cannot be read');
  });

  test('a reviewer\'s page says it reviews work on a request, inferred', async () => {
    const p = await open('agent:tl:toolu_w5');
    assert.strictEqual(p.doc.querySelector('.agent-requests')?.textContent, 'Reviews work on request 12inferred');
    const worker = await open('agent:tl:toolu_w4');
    assert.strictEqual(worker.doc.querySelector('.agent-requests')?.textContent, 'Works on request 21');
  });

  test('a tab that names no number is not opened', async () => {
    for (const tab of ['request:0', 'request:../9', 'request:12345678', 'request:9a', 'request:']) {
      panel.webview.send({ type: 'openTab', tab });
      await new Promise((r) => setTimeout(r, 30));
      assert.notStrictEqual(api.mainTab(), tab);
    }
  });
});
