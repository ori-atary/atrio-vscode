// The extension in a real VS Code, on the sample project. Every prompt the CEO would answer goes through a
// scripted UI, so each test states which answer it gives; nothing here presses Enter in a terminal.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import type { PanelApi } from '../../../src/extension';
import type { DeliveryUi } from '../../../src/actions/deliver';
import { prepareText } from '../../../src/actions/stepRules';

const SID_CTO = '11111111-aaaa-4bbb-8ccc-000000000001';

async function until<T>(what: string, get: () => T | undefined | Promise<T | undefined>, ms = 20_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (v) {
      return v;
    }
    if (Date.now() > end) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}

interface Script {
  picks: string[];
  confirms: boolean[];
  refusals: string[];
  warnings: string[];
  infos: string[];
  terminal?: vscode.Terminal;
  choose: (labels: string[]) => number;
}

function scripted(s: Script): DeliveryUi {
  return {
    async pick(_title, _placeholder, choices) {
      s.picks.push(...choices.map((c) => c.label));
      const i = s.choose(choices.map((c) => c.label));
      return i >= 0 ? choices[i] : undefined;
    },
    async confirm() {
      return s.confirms.shift() ?? false;
    },
    async pickTerminal() {
      return s.terminal;
    },
    info(message) {
      s.infos.push(message);
    },
    async warn(message) {
      s.warnings.push(message);
      return true;
    },
    async refuse(message) {
      s.refusals.push(message);
      return false;
    },
  };
}

const fresh = (choose: Script['choose'], terminal?: vscode.Terminal): Script => ({ picks: [], confirms: [], refusals: [], warnings: [], infos: [], terminal, choose });

suite('ATRIO for VS Code', () => {
  let api: PanelApi;
  const workspace = process.env.ATRIO_VSCODE_TEST_WORKSPACE ?? '';
  const machine = process.env.ATRIO_VSCODE_TEST_MACHINE ?? '';

  suiteSetup(async () => {
    const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'atrio-vscode');
    assert.ok(ext, 'the extension is installed in the test host');
    api = (await ext.activate()) as PanelApi;
  });

  test('it finds the project in the open folder', () => {
    assert.ok(api.root);
    assert.strictEqual(fs.realpathSync(api.root), fs.realpathSync(workspace));
  });

  test('the snapshot reads the board, the gauges, the transcripts and git', async () => {
    const s = await until('a snapshot', () => api.refresh());
    assert.ok(s.ok, s.warnings.join(' | '));
    assert.deepStrictEqual(s.roles.map((r) => r.gauge?.pct), [42, 18, 57]);
    assert.strictEqual(s.project.version, '2.6');
    assert.strictEqual(s.roles[2].transcript?.subAgents.length, 2);
    assert.ok(s.activity.length >= 8, `activity: ${s.activity.length}`);
    assert.ok(s.needs.length > 0);
  });

  test('the status bar shows each window\'s gauge', async () => {
    const t = await until('the status text', () => (/CTO 42%/.test(api.statusText() ?? '') ? api.statusText() : undefined));
    assert.match(t, /Architect 18%/);
    assert.match(t, /TL 57%/);
  });

  test('the sidebar opens and gets its data', async () => {
    await vscode.commands.executeCommand('atrio.sidebar.focus');
    const d = await until('sidebar data', () => api.sidebarData());
    assert.strictEqual(d.roles.length, 3);
    assert.ok(d.inFlight.some((b) => b.id === 'demo-20261215-1'));
  });

  test('the map, the timeline, a role page, the board, the CEO page and help each open as a tab', async () => {
    for (const [cmd, arg, tab] of [
      ['atrio.openMap', undefined, 'map'],
      ['atrio.openTimeline', undefined, 'timeline'],
      ['atrio.openRole', 'tl', 'role:tl'],
      ['atrio.openBoard', undefined, 'board'],
      ['atrio.openDecisions', undefined, 'ceo'],
      ['atrio.help', undefined, 'help'],
    ] as const) {
      await vscode.commands.executeCommand(cmd, arg);
      await until(`the ${tab} tab`, () => api.mainTab() === tab);
    }
    const d = await until('main data', () => api.mainData());
    assert.ok(d.activity.length > 0);
    assert.strictEqual(d.timeline.days.length, 5);
    assert.ok(Array.isArray(d.board), 'the board data reaches the tab');
  });

  test('Prepare to reset copies the 55% notice for the CTO, only after the choice', async () => {
    const s = fresh((labels) => labels.findIndex((l) => l.startsWith('Copy it')));
    api.setDeliveryUi(scripted(s));
    await vscode.env.clipboard.writeText('');
    await vscode.commands.executeCommand('atrio.prepareReset', 'cto');
    assert.strictEqual(await vscode.env.clipboard.readText(), prepareText(60));
    const rec = api.steps()?.history[0];
    assert.strictEqual(rec?.kind, 'prepare');
    assert.strictEqual(rec?.outcome, 'no record expected');
  });

  test('a cancelled choice sends nothing and records nothing as sent', async () => {
    const s = fresh(() => -1);
    api.setDeliveryUi(scripted(s));
    await vscode.env.clipboard.writeText('untouched');
    await vscode.commands.executeCommand('atrio.prepareReset', 'architect');
    assert.strictEqual(await vscode.env.clipboard.readText(), 'untouched');
    assert.strictEqual(api.steps()?.history[0].outcome, 'not sent');
  });

  test('Save before reset types /<oldtonew> into the chosen terminal without Enter, and remembers it', async () => {
    const got: string[] = [];
    const write = new vscode.EventEmitter<string>();
    const pty: vscode.Pseudoterminal = { onDidWrite: write.event, open: () => undefined, close: () => undefined, handleInput: (d) => got.push(d) };
    const term = vscode.window.createTerminal({ name: 'architect window', pty });
    await until('the terminal', () => vscode.window.terminals.includes(term));
    const s = fresh((labels) => labels.findIndex((l) => l.startsWith('Choose the terminal')), term);
    s.confirms.push(true); // the are-you-sure box before anything is typed
    api.setDeliveryUi(scripted(s));
    await vscode.commands.executeCommand('atrio.saveBeforeReset', 'architect');
    const typed = await until('typed text', () => (got.join('') ? got.join('') : undefined), 5000);
    assert.strictEqual(typed, '/atrio-architect-oldtonew');
    assert.ok(!/[\r\n]/.test(typed), 'no Enter was sent');
    assert.strictEqual(api.steps()?.history[0].outcome, 'waiting');

    const again = fresh((labels) => labels.findIndex((l) => l.startsWith("Type it into terminal 'architect window'")));
    again.confirms.push(true);
    api.setDeliveryUi(scripted(again));
    got.length = 0;
    await vscode.commands.executeCommand('atrio.saveBeforeReset', 'architect');
    assert.ok(again.picks.some((l) => l.startsWith("Type it into terminal 'architect window'")), 'the bound terminal is offered');
    await until('typed again', () => got.join('') === '/atrio-architect-oldtonew');
    term.dispose();
  });

  test('a save is marked recorded once the gauge records the hand-over', async () => {
    const file = path.join(machine, 'roleopt-state', `${'22222222-aaaa-4bbb-8ccc-000000000002'}.json`);
    const st = JSON.parse(fs.readFileSync(file, 'utf8'));
    st.handed_off = true;
    st.handed_off_at = Date.now() / 1000;
    fs.writeFileSync(file, JSON.stringify(st));
    await api.refresh();
    const rec = await until('the recorded save', () => api.steps()?.history.find((r) => r.kind === 'save' && r.outcome === 'recorded'));
    assert.strictEqual(rec.seat, 'architect');
  });

  test('Safe reset is refused while the experimental setting is off', async () => {
    const s = fresh(() => 0);
    api.setDeliveryUi(scripted(s));
    const before = api.steps()?.history.length;
    await vscode.commands.executeCommand('atrio.safeReset', 'cto');
    assert.match(s.refusals[0] ?? '', /experimental and off/);
    assert.strictEqual(api.steps()?.history.length, before);
    assert.deepStrictEqual(s.picks, []);
  });

  test('with the setting on, Safe reset still refuses a window with no hand-over, and offers /compact after one', async () => {
    const cfg = vscode.workspace.getConfiguration('atrio');
    await cfg.update('experimental.safeReset', true, vscode.ConfigurationTarget.Workspace);
    try {
      const s = fresh((labels) => labels.findIndex((l) => l.startsWith('Copy it')));
      api.setDeliveryUi(scripted(s));
      await vscode.commands.executeCommand('atrio.safeReset', 'cto');
      assert.match(s.refusals[0] ?? '', /no hand-over/);

      await vscode.env.clipboard.writeText('');
      await vscode.commands.executeCommand('atrio.safeReset', 'architect');
      assert.ok(s.warnings.length >= 1, 'the not-yet-proven warning was shown');
      assert.strictEqual(await vscode.env.clipboard.readText(), '/compact');
      assert.strictEqual(api.steps()?.history[0].outcome, 'waiting');
    } finally {
      await cfg.update('experimental.safeReset', undefined, vscode.ConfigurationTarget.Workspace);
    }
  });

  test('the experimental Claude Code tab is not offered while its setting is off', async () => {
    const s = fresh(() => -1);
    api.setDeliveryUi(scripted(s));
    await vscode.commands.executeCommand('atrio.prepareReset', 'cto');
    assert.ok(!s.picks.some((l) => /Claude Code tab/.test(l)));
    assert.ok(SID_CTO);
  });

  test('a new brief on disk shows up without a manual refresh', async () => {
    fs.writeFileSync(
      path.join(workspace, 'board', 'briefs', 'demo-20261215-9.md'),
      '---\nid: demo-20261215-9\nfrom: CTO\nto: TL\ndate: 2026-12-15\nclass: fast\n---\n# Brief demo-20261215-9: a late brief\n',
    );
    await until('the new brief', () => api.snapshot()?.briefs.some((b) => b.id === 'demo-20261215-9'), 15_000);
  });
});
