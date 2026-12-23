// A small stand-in for the 'vscode' module, so the extension's host side (activation, commands, the model, the
// reset steps, delivery, the controller and the webview wiring) runs under plain Node in CI or a sandbox where
// VS Code itself cannot be downloaded. It is not VS Code: the real-host suite (test/integration) is the check that
// counts, and docs/windows-check.md says how to run it. Every prompt the CEO would answer is scripted here.

import * as fs from 'fs';
import * as path from 'path';
import Module = require('module');

type Listener<T> = (e: T) => unknown;

export class Disposable {
  constructor(private readonly fn: () => void = () => undefined) {}
  static from(...ds: { dispose(): unknown }[]): Disposable {
    return new Disposable(() => ds.forEach((d) => d.dispose()));
  }
  dispose(): void {
    this.fn();
  }
}

export class EventEmitter<T> {
  private ls: Listener<T>[] = [];
  event = (l: Listener<T>): Disposable => {
    this.ls.push(l);
    return new Disposable(() => (this.ls = this.ls.filter((x) => x !== l)));
  };
  fire(e: T): void {
    for (const l of [...this.ls]) {
      l(e);
    }
  }
  dispose(): void {
    this.ls = [];
  }
}

export class Uri {
  private constructor(readonly scheme: string, readonly fsPath: string, private readonly raw: string) {}
  static file(p: string): Uri {
    return new Uri('file', p, 'file://' + p);
  }
  static parse(s: string): Uri {
    const m = /^([a-z][\w+.-]*):/i.exec(s);
    return new Uri(m ? m[1] : '', s, s);
  }
  /** Like the real one: the parts are kept as given (the real toString encodes them, and the receiver decodes). */
  static from(c: { scheme: string; authority?: string; path?: string; query?: string; fragment?: string }): Uri {
    const raw = `${c.scheme}://${c.authority ?? ''}${c.path ?? ''}${c.query ? `?${c.query}` : ''}${c.fragment ? `#${c.fragment}` : ''}`;
    return new Uri(c.scheme, c.path ?? '', raw);
  }
  static joinPath(u: Uri, ...parts: string[]): Uri {
    return Uri.file(path.join(u.fsPath, ...parts));
  }
  get path(): string {
    return this.fsPath;
  }
  toString(): string {
    return this.raw;
  }
}

export class RelativePattern {
  constructor(readonly base: unknown, readonly pattern: string) {}
}
export class Position {
  constructor(readonly line: number, readonly character: number) {}
}
export class Range {
  constructor(readonly start: Position, readonly end: Position) {}
}
export class ThemeColor {
  constructor(readonly id: string) {}
}
export class MarkdownString {
  isTrusted = false;
  supportThemeIcons = false;
  constructor(public value = '') {}
  appendMarkdown(s: string): this {
    this.value += s;
    return this;
  }
  appendText(s: string): this {
    this.value += s;
    return this;
  }
}
export const ViewColumn = { Active: -1, Beside: -2, One: 1 };
export const StatusBarAlignment = { Left: 1, Right: 2 };
export const ProgressLocation = { Notification: 15 };
export const ConfigurationTarget = { Global: 1, Workspace: 2, WorkspaceFolder: 3 };

// ---------- what the tests see and steer ----------

export interface Prompt {
  kind: 'info' | 'warning' | 'error' | 'quickPick' | 'inputBox' | 'openDialog';
  message: string;
  items?: string[];
  placeholder?: string;
  detail?: string;
  modal?: boolean;
}

export const host = {
  config: {} as Record<string, unknown>,
  prompts: [] as Prompt[],
  /** Answers for showInformationMessage/showWarningMessage/showErrorMessage with buttons, in order; default none. */
  buttonAnswers: [] as (string | undefined)[],
  /** Answers for showQuickPick: index of the item, or -1 to cancel. */
  pickAnswers: [] as number[],
  /** Answers for showInputBox. */
  inputAnswers: [] as (string | undefined)[],
  clipboard: '',
  opened: [] as string[],
  shownDocs: [] as { file: string; line?: number }[],
  executed: [] as { id: string; args: unknown[] }[],
  log: [] as string[],
  statusItems: [] as FakeStatusItem[],
  viewProviders: new Map<string, { resolveWebviewView(v: unknown): unknown }>(),
  panels: [] as FakePanel[],
  terminals: [] as FakeTerminal[],
  workspaceFolders: [] as { uri: Uri; name: string; index: number }[],
  trusted: true,
  /** What the extension registered to bring a panel back after a reload. */
  serializer: undefined as { deserializeWebviewPanel(panel: unknown, state: unknown): Promise<void> } | undefined,
  configChanged: new EventEmitter<{ affectsConfiguration(s: string): boolean }>(),
  foldersChanged: new EventEmitter<unknown>(),
  /** Answers for showOpenDialog: a folder path, or undefined to cancel. */
  dialogAnswers: [] as (string | undefined)[],
  treeProviders: new Map<string, { getChildren(): unknown }>(),
  /** The last value each context key was set to with setContext. */
  context: new Map<string, unknown>(),
  reset(): void {
    this.prompts = [];
    this.buttonAnswers = [];
    this.pickAnswers = [];
    this.inputAnswers = [];
    this.dialogAnswers = [];
    this.executed = [];
    this.shownDocs = [];
  },
};

export class FakeWebview {
  options: unknown = {};
  html = '';
  cspSource = 'https://fake.vscode-cdn.invalid';
  posted: unknown[] = [];
  readonly received = new EventEmitter<unknown>();
  onDidReceiveMessage = this.received.event;
  asWebviewUri(u: Uri): Uri {
    return Uri.parse('https://fake.vscode-cdn.invalid' + u.fsPath.split(path.sep).join('/'));
  }
  async postMessage(m: unknown): Promise<boolean> {
    this.posted.push(JSON.parse(JSON.stringify(m)));
    return true;
  }
  /** What the page's script would send. */
  send(m: unknown): void {
    this.received.fire(m);
  }
}

export class FakeView {
  webview = new FakeWebview();
  visible = true;
  readonly visibility = new EventEmitter<void>();
  readonly disposed = new EventEmitter<void>();
  onDidChangeVisibility = this.visibility.event;
  onDidDispose = this.disposed.event;
  show(): void {
    this.visible = true;
    this.visibility.fire();
  }
  hide(): void {
    this.visible = false;
    this.visibility.fire();
  }
}

export class FakePanel extends FakeView {
  title: string;
  iconPath: unknown;
  active = true;
  viewColumn = 1;
  readonly viewState = new EventEmitter<unknown>();
  onDidChangeViewState = this.viewState.event;
  constructor(readonly viewType: string, title: string) {
    super();
    this.title = title;
  }
  reveal(): void {
    this.visible = true;
  }
  dispose(): void {
    this.visible = false;
    this.disposed.fire();
  }
}

export class FakeTerminal {
  typed: { text: string; enter: boolean }[] = [];
  processId: Promise<number | undefined>;
  constructor(readonly name: string, pid: number) {
    this.processId = Promise.resolve(pid);
  }
  sendText(text: string, addNewLine = true): void {
    this.typed.push({ text, enter: addNewLine });
  }
  show(): void {}
  dispose(): void {
    host.terminals = host.terminals.filter((t) => t !== this);
  }
}

export class FakeStatusItem {
  text = '';
  tooltip: unknown;
  command: unknown;
  backgroundColor: unknown;
  name = '';
  visible = false;
  show(): void {
    this.visible = true;
  }
  hide(): void {
    this.visible = false;
  }
  dispose(): void {}
}

function prompt(kind: Prompt['kind'], message: string, rest: unknown[]): Promise<unknown> {
  // A button is a string, or a MessageItem (the yes-or-no box); the options object is neither.
  const titled = rest.filter((x): x is string | { title: string } => typeof x === 'string' || typeof (x as { title?: unknown })?.title === 'string');
  const buttons = titled.map((x) => (typeof x === 'string' ? x : x.title));
  const box = rest[0] as { detail?: string; modal?: boolean } | undefined;
  host.prompts.push({ kind, message, items: buttons, detail: box?.detail, ...(box?.modal ? { modal: true } : {}) });
  if (!buttons.length) {
    return Promise.resolve(undefined);
  }
  const a = host.buttonAnswers.shift();
  return Promise.resolve(a ? titled[buttons.indexOf(a)] : undefined);
}

function section(name: string) {
  const key = (k: string) => `${name}.${k}`;
  return {
    get<T>(k: string, d?: T): T {
      return (key(k) in host.config ? host.config[key(k)] : d) as T;
    },
    has(k: string): boolean {
      return key(k) in host.config;
    },
    async update(k: string, v: unknown): Promise<void> {
      if (v === undefined) {
        delete host.config[key(k)];
      } else {
        host.config[key(k)] = v;
      }
      host.configChanged.fire({ affectsConfiguration: (s: string) => key(k).startsWith(s) });
    },
  };
}

const commands = new Map<string, (...a: unknown[]) => unknown>();
const contents = new Map<string, { provideTextDocumentContent(u: Uri): string }>();

export const vscodeApi = {
  Disposable,
  EventEmitter,
  Uri,
  RelativePattern,
  Position,
  Range,
  ThemeColor,
  MarkdownString,
  ViewColumn,
  StatusBarAlignment,
  ProgressLocation,
  ConfigurationTarget,
  version: '1.94.0-fake',
  env: {
    uriScheme: 'vscode',
    clipboard: {
      async writeText(t: string) {
        host.clipboard = t;
      },
      async readText() {
        return host.clipboard;
      },
    },
    async openExternal(u: Uri) {
      host.opened.push(u.toString());
      return true;
    },
  },
  commands: {
    registerCommand(id: string, fn: (...a: unknown[]) => unknown) {
      commands.set(id, fn);
      return new Disposable(() => commands.delete(id));
    },
    async executeCommand(id: string, ...args: unknown[]) {
      host.executed.push({ id, args });
      if (id === 'setContext') {
        host.context.set(args[0] as string, args[1]);
      }
      const fn = commands.get(id);
      return fn ? fn(...args) : undefined;
    },
    async getCommands() {
      return [...commands.keys()];
    },
  },
  workspace: {
    get workspaceFolders() {
      return host.workspaceFolders;
    },
    get isTrusted() {
      return host.trusted;
    },
    getConfiguration: section,
    onDidChangeConfiguration: host.configChanged.event,
    onDidGrantWorkspaceTrust: new EventEmitter<void>().event,
    onDidChangeWorkspaceFolders: host.foldersChanged.event,
    createFileSystemWatcher() {
      const e = new EventEmitter<Uri>();
      return { onDidChange: e.event, onDidCreate: e.event, onDidDelete: e.event, dispose() {} };
    },
    registerTextDocumentContentProvider(scheme: string, p: { provideTextDocumentContent(u: Uri): string }) {
      contents.set(scheme, p);
      return new Disposable(() => contents.delete(scheme));
    },
    async openTextDocument(u: Uri) {
      const own = contents.get(u.scheme);
      if (own) {
        const text = own.provideTextDocumentContent(u);
        return { uri: u, lineCount: text.split('\n').length, getText: () => text };
      }
      if (!fs.existsSync(u.fsPath)) {
        throw new Error(`no such file: ${u.fsPath}`);
      }
      return { uri: u, lineCount: fs.readFileSync(u.fsPath, 'utf8').split('\n').length };
    },
  },
  window: {
    get terminals() {
      return host.terminals;
    },
    createOutputChannel(name: string) {
      return {
        name,
        appendLine: (s: string) => host.log.push(s),
        append: (s: string) => host.log.push(s),
        show() {},
        clear() {},
        dispose() {},
      };
    },
    createStatusBarItem() {
      const s = new FakeStatusItem();
      host.statusItems.push(s);
      return s;
    },
    registerWebviewViewProvider(id: string, p: { resolveWebviewView(v: unknown): unknown }) {
      host.viewProviders.set(id, p);
      return new Disposable();
    },
    registerTreeDataProvider(id: string, p: { getChildren(): unknown }) {
      host.treeProviders.set(id, p);
      return new Disposable();
    },
    async showOpenDialog(opts?: { title?: string }) {
      host.prompts.push({ kind: 'openDialog', message: opts?.title ?? '' });
      const a = host.dialogAnswers.shift();
      return a ? [Uri.file(a)] : undefined;
    },
    registerWebviewPanelSerializer(_type: string, serializer: typeof host.serializer) {
      host.serializer = serializer;
      return new Disposable();
    },
    createWebviewPanel(viewType: string, title: string) {
      const p = new FakePanel(viewType, title);
      host.panels.push(p);
      return p;
    },
    showInformationMessage: (m: string, ...r: unknown[]) => prompt('info', m, r),
    showWarningMessage: (m: string, ...r: unknown[]) => prompt('warning', m, r),
    showErrorMessage: (m: string, ...r: unknown[]) => prompt('error', m, r),
    async showQuickPick(items: { label: string }[] | Promise<{ label: string }[]>, opts?: { title?: string; placeHolder?: string }) {
      const list = await items;
      host.prompts.push({ kind: 'quickPick', message: opts?.title ?? '', placeholder: opts?.placeHolder ?? '', items: list.map((i) => i.label) });
      const i = host.pickAnswers.shift() ?? -1;
      return i >= 0 ? list[i] : undefined;
    },
    async showInputBox(opts?: { prompt?: string; title?: string }) {
      host.prompts.push({ kind: 'inputBox', message: opts?.title ?? opts?.prompt ?? '' });
      return host.inputAnswers.shift();
    },
    async showTextDocument(doc: { uri: Uri }, opts?: { selection?: Range }) {
      host.shownDocs.push({ file: doc.uri.fsPath, line: opts?.selection ? opts.selection.start.line + 1 : undefined });
      return {};
    },
    async withProgress<T>(_o: unknown, task: (p: { report(x: unknown): void }, t: { isCancellationRequested: boolean; onCancellationRequested: unknown }) => Promise<T>) {
      return task({ report() {} }, { isCancellationRequested: false, onCancellationRequested: () => new Disposable() });
    },
    createTerminal(name: string) {
      const t = new FakeTerminal(name, 4000 + host.terminals.length);
      host.terminals.push(t);
      return t;
    },
  },
};

/** Make `require('vscode')` return the stand-in. Call before the extension's modules load. */
export function install(): void {
  const M = Module as unknown as { _resolveFilename: (r: string, ...a: unknown[]) => string; _cache: Record<string, unknown> };
  const orig = M._resolveFilename;
  const id = path.join(__dirname, '__vscode_stub__.js');
  M._resolveFilename = function (request: string, ...rest: unknown[]) {
    return request === 'vscode' ? id : orig.call(this, request, ...rest);
  };
  M._cache[id] = { id, filename: id, loaded: true, exports: vscodeApi };
}

/** A minimal ExtensionContext. */
export function context(extensionPath: string) {
  const store = new Map<string, unknown>();
  const memento = {
    get: <T>(k: string, d?: T) => (store.has(k) ? (store.get(k) as T) : d),
    update: async (k: string, v: unknown) => {
      store.set(k, v);
    },
    keys: () => [...store.keys()],
  };
  return { subscriptions: [] as { dispose(): unknown }[], extensionUri: Uri.file(extensionPath), extensionPath, workspaceState: memento, globalState: memento };
}
