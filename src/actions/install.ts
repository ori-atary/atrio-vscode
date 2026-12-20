// Install ATRIO and set up a project from the welcome view (docs/requests/install-atrio-button.md, on the branch
// design/install-atrio-button). This file holds the parts that need no VS Code: reading what is installed, checking
// the prerequisites, the profile's placeholders, and the commands to run. installFlow.ts asks the CEO and runs them.
//
// The plugin is ATRIO; this extension is the view. Nothing here copies ATRIO's files or edits its profile: the
// plugin is installed the way Claude Code installs plugins (`claude plugin install`), and install.py is run as its
// README says.

import { spawn } from 'child_process';
import { promises as fsp } from 'fs';
import * as path from 'path';
import { MARKERS } from '../data/project';

/** What `claude plugin list --json` and the config folder say about ATRIO on this machine. */
export type InstallState = 'plugin' | 'installer' | 'both' | 'none' | 'unknown';

export interface PluginEntry {
  id: string;
  version?: string;
  scope?: string;
  enabled?: boolean;
}

/**
 * The installed plugins from `claude plugin list --json`: "an array with one object per installation", each with
 * `id`, `version`, `scope` and `enabled` (Claude Code's plugin commands reference). Anything else is an empty list.
 */
export function parsePluginList(stdout: string): PluginEntry[] {
  const text = stdout.trim();
  const start = text.indexOf('[');
  if (start < 0) {
    return [];
  }
  let data: unknown;
  try {
    data = JSON.parse(text.slice(start));
  } catch {
    return [];
  }
  if (!Array.isArray(data)) {
    return [];
  }
  return data
    .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string')
    .map((x) => ({
      id: String(x.id),
      version: typeof x.version === 'string' ? x.version : undefined,
      scope: typeof x.scope === 'string' ? x.scope : undefined,
      enabled: typeof x.enabled === 'boolean' ? x.enabled : undefined,
    }));
}

/** ATRIO's plugin among the installed ones: the plugin named `name`, from any marketplace (`atrio@...`). */
export function findAtrio(entries: PluginEntry[], name = 'atrio'): PluginEntry | undefined {
  // A plugin loaded for one session (`--plugin-dir`) is not an install.
  const mine = entries.filter((e) => e.id.split('@')[0] === name && e.scope !== 'session');
  return mine.find((e) => e.enabled !== false) ?? mine[0];
}

/** The four cases the welcome view shows. `plugins` undefined means the list could not be read. */
export function installState(plugins: PluginEntry[] | undefined, installerCopy: boolean, name = 'atrio'): InstallState {
  const plugin = plugins ? findAtrio(plugins, name) : undefined;
  const hasPlugin = !!plugin && plugin.enabled !== false;
  if (hasPlugin && installerCopy) {
    return 'both';
  }
  if (hasPlugin) {
    return 'plugin';
  }
  if (installerCopy) {
    return 'installer';
  }
  return plugins ? 'none' : 'unknown';
}

/** The entry command for each way ATRIO is installed. As a plugin skill it is namespaced (the plugin's README). */
export function entryCommand(state: InstallState): string | undefined {
  if (state === 'plugin') {
    return '/atrio:atrio';
  }
  if (state === 'installer') {
    return '/atrio';
  }
  return undefined;
}

/** install.py links the entry skill into `<config>/skills/atrio` (a junction on Windows, a symbolic link elsewhere). */
export async function hasInstallerCopy(claudeDir: string): Promise<boolean> {
  try {
    await fsp.lstat(path.join(claudeDir, 'skills', 'atrio'));
    return true;
  } catch {
    return false;
  }
}

/** The private installation profile both routes end in. The skills read it from the home config folder. */
export function profilePath(claudeDir: string): string {
  return path.join(claudeDir, 'atrio', 'LOCAL.md');
}

/** The example profile marks what the CEO fills in as `<...>`, such as `<model id>`. */
export function placeholders(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/<([a-z][a-z0-9 ,./()'-]{1,60})>/gi)) {
    if (!out.includes(m[0])) {
      out.push(m[0]);
    }
  }
  return out;
}

export type ProfileState = { kind: 'missing' } | { kind: 'placeholders'; left: string[] } | { kind: 'ready' };

export async function profileState(claudeDir: string): Promise<ProfileState> {
  let text: string;
  try {
    text = await fsp.readFile(profilePath(claudeDir), 'utf8');
  } catch {
    return { kind: 'missing' };
  }
  const left = placeholders(text);
  return left.length ? { kind: 'placeholders', left } : { kind: 'ready' };
}

// ---- Versions and prerequisites -------------------------------------------------------------------------------

/** The first dotted version in a tool's `--version` line, as numbers. */
export function parseVersion(text: string): number[] | undefined {
  const m = /(\d+)\.(\d+)(?:\.(\d+))?/.exec(text);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : undefined;
}

export function atLeast(v: number[], min: number[]): boolean {
  for (let i = 0; i < Math.max(v.length, min.length); i++) {
    const a = v[i] ?? 0;
    const b = min[i] ?? 0;
    if (a !== b) {
      return a > b;
    }
  }
  return true;
}

/**
 * The plugin README's "Before you install": Claude Code 2.1.340 or later, Git (and on Windows, Git for Windows,
 * whose Git Bash runs the hooks), Python 3.13 or later. Kept here in one place so a change in ATRIO is one edit.
 */
export const MIN = { claude: [2, 1, 340], python: [3, 13, 0] };

export interface Check {
  name: string;
  ok: boolean;
  /** What was found, or why it was not, in words. */
  detail: string;
}

export interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
  /** Set when the program could not be started at all. */
  error?: string;
}

/** Runs a program with no shell and a time limit, and gives back its output. Never throws. */
export function run(command: string, args: string[], opts: { cwd?: string; timeoutMs?: number; onData?: (s: string) => void } = {}): Promise<Run> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { cwd: opts.cwd, shell: false, windowsHide: true, env: { ...process.env } });
    } catch (e) {
      resolve({ code: null, stdout: '', stderr: '', error: (e as Error).message });
      return;
    }
    let stdout = '';
    let stderr = '';
    let done = false;
    const finish = (r: Run) => {
      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve(r);
      }
    };
    const timer = setTimeout(() => {
      child.kill();
      finish({ code: null, stdout, stderr, error: `no answer in ${Math.round((opts.timeoutMs ?? 20_000) / 1000)} seconds` });
    }, opts.timeoutMs ?? 20_000);
    child.stdout.on('data', (d: Buffer) => {
      const s = d.toString('utf8');
      stdout = (stdout + s).slice(-256 * 1024);
      opts.onData?.(s);
    });
    child.stderr.on('data', (d: Buffer) => {
      const s = d.toString('utf8');
      stderr = (stderr + s).slice(-64 * 1024);
      opts.onData?.(s);
    });
    child.on('error', (e) => finish({ code: null, stdout, stderr, error: (e as NodeJS.ErrnoException).message }));
    child.on('close', (code) => finish({ code, stdout, stderr }));
  });
}

export type Runner = (command: string, args: string[], opts?: { cwd?: string; timeoutMs?: number; onData?: (s: string) => void }) => Promise<Run>;

/** The Python to run install.py and ATRIO's scripts with: the first candidate that is 3.13 or later. */
export interface Python {
  command: string;
  args: string[];
  version: string;
}

export function pythonCandidates(platform: NodeJS.Platform = process.platform): Python[] {
  const c: Python[] = [
    { command: 'python3', args: [], version: '' },
    { command: 'python', args: [], version: '' },
  ];
  return platform === 'win32' ? [{ command: 'py', args: ['-3.13'], version: '' }, ...c] : c;
}

export async function findPython(runner: Runner = run, platform: NodeJS.Platform = process.platform): Promise<{ python?: Python; seen: string[] }> {
  const seen: string[] = [];
  for (const p of pythonCandidates(platform)) {
    const r = await runner(p.command, [...p.args, '--version']);
    const v = parseVersion(`${r.stdout} ${r.stderr}`);
    const label = [p.command, ...p.args].join(' ');
    if (!v) {
      seen.push(`${label}: not found`);
      continue;
    }
    const version = v.join('.');
    if (atLeast(v, MIN.python)) {
      return { python: { ...p, version }, seen };
    }
    seen.push(`${label}: ${version}`);
  }
  return { seen };
}

/** Git Bash beside the git that is found: `git --exec-path` is `<git>/mingw64/libexec/git-core` in Git for Windows. */
export function gitBashFrom(execPath: string): string | undefined {
  const p = execPath.trim().replace(/[\\/]+$/, '');
  const m = /^(.*)[\\/]mingw(?:32|64)[\\/]libexec[\\/]git-core$/i.exec(p);
  return m ? path.win32.join(m[1], 'bin', 'bash.exe') : undefined;
}

/** Checks the prerequisites and says, for each, what was found. Installs nothing. */
export async function checkPrerequisites(
  claudeCommand: string,
  opts: { runner?: Runner; platform?: NodeJS.Platform; exists?: (p: string) => Promise<boolean> } = {},
): Promise<{ checks: Check[]; python?: Python }> {
  const runner = opts.runner ?? run;
  const platform = opts.platform ?? process.platform;
  const exists = opts.exists ?? (async (p: string) => fsp.access(p).then(() => true, () => false));
  const checks: Check[] = [];

  const c = await runner(claudeCommand, ['--version']);
  const cv = parseVersion(c.stdout);
  if (!cv) {
    checks.push({ name: 'Claude Code', ok: false, detail: c.error ? `'${claudeCommand}' did not start (${c.error}). Set atrio.claudeCommand to its full path.` : `'${claudeCommand} --version' gave no version.` });
  } else {
    const ok = atLeast(cv, MIN.claude);
    checks.push({ name: 'Claude Code', ok, detail: ok ? `${cv.join('.')}` : `${cv.join('.')} found: ATRIO needs ${MIN.claude.join('.')} or later` });
  }

  const g = await runner('git', ['--version']);
  const gv = parseVersion(g.stdout);
  checks.push({ name: 'Git', ok: !!gv, detail: gv ? gv.join('.') : 'not found' });

  if (platform === 'win32') {
    let bash: string | undefined;
    if (gv) {
      const e = await runner('git', ['--exec-path']);
      bash = gitBashFrom(e.stdout);
    }
    const ok = !!bash && (await exists(bash));
    checks.push({ name: 'Git Bash', ok, detail: ok ? (bash as string) : 'not found beside git: ATRIO\'s hooks run in Git for Windows\' Git Bash' });
  }

  const py = await findPython(runner, platform);
  checks.push({
    name: 'Python',
    ok: !!py.python,
    detail: py.python ? `${[py.python.command, ...py.python.args].join(' ')} ${py.python.version}` : `none 3.13 or later (${py.seen.join('; ') || 'none found'})`,
  });
  return { checks, python: py.python };
}

// ---- The install route ------------------------------------------------------------------------------------------

/**
 * Where the plugin is offered. `plugin` is the plugin's name, or a full `name@marketplace` id once it is listed in a
 * marketplace Claude Code already knows (such as Anthropic's directory). `marketplace` is a marketplace source
 * (`owner/repo`, a git URL or a local path) to add and install from in one step.
 */
export interface Route {
  plugin: string;
  marketplace: string;
}

/** The `claude plugin install` arguments for a route, or why there is no plugin route yet. */
export function pluginInstallArgs(route: Route): { args: string[] } | { why: string } {
  const plugin = route.plugin.trim();
  const market = route.marketplace.trim();
  if (!/^[a-z0-9][a-z0-9._-]*(@[a-z0-9][a-z0-9._-]*)?$/i.test(plugin)) {
    return { why: `'${plugin}' is not a plugin name` };
  }
  if (plugin.includes('@')) {
    return { args: ['plugin', 'install', plugin, '--json'] };
  }
  if (!market) {
    return { why: 'no marketplace offers ATRIO\'s plugin yet (atrio.install.marketplace is empty)' };
  }
  if (market.startsWith('-')) {
    return { why: `'${market}' is not a marketplace source` };
  }
  return { args: ['plugin', 'install', plugin, '--marketplace', market, '--json'] };
}

/**
 * `--json` puts "one JSON object on the last line of stdout" with `command`, `outcome` (`ok` or `failed`) and
 * `message` (Claude Code's plugin commands reference). Undefined when there is no such line, as after a usage error.
 */
export function parseInstallResult(stdout: string): { ok: boolean; message: string; failureCode?: string } | undefined {
  const last = stdout.trim().split(/\r?\n/).pop()?.trim() ?? '';
  if (!last.startsWith('{')) {
    return undefined;
  }
  try {
    const o = JSON.parse(last) as Record<string, unknown>;
    return {
      ok: o.outcome === 'ok',
      message: typeof o.message === 'string' ? o.message : '',
      failureCode: typeof o.failureCode === 'string' ? o.failureCode : undefined,
    };
  } catch {
    return undefined;
  }
}

/** ATRIO's README, "Quick start": clone, then run the installer with the Python you want the tools to use. */
export const ATRIO_REPO = 'https://github.com/ori-atary/atrio.git';

export function installerSteps(cloneDir: string, py: Python): { clone: string[]; dryRun: string[]; install: string[] } {
  const script = path.join(cloneDir, 'install.py');
  return {
    clone: ['clone', ATRIO_REPO, cloneDir],
    dryRun: [...py.args, script, '--dry-run'],
    install: [...py.args, script],
  };
}

/** A command line as the CEO reads it before saying yes. */
export function shown(command: string, args: string[]): string {
  return [command, ...args].map((a) => (/[\s"']/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(' ');
}

/** The markers the panel takes as an ATRIO project, as one watcher pattern. */
export const MARKER_GLOB = `{${MARKERS.join(',')}}`;

/** The line that starts Claude Code in the new terminal: quoted only when the command holds a space. */
export function launchLine(command: string, platform: NodeJS.Platform = process.platform): string {
  if (!/\s/.test(command)) {
    return command;
  }
  return platform === 'win32' ? `& "${command}"` : `"${command.replace(/"/g, '\\"')}"`;
}
