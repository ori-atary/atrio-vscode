// The extension's entry: find the ATRIO project in the window, build the model, the views and the commands.
// It returns a small API for the integration tests; nothing else uses it.

import * as path from 'path';
import * as vscode from 'vscode';
import { Deliverer, DeliveryUi } from './actions/deliver';
import { ResetSteps, StepKind } from './actions/resetSteps';
import { Controller } from './controller';
import { isProject } from './data/project';
import { Snapshot } from './data/types';
import { PanelModel } from './model';
import { readSettings } from './settings';
import { MainPanel } from './views/mainPanel';
import { SidebarProvider } from './views/sidebarProvider';
import { StatusBar } from './views/statusBar';
import { ViewData } from './views/viewModel';

const ROOT_KEY = 'atrio.chosenRoot';

export interface PanelApi {
  root: string | undefined;
  refresh(): Promise<Snapshot | undefined>;
  snapshot(): Snapshot | undefined;
  sidebarData(): ViewData | undefined;
  mainData(): ViewData | undefined;
  mainTab(): string | undefined;
  statusText(): string | undefined;
  setDeliveryUi(ui: DeliveryUi): void;
  steps(): ResetSteps | undefined;
}

/**
 * A folder path in the form git and a terminal use. On Windows VS Code gives the drive letter in lower case
 * (c:\...), while git, Claude Code and the gauge write it in upper case, so the two would not compare equal.
 */
export function canonicalPath(p: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? p.replace(/^[a-z]:/, (d) => d.toUpperCase()) : p;
}

/** Every folder in the window that holds an ATRIO project, the setting's choice first. */
export async function findRoots(): Promise<string[]> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const out: string[] = [];
  const set = readSettings().projectFolder;
  if (set) {
    const abs = path.isAbsolute(set) ? set : folders[0] ? path.join(folders[0].uri.fsPath, set) : undefined;
    if (abs && (await isProject(abs))) {
      out.push(canonicalPath(abs));
    }
  }
  for (const f of folders) {
    const p = canonicalPath(f.uri.fsPath);
    if (f.uri.scheme === 'file' && !out.includes(p) && (await isProject(p))) {
      out.push(p);
    }
  }
  return out;
}

export async function activate(context: vscode.ExtensionContext): Promise<PanelApi> {
  const log = vscode.window.createOutputChannel('ATRIO');
  context.subscriptions.push(log);
  const roots = await findRoots();
  const remembered = context.workspaceState.get<string>(ROOT_KEY);
  const root = roots.includes(remembered ?? '') ? remembered : roots[0];

  const api: PanelApi = {
    root,
    refresh: async () => undefined,
    snapshot: () => undefined,
    sidebarData: () => undefined,
    mainData: () => undefined,
    mainTab: () => undefined,
    statusText: () => undefined,
    setDeliveryUi: () => undefined,
    steps: () => undefined,
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('atrio.showLog', () => log.show()),
    vscode.commands.registerCommand('atrio.selectProject', async () => {
      const all = await findRoots();
      if (!all.length) {
        void vscode.window.showInformationMessage('No folder in this window holds an ATRIO project (.claude/roleopt.json, .claude/atrio.json or board/BACKLOG.md).');
        return;
      }
      const got = await vscode.window.showQuickPick(
        all.map((r) => ({ label: path.basename(r), description: r === root ? 'shown now' : '', detail: r, root: r })),
        { title: 'Which ATRIO project should the panel show?' },
      );
      if (got && got.root !== root) {
        await context.workspaceState.update(ROOT_KEY, got.root);
        const reload = 'Reload the window';
        if ((await vscode.window.showInformationMessage(`The panel shows ${got.label} after a reload.`, reload)) === reload) {
          void vscode.commands.executeCommand('workbench.action.reloadWindow');
        }
      }
    }),
  );

  if (!root) {
    log.appendLine('[panel] no ATRIO project in this window; the panel stays idle.');
    void vscode.commands.executeCommand('setContext', 'atrio.active', false);
    const idle = () => void vscode.window.showInformationMessage('No folder in this window holds an ATRIO project, so the ATRIO panel has nothing to show.');
    for (const c of ['openMap', 'openTimeline', 'openRole', 'openCeoPage', 'refresh', 'prepareReset', 'saveBeforeReset', 'safeReset', 'messageRole', 'chooseWindow', 'forgetWindows']) {
      context.subscriptions.push(vscode.commands.registerCommand(`atrio.${c}`, idle));
    }
    return api;
  }

  log.appendLine(`[panel] showing ${root}${roots.length > 1 ? ` (one of ${roots.length} projects; "Select project" switches)` : ''}`);
  void vscode.commands.executeCommand('setContext', 'atrio.active', true);
  const model = new PanelModel({ root, log, projects: roots.length });
  void vscode.commands.executeCommand('setContext', 'atrio.manyProjects', roots.length > 1);
  const deliverer = new Deliverer(context.workspaceState, log);
  const steps = new ResetSteps(model, deliverer, log);
  const controller = new Controller(model, steps, deliverer, log);
  const sidebar = new SidebarProvider(context.extensionUri, model, steps, controller);
  const main = new MainPanel(context.extensionUri, model, steps, controller);
  const status = new StatusBar(model);
  context.subscriptions.push(model, steps, controller, sidebar, main, status);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SidebarProvider.id, sidebar),
    vscode.window.registerWebviewPanelSerializer(MainPanel.viewType, {
      deserializeWebviewPanel: async (panel, state) => main.restore(panel, state),
    }),
  );

  const pickSeat = async (title: string, seat?: unknown): Promise<string | undefined> => {
    if (typeof seat === 'string' && seat) {
      return seat;
    }
    const snap = model.snapshot ?? (await model.refresh('command'));
    const got = await vscode.window.showQuickPick(
      snap.roles.map((r) => ({ label: r.label, description: r.sessionId ? `session ${r.sessionId.slice(0, 8)}` : 'no seat file', seat: r.seat })),
      { title },
    );
    return got?.seat;
  };
  const step = (kind: StepKind, title: string) => async (seat?: unknown) => {
    const s = await pickSeat(title, seat);
    if (s) {
      await steps.run(kind, s);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('atrio.openMap', () => main.show('map')),
    vscode.commands.registerCommand('atrio.openTimeline', () => main.show('timeline')),
    vscode.commands.registerCommand('atrio.openRole', async (seat?: unknown) => {
      const s = await pickSeat('Open which role?', seat);
      if (s) {
        main.show(`role:${s}`);
      }
    }),
    vscode.commands.registerCommand('atrio.openCeoPage', async () => {
      const page = (model.snapshot ?? (await model.refresh('command'))).ceoPage;
      if (page?.url && /^https:\/\/claude\.ai\/[A-Za-z0-9/_-]+$/.test(page.url)) {
        await vscode.env.openExternal(vscode.Uri.parse(page.url));
      } else if (page?.file) {
        await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.joinPath(vscode.Uri.file(root), ...page.file.split('/')));
      } else {
        main.show('ceo');
      }
    }),
    vscode.commands.registerCommand('atrio.refresh', () => model.refresh('command')),
    vscode.commands.registerCommand('atrio.prepareReset', step('prepare', 'Prepare which window to reset?')),
    vscode.commands.registerCommand('atrio.saveBeforeReset', step('save', 'Save which window before its reset?')),
    vscode.commands.registerCommand('atrio.safeReset', step('safeReset', 'Compact which window (experimental)?')),
    vscode.commands.registerCommand('atrio.messageRole', async (seat?: unknown) => {
      const s = await pickSeat('Message which window?', seat);
      if (s) {
        await controller.message(s);
      }
    }),
    vscode.commands.registerCommand('atrio.chooseWindow', async (seat?: unknown) => {
      const s = await pickSeat('Choose the terminal for which window?', seat);
      if (s) {
        await deliverer.bind(s, model.snapshot?.roles.find((r) => r.seat === s)?.label ?? s);
      }
    }),
    vscode.commands.registerCommand('atrio.forgetWindows', async () => {
      await deliverer.forget();
      void vscode.window.showInformationMessage('The panel forgot which terminal runs which window.');
    }),
  );

  await model.refresh('start');

  api.refresh = () => model.refresh('test');
  api.snapshot = () => model.snapshot;
  api.sidebarData = () => sidebar.lastPosted;
  api.mainData = () => main.lastPosted;
  api.mainTab = () => (main.isOpen ? main.currentTab : undefined);
  api.statusText = () => status.item.text;
  api.setDeliveryUi = (ui) => {
    deliverer.ui = ui;
  };
  api.steps = () => steps;
  return api;
}

export function deactivate(): void {
  // Everything is in context.subscriptions.
}
