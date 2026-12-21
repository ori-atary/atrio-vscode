// Runs inside VS Code for runLive: plays the pseudo organisation's beats one by one and records, for each, how long
// the panel took to show it and what it showed. Then it climbs the Team Lead's gauge, types a hand-over into a
// stand-in role window in a real integrated terminal, presses Enter there as the CEO would, and watches the panel
// mark the step recorded. Everything is written to LIVE_OUT: live.log, one JSON per beat, and screenshots.

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import type { PanelApi } from '../../../src/extension';
import type { Choice, DeliveryUi } from '../../../src/actions/deliver';
import type { ViewData } from '../../../src/views/viewModel';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function run(): Promise<void> {
  const out = process.env.LIVE_OUT as string;
  const project = process.env.LIVE_PROJECT as string;
  const config = process.env.LIVE_CONFIG as string;
  const atrio = process.env.LIVE_ATRIO as string;
  const driver = path.resolve(__dirname, '..', '..', '..', '..', 'demo', 'pseudo_org.py');
  const args = ['--project', project, '--config', config, '--atrio', atrio];
  const logFile = path.join(out, 'live.log');
  const log = (s: string) => fs.appendFileSync(logFile, `${new Date().toISOString().slice(11, 19)} ${s}\n`);
  const py = (...a: string[]) => execFileSync('python3', [driver, ...a, ...args], { encoding: 'utf8' });
  const head = () => execFileSync('git', ['-C', project, 'rev-parse', '--short=7', 'HEAD'], { encoding: 'utf8' }).trim();
  const snap = async (name: string) => {
    await vscode.commands.executeCommand('notifications.clearAll');
    await sleep(400);
    execFileSync('import', ['-window', 'root', path.join(out, `${name}.png`)]);
  };

  const ext = vscode.extensions.all.find((e) => e.packageJSON?.name === 'atrio-vscode');
  const api = (await ext?.activate()) as PanelApi;
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar').then(undefined, () => undefined);
  await vscode.commands.executeCommand('workbench.view.extension.atrio');
  await vscode.commands.executeCommand('atrio.openMap');

  /** Waits, without asking the panel to refresh, until both views show what `ok` looks for; returns the delay. */
  const seen = async (what: string, ok: (d: ViewData) => boolean, ms = 30_000): Promise<number | undefined> => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const side = api.sidebarData();
      const main = api.mainData();
      if (side && main && ok(side) && ok(main)) {
        const dt = Date.now() - t0;
        log(`  seen: ${what} after ${dt} ms`);
        return dt;
      }
      await sleep(50);
    }
    log(`  NOT SEEN in ${ms / 1000} s: ${what}`);
    return undefined;
  };
  const dump = (name: string) => fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(api.sidebarData(), null, 1));
  const describe = (d: ViewData) => {
    const tl = d.roles.find((r) => r.seat === 'tl');
    const ev = d.activity[d.activity.length - 1];
    return [
      `needs ${d.needs.length}${d.needs.length ? ` (${d.needs.map((n) => `${n.id}: ${n.question}`).join(' | ')})` : ''}`,
      `in flight ${d.inFlight.map((b) => `${b.id} [${b.state}]${b.lanes.length ? ` lanes ${b.lanes.map((l) => `${l.name}=${l.state}`).join(', ')}` : ''}`).join('; ') || 'none'}`,
      `newest move ${ev ? `${ev.kind} ${ev.from}->${ev.to} "${ev.what}"${ev.verdict ? ` ${ev.verdict}` : ''}` : 'none'}`,
      `TL ${tl?.pct ?? '-'}% ${tl?.activity}, sub-agents ${tl?.subAgents.map((a) => `${a.kind}:${a.title}`).join(', ') || 'none'}`,
      `backlog ${d.backlog.map((b) => b.num).join(',')} (${d.backlogTotal})`,
    ].join('\n    ');
  };

  await seen('the first snapshot', (d) => d.roles.length === 3);
  log(`start:\n    ${describe(api.sidebarData() as ViewData)}`);
  dump('00-start');

  const beats = py('beats').trim().split(/\s+/);
  const shots = new Set(['brief', 'workers', 'review', 'report']);
  let n = 1;
  for (const beat of beats) {
    log(`beat ${beat}`);
    py('beat', beat);
    const sha = head();
    await seen(`commit ${sha} in the activity`, (d) => d.activity.some((e) => e.commit.startsWith(sha)));
    if (beat === 'workers') {
      await seen('two workers running under the Team Lead', (d) => (d.roles.find((r) => r.seat === 'tl')?.subAgents.length ?? 0) >= 2);
    }
    if (beat === 'built') {
      await seen('the workers finished', (d) => (d.roles.find((r) => r.seat === 'tl')?.subAgents ?? []).every((a) => a.kind !== 'worker'));
    }
    if (beat === 'review') {
      await seen('the reviewer finished', (d) => (d.roles.find((r) => r.seat === 'tl')?.subAgents ?? []).length === 0);
    }
    await sleep(600);
    log(`    ${describe(api.sidebarData() as ViewData)}`);
    dump(`${String(n).padStart(2, '0')}-${beat}`);
    if (shots.has(beat)) {
      await snap(`${String(n).padStart(2, '0')}-${beat}-map`);
    }
    n++;
  }
  await vscode.commands.executeCommand('atrio.openTimeline');
  await sleep(1500);
  await snap('20-timeline');

  // The Team Lead's window fills up: a reply at 56%, then at 61%.
  for (const pct of [56, 61]) {
    log(`gauge tl:${pct}: ${py('gauge', `tl:${pct}`).trim() || '(the gauge printed nothing)'}`);
    await seen(`TL at ${pct}%`, (d) => d.roles.find((r) => r.seat === 'tl')?.pct === pct);
    log(`    status bar: ${api.statusText()}`);
  }
  await vscode.commands.executeCommand('atrio.openRole', 'tl');
  await sleep(1500);
  await snap('21-tl-at-61');

  // A stand-in TL window in a real integrated terminal; Save before reset types into it.
  const term = vscode.window.createTerminal({ name: 'tl window', shellPath: 'python3', shellArgs: [driver, 'window', 'tl', ...args], cwd: project });
  term.show();
  await sleep(2500);
  const keys = path.join(config, 'window-tl.log');
  const typed = () => (fs.existsSync(keys) ? fs.readFileSync(keys, 'utf8').trim().split('\n').map((l) => JSON.parse(l).got as string).join('') : '');
  const picker = (want: RegExp, extra: Partial<DeliveryUi> = {}): DeliveryUi => ({
    async pick(_t: string, _p: string, choices: Choice[]) {
      log(`  offered: ${choices.map((c) => c.label).join(' | ')}`);
      return choices.find((c) => want.test(c.label));
    },
    async confirm(message: string, detail: string) {
      log(`  asked: ${message} / ${detail.replace(/\n/g, ' ')}`);
      return true;
    },
    async pickTerminal() {
      return term;
    },
    info: (m: string) => log(`  info: ${m}`),
    async warn(m: string, d: string) {
      log(`  warned: ${m} ${d.replace(/\n/g, ' ')}`);
      return true;
    },
    async yesNo(m: string, d: string) {
      log(`  asked: ${m} ${d.replace(/\n/g, ' ')}`);
      return true;
    },
    async choose(m: string, d: string) {
      log(`  notice: ${m} ${d.replace(/\n/g, ' ')}`);
      return 'Go on anyway';
    },
    async refuse(m: string) {
      log(`  refused: ${m}`);
      return false;
    },
    ...extra,
  });

  log('Save before reset for the TL');
  api.setDeliveryUi(picker(/^Choose the terminal/));
  await vscode.commands.executeCommand('atrio.saveBeforeReset', 'tl');
  await sleep(1500);
  log(`  the window got: ${JSON.stringify(typed())}`);
  log(`  step: ${JSON.stringify(api.steps()?.history[0])}`);
  await snap('22-save-typed');
  term.sendText('', true); // the CEO presses Enter in the window
  const savedAt = Date.now();
  const rec = await (async () => {
    while (Date.now() - savedAt < 30_000) {
      const r = api.steps()?.history.find((h) => h.kind === 'save' && h.outcome === 'recorded');
      if (r) {
        return r;
      }
      await sleep(50);
    }
    return undefined;
  })();
  log(`  after Enter: ${rec ? `recorded in ${Date.now() - savedAt} ms: ${rec.note}` : `not recorded in 30 s: ${JSON.stringify(api.steps()?.history[0])}`}`);
  await seen('the TL card shows the hand-over', (d) => d.roles.find((r) => r.seat === 'tl')?.handedOff === true);
  await snap('23-save-recorded');

  log('Compact for the TL (step 3; its state file must be committed and pushed)');
  await sleep(500);
  api.setDeliveryUi(picker(/^Type it into terminal 'tl window'/));
  const before = typed().length;
  await vscode.commands.executeCommand('atrio.safeReset', 'tl');
  await sleep(1500);
  log(`  the window got: ${JSON.stringify(typed().slice(before))}`);
  term.sendText('', true);
  const resetAt = Date.now();
  let reset;
  while (Date.now() - resetAt < 30_000 && !(reset = api.steps()?.history.find((h) => h.kind === 'compact' && h.outcome === 'recorded'))) {
    await sleep(50);
  }
  log(`  after Enter: ${reset ? `recorded in ${Date.now() - resetAt} ms: ${reset.note}` : `not recorded in 30 s: ${JSON.stringify(api.steps()?.history[0])}`}`);
  await seen('TL back at 9% after the compaction', (d) => d.roles.find((r) => r.seat === 'tl')?.pct === 9);
  log(`    ${describe(api.sidebarData() as ViewData)}`);
  dump('30-after-reset');
  await snap('24-after-safe-reset');
  term.dispose();
  log('done');
}
