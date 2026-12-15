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
    capacity: cap ? { window: num(cap.window), compactsAt: num(cap.compacts_at), source: str(cap.source) } : undefined,
    handedOff: data.handed_off === true,
    handedOffAt: handedOffAt === undefined ? undefined : handedOffAt * 1000,
    fired: Array.isArray(data.fired) ? data.fired.filter((x): x is string => typeof x === 'string') : [],
    alarm: data.alarm === true,
    seen,
    fault: lastFault && str(lastFault.why) ? { at: (num(lastFault.at) ?? 0) * 1000 || undefined, why: str(lastFault.why) as string } : undefined,
    src: { file: label },
  };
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
    const data = await readJson(path.join(gaugeDir, `${g.sessionId}.json`));
    if (isRecord(data) && str(data.role) === skill) {
      return { ...g, role: skill };
    }
  }
  return undefined;
}

