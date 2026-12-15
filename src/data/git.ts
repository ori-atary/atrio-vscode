// git, run read-only with a time-out and an output cap. Never with a shell, so no argument is ever parsed by one.

import { execFile } from 'child_process';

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
