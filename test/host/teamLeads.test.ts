// Several Team Leads: the sub-projects' own, by name, beside the seat's. Their cards offer nothing to send, and the only
// records a view can open for them are the ones the snapshot itself names.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { FakePanel, FakeTerminal, FakeView, Uri, context, host } from './fakeVscode';
import { SUB_SID, cleanup, makeMachine, makeOrg } from '../helpers';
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
  subAgents: { id: string; kind: string; kindFrom?: string }[];
}

/** One more sub-agent in the tool's window, run as a general agent: only its title says it reviews. */
function generalReviewer(machine: string, folder: string): void {
  const file = path.join(machine, 'projects', folder.replace(/[^A-Za-z0-9]/g, '-'), `${SUB_SID}.jsonl`);
  const at = new Date(Date.now() - 12 * 60_000).toISOString();
  const call = { type: 'tool_use', id: 'toolu_s3', name: 'Agent', input: { description: 'Delta review of the parser', prompt: 'p', subagent_type: 'general-purpose', run_in_background: true } };
  fs.appendFileSync(file, JSON.stringify({ type: 'assistant', timestamp: at, message: { role: 'assistant', content: [call] } }) + '\n');
  const before = new Date(Date.now() - 10 * 60_000);
  fs.utimesSync(file, before, before);
  const subs = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
  fs.writeFileSync(path.join(subs, 'agent-s3.jsonl'), JSON.stringify({ type: 'user', isSidechain: true, timestamp: at, message: { role: 'user', content: 'p' } }) + '\n' +
    JSON.stringify({ type: 'assistant', isSidechain: true, timestamp: at, message: { role: 'assistant', content: [], usage: { input_tokens: 500 } } }) + '\n');
  // A definition in its own repository, which the card names and does not link.
  fs.mkdirSync(path.join(folder, '.claude', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(folder, '.claude', 'agents', 'general-purpose.md'), '---\nautoCompactWindow: 5000\n---\n');
  fs.writeFileSync(path.join(subs, 'agent-s3.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Delta review of the parser', toolUseId: 'toolu_s3', requestShape: 'background' }));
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
  const terminal = new FakeTerminal('tl window', 4321);
  /** Every time the delivery asked or told anything. */
  const asked: string[] = [];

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
    generalReviewer(machine, org.sub);
    // A row that repeats the tool's, and one that names the project's own folder.
    fs.appendFileSync(path.join(org.root, 'board', 'BOARD.md'), '| Again | `sample-tool` | `/tool-tl` |\n| Ourselves | `sample-hub` | `/hub-tl` |\n');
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
    assert.match(first.textContent ?? '', /inferred.*1k tokens.*The parser is being built in notes\.md\./);
    assert.strictEqual(first.querySelectorAll('.agent').length, 2);
    // No gauge, the inferred window and the board row: on hover, and on its page.
    assert.match((first as HTMLElement).title, /no gauge in this window; window inferred\. Inferred: .*\nNamed on the board: board\/BOARD\.md:\d+/s);
    assert.ok(!/no gauge in this window/.test(first.textContent ?? ''));
    assert.match(third.textContent ?? '', /not on this machine/);
    assert.strictEqual(first.querySelectorAll('.gauge, .btn.step').length, 0);
    // No gauge, so no gauge's hover on the tokens; the window's mark says how it was matched.
    assert.strictEqual(first.querySelector('.pct')?.getAttribute('title'), null);
    assert.match(first.querySelector('.tag.src')?.getAttribute('title') ?? '', /^Inferred: of the sessions/);
    const notes = doc.querySelector('.role')?.parentElement?.textContent ?? '';
    assert.match(notes, /Sub-project "Again": The same window as the row "The tool": the same folder and command\./);
    assert.match(notes, /Sub-project "Ourselves": The row names the project's own folder/);
  });

  test('a kind read from a title is marked on its row, its label and the map', () => {
    const open = JSON.parse(JSON.stringify(data));
    const { doc } = draw('sidebar.js', { type: 'data', data: open });
    const row = [...doc.querySelectorAll('.role.sublead .agent')].find((r) => /Delta review/.test(r.textContent ?? '')) as HTMLElement;
    assert.match(row.querySelector('.tag.src')?.getAttribute('title') ?? '', /^inferred: its agent type says nothing/);
    assert.match(row.getAttribute('aria-label') ?? '', /reviewer \(inferred\)/);
    // The same sub-agents under the seat's own Team Lead, which the map draws.
    const seat = JSON.parse(JSON.stringify(data));
    const tl = seat.roles.find((r: { seat: string }) => r.seat === 'tl');
    tl.subAgents = tool.subAgents;
    tl.activityLabel = 'supervising 1 worker, 1 reviewer (inferred)';
    const svg = draw('main.js', { type: 'data', data: seat, tab: 'map' }).doc.querySelector('svg');
    const map = svg?.textContent ?? '';
    // What the node has no room for is in its hover.
    assert.ok([...(svg?.querySelectorAll('.node title') ?? [])].some((x) => /57% \u00b7 supervising 1 worker, 1 reviewer \(inferred\)/.test(x.textContent ?? '')));
    assert.match(map, /1 running \(inferred\)/);
    assert.match(map, /2 subs \(1 inferred\)/);
  });

  test('the status bar and its tooltip count those at work, and say how many are not known', () => {
    const s = api.snapshot();
    assert.ok(s);
    // At work: the seat's and the tool's. Not known: the one with no window and the one not on this machine.
    assert.match(statusText(s), /\| {2}2 of 4 TLs at work, 2 not known/);
    assert.match(statusTooltip(s).value, /2 of 4 TLs at work, 2 not known/);
    assert.match(statusTooltip(s).value, /The tool/);
    // With no transcript read for the seat, an earlier gauge's "idle" is not knowledge that it is idle.
    const unread = { ...s, roles: s.roles.map((r) => (r.seat === 'tl' ? { ...r, activity: 'idle' as const, transcript: undefined } : r)) };
    assert.match(statusText(unread), /1 of 4 TLs at work, 3 not known/);
  });

  test('its tab and a sub-agent\'s page: context in tokens, the window inferred, no step and nothing to send', async () => {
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
    assert.strictEqual(doc.querySelector('.page .pct')?.getAttribute('title'), null);
    // Its definitions lie in its own repository, so no link opens a file of this project for them.
    // The sub-agent's page: its definitions lie in its own repository, so no link opens a file of this project.
    const agent = (tool.subAgents as { id: string; context?: { cap?: number } }[]).find((a) => a.context?.cap)!;
    const id = 'agent:' + tool.seat + ':' + agent.id;
    panel.webview.send({ type: 'openTab', tab: id });
    for (let i = 0; i < 2000 && api.mainAgentPage()?.tab !== id; i++) {
      await new Promise((r) => setTimeout(r, 20));
    }
    const own = draw('main.js', { type: 'data', data: posted.data, tab: id });
    own.doc.defaultView!.dispatchEvent(new (own.doc.defaultView as any).MessageEvent('message', { data: JSON.parse(JSON.stringify({ type: 'agentPage', data: api.mainAgentPage() })) }));
    assert.match(own.doc.querySelector('.page')?.textContent ?? '', /Backstop from general-purpose\.md:2 in its repository/);
    assert.ok(![...own.doc.querySelectorAll('.page button')].some((b) => /definition|\.md/.test(b.textContent ?? '')));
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
  });

  test('no step, confirmation or terminal choice takes a sub-project\'s Team Lead', async () => {
    api.setDeliveryUi({
      pick: async (_t, _p, choices) => (asked.push('pick'), choices[0]),
      confirm: async () => (asked.push('confirm'), true),
      pickTerminal: async (_r, terminals) => (asked.push('pickTerminal'), terminals[0]),
      info: () => void asked.push('info'),
      warn: async () => (asked.push('warn'), true),
      yesNo: async () => (asked.push('yesNo'), true),
      choose: async () => (asked.push('choose'), 'Go on anyway'),
      refuse: async () => (asked.push('refuse'), false),
    });
    host.terminals = [terminal];
    host.clipboard = '';
    const prompts = host.prompts.length;
    const messages = [
      ...['prepare', 'save', 'compact', 'message'].map((kind) => ({ type: 'step', kind, seat: tool.seat })),
      { type: 'confirmPrepare', seat: tool.seat },
      { type: 'confirmPush', seat: tool.seat },
      { type: 'chooseWindow', seat: tool.seat },
    ];
    for (const m of messages) {
      assert.deepStrictEqual(await send(m), [], m.type);
    }
    assert.deepStrictEqual([asked, host.prompts.length, host.clipboard, terminal.typed], [[], prompts, '', []]);
    host.terminals = [];
  });

  test('a state file reached through a junction does not open', async () => {
    const ask = { type: 'open', src: { file: tool.state?.file } };
    const elsewhere = path.join(org.parent, 'elsewhere');
    fs.mkdirSync(path.join(elsewhere, 'state'), { recursive: true });
    fs.writeFileSync(path.join(elsewhere, 'state', 'tl.md'), 'Last event covered: not its own.\n');
    const inside = path.join(org.sub, 'other');
    fs.mkdirSync(inside);
    fs.writeFileSync(path.join(inside, 'tl.md'), 'Last event covered: another file.\n');
    // No view in sight, so no rebuild drops the file from the snapshot while a junction stands: what refuses the press is
    // the look at the folder again.
    view.hide();
    for (const panel of host.panels as FakePanel[]) {
      panel.visible = false;
      panel.viewState.fire(undefined);
    }
    await api.refresh();
    const named = () => assert.ok(api.snapshot()?.subprojects?.some((p) => p.state?.file === tool.state?.file), 'the snapshot names the file');
    for (const [at, to] of [['board', elsewhere], [path.join('board', 'state'), path.join(elsewhere, 'state')], [path.join('board', 'state'), inside]]) {
      const real = path.join(org.sub, at);
      fs.renameSync(real, `${real}-kept`);
      fs.symlinkSync(to, real, 'junction');
      try {
        named();
        assert.deepStrictEqual(await send(ask), [], `${at} to ${path.basename(to)}`);
      } finally {
        fs.unlinkSync(real);
        fs.renameSync(`${real}-kept`, real);
      }
    }
    named();
    assert.strictEqual((await send(ask, true)).length, 1);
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

  test('a doubt about its window stands beside its own line, in the sidebar and on its tab', () => {
    const changed = JSON.parse(JSON.stringify(data)) as { teamLeads: { seat: string; status: string; sub: { doubt?: string } }[] };
    const lead = changed.teamLeads.find((r) => r.seat === tool.seat);
    assert.ok(lead);
    lead.status = 'Its own latest line.';
    lead.sub.doubt = 'Another window is active in this folder.';
    for (const [script, tab] of [['sidebar.js', undefined], ['main.js', `role:${tool.seat}`]] as const) {
      const body = draw(script, { type: 'data', data: changed, tab }).doc.body;
      const text = body.textContent ?? '';
      // The sidebar says the doubt, with the status on hover; the tab says both.
      const hover = [...body.querySelectorAll('[title]')].map((x) => x.getAttribute('title')).join('\n');
      assert.ok((script === 'sidebar.js' ? hover : text).includes(lead.status) && text.includes(lead.sub.doubt), script);
    }
  });

  test('a state file with none of the sections the panel reads says so on the tab', () => {
    const said = 'The panel read nothing from it. It looks for a line that opens "Last event covered", and for open list items right under Work in flight, Messages received and Checklist.';
    const text = (state: object) => {
      const changed = JSON.parse(JSON.stringify(data)) as { teamLeads: { seat: string; state?: object }[] };
      const lead = changed.teamLeads.find((r) => r.seat === tool.seat);
      assert.ok(lead);
      lead.state = { file: tool.state?.file, inFlight: [], received: [], openChecklist: [], ...state };
      return draw('main.js', { type: 'data', data: changed, tab: `role:${tool.seat}` }).doc.body.textContent ?? '';
    };
    assert.ok(text({}).includes(said));
    assert.ok(!text({ lastEvent: { text: 'one event', line: 2 } }).includes(said));
    assert.ok(!text({ inFlight: [{ text: 'one lane', line: 4 }] }).includes(said));
    assert.ok(!text({ received: [{ text: 'one message', line: 5 }] }).includes(said));
    assert.ok(!text({ openChecklist: [{ text: 'one thing', line: 3 }] }).includes(said));
  });
});
