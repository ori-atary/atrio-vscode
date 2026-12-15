// Drives the demo's pseudo organisation (demo/pseudo_org.py) beat by beat while ATRIO for VS Code watches it in a
// real VS Code, and writes what the panel showed, how long each change took to appear, and screenshots. Linux,
// under xvfb-run, with ImageMagick's `import` on the PATH. Nothing here is part of the test suite.
//
//   python3 demo/pseudo_org.py setup --project P --config C --atrio S
//   LIVE_PROJECT=P LIVE_CONFIG=C LIVE_ATRIO=S xvfb-run -a -s "-screen 0 1440x900x24" node out/test/integration/live/runLive.js <out>

import * as fs from 'fs';
import * as path from 'path';
import { runTests } from '@vscode/test-electron';
import { cleanup, tmp } from '../../helpers';

async function main(): Promise<void> {
  const out = path.resolve(process.argv[2] ?? 'live');
  fs.mkdirSync(out, { recursive: true });
  const project = process.env.LIVE_PROJECT as string;
  const config = process.env.LIVE_CONFIG as string;
  const userData = tmp('userdata');
  fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
  fs.writeFileSync(
    path.join(userData, 'User', 'settings.json'),
    JSON.stringify({
      'workbench.colorTheme': process.env.LIVE_THEME === 'light' ? 'Default Light Modern' : 'Default Dark Modern',
      'window.newWindowDimensions': 'maximized',
      'window.restoreWindows': 'none',
      'window.titleBarStyle': 'custom',
      'workbench.startupEditor': 'none',
      'workbench.tips.enabled': false,
      'workbench.secondarySideBar.defaultVisibility': 'hidden',
      'chat.disableAIFeatures': true,
      'telemetry.telemetryLevel': 'off',
      'update.mode': 'none',
      'extensions.autoCheckUpdates': false,
      'git.enabled': false,
      'terminal.integrated.enablePersistentSessions': false,
      'atrio.claudeConfigDir': config,
      'atrio.activityHours': 72,
    }),
  );
  const executable = process.env.VSCODE_EXECUTABLE_PATH;
  try {
    await runTests({
      ...(executable ? { vscodeExecutablePath: executable } : { version: process.env.VSCODE_TEST_VERSION ?? 'stable' }),
      extensionDevelopmentPath: path.resolve(__dirname, '..', '..', '..', '..'),
      extensionTestsPath: path.resolve(__dirname, 'index'),
      launchArgs: [project, '--disable-extensions', '--disable-workspace-trust', '--user-data-dir', userData, '--skip-welcome', '--skip-release-notes', ...(process.getuid?.() === 0 ? ['--no-sandbox'] : [])],
      extensionTestsEnv: { LIVE_OUT: out, LIVE_PROJECT: project, LIVE_CONFIG: config, LIVE_ATRIO: process.env.LIVE_ATRIO as string },
    });
  } finally {
    cleanup(userData);
  }
}

main().catch((err) => {
  console.error('The live run failed:', err);
  process.exit(1);
});
