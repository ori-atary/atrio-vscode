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
  const why = seats.some((s) => s.kind === 'tl' && s.seat !== 'tl')
    ? "a named Team Lead's seat file here"
    : seats.some((s) => !s.sessionId)
      ? 'a seat file that cannot be read'
      : undefined;
  return why && `No seat file names this Team Lead's window, and with ${why} the panel cannot tell which other window is its own, so it shows none.`;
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
    const replaced = Array.isArray(data.replaced) ? data.replaced.filter((x): x is string => typeof x === 'string') : [];
    out.push({
      seat: m[1],
      kind,
      skill: str(data.skill),
      sessionId: sid && /^[A-Za-z0-9-]{8,80}$/.test(sid) ? sid : undefined,
      generation: num(data.generation),
      claimedAt: str(data.claimed_at),
      replaced,
      problem: sid ? undefined : 'no session_id',
      src,
    });
  }
  return out;
}
