// The status bar line: each role's context use, a mark once it passes a line on its gauge, and whether the role guard is set in
// the project's settings. "Set in settings" is what the panel can see; whether the hook runs is the guard's own
// business, so the bar does not say "armed".

import { busy } from '../data/phase';
import * as vscode from 'vscode';
import { PanelModel } from '../model';
import { RoleView, Snapshot, SubProject } from '../data/types';
import { teamRows } from '../data/subprojects';
import { WORKING_SECONDS, writingNow } from '../actions/stepRules';
import { readSettings } from '../settings';
import { AnswerDesk, StoredAnswer } from '../actions/answerDesk';
import { movedOf, readyCount, unreadableText, waitingCount } from './desk';
import type { LastLook } from '../actions/lastLook';
import type { Looked } from '../data/since';
import { barScale, crossed, crossedTokens, currentTokens, CYCLE_WORDS, gaugeMarks, LINE_NAMES, namedMarks, pastSaid, shortTokens, groupedTokens, tokensText } from './gaugeLines';
import { activityLabel, leadCard } from './viewModel';

export function roleText(r: RoleView, heavyWorkAt = 55): string {
  const short = r.kind === 'tl' ? (r.seat === 'tl' ? 'TL' : `TL ${r.seat.slice(3)}`) : r.label;
  const g = r.gauge;
  if (!r.sessionId) {
    return `${short} -`;
  }
  if (g?.form === 'v2.7') {
    // The v2.7 gauge keeps no percent: the reading in tokens, and the mark of the named line it is past.
    const used = currentTokens(g);
    if (used === undefined) {
      return `${short} ${g.cycle && g.cycle !== 'working' ? CYCLE_WORDS[g.cycle] : '?'}`;
    }
    const past = crossedTokens(used, namedMarks(g.lines, barScale(g), r.oldtonew))?.kind;
    const mark = g.alarm || (past && past !== 'soon') ? ' $(warning)' : past === 'soon' ? ' $(clock)' : '';
    return `${short} ${shortTokens(used)}${mark}`;
  }
  if (!g || g.pct === null) {
    return g?.handedOff ? `${short} handed over` : `${short} ?`;
  }
  const past = crossed(g.pct, gaugeMarks(r.handOffAt, heavyWorkAt, r.oldtonew))?.kind;
  const mark = g.alarm || past === 'line' ? ' $(warning)' : past === 'soon' ? ' $(clock)' : past === 'heavy' ? ' $(info)' : '';
  return `${short} ${g.pct}%${mark}`;
}

/** Whether a seat's Team Lead is at work: past a gauge line it is, only while it writes or waits on a sub-agent. */
function atWork(r: RoleView, now: number): boolean {
  if (r.activity === 'past the short-step line' || r.activity === 'at the hand-over line') {
    return writingNow(r.transcript, now, WORKING_SECONDS) || busy(r.transcript?.subAgents ?? []).length > 0;
  }
  return r.activity === 'working' || r.activity === 'supervising' || r.activity === 'draining';
}

/**
 * Whether a seat's records cannot say if its Team Lead is at work: no window or reading, or no transcript read where
 * the gauge alone does not tell (idle is then only the lack of one, and past a line says nothing of work).
 */
function notKnown(r: RoleView): boolean {
  if (r.activity === 'no seat' || r.activity === 'no reading' || r.activity === 'gauge fault') {
    return true;
  }
  return !r.transcript?.found && (r.activity === 'idle' || r.activity === 'past the short-step line' || r.activity === 'at the hand-over line');
}

/**
 * "1 of 3 TLs at work, 1 not known", when there is more than one Team Lead; a sub-project's has no gauge, so no entry
 * of its own. Not known: no window to read, or nothing read from it.
 */
function teamText(s: Snapshot): string | undefined {
  const seats = s.roles.filter((r) => r.kind === 'tl');
  const leads = teamRows(s.subprojects);
  const all = seats.length + leads.length;
  if (all < 2) {
    return undefined;
  }
  const busy = seats.filter((r) => atWork(r, s.builtAt)).length + leads.filter((p) => p.activity === 'working' || p.activity === 'supervising').length;
  const unread = seats.filter(notKnown).length + leads.filter((p) => !p.activity).length;
  return `${busy} of ${all} TLs at work${unread ? `, ${unread} not known` : ''}`;
}

/** A sub-project's Team Lead in the tooltip. */
function leadLine(p: SubProject): string {
  const c = leadCard(p);
  const tokens = c.readingText ? `, ${c.readingText}` : '';
  return `- ${c.label}: ${c.activityLabel}${tokens}${p.window.found ? ', no gauge in this window (window inferred)' : ''}`;
}

/** "3 answers ready to submit", or undefined with none. */
function readyText(s: Snapshot, answers: Record<string, StoredAnswer>): string | undefined {
  const n = readyCount(s, answers);
  return n ? `${countOf(n, 'answer')} ready to submit` : undefined;
}

/** What moved, new, changed, back and dropped together: by ID only. */
function changes(s: Snapshot, looked: Looked | undefined): string[] {
  const { marks, dropped } = movedOf(s, looked);
  return [...[...marks].map(([id, since]) => `${id} ${since}`), ...dropped.filter((d) => !d.seen).map((d) => `${d.id} dropped`)];
}

export function statusText(s: Snapshot, heavyWorkAt = 55, answers: Record<string, StoredAnswer> = {}, looked?: Looked): string {
  const parts = ['$(organization) ATRIO'];
  if (!s.ok) {
    return `${parts[0]} $(error)`;
  }
  const team = teamText(s);
  const waiting = waitingCount(s, answers);
  const ready = readyText(s, answers);
  const unreadable = unreadableText(s)?.split(';')[0];
  const moved = changes(s, looked).length;
  const movedText = moved ? countOf(moved, 'change') : undefined;
  if (!s.roles.some((r) => r.sessionId)) {
    // No seat file on this machine names a window: one item, in words, rather than a dash per role.
    const bell = waiting ? `  |  $(bell) ${waiting}` : '';
    return `${parts[0]} · no seats on this machine${team ? `  |  ${team}` : ''}${bell}${movedText ? `  |  ${movedText}` : ''}${unreadable ? `  |  ${unreadable}` : ''}${ready ? `  |  ${ready}` : ''}`;
  }
  parts.push(...s.roles.map((r) => roleText(r, heavyWorkAt)));
  if (team) {
    parts.push(team);
  }
  if (waiting) {
    parts.push(`$(bell) ${waiting}`);
  }
  if (movedText) {
    parts.push(movedText);
  }
  if (unreadable) {
    parts.push(unreadable);
  }
  if (ready) {
    parts.push(ready);
  }
  return parts.join('  |  ');
}

function countOf(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/**
 * Needs you in two counted groups, as the sidebar and the CEO page show it: decisions to answer, and your next steps
 * (the CEO page's "Next for the CEO", which ask nothing yet). "Nothing waiting" only when no record asks: what a
 * brief or a state file names is counted apart, and where the board keeps no list, only that is said.
 */
export function needsLine(s: Snapshot, answers: Record<string, StoredAnswer> = {}): string {
  const ready = readyText(s, answers);
  const unreadable = unreadableText(s);
  let line = waitingLine(s, waitingCount(s, answers));
  // Nothing to answer is not nothing on record.
  if (unreadable && line === 'No record shows anything waiting on you.') {
    line = 'Nothing needs your answer.';
  }
  return [line, ...[unreadable, ready].filter(Boolean).map((t) => `${t}.`)].join(' ');
}

function waitingLine(s: Snapshot, decisions: number): string {
  const next = (s.ceoNext ?? []).length;
  const other = s.needs.filter((n) => !n.listed).length;
  const named = `${countOf(other, 'question')} ${other === 1 ? 'is' : 'are'} named in a brief or a state file`;
  if (other && s.keepsList === false && s.asks?.from !== 'files') {
    return `The board keeps no list of decisions waiting; ${named}.${next ? ` Needs you: ${countOf(next, 'next step')}.` : ''}`;
  }
  if (!decisions && !next && !other) {
    return 'No record shows anything waiting on you.';
  }
  return `Needs you: ${countOf(decisions, 'decision')} · ${countOf(next, 'next step')}.${other && !decisions ? ` ${named}.` : ''}`;
}

export function statusTooltip(s: Snapshot, heavyWorkAt = 55, answers: Record<string, StoredAnswer> = {}, looked?: Looked): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = false;
  md.supportHtml = false;
  // Only the fixed heading is markdown; everything read from the project goes in as plain text.
  md.appendMarkdown(`**ATRIO${s.project.version && /^[0-9][0-9.]*$/.test(s.project.version) ? ` v${s.project.version}` : ''}**`);
  const lines: string[] = [` (${s.project.name})`, ''];
  if (!s.roles.some((r) => r.sessionId)) {
    lines.push('No seat file on this machine names a role window, so the roles are only read here.', '');
  }
  for (const r of s.roles) {
    const g = r.gauge;
    if (g?.form === 'v2.7') {
      lines.push(`- ${r.label}: ${activityLabel(r)}, ${namedLine(r)}`);
      continue;
    }
    const pct = g && g.pct !== null ? `${g.pct}% (hand-over at ${r.handOffAt}%)` : 'no reading';
    const tokens = g ? tokensText(g.pct, g.usedTokens, g.capacity?.window) : undefined;
    const past = g ? pastSaid(crossed(g.pct, gaugeMarks(r.handOffAt, heavyWorkAt, r.oldtonew)), g) : undefined;
    lines.push(`- ${r.label}: ${activityLabel(r)}, ${pct}${tokens ? `; ${tokens}` : ''}${past ? `. ${past}` : ''}`);
  }
  lines.push(...teamRows(s.subprojects).map(leadLine));
  const team = teamText(s);
  if (team) {
    lines.push('', `${team}.`);
  }
  if (s.guard) {
    lines.push('', s.guard.hookInSettings ? `Role guard: the hook is in ${s.guard.src.file}${s.guard.interpreterSet ? '' : '; ATRIO_PY is not in the local settings'}.` : 'Role guard: no hook in the project settings.');
  }
  lines.push('', needsLine(s, answers));
  const moved = changes(s, looked);
  if (moved.length) {
    lines.push(`Since you last looked: ${moved.slice(0, 12).join(', ')}${moved.length > 12 ? ` and ${moved.length - 12} more` : ''}.`);
  }
  lines.push('', 'Click to open the panel.');
  md.appendText(lines.join('\n'));
  return md;
}

/** A v2.7 seat's line in the tooltip: the reading in tokens, its hand-over line by name, and the line it is past. */
function namedLine(r: RoleView): string {
  const g = r.gauge;
  if (!g) {
    return 'no reading';
  }
  const used = currentTokens(g);
  const hand = g.lines?.handOver;
  const handText = hand !== undefined ? ` (${LINE_NAMES.hand_over} at ${groupedTokens(hand)} tokens)` : '';
  if (used === undefined) {
    return `no current reading${g.cycle && g.cycle !== 'working' ? ` (${CYCLE_WORDS[g.cycle]})` : ''}${handText}`;
  }
  const window = g.capacity?.window;
  const past = pastSaid(crossedTokens(used, namedMarks(g.lines, barScale(g), r.oldtonew)), g);
  return `${shortTokens(used)}${window ? ` of ${shortTokens(window)}` : ''} tokens in use${handText}${past ? `. ${past}` : ''}`;
}

/** Whether a role's window is at or past its hand-over line, or its gauge raised the alarm: the bar turns amber. */
export function isHot(r: RoleView): boolean {
  const g = r.gauge;
  if (!g) {
    return false;
  }
  if (g.alarm) {
    return true;
  }
  if (g.form === 'v2.7') {
    const used = currentTokens(g);
    return used !== undefined && g.lines?.handOver !== undefined && used >= g.lines.handOver;
  }
  return (g.pct ?? 0) >= r.handOffAt;
}

export class StatusBar implements vscode.Disposable {
  readonly item: vscode.StatusBarItem;
  private readonly sub: vscode.Disposable;

  constructor(
    private readonly model: PanelModel,
    private readonly answers?: AnswerDesk,
    private readonly looked?: LastLook,
  ) {
    this.item = vscode.window.createStatusBarItem('atrio.status', vscode.StatusBarAlignment.Left, 50);
    this.item.name = 'ATRIO';
    this.item.command = 'atrio.sidebar.focus';
    const subs = [model.onDidChange((s) => this.update(s))];
    if (answers) {
      subs.push(answers.onDidChange(() => this.model.snapshot && this.update(this.model.snapshot)) as vscode.Disposable);
    }
    if (looked) {
      subs.push(looked.onDidChange(() => this.model.snapshot && this.update(this.model.snapshot)) as vscode.Disposable);
    }
    this.sub = vscode.Disposable.from(...subs);
    if (model.snapshot) {
      this.update(model.snapshot);
    }
  }

  update(s: Snapshot): void {
    const heavy = readSettings().heavyWorkAt;
    const answers = this.answers?.entries() ?? {};
    const looked = this.looked?.looked();
    this.item.text = statusText(s, heavy, answers, looked);
    this.item.tooltip = statusTooltip(s, heavy, answers, looked);
    const hot = s.roles.some(isHot);
    this.item.backgroundColor = hot ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    this.item.show();
  }

  dispose(): void {
    this.sub.dispose();
    this.item.dispose();
  }
}
