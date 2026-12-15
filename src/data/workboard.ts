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
  const byId = new Map(briefs.filter((b) => !b.consult).map((b) => [b.id, b]));
  const used = new Set<string>();
  const cards: BoardCard[] = [];

  for (const r of rows) {
    const b = r.briefId ? byId.get(r.briefId) : undefined;
    if (b) {
      used.add(b.id);
    }
    const card = b ? fromBrief(b, dates) : fromRow(r, dates);
    if (b) {
      card.level = r.level || undefined;
      card.size = r.size || undefined;
      card.cls = card.cls ?? r.cls;
      card.links.push({ label: 'backlog line', src: r.src });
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
  for (const b of briefs) {
    if (!b.consult && !used.has(b.id)) {
      cards.push(fromBrief(b, dates));
    }
  }
  for (const c of cards) {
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
