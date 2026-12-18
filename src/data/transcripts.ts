// Role transcripts, read on this machine only and from their tail only. Claude Code writes one JSON line per event
// to <claude config>/projects/<project slug>/<session>.jsonl, and a sub-agent's own lines to
// <slug>/<session>/subagents/agent-<id>.jsonl. This reader takes the last messages a role wrote, the sub-agent calls
// it made (with the short description it gave each one), and whether those sub-agents are still writing.
// Nothing read here is written anywhere or sent anywhere.

import * as fs from 'fs';
import * as path from 'path';
import { isRecord, listDir, readTail, statOrNull, str } from './fsutil';
import { SubAgent, TranscriptMessage, TranscriptView } from './types';

export const TAIL_BYTES = 768 * 1024;
const STALE_CALL_MS = 6 * 3600_000;
const HEAD_BYTES = 16 * 1024;

const locate = new Map<string, string>();

/** Finds <claudeDir>/projects/<any>/<sid>.jsonl. The slug rule differs by platform, so this looks, not computes. */
export async function findTranscript(claudeDir: string, sessionId: string): Promise<string | undefined> {
  if (!/^[A-Za-z0-9-]{8,80}$/.test(sessionId)) {
    return undefined;
  }
  const known = locate.get(sessionId);
  if (known && (await statOrNull(known))) {
    return known;
  }
  const projects = path.join(claudeDir, 'projects');
  for (const slug of await listDir(projects)) {
    const file = path.join(projects, slug, `${sessionId}.jsonl`);
    const st = await statOrNull(file);
    if (st?.isFile()) {
      locate.set(sessionId, file);
      return file;
    }
  }
  return undefined;
}

interface ToolUse {
  id: string;
  name: string;
  input: Record<string, unknown>;
  at?: number;
}

/** Text a person would read, without the harness's own wrappers. */
function visibleText(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  return content
    .filter((b) => isRecord(b) && b.type === 'text' && typeof b.text === 'string')
    .map((b) => (b as { text: string }).text)
    .join('\n');
}

const HARNESS_TEXT = /^\s*<(command-name|command-message|command-args|local-command-stdout|local-command-stderr|system-reminder|task-notification|user-prompt-submit-hook|bash-input|bash-stdout|bash-stderr)\b/;

export function isHarnessText(text: string): boolean {
  return HARNESS_TEXT.test(text) || text.startsWith('Caveat: The messages below were generated');
}

/**
 * The tool call a task notification reports as ended, or undefined. Claude Code tells the window that a background
 * task is over with a user line of the form <task-notification> <task-id>..</task-id> <tool-use-id>..</tool-use-id>
 * ... <status>completed</status>; the tool-use id is the Agent call that started it.
 */
export function taskEnd(text: string): string | undefined {
  if (!/^\s*<task-notification>/.test(text)) {
    return undefined;
  }
  const id = /<tool-use-id>([^<]+)<\/tool-use-id>/.exec(text)?.[1]?.trim();
  const status = /<status>([^<]+)<\/status>/.exec(text)?.[1]?.trim().toLowerCase();
  return id && status && /^(completed|failed|killed|stopped|error)$/.test(status) ? id : undefined;
}

export interface ParsedTail {
  messages: TranscriptMessage[];
  toolUses: ToolUse[];
  results: Set<string>;
  /** Background calls whose end Claude Code reported in a task notification (completed, failed, killed, stopped). */
  ended: Set<string>;
  compactions: number;
  lastAt?: number;
  model?: string;
}

export function parseLines(text: string, maxMessages = 40): ParsedTail {
  const messages: TranscriptMessage[] = [];
  const toolUses: ToolUse[] = [];
  const results = new Set<string>();
  const ended = new Set<string>();
  let compactions = 0;
  let lastAt: number | undefined;
  let model: string | undefined;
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
    if (!isRecord(rec)) {
      continue;
    }
    const ts = str(rec.timestamp);
    const at = ts ? Date.parse(ts) : NaN;
    if (!Number.isNaN(at)) {
      lastAt = Math.max(lastAt ?? 0, at);
    }
    if (rec.type === 'system' && rec.subtype === 'compact_boundary') {
      compactions++;
      // A foreground call made before the compaction cannot still be waited on by the context after it. A
      // background agent goes on running across the compaction, so it stays.
      for (let i = toolUses.length - 1; i >= 0; i--) {
        if (toolUses[i].input.run_in_background !== true) {
          toolUses.splice(i, 1);
        }
      }
      continue;
    }
    if (rec.isSidechain === true || rec.isMeta === true) {
      continue;
    }
    const msg = isRecord(rec.message) ? rec.message : undefined;
    if (!msg) {
      continue;
    }
    if (rec.type === 'assistant') {
      model = str(msg.model) ?? model;
      if (Array.isArray(msg.content)) {
        for (const b of msg.content) {
          if (isRecord(b) && b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task') && typeof b.id === 'string') {
            toolUses.push({ id: b.id, name: b.name, input: isRecord(b.input) ? b.input : {}, at: Number.isNaN(at) ? undefined : at });
          }
        }
      }
      const t = visibleText(msg.content).trim();
      if (t) {
        messages.push({ who: 'assistant', text: t, at: Number.isNaN(at) ? undefined : at });
      }
    } else if (rec.type === 'user') {
      if (Array.isArray(msg.content)) {
        for (const b of msg.content) {
          if (isRecord(b) && b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
            results.add(b.tool_use_id);
          }
        }
      }
      const t = visibleText(msg.content).trim();
      const end = taskEnd(t);
      if (end) {
        ended.add(end);
      }
      if (t && !isHarnessText(t)) {
        messages.push({ who: 'user', text: t, at: Number.isNaN(at) ? undefined : at });
      }
    }
  }
  return { messages: messages.slice(-maxMessages), toolUses, results, ended, compactions, lastAt, model };
}

function agentKind(type: string | undefined): SubAgent['kind'] {
  const t = (type ?? '').toLowerCase();
  if (t.includes('review')) {
    return 'reviewer';
  }
  if (t.includes('worker')) {
    return 'worker';
  }
  return 'other';
}

interface SubFile {
  file: string;
  mtimeMs: number;
  firstPrompt: string;
}

async function subagentFiles(transcript: string, sinceMs: number): Promise<SubFile[]> {
  const dir = path.join(transcript.slice(0, -'.jsonl'.length), 'subagents');
  const out: SubFile[] = [];
  for (const name of await listDir(dir)) {
    if (!name.endsWith('.jsonl')) {
      continue;
    }
    const file = path.join(dir, name);
    const st = await statOrNull(file);
    if (!st || st.mtimeMs < sinceMs) {
      continue;
    }
    out.push({ file, mtimeMs: st.mtimeMs, firstPrompt: await firstPrompt(file) });
  }
  return out;
}

async function firstPrompt(file: string): Promise<string> {
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(file, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buf, 0, HEAD_BYTES, 0);
    for (const raw of buf.subarray(0, bytesRead).toString('utf8').split('\n')) {
      try {
        const rec = JSON.parse(raw) as unknown;
        if (isRecord(rec) && rec.type === 'user' && isRecord(rec.message)) {
          const t = visibleText(rec.message.content).trim();
          if (t) {
            return t;
          }
        }
      } catch {
        // a cut line at the end of the head
      }
    }
  } catch {
    // unreadable: no prompt
  } finally {
    await handle?.close().catch(() => undefined);
  }
  return '';
}

function samePrompt(a: string, b: string): boolean {
  const n = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 300);
  return !!a && !!b && n(a) === n(b);
}

export interface TranscriptOptions {
  now: number;
  /** A sub-agent whose transcript changed within this many minutes counts as live. */
  activeMinutes: number;
  /** The transcript counts as working when it changed within this many seconds. */
  workingSeconds?: number;
}

export async function readTranscriptView(file: string | undefined, opts: TranscriptOptions): Promise<TranscriptView> {
  if (!file) {
    return { found: false, note: 'No transcript for this session on this machine.', messages: [], subAgents: [], recentSubAgentFiles: 0, compactions: 0 };
  }
  const tail = await readTail(file, TAIL_BYTES);
  if (!tail) {
    return { found: false, note: 'The transcript could not be read.', messages: [], subAgents: [], recentSubAgentFiles: 0, compactions: 0 };
  }
  const parsed = parseLines(tail.text);
  const since = opts.now - opts.activeMinutes * 60_000;
  const files = await subagentFiles(file, since);
  const subAgents: SubAgent[] = [];
  const matched = new Set<string>();
  for (const u of parsed.toolUses) {
    const prompt = str(u.input.prompt) ?? '';
    const background = u.input.run_in_background === true;
    const f = files.find((x) => !matched.has(x.file) && samePrompt(x.firstPrompt, prompt));
    // A foreground call with no result yet is running, unless it is so old that the window must have stopped
    // without one (a crash or a closed window leaves no result behind).
    const fresh = u.at === undefined || opts.now - u.at < STALE_CALL_MS;
    const pendingForeground = !background && !parsed.results.has(u.id) && fresh;
    if (background && parsed.ended.has(u.id)) {
      // Claude Code said it is over; its file stays fresh for a few minutes but nothing runs any more.
      if (f) {
        matched.add(f.file);
      }
      continue;
    }
    if (!background && parsed.results.has(u.id)) {
      // A foreground call returns when its sub-agent is done: with its result in the transcript, nothing runs any more,
      // though the sub-agent's file stays fresh for a few minutes.
      if (f) {
        matched.add(f.file);
      }
      continue;
    }
    if (!f && !pendingForeground) {
      continue;
    }
    if (f) {
      matched.add(f.file);
    }
    const type = str(u.input.subagent_type);
    subAgents.push({
      id: u.id,
      kind: agentKind(type),
      title: (str(u.input.description) ?? '').trim() || 'No title in the record',
      agentType: type,
      startedAt: u.at,
      background,
      src: { file: 'transcript (this machine)' },
    });
  }
  return {
    found: true,
    lastActivity: Math.max(tail.mtimeMs, parsed.lastAt ?? 0),
    messages: parsed.messages,
    subAgents,
    recentSubAgentFiles: files.length,
    compactions: parsed.compactions,
    model: parsed.model,
  };
}
