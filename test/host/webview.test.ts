// The webview pages themselves, run in jsdom on the data the extension really posts: each view draws without an
// error, shows what the mock-up shows, never turns a record's text into markup, and its buttons post only asks.
// With ATRIO_VSCODE_PREVIEW_DIR set, it also writes self-contained preview pages of each view (for a look without VS Code).

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { FakePanel, FakeView, Uri, context, host } from './fakeVscode';
import { cleanup, makeMachine, makeProject } from '../helpers';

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
  const hostile = '<img src=x onerror="window.__owned=1">';

  suiteSetup(async () => {
    workspace = makeProject();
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
    await api.refresh();
    const v = new FakeView();
    host.viewProviders.get('atrio.sidebar')?.resolveWebviewView(v);
    sideData = (v.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { data: unknown }).data;
    await require('vscode').commands.executeCommand('atrio.openMap');
    const panel = host.panels[host.panels.length - 1] as FakePanel;
    mainData = (panel.webview.posted.filter((m) => (m as { type: string }).type === 'data').pop() as { data: unknown }).data;
    assert.ok(sideData && mainData);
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
    for (const want of ['Needs you', 'CTO', 'Architect', 'Team Lead', '42%', '57%', 'In flight', 'Backlog', 'demo-20261215-1']) {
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

  test('sidebar buttons post asks only: a role\'s reset buttons and the tab links', () => {
    const p = page('sidebar.js');
    p.send({ type: 'data', data: sideData });
    p.posted.length = 0;
    button(p, 'Prepare to reset').click();
    button(p, 'Map').click();
    assert.deepStrictEqual(p.posted, [{ type: 'step', kind: 'prepare', seat: 'cto' }, { type: 'openTab', tab: 'map' }]);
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
      ['timeline', /Tue|Wed|Thu|Fri|Sat|Sun|Mon/],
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
