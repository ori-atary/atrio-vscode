// The seat files (docs/seat-files.md): which session holds each role seat. Read-only; the gauge writes them.

import * as path from 'path';
import { isRecord, listDir, num, readJson, rel, str } from './fsutil';
import { seatKind } from './project';
import { Source } from './types';

export interface Seat {
  seat: string;
  kind: 'cto' | 'architect' | 'tl';
  skill?: string;
  sessionId?: string;
  generation?: number;
  claimedAt?: string;
  replaced: string[];
  /** Why the file could not be used, when it could not. */
  problem?: string;
  src: Source;
}

export function seatsDir(root: string): string {
  return path.join(root, '.claude', 'atrio', 'seats');
}

/** The sessions a seat file names, as its holder or as replaced: a role with no seat file never takes one of them. */
export function namedSessions(seats: Seat[]): Set<string> {
  return new Set(seats.flatMap((s) => (s.sessionId ? [s.sessionId, ...s.replaced] : s.replaced)));
}

/**
 * Why the plain Team Lead, with no window named for it, may not take the newest one of its command either; undefined
 * when it may. A named Team Lead runs the same command, and a newer window could be one of its own that no file ties
 * to it: an empty card is better than a wrong one.
 */
export function plainTlUnsure(seats: Seat[]): string | undefined {
  const broken = seats.find((s) => s.problem);
  const why = broken
    ? `a seat file that cannot be read (${broken.src.file})`
    : seats.some((s) => s.kind === 'tl' && s.seat !== 'tl')
      ? "a named Team Lead's seat file here"
      : undefined;
  return why && `No seat file names this Team Lead's window, and with ${why} the panel cannot tell which other window is its own, so it shows none.`;
}

/** What the card of a seat says when its own file cannot be read. */
export function unreadableSeat(seat: Seat): string {
  return `The seat file ${seat.src.file} cannot be read (${seat.problem}), so it names no window for this role.`;
}

export async function readSeats(root: string): Promise<Seat[]> {
  const dir = seatsDir(root);
  const out: Seat[] = [];
  for (const name of (await listDir(dir)).sort()) {
    const m = /^(.+)\.json$/.exec(name);
    const kind = m ? seatKind(m[1]) : undefined;
    if (!m || !kind) {
      continue;
    }
    const file = path.join(dir, name);
    const data = await readJson(file, 64 * 1024);
    const src: Source = { file: rel(root, file) };
    if (!isRecord(data)) {
      out.push({ seat: m[1], kind, replaced: [], problem: 'not a JSON object', src });
      continue;
    }
    const sid = str(data.session_id);
    const listed: unknown[] = Array.isArray(data.replaced) ? data.replaced : [];
    const replaced = listed.filter((x): x is string => typeof x === 'string');
    const valid = sid !== undefined && /^[A-Za-z0-9-]{8,80}$/.test(sid);
    // As docs/seat-files.md in ATRIO has it: without a session id, or with a `replaced` that is not a list of strings,
    // the file cannot be read. It then names no holder, but the ids it does hold are still not for another role to take.
    const problem = sid === undefined
      ? 'no session_id'
      : !valid
        ? 'its session_id is not a session id'
        : data.replaced !== undefined && (!Array.isArray(data.replaced) || replaced.length !== listed.length)
          ? 'its replaced is not a list of session ids'
          : undefined;
    out.push({
      seat: m[1],
      kind,
      skill: str(data.skill),
      sessionId: problem ? undefined : sid,
      generation: num(data.generation),
      claimedAt: str(data.claimed_at),
      replaced: problem && valid ? [sid, ...replaced] : replaced,
      problem,
      src,
    });
  }
  return out;
}
