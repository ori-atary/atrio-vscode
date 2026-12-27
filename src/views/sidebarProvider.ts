// The sidebar: Needs you, Organisation, In flight, Backlog (the mock-up's left column). It holds no state of its
// own: it draws the newest view data, and its buttons are asks the controller checks.

import * as vscode from 'vscode';
import { Controller } from '../controller';
import { ResetSteps } from '../actions/resetSteps';
import { PanelModel } from '../model';
import { readSettings } from '../settings';
import { shell } from './html';
import { ViewData, toView } from './viewModel';

export class SidebarProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly id = 'atrio.sidebar';
  private view: vscode.WebviewView | undefined;
  private visible = false;
  private readonly subs: vscode.Disposable[] = [];
  /** The last data posted, for the integration tests. */
  lastPosted: ViewData | undefined;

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
    );
  }

  private viewSubs: vscode.Disposable[] = [];

  resolveWebviewView(view: vscode.WebviewView): void {
    for (const d of this.viewSubs) {
      d.dispose();
    }
    this.viewSubs = [];
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')] };
    view.webview.html = shell(view.webview, this.extensionUri, 'sidebar.js', 'ATRIO', 'sidebar');
    this.setVisible(view.visible);
    this.viewSubs.push(
      view.webview.onDidReceiveMessage((m) => {
        if (m && typeof m === 'object' && (m as { type?: unknown }).type === 'ready') {
          this.post();
        }
        void this.controller.handle(m);
      }),
      view.onDidChangeVisibility(() => {
        this.setVisible(view.visible);
        if (view.visible) {
          this.post();
        }
      }),
      view.onDidDispose(() => {
        this.setVisible(false);
        this.view = undefined;
      }),
    );
    this.post();
  }

  private setVisible(v: boolean): void {
    if (v !== this.visible) {
      this.visible = v;
      this.model.setViewVisible(v);
    }
  }

  post(): void {
    const snap = this.model.snapshot;
    if (!this.view || !snap) {
      return;
    }
    this.lastPosted = toView(snap, this.steps.history, readSettings(), this.model.projects, this.steps.confirmations, this.steps.pushConfirmations, this.controller.answers?.entries(), this.controller.looked?.looked());
    const p = this.lastPosted.project;
    // The view's title bar already holds Map, Timeline, Board, Refresh and Help: the project goes beside it.
    this.view.description = [p.folder, p.version ? 'ATRIO v' + p.version : ''].filter(Boolean).join(' \u00b7 ');
    void this.view.webview.postMessage({ type: 'data', data: this.lastPosted });
  }

  dispose(): void {
    this.setVisible(false);
    for (const d of [...this.subs, ...this.viewSubs]) {
      d.dispose();
    }
  }
}
