// The help actions: a bug report and a question go to the extension's public GitHub issues, by two fixed addresses
// that no record can change; the details for a report are versions and the system only, never project content.

import * as os from 'os';
import * as vscode from 'vscode';

export const ISSUES = 'https://github.com/ori-atary/atrio-vscode/issues';
export const NEW_BUG = ISSUES + '/new?template=bug.md';

export type HelpWhat = 'bug' | 'support' | 'details' | 'log';

export function reportDetails(extVersion: string, atrioVersion: string | undefined): string {
  return [
    `ATRIO for VS Code: ${extVersion}`,
    `VS Code: ${vscode.version}`,
    `ATRIO Standard: ${atrioVersion ?? 'not read'}`,
    `System: ${os.type()} ${os.release()} (${process.arch})`,
  ].join('\n');
}

export async function runHelp(what: HelpWhat, extVersion: string, atrioVersion: string | undefined, log: vscode.OutputChannel): Promise<void> {
  if (what === 'bug') {
    await vscode.env.openExternal(vscode.Uri.parse(NEW_BUG));
  } else if (what === 'support') {
    await vscode.env.openExternal(vscode.Uri.parse(ISSUES));
  } else if (what === 'details') {
    await vscode.env.clipboard.writeText(reportDetails(extVersion, atrioVersion));
    void vscode.window.showInformationMessage('Copied the versions and the system, for a bug report. No project content is in it.');
  } else if (what === 'log') {
    log.show();
  }
}

/** Without a project open, Help is a short list of the same actions. */
export async function pickHelp(extVersion: string, log: vscode.OutputChannel): Promise<void> {
  const items: (vscode.QuickPickItem & { what: HelpWhat })[] = [
    { label: 'Report a bug', description: 'a new issue on the extension\'s GitHub page', what: 'bug' },
    { label: 'Ask for help', description: 'the extension\'s GitHub issues', what: 'support' },
    { label: 'Copy details for a report', description: 'versions and the system only', what: 'details' },
    { label: 'Show the panel\'s log', what: 'log' },
  ];
  const got = await vscode.window.showQuickPick(items, { title: 'ATRIO for VS Code: help' });
  if (got) {
    await runHelp(got.what, extVersion, undefined, log);
  }
}
