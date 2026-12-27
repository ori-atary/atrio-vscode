// The editor-area panel: Activity map, Timeline, the CEO page, and one tab per role the CEO opens (the mock-up's
// editor tabs). One panel, its tabs inside it, so the panel can be restored after a reload with the tab it showed.

import * as vscode from 'vscode';
import { Controller, agentTab, requestTab } from '../controller';
import { RequestPage } from './requestPage';
import { AgentPage } from './agentPage';
import { ResetSteps } from '../actions/resetSteps';
import { PanelModel } from '../model';
import { readSettings } from '../settings';
import { shell } from './html';
import { ViewData, toView } from './viewModel';

export class MainPanel implements vscode.Disposable {
  static readonly viewType = 'atrio.main';
  private panel: vscode.WebviewPanel | undefined;
  private visible = false;
  private readonly subs: vscode.Disposable[] = [];
  private panelSubs: vscode.Disposable[] = [];
  private tab = 'map';
  /** A Board card to bring into view, sent with the tab until the page says it has shown it. */
  private focus: string | undefined;
  /** The last card asked to be brought into view (for the tests). */
  lastFocus: string | undefined;
  lastPosted: ViewData | undefined;
  lastAgentPage: AgentPage | undefined;
  lastRequestPage: RequestPage | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly model: PanelModel,
    private readonly steps: ResetSteps,
    private readonly controller: Controller,
  ) {
    this.subs.push(
      model.onDidChange(() => this.post()),
      steps.onDidChange(() => this.post()),
      ...(controller.answers ? [controller.answers.onDidChange(() => this.post())] : []),
      ...(controller.looked ? [controller.looked.onDidChange(() => this.post())] : []),
      controller.onDidExplain((x) => void this.panel?.webview.postMessage({ type: 'explanation', data: x })),
    );
    controller.openTab = (tab, focus) => this.show(tab, focus);
  }

  get isOpen(): boolean {
    return !!this.panel;
  }

  get currentTab(): string {
    return this.tab;
  }

  show(tab: string, focus?: string): void {
    this.tab = tab;
    this.focus = focus;
    if (!this.panel) {
      const panel = vscode.window.createWebviewPanel(MainPanel.viewType, 'ATRIO', vscode.ViewColumn.Active, this.options());
      this.attach(panel);
    } else {
      this.panel.reveal(undefined, false);
    }
    this.post(true);
  }

  /** Called by the serializer after VS Code restarts with the panel open. */
  restore(panel: vscode.WebviewPanel, state: unknown): void {
    const t = (state as { tab?: unknown } | undefined)?.tab;
    if (typeof t === 'string') {
      this.tab = t;
    }
    panel.webview.options = this.options();
    this.attach(panel);
  }

  private options(): vscode.WebviewPanelOptions & vscode.WebviewOptions {
    // No retainContextWhenHidden: a hidden panel keeps nothing alive; it redraws from the data on its return.
    return { enableScripts: true, enableFindWidget: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')] };
  }

  private attach(panel: vscode.WebviewPanel): void {
    this.panel = panel;
    // A tab icon is drawn as an image, not tinted by the theme, so it has a colour per theme.
    panel.iconPath = {
      light: vscode.Uri.joinPath(this.extensionUri, 'media', 'atrio-light.svg'),
      dark: vscode.Uri.joinPath(this.extensionUri, 'media', 'atrio-dark.svg'),
    };
    panel.webview.html = shell(panel.webview, this.extensionUri, 'main.js', 'ATRIO', 'main');
    this.setVisible(panel.visible);
    this.panelSubs.push(
      panel.webview.onDidReceiveMessage((m) => {
        if (m && typeof m === 'object' && (m as { type?: unknown }).type === 'tabShown' && typeof (m as { tab?: unknown }).tab === 'string') {
          this.tab = (m as { tab: string }).tab;
          this.focus = undefined;
          void this.postPage();
          return;
        }
        if (m && typeof m === 'object' && (m as { type?: unknown }).type === 'ready') {
          // A page that was reloaded or restored starts empty: give it the data, its tab and what was explained.
          this.post(true);
          for (const x of this.controller.explanations()) {
            void panel.webview.postMessage({ type: 'explanation', data: x });
          }
        }
        void this.controller.handle(m);
      }),
      panel.onDidChangeViewState(() => {
        this.setVisible(panel.visible);
        if (panel.visible) {
          this.post();
        }
      }),
      panel.onDidDispose(() => {
        this.setVisible(false);
        this.panel = undefined;
        for (const d of this.panelSubs) {
          d.dispose();
        }
        this.panelSubs = [];
      }),
    );
  }

  private setVisible(v: boolean): void {
    if (v !== this.visible) {
      this.visible = v;
      this.model.setViewVisible(v);
    }
  }

  /** Data only, so a poll never moves the CEO off the tab he chose; the tab goes with it on show and on ready. */
  post(withTab = false): void {
    const snap = this.model.snapshot;
    if (!this.panel || !snap) {
      return;
    }
    this.lastPosted = toView(snap, this.steps.history, readSettings(), this.model.projects, this.steps.confirmations, this.steps.pushConfirmations, this.controller.answers?.entries(), this.controller.looked?.looked());
    void this.panel.webview.postMessage(withTab ? { type: 'data', data: this.lastPosted, tab: this.tab, focus: this.focus } : { type: 'data', data: this.lastPosted });
    if (withTab && this.focus) {
      this.lastFocus = this.focus;
    }
    void this.postPage();
  }

  /** The open page of a sub-agent or of a request: its files are read for it alone, and only while the panel shows. */
  private async postPage(): Promise<void> {
    const tab = this.tab;
    const at = agentTab(tab);
    const number = requestTab(tab);
    if (number && this.panel?.visible) {
      const page = await this.controller.requestPage(number);
      if (page && this.tab === tab && this.panel) {
        this.lastRequestPage = page;
        void this.panel.webview.postMessage({ type: 'requestPage', data: page });
      }
    }
    if (!at || !this.panel?.visible) {
      return;
    }
    const data = await this.controller.agentPage(at.seat, at.id);
    if (data && this.tab === tab && this.panel) {
      this.lastAgentPage = data;
      void this.panel.webview.postMessage({ type: 'agentPage', data });
    }
  }

  dispose(): void {
    this.panel?.dispose();
    for (const d of this.subs) {
      d.dispose();
    }
  }
}
