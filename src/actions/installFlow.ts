// The welcome view's Install ATRIO, Set up a project and Open the profile buttons
// (docs/requests/install-atrio-button.md). Every step shows what it will run and where before it runs, runs with
// no shell, and writes its output to the "ATRIO install" output panel, which is shown while it runs. Nothing here
// presses Enter in a Claude Code window: the entry command is the CEO's grant, so it is typed and left for him.

import * as path from 'path';
import { promises as fsp } from 'fs';
import * as vscode from 'vscode';
import { machinePaths } from '../data/gauge';
import { isProject } from '../data/project';
import { readSettings } from '../settings';
import {
  checkPrerequisites,
  entryCommand,
  hasInstallerCopy,
  installerSteps,
  installState,
  launchLine,
  InstallState,
  MARKER_GLOB,
  parseInstallResult,
  parsePluginList,
  PluginEntry,
  pluginInstallArgs,
  profilePath,
  profileState,
  Python,
  run,
  shown,
} from './install';

/** What the plugin README says ATRIO writes, shown before the CEO says yes (Claude Code's own details pane is skipped). */
const WRITES =
  'ATRIO acts only when you run one of its commands. When you run /atrio:atrio in a project, it writes, on your yes at the setup: ' +
  'the charter, the board, the three role skills, .claude/atrio.json and .claude/roleopt.json, a copy of the guard and the merge tool, ' +
  "and hooks in the project's .claude/settings.json and .claude/settings.local.json that run on every matching tool call in that project. " +
  'It also writes your private profile, ~/.claude/atrio/LOCAL.md, the first time. (From the plugin\'s README, "What ATRIO runs, writes and sends".)';

export class InstallFlow implements vscode.Disposable {
  private readonly out: vscode.OutputChannel;
  private busy = false;
  private watchers: vscode.Disposable[] = [];
  last: { state: InstallState; plugin?: PluginEntry } = { state: 'unknown' };

  constructor(private readonly log: vscode.OutputChannel) {
    this.out = vscode.window.createOutputChannel('ATRIO install');
  }

  dispose(): void {
    this.watchers.forEach((w) => w.dispose());
    this.out.dispose();
  }

  private claudeDir(): string {
    const s = readSettings();
    return machinePaths({ claudeConfigDir: s.claudeConfigDir, gaugeStateDir: s.gaugeStateDir }).claudeDir;
  }

  private line(s: string): void {
    this.out.appendLine(s);
  }

  /** Reads what is installed and sets the welcome view's context key `atrio.installState`. */
  async refresh(): Promise<InstallState> {
    if (!vscode.workspace.isTrusted) {
      await vscode.commands.executeCommand('setContext', 'atrio.installState', 'untrusted');
      return 'unknown';
    }
    const s = readSettings();
    const r = await run(s.claudeCommand, ['plugin', 'list', '--json'], { timeoutMs: 30_000 });
    const plugins = r.code === 0 ? parsePluginList(r.stdout) : undefined;
    if (!plugins) {
      this.log.appendLine(`[install] could not read the plugin list: ${r.error ?? `exit ${r.code}: ${r.stderr.trim().split(/\r?\n/)[0] ?? ''}`}`);
    }
    const name = s.installPlugin.split('@')[0];
    const state = installState(plugins, await hasInstallerCopy(this.claudeDir()), name);
    const plugin = plugins?.find((p) => p.id.split('@')[0] === name && p.scope !== 'session');
    this.last = { state, plugin };
    this.log.appendLine(`[install] ATRIO on this machine: ${state}${plugin ? ` (${plugin.id} ${plugin.version ?? ''})` : ''}`);
    await vscode.commands.executeCommand('setContext', 'atrio.installState', state);
    return state;
  }

  private refuseUntrusted(): boolean {
    if (!vscode.workspace.isTrusted) {
      void vscode.window.showWarningMessage('Trust this folder first: in a folder that is not trusted, ATRIO for VS Code runs no program and types into no terminal.');
      return true;
    }
    return false;
  }

  private async once<T>(f: () => Promise<T>): Promise<T | undefined> {
    if (this.busy) {
      void vscode.window.showInformationMessage('An install step is already running. Its output is in the "ATRIO install" panel.');
      return undefined;
    }
    this.busy = true;
    try {
      return await f();
    } finally {
      this.busy = false;
    }
  }

  // ---- Step 1: Install ATRIO ------------------------------------------------------------------------------------

  async install(): Promise<void> {
    if (this.refuseUntrusted()) {
      return;
    }
    await this.once(async () => {
      const state = await this.refresh();
      if (state === 'plugin') {
        void vscode.window.showInformationMessage(`ATRIO is installed as a Claude Code plugin (${this.last.plugin?.id ?? 'atrio'}, version ${this.last.plugin?.version ?? 'unknown'}). Next: Set up a project.`);
        return;
      }
      if (state === 'installer') {
        void vscode.window.showInformationMessage('ATRIO is installed with install.py. Next: Set up a project.');
        return;
      }
      if (state === 'both') {
        await this.explainBoth();
        return;
      }
      this.out.show(true);
      this.line(`--- Install ATRIO, ${new Date().toISOString()}`);
      this.line('Checking what ATRIO needs (the plugin README, "Before you install"):');
      const s = readSettings();
      const { checks, python } = await checkPrerequisites(s.claudeCommand);
      for (const c of checks) {
        this.line(`  ${c.ok ? 'ok     ' : 'MISSING'} ${c.name}: ${c.detail}`);
      }
      this.line('  (not checked) the model\'s context window, which VS Code cannot see: see ATRIO\'s docs/facts.md.');
      const missing = checks.filter((c) => !c.ok);
      if (missing.length) {
        void vscode.window.showWarningMessage(
          `ATRIO needs ${missing.map((m) => m.name).join(', ')} first. Nothing was installed.`,
          { modal: true, detail: missing.map((m) => `${m.name}: ${m.detail}`).join('\n') + '\n\nInstall these yourself, then press Install ATRIO again.' },
        );
        return;
      }
      const route = pluginInstallArgs({ plugin: s.installPlugin, marketplace: s.installMarketplace });
      if ('why' in route) {
        this.line(`The plugin route is not open: ${route.why}.`);
        const use = 'Use install.py';
        const got = await vscode.window.showInformationMessage(
          "ATRIO's Claude Code plugin can't be installed from here yet.",
          { modal: true, detail: `Reason: ${route.why}.\n\nYou can install ATRIO with its installer, install.py, as its README says: clone ATRIO, then run the installer. Each step is shown before it runs.` },
          use,
        );
        if (got === use && python) {
          await this.installer(python);
        }
        return;
      }
      await this.installPlugin(s.claudeCommand, route.args);
    });
  }

  private async explainBoth(): Promise<void> {
    const copy = 'Copy the command';
    const got = await vscode.window.showWarningMessage(
      'ATRIO is installed twice: as a Claude Code plugin and with install.py.',
      {
        modal: true,
        detail:
          'The plugin\'s README: "Use one or the other. With both, you have /atrio and /atrio:atrio side by side, from two copies that may be different releases." ' +
          'To keep the plugin, run this in your ATRIO checkout: <python> install.py --uninstall. It removes the installer\'s links only; your profile and your projects stay.',
      },
      copy,
    );
    if (got === copy) {
      await vscode.env.clipboard.writeText('python install.py --uninstall');
    }
  }

  private async installPlugin(claude: string, args: string[]): Promise<void> {
    const cmd = shown(claude, args);
    const go = 'Install';
    const got = await vscode.window.showInformationMessage(
      'Install ATRIO as a Claude Code plugin?',
      { modal: true, detail: `This runs:\n${cmd}\n\nIt installs for you, in every project on this machine (user scope).\n\n${WRITES}` },
      go,
    );
    if (got !== go) {
      this.line('Not installed: you closed the question.');
      return;
    }
    this.line(`$ ${cmd}`);
    const r = await run(claude, args, { timeoutMs: 10 * 60_000, onData: (d) => this.out.append(d) });
    const result = parseInstallResult(r.stdout);
    if (r.error) {
      this.line(`Could not run it: ${r.error}`);
    } else if (result) {
      this.line(`${result.ok ? 'Done' : 'Failed'}: ${result.message}${result.failureCode ? ` (${result.failureCode})` : ''}`);
    } else {
      this.line(`It ended with code ${r.code}. ${r.stderr.trim().split(/\r?\n/)[0] ?? ''}`);
    }
    // Believe the plugin list, not the command's own word.
    const state = await this.refresh();
    if (state === 'plugin' || state === 'both') {
      this.line(`ATRIO is installed: ${this.last.plugin?.id} ${this.last.plugin?.version ?? ''}. Start a new Claude Code session, or run /reload-plugins in an open one.`);
      void vscode.window.showInformationMessage(`ATRIO installed (plugin, version ${this.last.plugin?.version ?? 'unknown'}). Next: Set up a project.`);
    } else {
      void vscode.window.showWarningMessage('ATRIO was not installed. The reason is in the "ATRIO install" panel.');
    }
  }

  /** The fallback: ATRIO's README, "Quick start": clone, then install.py, with the plan shown first (--dry-run). */
  private async installer(py: Python): Promise<void> {
    const picked = await vscode.window.showOpenDialog({
      canSelectFolders: true,
      canSelectFiles: false,
      canSelectMany: false,
      openLabel: 'Put ATRIO here',
      title: 'Choose the folder for the ATRIO checkout (a folder named atrio goes inside it)',
    });
    const parent = picked?.[0]?.fsPath;
    if (!parent) {
      this.line('Not installed: no folder was chosen.');
      return;
    }
    const cloneDir = path.join(parent, 'atrio');
    const steps = installerSteps(cloneDir, py);
    const have = await fsp.access(path.join(cloneDir, 'install.py')).then(() => true, () => false);
    if (!have) {
      const go = 'Clone ATRIO';
      const ok = await vscode.window.showInformationMessage('Clone ATRIO?', { modal: true, detail: `This runs:\n${shown('git', steps.clone)}\n\nNothing else changes yet. The installer's plan is shown next.` }, go);
      if (ok !== go) {
        return;
      }
      this.line(`$ ${shown('git', steps.clone)}`);
      const c = await run('git', steps.clone, { timeoutMs: 10 * 60_000, onData: (d) => this.out.append(d) });
      if (c.code !== 0) {
        this.line(`The clone failed${c.error ? `: ${c.error}` : ` with code ${c.code}`}. Nothing was installed.`);
        void vscode.window.showWarningMessage('The clone failed. The reason is in the "ATRIO install" panel.');
        return;
      }
    } else {
      this.line(`Using the checkout already at ${cloneDir}. (To take a newer release: git pull --tags there first.)`);
    }
    this.line(`$ ${shown(py.command, steps.dryRun)}`);
    const plan = await run(py.command, steps.dryRun, { cwd: cloneDir, timeoutMs: 3 * 60_000, onData: (d) => this.out.append(d) });
    if (plan.code !== 0) {
      this.line(`The installer's check failed with code ${plan.code}${plan.error ? `: ${plan.error}` : ''}. Nothing was installed.`);
      void vscode.window.showWarningMessage('The installer\'s check failed, so nothing was installed. Its output is in the "ATRIO install" panel.');
      return;
    }
    const go = 'Run the installer';
    const ok = await vscode.window.showInformationMessage(
      'The installer\'s plan is in the "ATRIO install" panel. Run it?',
      { modal: true, detail: `This runs:\n${shown(py.command, steps.install)}\n\nIt links a release of ATRIO's skills into Claude Code's config folder and creates your private profile if you have none. It never edits an existing profile, settings or hooks.` },
      go,
    );
    if (ok !== go) {
      this.line('Not installed: you closed the question after the plan.');
      return;
    }
    this.line(`$ ${shown(py.command, steps.install)}`);
    const r = await run(py.command, steps.install, { cwd: cloneDir, timeoutMs: 5 * 60_000, onData: (d) => this.out.append(d) });
    await this.refresh();
    if (r.code === 0) {
      const open = 'Open the profile';
      const got = await vscode.window.showInformationMessage(
        'ATRIO is installed with install.py. Fill in your profile\'s <...> placeholders (the models and the launch lines) before you set up a project.',
        open,
      );
      if (got === open) {
        await this.openProfile();
      }
    } else {
      void vscode.window.showWarningMessage('The installer did not finish. Its output, and what to do, are in the "ATRIO install" panel.');
    }
  }

  // ---- The profile ------------------------------------------------------------------------------------------------

  async openProfile(): Promise<void> {
    const file = profilePath(this.claudeDir());
    const p = await profileState(this.claudeDir());
    if (p.kind === 'missing') {
      void vscode.window.showInformationMessage(
        `There is no profile yet (${file}). The plugin's /atrio:atrio creates it on its first run; install.py creates it when it installs.`,
      );
      return;
    }
    const doc = await vscode.workspace.openTextDocument(vscode.Uri.file(file));
    await vscode.window.showTextDocument(doc);
    if (p.kind === 'placeholders') {
      void vscode.window.showInformationMessage(`Replace the ${p.left.length} <...> placeholders, such as ${p.left.slice(0, 2).join(' and ')}: they are your choices, so the panel does not fill them in.`);
    }
  }

  // ---- Step 2: Set up a project -----------------------------------------------------------------------------------

  async setupProject(): Promise<void> {
    if (this.refuseUntrusted()) {
      return;
    }
    await this.once(async () => {
      const state = await this.refresh();
      const entry = entryCommand(state);
      if (state === 'both') {
        await this.explainBoth();
        return;
      }
      if (!entry) {
        const install = 'Install ATRIO';
        if ((await vscode.window.showInformationMessage('Install ATRIO first: Claude Code shows no ATRIO plugin, and install.py has not installed it.', install)) === install) {
          setTimeout(() => void this.install(), 0);
        }
        return;
      }
      if (state === 'installer') {
        const p = await profileState(this.claudeDir());
        if (p.kind !== 'ready') {
          const open = 'Open the profile';
          const got = await vscode.window.showWarningMessage(
            p.kind === 'missing' ? 'Your ATRIO profile is missing. Run install.py again to create it.' : `Fill in your ATRIO profile first: it still has ${p.left.length} <...> placeholders (the models and the launch lines).`,
            open,
          );
          if (got === open) {
            await this.openProfile();
          }
          return;
        }
      }
      const root = await this.pickRepository();
      if (!root) {
        return;
      }
      await this.openWindow(root.dir, entry, root.note);
    });
  }

  private async pickRepository(): Promise<{ dir: string; note: string } | undefined> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const other = 'Choose another folder...';
    let dir: string | undefined;
    if (folders.length) {
      const got = await vscode.window.showQuickPick(
        [...folders.map((f) => ({ label: f.name, detail: f.uri.fsPath, dir: f.uri.fsPath })), { label: other, detail: '', dir: '' }],
        { title: 'Which repository should ATRIO set up?' },
      );
      if (!got) {
        return undefined;
      }
      dir = got.dir || undefined;
    }
    if (!dir) {
      const picked = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Set up ATRIO here', title: 'Choose the repository to set up' });
      dir = picked?.[0]?.fsPath;
    }
    if (!dir) {
      return undefined;
    }
    const top = await run('git', ['-C', dir, 'rev-parse', '--show-toplevel']);
    const notes: string[] = [];
    if (top.code === 0 && top.stdout.trim()) {
      dir = path.normalize(top.stdout.trim());
    } else {
      notes.push('This folder is not a Git repository: ATRIO runs git init there and makes an empty first commit, on your yes.');
    }
    if (await isProject(dir)) {
      notes.push('ATRIO is already set up here: the entry command audits it, or upgrades it to the installed release.');
    }
    return { dir, note: notes.join(' ') };
  }

  private async openWindow(dir: string, entry: string, note: string): Promise<void> {
    const s = readSettings();
    const go = 'Open the window';
    const got = await vscode.window.showInformationMessage(
      `Open Claude Code in ${path.basename(dir)} with ${entry} typed?`,
      {
        modal: true,
        detail:
          `A terminal opens in ${dir} and starts '${s.claudeCommand}'. Then ${entry} is typed into its prompt and nothing is sent: you press Enter. ` +
          `Typing it yourself is how you grant the setup its authority, and it stops for your answers along the way (what P0 to P3 mean, a one-page go, the go to arm the guards).` +
          (note ? `\n\n${note}` : ''),
      },
      go,
    );
    if (got !== go) {
      return;
    }
    const term = vscode.window.createTerminal({ name: `ATRIO setup: ${path.basename(dir)}`, cwd: dir });
    term.show();
    term.sendText(launchLine(s.claudeCommand), true);
    await vscode.env.clipboard.writeText(entry);
    this.log.appendLine(`[install] set-up window opened in ${dir}; ${entry} typed after ${s.installTypeDelaySeconds} s, not sent`);
    setTimeout(() => term.sendText(entry, false), s.installTypeDelaySeconds * 1000);
    void vscode.window.showInformationMessage(`${entry} is typed in the Claude Code prompt once it has started. If it is not there, paste it (it is on the clipboard). Press Enter to start the setup.`);
    this.watch(dir);
  }

  /** Offers to show the project once the setup has written ATRIO's markers there. Today the panel looks again only when the window's folders change. */
  private watch(dir: string): void {
    const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(dir), MARKER_GLOB));
    let offered = false;
    const offer = async () => {
      if (offered) {
        return;
      }
      offered = true;
      dispose();
      const now = 'Reload the window';
      if ((await vscode.window.showInformationMessage(`${path.basename(dir)} is now an ATRIO project. The panel shows it after a reload.`, now)) === now) {
        void vscode.commands.executeCommand('workbench.action.reloadWindow');
      }
    };
    const sub = w.onDidCreate(offer);
    const timer = setTimeout(() => dispose(), 3 * 60 * 60_000);
    const dispose = () => {
      clearTimeout(timer);
      sub.dispose();
      w.dispose();
      this.watchers = this.watchers.filter((x) => x !== d);
    };
    const d = { dispose };
    this.watchers.push(d);
  }
}
