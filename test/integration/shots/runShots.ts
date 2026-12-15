// Takes screenshots of every view in a real VS Code, for the README and for a by-eye check (Linux, under xvfb-run,
// with ImageMagick's `import` on the PATH). Nothing here is a test: it opens the views and photographs the screen.
//
//   xvfb-run -a -s "-screen 0 1440x900x24" node out/test/integration/shots/runShots.js <out folder>
//
// SHOTS_WORKSPACE: the project to open (default: the sample project, with the sample machine). SHOTS_MACHINE: the
// Claude config folder to read (default: the sample machine, or an empty folder with SHOTS_WORKSPACE).
// SHOTS_THEMES: comma-separated, from light and dark (default both). VSCODE_EXECUTABLE_PATH or VSCODE_TEST_VERSION
// pick the VS Code, as in runTests.

import * as fs from 'fs';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';
import { cleanup, makeMachine, makeProject, tmp } from '../../helpers';

const THEMES: Record<string, string> = { light: 'Default Light Modern', dark: 'Default Dark Modern' };

async function shoot(out: string, theme: string, workspace: string, machine: string): Promise<void> {
  const userData = tmp('userdata');
  fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(userData, 'User', 'settings.json'),
    JSON.stringify(
      {
        'workbench.colorTheme': THEMES[theme],
        'window.newWindowDimensions': 'maximized',
        'window.restoreWindows': 'none',
        'window.titleBarStyle': 'custom',
        'workbench.startupEditor': 'none',
        'workbench.tips.enabled': false,
        'workbench.secondarySideBar.defaultVisibility': 'hidden',
        'workbench.layoutControl.enabled': false,
        'chat.commandCenter.enabled': false,
        'chat.disableAIFeatures': true,
        'telemetry.telemetryLevel': 'off',
        'update.mode': 'none',
        'extensions.autoCheckUpdates': false,
        'extensions.ignoreRecommendations': true,
        'git.enabled': false,
        'scm.showActionButton': false,
        'atrio.claudeConfigDir': machine,
        'atrio.activityHours': Number(process.env.SHOTS_ACTIVITY_HOURS ?? 48),
      },
      null,
      1,
    ),
  );
  const executable = process.env.VSCODE_EXECUTABLE_PATH;
  try {
    await runTests({
      ...(executable ? { vscodeExecutablePath: executable } : { version: process.env.VSCODE_TEST_VERSION ?? 'stable' }),
      extensionDevelopmentPath: path.resolve(__dirname, '..', '..', '..', '..'),
      extensionTestsPath: path.resolve(__dirname, 'index'),
      launchArgs: [workspace, '--disable-extensions', '--disable-workspace-trust', '--user-data-dir', userData, '--skip-welcome', '--skip-release-notes', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
      extensionTestsEnv: { ATRIO_SHOTS_OUT: out, ATRIO_SHOTS_THEME: theme },
    });
  } finally {
    cleanup(userData);
  }
}

async function main(): Promise<void> {
  const out = path.resolve(process.argv[2] ?? 'shots');
  fs.mkdirSync(out, { recursive: true });
  const given = process.env.SHOTS_WORKSPACE;
  const workspace = given ?? makeProject();
  const machine = process.env.SHOTS_MACHINE ?? (given ? tmp('empty-machine') : makeMachine({ now: Date.now() }));
  try {
    for (const theme of (process.env.SHOTS_THEMES ?? 'light,dark').split(',')) {
      await shoot(out, theme.trim(), workspace, machine);
    }
  } finally {
    cleanup(...(given ? [] : [workspace]), ...(process.env.SHOTS_MACHINE ? [] : [machine]));
  }
}

main().catch((err) => {
  console.error('Screenshots failed:', err);
  process.exit(1);
});
