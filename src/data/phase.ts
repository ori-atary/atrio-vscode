// What one tool call was, as a class of work, and from the latest of them the phase a sub-agent is in. A shell call is
// classed from its command (commands.ts); only the class leaves here. A phase is inferred, save 'quiet', which is the
// fact of no write for ten minutes: a long test run is quiet too, so it says nothing of being stuck.

import { CommandClass, classifyCommand } from './commands';
import { str } from './fsutil';
import { AgentPhase } from './types';

export const QUIET_MS = 10 * 60_000;

/**
 * Those counted as at work. A quiet one is still listed, as quiet: it may be in a long test run, and it may be dead,
 * its window closed with no end on record, so it is not said to be at work.
 */
export function busy<T extends { phase?: AgentPhase }>(subs: readonly T[]): T[] {
  return subs.filter((a) => a.phase !== 'quiet');
}

export type Act = 'read' | 'search' | 'edit' | 'test' | 'commit' | 'build' | 'report' | 'agent' | 'command' | 'other';

export function actOf(name: string, input: Record<string, unknown>): { act: Act; shell?: CommandClass } {
  switch (name) {
    case 'Bash':
    case 'PowerShell': {
      const shell = classifyCommand(str(input.command) ?? '', name === 'PowerShell');
      return { act: shell.kind === 'other' ? 'command' : shell.kind, shell };
    }
    case 'Read':
    case 'WebFetch':
    case 'WebSearch':
      return { act: 'read' };
    case 'Grep':
    case 'Glob':
      return { act: 'search' };
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return { act: 'edit' };
    case 'SendMessage':
      return { act: 'report' };
    case 'Agent':
    case 'Task':
      return { act: 'agent' };
    default:
      return { act: 'other' };
  }
}

/** How many calls back a change to a file still says the sub-agent is building while it reads. */
const BUILD_REACH = 5;
const PLAIN_END = 3;
const SAYS = new Set<Act>(['read', 'search', 'edit', 'test', 'commit', 'build', 'report']);

/**
 * The phase from the calls, oldest first. The latest call that says something decides a test run, a commit or a
 * report; otherwise a change or a build among the last few since then is building, else reading. `reported`: its last
 * words ended its turn, with no call after them.
 */
export function phaseOf(acts: readonly Act[], reported: boolean): AgentPhase | undefined {
  if (reported) {
    return 'reporting';
  }
  // Several plain commands after a test run or a commit: it is on to something the record does not name.
  const lastSaid = acts.reduce((at, a, i) => (SAYS.has(a) ? i : at), -1);
  const moved = acts.length - 1 - lastSaid >= PLAIN_END && (acts[lastSaid] === 'test' || acts[lastSaid] === 'commit');
  if (moved) {
    return undefined;
  }
  const said = acts.filter((a) => SAYS.has(a));
  const last = said[said.length - 1];
  if (!last) {
    return undefined;
  }
  if (last === 'test' || last === 'commit' || last === 'report') {
    return last === 'test' ? 'testing' : last === 'commit' ? 'committing' : 'reporting';
  }
  const recent = said.slice(-BUILD_REACH);
  const from = Math.max(recent.lastIndexOf('test'), recent.lastIndexOf('commit'), recent.lastIndexOf('report')) + 1;
  return recent.slice(from).some((a) => a === 'edit' || a === 'build') ? 'building' : 'reading';
}
