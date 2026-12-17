// Runs the extension inside a real VS Code (downloaded by @vscode/test-electron) on the sample project.
// On Linux without a display, run it under xvfb-run. VSCODE_TEST_VERSION picks the VS Code version
// (default: the lowest the extension supports, then 'stable' when ATRIO_VSCODE_TEST_BOTH=1).
// VSCODE_EXECUTABLE_PATH runs an installed VS Code instead of downloading one (for machines that cannot reach the
// download server); as root, Electron also needs --no-sandbox, which is added when the process runs as root.

import * as fs from 'fs';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';
import { cleanup, makeMachine, makeProject, tmp } from '../helpers';

async function runOn(version: string, executable?: string): Promise<void> {
  const workspace = makeProject({ now: Date.now() });
  const machine = makeMachine({ now: Date.now() });
  const userData = tmp('userdata');
  fs.mkdirSync(path.join(workspace, '.vscode'), { recursive: true });
  fs.writeFileSync(
    path.join(workspace, '.vscode', 'settings.json'),
    JSON.stringify({ 'atrio.claudeConfigDir': machine, 'atrio.delivery': 'ask', 'atrio.activityHours': 48 }, null, 1),
  );
  try {
    await runTests({
      ...(executable ? { vscodeExecutablePath: executable } : { version }),
      extensionDevelopmentPath: path.resolve(__dirname, '..', '..', '..'),
      extensionTestsPath: path.resolve(__dirname, 'suite', 'index'),
      launchArgs: [workspace, '--disable-extensions', '--disable-workspace-trust', '--user-data-dir', userData, '--skip-welcome', '--skip-release-notes', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
      extensionTestsEnv: { ATRIO_VSCODE_TEST_WORKSPACE: workspace, ATRIO_VSCODE_TEST_MACHINE: machine },
    });
  } finally {
    cleanup(workspace, machine, userData);
  }
}

/** A window whose folder holds no ATRIO project: the extension must still start and say so. */
async function runIdle(version: string, executable?: string): Promise<void> {
  const workspace = tmp('empty');
  const userData = tmp('userdata');
  try {
    await runTests({
      ...(executable ? { vscodeExecutablePath: executable } : { version }),
      extensionDevelopmentPath: path.resolve(__dirname, '..', '..', '..'),
      extensionTestsPath: path.resolve(__dirname, 'suite', 'index'),
      launchArgs: [workspace, '--disable-extensions', '--disable-workspace-trust', '--user-data-dir', userData, '--skip-welcome', '--skip-release-notes', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
      extensionTestsEnv: { ATRIO_VSCODE_TEST_SUITE: 'idle' },
    });
  } finally {
    cleanup(workspace, userData);
  }
}

async function both(version: string, executable?: string): Promise<void> {
  await runOn(version, executable);
  await runIdle(version, executable);
}

async function main(): Promise<void> {
  const installed = process.env.VSCODE_EXECUTABLE_PATH;
  if (installed) {
    await both('installed', installed);
    return;
  }
  const first = process.env.VSCODE_TEST_VERSION ?? '1.94.0';
  await both(first);
  if (process.env.ATRIO_VSCODE_TEST_BOTH === '1' && first !== 'stable') {
    await both('stable');
  }
}

main().catch((err) => {
  console.error('Integration tests failed:', err);
  process.exit(1);
});
