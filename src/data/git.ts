// git, run read-only with a time-out and an output cap. Never with a shell, so no argument is ever parsed by one.

import { execFile } from 'child_process';
import * as path from 'path';
import { exists, readText } from './fsutil';
import { StateCommit } from './types';

export interface GitResult {
  ok: boolean;
  stdout: string;
  error?: string;
}

export function git(cwd: string, args: string[], timeoutMs = 10_000): Promise<GitResult> {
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
          resolve({ ok: false, stdout: String(stdout ?? ''), error: err.message.split('\n')[0] });
        } else {
          resolve({ ok: true, stdout: String(stdout) });
        }
      },
    );
  });
}

export interface Worktree {
  path: string;
  branch: string;
}

export async function worktrees(root: string): Promise<Worktree[]> {
  const r = await git(root, ['worktree', 'list', '--porcelain']);
  if (!r.ok) {
    return [];
  }
  const out: Worktree[] = [];
  let cur: Partial<Worktree> = {};
  for (const line of r.stdout.split('\n')) {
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

/**
 * Whether a state file is committed as it stands and its commits are on the branch's upstream. Reads only (status,
 * ls-files, symbolic-ref, remote, log, rev-parse, rev-list): no fetch, no write. What cannot be read is said, never
 * guessed.
 */
export async function stateCommit(root: string, file: string): Promise<StateCommit> {
  const rel = path.normalize(file).split(path.sep).join('/');
  if (path.isAbsolute(file) || /^[A-Za-z]:/.test(file) || rel === '..' || rel.startsWith('../') || rel === '.' || file.includes('\0')) {
    return { file: path.basename(file), status: 'bad-path' };
  }
  const run = (...args: string[]) => git(root, ['--literal-pathspecs', ...args], CHECK_TIMEOUT_MS);
  const said = (status: StateCommit['status']): StateCommit => ({ file: rel, status });
  const st = await run('status', '--porcelain', '--ignored', '--untracked-files=all', '--', rel);
  if (!st.ok) {
    return said('no-git');
  }
  if (st.stdout.trim()) {
    // '!!' is git's mark for an ignored path.
    return said(st.stdout.startsWith('!!') ? 'ignored' : 'uncommitted');
  }
  const [tracked, upstream, ahead, head, remotes, newest] = await Promise.all([
    run('ls-files', '--error-unmatch', '--', rel),
    run('rev-parse', '--verify', '-q', '@{upstream}'),
    run('rev-list', '--count', '@{upstream}..HEAD', '--', rel),
    run('symbolic-ref', '-q', 'HEAD'),
    run('remote'),
    run('log', '-1', '--format=%H', '--', rel),
  ]);
  if (!tracked.ok) {
    return said('missing');
  }
  if (!upstream.ok) {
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
