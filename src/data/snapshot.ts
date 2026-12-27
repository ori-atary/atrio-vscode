// Builds the one snapshot every view draws from. Plain Node: no `vscode` import, so the whole data layer runs in
// unit tests against fixtures. A part that fails leaves a warning and an empty part, never a broken snapshot.

import * as fs from 'fs';
import * as path from 'path';
import { readActivity } from './activity';
import { readAsks } from './asks';
import { readRequests } from './requests';
import { boardList, keepsDecisionsList, readBacklog, readBriefs, readCeoNext, readCeoPage, readGlossary, readNeeds, readStateFile } from './board';
import { exists, isRecord, readJson, readText, str } from './fsutil';
import { agoText, MachinePaths, newestForRole, readGauge, whenText } from './gauge';
import { mergeInFlight, stateCommit, worktrees } from './git';
import { buildBoard, readBoardDates } from './workboard';
import { firstSentence } from './markdown';
import { ProjectConfig, readProject } from './project';
import { namedSessions, plainTlUnsure, readSeats, Seat, unreadableSeat } from './seats';
import { busy } from './phase';
import { readSubProjects, transcriptActivity } from './subprojects';
import { fromBoard, fromPlan, readPlan } from './timeline';
import { buildQueue, PlanInput, readBoardSpend } from './queue';
import { findTranscript, readTranscriptView } from './transcripts';
import { WORKING_SECONDS, writingNow } from '../actions/stepRules';
import { GaugeReading, GuardView, RoleActivity, RoleKind, RoleView, Snapshot } from './types';

export interface SnapshotOptions {
  root: string;
  machine: MachinePaths;
  trusted: boolean;
  readTranscripts: boolean;
  activityHours: number;
  backlogTop: number;
  roadmapFile?: string;
  now?: number;
  /** A step's gate rests on this reading: git is asked anew about the state files. */
  fresh?: boolean;
  /** A transcript changed within this many seconds counts as working. */
  workingSeconds?: number;
  subAgentActiveMinutes?: number;
  /** Filled with the files outside the folder the roles were read from, for the model's quick look; never shown. */
  outside?: string[];
}

const LABEL: Record<RoleKind, string> = { cto: 'CTO', architect: 'Architect', tl: 'Team Lead' };

export async function buildSnapshot(opts: SnapshotOptions): Promise<Snapshot> {
  const now = opts.now ?? Date.now();
  const warnings: string[] = [];
  const project = await readProject(opts.root);
  warnings.push(...project.warnings);
  const seats = await readSeats(opts.root);
  for (const s of seats.filter((x) => x.problem)) {
    warnings.push(`Seat file ${s.src.file}: ${s.problem}.`);
  }
  const briefs = await safe(() => readBriefs(opts.root), [], warnings, 'briefs');
  const backlog = await safe(() => readBacklog(opts.root), { items: [], total: 0 }, warnings, 'backlog');
  const roles = await safe(() => readRoles(opts, project, seats, now), [], warnings, 'roles');
  const subprojects = await safe(() => readSubProjects({ ...opts, claudeDir: opts.machine.claudeDir, now, warnings }), [], warnings, 'sub-projects');
  const ctoState = roles.find((r) => r.seat === 'cto')?.state;
  // The request files are read once, for the pages and for the asks' links.
  const requests = await readRequestRecords(opts.root, warnings);
  const desk = await safe(() => readDeskRecords(opts.root, requests ?? [], warnings), {}, warnings, 'asks');
  const asks = desk.asks;
  // With an ask on record, the lines that name it fold into it and are no needs of their own.
  const needs = await safe(() => readNeeds(opts.root, briefs, ctoState, backlog.rows, asks?.asks), [], warnings, 'needs');
  const keepsList = await safe(() => keepsDecisionsList(opts.root), false, warnings, 'decisions list');
  const glossary = await safe(() => readGlossary(opts.root, briefs), [], warnings, 'glossary');
  const ctoText = await readText(path.join(opts.root, 'board', 'state', 'cto.md'), 256 * 1024);
  const ceoPage = await readCeoPage(opts.root, ctoText);
  const next = await safe(() => readCeoNext(opts.root, backlog.rows), [], warnings, 'next for the CEO');
  const ceoBlocked = await safe(() => boardList(opts.root, /^Blocked\b/i), [], warnings, 'blocked list');
  const ceoRisks = await safe(() => boardList(opts.root, /^Risks?\b/i), [], warnings, 'risks');

  let activity: Snapshot['activity'] = [];
  let activityNote: string | undefined;
  let wts: Snapshot['worktrees'] = [];
  if (opts.trusted) {
    const a = await safe(
      () => readActivity(opts.root, { hours: opts.activityHours, now, branch: project.integrationBranch }),
      { events: [], note: 'The history could not be read.' },
      warnings,
      'activity',
    );
    activity = a.events;
    activityNote = a.note;
    // Paths relative to the project; one outside it shows by its folder name only, never as a machine path.
    wts = (await safe(() => worktrees(opts.root), [], warnings, 'worktrees')).map((w) => {
      const r = path.relative(opts.root, w.path);
      return {
        path: r === '' ? '.' : r.startsWith('..') || path.isAbsolute(r) ? `(outside the project) ${path.basename(w.path)}` : r.split(path.sep).join('/'),
        branch: w.branch,
      };
    });
  } else {
    activityNote = 'This folder is not trusted, so the panel runs no git command and the activity map is empty. Trust the folder to see it.';
  }

  const dates = opts.trusted ? await safe(() => readBoardDates(opts.root), undefined, warnings, 'board dates') : undefined;
  const board = buildBoard(briefs, backlog.rows ?? [], now, dates);

  const states = roles.map((r) => ({ role: r.label, state: r.state }));
  let timeline = fromBoard(now, states);
  // The plan the setting names, else the one the CTO keeps in the repository, when it is there.
  const kept = path.join(opts.root, 'board', 'roadmap', 'plan.json');
  const roadmapFile = opts.roadmapFile || ((await readText(kept, 1)) !== null ? kept : undefined);
  let planInput: PlanInput | undefined;
  if (roadmapFile) {
    const label = path.relative(opts.root, roadmapFile).split(path.sep).join('/');
    const plan = await safe(() => readPlan(roadmapFile), undefined, warnings, 'roadmap plan');
    const fromPlanView = plan ? fromPlan(plan.data, plan.text, now, label) : undefined;
    if (fromPlanView && fromPlanView.rows.length) {
      timeline = { ...fromPlanView, daysNote: `From the CTO's dated roadmap plan${str(plan?.data.asOf) ? ' as of ' + str(plan?.data.asOf) : ''}.` };
    } else if (fromPlanView?.order) {
      // The days under the plan's ordered steps are the state files': the days' note says what they hold.
      timeline = { ...timeline, order: fromPlanView.order, note: fromPlanView.note };
    } else if (fromPlanView?.note) {
      timeline = { ...timeline, note: fromPlanView.note };
    } else if (!plan) {
      warnings.push(opts.roadmapFile ? 'The roadmap plan set in atrio.roadmapFile could not be read as JSON.' : 'The roadmap plan at board/roadmap/plan.json could not be read as JSON.');
    }
    if (plan && timeline.order) {
      planInput = { data: plan.data, text: plan.text, file: label, steps: timeline.order.steps, unitLabel: timeline.order.unitLabel };
    }
  }
  const boardText = await readText(path.join(opts.root, 'board', 'BOARD.md'), 256 * 1024);
  timeline.queue = buildQueue({
    now,
    briefs,
    rows: backlog.rows ?? [],
    board,
    backlogFile: 'board/BACKLOG.md',
    inFlightLine: backlog.inFlight?.line,
    plan: planInput,
    spend: boardText !== null ? readBoardSpend(boardText, 'board/BOARD.md') : undefined,
  });

  return {
    ok: true,
    builtAt: now,
    project: {
      name: project.name,
      root: opts.root,
      prefix: project.prefix,
      prefixRead: project.prefixRead,
      version: project.version,
      integrationBranch: project.integrationBranch,
    },
    trusted: opts.trusted,
    roles,
    subprojects,
    needs,
    asks,
    asksRead: desk.read,
    requests,
    keepsList,
    glossary,
    briefs,
    backlog: backlog.items.slice(0, opts.backlogTop),
    backlogTotal: backlog.total,
    backlogAccepted: backlog.accepted,
    board,
    activity,
    activityNote,
    timeline,
    guard: await readGuard(opts.root),
    ceoPage,
    ceoNext: next,
    ceoBlocked,
    ceoRisks,
    worktrees: wts,
    warnings,
  };
}

async function readRequestRecords(root: string, warnings: string[]): Promise<Snapshot['requests']> {
  const at = await fs.promises.lstat(path.join(root, 'board', 'decisions', 'requests')).catch(() => undefined);
  return at?.isDirectory() ? safe(() => readRequests(root), [], warnings, 'requests') : undefined;
}

/**
 * The asks, and the requests their links need. A record or folder that cannot be read leaves a warning. `read` says
 * which list was read, an empty one too.
 */
async function readDeskRecords(root: string, requests: NonNullable<Snapshot['requests']>, warnings: string[]): Promise<{ asks?: Snapshot['asks']; read?: Snapshot['asksRead'] }> {
  const dir = path.join(root, 'board', 'decisions', 'asks');
  const at = await fs.promises.lstat(dir).catch(() => undefined);
  if (at && !at.isDirectory()) {
    warnings.push('board/decisions/asks is not a folder, so the asks are read from the board.');
  }
  const { from, asks, unlisted, older } = await readAsks(root);
  if (unlisted) {
    warnings.push('The folder board/decisions/asks could not be read, so no ask is listed.');
  }
  // With something else where the folder belongs, the board is shown but is not taken as the record of what ended.
  const read = from === 'none' || unlisted || (at && !at.isDirectory()) ? undefined : from;
  if (from === 'none' || (from === 'board' && !asks.length)) {
    return { read };
  }
  const bad = asks.filter((a) => a.state === 'unreadable').length;
  if (bad) {
    warnings.push(`${bad === 1 ? 'One ask\'s record' : `The records of ${bad} asks`} cannot be read; the list says why.`);
  }
  return { asks: { from, asks, requests, older }, read };
}

async function safe<T>(fn: () => Promise<T>, fallback: T, warnings: string[], what: string): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    warnings.push(`The ${what} could not be read: ${(e as Error).message}`);
    return fallback;
  }
}

/** The role windows the panel knows: the three roles, and each named Team Lead with a seat file. */
function roleOrder(seats: Seat[]): { seat: string; kind: RoleKind }[] {
  const order: { seat: string; kind: RoleKind }[] = [
    { seat: 'cto', kind: 'cto' },
    { seat: 'architect', kind: 'architect' },
    { seat: 'tl', kind: 'tl' },
  ];
  for (const s of seats) {
    if (s.kind === 'tl' && s.seat !== 'tl') {
      order.push({ seat: s.seat, kind: 'tl' });
    }
  }
  return order;
}

/** A role and the window its records name: its seat file, else the newest gauge state of its command. */
async function seatWindow(gaugeDir: string, project: ProjectConfig, seats: Seat[], seat: string, kind: RoleKind) {
  const skill = `${project.prefix}-${kind}`;
  const spec = project.roles[skill] ?? { skill, handOffAt: 60, oldtonew: `${skill}-oldtonew` };
  const s = seats.find((x) => x.seat === seat);
  const role: RoleView = {
    seat,
    kind,
    skill: s?.skill ?? skill,
    label: seat === kind ? LABEL[kind] : `${LABEL[kind]} (${seat.slice(3)})`,
    sessionId: s?.sessionId,
    generation: s?.generation,
    claimedAt: s?.claimedAt,
    handOffAt: spec.handOffAt,
    oldtonew: spec.oldtonew,
    activity: 'no seat',
    status: '',
    seatSrc: s?.src,
  };
  // The newest window of the command, never one a seat file or its own state gives to another seat; none for the plain
  // Team Lead where it could be another's.
  role.noWindow = s?.problem ? unreadableSeat(s) : seat === 'tl' && !role.sessionId ? plainTlUnsure(seats) : undefined;
  if (!role.sessionId && !s && !role.noWindow) {
    const g = await newestForRole(gaugeDir, skill, seat, namedSessions(seats));
    if (g) {
      role.sessionId = g.sessionId;
      role.statusSrc = { file: `gauge state ${g.sessionId.slice(0, 8)} (no seat file; the newest state for ${skill})` };
    }
  }
  return { role, spec };
}

/**
 * One role's window as the records name it now, for a message to it: no git, no transcript, no gauge reading of the
 * window. Undefined where the panel knows no such role.
 */
export async function readWindow(root: string, machine: MachinePaths, seat: string): Promise<RoleView | undefined> {
  const project = await readProject(root);
  const seats = await readSeats(root);
  const at = roleOrder(seats).find((x) => x.seat === seat);
  return at && (await seatWindow(machine.gaugeDir, project, seats, at.seat, at.kind)).role;
}

async function readRoles(opts: SnapshotOptions, project: ProjectConfig, seats: Seat[], now: number): Promise<RoleView[]> {
  const out: RoleView[] = [];
  const merging = opts.trusted && (await mergeInFlight(opts.root));
  for (const { seat, kind } of roleOrder(seats)) {
    const { role, spec } = await seatWindow(opts.machine.gaugeDir, project, seats, seat, kind);
    role.state = await readStateFile(opts.root, seat);
    const sessionId = role.sessionId;
    if (sessionId) {
      role.gauge = await readGauge(opts.machine.gaugeDir, sessionId);
      opts.outside?.push(path.join(opts.machine.gaugeDir, `${sessionId}.json`));
      if (opts.readTranscripts) {
        const file = await findTranscript(opts.machine.claudeDir, sessionId);
        if (file) {
          opts.outside?.push(file);
        }
        role.transcript = await readTranscriptView(file, { now, activeMinutes: opts.subAgentActiveMinutes ?? 5, projectRoot: opts.root });
      }
    }
    if (sessionId) {
      // Git is asked only once a hand-over is on record: until then step 2 waits for that anyway.
      if (role.gauge?.handedOff) {
        role.stateCommit = await checkState(opts, spec.stateFile, seat, kind);
      }
      role.mergeInFlight = kind === 'tl' && merging ? true : undefined;
    }
    const a = activityOf(role, now, opts.workingSeconds ?? WORKING_SECONDS);
    role.activity = a.activity;
    role.gaugeNote = a.note;
    role.status = role.noWindow ?? a.status;
    role.statusSrc = a.src ?? role.statusSrc;
    out.push(role);
  }
  return out;
}

/**
 * The seat's state file: the role's `state_file` in .claude/roleopt.json, else board/state/<seat>.md. A named Team
 * Lead seat (tl-<name>) with a file of its own under board/state is read by that one, not by the plain seat's.
 */
async function checkState(opts: SnapshotOptions, named: string | undefined, seat: string, kind: RoleKind): Promise<RoleView['stateCommit']> {
  const own = `board/state/${seat}.md`;
  const file = named && !(seat !== kind && (await exists(path.join(opts.root, 'board', 'state', `${seat}.md`)))) ? named : own;
  return opts.trusted ? stateCommit(opts.root, file, opts.fresh) : { file, status: 'untrusted' };
}

export function activityOf(role: RoleView, now: number, workingSeconds: number): Activity {
  const g = role.gauge;
  const t = role.transcript;
  const last = t?.messages.filter((m) => m.who === 'assistant').slice(-1)[0];
  const stateLine = role.state?.lastEvent;
  const fromRecord = () => {
    if (last) {
      return { status: firstSentence(last.text, 140), src: { file: 'transcript (this machine)' } };
    }
    if (stateLine) {
      return { status: firstSentence(stateLine.text, 140), src: { file: role.state?.file ?? '', line: stateLine.line } };
    }
    return { status: 'No record of its current work.', src: undefined };
  };
  if (!role.sessionId) {
    return { activity: 'no seat', status: 'No seat file names a window for this role.', src: role.seatSrc };
  }
  if (g?.fault) {
    return { activity: 'gauge fault', status: `The gauge reports a fault: ${g.fault.why}.`, src: g.src };
  }
  if (g?.form === 'v2.7') {
    return cycleActivity(role, g, now, workingSeconds, fromRecord);
  }
  if (g?.handedOff) {
    const at = g.handedOffAt ? ` at ${clock(g.handedOffAt)}` : '';
    return { activity: 'handed over', status: `Handed over in place${at}; the compaction comes next.`, src: g.src };
  }
  const boot = g?.seen['session-start'];
  if (g && g.pct === null && boot && now - boot < 15 * 60_000) {
    return { activity: 'booting', status: `The window started at ${clock(boot)} (new, resumed or after a compaction) and has no reading yet.`, src: g.src };
  }
  if (!g) {
    const r = fromRecord();
    return { activity: 'no reading', status: r.status, src: r.src };
  }
  const r = fromRecord();
  return { activity: transcriptActivity(t, now, workingSeconds), status: r.status, src: r.src };
}

export type Activity = { activity: RoleActivity; status: string; src?: RoleView['statusSrc']; note?: string };

/** A boot older than this, with no record of its end, is not taken as a boot in progress. */
export const BOOT_MINUTES = 15;

/**
 * A v2.7 seat's activity: the gauge records its cycle, so the word is the gauge's, not a guess from the seat file and
 * the transcript. Only a window in the 'working' state (or one with no cycle yet) is told apart further, by its
 * transcript, as before. Past the short-step line a Team Lead with live sub-agents is draining them (gate 4 bars new
 * ones until the hand-over).
 *
 * 'booting' is taken only for a boot in progress. While a role's boot gate is off it never runs `booted`, and the
 * gauge ends its boot only at the first reading past the short-step line, so the state can say booting for hours. A
 * boot older than BOOT_MINUTES, or one the gauge has read the window after and whose window is quiet now (the boot's
 * turn has ended), is read by the transcript instead, and the role says the boot's end is not on record.
 */
function cycleActivity(role: RoleView, g: GaugeReading, now: number, workingSeconds: number, fromRecord: () => { status: string; src?: RoleView['statusSrc'] }): Activity {
  const t = role.transcript;
  const lastMove = (to: string) => (g.moves ?? []).filter((x) => x.to === to).pop();
  const since = (to: string) => {
    const m = lastMove(to);
    return m ? ` at ${whenText(m.at, now)}` : '';
  };
  const active = writingNow(t, now, workingSeconds);
  const byTranscript = (note?: string): Activity => {
    const r = fromRecord();
    return { activity: transcriptActivity(t, now, workingSeconds), status: r.status, src: r.src, note };
  };
  switch (g.cycle) {
    case 'handed off': {
      const at = since('handed off') || (g.handedOffAt ? ` at ${whenText(g.handedOffAt, now)}` : '');
      return { activity: 'handed over', status: `Handed over in place${at}; the compaction comes next.`, src: g.src };
    }
    case 'compacting':
      return { activity: 'compacting', status: `Compacting${since('compacting')}; the window boots again as the same role after it.`, src: g.src };
    case 'booting': {
      // The boot's start: the later of the log's newest boot start (a resume during a boot included) and the last
      // session start the gauge saw. With neither, the gauge's last reading bounds it: the boot began at or before it.
      const starts = [g.bootStartedAt, lastMove('booting')?.at, g.seen['session-start']].filter((x): x is number => x !== undefined);
      const known = starts.length ? Math.max(...starts) : undefined;
      const began = known ?? g.readAt;
      const old = began !== undefined && now - began > BOOT_MINUTES * 60_000;
      // A reading after the boot began, in a window now quiet, says the boot's turn has ended. Only the transcript
      // can say the window is quiet: without it, the 15-minute rule alone.
      const seenQuiet = !!t?.found && !active;
      const readSince = known !== undefined && g.readAt !== undefined && !g.staleReading && g.readAt > known + 1000;
      if (began !== undefined && (old || (readSince && seenQuiet))) {
        const at = `${known === undefined ? 'at or before' : 'at'} ${whenText(began, now)} (${agoText(began, now)})`;
        return byTranscript(`booted ${at}; the gauge has no record of the boot ending`);
      }
      return { activity: 'booting', status: `Booting${known !== undefined ? ` at ${whenText(known, now)}` : ''}: the window reads its records and starts again as the role.`, src: g.src };
    }
    case 'warned':
    case 'at the line': {
      const r = fromRecord();
      if (role.kind === 'tl' && t?.found && busy(t.subAgents).length > 0) {
        return { activity: 'draining', status: r.status, src: r.src };
      }
      return { activity: g.cycle === 'warned' ? 'past the short-step line' : 'at the hand-over line', status: r.status, src: r.src };
    }
    default:
      return byTranscript();
  }
}

function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

async function readGuard(root: string): Promise<GuardView | undefined> {
  const settings = await readJson(path.join(root, '.claude', 'settings.json'));
  if (!isRecord(settings)) {
    return undefined;
  }
  const hookInSettings = JSON.stringify(settings.hooks ?? {}).includes('atrio_guard.py');
  const local = await readJson(path.join(root, '.claude', 'settings.local.json'));
  // Only whether the key is set; its value, a machine path, is never kept or shown.
  const interpreterSet = isRecord(local) && isRecord(local.env) && typeof local.env['ATRIO_PY'] === 'string' && local.env['ATRIO_PY'].length > 0;
  return { hookInSettings, interpreterSet, src: { file: '.claude/settings.json' } };
}

