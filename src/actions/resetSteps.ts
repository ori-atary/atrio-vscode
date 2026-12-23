// The compact-roleopt steps on each role (docs/plans/2026-12-22-hand-over-steps.md). Each gives the CEO's manual
// version of a step the gauge would otherwise trigger at its line (STANDARD §8), in order, and a step is ticked only
// on a record (stepRules.ts, stepStates):
//
//   1 Prepare to reset   the short-step notice by hand: start no long step. Done when the window's transcript shows the
//                        notice and the turn after it ended, or the gauge gave its own notice. Where the transcript
//                        cannot be read, the CEO may confirm it.
//   2 Save before reset  /<role>-oldtonew. That skill ends by running the gauge's `handed-off <sid8>`, so the gauge's
//                        state shows whether it ran; git shows whether the role's state file is committed and pushed.
//   3 Compact            /compact, after step 2 only. A compaction the CEO starts by hand goes through the same
//                        PreCompact and SessionStart hooks as the automatic one in Claude Code's documentation, but no
//                        real run has proven it, so the button says so.
//
// The panel never claims a step worked: it reports what was delivered, and later what the records show, or that
// nothing was recorded in the time it waited. It runs no git write and no push. Every box can stand open for minutes,
// so the lock is read again on fresh records immediately before a step's text is copied, typed or opened.
//
// It remembers, for the workspace: the CEO's two confirmations (step 1's answer, step 2's push) and the Prepare and
// Compact steps sent, which may lock a step and never tick one.

import * as vscode from 'vscode';
import { RoleView, Snapshot } from '../data/types';
import type { Confirmation, PushConfirmation, StepEvidence, StepKind, StepRecord, StepStates } from './stepRules';
import { COMPACT_TEXT, WATCH_MS, considerations, holdNotice, isCompactOrClear, label, liveSubAgents, prepareText, refusal, saveText, stepStates, warnings } from './stepRules';
export type { StepKind, StepRecord } from './stepRules';
import { PanelModel } from '../model';
import { DeliveryMode, readSettings } from '../settings';
import { evidenceFor, readingWords } from '../views/viewModel';
import { Deliverer, DeliveryResult } from './deliver';

const CONFIRMED_KEY = 'atrio.confirmedPrepare';
const PUSHED_KEY = 'atrio.confirmedPush';
/** The sent Prepare and Compact steps, kept for the workspace: a reload must not drop the lock one of them holds. */
const SENT_KEY = 'atrio.sentSteps';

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
    this.records.push(...(state.get<StepRecord[]>(SENT_KEY) ?? []));
    this.sub = model.onDidChange((s) => this.check(s));
    this.watch();
  }

  private keep(): void {
    void this.state.update(SENT_KEY, this.records.filter((r) => (r.kind === 'prepare' || r.kind === 'compact') && r.outcome !== 'not sent'));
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

  get pushConfirmations(): Record<string, PushConfirmation> {
    return { ...(this.state.get<Record<string, PushConfirmation>>(PUSHED_KEY) ?? {}) };
  }

  private look(snap: Pick<Snapshot, 'trusted'>, role: RoleView): { evidence: StepEvidence; states: StepStates; now: number } {
    const now = Date.now();
    const evidence = evidenceFor(role, snap, readSettings(), this.records, this.confirmations[role.seat], this.pushConfirmations[role.seat]);
    return { evidence, states: stepStates(role, evidence, now), now };
  }

  private async find(seat: string): Promise<{ snap: Snapshot; role: RoleView } | undefined> {
    // A fresh reading: the gate must not rest on a snapshot up to a poll old.
    const snap = await this.model.refresh('step');
    const role = snap.roles.find((r) => r.seat === seat);
    return role ? { snap, role } : this.unknown(seat);
  }

  /**
   * A message's fresh reading: only which window holds the seat, which is all it is checked against (it has no notice
   * and no warning). A whole rebuild, git and all, would keep the CEO waiting for the box.
   */
  private async findWindow(seat: string): Promise<{ snap: Pick<Snapshot, 'trusted'>; role: RoleView } | undefined> {
    const role = await this.model.readWindow(seat);
    return role ? { snap: { trusted: vscode.workspace.isTrusted }, role } : this.unknown(seat);
  }

  private unknown(seat: string): undefined {
    void vscode.window.showWarningMessage(`The panel knows no role window called '${seat}'.`);
    return undefined;
  }

  /**
   * Shown and not waited for: a notification settles only when it is closed, long after it has hidden itself, and a
   * run that waited for it would hold its seat.
   */
  private refuse(why: string): undefined {
    this.refusals++;
    // The executor runs at once, and turns a throw into the same logged failure as a rejection.
    new Promise((done) => done(this.deliverer.ui.refuse(why))).catch((e) => this.log.appendLine(`[steps] a refusal could not be shown: ${(e as Error).message}`));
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
      this.refuse(step.state === 'done' ? `Step 1 is already done for the ${role.label}.` : `The panel can read the ${role.label} window's records, so step 1 needs none of your word.`);
      return false;
    }
    const yes = 'Yes, I saw it answer';
    if (!(await this.deliverer.ui.yesNo(`Did the ${role.label} answer the notice?`, `${step.say}\n\nSay yes only if you saw the window take it. The tick then reads "confirmed by you".`, yes))) {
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

  /** "Confirmed by you" for the push: only for a committed state file whose push git cannot check. */
  async confirmPush(seat: string): Promise<boolean> {
    const found = await this.find(seat);
    if (!found) {
      return false;
    }
    const { snap, role } = found;
    const step = this.look(snap, role).states.steps[1];
    const commit = role.stateCommit;
    const handedOffAt = role.gauge?.handedOffAt;
    if (!step.confirm || !role.sessionId || !commit?.commit || handedOffAt === undefined) {
      this.refuse(`There is no push for you to confirm on the ${role.label}: ${step.say}`);
      return false;
    }
    const yes = 'Yes, confirm it';
    if (!(await this.deliverer.ui.yesNo(`Is the ${role.label}'s state file safely stored?`, `${step.say}\n\nSay yes only if you know it is pushed, or that it needs no push. The tick then reads "confirmed by you".`, yes))) {
      return false;
    }
    // Kept against the commit and the hand-over the box was opened on: a later one is not covered.
    const all = this.pushConfirmations;
    all[seat] = { sessionId: role.sessionId, handedOffAt, commit: commit.commit, at: Date.now() };
    await this.state.update(PUSHED_KEY, all);
    this.log.appendLine(`[steps] the push for the ${role.label}: confirmed by the CEO`);
    this.changed.fire(this.history);
    return true;
  }

  /**
   * Why a step the CEO pressed some boxes ago may not go now, on fresh records; undefined when it still may.
   * `before` is the role as it stood when he read those boxes.
   */
  private async stillHolds(kind: StepKind, before: RoleView): Promise<string | undefined> {
    const now = await this.find(before.seat);
    if (!now) {
      return 'The window is gone from the records.';
    }
    const { role } = now;
    if (role.sessionId !== before.sessionId) {
      return `Another window holds the ${role.label} seat now. Press the step again.`;
    }
    const why = refusal(kind, role, this.look(now.snap, role).states);
    if (why) {
      return why;
    }
    if (kind === 'save' && (role.gauge?.handedOffAt ?? 0) > (before.gauge?.handedOffAt ?? 0)) {
      return `The ${role.label} handed over while the box was open.`;
    }
    if (kind === 'save' || kind === 'compact') {
      const known = new Set(liveSubAgents(before));
      if (liveSubAgents(role).some((a) => !known.has(a)) || (role.mergeInFlight && !before.mergeInFlight)) {
        return `The ${role.label} started new work while the box was open. Press the step again to see it.`;
      }
    }
    return undefined;
  }

  /** The seats with a run in hand: two at once could both pass the lock and both put their text in the window. */
  private readonly running = new Set<string>();

  async run(kind: StepKind, seat: string, freeText?: string, via?: DeliveryMode): Promise<StepRecord | undefined> {
    if (this.running.has(seat)) {
      return this.refuse('The last press for this window is still open or being checked. If a box is open, answer it first.');
    }
    this.running.add(seat);
    try {
      return await this.runOne(kind, seat, freeText, via);
    } finally {
      this.running.delete(seat);
    }
  }

  private async runOne(kind: StepKind, seat: string, freeText?: string, via?: DeliveryMode): Promise<StepRecord | undefined> {
    const found = kind === 'message' ? await this.findWindow(seat) : await this.find(seat);
    if (!found) {
      return undefined;
    }
    const { role } = found;
    const { evidence, states, now } = this.look(found.snap, role);
    const why = kind === 'message' ? (role.sessionId ? undefined : refusal(kind, role, states)) : refusal(kind, role, states);
    if (why) {
      return this.refuse(why);
    }
    if (kind === 'message' && isCompactOrClear(freeText ?? '')) {
      return this.refuse('The panel does not send /compact or /clear as a message. Use the compact-roleopt steps on the role: Compact is step 3, open after a recorded hand-over.');
    }
    let asked = false;
    if (kind === 'prepare') {
      const detail = considerations(role, evidence, readingWords(role), states, now);
      if (!(await this.deliverer.ui.yesNo(`Prepare the ${role.label} to reset?`, detail, 'Yes, prepare'))) {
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
    const warn = warnings(kind, role, Date.now());
    if (warn.length) {
      asked = true;
      const go = kind === 'compact' ? 'Compact anyway' : 'Go on';
      if (!(await this.deliverer.ui.warn(`Before the ${label(kind)} for the ${role.label}:`, warn.join('\n\n'), go))) {
        return undefined;
      }
    }
    if (asked) {
      // The CEO may have read for a while: no need to offer a way to send what may no longer go.
      const stop = await this.stillHolds(kind, role);
      if (stop) {
        return this.refuse(stop);
      }
    }
    const text = kind === 'prepare' ? prepareText(role.handOffAt, role.gauge, role.kind) : kind === 'save' ? saveText(role.oldtonew) : kind === 'compact' ? COMPACT_TEXT : (freeText ?? '');
    if (!text.trim()) {
      return undefined;
    }
    const gate = kind === 'message' ? undefined : () => this.stillHolds(kind, role);
    const res = await this.deliverer.deliver({ role, text, purpose: label(kind, true), gate }, via);
    if (res.stopped) {
      return this.refuse(res.note);
    }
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
      this.keep();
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
      this.keep();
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
