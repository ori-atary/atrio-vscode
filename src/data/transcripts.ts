// Role transcripts, read on this machine only and from their tail only. Claude Code writes one JSON line per event
// to <claude config>/projects/<project slug>/<session>.jsonl, and a sub-agent's own lines to
// <slug>/<session>/subagents/agent-<id>.jsonl. This reader takes the last messages a role wrote, the sub-agent calls
// it made (with the short description it gave each one), and whether those sub-agents are still writing.
// Nothing read here is written anywhere or sent anywhere.

import * as fs from 'fs';
import * as path from 'path';
import { isPrepareNotice } from '../actions/stepRules';
import { isRecord, listDir, readJson, readTail, statOrNull, str } from './fsutil';
import { QUIET_MS } from './phase';
import { briefFromPrompt, laneFromTitle, readCap, readSubDetail } from './subagents';
import { EndedSubAgent, SubAgent, SubAgentEnd, SubAgentKind, TranscriptMessage, TranscriptView } from './types';

export const TAIL_BYTES = 768 * 1024;
const STALE_CALL_MS = 6 * 3600_000;
/**
 * A sub-agent not reported ended stays listed this long after its last write, as quiet: no record says it is over. The
 * same hours a call with no result gets.
 */
export const QUIET_KEPT_MS = STALE_CALL_MS;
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

const SUBAGENT_FILE = /^agent-[A-Za-z0-9_-]+\.jsonl$/;

/** A session's sub-agents folder: <the session's transcript without .jsonl>/subagents. */
function subagentDir(transcript: string): string {
  return path.join(transcript.slice(0, -'.jsonl'.length), 'subagents');
}

/** The name the snapshot keeps for a sub-agent's own file: its file name, and only one that can be opened again. */
function transcriptNameOf(file: string): string | undefined {
  const name = path.basename(file);
  return SUBAGENT_FILE.test(name) ? name : undefined;
}

/**
 * A sub-agent's own transcript, found again from its role's session and its file name: <the session's transcript
 * without .jsonl>/subagents/<name>. Only a name of the form agent-<id>.jsonl is taken, so nothing outside that folder
 * can be named. Undefined when the session's transcript or the file is not on this machine.
 */
export async function subAgentTranscript(claudeDir: string, sessionId: string, name: string): Promise<string | undefined> {
  if (!SUBAGENT_FILE.test(name)) {
    return undefined;
  }
  const transcript = await findTranscript(claudeDir, sessionId);
  if (!transcript) {
    return undefined;
  }
  const file = path.join(subagentDir(transcript), name);
  return (await statOrNull(file))?.isFile() ? file : undefined;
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

/**
 * Every id a task notification reports as ended: its tool-use id, when it has one, and its task id. When the Team
 * Lead wakes a sub-agent again with SendMessage, the end of that run is reported with the task id alone, and for an
 * Agent task the task id is the sub-agent's own id (its file is agent-<task id>.jsonl).
 */
export function taskEndIds(text: string): string[] {
  return taskEndInfo(text)?.ids ?? [];
}

/** The ids a task notification reports as ended, with how it ended (an "error" status reads as failed). */
export function taskEndInfo(text: string): { ids: string[]; status: Exclude<SubAgentEnd, 'finished'> } | undefined {
  if (!/^\s*<task-notification>/.test(text)) {
    return undefined;
  }
  const status = /<status>([^<]+)<\/status>/.exec(text)?.[1]?.trim().toLowerCase();
  if (!status || !/^(completed|failed|killed|stopped|error)$/.test(status)) {
    return undefined;
  }
  const ids = [/<tool-use-id>([^<]+)<\/tool-use-id>/.exec(text)?.[1]?.trim(), /<task-id>([^<]+)<\/task-id>/.exec(text)?.[1]?.trim()].filter((x): x is string => !!x);
  return ids.length ? { ids, status: status === 'error' ? 'failed' : (status as Exclude<SubAgentEnd, 'finished'>) } : undefined;
}

/**
 * Whether a tool result says its call went on in the background. Claude Code now starts an Agent call in the
 * background without `run_in_background` in its input, and answers it at once with "Async agent launched
 * successfully."; that answer is not the end of the call.
 */
function launchedText(content: unknown): boolean {
  const t = typeof content === 'string' ? content : visibleText(content);
  return /^\s*Async agent launched\b/.test(t);
}

/** A call's own input asks for the background (the flag is written as true or as "true"). */
function asksBackground(input: Record<string, unknown>): boolean {
  return input.run_in_background === true || input.run_in_background === 'true';
}

export type Notice = NonNullable<TranscriptView['notice']>;

/**
 * The newest Prepare notice after this line: a line a person typed (or one queued while the window was busy) that is
 * the notice starts it again, and the first turn that ends after it answers it.
 */
export function noticeAfter(rec: Record<string, unknown>, notice: Notice | undefined): Notice | undefined {
  if (rec.isSidechain === true || rec.isMeta === true) {
    return notice;
  }
  const at = Date.parse(str(rec.timestamp) ?? '');
  if (Number.isNaN(at)) {
    return notice;
  }
  const msg = isRecord(rec.message) ? rec.message : undefined;
  if (rec.type === 'assistant') {
    // Claude Code writes its own lines as the assistant's (an API error, a usage or login limit): the model did not
    // answer, so they do not end the turn the notice waits for.
    if (rec.isApiErrorMessage === true || msg?.model === '<synthetic>') {
      return notice;
    }
    const over = msg?.stop_reason === 'end_turn' || msg?.stop_reason === 'stop_sequence';
    return over && notice && notice.answeredAt === undefined && at >= notice.at ? { at: notice.at, answeredAt: at } : notice;
  }
  let typed: unknown;
  if (rec.type === 'user') {
    typed = msg?.content;
  } else if (rec.type === 'attachment' && isRecord(rec.attachment)) {
    const a = rec.attachment;
    // A peer's message is queued the same way; it is marked as one.
    const person = a.isMeta !== true && !(isRecord(a.origin) && a.origin.kind !== 'human');
    typed = a.type === 'queued_command' && a.commandMode === 'prompt' && person ? a.prompt : undefined;
  }
  return isPrepareNotice(visibleText(typed)) ? { at } : notice;
}

export interface ParsedTail {
  notice?: Notice;
  messages: TranscriptMessage[];
  toolUses: ToolUse[];
  results: Set<string>;
  /** Where in the tail each call's result came, by line number, to set it against a later SendMessage. */
  resultLine: Map<string, number>;
  /** Each SendMessage the window sent, to whom (an agent's id or name), and on which line of the tail. */
  sends: { to: string; line: number }[];
  /** Calls that went on in the background: by their input, by a result saying the agent was launched, or by meta. */
  background: Set<string>;
  /**
   * Background tasks whose end Claude Code reported in a task notification (completed, failed, killed, stopped), by
   * tool-use id and by task id, each with the time of its latest end (Infinity where the line has no time).
   */
  ended: Map<string, number>;
  /** How each reported end went, by the same ids: the status of the latest notification. */
  endStatus: Map<string, Exclude<SubAgentEnd, 'finished'>>;
  compactions: number;
  lastAt?: number;
  model?: string;
}

/**
 * `knownBackground`: calls known from elsewhere to run in the background (the sub-agents' meta files, by tool-use id).
 */
export function parseLines(text: string, maxMessages = 40, knownBackground: ReadonlySet<string> = new Set()): ParsedTail {
  const messages: TranscriptMessage[] = [];
  const toolUses: ToolUse[] = [];
  const results = new Set<string>();
  const resultLine = new Map<string, number>();
  const sends: { to: string; line: number }[] = [];
  let lineNo = 0;
  const background = new Set<string>(knownBackground);
  const ended = new Map<string, number>();
  const endStatus = new Map<string, Exclude<SubAgentEnd, 'finished'>>();
  let compactions = 0;
  let lastAt: number | undefined;
  let model: string | undefined;
  let notice: Notice | undefined;
  for (const raw of text.split('\n')) {
    lineNo++;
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
    notice = noticeAfter(rec, notice);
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
        if (!background.has(toolUses[i].id)) {
          toolUses.splice(i, 1);
        }
      }
      continue;
    }
    // Claude Code queues a notification for a busy window (a queue-operation line) before it hands it over as a user
    // line; the end is reported as it is queued.
    const queued = queuedNotification(rec);
    if (queued) {
      for (const id of queued.ids) {
        ended.set(id, Number.isNaN(at) ? Infinity : Math.max(ended.get(id) ?? 0, at));
        endStatus.set(id, queued.status);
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
          if (isRecord(b) && b.type === 'tool_use' && b.name === 'SendMessage' && isRecord(b.input) && typeof b.input.to === 'string') {
            sends.push({ to: b.input.to.trim(), line: lineNo });
          }
          if (isRecord(b) && b.type === 'tool_use' && (b.name === 'Agent' || b.name === 'Task') && typeof b.id === 'string') {
            const input = isRecord(b.input) ? b.input : {};
            toolUses.push({ id: b.id, name: b.name, input, at: Number.isNaN(at) ? undefined : at });
            if (asksBackground(input)) {
              background.add(b.id);
            }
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
            resultLine.set(b.tool_use_id, lineNo);
            if (launchedText(b.content)) {
              background.add(b.tool_use_id);
            }
          }
        }
      }
      const t = visibleText(msg.content).trim();
      const end = taskEndInfo(t);
      for (const id of end?.ids ?? []) {
        ended.set(id, Number.isNaN(at) ? Infinity : Math.max(ended.get(id) ?? 0, at));
        endStatus.set(id, end!.status);
      }
      if (t && !isHarnessText(t)) {
        messages.push({ who: 'user', text: t, at: Number.isNaN(at) ? undefined : at });
      }
    }
  }
  return { messages: messages.slice(-maxMessages), toolUses, results, resultLine, sends, background, ended, endStatus, compactions, lastAt, model, notice };
}

export function agentKind(type: string | undefined): SubAgentKind {
  const t = (type ?? '').toLowerCase();
  if (t.includes('review')) {
    return 'reviewer';
  }
  if (t.includes('worker')) {
    return 'worker';
  }
  if (t.includes('helper')) {
    return 'helper';
  }
  return 'other';
}

// A title that says the sub-agent reviews: it opens with "Review" (or "Fresh review", "Delta re-review", ...), ends
// as one ("Item 12 delta review", "review of the fix") or has "review:" or "review (". A doing word at its start, or
// "after", "from" or "for" before the review, says it is other work. A miss is better than a false mark.
const ABOUT = /\b(?:after|from|for)\s+(?:the\s+)?(?:re-?)?review/i;
const DOES = /^(?:fix(?:es|ed|ing)?|address|apply|answer|build|write|add|implement|update|record|merge|prepare|act|respond)\b/i;
const REVIEWS = /^(?:(?:fresh|delta|second|final|independent)\s+)*(?:re-?)?review(?:er)?\b(?!\s+(?:fix|findings|comments|feedback|notes|page))|\b(?:re-?)?review(?:er)?(?::|\s+\(|(?:\s+(?:of|at)\b.*|(?:\s+round)?\s+\d+)?$)/i;
/** Agent types that say nothing of what the sub-agent is for. */
const GENERAL = new Set(['', 'general-purpose', 'claude', 'fork']);

/** The kind by the agent's type; where the type says nothing, a reviewer by its title, which is then inferred. */
export function kindOf(type: string | undefined, title: string): { kind: SubAgentKind; kindFrom?: 'title' } {
  const kind = agentKind(type);
  if (kind === 'other' && GENERAL.has((type ?? '').toLowerCase()) && !DOES.test(title) && !ABOUT.test(title) && REVIEWS.test(title)) {
    return { kind: 'reviewer', kindFrom: 'title' };
  }
  return { kind };
}

interface SubFile {
  file: string;
  mtimeMs: number;
  firstPrompt: string;
  /** The time of its first line: when it started. */
  firstAt?: number;
  /** The meta's `model`: the model its call asked for ("sonnet"), when its own transcript names none. */
  model?: string;
  /** From agent-<id>.meta.json: the Agent call that started this sub-agent, and how it was asked to run. */
  toolUseId?: string;
  requestShape?: string;
  agentType?: string;
  description?: string;
  /** The sub-agent's own id, from its file name: the task id its end notifications carry. */
  agentId?: string;
  /**
   * The meta's `finished`: Claude Code writes it true as the run ends and takes it away when the sub-agent is woken
   * again. Its absence proves nothing: Claude Code of September and October 2026 wrote `requestShape` but never
   * `finished`, and older metas carry neither.
   */
  finished?: boolean;
}

/**
 * Whether a sub-agent is over, by its latest state: its meta says finished, or an end was reported for it (by the
 * call's tool-use id or its own id) no earlier than its file's last write. A sub-agent woken again writes after the end
 * of its earlier run, so that end no longer counts.
 */
function subEnded(f: SubFile, callId: string | undefined, ended: Map<string, number>): boolean {
  if (f.finished === true) {
    return true;
  }
  const at = Math.max(callId ? ended.get(callId) ?? -Infinity : -Infinity, f.agentId ? ended.get(f.agentId) ?? -Infinity : -Infinity);
  return at >= f.mtimeMs - 1000;
}

/**
 * `headSince`: the first lines (the prompt, for matching a call and its brief) are read only for files written since
 * then, the live ones; a file of earlier today needs only its stat and meta.
 */
async function subagentFiles(transcript: string, sinceMs: number, headSince = sinceMs): Promise<SubFile[]> {
  const dir = subagentDir(transcript);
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
    const meta = await readJson(file.slice(0, -'.jsonl'.length) + '.meta.json', 64 * 1024);
    // A sub-agent's own sub-agents are kept in the same folder; they are not this window's.
    if (isRecord(meta) && (str(meta.parentAgentId) || (typeof meta.spawnDepth === 'number' && meta.spawnDepth > 1))) {
      continue;
    }
    const head = st.mtimeMs >= headSince ? await firstPrompt(file) : { text: '' };
    out.push({
      file,
      mtimeMs: st.mtimeMs,
      firstPrompt: head.text,
      firstAt: head.at,
      model: isRecord(meta) ? str(meta.model) : undefined,
      toolUseId: isRecord(meta) ? str(meta.toolUseId) : undefined,
      requestShape: isRecord(meta) ? str(meta.requestShape) : undefined,
      agentType: isRecord(meta) ? str(meta.agentType) : undefined,
      description: isRecord(meta) ? str(meta.description) : undefined,
      agentId: /^agent-(.+)\.jsonl$/.exec(name)?.[1],
      finished: isRecord(meta) && meta.finished === true,
    });
  }
  return out;
}

/** A file's first prompt never changes once written: kept, so that a refresh does not read it again. */
const prompts = new Map<string, { text: string; at?: number }>();
const KEPT_PROMPTS = 200;

export async function firstPrompt(file: string): Promise<{ text: string; at?: number }> {
  const had = prompts.get(file);
  if (had) {
    return had;
  }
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
            const at = Date.parse(str(rec.timestamp) ?? '');
            const found = { text: t, at: Number.isNaN(at) ? undefined : at };
            prompts.set(file, found);
            if (prompts.size > KEPT_PROMPTS) {
              prompts.delete(prompts.keys().next().value as string);
            }
            return found;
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
  return { text: '' };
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
  /** The project's root, where `.claude/agents/<type>.md` declares a sub-agent's window cap. */
  projectRoot?: string;
  /** Where "today" starts, for the ended sub-agents; local midnight of `now` when absent. */
  dayStart?: number;
  /**
   * For a sub-project's window, which lies outside the project and may long be closed: a call with no result counts
   * only while its sub-agent's file is being written, and nothing under projectRoot is read through a link out of it.
   */
  outsideProject?: boolean;
}

/** At most this many ended sub-agents are listed. */
export const MAX_ENDED = 20;
const END_SLACK_MS = 5 * 60_000;

export async function readTranscriptView(file: string | undefined, opts: TranscriptOptions): Promise<TranscriptView> {
  if (!file) {
    return { found: false, note: 'No transcript for this session on this machine.', messages: [], subAgents: [], recentSubAgentFiles: 0, compactions: 0 };
  }
  const tail = await readTail(file, TAIL_BYTES);
  if (!tail) {
    return { found: false, note: 'The transcript could not be read.', messages: [], subAgents: [], recentSubAgentFiles: 0, compactions: 0 };
  }
  const since = opts.now - opts.activeMinutes * 60_000;
  const dayStart = opts.dayStart ?? new Date(opts.now).setHours(0, 0, 0, 0);
  const keptSince = Math.min(since, opts.now - QUIET_KEPT_MS);
  // And those of the calls a window may still wait on, to tell how long one of them has been quiet.
  const dayFiles = await subagentFiles(file, Math.min(keptSince, dayStart), keptSince);
  const files = dayFiles.filter((x) => x.mtimeMs >= since);
  // Those written lately: one of them with no end on record is listed, however quiet.
  const kept = dayFiles.filter((x) => x.mtimeMs >= keptSince);
  const metaBackground = new Set(dayFiles.filter((x) => x.toolUseId && x.requestShape === 'background').map((x) => x.toolUseId as string));
  const parsed = parseLines(tail.text, 40, metaBackground);
  // End notifications that have left the tail: what the incremental scan of this file has found so far.
  const scanned = await scanEnds(file);
  // The notice can have left the tail: the same scan keeps the newest one it has seen.
  const scan = endScans.get(file);
  const notice = newerNotice(parsed.notice, scan?.notice);
  const readSince = tail.size <= TAIL_BYTES ? 0 : (scan?.since ?? opts.now);
  for (const [id, e] of scanned) {
    if (!parsed.ended.has(id) || (parsed.ended.get(id) ?? 0) < e.at) {
      parsed.ended.set(id, e.at);
      parsed.endStatus.set(id, e.status);
    }
  }
  const subAgents: SubAgent[] = [];
  // Each live sub-agent's own file, for reading its detail here; the view gets the file name only.
  const paths = new Map<SubAgent, string>();
  const matched = new Set<string>();
  for (const u of parsed.toolUses) {
    const prompt = str(u.input.prompt) ?? '';
    const background = parsed.background.has(u.id);
    // The meta file names the call that started the sub-agent; the prompt is matched only where no meta names one.
    // A foreground call with no result yet is running, unless it is so old that the window must have stopped
    // without one (a crash or a closed window leaves no result behind).
    const fresh = u.at === undefined || opts.now - u.at < STALE_CALL_MS;
    const pendingForeground = !background && !parsed.results.has(u.id) && fresh;
    const f =
      kept.find((x) => x.toolUseId === u.id) ??
      (pendingForeground && !opts.outsideProject ? dayFiles.find((x) => x.toolUseId === u.id) : undefined) ??
      files.find((x) => !x.toolUseId && !matched.has(x.file) && samePrompt(x.firstPrompt, prompt));
    if (background && (f ? subEnded(f, u.id, parsed.ended) : parsed.ended.has(u.id))) {
      // Claude Code said it is over; its file stays fresh for a few minutes but nothing runs any more.
      if (f) {
        matched.add(f.file);
      }
      continue;
    }
    // A foreground call returns when its sub-agent is done: with its result in the transcript, nothing runs any more,
    // though the sub-agent's file stays fresh for a few minutes. Unless the window woke it again: a SendMessage to it
    // (by its id or the name it was given) after the result, and no end of that run reported since.
    const name = str(u.input.name);
    const resultAt = parsed.resultLine.get(u.id) ?? Infinity;
    const woken =
      !!f &&
      parsed.sends.some((s) => s.line > resultAt && (s.to === f.agentId || (!!name && s.to === name))) &&
      !subEnded(f, u.id, parsed.ended);
    if (!background && parsed.results.has(u.id) && !woken) {
      if (f) {
        matched.add(f.file);
      }
      continue;
    }
    // A sub-project's window may long be closed: there a foreground call counts only while its file is being written.
    if (opts.outsideProject && !background && (!f || !files.includes(f))) {
      if (f) {
        matched.add(f.file);
      }
      continue;
    }
    if (!f && (!pendingForeground || opts.outsideProject)) {
      continue;
    }
    if (f) {
      matched.add(f.file);
    }
    const type = str(u.input.subagent_type) ?? f?.agentType;
    const title = (str(u.input.description) ?? '').trim() || 'No title in the record';
    const sub: SubAgent = {
      id: u.id,
      ...kindOf(type, title),
      title,
      agentType: type,
      startedAt: u.at ?? f?.firstAt,
      background,
      src: { file: 'transcript (this machine)' },
      agentId: f?.agentId,
      transcriptName: f && transcriptNameOf(f.file),
      lane: laneFromTitle(title),
      brief: briefFromPrompt(prompt) ?? (f ? briefFromPrompt(f.firstPrompt) : undefined),
      model: f?.model,
      modelFrom: f?.model ? 'meta' : undefined,
    };
    subAgents.push(sub);
    if (f) {
      paths.set(sub, f.file);
    }
  }
  // A busy Team Lead writes megabytes while its workers run, so a background call made long ago can lie before the
  // tail read here. Its sub-agent's meta file still names the call: a fresh sub-agent file whose call is not in the
  // tail, and whose end the tail does not report, is listed from its meta.
  const seen = new Set(parsed.toolUses.map((u) => u.id));
  for (const f of kept) {
    if (!f.toolUseId || f.requestShape !== 'background' || seen.has(f.toolUseId) || subEnded(f, f.toolUseId, parsed.ended)) {
      continue;
    }
    seen.add(f.toolUseId);
    const title = (f.description ?? '').trim() || 'No title in the record';
    const sub: SubAgent = {
      id: f.toolUseId,
      ...kindOf(f.agentType, title),
      title,
      agentType: f.agentType,
      startedAt: f.firstAt,
      background: true,
      src: { file: 'sub-agent meta file (this machine)' },
      agentId: f.agentId,
      transcriptName: transcriptNameOf(f.file),
      lane: laneFromTitle(title),
      brief: briefFromPrompt(f.firstPrompt),
      model: f.model,
      modelFrom: f.model ? 'meta' : undefined,
    };
    subAgents.push(sub);
    paths.set(sub, f.file);
  }
  await Promise.all(subAgents.map((a) => addDetail(a, paths.get(a), opts.now, opts.projectRoot, opts.outsideProject)));
  const endedToday = endedSubAgents(dayFiles, parsed, new Set(paths.values()), dayStart);
  return {
    found: true,
    lastActivity: Math.max(tail.mtimeMs, parsed.lastAt ?? 0),
    messages: parsed.messages,
    subAgents,
    endedToday,
    recentSubAgentFiles: files.length,
    compactions: parsed.compactions,
    model: parsed.model,
    notice,
    readSince,
  };
}

function newerNotice(a: Notice | undefined, b: Notice | undefined): Notice | undefined {
  if (!a || !b) {
    return a ?? b;
  }
  if (a.at !== b.at) {
    return a.at > b.at ? a : b;
  }
  return a.answeredAt !== undefined ? a : b;
}

/**
 * What a live sub-agent's own files say: its model, its latest step, the context it holds and the cap its definition
 * declares. Without its file (a foreground call whose file is not found) it stays as the call gives it.
 */
async function addDetail(a: SubAgent, file: string | undefined, now: number, root: string | undefined, insideOnly?: boolean): Promise<void> {
  if (!file) {
    return;
  }
  const d = await readSubDetail(file);
  if (d.model) {
    a.model = d.model;
    a.modelFrom = 'transcript';
  }
  a.lastWrite = d.lastWrite;
  a.step = d.step;
  a.phase = d.lastWrite !== undefined && now - d.lastWrite >= QUIET_MS ? 'quiet' : d.phase;
  if (d.tokens !== undefined) {
    const cap = root ? await readCap(root, a.agentType, insideOnly) : {};
    a.context = { tokens: d.tokens, at: d.tokensAt, cap: cap.cap, capSrc: cap.src };
  }
}

/**
 * The sub-agents of today that are over, by the same rules as the live list: an end notification for its call or its
 * own id no earlier than its file's last write, or its meta's `finished`. How it ended is the notification's status;
 * "finished" where only the meta says so. Newest first, at most MAX_ENDED.
 */
function endedSubAgents(files: SubFile[], parsed: ParsedTail, live: Set<string>, dayStart: number): EndedSubAgent[] {
  const out: EndedSubAgent[] = [];
  for (const f of files) {
    if (live.has(f.file) || !subEnded(f, f.toolUseId, parsed.ended)) {
      continue;
    }
    const ids = [f.toolUseId, f.agentId].filter((x): x is string => !!x && parsed.ended.has(x));
    const last = ids.sort((x, y) => (parsed.ended.get(y) ?? 0) - (parsed.ended.get(x) ?? 0))[0];
    const endAt = last ? parsed.ended.get(last) ?? -Infinity : -Infinity;
    // The notification's status says how, when it is about this run: no earlier than the file's last write, or, for
    // one the meta also calls finished, within END_SLACK_MS of it (Claude Code writes the file's last lines and the
    // meta a moment after it sends the notification). An end older than that is an earlier run's, woken since.
    const byNote = last !== undefined && endAt >= f.mtimeMs - (f.finished ? END_SLACK_MS : 1000);
    const how: SubAgentEnd = byNote ? parsed.endStatus.get(last) ?? 'finished' : 'finished';
    const at = byNote && Number.isFinite(endAt) ? endAt : f.mtimeMs;
    if (at < dayStart) {
      continue;
    }
    const call = f.toolUseId ? parsed.toolUses.find((u) => u.id === f.toolUseId) : undefined;
    const type = f.agentType ?? (call ? str(call.input.subagent_type) : undefined);
    const title = (f.description ?? (call ? str(call.input.description) : undefined) ?? '').trim() || 'No title in the record';
    out.push({
      id: f.toolUseId ?? f.agentId ?? path.basename(f.file),
      agentId: f.agentId,
      ...kindOf(type, title),
      title,
      agentType: type,
      lane: laneFromTitle(title),
      how,
      at,
      transcriptName: transcriptNameOf(f.file),
      src: { file: byNote ? 'transcript (this machine)' : 'sub-agent meta file (this machine)' },
    });
  }
  return out.sort((x, y) => (y.at ?? 0) - (x.at ?? 0)).slice(0, MAX_ENDED);
}

/** A task notification Claude Code queued for the window: a queue-operation line whose content is one. */
function queuedNotification(rec: Record<string, unknown>): ReturnType<typeof taskEndInfo> {
  return rec.type === 'queue-operation' && rec.operation === 'enqueue' && typeof rec.content === 'string' ? taskEndInfo(rec.content.trim()) : undefined;
}

/** On first sight of a transcript, how far back from its end the scan for end notifications goes. */
export const END_SCAN_BACK = 16 * 1024 * 1024;
/** At most this many new bytes are scanned per read; the rest at the next one. */
export const END_SCAN_STEP = 8 * 1024 * 1024;

type EndSeen = { status: Exclude<SubAgentEnd, 'finished'>; at: number };
interface EndScan {
  /** Where the next scan starts: the end of the last whole line read. Bytes before the first scan's start are never read. */
  offset: number;
  ends: Map<string, EndSeen>;
  /** The newest Prepare notice seen, and whether a turn has ended since. */
  notice?: Notice;
  /** 0 when the scan began at the file's start, else the time of the first line it read. */
  since?: number;
}

/**
 * End notifications by tool-use id and task id, kept in memory per transcript. A busy Team Lead writes a megabyte a
 * minute or two, so a notification leaves the tail read above soon after it comes. On first sight of a file this reads
 * back from its end once, at most END_SCAN_BACK, for notification lines only; each later read scans only the bytes
 * added since, at most END_SCAN_STEP at a time. A file shorter than what was scanned has been replaced: start again.
 * Nothing is kept on disk: after a reload the first read rebuilds what it can reach, and an end beyond that stays
 * "finished" (its meta's word), not a guess.
 */
const endScans = new Map<string, EndScan>();

/** For tests: forget what was scanned. */
export function resetEndScans(): void {
  endScans.clear();
}

export async function scanEnds(file: string): Promise<Map<string, EndSeen>> {
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(file, 'r');
    const size = (await handle.stat()).size;
    let scan = endScans.get(file);
    if (!scan || size < scan.offset) {
      scan = { offset: 0, ends: new Map() };
      endScans.set(file, scan);
      const start = Math.max(0, size - END_SCAN_BACK);
      scan.offset = start + (await scanRange(handle, start, size, start > 0, scan, true));
      return scan.ends;
    }
    if (size > scan.offset) {
      const end = Math.min(size, scan.offset + END_SCAN_STEP);
      const taken = await scanRange(handle, scan.offset, end, false, scan, true);
      // A step with no line end in it at all (never in a real transcript) is passed over, not read for ever.
      scan.offset = taken === 0 && end < size ? end : scan.offset + taken;
    }
    return scan.ends;
  } catch {
    return endScans.get(file)?.ends ?? new Map();
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

/**
 * Reads [start, end) and records the end notifications in it. `cutHead`: the first line is partial, skip it.
 * `wholeLines`: stop at the last full line and return the bytes taken, so a line still being written is read next time.
 */
async function scanRange(handle: fs.promises.FileHandle, start: number, end: number, cutHead: boolean, scan: EndScan, wholeLines = false): Promise<number> {
  const buf = Buffer.alloc(end - start);
  const { bytesRead } = await handle.read(buf, 0, buf.length, start);
  let data = buf.subarray(0, bytesRead);
  let taken = data.length;
  if (wholeLines) {
    const nl = data.lastIndexOf(0x0a);
    taken = nl + 1;
    data = data.subarray(0, taken);
  }
  let text = data.toString('utf8');
  if (cutHead) {
    const nl = text.indexOf('\n');
    text = nl >= 0 ? text.slice(nl + 1) : '';
  }
  const ends = scan.ends;
  if (scan.since === undefined) {
    const first = cutHead ? Date.parse(/"timestamp":"([^"]+)"/.exec(text)?.[1] ?? '') : 0;
    scan.since = Number.isNaN(first) ? undefined : first;
  }
  for (const raw of text.split('\n')) {
    const asks = raw.includes('the ATRIO panel in VS Code');
    const turn = !!scan.notice && scan.notice.answeredAt === undefined && (raw.includes('"end_turn"') || raw.includes('"stop_sequence"'));
    const note = raw.includes('task-notification');
    if (!asks && !turn && !note) {
      continue;
    }
    let rec: unknown;
    try {
      rec = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!isRecord(rec) || rec.isSidechain === true) {
      continue;
    }
    scan.notice = noticeAfter(rec, scan.notice);
    if (!note) {
      continue;
    }
    const info = queuedNotification(rec) ?? (rec.type === 'user' && isRecord(rec.message) ? taskEndInfo(visibleText(rec.message.content).trim()) : undefined);
    if (!info) {
      continue;
    }
    const t = Date.parse(str(rec.timestamp) ?? '');
    const at = Number.isNaN(t) ? Infinity : t;
    for (const id of info.ids) {
      const had = ends.get(id);
      if (!had || had.at <= at) {
        ends.set(id, { status: info.status, at });
      }
    }
  }
  return taken;
}
