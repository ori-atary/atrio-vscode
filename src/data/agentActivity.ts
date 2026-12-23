// The whole of one sub-agent's transcript, for its page: what it has done, in counts and in safe words. It is read only
// for the sub-agent whose page is open, at most FULL_MAX_BYTES back from its end on first sight and then only what was
// added, in chunks, so the extension host is never held. Nothing of a prompt, a command, a full path or a tool's output
// is kept: a result is looked at for its error mark, how its first lines say the call ended, and what a test runner or
// git says in it, of which only the outcome and two numbers are kept.

import * as fs from 'fs';
import { Certainty, CommandClass } from './commands';
import { isRecord, str } from './fsutil';
import { Act, actOf, phaseOf } from './phase';
import { saysCommitted, testResult } from './summaries';
import { baseName, briefFromPrompt, lastSentence, oneLine, safeLine, toolStep, usageTokens } from './subagents';
import { firstPrompt } from './transcripts';
import { AgentPhase } from './types';

export const FULL_MAX_BYTES = 16 * 1024 * 1024;
const CHUNK = 512 * 1024;
const MAX_LINE = 4 * 1024 * 1024;
export const MAX_STEPS = 15;
export const MAX_FILES = 12;
/** Calls kept to fold into the last steps. */
const KEPT = 200;
const KEPT_AGENTS = 4;

/** 'unknown': the record does not say how it went. 'refused': the call was stopped before it ran. */
export type Outcome = 'passed' | 'failed' | 'unknown' | 'running' | 'refused';

export interface AgentStep {
  at?: number;
  /** What it did, in the panel's own words and base names. */
  text: string;
  /** The sub-agent's own short description, or last sentence, where that is safe to show. */
  note?: string;
  /** For a test run or a commit, and 'failed' for another call whose result is marked as an error. */
  outcome?: Outcome;
  /** A test run's counts, where its runner's summary gives them. */
  passed?: number;
  failed?: number;
  /** What a test run or a commit is while the record has no result of it. */
  doing?: string;
  /** How many calls this line folds, when more than one; the outcome is then the last one's. */
  count?: number;
}

export interface AgentActivity {
  /** Only the end of the transcript was read: the counts are of that part. */
  partial: boolean;
  /** When its first line was written, and the brief id its prompt's first lines name. */
  firstAt?: number;
  brief?: string;
  steps: number;
  errors: number;
  files: { name: string; times: number }[];
  filesTotal: number;
  tests: { runs: number; last?: { outcome: Outcome; at?: number; passed?: number; failed?: number } };
  commits: { made: number; unsure: number };
  latest?: AgentStep;
  recent: AgentStep[];
  phase?: AgentPhase;
  model?: string;
  tokens?: number;
  tokensAt?: number;
  lastWrite: number;
}

interface Call {
  act: Act;
  tool: string;
  at?: number;
  /** A file's base name, a host, or whom a message went to. */
  name?: string;
  /** The file a change was made to, to count two of one name apart. Never leaves this file. */
  path?: string;
  note?: string;
  shell?: CommandClass;
  background?: boolean;
  /** What the step shows: of its commit where it is one, else of its test run. */
  outcome?: Outcome;
  /** Of its test run, which a commit later in the same call does not change. */
  testOutcome?: Outcome;
  passed?: number;
  failed?: number;
}

class Tracker {
  steps = 0;
  errors = 0;
  runs = 0;
  made = 0;
  unsure = 0;
  reported = false;
  model?: string;
  tokens?: number;
  tokensAt?: number;
  calls: Call[] = [];
  /** The latest test runs, the refused ones taken out. */
  tests: Call[] = [];
  readonly files = new Map<string, { name: string; times: number; order: number }>();
  private changes = 0;
  private readonly open = new Map<string, Call>();
  private readonly seen = new Set<string>();

  line(raw: string): void {
    let rec: unknown;
    try {
      rec = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isRecord(rec) || !isRecord(rec.message)) {
      return;
    }
    const msg = rec.message;
    const t = Date.parse(str(rec.timestamp) ?? '');
    const at = Number.isNaN(t) ? undefined : t;
    if (rec.type === 'assistant') {
      this.said(msg, at);
    } else if (rec.type === 'user') {
      // Anything handed to it after its report starts it again.
      this.reported = false;
      if (Array.isArray(msg.content)) {
        for (const b of msg.content) {
          if (isRecord(b) && b.type === 'tool_result' && typeof b.tool_use_id === 'string') {
            this.result(b.tool_use_id, b.is_error === true, b.content);
          }
        }
      }
    }
  }

  private said(msg: Record<string, unknown>, at: number | undefined): void {
    const model = str(msg.model);
    if (model && !model.startsWith('<')) {
      this.model = model;
    }
    const tokens = usageTokens(msg.usage);
    if (tokens !== undefined) {
      this.tokens = tokens;
      this.tokensAt = at;
    }
    if (!Array.isArray(msg.content)) {
      return;
    }
    for (const b of msg.content) {
      if (!isRecord(b)) {
        continue;
      }
      if (b.type === 'tool_use' && typeof b.name === 'string' && typeof b.id === 'string' && !this.seen.has(b.id)) {
        this.seen.add(b.id);
        this.call(b.id, b.name, isRecord(b.input) ? b.input : {}, at);
      } else if (b.type === 'text' && typeof b.text === 'string' && b.text.trim() && msg.stop_reason === 'end_turn') {
        this.reported = true;
        this.keep({ act: 'report', tool: '', at, note: lastSentence(b.text) || undefined });
      }
    }
  }

  private keep(c: Call): void {
    this.calls.push(c);
    if (this.calls.length > KEPT * 2) {
      this.calls = this.calls.slice(-KEPT);
    }
  }

  private call(id: string, name: string, input: Record<string, unknown>, at: number | undefined): void {
    const { act, shell } = actOf(name, input);
    const safe = toolStep(name, input);
    const file = str(input.file_path) ?? str(input.notebook_path);
    const c: Call = { act, tool: safe.tool ?? 'a tool', at, shell };
    if (name === 'Read' || act === 'edit') {
      c.name = file ? oneLine(baseName(file), 80) : undefined;
      c.path = act === 'edit' ? file : undefined;
    } else if (name === 'WebFetch' || name === 'SendMessage') {
      c.name = safe.text;
    } else if (name === 'TodoWrite') {
      c.note = safeLine(safe.text) || undefined;
    } else if (shell || act === 'agent') {
      c.note = safe.text || undefined;
    }
    if (shell) {
      c.background = input.run_in_background === true || input.run_in_background === 'true';
      if (shell.test || shell.commit) {
        c.outcome = 'running';
      }
    }
    this.steps++;
    this.reported = false;
    if (shell?.test) {
      this.runs++;
      this.tests.push(c);
      if (this.tests.length > 20) {
        this.tests.shift();
      }
    }
    this.open.set(id, c);
    if (this.open.size > 500) {
      this.open.delete(this.open.keys().next().value as string);
    }
    this.keep(c);
  }

  private result(id: string, error: boolean, content: unknown): void {
    if (error) {
      this.errors++;
    }
    const c = this.open.get(id);
    if (!c) {
      return;
    }
    this.open.delete(id);
    const head = resultHead(content);
    // A hook, a permission or the tool itself turned the call away: it did not run.
    const refused = error && /^\s*(<tool_use_error>|PreToolUse|Permission|The user doesn't want|Hook )/i.test(head);
    if (c.path && !error) {
      const had = this.files.get(c.path);
      this.files.set(c.path, { name: c.name ?? '', times: (had?.times ?? 0) + 1, order: ++this.changes });
    }
    const shell = c.shell;
    if (!shell || !c.outcome) {
      if (error) {
        c.outcome = refused ? 'refused' : c.shell ? undefined : 'failed';
      }
      return;
    }
    if (refused) {
      c.outcome = 'refused';
      if (shell.test) {
        this.runs--;
        this.tests = this.tests.filter((x) => x !== c);
      }
      return;
    }
    const text = resultText(content);
    // The notice comes after whatever the call had printed by then.
    const hidden = c.background || /^Command (?:running in (?:the )?background|was (?:manually )?(?:backgrounded|moved to the background)|did not complete [^\n]*moved to the background)/im.test(text);
    // An exit code of the command's own; a time-out, or a program that could not be run, says nothing of a test.
    const code = Number(/^\s*Exit code (\d+)/.exec(head)?.[1] ?? NaN);
    const failed = error && Number.isFinite(code) && ![124, 126, 127, 130, 137, 143].includes(code);
    const lost = error && cdFailed(content);
    const read = (sure: Certainty): Outcome => (hidden || sure.aside ? 'unknown' : !error ? (sure.ok ? 'passed' : 'unknown') : failed && sure.bad && !(sure.cd && lost) ? 'failed' : 'unknown');
    if (shell.commit) {
      // git's own line for the call's one commit settles it, whatever came after it.
      const commit = !hidden && shell.commit.reads && !shell.commit.aside && saysCommitted(text) ? 'passed' : read(shell.commit);
      this.made += commit === 'passed' ? 1 : 0;
      this.unsure += commit === 'unknown' ? 1 : 0;
      c.outcome = commit;
    }
    if (shell.test) {
      // Where the call gives no one run to speak of, or the folder was not changed, nothing is said. A failure the
      // one summary counts is taken; a pass needs a result with nothing against it, as it came from the run.
      const run = shell.test;
      const said = hidden || !run.reads || (run.cd && lost) ? undefined : testResult(text);
      const green = !error && said?.clean && run.reads === 'whole' && (said.passes ?? 0) > 0;
      c.testOutcome = !said ? 'unknown' : said.fails ? 'failed' : error ? read(run) : green ? 'passed' : 'unknown';
      [c.passed, c.failed] = said && (said.fails || green) ? [said.passes, said.fails] : [];
      c.outcome = c.act === 'commit' ? c.outcome : c.testOutcome;
    }
  }
}

/** A shell's own words for a change of folder that did not happen: bash and sh, zsh, PowerShell, cmd. */
const CD_FAILED =
  /\b(?:cd|pushd): [^\n]*(?:No such file or directory|Not a directory)|\b(?:cd|pushd): (?:no such file or directory|not a directory|can't cd to)|\b(?:Set-Location|Push-Location|cd|sl|chdir|pushd)\s*:\s*Cannot\s+find\s+path|The system cannot find the path specified/i;

/** Whether the result's first lines say the folder was not changed. Only this yes or no leaves; the text does not. */
function cdFailed(content: unknown): boolean {
  return CD_FAILED.test(resultHead(content, 2000).split('\n').slice(0, 8).join('\n'));
}

/** The whole text of a result, where a runner or git says how it went. It is not kept. */
function resultText(content: unknown): string {
  const blocks = Array.isArray(content) ? content.map((b) => (isRecord(b) && typeof b.text === 'string' ? b.text : '')).join('\n') : '';
  return typeof content === 'string' ? content : blocks;
}

/** The first characters of a result, to tell how the call ended. They are not kept. */
function resultHead(content: unknown, length = 300): string {
  if (typeof content === 'string') {
    return content.slice(0, length);
  }
  const first = Array.isArray(content) ? content.find((b) => isRecord(b) && typeof b.text === 'string') : undefined;
  return first ? (first as { text: string }).text.slice(0, length) : '';
}

/** A run of calls of one kind, in one line. */
function said(run: Call[]): AgentStep {
  const c = run[run.length - 1];
  const n = run.length;
  const names = new Set(run.map((x) => x.name ?? ''));
  const one = names.size === 1 && c.name;
  const times = n > 1 ? ` ${n} times` : '';
  const out: AgentStep = { at: c.at, text: '', ...(n > 1 ? { count: n } : {}) };
  switch (c.act) {
    case 'read':
      if (c.tool === 'WebSearch') {
        out.text = `searched the web${times}`;
      } else if (c.tool === 'WebFetch') {
        out.text = n > 1 ? `read ${n} web pages` : `read ${c.name ?? 'a web page'}`;
      } else {
        out.text = one ? `read ${c.name}${times}` : n > 1 ? `read ${names.size} files` : 'read a file';
      }
      break;
    case 'edit':
      out.text = one ? `changed ${c.name}${times}` : n > 1 ? `changed ${names.size} files` : 'changed a file';
      break;
    case 'search':
      out.text = `searched the files${times}`;
      break;
    case 'test':
      out.text = `ran the tests${times}`;
      break;
    case 'commit':
      out.text = `ran a commit${times}`;
      break;
    case 'build':
      out.text = `ran a build${times}`;
      break;
    case 'command':
      out.text = n > 1 ? `ran ${n} commands` : 'ran a command';
      break;
    case 'agent':
      out.text = n > 1 ? `started ${n} sub-agents` : 'started a sub-agent';
      break;
    case 'report':
      out.text = c.tool ? `sent ${c.name ?? 'a message'}` : 'wrote its report';
      break;
    default:
      out.text = `used ${c.tool}${times}`;
  }
  if (c.outcome === 'refused') {
    // It never ran, so it is not said to have.
    out.text = c.act === 'test' ? 'tried to run the tests' : c.act === 'commit' ? 'tried a commit' : c.act === 'edit' ? `tried to change ${c.name ?? 'a file'}` : 'tried a step';
  }
  if (c.shell?.test && c.act !== 'test' && !(c.act === 'commit' && (c.outcome === 'passed' || c.outcome === 'failed'))) {
    out.text += ', with a test run';
  }
  if (n === 1 && c.note) {
    out.note = c.note;
  }
  if (c.outcome) {
    out.outcome = c.outcome;
  }
  // Calls with no shell fold only where all failed or none did, so their outcome is every one's, not the last's.
  if (!c.shell) {
    delete out.count;
  }
  if (c.act === 'test' && c.passed !== undefined) {
    out.passed = c.passed;
    out.failed = c.failed;
  }
  if (c.outcome === 'running') {
    out.doing = c.act === 'commit' ? 'committing' : c.act === 'test' ? 'running the tests' : undefined;
  }
  if (c.act === 'commit' && c.outcome === 'passed') {
    out.text = n > 1 ? `committed ${n} times` : 'committed';
    delete out.outcome;
    delete out.count;
  } else if (c.act === 'commit' && c.outcome === 'failed') {
    out.text = `tried to commit${times}`;
  }
  if (c.act === 'commit' && c.shell?.test && out.outcome === undefined) {
    out.text += ', with a test run';
  }
  return out;
}

function folds(a: Call, b: Call): boolean {
  // A call that was turned away is said alone, and a report is never folded into another.
  return a.act === b.act && a.act !== 'report' && (a.act !== 'other' || a.tool === b.tool) && (a.act !== 'read' || a.tool === b.tool) && (!!a.shell || (a.outcome === 'failed') === (b.outcome === 'failed')) && a.outcome !== 'refused' && b.outcome !== 'refused'
    // One still going is said on its own, and commits fold only where they went the same way.
    && a.outcome !== 'running' && b.outcome !== 'running' && (a.act !== 'commit' || a.outcome === b.outcome);
}

function view(t: Tracker, partial: boolean, lastWrite: number): Omit<AgentActivity, 'firstAt' | 'brief'> {
  const runs: Call[][] = [];
  for (const c of t.calls.slice(-KEPT)) {
    const run = runs[runs.length - 1];
    if (run && folds(run[0], c)) {
      run.push(c);
    } else {
      runs.push([c]);
    }
  }
  const changed = [...t.files.values()].sort((a, b) => b.order - a.order);
  const test = t.tests[t.tests.length - 1];
  const last = t.calls[t.calls.length - 1];
  return {
    partial,
    steps: t.steps,
    errors: t.errors,
    files: changed.slice(0, MAX_FILES).map((f) => ({ name: f.name, times: f.times })),
    filesTotal: changed.length,
    tests: { runs: t.runs, last: test ? { outcome: test.testOutcome ?? 'running', at: test.at, ...(test.passed === undefined ? {} : { passed: test.passed, failed: test.failed }) } : undefined },
    commits: { made: t.made, unsure: t.unsure },
    latest: last ? said([last]) : undefined,
    recent: runs.slice(-MAX_STEPS).map(said),
    phase: phaseOf(t.calls.slice(-20).map((c) => c.act), t.reported),
    model: t.model,
    tokens: t.tokens,
    tokensAt: t.tokensAt,
    lastWrite,
  };
}

interface State {
  tracker: Tracker;
  /** The end of the last whole line read. */
  offset: number;
  size: number;
  mtimeMs: number;
  partial: boolean;
  head: { firstAt?: number; brief?: string };
}

const states = new Map<string, State>();
const reading = new Map<string, Promise<AgentActivity | undefined>>();
/** For tests: how many bytes of transcripts have been read for pages. */
export const counters = { bytes: 0 };

export function resetAgentReads(): void {
  states.clear();
  counters.bytes = 0;
}

/** What a sub-agent's transcript says it did. Undefined when it cannot be read. One read of a file at a time. */
export function readAgentActivity(file: string): Promise<AgentActivity | undefined> {
  const before = reading.get(file) ?? Promise.resolve(undefined);
  const next = before.then(() => readOnce(file)).catch(() => undefined);
  reading.set(file, next);
  void next.then(() => {
    if (reading.get(file) === next) {
      reading.delete(file);
    }
  });
  return next;
}

async function readOnce(file: string): Promise<AgentActivity> {
  const st = await fs.promises.stat(file);
  let s = states.get(file);
  if (!s || st.size !== s.size || st.mtimeMs !== s.mtimeMs) {
    // A file that shrank was replaced; one that grew by more than the bound is taken from its end again.
    if (!s || st.size < s.offset || st.size - s.offset > FULL_MAX_BYTES) {
      const start = Math.max(0, st.size - FULL_MAX_BYTES);
      const head = await firstPrompt(file);
      s = { tracker: new Tracker(), offset: start, size: 0, mtimeMs: 0, partial: start > 0, head: { firstAt: head.at, brief: briefFromPrompt(head.text) } };
    }
    await readOn(file, s, st.size);
    s.size = st.size;
    s.mtimeMs = st.mtimeMs;
  }
  states.delete(file);
  states.set(file, s);
  while (states.size > KEPT_AGENTS) {
    states.delete(states.keys().next().value as string);
  }
  return { ...view(s.tracker, s.partial, s.mtimeMs), ...s.head };
}

/** Takes the whole lines from the offset to `end`; a line still being written is left for the next read. */
async function readOn(file: string, s: State, end: number): Promise<void> {
  const handle = await fs.promises.open(file, 'r');
  try {
    let at = s.offset;
    // A first read that starts inside the file starts inside a line.
    let skip = s.partial && s.size === 0;
    let held: Buffer[] = [];
    let heldLength = 0;
    while (at < end) {
      const buf = Buffer.alloc(Math.min(CHUNK, end - at));
      const { bytesRead } = await handle.read(buf, 0, buf.length, at);
      if (!bytesRead) {
        break;
      }
      counters.bytes += bytesRead;
      const data = buf.subarray(0, bytesRead);
      let from = 0;
      for (let nl = data.indexOf(0x0a, from); nl >= 0; nl = data.indexOf(0x0a, from)) {
        if (!skip) {
          held.push(data.subarray(from, nl));
          s.tracker.line(Buffer.concat(held).toString('utf8'));
        }
        skip = false;
        held = [];
        heldLength = 0;
        from = nl + 1;
        s.offset = at + from;
      }
      if (from < data.length && !skip) {
        held.push(data.subarray(from));
        heldLength += data.length - from;
        if (heldLength > MAX_LINE) {
          // Longer than any line a person's work writes: passed over, and the counts say a part was not read.
          held = [];
          heldLength = 0;
          skip = true;
          s.partial = true;
        }
      }
      at += bytesRead;
      if (skip) {
        s.offset = at;
      }
    }
  } finally {
    await handle.close().catch(() => undefined);
  }
}
