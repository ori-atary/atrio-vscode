// compact-roleopt end to end: the real buttons, drawn by a role's page from the data the extension posts, are
// clicked, and what they post goes back to the extension. Ticks are checked after a reload.

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { FakeView, Uri, context, host } from './fakeVscode';
import { SID, cleanup, makeMachine, makeProject, tmp } from '../helpers';
import type { PanelApi } from '../../src/extension';
import { prepareText } from '../../src/actions/stepRules';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { PanelModel } = require('../../src/model') as typeof import('../../src/model');
const media = (f: string) => fs.readFileSync(path.join(EXT, 'media', f), 'utf8');
const sleep = () => new Promise((r) => setTimeout(r, 20));
const until = async (cond: () => boolean, ms = 15_000): Promise<void> => {
  const end = Date.now() + ms;
  while (!cond() && Date.now() < end) {
    await sleep();
  }
  assert.ok(cond(), 'timed out');
};

suite('compact-roleopt: the real buttons', function () {
  // Each press rebuilds the snapshot several times, with git processes; a busy machine needs room.
  this.timeout(90_000);

  let workspace: string;
  let machine: string;
  let remote: string;
  let ctx: ReturnType<typeof context>;
  let api: PanelApi;
  let view: FakeView;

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

  suiteSetup(async () => {
    workspace = makeProject({ now: Date.now() });
    machine = makeMachine({ now: Date.now() });
    remote = tmp('remote');
    execFileSync('git', ['init', '-q', '--bare', remote]);
    execFileSync('git', ['remote', 'add', 'origin', remote], { cwd: workspace });
    execFileSync('git', ['push', '-q', '-u', 'origin', 'main'], { cwd: workspace });
    host.config = { 'atrio.claudeConfigDir': machine, 'atrio.activityHours': 48 };
    ctx = context(EXT);
    await start();
  });

  suiteTeardown(() => {
    stop();
    cleanup(workspace, machine, remote);
  });

  setup(() => host.reset());

  /** A role's page as its own script draws the latest posted data: it has the set whether or not the role is near its line. */
  async function rolePage(seat = 'cto'): Promise<{ doc: Document; posted: unknown[] }> {
    await api.refresh();
    await sleep();
    const data = view.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop();
    const posted: unknown[] = [];
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { runScripts: 'outside-only' });
    const w = dom.window as unknown as Record<string, unknown> & { eval(s: string): unknown };
    w.acquireVsCodeApi = () => ({ postMessage: (m: unknown) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => undefined, setState: () => undefined });
    w.eval(media('common.js') + '\n' + media('main.js'));
    dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: { ...JSON.parse(JSON.stringify(data)), tab: 'role:' + seat } }));
    posted.length = 0;
    return { doc: dom.window.document, posted };
  }

  const steps = (doc: Document, label: string) => {
    const set = doc.querySelector(`.compact-set[aria-label="compact-roleopt for the ${label}"]`) as HTMLElement;
    const buttons = [...set.querySelectorAll('.btn.step')] as HTMLElement[];
    return {
      set,
      buttons,
      ticks: [...set.querySelectorAll('.cstep')].map((li) => li.querySelector('.tick')?.textContent === '\u2713'),
      says: [...set.querySelectorAll('.cstep-say')].map((x) => x.textContent ?? ''),
    };
  };

  /** Click in the drawn page, and hand what it posts to the extension. */
  async function press(label: string, n: number): Promise<void> {
    const { doc, posted } = await rolePage(label === 'Team Lead' ? 'tl' : label.toLowerCase());
    steps(doc, label).buttons[n].click();
    for (const m of posted) {
      view.webview.send(m);
    }
  }

  const transcript = () => path.join(machine, 'projects', 'sample-project', `${SID.cto}.jsonl`);
  const say = (o: object) => fs.appendFileSync(transcript(), JSON.stringify({ timestamp: new Date().toISOString(), ...o }) + '\n');
  const gaugeFile = (sid: string) => path.join(machine, 'roleopt-state', `${sid}.json`);
  const gauge = (sid: string, change: Record<string, unknown>) => fs.writeFileSync(gaugeFile(sid), JSON.stringify({ ...JSON.parse(fs.readFileSync(gaugeFile(sid), 'utf8')), ...change }));

  test('the CTO, quiet and below its line: only step 1 can be pressed, and a locked step does nothing', async () => {
    const { doc, posted } = await rolePage();
    const s = steps(doc, 'CTO');
    assert.deepStrictEqual(s.buttons.map((b) => b.getAttribute('aria-disabled')), [null, 'true', 'true']);
    assert.deepStrictEqual(s.ticks, [false, false, false]);
    assert.match(s.buttons[2].textContent ?? '', /not yet proven by hand/);
    s.buttons[1].click();
    s.buttons[2].click();
    assert.deepStrictEqual(posted, []);
    assert.ok(!doc.querySelector('textarea[data-key^="draft"]'));
  });

  test('step 1 pressed, sent, seen in the transcript: ticked only once the turn has ended', async () => {
    host.buttonAnswers = ['Yes, prepare'];
    host.pickAnswers = [0];
    host.clipboard = '';
    await press('CTO', 0);
    await until(() => host.clipboard === prepareText(60));
    assert.match(host.prompts.find((p) => p.kind === 'warning')?.message ?? '', /Prepare the CTO to reset\?/);
    await until(() => (api.steps()?.history.length ?? 0) > 0);
    let s = steps((await rolePage()).doc, 'CTO');
    assert.deepStrictEqual(s.ticks, [false, false, false], 'sent is not done');
    assert.match(s.says[0], /not shown it yet/);

    say({ type: 'user', message: { role: 'user', content: host.clipboard } });
    s = steps((await rolePage()).doc, 'CTO');
    assert.strictEqual(s.ticks[0], false);
    assert.match(s.says[0], /turn has not ended/);

    say({ type: 'assistant', message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Noted.' }] } });
    s = steps((await rolePage()).doc, 'CTO');
    assert.deepStrictEqual(s.ticks, [true, false, false]);
    assert.strictEqual(s.buttons[1].getAttribute('aria-disabled'), null);
    assert.strictEqual(api.steps()?.history[0].outcome, 'recorded');
  });

  test('step 2 ticks only with the hand-over and the state file committed and pushed', async () => {
    host.pickAnswers = [0];
    host.clipboard = '';
    // The CTO's window wrote a moment ago, so a warning says a typed line waits for its turn to end.
    host.buttonAnswers = ['Go on'];
    await press('CTO', 1);
    await until(() => host.clipboard === '/atrio-cto-oldtonew');

    const file = path.join(workspace, 'board', 'state', 'cto.md');
    fs.appendFileSync(file, '\nHanding over.\n');
    gauge(SID.cto, { handed_off: true, handed_off_at: Date.now() / 1000 + 1 });
    let s = steps((await rolePage()).doc, 'CTO');
    assert.deepStrictEqual(s.ticks, [true, false, false]);
    assert.match(s.says[1], /not committed/);
    assert.strictEqual(s.buttons[2].getAttribute('aria-disabled'), 'true');

    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: workspace });
    git('add', 'board/state/cto.md');
    git('commit', '-q', '-m', 'CTO state');
    s = steps((await rolePage()).doc, 'CTO');
    assert.match(s.says[1], /not pushed/);
    git('push', '-q');
    s = steps((await rolePage()).doc, 'CTO');
    assert.deepStrictEqual(s.ticks, [true, true, false]);
    assert.strictEqual(s.buttons[2].getAttribute('aria-disabled'), null);
  });

  test('the same ticks after a reload of the window', async () => {
    stop();
    await start();
    assert.deepStrictEqual(steps((await rolePage()).doc, 'CTO').ticks, [true, true, false]);
  });

  test('step 3, then the recorded compaction: the ticks clear for a new cycle', async () => {
    host.buttonAnswers = ['Compact anyway'];
    host.pickAnswers = [0];
    host.clipboard = '';
    await press('CTO', 2);
    await until(() => host.clipboard === '/compact');
    gauge(SID.cto, { handed_off: false, fired: [], seen: { 'pre-compact': Date.now() / 1000 + 1, 'session-start': Date.now() / 1000 + 2 } });
    const s = steps((await rolePage()).doc, 'CTO');
    assert.deepStrictEqual(s.ticks, [false, false, false]);
    assert.match(s.set.textContent ?? '', /compaction was recorded/);
  });

  test('the Team Lead with workers running: step 2 shows the notice; Go on anyway goes on', async () => {
    host.buttonAnswers = ['Go on anyway', 'Copy'];
    host.pickAnswers = [0];
    host.clipboard = '';
    await press('Team Lead', 1);
    await until(() => /tl-oldtonew$/.test(host.clipboard));
    const w = host.prompts.find((p) => p.kind === 'warning');
    assert.match(w?.message ?? '', /still has 1 worker and 1 reviewer running/);
    assert.deepStrictEqual(w?.items, ['Wait', 'Go on anyway']);
  });

  test('transcripts off: the panel says so, takes your confirmation, and keeps it over a reload', async () => {
    const config = () => require('vscode').workspace.getConfiguration('atrio');
    await config().update('readTranscripts', false);
    try {
      let { doc, posted } = await rolePage('architect');
      let s = steps(doc, 'Architect');
      assert.match(s.says[0], /transcripts is off/i);
      (s.set.querySelector('.cstep-confirm') as HTMLElement).click();
      assert.deepStrictEqual(posted, [{ type: 'confirmPrepare', seat: 'architect' }]);
      host.buttonAnswers = ['Yes, I saw it answer'];
      view.webview.send(posted[0]);
      await until(() => !!(ctx.workspaceState.get('atrio.confirmedPrepare') as Record<string, unknown> | undefined)?.architect);
      stop();
      await start();
      ({ doc } = await rolePage('architect'));
      s = steps(doc, 'Architect');
      assert.deepStrictEqual(s.ticks, [true, false, false]);
      assert.match(s.says[0], /confirmed by you/);
    } finally {
      await config().update('readTranscripts', undefined);
    }
  });

  test('one run for a window at a time; it is free again once the box is answered', async () => {
    host.pickAnswers = [0, 0];
    const steps = api.steps();
    assert.ok(steps);
    const before = steps.refusals;
    await Promise.all([steps.run('message', 'architect', 'first'), steps.run('message', 'architect', 'second')]);
    assert.strictEqual(steps.refusals, before + 1);
    assert.strictEqual(host.prompts.filter((p) => p.kind === 'quickPick').length, 1);
    assert.strictEqual(host.prompts.find((p) => p.kind === 'warning')?.message, 'The last press for this window is still open or being checked. If a box is open, answer it first.');
    await steps.run('message', 'architect', 'third');
    assert.strictEqual(steps.refusals, before + 1);
    assert.strictEqual(host.prompts.filter((p) => p.kind === 'quickPick').length, 2);
  });

  test('a reading asked for while one is in hand comes from a build that starts after the question', async () => {
    // A model of its own: a rebuild an earlier test left waiting on a timer must not start in between.
    host.config['atrio.claudeConfigDir'] = machine;
    const model = new PanelModel({ root: workspace, log: { appendLine: () => undefined } as never });
    try {
      const first = model.refresh();
      const second = model.refresh();
      const third = model.refresh();
      const old = await first;
      assert.notStrictEqual(await second, old);
      assert.notStrictEqual(await third, old);
    } finally {
      model.dispose();
    }
  });

  test('a user who still has the retired Safe reset setting is told once', async () => {
    stop();
    host.config['atrio.experimental.safeReset'] = true;
    try {
      await start();
      await start();
      assert.strictEqual(host.prompts.filter((p) => /safeReset no longer does anything/.test(p.message)).length, 1);
    } finally {
      delete host.config['atrio.experimental.safeReset'];
    }
  });
});
