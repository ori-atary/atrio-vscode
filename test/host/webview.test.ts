// The webview pages themselves, run in jsdom on the data the extension really posts: each view draws without an
// error, shows what the mock-up shows, never turns a record's text into markup, and its buttons post only asks.
// With ATRIO_VSCODE_PREVIEW_DIR set, it also writes self-contained preview pages of each view (for a look without VS Code).

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { FakePanel, FakeView, Uri, context, host } from './fakeVscode';
import { SID, cleanup, makeMachine, makeProject, tmp } from '../helpers';
import { needsLine, statusText, statusTooltip } from '../../src/views/statusBar';
import { toView } from '../../src/views/viewModel';
import { buildSnapshot } from '../../src/data/snapshot';
import { readNeeds } from '../../src/data/board';
import { machinePaths } from '../../src/data/gauge';
import { readSettings } from '../../src/settings';
import { Controller } from '../../src/controller';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');
const media = (f: string) => fs.readFileSync(path.join(EXT, 'media', f), 'utf8');

interface Page {
  dom: JSDOM;
  posted: unknown[];
  errors: string[];
  send(m: unknown): void;
  text(): string;
  state(): unknown;
}

function page(script: 'sidebar.js' | 'main.js', state?: unknown): Page {
  const posted: unknown[] = [];
  const errors: string[] = [];
  const dom = new JSDOM('<!DOCTYPE html><html><body class="x"><div id="app"></div></body></html>', { runScripts: 'outside-only', pretendToBeVisual: true });
  const w = dom.window as unknown as Record<string, unknown> & { eval(s: string): unknown; addEventListener: Window['addEventListener'] };
  let saved = state;
  w.acquireVsCodeApi = () => ({ postMessage: (m: unknown) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => saved, setState: (s: unknown) => (saved = JSON.parse(JSON.stringify(s))) });
  w.addEventListener('error', (e: ErrorEvent) => errors.push(String(e.error?.stack ?? e.message)));
  for (const f of ['common.js', script]) {
    const el = dom.window.document.createElement('script');
    el.textContent = media(f);
    dom.window.document.body.appendChild(el);
  }
  // runScripts 'outside-only' does not run script elements; run them as one classic script, as a page would.
  try {
    w.eval(media('common.js') + '\n;\n' + media(script));
  } catch (e) {
    errors.push((e as Error).stack ?? String(e));
  }
  return {
    dom,
    posted,
    errors,
    send(m: unknown) {
      try {
        dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: JSON.parse(JSON.stringify(m)) }));
      } catch (e) {
        errors.push((e as Error).stack ?? String(e));
      }
    },
    text: () => dom.window.document.getElementById('app')?.textContent ?? '',
    state: () => saved,
  };
}

/** Opens a decision in the sidebar, the first one or the one named. */
function openNeed(p: Page, id?: string): void {
  const sel = id ? '.card.exec.folded[data-need="' + id + '"] .xfold' : '.card.exec.folded .xfold';
  const b = p.dom.window.document.querySelector(sel);
  assert.ok(b, 'a folded decision ' + (id ?? ''));
  (b as HTMLElement).click();
}

/** The same data with every decision on the board's "Decisions waiting" list: the sample project's are a brief's. */
function onList(data: unknown): any {
  const d = JSON.parse(JSON.stringify(data));
  d.needs.forEach((n: { listed: boolean }) => (n.listed = true));
  d.waitingTotal = d.needsTotal;
  return d;
}

function button(p: Page, label: string): HTMLElement {
  const b = [...p.dom.window.document.querySelectorAll('button')].find((x) => x.textContent?.trim() === label);
  assert.ok(b, `a button '${label}'`);
  return b as HTMLElement;
}

suite('webview pages', () => {
  let workspace: string;
  let machine: string;
  let ctx: ReturnType<typeof context>;
  let sideData: unknown;
  let mainData: unknown;
  let sideSnapshot: unknown;
  const hostile = '<img src=x onerror="window.__owned=1">';
  /** The sample brief's one decision; its id follows its words. */
  let briefId: string;

  suiteSetup(async () => {
    workspace = makeProject({ now: Date.now() });
    machine = makeMachine({ now: Date.now() });
    // A record whose title is markup: it must show as text.
    fs.writeFileSync(
      path.join(workspace, 'board', 'briefs', 'demo-20261215-7.md'),
      `---\nid: demo-20261215-7\nfrom: CTO\nto: TL\ndate: 2026-12-15\nclass: fast\n---\n# Brief demo-20261215-7: ${hostile}\n`,
    );
    host.workspaceFolders = [{ uri: Uri.file(workspace), name: 'sample', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': machine, 'atrio.activityHours': 48 };
    host.panels = [];
    ctx = context(EXT);
    const api = await ext.activate(ctx as never);
    sideSnapshot = await api.refresh();
    const v = new FakeView();
    host.viewProviders.get('atrio.sidebar')?.resolveWebviewView(v);
    sideData = (v.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { data: unknown }).data;
    await require('vscode').commands.executeCommand('atrio.openMap');
    const panel = host.panels[host.panels.length - 1] as FakePanel;
    mainData = (panel.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { data: unknown }).data;
    assert.ok(sideData && mainData);
    briefId = (sideData as { needs: { id: string }[] }).needs.find((n) => n.id.startsWith('brief:demo-20261215-1:'))?.id ?? '';
    assert.ok(briefId);
  });

  suiteTeardown(() => {
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
    cleanup(workspace, machine);
  });

  test('sidebar: needs, the organisation with gauges, in flight and the backlog', () => {
    const p = page('sidebar.js');
    assert.deepStrictEqual(p.posted, [{ type: 'ready' }]);
    p.send({ type: 'data', data: sideData });
    assert.deepStrictEqual(p.errors, []);
    const t = p.text();
    for (const want of ['Needs you', 'CTO', 'Architect', 'Team Lead', '42%', '57%', 'In flight', 'Backlog', '20261215-1']) {
      assert.ok(t.includes(want), `the sidebar shows '${want}'`);
    }
    assert.ok(p.dom.window.document.querySelectorAll('.gauge, .bar, [class*="gauge"]').length >= 3, 'three gauge bars');
  });

  test('sidebar: with several projects in the window it names the one shown and offers a switch; an empty backlog says so', () => {
    const one = page('sidebar.js');
    one.send({ type: 'data', data: sideData });
    assert.ok(!one.text().includes('ATRIO projects in this window'), 'one project: no line about others');
    const many = JSON.parse(JSON.stringify(sideData));
    many.project.others = 1;
    many.project.folder = 'second';
    many.backlog = [];
    many.backlogTotal = 0;
    const p = page('sidebar.js');
    p.send({ type: 'data', data: many });
    assert.deepStrictEqual(p.errors, []);
    assert.ok(p.text().includes('Showing second, one of 2 ATRIO projects in this window.'), p.text());
    assert.ok(p.text().includes('No open item on the backlog.'));
    assert.ok(!/top 0 of 0/i.test(p.text()));
    p.posted.length = 0;
    button(p, 'Switch').click();
    assert.deepStrictEqual(p.posted, [{ type: 'selectProject' }]);
  });

  test('a record\'s text is never markup', () => {
    const side = page('sidebar.js');
    side.send({ type: 'data', data: sideData });
    const main = page('main.js');
    main.send({ type: 'data', data: mainData, tab: 'ceo' });
    for (const p of [side, main]) {
      assert.strictEqual(p.dom.window.document.querySelectorAll('#app img').length, 0);
      assert.strictEqual((p.dom.window as unknown as { __owned?: number }).__owned, undefined);
    }
    // The data layer already drops tags from titles; the pages must hold even when a string arrives raw.
    const raw = JSON.parse(JSON.stringify(sideData));
    raw.inFlight[0].title = hostile;
    raw.roles[0].status = hostile;
    const p = page('sidebar.js');
    p.send({ type: 'data', data: raw });
    assert.deepStrictEqual(p.errors, []);
    assert.strictEqual(p.dom.window.document.querySelectorAll('#app img').length, 0);
    assert.ok(p.text().includes(hostile), 'the markup shows as text');
  });

  test('sidebar buttons post asks only: a role\'s compact-roleopt steps and the tab links', () => {
    const p = page('sidebar.js');
    p.send({ type: 'data', data: sideData });
    const doc = p.dom.window.document;
    // The CTO at 42% is below its notice line: its set is on its page, with no link here. The TL at 57% shows one line.
    const role = (label: string) => [...doc.querySelectorAll('.role')].find((r) => r.querySelector('.row .link')?.textContent === label) as HTMLElement;
    assert.strictEqual(role('CTO').querySelectorAll('.btn.step').length, 0, 'no buttons below the line');
    assert.strictEqual(role('Team Lead').querySelectorAll('.btn.step').length, 1, 'one line near the line');
    const line = role('Team Lead').querySelector('.compact-line') as HTMLElement;
    assert.match(line.textContent ?? '', /^compact-roleopt: step 2 of 3Save before reset/);
    const open = line.querySelector('.btn.step') as HTMLButtonElement;
    const lacks = doc.getElementById(open.getAttribute('aria-describedby')!)?.textContent ?? '';
    assert.match(lacks, /^Missing: /, 'what it lacks, for a screen reader');
    assert.ok(open.title.startsWith(lacks), 'and on hover');
    p.posted.length = 0;
    open.click();
    (line.querySelector('[aria-expanded="false"]') as HTMLElement).click();
    assert.strictEqual(role('Team Lead').querySelectorAll('.btn.step').length, 3, 'the whole set opens');
    assert.deepStrictEqual(p.posted, [{ type: 'step', kind: 'save', seat: 'tl' }], 'opening it asks for nothing');
    assert.ok(![...doc.querySelectorAll('button')].some((b) => /^(Message|Safe reset)$/.test(b.textContent ?? '')), 'no Message and no Safe reset');
    assert.ok(!/compact-roleopt/.test(role('CTO').textContent ?? ''));
    assert.strictEqual(doc.querySelector('.head'), null, 'no button row repeating the view\'s toolbar');
    p.posted.length = 0;
    (role('Team Lead').querySelector('.btn.step') as HTMLElement).click();
    // A locked step stays reachable by the keyboard, says why to a screen reader, and posts nothing.
    const locked = role('Team Lead').querySelector('.btn.step[aria-disabled="true"]') as HTMLButtonElement;
    assert.strictEqual(locked.getAttribute('aria-disabled'), 'true');
    assert.ok(!locked.disabled);
    const why = locked.getAttribute('aria-describedby')!.split(' ')[0];
    assert.ok(doc.getElementById(why)?.textContent, 'why it is locked');
    assert.strictEqual(locked.title, doc.getElementById(why)?.textContent);
    locked.click();
    (role('CTO').querySelector('.row .link') as HTMLElement).click();
    assert.deepStrictEqual(p.posted, [{ type: 'step', kind: 'prepare', seat: 'tl' }, { type: 'openTab', tab: 'role:cto' }]);
    (role('Team Lead').querySelector('[aria-expanded="true"]') as HTMLElement).click();
    assert.strictEqual(role('Team Lead').querySelectorAll('.btn.step').length, 1, 'and folds back');
  });

  test('sidebar: the compact-roleopt line carries the confirmation a step needs, and offers no locked step', () => {
    const d = JSON.parse(JSON.stringify(sideData));
    const tl = d.roles.find((r: { seat: string }) => r.seat === 'tl');
    tl.compact.steps = [{ kind: 'prepare', state: 'open', say: 'Not seen.', confirm: true }, { kind: 'save', state: 'locked', say: 'Waits for step 1.', why: 'Step 1 first.' }, { kind: 'compact', state: 'locked', say: 'Waits for step 2.', why: 'Steps 1 and 2 first.' }];
    const p = page('sidebar.js');
    p.send({ type: 'data', data: d });
    const line = () => p.dom.window.document.querySelector('.compact-line') as HTMLElement;
    p.posted.length = 0;
    ([...line().querySelectorAll('button')].find((b) => b.textContent === 'It answered: confirm') as HTMLElement).click();
    assert.deepStrictEqual(p.posted, [{ type: 'confirmPrepare', seat: 'tl' }]);
    tl.compact.steps = [{ kind: 'prepare', state: 'done', say: 'Done.' }, { kind: 'save', state: 'done', say: 'Done.' }, { kind: 'compact', state: 'locked', say: 'Compacting now.', why: 'A compaction is running.' }];
    p.send({ type: 'data', data: d });
    assert.strictEqual(line().querySelector('.btn'), null, 'no locked step is offered');
    assert.match(line().textContent ?? '', /step 3 of 3Compacting now\.A compaction is running\./);
    assert.deepStrictEqual(p.errors, []);
  });

  test('a decision reads as an executive summary: feature and effect on top, then What, So what, Now what', () => {
    const p = page('sidebar.js');
    p.send({ type: 'data', data: onList(sideData) });
    const doc = p.dom.window.document;
    openNeed(p, briefId);
    const card = doc.querySelector(`.card.exec[data-need="${briefId}"]`) as HTMLElement;
    assert.ok(card, 'the brief\'s decision is a summary card');
    assert.strictEqual(card.querySelector('.xfeature')?.textContent, 'The export command');
    assert.match(card.querySelector('.ximpact')?.textContent ?? '', /^You can hand the whole board/);
    assert.deepStrictEqual([...card.querySelectorAll('.xlabel')].map((x) => x.textContent), ['What', 'So what', 'Now what']);
    const labels = [...card.querySelectorAll('button:not(.xfold)')].map((b) => b.textContent);
    assert.deepStrictEqual(labels.slice(0, 3), ['With the reviews', 'The briefs only (recommended)', 'Other answer']);
    assert.ok(!labels.includes('Grill me first'), 'grill me is off by default');
    assert.strictEqual(card.querySelector('.xdetails'), null, 'the record\'s full text folds away');
    // A glossary term is marked, with its meaning on hover.
    const abbr = card.querySelector('abbr.term') as HTMLElement;
    assert.ok(abbr);
    assert.match(abbr.getAttribute('title') ?? '', /^(Export|Brief|Lane|Gauge): /);
    // Picking an option starts the answer with it; nothing is posted yet.
    p.posted.length = 0;
    (([...card.querySelectorAll('button')].find((b) => b.textContent === 'The briefs only (recommended)')) as HTMLElement).click();
    assert.deepStrictEqual(p.posted, []);
    const ta = doc.querySelector(`.card.exec[data-need="${briefId}"] textarea`) as HTMLTextAreaElement;
    assert.strictEqual(ta.value, 'The briefs only. ');
    assert.strictEqual(doc.activeElement, ta);
    button(p, 'Copy').click();
    assert.deepStrictEqual(p.posted, [{ type: 'answer', needId: briefId, text: 'The briefs only.', via: 'clipboard' }]);
    // Details shows the record as written.
    button(p, 'Cancel').click();
    const again = doc.querySelector(`.card.exec[data-need="${briefId}"]`) as HTMLElement;
    ([...again.querySelectorAll('button')].find((b) => b.textContent === 'Details') as HTMLElement).click();
    const det = doc.querySelector(`.card.exec[data-need="${briefId}"] .xdetails`) as HTMLElement;
    assert.match(det.textContent ?? '', /Options: with the reviews; the briefs only\. Default:/);
    assert.deepStrictEqual(p.errors, []);
  });

  test('Grill me first shows when the setting is on, and asks the host for it', () => {
    const on = JSON.parse(JSON.stringify(sideData));
    on.settings.grillMe = true;
    const p = page('sidebar.js');
    p.send({ type: 'data', data: on });
    openNeed(p, briefId);
    p.posted.length = 0;
    button(p, 'Grill me first').click();
    assert.strictEqual((p.posted[0] as { type: string }).type, 'grill');
    assert.deepStrictEqual(p.errors, []);
  });

  test('the CEO page lists the glossary with each term\'s source', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: mainData, tab: 'ceo' });
    const doc = p.dom.window.document;
    assert.deepStrictEqual([...doc.querySelectorAll('.glossary dt')].map((x) => x.textContent), ['Brief', 'Gauge', 'Export', 'Lane']);
    assert.ok([...doc.querySelectorAll('h3')].some((x) => x.textContent === 'Glossary (4)'));
    assert.deepStrictEqual(p.errors, []);
  });

  test('Answer opens a box under the question, not at the top of the window: typed words, Copy, Cancel', () => {
    const p = page('sidebar.js');
    p.send({ type: 'data', data: sideData });
    const doc = p.dom.window.document;
    openNeed(p);
    const card = doc.querySelector('.card.ask:not(.folded)') as HTMLElement;
    assert.ok(card, 'a question in Needs you');
    const answerBtn = [...card.querySelectorAll('button')].find((b) => /^(Answer the |Other answer)/.test(b.textContent ?? ''));
    assert.ok(answerBtn);
    p.posted.length = 0;
    (answerBtn as HTMLElement).click();
    assert.deepStrictEqual(p.posted, [], 'opening the box asks the host for nothing');
    const ta = doc.querySelector('.card.ask textarea') as HTMLTextAreaElement;
    assert.ok(ta, 'the box is inside the question\'s card');
    assert.strictEqual(doc.activeElement, ta, 'and takes the focus');
    button(p, 'Copy').click();
    assert.deepStrictEqual(p.posted, [], 'an empty answer sends nothing');
    ta.value = '  Yes, the CSV first.  ';
    ta.dispatchEvent(new p.dom.window.Event('input'));
    // A redraw while typing keeps the words.
    p.send({ type: 'data', data: sideData });
    const again = doc.querySelector('.card.ask textarea') as HTMLTextAreaElement;
    assert.strictEqual(again.value, '  Yes, the CSV first.  ');
    button(p, 'Copy').click();
    const need = (sideData as { needs: { id: string }[] }).needs[0];
    assert.deepStrictEqual(p.posted, [{ type: 'answer', needId: need.id, text: 'Yes, the CSV first.', via: 'clipboard' }]);
    // Until a step record shows it went, the draft stays (a cancelled dialog loses nothing).
    p.send({ type: 'data', data: sideData });
    assert.strictEqual((doc.querySelector('.card.ask textarea') as HTMLTextAreaElement).value, '  Yes, the CSV first.  ');
    const sent = JSON.parse(JSON.stringify(sideData));
    sent.steps = [{ seat: 'cto', role: 'CTO', kind: 'message', text: 'The CEO, on "x" (board/a.md:1): Yes, the CSV first.', sentAt: Date.now(), outcome: 'no record expected', note: '' }];
    p.send({ type: 'data', data: sent });
    assert.strictEqual(doc.querySelector('.card.ask textarea'), null, 'sent: the box closes');
    button(p, (answerBtn as HTMLElement).textContent as string).click();
    assert.strictEqual((doc.querySelector('.card.ask textarea') as HTMLTextAreaElement).value, '', 'and the draft is gone');
    button(p, 'Cancel').click();
    assert.strictEqual(doc.querySelector('.card.ask textarea'), null);
    assert.deepStrictEqual(p.errors, []);
  });

  test('a draft stays with its own question when the board\'s list moves under it', async () => {
    const root = tmp('list');
    const needs = async (...decisions: string[]) => {
      fs.mkdirSync(path.join(root, 'board'), { recursive: true });
      fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), ['## Decisions waiting', '', ...decisions.map((q) => '- ' + q), ''].join('\n'));
      const d = JSON.parse(JSON.stringify(sideData));
      d.needs = await readNeeds(root, [], undefined);
      d.needsTotal = d.waitingTotal = d.needs.length;
      return d;
    };
    try {
      const [a, b, c] = ['Do we ship on Friday?', 'Do we drop the old export?', 'Do we hire a tester?'];
      const first = await needs(a, b);
      const id = first.needs[1].id as string;
      const p = page('sidebar.js');
      const doc = p.dom.window.document;
      const card = (of: string) => doc.querySelector('.card.exec[data-need="' + of + '"]') as HTMLElement;
      p.send({ type: 'data', data: first });
      openNeed(p, id);
      ([...card(id).querySelectorAll('button')].find((x) => /^(Answer the |Other answer)/.test(x.textContent ?? '')) as HTMLElement).click();
      const type = card(id).querySelector('textarea') as HTMLTextAreaElement;
      type.value = 'Keep it one more month.';
      type.dispatchEvent(new p.dom.window.Event('input'));
      // One line added above: the question moves to the next line, and its draft with it.
      p.send({ type: 'data', data: await needs(c, a, b) });
      assert.strictEqual(card(id).querySelector('textarea')?.value, 'Keep it one more month.');
      assert.strictEqual(doc.querySelectorAll('textarea').length, 1);
      // Gone from the list: no box shows it, and it is kept, a press made just then included.
      p.posted.length = 0;
      button(p, 'Copy').click();
      const gone = await needs(c, a);
      gone.steps = [{ seat: 'cto', role: 'CTO', kind: 'message', text: 'The CEO, on "y" (board/BOARD.md:3): Keep it one more month.', sentAt: Date.now(), outcome: 'no record expected', note: '' }];
      p.send({ type: 'data', data: gone });
      assert.strictEqual(doc.querySelector('textarea'), null);
      assert.strictEqual((p.state() as { answers: Record<string, { text: string }> }).answers[id].text, 'Keep it one more month.');
      assert.deepStrictEqual(p.errors, []);
    } finally {
      cleanup(root);
    }
  });

  test('Answer on the CEO page opens the same box, with Type into its terminal when the folder is trusted', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: mainData, tab: 'ceo' });
    button(p, 'Other answer').click();
    const ta = p.dom.window.document.querySelector('.card.ask textarea') as HTMLTextAreaElement;
    assert.ok(ta);
    ta.value = 'Go ahead.';
    ta.dispatchEvent(new p.dom.window.Event('input'));
    p.posted.length = 0;
    button(p, 'Type into its terminal').click();
    assert.strictEqual((p.posted[0] as { via: string }).via, 'terminal');
    const other = JSON.parse(JSON.stringify(mainData));
    other.settings.delivery = 'terminal';
    const q = page('main.js');
    q.send({ type: 'data', data: other, tab: 'ceo' });
    button(q, 'Other answer').click();
    assert.ok(button(q, 'Send...'), 'with a delivery setting, one Send that follows it');
    assert.deepStrictEqual([p.errors, q.errors], [[], []]);
  });

  test('main: the activity map draws the six nodes and numbered moves; a move shows its detail', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: mainData, tab: 'map' });
    assert.deepStrictEqual(p.errors, []);
    const svg = p.dom.window.document.querySelector('svg');
    assert.ok(svg, 'the map is an SVG');
    const t = svg.textContent ?? '';
    for (const node of ['CEO', 'CTO', 'Architect', 'Team Lead']) {
      assert.ok(t.includes(node), `the map has the ${node}`);
    }
    assert.ok(p.dom.window.document.querySelectorAll('svg path.edge, svg .edge').length >= 5, 'moves drawn as edges');
  });

  test('main: the timeline, the CEO page and a role page each draw', () => {
    for (const [tab, want] of [
      ['timeline', /In progress[\s\S]*Next[\s\S]*Forecast[\s\S]*The next five days/],
      ['ceo', /Needs you|decision|CEO/i],
      ['role:tl', /Team Lead/],
      ['role:cto', /CTO/],
    ] as const) {
      const p = page('main.js');
      p.send({ type: 'data', data: mainData, tab });
      assert.deepStrictEqual(p.errors, [], `the ${tab} tab drew without an error`);
      assert.match(p.text(), want, `the ${tab} tab`);
    }
  });

  test('main: the board draws three columns; a card opens its details; the filter and the order work', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: mainData, tab: 'board' });
    assert.deepStrictEqual(p.errors, []);
    const doc = p.dom.window.document;
    const cols = [...doc.querySelectorAll('.bcol')].map((c) => c.querySelector('h3')?.firstChild?.textContent);
    assert.deepStrictEqual(cols, ['Backlog', 'In progress', 'Done']);
    const prog = doc.querySelector('.bcol[data-col="progress"]') as HTMLElement;
    assert.ok(prog.textContent?.includes('#9'), 'the backlog row the brief does keeps its own id');
    assert.ok(prog.textContent?.includes('in review'));
    const card = prog.querySelector('.bsum') as HTMLElement;
    card.click();
    const open = doc.querySelector('.bcol[data-col="progress"] .bcard.open') as HTMLElement;
    assert.ok(open, 'the card opened');
    const kv = [...open.querySelectorAll('.kv .k')].map((k) => k.textContent);
    for (const k of ['Stage', 'Brief', 'Given', 'Briefed', 'Open for']) {
      assert.ok(kv.includes(k), `details show ${k}: ${kv.join(', ')}`);
    }
    assert.ok([...open.querySelectorAll('button.link')].some((b) => b.textContent === 'lane file'));
    p.posted.length = 0;
    ([...open.querySelectorAll('button.link')].find((b) => b.textContent === 'lane file') as HTMLElement).click();
    assert.deepStrictEqual(p.posted, [{ type: 'open', src: { file: 'board/briefs/demo-20261215-1/lanes.md' } }]);
    // Each list has its own order, Priority first; the token orders only where its records carry the number.
    const order = (col: string) => doc.querySelector(`.bcol[data-col="${col}"] select.order`) as HTMLSelectElement;
    assert.strictEqual(order('backlog').value, 'rank');
    assert.deepStrictEqual([...order('backlog').options].map((o) => o.textContent), ['Priority', 'Newest created']);
    assert.deepStrictEqual([...order('progress').options].map((o) => o.textContent), ['Priority', 'Newest created', 'Largest estimate'], 'the brief grants 20M');
    assert.ok(!/Latest finished/.test(order('backlog').textContent ?? ''), 'finish time is for Done only');
    assert.match(order('backlog').getAttribute('title') ?? '', /show only when this list's records carry an estimate or a measured cost/);
    const backlog = () => [...doc.querySelectorAll('.bcol[data-col="backlog"] .bcard .id')].map((x) => x.textContent);
    // The parked brief with a markup title (this suite's own) has no rank, so it comes last, as text.
    assert.deepStrictEqual(backlog(), ['#12', '#7', '#3', '#21', '20261215-7'], 'a brief id without its project prefix');
    // Two lines while closed: no "ranked" chip on every Backlog card, no date line.
    const closed = ([...doc.querySelectorAll('.bcol[data-col="backlog"] .bcard:not(.open)')] as HTMLElement[]).filter((c) => (c.dataset.key ?? '').startsWith('row:'));
    assert.ok(closed.length > 0);
    for (const c of closed) {
      assert.strictEqual(c.querySelector('.stage'), null, 'the column\'s usual stage is not repeated');
      assert.strictEqual(c.querySelector('.bsum')?.children.length, 2, 'two lines');
      assert.match(c.querySelector('.bsum')?.getAttribute('title') ?? '', /added \d{4}-/, 'the date is in the tooltip');
    }
    assert.strictEqual(doc.querySelectorAll('#app img').length, 0);
    // Picking an order changes that list only, and is kept.
    order('backlog').value = 'created';
    order('backlog').dispatchEvent(new p.dom.window.Event('change'));
    assert.strictEqual(order('backlog').value, 'created');
    assert.strictEqual(order('progress').value, 'rank');
    assert.deepStrictEqual((p.state() as { boardOrder: Record<string, string> }).boardOrder, { backlog: 'created' });
    order('backlog').value = 'rank';
    order('backlog').dispatchEvent(new p.dom.window.Event('change'));
    const f = doc.querySelector('input.filter') as HTMLInputElement;
    f.value = 'docs';
    f.dispatchEvent(new p.dom.window.Event('input'));
    assert.deepStrictEqual(backlog(), ['#21']);
    assert.ok(doc.querySelector('.bcol[data-col="progress"]')?.textContent?.includes('Nothing matches.'));
  });

  test('main: help shows the questions, the tips, and four buttons that post asks only', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: mainData, tab: 'help' });
    assert.deepStrictEqual(p.errors, []);
    assert.ok(p.text().includes('Does the panel change my project?'));
    assert.ok(!/cross-platform|secure|sandbox/i.test(p.text()), 'inside the public-claims rules');
    // The platform line says what the README's Known limits section says.
    const readme = fs.readFileSync(path.join(EXT, 'README.md'), 'utf8').replace(/\s+/g, ' ');
    assert.match(readme, /CI runs the full suite on Windows, Linux and macOS in a real VS Code/);
    assert.match(p.text(), /CI runs the panel's full suite on Windows, Linux and macOS in a real VS Code/);
    assert.ok(readme.includes('No one has yet used it on a Mac with a signed-in Claude Code session.'));
    assert.ok(p.text().includes('No one has yet used it on a Mac with a signed-in Claude Code session.'));
    assert.ok(!/macOS is untested/.test(p.text()));
    // "Ask for help" is the primary button.
    assert.deepStrictEqual([...p.dom.window.document.querySelectorAll('.help-actions .btn.primary')].map((b) => b.textContent), ['Ask for help']);
    p.posted.length = 0;
    button(p, 'Report a bug').click();
    button(p, 'Ask for help').click();
    button(p, 'Copy details for a report').click();
    assert.deepStrictEqual(p.posted, [{ type: 'help', what: 'bug' }, { type: 'help', what: 'support' }, { type: 'help', what: 'details' }]);
    const bad = JSON.parse(JSON.stringify(mainData));
    bad.ok = false;
    bad.error = 'unreadable';
    const q = page('main.js');
    q.send({ type: 'data', data: bad, tab: 'help' });
    assert.ok(q.text().includes('Report a bug'), 'help draws even when the project cannot be read');
  });

  test('sidebar: the first four of each list, with "N of M" that opens the full tab', () => {
    const many = JSON.parse(JSON.stringify(sideData));
    many.needs = [...many.needs, ...many.needs, ...many.needs, ...many.needs].map((n: { id: string }, i: number) => ({ ...n, id: n.id + ':' + i }));
    many.needsTotal = many.needs.length;
    const p = page('sidebar.js');
    p.send({ type: 'data', data: many });
    assert.deepStrictEqual(p.errors, []);
    assert.strictEqual(p.dom.window.document.querySelectorAll('.card.ask').length, 4);
    p.posted.length = 0;
    button(p, '4 of ' + many.needs.length).click();
    button(p, 'all on the CEO page').click();
    assert.deepStrictEqual(p.posted, [{ type: 'openTab', tab: 'ceo' }, { type: 'openTab', tab: 'ceo' }]);
  });

  test('sidebar: each decision is one line until opened; opening one folds the others; the choice survives a refresh', () => {
    const p = page('sidebar.js');
    p.send({ type: 'data', data: onList(sideData) });
    const doc = p.dom.window.document;
    const id = briefId;
    const card = () => doc.querySelector('.card.exec[data-need="' + id + '"]') as HTMLElement;
    assert.ok(card().classList.contains('folded'), 'folded by default');
    assert.strictEqual(card().querySelectorAll('.xlabel').length, 0, 'no What, So what, Now what while folded');
    assert.match(card().textContent ?? '', /The export command · You can hand the whole board/);
    (card().querySelector('.xfold') as HTMLElement).click();
    assert.ok(!card().classList.contains('folded'));
    assert.deepStrictEqual([...card().querySelectorAll('.xlabel')].map((x) => x.textContent), ['What', 'So what', 'Now what']);
    p.send({ type: 'data', data: onList(sideData) });
    assert.ok(!card().classList.contains('folded'), 'a refresh keeps it open');
    const again = page('sidebar.js', p.state());
    again.send({ type: 'data', data: onList(sideData) });
    assert.ok(!(again.dom.window.document.querySelector('.card.exec[data-need="' + id + '"]') as HTMLElement).classList.contains('folded'), 'and so does a reload');
    const other = doc.querySelector('.card.exec.folded') as HTMLElement;
    const otherId = other.dataset.need as string;
    openNeed(p, otherId);
    assert.deepStrictEqual([...doc.querySelectorAll('.card.exec:not(.folded)')].map((c) => (c as HTMLElement).dataset.need), [otherId], 'one open at a time');
    (doc.querySelector('.card.exec:not(.folded) .xfold') as HTMLElement).click();
    assert.strictEqual(doc.querySelectorAll('.card.exec:not(.folded)').length, 0, 'and it folds again');
    assert.strictEqual(doc.querySelectorAll('.count.hot').length, 1);
    assert.deepStrictEqual(p.posted.filter((m) => (m as { type: string }).type !== 'ready'), [], 'folding asks the host for nothing');
    assert.deepStrictEqual(p.errors, []);
  });

  test('sidebar: a backlog or in-flight item opens the Board on its card; the Board opens it, marks it and clears a filter that hides it', () => {
    const p = page('sidebar.js');
    p.send({ type: 'data', data: sideData });
    const doc = p.dom.window.document;
    const items = [...doc.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent?.startsWith('Backlog'))?.querySelectorAll('.item') ?? [];
    assert.ok(items.length > 0);
    p.posted.length = 0;
    (items[0] as HTMLElement).click();
    const key = (sideData as { backlog: { key: string }[] }).backlog[0].key;
    assert.ok(/^row:/.test(key));
    assert.deepStrictEqual(p.posted, [{ type: 'openTab', tab: 'board', focus: key }], 'not the raw .md line');
    const flying = [...doc.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent?.startsWith('In flight'))?.querySelector('.item') as HTMLElement;
    p.posted.length = 0;
    flying.click();
    assert.deepStrictEqual(p.posted, [{ type: 'openTab', tab: 'board', focus: 'row:9' }], 'the brief in flight opens the row it does');

    const m = page('main.js');
    m.send({ type: 'data', data: mainData, tab: 'board' });
    const f = m.dom.window.document.querySelector('input.filter') as HTMLInputElement;
    f.value = 'nothing like it';
    f.dispatchEvent(new m.dom.window.Event('input'));
    const scrolled: string[] = [];
    (m.dom.window.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = function (this: HTMLElement) { scrolled.push(this.dataset.key ?? ''); };
    m.send({ type: 'data', data: mainData, tab: 'board', focus: 'row:9' });
    assert.deepStrictEqual(scrolled, ['row:9'], 'scrolled into view, once');
    const md = m.dom.window.document;
    const card = md.querySelector('.bcard[data-key="row:9"]') as HTMLElement;
    assert.ok(card, 'the filter that hid it is cleared');
    assert.ok(card.classList.contains('focus') && card.classList.contains('open'), 'marked and open');
    assert.strictEqual(md.querySelectorAll('.bcard.focus').length, 1);
    assert.strictEqual((md.querySelector('input.filter') as HTMLInputElement).value, '');
    m.send({ type: 'data', data: mainData });
    assert.ok((md.querySelector('.bcard[data-key="row:9"]') as HTMLElement).classList.contains('focus'), 'a refresh keeps the mark');
    assert.deepStrictEqual(scrolled, ['row:9'], 'and does not scroll again');
    assert.deepStrictEqual([p.errors, m.errors], [[], []]);
  });

  test('the gauge: tokens on hover over the percentage, every line named, and the line passed said under the bar', () => {
    const p = page('sidebar.js');
    p.send({ type: 'data', data: sideData });
    const doc = p.dom.window.document;
    const tl = [...doc.querySelectorAll('.role')].find((r) => r.querySelector('.row .link')?.textContent === 'Team Lead') as HTMLElement;
    const pct = tl.querySelector('.pct') as HTMLElement;
    assert.strictEqual(pct.textContent, '57% / 60%');
    assert.match(pct.getAttribute('title') ?? '', /^57% of the context window in use \(228k of 400k tokens in use\)/);
    assert.match(pct.getAttribute('title') ?? '', /55%: the gauge tells the role to start no long step and no high-volume task/);
    assert.match(pct.getAttribute('title') ?? '', /60%: hand over now \(\/atrio-tl-oldtonew\)/);
    assert.deepStrictEqual([...tl.querySelectorAll('.gauge .mark')].map((m) => m.className), ['mark soon', 'mark line'], 'a 60% hand-over line: the 55% line rides on the notice mark');
    assert.ok([...tl.querySelectorAll('.gauge .mark')].every((m) => (m.getAttribute('title') ?? '').length > 4), 'each mark has its words');
    assert.strictEqual(tl.querySelector('.past')?.textContent, 'Past 55%: start no long step and no high-volume task');
    const cto = [...doc.querySelectorAll('.role')].find((r) => r.querySelector('.row .link')?.textContent === 'CTO') as HTMLElement;
    assert.strictEqual(cto.querySelector('.past'), null, 'nothing under the bar below every line');

    // A project whose hand-over line is 65: three marks, the first the CEO's own line.
    const d = JSON.parse(JSON.stringify(sideData));
    const r = d.roles.find((x: { seat: string }) => x.seat === 'tl');
    Object.assign(r, {
      soonAt: 60, lineAt: 65, heavyAt: 55, past: 'Past 55%: start no high-volume task',
      marks: [
        { at: 55, kind: 'heavy', label: '55%: start no high-volume task from here', past: 'Past 55%: start no high-volume task' },
        { at: 60, kind: 'soon', label: '60%: the gauge tells the role to start no long step', past: 'Past 60%: start no long step' },
        { at: 65, kind: 'line', label: '65%: hand over now', past: 'Past 65%: hand over now' },
      ],
    });
    const q = page('sidebar.js');
    q.send({ type: 'data', data: d });
    const tl2 = [...q.dom.window.document.querySelectorAll('.role')].find((x) => x.querySelector('.row .link')?.textContent === 'Team Lead') as HTMLElement;
    assert.deepStrictEqual([...tl2.querySelectorAll('.gauge .mark')].map((m) => (m as HTMLElement).style.left), ['55%', '60%', '65%']);
    assert.strictEqual(tl2.querySelector('.gauge .mark.heavy')?.getAttribute('title'), '55%: start no high-volume task from here');
    assert.ok(tl2.querySelector('.pct')?.classList.contains('heavy'));
    assert.strictEqual(tl2.querySelector('.past')?.textContent, 'Past 55%: start no high-volume task');
    assert.deepStrictEqual([...p.errors, ...q.errors], []);
  });

  test('a recommendation that says more than its button shows its words', () => {
    const words = (recommendation: string) => {
      const d = onList(sideData);
      Object.assign(d.needs[0].summary, { options: [{ label: 'Yes', recommended: true }, { label: 'No', recommended: false }], recommendation });
      const p = page('sidebar.js');
      p.send({ type: 'data', data: d });
      const doc = p.dom.window.document;
      (doc.querySelector('.card.exec.folded .xfold') as HTMLElement | null)?.click();
      return doc.querySelector('.card.exec:not(.folded)')?.textContent ?? '';
    };
    assert.match(words('yes, if CI is green'), /Recommended: yes, if CI is green/);
    assert.doesNotMatch(words('yes'), /Recommended: /);
  });

  test('an ask with no reason shows So what as "Not given", styled as missing', () => {
    const d = JSON.parse(JSON.stringify(sideData));
    const need = d.needs[0];
    need.summary.soWhat = undefined;
    need.summary.soWhatMissing = true;
    const p = page('sidebar.js');
    p.send({ type: 'data', data: d });
    const doc = p.dom.window.document;
    const folded = doc.querySelector('.card.exec.folded .xfold') as HTMLElement | null;
    folded?.click();
    const card = doc.querySelector('.card.exec:not(.folded)') as HTMLElement;
    assert.deepStrictEqual([...card.querySelectorAll('.xlabel')].map((x) => x.textContent), ['What', 'So what', 'Now what']);
    const missing = card.querySelector('.xrow .missing') as HTMLElement;
    assert.strictEqual(missing.textContent, 'Not given');
    assert.match(missing.getAttribute('title') ?? '', /without saying why it reached you/);
    assert.strictEqual(card.querySelector('.xrow .derived'), null, 'a missing reason is not marked as cut from the words');
    assert.deepStrictEqual(p.errors, []);
  });

  test('review fixes: no source note as a headline, no So what row for a status note, rows work from the keyboard, the Board in rank order', () => {
    const d = onList(sideData);
    const need = d.needs[0];
    need.inferred = true;
    need.summary.feature = undefined;
    need.summary.soWhat = '';
    need.summary.what = 'Pick the release order for lanes E1 and E2 (see board/BACKLOG.md); both are ready.';
    const p = page('sidebar.js');
    p.send({ type: 'data', data: d });
    const doc = p.dom.window.document;
    const fold = doc.querySelector('.card.exec.folded .xfold') as HTMLElement;
    assert.ok(/^\u25b8Pick the release order for lanes E1 and E2\u2026$/.test(fold.textContent ?? ''), fold.textContent ?? '');
    assert.ok(!/BACKLOG\.md|state file/.test(fold.textContent ?? ''), 'no file name and no source note on the line');
    fold.click();
    const card = doc.querySelector('.card.exec:not(.folded)') as HTMLElement;
    assert.ok(/^Pick the release order/.test(card.querySelector('.xfeature')?.textContent ?? ''));
    assert.strictEqual(card.querySelector('.tag.src')?.textContent, 'inferred');
    assert.deepStrictEqual([...card.querySelectorAll('.xlabel')].map((x) => x.textContent), ['What', 'Now what'], 'no So what row for a state line that asks nothing');
    const item = [...doc.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent?.startsWith('Backlog'))?.querySelector('.item') as HTMLElement;
    assert.strictEqual(item.getAttribute('role'), 'button');
    assert.strictEqual(item.getAttribute('tabindex'), '0');
    assert.ok(item.getAttribute('aria-label'));
    p.posted.length = 0;
    item.dispatchEvent(new p.dom.window.KeyboardEvent('keydown', { key: 'Enter' }));
    assert.strictEqual((p.posted[0] as { tab?: string }).tab, 'board', 'Enter opens it on the Board');
    assert.ok(/Open the CEO page/.test(doc.querySelector('h2 .count')?.getAttribute('aria-label') ?? ''), 'a count says what it is');

    const m = page('main.js');
    m.send({ type: 'data', data: mainData, tab: 'board' });
    const md = m.dom.window.document;
    assert.ok([...m.dom.window.document.querySelectorAll('select.order')].every((x) => (x as HTMLSelectElement).value === 'rank'), 'Priority order by default, as in the sidebar');
    assert.deepStrictEqual([...md.querySelectorAll('.bcol[data-col="backlog"] .bcard .id')].map((x) => x.textContent).slice(0, 2), ['#12', '#7']);
    assert.deepStrictEqual([p.errors, m.errors], [[], []]);
  });

  test('main: an empty Backlog column says why when the backlog file has open rows', () => {
    const none = JSON.parse(JSON.stringify(mainData));
    none.board = none.board.filter((c: { column: string }) => c.column !== 'backlog');
    none.backlogOpenRows = 3;
    const p = page('main.js');
    p.send({ type: 'data', data: none, tab: 'board' });
    const t = p.dom.window.document.querySelector('.bcol[data-col="backlog"]')?.textContent ?? '';
    assert.match(t, /board\/BACKLOG\.md has 3 open rows, and each is tied to a brief that is in progress or done/);
    none.backlogOpenRows = 0;
    const q = page('main.js');
    q.send({ type: 'data', data: none, tab: 'board' });
    assert.match(q.dom.window.document.querySelector('.bcol[data-col="backlog"]')?.textContent ?? '', /holds no open row/);
    assert.deepStrictEqual([p.errors, q.errors], [[], []]);
  });

  test('main: the open tab and role tabs survive a reload through the saved state', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: mainData, tab: 'role:architect' });
    const again = page('main.js', p.state());
    again.send({ type: 'data', data: mainData });
    assert.deepStrictEqual(again.errors, []);
    assert.ok(
      [...again.dom.window.document.querySelectorAll('[role="tab"]')].some((b) => b.getAttribute('aria-selected') === 'true' && /Architect/.test(b.textContent ?? '')),
      'the Architect tab is open again',
    );
  });

  test('Needs you: Decisions and Your next steps each counted; "nothing waiting" only when both are empty', () => {
    const d = onList(sideData);
    d.ceoNext = [{ text: 'Open an /atrio window when the CTO says it is ready.', src: { file: 'board/BOARD.md', line: 12 } }];
    d.ceoNextTotal = 1;
    const n = d.needsTotal;
    assert.ok(n >= 1);
    const p = page('sidebar.js');
    p.send({ type: 'data', data: d });
    const doc = p.dom.window.document;
    assert.strictEqual(doc.querySelector('section h2 .headline')?.textContent, n + (n === 1 ? ' decision' : ' decisions') + ' · 1 next step');
    assert.deepStrictEqual([...doc.querySelectorAll('h3.group')].map((x) => x.firstChild?.textContent), ['Decisions', 'Your next steps']);
    assert.strictEqual(doc.querySelectorAll('ul.next-ceo li').length, 1);
    assert.ok(!p.text().includes('No record shows anything waiting on you.'));
    const m = page('main.js');
    m.send({ type: 'data', data: d, tab: 'ceo' });
    const heads = [...m.dom.window.document.querySelectorAll('.page h3')].map((x) => x.textContent);
    assert.ok(heads.includes('Decisions (' + n + ')') && heads.includes('Your next steps (1)'), heads.join(' | '));

    const none = JSON.parse(JSON.stringify(d));
    none.needs = [];
    none.needsTotal = 0;
    none.waitingTotal = 0;
    none.ceoNext = [];
    none.ceoNextTotal = 0;
    for (const script of ['sidebar.js', 'main.js'] as const) {
      const q = page(script);
      q.send({ type: 'data', data: none, tab: 'ceo' });
      assert.ok(q.text().includes('No record shows anything waiting on you.'), script);
      assert.strictEqual(q.dom.window.document.querySelector('h3.group, .needs-head .count'), null, script);
      assert.deepStrictEqual(q.errors, []);
    }
    assert.deepStrictEqual([p.errors, m.errors], [[], []]);
  });

  test('the CEO page in plain words: a lead line, the source of a read So what, Ask why, closed lines folded, how things stand', () => {
    const d = JSON.parse(JSON.stringify(mainData));
    const src = { file: 'board/BOARD.md', line: 8 };
    d.needs = [
      { id: 'board:8', question: 'The old branches (issue/a-20261214-11-x, 9d3a87d): keep or delete.', askRole: 'cto', inferred: false, src, summary: {
        what: 'The old branches (issue/a-20261214-11-x, 9d3a87d): keep or delete.', soWhat: 'Part of "Fit for colleagues" (2026-12-19-request.md): records off main.', soWhatFrom: { said: 'backlog item 137, which it names', src: { file: 'board/BACKLOG.md', line: 152 } },
        feature: { name: 'Fit for colleagues', briefId: 'a-20261219-1', src }, stands: 'Its brief is in flight: 2 of 5 lanes finished.', todo: 'Choose one.', options: [{ label: 'Keep', recommended: false }, { label: 'Delete', recommended: false }], derived: ['what', 'options', 'feature'] } },
      { id: 'board:9', question: 'Move the demo?', askRole: 'cto', inferred: false, src, summary: { what: 'Move the demo?', soWhatMissing: true, feature: { name: 'The demo', briefId: 'a-20261219-2', src }, todo: 'Say yes or no.', options: [{ label: 'Yes', recommended: false }, { label: 'No', recommended: false }], derived: ['feature'] } },
    ];
    d.needs.forEach((n: { listed: boolean }) => (n.listed = true));
    d.needsTotal = d.waitingTotal = 2;
    d.ceoNext = [{ text: 'His step: sign in (/lab-tl).', step: 'Sign in (/lab-tl)', src, alsoIn: [src] }, { text: 'Done: x; his go.', step: 'Done: x; your go.', saysDone: true, src }];
    d.ceoNextTotal = 2;
    d.ceoBlocked = [{ text: 'Nothing blocked.', src }];
    d.ceoRisks = [{ text: 'Spend runs over.', src }];
    const p = page('main.js');
    p.send({ type: 'data', data: d, tab: 'ceo' });
    assert.deepStrictEqual(p.errors, []);
    const doc = p.dom.window.document;
    assert.strictEqual(doc.querySelector('.lead')?.textContent, '2 decisions wait for your answer, and 2 steps are on your list.');
    const card = doc.querySelector('[data-need="board:8"]') as HTMLElement;
    assert.strictEqual(card.querySelector('.xfeature')?.textContent, 'The old branches (issue/a-20261214-11-x, 9d3a87d): keep or delete', 'the question heads the card, whole');
    assert.deepStrictEqual([...card.querySelectorAll('.xfeature .ref')].map((x) => x.textContent), ['(issue/a-20261214-11-x, 9d3a87d)'], 'its references are set quiet');
    assert.deepStrictEqual([...card.querySelectorAll('.xlabel')].map((x) => x.textContent), ['So what', 'Now what']);
    assert.match(card.textContent ?? '', /Part of "Fit for colleagues" \(2026-12-19-request\.md\): records off main\..*Read from backlog item 137, which it names\..*2 of 5 lanes finished/);
    (([...card.querySelectorAll('button')].find((b) => b.textContent === 'Details')) as HTMLElement).click();
    assert.ok(doc.querySelector('[data-need="board:8"] .xdetails')?.textContent?.includes('issue/a-20261214-11-x, 9d3a87d'), 'Details keeps the record whole');
    assert.match(doc.querySelector('[data-need="board:9"]')?.textContent ?? '', /So whatNot given Ask whyIt names the brief \u201cThe demo\u201d\./);
    p.posted.length = 0;
    ([...doc.querySelectorAll('[data-need="board:9"] button')].find((b) => b.textContent === 'Ask why') as HTMLElement).click();
    assert.deepStrictEqual(p.posted, [], 'only starts the answer');
    assert.match((doc.querySelector('[data-need="board:9"] textarea') as HTMLTextAreaElement).value, /^Why does this need me/);
    const li = doc.querySelector('ul.next-ceo li') as HTMLElement;
    assert.match(li.textContent ?? '', /^Sign in \(\/lab-tl\) source \u00b7 also here$/, 'a command to type stays');
    assert.match(p.text(), /may still leave you something, so they stay in sight:.*Done: x; your go\./, 'in sight, after the plain steps');
    assert.match(p.text(), /The record gives no reason for these\./);
    assert.match(p.text(), /How things stand.*Blocked.*Nothing blocked\..*Risks.*Spend runs over\./);
    assert.deepStrictEqual(p.errors, []);
  });

  test('only the board\'s list is said to wait: the lead, the counts, the tab, both headlines and the status bar; the rest sits apart', () => {
    const sample = mainData as { waitingTotal: number; needsTotal: number; needs: { listed: boolean }[] };
    assert.ok(sample.needsTotal > 0 && sample.waitingTotal === 0 && sample.needs.every((n) => n.listed === false), 'a brief\'s question is not listed');
    const src = { file: 'board/BOARD.md', line: 8 };
    const summary = (what: string) => ({ what, todo: 'Say yes or no.', recommendation: 'yes', options: [{ label: 'Yes', recommended: true }, { label: 'No', recommended: false }], derived: [] });
    const d = JSON.parse(JSON.stringify(mainData));
    d.needs = [
      { id: 'board:8', listed: true, question: 'Keep the branches?', askRole: 'cto', inferred: false, src, summary: summary('Keep the branches?') },
      { id: 'brief:a-20261222-6', listed: false, question: 'His go on the gated text?', askRole: 'cto', inferred: false, src, summary: summary('His go on the gated text?') },
    ];
    d.needsTotal = 2;
    d.waitingTotal = 1;
    d.keepsList = true;
    d.ceoNext = [];
    d.ceoNextTotal = 0;
    const apart = 'Named in a brief or a state file: may come later, or be answered already';
    const p = page('main.js');
    p.send({ type: 'data', data: d, tab: 'ceo' });
    const doc = p.dom.window.document;
    assert.strictEqual(doc.querySelector('.lead')?.textContent, '1 decision waits for your answer.');
    assert.strictEqual(doc.querySelector('.needs-head .count')?.textContent, '1 decision · 0 next steps');
    assert.ok([...doc.querySelectorAll('.tab')].some((t) => t.textContent === 'CEO page (1)'));
    assert.deepStrictEqual([...doc.querySelectorAll('.page h3')].map((x) => x.textContent).slice(0, 2), ['Decisions (1)', apart + ' (1)']);
    const card = (id: string) => doc.querySelector('[data-need="' + id + '"]') as HTMLElement;
    assert.deepStrictEqual([...card('board:8').querySelectorAll('.btn.primary')].map((b) => b.textContent), ['Yes (recommended)']);
    const later = card('brief:a-20261222-6');
    assert.strictEqual(later.querySelectorAll('.primary').length, 0, 'nothing is pressed for him');
    assert.doesNotMatch(later.textContent ?? '', /\(recommended\)/);
    assert.match(later.textContent ?? '', /Recommended: yes/, 'the recommendation stays as text');
    ([...later.querySelectorAll('button')].find((b) => b.textContent === 'Yes') as HTMLElement).click();
    const answer = card('brief:a-20261222-6');
    assert.ok(answer.querySelector('textarea'), 'he can still answer it');
    assert.strictEqual(answer.querySelectorAll('.primary').length, 0);

    d.needs.shift();
    d.needsTotal = 1;
    d.waitingTotal = 0;
    d.ceoNext = [{ text: 'Sign in.', step: 'Sign in', src }];
    d.ceoNextTotal = 1;
    const q = page('main.js');
    q.send({ type: 'data', data: d, tab: 'ceo' });
    assert.strictEqual(q.dom.window.document.querySelector('.lead')?.textContent, 'No decision waits for your answer, 1 question from a brief or a state file is listed apart, and 1 step is on your list.');
    assert.ok([...q.dom.window.document.querySelectorAll('.tab')].some((t) => t.textContent === 'CEO page'), 'no number on the tab');
    const s = page('sidebar.js');
    s.send({ type: 'data', data: d });
    assert.strictEqual(s.dom.window.document.querySelector('section h2 .headline')?.textContent, '0 decisions · 1 next step');
    assert.deepStrictEqual([...s.dom.window.document.querySelectorAll('h3.group')].map((x) => x.firstChild?.textContent), [apart, 'Your next steps']);

    const snap = { ok: true, roles: [], needs: [{ listed: true }, {}, {}], ceoNext: [] };
    assert.match(statusText(snap as never), /\$\(bell\) 1$/);
    assert.strictEqual(needsLine(snap as never), 'Needs you: 1 decision · 0 next steps.');
    assert.doesNotMatch(statusText({ ...snap, needs: [{}] } as never), /bell/);
    assert.deepStrictEqual([p.errors, q.errors, s.errors], [[], [], []]);
  });

  test('a step: its words and its own So what are plain, only the backlog\'s words are grey, and every step with no reason is counted', () => {
    const src = { file: 'board/BOARD.md', line: 15 };
    const d = JSON.parse(JSON.stringify(mainData));
    d.ceoNext = [
      { text: 'a', step: 'A fresh window', about: 'Its next brief is ready.', soWhat: 'the benchmark stands still until it opens.', src },
      { text: 'b', step: 'The first outside user', why: { text: 'Item 22, which it names: "A first outside user"', said: 'backlog item 22', src }, src },
      { text: 'c', step: 'Release it', about: 'Your yes to release it.', src },
      { text: 'e', step: 'Sign in', src },
    ];
    d.ceoNextTotal = 4;
    const p = page('main.js');
    p.send({ type: 'data', data: d, tab: 'ceo' });
    const li = [...p.dom.window.document.querySelectorAll('ul.next-ceo li')];
    const parts = (i: number) => [...li[i].querySelectorAll(':scope > div')].map((x) => [x.textContent, x.className]);
    assert.deepStrictEqual(parts(0), [['Its next brief is ready.', ''], ['So what: the benchmark stands still until it opens.', '']]);
    assert.deepStrictEqual(parts(1), [['Item 22, which it names: "A first outside user" backlog item 22', 'small muted']]);
    assert.deepStrictEqual(parts(2), [['Your yes to release it.', '']]);
    assert.match(p.text(), /The record gives no reason for 2 of these\./);
    assert.deepStrictEqual(p.errors, []);
  });

  test('the sample project as it is keeps no list: the page, the tab, the sidebar and the tooltip say so and count its questions', () => {
    const said = 'The board keeps no list of decisions waiting; 2 questions are named in a brief or a state file';
    const p = page('main.js');
    p.send({ type: 'data', data: mainData, tab: 'ceo' });
    const doc = p.dom.window.document;
    assert.strictEqual(doc.querySelector('.lead')?.textContent, said + '.');
    assert.strictEqual(doc.querySelector('.needs-head .count')?.textContent, '2 questions · 0 next steps');
    assert.ok([...doc.querySelectorAll('.tab')].some((t) => t.textContent === 'CEO page (2 questions)'));
    const s = page('sidebar.js');
    s.send({ type: 'data', data: sideData });
    const sd = s.dom.window.document;
    assert.strictEqual(sd.querySelector('section h2 .headline')?.textContent, '2 questions · 0 next steps');
    assert.strictEqual(sd.querySelector('section p')?.textContent, said + '.');
    const tip = statusTooltip(sideSnapshot as never).value;
    assert.ok(tip.includes(said + '.'), tip);
    for (const t of [p.text(), s.text(), tip]) {
      assert.doesNotMatch(t, /anything waiting|Nothing needs you|No decision waits|\b\d+ decisions?\b/);
    }
    assert.deepStrictEqual([p.errors, s.errors], [[], []]);
  });

  test('an empty list while a brief asks: none waits, and the other questions are still counted', async () => {
    const root = makeProject();
    try {
      fs.writeFileSync(path.join(root, 'board', 'BOARD.md'), '# Board\n\n## Decisions waiting\n\nNone right now.\n');
      const snap = await buildSnapshot({ root, machine: machinePaths({ claudeConfigDir: machine }), trusted: false, readTranscripts: false, activityHours: 1, backlogTop: 4 });
      const view = toView(snap, [], readSettings());
      const p = page('main.js');
      p.send({ type: 'data', data: view, tab: 'ceo' });
      assert.strictEqual(p.dom.window.document.querySelector('.lead')?.textContent, 'No decision waits for your answer, and 2 questions from a brief or a state file are listed apart.');
      const tip = statusTooltip(snap).value;
      assert.ok(tip.includes('Needs you: 0 decisions · 0 next steps. 2 questions are named in a brief or a state file.'), tip);
      assert.deepStrictEqual(p.errors, []);
    } finally {
      cleanup(root);
    }
  });

  test('each group of cards is cut at its own limit and says how many it leaves out', () => {
    const snap = JSON.parse(JSON.stringify(sideSnapshot));
    const one = snap.needs[0];
    snap.needs = [...Array(27).keys()].map((i) => ({ ...one, id: 'n' + i, listed: i < 14 }));
    snap.keepsList = true;
    const view = toView(snap, [], readSettings());
    assert.deepStrictEqual([view.needs.filter((n) => n.listed).length, view.needs.filter((n) => !n.listed).length], [12, 12]);
    const p = page('main.js');
    p.send({ type: 'data', data: view, tab: 'ceo' });
    const notes = [...p.dom.window.document.querySelectorAll('.page .note')].map((x) => x.textContent);
    assert.ok(notes.includes('The first 12 of 14 are shown here; 2 are left out.'), notes.join(' | '));
    assert.ok(notes.includes('The first 12 of 13 are shown here; 1 is left out.'), notes.join(' | '));
  });

  test('a bracket of references is set quiet, and no word of a record is ever left out', () => {
    const p = page('main.js');
    const show = (t: string) => {
      const src = { file: 'board/BOARD.md', line: 9 };
      p.send({ type: 'data', data: { ...(mainData as object), ceoNext: [{ text: t, step: t, src }], ceoNextTotal: 1 }, tab: 'ceo' });
      const el = p.dom.window.document.querySelector('.next-ceo .step');
      return [el?.textContent, [...(el?.querySelectorAll('.ref') ?? [])].map((x) => x.textContent)];
    };
    for (const [text, refs] of [
      ['His go (2026-12-20-go.md, brief atrio-20261220-1) at (c08b12a).', ['(2026-12-20-go.md, brief atrio-20261220-1)', '(c08b12a)']],
      ['The text (STANDARD \u00a71, docs/vision.md, the version in the check)', []],
      ['Delete the branch (design/v3-draft)?', ['(design/v3-draft)']],
      ['Rename (from old/v1 to new/v2)?', []],
      ['Pay it (non-refundable, invoice-20261201-4)', []],
      ['Sign the note (before Wednesday, docs/releases.md)', []],
      ['An open bracket (docs/a1.md', []],
    ] as [string, string[]][]) {
      assert.deepStrictEqual(show(text), [text, refs]);
    }
    // A long run of joined references ends at once: no backtracking.
    const at = Date.now();
    show('Go (' + 'a1/b.md and '.repeat(80) + 'x)');
    assert.ok(Date.now() - at < 2000);
  });

  test('a decision that other records also ask says "Also in", each a link to its record', () => {
    // The data layer folds the same question asked in the CTO's state into the brief's card (NeedItem.alsoIn).
    const snap = JSON.parse(JSON.stringify(sideSnapshot));
    snap.needs[0].alsoIn = [{ file: 'board/state/cto.md', line: 14 }];
    const view = toView(snap, [], readSettings());
    assert.deepStrictEqual(view.needs[0].alsoIn, [{ file: 'board/state/cto.md', line: 14 }], 'the view model passes it on');
    // A long decision: Details has its last words.
    snap.needs[0].question = `Ship it? ${'word '.repeat(300)}end.`;
    assert.match(toView(snap, [], readSettings()).needs[0].question, / end\.$/);
    const p = page('sidebar.js');
    p.send({ type: 'data', data: view });
    openNeed(p, view.needs[0].id);
    const card = p.dom.window.document.querySelector('.card.exec:not(.folded)') as HTMLElement;
    const line = card.querySelector('.also-in') as HTMLElement;
    assert.ok(line, 'an Also in line');
    assert.strictEqual(line.textContent, 'Also in cto.md:14');
    p.posted.length = 0;
    (line.querySelector('button') as HTMLElement).click();
    assert.deepStrictEqual(p.posted, [{ type: 'open', src: { file: 'board/state/cto.md', line: 14 } }]);
    assert.deepStrictEqual(p.errors, []);
    // A malformed entry is left out; the page still draws.
    const bad = JSON.parse(JSON.stringify(view));
    bad.needs[0].alsoIn = [null, {}, { line: 3 }, { file: 'board/state/tl.md' }];
    const q = page('sidebar.js');
    q.send({ type: 'data', data: bad });
    openNeed(q, view.needs[0].id);
    assert.deepStrictEqual(q.errors, []);
    assert.strictEqual(q.dom.window.document.querySelector('.also-in')?.textContent, 'Also in tl.md');
    bad.needs[0].alsoIn = [null];
    const r = page('sidebar.js');
    r.send({ type: 'data', data: bad });
    openNeed(r, view.needs[0].id);
    assert.deepStrictEqual(r.errors, []);
    assert.strictEqual(r.dom.window.document.querySelector('.also-in'), null);
  });

  test('wording: the guard is a dot with its sentence on hover; the model on hover; title first; no worktree paths; supervising from the counts', () => {
    const snap = JSON.parse(JSON.stringify(sideSnapshot));
    const tl = snap.roles.find((r: { seat: string }) => r.seat === 'tl');
    tl.activity = 'supervising';
    tl.transcript.model = 'claude-opus-test';
    tl.transcript.subAgents = [
      { id: 'a', kind: 'worker', title: 'Lane E1', background: true, src: { file: 'x' } },
      { id: 'b', kind: 'reviewer', title: 'Review E1', background: true, src: { file: 'x' } },
    ];
    snap.guard = { hookInSettings: true, interpreterSet: false, src: { file: '.claude/settings.json' } };
    const view = toView(snap, [], readSettings());
    assert.strictEqual(view.roles.find((r) => r.seat === 'tl')?.activityLabel, 'supervising 1 worker, 1 reviewer');
    const p = page('sidebar.js');
    p.send({ type: 'data', data: view });
    assert.deepStrictEqual(p.errors, []);
    const doc = p.dom.window.document;
    // The guard: a dot and two words; the sentence, with the file, only on hover.
    const guard = doc.querySelector('.foot .guard') as HTMLElement;
    assert.ok(guard.querySelector('.dot.guard-part'), 'a part-set dot');
    assert.strictEqual(guard.textContent?.trim(), 'Role guard partly set', 'the state in a word, not only a colour');
    assert.strictEqual(guard.getAttribute('tabindex'), '0', 'reachable by the keyboard');
    assert.strictEqual(guard.getAttribute('aria-label'), guard.getAttribute('title'));
    for (const [g, want] of [[{ hookInSettings: true, interpreterSet: true }, 'on'], [{ hookInSettings: false, interpreterSet: false }, 'off']] as const) {
      const v2 = JSON.parse(JSON.stringify(view));
      v2.guard = { ...g, src: { file: '.claude/settings.json' } };
      const q = page('sidebar.js');
      q.send({ type: 'data', data: v2 });
      assert.strictEqual(q.dom.window.document.querySelector('.foot .guard')?.textContent?.trim(), 'Role guard ' + want);
    }
    assert.strictEqual(guard.getAttribute('title'), 'Role guard: the hook is set in .claude/settings.json, but ATRIO_PY is not set in the local settings.');
    assert.ok(!(doc.querySelector('.foot')?.textContent ?? '').includes('settings.json'), 'no file name on the line');
    // The model only on hover.
    const role = [...doc.querySelectorAll('.role')].find((r) => r.querySelector('.row .link')?.textContent === 'Team Lead') as HTMLElement;
    assert.ok(!(role.textContent ?? '').includes('claude-opus-test'), 'no model on the line');
    assert.match(role.getAttribute('title') ?? '', /Model: claude-opus-test/);
    // One short word on the line; the counts by kind on its hover, and each agent's kind on its row.
    assert.strictEqual(role.querySelector('.word')?.textContent, 'supervising 2');
    assert.strictEqual(role.querySelector('.word')?.getAttribute('title'), 'supervising 1 worker, 1 reviewer');
    // In flight: the title first, the id muted after, and no worktree path in a lane line.
    const fl = [...doc.querySelectorAll('section')].find((x) => x.querySelector('h2')?.textContent?.startsWith('In flight')) as HTMLElement;
    const first = fl.querySelector('.item .ellipsis') as HTMLElement;
    assert.ok(first.lastElementChild?.classList.contains('muted') && first.lastElementChild.classList.contains('id'), first.innerHTML);
    assert.ok(!(first.firstChild?.textContent ?? '').match(/^\d{8}-\d/), 'the title comes first');
    assert.ok(!/worktrees/.test(fl.textContent ?? ''), fl.textContent ?? '');
    const raw = JSON.parse(JSON.stringify(view));
    raw.inFlight[0].state = 'Lane E1 started in `.worktrees/demo-20261215-1-export`.';
    raw.inFlight[0].lanes = [{ name: 'E2', state: 'merged at D:\\tmp\\wt\\views; see /cto/22' }];
    const q = page('sidebar.js');
    q.send({ type: 'data', data: raw });
    const item = q.dom.window.document.querySelector('.item') as HTMLElement;
    assert.strictEqual(item.querySelector('.small.muted')?.textContent, 'Lane E1 started.');
    assert.strictEqual(item.querySelector('.lanes-line')?.textContent, 'E2: merged; see /cto/22');
    assert.match(item.querySelector('.lanes-line')?.getAttribute('title') ?? '', /D:\\tmp/, 'the hover keeps the line whole');
    // A path with a space: taken whole in backticks or quotes; bare, the text stays as written rather than lose a word.
    const cases: [string, string][] = [
      ['in C:\\Program Files\\x now', 'in C:\\Program Files\\x now'],
      ['started in `C:\\Program Files\\wt x`, merged', 'started, merged'],
      ['started in "D:\\My Work\\wt", merged', 'started, merged'],
    ];
    for (const [given, shown] of cases) {
      const c = JSON.parse(JSON.stringify(raw));
      c.inFlight[0].lanes = [{ name: 'E2', state: given }];
      const r = page('sidebar.js');
      r.send({ type: 'data', data: c });
      assert.strictEqual(r.dom.window.document.querySelector('.item .lanes-line')?.textContent, 'E2: ' + shown, given);
    }
    // The map's node and the status bar's hover say it the same way.
    const m = page('main.js');
    m.send({ type: 'data', data: view, tab: 'map' });
    assert.match(m.dom.window.document.querySelector('svg')?.textContent ?? '', /supervising 1 worker, 1 reviewer/);
    assert.match(statusTooltip(snap).value, /Team Lead: supervising 1 worker, 1 reviewer/);
    assert.deepStrictEqual(m.errors, []);
  });

  test('empty states: the status bar with no seats, a role with no window, a Timeline with nothing dated', () => {
    const snap = JSON.parse(JSON.stringify(sideSnapshot));
    for (const r of snap.roles) {
      delete r.sessionId;
    }
    const bar = statusText(snap);
    assert.match(bar, /^\$\(organization\) ATRIO · no seats on this machine(  \|  \$\(bell\) \d+)?$/, bar);
    assert.ok(!/ -( |$)/.test(bar), 'no dash per role');
    assert.match(statusTooltip(snap).value, /No seat file on this machine names a role window/);

    const view = toView(snap, [], readSettings());
    const p = page('main.js');
    p.send({ type: 'data', data: view, tab: 'role:cto' });
    assert.deepStrictEqual(p.errors, []);
    const doc = p.dom.window.document;
    assert.strictEqual(doc.querySelector('textarea'), null, 'no message box');
    assert.ok(![...doc.querySelectorAll('button')].some((b) => /^(Message|Send\.\.\.)$/.test(b.textContent ?? '')), 'no Message and no Send');
    assert.deepStrictEqual([...doc.querySelectorAll('.btn.step')].map((b) => b.getAttribute('aria-disabled')), ['true', 'true', 'true']);
    assert.match(doc.querySelector('.compact-set')?.textContent ?? '', /No seat file names a window/);
    // A seated role has no free message box either.
    const q = page('main.js');
    q.send({ type: 'data', data: mainData, tab: 'role:cto' });
    assert.strictEqual(q.dom.window.document.querySelector('textarea'), null);
    assert.ok(![...q.dom.window.document.querySelectorAll('button')].some((b) => b.textContent === 'Message'));

    const none = JSON.parse(JSON.stringify(mainData));
    none.timeline.rows = [];
    delete none.timeline.order;
    const t = page('main.js');
    t.send({ type: 'data', data: none, tab: 'timeline' });
    assert.deepStrictEqual(t.errors, []);
    assert.strictEqual(t.dom.window.document.querySelector('.tl'), null, 'no empty grid of days');
    assert.strictEqual(t.dom.window.document.querySelector('.tl-empty')?.textContent, 'No record dates anything in the next five days, so no days are drawn.');
    assert.strictEqual(t.dom.window.document.querySelector('.legend'), null);
  });

  test('a list in record text renders as list items, each set as text', () => {
    const d = JSON.parse(JSON.stringify(mainData));
    // Dashes inside one line are the record's words, not a list: where items break would be a guess.
    const inline = [
      'The one page every role is built from: - the goals - the users - the limits',
      'Choose: - ship 2026-12-15 - 2026-12-17 - hold to January',
      'Run: - x = a - b',
      'Options: with the reviews - the briefs only',
      'How full a role\'s context window is - against its line.',
    ];
    d.glossary = inline.map((meaning, i) => ({ term: 'T' + i, meaning, src: { file: 'board/GLOSSARY.md', line: i + 1 } }));
    d.needs[0].detail = 'Options:\n- With the reviews\n- The briefs only ' + hostile + '\n  and the reviews later';
    const p = page('main.js');
    p.send({ type: 'data', data: d, tab: 'ceo' });
    assert.deepStrictEqual(p.errors, []);
    const doc = p.dom.window.document;
    const dd = [...doc.querySelectorAll('.glossary dd')];
    inline.forEach((text, i) => {
      assert.strictEqual(dd[i].querySelector('ul, ol'), null, 'stays text: ' + text);
      assert.strictEqual(dd[i].firstChild?.textContent, text);
    });
    button(p, 'Details').click();
    const det = doc.querySelector('.xdetails') as HTMLElement;
    assert.deepStrictEqual([...det.querySelectorAll('ul.rec-list li')].map((li) => li.textContent), ['With the reviews', 'The briefs only ' + hostile + ' and the reviews later']);
    assert.strictEqual(doc.querySelectorAll('#app img').length, 0, 'an item is text, never markup');
  });

  test('a list ends where the record\'s text goes on: the text after it, and a second list, show in order', () => {
    const d = JSON.parse(JSON.stringify(mainData));
    d.needs = [d.needs[0], JSON.parse(JSON.stringify(d.needs[0]))];
    d.needs[1].id = d.needs[0].id + ':2';
    d.needs[0].detail = 'Intro\n- a\n- b\n\nClosing paragraph after the list.';
    d.needs[1].detail = 'First:\n- a\n- b\nSecond:\n- c\n- d';
    d.needsTotal = 2;
    const p = page('main.js', { tab: 'ceo', open: { ['need:' + d.needs[0].id]: true, ['need:' + d.needs[1].id]: true } });
    p.send({ type: 'data', data: d, tab: 'ceo' });
    assert.deepStrictEqual(p.errors, []);
    const notes = [...p.dom.window.document.querySelectorAll('.xdetails .note')].filter((x) => x.querySelector('ul'));
    assert.strictEqual(notes.length, 2);
    const shape = (el: Element) => [...el.childNodes].map((c) => (c.nodeName === 'UL' ? [...(c as Element).querySelectorAll('li')].map((li) => li.textContent) : c.textContent));
    assert.deepStrictEqual(shape(notes[0]), ['Intro', ['a', 'b'], 'Closing paragraph after the list.']);
    assert.deepStrictEqual(shape(notes[1]), ['First:', ['a', 'b'], 'Second:', ['c', 'd']]);
  });

  test('the Team Lead\'s tab: a Sub-agents section on top that says what each kind is, a card per sub-agent, no prompt', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: mainData, tab: 'role:tl' });
    assert.deepStrictEqual(p.errors, []);
    const doc = p.dom.window.document;
    const sec = doc.querySelector('#subagents') as HTMLElement;
    assert.ok(sec, 'a Sub-agents section');
    assert.ok(sec.compareDocumentPosition(doc.querySelector('.cols') as Node) & p.dom.window.Node.DOCUMENT_POSITION_FOLLOWING, 'above the conversation and the window');
    assert.strictEqual(sec.getAttribute('aria-label'), 'Sub-agents of the Team Lead');
    const kinds = 'A worker builds one lane in its own worktree; a reviewer checks one change, fresh, and gives a verdict; a helper reads for its role.';
    assert.strictEqual(p.text().split(kinds).length - 1, 1, 'the sentence once on the page');
    const cards = [...sec.querySelectorAll('article.subcard')] as HTMLElement[];
    assert.deepStrictEqual(cards.map((c) => c.getAttribute('aria-label')), ['worker: Build lane E1: the export command', 'reviewer: Review lane E1 at 0a1b2c3d']);
    const rev = cards[1].textContent ?? '';
    for (const want of ['lane E1', 'inferred', 'running for', 'Latest step', 'Bash: Run the export tests', 'Open its page']) {
      assert.ok(rev.includes(want), `the reviewer's card has ${want}: ${rev}`);
    }
    // The card is short: the brief, the model and the context are on its page.
    assert.ok(!/demo-20261215-1|model-r|684,000/.test(rev), rev);
    assert.match(cards[0].textContent ?? '', /Its transcript is not on this machine/, 'a foreground call with no file of its own');
    // Nothing of the prompt, the command or a machine path, on the page or in what was posted to it.
    for (const bad of ['PROMPT-ONLY-WORDS', 'token-XYZ', '.secrets', '/home/someone']) {
      assert.ok(!p.text().includes(bad) && !JSON.stringify(mainData).includes(bad), bad);
    }
    p.posted.length = 0;
    (cards[1].querySelector('button[aria-label^="Open the page of the reviewer"]') as HTMLElement).click();
    button(p, 'Lane E1 on the Board').click();
    const key = (mainData as { roles: { seat: string; subAgents: { id: string; boardKey?: string }[] }[] }).roles.find((r) => r.seat === 'tl')?.subAgents.find((a) => a.id === 'toolu_r1')?.boardKey;
    assert.strictEqual(key, 'row:9', 'the card that holds lane E1');
    assert.deepStrictEqual(p.posted, [{ type: 'openTab', tab: 'agent:tl:toolu_r1' }, { type: 'openTab', tab: 'board', focus: key }]);
    // Those ended today fold under one line.
    const fold = button(p, '\u25b8 Ended today (1)');
    assert.strictEqual(fold.getAttribute('aria-expanded'), 'false');
    fold.click();
    const ended = doc.querySelector('#subagents ul.ended') as HTMLElement;
    assert.match(ended.textContent ?? '', /worker Lane E2 first build · lane E2inferred · completed at \d\d:\d\d$/);
    assert.deepStrictEqual(p.errors, []);
  });

  /** The sidebar's data with the Team Lead's live agents replaced, as of the data's own time. */
  const withAgents = (subAgents: (now: number) => object[], change: object = {}) => {
    const d = JSON.parse(JSON.stringify(sideData));
    const tl = d.roles.find((r: { seat: string }) => r.seat === 'tl');
    Object.assign(tl, { activity: 'supervising', activityLabel: 'supervising 5 workers, 1 reviewer (inferred)', subAgents: subAgents(d.builtAt) });
    // The totals as the host counts them: all, and those that wrote within ten minutes.
    Object.assign(tl, { subAgentsTotal: tl.subAgents.length, subAgentsAtWork: tl.subAgents.filter((a: { lastWrite?: number }) => !a.lastWrite || d.builtAt - a.lastWrite < 10 * 60_000).length }, change);
    return d;
  };
  const tlEntry = (p: Page) => [...p.dom.window.document.querySelectorAll('.role')].find((r) => r.querySelector('.row .link')?.textContent === 'Team Lead') as HTMLElement;

  test('sidebar: live agents show without a click, each with kind, lane, phase and running time; a row opens its page', () => {
    const p = page('sidebar.js');
    p.send({ type: 'data', data: sideData });
    const doc = p.dom.window.document;
    assert.strictEqual(doc.querySelector('section.org .at-work')?.textContent, '2 agents at work');
    const role = tlEntry(p);
    const rows = [...role.querySelectorAll('.agent')] as HTMLElement[];
    assert.deepStrictEqual(rows.map((r) => r.querySelector('.akind')?.textContent), ['worker', 'reviewer']);
    assert.deepStrictEqual(rows.map((r) => r.querySelector('.aname')?.textContent), ['E1', 'E1']);
    assert.ok(![...role.querySelectorAll('button')].some((b) => /^(list|compact-roleopt)$|running$|^source$/.test(b.textContent ?? '')), role.innerHTML);
    assert.match(rows[1].title, /Latest step: Bash: Run the export tests/, 'the step is on hover');
    assert.strictEqual(rows[1].getAttribute('role'), 'button');
    assert.strictEqual(rows[1].getAttribute('tabindex'), '0');
    assert.match(rows[1].getAttribute('aria-label') ?? '', /^Open the page of the reviewer, lane E1/);
    assert.ok(!p.text().includes('PROMPT-ONLY-WORDS'));
    const ids = (sideData as { roles: { seat: string; subAgents: { id: string }[] }[] }).roles.find((r) => r.seat === 'tl')!.subAgents.map((a) => a.id);
    p.posted.length = 0;
    rows[0].click();
    rows[1].dispatchEvent(new p.dom.window.KeyboardEvent('keydown', { key: 'Enter' }));
    assert.deepStrictEqual(p.posted, ids.map((id) => ({ type: 'openTab', tab: 'agent:tl:' + id })));
    // A new data message keeps the keyboard on the row it was on.
    rows[1].focus();
    p.send({ type: 'data', data: sideData });
    assert.strictEqual((doc.activeElement as HTMLElement).dataset.key, 'agent-tl-' + ids[1]);
    assert.deepStrictEqual(p.errors, []);
  });

  test('sidebar: at most four agents, then "and N more"; a quiet one is shown first, in words; inferred stays marked', () => {
    const d = withAgents((now) => [1, 2, 3, 4, 5].map((n) => ({
      id: 'a' + n, kind: 'worker', title: 'Job ' + n, lane: n === 1 ? undefined : 'L' + n, phase: n === 2 ? 'testing' : undefined,
      startedAt: now - 12 * 60_000, lastWrite: now - (n === 5 ? 14 : 9) * 60_000, transcript: true, background: true,
    })).concat({ id: 'r', kind: 'reviewer', kindFrom: 'title', title: hostile, lane: undefined, phase: 'reading', startedAt: now - 3 * 60_000, lastWrite: now, transcript: false, background: true } as never));
    const p = page('sidebar.js');
    p.send({ type: 'data', data: d });
    assert.deepStrictEqual(p.errors, []);
    const role = tlEntry(p);
    const rows = [...role.querySelectorAll('.agent')];
    assert.deepStrictEqual(rows.map((r) => [...r.querySelectorAll('.akind, .aname, .ameta > span')].map((x) => x.textContent).join(' ')), [
      'worker L5 quiet 14 min 12 min',
      'worker Job 1 \u2013 12 min',
      'worker L2 testing 12 min',
      'worker L3 \u2013 12 min',
    ]);
    assert.strictEqual(rows[1].querySelector('.phase')?.getAttribute('title'), 'no phase on record');
    assert.ok(rows[0].querySelector('.quiet'), 'the quiet one in the warning colour, and in words');
    assert.strictEqual(role.querySelector('.word')?.textContent, 'supervising 5', 'the quiet one is not at work');
    const more = [...role.querySelectorAll('.agents button')] as HTMLElement[];
    assert.deepStrictEqual(more.map((b) => b.textContent), ['and 2 more']);
    p.posted.length = 0;
    more[0].click();
    assert.deepStrictEqual(p.posted, [{ type: 'openTab', tab: 'role:tl', focus: 'subagents' }]);
    // The reviewer read from its title, among the four: marked, and its title is text.
    const two = withAgents((now) => [{ id: 'r', kind: 'reviewer', kindFrom: 'title', title: hostile, startedAt: now, transcript: false, background: true }]);
    const q = page('sidebar.js');
    q.send({ type: 'data', data: two });
    const row = tlEntry(q).querySelector('.agent') as HTMLElement;
    assert.strictEqual(row.querySelector('.tag.src')?.textContent, 'inferred');
    assert.match(row.getAttribute('aria-label') ?? '', /reviewer \(inferred\)/);
    assert.strictEqual(row.querySelector('.aname')?.textContent, hostile);
    assert.strictEqual(row.querySelector('.phase')?.textContent, '\u2013');
    assert.strictEqual(row.querySelector('.phase')?.getAttribute('title'), 'its transcript is not on this machine');
    assert.match(row.getAttribute('aria-label') ?? '', /its transcript is not on this machine/);
    assert.strictEqual(q.dom.window.document.querySelectorAll('#app img').length, 0);
  });

  test('sidebar: one quiet over an hour has no row, and is said in "and N more"', () => {
    const d = withAgents((now) => [3, 70, 80, 2, 2, 2, 2].map((min, i) => ({ id: 'a' + i, kind: 'worker', title: 'Job ' + i, lane: 'L' + i, phase: min > 10 ? 'quiet' : 'building', startedAt: now - 100 * 60_000, lastWrite: now - min * 60_000, transcript: true, background: true })));
    const p = page('sidebar.js');
    p.send({ type: 'data', data: d });
    const role = tlEntry(p);
    assert.deepStrictEqual([...role.querySelectorAll('.agent .aname')].map((x) => x.textContent), ['L0', 'L3', 'L4', 'L5']);
    assert.strictEqual(role.querySelector('.agents li:last-child button')?.textContent, 'and 3 more, 2 of them quiet over 1 h');
    const q = page('sidebar.js');
    q.send({ type: 'data', data: withAgents((now) => [{ id: 'z', kind: 'worker', title: 'Job', phase: 'quiet', startedAt: now - 100 * 60_000, lastWrite: now - 90 * 60_000, transcript: true, background: true }]) });
    assert.strictEqual(tlEntry(q).querySelector('.agents button')?.textContent, '1 quiet over 1 h');
    for (const [quiet, words] of [[2, 'and 2 more, both quiet over 1 h'], [3, 'and 3 more, all quiet over 1 h'], [1, 'and 1 more, quiet over 1 h']] as const) {
      const r = page('sidebar.js');
      r.send({ type: 'data', data: withAgents((now) => [1, 1, 1, 1, ...Array(quiet).fill(90)].map((min, i) => ({ id: 'b' + i, kind: 'worker', title: 'Job', phase: min > 10 ? 'quiet' : 'building', startedAt: now - 100 * 60_000, lastWrite: now - min * 60_000, transcript: true, background: true }))) });
      assert.strictEqual(tlEntry(r).querySelector('.agents li:last-child button')?.textContent, words);
    }
    assert.deepStrictEqual([p.errors, q.errors], [[], []]);
  });

  test('sidebar: a warning on the open step is text, and the confirmation says when to give it', () => {
    const d = JSON.parse(JSON.stringify(sideData));
    const tl = d.roles.find((r: { seat: string }) => r.seat === 'tl');
    tl.compact.steps = [{ kind: 'prepare', state: 'done', say: 'Done.' }, { kind: 'save', state: 'done', say: 'Done.' }, { kind: 'compact', state: 'open', say: 'Save again.', warn: 'Save again (step 2) before you compact.' }];
    const p = page('sidebar.js');
    p.send({ type: 'data', data: d });
    assert.strictEqual(p.dom.window.document.querySelector('.compact-line .step-warn')?.textContent, 'Save again (step 2) before you compact.');
    tl.compact.steps = [{ kind: 'prepare', state: 'open', say: 'Not seen.', confirm: true }, { kind: 'save', state: 'locked', say: 'x', why: 'y' }, { kind: 'compact', state: 'locked', say: 'x', why: 'y' }];
    p.send({ type: 'data', data: d });
    const confirm = [...p.dom.window.document.querySelectorAll('.compact-line button')].find((b) => b.textContent === 'It answered: confirm') as HTMLElement;
    assert.match(confirm.getAttribute('title') ?? '', /^Only if you saw the window take the notice\./);
    assert.strictEqual(p.dom.window.document.querySelector('.compact-line .step-warn'), null);
  });

  test('a role\'s page says how many of its sub-agents it does not list', () => {
    const d = JSON.parse(JSON.stringify(mainData));
    const tl = d.roles.find((r: { seat: string }) => r.seat === 'tl');
    tl.subAgentsTotal = tl.subAgents.length + 3;
    const p = page('main.js');
    p.send({ type: 'data', data: d, tab: 'role:tl' });
    assert.match(p.text(), /and 3 more/);
  });

  test('sidebar: a role at rest is its first line, its bar and one sentence; a fault and a line passed say so once', () => {
    const rest = withAgents(() => [], { activity: 'idle', activityLabel: 'idle', status: 'Waiting on the review.' });
    const tl = rest.roles.find((r: { seat: string }) => r.seat === 'tl');
    Object.assign(tl, { lastActivity: rest.builtAt - 4 * 60_000, pct: 20, past: undefined, alarm: false, handedOff: false });
    tl.compact.steps.forEach((x: { state: string }) => (x.state = 'open'));
    const p = page('sidebar.js');
    p.send({ type: 'data', data: rest });
    const role = tlEntry(p);
    assert.strictEqual(p.dom.window.document.querySelector('section.org .at-work'), null, 'nothing when none is at work');
    assert.strictEqual(role.querySelector('.word')?.textContent, 'idle 4 min');
    assert.strictEqual(role.querySelector('.pct')?.textContent, '20% / 60%');
    assert.deepStrictEqual([...role.children].map((c) => c.className), ['row first', 'gauge', 'small ellipsis said']);
    assert.strictEqual(role.querySelector('.said')?.getAttribute('title'), 'Waiting on the review.');
    // A gauge fault: its own line, and not the same again as a sentence.
    Object.assign(tl, { activity: 'gauge fault', activityLabel: 'gauge fault', status: 'The gauge reports a fault: no window size.', fault: 'no window size' });
    const q = page('sidebar.js');
    q.send({ type: 'data', data: rest });
    assert.strictEqual(tlEntry(q).querySelector('.gauge-fault')?.textContent, 'Gauge: no window size');
    assert.strictEqual(tlEntry(q).querySelector('.said'), null);
    // Past the short-step line: the line under the bar says it, so the first line has no word.
    Object.assign(tl, { activity: 'past the short-step line', activityLabel: 'past the short-step line', fault: undefined, past: 'Past 55%: start no long step', pct: 57 });
    const r = page('sidebar.js');
    r.send({ type: 'data', data: rest });
    assert.strictEqual(tlEntry(r).querySelector('.word'), null);
    assert.strictEqual(tlEntry(r).querySelector('.past')?.textContent, 'Past 55%: start no long step');
    assert.strictEqual(tlEntry(r).querySelector('.said'), null, 'the warning is the one sentence');
    assert.ok(tlEntry(r).title.includes(tl.status), 'the status on hover');
    assert.deepStrictEqual([p.errors, q.errors, r.errors], [[], [], []]);
  });

  test('the Team Lead\'s tab, asked for with the Sub-agents section, brings it into view', () => {
    const m = page('main.js');
    const scrolled: string[] = [];
    (m.dom.window.HTMLElement.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = function (this: HTMLElement) { scrolled.push(this.id); };
    m.send({ type: 'data', data: mainData, tab: 'role:tl', focus: 'subagents' });
    assert.deepStrictEqual(scrolled, ['subagents']);
    assert.strictEqual(m.dom.window.document.activeElement?.id, 'subagents');
    m.send({ type: 'data', data: mainData });
    assert.deepStrictEqual(scrolled, ['subagents'], 'a refresh does not scroll again');
    assert.deepStrictEqual(m.errors, []);
  });

  test('host: the sidebar line opens the tab with the section; a transcript opens read-only, by id, nothing else', async () => {
    const panel = host.panels[host.panels.length - 1] as FakePanel;
    const tick = () => new Promise((r) => setTimeout(r, 30));
    panel.webview.send({ type: 'openTab', tab: 'role:tl', focus: 'subagents' });
    await tick();
    const last = panel.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { tab?: string; focus?: string };
    assert.deepStrictEqual([last.tab, last.focus], ['role:tl', 'subagents']);
    const docs = host.shownDocs.length;
    const runs = host.executed.length;
    panel.webview.send({ type: 'openSubAgent', seat: 'tl', id: 'toolu_r1' });
    await tick();
    const shown = host.shownDocs.slice(docs);
    assert.strictEqual(shown.length, 1);
    assert.ok(/[\\/]subagents[\\/]agent-r1\.jsonl$/.test(shown[0].file), shown[0].file);
    assert.ok(host.executed.slice(runs).some((e) => e.id === 'workbench.action.files.setActiveEditorReadonlyInSession'), 'read-only');
    for (const bad of [{ seat: 'tl', id: '../../x' }, { seat: 'tl', id: 'toolu_nope' }, { seat: '../tl', id: 'toolu_r1' }, { seat: 'tl', id: 'toolu_w1' }]) {
      panel.webview.send({ type: 'openSubAgent', ...bad });
    }
    await tick();
    assert.strictEqual(host.shownDocs.length, docs + 1, 'nothing else opened');
  });

  test('preview pages, when asked for', function () {
    const dir = process.env.ATRIO_VSCODE_PREVIEW_DIR;
    if (!dir) {
      this.skip();
    }
    fs.mkdirSync(dir as string, { recursive: true });
    const css = media('panel.css');
    const write = (name: string, script: string, data: unknown, tab?: string) => {
      const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${name}</title><style>${css}</style></head><body><div id="app"></div><script>
const acquireVsCodeApi = () => ({ postMessage() {}, getState() { return undefined; }, setState() {} });
${media('common.js')}
${media(script)}
window.postMessage({ type: 'data', data: ${JSON.stringify(data).replace(/</g, '\\u003c')}${tab ? `, tab: ${JSON.stringify(tab)}` : ''} }, '*');
</script></body></html>`;
      fs.writeFileSync(path.join(dir as string, `${name}.html`), html);
    };
    write('sidebar', 'sidebar.js', sideData);
    for (const tab of ['map', 'timeline', 'ceo', 'role:tl']) {
      write(`main-${tab.replace(':', '-')}`, 'main.js', mainData, tab);
    }
  });
});

// ATRIO's own board on main (test/fixtures/atrio-main, a copy of its files at 09217fc): the extension run on it as
// on any project, with no setting, draws what the roles keep for their own work.
suite('webview pages on ATRIO main\'s own board', () => {
  let root: string;
  let machine: string;
  let ctx: ReturnType<typeof context>;
  let side: unknown;
  let main: unknown;
  let api: Awaited<ReturnType<typeof ext.activate>>;
  let v: FakeView;
  suiteSetup(async () => {
    root = tmp('atrio-main-view-');
    fs.cpSync(path.join(EXT, 'test', 'fixtures', 'atrio-main'), root, { recursive: true });
    machine = makeMachine({ now: Date.now() });
    host.workspaceFolders = [{ uri: Uri.file(root), name: 'atrio', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': machine };
    host.panels = [];
    ctx = context(EXT);
    api = await ext.activate(ctx as never);
    await api.refresh();
    v = new FakeView();
    host.viewProviders.get('atrio.sidebar')?.resolveWebviewView(v);
    side = (v.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { data: unknown }).data;
    await require('vscode').commands.executeCommand('atrio.openMap');
    const panel = host.panels[host.panels.length - 1] as FakePanel;
    main = (panel.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { data: unknown }).data;
    assert.ok(side && main);
  });
  suiteTeardown(() => {
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
    cleanup(root, machine);
  });

  test('the board: item 89\'s card lists the brief\'s lanes, one row each, with its own state', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: main, tab: 'board' });
    assert.deepStrictEqual(p.errors, []);
    const rows = [...p.dom.window.document.querySelectorAll('.bcard .lanes li')].map((li) => li.textContent ?? '');
    assert.strictEqual(rows.length, 10);
    assert.match(rows[0], /^Lane T\b.*merged at 26002e1/);
    assert.ok(rows.some((r) => /^Lane 83\b.*not yet opened/.test(r)), rows.join(' || '));
  });

  test('the timeline: the plan kept in the repository, its steps in hours and in order', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: main, tab: 'timeline' });
    assert.deepStrictEqual(p.errors, []);
    assert.match(p.text(), /The CTO's plan/);
    const steps = [...p.dom.window.document.querySelectorAll('ol.plan-order li')];
    assert.strictEqual(steps.length, 20);
    assert.match(steps[0].textContent ?? '', /Standard and skills merge/);
  });

  test('the timeline as the queue: in progress, next, the plan and the forecast, top to bottom, every row linked to its line', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: main, tab: 'timeline' });
    assert.deepStrictEqual(p.errors, []);
    const doc = p.dom.window.document;
    const heads = [...doc.querySelectorAll('.page h3')].map((x) => x.textContent ?? '');
    assert.deepStrictEqual(heads, ['In progress', 'Next', 'The CTO\'s plan', 'Forecast', 'The next five days']);
    // What moves leads, in the lane file's order; the finished lanes fold into one line, closed until opened.
    assert.match(doc.querySelector('.q-counts')?.textContent ?? '', /^\(7 open, 3 finished\) $/);
    const moving = [...doc.querySelectorAll('ol.q-moving li')].map((li) => li.textContent ?? '');
    assert.deepStrictEqual(moving.map((t) => /^Lane (\S+) (.+?) /.exec(t)?.slice(1, 2)[0]), ['S', 'K', '83', '107', 'Tie', 'Drills', 'Docs']);
    assert.match(moving[2], /^Lane 83 not yet opened /);
    const fold = doc.querySelector('details.q-finished') as HTMLDetailsElement;
    assert.ok(fold && !fold.open, 'the finished lanes start folded');
    assert.strictEqual(fold.querySelector('summary')?.textContent, 'Finished: 3 merged');
    const done = [...fold.querySelectorAll('li')].map((li) => li.textContent ?? '');
    assert.strictEqual(done.length, 3);
    assert.match(done[0], /^Lane T merged merged at 26002e1 \(2026-12-17\)\. · line of 2026-12-18 02:20 UTC board\/briefs\/atrio-20261216-2\/lanes\.md:\d+$/);
    // Each lane's state is one line, the full line on hover.
    const said = doc.querySelector('ol.q-moving li .q-said') as HTMLElement;
    assert.ok(said.classList.contains('ellipsis') && said.title === said.textContent);
    // Opened, it stays open across a redraw.
    fold.open = true;
    fold.dispatchEvent(new p.dom.window.Event('toggle'));
    p.send({ type: 'data', data: main, tab: 'timeline' });
    assert.ok((doc.querySelector('details.q-finished') as HTMLDetailsElement).open, 'kept open');
    const next = [...doc.querySelectorAll('ol.q-next li')].map((li) => li.textContent ?? '');
    assert.strictEqual(next.length, 5);
    assert.match(next[0], /^item 94 · P1 · M /);
    assert.ok(doc.querySelectorAll('ul.q-forecast li').length >= 3, 'the plan\'s figures and the board\'s spend');
    assert.match(doc.querySelector('.q-age')?.textContent ?? '', /as of 2026-12-17, \d+ days? ago/);
    // Every row of the queue has a link to the line it was read from, and the link opens that line.
    const rows = [...doc.querySelectorAll('.q-row')];
    assert.ok(rows.length >= 36, String(rows.length));
    for (const r of rows) {
      const links = [...r.querySelectorAll('button.link')];
      assert.ok(links.length, 'a source link on: ' + r.textContent);
      const last = links[links.length - 1] as HTMLElement;
      p.posted.length = 0;
      last.click();
      const m = p.posted[0] as { type: string; src: { file: string; line?: number } };
      assert.strictEqual(m.type, 'open');
      assert.ok(m.src.file && m.src.line, r.textContent ?? '');
    }
    // A signed or accepted lane is open: listed with the lanes that move, never folded with the finished.
    const sg = JSON.parse(JSON.stringify(main));
    sg.timeline.queue.inProgress[0].lanes[0].word = 'signed';
    sg.timeline.queue.inProgress[0].lanes[1].word = 'accepted';
    const sp = page('main.js');
    sp.send({ type: 'data', data: sg, tab: 'timeline' });
    const open = [...sp.dom.window.document.querySelectorAll('ol.q-moving li')].map((li) => li.textContent ?? '');
    assert.match(open[0], /^Lane T signed /);
    assert.match(open[1], /^Lane Gauge accepted /);
    assert.match(sp.dom.window.document.querySelector('.q-counts')?.textContent ?? '', /^\(9 open, 1 finished\)/);
    assert.strictEqual(sp.dom.window.document.querySelector('details.q-finished summary')?.textContent, 'Finished: 1 merged');
    // A lane the lane file's list does not declare says so on its row.
    const odd = JSON.parse(JSON.stringify(main));
    odd.timeline.queue.inProgress[0].lanes.push({ name: 'Docs-Text', word: 'being built', said: 'opened from main; a Sonnet worker.', undeclared: true, at: '2026-12-19 00:26 UTC', src: { file: 'board/briefs/atrio-20261216-2/lanes.md', line: 60 } });
    const u = page('main.js');
    u.send({ type: 'data', data: odd, tab: 'timeline' });
    const last = [...u.dom.window.document.querySelectorAll('ol.q-moving li')].pop();
    assert.match(last?.textContent ?? '', /^Lane Docs-Text not in the lane list being built /);
    assert.match(u.dom.window.document.querySelector('.q-counts')?.textContent ?? '', /^\(8 open, 3 finished\)/);
    // No clock time or date the records do not give: the plan's hours stay hours.
    assert.doesNotMatch([...doc.querySelectorAll('ol.plan-order li')].map((li) => li.textContent).join(' '), /\d{1,2}:\d{2}|\b20\d\d-\d\d-\d\d\b/);
  });

  test('a role with no window on this machine: a message opens no box, and nothing is sent', async () => {
    const ran: unknown[] = [];
    const model = { snapshot: { roles: [{ seat: 'cto', label: 'CTO' }, { seat: 'tl', label: 'Team Lead', sessionId: 'abc' }] } };
    const c = new Controller(model as never, { run: async (...a: unknown[]) => void ran.push(a) } as never, {} as never, { appendLine: () => undefined } as never);
    host.prompts.length = 0;
    host.inputAnswers = ['Hello'];
    await c.message('cto');
    assert.ok(!host.prompts.some((p) => p.kind === 'inputBox'), 'no box to type a message in');
    assert.ok(host.prompts.some((p) => p.kind === 'info' && /The CTO has no window on this machine/.test(p.message)), JSON.stringify(host.prompts));
    assert.deepStrictEqual(ran, []);
    await c.message('tl');
    assert.ok(host.prompts.some((p) => p.kind === 'inputBox'), 'a seated role still gets its box');
    assert.deepStrictEqual(ran, [['message', 'tl', 'Hello']]);
  });

  test('Needs you in two counted groups: 0 decisions, 3 next steps, in the sidebar, the CEO page and the status bar', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: main, tab: 'ceo' });
    assert.deepStrictEqual(p.errors, []);
    const doc = p.dom.window.document;
    assert.strictEqual(doc.querySelector('.needs-head .count')?.textContent, '0 decisions · 3 next steps');
    const heads = [...doc.querySelectorAll('.page h3')].map((x) => x.textContent ?? '');
    assert.ok(heads.includes('Your next steps (3)'), heads.join(' | '));
    assert.ok(!heads.some((x) => /^Decisions/.test(x)), 'no Decisions group with nothing to decide');
    assert.strictEqual(doc.querySelectorAll('ul.next-ceo li').length, 3);
    assert.strictEqual(doc.querySelectorAll('ul.next-ceo textarea, ul.next-ceo .btn').length, 0, 'a next step has no answer box');
    assert.ok(!p.text().includes('No record shows anything waiting on you.'), 'not "nothing waiting" while next steps wait');

    const s = page('sidebar.js');
    s.send({ type: 'data', data: side });
    assert.deepStrictEqual(s.errors, []);
    const sd = s.dom.window.document;
    assert.strictEqual(sd.querySelector('section h2 .headline')?.textContent, '0 decisions · 3 next steps');
    assert.deepStrictEqual([...sd.querySelectorAll('h3.group')].map((x) => x.textContent), ['Your next steps3']);
    assert.match(sd.querySelector('ul.next-ceo li')?.textContent ?? '', /^One \/atrio window/);
    assert.ok(!s.text().includes('No record shows anything waiting on you.'));

    assert.strictEqual(needsLine(api.snapshot() as never), 'Needs you: 0 decisions · 3 next steps.');
  });
});

// A project whose CTO and Team Lead run the v2.7 gauge and whose Architect runs the earlier one. The v2.7 states are
// shaped as roleopt_gauge.py writes them (test/fixtures/gauge-v27, from the gauge's own cycle test harness): named
// lines in tokens, the reading in tokens, a cycle state, and an event log beside the state file.
suite('webview pages for seats on the v2.7 gauge', () => {
  const V27 = path.join(EXT, 'test', 'fixtures', 'gauge-v27');
  const FIX = 'v27aaaaa-0000-4000-8000-000000000001';
  const PERCENT = /\b(55|60|65) ?%/;
  const fixture = JSON.parse(fs.readFileSync(path.join(V27, `${FIX}.json`), 'utf8')) as Record<string, unknown>;
  const v27 = (role: string, over: Record<string, unknown>) => ({ ...fixture, pct: undefined, role, seat: role.replace(/^atrio-/, ''), ...over });
  let workspace: string;
  let machine: string;
  let ctx: ReturnType<typeof context>;
  let side: { roles: Record<string, unknown>[] };
  let main: unknown;
  let api: Awaited<ReturnType<typeof ext.activate>>;
  const clockOf = (iso: string) => {
    const d = new Date(Date.parse(iso));
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  /** Every word a role's part of a page shows or gives on hover: its text and each attribute of each element. */
  function printed(el: Element): string {
    const out = [el.textContent ?? ''];
    for (const x of [el, ...el.querySelectorAll('*')]) {
      for (const a of [...x.attributes]) {
        if (a.name !== 'style' && a.name !== 'class' && a.name !== 'aria-valuenow') {
          out.push(a.value);
        }
      }
    }
    return out.join('\n');
  }

  suiteSetup(async () => {
    const now = Date.now();
    workspace = makeProject({ now });
    machine = makeMachine({
      now,
      gauge: {
        // The CTO's boot (the fixture's, at 23:02 on 18 Dec) was read since, and the gauge never saw it end: not 'booting'.
        cto: v27('atrio-cto', { cycle: 'booting', reading: { used: 160000, at: now / 1000 - 30 } }),
        tl: v27('atrio-tl', { cycle: 'warned', reading: { used: 520000, at: now / 1000 - 30 }, fired: ['soon'] }),
      },
    });
    fs.copyFileSync(path.join(V27, `${FIX}.events.jsonl`), path.join(machine, 'roleopt-state', `${SID.cto}.events.jsonl`));
    host.workspaceFolders = [{ uri: Uri.file(workspace), name: 'sample', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': machine, 'atrio.heavyWorkAt': 50 };
    host.panels = [];
    ctx = context(EXT);
    api = await ext.activate(ctx as never);
    await api.refresh();
    const v = new FakeView();
    host.viewProviders.get('atrio.sidebar')?.resolveWebviewView(v);
    side = (v.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { data: typeof side }).data;
    await require('vscode').commands.executeCommand('atrio.openMap');
    const panel = host.panels[host.panels.length - 1] as FakePanel;
    main = (panel.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { data: unknown }).data;
    assert.ok(side && main);
  });

  suiteTeardown(() => {
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
    cleanup(workspace, machine);
  });

  const row = (p: Page, label: string) => [...p.dom.window.document.querySelectorAll('.role')].find((r) => r.querySelector('.row .link')?.textContent === label) as HTMLElement;

  test('sidebar: a v2.7 seat shows tokens and named lines, never 55, 60 or 65 %; the earlier seat is as before', () => {
    const p = page('sidebar.js');
    p.send({ type: 'data', data: side });
    assert.deepStrictEqual(p.errors, []);
    const cto = row(p, 'CTO');
    const tl = row(p, 'Team Lead');
    for (const r of [cto, tl]) {
      assert.doesNotMatch(printed(r), PERCENT, printed(r));
      assert.doesNotMatch(r.querySelector('.pct')?.textContent ?? '', /%/);
    }
    assert.strictEqual(cto.querySelector('.pct')?.textContent, '160k / 559k');
    assert.strictEqual(tl.querySelector('.pct')?.textContent, '520k / 559k');
    assert.deepStrictEqual([...tl.querySelectorAll('.gauge .mark')].map((m) => m.getAttribute('title')), [
      'the short-step line: 508,550 tokens',
      'the hand-over line: 558,550 tokens',
      'the compaction point: 594,550 tokens',
      'the auto-compact setting: 628,550 tokens',
    ]);
    assert.ok(![...tl.querySelectorAll('.gauge .mark')].some((m) => m.classList.contains('heavy')), 'atrio.heavyWorkAt is not drawn on a v2.7 seat');
    assert.strictEqual(tl.querySelector('.past')?.textContent, 'Past the short-step line: start no long step');
    assert.strictEqual(cto.querySelector('.past'), null);
    assert.match(tl.querySelector('.pct')?.getAttribute('title') ?? '', /^520,000 tokens in use of a 967,000-token window/);
    assert.strictEqual(tl.querySelector('.word')?.textContent, 'draining 2');
    assert.match(printed(tl), /draining 2 sub-agents/);
    assert.match(printed(tl), /compact-roleopt: step 2 of 3/);
    const meter = tl.querySelector('.gauge') as HTMLElement;
    assert.deepStrictEqual(['aria-valuemin', 'aria-valuemax', 'aria-valuenow'].map((a) => meter.getAttribute(a)), ['0', '967000', '520000'], 'a meter in tokens');
    assert.ok(!/booting/.test(cto.querySelector('.row .dot')?.getAttribute('title') ?? ''), 'a boot with no end on record, read since in a quiet window, is not booting');
    assert.match(cto.getAttribute('title') ?? '', /\nGauge: booted at (\d+ [A-Z][a-z]{2} )?\d\d:\d\d \(\d+ (min|h|d) ago\); the gauge has no record of the boot ending/);

    // The Architect runs the earlier gauge: its percent, and the panel's own 50% line from atrio.heavyWorkAt.
    const arch = row(p, 'Architect');
    assert.strictEqual(arch.querySelector('.pct')?.textContent, '18% / 60%');
    assert.deepStrictEqual([...arch.querySelectorAll('.gauge .mark')].map((m) => m.className), ['mark heavy', 'mark soon', 'mark line']);
    assert.match(arch.querySelector('.gauge .mark.line')?.getAttribute('title') ?? '', /^60%: hand over now/);
    assert.strictEqual(arch.querySelector('.gauge')?.getAttribute('aria-valuemax'), '100');
    assert.strictEqual(arch.querySelector('.gauge')?.getAttribute('aria-valuenow'), '18');
  });

  test('the role\'s tab: which gauge, the named lines, and the cycle\'s last moves, each with its time', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: main, tab: 'role:cto' });
    assert.deepStrictEqual(p.errors, []);
    const doc = p.dom.window.document;
    const pageEl = doc.querySelector('.page') ?? doc.body;
    assert.doesNotMatch(printed(pageEl), PERCENT, printed(pageEl));
    assert.match(doc.querySelector('.gauge-form')?.textContent ?? '', /^v2\.7 gauge/);
    assert.match(doc.querySelector('.gauge-note')?.textContent ?? '', /^Gauge: booted at (\d+ [A-Z][a-z]{2} )?\d\d:\d\d \(\d+ (min|h|d) ago\); the gauge has no record of the boot ending\.$/);
    assert.match(doc.querySelector('.lines')?.textContent ?? '', /^The hand-over line at 558,550 tokens; the short-step line at 508,550 tokens/);
    const moves = doc.querySelector('.cycle-moves .moves')?.textContent ?? '';
    const t = clockOf;
    assert.strictEqual(
      moves,
      `booting ${t('2026-12-18T22:40:05Z')} \u2192 working ${t('2026-12-18T22:41:10Z')} \u2192 past the short-step line ${t('2026-12-18T22:50:00Z')} \u2192 ` +
        `at the hand-over line ${t('2026-12-18T22:55:30Z')} \u2192 handed off ${t('2026-12-18T22:57:12Z')} \u2192 compacting ${t('2026-12-18T22:58:40Z')} \u2192 ` +
        `booting ${t('2026-12-18T23:02:03Z')} \u2192 working ${t('2026-12-18T23:10:20Z')}`,
    );
    assert.match(doc.querySelector('.cycle-moves .note')?.textContent ?? '', /gauge event log 11111111 \(on this machine, outside the project\)/);
    assert.ok([...doc.querySelectorAll('[role="tab"]')].some((b) => /^CTO 160k tokens/.test(b.textContent ?? '')), 'the tab reads tokens');

    // The earlier form's tab is as before: its percent lines, no cycle.
    const q = page('main.js');
    q.send({ type: 'data', data: main, tab: 'role:architect' });
    assert.deepStrictEqual(q.errors, []);
    assert.match(q.text(), /60% \(notice at 55%\)/);
    assert.match(q.dom.window.document.querySelector('.gauge-form')?.textContent ?? '', /^earlier gauge/);
    assert.strictEqual(q.dom.window.document.querySelector('.cycle-moves'), null);
  });

  test('the Team Lead\'s tab: draining its sub-agents, past the short-step line', () => {
    const p = page('main.js');
    p.send({ type: 'data', data: main, tab: 'role:tl' });
    assert.deepStrictEqual(p.errors, []);
    const pageEl = p.dom.window.document.querySelector('.page') ?? p.dom.window.document.body;
    assert.doesNotMatch(printed(pageEl), PERCENT);
    assert.match(p.text(), /draining 2 sub-agents/);
    assert.match(p.text(), /Past the short-step line: start no long step/);
    assert.match(p.text(), /No event log for this session yet\./);
  });

  test('the status bar: tokens for a v2.7 seat, its line by name, the earlier seat\'s percent as before', () => {
    const snap = api.snapshot() as Parameters<typeof statusText>[0];
    const bar = statusText(snap, 50);
    assert.match(bar, /CTO 160k {2}\| {2}Architect 18%.*TL 520k \$\(clock\)/);
    assert.doesNotMatch(bar, PERCENT);
    const tip = statusTooltip(snap, 50).value;
    const lines = tip.split('\n');
    const tl = lines.find((l) => l.startsWith('- Team Lead')) ?? '';
    assert.strictEqual(tl, '- Team Lead: draining 2 sub-agents, 520k of 967k tokens in use (the hand-over line at 558,550 tokens). Past the short-step line: start no long step');
    assert.doesNotMatch(lines.find((l) => l.startsWith('- CTO')) ?? '', /%/);
    assert.match(lines.find((l) => l.startsWith('- Architect')) ?? '', /18% \(hand-over at 60%\)/);
  });

  test('preview pages for the v2.7 seats, when asked for', function () {
    const dir = process.env.ATRIO_VSCODE_PREVIEW_DIR;
    if (!dir) {
      this.skip();
    }
    fs.mkdirSync(dir as string, { recursive: true });
    const css = media('panel.css');
    const write = (name: string, script: string, data: unknown, tab?: string) => {
      const html = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${name}</title><style>${css}</style></head><body><div id="app"></div><script>
const acquireVsCodeApi = () => ({ postMessage() {}, getState() { return undefined; }, setState() {} });
${media('common.js')}
${media(script)}
window.postMessage({ type: 'data', data: ${JSON.stringify(data).replace(/</g, '\\u003c')}${tab ? `, tab: ${JSON.stringify(tab)}` : ''} }, '*');
</script></body></html>`;
      fs.writeFileSync(path.join(dir as string, `${name}.html`), html);
    };
    write('v27-sidebar', 'sidebar.js', side);
    for (const tab of ['role:cto', 'role:tl', 'role:architect']) {
      write(`v27-main-${tab.replace(':', '-')}`, 'main.js', main, tab);
    }
  });
});
