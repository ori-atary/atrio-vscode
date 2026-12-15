// The status bar line: each role's context use, a mark at the hand-over line, and whether the role guard is set in
// the project's settings. "Set in settings" is what the panel can see; whether the hook runs is the guard's own
// business, so the bar does not say "armed".

import * as vscode from 'vscode';
import { PanelModel } from '../model';
import { RoleView, Snapshot } from '../data/types';

export function roleText(r: RoleView): string {
  const short = r.kind === 'tl' ? (r.seat === 'tl' ? 'TL' : `TL ${r.seat.slice(3)}`) : r.label;
  const g = r.gauge;
  if (!r.sessionId) {
    return `${short} -`;
  }
  if (!g || g.pct === null) {
    return g?.handedOff ? `${short} handed over` : `${short} ?`;
  }
  const mark = g.alarm || g.pct >= r.handOffAt ? ' $(warning)' : g.pct >= r.handOffAt - 5 ? ' $(clock)' : '';
  return `${short} ${g.pct}%${mark}`;
}

export function statusText(s: Snapshot): string {
  const parts = ['$(organization) ATRIO'];
  if (!s.ok) {
    return `${parts[0]} $(error)`;
  }
  parts.push(...s.roles.map(roleText));
  if (s.needs.length) {
    parts.push(`$(bell) ${s.needs.length}`);
  }
  return parts.join('  |  ');
}

export function statusTooltip(s: Snapshot): vscode.MarkdownString {
  const md = new vscode.MarkdownString(undefined, true);
  md.isTrusted = false;
  md.supportHtml = false;
  // Only the fixed heading is markdown; everything read from the project goes in as plain text.
  md.appendMarkdown(`**ATRIO${s.project.version && /^[0-9][0-9.]*$/.test(s.project.version) ? ` v${s.project.version}` : ''}**`);
  const lines: string[] = [` (${s.project.name})`, ''];
  for (const r of s.roles) {
    const g = r.gauge;
    const pct = g && g.pct !== null ? `${g.pct}% (hand-over at ${r.handOffAt}%)` : 'no reading';
    lines.push(`- ${r.label}: ${r.activity}, ${pct}`);
  }
  if (s.guard) {
    lines.push('', s.guard.hookInSettings ? `Role guard: the hook is in ${s.guard.src.file}${s.guard.interpreterSet ? '' : '; ATRIO_PY is not in the local settings'}.` : 'Role guard: no hook in the project settings.');
  }
  if (s.needs.length) {
    lines.push('', `${s.needs.length} item${s.needs.length > 1 ? 's' : ''} for you.`);
  }
  lines.push('', 'Click to open the panel.');
  md.appendText(lines.join('\n'));
  return md;
}

export class StatusBar implements vscode.Disposable {
  readonly item: vscode.StatusBarItem;
  private readonly sub: vscode.Disposable;

  constructor(model: PanelModel) {
    this.item = vscode.window.createStatusBarItem('atrio.ctoPanel.status', vscode.StatusBarAlignment.Left, 50);
    this.item.name = 'ATRIO CTO panel';
    this.item.command = 'atrio.ctoPanel.sidebar.focus';
    this.sub = model.onDidChange((s) => this.update(s));
    if (model.snapshot) {
      this.update(model.snapshot);
    }
  }

  update(s: Snapshot): void {
    this.item.text = statusText(s);
    this.item.tooltip = statusTooltip(s);
    const hot = s.roles.some((r) => r.gauge?.alarm || (r.gauge?.pct ?? 0) >= r.handOffAt);
    this.item.backgroundColor = hot ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    this.item.show();
  }

  dispose(): void {
    this.sub.dispose();
    this.item.dispose();
  }
}
