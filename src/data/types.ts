// The one shape every view draws from. Built by snapshot.ts from the project's records; plain JSON, so it crosses
// into a webview by postMessage unchanged. Every item that comes from a file carries `src`, so the UI can name it.

import type { Ask } from './asks';
import type { RequestRecord } from './requests';

export interface Source {
  /** Path relative to the project root, with forward slashes; or a label such as "gauge state" for machine files. */
  file: string;
  /** 1-based line, when the item is one line of a file. */
  line?: number;
}

export type RoleKind = 'cto' | 'architect' | 'tl';

export interface Capacity {
  window?: number;
  compactsAt?: number;
  source?: string;
  /** The gauge's own word on where the numbers came from, e.g. "profile value not set". */
  note?: string;
}

/** The cycle's states the v2.7 gauge keeps (roleopt_gauge.py CYCLE). */
export type GaugeCycle = 'working' | 'warned' | 'at the line' | 'handed off' | 'compacting' | 'booting';

/**
 * The v2.7 gauge's lines, in tokens (roleopt_gauge.py, the state's `lines`). The identifiers are the gauge's; the
 * names the views print are the CEO's (gaugeLines.ts LINE_NAMES): `warning` is the short-step line.
 */
export interface GaugeLines {
  warning?: number;
  handOver?: number;
  compaction?: number;
  setting?: number;
  gap?: number;
  belowFloor?: boolean;
}

/** One move of the cycle, from the gauge's event log: the state it went to, when, and the event that moved it. */
export interface GaugeMove {
  at: number;
  event: string;
  from?: GaugeCycle;
  to: GaugeCycle;
  /** The reading at that moment, in tokens. */
  reading?: number;
}

export interface GaugeReading {
  /**
   * Which gauge wrote the state: 'v2.7' keeps named lines in tokens and a cycle state; 'earlier' (the 0.2-era gauge)
   * keeps a percent, and its lines are the project's hand_off_at.
   */
  form: 'v2.7' | 'earlier';
  /**
   * Percent of the model's window in use at the last reading; null after a compaction until the next reading. Always
   * null for a v2.7 seat: that gauge keeps no percent, and the views place its reading by tokens.
   */
  pct: number | null;
  /** When the gauge last read the transcript (epoch ms). */
  readAt?: number;
  usedTokens?: number;
  capacity?: Capacity;
  handedOff: boolean;
  handedOffAt?: number;
  fired: string[];
  alarm: boolean;
  /** Epoch ms of the last time each hook mode ran for this session. */
  seen: Record<string, number>;
  fault?: { at?: number; why: string };
  /** Path label of the state file, never an absolute path in the UI. */
  src: Source;
  /** v2.7: the gauge's lines, in tokens. */
  lines?: GaugeLines;
  /** v2.7: the cycle's state. */
  cycle?: GaugeCycle;
  /**
   * v2.7: the reading is from before a compaction that has come since (the gauge keeps the last one until a hook reads
   * the transcript again), so it is not shown as the window's context now.
   */
  staleReading?: boolean;
  /** v2.7: the last moves of the cycle, oldest first, from the session's event log. */
  moves?: GaugeMove[];
  /** v2.7: why the moves are missing or fewer than the log holds (no log yet, lines that could not be read). */
  movesNote?: string;
  /**
   * v2.7: when this boot began, as the gauge's boot_log takes it: the newest `boot` or `session-start` line into
   * booting, a resume during a boot (booting to booting) included. Not a move, so not in `moves`.
   */
  bootStartedAt?: number;
  /** v2.7: the event log's label, never an absolute path. */
  eventsSrc?: Source;
}

export interface TranscriptMessage {
  who: 'user' | 'assistant';
  text: string;
  at?: number;
}

export type SubAgentKind = 'worker' | 'reviewer' | 'helper' | 'other';

/** The last thing a sub-agent did, from its own transcript: a tool call in safe words, or its last sentence. */
export interface SubAgentStep {
  /** The tool's name, for a tool call; absent for a sentence. */
  tool?: string;
  /** One line, clipped: never a raw command, a prompt or a full path. */
  text: string;
  at?: number;
}

/** The context a sub-agent holds, from its own transcript's last usage, and the cap its definition declares. */
export interface SubAgentContext {
  tokens: number;
  at?: number;
  /** The definition's `autoCompactWindow` (ATRIO's backstop); absent when no definition or no key declares one. */
  cap?: number;
  /** The definition file, project-relative, with the key's line; or the file alone when it declares no cap. */
  capSrc?: Source;
}

/**
 * What a live sub-agent is doing, read from its recent tool calls, so inferred; 'quiet' is a fact: no write to its
 * transcript for ten minutes or more.
 */
export type AgentPhase = 'reading' | 'building' | 'testing' | 'committing' | 'reporting' | 'quiet';

export interface SubAgent {
  id: string;
  kind: SubAgentKind;
  /** 'title': the agent type says nothing and the kind is read from the title, so the views say it is inferred. */
  kindFrom?: 'title';
  /** The short description the Team Lead gave the call: the "what it is doing now" line. */
  title: string;
  agentType?: string;
  startedAt?: number;
  background: boolean;
  src: Source;
  /** The sub-agent's own id, from its file name (agent-<id>.jsonl). */
  agentId?: string;
  /**
   * The file name of its own transcript (agent-<id>.jsonl), with no folder, when one is on this machine. The snapshot
   * holds no machine path: on a click the host finds the folder again from the role's session (subAgentTranscript).
   */
  transcriptName?: string;
  /** The model its own transcript names, else the one its call asked for (the meta's `model`). */
  model?: string;
  modelFrom?: 'transcript' | 'meta';
  /** The lane, inferred from its title ("Lane Gates phase 1 worker"). */
  lane?: string;
  /** The brief id, inferred from the first lines of the prompt it was given; the prompt itself is never kept. */
  brief?: string;
  /** When its own transcript was last written. */
  lastWrite?: number;
  step?: SubAgentStep;
  phase?: AgentPhase;
  context?: SubAgentContext;
}

/** How a sub-agent ended: the end notification's status, or "finished" where only its meta says so. */
export type SubAgentEnd = 'completed' | 'failed' | 'killed' | 'stopped' | 'finished';

export interface EndedSubAgent {
  id: string;
  agentId?: string;
  kind: SubAgentKind;
  kindFrom?: 'title';
  title: string;
  agentType?: string;
  lane?: string;
  how: SubAgentEnd;
  /** When it ended: the notification's time, else its transcript's last write. */
  at?: number;
  /** As on SubAgent: the file name only. */
  transcriptName?: string;
  src: Source;
}

export interface TranscriptView {
  found: boolean;
  /** Why it was not read, when it was not. */
  note?: string;
  lastActivity?: number;
  messages: TranscriptMessage[];
  subAgents: SubAgent[];
  /** Sub-agents of this window that ended today (since local midnight), newest first, at most 20. */
  endedToday?: EndedSubAgent[];
  /** Count of sub-agent transcript files written to recently, a cross-check on subAgents. */
  recentSubAgentFiles: number;
  compactions: number;
  model?: string;
  /** The newest Prepare notice typed into this window, and when the turn after it ended. */
  notice?: { at: number; answeredAt?: number };
  /** How far back the notice was looked for: 0 for the whole transcript, else the time of the first line read. */
  readSince?: number;
}

export type RoleActivity =
  | 'no seat'
  | 'no reading'
  | 'working'
  /** The window is quiet, but its transcript shows sub-agents not yet finished (`transcript.subAgents`). */
  | 'supervising'
  | 'idle'
  | 'handed over'
  | 'booting'
  /** v2.7: the gauge's cycle state 'compacting'. */
  | 'compacting'
  /** v2.7: the gauge's cycle state 'warned': past the short-step line, start no long step. */
  | 'past the short-step line'
  /** v2.7: the gauge's cycle state 'at the line': past the hand-over line, hand over at the next safe step. */
  | 'at the hand-over line'
  /** v2.7: a Team Lead past the short-step line with live sub-agents: gate 4 bars new ones, and it drains them. */
  | 'draining'
  | 'gauge fault';

export interface StateFileSummary {
  file: string;
  lastEvent?: { text: string; line: number };
  inFlight: { text: string; line: number }[];
  received: { text: string; line: number }[];
  /** The section holds words and no list item, so an empty list above says nothing about it. */
  inFlightUnread?: boolean;
  receivedUnread?: boolean;
  /** The section holds list items and also words that belong to none, so the list above is not all of it. */
  inFlightOutside?: boolean;
  receivedOutside?: boolean;
  openChecklist: { text: string; line: number }[];
}

/** What git says about a role's state file, read only; the upstream as last known here (the panel never fetches). */
export interface StateCommit {
  /** The path as the project names it. */
  file: string;
  status: 'ok' | 'uncommitted' | 'unpushed' | 'missing' | 'ignored' | 'no-remote' | 'no-upstream' | 'detached' | 'no-git' | 'untrusted' | 'bad-path';
  /** The file's newest commit, where the push cannot be checked: the CEO's "it is pushed" holds for this one only. */
  commit?: string;
}

export interface RoleView {
  /** The seat name: cto, architect, tl, or tl-<name>. */
  seat: string;
  kind: RoleKind;
  /** The role skill, e.g. atrio-cto. */
  skill: string;
  label: string;
  sessionId?: string;
  generation?: number;
  claimedAt?: string;
  handOffAt: number;
  oldtonew: string;
  gauge?: GaugeReading;
  activity: RoleActivity;
  /** One line: what the role is doing, from its own records. */
  status: string;
  /**
   * v2.7: what the gauge's record leaves open about the window, said on the role's tab and hover; e.g. a boot whose
   * end the gauge never recorded ("booted at 15:49 (7 h ago); the gauge has no record of the boot ending").
   */
  gaugeNote?: string;
  statusSrc?: Source;
  state?: StateFileSummary;
  /** The state file's commit, for the Save step. */
  stateCommit?: StateCommit;
  /** Team Lead seats: git holds MERGE_HEAD in the project's checkout, so a merge is not finished. */
  mergeInFlight?: boolean;
  transcript?: TranscriptView;
  seatSrc?: Source;
  /** Why the panel takes no window for this role from the gauge's states, when it could be another role's. */
  noWindow?: string;
}

/** The window matched to a sub-project's Team Lead, or why none is. */
export interface SubProjectWindow {
  found: boolean;
  /** True on every window found: it is matched by its folder and its command, not named by a record. */
  inferred?: boolean;
  /** How it was matched, or why there is none. */
  why: string;
  sessionId?: string;
  /** When the Team Lead's command was typed in it. */
  startedAt?: number;
}

/**
 * One row of the board's "Sub-projects" table and what this machine shows of its Team Lead, who has no seat file and no
 * gauge. Full paths in its strings are cut to their last part: the folders the reader knows, a drive letter, a share, a
 * home or system folder, /data and /<letter> roots, a file: address, and a quoted or backticked path, spaces and all.
 * Not cut: the rest of an unquoted path after its first space, a path under any other root, anything inside a web
 * address, and encoded forms (%5C, Claude Code's folder names with "-").
 */
export interface SubProject {
  /** "sub-" and a mark of the row's repository, command and name: how a view names this row to the host. */
  id: string;
  /** The row has the folder and command, or the window, of this earlier row, and is not counted a second time. */
  sameAs?: string;
  name: string;
  /** The folder's name beside the project's own; absent when the row gives none that can be a folder's name. */
  repository?: string;
  command?: string;
  /** The row in board/BOARD.md. */
  src: Source;
  /**
   * 'not read': an untrusted folder, or transcripts off, so nothing outside the project was looked at. 'a link, not
   * read': the folder of that name is a link to another place. 'not found beside this folder': the open project is a
   * worktree, so the folder may well be beside the main checkout. 'the project\'s own folder': the row names the open
   * project itself. 'not read' also stands for a row that could not be read, with a warning.
   */
  folder: 'found' | 'not on this machine' | 'not found beside this folder' | 'a link, not read' | 'not read' | 'no repository named' | 'the project\'s own folder';
  window: SubProjectWindow;
  /** Only with a window. */
  activity?: 'working' | 'supervising' | 'idle';
  /** For an idle window long quiet, when it last wrote ("last seen 3 h ago"): say this in place of a bare "idle". */
  activityNote?: string;
  /** One line: what it is doing, from its own records, or why there is nothing to say. */
  status: string;
  statusSrc?: Source;
  /** Another window of the folder was written after the one matched: said in place of the status, or beside it. */
  doubt?: string;
  /** The tokens its context holds, by its own last message; absent when not known. */
  context?: { tokens: number; at?: number };
  /** The window's sub-agents and counts; its messages are not kept. */
  transcript?: TranscriptView;
  /** Its repository's board/state/tl.md, named from the project's folder ("../<repository>/board/state/tl.md"). */
  state?: StateFileSummary;
}

export interface NeedItem {
  id: string;
  /** For an inferred item, the panel's wording, which may speak to the CEO as "you"; `detail` keeps the record's words. */
  question: string;
  /** The record's own words, as written. */
  detail?: string;
  /** The other records that ask the same question, folded into this card. Empty or absent when none. */
  alsoIn?: Source[];
  /** The role whose window takes the CEO's answer. */
  askRole: RoleKind;
  src: Source;
  /** Read out of a state file's prose, not a record of a decision; the view says so. */
  inferred?: boolean;
  /** On the board's "Decisions waiting" list: only these are said to wait. */
  listed?: boolean;
  /** The CEO's executive summary of it (feature and effect; What, So what, Now what). */
  summary?: NeedSummary;
}

/** One line of "Next for the CEO", whole. */
export interface NextStep {
  /** The record's line, as written. */
  text: string;
  src: Source;
  /** What to do: the line up to its colon, or the whole line. */
  step: string;
  /** The rest of the line: what the step covers or is for. */
  about?: string;
  /** The line's own "So what:", in its words. */
  soWhat?: string;
  /** Where the line gives no "So what:": the words of the one backlog item it names. */
  why?: { text: string; said: string; src: Source };
  /** The line opens as done ("Done: ..."). It may still ask something, so it is shown, after the plain steps. */
  saysDone?: boolean;
  /** Other lines with the same text. */
  alsoIn?: Source[];
}

export interface NeedSummary {
  /** The brief the decision belongs to: its one-line outcome as the feature's name, its short version as the effect. */
  feature?: { name: string; impact?: string; briefId: string; src: Source };
  /** What: the question itself. */
  what: string;
  /** So what: why it matters, in the record's own words. */
  soWhat?: string;
  /**
   * Set when the ask itself gives no reason and `soWhat` was read elsewhere: from the brief's short version or its
   * Definition of Done, or from the backlog item the ask is about. `said` names that record in words; the view shows it.
   */
  soWhatFrom?: { said: string; src: Source };
  /** Where the brief the ask belongs to stands: accepted, or in flight with its lanes finished. */
  stands?: string;
  /** What the CEO has to do about it, in one plain sentence. */
  todo?: string;
  /** What else the ask says that is no reason and no default ("Reviews passed with minors.", "Recommendation after v2.7.1."), as written. */
  recordAdds?: string;
  /**
   * The record asks the CEO something and gives no reason why: the view shows So what as "Not given" rather than
   * leaving the row out. False for a line read from a state file that asks nothing, which may be a status note.
   */
  soWhatMissing?: boolean;
  /** Now what: the options, the recommended one marked. Empty for an open question. */
  options: { label: string; recommended: boolean }[];
  /** The record's default or recommendation, as written. */
  recommendation?: string;
  /** The parts cut from free words rather than read from a labelled field; the view marks them. */
  derived: ('feature' | 'what' | 'soWhat' | 'options')[];
}

export interface GlossaryTerm {
  term: string;
  meaning: string;
  src: Source;
}

export interface LaneItem {
  name: string;
  /** The backlog item the lane's own line in the lane file names ("**Lane 83**: backlog item 83"), when it names one. */
  item?: string;
  state: string;
  /** The date, and the time where it gives one, that the lane's latest state line opens with, as written. */
  at?: string;
  /** The finish the lane's lines state and nothing newer overturns; absent, the lane is open. */
  finish?: 'merged' | 'done' | 'folded';
  /** An earlier line that records its merge, which still stands. */
  merged?: { at?: string; line: number };
  /** A lane labelled in a state line ("Lane Docs-Text: opened") that the lane file's list does not declare. */
  undeclared?: boolean;
  /** The state is a heading's words ("## Lane P: parked"), not a state line's. */
  fromHeading?: boolean;
  /** The lane's whole part of its latest state line, plain, for its state word (`state` is its first sentence). */
  full?: string;
  src: Source;
}

export interface BriefView {
  id: string;
  title: string;
  date?: string;
  cls?: string;
  grant?: string;
  /** True once the brief records the CTO's acceptance (or a consult's answer is accepted). */
  accepted: boolean;
  /** A consult whose answer file is in docs/consults/ but whose brief records no acceptance. */
  answered?: { file: string };
  consult: boolean;
  lanes: LaneItem[];
  /** Latest dated line of the lane file's state section. */
  latest?: { text: string; line: number };
  decisionsForCeo?: { text: string; line: number };
  /** Each decision in "Decisions for the CEO", when the brief lists more than one. */
  decisionItems?: { text: string; line: number }[];
  /** "The short version": what the CEO gets and why now. */
  short?: string;
  shortSrc?: Source;
  /** The first line of its Definition of Done, with its line. */
  done?: { text: string; line: number };
  /** The full form's "Definitions": each word the brief uses in a fixed sense. */
  definitions?: { term: string; meaning: string; line: number }[];
  /** Whether the backlog's own in-flight list names it; undefined when the backlog keeps no such list. */
  listed?: boolean;
  /** The budget as the brief states it: its grant in frontmatter, or the sentence of "Status and authority" naming it. */
  budget?: string;
  /** The backlog items the brief says it does: its frontmatter's backlog or item(s) list, or "(backlog item N)" in its title. */
  items?: string[];
  /** True when the items come from the brief's frontmatter list, not only its title: the brief has said all it carries. */
  itemsListed?: boolean;
  /** The date of the CTO's acceptance, as the acceptance part writes it. */
  acceptedOn?: string;
  acceptSrc?: Source;
  /** The TL's report in the lane file (engineering acceptance), with its "Cost:" line where it has one. */
  report?: { cost?: string; src: Source };
  src: Source;
}

/** One row of the backlog, accepted rows included, with the fields ATRIO 2.6's backlog template names. */
export interface BacklogRow {
  num: string;
  level: string;
  title: string;
  size: string;
  cls?: string;
  estimate?: { central?: string; buffered?: string };
  measured?: string;
  /** The brief that does the row, when the row says so: a Brief column, "(brief <id>)", or the id alone in brackets at its end. */
  briefId?: string;
  /** The row's own words, plain, for reading what it says it is part of ("folded into v2.7's lane K"). */
  said?: string;
  accepted: boolean;
  src: Source;
}

export type BoardColumn = 'backlog' | 'progress' | 'done';

/** One card on the Board: a backlog row (with the brief that does it, when one says so), or a brief no row names. */
export interface BoardCard {
  /** The brief that does this item, when the record names one. */
  brief?: string;
  key: string;
  /** The backlog row's id, or the brief id for a brief no row names. */
  id: string;
  title: string;
  column: BoardColumn;
  /** Where it stands in ATRIO's work cycle (STANDARD §14): ranked, briefed, in flight, blocked, held, merged, reported, accepted. */
  stage: string;
  level?: string;
  size?: string;
  cls?: string;
  /** What it was given: the backlog's estimate (central, buffered), or the brief's budget. */
  budget?: string;
  /** What it took: the measured cost the backlog or the report records. */
  measured?: string;
  /** The estimate (central) or budget as a number, when its text gives one plainly ("120k", "20M", "120,000"); for ordering. */
  budgetN?: number;
  /** The measured cost as a number, on the same terms; for ordering. */
  measuredN?: number;
  /** When it entered: the brief's date, or the day the backlog line was written (from git). */
  opened?: string;
  openedFrom?: 'record' | 'git';
  /** When the CTO accepted it. */
  closed?: string;
  closedFrom?: 'record' | 'git';
  /** Calendar days from opened to closed, or to today while it is open. */
  days?: number;
  /** In progress: the brief's lanes, each with the state line the lane file gives it. On the brief's own card only. */
  lanes?: LaneItem[];
  /** In progress: the row is not the brief's own item, but its words put it in one of the brief's lanes. */
  carried?: { by: string; label: string; from: 'lane file' | 'row' };
  src: Source;
  links: { label: string; src: Source }[];
}

export interface BacklogItem {
  num: string;
  level: string;
  title: string;
  size: string;
  src: Source;
}

export type EventKind =
  | 'Decision'
  | 'Brief'
  | 'Brief update'
  | 'Accepted'
  | 'Plan'
  | 'Report'
  | 'Consult'
  | 'Review'
  | 'Merged'
  | 'State'
  | 'Backlog'
  | 'Docs';

export type NodeId = 'ceo' | 'cto' | 'architect' | 'tl' | 'workers' | 'reviewers';

export interface ActivityEvent {
  id: string;
  at: number;
  kind: EventKind;
  from: NodeId;
  to: NodeId;
  /** The commit's own subject line: the role's words. */
  what: string;
  commit: string;
  files: string[];
  verdict?: string;
}

export type BarKind = 'run' | 'plan' | 'you' | 'merge' | 'done';

export interface TimelineRow {
  id: string;
  label: string;
  who: string;
  /** Day index 0..4 inclusive, 0 = today. */
  start: number;
  end: number;
  kind: BarKind;
  text: string;
  milestone?: boolean;
  src: Source;
}

/** One step of a roadmap plan that counts hours of running work, not dates: drawn in order, never on a day. */
export interface TimelineStep {
  id: string;
  label: string;
  /** The plan's lane the step is in ("The team builds", "Only you can do"). */
  who: string;
  kind: BarKind;
  /** Hours from now where the step starts and ends; a milestone has only "at". */
  from?: number;
  to?: number;
  at?: number;
  milestone?: boolean;
  key?: boolean;
  text?: string;
  /** The step's line in the plan file. */
  src?: Source;
  /**
   * The lane or done item on the board the step is matched to by a strong match of names: the same item number ("item
   * 107", "i107"), or the lane's name in the step's id or as "Lane <name>" in its label. Inferred, so the view says so.
   */
  board?: StepMatch;
}

/** The board's record a plan step is matched to by name: inferred, never read from the plan. */
export interface StepMatch {
  /** "Lane 107" or "item 107". */
  what: string;
  /** The lane's state word, or "done" for a done item. */
  word: LaneWord;
  /** True where the board records it merged or done: the step reads "done per the board". */
  done: boolean;
  /** What matched: "i107" is item 107, "drills" is Lane Drills. */
  how: string;
  src: Source;
}

/**
 * A lane's state, one word read from its latest state line. "state not read" where no word fits the line: the panel
 * says so rather than guess.
 */
export type LaneWord = 'merged' | 'part merged' | 'done' | 'folded' | 'signed' | 'accepted' | 'not yet opened' | 'fix round' | 'in review' | 'built' | 'being built' | 'state not read';

export interface QueueLane {
  name: string;
  word: LaneWord;
  /** The lane's latest state, in the line's words. */
  said: string;
  /** The date and time the line opens with, as written. */
  at?: string;
  item?: string;
  /** The earlier line that records the lane's merge, when its latest line is a later one. */
  merged?: { at?: string; src: Source };
  /** Labelled in a state line, but not in the lane file's list of lanes. */
  undeclared?: boolean;
  src: Source;
}

export interface QueueBrief {
  id: string;
  title: string;
  /** Its lanes, in the order its lane file lists them. */
  lanes: QueueLane[];
  /** Why no lanes are listed, when none are. */
  noLanes?: string;
  src: Source;
}

export interface QueueNext {
  num: string;
  level: string;
  title: string;
  size: string;
  /** The row's own words that put a condition on it ("After item 49's plugin"), quoted, never inferred. */
  after?: string;
  src: Source;
}

/** One of the CTO's own numbers, quoted as written, with the record's age. The panel computes none. */
export interface QueueFigure {
  label: string;
  text: string;
  /** When the record says it was written, as written, and how long ago that is. */
  asOf?: string;
  age?: string;
  src: Source;
}

/**
 * The Timeline as the queue, top to bottom: what is in progress (the backlog's In flight list, each brief's lanes in its
 * lane file's order), what is next (the backlog in rank), the CTO's plan checked against the board, and the CTO's own
 * forecast with its age.
 */
export interface QueueView {
  inProgress: QueueBrief[];
  /** The backlog's In flight list, which decides what is in flight, when it keeps one. */
  inFlightSrc?: Source;
  next: QueueNext[];
  /** How many ranked rows are open, and which were skipped as in progress. */
  nextNote?: string;
  /** In-progress lanes no plan step matches, listed under the plan. */
  notInPlan: (QueueLane & { brief: string })[];
  /** The plan's age: "as of 2026-12-17, 2 days ago". */
  planAge?: string;
  /** One line when the plan is older than the newest merge the board records. */
  planBehind?: { text: string; src: Source };
  forecast: QueueFigure[];
  forecastNote?: string;
}

export interface TimelineView {
  days: string[];
  rows: TimelineRow[];
  note?: string;
  /** What the five days hold, said of the rows drawn: one true sentence when none is. */
  daysNote?: string;
  source: 'roadmap' | 'board';
  /** The roadmap plan's steps in order, when the plan counts hours rather than dates. */
  order?: { unitLabel: string; asOf?: string; file: string; steps: TimelineStep[] };
  /** The queue, read from the board's records; drawn above the days. */
  queue?: QueueView;
}

export interface GuardView {
  hookInSettings: boolean;
  interpreterSet: boolean;
  src: Source;
}

export interface Snapshot {
  ok: boolean;
  error?: string;
  builtAt: number;
  project: { name: string; root: string; prefix: string; prefixRead?: boolean; version?: string; integrationBranch: string };
  trusted: boolean;
  roles: RoleView[];
  /** The sub-projects of the board's table, apart from the roles. Empty or absent without such a table. */
  subprojects?: SubProject[];
  needs: NeedItem[];
  /** The CEO's asks and the request records; absent when neither the asks folder nor a bullet with an ID exists. */
  asks?: { from: 'files' | 'board'; asks: Ask[]; requests: RequestRecord[]; older?: Ask[] };
  /** Which list of asks this reading read, an empty one too; absent where none was read, which says nothing. */
  asksRead?: 'files' | 'board';
  /** The request records; absent without the folder board/decisions/requests. */
  requests?: RequestRecord[];
  /** Whether the board keeps a "Decisions waiting" list. */
  keepsList?: boolean;
  /** The project's glossary (board/GLOSSARY.md, when the project keeps one) and the in-flight briefs' definitions. */
  glossary: GlossaryTerm[];
  briefs: BriefView[];
  backlog: BacklogItem[];
  backlogTotal: number;
  /** Accepted rows the backlog keeps for their measured cost; not listed. */
  backlogAccepted?: number;
  /** The Board: every backlog row and brief, by column. */
  board: BoardCard[];
  activity: ActivityEvent[];
  activityNote?: string;
  timeline: TimelineView;
  guard?: GuardView;
  ceoPage?: { url?: string; file?: string; src: Source };
  /** The CEO's page's "Next for the CEO": what comes to the CEO next; no answer box. */
  ceoNext?: NextStep[];
  /** The CEO's page's "Blocked" and "Risks" lists, as written. */
  ceoBlocked?: { text: string; src: Source }[];
  ceoRisks?: { text: string; src: Source }[];
  worktrees: { path: string; branch: string }[];
  warnings: string[];
}
