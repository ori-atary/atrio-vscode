// Runs inside VS Code for runShots: opens each view in turn and photographs the screen with ImageMagick's `import`.

import { execFileSync } from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';
import type { PanelApi } from '../../../src/extension';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(get: () => T | undefined, ms = 20_000): Promise<T | undefined> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = get();
    if (v) {
      return v;
    }
    await sleep(150);
  }
  return undefined;
}

export async function run(): Promise<void> {
  const out = process.env.ATRIO_SHOTS_OUT as string;
  const theme = process.env.ATRIO_SHOTS_THEME as string;
  const only = process.env.SHOTS_ONLY ? new Set(process.env.SHOTS_ONLY.split(',')) : undefined;
  const snap = async (name: string) => {
    await vscode.commands.executeCommand('notifications.clearAll');
    await sleep(300);
    if (!only || only.has(name)) {
      execFileSync('import', ['-window', 'root', path.join(out, `${name}-${theme}.png`)]);
    }
  };
  const ext = vscode.extensions.all.find((e) => e.packageJSON?.name === 'atrio-vscode');
  const api = (await ext?.activate()) as PanelApi | undefined;
  await vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar').then(undefined, () => undefined);
  await vscode.commands.executeCommand('workbench.action.closePanel');
  await vscode.commands.executeCommand('notifications.clearAll');
  await vscode.commands.executeCommand('workbench.view.extension.atrio');
  await until(() => api?.sidebarData());
  await sleep(2500);
  await snap('sidebar');

  const tabs: [string, string][] = [
    ['map', 'atrio.openMap'],
    ['timeline', 'atrio.openTimeline'],
  ];
  for (const [name, cmd] of tabs) {
    await vscode.commands.executeCommand(cmd);
    await until(() => api?.mainData());
    await sleep(2500);
    await snap(name);
  }
  for (const seat of (api?.snapshot()?.roles ?? []).map((r) => r.seat)) {
    await vscode.commands.executeCommand('atrio.openRole', seat);
    await sleep(2000);
    await snap(`role-${seat}`);
  }
  for (const [name, cmd] of [['board', 'atrio.openBoard'], ['ceo', 'atrio.openDecisions'], ['help', 'atrio.help']] as const) {
    await vscode.commands.executeCommand(cmd);
    await sleep(2000);
    await snap(name);
  }
  // A sidebar click on the first backlog item: the Board opens on its card.
  const first = api?.sidebarData()?.backlog[0]?.key;
  if (first) {
    api?.openTab('board', first);
    await sleep(2500);
    await snap('board-focus');
  }
  // SHOTS_CLICK: x,y of a point in the sidebar to click (a decision, to open it), then one more photograph.
  if (process.env.SHOTS_CLICK) {
    await vscode.commands.executeCommand('workbench.view.extension.atrio');
    await sleep(1500);
    const [x, y] = process.env.SHOTS_CLICK.split(',');
    execFileSync('xdotool', ['mousemove', x, y, 'click', '1']);
    await sleep(1500);
    await snap('sidebar-expanded');
  }
  await vscode.commands.executeCommand('workbench.action.closeSidebar');
  await vscode.commands.executeCommand('atrio.openMap');
  await sleep(2000);
  await snap('map-wide');
}
