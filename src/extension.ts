// The extension's entry: find the ATRIO project in the window, build the model, the views and the commands.
// It returns a small API for the integration tests; nothing else uses it.

import * as path from 'path';
import * as vscode from 'vscode';
import { AnswerDesk } from './actions/answerDesk';
import { Deliverer, DeliveryUi } from './actions/deliver';
import { ResetSteps, StepKind } from './actions/resetSteps';
import { Controller, realDeskUi, registerMessageDocument } from './controller';
import { pickHelp } from './actions/help';
import { LastLook } from './actions/lastLook';
import { isProject, MARKERS, projectsBelow } from './data/project';
import { Snapshot } from './data/types';
import { PanelModel } from './model';
import { readSettings } from './settings';
import { MainPanel } from './views/mainPanel';
import type { AgentPage } from './views/agentPage';
import type { RequestPage } from './views/requestPage';
import { SidebarProvider } from './views/sidebarProvider';
import { StatusBar } from './views/statusBar';
import { ViewData } from './views/viewModel';

const ROOT_KEY = 'atrio.chosenRoot';
/** A project folder the CEO picked with "Choose the project folder", kept for this window (no file is written). */
const PICKED_KEY = 'atrio.pickedFolder';

/** What the sidebar shows: the panel, or why there is nothing to show (the context key `atrio.state`). */
export type PanelState = 'active' | 'noFolder' | 'none' | 'badSetting';

export interface PanelApi {
  root: string | undefined;
  /** What the sidebar shows; the context key `atrio.state`. */
  state: PanelState;
  refresh(): Promise<Snapshot | undefined>;
  snapshot(): Snapshot | undefined;
  sidebarData(): ViewData | undefined;
  mainData(): ViewData | undefined;
  mainTab(): string | undefined;
  /** The last page of a sub-agent the main panel was given. */
  mainAgentPage(): AgentPage | undefined;
  /** The last page of a request the main panel was given. */
  mainRequestPage(): RequestPage | undefined;
  /** The last Board card the main panel was asked to bring into view. */
  mainFocus(): string | undefined;
  /** Opens a main tab as the sidebar does, with a Board card to bring into view (for the screenshots). */
  openTab(tab: string, focus?: string): void;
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

/**
 * Every folder that holds an ATRIO project, in the order the panel prefers them: the setting's choice, a folder
 * picked with "Choose the project folder", each open folder that is a project, then projects one level below an open
 * folder that is not one itself (a window opened on the folder above the repo).
 */
export async function findRoots(picked?: string): Promise<string[]> {
  const folders = vscode.workspace.workspaceFolders ?? [];
  const out: string[] = [];
  const add = (p: string) => {
    const c = canonicalPath(p);
    if (!out.includes(c)) {
      out.push(c);
    }
  };
  const set = readSettings().projectFolder;
  if (set) {
    const abs = path.isAbsolute(set) ? set : folders[0] ? path.join(folders[0].uri.fsPath, set) : undefined;
    if (abs && (await isProject(abs))) {
      add(abs);
    }
  }
  if (picked && path.isAbsolute(picked) && (await isProject(picked))) {
    add(picked);
  }
  const files = folders.filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
  const above: string[] = [];
  for (const f of files) {
    if (await isProject(f)) {
      add(f);
    } else {
      above.push(f);
    }
  }
  for (const f of above) {
    for (const p of await projectsBelow(f)) {
      add(p);
    }
  }
  return out;
}

/** Why no project is shown, for the welcome view. */
export function idleState(): PanelState {
  if (readSettings().projectFolder) {
    return 'badSetting';
  }
  return (vscode.workspace.workspaceFolders ?? []).length ? 'none' : 'noFolder';
}

export async function activate(context: vscode.ExtensionContext): Promise<PanelApi> {
  const log = vscode.window.createOutputChannel('ATRIO');
  context.subscriptions.push(log);
  const welcome: vscode.TreeDataProvider<never> = { getChildren: () => [], getTreeItem: (e) => e };
  context.subscriptions.push(vscode.window.registerTreeDataProvider('atrio.welcome', welcome));
  const roots = await findRoots(context.workspaceState.get<string>(PICKED_KEY));
  const remembered = context.workspaceState.get<string>(ROOT_KEY);
  const root = roots.includes(remembered ?? '') ? remembered : roots[0];

  const api: PanelApi = {
    root,
    state: 'none',
    refresh: async () => undefined,
    snapshot: () => undefined,
    sidebarData: () => undefined,
    mainData: () => undefined,
    mainTab: () => undefined,
    mainAgentPage: () => undefined,
    mainRequestPage: () => undefined,
    mainFocus: () => undefined,
    openTab: () => undefined,
    statusText: () => undefined,
    setDeliveryUi: () => undefined,
    steps: () => undefined,
  };

  const reload = async (message: string) => {
    const now = 'Reload the window';
    if ((await vscode.window.showInformationMessage(message, now)) === now) {
      void vscode.commands.executeCommand('workbench.action.reloadWindow');
    }
  };

  /** Pick a folder; if it is an ATRIO project, show it (open it when no folder is open, else remember it here). */
  const chooseProjectFolder = async (): Promise<void> => {
    const got = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      openLabel: 'Show this project',
      title: 'Choose the ATRIO project folder: the one that holds .claude and board',
    });
    const dir = got?.[0]?.fsPath;
    if (!dir) {
      return;
    }
    if (!(await isProject(dir))) {
      const below = await projectsBelow(dir);
      if (below.length !== 1) {
        void vscode.window.showWarningMessage(
          `${path.basename(dir)} holds no ATRIO project: none of ${MARKERS.join(', ')} is in it${below.length ? `, and ${below.length} folders below it do` : ''}. Choose the folder that holds .claude and board.`,
        );
        return;
      }
      return pickFolder(below[0]);
    }
    return pickFolder(dir);
  };
  const pickFolder = async (dir: string): Promise<void> => {
    log.appendLine(`[panel] project folder chosen: ${dir}`);
    if (!(vscode.workspace.workspaceFolders ?? []).length) {
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(dir));
      return;
    }
    await context.workspaceState.update(PICKED_KEY, canonicalPath(dir));
    await context.workspaceState.update(ROOT_KEY, canonicalPath(dir));
    if (canonicalPath(dir) !== root) {
      await reload(`The panel shows ${path.basename(dir)} after a reload.`);
    }
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('atrio.showLog', () => log.show()),
    vscode.commands.registerCommand('atrio.chooseProjectFolder', () => chooseProjectFolder()),
    vscode.commands.registerCommand('atrio.selectProject', async () => {
      const all = await findRoots(context.workspaceState.get<string>(PICKED_KEY));
      if (!all.length) {
        await chooseProjectFolder();
        return;
      }
      const got = await vscode.window.showQuickPick(
        all.map((r) => ({ label: path.basename(r), description: r === root ? 'shown now' : '', detail: r, root: r })),
        { title: 'Which ATRIO project should the panel show?' },
      );
      if (got && got.root !== root) {
        await context.workspaceState.update(ROOT_KEY, got.root);
        await reload(`The panel shows ${got.label} after a reload.`);
      }
    }),
  );

  if (!root) {
    const state = idleState();
    api.state = state;
    log.appendLine(`[panel] no ATRIO project in this window (${state}); the sidebar says so and offers to open or choose one.`);
    void vscode.commands.executeCommand('setContext', 'atrio.active', false);
    void vscode.commands.executeCommand('setContext', 'atrio.state', state);
    const idle = async () => {
      const choose = 'Choose the project folder';
      if ((await vscode.window.showInformationMessage('No ATRIO project is open in this window, so the panel has nothing to show.', choose)) === choose) {
        await chooseProjectFolder();
      }
    };
    context.subscriptions.push(vscode.commands.registerCommand('atrio.help', () => pickHelp(String(context.extension?.packageJSON?.version ?? 'unknown'), log)));
    for (const c of ['openMap', 'openTimeline', 'openBoard', 'openRole', 'openCeoPage', 'openDecisions', 'refresh', 'prepareReset', 'saveBeforeReset', 'safeReset', 'messageRole', 'chooseWindow', 'forgetWindows']) {
      context.subscriptions.push(vscode.commands.registerCommand(`atrio.${c}`, idle));
    }
    // A folder added to the window later may be the project: offer to show it.
    context.subscriptions.push(
      vscode.workspace.onDidChangeWorkspaceFolders(async () => {
        const now = await findRoots(context.workspaceState.get<string>(PICKED_KEY));
        void vscode.commands.executeCommand('setContext', 'atrio.state', now.length ? 'none' : idleState());
        if (now.length) {
          await reload(`${path.basename(now[0])} is an ATRIO project. The panel shows it after a reload.`);
        }
      }),
    );
    return api;
  }

  log.appendLine(`[panel] showing ${root}${roots.length > 1 ? ` (one of ${roots.length} projects; "Select project" switches)` : ''}`);
  api.state = 'active';
  void vscode.commands.executeCommand('setContext', 'atrio.active', true);
  void vscode.commands.executeCommand('setContext', 'atrio.state', 'active');
  const model = new PanelModel({ root, log, projects: roots.length });
  void vscode.commands.executeCommand('setContext', 'atrio.manyProjects', roots.length > 1);
  const deliverer = new Deliverer(context.workspaceState, log);
  const steps = new ResetSteps(model, deliverer, log, context.workspaceState);
  const answers = new AnswerDesk({
    root,
    state: context.workspaceState,
    ui: realDeskUi,
    copy: (text) => vscode.env.clipboard.writeText(text),
    ctoKnown: async () => !!(await model.readWindow('cto'))?.sessionId,
    stale: () => model.request('an answer met newer records', 0),
  });
  const looked = new LastLook(root, context.workspaceState);
  // Every reading, so that an end that changes nothing on the screen is noted too.
  context.subscriptions.push(
    model.onDidRead((s) => {
      void answers.see(s);
      void looked.see(s);
    }),
  );
  const controller = new Controller(model, steps, deliverer, log, answers, looked);
  controller.extVersion = String(context.extension?.packageJSON?.version ?? 'unknown');
  const sidebar = new SidebarProvider(context.extensionUri, model, steps, controller);
  const main = new MainPanel(context.extensionUri, model, steps, controller);
  const status = new StatusBar(model, answers, looked);
  context.subscriptions.push(registerMessageDocument());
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
    vscode.commands.registerCommand('atrio.openBoard', () => main.show('board')),
    vscode.commands.registerCommand('atrio.openDecisions', () => main.show('ceo')),
    vscode.commands.registerCommand('atrio.help', () => main.show('help')),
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
    vscode.commands.registerCommand('atrio.safeReset', step('compact', 'Compact which window (not yet proven by hand)?')),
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
  void retiredSetting(context, log);

  api.refresh = () => model.refresh('test');
  api.snapshot = () => model.snapshot;
  api.sidebarData = () => sidebar.lastPosted;
  api.mainData = () => main.lastPosted;
  api.mainTab = () => (main.isOpen ? main.currentTab : undefined);
  api.mainFocus = () => main.lastFocus;
  api.mainAgentPage = () => main.lastAgentPage;
  api.mainRequestPage = () => main.lastRequestPage;
  api.openTab = (tab, focus) => main.show(tab, focus);
  api.statusText = () => status.item.text;
  api.setDeliveryUi = (ui) => {
    deliverer.ui = ui;
  };
  api.steps = () => steps;
  return api;
}

/** A setting an earlier version read: whoever still has it set is told once that it does nothing now. */
async function retiredSetting(context: vscode.ExtensionContext, log: vscode.OutputChannel): Promise<void> {
  const told = 'atrio.toldSafeResetRetired';
  if (vscode.workspace.getConfiguration('atrio').get('experimental.safeReset') === undefined || context.globalState.get(told)) {
    return;
  }
  const said = 'The setting atrio.experimental.safeReset no longer does anything: Compact is now step 3 of compact-roleopt, open after a recorded hand-over. You can remove the setting.';
  log.appendLine(`[panel] ${said}`);
  await context.globalState.update(told, true);
  void vscode.window.showInformationMessage(said);
}

export function deactivate(): void {
  // Everything is in context.subscriptions.
}
