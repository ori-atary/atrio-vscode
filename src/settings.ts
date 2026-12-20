// The extension's settings, read in one place, each clamped to a sane range so a typo cannot make the panel poll
// every millisecond or read a year of history.

import * as vscode from 'vscode';

export type DeliveryMode = 'ask' | 'clipboard' | 'terminal' | 'claudePanel';

export interface Settings {
  projectFolder: string;
  claudeConfigDir: string;
  gaugeStateDir: string;
  readTranscripts: boolean;
  backlogTop: number;
  pollSeconds: number;
  activityHours: number;
  roadmapFile: string;
  delivery: DeliveryMode;
  claudePanelLink: boolean;
  safeReset: boolean;
  modelSummaries: boolean;
  modelSummaryBudgetUsd: number;
  claudeCommand: string;
  grillMe: boolean;
  /** The CEO's line for high-volume work on the gauge, in percent; 0 turns it off. Earlier-form seats only: a v2.7 seat has the gauge's own short-step line. */
  heavyWorkAt: number;
  /** ATRIO's plugin: its name, or a full name@marketplace id once a marketplace Claude Code knows lists it. */
  installPlugin: string;
  /** A marketplace source to add and install the plugin from in one step; empty while none offers it. */
  installMarketplace: string;
  /** Seconds to wait for Claude Code to start before the entry command is typed into its prompt. */
  installTypeDelaySeconds: number;
}

function clamp(n: number, lo: number, hi: number, fallback: number): number {
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
}

export function readSettings(): Settings {
  const c = vscode.workspace.getConfiguration('atrio');
  const delivery = c.get<string>('delivery', 'ask');
  return {
    projectFolder: c.get<string>('projectFolder', '').trim(),
    claudeConfigDir: c.get<string>('claudeConfigDir', '').trim(),
    gaugeStateDir: c.get<string>('gaugeStateDir', '').trim(),
    readTranscripts: c.get<boolean>('readTranscripts', true),
    backlogTop: clamp(c.get<number>('backlogTop', 4), 0, 20, 4),
    pollSeconds: clamp(c.get<number>('pollSeconds', 10), 3, 300, 10),
    activityHours: clamp(c.get<number>('activityHours', 24), 1, 24 * 14, 24),
    roadmapFile: c.get<string>('roadmapFile', '').trim(),
    delivery: (['ask', 'clipboard', 'terminal', 'claudePanel'].includes(delivery) ? delivery : 'ask') as DeliveryMode,
    claudePanelLink: c.get<boolean>('experimental.claudePanelLink', false),
    safeReset: c.get<boolean>('experimental.safeReset', false),
    modelSummaries: c.get<boolean>('experimental.modelSummaries', false),
    modelSummaryBudgetUsd: clamp(c.get<number>('modelSummaryBudgetUsd', 0.25), 0.01, 5, 0.25),
    claudeCommand: c.get<string>('claudeCommand', 'claude').trim() || 'claude',
    grillMe: c.get<boolean>('grillMe', false),
    heavyWorkAt: clamp(Math.round(c.get<number>('heavyWorkAt', 55)), 0, 95, 55),
    installPlugin: c.get<string>('install.plugin', 'atrio').trim() || 'atrio',
    installMarketplace: c.get<string>('install.marketplace', '').trim(),
    installTypeDelaySeconds: clamp(c.get<number>('install.typeDelaySeconds', 6), 1, 60, 6),
  };
}
