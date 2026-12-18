// The next five days, by task, and nothing beyond (the CEO's limit: long range belongs to the fuller control panel).
// Two sources, both records: the CTO's roadmap plan when it is a dated plan (the roadmap page skill's JSON), else
// what the board itself dates. No row gets a date that no record gives it.

import { isRecord, readJson, str } from './fsutil';
import { plain } from './markdown';
import { BarKind, BriefView, NeedItem, StateFileSummary, TimelineRow, TimelineStep, TimelineView } from './types';
import { inFlight } from './board';

const DAY = 86_400_000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function dayLabels(now: number): string[] {
  const today = startOfDay(now);
  return [0, 1, 2, 3, 4].map((i) => {
    const d = new Date(today + i * DAY + 12 * 3600_000);
    return `${WEEKDAYS[d.getDay()]} ${d.getDate()}`;
  });
}

/** Day index of a YYYY-MM-DD date relative to today, in local time. */
export function dayIndex(date: string, now: number): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!m) {
    return undefined;
  }
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  return Math.round((startOfDay(d) - startOfDay(now)) / DAY);
}

const KIND: Record<string, BarKind> = { scoped: 'run', estimate: 'plan', owner: 'you', window: 'you', done: 'done' };

export async function fromRoadmap(file: string, now: number): Promise<TimelineView | undefined> {
  const data = await readJson(file, 1024 * 1024);
  if (!isRecord(data)) {
    return undefined;
  }
  const days = dayLabels(now);
  const tl = isRecord(data.timeline) ? data.timeline : undefined;
  const axis = tl && isRecord(tl.axis) ? tl.axis : undefined;
  if (!tl || !axis) {
    return { days, rows: [], source: 'roadmap', note: 'The roadmap plan has no timeline, so it has no five-day form.' };
  }
  if (str(axis.mode) !== 'dates') {
    return { days, rows: [], source: 'roadmap', order: inOrder(tl, axis, data, file), note: 'The roadmap plan counts hours of running work, not dates, so its steps are listed in order below the days, with no date on any.' };
  }
  const rows: TimelineRow[] = [];
  const lanes = Array.isArray(tl.lanes) ? tl.lanes : [];
  for (const lane of lanes) {
    if (!isRecord(lane) || !Array.isArray(lane.rows)) {
      continue;
    }
    const who = plain(str(lane.name) ?? '', 60);
    for (const r of lane.rows) {
      if (!isRecord(r)) {
        continue;
      }
      const label = plain(str(r.label) ?? str(r.id) ?? '', 80);
      if (r.milestone === true) {
        const at = dayIndex(str(r.at) ?? '', now);
        if (at === undefined || at < 0 || at > 4) {
          continue;
        }
        rows.push({ id: `m:${str(r.id) ?? rows.length}`, label, who, start: at, end: at, kind: r.key === true ? 'you' : 'plan', text: label, milestone: true, src: { file: 'roadmap plan' } });
        continue;
      }
      const s = dayIndex(str(r.start) ?? '', now);
      const e = dayIndex(str(r.end) ?? '', now);
      if (s === undefined || e === undefined || e < 0 || s > 4) {
        continue;
      }
      const kind = KIND[str(r.kind) ?? ''] ?? 'plan';
      rows.push({
        id: `r:${str(r.id) ?? rows.length}`,
        label,
        who,
        start: Math.max(0, s),
        end: Math.min(4, e),
        kind,
        text: plain(str(r.sub) ?? label, 80),
        src: { file: 'roadmap plan' },
      });
    }
  }
  const asOf = str(data.asOf);
  return { days, rows: rows.slice(0, 30), source: 'roadmap', note: asOf ? `From the CTO's roadmap plan as of ${asOf}.` : undefined };
}

/** A plan in hours of running work, as an ordered list: by where each step starts, milestones at their hour. */
function inOrder(tl: Record<string, unknown>, axis: Record<string, unknown>, data: Record<string, unknown>, file: string): TimelineView['order'] {
  const steps: TimelineStep[] = [];
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  const lanes = Array.isArray(tl.lanes) ? tl.lanes : [];
  for (const lane of lanes) {
    if (!isRecord(lane) || !Array.isArray(lane.rows)) {
      continue;
    }
    const who = plain(str(lane.name) ?? '', 60);
    for (const r of lane.rows) {
      if (!isRecord(r)) {
        continue;
      }
      const label = plain(str(r.label) ?? str(r.id) ?? '', 100);
      if (!label) {
        continue;
      }
      if (r.milestone === true) {
        steps.push({ id: `m:${str(r.id) ?? steps.length}`, label, who, kind: r.key === true ? 'you' : 'plan', at: num(r.at), milestone: true, key: r.key === true });
        continue;
      }
      const from = num(r.start);
      const len = num(r.length);
      steps.push({
        id: `r:${str(r.id) ?? steps.length}`,
        label,
        who,
        kind: KIND[str(r.kind) ?? ''] ?? 'plan',
        from,
        to: from !== undefined && len !== undefined ? from + len : undefined,
        text: str(r.sub) ? plain(str(r.sub) as string, 100) : undefined,
      });
    }
  }
  const pos = (s: TimelineStep) => s.from ?? s.at ?? Number.MAX_SAFE_INTEGER;
  steps.sort((a, b) => pos(a) - pos(b) || (a.milestone ? 1 : 0) - (b.milestone ? 1 : 0));
  return {
    unitLabel: plain(str(axis.unitLabel) ?? 'Hours of running work from now', 80),
    asOf: str(data.asOf),
    file,
    steps: steps.slice(0, 40),
  };
}

/** Dates written in a line: 2026-12-16, or "Dec 16" / "16 Dec" taken in the current or next year. */
export function datesIn(text: string, now: number): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    const i = dayIndex(`${m[1]}-${m[2]}-${m[3]}`, now);
    if (i !== undefined) {
      out.push(i);
    }
  }
  const year = new Date(now).getFullYear();
  const re = /\b(?:(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}))\b/gi;
  for (const m of text.matchAll(re)) {
    const mon = MONTHS.indexOf((m[2] ?? m[3]).toLowerCase().slice(0, 3));
    const day = Number(m[1] ?? m[4]);
    if (mon < 0 || day < 1 || day > 31) {
      continue;
    }
    for (const y of [year, year + 1]) {
      const iso = `${y}-${String(mon + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const i = dayIndex(iso, now);
      if (i !== undefined && i >= -1 && i <= 30) {
        out.push(i);
        break;
      }
    }
  }
  return out;
}

/**
 * What the days drawn from the board hold, said of the rows actually drawn: a note under an empty grid must not say
 * the days show anything.
 */
export function daysNote(rows: TimelineRow[]): string {
  if (!rows.length) {
    return 'No row is drawn on the days: nothing on the board is dated.';
  }
  const parts: string[] = [];
  if (rows.some((r) => r.kind === 'you')) {
    parts.push('the decisions waiting on you are drawn on today');
  }
  if (rows.some((r) => r.id.startsWith('brief:'))) {
    parts.push('briefs in flight are drawn on today only, because their records give no end date');
  }
  parts.push(rows.some((r) => r.milestone) ? 'later days show only what a state file dates' : 'no state file dates a later day');
  const s = parts.join('; ');
  return s.charAt(0).toUpperCase() + s.slice(1) + '.';
}

export function fromBoard(now: number, briefs: BriefView[], needs: NeedItem[], states: { role: string; state?: StateFileSummary }[]): TimelineView {
  const days = dayLabels(now);
  const rows: TimelineRow[] = [];
  if (needs.length) {
    rows.push({
      id: 'needs',
      label: needs.length === 1 ? 'One decision waits on you' : `${needs.length} decisions wait on you`,
      who: 'You',
      start: 0,
      end: 0,
      kind: 'you',
      text: 'today',
      src: needs[0].src,
    });
  }
  for (const b of briefs.filter(inFlight).slice(-8)) {
    rows.push({
      id: `brief:${b.id}`,
      label: `${b.id}: ${b.title}`,
      who: b.lanes.length ? `TL, ${b.lanes.map((l) => l.name).join(', ')}` : 'TL',
      start: 0,
      end: 0,
      kind: 'run',
      text: b.date ? `in flight since ${b.date}` : 'in flight',
      src: b.src,
    });
  }
  for (const s of states) {
    for (const item of [...(s.state?.inFlight ?? []), ...(s.state?.openChecklist ?? [])]) {
      for (const sentence of item.text.split(/(?<=[.;])\s+/)) {
        const hits = datesIn(sentence, now).filter((i) => i >= 1 && i <= 4);
        if (!hits.length) {
          continue;
        }
        const at = Math.min(...hits);
        rows.push({
          id: `${s.role}:${item.line}:${at}`,
          label: plain(sentence, 90),
          who: s.role,
          start: at,
          end: at,
          kind: 'plan',
          text: 'dated in the state file',
          milestone: true,
          src: { file: s.state?.file ?? '', line: item.line },
        });
      }
    }
  }
  const drawn = rows.slice(0, 24);
  return {
    days,
    rows: drawn,
    source: 'board',
    note: `No roadmap plan is set (the setting atrio.roadmapFile) or kept at board/roadmap/plan.json. ${daysNote(drawn)}`,
  };
}

