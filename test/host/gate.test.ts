// The lock at the last moment, and the CEO's own word for a push: the records change while a box is open, and
// nothing may then be copied, typed or opened.

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { FakeTerminal, FakeView, Uri, context, host } from './fakeVscode';
import { SID, cleanup, makeMachine, makeProject, tmp } from '../helpers';
import type { PanelApi } from '../../src/extension';
import type { Choice, DeliveryUi } from '../../src/actions/deliver';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { Deliverer } = require('../../src/actions/deliver') as typeof import('../../src/actions/deliver');
const media = (f: string) => fs.readFileSync(path.join(EXT, 'media', f), 'utf8');
const sleep = () => new Promise((r) => setTimeout(r, 20));
const until = async (cond: () => boolean, ms = 30_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) {
    await sleep();
  }
  assert.ok(cond(), 'timed out');
};

suite('compact-roleopt: the lock is read again before anything goes', function () {
  this.timeout(120_000);

  let workspace: string;
  let machine: string;
  let remote: string;
  let ctx: ReturnType<typeof context>;
  let api: PanelApi;
  let view: FakeView;
  let pristine: string;
  const refusals: string[] = [];
  const asked: string[] = [];

  const gaugeFile = () => path.join(machine, 'roleopt-state', `${SID.cto}.json`);
  const gauge = (change: Record<string, unknown>) => fs.writeFileSync(gaugeFile(), JSON.stringify({ ...JSON.parse(fs.readFileSync(gaugeFile(), 'utf8')), ...change }));
  const state = () => path.join(workspace, 'board', 'state', 'cto.md');
  const seat = () => path.join(workspace, '.claude', 'atrio', 'seats', 'cto.json');
  const git = (...a: string[]) => execFileSync('git', a, { cwd: workspace });

  /** A UI that says yes to everything and runs `meanwhile` while the way to send is being picked. */
  const ui = (meanwhile: () => void, way: 'clipboard' | 'terminal' = 'clipboard'): DeliveryUi => ({
    pick: async (_t, _p, choices: Choice[]) => {
      meanwhile();
      return way === 'clipboard' ? choices[0] : choices.find((c) => c.method === 'choose-terminal');
    },
    confirm: async () => true,
    pickTerminal: async (_r, terminals) => terminals[0],
    info: () => undefined,
    warn: async (m) => (asked.push(m), true),
    yesNo: async (m) => (asked.push(m), true),
    choose: async () => 'Go on anyway',
    refuse: async (m) => (refusals.push(m), false),
  });

  const press = async (kind: 'prepare' | 'save' | 'compact' | 'message', text?: string) => api.steps()?.run(kind, 'cto', text);
  const handOver = () => gauge({ handed_off: true, handed_off_at: Date.now() / 1000 });
  const compacted = () => gauge({ handed_off: false, fired: [], seen: { 'pre-compact': Date.now() / 1000, 'session-start': Date.now() / 1000 + 1 } });

  suiteSetup(async () => {
    workspace = makeProject({ now: Date.now() });
    machine = makeMachine({ now: Date.now() });
    remote = tmp('remote');
    execFileSync('git', ['init', '-q', '--bare', remote]);
    git('remote', 'add', 'origin', remote);
    git('push', '-q', '-u', 'origin', 'main');
    pristine = fs.readFileSync(gaugeFile(), 'utf8');
    host.config = { 'atrio.claudeConfigDir': machine, 'atrio.activityHours': 48 };
    ctx = context(EXT);
    await start();
  });

  const start = async () => {
    host.workspaceFolders = [{ uri: Uri.file(workspace), name: 'sample', index: 0 }];
    api = await ext.activate(ctx as never);
    view = new FakeView();
    host.viewProviders.get('atrio.sidebar')?.resolveWebviewView(view);
  };
  const stop = () => {
    for (const d of ctx.subscriptions.splice(0)) {
      d.dispose();
    }
  };

  suiteTeardown(() => {
    stop();
    host.terminals = [];
    cleanup(workspace, machine, remote);
  });

  setup(() => {
    host.reset();
    host.clipboard = '';
    host.terminals = [];
    refusals.length = 0;
    asked.length = 0;
    fs.writeFileSync(gaugeFile(), pristine);
    git('checkout', '-q', '--', 'board/state/cto.md');
    ctx.workspaceState.update('atrio.sentSteps', []);
    stop();
  });

  const fresh = async (change: () => void) => {
    change();
    await start();
  };

  async function stopped(kind: 'prepare' | 'save' | 'compact', meanwhile: () => void, why: RegExp): Promise<void> {
    for (const way of ['clipboard', 'terminal'] as const) {
      const before = fs.readFileSync(gaugeFile(), 'utf8');
      const terminal = new FakeTerminal('cto window', 4321);
      host.terminals = [terminal];
      host.clipboard = '';
      refusals.length = 0;
      api.setDeliveryUi(ui(meanwhile, way));
      assert.strictEqual(await press(kind), undefined, `${kind} by ${way}`);
      assert.strictEqual(host.clipboard, '', `${kind} by ${way}: nothing copied`);
      assert.deepStrictEqual(terminal.typed, [], `${kind} by ${way}: nothing typed`);
      assert.match(refusals.join(' | '), /^Nothing was sent\. /);
      assert.match(refusals.join(' | '), why);
      assert.ok(!api.steps()?.history.some((r) => r.kind === kind), 'no record of a send');
      fs.writeFileSync(gaugeFile(), before);
      git('checkout', '-q', '--', 'board/state/cto.md');
      fs.rmSync(seat(), { force: true });
      await api.refresh();
    }
  }

  test('step 1: another window takes the seat while the boxes are open', async () => {
    await fresh(() => undefined);
    fs.mkdirSync(path.dirname(seat()), { recursive: true });
    const had = fs.existsSync(seat()) ? fs.readFileSync(seat(), 'utf8') : undefined;
    try {
      await stopped('prepare', () => fs.writeFileSync(seat(), JSON.stringify({ session_id: 'bbbbbbbb-0000-0000', skill: 'atrio-cto' })), /Another window holds the CTO seat/);
    } finally {
      if (had !== undefined) {
        fs.writeFileSync(seat(), had);
      }
    }
  });

  test('step 2: the window compacts by itself while the boxes are open', async () => {
    await fresh(() => gauge({ fired: ['soon'] }));
    await stopped('save', compacted, /Step 1 first/);
  });

  test('step 3: the window compacts by itself while the boxes are open', async () => {
    await fresh(handOver);
    await stopped('compact', compacted, /no hand-over/);
  });

  test('step 3: the state file changes while the boxes are open', async () => {
    await fresh(handOver);
    await stopped('compact', () => fs.appendFileSync(state(), '\nmore\n'), /not committed/);
  });

  test('step 3: a change that only git can tell, made while the boxes are open: the kept answer is not used', async () => {
    await fresh(handOver);
    await api.refresh();
    api.setDeliveryUi(ui(() => git('config', 'branch.main.merge', 'refs/heads/none')));
    try {
      assert.strictEqual(await press('compact'), undefined);
      assert.match(refusals.join(), /no upstream/);
      assert.strictEqual(host.clipboard, '');
    } finally {
      git('config', 'branch.main.merge', 'refs/heads/main');
    }
  });

  test('nothing changes: the line goes, and a second /compact is locked, also after a reload', async () => {
    await fresh(handOver);
    api.setDeliveryUi(ui(() => undefined));
    assert.strictEqual((await press('compact'))?.outcome, 'waiting');
    assert.strictEqual(host.clipboard, '/compact');
    host.clipboard = '';
    assert.strictEqual(await press('compact'), undefined);
    assert.match(refusals.join(), /If no compaction is recorded by \d\d:\d\d, step 3 opens again/);
    stop();
    await start();
    api.setDeliveryUi(ui(() => undefined));
    refusals.length = 0;
    assert.strictEqual(await press('compact'), undefined);
    assert.match(refusals.join(), /If no compaction is recorded by \d\d:\d\d, step 3 opens again/);
    assert.strictEqual(host.clipboard, '');
  });

  test('a message may not be /compact or /clear: it points to the steps', async () => {
    await fresh(() => undefined);
    api.setDeliveryUi(ui(() => undefined));
    for (const text of ['/compact', '/clear']) {
      refusals.length = 0;
      assert.strictEqual(await press('message', text), undefined);
      assert.match(refusals.join(), /compact-roleopt steps/);
      assert.strictEqual(host.clipboard, '');
    }
  });

  test('the step 1 box has a real No, and No sends nothing', async () => {
    await fresh(() => undefined);
    host.buttonAnswers = ['No'];
    await press('prepare');
    const box = host.prompts.find((p) => p.message === 'Prepare the CTO to reset?');
    assert.deepStrictEqual(box?.items, ['Yes, prepare', 'No']);
    assert.ok(!host.prompts.some((p) => p.kind === 'quickPick'));
    assert.strictEqual(host.clipboard, '');
  });

  test('no remote: the real link confirms the push, and the tick says it is yours; a later commit ends it', async () => {
    await fresh(handOver);
    git('remote', 'remove', 'origin');
    try {
      const ctoPage = async () => {
        await api.refresh();
        await sleep();
        const data = view.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop();
        const posted: unknown[] = [];
        const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { runScripts: 'outside-only' });
        const w = dom.window as unknown as Record<string, unknown> & { eval(s: string): unknown };
        w.acquireVsCodeApi = () => ({ postMessage: (m: unknown) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined });
        w.eval(media('common.js') + '\n' + media('main.js'));
        dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { ...JSON.parse(JSON.stringify(data)), tab: 'role:cto' } }));
        posted.length = 0;
        const set = dom.window.document.querySelector('.compact-set[aria-label="compact-roleopt for the CTO"]') as HTMLElement;
        return { set, posted, ticks: [...set.querySelectorAll('.cstep')].map((li) => li.querySelector('.tick')?.textContent === '\u2713') };
      };
      let s = await ctoPage();
      assert.deepStrictEqual(s.ticks, [true, false, false]);
      assert.match(s.set.textContent ?? '', /no remote to push to/);
      const link = s.set.querySelector('.cstep-confirm') as HTMLElement;
      assert.strictEqual(link.textContent, 'Confirm it yourself');
      link.click();
      assert.deepStrictEqual(s.posted, [{ type: 'confirmPush', seat: 'cto' }]);
      host.buttonAnswers = ['Yes, confirm it'];
      view.webview.send(s.posted[0]);
      await until(() => !!(ctx.workspaceState.get('atrio.confirmedPush') as Record<string, unknown> | undefined)?.cto);
      s = await ctoPage();
      assert.deepStrictEqual(s.ticks, [true, true, false]);
      assert.match(s.set.textContent ?? '', /the push is confirmed by you/);
      fs.appendFileSync(state(), '\nlater\n');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'later', 'board/state/cto.md');
      assert.deepStrictEqual((await ctoPage()).ticks, [true, false, false]);
    } finally {
      git('remote', 'add', 'origin', remote);
    }
  });

  /** Fails, where a press that waits on something that never settles would hang the whole suite. */
  const within = async <T>(p: Promise<T>, ms = 30_000): Promise<T> => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, fail) => (timer = setTimeout(() => fail(new Error('the press never came back')), ms)));
    try {
      return await Promise.race([p, late]);
    } finally {
      clearTimeout(timer);
    }
  };
  const never = <T>() => new Promise<T>(() => undefined);

  test('a refusal nobody closes does not hold the seat, and one that cannot be shown is logged', async () => {
    api.setDeliveryUi({ ...ui(() => undefined), refuse: () => never<boolean>() });
    await within(press('message', '/compact'));
    await within(press('message', 'after the refusal'));
    assert.strictEqual(host.clipboard, 'after the refusal');

    api.setDeliveryUi({ ...ui(() => undefined), refuse: () => Promise.reject(new Error('no window to show it in')) });
    await within(press('message', '/compact'));
    await sleep();
    assert.ok(host.log.some((l) => /a refusal could not be shown: no window to show it in/.test(l)));
  });

  test('a terminal whose process id never comes does not hold the seat: the name still matches', async () => {
    const t = new FakeTerminal('cto', 1);
    t.processId = never<number | undefined>();
    host.terminals = [t];
    await ctx.workspaceState.update('atrio.terminalBindings', { cto: { name: 'cto', pid: 1 } });
    const offered: string[] = [];
    const typing = ui(() => undefined, 'terminal');
    api.setDeliveryUi({ ...typing, pick: (title, placeholder, choices) => (offered.push(...choices.map((c) => c.method)), typing.pick(title, placeholder, choices)) });
    await within(press('message', 'first'));
    assert.ok(offered.includes('terminal'), 'the bound terminal is found by its name');
    await within(press('message', 'second'));
    assert.deepStrictEqual(t.typed.map((x) => x.text), ['first', 'second']);
    assert.deepStrictEqual(ctx.workspaceState.get('atrio.terminalBindings'), { cto: { name: 'cto', pid: undefined } });
  });

  /** Terminals as [name, pid], an undefined pid one that never comes, with the CTO bound to 'cto', process 1. */
  const bound = async (...list: [string, number | undefined][]): Promise<FakeTerminal[]> => {
    host.terminals = list.map(([name, pid]) => {
      const t = new FakeTerminal(name, pid ?? 0);
      if (pid === undefined) {
        t.processId = never<number | undefined>();
      }
      return t;
    });
    await ctx.workspaceState.update('atrio.terminalBindings', { cto: { name: 'cto', pid: 1 } });
    return host.terminals;
  };
  const found = () => new Deliverer(ctx.workspaceState as never, { appendLine: () => undefined } as never).boundTerminal('cto');

  test('a renamed terminal with no process id yet: another that took its old name is never offered or typed into', async () => {
    const [renamed, other] = await bound(['renamed', undefined], ['cto', 2]);
    const offered: string[] = [];
    const u = ui(() => undefined);
    api.setDeliveryUi({ ...u, pick: (title, placeholder, choices) => (offered.push(...choices.map((c) => c.method)), u.pick(title, placeholder, choices)) });
    await within(press('message', 'copied'));
    assert.ok(offered.length && !offered.includes('terminal'), offered.join());
    // Set to type: with no terminal found, the user is asked for one.
    api.setDeliveryUi(u);
    await within(Promise.resolve(api.steps()?.run('message', 'cto', 'typed', 'terminal')));
    assert.deepStrictEqual(other.typed, []);
    assert.deepStrictEqual(renamed.typed.map((x) => x.text), ['typed']);
  });

  test('a bound terminal with no process id yet, not renamed, is still found by its name', async () => {
    const [t] = await bound(['cto', undefined], ['other', 2]);
    assert.strictEqual(await within(found()), t);
  });

  test('every process id known and none the bound one: the one terminal with the name is taken', async () => {
    const [, t] = await bound(['other', 3], ['cto', 2]);
    assert.strictEqual(await within(found()), t);
  });

  test('process ids that never come are waited for together, not one after another', async () => {
    const [t] = await bound(['cto', undefined], ['b', undefined], ['c', undefined], ['d', undefined]);
    const from = Date.now();
    assert.strictEqual(await within(found()), t);
    assert.ok(Date.now() - from < 4000, 'took ' + (Date.now() - from) + ' ms');
  });
});
