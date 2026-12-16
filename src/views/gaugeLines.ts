// The lines on a role's context gauge and the words for each, in one place, so the sidebar, a role's page and the
// status bar say the same thing. Two lines come from the gauge itself (roleopt_gauge.py): its notice at hand_off_at-5
// ("start no long step") and its hand-over line at hand_off_at. The third is the panel's own: a line before the notice
// after which the CEO starts no high-volume task in that window. The gauge knows nothing of it, so it is a panel
// setting (atrio.heavyWorkAt), not a key in ATRIO's roleopt.json.

export type MarkKind = 'heavy' | 'soon' | 'line';

export interface GaugeMark {
  at: number;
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
