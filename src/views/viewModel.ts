// What the webviews get: the snapshot cut to what they draw, bounded in size, with no absolute paths. The webviews
// draw from this and nothing else, and every item keeps the record it came from so a click can open it.

import * as path from 'path';
import { inFlight } from '../data/board';
import { busy } from '../data/phase';
import { finishedLanes } from '../data/queue';
import { teamRows } from '../data/subprojects';
import { AgentPhase, BoardCard, Capacity, GaugeReading, GlossaryTerm, NeedItem, NeedSummary, NextStep, RoleView, Snapshot, Source, StateFileSummary, SubProject } from '../data/types';
import { StoredAnswer } from '../actions/answerDesk';
import { stepStates } from '../actions/stepRules';
import { buildDesk, Desk } from './desk';
import type { Looked } from '../data/since';
import type { Confirmation, PushConfirmation, StepEvidence, StepRecord, StepStates } from '../actions/stepRules';
import type { Settings } from '../settings';
import {
  barScale,
  crossed,
  crossedTokens,
  currentTokens,
  CYCLE_WORDS,
  gaugeMarks,
  GaugeMark,
  LINE_NAMES,
  namedMarks,
  pastSaid,
  shortTokens,
  groupedTokens,
  tokensText,
} from './gaugeLines';

export interface RoleCard {
  seat: string;
  kind: string;
  label: string;
  activity: string;
  /** The activity in words: "supervising 1 worker, 1 reviewer" where the role has live sub-agents, else the activity. */
  activityLabel: string;
  status: string;
  statusSrc?: Source;
  noWindow?: string;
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
  subAgents: SubAgentCard[];
  /** All its live sub-agents, of which `subAgents` holds the first MAX_SUBS, quiet first; and those at work. */
  subAgentsTotal: number;
  subAgentsAtWork: number;
  /** Its sub-agents that ended today, newest first. */
  endedToday: EndedCard[];
  recentSubAgentFiles: number;
  compactions: number;
  oldtonew: string;
  seatSrc?: Source;
  /** The window size the gauge measures against, and where that number came from, in words. */
  windowSize?: string;
  /** v2.7: the bar as a meter in tokens, for assistive technology: the window and the reading. */
  meterMax?: number;
  meterNow?: number;
  /** v2.7: what the gauge's record leaves open, e.g. a boot whose end is not on record. */
  gaugeNote?: string;
  /** Which gauge the seat runs: 'v2.7' (named lines in tokens) or 'earlier' (lines in percent); absent with no gauge. */
  form?: 'v2.7' | 'earlier';
  /** The gauge's form in words, for the role's page. */
  formText?: string;
  /**
   * The reading as printed. Earlier form: absent, and the views print the percent. v2.7: tokens ("412k tokens"),
   * since that gauge keeps no percent; `pct` is then only the fill of the bar.
   */
  readingText?: string;
  /** v2.7, with no current reading: the cycle's word in its place ("compacting", "booting"). */
  noReadingText?: string;
  /** The first line of the gauge's hover. Absent for the earlier form, which words it from the percent. */
  gaugeHead?: string;
  /** The hand-over line in words, for the role's page: "60% (notice at 55%)", or the named line in tokens. */
  lineText: string;
  /** v2.7: the cycle's state and its word. */
  cycle?: string;
  cycleWord?: string;
  /** v2.7: the cycle's last moves from the gauge's event log, oldest first, each with its time. */
  moves?: { at: number; to: string; word: string; event: string }[];
  movesNote?: string;
  movesSrc?: Source;
  /** Set on a sub-project's Team Lead, who has no seat file and no gauge. */
  sub?: SubLead;
}

/** What a sub-project's Team Lead's card says besides what every card says. */
export interface SubLead {
  repository?: string;
  command?: string;
  /** The row in the board's "Sub-projects" table. */
  rowSrc: Source;
  folder: SubProject['folder'];
  windowFound: boolean;
  /** How the window was matched ("Inferred: ..."), or why there is none. */
  why: string;
  /** Another window of the folder may be the Team Lead's. */
  doubt?: string;
  context?: { tokens: number; at?: number };
}

export interface RoleDetail extends RoleCard {
  /** The compact-roleopt steps, worked out from the records at this refresh. */
  compact: StepStates;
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

/** A sub-project's Team Lead as the views draw it: a role's card with no gauge, no steps and no messages. */
export type LeadDetail = Omit<RoleDetail, 'compact'> & { sub: SubLead; compact?: undefined };

export interface ViewData {
  ok: boolean;
  error?: string;
  builtAt: number;
  project: { name: string; version?: string; prefix: string; branch: string; folder: string; others: number };
  trusted: boolean;
  settings: { claudePanelLink: boolean; modelSummaries: boolean; readTranscripts: boolean; delivery: string; activityHours: number; grillMe: boolean };
  roles: RoleDetail[];
  /** The sub-projects' Team Leads, apart from the roles; absent without any. */
  teamLeads?: LeadDetail[];
  /** Rows of the table that are no Team Lead of their own, each with why. */
  teamNotes?: { name: string; why: string; src: Source }[];
  /** The CEO's one list of asks; absent without one, and then the lists are as before. */
  desk?: Desk;
  /** Every need on record, the asks apart; `needs` holds the first twelve of each group, the board's list first. */
  needsTotal: number;
  /** Those on the board's "Decisions waiting" list; the views add the desk's asks that still need him. */
  waitingTotal: number;
  /** Whether the board keeps a "Decisions waiting" list. */
  keepsList: boolean;
  /** alsoIn: the other records that ask the same question, folded into this card. */
  needs: { id: string; question: string; detail?: string; askRole: string; inferred: boolean; listed: boolean; src: Source; summary?: NeedSummary; alsoIn?: Source[] }[];
  glossary: GlossaryTerm[];
  /** boardKey: the card that shows this brief on the Board, which the sidebar opens. */
  inFlight: { id: string; title: string; state: string; consult: boolean; lanes: { name: string; state: string }[]; /** Its lanes the records say are finished, of `lanes`. */ finished: number; src: Source; latestLine?: number; laneFile?: string; boardKey?: string }[];
  inFlightMore: number;
  /** key: the item's card on the Board, which the sidebar opens; absent when the Board has no cards. */
  backlog: { num: string; level: string; title: string; size: string; src: Source; key?: string }[];
  backlogTotal: number;
  /** Open rows in board/BACKLOG.md as written, before any is tied to a brief: the Board explains an empty Backlog with it. */
  backlogOpenRows: number;
  backlogAccepted: number;
  /** The Board's cards, every column; the editor tab draws them all, the sidebar a few. */
  board: BoardCard[];
  /** Present where the project keeps request files: a Board card's number then opens its request's page. */
  requestPages?: boolean;
  activity: Snapshot['activity'];
  activityNote?: string;
  timeline: Snapshot['timeline'];
  guard?: Snapshot['guard'];
  ceoPage?: { url?: string; file?: string; src: Source };
  ceoNext: NextStep[];
  /** Every "Next for the CEO" line on record; `ceoNext` holds the first forty. */
  ceoNextTotal: number;
  /** The CEO's page's Blocked and Risks lists. */
  ceoBlocked: { text: string; src: Source }[];
  ceoRisks: { text: string; src: Source }[];
  steps: StepRecord[];
  warnings: string[];
}

/**
 * A live sub-agent as the views draw it. No path and no prompt: its transcript is opened by asking the host with the
 * role's seat and this id. `lane` and `brief` are inferred (`laneFrom`, `briefFrom` say from what).
 */
export interface SubAgentCard {
  id: string;
  kind: string;
  /** 'title': the kind is inferred from the title. */
  kindFrom?: 'title';
  title: string;
  agentType?: string;
  startedAt?: number;
  background: boolean;
  model?: string;
  modelFrom?: 'transcript' | 'meta';
  lane?: string;
  /** 'title': the word after "Lane" in its title; 'board': a lane name on the Board found in its title. */
  laneFrom?: 'title' | 'board';
  brief?: string;
  /** 'prompt': an id in its prompt's first lines; 'board': the brief whose card holds its lane. */
  briefFrom?: 'prompt' | 'board';
  lastWrite?: number;
  /** What it is doing, inferred from its recent tool calls; 'quiet' is the fact of no write for ten minutes. */
  phase?: AgentPhase;
  step?: { tool?: string; text: string; at?: number };
  context?: { tokens: number; at?: number; cap?: number; capSrc?: Source };
  /** Its lane's card on the Board, to open it there. */
  boardKey?: string;
  /** Whether its own transcript is on this machine, so the view can offer to open it. */
  transcript: boolean;
}

export interface EndedCard {
  id: string;
  kind: string;
  kindFrom?: 'title';
  title: string;
  lane?: string;
  laneFrom?: 'title' | 'board';
  how: string;
  at?: number;
  transcript: boolean;
  boardKey?: string;
}

const MAX_IN_FLIGHT = 6;
const MAX_MESSAGES = 30;
const MAX_TEXT = 4000;
const MAX_EVENTS = 60;

function cut(s: string, n = MAX_TEXT): string {
  return s.length > n ? s.slice(0, n) + '...' : s;
}

/** "400k tokens, compacts at 65%, from the project's .claude/roleopt.json (...)": what a percent is a percent of. */
export function windowSize(c: Capacity | undefined, form: 'v2.7' | 'earlier' = 'earlier'): string | undefined {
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
        : c.source === 'project' && form === 'v2.7'
          ? ", from the project's .claude/roleopt.json (its autocompact setting)"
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
  const subs = busy(r.transcript?.subAgents ?? []);
  if (a === 'draining') {
    // v2.7, gate 4: past the short-step line the Team Lead starts no sub-agent and lets its running ones finish.
    return subs.length ? `draining ${subs.length} sub-agent${subs.length > 1 ? 's' : ''}` : 'draining';
  }
  if (a !== 'supervising') {
    return a;
  }
  const w = subs.filter((x) => x.kind === 'worker').length;
  const v = subs.filter((x) => x.kind === 'reviewer').length;
  const hp = subs.filter((x) => x.kind === 'helper').length;
  const o = subs.length - w - v - hp;
  const parts: string[] = [];
  if (w) {
    parts.push(`${w} worker${w > 1 ? 's' : ''}`);
  }
  if (v) {
    const read = subs.filter((x) => x.kindFrom).length;
    parts.push(`${v} reviewer${v > 1 ? 's' : ''}${!read ? '' : read === v ? ' (inferred)' : ` (${read} inferred)`}`);
  }
  if (hp) {
    parts.push(`${hp} helper${hp > 1 ? 's' : ''}`);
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
  if (g?.form === 'v2.7') {
    return namedCard(r, g);
  }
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
    noWindow: r.noWindow,
    pct: g ? g.pct : null,
    soonAt: r.handOffAt - 5,
    lineAt: r.handOffAt,
    heavyAt: marks.find((m) => m.kind === 'heavy')?.at,
    marks,
    past: pastSaid(crossed(pct, marks), g),
    tokens: tokensText(pct, g?.usedTokens, g?.capacity?.window),
    handedOff: g?.handedOff ?? false,
    alarm: g?.alarm ?? false,
    fault: g?.fault?.why,
    readAt: g?.readAt,
    session: r.sessionId?.slice(0, 8),
    generation: r.generation,
    model: r.transcript?.model,
    ...subAgentCards(r),
    recentSubAgentFiles: r.transcript?.recentSubAgentFiles ?? 0,
    compactions: r.transcript?.compactions ?? 0,
    oldtonew: r.oldtonew,
    seatSrc: r.seatSrc,
    windowSize: windowSize(g?.capacity),
    form: g ? 'earlier' : undefined,
    formText: g ? EARLIER_FORM : undefined,
    lineText: `${r.handOffAt}% (notice at ${r.handOffAt - 5}%)`,
  };
}

const EARLIER_FORM = 'earlier gauge (0.2-era): its lines are percents of the window, from the project\'s hand_off_at';
const V27_FORM = 'v2.7 gauge: its own lines, named, in tokens, and a cycle state with an event log';

/**
 * A v2.7 seat's card: the gauge's own lines by name and in tokens, the reading in tokens, the cycle and its last moves.
 * No percent is printed anywhere on it; `pct`, `soonAt` and `lineAt` are places on the bar, for its fill and colour.
 * atrio.heavyWorkAt does not apply: the short-step line is the gauge's own now.
 */
function namedCard(r: RoleView, g: GaugeReading): RoleCard {
  const scale = barScale(g);
  const marks = namedMarks(g.lines, scale, r.oldtonew);
  const used = currentTokens(g);
  const place = (n: number | undefined) => (n === undefined || !scale ? undefined : Math.round(Math.min(100, (n / scale) * 100) * 10) / 10);
  const pct = place(used) ?? null;
  const ln = g.lines ?? {};
  const named = (n: number | undefined, name: string) => (n === undefined ? undefined : `${name} at ${groupedTokens(n)} tokens`);
  const window = g.capacity?.window;
  return {
    seat: r.seat,
    kind: r.kind,
    label: r.label,
    activity: r.activity,
    activityLabel: activityLabel(r),
    status: cut(r.status, 400),
    statusSrc: r.statusSrc,
    pct,
    soonAt: place(ln.warning) ?? 101,
    lineAt: place(ln.handOver) ?? 101,
    marks,
    past: pastSaid(crossedTokens(used, marks), g),
    tokens: used === undefined ? undefined : window ? `${shortTokens(used)} of ${shortTokens(window)} tokens in use` : `${shortTokens(used)} tokens in use; the reading gives no window size`,
    handedOff: g.handedOff,
    alarm: g.alarm,
    fault: g.fault?.why,
    readAt: g.readAt,
    session: r.sessionId?.slice(0, 8),
    generation: r.generation,
    model: r.transcript?.model,
    ...subAgentCards(r),
    recentSubAgentFiles: r.transcript?.recentSubAgentFiles ?? 0,
    compactions: r.transcript?.compactions ?? 0,
    oldtonew: r.oldtonew,
    seatSrc: r.seatSrc,
    windowSize: windowSize(g.capacity, 'v2.7'),
    meterMax: window,
    meterNow: used,
    gaugeNote: r.gaugeNote,
    form: 'v2.7',
    formText: V27_FORM,
    readingText: used === undefined ? undefined : `${shortTokens(used)} tokens`,
    noReadingText: used !== undefined ? undefined : g.cycle && g.cycle !== 'working' ? CYCLE_WORDS[g.cycle] : 'no reading',
    gaugeHead: used !== undefined
      ? `${groupedTokens(used)} tokens in use${window ? ` of a ${groupedTokens(window)}-token window` : ''}, by the v2.7 gauge`
      : g.staleReading
        ? `No reading since the compaction (${g.cycle ? CYCLE_WORDS[g.cycle] : 'compacting'})`
        : 'No reading yet',
    lineText: [named(ln.handOver, LINE_NAMES.hand_over), named(ln.warning, LINE_NAMES.warning), named(ln.compaction, LINE_NAMES.compaction), named(ln.setting, LINE_NAMES.setting)]
      .filter((x): x is string => !!x)
      .map((x, i) => (i === 0 ? x[0].toUpperCase() + x.slice(1) : x))
      .join('; ') + (ln.belowFloor ? '. Below the floor: the gauge keeps the lines as far as the setting allows' : '') || 'No lines yet: the gauge places them at its first reading',
    cycle: g.cycle,
    cycleWord: g.cycle ? CYCLE_WORDS[g.cycle] : undefined,
    moves: (g.moves ?? []).map((m) => ({ at: m.at, to: m.to, word: CYCLE_WORDS[m.to] ?? m.to, event: m.event })),
    movesNote: g.movesNote,
    movesSrc: g.eventsSrc,
  };
}

/** What the step rules are told besides the role itself: in one place, for the views and for the steps. */
export function evidenceFor(role: RoleView, s: Pick<Snapshot, 'trusted'>, settings: Pick<Settings, 'readTranscripts'>, sent: StepRecord[], confirmed?: Confirmation, pushed?: PushConfirmation): StepEvidence {
  const transcript = role.transcript?.found ? 'read' : !settings.readTranscripts ? 'off' : !s.trusted ? 'untrusted' : 'missing';
  return { transcript, sent, confirmed, pushed };
}

/** A role's reading against its lines, in a sentence, for step 1's box. */
export function readingWords(r: RoleView): string {
  const c = roleCard(r);
  if (!r.gauge) {
    return 'Context: the gauge has no state for this window.';
  }
  const now = c.form === 'v2.7' ? (c.tokens ?? c.noReadingText ?? 'no reading') : c.pct === null ? 'no reading' : `${c.pct}% of the window in use`;
  return `Context: ${now}. ${c.form === 'v2.7' ? c.lineText : `Hand-over line ${c.lineText}`}.${c.past ? ` ${c.past}.` : ''}`;
}

export function toView(s: Snapshot, steps: StepRecord[], settings: Settings, projects = 1, confirmed: Record<string, Confirmation> = {}, pushed: Record<string, PushConfirmation> = {}, answers: Record<string, StoredAnswer> = {}, looked?: Looked): ViewData {
  const desk = buildDesk(s, answers, looked);
  const flying = s.briefs.filter(inFlight);
  const shown = flying.slice(-MAX_IN_FLIGHT).reverse();
  return {
    ok: s.ok,
    error: s.error,
    builtAt: s.builtAt,
    project: { name: s.project.name, version: s.project.version, prefix: s.project.prefix, branch: s.project.integrationBranch, folder: path.basename(s.project.root), others: Math.max(0, projects - 1) },
    trusted: s.trusted,
    settings: {
      claudePanelLink: settings.claudePanelLink,
      modelSummaries: settings.modelSummaries,
      readTranscripts: settings.readTranscripts,
      delivery: settings.delivery,
      activityHours: settings.activityHours,
      grillMe: settings.grillMe,
    },
    ...teamView(s),
    roles: s.roles.map((r) => ({
      ...withLanes(roleCard(r, settings.heavyWorkAt), s.board ?? []),
      compact: stepStates(r, evidenceFor(r, s, settings, steps, confirmed[r.seat], pushed[r.seat]), Date.now()),
      messages: (r.transcript?.messages ?? []).slice(-MAX_MESSAGES).map((m) => ({ who: m.who, text: cut(m.text), at: m.at })),
      transcriptNote: r.transcript?.note,
      lastActivity: r.transcript?.lastActivity,
      state: stateView(r.state),
    })),
    ...(desk ? { desk } : {}),
    ...(s.requests ? { requestPages: true } : {}),
    needsTotal: s.needs.length,
    waitingTotal: s.needs.filter((n) => n.listed).length,
    // The asks' own files are a list of decisions waiting, whatever the board keeps.
    keepsList: !!s.keepsList || s.asks?.from === 'files',
    needs: [true, false].flatMap((listed) => s.needs.filter((n) => !!n.listed === listed).slice(0, 12)).map((n: NeedWithAlso) => ({
      id: n.id,
      question: cut(n.question, 4000),
      detail: n.detail ? cut(n.detail, 1200) : undefined,
      askRole: n.askRole,
      inferred: !!n.inferred,
      listed: !!n.listed,
      src: n.src,
      summary: n.summary,
      alsoIn: n.alsoIn?.length ? n.alsoIn.slice(0, 6) : undefined,
    })),
    glossary: (s.glossary ?? []).slice(0, 200),
    inFlight: shown.map((b) => {
      const lanes = b.lanes.map((l) => ({ name: l.name, state: cut(l.state, 200) }));
      const state = b.latest ? cut(b.latest.text, 240) : lanes.length ? `${lanes.length} lane${lanes.length > 1 ? 's' : ''}` : b.consult ? 'consult, no answer on file yet' : `briefed ${b.date ?? ''}`.trim();
      const card = (s.board ?? []).find((c) => c.brief === b.id || c.key === 'brief:' + b.id);
      return { id: b.id, title: cut(b.title, 200), state, consult: b.consult, lanes, finished: finishedLanes(b), src: b.src, latestLine: b.latest?.line, laneFile: b.lanes[0]?.src?.file, boardKey: card?.key };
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
    ceoNext: (s.ceoNext ?? []).slice(0, 40).map((x) => ({ ...x, text: cut(x.text, 1200), step: cut(x.step, 1200), about: x.about ? cut(x.about, 1200) : undefined, alsoIn: x.alsoIn?.slice(0, 6) })),
    ceoNextTotal: (s.ceoNext ?? []).length,
    ceoBlocked: (s.ceoBlocked ?? []).slice(0, 30),
    ceoRisks: (s.ceoRisks ?? []).slice(0, 30),
    steps: steps.slice(0, 10),
    warnings: s.warnings.slice(0, 10),
  };
}

function stateView(state: StateFileSummary | undefined): RoleDetail['state'] {
  return state
    ? {
        file: state.file,
        lastEvent: state.lastEvent,
        inFlight: state.inFlight.slice(0, 12).map((x) => ({ text: cut(x.text, 1200), line: x.line })),
        received: state.received.slice(0, 12),
        openChecklist: state.openChecklist.slice(0, 12),
      }
    : undefined;
}

function teamView(s: Snapshot): Pick<ViewData, 'teamLeads' | 'teamNotes'> {
  const leads = teamRows(s.subprojects);
  const other = (s.subprojects ?? []).filter((p) => !leads.includes(p));
  return {
    ...(leads.length ? { teamLeads: leads.map(leadCard) } : {}),
    ...(other.length ? { teamNotes: other.map((p) => ({ name: cut(p.name, 120), why: p.status, src: p.src })) } : {}),
  };
}

/**
 * A sub-project's Team Lead. No lane is tied to this project's Board: its lanes are its own repository's. Nothing is
 * offered to send, and no percent: it has no gauge.
 */
export function leadCard(p: SubProject): LeadDetail {
  const activity = p.activity ?? 'no reading';
  const found = p.window.found;
  const label = !found
    ? p.folder === 'found'
      ? 'no window found'
      : p.folder
    : activity === 'idle' && p.activityNote
      ? p.activityNote
      : activityLabel({ activity, transcript: p.transcript });
  return {
    seat: p.id,
    kind: 'tl',
    label: `Team Lead \u00b7 ${cut(p.name, 120)}`,
    activity,
    activityLabel: label,
    status: cut(p.status, 400),
    statusSrc: p.statusSrc,
    pct: null,
    soonAt: 101,
    lineAt: 101,
    marks: [],
    handedOff: false,
    alarm: false,
    session: p.window.sessionId?.slice(0, 8),
    model: p.transcript?.model,
    ...subAgentCards(p),
    recentSubAgentFiles: p.transcript?.recentSubAgentFiles ?? 0,
    compactions: p.transcript?.compactions ?? 0,
    oldtonew: '',
    readingText: p.context ? `${shortTokens(p.context.tokens)} tokens` : undefined,
    lineText: '',
    messages: [],
    transcriptNote: p.transcript?.note,
    lastActivity: p.transcript?.lastActivity,
    state: stateView(p.state),
    sub: {
      repository: p.repository,
      command: p.command,
      rowSrc: p.src,
      folder: p.folder,
      windowFound: found,
      why: p.window.why,
      doubt: p.doubt,
      context: p.context,
    },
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

/** A bound on what a view is sent, far past what one window runs: the role's page lists all up to it. */
const MAX_SUBS = 50;

/** A role's live and ended sub-agents for the views: no path, no prompt; the transcript is asked for by id. */
export function subAgentCards(r: Pick<RoleView, 'transcript'>): Pick<RoleCard, 'subAgents' | 'endedToday' | 'subAgentsTotal' | 'subAgentsAtWork'> {
  // The quiet ones need a look, so no cut leaves one of them out for one at work.
  const all = [...(r.transcript?.subAgents ?? [])].sort((a, b) => Number(b.phase === 'quiet') - Number(a.phase === 'quiet'));
  return {
    subAgentsTotal: all.length,
    subAgentsAtWork: busy(all).length,
    subAgents: all.slice(0, MAX_SUBS).map((a) => ({
      id: a.id,
      kind: a.kind,
      kindFrom: a.kindFrom,
      title: cut(a.title, 160),
      agentType: a.agentType,
      startedAt: a.startedAt,
      background: a.background,
      model: a.model,
      modelFrom: a.modelFrom,
      lane: a.lane,
      laneFrom: a.lane ? 'title' : undefined,
      brief: a.brief,
      briefFrom: a.brief ? 'prompt' : undefined,
      lastWrite: a.lastWrite,
      phase: a.phase,
      step: a.step ? { tool: a.step.tool, text: cut(a.step.text, 160), at: a.step.at } : undefined,
      context: a.context ? { tokens: a.context.tokens, at: a.context.at, cap: a.context.cap, capSrc: a.context.capSrc } : undefined,
      transcript: !!a.transcriptName,
    })),
    endedToday: (r.transcript?.endedToday ?? []).slice(0, 20).map((a) => ({
      id: a.id,
      kind: a.kind,
      kindFrom: a.kindFrom,
      title: cut(a.title, 160),
      lane: a.lane,
      laneFrom: a.lane ? 'title' : undefined,
      how: a.how,
      at: a.at,
      transcript: !!a.transcriptName,
    })),
  };
}

/** Whole-word, case as written: a lane name in a title. */
function namesLane(title: string, lane: string): boolean {
  return new RegExp(`(^|[^A-Za-z0-9_-])${lane.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-])`).test(title);
}

/**
 * Ties each sub-agent to its lane on the Board. A title that says "Lane X" names its lane; one that does not ("GaugeFU
 * fix round 1") is matched against the lane names of the briefs in progress, a whole word as written. A lane name that
 * is only a number is not matched that way: "Item 128 delta review" names an item, not surely a lane. The card that
 * holds the lane gives the Board link, and the brief where the prompt named none. All of it is inferred, and marked so.
 */
export function withLanes<T extends Pick<RoleCard, 'subAgents' | 'endedToday'>>(card: T, board: BoardCard[]): T {
  const cards = board.filter((c) => c.lanes && c.lanes.length);
  const progress = cards.filter((c) => c.column === 'progress');
  const find = (lane: string, brief?: string) => {
    const has = (c: BoardCard) => (c.lanes ?? []).some((l) => l.name.toLowerCase() === lane.toLowerCase());
    return (
      (brief ? cards.find((c) => c.brief === brief && has(c)) : undefined) ??
      progress.find(has) ??
      cards.find(has)
    );
  };
  const guess = (title: string, brief?: string): string | undefined => {
    const pool = (brief ? progress.filter((c) => c.brief === brief) : []).concat(progress);
    for (const c of pool) {
      for (const l of c.lanes ?? []) {
        if (l.name.length >= 2 && !/^\d+$/.test(l.name) && namesLane(title, l.name)) {
          return l.name;
        }
      }
    }
    return undefined;
  };
  const tie = <S extends { title: string; lane?: string; laneFrom?: 'title' | 'board'; boardKey?: string; brief?: string; briefFrom?: 'prompt' | 'board' }>(a: S): S => {
    const out = { ...a };
    if (!out.lane) {
      const g = guess(out.title, out.brief);
      if (g) {
        out.lane = g;
        out.laneFrom = 'board';
      }
    }
    if (out.lane) {
      const c = find(out.lane, out.brief);
      if (c) {
        out.boardKey = c.key;
        out.lane = (c.lanes ?? []).find((l) => l.name.toLowerCase() === out.lane?.toLowerCase())?.name ?? out.lane;
        if (!out.brief && c.brief && 'briefFrom' in out) {
          out.brief = c.brief;
          out.briefFrom = 'board';
        }
      }
    }
    return out;
  };
  return {
    ...card,
    subAgents: card.subAgents.map((a) => tie({ ...a, briefFrom: a.briefFrom })),
    endedToday: card.endedToday.map((a) => tie(a)),
  };
}
