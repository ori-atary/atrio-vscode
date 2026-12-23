// The Board: every backlog row and brief, in three columns (Backlog, In progress, Done), each card with where it
// stands in ATRIO's work cycle (STANDARD §14), what it was given and what it took. Read-only, from the board's own
// records; dates the records do not hold come from git, and the card says so.

import * as path from 'path';
import { inFlight, laneMentions, sentencesOf } from './board';
import { fileMark, git, headStamp, kept } from './git';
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

  const running = live.filter((b) => !b.accepted && inFlight(b));
  const lanesShown = new Set<string>();
  const firstOf = new Map<string, BoardCard>();
  for (const r of rows) {
    // A row belongs to a brief only when the row says so ("(brief <id>)") or the brief claims the row. An id the row
    // only mentions, such as the brief a finding came from, is a reference and moves nothing.
    const b = (r.briefId ? byId.get(r.briefId) : undefined) ?? (r.num ? claims.get(itemKey(r.num)) : undefined);
    const card = fromRow(r, dates);
    if (b) {
      used.add(b.id);
      joinBrief(card, b, dates);
      // The brief's lanes go on its own item's card, once: the item its title or items: line names first.
      if (card.column === 'progress' && b.lanes.length && !lanesShown.has(b.id)) {
        const own = b.items?.length ? itemKey(b.items[0]) : undefined;
        if (!own || (r.num && itemKey(r.num) === own)) {
          card.lanes = b.lanes;
          lanesShown.add(b.id);
        } else if (!firstOf.has(b.id)) {
          firstOf.set(b.id, card);
        }
      }
    } else if (!r.accepted && (r.said || r.num)) {
      // A row the brief does not claim, but the brief's lane file runs a lane for ("item 83's lane"), or whose own words
      // put it in a lane of a brief in flight ("folded into v2.7's lane K"). It shows in progress, marked as carried,
      // so the CEO sees the work the brief took on.
      const byLane = laneFor(r.num, running);
      const by = byLane ?? (r.said ? carriedBy(r.said, running) : undefined);
      if (by) {
        const from = fromBrief(by.brief, dates);
        card.brief = by.brief.id;
        card.column = 'progress';
        card.stage = `${from.stage}, inside ${by.label}`;
        card.carried = { by: by.brief.id, label: by.label, from: byLane ? 'lane file' : 'row' };
        card.links.push({ label: 'brief', src: by.brief.src });
      }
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
  // A brief whose own item has no card in progress shows its lanes on the first card it does have there.
  for (const [id, c] of firstOf) {
    const b = byId.get(id);
    if (b && !lanesShown.has(id)) {
      c.lanes = b.lanes;
      lanesShown.add(id);
    }
  }
  for (const b of live) {
    if (!used.has(b.id)) {
      const c = fromBrief(b, dates);
      if (c.column === 'progress' && b.lanes.length && !lanesShown.has(b.id)) {
        c.lanes = b.lanes;
      }
      cards.push(c);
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

/** The brief in flight whose lane file names a lane for this item ("item 83's lane"). */
export function laneFor(num: string, running: BriefView[]): { brief: BriefView; label: string } | undefined {
  const key = itemKey(num);
  if (!key) {
    return undefined;
  }
  // "item 83's lane" in prose, or a lane whose own line names the item ("**Lane 83**: backlog item 83"). A lane named
  // only by a number ("**Lane 2** (brief -2)") is not item 2's. A brief that lists its items has said what it carries.
  const b = running
    .filter((x) => !x.itemsListed)
    .find((x) => x.lanes.some((l) => l.name.toLowerCase() === 'item ' + key || (l.item !== undefined && itemKey(l.item) === key)));
  return b ? { brief: b, label: /\bv\d+\.\d+(?:\.\d+)?\b/.exec(b.title)?.[0] ?? b.id } : undefined;
}

/**
 * The brief in flight a row's own words put it in: a sentence that names one of the brief's lanes ("lane K", "a small
 * lane") together with the brief, by its id or by the version its title carries ("v2.7's lane K", "brief <id> lane S",
 * "a small lane before the v2.7 tag"). Words in brackets are references (who found it, where it was filed), so they
 * place nothing, and a sentence that says the item was cut from the brief places nothing. A version label counts only
 * when one brief in flight carries it.
 */
export function carriedBy(said: string, running: BriefView[]): { brief: BriefView; label: string } | undefined {
  const version = (b: BriefView) => /\bv\d+\.\d+(?:\.\d+)?\b/.exec(b.title)?.[0];
  // A brief that lists its items (frontmatter "items:") has said what it carries; its version is not guessed from rows.
  running = running.filter((b) => !b.itemsListed);
  const counts = new Map<string, number>();
  for (const b of running) {
    const v = version(b);
    if (v) {
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
  }
  const text = said.replace(/\([^()]*\)/g, ' ').replace(/\([^()]*\)/g, ' ');
  for (const s of sentencesOf(text)) {
    // Cut from it, waiting for it, or after it: the row only points at the brief.
    if (/\b(?:cut|dropped|removed|taken)\s+(?:out\s+)?(?:from|of)\b|\bafter\b|\bwaits?\b|\bwaiting\b|\bnext brief\b|\btouches\b|\bonce\b/i.test(s)) {
      continue;
    }
    const laneish = laneMentions(s).length > 0 || /\blanes?\b(?!\s*(?:'s\s+)?files?\b|\.md)/i.test(s);
    if (!laneish) {
      continue;
    }
    for (const b of running) {
      const v = version(b);
      if (new RegExp('(^|[^\\w-])' + b.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\w-])').test(s)) {
        return { brief: b, label: v ?? b.id };
      }
      if (v && counts.get(v) === 1 && new RegExp('(^|[^\\w.])' + v.replace(/\./g, '\\.') + '(?![\\w]|\\.\\d)').test(s)) {
        return { brief: b, label: v };
      }
    }
  }
  return undefined;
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
  // A path in a state line ("board/reviews/x.md", "board/reviews/") says where a record is, not what the lane is doing.
  // Only a token with a dot, a closing slash or the mark of a cut ("board/reviews/is…", where the state line was cut
  // short) is a path: "blocked/held" is two states, not a path.
  const states = b.lanes.map((l) => l.state.toLowerCase().replace(/\S*\/\S*/g, (t) => (/[.\u2026]|\/$/.test(t) ? ' ' : t)));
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

/**
 * The days git gives for what the records leave undated: when each backlog line was written, when each brief last
 * changed. The first is read again when HEAD, the backlog's file or the day changes, the second only when HEAD does.
 */
export async function readBoardDates(root: string): Promise<BoardDates> {
  const head = await headStamp(root);
  const file = await fileMark(path.join(root, 'board', 'BACKLOG.md'));
  const [backlogLines, briefFiles] = await Promise.all([
    // With no file there is nothing to blame.
    file === '-'
      ? new Map<number, string>()
      : // git dates a line not committed yet today, so the day is part of what the answer stands on.
        kept(`blame\0${root}`, head && `${head}|${file}|${new Date().toISOString().slice(0, 10)}`, () => blameBacklog(root)),
    kept(`brief days\0${root}`, head, () => briefDays(root)),
  ]);
  return { backlogLines, briefFiles };
}

async function blameBacklog(root: string): Promise<{ ok: boolean; value: Map<number, string> }> {
  const value = new Map<number, string>();
  const blame = await git(root, ['blame', '--line-porcelain', '--', 'board/BACKLOG.md']);
  if (blame.ok) {
    let line = 0;
    for (const l of blame.stdout.split('\n')) {
      const head = /^[0-9a-f]{40} \d+ (\d+)/.exec(l);
      if (head) {
        line = Number(head[1]);
      } else if (l.startsWith('author-time ') && line) {
        value.set(line, new Date(Number(l.slice(12)) * 1000).toISOString().slice(0, 10));
      }
    }
  }
  return { ok: blame.ok, value };
}

async function briefDays(root: string): Promise<{ ok: boolean; value: Map<string, string> }> {
  const value = new Map<string, string>();
  const log = await git(root, ['log', '-n', '2000', '--format=@%cs', '--name-only', '--', 'board/briefs']);
  if (log.ok) {
    let day = '';
    for (const l of log.stdout.split('\n')) {
      if (l.startsWith('@')) {
        day = l.slice(1);
      } else if (l.trim() && day && !value.has(l.trim())) {
        value.set(l.trim().split(path.sep).join('/'), day);
      }
    }
  }
  return { ok: log.ok, value };
}
