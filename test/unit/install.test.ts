import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import {
  atLeast,
  checkPrerequisites,
  entryCommand,
  findPython,
  gitBashFrom,
  hasInstallerCopy,
  installerSteps,
  installState,
  launchLine,
  MARKER_GLOB,
  parseInstallResult,
  parsePluginList,
  parseVersion,
  placeholders,
  pluginInstallArgs,
  profileState,
  Run,
  Runner,
  shown,
} from '../../src/actions/install';
import { MARKERS } from '../../src/data/project';
import { tmp } from '../helpers';

/** A stand-in for running programs: answers by the command line, and records what was asked. */
function fakeRunner(answers: Record<string, Partial<Run>>): Runner & { asked: string[] } {
  const asked: string[] = [];
  const f = async (command: string, args: string[]) => {
    const key = [command, ...args].join(' ');
    asked.push(key);
    const a = answers[key];
    return a ? { code: 0, stdout: '', stderr: '', ...a } : { code: null, stdout: '', stderr: '', error: 'spawn ENOENT' };
  };
  return Object.assign(f, { asked });
}

const LIST = JSON.stringify([
  { id: 'commit-commands@claude-plugins-official', version: '1.0.0', scope: 'user', enabled: true, installPath: '/x' },
  { id: 'atrio@ori-atary', version: '2.7.1', scope: 'user', enabled: true, installPath: '/y' },
]);

suite('Install ATRIO: what is installed', () => {
  test('the plugin list is read from --json, also with a warning printed before it; anything else is empty', () => {
    assert.strictEqual(parsePluginList(LIST).length, 2);
    assert.strictEqual(parsePluginList(`Warning: something\n${LIST}`)[1].id, 'atrio@ori-atary');
    assert.deepStrictEqual(parsePluginList('No plugins installed.'), []);
    assert.deepStrictEqual(parsePluginList('{"id":"atrio@x"}'), []);
    assert.deepStrictEqual(parsePluginList('[{"version":"1"}, 3, null]'), []);
  });

  test('the four cases: plugin, install.py, both, none; unknown when the list could not be read', () => {
    const plugins = parsePluginList(LIST);
    assert.strictEqual(installState(plugins, false), 'plugin');
    assert.strictEqual(installState(plugins, true), 'both');
    assert.strictEqual(installState([], true), 'installer');
    assert.strictEqual(installState([], false), 'none');
    assert.strictEqual(installState(undefined, false), 'unknown');
    assert.strictEqual(installState(undefined, true), 'installer');
  });

  test('a disabled plugin, a session-only one and a namesake are not ATRIO installed', () => {
    assert.strictEqual(installState([{ id: 'atrio@m', enabled: false }], false), 'none');
    assert.strictEqual(installState([{ id: 'atrio@inline', scope: 'session', enabled: true }], false), 'none');
    assert.strictEqual(installState([{ id: 'atrio-extras@m', enabled: true }], false), 'none');
    assert.strictEqual(installState([{ id: 'atrio@synced', scope: 'synced', enabled: true }], false), 'plugin');
  });

  test('the entry command is namespaced for the plugin, bare for install.py, and none otherwise', () => {
    assert.strictEqual(entryCommand('plugin'), '/atrio:atrio');
    assert.strictEqual(entryCommand('installer'), '/atrio');
    assert.strictEqual(entryCommand('both'), undefined);
    assert.strictEqual(entryCommand('none'), undefined);
  });

  test("install.py's copy is the link it makes at <config>/skills/atrio", async () => {
    const dir = tmp('install');
    try {
      assert.strictEqual(await hasInstallerCopy(dir), false);
      fs.mkdirSync(path.join(dir, 'skills', 'atrio'), { recursive: true });
      assert.strictEqual(await hasInstallerCopy(dir), true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

suite('Install ATRIO: the profile', () => {
  test("placeholders are the example profile's <...> marks, each once", () => {
    const text = 'model: <model id>\nwindow: <tokens, set after a live run>\nagain <model id>\npath: C:\\x\n';
    assert.deepStrictEqual(placeholders(text), ['<model id>', '<tokens, set after a live run>']);
    assert.deepStrictEqual(placeholders('python: "C:/Python313/python.exe"\na < b > c'), []);
  });

  test('missing, with placeholders, or ready', async () => {
    const dir = tmp('profile');
    try {
      assert.deepStrictEqual(await profileState(dir), { kind: 'missing' });
      fs.mkdirSync(path.join(dir, 'atrio'));
      fs.writeFileSync(path.join(dir, 'atrio', 'LOCAL.md'), 'cto: <model id>\n');
      assert.deepStrictEqual(await profileState(dir), { kind: 'placeholders', left: ['<model id>'] });
      fs.writeFileSync(path.join(dir, 'atrio', 'LOCAL.md'), 'cto: a-strong-model\n');
      assert.deepStrictEqual(await profileState(dir), { kind: 'ready' });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

suite('Install ATRIO: prerequisites', () => {
  test('versions are read from --version lines and compared part by part', () => {
    assert.deepStrictEqual(parseVersion('2.1.340 (Claude Code)'), [2, 1, 340]);
    assert.deepStrictEqual(parseVersion('Python 3.13'), [3, 13, 0]);
    assert.strictEqual(parseVersion('command not found'), undefined);
    assert.ok(atLeast([2, 1, 340], [2, 1, 340]));
    assert.ok(!atLeast([2, 1, 339], [2, 1, 340]));
    assert.ok(atLeast([3, 14, 0], [3, 13, 0]));
    assert.ok(!atLeast([3, 9, 9], [3, 13, 0]));
  });

  test('on Linux: an old Claude Code and an old Python are named with what was found; nothing is installed', async () => {
    const r = fakeRunner({
      'claude --version': { stdout: '2.1.339 (Claude Code)' },
      'git --version': { stdout: 'git version 2.47.1' },
      'python3 --version': { stdout: 'Python 3.12.3' },
    });
    const { checks, python } = await checkPrerequisites('claude', { runner: r, platform: 'linux' });
    const by = Object.fromEntries(checks.map((c) => [c.name, c]));
    assert.strictEqual(by['Claude Code'].ok, false);
    assert.match(by['Claude Code'].detail, /2\.1\.339 found: ATRIO needs 2\.1\.340/);
    assert.strictEqual(by.Git.ok, true);
    assert.strictEqual(by.Python.ok, false);
    assert.match(by.Python.detail, /python3: 3\.12\.3/);
    assert.strictEqual(python, undefined);
    assert.ok(!('Git Bash' in by), 'Git Bash is checked on Windows only');
    assert.ok(r.asked.every((a) => /--version$/.test(a)), r.asked.join(' | '));
  });

  test('a Claude Code that does not start says to set its full path', async () => {
    const { checks } = await checkPrerequisites('claude', { runner: fakeRunner({}), platform: 'linux' });
    assert.match(checks[0].detail, /did not start .* atrio\.claudeCommand/);
  });

  test('on Windows: py -3.13 is tried first, and Git Bash is found beside git', async () => {
    const r = fakeRunner({
      'claude --version': { stdout: '2.1.346 (Claude Code)' },
      'git --version': { stdout: 'git version 2.47.1.windows.1' },
      'git --exec-path': { stdout: 'C:/Program Files/Git/mingw64/libexec/git-core\n' },
      'py -3.13 --version': { stdout: 'Python 3.13.1' },
    });
    const { checks, python } = await checkPrerequisites('claude', { runner: r, platform: 'win32', exists: async () => true });
    assert.ok(checks.every((c) => c.ok), JSON.stringify(checks));
    assert.deepStrictEqual(python && [python.command, ...python.args], ['py', '-3.13']);
    assert.strictEqual(checks.find((c) => c.name === 'Git Bash')?.detail, 'C:\\Program Files\\Git\\bin\\bash.exe');
  });

  test('Git Bash is not found where git is not Git for Windows', async () => {
    assert.strictEqual(gitBashFrom('/usr/lib/git-core'), undefined);
    const r = fakeRunner({ 'claude --version': { stdout: '2.1.346' }, 'git --version': { stdout: 'git version 2.4' }, 'git --exec-path': { stdout: 'C:/tools/git-core' }, 'py -3.13 --version': { stdout: 'Python 3.13.0' } });
    const { checks } = await checkPrerequisites('claude', { runner: r, platform: 'win32', exists: async () => true });
    assert.strictEqual(checks.find((c) => c.name === 'Git Bash')?.ok, false);
  });

  test('the first Python 3.13 or later wins; older ones are listed', async () => {
    const r = fakeRunner({ 'python3 --version': { stdout: 'Python 3.11.2' }, 'python --version': { stderr: 'Python 3.13.2' } });
    const got = await findPython(r, 'linux');
    assert.strictEqual(got.python?.command, 'python');
    assert.deepStrictEqual(got.seen, ['python3: 3.11.2']);
  });
});

suite('Install ATRIO: the commands it runs', () => {
  test('the plugin route: a full id installs from a known marketplace; a name needs a marketplace source', () => {
    assert.deepStrictEqual(pluginInstallArgs({ plugin: 'atrio@claude-plugins-official', marketplace: '' }), { args: ['plugin', 'install', 'atrio@claude-plugins-official', '--json'] });
    assert.deepStrictEqual(pluginInstallArgs({ plugin: 'atrio', marketplace: 'ori-atary/atrio' }), { args: ['plugin', 'install', 'atrio', '--marketplace', 'ori-atary/atrio', '--json'] });
    const none = pluginInstallArgs({ plugin: 'atrio', marketplace: '' });
    assert.ok('why' in none && /no marketplace offers/.test(none.why));
  });

  test('a setting cannot slip an option or a second word into the command', () => {
    assert.ok('why' in pluginInstallArgs({ plugin: '--scope=project', marketplace: 'x/y' }));
    assert.ok('why' in pluginInstallArgs({ plugin: 'atrio; rm -rf', marketplace: 'x/y' }));
    assert.ok('why' in pluginInstallArgs({ plugin: 'atrio', marketplace: '--yes' }));
  });

  test("the result is the --json run's last line: outcome ok or failed", () => {
    assert.deepStrictEqual(parseInstallResult('Some text\n{"command":"install","outcome":"ok","message":"Installed plugin: atrio@m (scope: user)"}\n'), { ok: true, message: 'Installed plugin: atrio@m (scope: user)', failureCode: undefined });
    assert.deepStrictEqual(parseInstallResult('{"command":"install","outcome":"failed","message":"not found","failureCode":"plugin_not_found"}'), { ok: false, message: 'not found', failureCode: 'plugin_not_found' });
    assert.strictEqual(parseInstallResult('error: unknown option'), undefined);
  });

  test("install.py's steps: clone, the dry run, then the install, with the chosen Python", () => {
    const s = installerSteps(path.join('home', 'atrio'), { command: 'py', args: ['-3.13'], version: '3.13.1' });
    assert.deepStrictEqual(s.clone, ['clone', 'https://github.com/ori-atary/atrio.git', path.join('home', 'atrio')]);
    assert.deepStrictEqual(s.dryRun, ['-3.13', path.join('home', 'atrio', 'install.py'), '--dry-run']);
    assert.deepStrictEqual(s.install, ['-3.13', path.join('home', 'atrio', 'install.py')]);
  });

  test('a command is shown with its spaced words quoted', () => {
    assert.strictEqual(shown('git', ['clone', 'https://x', 'C:\\My Code\\atrio']), 'git clone https://x "C:\\My Code\\atrio"');
  });

  test('Claude Code is started in the terminal as given, quoted when its path has a space', () => {
    assert.strictEqual(launchLine('claude', 'linux'), 'claude');
    assert.strictEqual(launchLine('C:\\Program Files\\Claude\\claude.exe', 'win32'), '& "C:\\Program Files\\Claude\\claude.exe"');
    assert.strictEqual(launchLine('/opt/my tools/claude', 'linux'), '"/opt/my tools/claude"');
  });

  test("the watch after set-up looks for the panel's own markers", () => {
    assert.strictEqual(MARKER_GLOB, `{${MARKERS.join(',')}}`);
  });
});

suite('Install ATRIO: the welcome view', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'package.json'), 'utf8'));
  const welcome: { contents: string; when: string }[] = pkg.contributes.viewsWelcome;
  const declared = new Set<string>(pkg.contributes.commands.map((c: { command: string }) => c.command));

  test('every case has its text, on the no-project and no-folder views, only in a trusted folder', () => {
    for (const s of ['none', 'unknown', 'plugin', 'installer', 'both']) {
      const e = welcome.find((w) => w.when.includes(`atrio.installState == ${s}`));
      assert.ok(e, s);
      assert.match(e.when, /isWorkspaceTrusted/);
      assert.match(e.when, /atrio\.state == none \|\| atrio\.state == noFolder/);
    }
    assert.ok(welcome.some((w) => /!isWorkspaceTrusted/.test(w.when) && /trust this folder/i.test(w.contents)));
  });

  test('the install entry carries the /plugins hint, and set-up says the CEO presses Enter', () => {
    assert.match(welcome.find((w) => w.when.includes('installState == none'))!.contents, /Prefer clicking\? Type \/plugins in the Claude Code panel\./);
    assert.match(welcome.find((w) => w.when.includes('installState == plugin'))!.contents, /\/atrio:atrio typed, and you press Enter/);
  });

  test('every command a welcome entry links to is declared', () => {
    for (const w of welcome) {
      for (const m of w.contents.matchAll(/\(command:([a-zA-Z.]+)/g)) {
        assert.ok(declared.has(m[1]) || m[1].startsWith('vscode.') || m[1].startsWith('workbench.'), m[1]);
      }
    }
  });

  test('a folder that is not trusted cannot set the plugin or the marketplace', () => {
    const r: string[] = pkg.capabilities.untrustedWorkspaces.restrictedConfigurations;
    assert.ok(r.includes('atrio.install.plugin') && r.includes('atrio.install.marketplace'));
  });
});
