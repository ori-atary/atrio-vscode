// The lines on a role's context gauge and the words for each, in one place, so the sidebar, a role's page and the
// status bar say the same thing. Two lines come from the gauge itself (roleopt_gauge.py): its notice at hand_off_at-5
// ("start no long step") and its hand-over line at hand_off_at. The third is the panel's own: a line before the notice
// after which the CEO starts no high-volume task in that window. The gauge knows nothing of it, so it is a panel
// setting (atrio.heavyWorkAt), not a key in ATRIO's roleopt.json.

//
// A v2.7 seat's lines are the gauge's own, named token amounts (board/decisions/2026-12-18-named-context-lines.md):
// the marks are placed at tokens over the window and named as the gauge names them; no line is a percent, and the
// panel's own heavy-work line does not apply, since the short-step line is now the gauge's.

import { whenText } from '../data/gauge';
import type { GaugeLines, GaugeReading } from '../data/types';

export type MarkKind = 'heavy' | 'soon' | 'line' | 'compaction' | 'setting';

export interface GaugeMark {
  /** Where the mark sits on the bar, in percent of its length. For a v2.7 seat a place, never a printed number. */
  at: number;
  /** v2.7: the line itself, in tokens. */
  tokens?: number;
  kind: MarkKind;
  /** What the line means, for a tooltip: "55%: start no high-volume task from here". */
  label: string;
  /** What to say once the reading is past it: "Past 55%: start no high-volume task". */
  past: string;
}

/** The marks, lowest first. A heavy-work line at or past the notice adds no mark: the notice already covers it. */
export function gaugeMarks(handOffAt: number, heavyWorkAt: number, oldtonew: string): GaugeMark[] {
  const soonAt = handOffAt - 5;
  const merged = heavyWorkAt > 0 && heavyWorkAt >= soonAt && heavyWorkAt < handOffAt;
  const marks: GaugeMark[] = [];
  if (heavyWorkAt > 0 && heavyWorkAt < soonAt) {
    marks.push({
      at: heavyWorkAt,
      kind: 'heavy',
      label: `${heavyWorkAt}%: start no high-volume task from here (your line, set in atrio.heavyWorkAt)`,
      past: `Past ${heavyWorkAt}%: start no high-volume task`,
    });
  }
  const notice = merged ? 'start no long step and no high-volume task' : 'start no long step';
  marks.push({
    at: soonAt,
    kind: 'soon',
    label: `${soonAt}%: the gauge tells the role to ${notice}; it finishes the step in hand`,
    past: `Past ${soonAt}%: ${notice}`,
  });
  marks.push({
    at: handOffAt,
    kind: 'line',
    label: `${handOffAt}%: hand over now (/${oldtonew})`,
    past: `Past ${handOffAt}%: hand over now (/${oldtonew})`,
  });
  return marks;
}

/** The names the v2.7 gauge prints for its lines (roleopt_gauge.py NAMES), by the state's identifiers. */
export const LINE_NAMES = {
  warning: 'the short-step line',
  hand_over: 'the hand-over line',
  compaction: 'the compaction point',
  setting: 'the auto-compact setting',
} as const;

/** A v2.7 cycle state in the CEO's words: 'warned' is past the short-step line. */
export const CYCLE_WORDS: Record<string, string> = {
  working: 'working',
  warned: 'past the short-step line',
  'at the line': 'at the hand-over line',
  'handed off': 'handed off',
  compacting: 'compacting',
  booting: 'booting',
};

/** 330000 -> "330,000", the gauge's own count written out; the same on every machine, whatever its locale. */
export function groupedTokens(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** What a v2.7 bar is drawn against: the window, else the auto-compact setting (then its mark ends the bar). */
export function barScale(g: Pick<GaugeReading, 'capacity' | 'lines'>): number | undefined {
  return g.capacity?.window || g.lines?.setting || undefined;
}

/** The v2.7 marks, lowest first: the gauge's own lines, each at tokens over the bar's scale, each by its name. */
export function namedMarks(lines: GaugeLines | undefined, scale: number | undefined, oldtonew: string): GaugeMark[] {
  if (!lines || !scale) {
    return [];
  }
  const out: GaugeMark[] = [];
  const add = (tokens: number | undefined, kind: MarkKind, name: string, past: string) => {
    if (tokens === undefined) {
      return;
    }
    out.push({
      at: Math.round(Math.min(100, (tokens / scale) * 100) * 10) / 10,
      tokens,
      kind,
      label: `${name}: ${groupedTokens(tokens)} tokens`,
      past: `Past ${name}: ${past}`,
    });
  };
  add(lines.warning, 'soon', LINE_NAMES.warning, 'start no long step');
  add(lines.handOver, 'line', LINE_NAMES.hand_over, `hand over at the next safe step (/${oldtonew})`);
  add(lines.compaction, 'compaction', LINE_NAMES.compaction, 'Claude Code compacts this window next');
  add(lines.setting, 'setting', LINE_NAMES.setting, 'no compaction has come; the gauge says the setting is probably not in force');
  return out.sort((a, b) => (a.tokens ?? 0) - (b.tokens ?? 0));
}

/** The highest v2.7 line the reading is at or past, or undefined below them all or with no current reading. */
export function crossedTokens(used: number | undefined, marks: GaugeMark[]): GaugeMark | undefined {
  if (used === undefined) {
    return undefined;
  }
  return marks.filter((m) => m.tokens !== undefined && used >= m.tokens).pop();
}

/** A v2.7 reading the views may show as the window's context now: there is one, and no compaction has come since. */
export function currentTokens(g: GaugeReading | undefined): number | undefined {
  return g && g.form === 'v2.7' && !g.staleReading ? g.usedTokens : undefined;
}

/**
 * What the line under the bar says once the reading passes a line. A window that has handed over is not told to hand
 * over: it says the hand-over, with its time, and what comes next. Both gauge forms.
 */
export function pastSaid(mark: GaugeMark | undefined, g: Pick<GaugeReading, 'handedOff' | 'handedOffAt'> | undefined, now = Date.now()): string | undefined {
  if (!mark) {
    return undefined;
  }
  if (g?.handedOff) {
    return `Handed over${g.handedOffAt ? ` at ${whenText(g.handedOffAt, now)}` : ''}; the compaction comes next`;
  }
  return mark.past;
}

/** The highest line the reading is at or past, or undefined below them all. */
export function crossed(pct: number | null | undefined, marks: GaugeMark[]): GaugeMark | undefined {
  if (pct === null || pct === undefined) {
    return undefined;
  }
  return marks.filter((m) => pct >= m.at).pop();
}

/** 967000 -> "967k", 1000000 -> "1M", 1250000 -> "1.25M", 800 -> "800". */
export function shortTokens(n: number): string {
  if (n >= 1_000_000) {
    return `${Number((n / 1_000_000).toFixed(2))}M`;
  }
  if (n >= 1000) {
    return `${Math.round(n / 1000)}k`;
  }
  return String(Math.round(n));
}

/** "520k of 967k tokens in use", or what the reading lacks. Never a guessed window. */
export function tokensText(pct: number | null | undefined, used: number | undefined, window: number | undefined): string | undefined {
  if (pct === null || pct === undefined) {
    return undefined;
  }
  if (used === undefined) {
    return 'The reading gives no token count, only the percentage';
  }
  if (!window) {
    return `${shortTokens(used)} tokens in use; the reading gives no window size, so the panel does not guess one`;
  }
  return `${shortTokens(used)} of ${shortTokens(window)} tokens in use`;
}
