// The CEO's own example, the extension and its view together: fifteen open asks from files; he commits seven, submits,
// and the CTO records them. What he picks in the page is what reaches the extension, and what it sends back is drawn.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { Uri, context, host } from './fakeVscode';
import { cleanup, tmp } from '../helpers';
import { EXAMPLE, exampleFile, writeExample } from '../exampleAsks';
import type { PanelApi } from '../../src/extension';

const EXT = path.resolve(__dirname, '..', '..', '..');
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ext = require('../../src/extension') as typeof import('../../src/extension');
const media = (f: string) => fs.readFileSync(path.join(EXT, 'media', f), 'utf8');

const until = async (cond: () => boolean): Promise<void> => {
  const end = Date.now() + 30_000;
  while (!cond() && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.ok(cond(), 'it did not come about');
};

suite('the CEO\'s example: fifteen asks, seven committed', function () {
  this.timeout(90_000);
  let root: string;
  let api: PanelApi;
  let ctx: ReturnType<typeof context>;

  suiteSetup(async () => {
    root = tmp('example');
    writeExample(root);
    host.reset();
    host.workspaceFolders = [{ uri: Uri.file(root), name: 'example', index: 0 }];
    host.config = { 'atrio.claudeConfigDir': path.join(root, 'none') };
    host.panels = [];
    host.statusItems = [];
    host.trusted = false;
    host.clipboard = '';
    ctx = context(EXT);
    api = await ext.activate(ctx as never);
    api.openTab('ceo');
  });

  suiteTeardown(() => {
    for (const d of ctx.subscriptions) {
      d.dispose();
    }
    host.trusted = true;
    cleanup(root);
  });

  test('7 of 15 committed; submitted, they are neither open nor done; recorded, 8 are open and 7 are closed', async () => {
    const posted: Record<string, unknown>[] = [];
    const errors: string[] = [];
    const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window as unknown as Record<string, unknown> & { eval(s: string): unknown; addEventListener: Window['addEventListener'] };
    let saved: unknown;
    w.acquireVsCodeApi = () => ({ postMessage: (m: unknown) => posted.push(JSON.parse(JSON.stringify(m))), getState: () => saved, setState: (s: unknown) => (saved = JSON.parse(JSON.stringify(s))) });
    w.addEventListener('error', (e: ErrorEvent) => errors.push(String(e.error?.stack ?? e.message)));
    w.eval(media('common.js') + '\n;\n' + media('main.js'));
    const doc = dom.window.document;
    const $ = (sel: string) => doc.querySelector(sel) as HTMLElement;
    const all = (sel: string) => [...doc.querySelectorAll<HTMLElement>(sel)];
    const draw = () => {
      dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: JSON.parse(JSON.stringify({ type: 'data', data: api.mainData(), tab: 'ceo' })) }));
      assert.deepStrictEqual(errors, []);
    };
    /** What the page posted goes to the extension, as the webview would carry it. */
    const carry = (type: string) => {
      const m = posted.find((x) => x.type === type);
      assert.ok(m, `the page posted ${type}`);
      posted.length = 0;
      host.panels[0].webview.send(m);
    };
    const count = () => $('.panel-count').textContent;
    draw();
    assert.strictEqual(count(), '0 of 15 committed');
    assert.strictEqual($('.lead').textContent, '15 asks need your answer, 2 of them hold up work.');
    assert.strictEqual(all('.panel-ask').length, 15);

    for (let n = 1; n <= 7; n++) {
      const card = () => $('[data-ask="CEO-' + n + '"]');
      if (EXAMPLE[n - 1].options.length) {
        (card().querySelector('[role="radio"]') as HTMLElement).click();
      } else {
        const box = card().querySelector('textarea') as HTMLTextAreaElement;
        box.value = 'Welcome. Tell us if anything is unclear.';
        box.dispatchEvent(new dom.window.Event('input'));
      }
      (card().querySelector('.btn.commit') as HTMLElement).click();
      carry('commitAnswer');
      await until(() => api.mainData()?.desk?.ready === n);
      draw();
    }
    assert.strictEqual(count(), '7 of 15 committed');
    assert.strictEqual($('.lead').textContent, '8 asks need your answer. 7 answers are ready to submit.');
    assert.strictEqual(all('.panel-ask.committed').length, 7);
    const message = ($('.panel-message textarea') as HTMLTextAreaElement).value;
    assert.match(message, /^CEO answers \(demo\): 7 of 15 open\nCEO-1 r1: A\n/);
    assert.ok(message.includes('CEO-4 r1: words\n> Welcome. Tell us if anything is unclear.'));

    host.buttonAnswers = ['Copy'];
    posted.length = 0;
    ($('[data-key="desk:submit"]') as HTMLElement).click();
    carry('submitAnswers');
    await until(() => api.mainData()?.desk?.submitted === 7);
    assert.strictEqual(host.clipboard, message, 'what the panel showed is what was copied');
    draw();
    assert.strictEqual(count(), '0 of 8 committed');
    assert.ok($('.lead').textContent?.startsWith('8 asks need your answer.'));
    assert.ok($('.deskpanel').textContent?.includes('7 submitted, not recorded yet'));
    assert.strictEqual(all('.panel-ask.submitted').length, 7);
    assert.strictEqual(($('.panel-message textarea') as HTMLTextAreaElement).value, '');
    assert.deepStrictEqual([api.mainData()?.desk?.open.length, api.mainData()?.desk?.closedTotal], [15, 0], 'neither open nor done');

    for (let i = 0; i < 7; i++) {
      fs.writeFileSync(path.join(root, `board/decisions/asks/CEO-${i + 1}.md`), exampleFile(i, { at: '2026-12-23 15:00', answer: `Recorded answer ${i + 1}.` }));
    }
    await api.refresh();
    await until(() => api.mainData()?.desk?.closedTotal === 7);
    draw();
    assert.strictEqual(api.mainData()?.desk?.open.length, 8);
    assert.strictEqual(count(), '0 of 8 committed');
    assert.strictEqual(all('.panel-ask').length, 8);
    assert.ok(!$('.deskpanel').textContent?.includes('not recorded yet'));
    assert.strictEqual($('details[data-fold="closed"] summary').textContent, 'Closed asks (7)');
    for (let n = 1; n <= 7; n++) {
      assert.ok($('[data-closed="CEO-' + n + '"]').textContent?.includes(`Recorded answer ${n}.`));
    }
  });
});
