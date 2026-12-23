// The rules behind the compact-roleopt steps, kept free of VS Code so the unit tests read them directly. The texts and
// the reasons for each refusal and warning are described in resetSteps.ts.

import { agoText, whenText } from '../data/gauge';
import { GaugeReading, RoleKind, RoleView, StateCommit } from '../data/types';

export type StepKind = 'prepare' | 'save' | 'compact' | 'message';

export interface StepRecord {
  seat: string;
  role: string;
  kind: StepKind;
  text: string;
  sentAt: number;
  /** The window it was sent to: a record of another session says nothing about this one. */
  sessionId?: string;
  via?: string;
  /** waiting: the panel is reading the records for the step. */
  outcome: 'waiting' | 'recorded' | 'not recorded' | 'no record expected' | 'not sent';
  note: string;
  recordedAt?: number;
}

/**
 * The Prepare step's text. For a v2.7 seat it names the gauge's line and no percent: that gauge's short-step line is a
 * named token amount (board/decisions/2026-12-18-named-context-lines.md). The earlier form keeps its percent text.
 */
export function prepareText(handOffAt: number, gauge?: Pick<GaugeReading, 'form'>, kind?: RoleKind): string {
  // A Team Lead is also asked to drain its sub-agents, as the gauge's own notice asks it (roleopt_gauge.py, DRAIN).
  const drain =
    kind === 'tl' ? ' Start no new worker or reviewer. Let the running ones finish, or ask them to wind down; never stop one from your side.' : '';
  if (gauge?.form === 'v2.7') {
    return (
      'Manual short-step notice from the CEO (the ATRIO panel in VS Code): from here, act as past your short-step line. ' +
      'Start no long step and no big parallel reads. Finish the step in hand.' +
      drain
    );
  }
  return (
    `Manual ${handOffAt - 5}% step from the CEO (the ATRIO panel in VS Code): start no long step and no big parallel reads ` +
    `from here, as at your ${handOffAt - 5}% line. Finish the step in hand.${drain}`
  );
}

/** Whether a line typed into a window is the Prepare step's text, in either form. */
export function isPrepareNotice(text: string): boolean {
  return /^\s*Manual (short-step notice|\d{1,3}% step) from the CEO \(the ATRIO panel in VS Code\)/.test(text);
}

export function saveText(oldtonew: string): string {
  return `/${oldtonew}`;
}

export const COMPACT_TEXT = '/compact';

/** A typed line that is one of Claude Code's own compaction or clearing commands. */
export function isCompactOrClear(text: string): boolean {
  return /^\s*\/(compact|clear)(?![\w-])/i.test(text);
}

/** How long a sent step, or a compaction on the gauge's record, is waited for before it reads "not recorded". */
export const WATCH_MS = 20 * 60 * 1000;
/** A transcript written within this many seconds counts as working. */
export const WORKING_SECONDS = 90;
/** A hand-over older than this is worth saving again before a compaction. */
const STALE_MS = 30 * 60 * 1000;
/** The role's own closing words after `handed-off` are not new work. */
const CLOSING_MS = 2 * 60 * 1000;

/** The one quiet rule: the role's transcript was written a moment ago. */
export function writingNow(t: RoleView['transcript'], now: number, seconds = WORKING_SECONDS): boolean {
  return !!(t?.found && t.lastActivity && now - t.lastActivity < seconds * 1000);
}

// ---------------------------------------------------------------------------------------------------------------
// The three steps' states

export interface Confirmation {
  sessionId: string;
  /** The cycle it was given in (cycleStart). */
  cycle: number;
  at: number;
}

export interface PushConfirmation {
  sessionId: string;
  /** The hand-over and the state file's commit it was given for: either changing ends it. */
  handedOffAt: number;
  commit: string;
  at: number;
}

export interface StepEvidence {
  /** Whether the role's transcript was read, and if not, why. */
  transcript: 'read' | 'off' | 'untrusted' | 'missing';
  /** The one thing the panel remembers: the CEO's "it answered", where the transcript cannot say. */
  confirmed?: Confirmation;
  /** The CEO's "it is pushed", where the state file is committed and git cannot say whether it is pushed. */
  pushed?: PushConfirmation;
  /** The steps sent from this panel, newest first. They word the wait and may lock a step; they never make a tick. */
  sent?: StepRecord[];
}

export interface StepState {
  kind: 'prepare' | 'save' | 'compact';
  /** done: ticked, from a record. open: may be pressed. locked: may not, and `why` says why. */
  state: 'done' | 'open' | 'locked';
  /** What was done and when, or what is missing. */
  say: string;
  why?: string;
  /** Steps 1 and 2: the CEO may confirm what the panel cannot read (the window's answer; the push). */
  confirm?: boolean;
  /** One more short line under the step. */
  note?: string;
  /** What the CEO should see before pressing an open step, where only one line of the set shows. */
  warn?: string;
}

export interface StepStates {
  /** When this cycle began: the last completed compaction on record, else 0. */
  cycle: number;
  steps: [StepState, StepState, StepState];
  /** The compaction that ended the last cycle, in words. */
  last?: string;
}

/**
 * When the role's current cycle began: the gauge's pre-compact of the last compaction that completed (a session start
 * followed it, and no hand-over mark from before it still stands: the gauge clears the mark only on a session start
 * after a compaction, not after a resume). 0 when no compaction is on record.
 */
export function cycleStart(g: RoleView['gauge']): number {
  const pre = g?.seen['pre-compact'] ?? 0;
  const start = g?.seen['session-start'] ?? 0;
  if (!g || !pre || start < pre) {
    return 0;
  }
  return g.handedOff && g.handedOffAt !== undefined && g.handedOffAt < pre ? 0 : pre;
}

/** The gauge's own record that it gave the window its short-step notice in this cycle, and when, if it says. */
function gaugeNotice(g: RoleView['gauge'], since: number): { at?: number } | undefined {
  if (!g) {
    return undefined;
  }
  const move = (g.moves ?? []).filter((m) => (m.to === 'warned' || m.to === 'at the line') && m.at >= since)[0];
  // Only these two states prove a notice: a window can reach 'handed off' or 'compacting' by a command someone typed.
  const state = g.cycle === 'warned' || g.cycle === 'at the line';
  // `fired` is cleared at the session start after a compaction, in both forms of the gauge.
  return move || state || g.fired.includes('soon') ? { at: move?.at } : undefined;
}

const UNREAD: Record<Exclude<StepEvidence['transcript'], 'read'>, string> = {
  off: 'Reading transcripts is off (atrio.readTranscripts)',
  untrusted: 'This folder is not trusted, so no transcript is read',
  missing: 'No transcript for this window is on this machine',
};

/** Why git cannot confirm a push of a committed state file: the CEO may then confirm it himself. */
const UNCONFIRMABLE: Partial<Record<StateCommit['status'], (f: string) => string>> = {
  'no-remote': (f) => `${f} is committed, but this project has no remote to push to`,
  'no-upstream': (f) => `${f} is committed, but this branch has no upstream, so the panel cannot tell whether it is pushed`,
  detached: (f) => `${f} is committed, but no branch is checked out (a detached HEAD), so the panel cannot tell whether it is pushed`,
};

/** What the git check found about the state file, in words, with what to ask of the role. */
export function commitWords(c: StateCommit | undefined, role: string): string {
  if (!c) {
    return 'the state file was not checked';
  }
  const f = c.file;
  const own = UNCONFIRMABLE[c.status];
  if (own) {
    return own(f);
  }
  switch (c.status as Exclude<StateCommit['status'], 'no-remote' | 'no-upstream' | 'detached'>) {
    case 'ok':
      return `${f} is committed and pushed`;
    case 'uncommitted':
      return `${f} has changes that are not committed: ask the ${role} to commit and push them`;
    case 'unpushed':
      return `${f} is committed but not pushed: ask the ${role} to push it`;
    case 'missing':
      return `${f} is not in git: ask the ${role} to commit and push it`;
    case 'ignored':
      return `git ignores ${f}, so it is never committed: ask the ${role} to take it off git's ignore list, then commit and push it`;
    case 'no-git':
      return `git could not be read, so the panel cannot tell whether ${f} is committed and pushed`;
    case 'untrusted':
      return `the folder is not trusted, so the panel runs no git command and cannot check ${f}`;
    case 'bad-path':
      return 'the state_file in .claude/roleopt.json is not a path inside the project';
  }
}

/** Whether a compaction is running, by the gauge: begun, not yet followed by a session start, and not given up on. */
export function compactionRunning(g: RoleView['gauge'], now: number): boolean {
  if (!g) {
    return false;
  }
  const pre = g.seen['pre-compact'];
  const begun = g.cycle ? g.cycle === 'compacting' : !!pre && pre > (g.seen['session-start'] ?? 0);
  const at = pre ?? g.moves?.filter((m) => m.to === 'compacting').pop()?.at;
  return begun && (at === undefined || now - at < WATCH_MS);
}

/** Why a recorded hand-over is worth saving again before a compaction, or undefined. */
export function staleHandOver(role: RoleView, now: number): string | undefined {
  const g = role.gauge;
  if (!g?.handedOff || g.handedOffAt === undefined) {
    return undefined;
  }
  const last = role.transcript?.lastActivity;
  if (last !== undefined && last > g.handedOffAt + CLOSING_MS) {
    return `The ${role.label} has worked since its hand-over. Save again (step 2) before you compact.`;
  }
  if (now - g.handedOffAt > STALE_MS) {
    return `The hand-over was recorded ${agoText(g.handedOffAt, now)}. Save again (step 2) before you compact.`;
  }
  return undefined;
}

const UNSEEN_NOTE = 'The panel cannot see whether workers or reviewers still run: check the window before you press.';
const NO_REMINDER = 'The gauge gives the role no further reminder once a hand-over is recorded.';


/** What the panel did with a step's text: it never presses Enter, so it has sent nothing. */
function passed(r: StepRecord): string {
  return r.via === 'the clipboard' ? 'Copied' : r.via?.startsWith('terminal') ? 'Typed' : r.via ? 'Opened in a tab' : 'Handed over';
}

const NO_WINDOW = (label: string) => `No seat file names a window for the ${label}, so the panel cannot tell which window would take it.`;

/**
 * The three steps of compact-roleopt, worked out from the records alone, on every refresh: a tick is a claim, and each
 * has a record. Pure.
 *
 * A new cycle starts (no earlier record counts) when:
 *   - a compaction completed (cycleStart): that is step 3 done, so the ticks clear;
 *   - a new Prepare notice arrives after the hand-over (seen in the transcript): the hand-over no longer counts;
 *   - another session holds the seat: every record here is read by session.
 */
export function stepStates(role: RoleView, evidence: StepEvidence, now: number): StepStates {
  const g = role.gauge;
  const cycle = cycleStart(g);
  const t = role.transcript;
  const at = (ms: number) => whenText(ms, now);
  const last = cycle ? `A compaction was recorded at ${at(cycle)}; the steps started again from there.` : undefined;
  if (!role.sessionId) {
    const why = NO_WINDOW(role.label);
    const off = (kind: StepState['kind']): StepState => ({ kind, state: 'locked', say: 'No window.', why });
    return { cycle: 0, steps: [off('prepare'), off('save'), off('compact')] };
  }
  const sent = (kind: StepKind) =>
    (evidence.sent ?? []).find((r) => r.seat === role.seat && r.kind === kind && r.sessionId === role.sessionId && r.outcome !== 'not sent' && r.sentAt >= cycle);

  const mark = !!g?.handedOff && (g.handedOffAt === undefined || g.handedOffAt >= cycle);
  // A hand-over counts only when no newer notice has started the steps again: one the transcript shows, or one sent
  // from this panel, which locks even where no transcript is read.
  const asked = sent('prepare');
  // Where the transcript covers the time since, shows no notice, and the wait for one is over, the text never reached
  // the window (copied, never pasted): it starts nothing again.
  const unseen =
    asked?.outcome === 'not recorded' &&
    evidence.transcript === 'read' &&
    !!t?.found &&
    (t.readSince === undefined || t.readSince <= asked.sentAt) &&
    !(t.notice && t.notice.at >= asked.sentAt - 1000);
  const resent = mark && !!asked && !unseen && (g?.handedOffAt ?? 0) < asked.sentAt - 1000;
  const floor = resent && asked ? Math.max(cycle, asked.sentAt - 1000) : cycle;
  const notice = t?.notice && t.notice.at >= floor ? t.notice : undefined;
  const newer = resent || (mark && !!notice && g?.handedOffAt !== undefined && g.handedOffAt < notice.at - 1000);
  const handed = mark && !newer;
  const handedAt = handed && g?.handedOffAt !== undefined ? ` at ${at(g.handedOffAt)}` : '';

  // Step 1: its own evidence first; a hand-over on record only makes it needless.
  const prepare: StepState = { kind: 'prepare', state: 'open', say: 'Not done.' };
  // Once a newer notice has started the steps again, the gauge's earlier one proves nothing.
  const own = newer ? undefined : gaugeNotice(g, cycle);
  const confirmed = evidence.confirmed && evidence.confirmed.sessionId === role.sessionId && evidence.confirmed.cycle === cycle ? evidence.confirmed : undefined;
  const done = (say: string) => Object.assign(prepare, { state: 'done' as const, say });
  if (notice?.answeredAt !== undefined) {
    done(`Done ${at(notice.answeredAt)}: the window took the notice and its turn ended.`);
  } else if (own) {
    done(`Done${own.at !== undefined ? ` ${at(own.at)}` : ''}: the gauge gave the window its own short-step notice.`);
  } else if (confirmed) {
    done(`Done ${at(confirmed.at)}: confirmed by you.`);
  } else if (handed) {
    done(`Not needed: the role already handed over${handedAt}.`);
  } else if (notice) {
    prepare.say = `Not done: the notice reached the window at ${at(notice.at)} and its turn has not ended.`;
  } else {
    const sentSaid = asked ? `${passed(asked)} at ${at(asked.sentAt)}. ` : '';
    // The notice can be older than what was read: say so rather than call it missing.
    const partial = !!t?.found && t.readSince !== undefined && t.readSince > cycle;
    if (evidence.transcript !== 'read' || !t?.found) {
      const why = UNREAD[evidence.transcript === 'read' ? 'missing' : evidence.transcript];
      prepare.say = `${sentSaid}${why}, so the panel cannot see whether the window answered.`;
      prepare.confirm = true;
    } else if (partial) {
      prepare.say = `${sentSaid}The panel reads only the end of this window's transcript, and no notice is in it.`;
      prepare.confirm = true;
    } else {
      prepare.say = asked ? `${sentSaid}The window has not shown it yet.` : 'Not done.';
    }
  }

  // Step 2
  const commit = role.stateCommit;
  const save: StepState = { kind: 'save', state: 'open', say: '' };
  const mine = sent('save');
  const waiting = mine?.outcome === 'waiting' ? `${passed(mine)} at ${at(mine.sentAt)}; waiting for the record. ` : mine?.outcome === 'not recorded' ? `${passed(mine)} at ${at(mine.sentAt)}; not recorded. ` : '';
  const handSaid = handed
    ? `hand-over recorded${handedAt}`
    : !g
      ? 'the gauge has no state for this window, so no hand-over can be recorded'
      : mark
        ? 'the hand-over on record is older than your newest notice'
        : 'the gauge records no hand-over';
  const why = commit && UNCONFIRMABLE[commit.status];
  const p = evidence.pushed;
  const pushed = !!(why && handed && p && p.sessionId === role.sessionId && p.handedOffAt === g?.handedOffAt && p.commit === commit?.commit);
  const committed = commit?.status === 'ok' || pushed;
  const fileSaid = pushed && commit ? `${commit.file} is committed; the push is confirmed by you` : commitWords(commit, role.label);
  // The state file is read only once a hand-over is on record.
  const missing = [handed ? undefined : handSaid, !committed && (commit || handed) ? fileSaid : undefined].filter((x): x is string => !!x);
  if (prepare.state !== 'done') {
    Object.assign(save, { state: 'locked' as const, say: 'Waits for step 1.', why: 'Step 1 first: the window has to be prepared before it saves.' });
  } else if (!missing.length) {
    const ago = g?.handedOffAt !== undefined ? ` (${agoText(g.handedOffAt, now)})` : '';
    Object.assign(save, { state: 'done' as const, say: `Done: ${handSaid}${ago}; ${fileSaid}.`, note: NO_REMINDER });
  } else {
    save.say = `${waiting}Missing: ${missing.join('; ')}.${handed ? ` In place: ${handSaid}.` : committed ? ` In place: ${fileSaid}.` : ''}`;
    if (why && handed && commit?.commit && g?.handedOffAt !== undefined) {
      save.confirm = true;
    }
  }

  if (save.state !== 'done' && waiting) {
    // Sent already: said on the one line too, so that it is not pressed again unawares.
    save.warn = waiting.trim();
  }

  // Step 3: never ticked. Once it is recorded, a new cycle has begun and `last` says so.
  const compact: StepState = { kind: 'compact', state: 'open', say: 'Not done.' };
  const c = sent('compact');
  if (compactionRunning(g, now)) {
    Object.assign(compact, { state: 'locked' as const, say: 'Compacting now.', why: `A compaction is running. If none is recorded within ${WATCH_MS / 60000} minutes of its start, step 3 opens again.` });
  } else if (c?.outcome === 'waiting') {
    Object.assign(compact, {
      state: 'locked' as const,
      say: `${passed(c)} at ${at(c.sentAt)}; waiting for the gauge to record the compaction and the boot.`,
      why: `${passed(c)} at ${at(c.sentAt)}. If no compaction is recorded by ${at(c.sentAt + WATCH_MS)}, step 3 opens again.`,
    });
  } else if (save.state !== 'done') {
    const first = prepare.state !== 'done' ? 'Steps 1 and 2 first.' : `Step 2 first: ${missing.join('; ')}.`;
    Object.assign(compact, { state: 'locked' as const, say: 'Waits for step 2.', why: first });
  } else {
    const unrecorded = c?.outcome === 'not recorded' ? `${passed(c)} at ${at(c.sentAt)}; not recorded. Look at the window.` : '';
    const aged = staleHandOver(role, now);
    compact.say = [aged, unrecorded || (aged ? '' : 'Not done.')].filter(Boolean).join(' ');
    compact.warn = [aged, unrecorded].filter(Boolean).join(' ') || undefined;
  }

  // With no transcript the panel sees no sub-agents: each open step that would end the work says so.
  if (!t?.found) {
    for (const step of [save, compact]) {
      if (step.state !== 'locked') {
        step.note = step.note ? `${step.note} ${UNSEEN_NOTE}` : UNSEEN_NOTE;
        step.warn = step.warn ? `${step.warn} ${UNSEEN_NOTE}` : UNSEEN_NOTE;
      }
    }
  }
  return { cycle, steps: [prepare, save, compact], last };
}


// ---------------------------------------------------------------------------------------------------------------
// Refusals, warnings and the boxes

/** Why a step may not run now, or undefined when it may. Pure, so the tests read it directly. */
export function refusal(kind: StepKind, role: RoleView, states: StepStates): string | undefined {
  if (!role.sessionId) {
    return NO_WINDOW(role.label);
  }
  if (kind === 'compact') {
    if (!role.gauge) {
      return `The gauge has no state for the ${role.label} window, so no hand-over is on record. Use Save before reset first.`;
    }
    if (!role.gauge.handedOff) {
      return `The gauge shows no hand-over for the ${role.label} window since its last compaction. Use Save before reset first, and wait for its record.`;
    }
  }
  return states.steps.find((s) => s.kind === kind)?.why;
}

/** The sub-agents the role's transcript shows still running (the Team Lead's workers and reviewers). */
export function liveSubAgents(role: RoleView): string[] {
  return (role.transcript?.subAgents ?? []).map((a) => `${a.kind}: ${a.title}`);
}

/** The same as a box lists them, a quiet one said so. Never compared: going quiet is not new work. */
export function liveSubAgentsShown(role: RoleView): string[] {
  return liveSubAgents(role).map((s, i) => (role.transcript?.subAgents[i].phase === 'quiet' ? `${s} (quiet)` : s));
}

/** "2 workers and 1 reviewer". */
export function runningCount(role: RoleView): string {
  const subs = role.transcript?.subAgents ?? [];
  const names: [string, string][] = [
    ['worker', 'worker'],
    ['reviewer', 'reviewer'],
    ['helper', 'helper'],
    ['other', 'other sub-agent'],
  ];
  const parts = names
    .map(([kind, word]) => ({ n: subs.filter((a) => a.kind === kind).length, word }))
    .filter((x) => x.n)
    .map((x) => `${x.n} ${x.word}${x.n > 1 ? 's' : ''}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? '');
}

/**
 * The notice before steps 2 and 3 while work still runs: live sub-agents, or a merge not finished in the project's
 * checkout (git's MERGE_HEAD, the one record of a merge in flight). Undefined when neither is on record.
 */
export function holdNotice(kind: StepKind, role: RoleView): { message: string; detail: string } | undefined {
  if (kind !== 'save' && kind !== 'compact') {
    return undefined;
  }
  const unseen = !role.transcript?.found;
  const subs = liveSubAgentsShown(role);
  const merge = !!role.mergeInFlight;
  if (!unseen && !subs.length && !merge) {
    return undefined;
  }
  const after = kind === 'save' ? 'hand-over' : 'compaction';
  const said: string[] = [];
  if (unseen) {
    said.push(`The panel cannot see whether the ${role.label} still has workers or reviewers running: it has read no transcript of this window. Check the window first, and let any that run finish: their results would arrive after the ${after}.`);
  } else if (subs.length) {
    said.push(`The ${role.label} still has ${runningCount(role)} running. Let them finish first: their results would arrive after the ${after}.`);
  }
  if (merge) {
    said.push(said.length ? 'A merge is also not finished.' : 'A merge is not finished in the project\'s checkout. Let it finish first.');
  }
  const detail = [
    ...subs.slice(0, 8),
    subs.length > 8 ? `and ${subs.length - 8} more` : '',
    merge ? 'A merge in the project\'s checkout is not finished (git holds MERGE_HEAD).' : '',
  ].filter(Boolean);
  return { message: said.join(' '), detail: detail.join('\n') };
}

/** Warnings the CEO reads and accepts before step 2 or 3 goes. Pure. */
export function warnings(kind: StepKind, role: RoleView, now: number = Date.now()): string[] {
  const out: string[] = [];
  if (kind !== 'save' && kind !== 'compact') {
    return out;
  }
  const stale = kind === 'compact' ? staleHandOver(role, now) : undefined;
  if (stale) {
    out.push(stale);
  }
  // By the transcript, not the activity word: after a hand-over or past a line the word names the gauge's state.
  if (writingNow(role.transcript, now)) {
    out.push(`The ${role.label} window is working now. Claude Code holds a typed line until the turn in hand ends, so it runs after that.`);
  }
  if (kind === 'save' && role.gauge?.handedOff) {
    out.push('The gauge already shows a hand-over for this window (it has not compacted since). Saving again writes a second hand-over.');
  }
  if (kind === 'compact') {
    out.push('Not yet proven by hand: a compaction you start is expected to run the same hooks as the automatic one, but no real run is on record. Watch the window.');
  }
  return out;
}

function short(s: string, n = 160): string {
  return s.length > n ? s.slice(0, n) + '...' : s;
}

function listed(title: string, items: { text: string }[]): string {
  const rest = items.length > 3 ? `\n  and ${items.length - 3} more` : '';
  return `${title} (${items.length}):${items.slice(0, 3).map((x) => `\n  ${short(x.text.replace(/\s+/g, ' '))}`).join('')}${rest}`;
}

/**
 * What the CEO reads in step 1's yes-or-no box: what the role is doing now, its reading against its lines, and what
 * follows. `reading` is the view model's words for the reading and the lines.
 */
export function considerations(role: RoleView, evidence: StepEvidence, reading: string, states: StepStates, now: number): string {
  const out: string[] = [];
  const seen = evidence.transcript === 'read' && !!role.transcript?.found;
  const doing = !seen
    ? 'The panel cannot see whether it is working: no transcript was read.'
    : writingNow(role.transcript, now)
      ? 'Working now. A typed line waits until the turn in hand ends.'
      : 'Quiet now.';
  const where = ['working', 'idle'].includes(role.activity) ? '' : ` The panel reads it as: ${role.activity}.`;
  out.push(doing + where);
  const subs = liveSubAgentsShown(role);
  if (!seen) {
    out.push('The panel cannot see its workers and reviewers: no transcript was read.');
  } else if (subs.length) {
    out.push(`Still running, ${runningCount(role)}:${subs.slice(0, 6).map((s) => `\n  ${short(s, 100)}`).join('')}${subs.length > 6 ? `\n  and ${subs.length - 6} more` : ''}`);
  } else {
    out.push('No workers or reviewers running, as far as its transcript shows.');
  }
  if (role.mergeInFlight) {
    out.push('A merge in the project\'s checkout is not finished.');
  }
  if (!role.state) {
    out.push('It has no state file the panel can read, so work or messages waiting in it are unknown.');
  } else {
    const unread = (heading: string) => `Its state file has text under ${heading} that the panel did not read as a list: read it there.`;
    const none = (flag: boolean | undefined, heading: string, empty: string) => (flag ? unread(heading) : empty);
    const more = (flag: boolean | undefined, heading: string) => (flag ? `\nThe section ${heading} also has text outside the list: read it there.` : '');
    out.push(role.state.inFlight.length ? listed('Its state file lists as in flight (a merge or a hold would be here)', role.state.inFlight) + more(role.state.inFlightOutside, 'Work in flight') : none(role.state.inFlightUnread, 'Work in flight', 'Its state file lists nothing in flight.'));
    out.push(role.state.received.length ? listed('Messages its state file lists as not handled', role.state.received) + more(role.state.receivedOutside, 'Messages received') : none(role.state.receivedUnread, 'Messages received', 'Its state file lists no message as not handled.'));
  }
  out.push(reading);
  out.push('After the three steps the window compacts and boots again in place, as the same role.');
  const g = role.gauge;
  if (g?.handedOff && states.steps[1].state === 'done') {
    out.push(`A new notice starts the steps again: the hand-over${g.handedOffAt ? ` of ${whenText(g.handedOffAt, now)}` : ''} will no longer count.`);
  }
  out.push('Yes sends nothing yet: you choose how, next.');
  return out.join('\n\n');
}

export function label(kind: StepKind, title = false): string {
  const t = { prepare: 'prepare to reset', save: 'save before reset', compact: 'compact', message: 'message' }[kind];
  return title ? t[0].toUpperCase() + t.slice(1) : t;
}
