// The activity map's events: who sent what to whom, read from the integration branch's git history. Each commit
// that adds or changes a board record becomes one event, placed by the record it touched (STANDARD §13: each record
// has one writer). The event's text is the commit's own subject line, so it is the role's words, not the panel's.
// A message that left no record leaves no arrow; the map says so instead of inferring one.

import { safeBranch } from './project';
import * as path from 'path';
import { branchStamp, clearGitAnswers, git, kept, shallowMark } from './git';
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

/** `asked`: git has already been asked about the reports of this reading, so it is not asked again for one commit. */
export async function classify(root: string, c: Commit, asked = false): Promise<Omit<ActivityEvent, 'id'> | undefined> {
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
  // Only the files directly in decisions/: an ask's file, in decisions/asks/, is no decision.
  if (added(/^board\/decisions\/[^/]+\.md$/)) {
    return ev('Decision', 'ceo', 'cto');
  }
  if (added(/^board\/briefs\/[^/]+\.md$/)) {
    return ev('Brief', 'cto', 'tl');
  }
  if (touched(/^board\/briefs\/[^/]+\.md$/) && /^accept/i.test(c.subject)) {
    return ev('Accepted', 'cto', 'ceo');
  }
  const lanes = touched(LANES);
  if (lanes) {
    // The TL's report to the CTO is the lane file's last part (STANDARD §4 step 7), not a plan for the workers.
    return (await isReport(root, c, lanes.file, asked)) ? ev('Report', 'tl', 'cto') : ev('Plan', 'tl', 'workers');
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

const LANES = /^board\/briefs\/[^/]+\/lanes\.md$/;
const SAYS_REPORT = /^report\b/i;
const WRITES_REPORT = /^\+#{1,3}\s+Report\b/im;
const reportKey = (root: string, sha: string, file: string) => [root, sha, file].join('\0');
// Whether a commit wrote the report into a lanes file. A commit never changes, so its answer is kept.
const reports = new Map<string, boolean>();
const MAX_REPORTS = 2000;
/** How many commits one git start is asked about: far below what a command line holds. */
const PER_SHOW = 100;
/** How many more starts one reading spends on batches that git refused: one odd commit in a hundred takes 14. */
const MORE_SHOWS = 30;
const HASH = /^[0-9a-f]{40,64}$/;

/**
 * Asks git, once for all of them, what the commits not yet known wrote into their lanes files. False when an answer
 * did not come.
 */
async function learnReports(root: string, commits: Commit[]): Promise<boolean> {
  const need = commits.flatMap((c) => {
    const file = c.parents > 1 || SAYS_REPORT.test(c.subject) ? undefined : c.files.find((f) => f.status !== 'D' && LANES.test(f.file))?.file;
    // What is not a hash is no commit to ask about.
    return file && HASH.test(c.sha) && !reports.has(reportKey(root, c.sha, file)) ? [{ sha: c.sha, file }] : [];
  });
  let whole = true;
  const more = { left: MORE_SHOWS };
  for (let i = 0; i < need.length; i += PER_SHOW) {
    whole = (await askReports(root, need.slice(i, i + PER_SHOW), more)) && whole;
  }
  return whole;
}

/**
 * A batch that git refuses, or whose output passes the cap, is asked again in halves, so that one odd commit costs only
 * itself. A git that is late, missing or crashed would be so for each half too: that waits for the next reading.
 */
async function askReports(root: string, batch: { sha: string; file: string }[], more: { left: number }): Promise<boolean> {
  const r = await git(
    root,
    ['--literal-pathspecs', 'show', '--format=%x1e%H', '--unified=0', '--no-color', '--no-renames', '--src-prefix=a/', '--dst-prefix=b/',
      '--end-of-options', ...batch.map((x) => x.sha), '--', ...new Set(batch.map((x) => x.file))],
    30_000,
  );
  if (!r.ok) {
    if (batch.length === 1 || !(r.code === 128 || r.over) || more.left < 2) {
      return false;
    }
    more.left -= 2;
    const half = Math.ceil(batch.length / 2);
    const first = await askReports(root, batch.slice(0, half), more);
    return (await askReports(root, batch.slice(half), more)) && first;
  }
  let whole = true;
  const shown = r.stdout.split(/^\x1e([0-9a-f]{40,64})$/m);
  for (const { sha, file } of batch) {
    const at = shown.indexOf(sha);
    if (at < 0) {
      whole = false;
      continue;
    }
    // One commit may touch several lanes files, and only its own file's parts count: a file that changes its kind
    // (a symlink that becomes a file) has two.
    const own = shown[at + 1].split(/^diff --git /m).filter((part) => part.startsWith(`a/${file} b/${file}\n`));
    if (reports.size >= MAX_REPORTS) {
      reports.delete(reports.keys().next().value as string);
    }
    reports.set(reportKey(root, sha, file), own.some((part) => WRITES_REPORT.test(part)));
  }
  return whole;
}

/** A commit that writes the lane file's "Report" section, or says in its subject that it is the report. */
async function isReport(root: string, c: Commit, file: string, asked: boolean): Promise<boolean> {
  if (SAYS_REPORT.test(c.subject)) {
    return true;
  }
  if (!asked && !reports.has(reportKey(root, c.sha, file))) {
    await learnReports(root, [c]);
  }
  return reports.get(reportKey(root, c.sha, file)) ?? false;
}

// The poll rebuilds the snapshot every few seconds while a view is open. The events are kept per branch tip and made
// again every two minutes (the window slides, and a record's file may be edited); the log is read once per tip, since
// with the tip unmoved a later window only holds fewer of the same commits.
const CACHE_MS = 120_000;
const cache = new Map<string, { at: number; result: { events: ActivityEvent[]; note?: string } }>();
const logs = new Map<string, { at: number; commits: Commit[] }>();

export function clearActivityCache(): void {
  cache.clear();
  logs.clear();
  reports.clear();
  clearGitAnswers();
}

export async function readActivity(root: string, opts: ActivityOptions): Promise<{ events: ActivityEvent[]; note?: string }> {
  const since = new Date(opts.now - opts.hours * 3600_000).toISOString();
  if (!safeBranch(opts.branch)) {
    return { events: [], note: 'The integration branch name is not a plain branch name, so its history is not read.' };
  }
  const head = await kept(`tip\0${root}\0${opts.branch}`, await branchStamp(root, opts.branch), async () => {
    const r = await git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${opts.branch}^{commit}`]);
    return { ok: r.ok, value: r };
  });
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
  const { whole, ...result } = await readHistory(root, opts, since, head.stdout.trim(), key);
  if (cache.size > 16) {
    cache.clear();
  }
  // What a time-out left out is asked for again next time.
  if (whole) {
    cache.set(key, { at: opts.now, result });
  }
  return result;
}

/** The window's commits, oldest first: read from git, or what was read for this tip less what has left the window. */
async function readLog(root: string, opts: ActivityOptions, since: string, tip: string, read: string): Promise<Commit[] | { error: string }> {
  const key = [read, await shallowMark(root)].join('\0');
  const had = logs.get(key);
  if (had && opts.now >= had.at) {
    // git counts whole seconds.
    const from = Math.floor(Date.parse(since) / 1000) * 1000;
    return had.commits.filter((c) => c.at >= from);
  }
  const r = await git(root, [
    'log',
    `--since=${since}`,
    `--max-count=${opts.maxCommits ?? 300}`,
    '--no-renames',
    '--name-status',
    '--format=%x1e%H%x1f%ct%x1f%s%x1f%P',
    '--end-of-options',
    // The tip the answer is kept under, not the branch: a commit may land in between.
    tip,
    '--',
  ]);
  if (!r.ok) {
    return { error: r.error ?? 'git failed' };
  }
  // git lists newest first; turned round, a stable sort keeps git's order for commits made in the same second.
  const commits = parseLog(r.stdout).reverse().sort((a, b) => a.at - b.at);
  if (logs.size > 16) {
    logs.clear();
  }
  logs.set(key, { at: opts.now, commits });
  return commits;
}

async function readHistory(root: string, opts: ActivityOptions, since: string, tip: string, read: string): Promise<{ events: ActivityEvent[]; note?: string; whole: boolean }> {
  const commits = await readLog(root, opts, since, tip, read);
  if (!Array.isArray(commits)) {
    return { events: [], note: `The history of ${opts.branch} could not be read (${commits.error}).`, whole: false };
  }
  const whole = await learnReports(root, commits);
  const events: ActivityEvent[] = [];
  for (const c of commits) {
    const e = await classify(root, c, true);
    if (e) {
      events.push({ id: `e${events.length + 1}`, ...e });
    }
  }
  const note = events.length
    ? undefined
    : `No board record changed on ${opts.branch} in the last ${opts.hours} hours.`;
  return { events, note, whole };
}
