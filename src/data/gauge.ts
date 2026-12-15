// The context gauge's per-session state (skills/compaction-roleopt/roleopt_gauge.py). One JSON file per session in
// the gauge's state folder, outside the project. Read-only: the gauge holds a lock while it writes, and this reader
// never takes it, so a read during a write may see the old file or none; the next poll sees the new one.

import * as os from 'os';
import * as path from 'path';
import { isRecord, listDir, num, readJson, statOrNull, str } from './fsutil';
import { GaugeReading } from './types';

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

export function parseGauge(data: unknown, label: string): GaugeReading | undefined {
  if (!isRecord(data)) {
    return undefined;
  }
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
  return {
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
  return parseGauge(await readJson(file), `gauge state ${sessionId.slice(0, 8)}`);
}

export interface GaugeFile {
  sessionId: string;
  role?: string;
  mtimeMs: number;
}

/** The newest gauge state files for a role skill, for a role with no seat file. */
export async function newestForRole(gaugeDir: string, skill: string, limit = 50): Promise<GaugeFile | undefined> {
  const names = (await listDir(gaugeDir)).filter((n) => /^[A-Za-z0-9-]{8,80}\.json$/.test(n));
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
    // The gauge folder holds every session on the machine, so a file's role is read once per change, not per poll.
    let role = roleCache.get(file);
    if (!role || role.mtimeMs !== g.mtimeMs) {
      const data = await readJson(file);
      role = { mtimeMs: g.mtimeMs, role: isRecord(data) ? str(data.role) : undefined };
      if (roleCache.size >= 2000) {
        roleCache.clear();
      }
      roleCache.set(file, role);
    }
    if (role.role === skill) {
      return { ...g, role: skill };
    }
  }
  return undefined;
}

const roleCache = new Map<string, { mtimeMs: number; role: string | undefined }>();

