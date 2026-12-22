// The status bar line: each role's context use, a mark once it passes a line on its gauge, and whether the role guard is set in
// the project's settings. "Set in settings" is what the panel can see; whether the hook runs is the guard's own
// business, so the bar does not say "armed".

import * as vscode from 'vscode';
import { PanelModel } from '../model';
import { RoleView, Snapshot } from '../data/types';
import { readSettings } from '../settings';
import { barScale, crossed, crossedTokens, currentTokens, CYCLE_WORDS, gaugeMarks, LINE_NAMES, namedMarks, pastSaid, shortTokens, groupedTokens, tokensText } from './gaugeLines';
import { activityLabel } from './viewModel';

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

/** The decisions said to wait: those on the board's own list. */
function waiting(s: Snapshot): number {
  return s.needs.filter((n) => n.listed).length;
}

export function statusText(s: Snapshot, heavyWorkAt = 55): string {
  const parts = ['$(organization) ATRIO'];
  if (!s.ok) {
    return `${parts[0]} $(error)`;
  }
  if (!s.roles.some((r) => r.sessionId)) {
    // No seat file on this machine names a window: one item, in words, rather than a dash per role.
    const bell = waiting(s) ? `  |  $(bell) ${waiting(s)}` : '';
    return `${parts[0]} · no seats on this machine${bell}`;
  }
  parts.push(...s.roles.map((r) => roleText(r, heavyWorkAt)));
  if (waiting(s)) {
    parts.push(`$(bell) ${waiting(s)}`);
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
export function needsLine(s: Snapshot): string {
  const decisions = waiting(s);
  const next = (s.ceoNext ?? []).length;
  const other = s.needs.length - decisions;
  const named = `${countOf(other, 'question')} ${other === 1 ? 'is' : 'are'} named in a brief or a state file`;
  if (other && s.keepsList === false) {
    return `The board keeps no list of decisions waiting; ${named}.${next ? ` Needs you: ${countOf(next, 'next step')}.` : ''}`;
  }
  if (!decisions && !next && !other) {
    return 'No record shows anything waiting on you.';
  }
  return `Needs you: ${countOf(decisions, 'decision')} · ${countOf(next, 'next step')}.${other && !decisions ? ` ${named}.` : ''}`;
}

export function statusTooltip(s: Snapshot, heavyWorkAt = 55): vscode.MarkdownString {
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
  if (s.guard) {
    lines.push('', s.guard.hookInSettings ? `Role guard: the hook is in ${s.guard.src.file}${s.guard.interpreterSet ? '' : '; ATRIO_PY is not in the local settings'}.` : 'Role guard: no hook in the project settings.');
  }
  lines.push('', needsLine(s));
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

  constructor(model: PanelModel) {
    this.item = vscode.window.createStatusBarItem('atrio.status', vscode.StatusBarAlignment.Left, 50);
    this.item.name = 'ATRIO';
    this.item.command = 'atrio.sidebar.focus';
    this.sub = model.onDidChange((s) => this.update(s));
    if (model.snapshot) {
      this.update(model.snapshot);
    }
  }

  update(s: Snapshot): void {
    const heavy = readSettings().heavyWorkAt;
    this.item.text = statusText(s, heavy);
    this.item.tooltip = statusTooltip(s, heavy);
    const hot = s.roles.some(isHot);
    this.item.backgroundColor = hot ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    this.item.show();
  }

  dispose(): void {
    this.sub.dispose();
    this.item.dispose();
  }
}
