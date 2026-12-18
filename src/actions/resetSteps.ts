// The three reset buttons on each role (docs/design-request.md, "The reset buttons"). Each one gives the
// CEO's manual version of a step the gauge would otherwise trigger at its line (STANDARD §8), and each is checked
// against the records before anything is offered:
//
//   Prepare to reset  the 55% notice, by hand: start no long step. Nothing on disk records that a window took it,
//                     so the panel says so instead of waiting for a record that never comes.
//   Save before reset the 60% step, by hand: /<role>-oldtonew. That skill ends by running the gauge's
//                     `handed-off <sid8>`, so the gauge's own state file shows whether it ran; the panel watches it.
//   Safe reset        /compact, after a recorded hand-over only. Experimental: a compaction the CEO starts by hand
//                     goes through the same PreCompact and SessionStart hooks as the automatic one in Claude Code's
//                     documentation, but this project has not proven that on Windows. It is off until the CEO turns
//                     on atrio.experimental.safeReset, and it refuses without a hand-over record.
//
// The panel never claims a step worked: it reports what was delivered, and later what the gauge recorded, or that
// nothing was recorded in the time it waited.

import * as vscode from 'vscode';
import { RoleView, Snapshot } from '../data/types';
import type { StepKind, StepRecord } from './stepRules';
import { SAFE_RESET_TEXT, label, prepareText, refusal, saveText, warnings } from './stepRules';
export type { StepKind, StepRecord } from './stepRules';
import { PanelModel } from '../model';
import { DeliveryMode, readSettings } from '../settings';
import { Deliverer, DeliveryResult } from './deliver';

const WATCH_MS = 20 * 60 * 1000;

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

  async run(kind: StepKind, seat: string, freeText?: string, via?: DeliveryMode): Promise<StepRecord | undefined> {
    // A fresh reading: the gate below must not rest on a snapshot up to a poll old.
    const snap = await this.model.refresh('step');
    const role = snap.roles.find((r) => r.seat === seat);
    if (!role) {
      void vscode.window.showWarningMessage(`The panel knows no role window called '${seat}'.`);
      return undefined;
    }
    const why = refusal(kind, role, readSettings().safeReset);
    if (why) {
      const open = kind === 'safeReset' && !readSettings().safeReset ? 'Open the setting' : undefined;
      this.refusals++;
      if (await this.deliverer.ui.refuse(why, open)) {
        void vscode.commands.executeCommand('workbench.action.openSettings', 'atrio.experimental.safeReset');
      }
      return undefined;
    }
    const warn = warnings(kind, role);
    if (warn.length) {
      const go = kind === 'safeReset' ? 'Compact anyway' : 'Go on';
      if (!(await this.deliverer.ui.warn(`Before the ${label(kind)} for the ${role.label}:`, warn.join('\n\n'), go))) {
        return undefined;
      }
    }
    if (warn.length && kind === 'safeReset') {
      // The CEO may have read the warning for a while: check the gate again on what the records say now.
      const now = (await this.model.refresh('step')).roles.find((r) => r.seat === seat);
      const again = now ? refusal(kind, now, readSettings().safeReset) : 'The window is gone from the records.';
      if (again) {
        this.refusals++;
        await this.deliverer.ui.refuse(again);
        return undefined;
      }
    }
    const text = kind === 'prepare' ? prepareText(role.handOffAt, role.gauge) : kind === 'save' ? saveText(role.oldtonew) : kind === 'safeReset' ? SAFE_RESET_TEXT : (freeText ?? '');
    if (!text.trim()) {
      return undefined;
    }
    const res = await this.deliverer.deliver({ role, text, purpose: label(kind, true) }, via);
    return this.record(kind, role, text, res);
  }

  private record(kind: StepKind, role: RoleView, text: string, res: DeliveryResult): StepRecord {
    const rec: StepRecord = {
      seat: role.seat,
      role: role.label,
      kind,
      text,
      sentAt: res.at,
      via: res.target,
      outcome: res.delivered ? (kind === 'save' || kind === 'safeReset' ? 'waiting' : 'no record expected') : 'not sent',
      note: res.delivered
        ? kind === 'save'
          ? `${res.note} The panel then reads the gauge for the hand-over record.`
          : kind === 'safeReset'
            ? `${res.note} The panel then reads the gauge for the window's boot after the compaction.`
            : kind === 'prepare'
              ? `${res.note} Nothing on disk records a notice taken by hand; the window's reply shows it.`
              : res.note
        : res.note,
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
      if (rec.kind === 'save' && g?.handedOff && g.handedOffAt !== undefined && g.handedOffAt >= rec.sentAt - 1000) {
        rec.outcome = 'recorded';
        rec.recordedAt = g.handedOffAt;
        rec.note = `The gauge recorded the ${rec.role} window's hand-over at ${clock(g.handedOffAt)}.`;
        any = true;
      } else if (rec.kind === 'safeReset' && g && compactedSince(g, rec.sentAt)) {
        rec.outcome = 'recorded';
        rec.recordedAt = g.seen['session-start'];
        rec.note = `The ${rec.role} window booted again after a compaction at ${clock(rec.recordedAt)} (the gauge's session-start record). Its first reply shows whether it read its state.`;
        any = true;
      } else if (now - rec.sentAt > WATCH_MS) {
        rec.outcome = 'not recorded';
        rec.note = `No ${rec.kind === 'save' ? 'hand-over' : 'boot after a compaction'} was recorded for the ${rec.role} window in ${WATCH_MS / 60000} minutes. Look at the window: the line may still wait for Enter, or the step may have stopped.`;
        any = true;
      }
      if (any && rec.outcome !== 'waiting') {
        this.log.appendLine(`[steps] ${rec.kind} for ${rec.role}: ${rec.note}`);
        void vscode.window.showInformationMessage(rec.note);
      }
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
