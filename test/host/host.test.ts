// The extension's host side under the stand-in 'vscode' module: activation and commands, the snapshot, the
// webviews' HTML and messages, and every way the reset buttons can deliver or refuse. Prompts are answered by
// script (host.pickAnswers, host.buttonAnswers, host.inputAnswers), so each test says what the CEO chose.

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { FakePanel, FakeView, Uri, context, host } from './fakeVscode';
import { SID, cleanup, makeMachine, makeProject, tmp } from '../helpers';
import type { PanelApi } from '../../src/extension';
import { prepareText } from '../../src/actions/stepRules';
import { clearActivityCache } from '../../src/data/activity';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');
const pkg = JSON.parse(fs.readFileSync(path.join(EXT, 'package.json'), 'utf8'));

const pickIndex = (prefix: string) => {
  const q = host.prompts.filter((p) => p.kind === 'quickPick').pop();
  return q?.items?.findIndex((l) => l.startsWith(prefix)) ?? -1;
};
const tick = () => new Promise((r) => setTimeout(r, 20));
/**
 * Wait until a condition holds, polling every tick, for at most `ms`. Generous on purpose: a step first rebuilds the
 * snapshot, and on a busy machine that alone can take seconds. It does not assert; the test's assertions do.
 */
const until = async (cond: () => boolean, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) {
    await tick();
  }
};

suite('host: activation, views and the reset buttons', () => {
  let workspace: string;
  let machine: string;
  let api: PanelApi;
  let ctx: ReturnType<typeof context>;
  let sidebar: FakeView;

  suiteSetup(async () => {
    workspace = makeProject({ now: Date.now() });
    machine = makeMachine({ now: Date.now() });
    host.workspaceFolders = [{ uri: Uri.file(workspace), name: 'sample', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': machine, 'atrio.activityHours': 48 };
    host.panels = [];
    ctx = context(EXT);
    api = await ext.activate(ctx as never);
  });

  suiteTeardown(() => {
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
    cleanup(workspace, machine);
  });

  setup(() => host.reset());

  test('activation: the project is found and every command in package.json is registered', async () => {
    assert.strictEqual(api.root, workspace);
    const ids: string[] = pkg.contributes.commands.map((c: { command: string }) => c.command);
    const vscode = require('vscode');
    const have: string[] = await vscode.commands.getCommands();
    assert.deepStrictEqual(ids.filter((id) => !have.includes(id)), []);
  });

  test('every setting the code reads is declared in package.json', () => {
    const declared = Object.keys(pkg.contributes.configuration.properties);
    const src = fs.readFileSync(path.join(EXT, 'src', 'settings.ts'), 'utf8');
    const read = [...src.matchAll(/c\.get<\w+>\('([\w.]+)'/g)].map((m) => `atrio.${m[1]}`);
    assert.ok(read.length >= 14);
    assert.deepStrictEqual(read.filter((k) => !declared.includes(k)), []);
  });

  test('the snapshot and the status bar', async () => {
    const s = await api.refresh();
    assert.ok(s?.ok);
    assert.deepStrictEqual(s?.roles.map((r) => r.gauge?.pct), [42, 18, 57]);
    assert.ok((s?.activity.length ?? 0) >= 8);
    assert.match(api.statusText() ?? '', /CTO 42%.*Architect 18%.*TL 57%/);
  });

  test('the sidebar webview: a strict CSP with a nonce, local scripts only, and data posted on open', async () => {
    const provider = host.viewProviders.get('atrio.sidebar');
    assert.ok(provider);
    sidebar = new FakeView();
    provider.resolveWebviewView(sidebar);
    const html = sidebar.webview.html;
    const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
    assert.match(csp, /default-src 'none'/);
    assert.match(csp, /script-src 'nonce-[A-Za-z0-9]{16,}'/);
    assert.ok(!/unsafe-inline|unsafe-eval/.test(csp));
    for (const m of html.matchAll(/src="([^"]+)"/g)) {
      const rel = m[1].replace('https://fake.vscode-cdn.invalid', '');
      assert.ok(fs.existsSync(rel), `the page loads ${rel}, which exists`);
    }
    const data = sidebar.webview.posted.find((m) => (m as { type: string }).type === 'data') as { data: { roles: unknown[] } };
    assert.strictEqual(data.data.roles.length, 3);
    assert.ok(!JSON.stringify(data).includes(machine), 'no machine path reaches the webview');
  });

  test('webview asks the controller rejects: bad types, bad tabs, paths that leave the project', async () => {
    const send = (m: unknown) => sidebar.webview.send(m);
    send(null);
    send({ type: 'eval', code: '1' });
    send({ type: 'openTab', tab: 'role:../../x' });
    send({ type: 'open', src: { file: '../outside.md' } });
    send({ type: 'open', src: { file: '/etc/hostname' } });
    send({ type: 'open', src: { file: 'C:\\Windows\\win.ini' } });
    send({ type: 'step', kind: 'rm', seat: 'cto' });
    send({ type: 'step', kind: 'prepare', seat: '../cto' });
    send({ type: 'openSettings', key: 'editor.fontSize' });
    await tick();
    assert.deepStrictEqual(host.shownDocs, []);
    assert.deepStrictEqual(host.prompts, []);
    assert.strictEqual(host.panels.length, 0);
    assert.ok(!host.executed.some((e) => e.id === 'workbench.action.openSettings'));
  });

  test('a record link opens the file at its line, beside the panel', async () => {
    sidebar.webview.send({ type: 'open', src: { file: 'board/briefs/demo-20261215-1.md', line: 12 } });
    await tick();
    assert.deepStrictEqual(host.shownDocs.pop(), { file: path.join(workspace, 'board', 'briefs', 'demo-20261215-1.md'), line: 12 });
  });

  test('the main panel: one panel, its tab switched by message, data posted with the tab', async () => {
    sidebar.webview.send({ type: 'openTab', tab: 'map' });
    await tick();
    assert.strictEqual(host.panels.length, 1);
    const panel = host.panels[0] as FakePanel;
    assert.strictEqual(api.mainTab(), 'map');
    sidebar.webview.send({ type: 'openTab', tab: 'role:tl' });
    await tick();
    assert.strictEqual(host.panels.length, 1, 'still one panel');
    assert.strictEqual(api.mainTab(), 'role:tl');
    const last = panel.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { tab: string; data: { timeline: { days: unknown[] } } };
    assert.strictEqual(last.data.timeline.days.length, 5);
  });

  test('an event explained: the commit\'s record text goes to the panel', async () => {
    const e = api.snapshot()?.activity.find((x) => x.kind === 'Review');
    assert.ok(e);
    const panel = host.panels[0] as FakePanel;
    panel.webview.send({ type: 'explain', eventId: e.id });
    await until(() => panel.webview.posted.some((m) => (m as { type: string }).type === 'explanation'));
    const x = panel.webview.posted.find((m) => (m as { type: string }).type === 'explanation') as { data: { long: string[] } };
    assert.ok(x, 'an explanation was posted');
    assert.ok(x.data.long.length > 0);
  });

  test('a summary by model does nothing while its setting is off', async () => {
    const e = api.snapshot()?.activity[0];
    (host.panels[0] as FakePanel).webview.send({ type: 'summarize', eventId: e?.id });
    await tick();
    assert.deepStrictEqual(host.prompts, []);
  });

  test('Prepare to reset: a yes box, then the ways; Copy puts the exact 55% text on the clipboard', async () => {
    host.clipboard = '';
    host.buttonAnswers = ['Yes, prepare'];
    host.pickAnswers = [0];
    sidebar.webview.send({ type: 'step', kind: 'prepare', seat: 'cto' });
    await until(() => !!host.clipboard);
    const q = host.prompts.find((p) => p.kind === 'quickPick');
    assert.match(q?.message ?? '', /Prepare to reset: the CTO window/);
    assert.strictEqual(host.clipboard, prepareText(60));
    assert.strictEqual(api.steps()?.history[0].outcome, 'waiting');
    const box = host.prompts.find((p) => p.kind === 'warning');
    assert.match(box?.message ?? '', /^Prepare the CTO to reset\?$/);
  });

  test('No to the yes box: nothing is offered and nothing is sent', async () => {
    host.buttonAnswers = [undefined];
    await require('vscode').commands.executeCommand('atrio.prepareReset', 'cto');
    assert.ok(!host.prompts.some((p) => p.kind === 'quickPick'));
  });

  test('Escape on the choice sends nothing', async () => {
    host.clipboard = 'untouched';
    host.buttonAnswers = ['Yes, prepare'];
    host.pickAnswers = [-1];
    await require('vscode').commands.executeCommand('atrio.prepareReset', 'architect');
    assert.strictEqual(host.clipboard, 'untouched');
    assert.strictEqual(api.steps()?.history[0].outcome, 'not sent');
  });

  test('a fixed delivery way still asks before it copies', async () => {
    host.config['atrio.delivery'] = 'clipboard';
    try {
      host.clipboard = 'untouched';
      host.buttonAnswers = ['Yes, prepare', undefined];
      await require('vscode').commands.executeCommand('atrio.prepareReset', 'cto');
      assert.strictEqual(host.clipboard, 'untouched', 'no copy without the Copy button');
      host.buttonAnswers = ['Yes, prepare', 'Copy'];
      await require('vscode').commands.executeCommand('atrio.prepareReset', 'cto');
      assert.strictEqual(host.clipboard, prepareText(60));
    } finally {
      delete host.config['atrio.delivery'];
    }
  });

  test('the TL has live sub-agents: Save before reset shows the notice, Wait first, and Wait sends nothing', async () => {
    const vscode = require('vscode');
    host.buttonAnswers = ['Wait'];
    const before = api.steps()?.history.length;
    await vscode.commands.executeCommand('atrio.saveBeforeReset', 'tl');
    const w = host.prompts.find((p) => p.kind === 'warning');
    assert.match(w?.message ?? '', /^The Team Lead still has 1 worker and 1 reviewer running\. Let them finish first/);
    assert.deepStrictEqual(w?.items, ['Wait', 'Go on anyway']);
    assert.strictEqual(api.steps()?.history.length, before);
    assert.ok(!host.prompts.some((p) => p.kind === 'quickPick'));
  });

  test('order: Save before step 1, and Compact before Save, are refused', async () => {
    const vscode = require('vscode');
    await vscode.commands.executeCommand('atrio.saveBeforeReset', 'cto');
    assert.match(host.prompts[0]?.message ?? '', /Step 1 first/);
    host.reset();
    await vscode.commands.executeCommand('atrio.safeReset', 'cto');
    assert.match(host.prompts[0]?.message ?? '', /no hand-over/);
  });

  test('Save before reset types /<oldtonew> into the chosen terminal, never with Enter, and remembers the terminal', async () => {
    const vscode = require('vscode');
    const t = vscode.window.createTerminal('tl window');
    vscode.window.createTerminal('another shell');
    host.buttonAnswers = ['Go on anyway', 'Send'];
    // The ways offered: Copy, Choose the terminal. Then the terminal list: 'tl window' first. Then the are-you-sure box.
    host.pickAnswers = [1, 0];
    await vscode.commands.executeCommand('atrio.saveBeforeReset', 'tl');
    assert.deepStrictEqual(t.typed, [{ text: '/atrio-tl-oldtonew', enter: false }]);
    assert.strictEqual(api.steps()?.history[0].outcome, 'waiting');
    const sure = host.prompts.find((p) => p.kind === 'info' && /^Save before reset: the Team Lead window\?$/.test(p.message));
    assert.ok(sure, 'a modal box asks before anything is typed');
    assert.deepStrictEqual(sure?.items, ['Send']);

    host.reset();
    host.buttonAnswers = ['Go on anyway', undefined];
    host.pickAnswers = [1];
    await vscode.commands.executeCommand('atrio.saveBeforeReset', 'tl');
    assert.strictEqual(t.typed.length, 1, 'Cancel on the are-you-sure box types nothing');
    assert.strictEqual(api.steps()?.history[0].outcome, 'not sent');

    host.reset();
    host.buttonAnswers = ['Go on anyway', 'Send'];
    host.pickAnswers = [1];
    await vscode.commands.executeCommand('atrio.saveBeforeReset', 'tl');
    const ways = host.prompts.find((p) => p.kind === 'quickPick')?.items ?? [];
    assert.ok(ways[1].startsWith("Type it into terminal 'tl window'"), ways.join(' | '));
    assert.strictEqual(t.typed.length, 2);
    assert.ok(t.typed.every((x: { enter: boolean }) => !x.enter));
    t.dispose();
  });

  test('a closed terminal is not offered again', async () => {
    const vscode = require('vscode');
    host.buttonAnswers = ['Go on anyway'];
    host.pickAnswers = [-1];
    await vscode.commands.executeCommand('atrio.saveBeforeReset', 'tl');
    const ways = host.prompts.find((p) => p.kind === 'quickPick')?.items ?? [];
    assert.ok(!ways.some((l) => l.includes("'tl window'")), ways.join(' | '));
  });

  test('an untrusted folder: the text goes by the clipboard only, and the ways list says why', async () => {
    const vscode = require('vscode');
    host.trusted = false;
    try {
      host.buttonAnswers = ['Yes, prepare'];
      host.pickAnswers = [-1];
      await vscode.commands.executeCommand('atrio.prepareReset', 'cto');
      const pick = host.prompts.find((p) => p.kind === 'quickPick');
      const items = pick?.items ?? [];
      assert.ok(items.length === 1 && /Copy/.test(items[0]), items.join(' | '));
      assert.match(pick?.placeholder ?? '', /not trusted/);
    } finally {
      host.trusted = true;
    }
  });

  test('the delivery guards: control characters, an untrusted folder, a resumed window, a Windows launcher', () => {
    const { clipboardOnly } = require('../../src/actions/deliver');
    const { compactedSince } = require('../../src/actions/resetSteps');
    const { startError } = require('../../src/actions/explain');
    assert.strictEqual(clipboardOnly('/demo-tl-oldtonew', true), undefined);
    assert.match(clipboardOnly('line one\nline two', true), /line break/);
    assert.match(clipboardOnly('text\r', true), /line break/);
    assert.match(clipboardOnly('\x1b[2J', true), /control character/);
    assert.match(clipboardOnly('/compact', false), /not trusted/);

    const sent = 1_000_000;
    const g = (seen: Record<string, number>, handedOff: boolean) => ({ seen, handedOff }) as never;
    assert.ok(!compactedSince(g({ 'session-start': sent + 5000 }, true), sent), 'a resume is no compaction');
    assert.ok(!compactedSince(g({ 'session-start': sent + 5000 }, false), sent), 'no pre-compact, no compaction');
    assert.ok(!compactedSince(g({ 'pre-compact': sent - 60_000, 'session-start': sent + 5000 }, false), sent), 'an old compaction does not count');
    assert.ok(!compactedSince(g({ 'pre-compact': sent + 1000, 'session-start': sent + 5000 }, true), sent), 'the mark still set');
    assert.ok(compactedSince(g({ 'pre-compact': sent + 1000, 'session-start': sent + 5000 }, false), sent));

    const enoent = Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' });
    assert.match(startError('claude', enoent), /full path/);
  });

  test('the gauge records the hand-over: the save is marked recorded', async () => {
    const file = path.join(machine, 'roleopt-state', `${SID.tl}.json`);
    const st = JSON.parse(fs.readFileSync(file, 'utf8'));
    st.handed_off = true;
    st.handed_off_at = Date.now() / 1000 + 1;
    fs.writeFileSync(file, JSON.stringify(st));
    await api.refresh();
    await tick();
    const rec = api.steps()?.history.find((r) => r.seat === 'tl' && r.kind === 'save' && r.outcome !== 'not sent');
    assert.strictEqual(rec?.outcome, 'recorded');
  });

  test('no record within 20 minutes: the save is marked not recorded, with what to look at', async () => {
    const vscode = require('vscode');
    // The gauge's record is a second ahead: a press inside that second would read it as its own.
    await new Promise((r) => setTimeout(r, 2100));
    host.buttonAnswers = ['Go on anyway', 'Go on'];
    host.pickAnswers = [0];
    await vscode.commands.executeCommand('atrio.saveBeforeReset', 'tl');
    const steps = api.steps();
    const snap = api.snapshot();
    assert.ok(steps && snap);
    steps.check(snap, Date.now() + 21 * 60_000);
    const rec = steps.history.find((r) => r.seat === 'tl' && r.kind === 'save');
    assert.strictEqual(rec?.outcome, 'not recorded');
    assert.match(rec?.note ?? '', /Look at the window/);
  });

  test('Compact: locked while the state file is not pushed; then it warns and offers /compact', async function () {
    this.timeout(90_000);
    const vscode = require('vscode');
    await vscode.commands.executeCommand('atrio.safeReset', 'tl');
    assert.match(host.prompts[0]?.message ?? '', /Step 2 first: .*this project has no remote to push to/);

    const remote = tmp('remote');
    execFileSync('git', ['init', '-q', '--bare', remote]);
    execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: workspace });
    execFileSync('git', ['push', '-q', '-u', 'origin', 'main'], { cwd: workspace });
    try {
      host.reset();
      host.clipboard = '';
      host.buttonAnswers = ['Go on anyway', 'Compact anyway'];
      host.pickAnswers = [0];
      await vscode.commands.executeCommand('atrio.safeReset', 'tl');
      assert.strictEqual(host.clipboard, '/compact');
      assert.strictEqual(api.steps()?.history[0].outcome, 'waiting');

      const file = path.join(machine, 'roleopt-state', `${SID.tl}.json`);
      // A resumed window starts a session too, but runs no compaction and keeps its hand-over mark: not evidence.
      const st = JSON.parse(fs.readFileSync(file, 'utf8'));
      st.seen = { ...st.seen, 'session-start': Date.now() / 1000 + 1 };
      fs.writeFileSync(file, JSON.stringify(st));
      await api.refresh();
      await tick();
      assert.strictEqual(api.steps()?.history[0].outcome, 'waiting');

      // A compaction: the pre-compact hook, then the new session, and the gauge clears the hand-over mark.
      st.seen = { ...st.seen, 'pre-compact': Date.now() / 1000 + 1, 'session-start': Date.now() / 1000 + 2 };
      st.handed_off = false;
      st.fired = [];
      fs.writeFileSync(file, JSON.stringify(st));
      await api.refresh();
      await tick();
      assert.strictEqual(api.steps()?.history[0].outcome, 'recorded');
    } finally {
      execFileSync('git', ['remote', 'remove', 'origin'], { cwd: workspace });
      cleanup(remote);
    }
  });

  test('the experimental Claude Code tab: offered only when on, and the link carries the text and the session', async () => {
    const vscode = require('vscode');
    host.buttonAnswers = ['Yes, prepare'];
    host.pickAnswers = [-1];
    await vscode.commands.executeCommand('atrio.prepareReset', 'cto');
    assert.ok(!(host.prompts[0]?.items ?? []).some((l) => /Claude Code tab/.test(l)));

    host.reset();
    host.config['atrio.experimental.claudePanelLink'] = true;
    try {
      host.buttonAnswers = ['Yes, prepare'];
      host.pickAnswers = [0];
      await vscode.commands.executeCommand('atrio.prepareReset', 'cto');
      const i = pickIndex('Open it in a Claude Code tab');
      assert.ok(i >= 0);
      host.reset();
      host.pickAnswers = [i];
      host.buttonAnswers = ['Yes, prepare', undefined];
      host.opened = [];
      await vscode.commands.executeCommand('atrio.prepareReset', 'cto');
      assert.deepStrictEqual(host.opened, [], 'Cancel on the are-you-sure box opens nothing');
      host.reset();
      host.pickAnswers = [i];
      host.buttonAnswers = ['Yes, prepare', 'Send'];
      host.opened = [];
      await vscode.commands.executeCommand('atrio.prepareReset', 'cto');
      const url = host.opened.pop() ?? '';
      assert.ok(url.startsWith('vscode://anthropic.claude-code/open?prompt=Manual%2055%25%20step'), url);
      assert.ok(url.endsWith(`&session=${SID.cto}`), url);
    } finally {
      delete host.config['atrio.experimental.claudePanelLink'];
    }
  });

  test('Answer: the CEO\'s own words go to the window that asked, quoting the question', async () => {
    const need = api.snapshot()?.needs[0];
    assert.ok(need);
    host.inputAnswers = ['Yes, the CSV first.'];
    host.pickAnswers = [0];
    host.clipboard = '';
    sidebar.webview.send({ type: 'answer', needId: need.id });
    await until(() => !!host.clipboard);
    assert.ok(host.clipboard.startsWith('The CEO, on "'), host.clipboard);
    assert.ok(host.clipboard.endsWith(': Yes, the CSV first.'));
    assert.match(host.clipboard, /\(board\/[^)]+:\d+\)/);
  });

  test('Answer typed in the view: Copy goes straight to the whole-text confirmation, with no box at the top', async () => {
    const need = api.snapshot()?.needs[0];
    assert.ok(need);
    host.buttonAnswers = ['Copy'];
    host.clipboard = '';
    sidebar.webview.send({ type: 'answer', needId: need.id, text: 'Yes, the CSV first.', via: 'clipboard' });
    await until(() => !!host.clipboard);
    assert.ok(host.clipboard.startsWith('The CEO, on "'), host.clipboard);
    assert.ok(host.clipboard.endsWith(': Yes, the CSV first.'));
    assert.ok(!host.prompts.some((p) => p.kind === 'inputBox' || p.kind === 'quickPick'), 'no input box and no list at the top of the window');
    assert.ok(host.prompts.some((p) => p.kind === 'info' && /Copy/.test(p.message) === false), 'a confirmation was shown');
  });

  test('Answer typed in the view: a cancelled confirmation copies nothing; an unknown way falls back to the setting', async () => {
    const need = api.snapshot()?.needs[0];
    host.buttonAnswers = [undefined];
    host.clipboard = 'untouched';
    sidebar.webview.send({ type: 'answer', needId: need?.id, text: 'No.', via: 'clipboard' });
    // The step rebuilds the snapshot before it asks. Wait for the confirmation itself, so this message is answered
    // (cancelled) here, not left running into the next part or the next test, where it would take their answers.
    const confirmation = () => host.prompts.some((p) => p.kind === 'info' && (p.items ?? []).includes('Copy'));
    await until(confirmation);
    assert.ok(confirmation(), 'the whole-text confirmation was shown');
    await tick();
    assert.strictEqual(host.clipboard, 'untouched');
    host.reset();
    host.pickAnswers = [-1];
    sidebar.webview.send({ type: 'answer', needId: need?.id, text: 'No.', via: 'rm -rf' });
    await until(() => host.prompts.length > 0);
    assert.ok(host.prompts.some((p) => p.kind === 'quickPick'), 'the setting (ask) decides');
    assert.strictEqual(host.clipboard, 'untouched');
  });

  test('a message waits for no build, runs no git, and goes by the records as they are at the press', async () => {
    const need = api.snapshot()?.needs[0];
    assert.strictEqual(need?.askRole, 'cto');
    const seatFile = path.join(workspace, '.claude', 'atrio', 'seats', 'cto.json');
    const seat = fs.readFileSync(seatFile, 'utf8');
    const answer = () => sidebar.webview.send({ type: 'answer', needId: need?.id, text: 'Yes.', via: 'clipboard' });
    // Every git call from here is held: a rebuild in hand never ends, and each call is counted.
    const cp = require('child_process') as { execFile: (...a: unknown[]) => unknown };
    const real = cp.execFile;
    const held: unknown[][] = [];
    let build: Promise<unknown> | undefined;
    await api.refresh();
    // A rebuild with every answer kept starts no git, and this one must have a call to hang on.
    clearActivityCache();
    cp.execFile = (...a: unknown[]) => held.push(a);
    try {
      build = api.refresh();
      let calls = -1;
      while (calls !== held.length || !calls) {
        calls = held.length;
        await new Promise((r) => setTimeout(r, 500));
      }
      // The window changed after the last snapshot: the message goes to the one the seat file names now.
      const next = '99999999-aaaa-bbbb-cccc-000000000000';
      fs.writeFileSync(seatFile, JSON.stringify({ ...JSON.parse(seat), session_id: next }));
      host.buttonAnswers = ['Copy'];
      host.clipboard = '';
      answer();
      await until(() => !!host.clipboard);
      assert.ok(host.clipboard.endsWith(': Yes.'), host.clipboard);
      await tick();
      assert.strictEqual(api.steps()?.history[0].sessionId, next);
      // And a window that went away since is refused.
      fs.writeFileSync(seatFile, '{}');
      host.reset();
      host.clipboard = 'untouched';
      answer();
      await until(() => host.prompts.length > 0);
      assert.match(host.prompts[0]?.message ?? '', /^No seat file names a window for the CTO/);
      assert.strictEqual(host.clipboard, 'untouched');
      assert.strictEqual(held.length, calls, 'no git process for a message');
    } finally {
      cp.execFile = real;
      fs.writeFileSync(seatFile, seat);
      held.forEach((a) => real(...a));
      await build;
      await api.refresh();
    }
  });

  test('a press for a question that is gone sends nothing and says so', async () => {
    host.clipboard = 'untouched';
    sidebar.webview.send({ type: 'answer', needId: 'board:000000000000', text: 'Yes.', via: 'clipboard' });
    await until(() => host.prompts.length > 0);
    assert.deepStrictEqual(host.prompts.map((p) => p.message), ['Nothing was sent: that question is no longer on record as it was when you pressed.']);
    assert.strictEqual(host.clipboard, 'untouched');
  });

  test('Grill me first: off by default sends nothing; on, it asks the role to question the CEO, quoting the question', async () => {
    const need = api.snapshot()?.needs.find((n) => n.id.startsWith('brief:demo-20261215-1:'));
    assert.ok(need);
    host.reset();
    host.clipboard = 'untouched';
    sidebar.webview.send({ type: 'grill', needId: need.id });
    for (let i = 0; i < 20; i++) {
      await tick();
    }
    assert.strictEqual(host.clipboard, 'untouched');
    assert.deepStrictEqual(host.prompts, []);
    host.config['atrio.grillMe'] = true;
    try {
      host.pickAnswers = [0];
      host.buttonAnswers = ['Copy'];
      sidebar.webview.send({ type: 'grill', needId: need.id });
      await until(() => host.clipboard !== 'untouched');
      assert.match(host.clipboard, /^The CEO, on "Whether the export includes the reviews, or the briefs only\." \(board\/briefs\/demo-20261215-1\.md:\d+\): before I answer, grill me/);
    } finally {
      delete host.config['atrio.grillMe'];
    }
  });

  test('Help: a bug report and a question go to the extension\'s own issues; the details hold versions only', async () => {
    host.opened = [];
    host.clipboard = 'untouched';
    sidebar.webview.send({ type: 'help', what: 'bug' });
    sidebar.webview.send({ type: 'help', what: 'support' });
    sidebar.webview.send({ type: 'help', what: 'https://example.com' });
    sidebar.webview.send({ type: 'help', what: 'details' });
    for (let i = 0; i < 20 && host.clipboard === 'untouched'; i++) {
      await tick();
    }
    assert.deepStrictEqual(host.opened, ['https://github.com/ori-atary/atrio-vscode/issues/new?template=bug.md', 'https://github.com/ori-atary/atrio-vscode/issues']);
    assert.match(host.clipboard, /^ATRIO for VS Code: .+\nVS Code: 1\.94\.0-fake\nATRIO Standard: .+\nSystem: /);
    assert.ok(!host.clipboard.includes(workspace) && !host.clipboard.includes(path.basename(workspace)), 'no project path or name');
  });

  test('the board and help open as editor tabs, by command and from the sidebar', async () => {
    const vscode = require('vscode');
    await vscode.commands.executeCommand('atrio.openBoard');
    assert.strictEqual(api.mainTab(), 'board');
    await vscode.commands.executeCommand('atrio.help');
    assert.strictEqual(api.mainTab(), 'help');
    sidebar.webview.send({ type: 'openTab', tab: 'board' });
    await tick();
    assert.strictEqual(api.mainTab(), 'board');
    sidebar.webview.send({ type: 'openTab', tab: 'javascript:alert(1)' });
    await tick();
    assert.strictEqual(api.mainTab(), 'board');
    sidebar.webview.send({ type: 'openTab', tab: 'board', focus: 'row:9' });
    await tick();
    assert.strictEqual(api.mainFocus(), 'row:9', 'the card to bring into view goes with the tab');
    sidebar.webview.send({ type: 'openTab', tab: 'board', focus: 'row:"><img src=x>' });
    await tick();
    assert.strictEqual(api.mainFocus(), 'row:9', 'a key that is not a card key is dropped');
    const board = api.mainData()?.board ?? [];
    assert.ok(board.some((c) => c.column === 'progress' && c.brief === 'demo-20261215-1'));
  });

  test('Answer with no words sends nothing', async () => {
    const need = api.snapshot()?.needs[0];
    host.inputAnswers = ['   '];
    host.clipboard = 'untouched';
    sidebar.webview.send({ type: 'answer', needId: need?.id });
    await tick();
    assert.strictEqual(host.clipboard, 'untouched');
    assert.ok(!host.prompts.some((p) => p.kind === 'quickPick'));
  });

  test('the CEO page opens the claude.ai page on record, and nothing else', async () => {
    host.opened = [];
    await require('vscode').commands.executeCommand('atrio.openCeoPage');
    assert.deepStrictEqual(host.opened, ['https://claude.ai/artifact/SampleCeoPage01']);
  });

  test('a hidden sidebar slows the poll and a shown one asks for fresh data', async () => {
    const posts = sidebar.webview.posted.length;
    sidebar.hide();
    sidebar.show();
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(sidebar.webview.posted.length > posts);
  });

  test('a new gauge reading shows within seconds, not at the next poll: the quick look sees the file\'s new time', async () => {
    const file = path.join(machine, 'roleopt-state', `${SID.tl}.json`);
    const st = JSON.parse(fs.readFileSync(file, 'utf8'));
    await new Promise((r) => setTimeout(r, 2300)); // one quick look first, to learn the file's time
    st.pct = 57;
    st.reading = { ...(st.reading ?? {}), at: Date.now() / 1000 };
    fs.writeFileSync(file, JSON.stringify(st));
    const end = Date.now() + 4500;
    while (Date.now() < end && !host.log.some((l) => /a file outside the folder changed/.test(l))) {
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(host.log.some((l) => /rebuilt \(a file outside the folder changed/.test(l)), 'rebuilt on the quick look');
    assert.strictEqual(api.snapshot()?.roles.find((r) => r.seat === 'tl')?.gauge?.pct, 57);
  });
});

suite('host: the sidebar icon always shows, and says why when there is no project', () => {
  const dispose = (ctx: ReturnType<typeof context>) => {
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
  };
  setup(() => {
    host.reset();
    host.context.clear();
    host.config = {};
  });

  test('the manifest: the extension starts in every window, and one of the two views always shows', () => {
    assert.ok(pkg.activationEvents.includes('onStartupFinished'), 'activates with no project too, so the icon is not hidden');
    const views: { id: string; when?: string }[] = pkg.contributes.views.atrio;
    const when = Object.fromEntries(views.map((v) => [v.id, v.when]));
    assert.strictEqual(when['atrio.sidebar'], 'atrio.state == active');
    assert.strictEqual(when['atrio.welcome'], 'atrio.state != active');
    const welcome: { view: string; when: string; contents: string }[] = pkg.contributes.viewsWelcome;
    for (const w of ['!atrio.state', 'atrio.state == noFolder', 'atrio.state == none', 'atrio.state == badSetting']) {
      assert.ok(welcome.some((e) => e.view === 'atrio.welcome' && e.when === w), `welcome text for ${w}`);
    }
    const ours: string[] = pkg.contributes.commands.map((c: { command: string }) => c.command);
    for (const e of welcome) {
      for (const m of e.contents.matchAll(/\(command:(atrio\.[\w.]+)/g)) {
        assert.ok(ours.includes(m[1]), `${m[1]} is a declared command`);
      }
    }
  });

  test('no folder open: the welcome view says so and offers Open Folder', async () => {
    host.workspaceFolders = [];
    const ctx = context(EXT);
    const api = await ext.activate(ctx as never);
    assert.strictEqual(api.root, undefined);
    assert.strictEqual(api.state, 'noFolder');
    assert.strictEqual(host.context.get('atrio.state'), 'noFolder');
    assert.ok(host.treeProviders.has('atrio.welcome'), 'the welcome view has a provider, so it shows its text');
    dispose(ctx);
  });

  test('a folder with no project: state none, and Choose the project folder remembers a picked project and offers a reload', async () => {
    const empty = tmp('empty');
    const workspace = makeProject();
    host.workspaceFolders = [{ uri: Uri.file(empty), name: 'empty', index: 0 }];
    const ctx = context(EXT);
    const api = await ext.activate(ctx as never);
    assert.strictEqual(api.state, 'none');
    assert.strictEqual(host.context.get('atrio.state'), 'none');
    host.dialogAnswers = [empty];
    await require('vscode').commands.executeCommand('atrio.chooseProjectFolder');
    assert.ok(host.prompts.some((p) => p.kind === 'warning' && /holds no ATRIO project/.test(p.message)), 'a folder with no project is refused, in words');
    assert.strictEqual(ctx.workspaceState.get('atrio.pickedFolder'), undefined);
    host.reset();
    host.dialogAnswers = [workspace];
    host.buttonAnswers = [undefined];
    await require('vscode').commands.executeCommand('atrio.chooseProjectFolder');
    assert.strictEqual(ctx.workspaceState.get('atrio.pickedFolder'), workspace);
    assert.ok(host.prompts.some((p) => p.kind === 'info' && /after a reload/.test(p.message)));
    assert.ok(!fs.existsSync(path.join(empty, '.vscode')), 'no file is written in the folder');
    dispose(ctx);
    cleanup(empty, workspace);
  });

  test('an idle command offers to choose the project folder instead of a dead end', async () => {
    const empty = tmp('empty');
    host.workspaceFolders = [{ uri: Uri.file(empty), name: 'empty', index: 0 }];
    const ctx = context(EXT);
    await ext.activate(ctx as never);
    host.buttonAnswers = [undefined];
    await require('vscode').commands.executeCommand('atrio.openMap');
    const p = host.prompts.find((x) => x.kind === 'info');
    assert.match(p?.message ?? '', /No ATRIO project is open/);
    dispose(ctx);
    cleanup(empty);
  });

  test('a setting that names a folder with no project: state badSetting', async () => {
    const empty = tmp('empty');
    host.workspaceFolders = [{ uri: Uri.file(empty), name: 'empty', index: 0 }];
    host.config = { 'atrio.projectFolder': path.join(empty, 'nowhere') };
    const ctx = context(EXT);
    const api = await ext.activate(ctx as never);
    assert.strictEqual(api.state, 'badSetting');
    dispose(ctx);
    cleanup(empty);
  });

  test('a window opened on the folder above the repo finds the project one level below', async () => {
    const parent = tmp('parent');
    const workspace = makeProject();
    const repo = path.join(parent, 'my-repo');
    fs.renameSync(workspace, repo);
    fs.mkdirSync(path.join(parent, 'other'));
    fs.mkdirSync(path.join(parent, 'node_modules', 'x', 'board'), { recursive: true });
    const machine = makeMachine({ now: Date.now() });
    host.workspaceFolders = [{ uri: Uri.file(parent), name: 'parent', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': machine };
    const ctx = context(EXT);
    const api = await ext.activate(ctx as never);
    assert.strictEqual(api.root, repo);
    assert.strictEqual(api.state, 'active');
    assert.strictEqual(host.context.get('atrio.state'), 'active');
    dispose(ctx);
    cleanup(parent, machine);
  });
});

suite('host: shutting down', () => {
  test('after deactivation no timer is left running (a view hidden late does not restart the poll)', async () => {
    const workspace = makeProject();
    const machine = makeMachine({ now: Date.now() });
    host.workspaceFolders = [{ uri: Uri.file(workspace), name: 'sample', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': machine };
    const ctx = context(EXT);
    await ext.activate(ctx as never);
    const v = new FakeView();
    host.viewProviders.get('atrio.sidebar')?.resolveWebviewView(v);
    const before = (process as unknown as { getActiveResourcesInfo(): string[] }).getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
    await tick();
    const after = (process as unknown as { getActiveResourcesInfo(): string[] }).getActiveResourcesInfo().filter((r) => r === 'Timeout').length;
    assert.ok(after < before, `timers before ${before}, after ${after}`);
    cleanup(workspace, machine);
  });
});

suite('host: paths on Windows', () => {
  test('a steady stream of file events still rebuilds within two seconds, and a burst is one rebuild', async () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PanelModel } = require('../../src/model') as typeof import('../../src/model');
    const model = new PanelModel({ root: EXT, log: { appendLine: () => undefined } as never });
    let builds = 0;
    model.refresh = async () => {
      builds++;
      return undefined as never;
    };
    try {
      for (let i = 0; i < 20; i++) {
        model.request('burst');
      }
      await new Promise((r) => setTimeout(r, 600));
      assert.strictEqual(builds, 1, 'a burst is one rebuild');
      builds = 0;
      const end = Date.now() + 2600;
      while (Date.now() < end) {
        model.request('churn');
        await new Promise((r) => setTimeout(r, 100));
      }
      assert.ok(builds >= 1, 'a file written every 100 ms must not hold the rebuild off for ever');
    } finally {
      model.dispose();
    }
  });

  test('a lower-case drive letter from VS Code is written as git and a terminal write it', async () => {
    const { canonicalPath } = await import('../../src/extension');
    assert.strictEqual(canonicalPath('c:\\Users\\me\\proj', 'win32'), 'C:\\Users\\me\\proj');
    assert.strictEqual(canonicalPath('D:\\proj', 'win32'), 'D:\\proj');
    assert.strictEqual(canonicalPath('c:/x', 'linux'), 'c:/x');
    assert.strictEqual(canonicalPath('/home/me/proj', 'win32'), '/home/me/proj');
  });
});

suite('host: a press asks git anew', () => {
  test("no press is answered by a kept check of the state file, nor by a build waiting to start with one", async () => {
    const root = makeProject();
    const remote = tmp('remote');
    const machine = makeMachine({ now: Date.now(), gauge: { tl: { handed_off: true, handed_off_at: Math.floor(Date.now() / 1000) } } });
    const run = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore' });
    run(remote, 'init', '-q', '--bare');
    run(root, 'remote', 'add', 'origin', remote);
    run(root, 'push', '-q', '-u', 'origin', 'main');
    host.config = { 'atrio.claudeConfigDir': machine };
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { PanelModel } = require('../../src/model') as typeof import('../../src/model');
    const model = new PanelModel({ root, log: { appendLine: () => undefined } as never });
    const is = async (snap: ReturnType<typeof model.refresh>) => (await snap).roles.find((r) => r.seat === 'tl')?.stateCommit?.status;
    try {
      assert.strictEqual(await is(model.refresh('poll')), 'ok');
      // A change no stamp sees, so only asking git can tell.
      run(root, 'branch', '--unset-upstream');
      const inHand = model.refresh('poll');
      const waiting = model.refresh('poll');
      const press = model.refresh('step');
      assert.deepStrictEqual([await is(inHand), await is(waiting), await is(press)], ['ok', 'no-upstream', 'no-upstream']);
      run(root, 'branch', '-q', '-u', 'origin/main');
      assert.strictEqual(await is(model.refresh('poll')), 'no-upstream');
      assert.strictEqual(await is(model.refresh('step')), 'ok');
    } finally {
      model.dispose();
      cleanup(root, remote, machine);
    }
  });
});
