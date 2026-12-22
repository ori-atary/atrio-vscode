// The context gauge's per-session state (skills/compaction-roleopt/roleopt_gauge.py). One JSON file per session in
// the gauge's state folder, outside the project. Read-only: the gauge holds a lock while it writes, and this reader
// never takes it, so a read during a write may see the old file or none; the next poll sees the new one.
//
// Two forms are read, and each reading says which it is. The earlier (0.2-era) gauge keeps `pct`, `capacity`,
// `handed_off` and `fired`, and its lines are percents from the project's roleopt.json `hand_off_at`. The v2.7 gauge
// keeps named lines in tokens (`lines`: warning, hand_over, compaction, setting, gap), the reading in tokens
// (`reading.used`), a cycle state (`cycle`), and appends every move to an event log beside the state file.

import * as os from 'os';
import * as path from 'path';
import { isRecord, listDir, num, readJson, readTail, statOrNull, str } from './fsutil';
import { GaugeCycle, GaugeMove, GaugeReading } from './types';

export interface MachinePaths {
  claudeDir: string;
  gaugeDir: string;
}

export function machinePaths(opts: { claudeConfigDir?: string; gaugeStateDir?: string; env?: NodeJS.ProcessEnv }): MachinePaths {
  const env = opts.env ?? process.env;
  const claudeDir = opts.claudeConfigDir || env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const gaugeDir = opts.gaugeStateDir || env.ROLEOPT_STATE_DIR || path.join(claudeDir, 'roleopt-state');
  return { claudeDir, gaugeDir };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A time as the views say it, in local time: "15:49" today, "18 Dec 15:49" on an earlier day. */
export function whenText(ms: number, now: number): string {
  const d = new Date(ms);
  const n = new Date(now);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const today = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return today ? hm : `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === n.getFullYear() ? '' : ' ' + d.getFullYear()} ${hm}`;
}

/** How long ago, roughly: "40 s ago", "12 min ago", "7 h ago", "2 d ago". */
export function agoText(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) {
    return `${s} s ago`;
  }
  if (s < 3600) {
    return `${Math.round(s / 60)} min ago`;
  }
  if (s < 2 * 86400) {
    return `${Math.round(s / 3600)} h ago`;
  }
  return `${Math.round(s / 86400)} d ago`;
}

/** The cycle's states (roleopt_gauge.py CYCLE). */
export const CYCLE: readonly GaugeCycle[] = ['working', 'warned', 'at the line', 'handed off', 'compacting', 'booting'];

/** The event log's file name after the session id (roleopt_gauge.py EVENTS_SUFFIX). */
export const EVENTS_SUFFIX = '.events.jsonl';

/** How much of the event log's end is read: the moves shown are the last few, and a log grows all session. */
export const EVENTS_TAIL_BYTES = 64 * 1024;

/** The moves kept for the views, the newest. */
export const MAX_MOVES = 8;

function isCycle(v: unknown): v is GaugeCycle {
  return typeof v === 'string' && (CYCLE as readonly string[]).includes(v);
}

/**
 * Which gauge wrote a state. The v2.7 gauge writes `lines` (tokens) at every reading and `cycle` from the first
 * boot it sees; the earlier gauge writes neither, and keeps `pct`. A v2.7 state may still hold an old `pct` only until
 * its first reading, which removes it, so the v2.7 keys decide.
 */
export function gaugeForm(data: Record<string, unknown>): 'v2.7' | 'earlier' {
  const lines = isRecord(data.lines) ? data.lines : undefined;
  return (lines && num(lines.hand_over) !== undefined) || isCycle(data.cycle) ? 'v2.7' : 'earlier';
}

export function parseGauge(data: unknown, label: string): GaugeReading | undefined {
  if (!isRecord(data)) {
    return undefined;
  }
  const form = gaugeForm(data);
  const reading = isRecord(data.reading) ? data.reading : {};
  const cap = isRecord(data.capacity) ? data.capacity : undefined;
  const seenRaw = isRecord(data.seen) ? data.seen : {};
  const seen: Record<string, number> = {};
  for (const [k, v] of Object.entries(seenRaw)) {
    const n = num(v);
    if (n !== undefined) {
      seen[k] = n * 1000;
    }
  }
  const lastFault = isRecord(data.last_fault) ? data.last_fault : undefined;
  const pct = num(data.pct);
  const readAt = num(reading.at);
  const handedOffAt = num(data.handed_off_at);
  if (form === 'v2.7') {
    const ln = isRecord(data.lines) ? data.lines : {};
    const tokens = (v: unknown) => {
      const n = num(v);
      return n !== undefined && n > 0 ? Math.round(n) : undefined;
    };
    const cycle = isCycle(data.cycle) ? data.cycle : undefined;
    const pc = seen['pre-compact'];
    const readMs = readAt === undefined ? undefined : readAt * 1000;
    // The gauge keeps its last reading through a compaction: while compacting, and while booting after one until a
    // hook reads again, that reading is the old context's. A reading is stale only when it is older than the last
    // compaction: a resume keeps the context, and an older compaction still in `seen` says nothing about it.
    const stale = cycle === 'compacting' || (cycle === 'booting' && readMs !== undefined && pc !== undefined && readMs < pc);
    return {
      form,
      pct: null,
      readAt: readMs,
      usedTokens: num(reading.used),
      capacity: cap ? { window: num(cap.window), source: str(cap.source), note: str(cap.note) } : undefined,
      // The flag as the gauge keeps it, from `handed-off` until the next session start, as in the earlier form: the
      // steps' rules read it. The activity reads the cycle instead.
      handedOff: data.handed_off === true,
      handedOffAt: handedOffAt === undefined ? undefined : handedOffAt * 1000,
      fired: Array.isArray(data.fired) ? data.fired.filter((x): x is string => typeof x === 'string') : [],
      alarm: data.alarm === true,
      seen,
      fault: openFault(lastFault, readAt, data.fault_sig),
      src: { file: label },
      lines: {
        warning: tokens(ln.warning),
        handOver: tokens(ln.hand_over),
        compaction: tokens(ln.compaction),
        setting: tokens(ln.setting),
        gap: tokens(ln.gap),
        belowFloor: ln.below_floor === true,
      },
      cycle,
      staleReading: stale || undefined,
    };
  }
  return {
    form,
    pct: pct === undefined ? null : Math.max(0, Math.min(100, pct)),
    readAt: readAt === undefined ? undefined : readAt * 1000,
    usedTokens: num(reading.used),
    capacity: cap ? { window: num(cap.window), compactsAt: num(cap.compacts_at), source: str(cap.source), note: str(cap.note) } : undefined,
    handedOff: data.handed_off === true,
    handedOffAt: handedOffAt === undefined ? undefined : handedOffAt * 1000,
    fired: Array.isArray(data.fired) ? data.fired.filter((x): x is string => typeof x === 'string') : [],
    alarm: data.alarm === true,
    seen,
    fault: openFault(lastFault, readAt, data.fault_sig),
    src: { file: label },
  };
}

/**
 * The gauge's last fault, only while it is unresolved, by the gauge's own rule (roleopt_gauge.py status): a fault
 * stands while its signature is set or no reading is newer than it. A good reading clears the signature.
 */
function openFault(f: Record<string, unknown> | undefined, readAtSec: number | undefined, sig: unknown): GaugeReading['fault'] {
  const why = f ? str(f.why) : undefined;
  if (!f || !why) {
    return undefined;
  }
  const at = num(f.at) ?? 0;
  const newer = readAtSec !== undefined && readAtSec > at;
  if (newer && !(typeof sig === 'string' && sig)) {
    return undefined;
  }
  return { at: at * 1000 || undefined, why };
}

export async function readGauge(gaugeDir: string, sessionId: string): Promise<GaugeReading | undefined> {
  if (!/^[A-Za-z0-9-]{8,80}$/.test(sessionId)) {
    return undefined;
  }
  const file = path.join(gaugeDir, `${sessionId}.json`);
  const g = parseGauge(await readJson(file), `gauge state ${sessionId.slice(0, 8)}`);
  if (g?.form === 'v2.7') {
    const log = await readMoves(path.join(gaugeDir, `${sessionId}${EVENTS_SUFFIX}`));
    g.moves = log.moves;
    g.movesNote = log.note;
    g.bootStartedAt = log.bootStart;
    g.eventsSrc = { file: `gauge event log ${sessionId.slice(0, 8)}` };
  }
  return g;
}

/**
 * The cycle's last moves from a session's event log (roleopt_gauge.py _append: one JSON object a line, with at, event,
 * from, to, reading and lines). Only the log's end is read, so the first line of that end may be cut and is dropped;
 * a line cut short by a write in progress, or any line that is not an event, is skipped and counted, never the whole
 * read. A move is an event whose state differs from the one before it; a gate's refusal or a boot's step changes no
 * state and is left out, as is the gauge's own `unexpected` line, which repeats the move it follows.
 */
export async function readMoves(file: string, maxBytes = EVENTS_TAIL_BYTES): Promise<{ moves: GaugeMove[]; note?: string; bootStart?: number }> {
  const tail = await readTail(file, maxBytes);
  if (!tail) {
    return { moves: [], note: 'No event log for this session yet.' };
  }
  const moves: GaugeMove[] = [];
  let bad = 0;
  let bootStart: number | undefined;
  for (const raw of tail.text.split(/\r?\n/)) {
    if (!raw.trim()) {
      continue;
    }
    let o: unknown;
    try {
      o = JSON.parse(raw);
    } catch {
      bad++;
      continue;
    }
    if (!isRecord(o) || typeof o.event !== 'string') {
      bad++;
      continue;
    }
    const at = typeof o.at === 'string' ? Date.parse(o.at) : NaN;
    // The boot's start as roleopt_gauge.py boot_log takes it: the newest boot or session-start into booting, a resume
    // during a boot (booting to booting) included, though that is no move.
    if (o.to === 'booting' && (o.event === 'boot' || o.event === 'session-start') && Number.isFinite(at)) {
      bootStart = at;
    }
    if (o.event === 'unexpected' || !isCycle(o.to) || o.from === o.to || !Number.isFinite(at)) {
      continue;
    }
    moves.push({ at, event: o.event.slice(0, 40), from: isCycle(o.from) ? o.from : undefined, to: o.to, reading: num(o.reading) });
  }
  const notes: string[] = [];
  if (tail.size > maxBytes) {
    notes.push('Read from the end of a long log.');
  }
  if (bad) {
    notes.push(`${bad} line${bad === 1 ? '' : 's'} of the log could not be read and ${bad === 1 ? 'was' : 'were'} skipped.`);
  }
  return { moves: moves.slice(-MAX_MOVES), note: notes.length ? notes.join(' ') : undefined, bootStart };
}

export interface GaugeFile {
  sessionId: string;
  role?: string;
  mtimeMs: number;
}

/**
 * The newest gauge state for a role skill, for a role with no seat file. Never one of the `taken` sessions, nor a state
 * that names another seat than `seat`; a state with no seat (an older gauge) is judged by its role alone.
 */
export async function newestForRole(gaugeDir: string, skill: string, seat?: string, taken: ReadonlySet<string> = new Set(), limit = 50): Promise<GaugeFile | undefined> {
  const names = (await listDir(gaugeDir)).filter((n) => /^[A-Za-z0-9-]{8,80}\.json$/.test(n) && !taken.has(n.slice(0, -5)));
  const stats: GaugeFile[] = [];
  for (const n of names) {
    const st = await statOrNull(path.join(gaugeDir, n));
    if (st?.isFile()) {
      stats.push({ sessionId: n.slice(0, -5), mtimeMs: st.mtimeMs });
    }
  }
  stats.sort((a, b) => b.mtimeMs - a.mtimeMs);
  for (const g of stats.slice(0, limit)) {
    const file = path.join(gaugeDir, `${g.sessionId}.json`);
    // The gauge folder holds every session on the machine, so a file's role and seat are read once per change, not per poll.
    let role = roleCache.get(file);
    if (!role || role.mtimeMs !== g.mtimeMs) {
      const data = await readJson(file);
      role = { mtimeMs: g.mtimeMs, role: isRecord(data) ? str(data.role) : undefined, seat: isRecord(data) ? str(data.seat) : undefined };
      if (roleCache.size >= 2000) {
        roleCache.clear();
      }
      roleCache.set(file, role);
    }
    if (role.role === skill && (!seat || !role.seat || role.seat === seat)) {
      return { ...g, role: skill };
    }
  }
  return undefined;
}

const roleCache = new Map<string, { mtimeMs: number; role: string | undefined; seat: string | undefined }>();

