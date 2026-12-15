// Finds an ATRIO project and reads its configuration: the role keys and lines from .claude/roleopt.json, the
// integration branch from .claude/atrio.json, the standard's version. Read-only.

import * as path from 'path';
import { exists, isRecord, num, readJson, readText, str } from './fsutil';

export interface RoleSpec {
  skill: string;
  handOffAt: number;
  oldtonew: string;
}

export interface ProjectConfig {
  root: string;
  name: string;
  /** The `<p>` of `/<p>-cto`. */
  prefix: string;
  roles: Record<string, RoleSpec>;
  integrationBranch: string;
  version?: string;
  warnings: string[];
}

export const MARKERS = ['.claude/roleopt.json', '.claude/atrio.json', 'board/BACKLOG.md'];

export async function isProject(root: string): Promise<boolean> {
  for (const m of MARKERS) {
    if (await exists(path.join(root, ...m.split('/')))) {
      return true;
    }
  }
  return false;
}

const KINDS = ['cto', 'architect', 'tl'];

export async function readProject(root: string): Promise<ProjectConfig> {
  const warnings: string[] = [];
  const roleopt = await readJson(path.join(root, '.claude', 'roleopt.json'));
  const atrio = await readJson(path.join(root, '.claude', 'atrio.json'));
  const roles: Record<string, RoleSpec> = {};
  if (isRecord(roleopt) && isRecord(roleopt.roles)) {
    for (const [skill, spec] of Object.entries(roleopt.roles)) {
      const s = isRecord(spec) ? spec : {};
      roles[skill] = {
        skill,
        handOffAt: num(s.hand_off_at) ?? 60,
        oldtonew: str(s.oldtonew) ?? `${skill}-oldtonew`,
      };
    }
  } else {
    warnings.push('No readable .claude/roleopt.json: the role keys and hand-over lines are the defaults (60 %).');
  }
  let prefix = '';
  for (const skill of Object.keys(roles)) {
    const m = /^(.*)-(cto|architect|tl)$/.exec(skill);
    if (m) {
      prefix = m[1];
      break;
    }
  }
  if (!prefix && isRecord(atrio) && isRecord(atrio.write_allowlist)) {
    for (const key of Object.keys(atrio.write_allowlist)) {
      const m = /^(.*)-(cto|architect|tl)$/.exec(key);
      if (m) {
        prefix = m[1];
        break;
      }
    }
  }
  if (!prefix) {
    prefix = 'atrio';
  }
  for (const kind of KINDS) {
    const skill = `${prefix}-${kind}`;
    if (!roles[skill]) {
      roles[skill] = { skill, handOffAt: 60, oldtonew: `${skill}-oldtonew` };
    }
  }
  const integrationBranch = (isRecord(atrio) && str(atrio.integration_branch)) || 'main';
  return {
    root,
    name: path.basename(root),
    prefix,
    roles,
    integrationBranch: /^[A-Za-z0-9._/-]+$/.test(integrationBranch) ? integrationBranch : 'main',
    version: await standardVersion(root),
    warnings,
  };
}

async function standardVersion(root: string): Promise<string | undefined> {
  const text = await readText(path.join(root, 'skills', 'atrio', 'STANDARD.md'), 16 * 1024);
  if (!text) {
    return undefined;
  }
  const head = text.split(/\r?\n/).find((l) => /^#\s/.test(l)) ?? '';
  const m = /\bv(\d+\.\d+(?:\.\d+)?)\b/.exec(head) ?? /\bversion\s+(\d+\.\d+(?:\.\d+)?)\b/i.exec(head);
  return m ? m[1] : undefined;
}

export function seatKind(seat: string): 'cto' | 'architect' | 'tl' | undefined {
  if (seat === 'cto' || seat === 'architect' || seat === 'tl') {
    return seat;
  }
  return /^tl-[a-z][a-z0-9]{0,15}$/.test(seat) ? 'tl' : undefined;
}
