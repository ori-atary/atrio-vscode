// The compact-roleopt steps on each role (docs/plans/2026-12-22-hand-over-steps.md). Each gives the CEO's manual
// version of a step the gauge would otherwise trigger at its line (STANDARD §8), in order, and a step is ticked only
// on a record (stepRules.ts, stepStates):
//
//   1 Prepare to reset   the short-step notice by hand: start no long step. Done when the window's transcript shows the
//                        notice and the turn after it ended, or the gauge gave its own notice. Where the transcript
//                        cannot be read, the CEO may confirm it: the one thing the panel remembers.
//   2 Save before reset  /<role>-oldtonew. That skill ends by running the gauge's `handed-off <sid8>`, so the gauge's
//                        state shows whether it ran; git shows whether the role's state file is committed and pushed.
//   3 Compact            /compact, after step 2 only. A compaction the CEO starts by hand goes through the same
//                        PreCompact and SessionStart hooks as the automatic one in Claude Code's documentation, but no
//                        real run has proven it, so the button says so.
//
// The panel never claims a step worked: it reports what was delivered, and later what the records show, or that
// nothing was recorded in the time it waited. It runs no git write and no push.

import * as vscode from 'vscode';
import { RoleView, Snapshot } from '../data/types';
import type { Confirmation, StepEvidence, StepKind, StepRecord, StepStates } from './stepRules';
import { COMPACT_TEXT, considerations, holdNotice, label, prepareText, refusal, saveText, stepStates, warnings } from './stepRules';
export type { StepKind, StepRecord } from './stepRules';
import { PanelModel } from '../model';
import { DeliveryMode, readSettings } from '../settings';
import { evidenceFor, readingWords } from '../views/viewModel';
import { Deliverer, DeliveryResult } from './deliver';

const WATCH_MS = 20 * 60 * 1000;
const CONFIRMED_KEY = 'atrio.confirmedPrepare';

/**
 * The gauge's evidence of a compaction after `since`: its PreCompact hook ran, then a SessionStart, and the
 * hand-over mark was cleared (the gauge clears it only on SessionStart after a compaction, not after a resume).
 */
export function compactedSince(g: NonNullable<RoleView['gauge']>, since: number): boolean {
  const pre = g.seen['pre-compact'] ?? 0;
  const start = g.seen['session-start'] ?? 0;
  return pre >= since - 1000 && start >= pre && !g.handedOff;
}

export class ResetSteps implements vscode.Disposable {
  private readonly records: StepRecord[] = [];
  private readonly changed = new vscode.EventEmitter<StepRecord[]>();
  readonly onDidChange = this.changed.event;
  private readonly sub: vscode.Disposable;

  constructor(
    private readonly model: PanelModel,
    private readonly deliverer: Deliverer,
    private readonly log: vscode.OutputChannel,
    private readonly state: vscode.Memento,
  ) {
    this.sub = model.onDidChange((s) => this.check(s));
  }

  /** While a step waits for its record, a minute's timer makes sure "not recorded" comes even if nothing changes. */
  private watchTimer: NodeJS.Timeout | undefined;

  private watch(): void {
    const waiting = this.records.some((r) => r.outcome === 'waiting');
    if (waiting && !this.watchTimer) {
      this.watchTimer = setInterval(() => {
        const snap = this.model.snapshot;
        if (snap) {
          this.check(snap);
        }
      }, 60_000);
    } else if (!waiting && this.watchTimer) {
      clearInterval(this.watchTimer);
      this.watchTimer = undefined;
    }
  }

  /** How many steps were refused; for tests and the log. */
  refusals = 0;

  get history(): StepRecord[] {
    return [...this.records];
  }

  /** The CEO's confirmations of step 1, by seat, kept for this workspace across a reload. */
  get confirmations(): Record<string, Confirmation> {
    return { ...(this.state.get<Record<string, Confirmation>>(CONFIRMED_KEY) ?? {}) };
  }

  private async setConfirmation(seat: string, c: Confirmation | undefined): Promise<void> {
    const all = this.confirmations;
    if (c) {
      all[seat] = c;
    } else if (all[seat]) {
      delete all[seat];
    } else {
      return;
    }
    await this.state.update(CONFIRMED_KEY, all);
  }

  private look(snap: Snapshot, role: RoleView): { evidence: StepEvidence; states: StepStates; now: number } {
    const now = Date.now();
    const evidence = evidenceFor(role, snap, readSettings(), this.records, this.confirmations[role.seat]);
    return { evidence, states: stepStates(role, evidence, now), now };
  }

  private async find(seat: string): Promise<{ snap: Snapshot; role: RoleView } | undefined> {
    // A fresh reading: the gate must not rest on a snapshot up to a poll old.
    const snap = await this.model.refresh('step');
    const role = snap.roles.find((r) => r.seat === seat);
    if (!role) {
      void vscode.window.showWarningMessage(`The panel knows no role window called '${seat}'.`);
      return undefined;
    }
    return { snap, role };
  }

  private async refuse(why: string): Promise<undefined> {
    this.refusals++;
    await this.deliverer.ui.refuse(why);
    return undefined;
  }

  /** "Confirmed by you": only where step 1's record cannot be read, and only on the CEO's own yes. */
  async confirmPrepare(seat: string): Promise<boolean> {
    const found = await this.find(seat);
    if (!found) {
      return false;
    }
    const { snap, role } = found;
    const step = this.look(snap, role).states.steps[0];
    if (!step.confirm || !role.sessionId) {
      await this.refuse(step.state === 'done' ? `Step 1 is already done for the ${role.label}.` : `The panel can read the ${role.label} window's records, so step 1 needs none of your word.`);
      return false;
    }
    const yes = 'Yes, I saw it answer';
    if (!(await this.deliverer.ui.warn(`Did the ${role.label} answer the notice?`, `${step.say}\n\nConfirm only if you saw the window take it. The tick then reads "confirmed by you".`, yes))) {
      return false;
    }
    // The cycle as the records give it now: the box may have stood open for a while.
    const now = await this.find(seat);
    if (!now || now.role.sessionId !== role.sessionId) {
      return false;
    }
    await this.setConfirmation(seat, { sessionId: role.sessionId, cycle: this.look(now.snap, now.role).states.cycle, at: Date.now() });
    this.log.appendLine(`[steps] step 1 for the ${role.label}: confirmed by the CEO`);
    this.changed.fire(this.history);
    return true;
  }

  async run(kind: StepKind, seat: string, freeText?: string, via?: DeliveryMode): Promise<StepRecord | undefined> {
    const found = await this.find(seat);
    if (!found) {
      return undefined;
    }
    let { role } = found;
    const { evidence, states, now } = this.look(found.snap, role);
    const why = kind === 'message' ? (role.sessionId ? undefined : refusal(kind, role, states)) : refusal(kind, role, states);
    if (why) {
      return this.refuse(why);
    }
    let asked = false;
    if (kind === 'prepare') {
      const detail = considerations(role, evidence, readingWords(role), states, now);
      if (!(await this.deliverer.ui.warn(`Prepare the ${role.label} to reset?`, detail, 'Yes, prepare'))) {
        return undefined;
      }
    }
    const hold = holdNotice(kind, role);
    if (hold) {
      asked = true;
      // Wait is first, so it is the default button.
      if ((await this.deliverer.ui.choose(hold.message, hold.detail, ['Wait', 'Go on anyway'])) !== 'Go on anyway') {
        return undefined;
      }
    }
    const warn = warnings(kind, role);
    if (warn.length) {
      asked = true;
      const go = kind === 'compact' ? 'Compact anyway' : 'Go on';
      if (!(await this.deliverer.ui.warn(`Before the ${label(kind)} for the ${role.label}:`, warn.join('\n\n'), go))) {
        return undefined;
      }
    }
    if (asked) {
      // The CEO may have read for a while: check the gate again on what the records say now.
      const again = await this.find(seat);
      const still = again ? refusal(kind, again.role, this.look(again.snap, again.role).states) : 'The window is gone from the records.';
      if (!again || still) {
        return this.refuse(still as string);
      }
      role = again.role;
    }
    const text = kind === 'prepare' ? prepareText(role.handOffAt, role.gauge) : kind === 'save' ? saveText(role.oldtonew) : kind === 'compact' ? COMPACT_TEXT : (freeText ?? '');
    if (!text.trim()) {
      return undefined;
    }
    const res = await this.deliverer.deliver({ role, text, purpose: label(kind, true) }, via);
    if (kind === 'prepare' && res.delivered) {
      // A new notice starts the steps again: an earlier confirmation was for the one before.
      await this.setConfirmation(seat, undefined);
    }
    return this.record(kind, role, evidence, text, res);
  }

  private record(kind: StepKind, role: RoleView, evidence: StepEvidence, text: string, res: DeliveryResult): StepRecord {
    const readable = evidence.transcript === 'read';
    const waits = kind === 'save' || kind === 'compact' || (kind === 'prepare' && readable);
    const then =
      kind === 'save'
        ? ' The panel then reads the gauge for the hand-over record, and git for the state file.'
        : kind === 'compact'
          ? ' The panel then reads the gauge for the window\'s boot after the compaction.'
          : kind === 'prepare'
            ? readable
              ? ' The panel then reads the transcript for the window\'s answer.'
              : ' The panel cannot read the transcript, so confirm the answer yourself.'
            : '';
    const rec: StepRecord = {
      seat: role.seat,
      role: role.label,
      kind,
      text,
      sentAt: res.at,
      sessionId: role.sessionId,
      via: res.target,
      outcome: res.delivered ? (waits ? 'waiting' : 'no record expected') : 'not sent',
      note: res.delivered ? res.note + then : res.note,
    };
    if (res.delivered || kind !== 'message') {
      this.records.unshift(rec);
      this.records.splice(20);
      this.changed.fire(this.history);
      this.watch();
    }
    if (res.delivered) {
      void vscode.window.showInformationMessage(rec.note);
      this.model.request('step sent', 2000);
    }
    return rec;
  }

  /** Read each waiting step's record in the newest snapshot. */
  check(snap: Snapshot, now = Date.now()): void {
    let any = false;
    for (const rec of this.records) {
      if (rec.outcome !== 'waiting') {
        continue;
      }
      const role = snap.roles.find((r) => r.seat === rec.seat);
      const g = role?.gauge;
      const answered = role?.transcript?.notice?.answeredAt;
      let done: { at: number; note: string } | undefined;
      if (rec.kind === 'prepare' && answered !== undefined && answered >= rec.sentAt - 1000) {
        done = { at: answered, note: `The ${rec.role} window took the notice and its turn ended at ${clock(answered)}.` };
      } else if (rec.kind === 'save' && g?.handedOff && g.handedOffAt !== undefined && g.handedOffAt >= rec.sentAt - 1000) {
        done = { at: g.handedOffAt, note: `The gauge recorded the ${rec.role} window's hand-over at ${clock(g.handedOffAt)}.` };
      } else if (rec.kind === 'compact' && g && compactedSince(g, rec.sentAt)) {
        const at = g.seen['session-start'];
        done = { at, note: `The ${rec.role} window booted again after a compaction at ${clock(at)} (the gauge's session-start record). Its first reply shows whether it read its state.` };
      }
      if (done) {
        rec.outcome = 'recorded';
        rec.recordedAt = done.at;
        rec.note = done.note;
      } else if (now - rec.sentAt > WATCH_MS) {
        const what = rec.kind === 'prepare' ? 'answer to the notice' : rec.kind === 'save' ? 'hand-over' : 'boot after a compaction';
        rec.outcome = 'not recorded';
        rec.note = `No ${what} was recorded for the ${rec.role} window in ${WATCH_MS / 60000} minutes. Look at the window: the line may still wait for Enter, or the step may have stopped.`;
      } else {
        continue;
      }
      any = true;
      this.log.appendLine(`[steps] ${rec.kind} for ${rec.role}: ${rec.note}`);
      void vscode.window.showInformationMessage(rec.note);
    }
    if (any) {
      this.changed.fire(this.history);
    }
    this.watch();
  }

  dispose(): void {
    if (this.watchTimer) {
      clearInterval(this.watchTimer);
    }
    this.sub.dispose();
    this.changed.dispose();
  }
}

function clock(ms: number | undefined): string {
  if (ms === undefined) {
    return 'an unknown time';
  }
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
