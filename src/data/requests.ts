// A request that can be read, read only: its file in board/decisions/requests/, the lanes that say they serve it with
// their workers, and its asks. Only the record ties one to another: a lane with no "Serves" serves nothing.

import * as fs from 'fs';
import * as path from 'path';
import { Ask, block, exact, HIDDEN, line, partsTwice, readForm, readFolder } from './asks';
import { canonLane, laneMentions, lineDate, recordTime } from './board';
import { bullets, findSection, firstSentence, Line, plain, sections } from './markdown';
import { Source } from './types';

export type RequestState = 'waiting' | 'in work' | 'done' | 'dropped' | 'unreadable';

export interface RequestRecord {
  number: string;
  state: RequestState;
  title?: string;
  asked?: string;
  briefs: string[];
  private?: boolean;
  /** The CEO's words, their lines kept. */
  what?: string;
  why?: string;
  doneWhen?: string;
  result?: string;
  problem?: string;
  /** The file could not be opened, so nothing says whether it is private: it is shown as if it were. */
  unopened?: boolean;
  src: Source;
}

export interface LaneServing {
  brief: string;
  name: string;
  serves: string[];
  /** The sub-agent's id on the newest line that gives this lane one. */
  worker?: string;
  /** The workers it had before, newest first. */
  earlier: string[];
  /** The newest state line that names this lane as a lane: its words, and its line in the file. */
  state?: { text: string; line: number };
}

export interface RequestView {
  number: string;
  request?: RequestRecord;
  briefs: string[];
  lanes: Omit<LaneServing, 'serves'>[];
  asks: Ask[];
}

const STATES = ['waiting', 'in work', 'done', 'dropped'];
const PARTS = ['What was asked', 'Why', 'Done when', 'Result'];
const BRIEF = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*-\d{8}-\d+$/;

/** By number. No folder, no request. */
export async function readRequests(root: string): Promise<RequestRecord[]> {
  const dir = path.join(root, 'board', 'decisions', 'requests');
  const folder = await fs.promises.lstat(dir).catch(() => undefined);
  if (!folder?.isDirectory()) {
    return [];
  }
  const read = await readFolder(
    dir,
    (name) => {
      // A file with another name is listed by it, unread.
      return /\.md$/i.test(name) ? Number(/^([1-9]\d{0,8})\.md$/.exec(name)?.[1] ?? 0) : undefined;
    },
    (name, n, raw, tooLong) => (n ? fromFile(String(n), raw, tooLong) : misnamed(name)),
    (r) => r.state === 'done' || r.state === 'dropped',
  );
  return read.sort((a, b) => (Number(a.number) || Infinity) - (Number(b.number) || Infinity) || a.number.localeCompare(b.number));
}

function misnamed(name: string): RequestRecord {
  const clean = name.replace(HIDDEN, '').slice(0, 80);
  const problem = 'Its name is not <number>.md with no leading zero, so it is not read as a request.';
  return { number: clean, state: 'unreadable', briefs: [], problem, src: { file: `board/decisions/requests/${clean}` } };
}

function fromFile(number: string, raw: string | null, tooLong: boolean): RequestRecord {
  const src = { file: `board/decisions/requests/${number}.md` };
  if (raw === null) {
    return { number, state: 'unreadable', briefs: [], private: true, unopened: true, problem: 'The file could not be opened.', src };
  }
  const { field, title, titleLine, parts, sections, keysTwice, unclosed, unfenced, privateElsewhere } = readForm(raw);
  const notes: string[] = [];
  const faults: string[] = [];
  if (tooLong) {
    notes.push('The file is longer than 64 KB, so only its start was read.');
  }
  if (unclosed) {
    faults.push('Its front matter has no closing "---" line.');
  }
  if (unfenced) {
    notes.push('A fenced block in it is never closed.');
  }
  for (const t of [...keysTwice, ...partsTwice(sections, parts)]) {
    const name = [...PARTS, 'kind', 'request', 'state', 'asked', 'briefs', 'private'].find((k) => k.toLowerCase() === t.key);
    if (name) {
      (t.key === 'private' || (!t.same && (t.key === 'state' || t.key === 'request')) ? faults : notes).push(`${name} is written twice.`);
    }
  }
  if (field('kind') !== 'request') {
    notes.push('Its "kind" is not "request".');
  }
  if (field('request')?.replace(/^#/, '') !== number) {
    faults.push(field('request') ? `It calls itself another request than its file, ${number}.md.` : 'The file does not say which request it is (no "request" line).');
  }
  const state = field('state')?.toLowerCase();
  if (!state || !STATES.includes(state)) {
    faults.push('Its "state" is not one of waiting, in work, done or dropped.');
  }
  // Only a plain "no" lets the words through: a slip in this line must not show a private request.
  const marked = field('private');
  if (marked !== 'yes' && marked !== 'no') {
    faults.push('Its "private" is neither yes nor no, so its words are not shown.');
  }
  const hidden = marked !== 'no' || privateElsewhere || keysTwice.some((k) => k.key === 'private');
  if (privateElsewhere && marked === 'no') {
    notes.push('Another line of its front matter speaks of private, so its words are not shown.');
  }
  const asked = /^\d{4}-\d{2}-\d{2}(?!\d)/.exec(field('asked') ?? '')?.[0];
  if (field('asked') !== asked || !asked) {
    notes.push('Its "asked" is not a date.');
  }
  const listed = field('briefs');
  const briefs = (listed ?? '').replace(/^\[|\]$/g, '').split(',').map((b) => b.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
  if (!listed || briefs.some((b) => !BRIEF.test(b))) {
    notes.push('Its "briefs" is not a list of briefs.');
  }
  const heading = line(title, 600);
  if (!heading) {
    notes.push('It has no title line.');
  }
  const missing = PARTS.filter((p) => !parts.has(p.toLowerCase()));
  if (missing.length) {
    notes.push(`Missing: ${missing.map((p) => `"${p}"`).join(', ')}.`);
  }
  const empty = PARTS.filter((p) => parts.has(p.toLowerCase()) && !parts.get(p.toLowerCase())!.some((l) => l.text.trim()));
  if (empty.length) {
    notes.push(`Empty: ${empty.map((p) => `"${p}"`).join(', ')}.`);
  }
  const shown = {
    number,
    state: (faults.length ? 'unreadable' : state) as RequestState,
    ...(faults.length || notes.length ? { problem: [...faults, ...notes].join(' ') } : {}),
    src: { ...src, line: titleLine },
  };
  if (hidden) {
    return { ...shown, briefs: [], private: true };
  }
  return {
    ...shown,
    title: heading,
    asked,
    briefs: briefs.filter((b) => BRIEF.test(b)),
    private: false,
    what: words(parts.get('what was asked')),
    why: block(parts.get('why')),
    doneWhen: block(parts.get('done when')),
    result: block(parts.get('result')),
  };
}

/** His words: the quote marks taken off, every line kept as written. */
function words(body: Line[] | undefined): string | undefined {
  return exact(body?.map((l) => ({ ...l, text: l.text.replace(/^\s*> ?/, '') })));
}

// An id of 8 or more hex digits, with or without a name before it, as Claude Code names a sub-agent's file.
const WORKER = /\bworker\s+((?:[A-Za-z][\w]*-)*[0-9a-f]{8,})(?![\w-])/gi;
/** A lanes file declares a handful; past this many the rest are left unread, and the page says so. */
export const MAX_LANES = 200;

/**
 * The lanes a lanes file declares: by a contract, by a "Lane <name>" heading or bold name, or in the plan's own list,
 * the part under the title.
 */
export function declaredLanes(text: string): string[] {
  const all = sections(text);
  const names = new Set<string>();
  for (const s of all) {
    const headed = /^(?:Contract:\s*)?[Ll]ane\s+([A-Za-z0-9][\w-]*)(?=\s*(?::|\(|$))/.exec(s.heading)?.[1];
    if (headed && !/^states?$/i.test(headed)) {
      names.add(headed);
    }
  }
  const plan = findSection(text, /^(The plan|Plan|Order)\b/i) ?? findSection(text, /^Lanes?\s*:?\s*$/i) ?? (all[0]?.level === 1 ? all[0] : undefined);
  for (const s of all.filter((x) => !/^Lane states?\b|^Report\b/i.test(x.heading))) {
    for (const l of s.body) {
      for (const m of l.text.matchAll(/\*\*Lane ([A-Za-z0-9][\w-]*)/g)) {
        names.add(m[1]);
      }
      if (s.line === plan?.line && /^\s*(?:[-*]|\d+[.)])\s+\*\*/.test(l.text)) {
        for (const m of l.text.matchAll(/\*\*([A-Z0-9][\w-]{0,24})\*\*/g)) {
          names.add(m[1]);
        }
      }
    }
  }
  return [...names];
}

/** A declared lane with the ways a line can name it, made once a file. */
interface Named {
  name: string;
  bare: RegExp;
  said: RegExp;
}

const waysOf = (declared: string[]): Named[] =>
  declared.map((name) => ({ name, bare: new RegExp(`(?<![\\w-])${name}(?![\\w-])`), said: new RegExp(`\\b[Ll]anes?\\s+${name}(?![\\w-])`, 'i') }));

/** The declared lanes a state line names in any way, anywhere in it, brackets included: more than one unties it. */
function named(text: string, declared: string[], ways: Named[]): Set<string> {
  const bare = text.replace(/[()]/g, ' ');
  const found = new Set(laneMentions(bare).flatMap((n) => canonLane(n, declared) ?? []));
  for (const w of ways) {
    if (w.bare.test(bare) || w.said.test(bare)) {
      found.add(w.name);
    }
  }
  return found;
}

// A state line is cleaned no further than this: cleaning takes long on some runs of marks.
const MAX_LINE = 4000;

// The head of a state line, after its date and time: "Lane Run ...", "**Run**" or "Run:". A bare word is no lane.
const HEAD =
  /^\s*(?:\d{4}-\d{2}-\d{2}(?:(?:,\s*|[ T])\d{1,2}:\d{2}(?::\d{2})?)?(?:\s*(?:UTC|GMT|Z|local)\b)?[\s:]*)?(?:(?:\*\*)?[Ll]ane\s+([\w-]+)|\*\*(?:[Ll]ane\s+)?([\w-]+):?\*\*|([\w-]+):)/;

/**
 * The lane a state line is of, and the workers it ties to it. A line that opens with a lane's name is that lane's,
 * whatever it names later; an id is its worker where no other lane is named before it or in its own clause. Else it is of the one lane
 * it calls "Lane <name>", where it names no other: a bare name ties nothing.
 */
function tiedLane(raw: string, declared: string[], ways: Named[]): { name: string; ids: string[] } | undefined {
  const text = plain(raw.slice(0, MAX_LINE), 4000);
  const head = HEAD.exec(raw);
  const opens = canonLane(head?.[1] ?? head?.[2] ?? head?.[3] ?? '', declared);
  const name = opens ?? [...text.matchAll(/(?<![\w-])Lane\s+([\w-]+)/g)].map((m) => canonLane(m[1], declared)).find((n) => n);
  const alone = (part: string) => [...named(part, declared, ways)].every((n) => n === name);
  if (!name || (!opens && !alone(text))) {
    return undefined;
  }
  const ids: string[] = [];
  for (const m of text.matchAll(WORKER)) {
    if (opens) {
      const end = /;|[.!?](?=\s|$)/g;
      end.lastIndex = m.index + m[0].length;
      if (!alone(text.slice(0, end.exec(text)?.index))) {
        break;
      }
    }
    ids.push(m[1]);
  }
  return { name, ids };
}

/** A state line in words: without its date and the lane's own name at its head, its first sentence. */
function stateWords(raw: string, name: string): string {
  const text = plain(raw.slice(0, MAX_LINE), 4000).replace(/^\d{4}-\d{2}-\d{2}(?:(?:,\s*|[ T])\d{1,2}:\d{2}(?::\d{2})?)?(?:\s*(?:UTC|GMT|Z|local)\b)?[\s:]*/, '');
  return firstSentence(text.replace(new RegExp(`^(?:[Ll]ane\\s+)?${name}\\s*:\\s*`), ''), 160);
}

/** Each declared lane of a lanes file: what its contract says it serves, and the workers its state lines name. */
export function lanesServing(text: string, brief: string): LaneServing[] {
  const declared = declaredLanes(text).slice(0, MAX_LANES);
  const ways = waysOf(declared);
  const lanes = new Map<string, LaneServing>(declared.map((name) => [name, { brief, name, serves: [], earlier: [] }]));
  const all = sections(text);
  for (const s of all) {
    const name = /^Contract:\s*lane\s+([A-Za-z0-9][\w-]*)/i.exec(s.heading)?.[1];
    const lane = name ? lanes.get(name) : undefined;
    if (lane) {
      const first = s.body.find((l) => l.text.trim())?.text ?? '';
      const said = /^\s*[-*]\s+\**Serves\**\s*:\**\s*((?:#?\d+[a-z]?\b[\s,&]*(?:and\b\s*)?)+)/i.exec(first)?.[1];
      lane.serves = said?.match(/\d+[a-z]?/g) ?? [];
    }
  }
  let time = Infinity;
  const states = all
    .filter((s) => /^Lane states?\b/i.test(s.heading))
    .flatMap((s) => bullets(s.body))
    .map((b) => {
      // A line with no date stands with the one above it.
      const at = lineDate(b.text);
      time = (at ? recordTime(at) : undefined) ?? time;
      return { text: b.text, line: b.line, time };
    })
    // Newest first; of two at the same time, the upper one is the newer.
    .sort((a, b) => (a.time === b.time ? a.line - b.line : b.time - a.time));
  for (const s of states) {
    const tied = tiedLane(s.text, declared, ways);
    const l = tied ? lanes.get(tied.name) : undefined;
    if (!tied || !l) {
      continue;
    }
    l.state ??= { text: stateWords(s.text, l.name), line: s.line };
    for (const id of tied.ids) {
      if (l.worker === undefined) {
        l.worker = id;
      } else if (id !== l.worker && !l.earlier.includes(id)) {
        l.earlier.push(id);
      }
    }
  }
  return [...lanes.values()];
}

/** Everything the records tie to one request. With no file of its own, what the lanes and asks say still stands. */
export function requestView(number: string, requests: RequestRecord[], lanes: LaneServing[], asks: Ask[]): RequestView {
  const request = requests.find((r) => r.number === number);
  const served = lanes.filter((l) => l.serves.includes(number));
  const briefs = [...new Set([...(request?.briefs ?? []), ...served.map((l) => l.brief)])];
  return {
    number,
    ...(request ? { request } : {}),
    briefs,
    lanes: served.map(({ serves: _serves, ...l }) => l),
    asks: asks.filter((a) => a.requests.some((r) => r === number || briefs.includes(r))),
  };
}
