// Runs the extension inside a real VS Code (downloaded by @vscode/test-electron) on the sample project.
// On Linux without a display, run it under xvfb-run. VSCODE_TEST_VERSION picks the VS Code version
// (default: the lowest the extension supports, then 'stable' when ATRIO_VSCODE_TEST_BOTH=1).

import * as fs from 'fs';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';
import { cleanup, makeMachine, makeProject, tmp } from '../helpers';

async function runOn(version: string): Promise<void> {
  const workspace = makeProject();
  const machine = makeMachine({ now: Date.now() });
  const userData = tmp('userdata');
  fs.mkdirSync(path.join(workspace, '.vscode'), { recursive: true });
  fs.writeFileSync(
    path.join(workspace, '.vscode', 'settings.json'),
    JSON.stringify({ 'atrio.claudeConfigDir': machine, 'atrio.delivery': 'ask', 'atrio.activityHours': 48 }, null, 1),
  );
  try {
    await runTests({
      version,
      extensionDevelopmentPath: path.resolve(__dirname, '..', '..', '..'),
      extensionTestsPath: path.resolve(__dirname, 'suite', 'index'),
      launchArgs: [workspace, '--disable-extensions', '--disable-workspace-trust', '--user-data-dir', userData, '--skip-welcome', '--skip-release-notes'],
      extensionTestsEnv: { ATRIO_VSCODE_TEST_WORKSPACE: workspace, ATRIO_VSCODE_TEST_MACHINE: machine },
    });
  } finally {
    cleanup(workspace, machine, userData);
  }
}

async function main(): Promise<void> {
  const first = process.env.VSCODE_TEST_VERSION ?? '1.94.0';
  await runOn(first);
  if (process.env.ATRIO_VSCODE_TEST_BOTH === '1' && first !== 'stable') {
    await runOn('stable');
  }
}

main().catch((err) => {
  console.error('Integration tests failed:', err);
  process.exit(1);
});
