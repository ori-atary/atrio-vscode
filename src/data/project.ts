// Finds an ATRIO project and reads its configuration: the role keys and lines from .claude/roleopt.json, the
// integration branch from .claude/atrio.json, the standard's version. Read-only.

import * as path from 'path';
import { exists, isRecord, listDir, num, readJson, readText, statOrNull, str } from './fsutil';

export interface RoleSpec {
  skill: string;
  handOffAt: number;
  oldtonew: string;
  /** The role's `state_file` key, as written. */
  stateFile?: string;
}

export interface ProjectConfig {
  root: string;
  name: string;
  /** The `<p>` of `/<p>-cto`. */
  prefix: string;
  /** Whether the project's records give the prefix; false where it is the fallback. */
  prefixRead: boolean;
  roles: Record<string, RoleSpec>;
  integrationBranch: string;
  version?: string;
  warnings: string[];
}

export const MARKERS = ['.claude/roleopt.json', '.claude/atrio.json', 'board/BACKLOG.md'];

const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;

/** A branch name that git takes as a name and never as an option or a range. */
export function safeBranch(name: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(name) && !name.includes('..') && !name.includes('//') && !name.endsWith('/') && !name.endsWith('.lock');
}

export async function isProject(root: string): Promise<boolean> {
  for (const m of MARKERS) {
    if (await exists(path.join(root, ...m.split('/')))) {
      return true;
    }
  }
  return false;
}

const SKIP_BELOW = new Set(['node_modules', 'dist', 'out', 'build', 'target', 'vendor']);
const MAX_BELOW = 200;

/**
 * The folders one level below `dir` that hold an ATRIO project, in name order: for a window opened on a folder
 * above the project. Hidden folders and build folders are skipped, and a folder with very many entries is read only
 * up to a limit, so a home folder opened by mistake stays quick.
 */
export async function projectsBelow(dir: string): Promise<string[]> {
  const names = (await listDir(dir)).filter((n) => !n.startsWith('.') && !SKIP_BELOW.has(n)).sort().slice(0, MAX_BELOW);
  const out: string[] = [];
  for (const n of names) {
    const p = path.join(dir, n);
    if ((await statOrNull(p))?.isDirectory() && (await isProject(p))) {
      out.push(p);
    }
  }
  return out;
}

const KINDS = ['cto', 'architect', 'tl'];

export async function readProject(root: string): Promise<ProjectConfig> {
  const warnings: string[] = [];
  const roleopt = await readJson(path.join(root, '.claude', 'roleopt.json'));
  const atrio = await readJson(path.join(root, '.claude', 'atrio.json'));
  const roles: Record<string, RoleSpec> = {};
  if (isRecord(roleopt) && isRecord(roleopt.roles)) {
    for (const [skill, spec] of Object.entries(roleopt.roles)) {
      if (!SKILL_NAME.test(skill)) {
        warnings.push('.claude/roleopt.json: a role key that is not a plain skill name was left out.');
        continue;
      }
      const s = isRecord(spec) ? spec : {};
      // The skill name is typed after a '/', so only a plain skill name is taken from the file.
      const named = str(s.oldtonew);
      const oldtonew = named && SKILL_NAME.test(named) ? named : `${skill}-oldtonew`;
      if (named && oldtonew !== named) {
        warnings.push(`.claude/roleopt.json: the oldtonew name for ${skill} is not a plain skill name, so the default ${oldtonew} is used.`);
      }
      const line = num(s.hand_off_at);
      roles[skill] = {
        skill,
        handOffAt: line !== undefined && line >= 10 && line <= 95 ? Math.round(line) : 60,
        oldtonew,
        stateFile: str(s.state_file)?.trim() || undefined,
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
  const prefixRead = !!prefix;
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
    prefixRead,
    roles,
    integrationBranch: safeBranch(integrationBranch) ? integrationBranch : 'main',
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
