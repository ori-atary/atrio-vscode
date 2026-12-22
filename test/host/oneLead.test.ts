// With one Team Lead and no sub-projects every screen is as it was before several could be shown. The recorded screens
// (test/fixtures/one-lead-screens.txt) are written by this same test run on the sources from before that change, with
// ATRIO_UPDATE_GOLDEN=1. The Help tab is left out: it says more now, whatever the project holds.

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { JSDOM } from 'jsdom';
import { host } from './fakeVscode';
import { FIXTURES, NOW, cleanup, makeMachine, makeProject } from '../helpers';
import { machinePaths } from '../../src/data/gauge';
import { buildSnapshot } from '../../src/data/snapshot';
import { readSettings } from '../../src/settings';
import { statusText, statusTooltip } from '../../src/views/statusBar';
import { toView } from '../../src/views/viewModel';

const EXT = path.resolve(__dirname, '..', '..', '..');
const GOLDEN = path.join(FIXTURES, 'one-lead-screens.txt');
const media = (f: string) => fs.readFileSync(path.join(EXT, 'media', f), 'utf8').replace(/\r\n/g, '\n');

/** The pages' own memory, with the folded lists open: the sidebar's sub-agents and a tab's "Ended today". */
const OPENED = { open: { 'role:cto': true, 'role:architect': true, 'role:tl': true, 'ended:cto': true, 'ended:architect': true, 'ended:tl': true } };

function screen(script: 'sidebar.js' | 'main.js', data: unknown, tab?: string): string {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div></body></html>', { runScripts: 'outside-only' });
  const w = dom.window as unknown as Record<string, unknown> & { eval(s: string): unknown };
  w.acquireVsCodeApi = () => ({ postMessage: () => undefined, getState: () => JSON.parse(JSON.stringify(OPENED)), setState: () => undefined });
  w.eval(media('common.js') + '\n;\n' + media(script));
  dom.window.dispatchEvent(new dom.window.MessageEvent('message', { data: JSON.parse(JSON.stringify({ type: 'data', data, tab })) }));
  return dom.window.document.getElementById('app')?.innerHTML ?? '';
}

suite('one Team Lead: every screen is as it was', function () {
  this.timeout(90_000);

  test('the sidebar, each tab, the status bar and its tooltip', async () => {
    const workspace = makeProject();
    const machine = makeMachine();
    const realNow = Date.now;
    try {
      host.reset();
      host.config = { 'atrio.claudeConfigDir': machine, 'atrio.activityHours': 48 };
      const settings = readSettings();
      const s = await buildSnapshot({ root: workspace, machine: machinePaths({ claudeConfigDir: machine, gaugeStateDir: '' }), trusted: true, readTranscripts: true, activityHours: 48, backlogTop: 4, now: NOW });
      Date.now = () => NOW;
      const view = toView(s, [], settings);
      const shown = [
        ['sidebar', screen('sidebar.js', view)],
        ...['map', 'timeline', 'board', 'ceo', 'role:cto', 'role:architect', 'role:tl'].map((t) => [t, screen('main.js', view, t)]),
        ['status', statusText(s)],
        ['tooltip', statusTooltip(s).value],
      ];
      for (const open of ['<ul class="subs">', '<ul class="plain small ended">']) {
        assert.ok(shown.some(([, html]) => html.includes(open)), `a folded list is open: ${open}`);
      }
      // The temporary folder's name and the commits' hashes differ from run to run.
      const got = shown
        .map(([name, html]) => `== ${name}\n${html.replace(/></g, '>\n<')}\n`)
        .join('')
        .split(path.basename(workspace))
        .join('PROJECT')
        .replace(/\b[0-9a-f]{7,40}\b/g, 'HASH')
        .replace(/\r\n/g, '\n');
      if (process.env.ATRIO_UPDATE_GOLDEN === '1') {
        fs.writeFileSync(GOLDEN, got);
        return;
      }
      assert.ok(fs.existsSync(GOLDEN), 'the recorded screens are missing: see this file\'s first lines');
      assert.strictEqual(got, fs.readFileSync(GOLDEN, 'utf8').replace(/\r\n/g, '\n'));
    } finally {
      Date.now = realNow;
      cleanup(workspace, machine);
    }
  });
});
