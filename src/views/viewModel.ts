// What the webviews get: the snapshot cut to what they draw, bounded in size, with no absolute paths. The webviews
// draw from this and nothing else, and every item keeps the record it came from so a click can open it.

import * as path from 'path';
import { inFlight } from '../data/board';
import { BoardCard, Capacity, GlossaryTerm, NeedItem, NeedSummary, RoleView, Snapshot, Source } from '../data/types';
import type { StepRecord } from '../actions/stepRules';
import type { Settings } from '../settings';
import { crossed, gaugeMarks, GaugeMark, tokensText } from './gaugeLines';

export interface RoleCard {
  seat: string;
  kind: string;
  label: string;
  activity: string;
  /** The activity in words: "supervising 1 worker, 1 reviewer" where the role has live sub-agents, else the activity. */
  activityLabel: string;
  status: string;
  statusSrc?: Source;
  pct: number | null;
  soonAt: number;
  lineAt: number;
  /** The CEO's own line for high-volume work (atrio.heavyWorkAt), when it falls before the notice; else absent. */
  heavyAt?: number;
  /** Every line on the bar, lowest first, with its words. */
  marks: GaugeMark[];
  /** What the highest line passed asks, e.g. "Past 55%: start no high-volume task"; absent below them all. */
  past?: string;
  /** For the hover on the percentage: "520k of 967k tokens in use", or what the reading lacks. */
  tokens?: string;
  handedOff: boolean;
  alarm: boolean;
  fault?: string;
  readAt?: number;
  session?: string;
  generation?: number;
  model?: string;
  subAgents: { kind: string; title: string; startedAt?: number; background: boolean }[];
  recentSubAgentFiles: number;
  compactions: number;
  oldtonew: string;
  seatSrc?: Source;
  /** The window size the gauge measures against, and where that number came from, in words. */
  windowSize?: string;
}

export interface RoleDetail extends RoleCard {
  messages: { who: string; text: string; at?: number }[];
  transcriptNote?: string;
  lastActivity?: number;
  state?: {
    file: string;
    lastEvent?: { text: string; line: number };
    inFlight: { text: string; line: number }[];
    received: { text: string; line: number }[];
    openChecklist: { text: string; line: number }[];
  };
}

export interface ViewData {
  ok: boolean;
  error?: string;
  builtAt: number;
  project: { name: string; version?: string; prefix: string; branch: string; folder: string; others: number };
  trusted: boolean;
  settings: { safeReset: boolean; claudePanelLink: boolean; modelSummaries: boolean; readTranscripts: boolean; delivery: string; activityHours: number; grillMe: boolean };
  roles: RoleDetail[];
  /** Every need on record; `needs` holds the first twelve. */
  needsTotal: number;
  /** alsoIn: the other records that ask the same question, folded into this card. */
  needs: { id: string; question: string; detail?: string; askRole: string; inferred: boolean; src: Source; summary?: NeedSummary; alsoIn?: Source[] }[];
  glossary: GlossaryTerm[];
  /** boardKey: the card that shows this brief on the Board, which the sidebar opens. */
  inFlight: { id: string; title: string; state: string; consult: boolean; lanes: { name: string; state: string }[]; src: Source; latestLine?: number; laneFile?: string; boardKey?: string }[];
  inFlightMore: number;
  /** key: the item's card on the Board, which the sidebar opens; absent when the Board has no cards. */
  backlog: { num: string; level: string; title: string; size: string; src: Source; key?: string }[];
  backlogTotal: number;
  /** Open rows in board/BACKLOG.md as written, before any is tied to a brief: the Board explains an empty Backlog with it. */
  backlogOpenRows: number;
  backlogAccepted: number;
  /** The Board's cards, every column; the editor tab draws them all, the sidebar a few. */
  board: BoardCard[];
  activity: Snapshot['activity'];
  activityNote?: string;
  timeline: Snapshot['timeline'];
  guard?: Snapshot['guard'];
  ceoPage?: { url?: string; file?: string; src: Source };
  ceoNext: { text: string; src: Source }[];
  /** Every "Next for the CEO" line on record; `ceoNext` holds the first twelve. */
  ceoNextTotal: number;
  steps: StepRecord[];
  warnings: string[];
}

const MAX_IN_FLIGHT = 6;
const MAX_MESSAGES = 30;
const MAX_TEXT = 4000;
const MAX_EVENTS = 60;

function cut(s: string, n = MAX_TEXT): string {
  return s.length > n ? s.slice(0, n) + '...' : s;
}

/** "400k tokens, compacts at 65%, from the project's .claude/roleopt.json (...)": what a percent is a percent of. */
export function windowSize(c: Capacity | undefined): string | undefined {
  if (!c || !c.window) {
    return undefined;
  }
  const size = c.window >= 1000 ? `${Math.round(c.window / 1000)}k tokens` : `${c.window} tokens`;
  const at = c.compactsAt ? `, compacts at ${c.compactsAt}%` : '';
  const from =
    c.source === 'profile'
      ? ', from the installation profile'
      : c.source === 'legacy'
        ? `, from the project's .claude/roleopt.json${c.note === 'profile value not set' ? ' (the installation profile sets no value for this seat yet)' : ''}`
        : c.source
          ? `, from ${c.source}`
          : '';
  return size + at + from;
}

/**
 * The activity as the views word it. A role whose window is quiet while its sub-agents run reads "supervising",
 * with the count from its transcript: "supervising 2 workers", "supervising 1 worker, 1 reviewer".
 */
export function activityLabel(r: Pick<RoleView, 'activity' | 'transcript'>): string {
  // The data layer adds 'supervising' to RoleActivity; read as a string so this builds before and after.
  const a: string = r.activity;
  if (a !== 'supervising') {
    return a;
  }
  const subs = r.transcript?.subAgents ?? [];
  const w = subs.filter((x) => x.kind === 'worker').length;
  const v = subs.filter((x) => x.kind === 'reviewer').length;
  const o = subs.length - w - v;
  const parts: string[] = [];
  if (w) {
    parts.push(`${w} worker${w > 1 ? 's' : ''}`);
  }
  if (v) {
    parts.push(`${v} reviewer${v > 1 ? 's' : ''}`);
  }
  if (o) {
    parts.push(`${o} other sub-agent${o > 1 ? 's' : ''}`);
  }
  return parts.length ? `supervising ${parts.join(', ')}` : 'supervising';
}

/** A need as the data layer gives it, with the records folded into it where the data layer names them. */
type NeedWithAlso = NeedItem & { alsoIn?: Source[] };

export function roleCard(r: RoleView, heavyWorkAt = 55): RoleCard {
  const g = r.gauge;
  const marks = gaugeMarks(r.handOffAt, heavyWorkAt, r.oldtonew);
  const pct = g ? g.pct : null;
  return {
    seat: r.seat,
    kind: r.kind,
    label: r.label,
    activity: r.activity,
    activityLabel: activityLabel(r),
    status: cut(r.status, 400),
    statusSrc: r.statusSrc,
    pct: g ? g.pct : null,
    soonAt: r.handOffAt - 5,
    lineAt: r.handOffAt,
    heavyAt: marks.find((m) => m.kind === 'heavy')?.at,
    marks,
    past: crossed(pct, marks)?.past,
    tokens: tokensText(pct, g?.usedTokens, g?.capacity?.window),
    handedOff: g?.handedOff ?? false,
    alarm: g?.alarm ?? false,
    fault: g?.fault?.why,
    readAt: g?.readAt,
    session: r.sessionId?.slice(0, 8),
    generation: r.generation,
    model: r.transcript?.model,
    subAgents: (r.transcript?.subAgents ?? []).slice(0, 12).map((a) => ({ kind: a.kind, title: cut(a.title, 160), startedAt: a.startedAt, background: a.background })),
    recentSubAgentFiles: r.transcript?.recentSubAgentFiles ?? 0,
    compactions: r.transcript?.compactions ?? 0,
    oldtonew: r.oldtonew,
    seatSrc: r.seatSrc,
    windowSize: windowSize(g?.capacity),
  };
}

export function toView(s: Snapshot, steps: StepRecord[], settings: Settings, projects = 1): ViewData {
  const flying = s.briefs.filter(inFlight);
  const shown = flying.slice(-MAX_IN_FLIGHT).reverse();
  return {
    ok: s.ok,
    error: s.error,
    builtAt: s.builtAt,
    project: { name: s.project.name, version: s.project.version, prefix: s.project.prefix, branch: s.project.integrationBranch, folder: path.basename(s.project.root), others: Math.max(0, projects - 1) },
    trusted: s.trusted,
    settings: {
      safeReset: settings.safeReset,
      claudePanelLink: settings.claudePanelLink,
      modelSummaries: settings.modelSummaries,
      readTranscripts: settings.readTranscripts,
      delivery: settings.delivery,
      activityHours: settings.activityHours,
      grillMe: settings.grillMe,
    },
    roles: s.roles.map((r) => ({
      ...roleCard(r, settings.heavyWorkAt),
      messages: (r.transcript?.messages ?? []).slice(-MAX_MESSAGES).map((m) => ({ who: m.who, text: cut(m.text), at: m.at })),
      transcriptNote: r.transcript?.note,
      lastActivity: r.transcript?.lastActivity,
      state: r.state
        ? {
            file: r.state.file,
            lastEvent: r.state.lastEvent,
            inFlight: r.state.inFlight.slice(0, 12).map((x) => ({ text: cut(x.text, 1200), line: x.line })),
            received: r.state.received.slice(0, 12),
            openChecklist: r.state.openChecklist.slice(0, 12),
          }
        : undefined,
    })),
    needsTotal: s.needs.length,
    needs: s.needs.slice(0, 12).map((n: NeedWithAlso) => ({
      id: n.id,
      question: cut(n.question, 400),
      detail: n.detail ? cut(n.detail, 1200) : undefined,
      askRole: n.askRole,
      inferred: !!n.inferred,
      src: n.src,
      summary: n.summary,
      alsoIn: n.alsoIn?.length ? n.alsoIn.slice(0, 6) : undefined,
    })),
    glossary: (s.glossary ?? []).slice(0, 200),
    inFlight: shown.map((b) => {
      const lanes = b.lanes.map((l) => ({ name: l.name, state: cut(l.state, 200) }));
      const state = b.latest ? cut(b.latest.text, 240) : lanes.length ? `${lanes.length} lane${lanes.length > 1 ? 's' : ''}` : b.consult ? 'consult, no answer on file yet' : `briefed ${b.date ?? ''}`.trim();
      const card = (s.board ?? []).find((c) => c.brief === b.id || c.key === 'brief:' + b.id);
      return { id: b.id, title: cut(b.title, 200), state, consult: b.consult, lanes, src: b.src, latestLine: b.latest?.line, laneFile: b.lanes[0]?.src?.file, boardKey: card?.key };
    }),
    inFlightMore: Math.max(0, flying.length - shown.length),
    // The sidebar's Backlog is the Board's Backlog column, in the record's rank order, so both count the same items:
    // an item whose brief is in flight is in progress, not backlog.
    ...sidebarBacklog(s, settings.backlogTop),
    backlogAccepted: s.backlogAccepted ?? 0,
    backlogOpenRows: s.backlogTotal,
    board: (s.board ?? []).slice(0, 400).map((c) => ({ ...c, title: cut(c.title, 200), budget: c.budget ? cut(c.budget, 200) : undefined, measured: c.measured ? cut(c.measured, 160) : undefined })),
    activity: s.activity.slice(-MAX_EVENTS),
    activityNote: s.activityNote,
    timeline: s.timeline,
    guard: s.guard,
    ceoPage: s.ceoPage,
    ceoNext: (s.ceoNext ?? []).slice(0, 12).map((x) => ({ text: cut(x.text, 400), src: x.src })),
    ceoNextTotal: (s.ceoNext ?? []).length,
    steps: steps.slice(0, 10),
    warnings: s.warnings.slice(0, 10),
  };
}

function sidebarBacklog(s: Snapshot, top: number | undefined): Pick<ViewData, 'backlog' | 'backlogTotal'> {
  if (!s.board?.length) {
    return {
      backlog: s.backlog.map((b) => ({ num: b.num, level: b.level, title: cut(b.title, 200), size: b.size, src: b.src })),
      backlogTotal: s.backlogTotal,
    };
  }
  const open = s.board.filter((c) => c.column === 'backlog');
  return {
    backlog: open.slice(0, Math.max(0, Math.min(top ?? 4, 20))).map((c) => ({ num: c.id, level: c.level ?? '', title: cut(c.title, 200), size: c.size ?? '', src: c.src, key: c.key })),
    backlogTotal: open.length,
  };
}
