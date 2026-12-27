// The host side of every button in the webviews. A webview can only ask; the controller checks each ask against
// an allow-list and the current snapshot before it does anything, because a webview's message is data, not a
// command: a record's text is drawn in it, and no text may ever turn into an action.

import * as path from 'path';
import * as vscode from 'vscode';
import { AnswerDesk, DeskUi } from './actions/answerDesk';
import { Explanation, explain, modelSummary, summaryPrompt } from './actions/explain';
import { ResetSteps, StepKind } from './actions/resetSteps';
import { Deliverer } from './actions/deliver';
import { HelpWhat, runHelp } from './actions/help';
import type { LastLook } from './actions/lastLook';
import { PanelModel } from './model';
import { readSettings } from './settings';
import { inProject } from './data/fsutil';
import { siblingFolder, stateFileOf } from './data/subprojects';
import { NeedItem, Source, SubProject } from './data/types';
import { AgentPage, Seen, agentPage, noteEnds } from './views/agentPage';
import { REQUEST_NUMBER, RequestPage, requestPage } from './views/requestPage';

export type Intent =
  | { type: 'ready' }
  | { type: 'refresh' }
  | { type: 'open'; src: Source }
  | { type: 'openSubAgent'; seat: string; id: string }
  | { type: 'step'; kind: StepKind; seat: string }
  | { type: 'confirmPrepare'; seat: string }
  | { type: 'confirmPush'; seat: string }
  | { type: 'answer'; needId: string; text?: string; via?: string }
  | { type: 'grill'; needId: string }
  | { type: 'commitAnswer'; id: string; print: string; choice?: number; words?: string }
  | { type: 'takeBack'; id: string }
  | { type: 'submitAnswers'; uncommitted?: string[] }
  | { type: 'copyAnswersAgain' }
  | { type: 'sawAsk'; id: string; rev: number; print: string }
  | { type: 'sawAll'; asks: { id: string; rev: number; print: string }[] }
  | { type: 'sawDropped'; ids: string[] }
  | { type: 'openTab'; tab: string; focus?: string }
  | { type: 'explain'; eventId: string }
  | { type: 'summarize'; eventId: string }
  | { type: 'openCeoPage' }
  | { type: 'selectProject' }
  | { type: 'openSettings'; key: string }
  | { type: 'chooseWindow'; seat: string }
  | { type: 'help'; what: string };

const STEP_KINDS: StepKind[] = ['prepare', 'save', 'compact'];
/** The longest answer taken from the view; the CEO sees the whole text before it goes. */
const MAX_ANSWER = 4000;
const NEED_GONE = 'Nothing was sent: that question is no longer on record as it was when you pressed.';
const SEAT_RE = /^(cto|architect|tl|tl-[a-z0-9][a-z0-9-]{0,30})$/;
/** A sub-project's Team Lead, by the id the snapshot gave its row. Only its records are opened: no step takes it. */
const SUB_RE = /^sub-[0-9a-f]{10}(-[0-9]{1,2})?$/;
/** A sub-agent's id as the snapshot gives it: its call's id, or its own where no call names it. */
const AGENT_ID_RE = /^[A-Za-z0-9._-]{1,120}$/;

/** The role and the sub-agent a tab 'agent:<seat>:<id>' names, or undefined for any other text. */
export function agentTab(tab: string): { seat: string; id: string } | undefined {
  const m = /^agent:([^:]+):([^:]+)$/.exec(tab);
  return m && (SEAT_RE.test(m[1]) || SUB_RE.test(m[1])) && AGENT_ID_RE.test(m[2]) ? { seat: m[1], id: m[2] } : undefined;
}

/** The request a tab 'request:<n>' names, or undefined for any other text. */
export function requestTab(tab: string): string | undefined {
  const n = /^request:(.*)$/.exec(tab)?.[1];
  return n !== undefined && REQUEST_NUMBER.test(n) ? n : undefined;
}

export class Controller {
  /** Set by the main panel so the sidebar can open its tabs. */
  openTab: (tab: string, focus?: string) => void = () => undefined;
  /** The extension's own version, for a bug report's details. */
  extVersion = 'unknown';
  private readonly explained = new Map<string, Explanation>();
  private readonly explainChanged = new vscode.EventEmitter<Explanation>();
  private summaryChild: import('child_process').ChildProcess | undefined;
  readonly onDidExplain = this.explainChanged.event;
  /** Sub-agents whose page was drawn, by 'seat:id': what a page keeps once its sub-agent is over. */
  private readonly seenAgents = new Map<string, Seen>();
  private readonly onSnapshot: vscode.Disposable | undefined;

  constructor(
    private readonly model: PanelModel,
    private readonly steps: ResetSteps,
    private readonly deliverer: Deliverer,
    private readonly log: vscode.OutputChannel,
    /** The CEO's committed answers; the views draw them and listen for their changes. */
    readonly answers?: AnswerDesk,
    /** What he last looked at, for the marks. */
    readonly looked?: LastLook,
  ) {
    this.onSnapshot = model.onDidChange?.((snapshot) => noteEnds(snapshot, this.seenAgents));
  }

  async handle(raw: unknown): Promise<void> {
    if (!raw || typeof raw !== 'object' || typeof (raw as { type?: unknown }).type !== 'string') {
      return;
    }
    const m = raw as Intent;
    try {
      switch (m.type) {
        case 'ready':
        case 'refresh':
          this.model.request(m.type, 0);
          return;
        case 'open':
          return await this.openSource(m.src);
        case 'openSubAgent':
          if ((SEAT_RE.test(String(m.seat)) || SUB_RE.test(String(m.seat))) && typeof m.id === 'string' && AGENT_ID_RE.test(m.id)) {
            await this.openSubAgent(m.seat, m.id);
          }
          return;
        case 'selectProject':
          await vscode.commands.executeCommand('atrio.selectProject');
          return;
        case 'step':
          if (STEP_KINDS.includes(m.kind) && SEAT_RE.test(m.seat)) {
            await this.steps.run(m.kind, m.seat);
          }
          return;
        case 'confirmPrepare':
          if (SEAT_RE.test(m.seat)) {
            await this.steps.confirmPrepare(m.seat);
          }
          return;
        case 'confirmPush':
          if (SEAT_RE.test(m.seat)) {
            await this.steps.confirmPush(m.seat);
          }
          return;
        case 'answer':
          return await this.answer(
            String(m.needId),
            typeof m.text === 'string' ? m.text.slice(0, MAX_ANSWER) : undefined,
            m.via === 'clipboard' || m.via === 'terminal' ? m.via : undefined,
          );
        case 'grill':
          return await this.grill(String(m.needId));
        case 'commitAnswer': {
          // Committing an answer is a look at its ask.
          const committed = await this.answers?.commit(m);
          if (committed) {
            await this.looked?.sawAsk(this.model.snapshot, committed);
          }
          return;
        }
        case 'takeBack':
          return await this.answers?.takeBack(m.id);
        case 'submitAnswers':
          return await this.answers?.submit(m.uncommitted);
        case 'copyAnswersAgain':
          return await this.answers?.copyAgain();
        case 'sawAsk':
          return await this.looked?.sawAsk(this.model.snapshot, m);
        case 'sawAll':
          return await this.looked?.sawAll(this.model.snapshot, m);
        case 'sawDropped':
          return await this.looked?.sawDropped(this.model.snapshot, m);
        case 'openTab':
          if (/^(map|timeline|board|ceo|help|role:[a-z0-9-]{2,34})$/.test(String(m.tab)) || agentTab(String(m.tab)) || requestTab(String(m.tab))) {
            // A card on the Board to bring into view: its key, as the view model gave it. On a role's tab, the
            // Sub-agents section. On the CEO page, an ask's card.
            const focus =
              m.tab === 'board' && typeof m.focus === 'string' && /^(row|brief):[A-Za-z0-9._#-]{1,80}$/.test(m.focus)
                ? m.focus
                : String(m.tab).startsWith('role:') && m.focus === 'subagents'
                  ? 'subagents'
                  : m.tab === 'ceo' && typeof m.focus === 'string' && /^ask:CEO-[1-9]\d{0,8}$/.test(m.focus)
                    ? m.focus
                    : undefined;
            this.openTab(m.tab, focus);
          }
          return;
        case 'explain':
          await this.explain(String(m.eventId));
          return;
        case 'summarize':
          await this.summarize(String(m.eventId));
          return;
        case 'openCeoPage':
          await vscode.commands.executeCommand('atrio.openCeoPage');
          return;
        case 'openSettings':
          if (/^atrio(\.[A-Za-z.]+)?$/.test(String(m.key))) {
            await vscode.commands.executeCommand('workbench.action.openSettings', m.key);
          }
          return;
        case 'help':
          if (['bug', 'support', 'details', 'log'].includes(String(m.what))) {
            await runHelp(m.what as HelpWhat, this.extVersion, this.model.snapshot?.project.version, this.log);
          }
          return;
        case 'chooseWindow':
          if (SEAT_RE.test(m.seat)) {
            const role = this.model.snapshot?.roles.find((r) => r.seat === m.seat);
            await this.deliverer.bind(m.seat, role?.label ?? m.seat);
          }
          return;
      }
    } catch (e) {
      this.log.appendLine(`[panel] ${m.type} failed: ${(e as Error).message}`);
      void vscode.window.showErrorMessage(`The panel could not do that: ${(e as Error).message}`);
    }
  }

  /** Open a record at its line. Only a path inside the project, written relative, with no way out of it. */
  async openSource(src: Source | undefined): Promise<void> {
    if (!src || typeof src.file !== 'string') {
      return;
    }
    const file = src.file;
    // The one record outside the project a view may open: a state file the snapshot itself names, by that very name.
    const lead = this.model.snapshot?.subprojects?.find((p) => p.state?.file === file);
    if (lead) {
      return await this.openLeadState(lead, src.line);
    }
    if (path.isAbsolute(file) || !inProject(file)) {
      return;
    }
    if (/^gauge state /.test(file)) {
      void vscode.window.showInformationMessage(`That reading comes from the gauge's own state outside this folder (${file}). Run the gauge's status command in the role's window to see it.`);
      return;
    }
    const uri = vscode.Uri.joinPath(vscode.Uri.file(this.model.root), ...file.split('/'));
    const line = typeof src.line === 'number' && src.line > 0 ? src.line - 1 : 0;
    try {
      const doc = await vscode.workspace.openTextDocument(uri);
      const pos = new vscode.Position(Math.min(line, doc.lineCount - 1), 0);
      await vscode.window.showTextDocument(doc, { selection: new vscode.Range(pos, pos), preview: true, viewColumn: vscode.ViewColumn.Beside });
    } catch {
      void vscode.window.showWarningMessage(`The record ${file} is not in this folder any more.`);
    }
  }

  /**
   * A sub-project's board/state/tl.md, read-only. The folder is found again from the snapshot's row, and nothing is
   * read once the folder is not trusted or reading transcripts is off.
   */
  private async openLeadState(lead: SubProject, line: unknown): Promise<void> {
    if (!mayReadOutside() || !lead.repository) {
      return;
    }
    const folder = await siblingFolder(this.model.root, lead.repository);
    const file = folder && folder !== 'link' ? await stateFileOf(folder) : undefined;
    if (!file) {
      void vscode.window.showWarningMessage('That state file is not on this machine any more.');
      return;
    }
    await this.showReadOnly(file, typeof line === 'number' && line > 0 ? Math.floor(line) - 1 : 0, 'The state file could not be opened.');
  }

  /** A record outside the project, shown to be read: the editor is made read-only for this session. */
  private async showReadOnly(file: string, line: number | 'end', failed: string): Promise<void> {
    try {
      const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
      const last = Math.max(0, doc.lineCount - 1);
      const pos = new vscode.Position(line === 'end' ? last : Math.min(line, last), 0);
      await vscode.window.showTextDocument(doc, { selection: new vscode.Range(pos, pos), preview: true, viewColumn: vscode.ViewColumn.Beside });
      await Promise.resolve(vscode.commands.executeCommand('workbench.action.files.setActiveEditorReadonlyInSession')).catch(() => undefined);
    } catch {
      void vscode.window.showWarningMessage(failed);
    }
  }

  /** The page of the sub-agent an 'agent:' tab names, or undefined before the first snapshot. */
  async agentPage(seat: string, id: string): Promise<AgentPage | undefined> {
    const snapshot = this.model.snapshot;
    if (!snapshot) {
      return undefined;
    }
    return agentPage(
      {
        snapshot,
        root: this.model.root,
        trusted: vscode.workspace.isTrusted,
        readTranscripts: readSettings().readTranscripts,
        seen: this.seenAgents,
        findTranscript: (sessionId, name) => this.model.subAgentTranscript(sessionId, name),
      },
      seat,
      id,
    );
  }

  /** The page of the request a 'request:' tab names, or undefined before the first snapshot. */
  async requestPage(number: string): Promise<RequestPage | undefined> {
    const snapshot = this.model.snapshot;
    if (!snapshot) {
      return undefined;
    }
    return requestPage({ snapshot, root: this.model.root, trusted: vscode.workspace.isTrusted, readTranscripts: readSettings().readTranscripts }, number);
  }

  /**
   * Opens a sub-agent's own transcript, read-only. The view names the role and the sub-agent's id, never a path: the
   * snapshot names the file, and the host finds it again in that role's session's subagents folder, and nothing else
   * is opened.
   */
  async openSubAgent(seat: string, id: string): Promise<void> {
    const role = this.model.snapshot?.roles.find((r) => r.seat === seat);
    const lead = SUB_RE.test(seat) ? this.model.snapshot?.subprojects?.find((p) => p.id === seat) : undefined;
    if (lead && !mayReadOutside()) {
      return;
    }
    const t = (role ?? lead)?.transcript;
    // A page still open on a sub-agent that is no longer listed keeps the name its transcript had.
    const seen = mayReadOutside() ? this.seenAgents.get(`${seat}:${id}`) : undefined;
    const found = [...(t?.subAgents ?? []), ...(t?.endedToday ?? [])].find((x) => x.id === id);
    // One no longer listed may be of an earlier session than the role's now.
    const session = found ? role?.sessionId ?? lead?.window.sessionId : seen?.sessionId;
    const a = found ?? seen;
    const file = session && a?.transcriptName ? await this.model.subAgentTranscript(session, a.transcriptName) : undefined;
    if (!file) {
      void vscode.window.showInformationMessage('That sub-agent\'s transcript is not on this machine.');
      return;
    }
    await this.showReadOnly(file, 'end', 'The sub-agent\'s transcript could not be opened.');
  }

  /** The palette's "Write to a role window"; no view asks for it. */
  async message(seat: string): Promise<void> {
    const role = this.model.snapshot?.roles.find((r) => r.seat === seat);
    if (!role) {
      return;
    }
    if (!role.sessionId) {
      // No seat file names a window for this role, so there is nowhere for a message to go: no box to type it in.
      void vscode.window.showInformationMessage(`The ${role.label} has no window on this machine, so it cannot take a message here.`);
      return;
    }
    const body = await vscode.window.showInputBox({
      title: `A message to the ${role.label} window`,
      prompt: 'Nothing is sent until you choose how, on the next step. You press Enter in the window yourself.',
      ignoreFocusOut: true,
    });
    if (body?.trim()) {
      await this.steps.run('message', seat, body.trim());
    }
  }

  /** The question a press names, by its id; the CEO is told when the records no longer hold it. */
  private need(id: string): NeedItem | undefined {
    const need = this.model.snapshot?.needs.find((n) => n.id === id);
    if (!need) {
      void vscode.window.showWarningMessage(NEED_GONE);
    }
    return need;
  }

  /**
   * The panel never answers a decision. The CEO types his own words under the question (the view sends them), or,
   * from anywhere else, in an input box; they go to the window that asked, quoting the question so the role knows
   * which one he answers. `via` is the way he pressed (Copy, or Type into its terminal); without it the
   * atrio.delivery setting decides. Either way he sees the whole text before anything goes.
   */
  async answer(needId: string, text?: string, via?: 'clipboard' | 'terminal'): Promise<void> {
    const need = this.need(needId);
    if (!need) {
      return;
    }
    const role = this.model.snapshot?.roles.find((r) => r.kind === need.askRole && r.seat === need.askRole);
    const label = role?.label ?? need.askRole;
    const words =
      text ??
      (await vscode.window.showInputBox({
        title: `Your answer, for the ${label} window`,
        prompt: need.question.length > 200 ? need.question.slice(0, 200) + '...' : need.question,
        placeHolder: 'Your own words. The panel adds the question in quotes in front of them.',
        ignoreFocusOut: true,
      }));
    if (!words?.trim()) {
      return;
    }
    await this.steps.run('message', need.askRole, `The CEO, on ${quoteNeed(need)}: ${words.trim()}`, via);
  }

  /**
   * Grill me first (atrio.grillMe, off by default): asks the role that put the question to question the CEO on it,
   * one hard question at a time, before he answers. It is a message like any other: he sees the whole text first.
   */
  async grill(needId: string): Promise<void> {
    const need = readSettings().grillMe ? this.need(needId) : undefined;
    if (!need) {
      return;
    }
    await this.steps.run(
      'message',
      need.askRole,
      `The CEO, on ${quoteNeed(need)}: before I answer, grill me on this decision. Ask me one hard question at a time about its reasons, the options, the trade-offs and what we would regret, and wait for each answer. When I can defend my choice, ask me for my answer, and record it as usual.`,
    );
  }

  /** Every explanation made so far, newest last; at most 50 are kept. */
  explanations(): Explanation[] {
    return [...this.explained.values()];
  }

  explanation(id: string): Explanation | undefined {
    return this.explained.get(id);
  }

  private async explain(eventId: string): Promise<void> {
    const e = this.model.snapshot?.activity.find((x) => x.id === eventId);
    if (!e || !vscode.workspace.isTrusted) {
      return;
    }
    const x = this.explained.get(eventId) ?? (await explain(this.model.root, e));
    this.explained.set(eventId, x);
    while (this.explained.size > 50) {
      this.explained.delete(this.explained.keys().next().value as string);
    }
    this.explainChanged.fire(x);
  }

  private async summarize(eventId: string): Promise<void> {
    const s = readSettings();
    const e = this.model.snapshot?.activity.find((x) => x.id === eventId);
    if (!e || !s.modelSummaries || !vscode.workspace.isTrusted) {
      return;
    }
    const x = this.explained.get(eventId) ?? (await explain(this.model.root, e));
    const go = 'Ask for a summary';
    const ok = await vscode.window.showInformationMessage(
      `Ask your own Claude Code for a two-sentence summary of this event?`,
      {
        modal: true,
        detail: `It runs '${s.claudeCommand} -p' with no tools and no saved session, at most $${s.modelSummaryBudgetUsd.toFixed(2)}, on the commit's subject and the record text the panel already shows. It uses your Claude Code account.`,
      },
      go,
    );
    if (ok !== go) {
      return;
    }
    try {
      const text = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Asking Claude Code for a summary...' }, () =>
        modelSummary(s.claudeCommand, s.modelSummaryBudgetUsd, summaryPrompt(e, x), 120_000, (c) => (this.summaryChild = c)),
      );
      x.summary = { text, by: 'model', at: Date.now() };
      this.explained.set(eventId, x);
      this.explainChanged.fire(x);
    } catch (err) {
      void vscode.window.showWarningMessage(`No summary: ${(err as Error).message}.`);
    }
  }

  dispose(): void {
    this.summaryChild?.kill();
    this.summaryChild = undefined;
    this.explainChanged.dispose();
    this.onSnapshot?.dispose();
  }
}

/** The message as VS Code is shown it to be read: a document of the panel's own, so read-only and never saved. */
const MESSAGE_SCHEME = 'atrio-message';
let messageShown = '';
let messageCount = 0;
export function registerMessageDocument(): vscode.Disposable {
  return vscode.workspace.registerTextDocumentContentProvider(MESSAGE_SCHEME, { provideTextDocumentContent: () => messageShown });
}

export const realDeskUi: DeskUi = {
  box: (message, detail, buttons) => vscode.window.showInformationMessage(message, { modal: true, detail }, ...buttons),
  say: (message) => void vscode.window.showInformationMessage(message),
  warn: (message) => void vscode.window.showWarningMessage(message),
  async open(text) {
    messageShown = text;
    // A new path each time, so that no earlier message is shown again from VS Code's memory.
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.from({ scheme: MESSAGE_SCHEME, path: `/answers-${++messageCount}.txt` }));
    await vscode.window.showTextDocument(doc, { preview: true });
  },
};

/** Whether anything outside the project may be read now, whatever the last snapshot read. */
function mayReadOutside(): boolean {
  return vscode.workspace.isTrusted && readSettings().readTranscripts;
}

/** The question as the role will find it: in quotes, with the record and line it is on. */
function quoteNeed(need: NeedItem): string {
  const q0 = need.summary?.what && need.summary.derived.indexOf('what') < 0 ? need.summary.what : need.question;
  const q = q0.length > 160 ? q0.slice(0, 160) + '...' : q0;
  return `"${q}" (${need.src.file}${need.src.line ? `:${need.src.line}` : ''})`;
}
