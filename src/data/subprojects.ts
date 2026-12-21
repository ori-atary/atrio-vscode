// The Team Leads of the sub-projects: each has a repository of its own, beside the project's folder, and no seat file
// and no gauge. The board's front page names them in its "Sub-projects" table. A window is found by matching, so what
// is said about it is inferred and marked so. Nothing outside the project is read unless the caller allows it, and no
// absolute path leaves this file in what it returns.

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readStateFile } from './board';
import { isRecord, listDir, readTail, readText, statOrNull, str } from './fsutil';
import { findSection, firstSentence, plain, tables } from './markdown';
import { noFullPaths, usageTokens } from './subagents';
import { readTranscriptView, TAIL_BYTES } from './transcripts';
import { Source, SubProject, TranscriptView } from './types';

/** A session that was started with a command names it within this much of the file's start. */
export const COMMAND_HEAD_BYTES = 256 * 1024;
const MAX_ROWS = 20;
const BOARD = 'board/BOARD.md';

export interface SubProjectRow {
  name: string;
  /** Only a name that can be one folder's name. */
  repository?: string;
  command?: string;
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
      out.push({
        name: label,
        repository,
        command: typed,
        badRepository: written && !repository ? true : undefined,
        src: { file: BOARD, line: first + row.line - 1 },
      });
    }
    return out.slice(0, MAX_ROWS);
  }
  return [];
}

/** The folder beside the project's own with exactly this name, or undefined. */
export async function siblingFolder(root: string, repository: string): Promise<string | undefined> {
  if (!plainRepository(repository)) {
    return undefined;
  }
  const parent = path.dirname(path.resolve(root));
  if (!(await listDir(parent)).includes(repository)) {
    return undefined;
  }
  const folder = path.join(parent, repository);
  return (await statOrNull(folder))?.isDirectory() ? folder : undefined;
}

/** Claude Code's name for a folder's transcripts: every character that is not a letter or a digit becomes "-". */
export function folderSlug(folder: string): string {
  return folder.replace(/[^A-Za-z0-9]/g, '-');
}

// Windows paths compare without case: the drive letter comes in either.
const fold = (s: string) => (process.platform === 'win32' ? s.toLowerCase() : s);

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

// A transcript only grows, so its head is read once it is whole, and again only while it is shorter than that.
const heads = new Map<string, { size: number; commands: Command[] }>();

/** For tests: forget the heads read; `headReads` counts the reads. */
export const windowCache = {
  headReads: 0,
  reset(): void {
    heads.clear();
    contexts.clear();
    this.headReads = 0;
  },
};

async function headCommands(file: string, size: number): Promise<Command[]> {
  const had = heads.get(file);
  if (had && size >= had.size && (size === had.size || had.size >= COMMAND_HEAD_BYTES)) {
    return had.commands;
  }
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(file, 'r');
    const buf = Buffer.alloc(Math.min(size, COMMAND_HEAD_BYTES));
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    windowCache.headReads++;
    const commands = commandsIn(buf.subarray(0, bytesRead).toString('utf8'));
    heads.set(file, { size, commands });
    return commands;
  } catch {
    return [];
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

export interface SessionWindow {
  sessionId: string;
  file: string;
  /** When its command was typed. */
  startedAt: number;
}

/**
 * The window of a folder's Team Lead: of the sessions that ran in exactly this folder and were started with the
 * command, the one started last.
 */
export async function findWindow(claudeDir: string, folder: string, command: string): Promise<SessionWindow | undefined> {
  const real = await fs.promises.realpath(folder).catch(() => folder);
  const folders = [...new Set([path.resolve(folder), real])];
  const same = new Set(folders.map((f) => fold(path.resolve(f))));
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
  let best: SessionWindow | undefined;
  // Last written first: a file last written before the best start so far cannot hold a later start.
  for (const f of files.sort((a, b) => b.mtimeMs - a.mtimeMs)) {
    if (best && f.mtimeMs < best.startedAt) {
      break;
    }
    const hit = (await headCommands(f.file, f.size)).find((c) => c.name === command && same.has(fold(path.resolve(c.cwd))));
    if (!hit) {
      continue;
    }
    const startedAt = hit.at ?? f.mtimeMs;
    if (!best || startedAt > best.startedAt) {
      best = { sessionId: f.sessionId, file: f.file, startedAt };
    }
  }
  return best;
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
  if (t?.found && t.lastActivity && now - t.lastActivity < workingSeconds * 1000) {
    return 'working';
  }
  // Quiet, with sub-agents not yet finished: waiting on its own workers, not idle.
  return t?.found && t.subAgents.length > 0 ? 'supervising' : 'idle';
}

/**
 * Every string with the folders known here, and any other full path, cut to a base name. A web address is left as it
 * is: its path is not this machine's.
 */
export function withoutPaths<T>(value: T, folders: string[]): T {
  const forms = [...new Set(folders.filter((f) => f.length > 3).flatMap((f) => [f, f.replace(/\\/g, '/'), f.replace(/\\/g, '\\\\')]))].sort((a, b) => b.length - a.length);
  const known = forms.length ? new RegExp(`(?:${forms.map((f) => f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})[^\\s'"\`<>|,;)]*`, process.platform === 'win32' ? 'gi' : 'g') : undefined;
  const cut = (s: string) =>
    s
      .split(/(https?:\/\/[^\s'"`<>)]+)/)
      .map((part, i) => (i % 2 ? part : noFullPaths(known ? part.replace(known, (m) => m.split(/[\\/]+/).filter(Boolean).pop() ?? '') : part)))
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
}

/** The sub-projects of the board's table, each with what this machine shows of its Team Lead. */
export async function readSubProjects(opts: SubProjectOptions): Promise<SubProject[]> {
  const text = await readText(path.join(opts.root, 'board', 'BOARD.md'));
  const rows = text === null ? [] : parseSubProjects(text);
  const out: SubProject[] = [];
  for (const row of rows) {
    out.push(await readOne(opts, row));
  }
  return out;
}

async function readOne(opts: SubProjectOptions, row: SubProjectRow): Promise<SubProject> {
  const base = { name: row.name, repository: row.repository, command: row.command, src: row.src };
  const none = (folder: SubProject['folder'], why: string): SubProject => withoutPaths({ ...base, folder, window: { found: false, why }, status: why }, [path.resolve(opts.root)]);
  if (!row.repository) {
    return none('no repository named', row.badRepository ? 'The table\'s repository is not a plain folder name.' : 'The table names no repository.');
  }
  if (!opts.trusted || !opts.readTranscripts) {
    return none('not read', !opts.trusted ? 'This folder is not trusted, so nothing outside the project is read.' : 'Reading transcripts is off, so nothing outside the project is read.');
  }
  const folder = await siblingFolder(opts.root, row.repository);
  if (!folder) {
    return none('not on this machine', 'There is no folder of this name beside the project on this machine.');
  }

  const state = await readStateFile(folder, 'tl');
  if (state) {
    opts.outside?.push(path.join(folder, 'board', 'state', 'tl.md'));
    // As it lies from the project's folder, which is where the other records' names start.
    state.file = `../${row.repository}/${state.file}`;
  }
  const window = row.command ? await findWindow(opts.claudeDir, folder, row.command) : undefined;
  const stateLine = state?.lastEvent;
  const fromState = stateLine
    ? { status: firstSentence(stateLine.text, 140), statusSrc: { file: state.file, line: stateLine.line } as Source }
    : undefined;
  const hidden = [folder, path.resolve(opts.root), path.dirname(path.resolve(opts.root)), opts.claudeDir, os.homedir()];
  if (!window) {
    const why = row.command ? `No window was found: no session of this folder on this machine was started with ${row.command}.` : 'The table names no Team Lead command, so no window is looked for.';
    return withoutPaths({ ...base, folder: 'found', window: { found: false, why }, status: fromState?.status ?? why, statusSrc: fromState?.statusSrc, state }, hidden);
  }
  opts.outside?.push(window.file);
  const transcript = await readTranscriptView(window.file, { now: opts.now, activeMinutes: opts.subAgentActiveMinutes ?? 5, projectRoot: folder });
  const last = transcript.messages.filter((m) => m.who === 'assistant').slice(-1)[0];
  const latest = last ? { status: firstSentence(last.text, 140), statusSrc: { file: 'transcript (this machine)' } as Source } : fromState;
  return withoutPaths(
    {
      ...base,
      folder: 'found',
      window: {
        found: true,
        inferred: true,
        why: `Inferred: of the sessions of this folder started with ${row.command}, the one started last.`,
        sessionId: window.sessionId,
        startedAt: window.startedAt,
      },
      activity: transcriptActivity(transcript, opts.now, opts.workingSeconds ?? 90),
      status: latest?.status ?? 'No record of its current work.',
      statusSrc: latest?.statusSrc,
      context: await readContext(window.file),
      transcript,
      state,
    },
    hidden,
  );
}
