// The longer text behind an event on the activity map. By default it is read, not written: the record the commit
// added or the lines it added to a record, as they stood in that commit (git show), so the text cannot drift from
// the event. An optional summary by the CEO's own Claude Code (`claude -p`) is experimental, off by default, asks
// each time with its budget, and is labelled as a model's summary wherever it shows.

import { spawn, ChildProcess } from 'child_process';
import * as os from 'os';
import { git } from '../data/git';
import { frontmatter, plain, title } from '../data/markdown';
import { ActivityEvent } from '../data/types';

export interface Explanation {
  eventId: string;
  short: string;
  /** Read from the records, in order. */
  long: string[];
  /** The files the text came from, with the commit. */
  from: string[];
  summary?: { text: string; by: 'model'; at: number };
}

const MAX_FILE = 256 * 1024;

export async function explain(root: string, e: ActivityEvent): Promise<Explanation> {
  const out: Explanation = { eventId: e.id, short: e.what, long: [], from: [] };
  if (!/^[0-9a-f]{7,64}$/.test(e.commit)) {
    out.long.push('The event names no commit the panel can read.');
    return out;
  }
  const files = e.files.filter((f) => f.endsWith('.md')).slice(0, 3);
  for (const f of files) {
    const diff = await git(root, ['show', '--format=', '--no-color', '--unified=0', e.commit, '--', f], 10_000);
    if (!diff.ok) {
      continue;
    }
    const added = /^new file mode/m.test(diff.stdout);
    if (added) {
      const body = await git(root, ['show', `${e.commit}:${f}`], 10_000);
      if (body.ok && body.stdout.length < MAX_FILE) {
        out.long.push(...fromNewRecord(body.stdout));
        out.from.push(`${f} at ${e.commit.slice(0, 8)} (added)`);
      }
    } else {
      const lines = addedLines(diff.stdout);
      if (lines.length) {
        out.long.push(...lines);
        out.from.push(`${f} at ${e.commit.slice(0, 8)} (lines added)`);
      }
    }
    if (out.long.length >= 6) {
      break;
    }
  }
  if (!out.long.length) {
    out.long.push('The commit changes no record the panel reads as text; its subject line is all there is.');
  }
  out.long = out.long.slice(0, 6);
  return out;
}

/** A new record: its title, the facts its frontmatter gives, and its first paragraph. */
export function fromNewRecord(text: string): string[] {
  const out: string[] = [];
  const fm = frontmatter(text);
  const facts = ['verdict', 'must_fix', 'kind', 'class', 'stage', 'grant_tokens', 'to']
    .filter((k) => fm.fields[k] && fm.fields[k] !== '[]')
    .map((k) => `${k.replace('_', ' ')}: ${plain(fm.fields[k], 80)}`);
  const t = title(text);
  if (t) {
    out.push(plain(t.text.replace(/^#\s+/, ''), 240));
  }
  if (facts.length) {
    out.push(facts.join('; '));
  }
  const body = text.split(/\r?\n/).slice(Math.max(fm.bodyStart, (t?.line ?? 0)));
  const para: string[] = [];
  for (const l of body) {
    if (!l.trim()) {
      if (para.length) {
        break;
      }
      continue;
    }
    if (/^#{1,6}\s/.test(l) || /^```/.test(l)) {
      if (para.length) {
        break;
      }
      continue;
    }
    para.push(l.trim());
  }
  if (para.length) {
    out.push(plain(para.join(' '), 600));
  }
  return out;
}

/** The prose lines a diff added, skipping headings, tables and blank lines. */
export function addedLines(diff: string): string[] {
  const out: string[] = [];
  for (const l of diff.split(/\r?\n/)) {
    if (!l.startsWith('+') || l.startsWith('+++')) {
      continue;
    }
    const t = l.slice(1).trim();
    if (!t || /^#{1,6}\s/.test(t) || /^\|/.test(t) || /^---$/.test(t)) {
      continue;
    }
    out.push(plain(t.replace(/^[-*]\s+/, ''), 400));
    if (out.length >= 4) {
      break;
    }
  }
  return out;
}

export function summaryPrompt(e: ActivityEvent, x: Explanation): string {
  return [
    'You are reading one commit from a software project run by a human CEO and three AI roles (a CTO, an Architect',
    'and a Team Lead). In at most two plain sentences, say what this change means for the CEO and whether anything',
    'now waits on him. Use only the text below; if it does not say, say that it does not say.',
    '',
    `Commit subject: ${e.what}`,
    `Files: ${e.files.slice(0, 10).join(', ')}`,
    '',
    ...x.long,
  ].join('\n');
}

/**
 * Ask the CEO's own Claude Code for a two-sentence summary. No tools, no saved session, a hard budget. Returns the
 * text, or throws with the reason in words.
 */
export function modelSummary(command: string, budgetUsd: number, prompt: string, timeoutMs = 120_000, onChild?: (c: ChildProcess | undefined) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    // Run outside the project, so the call loads none of the project's own instructions, hooks or skills (the
    // gauge's hooks among them): the prompt carries everything it needs.
    const cwd = os.tmpdir();
    const args = ['-p', '--tools', '', '--no-session-persistence', '--max-budget-usd', budgetUsd.toFixed(2), '--output-format', 'text'];
    let child;
    try {
      child = spawn(command, args, { cwd, shell: false, windowsHide: true, env: { ...process.env } });
    } catch (e) {
      reject(new Error(startError(command, e as NodeJS.ErrnoException)));
      return;
    }
    onChild?.(child);
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`no answer in ${timeoutMs / 1000} seconds`));
    }, timeoutMs);
    child.stdout.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
      if (stdout.length > 64 * 1024) {
        child.kill();
      }
    });
    child.stderr.on('data', (d: Buffer) => {
      stderr += d.toString('utf8').slice(0, 4096);
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      onChild?.(undefined);
      reject(new Error(startError(command, e as NodeJS.ErrnoException)));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      onChild?.(undefined);
      if (code === 0 && stdout.trim()) {
        resolve(plain(stdout.trim(), 800));
      } else {
        reject(new Error(`'${command} -p' ended with code ${code}${stderr ? `: ${stderr.trim().split(/\r?\n/)[0]}` : ''}`));
      }
    });
    child.stdin.end(prompt, 'utf8');
  });
}

/** Why the command did not start, in words, with the usual Windows cause named. */
export function startError(command: string, e: NodeJS.ErrnoException): string {
  const base = `could not start '${command}': ${e.message}`;
  if (process.platform === 'win32' && (e.code === 'EINVAL' || /\.(cmd|bat)$/i.test(command))) {
    return `${base}. On Windows a .cmd or .bat launcher cannot be started without a shell; set atrio.ctoPanel.claudeCommand to the full path of claude.exe`;
  }
  if (e.code === 'ENOENT') {
    return `${base}. Set atrio.ctoPanel.claudeCommand to the full path of the Claude Code command`;
  }
  return base;
}
