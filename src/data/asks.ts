// The CEO's asks, read only: one file each in board/decisions/asks/, and until that folder is there, the bullets under
// "Decisions waiting" that begin with an ID. A record that does not hold the form is listed with why, never left out.

import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { readText } from './fsutil';
import { findSection, frontmatter, Line, lines, plain } from './markdown';
import { noFullPaths } from './subagents';
import { isDefault } from './summary';
import { Source } from './types';

export type AskState = 'open' | 'answered' | 'withdrawn' | 'overtaken' | 'unreadable';
export type AskType = 'decision' | 'input' | 'action';

export interface AskOption {
  letter?: string;
  words: string;
  recommended: boolean;
}

/** Text of a record that no field of an ask holds: a part with a name of its own, or words before the first part. */
export interface More {
  name?: string;
  text: string;
}

export interface Ask {
  id: string;
  n: number;
  rev: number;
  type: AskType;
  state: AskState;
  question: string;
  short?: string;
  why?: string;
  options: AskOption[];
  recommended?: string;
  waits?: string;
  goesOn?: string;
  forExactly?: string;
  more: More[];
  changes?: string;
  /** The fingerprint of a file's "## Changes" part; not in `print`, so that no kept answer is held by an update. */
  changesPrint?: string;
  /** The highest revision a "brought back:" bullet of that part names. */
  broughtBack?: number;
  answer?: string;
  request?: string;
  /** `request` taken apart, for links: "22, 176" is two. */
  requests: string[];
  blocks?: boolean;
  private?: boolean;
  asked?: string;
  closed?: string;
  record?: string;
  /** With state 'unreadable', why; with an open or closed ask, a note on its record. */
  problem?: string;
  /** The fingerprint of what an answer answers: see printOf. */
  print: string;
  src: Source;
  alsoIn?: Source[];
}

export interface Asks {
  from: 'files' | 'board' | 'none';
  asks: Ask[];
  /** The folder could not be listed: the empty list says nothing of what is on record. */
  unlisted?: true;
  /** The closed asks past MAX_CLOSED: not listed, but on record. Only ID, revision, state and time are kept. */
  older?: Ask[];
}

/** Every ask on record, for whoever asks what became of one. */
export const everyAsk = (a: { asks: Ask[]; older?: Ask[] } | undefined): Ask[] => (a ? [...a.asks, ...(a.older ?? [])] : []);

// A private one keeps its fixed title, so that nothing he was shown before is shown for it.
const stub = ({ id, n, rev, type, state, closed, private: hidden, question, src }: Ask): Ask => ({
  id, n, rev, type, state, closed, private: hidden, question: hidden ? question : '', options: [], requests: [], more: [], print: '', src,
});

export const MAX_ASK_BYTES = 64 * 1024;
export const MAX_CLOSED = 500;

/** Control and bidirectional characters, which are never shown or sent. Tab and line end are kept. */
export const HIDDEN = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

export const safe = (s: string) => noFullPaths(s.replace(HIDDEN, ''));
// Cleaning takes time that grows with the square of some runs of marks, so what it is given is bounded. Only text that is
// not answered to goes through it.
const MAX_CLEANED = 8000;
/** One plain line of record text, or undefined where it says nothing. */
export const line = (s: string | undefined, max: number): string | undefined => {
  const t = plain(safe((s ?? '').replace(/\s+/g, ' ').slice(0, MAX_CLEANED)), max);
  return t && !/^nothing\.?$/i.test(t) ? t : undefined;
};
/** A part's lines without the blank ones before and after. */
function inner(body: Line[] | undefined): string {
  const rows = (body ?? []).map((l) => l.text);
  const first = rows.findIndex((r) => r.trim());
  return first < 0 ? '' : rows.slice(first, rows.length - [...rows].reverse().findIndex((r) => r.trim())).join('\n');
}
const said = (t: string) => (t && !/^\s*nothing\.?\s*$/i.test(t) ? t : undefined);
/** A part whose lines matter, cut where it runs long. */
export function block(body: Line[] | undefined, max = 4000): string | undefined {
  let t = safe(inner(body));
  if (t.length > max) {
    t = t.slice(0, max - 1).trimEnd() + '\u2026';
  }
  return said(t);
}
// His words, and what he answers to, are shown as written: no path shortened, no tag stripped and nothing cut (the
// file's cap is the limit). Only hidden characters go.
export const exact = (body: Line[] | undefined): string | undefined => said(inner(body).replace(HIDDEN, ''));
// Bold only where the marks close on words, so that no glob or power of two is taken for it.
const BOLD = /(?<![\w*\\])\*\*(?=[\p{L}\p{N}("'])([^*\n]+?)(?<=[\p{L}\p{N}.!?:)"'])\*\*(?![\w*])/gu;
/** As written, but for the marks of code and of bold, where nothing else is touched. */
const unmarked = (s: string) =>
  s
    .replace(HIDDEN, '')
    .split(/(`[^`\n]+`)/)
    .map((p, i) => (i % 2 ? p.slice(1, -1) : p.replace(BOLD, '$1')))
    .join('')
    .trim();
/** Prose he reads before he answers: on one line, cut where it runs long, no path in full and no tag taken out. */
const written = (s: string, max: number): string | undefined => {
  let t = unmarked(safe(s.slice(0, MAX_CLEANED)).replace(/\s+/g, ' '));
  if (t.length > max) {
    t = t.slice(0, max - 1).trimEnd() + '\u2026';
  }
  return said(t);
};
/** An option's words: a full stop that ends a lone sentence goes, so "Done." and "Done" are one choice. */
const optionWords = (s: string) => {
  const t = unmarked(s);
  return /[.!?]\s/.test(t) ? t : t.replace(/(?<=[\p{L}\p{N})'"\]])\.$/u, '');
};
const MAX_OPTION = 4000;
// "B", "B: why", "B - why", "B. why", "- B: why", "(B)", "Option B".
const LETTER = /^\s*(?:[-*]\s+)?\**(?:[Oo]ption\s+)?\(?([A-Z])\)?\**(?=$|\s*[:.,;)(]|\s+[-\u2013\u2014]\s)/;

// What an answer answers, one hash a piece over the untouched text, so that a change can be named. The last piece is
// all else he was shown: a file's further words, a bullet's whole text.
function printOf(question: string, options: string[], recommendation: string, exactly: string, other: string): string {
  return [question, JSON.stringify(options), recommendation, exactly, other].map((t) => createHash('sha256').update(t, 'utf8').digest('hex')).join('.');
}

const PRIVATE = 'A private question: see the CTO\'s window';

/** Of a private ask, only its ID, revision, state, type, letters and times pass, under a fixed title. */
function hide(a: Ask): void {
  a.private = true;
  a.question = PRIVATE;
  a.options = a.options.map((o) => ({ ...o, words: !o.letter && a.type === 'action' ? o.words : '' }));
  a.short = a.why = a.recommended = a.waits = a.goesOn = a.forExactly = a.changes = a.answer = a.request = a.record = undefined;
  a.requests = [];
  a.more = [];
}

/** All of a record's faults in one line: the first two in words. */
const problemOf = (faults: string[]) => faults.slice(0, 2).join(' ') + (faults.length > 2 ? ` And ${faults.length - 2} more.` : '');

const ITEM = /^(?:[-*]|\d+[.)])\s+(.*)$/;

const COMMENT = /^\s*<!--.*-->\s*$/;

/**
 * The top-level list items of a body, and the lines that belong to none. In a file's list an indented line continues its
 * item, however small the indent. With `lazy` (the board) any line does, up to a blank one.
 */
function items(body: Line[], lazy: boolean): { list: { line: number; rows: string[] }[]; rest: string[] } {
  const list: { line: number; rows: string[] }[] = [];
  const rest: string[] = [];
  let open = false;
  for (const l of body) {
    const m = ITEM.exec(l.text);
    const last = list[list.length - 1];
    if (m) {
      list.push({ line: l.line, rows: [m[1]] });
      open = true;
    } else if (!l.text.trim()) {
      open = false;
    } else if (lazy && COMMENT.test(l.text)) {
      continue;
    } else if (last && (lazy ? open : /^\s/.test(l.text))) {
      last.rows.push(l.text);
    } else {
      rest.push(l.text);
    }
  }
  return { list, rest };
}
const joined = (rows: string[]) => rows.map((r) => r.trim()).join(' ');

/** The asks' IDs a text names, each once. A file's name or a part of a longer word is none. */
export function namesAsk(text: string): string[] {
  const found = text.matchAll(/(?<![\p{L}\p{N}_\/\\.-])CEO-[1-9]\d*(?![\p{L}\p{N}_\/\\-]|\.\p{L})/gu);
  return [...new Set([...found].map((m) => m[0]))];
}

export async function readAsks(root: string): Promise<Asks> {
  const dir = path.join(root, 'board', 'decisions', 'asks');
  const folder = await fs.promises.lstat(dir).catch(() => undefined);
  if (folder?.isDirectory()) {
    const read = await fromFiles(dir).catch(() => undefined);
    if (!read) {
      return { from: 'files', asks: [], unlisted: true };
    }
    return { from: 'files', asks: ordered(read.asks), ...(read.older.length ? { older: read.older.map(stub) } : {}) };
  }
  const board = await readText(path.join(root, 'board', 'BOARD.md'));
  // A commented-out example is no ask; each of its lines stays as an empty comment, so the line numbers hold.
  const bare = board?.replace(/^[ \t]*<!--[\s\S]*?-->/gm, (c) => c.split('\n').map(() => '<!---->').join('\n'));
  const section = bare === undefined ? undefined : findSection(bare, /^Decisions waiting\b/i);
  if (!section) {
    return { from: 'none', asks: [] };
  }
  const asks = items(section.body, true).list.flatMap((b) => fromBullet({ line: b.line, text: joined(b.rows) }) ?? []);
  for (const a of asks) {
    if (asks.filter((x) => x.id === a.id).length > 1) {
      fault(a, `The board has more than one bullet with the ID ${a.id}, so none of them can be answered until that is put right.`);
    }
  }
  return { from: 'board', asks: ordered(asks) };
}

function fault(a: Ask, why: string): void {
  a.state = 'unreadable';
  a.problem = a.problem ? `${a.problem} ${why}` : why;
}

const waiting = (a: Ask) => a.state === 'open' || a.state === 'unreadable';

/** Open and unreadable first (what holds up work, then by number; a file that is no ask last), then the closed. */
function ordered(asks: Ask[]): Ask[] {
  const open = asks
    .filter(waiting)
    .sort((a, b) => Number(!!b.blocks) - Number(!!a.blocks) || (a.n || Infinity) - (b.n || Infinity) || a.id.localeCompare(b.id));
  const closed = asks.filter((a) => !waiting(a)).sort((a, b) => (b.closed ?? '').localeCompare(a.closed ?? '') || b.n - a.n);
  return [...open, ...closed];
}

/**
 * The entries of a folder that `numberOf` takes, highest number first. Each is read up to the cap; a link or a folder
 * is not followed, and `parse` gets null for it and for a file that cannot be opened. All open records are kept,
 * closed ones only up to MAX_CLOSED, the highest numbers; the others go to `left`.
 */
export async function readFolder<T>(
  dir: string,
  numberOf: (name: string) => number | undefined,
  parse: (name: string, n: number, raw: string | null, tooLong: boolean) => T,
  isClosed: (value: T) => boolean,
  left?: (value: T) => void,
): Promise<T[]> {
  const entries = await fs.promises.readdir(dir, { withFileTypes: true });
  const files = entries
    .flatMap((e) => {
      const n = numberOf(e.name);
      return n === undefined ? [] : [{ name: e.name, n, regular: e.isFile() }];
    })
    .sort((a, b) => b.n - a.n);
  const out: T[] = [];
  let closed = 0;
  for (const f of files) {
    const file = path.join(dir, f.name);
    const stat = f.regular ? await fs.promises.lstat(file).catch(() => undefined) : undefined;
    const text = stat?.isFile() ? await readText(file, MAX_ASK_BYTES) : null;
    const value = parse(f.name, f.n, text, (stat?.size ?? 0) > MAX_ASK_BYTES);
    if (!isClosed(value) || closed++ < MAX_CLOSED) {
      out.push(value);
    } else {
      left?.(value);
    }
  }
  return out;
}

async function fromFiles(dir: string): Promise<{ asks: Ask[]; older: Ask[] }> {
  const older: Ask[] = [];
  const read = await readFolder(
    dir,
    (name) => (/\.md$/i.test(name) ? Number(/^CEO-([1-9]\d{0,8})\.md$/.exec(name)?.[1] ?? 0) : undefined),
    (name, n, text, tooLong): { ask: Ask; claimed?: string } => {
      if (!n) {
        return { ask: unread(name, 0, name, 'Its name is not CEO-<number>.md with no leading zero, so it is not read as an ask.') };
      }
      if (text === null) {
        return { ask: unread(`CEO-${n}`, n, name, 'The file could not be opened.') };
      }
      return fromFile(`CEO-${n}`, n, text, tooLong ? ['The file is longer than 64 KB, so only its start was read.'] : []);
    },
    (r) => !waiting(r.ask),
    (r) => older.push(r.ask),
  );
  const asks = read.map((r) => r.ask);
  for (const r of read) {
    const other = r.claimed && r.claimed !== r.ask.id ? asks.find((a) => a.id === r.claimed) : undefined;
    if (other) {
      // The file's name is what counts, so the other ask stays as it is.
      const note = `${r.ask.id}.md also calls itself ${other.id}.`;
      other.problem = other.problem ? `${other.problem} ${note}` : note;
    }
  }
  return { asks, older };
}

/**
 * An entry that is listed unread and is never answered. One not named as an ask goes by its file's name, so it takes no
 * ask's ID.
 */
function unread(id: string, n: number, name: string, problem: string): Ask {
  const clean = (t: string) => t.replace(HIDDEN, '').slice(0, 80);
  return {
    id: clean(id),
    n,
    rev: 1,
    type: 'input',
    state: 'unreadable',
    question: '',
    options: [],
    requests: [],
    more: [],
    problem,
    print: '',
    src: { file: `board/decisions/asks/${clean(name)}` },
  };
}

export interface Part {
  /** The name in lower case, and as written. */
  key: string;
  name: string;
  body: Line[];
}

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/**
 * The front matter, the title and the "## " parts of a record's file. The title runs on to a blank line or a heading. A
 * heading inside a fenced block is text.
 */
// A front-matter line whose first letters are the word "private", whatever marks stand around it.
const PRIVATE_KEY = /^[^\p{L}]*private(?![\p{L}\p{N}-]|_+[\p{L}\p{N}])/iu;

export function readForm(raw: string): {
  field: (key: string) => string | undefined;
  title: string;
  /** The title's lines as written. */
  titleRows: string[];
  titleLine: number;
  /** The words before the first part that are not the title. */
  preface: Line[];
  /** Every part in the file's order; `parts` holds the first of each name. */
  sections: Part[];
  parts: Map<string, Line[]>;
  /** Keys written more than once, and whether with one value. */
  keysTwice: { key: string; same: boolean }[];
  secondTitle: boolean;
  unclosed: boolean;
  unfenced: boolean;
  /** A line of the front matter that is no "key: value". */
  oddFront: boolean;
  /** A line of the front matter whose key is "private" in another writing than the "private:" line itself. */
  privateElsewhere: boolean;
} {
  const text = raw.replace(/^(?:[ \t]*\r?\n)+/, '');
  const skipped = raw.slice(0, raw.length - text.length).split('\n').length - 1;
  const { fields, bodyStart } = frontmatter(text);
  const all = lines(text);
  const keys = new Map<string, string>();
  const keysTwice: { key: string; same: boolean }[] = [];
  let oddFront = false;
  let privateElsewhere = false;
  for (const l of all.slice(1, Math.max(1, bodyStart - 2))) {
    // Only a line that opens with "private", however it is written; the word in a value says nothing of it.
    privateElsewhere ||= PRIVATE_KEY.test(l.text.replace(HIDDEN, '')) && !/^private\s*:/.test(l.text);
    const m = /^([A-Za-z_][\w-]*)\s*:(.*)$/.exec(l.text);
    if (m) {
      const had = keys.get(m[1]);
      if (had !== undefined) {
        keysTwice.push({ key: m[1], same: had === m[2].trim() });
      }
      keys.set(m[1], m[2].trim());
    } else if (l.text.trim() && !l.text.startsWith('#')) {
      oddFront = true;
    }
  }
  const preface: Line[] = [];
  const found: Part[] = [];
  const titleRows: string[] = [];
  let titleLine = 1;
  let inTitle = false;
  let secondTitle = false;
  let fence: string | undefined;
  for (const l of all.slice(bodyStart - 1)) {
    const mark = FENCE.exec(l.text);
    let fenceLine = false;
    if (mark && fence === undefined && (mark[1][0] === '~' || !mark[2].includes('`'))) {
      fence = mark[1];
      fenceLine = true;
    } else if (mark && fence !== undefined && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) {
      fence = undefined;
      fenceLine = true;
    }
    const plainLine = fence === undefined && !fenceLine;
    if (inTitle) {
      if (plainLine && l.text.trim() && !/^\s*#{1,6}\s/.test(l.text)) {
        titleRows.push(l.text);
        continue;
      }
      inTitle = false;
    }
    const head = plainLine ? /^(#{1,2})\s+(.*)$/.exec(l.text) : null;
    if (head?.[1] === '##') {
      const name = head[2].trim();
      found.push({ key: name.replace(/\s+/g, ' ').replace(/ ?:$/, '').toLowerCase(), name, body: [] });
      continue;
    }
    if (head && !titleRows.length && !found.length) {
      titleRows.push(head[2].trim());
      titleLine = l.line;
      inTitle = true;
      continue;
    }
    secondTitle ||= !!head;
    (found[found.length - 1]?.body ?? preface).push(l);
  }
  const parts = new Map<string, Line[]>();
  for (const p of found) {
    if (!parts.has(p.key)) {
      parts.set(p.key, p.body);
    }
  }
  return {
    field: (k) => fields[k]?.replace(/^(["'])(.*)\1$/, '$2').trim() || undefined,
    title: joined(titleRows),
    titleRows,
    titleLine: titleLine + skipped,
    preface,
    sections: found,
    parts,
    keysTwice,
    secondTitle,
    unclosed: all[0]?.text.trim() === '---' && bodyStart === 1,
    unfenced: fence !== undefined,
    oddFront,
    privateElsewhere,
  };
}

/** A part given again, and whether with the same words. */
export function partsTwice(sections: Part[], parts: Map<string, Line[]>): { key: string; same: boolean; part: Part }[] {
  return sections.filter((p) => parts.get(p.key) !== p.body).map((part) => ({ key: part.key, same: inner(part.body) === inner(parts.get(part.key)), part }));
}

const BROUGHT_BACK = /^r([1-9]\d{0,8})\s*(?:\([^()]*\))?\s*:\s*brought back:/i;

/** Taken before a private ask is hidden: of the words, only the number is kept. */
function broughtBack(body: Line[] | undefined): number | undefined {
  const revs = items(body ?? [], false).list.flatMap((i) => BROUGHT_BACK.exec(i.rows[0].replace(HIDDEN, ''))?.[1] ?? []).map(Number);
  return revs.length ? Math.max(...revs) : undefined;
}

const STATES = ['open', 'answered', 'withdrawn', 'overtaken'];
const TYPES = ['decision', 'input', 'action'];
const NEEDED = ['Why it matters', 'Options', 'Recommended', 'Waits for it', 'Goes on without it'];
const KNOWN = [...NEEDED, 'For exactly', 'Changes', 'Answer'];
const KEYS = ['kind', 'id', 'rev', 'type', 'state', 'request', 'blocks', 'private', 'asked', 'closed', 'record', 'short'];
// Given twice with two values, these leave what he would answer unclear.
const DECIDING = ['id', 'rev', 'type', 'state', 'private', 'options', 'recommended', 'for exactly'];
const WHEN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/;

/**
 * One ask's file. A fault leaves what he would answer unclear, so the ask cannot be answered; a note says what else the
 * record lacks, and the ask stays as it is.
 */
function fromFile(id: string, n: number, raw: string, first: string[]): { ask: Ask; claimed?: string } {
  const form = readForm(raw);
  const { field, parts, sections } = form;
  const faults = [...first];
  const notes: string[] = [];
  if (form.unclosed) {
    faults.push('Its front matter has no closing "---" line.');
  }
  if (form.unfenced) {
    faults.push('A fenced block in it is never closed.');
  }
  const claimed = field('id');
  if (!claimed) {
    faults.push('The file does not say which ask it is (no "id" line).');
  } else if (claimed !== id) {
    faults.push(`It calls itself ${/^CEO-\d{1,9}$/.test(claimed) ? claimed : 'something else'}, but its file is ${id}.md.`);
  }
  const state = field('state') ?? '';
  if (!STATES.includes(state)) {
    faults.push('Its "state" is not one of open, answered, withdrawn or overtaken.');
  }
  const closedState = state !== 'open' && STATES.includes(state);
  const type = field('type') ?? '';
  if (!TYPES.includes(type)) {
    faults.push('Its "type" is not one of decision, input or action.');
  }
  const rev = /^[1-9]\d{0,8}$/.test(field('rev') ?? '') ? Number(field('rev')) : undefined;
  if (rev === undefined) {
    faults.push('Its revision ("rev") is not a whole number from 1.');
  }
  if (yesNo(field('private')) === undefined) {
    faults.push('Its "private" is not yes or no.');
  }
  const privateTwice = form.keysTwice.some((k) => k.key === 'private');
  // Only one plain "no" lets the words through.
  const hidden = field('private') !== 'no' || privateTwice || form.privateElsewhere;
  if (form.privateElsewhere && field('private') === 'no') {
    notes.push('Another line of its front matter speaks of private, so its words are not shown.');
  }
  const question = unmarked(form.title);
  if (!question) {
    faults.push('It has no question (no title line).');
  }
  if (form.secondTitle) {
    faults.push('It has a second "# " line, so its question is not clear.');
  }
  const again = partsTwice(sections, parts);
  for (const t of [...form.keysTwice, ...again]) {
    const name = KNOWN.find((k) => k.toLowerCase() === t.key) ?? (KEYS.includes(t.key) ? t.key : undefined);
    if (name) {
      (t.key === 'private' || (!t.same && DECIDING.includes(t.key)) ? faults : notes).push(`${name} is written twice.`);
    }
  }
  if (field('kind') !== 'ask') {
    notes.push('Its "kind" is not "ask".');
  }
  for (const key of ['short', 'request']) {
    if (!field(key)) {
      notes.push(`It has no "${key}" line.`);
    }
  }
  if (yesNo(field('blocks')) === undefined) {
    notes.push('Its "blocks" is not yes or no.');
  }
  const when = (key: string) => (WHEN.test(field(key) ?? '') ? field(key) : undefined);
  if (!when('asked')) {
    notes.push('Its "asked" is not a date and time.');
  }
  if (closedState && !when('closed')) {
    notes.push('It is closed, but its "closed" is not a date and time.');
  } else if (state === 'open' && field('closed')) {
    notes.push('It is open, but has a "closed" line.');
  }
  if (form.oddFront) {
    notes.push('A line of its front matter is not "key: value".');
  }
  const needsOptions = type === 'decision' || type === 'action';
  // A private ask says only that it is private and offers its letters, so no other part is asked of it.
  const missing = (field('private') === 'yes' ? ['Options'] : NEEDED).filter((p) => !parts.has(p.toLowerCase()));
  if (needsOptions && missing.includes('Options')) {
    faults.push('Missing: "Options".');
  }
  const others = missing.filter((p) => !(needsOptions && p === 'Options'));
  if (others.length) {
    notes.push(`Missing: ${others.map((p) => `"${p}"`).join(', ')}.`);
  }
  const order = [...parts.keys()].map((k) => KNOWN.findIndex((x) => x.toLowerCase() === k)).filter((i) => i >= 0);
  if (order.some((x, i) => i > 0 && x < order[i - 1])) {
    notes.push('Its parts are out of order.');
  }
  for (const name of KNOWN) {
    const body = parts.get(name.toLowerCase());
    if (body && !inner(body)) {
      notes.push(`"${name}" is empty.`);
    }
  }
  const answer = exact(parts.get('answer'));
  if (closedState && !answer) {
    notes.push('It is closed, but has no "Answer".');
  } else if (state === 'open' && answer) {
    notes.push('It is open, but has an "Answer".');
  }

  // What no field holds is handed on as it is written.
  const more: More[] = [];
  const hand = (text: string, name?: string) => more.push({ ...(name ? { name: name.replace(HIDDEN, '') } : {}), text: text.replace(HIDDEN, '') });
  if (inner(form.preface)) {
    hand(inner(form.preface));
  }
  for (const p of sections) {
    const known = KNOWN.some((k) => k.toLowerCase() === p.key);
    if (!known || again.some((t) => t.part === p && !t.same)) {
      hand(inner(p.body), p.name);
    }
  }

  const offered = parts.get('options') ?? [];
  const { list, rest } = items(offered, false);
  const lettered = list.map((i) => /^\**([A-Z])\**\s*:\**\s*(.*)$/.exec(joined(i.rows)));
  const options: AskOption[] = [];
  if (needsOptions) {
    list.forEach((item, i) => {
      const words = optionWords(lettered[i]?.[2] ?? '');
      if (lettered[i] && words) {
        options.push({ letter: lettered[i][1], words, recommended: false });
      } else {
        rest.push(`- ${item.rows.join('\n')}`);
      }
    });
    if (parts.has('options') && (rest.some((r) => !COMMENT.test(r)) || !list.length)) {
      faults.push('Its options are not each written with its own letter, as in "A: words".');
    }
    if (rest.length) {
      hand(rest.join('\n'), 'Options');
    }
    if (new Set(options.map((o) => o.letter)).size < options.length) {
      faults.push('Two of its options have the same letter.');
    } else if (options.some((o, i) => o.letter !== String.fromCharCode(65 + i))) {
      faults.push('Its options are not lettered A, B, C in order.');
    }
    if (options.some((o) => o.words.length > MAX_OPTION)) {
      faults.push(`One of its options is longer than ${MAX_OPTION} characters.`);
    }
    const only = field('private') === 'yes' ? /^(?:done|private)\.?$/i : /^done\.?$/i;
    if (type === 'action' && options.length && !(options.length === 1 && only.test(options[0].words))) {
      notes.push('An action has one option, "A: Done.".');
    }
  } else if (inner(offered) && !/^\s*(?:your own words|nothing)\.?\s*$/i.test(inner(offered))) {
    hand(inner(offered), 'Options');
    if (type === 'input' && list.length) {
      notes.push('It asks for his own words, but has a list of options.');
    }
  }
  const recommended = said(unmarked(inner(parts.get('recommended'))));
  const letter = LETTER.exec(recommended ?? '')?.[1];
  if (letter && type !== 'input') {
    const chosen = options.find((o) => o.letter === letter);
    if (chosen) {
      chosen.recommended = true;
    } else if (options.length) {
      faults.push(`It recommends ${letter}, which is not one of its options.`);
    }
  } else if (recommended && !letter && type === 'decision' && field('private') !== 'yes') {
    notes.push('Its recommendation names no letter.');
  }
  const prose = (name: string, max: number) => written(inner(parts.get(name)), max);
  const ask: Ask = {
    id,
    n,
    rev: rev ?? 1,
    type: (TYPES.includes(type) ? type : 'decision') as AskType,
    // A closed ask with a fault stays closed and findable.
    state: (STATES.includes(state) && (closedState || !faults.length) ? state : 'unreadable') as AskState,
    question,
    short: line(field('short'), 80),
    why: prose('why it matters', 1200),
    options,
    recommended,
    waits: prose('waits for it', 600),
    goesOn: prose('goes on without it', 600),
    forExactly: exact(parts.get('for exactly')),
    more,
    // Read after "What changed:", where the mark of a list item would stand as a stray dash.
    changes: block(parts.get('changes'))?.replace(/^[-*] +(?=r\d+\b)/gm, ''),
    changesPrint: createHash('sha256').update(inner(parts.get('changes')), 'utf8').digest('hex'),
    broughtBack: broughtBack(parts.get('changes')),
    answer,
    request: none(line(field('request'), 80)),
    requests: requestsIn(none(line(field('request'), 80))),
    blocks: yesNo(field('blocks')),
    private: false,
    asked: when('asked'),
    closed: when('closed'),
    record: none(line(field('record'), 300)),
    print: printOf(
      form.titleRows.join('\n'),
      list.map((i) => i.rows.join('\n')),
      inner(parts.get('recommended')),
      inner(parts.get('for exactly')),
      JSON.stringify(more),
    ),
    src: { file: `board/decisions/asks/${id}.md`, line: form.titleLine },
  };
  if (hidden) {
    hide(ask);
  }
  if (faults.length || notes.length) {
    ask.problem = problemOf([...faults, ...notes]);
  }
  return { ask, claimed };
}

const requestsIn = (v: string | undefined) => (v ?? '').split(/\s*(?:,|&|\band\b)\s*/).filter(Boolean);
const none = (v: string | undefined) => (v && !/^none$/i.test(v) ? v : undefined);
const yesNo = (v: string | undefined) => (v === 'yes' ? true : v === 'no' ? false : undefined);

/** `CEO-3 r2 (request 176): <question> Options: ... Recommended: ... So what: ...`, or undefined with no ID. */
function fromBullet(b: Line): Ask | undefined {
  // White space is made one space before any pattern, so that no long run of it slows one down.
  const text = b.text.replace(/\s+/g, ' ').trim();
  const head = /^\**CEO-(\d{1,9})(?![\w-])\**(?: ?r([^ :(*]+))?\**(?: ?\(([^()]*)\))?\** ?(:)?\** ?/.exec(text);
  if (!head) {
    return undefined;
  }
  const [all, num, r, bracket = '', colon] = head;
  const body = text.slice(all.length);
  // Code spans are blanked, at the same length, so a label or an "or" inside one splits nothing.
  const masked = body.replace(/`[^`]*`/g, (c) => '_'.repeat(c.length));
  // The labels in whatever order they come; each runs on to the next.
  const found = ['Options', 'Recommended', 'So what']
    .flatMap((name) => {
      const all = [...masked.matchAll(new RegExp(`(?<![\\w*-])\\**${name}\\** ?:\\**`, 'g'))];
      return all.length ? [{ name, at: all[0].index, after: all[0].index + all[0][0].length, twice: all.length > 1 }] : [];
    })
    .sort((a, b) => a.at - b.at);
  const part = (name: string) => {
    const i = found.findIndex((x) => x.name === name);
    return i < 0 ? undefined : { from: found[i].after, to: found[i + 1]?.at ?? body.length, twice: found[i].twice };
  };
  const [opt, rec, so] = [part('Options'), part('Recommended'), part('So what')];
  const words = (p: { from: number; to: number } | undefined) => (p ? body.slice(p.from, p.to).trim() : '');
  const asked = body.slice(0, found[0]?.at ?? body.length).trim();
  const advised = words(rec);
  const question = unmarked(asked);
  const recommended = said(unmarked(advised));
  const soWhat = so && written(words(so), 1200);
  const isPrivate = /^private\.?$/i.test(soWhat ?? '') || /^(?:a )?private (?:question|ask)\b/i.test(question);
  const action = /\baction\b/i.test(bracket) || (!opt && /^done\.?$/i.test(recommended ?? ''));
  const rev = r === undefined ? 1 : /^[1-9]\d{0,8}$/.test(r) ? Number(r) : undefined;
  const faults: string[] = [];
  const notes: string[] = [];
  const more: More[] = [];
  if (rev === undefined) {
    faults.push('Its revision is not "r" and a whole number from 1.');
  }
  if (!question) {
    faults.push('Its bullet on the board asks no question.');
  }
  if (opt?.twice || rec?.twice) {
    faults.push(`Its bullet on the board has "${opt?.twice ? 'Options' : 'Recommended'}:" twice.`);
  }
  if (!colon) {
    notes.push('Its bullet on the board has no colon after the ID and its bracket.');
  }
  if (bracket.replace(/\brequests? \d+[a-z]?(?: ?(?:,|and) ?\d+[a-z]?)*|\bno request\b|\baction\b|(?<![\w-])[a-z][a-z0-9-]*-\d{8}-\d+/gi, '').replace(/[\s,;.]/g, '')) {
    more.push({ name: 'In brackets', text: bracket.replace(HIDDEN, '') });
  }
  const offered = words(opt);
  const shown = opt ? masked.slice(opt.from, opt.to).trim() : '';
  const lettered = optionMarks(shown).length > 0;
  let options: AskOption[] = [];
  if (opt && (!action || lettered)) {
    options = bulletOptions(offered, shown, faults, more);
    if (recommended) {
      mark(options, recommended, faults);
    }
  } else if (action) {
    options = [{ words: 'Done', recommended: !!recommended }];
    if (offered) {
      more.push({ name: 'Options', text: offered.replace(HIDDEN, '') });
    }
  }
  if (options.some((o) => o.words.length > MAX_OPTION)) {
    faults.push(`One of its options is longer than ${MAX_OPTION} characters.`);
  }
  const problems = [...faults, ...notes];
  const ask: Ask = {
    id: `CEO-${Number(num)}`,
    n: Number(num),
    rev: rev ?? 1,
    type: action ? 'action' : opt ? 'decision' : 'input',
    state: faults.length ? 'unreadable' : 'open',
    question,
    why: soWhat,
    options,
    recommended,
    more,
    request: requestOf(bracket),
    requests: requestsIn(requestOf(bracket)),
    problem: problems.length ? problemOf(problems) : undefined,
    // The whole bullet counts: any change to it holds an answer back.
    print: printOf(asked, [offered], advised, '', text),
    src: { file: 'board/BOARD.md', line: b.line },
  };
  if (isPrivate) {
    hide(ask);
  }
  return ask;
}

function requestOf(bracket: string): string | undefined {
  return (
    /\brequests?\s+(\d+[a-z]?(?:\s*(?:,|and)\s*\d+[a-z]?)*)/i.exec(bracket)?.[1] ??
    /(?<![\w-])[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d{8}-\d+(?![\w-])/.exec(bracket)?.[0]
  );
}

/** Where a lettered option starts: at the beginning, or after a comma or a sentence's end. A "(B)" elsewhere is words. */
const optionMarks = (masked: string) => [...masked.matchAll(/(?<=^|[,;.!?] (?:or )?)\(([A-Z])\)/g)];

/** "(A) x, (B) y." or "yes, or say what to change." `masked` is `raw` with its code spans blanked. */
function bulletOptions(raw: string, masked: string, faults: string[], more: More[]): AskOption[] {
  const marks = optionMarks(masked);
  if (marks.length) {
    if (marks.some((m, i) => m[1] !== String.fromCharCode(65 + i))) {
      faults.push('Its options are not lettered A, B, C in order.');
    }
    // After a sentence's end a letter may only be spoken of ("(C) was ruled out"): an option opens with a capital or so.
    const spokenOf = marks.some((m) => /[.!?] (?:or )?$/.test(masked.slice(Math.max(0, m.index - 5), m.index)) && !/^ ?\**["'`\u201c\u2018\p{Lu}\p{N}]/u.test(raw.slice(m.index + m[0].length)));
    if (marks.length < 2 || spokenOf) {
      faults.push('Its options cannot be told apart: each but the first follows a comma or a semicolon, or ends a sentence before it and opens with a capital or a figure.');
    }
    if (marks[0].index > 0) {
      more.push({ name: 'Options', text: raw.slice(0, marks[0].index).trim().replace(HIDDEN, '') });
    }
    return marks.map((m, i) => {
      const part = raw.slice(m.index + m[0].length, marks[i + 1]?.index ?? raw.length);
      const words = optionWords(part.trim().replace(/[,;]?(?: or)?$/, ''));
      if (!words) {
        faults.push(`Its option ${m[1]} has no words.`);
      }
      return { letter: m[1], words, recommended: false };
    });
  }
  const cuts = [...masked.matchAll(/;(?: or )?|\s\/\s|,? or /g)];
  const parts = [...cuts, undefined].map((c, i) => raw.slice(i ? cuts[i - 1].index + cuts[i - 1][0].length : 0, c?.index ?? raw.length));
  const options = parts
    .map((p) => optionWords(p.trim().replace(/(?<![,;])[,;]+$/, '')))
    .filter(Boolean)
    .map((words) => ({ words, recommended: false }));
  if (options.length < 2) {
    faults.push('Its options cannot be told apart.');
  }
  return options;
}

/** Marks the recommended option. Where the words fit none, or more than one, none is marked. */
function mark(options: AskOption[], advice: string, faults: string[]): void {
  const letter = LETTER.exec(advice)?.[1];
  if (letter && options.some((o) => o.letter)) {
    const chosen = options.find((o) => o.letter === letter);
    if (chosen) {
      chosen.recommended = true;
    } else {
      faults.push(`It recommends ${letter}, which is not one of its options.`);
    }
    return;
  }
  const bare = (s: string) => s.toLowerCase().replace(/(?<![.,;:!\s])[.,;:!\s]+$/, '');
  const d = bare(advice);
  let fits = options.filter((o) => bare(o.words) === d);
  // An option of several sentences is often advised by the first of them.
  if (!fits.length) {
    fits = options.filter((o) => bare(o.words).startsWith(d) && /^[.!?] /.test(bare(o.words).slice(d.length)));
  }
  if (!fits.length) {
    fits = options.filter((o) => {
      const w = bare(o.words);
      if (w !== 'yes' && w !== 'no') {
        // isDefault makes a pattern of the option's words, and of the advice, which fails on a very long one.
        return w.length <= 500 && isDefault(d.slice(0, 500), w);
      }
      return !/\b(?:if|unless|once|when|until|after)\b/.test(d.replace(/\([^()]*\)/g, '')) && new RegExp(`^(?:say ${w}\\b|${w}(?=$|\\s*[.,;:!(]))`).test(d);
    });
  }
  if (fits.length === 1) {
    fits[0].recommended = true;
  }
}
