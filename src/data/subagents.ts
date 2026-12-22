// One sub-agent, read from its own files: <session>/subagents/agent-<id>.jsonl and its .meta.json. Only the tail of
// the transcript is read (they run to megabytes), and only what a person needs to follow the work is kept: the model,
// the last step in safe words, the context in use. The prompt it was given is never kept: only a brief id read from
// its first lines. A command or a full path never leaves this file: a tool call is said by its own short description,
// a file by its base name.

import * as fs from 'fs';
import * as path from 'path';
import { isRecord, num, readTail, readText, str } from './fsutil';
import { Source, SubAgentStep } from './types';

export const SUB_TAIL_BYTES = 256 * 1024;
export const STEP_CHARS = 120;

/** "Lane Gates phase 1 worker", "Review Lane GitEnv at cf8c5c90", "Review lane E1": the word after "Lane". */
export function laneFromTitle(title: string | undefined): string | undefined {
  const m = /\b[Ll]ane\s+([A-Z0-9][A-Za-z0-9_-]*)/.exec(title ?? '');
  return m ? m[1].replace(/[-_]+$/, '') : undefined;
}

/** A brief id (atrio-20261216-2, ceo-trio-20261211-2) in the first three lines of a prompt, or undefined. */
export function briefFromPrompt(prompt: string | undefined): string | undefined {
  const head = (prompt ?? '')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .slice(0, 3)
    .join('\n')
    .slice(0, 600);
  return /(?<![\w-])([a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d{8}-\d{1,3})(?![\d])/.exec(head)?.[1];
}

/** Whether a file, every link followed, lies inside a folder, every link followed. False when either is missing. */
export async function liesInside(folder: string, file: string): Promise<boolean> {
  try {
    const rel = path.relative(await fs.promises.realpath(folder), await fs.promises.realpath(file));
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
  } catch {
    return false;
  }
}

/** A path's last part, for either slash. */
export function baseName(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

// A full path: a drive letter, a home or temporary folder, a UNC share, or a path that starts at ~.
const FULL_PATH = /(?:[A-Za-z]:[\\/]|\\\\[^\s\\]+\\|~[\\/]|\$\{?HOME\}?[\\/]|%USERPROFILE%[\\/]?|\/(?:tmp|home|Users|Volumes|workspace|mnt|var|private|srv|opt|etc|usr|root|c|d)\/)[^\s'"`<>|,;)]*/g;

/** Text with every full path cut to its base name. */
export function noFullPaths(text: string): string {
  return text.replace(FULL_PATH, (m) => baseName(m.replace(/[.:]+$/, '')) + (/[.:]$/.test(m) ? m.slice(-1) : ''));
}

/** One line, plain, no full paths, clipped at about `n` characters on a word. */
export function oneLine(text: string, n = STEP_CHARS): string {
  let t = noFullPaths(String(text).replace(/[`*#>]+/g, '').replace(/\s+/g, ' ').trim());
  if (t.length > n) {
    t = t.slice(0, n - 1).replace(/\s+\S*$/, '') + '\u2026';
  }
  return t;
}

const COMMANDS = 'git|npm|npx|node|python3?|py|pip|bash|sh|zsh|pwsh|powershell|cmd|cd|rm|cp|mv|ls|cat|grep|rg|sed|awk|find|echo|curl|wget|make|yarn|pnpm|gh|docker|tsc|mocha|code|vsce';
const AFTER_VERB = new RegExp(`\\b(?:with|ran|run|runs|running|using|via|executed?|called|typed)\\s+(?:${COMMANDS})\\b`, 'i');
const STARTS_WITH = new RegExp(`^(?:${COMMANDS})\\s`);

/**
 * Whether a line still looks like a command or a path once the code is cut out: a command word after "with", "ran" and
 * the like, or at its start; a word with a slash in it (a path, a branch such as issue/x, a ruling such as /cto/71: all
 * dropped, better than one leaked); a flag such as --force or -x; an environment setting such as KEY=value.
 */
export function looksLikeCommand(s: string): boolean {
  return AFTER_VERB.test(s) || STARTS_WITH.test(s) || /(^|[^\s])[\\/][^\s]|(^|\s)[\\/]\S/.test(s) || /(^|\s)--?[A-Za-z][\w-]*/.test(s) || /\b[A-Z_]{2,}=\S/.test(s);
}

/** A safe one-line text, or '' when it looks like a command or a path. */
export function safeLine(text: string): string {
  const t = oneLine(text);
  return t && !looksLikeCommand(t) ? t : '';
}

/**
 * The last sentence of a text that is safe to show, in one line: code blocks and code spans are dropped whole, and a
 * sentence that still looks like a command or a path is passed over for the one before it. '' when none is safe.
 */
export function lastSentence(text: string): string {
  const prose = text.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`[^`\n]*`?/g, ' ');
  const parts = prose
    .split(/\n\s*\n|(?<=[.!?:])\s+(?=[A-Z0-9(])|\n(?=\s*(?:[-*]|\d+[.)])\s)/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => /[A-Za-z]{2}/.test(s));
  for (let i = parts.length - 1; i >= 0; i--) {
    const t = safeLine(parts[i]);
    if (t) {
      return t;
    }
  }
  return '';
}

/**
 * A tool call in safe words. Bash by its own description, never its command; a file tool by the file's base name;
 * an Agent call by its description. Anything else by the tool's name alone.
 */
export function toolStep(name: string, input: Record<string, unknown>): Omit<SubAgentStep, 'at'> {
  const file = str(input.file_path) ?? str(input.notebook_path);
  switch (name) {
    case 'Bash':
    case 'PowerShell': {
      const d = str(input.description);
      return { tool: name, text: d ? safeLine(d) : '' };
    }
    case 'Read':
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return { tool: name, text: file ? oneLine(baseName(file)) : '' };
    case 'Agent':
    case 'Task': {
      const d = str(input.description);
      return { tool: name, text: d ? safeLine(d) : '' };
    }
    case 'Grep':
    case 'Glob':
      return { tool: name, text: 'searching the files' };
    case 'TodoWrite': {
      const todos = Array.isArray(input.todos) ? input.todos.filter(isRecord) : [];
      const now = todos.find((x) => x.status === 'in_progress');
      const t = now ? str(now.activeForm) ?? str(now.content) : undefined;
      return { tool: name, text: t ? oneLine(t) : 'its to-do list' };
    }
    case 'WebFetch': {
      const u = str(input.url);
      let host = '';
      try {
        host = u ? new URL(u).hostname : '';
      } catch {
        host = '';
      }
      return { tool: name, text: host ? `a page on ${host}` : 'a web page' };
    }
    case 'WebSearch':
      return { tool: name, text: 'a web search' };
    case 'SendMessage': {
      const to = str(input.to);
      return { tool: name, text: to && /^[\w.-]{1,40}$/.test(to) ? `a message to ${to}` : 'a message' };
    }
    default:
      return { tool: /^[\w.-]{1,80}$/.test(name) ? name : 'a tool', text: '' };
  }
}

/** The tokens a message's usage says the context holds: its input, read from the cache and written to it. */
export function usageTokens(usage: unknown): number | undefined {
  if (!isRecord(usage)) {
    return undefined;
  }
  const parts = [usage.input_tokens, usage.cache_read_input_tokens, usage.cache_creation_input_tokens].map((x) => num(x) ?? 0);
  const total = parts.reduce((a, b) => a + b, 0);
  return total > 0 ? total : undefined;
}

export interface SubDetail {
  model?: string;
  step?: SubAgentStep;
  tokens?: number;
  tokensAt?: number;
  lastWrite?: number;
}

/** The model, the latest step and the context in use, from the tail of a sub-agent's own transcript. */
export function parseSubTail(text: string): Omit<SubDetail, 'lastWrite'> {
  const out: Omit<SubDetail, 'lastWrite'> = {};
  let said: SubAgentStep | undefined;
  let bare: SubAgentStep | undefined;
  for (const raw of text.split('\n')) {
    if (!raw.trim()) {
      continue;
    }
    let rec: unknown;
    try {
      rec = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!isRecord(rec) || rec.type !== 'assistant' || !isRecord(rec.message)) {
      continue;
    }
    const msg = rec.message;
    const ts = str(rec.timestamp);
    const at = ts && !Number.isNaN(Date.parse(ts)) ? Date.parse(ts) : undefined;
    const model = str(msg.model);
    if (model && !model.startsWith('<')) {
      out.model = model;
    }
    const tokens = usageTokens(msg.usage);
    if (tokens !== undefined) {
      out.tokens = tokens;
      out.tokensAt = at;
    }
    if (!Array.isArray(msg.content)) {
      continue;
    }
    for (const b of msg.content) {
      if (!isRecord(b)) {
        continue;
      }
      if (b.type === 'tool_use' && typeof b.name === 'string') {
        const st = { ...toolStep(b.name, isRecord(b.input) ? b.input : {}), at };
        if (st.text) {
          said = st;
        }
        bare = st;
      } else if (b.type === 'text' && typeof b.text === 'string' && b.text.trim()) {
        const t = lastSentence(b.text);
        if (t) {
          said = { text: t, at };
        }
      }
    }
  }
  // The last step that says something, with its own time: a call with no description of its own (a third of Bash
  // calls) or a sentence that looks like a command says nothing safe. With none, the last tool's name and time alone.
  const last = said ?? (bare ? { tool: bare.tool, text: '', at: bare.at } : undefined);
  if (last) {
    out.step = last;
  }
  return out;
}

export async function readSubDetail(file: string): Promise<SubDetail> {
  const tail = await readTail(file, SUB_TAIL_BYTES);
  if (!tail) {
    return {};
  }
  return { ...parseSubTail(tail.text), lastWrite: tail.mtimeMs };
}

/**
 * The window cap a sub-agent's definition declares: the frontmatter key `autoCompactWindow` of
 * <project>/.claude/agents/<type>.md (ATRIO calls it the backstop). Undefined cap when the file or the key is missing;
 * a cap is never guessed.
 */
export async function readCap(root: string, agentType: string | undefined, insideOnly = false): Promise<{ cap?: number; src?: Source }> {
  if (!agentType || !/^[A-Za-z0-9_.-]{1,64}$/.test(agentType) || agentType.startsWith('.')) {
    return {};
  }
  const rel = `.claude/agents/${agentType}.md`;
  const file = path.join(root, '.claude', 'agents', `${agentType}.md`);
  // In a folder outside the project, a link that leads out of it is not followed.
  if (insideOnly && !(await liesInside(root, file))) {
    return {};
  }
  const text = await readText(file, 64 * 1024);
  if (text === null) {
    return {};
  }
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') {
    return { src: { file: rel } };
  }
  for (let i = 1; i < lines.length; i++) {
    if (lines[i].trim() === '---') {
      break;
    }
    const m = /^autoCompactWindow:\s*["']?([0-9][0-9_,]*)["']?\s*(#.*)?$/.exec(lines[i]);
    if (m) {
      const n = Number(m[1].replace(/[_,]/g, ''));
      return Number.isFinite(n) && n > 0 ? { cap: n, src: { file: rel, line: i + 1 } } : { src: { file: rel } };
    }
  }
  return { src: { file: rel } };
}
