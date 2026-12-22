// Several Team Leads: the sub-projects' own, by name, beside the seat's. Their cards offer nothing to send, and the only
// records a view can open for them are the ones the snapshot itself names.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { FakePanel, FakeView, Uri, context, host } from './fakeVscode';
import { cleanup, makeMachine, makeOrg } from '../helpers';
import { statusText, statusTooltip } from '../../src/views/statusBar';
import type { PanelApi } from '../../src/extension';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');
const media = (f: string) => fs.readFileSync(path.join(EXT, 'media', f), 'utf8');

/** A view's page, drawn by its own script from the data the extension posted. */
function draw(script: 'sidebar.js' | 'main.js', message: unknown): { doc: Document; posted: unknown[] } {
  const posted: unknown[] = [];
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { runScripts: 'outside-only' });
  const w = dom.window as unknown as Record<string, unknown> & { eval(s: string): unknown };
  w.acquireVsCodeApi = () => ({ postMessage: (m: unknown) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined });
  w.eval(media('common.js') + '\n;\n' + media(script));
  dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: JSON.parse(JSON.stringify(message)) }));
  return { doc: dom.window.document, posted };
}

interface Lead {
  seat: string;
  label: string;
  state?: { file: string };
  subAgents: { id: string }[];
}

suite('several Team Leads', function () {
  this.timeout(90_000);

  let org: ReturnType<typeof makeOrg>;
  let machine: string;
  let ctx: ReturnType<typeof context>;
  let api: PanelApi;
  let view: FakeView;
  let data: { teamLeads: Lead[] };
  let tool: Lead;

  /** What a press opens. The controller reads the folder again first, so a file expected is waited for. */
  const send = async (message: unknown, opens = false) => {
    host.shownDocs = [];
    view.webview.send(message);
    for (let i = 0; i < (opens ? 100 : 6) && !host.shownDocs.length; i++) {
      await new Promise((r) => setTimeout(r, 50));
    }
    return host.shownDocs.map((d) => d.file);
  };

  suiteSetup(async () => {
    machine = makeMachine({ now: Date.now() });
    org = makeOrg(machine, Date.now());
    host.reset();
    host.workspaceFolders = [{ uri: Uri.file(org.root), name: 'sample', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': machine, 'atrio.activityHours': 48 };
    host.panels = [];
    ctx = context(EXT);
    api = await ext.activate(ctx as never);
    await api.refresh();
    view = new FakeView();
    host.viewProviders.get('atrio.sidebar')?.resolveWebviewView(view);
    data = (view.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { data: { teamLeads: Lead[] } }).data;
    tool = data.teamLeads[0];
  });

  suiteTeardown(() => {
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
    cleanup(org.parent, machine);
  });

  test('the Organisation list groups them by name; the CTO and the Architect show once', () => {
    const { doc } = draw('sidebar.js', { type: 'data', data });
    assert.ok([...doc.querySelectorAll('h3.group')].some((h) => h.textContent === 'Team Leads (4)'));
    const names = [...doc.querySelectorAll('.role button.grow')].map((b) => b.textContent);
    assert.deepStrictEqual(names, ['CTO', 'Architect', 'Team Lead', 'Team Lead \u00b7 The tool', 'Team Lead \u00b7 The docs', 'Team Lead \u00b7 The rest']);
    const [first, , third] = [...doc.querySelectorAll('.role.sublead')];
    assert.match(first.textContent ?? '', /1k tokens.*The parser is being built in notes\.md\..*no gauge in this window.*inferred/);
    assert.match(first.textContent ?? '', /1 worker running/);
    assert.match(third.textContent ?? '', /not on this machine/);
    assert.strictEqual(first.querySelectorAll('.gauge, .btn.step').length, 0);
  });

  test('the status bar counts those at work', () => {
    const s = api.snapshot();
    assert.ok(s);
    assert.match(statusText(s), /\d of 4 TLs at work/);
    assert.match(statusTooltip(s).value, /The tool/);
  });

  test('its tab: context in tokens, the window inferred, no step and nothing to send', async () => {
    await require('vscode').commands.executeCommand('atrio.openMap');
    const panel = host.panels[host.panels.length - 1] as FakePanel;
    const posted = panel.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { data: unknown };
    const { doc } = draw('main.js', { type: 'data', data: posted.data, tab: 'role:' + tool.seat });
    const t = doc.querySelector('.page')?.textContent ?? '';
    assert.match(t, /Context: 1,234 tokens/);
    assert.match(t, /no gauge in this window/);
    assert.match(t, /Inferred: of the sessions/);
    assert.match(t, /Build the parser/);
    assert.strictEqual(doc.querySelector('.compact-set, textarea'), null);
    assert.ok(![...doc.querySelectorAll('button')].some((b) => b.textContent === 'Choose its terminal'));
  });

  test('its sub-agent\'s transcript and its state file open, and no other file a message names', async () => {
    const [agent] = await send({ type: 'openSubAgent', seat: tool.seat, id: tool.subAgents[0].id }, true);
    assert.ok(agent.endsWith('agent-s1.jsonl'), agent);
    const [state] = await send({ type: 'open', src: { file: tool.state?.file, line: 3 } }, true);
    assert.strictEqual(path.resolve(state), path.resolve(org.sub, 'board', 'state', 'tl.md'));
    for (const file of ['../sample-docs/board/state/tl.md', '../sample-tool/board/state/../state/tl.md', '../sample-tool/notes.md', path.join(org.sub, 'board', 'state', 'tl.md')]) {
      assert.deepStrictEqual(await send({ type: 'open', src: { file } }), [], file);
    }
    assert.deepStrictEqual(await send({ type: 'openSubAgent', seat: 'sub-0000000000', id: tool.subAgents[0].id }), []);
    assert.deepStrictEqual(await send({ type: 'step', kind: 'prepare', seat: tool.seat }), []);
  });

  test('once transcripts are off, or the folder is not trusted, neither opens', async () => {
    const asks = [
      { type: 'openSubAgent', seat: tool.seat, id: tool.subAgents[0].id },
      { type: 'open', src: { file: tool.state?.file } },
    ];
    // The snapshot still holds the records: the setting is read again at the press.
    host.config['atrio.readTranscripts'] = false;
    for (const ask of asks) {
      assert.deepStrictEqual(await send(ask), []);
    }
    delete host.config['atrio.readTranscripts'];
    host.trusted = false;
    for (const ask of asks) {
      assert.deepStrictEqual(await send(ask), []);
    }
    host.trusted = true;
  });
});
