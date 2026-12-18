// The rules behind the reset buttons, kept free of VS Code so the unit tests read them directly. The texts and the
// reasons for each refusal and warning are described in resetSteps.ts.

import { GaugeReading, RoleView } from '../data/types';

export type StepKind = 'prepare' | 'save' | 'safeReset' | 'message';

export interface StepRecord {
  seat: string;
  role: string;
  kind: StepKind;
  text: string;
  sentAt: number;
  via?: string;
  /** waiting: the panel is reading the gauge for the step's record. */
  outcome: 'waiting' | 'recorded' | 'not recorded' | 'no record expected' | 'not sent';
  note: string;
  recordedAt?: number;
}

/**
 * The Prepare step's text. For a v2.7 seat it names the gauge's line and no percent: that gauge's short-step line is a
 * named token amount (board/decisions/2026-12-18-named-context-lines.md). The earlier form keeps its percent text.
 */
export function prepareText(handOffAt: number, gauge?: Pick<GaugeReading, 'form'>): string {
  if (gauge?.form === 'v2.7') {
    return (
      'Manual short-step notice from the CEO (the ATRIO panel in VS Code): from here, act as past your short-step line. ' +
      'Start no long step and no big parallel reads. Finish the step in hand.'
    );
  }
  return (
    `Manual ${handOffAt - 5}% step from the CEO (the ATRIO panel in VS Code): start no long step and no big parallel reads ` +
    `from here, as at your ${handOffAt - 5}% line. Finish the step in hand.`
  );
}

export function saveText(oldtonew: string): string {
  return `/${oldtonew}`;
}

export const SAFE_RESET_TEXT = '/compact';

/** Sub-agents the role's transcript shows still running (the Team Lead's workers and reviewers). */
export function liveSubAgents(role: RoleView): string[] {
  return (role.transcript?.subAgents ?? []).map((a) => `${a.kind}: ${a.title}`);
}

/** Why a step may not run now, or undefined when it may. Pure, so the tests read it directly. */
export function refusal(kind: StepKind, role: RoleView, safeResetOn: boolean): string | undefined {
  if (!role.sessionId) {
    return `No seat file names a window for the ${role.label}, so the panel cannot tell which window would take it.`;
  }
  if (kind === 'safeReset') {
    if (!safeResetOn) {
      return 'Safe reset is experimental and off. Turn on atrio.experimental.safeReset to use it; its settings text says what is not yet proven.';
    }
    if (!role.gauge) {
      return `The gauge has no state for the ${role.label} window, so no hand-over is on record. Use Save before reset first.`;
    }
    if (!role.gauge.handedOff) {
      return `The gauge shows no hand-over for the ${role.label} window since its last compaction. Use Save before reset first, and wait for its record.`;
    }
  }
  return undefined;
}

/** Warnings the CEO reads and accepts before the step goes. Pure. */
export function warnings(kind: StepKind, role: RoleView): string[] {
  const out: string[] = [];
  const subs = liveSubAgents(role);
  if (role.activity === 'working') {
    out.push(`The ${role.label} window is working now. Claude Code holds a typed line until the turn in hand ends, so it runs after that.`);
  }
  if (kind === 'save' && role.gauge?.handedOff) {
    out.push(`The gauge already shows a hand-over for this window (it has not compacted since). Saving again writes a second hand-over.`);
  }
  if ((kind === 'save' || kind === 'safeReset') && subs.length) {
    out.push(`${subs.length} sub-agent${subs.length > 1 ? 's' : ''} still run${subs.length > 1 ? '' : 's'} from this window: ${subs.slice(0, 4).join('; ')}. Their results arrive after the ${kind === 'save' ? 'hand-over' : 'compaction'}.`);
  }
  if (kind === 'safeReset') {
    out.push('Experimental: a compaction started by hand is expected to run the same hooks as the automatic one, but this is not yet proven on Windows.');
  }
  return out;
}


export function label(kind: StepKind, title = false): string {
  const t = { prepare: 'prepare to reset', save: 'save before reset', safeReset: 'safe reset', message: 'message' }[kind];
  return title ? t[0].toUpperCase() + t.slice(1) : t;
}
