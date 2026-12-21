// The Timeline as the queue, top to bottom: what is in progress, what is next, the CTO's plan checked against the
// board, and the CTO's own forecast. Every row keeps the file and line it was read from. The panel adds no estimate:
// the forecast is the CTO's numbers as written, with their age, and no hour of work becomes a date or a clock time.

import { findSection, lines, plain, tables } from './markdown';
import { isRecord, str } from './fsutil';
import { BacklogRow, BoardCard, BriefView, LaneWord, QueueBrief, QueueFigure, QueueLane, QueueNext, QueueView, Source, StepMatch, TimelineStep } from './types';
import { inFlight, sentencesOf } from './board';

const DAY = 86_400_000;

/**
 * The one state word a lane's latest state line gives, read from its words, in order: a merge, a fold, done, not yet
 * opened, a failed review (its fix round), a review running or passed, a fix round built, built, at work. A line no
 * word fits is "state not read": the panel does not guess.
 */
export function laneWord(said: string): LaneWord {
  return wordOf(said).word;
}

/** Words that end a lane's account: said first in a line, what follows in it is detail. */
const FINAL_WORDS = new Set<LaneWord>(['merged', 'part merged', 'folded', 'done', 'not yet opened']);

/**
 * The state a lane's whole latest line gives: the line's first sentence where it says the lane is finished or not yet
 * opened; otherwise the last sentence that gives a state, so "built at 69dc046 (...). Its Opus review runs." reads in
 * review. A later sentence's loose words ("a worker", "running" with no review or check) do not override.
 */
export function lineWord(line: string): LaneWord {
  const parts = sentencesOf(plain(line, 4000));
  if (!parts.length) {
    return 'state not read';
  }
  const first = wordOf(parts[0]);
  if (FINAL_WORDS.has(first.word)) {
    return first.word;
  }
  let word = first.word;
  for (const p of parts.slice(1)) {
    const d = wordOf(p);
    if (d.word !== 'state not read' && !d.loose && !FINAL_WORDS.has(d.word)) {
      word = d.word;
    } else if (d.word === 'merged' || d.word === 'part merged') {
      word = d.word;
    }
  }
  return word;
}

/** The verdict a line gives last: "PASS" or "FAIL", by position. One inside an "after ..." clause's own words ("after
 * round 1 FAILED") tells of an earlier round, and counts only when no verdict stands outside such a clause. */
export function lastVerdict(s: string): 'PASS' | 'FAIL' | undefined {
  // Brackets are references: blanked, keeping every position.
  let t = s;
  for (let i = 0; i < 2; i++) {
    t = t.replace(/\([^()]*\)/g, (m) => ' '.repeat(m.length));
  }
  const spans = [...t.matchAll(/\bafter\b[^,;.:]*/gi)].map((m) => [m.index ?? 0, (m.index ?? 0) + m[0].length]);
  const all = [...t.matchAll(/\b(PASS|FAIL)(?:ED|ed|ES|S)?\b/g)].map((m) => ({ v: m[1] as 'PASS' | 'FAIL', at: m.index ?? 0 }));
  const outside = all.filter((x) => !spans.some(([a, b]) => x.at > a && x.at < b));
  const pick = outside.length ? outside : all;
  return pick.length ? pick[pick.length - 1].v : undefined;
}

function wordOf(said: string): { word: LaneWord; loose?: boolean } {
  const w = (word: LaneWord, loose = false) => ({ word, loose });
  const s = plain(said, 2000);
  if (!s || /^no state line yet\b/i.test(s)) {
    return w('state not read');
  }
  const merged = /^merged\b/i.exec(s) ?? /\bMERGED at\b/.exec(s);
  if (merged) {
    // "its code part MERGED at 76c5c45": a part of the lane, not the lane.
    return w(/\bpart\b/i.test(s.slice(0, merged.index)) ? 'part merged' : 'merged');
  }
  if (/^fold(?:s|ed)\s+into\b/i.test(s)) {
    return w('folded');
  }
  if (/^done\b/i.test(s)) {
    return w('done');
  }
  if (/^not (?:yet )?opened\b/i.test(s)) {
    return w('not yet opened');
  }
  if (/^re-?opened\b/i.test(s)) {
    return w('being built');
  }
  if (/\bREFUSED\b/.test(s)) {
    return w('state not read');
  }
  const verdict = lastVerdict(s);
  if (verdict) {
    return w(verdict === 'FAIL' ? 'fix round' : 'in review');
  }
  if (/\b(?:fix )?round \d+ opened\b|^fix round(?: \d+)? opened\b|^fold opened\b/i.test(s)) {
    return w('fix round');
  }
  // A review, or checks on merged code, under way: "its Opus review runs", "the live checks are running on main".
  if (/\b(?:review|checks?)\b[^.;]*\b(?:is running|are running|runs|running|launched|started)\b/i.test(s) || /\bmerging on its verdict\b/i.test(s)) {
    return w('in review');
  }
  if (/\bfix round\b/i.test(s) || /^fold built\b/i.test(s)) {
    return w('fix round');
  }
  if (/^(?:\S+\s+){0,3}(?:built|drafted)\b|\bbuilt at\b/i.test(s)) {
    return w('built');
  }
  if (/\bopened\b|\blaunched\b|\bworker\b|\brunning\b|\bresumed\b/i.test(s)) {
    return w('being built', true);
  }
  return w('state not read');
}

/** The date a merge line gives in brackets after the commit, when it restates an older merge. */
export function mergeDate(said: string): string | undefined {
  return /^merged at [0-9a-f]{7,40} \((\d{4}-\d{2}-\d{2}(?: \d{1,2}:\d{2}(?: UTC)?)?)/i.exec(plain(said, 400))?.[1];
}

const FINISHED = new Set<LaneWord>(['merged', 'done', 'folded']);

/** How many of a brief's lanes the records say are finished. */
export function finishedLanes(b: Pick<BriefView, 'lanes'>): number {
  return b.lanes.filter((l) => FINISHED.has(queueLane(l).word)).length;
}
const AT_WORK = new Set<LaneWord>(['being built', 'built', 'in review', 'fix round', 'part merged']);

/** A date as a record writes it ("2026-12-18", "2026-12-18 21:56 UTC", "2026-12-19 01:27 local"), in epoch ms. */
export function recordTime(at: string, endOfDay = false): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(UTC|GMT|Z|local)?/.exec(at.trim());
  if (!m) {
    return undefined;
  }
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  if (m[4] === undefined) {
    return endOfDay ? new Date(y, mo, d, 23, 59, 59).getTime() : new Date(y, mo, d).getTime();
  }
  const [h, mi, s] = [Number(m[4]), Number(m[5]), Number(m[6] ?? 0)];
  return m[7] && m[7] !== 'local' ? Date.UTC(y, mo, d, h, mi, s) : new Date(y, mo, d, h, mi, s).getTime();
}

/**
 * How old a record is, from the date (and time) it carries: "today", "1 day ago", "2 days ago" for a date alone, by
 * the calendar; "5 hours ago" for a time within two days.
 */
export function ageText(at: string, now: number): string | undefined {
  const t = recordTime(at);
  if (t === undefined) {
    return undefined;
  }
  if (/\d{1,2}:\d{2}/.test(at)) {
    const h = Math.round((now - t) / 3_600_000);
    if (h < 0) {
      return 'later than now';
    }
    if (h < 48) {
      return h === 0 ? 'less than an hour ago' : h === 1 ? '1 hour ago' : `${h} hours ago`;
    }
  }
  const a = new Date(t);
  const n = new Date(now);
  const days = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()).getTime() - new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime()) / DAY);
  return days < 0 ? 'later than today' : days === 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`;
}

/**
 * The words of a backlog row that put a condition on when it can start ("After item 49's plugin", "the gauge change
 * after brief 4's lane B merges"), quoted from the row: the clause that holds "after" and what it waits for. Nothing
 * is inferred; a row that says no such thing has none.
 */
export function afterClause(said: string): string | undefined {
  const text = plain(said, 4000);
  const cond = /\b[Aa]fter (?:items? \d|brief\b|consult\b|[Ll]anes? \w|the (?:v\d|tag\b|\S+ tag\b|first\b|next\b)|v\d|M\d\b|P\d\b|its\b|his\b|[a-z][a-z0-9]*-\d{8}-\d+)/;
  for (const s of sentencesOf(text)) {
    for (const c of s.split(/[;:]\s+|,\s+(?=[a-z])/)) {
      if (cond.test(c)) {
        return c.trim().replace(/[.,;:]+$/, '');
      }
    }
  }
  return undefined;
}

/** The lane's state as the queue shows it: its word, its line's words and the date the line carries. */
export function queueLane(l: BriefView['lanes'][number]): QueueLane {
  // A state read from a heading or the lane's description, not from a state line, gives only a plain final word: its
  // words ("worker", "running") describe the lane.
  const read = l.full !== undefined ? lineWord(l.full) : laneWord(l.state);
  const word = l.fromHeading && !FINISHED.has(read) && read !== 'not yet opened' ? 'state not read' : read;
  // A merge an earlier line records stands when a later line tells of checks after it ("the live checks PASSED").
  // Only over a later line that tells of checks on it (a review, or words that give no state): a fix round, a build or
  // a reopening after the merge is the lane's state now.
  const merged = l.merged && (word === 'in review' || word === 'state not read') ? { merged: { ...(l.merged.at ? { at: l.merged.at } : {}), src: { file: l.src.file, line: l.merged.line } } } : {};
  return {
    name: l.name,
    word: 'merged' in merged ? 'merged' : word,
    said: l.state,
    ...(l.at ? { at: l.at } : {}),
    ...(l.item ? { item: l.item } : {}),
    ...(l.undeclared ? { undeclared: true } : {}),
    ...merged,
    src: l.src,
  };
}


export interface PlanInput {
  /** The plan as parsed, and its steps in order (fromRoadmap's order). */
  data: Record<string, unknown>;
  text: string;
  file: string;
  steps: TimelineStep[];
  unitLabel: string;
}

export interface BoardSpend {
  refreshed?: { text: string; line: number };
  rows: { label: string; text: string; line: number }[];
  file: string;
}

/** BOARD.md's "Spend against grant" table, each row's cells as written with their headers, and its "Refreshed:" line. */
export function readBoardSpend(text: string, file: string): BoardSpend | undefined {
  const sec = findSection(text, /^Spend against grant\b/i);
  const ref = lines(text).find((l) => /^\s*Refreshed:/i.test(l.text));
  const refreshed = ref ? { text: plain(ref.text.replace(/^\s*Refreshed:\s*/i, ''), 80).replace(/\.$/, ''), line: ref.line } : undefined;
  if (!sec) {
    return refreshed ? { refreshed, rows: [], file } : undefined;
  }
  const end = sec.body.length ? sec.body[sec.body.length - 1].line : sec.line;
  const rows: BoardSpend['rows'] = [];
  for (const t of tables(text).filter((x) => x.line > sec.line && x.line <= end)) {
    const head = t.header.map((h) => plain(h, 40));
    for (const r of t.rows) {
      const label = plain(r.cells[0] ?? '', 120);
      const parts = r.cells.slice(1).map((c, i) => [head[i + 1] ?? '', plain(c, 400)] as const).filter(([, v]) => v && !/^[-\u2013\u2014]$/.test(v));
      if (label) {
        rows.push({ label, text: parts.map(([h, v]) => (h ? `${h}: ${v}` : v)).join('; '), line: r.line });
      }
    }
  }
  return { refreshed, rows, file };
}

/** The line in a JSON file where a key holds a value ("id": "i107"), for a source link. */
function jsonLine(text: string, key: string, value: string, from = 0): number | undefined {
  const re = new RegExp('"' + key + '"\\s*:\\s*"' + value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"');
  const at = lines(text).find((l) => l.line >= from && re.test(l.text));
  return at?.line;
}

/** The step's own id, without the order's prefix ("r:", "m:"). */
function stepId(s: TimelineStep): string {
  return s.id.replace(/^[rm]:/, '');
}

function tokens(id: string): string[] {
  return id.toLowerCase().split(/[^a-z0-9]+|(?<=[a-z])(?=\d)|(?<=\d)(?=[a-z])/).filter(Boolean);
}

/**
 * The board's record a plan step matches by name, or none. Strong matches only: the same item number (the step's id
 * "i107" or its label's "item 107" against a lane that does item 107, a lane named 107, or a backlog row of 107 that
 * is done), or a lane's name as the step's id or one of its parts ("drills" for Lane Drills), or "Lane <name>" in its
 * label. A step that matches two different records matches none: two is not a strong match. A step only the CEO can
 * take (the plan's "you" kind: a go, a window) is never matched to a lane: the lane's merge is not his go.
 */
export function matchStep(step: TimelineStep, lanes: (QueueLane & { brief: string })[], doneRows: BacklogRow[]): StepMatch | undefined {
  if (step.kind === 'you') {
    return undefined;
  }
  const id = stepId(step);
  const toks = tokens(id);
  // An item number counts only where it is written as an item: "i107" or "#107" in the id, "item 107" or "#107" in
  // the label. A digit elsewhere in an id ("pass2", "d2", "g83") names nothing.
  const nums = new Set<string>([
    ...[...id.matchAll(/(?:^|[^a-z0-9])(?:i|#)(\d+)(?=$|[^a-z0-9])/gi)].map((m) => m[1]),
    ...[...step.label.matchAll(/\bitems? #?(\d+)\b|(?:^|\s)#(\d+)\b/gi)].map((m) => m[1] ?? m[2]),
  ]);
  const found = new Map<string, StepMatch>();
  for (const l of lanes) {
    const name = l.name.toLowerCase();
    const byNum = nums.has(name) || (l.item !== undefined && nums.has(l.item.replace(/^#/, '').toLowerCase()));
    // A lane named by a number matches its name only as the whole id.
    const byName = id.toLowerCase() === name || (!/^\d+$/.test(name) && name.length > 1 && toks.includes(name));
    const byLabel = new RegExp('\\b[Ll]ane ' + l.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(step.label);
    if (byNum || byName || byLabel) {
      const how = byNum ? `the item number in "${byLabel ? step.label : id}"` : byName ? `the lane's name in the step's id "${id}"` : `"Lane ${l.name}" in the step's label`;
      found.set(`lane:${l.brief}:${l.name}`, { what: `Lane ${l.name}`, word: l.word, done: l.word === 'merged' || l.word === 'done', how, src: l.src });
    }
  }
  for (const r of doneRows) {
    const n = r.num.replace(/^#/, '').toLowerCase();
    if (n && nums.has(n) && ![...found.values()].some((f) => f.done)) {
      found.set(`item:${n}`, { what: `item ${r.num}`, word: 'done', done: true, how: `the item number in "${id}"`, src: r.src });
    }
  }
  if (found.size !== 1) {
    return undefined;
  }
  return [...found.values()][0];
}

export interface QueueInput {
  now: number;
  briefs: BriefView[];
  rows: BacklogRow[];
  board: BoardCard[];
  backlogFile: string;
  inFlightLine?: number;
  plan?: PlanInput;
  spend?: BoardSpend;
  /** How many open rows Next shows. */
  nextCount?: number;
}

export function buildQueue(q: QueueInput): QueueView {
  const running = q.briefs.filter(inFlight);
  const inProgress: QueueBrief[] = running.map((b) => ({
    id: b.id,
    title: b.title,
    lanes: b.lanes.map(queueLane),
    ...(b.lanes.length ? {} : { noLanes: `No lane file names a lane (board/briefs/${b.id}/lanes.md).` }),
    src: b.src,
  }));
  const allLanes = running.flatMap((b) => b.lanes.map((l) => ({ ...queueLane(l), brief: b.id })));

  // Next: the backlog's open rows in rank order, skipping those the Board has in progress.
  const column = new Map(q.board.map((c) => [`${c.src.file}:${c.src.line}`, c.column] as const));
  const count = q.nextCount ?? 5;
  const next: QueueNext[] = [];
  const skipped: string[] = [];
  for (const r of q.rows) {
    if (next.length >= count) {
      break;
    }
    if (r.accepted) {
      continue;
    }
    const col = column.get(`${r.src.file}:${r.src.line}`) ?? 'backlog';
    if (col !== 'backlog') {
      skipped.push(r.num || r.title);
      continue;
    }
    const after = r.said ? afterClause(r.said) : undefined;
    next.push({ num: r.num, level: r.level, title: r.title, size: r.size, ...(after ? { after } : {}), src: r.src });
  }
  const nextNote = !q.rows.length
    ? 'The backlog has no ranked table.'
    : skipped.length
      ? `Ranked above these but in progress, so not listed: ${skipped.map((s) => (/^\d/.test(s) ? 'item ' + s : s)).join(', ')}.`
      : undefined;

  const view: QueueView = {
    inProgress,
    ...(q.inFlightLine ? { inFlightSrc: { file: q.backlogFile, line: q.inFlightLine } } : {}),
    next,
    ...(nextNote ? { nextNote } : {}),
    notInPlan: [],
    forecast: [],
  };

  const doneRows = q.rows.filter((r) => r.accepted);
  if (q.plan) {
    const p = q.plan;
    for (const s of p.steps) {
      const line = s.src?.line ?? jsonLine(p.text, 'id', stepId(s));
      s.src = { file: p.file, ...(line ? { line } : {}) };
      const m = matchStep(s, allLanes, doneRows);
      if (m) {
        s.board = m;
      }
    }
    const asOf = str(p.data.asOf);
    if (asOf) {
      const age = ageText(asOf, q.now);
      view.planAge = `as of ${asOf}${age ? ', ' + age : ''}`;
    }
    const matched = new Set(p.steps.map((s) => s.board?.what).filter(Boolean));
    view.notInPlan = allLanes.filter((l) => AT_WORK.has(l.word) && !matched.has(`Lane ${l.name}`));
    // The plan older than the newest merge the board records: one line.
    const asOfMs = asOf ? recordTime(asOf, true) : undefined;
    // The line that records each merge, and the date it opens with: the line's date, which may be later than the
    // merge itself when a line restates it.
    const merges = allLanes
      .filter((l) => l.word === 'merged')
      // A line that restates an older merge gives its date in brackets ("merged at 26002e1 (2026-12-17)"): that date is
      // the merge's.
      .map((l) => ({ name: l.name, at: (l.merged ? undefined : mergeDate(l.said)) ?? l.merged?.at ?? l.at, src: l.merged?.src ?? l.src }))
      .map((m) => ({ ...m, t: m.at ? recordTime(m.at) : undefined }))
      .filter((m): m is { name: string; at: string; src: Source; t: number } => m.t !== undefined);
    merges.sort((a, b) => b.t - a.t);
    if (asOf && asOfMs !== undefined && merges.length && merges[0].t > asOfMs) {
      view.planBehind = {
        text: `The plan is as of ${asOf}, older than the newest merge the board records: Lane ${merges[0].name}, recorded ${merges[0].at}.`,
        src: merges[0].src,
      };
    }
    view.forecast.push(...planFigures(p, q.now));
  }
  if (q.spend) {
    const age = q.spend.refreshed ? ageText(q.spend.refreshed.text, q.now) : undefined;
    for (const r of q.spend.rows) {
      view.forecast.push({
        label: `Spend against grant: ${r.label}`,
        text: r.text,
        ...(q.spend.refreshed ? { asOf: `refreshed ${q.spend.refreshed.text}` } : {}),
        ...(age ? { age } : {}),
        src: { file: q.spend.file, line: r.line },
      });
    }
  }
  view.forecastNote = view.forecast.length
    ? 'The CTO\'s own numbers, quoted as written, with their age. The panel computes no forecast of its own and turns no hour of work into a date.'
    : 'Neither the CTO\'s plan nor the board gives a forecast, and the panel makes none of its own.';
  return view;
}

/** The plan's own figures, as written: its lead's first sentence, each milestone's hour, each spend row's numbers. */
function planFigures(p: PlanInput, now: number): QueueFigure[] {
  const out: QueueFigure[] = [];
  const asOf = str(p.data.asOf);
  const age = asOf ? ageText(asOf, now) : undefined;
  const dated = { ...(asOf ? { asOf: `as of ${asOf}` } : {}), ...(age ? { age } : {}) };
  const lead = str(p.data.lead);
  if (lead) {
    const first = sentencesOf(plain(lead, 2000))[0];
    if (first) {
      out.push({ label: 'The plan\'s lead', text: first, ...dated, src: { file: p.file, ...(lineOf(p.text, '"lead"') ?? {}) } });
    }
  }
  for (const s of p.steps.filter((x) => x.milestone && x.at !== undefined)) {
    out.push({ label: s.label, text: `at ${s.at} on the plan's scale, "${p.unitLabel}"`, ...dated, src: s.src ?? { file: p.file } });
  }
  const spend = isRecord(p.data.spend) ? p.data.spend : undefined;
  const rows = spend && Array.isArray(spend.rows) ? spend.rows : [];
  const unit = (spend && str(spend.unit)) || 'tokens';
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v.toLocaleString('en-GB') : undefined);
  for (const r of rows) {
    if (!isRecord(r) || !str(r.label)) {
      continue;
    }
    const parts = [
      str(r.kind),
      n(r.amount) !== undefined ? `amount ${n(r.amount)}` : undefined,
      n(r.spent) !== undefined ? `spent ${n(r.spent)}` : undefined,
      n(r.ceiling) !== undefined ? `ceiling ${n(r.ceiling)}` : undefined,
    ].filter(Boolean);
    const line = jsonLine(p.text, 'label', str(r.label) as string, lineOf(p.text, '"spend"')?.line);
    out.push({ label: `The plan's spend: ${plain(str(r.label) as string, 80)}`, text: `${parts.join(', ')} (${unit})`, ...dated, src: { file: p.file, ...(line ? { line } : {}) } });
  }
  return out;
}

function lineOf(text: string, needle: string): { line: number } | undefined {
  const l = lines(text).find((x) => x.text.includes(needle));
  return l ? { line: l.line } : undefined;
}

