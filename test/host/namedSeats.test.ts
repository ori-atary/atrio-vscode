// A named Team Lead is seated and the plain one is not: the plain card shows no window, says why, and nothing of its
// steps or messages goes anywhere. With both seated, each keeps its own name in every view.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { FakePanel, FakeTerminal, FakeView, Uri, context, host } from './fakeVscode';
import { OTHER, SID, cleanup, makeMachine, makeProject, secondTl, seatFile } from '../helpers';
import { statusText } from '../../src/views/statusBar';
import type { PanelApi } from '../../src/extension';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');
const media = (f: string) => fs.readFileSync(path.join(EXT, 'media', f), 'utf8');

/** A view's page, drawn by its own script from the data the extension posted. */
function draw(script: 'sidebar.js' | 'main.js', message: unknown): Document {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { runScripts: 'outside-only' });
  const w = dom.window as unknown as Record<string, unknown> & { eval(s: string): unknown };
  w.acquireVsCodeApi = () => ({ postMessage: () => undefined, getState: () => undefined, setState: () => undefined });
  w.eval(media('common.js') + '\n;\n' + media(script));
  dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: JSON.parse(JSON.stringify(message)) }));
  return dom.window.document;
}

const posted = (v: { webview: { posted: unknown[] } }) => v.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop();

suite('named seats: one Team Lead\'s window is never shown as another\'s', function () {
  this.timeout(90_000);

  let workspace: string;
  let machine: string;
  let ctx: ReturnType<typeof context>;
  let api: PanelApi;
  let view: FakeView;
  const refusals: string[] = [];
  const terminal = new FakeTerminal('tl window', 4321);

  suiteSetup(async () => {
    workspace = makeProject({ now: Date.now() });
    machine = makeMachine({ now: Date.now() });
    secondTl(machine);
    host.reset();
    host.workspaceFolders = [{ uri: Uri.file(workspace), name: 'sample', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': machine, 'atrio.activityHours': 48 };
    host.panels = [];
    ctx = context(EXT);
    api = await ext.activate(ctx as never);
    view = new FakeView();
    host.viewProviders.get('atrio.sidebar')?.resolveWebviewView(view);
  });

  suiteTeardown(() => {
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
    host.terminals = [];
    cleanup(workspace, machine);
  });

  const row = (doc: Document, label: string) =>
    [...doc.querySelectorAll('.role')].find((x) => x.querySelector('button.grow')?.textContent === label) as HTMLElement;

  test('only tl-backend seated: no step and no message goes to the plain Team Lead, and the card says why', async () => {
    fs.rmSync(path.join(workspace, '.claude', 'atrio', 'seats', 'tl.json'));
    seatFile(workspace, 'tl-backend', { session_id: OTHER });
    host.terminals = [terminal];
    host.clipboard = '';
    api.setDeliveryUi({
      pick: async (_t, _p, choices) => choices[0],
      confirm: async () => true,
      pickTerminal: async (_r, terminals) => terminals[0],
      info: () => undefined,
      warn: async () => true,
      yesNo: async () => true,
      choose: async () => 'Go on anyway',
      refuse: async (m) => (refusals.push(m), false),
    });
    for (const kind of ['prepare', 'save', 'compact', 'message'] as const) {
      refusals.length = 0;
      assert.strictEqual(await api.steps()?.run(kind, 'tl', 'Where does the export stand?'), undefined, kind);
      assert.match(refusals.join(' | '), /No seat file names a window for the Team Lead/, kind);
    }
    assert.strictEqual(host.clipboard, '');
    assert.deepStrictEqual(terminal.typed, []);

    const snap = await api.refresh();
    assert.ok(snap);
    assert.match(statusText(snap), / TL - {2}\| {2}TL backend /);
    assert.match(row(draw('sidebar.js', posted(view)), 'Team Lead').textContent ?? '', /with a named Team Lead's seat file here/);
  });

  test('no seat file at all: a pressed step goes to the plain Team Lead\'s own window, not the newer named one', async () => {
    fs.rmSync(path.join(workspace, '.claude', 'atrio', 'seats'), { recursive: true, force: true });
    host.buttonAnswers = [];
    host.clipboard = '';
    const sent = await api.steps()?.run('prepare', 'tl');
    assert.strictEqual(sent?.sessionId, SID.tl);
  });

  // Guards today's behaviour.
  test('both seated: each has its own name on the card, the role page and the status bar', async () => {
    seatFile(workspace, 'tl', { session_id: SID.tl });
    seatFile(workspace, 'tl-backend', { session_id: OTHER });
    const snap = await api.refresh();
    assert.ok(snap);
    assert.match(statusText(snap), / TL 57% .*\| {2}TL backend 31%/);
    const side = draw('sidebar.js', posted(view));
    assert.match(row(side, 'Team Lead').textContent ?? '', /57%/);
    assert.match(row(side, 'Team Lead (backend)').textContent ?? '', /31%/);

    await require('vscode').commands.executeCommand('atrio.openMap');
    const panel = host.panels[host.panels.length - 1] as FakePanel;
    for (const [seat, label, sid] of [['tl', 'Team Lead', SID.tl], ['tl-backend', 'Team Lead (backend)', OTHER]]) {
      const page = draw('main.js', { ...(posted(panel) as object), tab: `role:${seat}` });
      assert.strictEqual(page.querySelector('h1')?.textContent, label);
      assert.ok((page.body.textContent ?? '').includes(sid.slice(0, 8)), `${label}'s own session`);
    }
  });
});
