// The page of one sub-agent, through the extension and its webview script: opened by the role and the sub-agent's id,
// live and ended, with no transcript, off, untrusted, a sub-project's, ended while open, and brought back by a
// reload. Made-up files only; nothing of a prompt, a command, a path or an output reaches the page.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { FakePanel, Uri, context, host } from './fakeVscode';
import { SID, cleanup, makeMachine, makeOrg, makeProject, tmp } from '../helpers';
import type { PanelApi } from '../../src/extension';
import { machinePaths } from '../../src/data/gauge';
import { buildSnapshot } from '../../src/data/snapshot';
import { subAgentTranscript } from '../../src/data/transcripts';
import { PanelModel } from '../../src/model';
import { Controller } from '../../src/controller';
import { AgentContext, agentPage } from '../../src/views/agentPage';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');
const media = (f: string) => fs.readFileSync(path.join(EXT, 'media', f), 'utf8');
const line = (o: unknown) => JSON.stringify(o) + '\n';
const BAD = ['PROMPT-ONLY', 'token-XYZ', '.secrets', '/home/someone', 'OUTPUT-WORDS'];

function page(state?: unknown) {
  const posted: unknown[] = [];
  const errors: string[] = [];
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { runScripts: 'outside-only' });
  const w = dom.window as unknown as Record<string, unknown> & { eval(s: string): unknown; addEventListener: Window['addEventListener'] };
  let saved = state;
  w.acquireVsCodeApi = () => ({ postMessage: (m: unknown) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => saved, setState: (s: unknown) => (saved = JSON.parse(JSON.stringify(s))) });
  w.addEventListener('error', (e: ErrorEvent) => errors.push(String(e.error?.stack ?? e.message)));
  w.eval(media('common.js') + '\n;\n' + media('main.js'));
  const doc = dom.window.document;
  return {
    doc,
    posted,
    errors,
    send: (m: unknown) => dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: JSON.parse(JSON.stringify(m)) })),
    text: () => doc.getElementById('app')?.textContent ?? '',
    press: (label: string) => ([...doc.querySelectorAll('button')].find((b) => b.textContent === label) as HTMLElement).click(),
  };
}

suite('the page of a sub-agent', () => {
  let workspace: string;
  let machine: string;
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
  const open = async (tab: string) => {
    panel.webview.send({ type: 'openTab', tab });
    await until(() => api.mainAgentPage()?.tab === tab);
    return api.mainAgentPage()!;
  };
  /** The page as main.js draws it from what the extension posted. */
  const draw = (tab: string) => {
    const p = page();
    p.send({ type: 'data', data: api.mainData(), tab });
    p.send({ type: 'agentPage', data: api.mainAgentPage() });
    assert.deepStrictEqual(p.errors, []);
    return p;
  };

  suiteSetup(async function () {
    this.timeout(120_000);
    workspace = makeProject({ now: Date.now() });
    machine = makeMachine({ now: Date.now() });
    host.workspaceFolders = [{ uri: Uri.file(workspace), name: 'sample', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': machine };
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
    cleanup(workspace, machine);
  });

  test('a live one: who, now, numbers, its steps; the transcript at the foot; nothing that must not show', async () => {
    const data = await open('agent:tl:toolu_r1');
    assert.deepStrictEqual([data.state, data.role, data.ended, data.activity?.steps], ['ok', 'Team Lead', undefined, 2]);
    const p = draw('agent:tl:toolu_r1');
    for (const want of ['reviewer', 'Review lane E1 at 0a1b2c3d', 'Works for the Team Lead', 'brief demo-20261215-1', 'Lane E1 on the Board', 'inferred', 'Reading', 'Latest step: searched the files', 'Run the export tests', 'Running for', 'Steps2', 'Files changed0', 'Test runs0', '42,002 of 684,000 tokens', 'read export.py', 'Open its transcript']) {
      assert.ok(p.text().includes(want), `${want}: ${p.text()}`);
    }
    for (const bad of BAD) {
      assert.ok(!p.text().includes(bad) && !JSON.stringify(data).includes(bad), bad);
    }
    // The phase beside the title, one inferred mark to a line, the newest step first.
    assert.strictEqual(p.doc.querySelector('.agent-head .agent-phase')?.textContent, 'Reading');
    assert.deepStrictEqual([...p.doc.querySelectorAll('.page .tag.src')].map((x) => x.parentElement?.className), ['agent-state', 'agent-who']);
    assert.match(p.doc.querySelector('.agent-steps li')?.textContent ?? '', /searched the files/);
    assert.deepStrictEqual([...(p.doc.querySelector('.agent-cols') as Element).children].map((x) => x.className), ['agent-main', 'agent-side']);
    assert.match(p.doc.querySelector('.agent-context span[title^="No cap"], .agent-context .subctx')?.textContent ?? '', /tokens/);
    assert.match(p.doc.querySelector('.tabs')?.textContent ?? '', /reviewer E1/);
    p.posted.length = 0;
    p.press('Open its transcript');
    p.press('Lane E1 on the Board');
    assert.deepStrictEqual(p.posted.slice(0, 2), [{ type: 'openSubAgent', seat: 'tl', id: 'toolu_r1' }, { type: 'openTab', tab: 'board', focus: 'row:9' }]);
  });

  test('the map opens the page of the one at work', () => {
    const p = page();
    p.send({ type: 'data', data: api.mainData(), tab: 'map' });
    p.posted.length = 0;
    (p.doc.querySelector('[aria-label^="Open the page of the reviewer"]') as Element).dispatchEvent(new (p.doc.defaultView as any).Event('click'));
    assert.deepStrictEqual(p.posted, [{ type: 'openTab', tab: 'agent:tl:toolu_r1' }]);
  });

  test('one with no transcript of its own, one that ended, and one no role lists', async () => {
    const none = await open('agent:tl:toolu_w1');
    assert.deepStrictEqual([none.state, none.agent?.transcript, none.activity], ['ok', false, undefined]);
    assert.match(draw('agent:tl:toolu_w1').text(), /Its own transcript is not on this machine/);

    const over = await open('agent:tl:toolu_g1');
    assert.strictEqual(over.ended?.how, 'completed');
    const t = draw('agent:tl:toolu_g1').text();
    assert.match(t, /Completed at \d\d:\d\d/);
    assert.ok(t.includes('Ran for') && !t.includes('Running for'), t);

    assert.strictEqual((await open('agent:tl:toolu_nothing')).state, 'unknown');
    assert.match(draw('agent:tl:toolu_nothing').text(), /No longer listed\./);
  });

  test('a tab with a path or a role of no known shape is not opened', async () => {
    for (const tab of ['agent:tl:../x', 'agent:nobody:toolu_r1', 'agent:tl:a:b', 'agent:tl:a/b', 'agent::x']) {
      panel.webview.send({ type: 'openTab', tab });
      await new Promise((r) => setTimeout(r, 30));
      assert.notStrictEqual(api.mainTab(), tab);
    }
  });

  test('it ends while its page is open: the page says so and keeps what it knew', async () => {
    await open('agent:tl:toolu_r1');
    const tl = path.join(machine, 'projects', 'sample-project', `${SID.tl}.jsonl`);
    const soon = new Date(Date.now() + 1000);
    fs.appendFileSync(tl, line({ type: 'user', timestamp: soon.toISOString(), message: { role: 'user', content: '<task-notification> <task-id>r1</task-id> <tool-use-id>toolu_r1</tool-use-id> <status>failed</status> </task-notification>' } }));
    await api.refresh();
    await until(() => api.mainAgentPage()?.ended?.how === 'failed');
    const data = api.mainAgentPage()!;
    assert.deepStrictEqual([data.state, data.agent?.title, data.agent?.brief, data.agent?.phase], ['ok', 'Review lane E1 at 0a1b2c3d', 'demo-20261215-1', undefined]);
    assert.match(draw('agent:tl:toolu_r1').text(), /Failed at \d\d:\d\d/);
  });

  test('a closed page is read no more, and does not come back', async () => {
    await open('agent:tl:toolu_g1');
    const p = page();
    p.send({ type: 'data', data: api.mainData(), tab: 'agent:tl:toolu_g1' });
    p.posted.length = 0;
    (p.doc.querySelector('.tab.on .x') as Element).dispatchEvent(new (p.doc.defaultView as any).Event('click'));
    assert.deepStrictEqual(p.posted, [{ type: 'tabShown', tab: 'map' }]);
    p.send({ type: 'agentPage', data: api.mainAgentPage() });
    assert.ok(!/toolu_g1|Lane E2 first build|worker E2/.test(p.doc.querySelector('.tabs')!.innerHTML), 'a late page is ignored');
    panel.webview.send({ type: 'tabShown', tab: 'map' });
    panel.webview.send({ type: 'ready' });
    await new Promise((r) => setTimeout(r, 100));
    assert.strictEqual(api.mainTab(), 'map');
  });

  test('the words of a page: running for, the last of several, and no end on record claims none', async () => {
    const data = await open('agent:tl:toolu_w1');
    const at = Date.now();
    const made = { ...data, ended: undefined, agent: { ...data.agent, phase: 'testing', startedAt: at - 24 * 60_000 }, activity: undefined, now: at };
    const p = page();
    p.send({ type: 'data', data: api.mainData(), tab: made.tab });
    p.send({ type: 'agentPage', data: made });
    assert.match(p.text(), /running for 24 min/);
    const act = { partial: false, steps: 2, errors: 1, files: [], filesTotal: 0, tests: { runs: 2, last: { outcome: 'failed', passed: 120, failed: 4 } }, commits: { made: 0, unsure: 0 }, lastWrite: at - 7 * 3600_000, recent: [{ text: 'ran the tests 2 times', count: 2, outcome: 'failed', passed: 120, failed: 4 }] };
    p.send({ type: 'agentPage', data: { ...made, activity: act, ended: { how: 'unrecorded', at: act.lastWrite } } });
    assert.match(p.text(), /ran the tests 2 times, the last failed \(120 passed, 4 failed\)/);
    assert.match(p.doc.querySelector('.agent-numbers')!.textContent ?? '', /last failed120 passed, 4 failed/);
    assert.match(p.text(), /No longer listed; no end on record/);
    assert.ok(!/ran for|Ran for|No longer running|as over/.test(p.text()), p.text());
    assert.deepStrictEqual(p.errors, []);
  });

  test('the map does not repeat the list of who is at work', () => {
    const p = page();
    p.send({ type: 'data', data: api.mainData(), tab: 'map' });
    assert.ok(!p.text().includes('At work now'), p.text());
  });

  test('ages move on: the minute rebuilds the views while an agent is shown', async () => {
    let now = Date.now();
    const model = new PanelModel({ root: workspace, log: { appendLine: () => undefined } as never, now: () => now });
    try {
      let changes = 0;
      model.onDidChange(() => changes++);
      await model.refresh();
      await model.refresh();
      const before = changes;
      now += 61_000;
      await model.refresh();
      assert.strictEqual(changes, before + 1);
    } finally {
      model.dispose();
    }
  });

  test('an end is noted at each snapshot: the row may come and go while the page is hidden', async () => {
    const snap = (subAgents: object[], endedToday: object[] = []) => ({ roles: [{ seat: 'tl', label: 'Team Lead', sessionId: 's', transcript: { found: true, subAgents, endedToday } }], board: [] });
    let changed: (s: unknown) => void = () => undefined;
    const model = { snapshot: snap([{ id: 'toolu_a', kind: 'worker', title: 'A job' }]), root: workspace, subAgentTranscript: async () => undefined, onDidChange: (f: (s: unknown) => void) => { changed = f; return { dispose: () => (disposed = true) }; } };
    let disposed = false;
    const controller = new Controller(model as never, undefined as never, undefined as never, { appendLine: () => undefined } as never);
    await controller.agentPage('tl', 'toolu_a');
    const next = (s: ReturnType<typeof snap>) => changed((model.snapshot = s));
    next(snap([], [{ id: 'toolu_a', kind: 'worker', title: 'A job', how: 'failed', at: 5 }]));
    next(snap([]));
    assert.deepStrictEqual((await controller.agentPage('tl', 'toolu_a'))?.ended, { how: 'failed', at: 5 });
    controller.dispose();
    assert.ok(disposed, 'it listens no more');
  });

  test('the transcript of a sub-agent of an earlier session still opens', async () => {
    await api.refresh();
    const snapshot = api.snapshot()!;
    const tl = snapshot.roles.find((r) => r.seat === 'tl')!;
    const asked: string[] = [];
    let current = snapshot;
    const model = { get snapshot() { return current; }, root: workspace, subAgentTranscript: async (s: string) => { asked.push(s); return undefined; } };
    const controller = new Controller(model as never, undefined as never, undefined as never, { appendLine: () => undefined } as never);
    await controller.agentPage('tl', 'toolu_w1');
    await controller.agentPage('tl', 'toolu_g1');
    current = { ...snapshot, roles: snapshot.roles.map((r) => (r === tl ? { ...r, sessionId: 'another-session', transcript: { ...tl.transcript!, subAgents: [], endedToday: [] } } : r)) };
    asked.length = 0;
    await controller.openSubAgent('tl', 'toolu_g1');
    assert.deepStrictEqual(asked, [SID.tl]);
    controller.dispose();
  });

  test('a panel brought back after a reload shows the page its tab was on', async () => {
    panel.dispose();
    const back = new FakePanel('atrio.main', 'ATRIO');
    await host.serializer!.deserializeWebviewPanel(back, { tab: 'agent:tl:toolu_g1', agents: ['agent:tl:toolu_g1'] });
    panel = back;
    back.webview.send({ type: 'ready' });
    await until(() => back.webview.posted.some((m) => (m as { type: string }).type === 'agentPage'));
    assert.strictEqual(api.mainAgentPage()?.tab, 'agent:tl:toolu_g1');
    const p = page({ tab: 'agent:tl:toolu_g1', roles: [], agents: ['agent:tl:toolu_g1'], agentNames: {} });
    p.send({ type: 'data', data: api.mainData() });
    assert.match(p.text(), /Reading its transcript/);
  });

  test('transcripts off, an untrusted folder and a sub-project\'s sub-agent', async () => {
    const claude = tmp('org-claude');
    const org = makeOrg(claude);
    try {
      const snapshot = await buildSnapshot({ root: org.root, machine: machinePaths({ claudeConfigDir: claude, gaugeStateDir: '' }), trusted: true, readTranscripts: true, activityHours: 24, backlogTop: 4, now: Date.parse('2026-12-15T10:00:00Z') });
      const lead = snapshot.subprojects!.find((x) => x.transcript?.subAgents.length)!;
      const at: AgentContext = { snapshot, root: org.root, trusted: true, readTranscripts: true, seen: new Map(), findTranscript: (s, n) => subAgentTranscript(claude, s, n) };
      const got = await agentPage(at, lead.id, 'toolu_s1');
      assert.deepStrictEqual([got.state, got.sibling, got.role, got.agent?.title, got.agent?.boardKey, got.activity?.steps], ['ok', true, `Team Lead \u00b7 ${lead.name}`, 'Build the parser', undefined, 0]);
      assert.ok(!JSON.stringify(got).includes(org.parent) && !JSON.stringify(got).includes('Build it.'));
      for (const [change, state] of [[{ trusted: false }, 'untrusted'], [{ readTranscripts: false }, 'off']] as const) {
        const no = await agentPage({ ...at, ...change }, lead.id, 'toolu_s1');
        assert.deepStrictEqual([no.state, no.agent, no.activity], [state, undefined, undefined]);
        const p = page();
        p.send({ type: 'data', data: api.mainData(), tab: no.tab });
        p.send({ type: 'agentPage', data: no });
        assert.match(p.text(), state === 'off' ? /Reading transcripts is off/ : /not trusted/);
        assert.deepStrictEqual(p.errors, []);
      }
    } finally {
      cleanup(org.parent, claude);
    }
  });
});
