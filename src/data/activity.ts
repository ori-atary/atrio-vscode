// The activity map's events: who sent what to whom, read from the integration branch's git history. Each commit
// that adds or changes a board record becomes one event, placed by the record it touched (STANDARD §13: each record
// has one writer). The event's text is the commit's own subject line, so it is the role's words, not the panel's.
// A message that left no record leaves no arrow; the map says so instead of inferring one.

import { safeBranch } from './project';
import * as path from 'path';
import { git } from './git';
import { frontmatter } from './markdown';
import { readText } from './fsutil';
import { ActivityEvent, EventKind, NodeId } from './types';

export interface ActivityOptions {
  hours: number;
  now: number;
  branch: string;
  maxCommits?: number;
}

interface Commit {
  sha: string;
  at: number;
  subject: string;
  parents: number;
  files: { status: string; file: string }[];
}

export function parseLog(out: string): Commit[] {
  const commits: Commit[] = [];
  for (const chunk of out.split('\x1e')) {
    const body = chunk.replace(/^\n+/, '');
    if (!body.trim()) {
      continue;
    }
    const [head, ...rest] = body.split('\n');
    const [sha, ct, subject, parents] = head.split('\x1f');
    if (!sha || !ct) {
      continue;
    }
    const files: Commit['files'] = [];
    for (const line of rest) {
      const m = /^([AMDRTC])\d*\t(.+?)(?:\t(.+))?$/.exec(line);
      if (m) {
        files.push({ status: m[1], file: m[3] ?? m[2] });
      }
    }
    commits.push({
      sha,
      at: Number(ct) * 1000,
      subject: subject ?? '',
      parents: (parents ?? '').split(' ').filter(Boolean).length,
      files,
    });
  }
  return commits;
}

const ROLE_FILE: Record<string, NodeId> = { cto: 'cto', architect: 'architect', tl: 'tl' };

export async function classify(root: string, c: Commit): Promise<Omit<ActivityEvent, 'id'> | undefined> {
  const base = { at: c.at, what: c.subject, commit: c.sha.slice(0, 8), files: c.files.map((f) => f.file) };
  const ev = (kind: EventKind, from: NodeId, to: NodeId, extra: Partial<ActivityEvent> = {}) => ({ ...base, kind, from, to, ...extra });
  if (c.parents > 1) {
    return ev('Merged', 'tl', 'cto');
  }
  const added = (re: RegExp) => c.files.find((f) => (f.status === 'A' || f.status === 'C' || f.status === 'R') && re.test(f.file));
  const touched = (re: RegExp) => c.files.find((f) => f.status !== 'D' && re.test(f.file));
  const review = added(/^board\/reviews\/[^/]+\.md$/);
  if (review) {
    const text = await readText(path.join(root, ...review.file.split('/')), 8 * 1024);
    const verdict = text ? frontmatter(text).fields.verdict : undefined;
    return ev('Review', 'reviewers', 'tl', verdict ? { verdict } : {});
  }
  const consult = added(/^docs\/consults\/[^/]+\.md$/);
  if (consult) {
    const text = await readText(path.join(root, ...consult.file.split('/')), 4 * 1024);
    const asker = /Asked by (?:the )?(CTO|TL|Team Lead|CEO)\b/i.exec(text ?? '');
    const to: NodeId = !asker ? 'cto' : /CEO/i.test(asker[1]) ? 'ceo' : /CTO/i.test(asker[1]) ? 'cto' : 'tl';
    return ev('Consult', 'architect', to);
  }
  if (added(/^board\/decisions\/[^/]+\.md$/)) {
    return ev('Decision', 'ceo', 'cto');
  }
  if (added(/^board\/briefs\/[^/]+\.md$/)) {
    return ev('Brief', 'cto', 'tl');
  }
  if (touched(/^board\/briefs\/[^/]+\.md$/) && /^accept/i.test(c.subject)) {
    return ev('Accepted', 'cto', 'ceo');
  }
  const lanes = touched(/^board\/briefs\/[^/]+\/lanes\.md$/);
  if (lanes) {
    // The TL's report to the CTO is the lane file's last part (STANDARD §4 step 7), not a plan for the workers.
    return (await isReport(root, c, lanes.file)) ? ev('Report', 'tl', 'cto') : ev('Plan', 'tl', 'workers');
  }
  if (touched(/^board\/briefs\/[^/]+\.md$/)) {
    return ev('Brief update', 'cto', 'tl');
  }
  if (touched(/^board\/decisions\/[^/]+\.md$/)) {
    return ev('Decision', 'ceo', 'cto');
  }
  if (touched(/^board\/BACKLOG\.md$/)) {
    return ev('Backlog', 'cto', 'cto');
  }
  const state = touched(/^board\/state\/[^/]+\.md$/);
  if (state) {
    const role = path.posix.basename(state.file, '.md').replace(/^tl-.*/, 'tl');
    const node = ROLE_FILE[role] ?? 'cto';
    return ev('State', node, node);
  }
  if (touched(/^docs\//)) {
    return ev('Docs', 'architect', 'architect');
  }
  return undefined;
}

/** A commit that writes the lane file's "Report" section, or says in its subject that it is the report. */
async function isReport(root: string, c: Commit, file: string): Promise<boolean> {
  if (/^report\b/i.test(c.subject)) {
    return true;
  }
  const r = await git(root, ['show', '--format=', '--unified=0', '--no-color', c.sha, '--', file], 5000);
  return r.ok && /^\+#{1,3}\s+Report\b/im.test(r.stdout);
}

// The poll rebuilds the snapshot every few seconds while a view is open; the history only changes when the branch
// moves, so its reading is kept per branch tip and redone at most every two minutes otherwise (the window slides).
const CACHE_MS = 120_000;
const cache = new Map<string, { at: number; result: { events: ActivityEvent[]; note?: string } }>();

export function clearActivityCache(): void {
  cache.clear();
}

export async function readActivity(root: string, opts: ActivityOptions): Promise<{ events: ActivityEvent[]; note?: string }> {
  const since = new Date(opts.now - opts.hours * 3600_000).toISOString();
  if (!safeBranch(opts.branch)) {
    return { events: [], note: 'The integration branch name is not a plain branch name, so its history is not read.' };
  }
  const head = await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${opts.branch}^{commit}`]);
  if (!head.ok) {
    const inside = await git(root, ['rev-parse', '--is-inside-work-tree']);
    return {
      events: [],
      note: !inside.ok
        ? 'This folder is not a git repository, so there is no history to map.'
        : `There is no ${opts.branch} branch with a commit here yet, so there is no history to map. The panel reads the branch name from integration_branch in .claude/atrio.json.`,
    };
  }
  const key = [root, opts.branch, opts.hours, opts.maxCommits ?? 300, head.stdout.trim()].join('\0');
  const hit = cache.get(key);
  if (hit && opts.now - hit.at >= 0 && opts.now - hit.at < CACHE_MS) {
    return hit.result;
  }
  const result = await readHistory(root, opts, since);
  if (cache.size > 16) {
    cache.clear();
  }
  cache.set(key, { at: opts.now, result });
  return result;
}

async function readHistory(root: string, opts: ActivityOptions, since: string): Promise<{ events: ActivityEvent[]; note?: string }> {
  const r = await git(root, [
    'log',
    `--since=${since}`,
    `--max-count=${opts.maxCommits ?? 300}`,
    '--no-renames',
    '--name-status',
    '--format=%x1e%H%x1f%ct%x1f%s%x1f%P',
    '--end-of-options',
    opts.branch,
    '--',
  ]);
  if (!r.ok) {
    return { events: [], note: `The history of ${opts.branch} could not be read (${r.error ?? 'git failed'}).` };
  }
  // git lists newest first; turned round, a stable sort keeps git's order for commits made in the same second.
  const commits = parseLog(r.stdout).reverse().sort((a, b) => a.at - b.at);
  const events: ActivityEvent[] = [];
  for (const c of commits) {
    const e = await classify(root, c);
    if (e) {
      events.push({ id: `e${events.length + 1}`, ...e });
    }
  }
  const note = events.length
    ? undefined
    : `No board record changed on ${opts.branch} in the last ${opts.hours} hours.`;
  return { events, note };
}
