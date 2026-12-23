// git, run read-only with a time-out and an output cap. Never with a shell, so no argument is ever parsed by one.
// A start can take seconds on a busy machine, so an answer is kept while the files git writes stand as they did.

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { exists, listDir, readText, statOrNull } from './fsutil';
import { StateCommit } from './types';

export interface GitResult {
  ok: boolean;
  stdout: string;
  error?: string;
  /** git's exit code after a failure; none when it timed out, its output passed the cap, or it did not start. */
  code?: number;
  /** Its output passed the cap. */
  over?: boolean;
}

const AT_ONCE = 3;
let running = 0;
const queue: (() => void)[] = [];

export async function git(cwd: string, args: string[], timeoutMs = 10_000): Promise<GitResult> {
  while (running >= AT_ONCE) {
    await new Promise<void>((free) => queue.push(free));
  }
  running++;
  try {
    return await start(cwd, args, timeoutMs);
  } finally {
    running--;
    queue.shift()?.();
  }
}

function start(cwd: string, args: string[], timeoutMs: number): Promise<GitResult> {
  return new Promise((resolve) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=off', '-c', 'color.ui=never', ...args],
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' },
      },
      (err, stdout) => {
        if (err) {
          const code = (err as { code?: unknown }).code;
          resolve({ ok: false, stdout: String(stdout ?? ''), error: err.message.split('\n')[0], code: typeof code === 'number' ? code : undefined, over: code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' });
        } else {
          resolve({ ok: true, stdout: String(stdout) });
        }
      },
    );
  });
}

/** The repository's folders: its own (a linked worktree's `.git` is a file that names it) and the one refs live in. */
async function gitDirs(root: string): Promise<{ own: string; common: string } | undefined> {
  if (process.env.GIT_DIR || process.env.GIT_COMMON_DIR) {
    return undefined;
  }
  for (let dir = path.resolve(root); ; dir = path.dirname(dir)) {
    const dot = path.join(dir, '.git');
    const st = await statOrNull(dot);
    // As git does, a .git folder with no HEAD is passed over and the search goes further up.
    if (st && (st.isFile() || (await exists(path.join(dot, 'HEAD'))))) {
      const link = st.isFile() ? /^gitdir:\s*(.+)$/m.exec((await readText(dot, 4096)) ?? '')?.[1].trim() : undefined;
      const own = link ? path.resolve(dir, link) : dot;
      const shared = (await readText(path.join(own, 'commondir'), 4096))?.trim();
      const common = shared ? path.resolve(own, shared) : own;
      // Refs kept as reftables are not followed here, so nothing is kept of such a repository.
      return (await exists(path.join(common, 'reftable'))) ? undefined : { own, common };
    }
    if (path.dirname(dir) === dir) {
      return undefined;
    }
  }
}

/** A file as it stands, by its size, times and identity. */
export async function fileMark(file: string): Promise<string> {
  const s = await statOrNull(file);
  return s ? `${s.size}:${s.mtimeMs}:${s.ctimeMs}:${s.ino}` : '-';
}

/** What a loose ref's file says, and what the ref it points to says. */
async function refText(dirs: { own: string; common: string }, name: string, depth = 0): Promise<string> {
  const base = name === 'HEAD' ? dirs.own : dirs.common;
  const text = (await readText(path.join(base, ...name.split('/')), 4096))?.trim();
  const to = text && depth < 4 ? /^ref:\s*(\S+)$/.exec(text)?.[1] : undefined;
  return to ? `${text} ${await refText(dirs, to, depth + 1)}` : text ?? '-';
}

async function stampOf(root: string, names: string[]): Promise<string | undefined> {
  const dirs = await gitDirs(root);
  if (!dirs) {
    return undefined;
  }
  const refs = await Promise.all(names.map((n) => refText(dirs, n)));
  // packed-refs holds the refs with no file of their own; shallow and MERGE_HEAD change what a history reads as.
  const marks = await Promise.all([path.join(dirs.common, 'packed-refs'), path.join(dirs.common, 'shallow'), path.join(dirs.own, 'MERGE_HEAD')].map(fileMark));
  return [...refs, ...marks].join('|');
}

/** A shallow clone can gain history with no ref moving. */
export async function shallowMark(root: string): Promise<string> {
  const dirs = await gitDirs(root);
  return dirs ? fileMark(path.join(dirs.common, 'shallow')) : '-';
}

/** Stands while HEAD and the commit it is on do: a commit, a switch, a reset or a rebase changes it. */
export const headStamp = (root: string) => stampOf(root, ['HEAD']);

/** Stands while every ref git could take `name` for does. */
export const branchStamp = (root: string, name: string) =>
  stampOf(root, [name, `refs/${name}`, `refs/tags/${name}`, `refs/heads/${name}`, `refs/remotes/${name}`, `refs/remotes/${name}/HEAD`]);

const answers = new Map<string, { stamp: string; at: number; value: unknown }>();
const MAX_ANSWERS = 64;

/**
 * The answer kept under `key` while `stamp` is what it was, else a new reading. A reading that failed is not kept, nor
 * one with no stamp to stand on. The stamp is taken before git runs, so a change during the run is seen next time.
 * `maxAge` bounds how long an answer stands, and `fresh` asks git whatever is kept.
 */
export async function kept<T>(
  key: string,
  stamp: string | undefined,
  read: () => Promise<{ ok: boolean; value: T }>,
  { maxAge = Infinity, fresh = false } = {},
): Promise<T> {
  const had = answers.get(key);
  const at = Date.now();
  if (!fresh && had && had.stamp === stamp && at >= had.at && at - had.at < maxAge) {
    return had.value as T;
  }
  const got = await read();
  answers.delete(key);
  if (got.ok && stamp !== undefined) {
    if (answers.size >= MAX_ANSWERS) {
      answers.delete(answers.keys().next().value as string);
    }
    answers.set(key, { stamp, at, value: got.value });
  }
  return got.value;
}

export function clearGitAnswers(): void {
  answers.clear();
}

export interface Worktree {
  path: string;
  branch: string;
}

/** Stands until a linked worktree is added, removed or moved, or one of them switches to another branch. */
async function worktreeStamp(root: string): Promise<string | undefined> {
  const dirs = await gitDirs(root);
  if (!dirs) {
    return undefined;
  }
  const at = path.join(dirs.common, 'worktrees');
  const each = await Promise.all(
    (await listDir(at)).sort().map(async (n) => [n, await readText(path.join(at, n, 'gitdir'), 4096), await readText(path.join(at, n, 'HEAD'), 4096)]),
  );
  return JSON.stringify(each);
}

export async function worktrees(root: string): Promise<Worktree[]> {
  return kept(`worktrees\0${root}`, await worktreeStamp(root), async () => {
    const r = await git(root, ['worktree', 'list', '--porcelain']);
    return { ok: r.ok, value: r.ok ? parseWorktrees(r.stdout) : [] };
  });
}

function parseWorktrees(stdout: string): Worktree[] {
  const out: Worktree[] = [];
  let cur: Partial<Worktree> = {};
  for (const line of stdout.split('\n')) {
    if (line.startsWith('worktree ')) {
      cur = { path: line.slice(9) };
    } else if (line.startsWith('branch ')) {
      cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
    } else if (line === '' && cur.path) {
      out.push({ path: cur.path, branch: cur.branch ?? '(detached)' });
      cur = {};
    }
  }
  if (cur.path) {
    out.push({ path: cur.path, branch: cur.branch ?? '(detached)' });
  }
  return out.slice(1); // the first is the main checkout
}

/** The time limit of each git call of the state file check. */
export const CHECK_TIMEOUT_MS = 5000;

/** The longest a state file's check is kept: what bounds the changes its stamp does not see. */
const STATE_KEPT_MS = 30_000;
/** The failures of the check's calls that are answers, by exit code. */
const SAYS: Record<string, number> = { 'ls-files': 1, 'rev-list': 128, 'rev-parse': 1, 'symbolic-ref': 1 };

/**
 * Whether a state file is committed as it stands and its commits are on the branch's upstream. Reads only (status,
 * ls-files, symbolic-ref, remote, log, rev-parse, rev-list): no fetch, no write. What cannot be read is said, never
 * guessed. `fresh` asks git anew: a step's gate never rests on a kept answer.
 */
export async function stateCommit(root: string, file: string, fresh = false): Promise<StateCommit> {
  const rel = path.normalize(file).split(path.sep).join('/');
  if (path.isAbsolute(file) || /^[A-Za-z]:/.test(file) || rel === '..' || rel.startsWith('../') || rel === '.' || file.includes('\0')) {
    return { file: path.basename(file), status: 'bad-path' };
  }
  const read = async () => {
    let sound = true;
    const run = async (...args: string[]) => {
      const r = await git(root, ['--literal-pathspecs', ...args], CHECK_TIMEOUT_MS);
      // After any other failure, a crash at start included, git has not said how the file stands.
      sound &&= r.ok || (r.code !== undefined && r.code === SAYS[args[0]]);
      return r;
    };
    const said = await askState(rel, run);
    const value: StateCommit = sound ? said : { file: rel, status: 'no-git' };
    return { ok: value.status !== 'no-git', value };
  };
  return kept(`state\0${root}\0${rel}`, await stateStamp(root, rel), read, { maxAge: STATE_KEPT_MS, fresh });
}

/**
 * What the check mostly rests on: the file, the index, HEAD, the refs and packed-refs. git reads more than this (its
 * config and ignore files among them), so the answer is also kept no longer than STATE_KEPT_MS.
 */
async function stateStamp(root: string, rel: string): Promise<string | undefined> {
  const dirs = await gitDirs(root);
  const head = dirs && (await headStamp(root));
  if (!dirs || head === undefined) {
    return undefined;
  }
  const marks = await Promise.all([path.join(root, rel), path.join(dirs.own, 'index')].map(fileMark));
  return [head, ...marks, ...(await treeMarks(path.join(dirs.common, 'refs')))].join('|');
}

/** Each loose ref under a folder, as it stands. */
async function treeMarks(dir: string): Promise<string[]> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
  const each = await Promise.all(
    entries.map(async (e) => {
      const at = path.join(dir, e.name);
      return e.isDirectory() ? treeMarks(at) : [`${e.name}=${await fileMark(at)}`];
    }),
  );
  return each.flat();
}

async function askState(rel: string, run: (...args: string[]) => Promise<GitResult>): Promise<StateCommit> {
  const said = (status: StateCommit['status']): StateCommit => ({ file: rel, status });
  const st = await run('status', '--porcelain', '--ignored', '--untracked-files=all', '--', rel);
  if (!st.ok) {
    return said('no-git');
  }
  if (st.stdout.trim()) {
    // '!!' is git's mark for an ignored path.
    return said(st.stdout.startsWith('!!') ? 'ignored' : 'uncommitted');
  }
  const [tracked, ahead] = await Promise.all([run('ls-files', '--error-unmatch', '--', rel), run('rev-list', '--count', '@{upstream}..HEAD', '--', rel)]);
  if (!tracked.ok) {
    return said('missing');
  }
  // A count says there is an upstream; without one, whether it is the upstream that is missing is asked.
  if (!ahead.ok && !(await run('rev-parse', '--verify', '-q', '@{upstream}')).ok) {
    // Only a branch with no upstream needs these.
    const [head, remotes, newest] = await Promise.all([run('symbolic-ref', '-q', 'HEAD'), run('remote'), run('log', '-1', '--format=%H', '--', rel)]);
    const commit = newest.ok ? newest.stdout.trim() : '';
    if (!commit || !remotes.ok) {
      return said('no-git');
    }
    return { file: rel, status: !head.ok ? 'detached' : !remotes.stdout.trim() ? 'no-remote' : 'no-upstream', commit };
  }
  if (!ahead.ok) {
    return said('no-git');
  }
  return said(ahead.stdout.trim() === '0' ? 'ok' : 'unpushed');
}

/**
 * A merge git has started and not finished in this checkout: its MERGE_HEAD file. Read from the git folder, with no
 * git process; in a linked worktree `.git` is a file that names the folder.
 */
export async function mergeInFlight(root: string): Promise<boolean> {
  const dot = path.join(root, '.git');
  const link = /^gitdir:\s*(.+)$/m.exec((await readText(dot, 4096)) ?? '')?.[1]?.trim();
  return exists(path.join(link ? path.resolve(root, link) : dot, 'MERGE_HEAD'));
}
