// The Board: every backlog row and brief, in three columns (Backlog, In progress, Done), each card with where it
// stands in ATRIO's work cycle (STANDARD §14), what it was given and what it took. Read-only, from the board's own
// records; dates the records do not hold come from git, and the card says so.

import * as path from 'path';
import { inFlight } from './board';
import { git } from './git';
import { BacklogRow, BoardCard, BoardColumn, BriefView } from './types';
import { cap } from './summary';

const MAX_CARDS = 400;

export interface BoardDates {
  /** The day each backlog line was last written, by its line number (git blame). */
  backlogLines: Map<number, string>;
  /** The day of the last commit that touched each brief file, by its path relative to the project. */
  briefFiles: Map<string, string>;
}

export function buildBoard(briefs: BriefView[], rows: BacklogRow[], now: number, dates?: BoardDates): BoardCard[] {
  const today = new Date(now).toISOString().slice(0, 10);
  const live = briefs.filter((b) => !b.consult);
  const byId = new Map(live.map((b) => [b.id, b]));
  // A brief claims the backlog items it does, in its title or its frontmatter ("backlog item 74", "backlog: [1, 2]").
  const claims = new Map<string, BriefView>();
  for (const b of live) {
    for (const it of b.items ?? []) {
      const k = itemKey(it);
      const had = claims.get(k);
      // The latest brief on an item is the one that tells where it stands.
      if (!had || (b.date ?? '') >= (had.date ?? '')) {
        claims.set(k, b);
      }
    }
  }
  const used = new Set<string>();
  const cards: BoardCard[] = [];

  for (const r of rows) {
    // A row belongs to a brief only when the row says so ("(brief <id>)") or the brief claims the row. An id the row
    // only mentions, such as the brief a finding came from, is a reference and moves nothing.
    const b = (r.briefId ? byId.get(r.briefId) : undefined) ?? (r.num ? claims.get(itemKey(r.num)) : undefined);
    const card = fromRow(r, dates);
    if (b) {
      used.add(b.id);
      joinBrief(card, b, dates);
    }
    // The backlog's estimate is what the item was given; the brief's budget is the fallback.
    if (r.estimate) {
      card.budget = estimateText(r.estimate);
    }
    if (r.measured) {
      card.measured = r.measured;
    }
    if (r.accepted && card.column !== 'done') {
      card.column = 'done';
      card.stage = 'accepted';
    }
    cards.push(card);
  }
  for (const b of live) {
    if (!used.has(b.id)) {
      cards.push(fromBrief(b, dates));
    }
  }
  for (const c of cards) {
    c.budgetN = tokenCount(c.budget);
    c.measuredN = tokenCount(c.measured);
    if (c.opened) {
      const end = c.column === 'done' ? c.closed : today;
      if (end) {
        const d = Math.round((Date.parse(end) - Date.parse(c.opened)) / 86_400_000);
        c.days = d >= 0 ? d : undefined;
      }
    }
  }
  return cards.slice(0, MAX_CARDS);
}

/** How a backlog item number is compared: "#74", "74" and " 74 " are the same item. */
export function itemKey(n: string): string {
  return n.trim().replace(/^#/, '').toLowerCase();
}

/** A backlog row done by a brief keeps its own number and title, and takes where it stands from the brief. */
function joinBrief(card: BoardCard, b: BriefView, dates?: BoardDates): void {
  const from = fromBrief(b, dates);
  card.brief = b.id;
  card.column = from.column;
  card.stage = from.stage;
  card.cls = card.cls ?? from.cls;
  card.budget = from.budget;
  card.measured = from.measured;
  // The row's own day stays: the item waited in the backlog before it was briefed.
  if (!card.opened && from.opened) {
    card.opened = from.opened;
    card.openedFrom = from.openedFrom;
  }
  card.closed = from.closed;
  card.closedFrom = from.closedFrom;
  card.links.push(...from.links);
}

function fromRow(r: BacklogRow, dates?: BoardDates): BoardCard {
  const line = r.src.line ?? 0;
  const added = dates?.backlogLines.get(line);
  return {
    key: 'row:' + (r.num || line),
    id: r.num ? (/^\d+$/.test(r.num) ? '#' + r.num : r.num) : 'line ' + line,
    title: cap(r.title),
    column: r.accepted ? 'done' : 'backlog',
    stage: r.accepted ? 'accepted' : r.level ? 'ranked' : 'not ranked',
    level: r.level || undefined,
    size: r.size || undefined,
    cls: r.cls,
    opened: added,
    openedFrom: added ? 'git' : undefined,
    src: r.src,
    links: [],
  };
}

function fromBrief(b: BriefView, dates?: BoardDates): BoardCard {
  const column: BoardColumn = b.accepted ? 'done' : inFlight(b) ? 'progress' : 'backlog';
  const gitDay = dates?.briefFiles.get(b.src.file);
  const closed = b.accepted ? b.acceptedOn ?? gitDay : undefined;
  const links: BoardCard['links'] = [{ label: 'brief', src: b.src }];
  if (b.lanes[0]) {
    links.push({ label: 'lane file', src: { file: b.lanes[0].src.file } });
  }
  if (b.report) {
    links.push({ label: 'report', src: b.report.src });
  }
  if (b.acceptSrc) {
    links.push({ label: 'acceptance', src: b.acceptSrc });
  }
  return {
    key: 'brief:' + b.id,
    id: b.id,
    title: cap(b.title),
    column,
    stage: b.accepted ? 'accepted' : column === 'progress' ? stageOf(b) : 'briefed, not in flight',
    cls: b.cls,
    budget: b.budget,
    measured: b.report?.cost,
    opened: b.date,
    openedFrom: b.date ? 'record' : undefined,
    closed,
    closedFrom: closed ? (b.acceptedOn ? 'record' : 'git') : undefined,
    src: b.src,
    links,
  };
}

/** The step of the work cycle a brief in flight is at, from its lane file (STANDARD §4, §14 rule 2). */
export function stageOf(b: BriefView): string {
  if (b.report) {
    return 'reported, waiting on the CTO\'s acceptance';
  }
  const states = b.lanes.map((l) => l.state.toLowerCase());
  if (!b.lanes.length) {
    return 'briefed';
  }
  if (states.some((s) => /\bblocked\b/.test(s))) {
    return 'blocked';
  }
  if (states.some((s) => /\bheld\b|\bon hold\b/.test(s))) {
    return 'held';
  }
  if (states.every((s) => /\bmerged\b/.test(s))) {
    return 'merged';
  }
  if (states.some((s) => /\breview/.test(s))) {
    return 'in review';
  }
  return 'in flight';
}

/**
 * The first plain count in an estimate or a cost: a number with k or M ("120k", "1.5M", "20M central"), or a number
 * followed by "tokens", or a cell that is only a number ("120,000"). Anything else, a sentence with dates or a level
 * such as P1 in it, gives none rather than a wrong number.
 */
export function tokenCount(text: string | undefined): number | undefined {
  if (!text) {
    return undefined;
  }
  const t = text.replace(/\*\*/g, '').trim();
  const scaled = /(?<![\w.])(\d+(?:[.,]\d+)*)\s*([kKmM])(?![a-zA-Z])/.exec(t);
  const tokens = /(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+)\s*tokens\b/i.exec(t);
  const whole = /^~?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.exec(t);
  const at = (m: RegExpExecArray | null) => (m ? m.index : Infinity);
  const first = [scaled, tokens].filter(Boolean).sort((a, b) => at(a) - at(b))[0];
  if (first === scaled && scaled) {
    const n = Number(scaled[1].replace(/,/g, ''));
    return Number.isFinite(n) ? Math.round(n * (/m/i.test(scaled[2]) ? 1_000_000 : 1000)) : undefined;
  }
  const m = first ?? whole;
  if (!m) {
    return undefined;
  }
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

function estimateText(e: { central?: string; buffered?: string }): string {
  if (e.central && e.buffered) {
    return `${e.central} central, ${e.buffered} buffered`;
  }
  return e.central ? `${e.central} central` : `${e.buffered} buffered`;
}

/** The days git gives for what the records leave undated: when each backlog line was written, when each brief last changed. */
export async function readBoardDates(root: string): Promise<BoardDates> {
  const backlogLines = new Map<number, string>();
  const briefFiles = new Map<string, string>();
  const blame = await git(root, ['blame', '--line-porcelain', '--', 'board/BACKLOG.md']);
  if (blame.ok) {
    let line = 0;
    for (const l of blame.stdout.split('\n')) {
      const head = /^[0-9a-f]{40} \d+ (\d+)/.exec(l);
      if (head) {
        line = Number(head[1]);
      } else if (l.startsWith('author-time ') && line) {
        backlogLines.set(line, new Date(Number(l.slice(12)) * 1000).toISOString().slice(0, 10));
      }
    }
  }
  const log = await git(root, ['log', '-n', '2000', '--format=@%cs', '--name-only', '--', 'board/briefs']);
  if (log.ok) {
    let day = '';
    for (const l of log.stdout.split('\n')) {
      if (l.startsWith('@')) {
        day = l.slice(1);
      } else if (l.trim() && day && !briefFiles.has(l.trim())) {
        briefFiles.set(l.trim().split(path.sep).join('/'), day);
      }
    }
  }
  return { backlogLines, briefFiles };
}
