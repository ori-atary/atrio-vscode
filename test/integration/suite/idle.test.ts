// The extension in a real VS Code whose folder holds no ATRIO project: it still starts, so its icon shows, and its
// sidebar shows the welcome text with a way to open or choose the project.

import * as assert from 'assert';
import * as vscode from 'vscode';
import type { PanelApi } from '../../../src/extension';

async function until<T>(what: string, get: () => T | undefined, ms = 30_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = get();
    if (v) {
      return v;
    }
    if (Date.now() > end) {
      throw new Error(`timed out waiting for ${what}`);
    }
    await new Promise((r) => setTimeout(r, 150));
  }
}

suite('ATRIO for VS Code, in a window with no ATRIO project', () => {
  test('it starts by itself, without a project, so the ATRIO icon shows', async () => {
    const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'atrio-vscode');
    assert.ok(ext, 'the extension is installed in the test host');
    await until('the extension to start on its own', () => ext.isActive || undefined);
    const api = ext.exports as PanelApi;
    assert.strictEqual(api.root, undefined);
    assert.strictEqual(api.state, 'none');
  });

  test('the ATRIO view opens and its commands are there', async () => {
    await vscode.commands.executeCommand('workbench.view.extension.atrio');
    const have = await vscode.commands.getCommands(true);
    for (const c of ['atrio.chooseProjectFolder', 'atrio.showLog', 'atrio.openMap']) {
      assert.ok(have.includes(c), c);
    }
  });

  test('Install ATRIO, Set up a project and Open the profile are there, and the panel has read what is installed', async () => {
    const have = await vscode.commands.getCommands(true);
    for (const c of ['atrio.installAtrio', 'atrio.setupProject', 'atrio.openProfile']) {
      assert.ok(have.includes(c), c);
    }
    const ext = vscode.extensions.all.find((e) => e.packageJSON.name === 'atrio-vscode');
    const api = ext?.exports as PanelApi;
    // The test machine may or may not have Claude Code: either way the panel settles on one of its cases.
    const state = api.installState();
    assert.ok(['plugin', 'installer', 'both', 'none', 'unknown'].includes(state), state);
  });
});
