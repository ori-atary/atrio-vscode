// The Team Leads of the sub-projects: each has a repository of its own, beside the project's folder, and no seat file
// and no gauge. The board's front page names them in its "Sub-projects" table. A window is found by matching, so what
// is said about it is inferred and marked so. Nothing outside the project is read unless the caller allows it, and no
// absolute path leaves this file in what it returns.

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { writingNow } from '../actions/stepRules';
import { readStateFile } from './board';
import { isRecord, listDir, readTail, readText, statOrNull, str } from './fsutil';
import { agoText } from './gauge';
import { findSection, firstSentence, plain, tables } from './markdown';
import { busy } from './phase';
import { noFullPaths, usageTokens } from './subagents';
import { readTranscriptView, TAIL_BYTES } from './transcripts';
import { Source, SubProject, TranscriptView } from './types';

/** A session that was started with a command names it within this much of the file's start. */
export const COMMAND_HEAD_BYTES = 256 * 1024;
/** A session written within this is an active window; an idle one quiet longer says when it last wrote. */
export const QUIET_MINUTES = 30;
const MAX_ROWS = 20;

/** Claude Code's own commands: any window may have typed one, so none of them marks a Team Lead's window. */
const BUILT_IN = new Set(
  (
    'add-dir agents autocompact bashes branch btw bug chrome clear color compact config context copy cost desktop diff doctor ' +
    'effort exit export extra-usage fast feedback fork help hooks ide init insights install-github-app install-slack-app ' +
    'keybindings login logout mcp memory mobile model output-style passes permissions plan plugin pr-comments privacy-settings ' +
    'quit release-notes reload-plugins remote-control remote-env rename resume review rewind sandbox security-review skills ' +
    'stats status statusline tag tasks teleport terminal-setup theme upgrade usage usage-credits vim voice'
  ).split(' '),
);
const BOARD = 'board/BOARD.md';

export interface SubProjectRow {
  name: string;
  /** Only a name that can be one folder's name. */
  repository?: string;
  command?: string;
  /** The row's command is one of Claude Code's own, so it is not taken as the Team Lead's. */
  builtIn?: string;
  /** The row names a repository that is not a plain folder name. */
  badRepository?: boolean;
  src: Source;
}

/** A repository name that may touch a path: letters, digits, dot, hyphen, underscore, and not "." or "..". */
export function plainRepository(name: string): boolean {
  return /^[A-Za-z0-9._-]{1,100}$/.test(name) && name !== '.' && name !== '..';
}

/** The rows of the "Sub-projects" table of the board's front page. No section or no table: an empty list. */
export function parseSubProjects(text: string): SubProjectRow[] {
  const section = findSection(text, /^Sub-?projects\b/i);
  if (!section) {
    return [];
  }
  const first = section.body[0]?.line ?? 0;
  for (const t of tables(section.body.map((l) => l.text).join('\n'))) {
    const head = t.header.map((h) => plain(h).toLowerCase());
    const command = head.findIndex((h) => /command/.test(h));
    const repo = head.findIndex((h, i) => i !== command && /^repo/.test(h));
    const name = head.findIndex((h, i) => i !== command && i !== repo && /sub-?project|^name\b/.test(h));
    if (repo < 0 && command < 0) {
      continue;
    }
    const out: SubProjectRow[] = [];
    for (const row of t.rows) {
      const cell = (i: number) => (i < 0 ? '' : plain(row.cells[i] ?? '', 120).trim());
      const written = cell(repo);
      const repository = plainRepository(written) ? written : undefined;
      const label = cell(name) || repository;
      if (!label) {
        continue;
      }
      // The command as it is typed: the first "/name" in the cell, not a part of a longer path.
      const typed = /(?:^|[\s(])(\/[A-Za-z0-9][A-Za-z0-9._:-]{0,79})(?=$|[\s),;.])/.exec(cell(command))?.[1]?.replace(/[.:]+$/, '');
      const builtIn = typed && BUILT_IN.has(typed.slice(1).toLowerCase()) ? typed : undefined;
      out.push({
        name: label,
        repository,
        command: builtIn ? undefined : typed,
        builtIn,
        badRepository: written && !repository ? true : undefined,
        src: { file: BOARD, line: first + row.line - 1 },
      });
    }
    return out.slice(0, MAX_ROWS);
  }
  return [];
}

// Windows paths compare without case: the drive letter comes in either.
const fold = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s);

/** The folder beside the project's own with exactly this name, or 'link' when that entry leads to another place. */
export async function siblingFolder(root: string, repository: string): Promise<string | 'link' | undefined> {
  if (!plainRepository(repository)) {
    return undefined;
  }
  const parent = path.dirname(path.resolve(root));
  if (!(await listDir(parent)).includes(repository)) {
    return undefined;
  }
  const folder = path.join(parent, repository);
  try {
    const link = (await fs.promises.lstat(folder)).isSymbolicLink();
    if (link || fold(await fs.promises.realpath(folder)) !== fold(path.join(await fs.promises.realpath(parent), repository))) {
      return 'link';
    }
  } catch {
    return undefined;
  }
  return (await statOrNull(folder))?.isDirectory() ? folder : undefined;
}

/** Claude Code's name for a folder's transcripts: every character that is not a letter or a digit becomes "-". */
export function folderSlug(folder: string): string {
  return folder.replace(/[^A-Za-z0-9]/g, '-');
}

/** A long folder name is cut by Claude Code at this length, with a hash added. */
const SLUG_CUT = 200;

/**
 * Whether a folder under <claude>/projects can be this folder's. Only a first sieve: two folders can share a slug
 * ("a-b" and "a_b"), so the session's own `cwd` decides (commandIn below).
 */
export function slugMatches(dirName: string, folder: string): boolean {
  const slug = fold(folderSlug(folder));
  const name = fold(dirName);
  return slug.length <= SLUG_CUT ? name === slug : name.startsWith(slug.slice(0, SLUG_CUT) + '-');
}

interface Command {
  name: string;
  cwd: string;
  at?: number;
}

/**
 * The commands the user started in this text's lines. Only the user's own entry counts: a user line whose text opens
 * with Claude Code's command tags. The same words in a prompt, a tool's result, a summary, an attachment or a tool
 * definition do not open a user's own message that way.
 */
export function commandsIn(text: string): Command[] {
  const out: Command[] = [];
  for (const raw of text.split('\n')) {
    if (!raw.includes('<command-name>')) {
      continue;
    }
    let rec: unknown;
    try {
      rec = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!isRecord(rec) || rec.type !== 'user' || rec.isSidechain === true || rec.isMeta === true || rec.isCompactSummary === true || !isRecord(rec.message)) {
      continue;
    }
    const content = rec.message.content;
    const texts = typeof content === 'string' ? [content] : Array.isArray(content) ? content.map((b) => (isRecord(b) && b.type === 'text' ? str(b.text) ?? '' : '')) : [];
    for (const t of texts) {
      const name = /^\s*<command-(?:name|message)>/.test(t) ? /<command-name>([^<\n]{1,100})<\/command-name>/.exec(t)?.[1]?.trim() : undefined;
      const cwd = str(rec.cwd);
      if (name && cwd) {
        const at = Date.parse(str(rec.timestamp) ?? '');
        out.push({ name, cwd, at: Number.isNaN(at) ? undefined : at });
      }
    }
  }
  return out;
}

interface Scan {
  commands: Command[];
  /** Where a session line in the text says it ran. */
  cwd?: string;
}

function scan(text: string): Scan {
  let cwd: string | undefined;
  for (const raw of text.split('\n')) {
    if (!raw.includes('"cwd"')) {
      continue;
    }
    try {
      const rec = JSON.parse(raw) as unknown;
      cwd = isRecord(rec) ? str(rec.cwd) : undefined;
    } catch {
      continue;
    }
    if (cwd) {
      break;
    }
  }
  return { commands: commandsIn(text), cwd };
}

// A transcript only grows, so its head is read once it is whole, and again only while it is shorter than that.
const heads = new Map<string, Scan & { size: number }>();

/** For tests: forget what was read; `headReads` counts the reading. */
export const windowCache = {
  headReads: 0,
  reset(): void {
    heads.clear();
    contexts.clear();
    this.headReads = 0;
  },
};

async function readRange(file: string, start: number, length: number): Promise<Buffer> {
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(file, 'r');
    const buf = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buf, 0, length, start);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function headScan(file: string, size: number): Promise<Scan> {
  const had = heads.get(file);
  if (had && size >= had.size && (size === had.size || had.size >= COMMAND_HEAD_BYTES)) {
    return had;
  }
  try {
    const buf = await readRange(file, 0, Math.min(size, COMMAND_HEAD_BYTES));
    windowCache.headReads++;
    const found = { ...scan(buf.toString('utf8')), size };
    heads.set(file, found);
    return found;
  } catch {
    return { commands: [] };
  }
}

export interface SessionWindow {
  sessionId: string;
  file: string;
  /** When its command was typed. */
  startedAt: number;
  /** When it was last written. */
  writtenAt: number;
}

export interface Search {
  window?: SessionWindow;
  /** How many sessions of the folder's name had their start read. */
  starts: number;
  /** A session that ran in this folder was written lately, and it was not found to hold the command. */
  otherActive: boolean;
  /**
   * The window is quiet and another session that ran in this folder was written after it: 'active' when that one was
   * written lately. Which of the two is the Team Lead's is then not known.
   */
  newer?: 'active' | 'written';
  /** That later session was started with the same command. */
  newerSame?: boolean;
}

/**
 * The window of a folder's Team Lead: of the sessions that ran in exactly this folder and in which the command was
 * found, the one where it is latest. The command is looked for at a session's start only.
 */
export async function searchWindows(claudeDir: string, folder: string, command: string, now: number): Promise<Search> {
  const real = await fs.promises.realpath(folder).catch(() => folder);
  const folders = [...new Set([path.resolve(folder), real])];
  const same = new Set(folders.map((f) => fold(path.resolve(f))));
  const inFolder = (cwd: string) => same.has(fold(path.resolve(cwd)));
  const projects = path.join(claudeDir, 'projects');
  const files: { file: string; sessionId: string; mtimeMs: number; size: number }[] = [];
  for (const dir of await listDir(projects)) {
    if (!folders.some((f) => slugMatches(dir, f))) {
      continue;
    }
    for (const name of await listDir(path.join(projects, dir))) {
      const sessionId = /^([A-Za-z0-9-]{8,80})\.jsonl$/.exec(name)?.[1];
      if (!sessionId) {
        continue;
      }
      const file = path.join(projects, dir, name);
      const st = await statOrNull(file);
      if (st?.isFile()) {
        files.push({ file, sessionId, mtimeMs: st.mtimeMs, size: st.size });
      }
    }
  }
  const out: Search = { starts: 0, otherActive: false };
  const here: { file: string; mtimeMs: number; started: boolean }[] = [];
  // Last written first: a file last written before the best so far cannot hold a later command.
  for (const f of files.sort((a, b) => b.mtimeMs - a.mtimeMs)) {
    if (out.window && f.mtimeMs < out.window.startedAt) {
      break;
    }
    const head = await headScan(f.file, f.size);
    out.starts++;
    const hits = head.commands.filter((c) => c.name === command && inFolder(c.cwd));
    const ranHere = hits.length > 0 || (!!head.cwd && inFolder(head.cwd));
    if (ranHere) {
      here.push({ file: f.file, mtimeMs: f.mtimeMs, started: hits.length > 0 });
    }
    if (!hits.length) {
      if (now - f.mtimeMs < QUIET_MINUTES * 60_000 && ranHere) {
        out.otherActive = true;
      }
      continue;
    }
    const startedAt = Math.max(...hits.map((c) => c.at ?? f.mtimeMs));
    if (!out.window || startedAt > out.window.startedAt) {
      out.window = { sessionId: f.sessionId, file: f.file, startedAt, writtenAt: f.mtimeMs };
    }
  }
  const chosen = out.window;
  if (chosen && now - chosen.writtenAt >= QUIET_MINUTES * 60_000) {
    // Sessions written after the chosen one are all read before the loop can stop.
    const active = (at: number) => now - at < QUIET_MINUTES * 60_000;
    const later = here.filter((f) => f.file !== chosen.file && f.mtimeMs > chosen.writtenAt);
    if (later.length) {
      out.newer = later.some((f) => active(f.mtimeMs)) ? 'active' : 'written';
      // Said of the same command only where such a window is as live as the word above says.
      out.newerSame = later.some((f) => f.started && (out.newer === 'written' || active(f.mtimeMs)));
    }
  }
  return out;
}

/** What to say when no window was found: what was searched, and whether another window is at work there. */
function notFound(s: Search, command: string): string {
  const kb = (n: number) => `${n / 1024} KB`;
  if (!s.starts) {
    return 'No window was found. There is no session of this folder on this machine.';
  }
  const first = s.otherActive ? 'A window is active in this folder' : 'No window was found';
  return `${first}: ${command} was not found in the part that was read, the first ${kb(COMMAND_HEAD_BYTES)} of ${s.starts} session${s.starts === 1 ? '' : 's'} of this folder on this machine.`;
}

type Context = { tokens: number; at?: number } | undefined;
const contexts = new Map<string, { size: number; mtimeMs: number; context: Context }>();

/**
 * The context the session holds, from its own last assistant message's usage. Undefined when the tail holds none, or
 * the window compacted after the last one: the number before a compaction is not the context now.
 */
export function contextIn(text: string): Context {
  const ls = text.split('\n');
  for (let i = ls.length - 1; i >= 0; i--) {
    if (!ls[i].includes('"usage"') && !ls[i].includes('compact_boundary')) {
      continue;
    }
    let rec: unknown;
    try {
      rec = JSON.parse(ls[i]);
    } catch {
      continue;
    }
    if (!isRecord(rec) || rec.isSidechain === true) {
      continue;
    }
    if (rec.type === 'system' && rec.subtype === 'compact_boundary') {
      return undefined;
    }
    if (rec.type === 'assistant' && isRecord(rec.message)) {
      const tokens = usageTokens(rec.message.usage);
      if (tokens !== undefined) {
        const at = Date.parse(str(rec.timestamp) ?? '');
        return { tokens, at: Number.isNaN(at) ? undefined : at };
      }
    }
  }
  return undefined;
}

async function readContext(file: string): Promise<Context> {
  const st = await statOrNull(file);
  const had = contexts.get(file);
  if (st && had && had.size === st.size && had.mtimeMs === st.mtimeMs) {
    return had.context;
  }
  const tail = await readTail(file, TAIL_BYTES);
  const context = tail ? contextIn(tail.text) : undefined;
  if (tail) {
    contexts.set(file, { size: tail.size, mtimeMs: tail.mtimeMs, context });
  }
  return context;
}

/** Working, supervising or idle, by what a window's transcript shows. The roles use the same rule. */
export function transcriptActivity(t: TranscriptView | undefined, now: number, workingSeconds: number): 'working' | 'supervising' | 'idle' {
  if (writingNow(t, now, workingSeconds)) {
    return 'working';
  }
  // Quiet, with sub-agents not yet finished: waiting on its own workers, not idle.
  return t?.found && busy(t.subAgents).length > 0 ? 'supervising' : 'idle';
}

// Paths the shared cut does not take. A quoted or backticked span that is a path goes whole, spaces and all; /data and
// /<letter> roots only where no word runs into the slash, so "and/or", "src/data/x" and "/cto/64" stay.
const FILE_ADDRESS = /\bfile:\/{1,3}[^\s'"`<>)]+/gi;
const QUOTED_PATH = /(["'`])((?:[A-Za-z]:[\\/]|\\\\|~[\\/]|\/(?:tmp|home|Users|Volumes|workspace|mnt|var|private|srv|opt|etc|usr|root|data|[a-z])\/)[^"'`\n]*)\1/g;
const MORE_ROOTS = /(?<![\w.\-/])\/(?:data|[a-z])\/[^\s'"`<>|,;)]+/g;
// The scheme's length has a limit, so a long dotted word is not searched again from each of its parts.
const WEB_ADDRESS = /(\b(?!file:)[A-Za-z][A-Za-z0-9+.-]{1,30}:\/\/[^\s'"`<>)]+)/i;

const lastPart = (p: string) => p.split(/[\\/]+/).filter(Boolean).pop() ?? '';
/** The last part, keeping a full stop or colon that closed the sentence. */
const toLastPart = (m: string) => lastPart(m.replace(/[.:]+$/, '')) + (/[.:]$/.test(m) ? m.slice(-1) : '');

/**
 * Every string with the folders known here, and any other full path, cut to its last part. A web address is left as it
 * is: its path is not this machine's. What is not cut is said at SubProject in types.ts.
 */
export function withoutPaths<T>(value: T, folders: string[]): T {
  const forms = [...new Set(folders.filter((f) => f.length > 3).flatMap((f) => [f, f.replace(/\\/g, '/'), f.replace(/\\/g, '\\\\')]))].sort((a, b) => b.length - a.length);
  const known = forms.length ? new RegExp(`(?:${forms.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})[^\\s'"\`<>|,;)]*`, process.platform === 'win32' ? 'gi' : 'g') : undefined;
  const local = (s: string) => {
    const quoted = s.replace(QUOTED_PATH, (_m, q: string, p: string) => q + lastPart(p) + q);
    return noFullPaths((known ? quoted.replace(known, lastPart) : quoted).replace(MORE_ROOTS, toLastPart));
  };
  const cut = (s: string) =>
    s
      .replace(FILE_ADDRESS, (m) => toLastPart(m.slice(5)))
      .split(WEB_ADDRESS)
      .map((part, i) => (i % 2 ? part : local(part)))
      .join('');
  const walk = (x: unknown): unknown => {
    if (typeof x === 'string') {
      return cut(x);
    }
    if (Array.isArray(x)) {
      return x.map(walk);
    }
    return isRecord(x) ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v)])) : x;
  };
  return walk(value) as T;
}

export interface SubProjectOptions {
  root: string;
  claudeDir: string;
  now: number;
  trusted: boolean;
  readTranscripts: boolean;
  workingSeconds?: number;
  subAgentActiveMinutes?: number;
  /** Filled with the files outside the folder that were read, for the model's quick look; never shown. */
  outside?: string[];
  /** Filled with a line for each row that could not be read. */
  warnings?: string[];
}

/** The same row gives the same id at every reading; a row written twice gets a number after it. */
function rowId(row: SubProjectRow, taken: Set<string>): string {
  const base = `sub-${createHash('sha1').update(`${row.repository ?? ''}\n${row.command ?? ''}\n${row.name}`).digest('hex').slice(0, 10)}`;
  let id = base;
  for (let n = 2; taken.has(id); n++) {
    id = `${base}-${n}`;
  }
  taken.add(id);
  return id;
}

/**
 * The rows that are a Team Lead of their own. A row that names the project's own folder is the project's own Team
 * Lead, and one that repeats an earlier row is that row's: neither is counted a second time.
 */
export function teamRows(rows: SubProject[] | undefined): SubProject[] {
  return (rows ?? []).filter((p) => p.folder !== 'the project\'s own folder' && p.sameAs === undefined);
}

/** The sub-projects of the board's table, each with what this machine shows of its Team Lead. */
export async function readSubProjects(opts: SubProjectOptions): Promise<SubProject[]> {
  const text = await readText(path.join(opts.root, 'board', 'BOARD.md'));
  const rows = text === null ? [] : parseSubProjects(text);
  const out: SubProject[] = [];
  // One Team Lead, one row: a folder and command, or a window, that an earlier row has is not counted again. Each is
  // kept with the first row that gave it.
  const seen = new Map<string, { name: string; found: boolean; folder: SubProject['folder'] }>();
  const hidden = [path.resolve(opts.root), path.dirname(path.resolve(opts.root)), opts.claudeDir, os.homedir()];
  const ids = new Set<string>();
  const repeated = (base: Pick<SubProject, 'id' | 'name' | 'repository' | 'command' | 'src'>, sameAs: string, folder: SubProject['folder'], why: string): SubProject =>
    withoutPaths({ ...base, folder, sameAs, window: { found: false, why }, status: why }, hidden);
  for (const row of rows) {
    const id = rowId(row, ids);
    const key = row.repository && row.command ? `${fold(row.repository)} ${row.command}` : undefined;
    const base = { id, name: row.name, repository: row.repository, command: row.command, src: row.src };
    const first = key ? seen.get(key) : undefined;
    if (first) {
      const what = first.found ? 'window' : 'Team Lead';
      out.push(repeated(base, first.name, first.folder, `The same ${what} as the row "${first.name}": the same folder and command.`));
      continue;
    }
    let read: SubProject;
    try {
      read = { id, ...(await readOne(opts, row)) };
    } catch (e) {
      const why = 'This row could not be read.';
      read = withoutPaths({ ...base, folder: 'not read' as const, window: { found: false, why }, status: why }, hidden);
      opts.warnings?.push(withoutPaths(`The sub-project "${row.name}" could not be read: ${(e as Error).message}`, hidden));
    }
    if (key) {
      seen.set(key, { name: row.name, found: read.window.found, folder: read.folder });
    }
    out.push(read);
  }
  // Two rows that found one session are one Team Lead. The window is the row's whose command was typed later in it: an
  // earlier one may have been typed by mistake.
  const holders = new Map<string, SubProject>();
  for (const read of out) {
    const session = read.window.sessionId;
    const had = session ? holders.get(session) : undefined;
    if (session && (!had || (read.window.startedAt ?? 0) > (had.window.startedAt ?? 0))) {
      holders.set(session, read);
    }
  }
  return out.map((read) => {
    const holder = read.window.sessionId ? holders.get(read.window.sessionId) : undefined;
    if (!holder || holder === read) {
      return read;
    }
    const base = { id: read.id, name: read.name, repository: read.repository, command: read.command, src: read.src };
    return repeated(base, holder.name, read.folder, `The same window as the row "${holder.name}": both commands were found in one session, and that row's was typed later.`);
  });
}

/**
 * The sub-project's board/state/tl.md, only where that is what the file really is: a link on the way, even to another
 * file of the same folder, is not followed.
 */
export async function stateFileOf(folder: string): Promise<string | undefined> {
  const file = path.join(folder, 'board', 'state', 'tl.md');
  try {
    const real = await fs.promises.realpath(file);
    const own = path.join(await fs.promises.realpath(folder), 'board', 'state', 'tl.md');
    return fold(real) === fold(own) && (await fs.promises.stat(file)).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

/** The state file named from the project's folder, set after the path cut, which could take a folder's name for a root. */
function namedFromProject<T extends Pick<SubProject, 'state' | 'statusSrc'>>(read: T, repository: string): T {
  const own = read.state?.file;
  if (read.state && own !== undefined) {
    const file = `../${repository}/${own}`;
    read.state.file = file;
    if (read.statusSrc?.file === own) {
      read.statusSrc.file = file;
    }
  }
  return read;
}

async function readOne(opts: SubProjectOptions, row: SubProjectRow): Promise<Omit<SubProject, 'id'>> {
  const base = { name: row.name, repository: row.repository, command: row.command, src: row.src };
  const none = (folder: SubProject['folder'], why: string): Omit<SubProject, 'id'> => withoutPaths({ ...base, folder, window: { found: false, why }, status: why }, [path.resolve(opts.root)]);
  if (!row.repository) {
    return none('no repository named', row.badRepository ? 'The table\'s repository is not a plain folder name.' : 'The table names no repository.');
  }
  const own = () => none('the project\'s own folder', 'The row names the project\'s own folder, whose windows are the project\'s roles, so it is not read as a sub-project.');
  if (fold(row.repository) === fold(path.basename(path.resolve(opts.root)))) {
    return own();
  }
  if (!opts.trusted || !opts.readTranscripts) {
    return none('not read', !opts.trusted ? 'This folder is not trusted, so nothing outside the project is read.' : 'Reading transcripts is off, so nothing outside the project is read.');
  }
  // The project's folder may have been opened through a link, under another name: compared by where both lead.
  const real = (f: string) => fs.promises.realpath(f).then(fold, () => undefined);
  const ownReal = await real(path.resolve(opts.root));
  if (ownReal !== undefined && ownReal === (await real(path.join(path.dirname(path.resolve(opts.root)), row.repository)))) {
    return own();
  }
  const folder = await siblingFolder(opts.root, row.repository);
  if (folder === 'link') {
    return none('a link, not read', 'The folder of this name beside the project is a link to another place, so it is not read.');
  }
  if (!folder) {
    // A worktree's .git is a file. Its neighbours are not the main checkout's, so nothing is said of the machine.
    return (await statOrNull(path.join(opts.root, '.git')))?.isFile()
      ? none('not found beside this folder', 'Not found beside this folder, which is a worktree; it may be beside the main checkout.')
      : none('not on this machine', 'There is no folder of this name beside the project on this machine.');
  }
  const stateFile = await stateFileOf(folder);
  const state = stateFile ? await readStateFile(folder, 'tl') : undefined;
  if (stateFile && state) {
    opts.outside?.push(stateFile);
  }
  const search = row.command ? await searchWindows(opts.claudeDir, folder, row.command, opts.now) : undefined;
  const window = search?.window;
  const stateLine = state?.lastEvent;
  const fromState = stateLine
    ? { status: firstSentence(stateLine.text, 140), statusSrc: { file: state.file, line: stateLine.line } as Source }
    : undefined;
  const hidden = [folder, path.resolve(opts.root), path.dirname(path.resolve(opts.root)), opts.claudeDir, os.homedir()];
  if (!window) {
    const why = row.builtIn
      ? `${row.builtIn} is one of Claude Code's own commands, not a Team Lead's command, so no window is looked for.`
      : search && row.command
        ? notFound(search, row.command)
        : 'The table names no Team Lead command, so no window is looked for.';
    const said = search?.otherActive ? undefined : fromState;
    return namedFromProject(withoutPaths({ ...base, folder: 'found' as const, window: { found: false, why }, status: said?.status ?? why, statusSrc: said?.statusSrc, state }, hidden), row.repository);
  }
  opts.outside?.push(window.file);
  const transcript = await readTranscriptView(window.file, { now: opts.now, activeMinutes: opts.subAgentActiveMinutes ?? 5, projectRoot: folder, outsideProject: true });
  const last = transcript.messages.filter((m) => m.who === 'assistant').slice(-1)[0];
  const latest = last ? { status: firstSentence(last.text, 140), statusSrc: { file: 'transcript (this machine)' } as Source } : fromState;
  const activity = transcriptActivity(transcript, opts.now, opts.workingSeconds ?? 90);
  const lastWrite = transcript.lastActivity;
  // An older window is not passed off as the live one: its latest line gives way to the warning. One that waits on a
  // working sub-agent is at work, so it keeps its line and the warning stands beside it.
  const newer = search?.newer;
  const doubt = !newer
    ? undefined
    : search?.newerSame
      ? `Another window of this folder, started with the same command, ${newer === 'active' ? 'is active' : 'was written after this one'}, and which of the two is the Team Lead's is not known.`
      : newer === 'active'
        ? 'Another window is active in this folder, and it is not known whose.'
        : 'Another window of this folder was written after this one, and it is not known whose.';
  const replaced = doubt !== undefined && activity !== 'supervising';
  const read = withoutPaths(
    {
      ...base,
      folder: 'found' as const,
      window: {
        found: true,
        inferred: true,
        why: `Inferred: of the sessions of this folder in which ${row.command} was found, the one where it is latest.${doubt ? ` ${doubt}` : ''}`,
        sessionId: window.sessionId,
        startedAt: window.startedAt,
      },
      activity,
      activityNote: activity === 'idle' && lastWrite && opts.now - lastWrite >= QUIET_MINUTES * 60_000 ? `last seen ${agoText(lastWrite, opts.now)}` : undefined,
      status: replaced ? doubt : latest?.status ?? 'No record of its current work.',
      statusSrc: replaced ? undefined : latest?.statusSrc,
      doubt,
      context: await readContext(window.file),
      // The snapshot is also the extension's API: the window's messages do not go into it.
      transcript: { ...transcript, messages: [] },
      state,
    },
    hidden,
  );
  return namedFromProject(read, row.repository);
}
