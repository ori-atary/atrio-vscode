// The panel's one source of truth in the extension host. It builds a snapshot of the project from its records, and
// rebuilds it when they change. Three rules from other extensions' failures (docs/lessons.md):
//   - one build at a time: a change during a build is read by one more build after it, never two
//     in parallel;
//   - changes are coalesced: a burst of file events (a merge rewrites many board files) is one rebuild;
//   - views get a message only when the snapshot actually changed, so an idle project costs nothing in the webviews.
// Files outside the workspace (the gauge's state, the transcripts) are polled, because a file watcher outside the
// workspace is not reliable on every platform, and the poll slows down while no view is visible. Between two polls,
// while a view is visible, a quick look at those few files' times every two seconds starts a rebuild as soon as one
// of them changed, so a gauge reading or a hand-over shows within seconds, not at the next poll.

import * as fs from 'fs';
import * as os from 'os';
import * as vscode from 'vscode';
import { buildSnapshot, readWindow } from './data/snapshot';
import { machinePaths } from './data/gauge';
import { subAgentTranscript } from './data/transcripts';
import { RoleView, Snapshot } from './data/types';
import { Settings, readSettings } from './settings';

export interface ModelOptions {
  root: string;
  log: vscode.OutputChannel;
  /** For tests: a fixed clock. */
  now?: () => number;
  /** How many ATRIO projects this window holds; the views say which one they show when it is more than one. */
  projects?: number;
}

const DEBOUNCE_MS = 400;
/** A steady stream of file events still gets a rebuild this often: the debounce never waits longer. */
const MAX_WAIT_MS = 2000;
/** How often, while a view is visible, the times of the files outside the folder are looked at. */
const QUICK_LOOK_MS = 2000;

export class PanelModel implements vscode.Disposable {
  private current: Snapshot | undefined;
  private currentKey = '';
  private currentContent = '';
  private building: Promise<Snapshot> | undefined;
  private next: Promise<Snapshot> | undefined;
  /** A step was pressed: the next build to start asks git anew, one already waiting to start included. */
  private pressed = false;
  private timer: NodeJS.Timeout | undefined;
  private waitingSince: number | undefined;
  private poll: NodeJS.Timeout | undefined;
  private quick: NodeJS.Timeout | undefined;
  private looking = false;
  private seenTimes = new Map<string, number>();
  private outside: string[] = [];
  private visibleViews = 0;
  private disposables: vscode.Disposable[] = [];
  private readonly read = new vscode.EventEmitter<Snapshot>();
  /** Every reading, one that changes nothing on the screen too, before the views are told of a change. */
  readonly onDidRead = this.read.event;
  private readonly changed = new vscode.EventEmitter<Snapshot>();
  readonly onDidChange = this.changed.event;
  private settings: Settings;
  private disposed = false;

  constructor(private readonly opts: ModelOptions) {
    this.settings = readSettings();
    this.watch();
    this.schedulePoll();
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('atrio')) {
          this.settings = readSettings();
          this.schedulePoll();
          this.request('settings changed', 0);
        }
      }),
      vscode.workspace.onDidGrantWorkspaceTrust(() => this.request('folder trusted', 0)),
    );
  }

  get root(): string {
    return this.opts.root;
  }

  get projects(): number {
    return this.opts.projects ?? 1;
  }

  get snapshot(): Snapshot | undefined {
    return this.current;
  }

  /**
   * The absolute path of a sub-agent's own transcript, found on this machine when asked. The snapshot carries only
   * the file name, so no machine path reaches it or anything built from it.
   */
  subAgentTranscript(sessionId: string, name: string): Promise<string | undefined> {
    const { claudeDir } = machinePaths({ claudeConfigDir: this.settings.claudeConfigDir, gaugeStateDir: this.settings.gaugeStateDir });
    return subAgentTranscript(claudeDir, sessionId, name);
  }

  /** A role's window as the records name it now, read on its own: it waits for no build. */
  readWindow(seat: string): Promise<RoleView | undefined> {
    return readWindow(this.opts.root, machinePaths({ claudeConfigDir: this.settings.claudeConfigDir, gaugeStateDir: this.settings.gaugeStateDir }), seat);
  }

  /** A view reports that it became visible or hidden, so the poll can slow down while nobody looks. */
  setViewVisible(visible: boolean): void {
    this.visibleViews = Math.max(0, this.visibleViews + (visible ? 1 : -1));
    this.schedulePoll();
    if (visible) {
      this.request('view shown', 0);
    }
  }

  /** Ask for a rebuild; bursts within the debounce window are one rebuild. */
  request(reason: string, delay = DEBOUNCE_MS): void {
    if (this.disposed) {
      return;
    }
    const now = Date.now();
    if (this.timer) {
      clearTimeout(this.timer);
    }
    this.waitingSince ??= now;
    const wait = Math.max(0, Math.min(delay, this.waitingSince + MAX_WAIT_MS - now));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.waitingSince = undefined;
      void this.refresh(reason);
    }, wait);
  }

  /**
   * The snapshot of a build that starts after this call: one in hand may have read the records before the caller's
   * question. Callers that arrive while one is in hand share the next. 'step' is the reason of every reading a step's
   * gate rests on.
   */
  refresh(reason = 'refresh'): Promise<Snapshot> {
    this.pressed ||= reason === 'step';
    if (this.next) {
      return this.next;
    }
    if (!this.building) {
      return this.start(reason);
    }
    const after = () => {
      this.next = undefined;
      return this.start(reason);
    };
    this.next = this.building.then(after, after);
    return this.next;
  }

  private start(reason: string): Promise<Snapshot> {
    const fresh = this.pressed;
    this.pressed = false;
    const p: Promise<Snapshot> = this.build(reason, fresh).finally(() => {
      this.building = undefined;
    });
    this.building = p;
    return p;
  }

  private async build(reason: string, fresh: boolean): Promise<Snapshot> {
    const started = Date.now();
    const s = this.settings;
    let snap: Snapshot;
    const outside: string[] = [];
    try {
      snap = await buildSnapshot({
        outside,
        fresh,
        root: this.opts.root,
        machine: machinePaths({ claudeConfigDir: s.claudeConfigDir, gaugeStateDir: s.gaugeStateDir }),
        trusted: vscode.workspace.isTrusted,
        readTranscripts: s.readTranscripts && vscode.workspace.isTrusted,
        activityHours: s.activityHours,
        backlogTop: s.backlogTop,
        roadmapFile: s.roadmapFile ? this.resolve(s.roadmapFile) : undefined,
        now: this.opts.now?.(),
      });
    } catch (e) {
      // buildSnapshot guards each reader; this is the last net, so the views show an error, never a stale picture
      // passed off as current.
      snap = {
        ok: false,
        error: scrub((e as Error).message, [this.opts.root, os.homedir()]),
        builtAt: Date.now(),
        project: { name: '', root: this.opts.root, prefix: 'atrio', integrationBranch: 'main' },
        trusted: vscode.workspace.isTrusted,
        roles: [],
        needs: [],
        glossary: [],
        board: [],
        briefs: [],
        backlog: [],
        backlogTotal: 0,
        activity: [],
        timeline: { days: [], rows: [], source: 'board' },
        worktrees: [],
        warnings: [],
      };
    }
    const content = JSON.stringify({ ...snap, builtAt: 0 });
    const key = `${showsAge(snap) ? Math.floor(snap.builtAt / 60_000) : ''}\n${content}`;
    const ms = Date.now() - started;
    if (ms > 2000) {
      this.opts.log.appendLine(`[model] a slow rebuild (${ms} ms, ${reason}); consider fewer hours of history or turning transcripts off.`);
    }
    this.current = snap;
    this.outside = outside;
    this.read.fire(snap);
    if (key !== this.currentKey) {
      this.currentKey = key;
      // A minute passing redraws the ages; only a change of the records is logged.
      const changed = content !== this.currentContent;
      this.currentContent = content;
      if (changed) {
        this.opts.log.appendLine(`[model] rebuilt (${reason}, ${ms} ms)`);
      }
      if (changed && snap.ok) {
        // How the board was read, for a report when a column looks wrong.
        const n = (c: string) => snap.board.filter((x) => x.column === c).length;
        const tied = snap.board.filter((x) => x.brief).length;
        this.opts.log.appendLine(
          `[board] board/BACKLOG.md: ${snap.backlogTotal} open rows, ${snap.backlogAccepted ?? 0} accepted; ${snap.briefs.length} briefs; ` +
            `${tied} rows tied to a brief; Board: ${n('backlog')} backlog, ${n('progress')} in progress, ${n('done')} done`,
        );
      }
      this.changed.fire(snap);
    }
    return snap;
  }

  private resolve(p: string): string {
    if (/^([A-Za-z]:[\\/]|\/)/.test(p)) {
      return p;
    }
    return vscode.Uri.joinPath(vscode.Uri.file(this.opts.root), p).fsPath;
  }

  private watch(): void {
    // Narrow globs only: a watcher on the whole folder would fire on every build output and node_modules write.
    const patterns = ['board/**', '.claude/*.json', '.claude/atrio/seats/*.json', 'docs/consults/**', 'skills/atrio/STANDARD.md'];
    for (const p of patterns) {
      const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(this.opts.root), p));
      const on = () => this.request(`changed: ${p}`);
      this.disposables.push(w, w.onDidChange(on), w.onDidCreate(on), w.onDidDelete(on));
    }
    // A commit or a merge moves HEAD or a branch ref; the activity map follows it.
    const git = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(this.opts.root), '.git/{HEAD,MERGE_HEAD,refs/heads/**,refs/remotes/**}'));
    const onGit = () => this.request('git ref moved');
    this.disposables.push(git, git.onDidChange(onGit), git.onDidCreate(onGit));
  }

  private schedulePoll(): void {
    if (this.poll) {
      clearInterval(this.poll);
      this.poll = undefined;
    }
    if (this.disposed) {
      // A view can report itself hidden while the extension shuts down, after the model is gone.
      return;
    }
    // The poll catches what the watchers cannot see: the gauge and the transcripts outside the folder. While no
    // view is visible only the status bar reads it, so it runs four times slower.
    const base = Math.max(3, this.settings.pollSeconds) * 1000;
    const every = this.visibleViews > 0 ? base : base * 4;
    this.poll = setInterval(() => this.request('poll', 0), every);
    if (this.quick) {
      clearInterval(this.quick);
      this.quick = undefined;
    }
    if (this.visibleViews > 0) {
      this.quick = setInterval(() => void this.quickLook(), QUICK_LOOK_MS);
    }
  }

  /** Rebuild when a gauge state or a transcript the last snapshot read has a new time. Times only: no reading. */
  private async quickLook(): Promise<void> {
    const files = this.outside;
    if (this.looking || this.building || !files.length) {
      return;
    }
    this.looking = true;
    try {
      let changed: string | undefined;
      for (const f of files) {
        const t = await fs.promises.stat(f).then((st) => st.mtimeMs, () => -1);
        const was = this.seenTimes.get(f);
        this.seenTimes.set(f, t);
        if (was !== undefined && was !== t) {
          changed = changed ?? f;
        }
      }
      if (changed) {
        this.request('a file outside the folder changed');
      }
    } finally {
      this.looking = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) {
      clearTimeout(this.timer);
    }
    if (this.poll) {
      clearInterval(this.poll);
    }
    if (this.quick) {
      clearInterval(this.quick);
    }
    this.read.dispose();
    this.changed.dispose();
    for (const d of this.disposables) {
      d.dispose();
    }
  }
}

/** Whether a view counts time from now: a live sub-agent's running or quiet time, or how long a role has been idle. */
function showsAge(s: Snapshot): boolean {
  return [...s.roles, ...(s.subprojects ?? [])].some((r) => !!r.transcript?.subAgents.length || (r.activity === 'idle' && !!r.transcript?.lastActivity));
}

/** An error's text without the machine's folders, for the views. */
function scrub(text: string, folders: string[]): string {
  let out = text;
  for (const f of folders.filter((x) => x && x.length > 3)) {
    out = out.split(f).join('...');
  }
  return out;
}
