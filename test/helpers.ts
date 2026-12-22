// Builds the test world: a sample ATRIO project as a real git repository with a dated history, and a "machine"
// folder that stands in for the Claude config folder (the gauge's state and the session transcripts). The board
// files are checked-in fixtures in the formats the real repository uses; the dot folders are stored without their
// dot (dot-claude) so the fixture is not mistaken for this repository's own settings, and renamed on copy.

import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const FIXTURES = path.resolve(__dirname, '..', '..', 'test', 'fixtures');
export const NOW = Date.parse('2026-12-15T10:00:00Z');
export const SID = {
  cto: '11111111-aaaa-4bbb-8ccc-000000000001',
  architect: '22222222-aaaa-4bbb-8ccc-000000000002',
  tl: '33333333-aaaa-4bbb-8ccc-000000000003',
};

export function tmp(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), `atrio-panel-${prefix}-`));
}

function copyDir(from: string, to: string): void {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const target = path.join(to, e.name === 'dot-claude' ? '.claude' : e.name);
    if (e.isDirectory()) {
      copyDir(path.join(from, e.name), target);
    } else {
      fs.copyFileSync(path.join(from, e.name), target);
    }
  }
}

function git(cwd: string, args: string[], when?: string): string {
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid' };
  if (when) {
    Object.assign(env, { GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when });
  }
  return execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'commit.gpgsign=false', ...args], { cwd, env, encoding: 'utf8' });
}

/**
 * The sample project with eight commits between 06:00 and 09:40 UTC on 2026-12-15, one of each kind of move.
 * With `now` (a suite that runs on the real clock), the commits move forward by whole days so the last one is within
 * the day before `now`: the activity window counts back from the real clock, so fixed dates would fall out of it
 * two days after they were written. The times of day and the order stay the same.
 */
export function makeProject(opts: { now?: number } = {}): string {
  const last = Date.parse('2026-12-15T09:40:00Z');
  const shiftMs = opts.now === undefined ? 0 : Math.max(0, Math.floor((opts.now - last) / 86_400_000)) * 86_400_000;
  const at = (when: string) => (shiftMs ? new Date(Date.parse(when) + shiftMs).toISOString() : when);
  const root = tmp('project');
  const all = tmp('src');
  copyDir(path.join(FIXTURES, 'project'), all);
  const later = new Set([
    'board/decisions/2026-12-15-go-export-grant.md',
    'docs/consults/demo-20261214-2.md',
    'board/briefs/demo-20261215-1/lanes.md',
    'board/reviews/issue-demo-20261215-1-export-0a1b2c3d.md',
  ]);
  const move = (rel: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.copyFileSync(path.join(all, rel), path.join(root, rel));
  };
  const walk = (dir: string, base = ''): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), `${base}${e.name}/`) : [`${base}${e.name}`]));
  git(root, ['init', '-q']);
  for (const f of walk(all).filter((f) => !later.has(f))) {
    move(f);
  }
  const commit = (when: string, subject: string) => {
    git(root, ['add', '-A']);
    git(root, ['commit', '-q', '-m', subject], at(when));
  };
  commit('2026-12-15T06:00:00Z', 'Brief demo-20261215-1: the export command');
  move('board/decisions/2026-12-15-go-export-grant.md');
  commit('2026-12-15T07:00:00Z', "Record the CEO's go on the export's grant");
  move('docs/consults/demo-20261214-2.md');
  commit('2026-12-15T07:30:00Z', 'Consult demo-20261214-2: where the export writes its file');
  move('board/briefs/demo-20261215-1/lanes.md');
  commit('2026-12-15T08:00:00Z', 'Lanes of brief demo-20261215-1: E1 and E2');
  move('board/reviews/issue-demo-20261215-1-export-0a1b2c3d.md');
  commit('2026-12-15T09:00:00Z', 'Record the review of lane E1: PASS-WITH-MINORS');
  git(root, ['checkout', '-q', '-b', 'issue/demo-20261215-1-export']);
  fs.mkdirSync(path.join(root, 'tools'), { recursive: true });
  fs.writeFileSync(path.join(root, 'tools', 'export.py'), 'print("export")\n');
  commit('2026-12-15T09:10:00Z', 'Add the export command');
  git(root, ['checkout', '-q', 'main']);
  git(root, ['merge', '-q', '--no-ff', '-m', 'Merge issue/demo-20261215-1-export (lane E1)', 'issue/demo-20261215-1-export'], at('2026-12-15T09:20:00Z'));
  fs.appendFileSync(path.join(root, 'board/briefs/demo-20261214-5.md'), '\nThe tag follows the export.\n');
  commit('2026-12-15T09:30:00Z', 'Accept brief demo-20261214-5: numbered releases');
  fs.appendFileSync(path.join(root, 'board/state/tl.md'), '\n');
  commit('2026-12-15T09:40:00Z', 'TL state: lane E1 merged');
  fs.rmSync(all, { recursive: true, force: true });
  return root;
}

export interface MachineOptions {
  /** Gauge state overrides per role. */
  gauge?: Partial<Record<keyof typeof SID, Record<string, unknown>>>;
  now?: number;
}

function line(o: unknown): string {
  return JSON.stringify(o) + '\n';
}

/** The Claude config folder for the three sessions: gauge state and transcripts. */
export function makeMachine(opts: MachineOptions = {}): string {
  const now = opts.now ?? NOW;
  const dir = tmp('machine');
  const state = path.join(dir, 'roleopt-state');
  fs.mkdirSync(state, { recursive: true });
  const base = (pct: number, role: string) => ({
    role,
    seat: role.replace(/^atrio-/, ''),
    pct,
    reading: { used: pct * 4000, at: now / 1000 - 30 },
    capacity: { window: 400000, compacts_at: 65, source: 'profile' },
    fired: pct >= 55 ? ['soon'] : [],
    handed_off: false,
    seen: { prompt: now / 1000 - 60, 'post-tool': now / 1000 - 30 },
  });
  const states: Record<keyof typeof SID, Record<string, unknown>> = {
    cto: { ...base(42, 'atrio-cto'), ...(opts.gauge?.cto ?? {}) },
    architect: { ...base(18, 'atrio-architect'), ...(opts.gauge?.architect ?? {}) },
    tl: { ...base(57, 'atrio-tl'), ...(opts.gauge?.tl ?? {}) },
  };
  for (const k of Object.keys(SID) as (keyof typeof SID)[]) {
    fs.writeFileSync(path.join(state, `${SID[k]}.json`), JSON.stringify(states[k], null, 1));
  }

  // Lane E2's worker ended 15 minutes ago, or at midnight in the first minutes of a day: "Ended today" lists it at any hour.
  const endedAgo = Math.min(15, (now - new Date(now).setHours(0, 0, 0, 0)) / 60_000);
  const proj = path.join(dir, 'projects', 'sample-project');
  fs.mkdirSync(proj, { recursive: true });
  const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
  const user = (text: string, minAgo: number, extra: object = {}) => line({ type: 'user', timestamp: at(minAgo), message: { role: 'user', content: text }, ...extra });
  const asst = (content: unknown[], minAgo: number) => line({ type: 'assistant', timestamp: at(minAgo), message: { role: 'assistant', model: 'model-a', content } });

  fs.writeFileSync(
    path.join(proj, `${SID.cto}.jsonl`),
    user('/atrio-cto', 300) +
      line({ type: 'system', subtype: 'compact_boundary', timestamp: at(200) }) +
      user('<command-name>/compact</command-name>', 199) +
      user('Is the export on track?', 20) +
      asst([{ type: 'text', text: 'The export brief is out. Lane E1 is built and its review runs. One question waits on you.' }], 19) +
      user('ok', 18, { isMeta: true }),
  );
  fs.writeFileSync(path.join(proj, `${SID.architect}.jsonl`), user('/atrio-architect', 600) + asst([{ type: 'text', text: 'The consult on the export file is answered.' }], 500));

  const workerPrompt = 'Build lane E1 of brief demo-20261215-1 in .worktrees/demo-20261215-1-export.';
  // The prompt's first line names the brief; the rest is words the panel must never show (PROMPT-ONLY-WORDS).
  const reviewPrompt = 'Review for brief demo-20261215-1, lane E1, at 0a1b2c3d.\nPROMPT-ONLY-WORDS: read the diff with independent evidence.';
  fs.writeFileSync(
    path.join(proj, `${SID.tl}.jsonl`),
    user('/atrio-tl', 240) +
      asst([{ type: 'text', text: 'Starting lane E1 and its review.' }, { type: 'tool_use', id: 'toolu_w1', name: 'Agent', input: { description: 'Build lane E1: the export command', prompt: workerPrompt, subagent_type: 'atrio-worker' } }], 30) +
      asst([{ type: 'tool_use', id: 'toolu_r1', name: 'Agent', input: { description: 'Review lane E1 at 0a1b2c3d', prompt: reviewPrompt, subagent_type: 'atrio-reviewer', run_in_background: true } }], 29) +
      asst([{ type: 'tool_use', id: 'toolu_old', name: 'Task', input: { description: 'An old worker that finished', prompt: 'old', subagent_type: 'atrio-worker' } }], 28) +
      line({ type: 'user', timestamp: at(27), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_old', content: 'done' }] } }) +
      line({ type: 'assistant', timestamp: at(26), isSidechain: true, message: { role: 'assistant', content: [{ type: 'text', text: 'a side line that must not show' }] } }) +
      // Lane E2's first worker ended: Claude Code's notification by its call and its own id, and its meta finished.
      user('<task-notification> <task-id>g1</task-id> <tool-use-id>toolu_g1</tool-use-id> <status>completed</status> <summary>Agent "Lane E2 first build" finished</summary> </task-notification>', endedAgo),
  );
  const old = new Date(now - 10 * 60_000);
  for (const k of Object.values(SID)) {
    fs.utimesSync(path.join(proj, `${k}.jsonl`), old, old);
  }
  const subs = path.join(proj, SID.tl, 'subagents');
  fs.mkdirSync(subs, { recursive: true });
  // The reviewer's own transcript: its model, the context it holds, and its last step, a command whose own words
  // (a path and a token) must never show; only its description does.
  const side = (content: unknown[], minAgo: number, usage: object) =>
    line({ type: 'assistant', isSidechain: true, agentId: 'r1', timestamp: at(minAgo), message: { role: 'assistant', model: 'model-r', content, usage } });
  fs.writeFileSync(
    path.join(subs, 'agent-r1.jsonl'),
    user(reviewPrompt, 29, { isSidechain: true }) +
      side([{ type: 'tool_use', id: 's1', name: 'Read', input: { file_path: '/home/someone/demo/tools/export.py' } }], 5, { input_tokens: 3, cache_read_input_tokens: 20000, cache_creation_input_tokens: 1000 }) +
      side([{ type: 'tool_use', id: 's2', name: 'Bash', input: { command: 'cat /home/someone/.secrets/token-XYZ | grep export', description: 'Run the export tests' } }], 2, { input_tokens: 2, cache_read_input_tokens: 40000, cache_creation_input_tokens: 2000 }),
  );
  const t = new Date(now - 60_000);
  fs.utimesSync(path.join(subs, 'agent-r1.jsonl'), t, t);
  fs.writeFileSync(path.join(subs, 'agent-g1.jsonl'), user('Build lane E2 of brief demo-20261215-1.', 40, { isSidechain: true }));
  fs.writeFileSync(path.join(subs, 'agent-g1.meta.json'), JSON.stringify({ agentType: 'atrio-worker', description: 'Lane E2 first build', toolUseId: 'toolu_g1', requestShape: 'background', finished: true }));
  const g = new Date(now - endedAgo * 60_000);
  fs.utimesSync(path.join(subs, 'agent-g1.jsonl'), g, g);
  return dir;
}

/** A second Team Lead window, a made-up one: the same command as the plain Team Lead, and the newest gauge state. */
export const OTHER = '44444444-aaaa-4bbb-8ccc-000000000004';

export function secondTl(machine: string, seat = 'tl-backend'): void {
  const dir = path.join(machine, 'roleopt-state');
  const first = JSON.parse(fs.readFileSync(path.join(dir, `${SID.tl}.json`), 'utf8'));
  fs.writeFileSync(path.join(dir, `${OTHER}.json`), JSON.stringify({ ...first, seat, pct: 31, fired: [] }));
  // Older than the second window's, whatever the file system's clock made of writes so close together.
  const before = new Date(Date.now() - 60_000);
  for (const id of Object.values(SID)) {
    fs.utimesSync(path.join(dir, `${id}.json`), before, before);
  }
}

/** A seat file as the gauge writes it; a string goes in as it is, for a file that cannot be read. */
export function seatFile(root: string, seat: string, content: object | string): void {
  const dir = path.join(root, '.claude', 'atrio', 'seats');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${seat}.json`), typeof content === 'string' ? content : JSON.stringify(content));
}

// Removes the temporary folders. On Windows a file can stay locked for a moment after a watcher or a child
// process lets go of it (ENOTEMPTY, EBUSY, EPERM), so this retries; a folder that still will not go is left in the
// temporary folder with a note, since it says nothing about the panel.
export function cleanup(...dirs: string[]): void {
  for (const d of dirs) {
    try {
      fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      console.warn(`could not remove ${d}: ${(e as Error).message}`);
    }
  }
}

export const SUB_SID = '44444444-aaaa-4bbb-8ccc-000000000004';

/** A user's own slash command, as Claude Code writes it. */
export function commandLine(cwd: string, command: string, minAgo: number, now = NOW): string {
  return JSON.stringify({
    type: 'user',
    cwd,
    timestamp: new Date(now - minAgo * 60_000).toISOString(),
    message: { role: 'user', content: `<command-message>${command.slice(1)}</command-message>\n<command-name>${command}</command-name>` },
  });
}

/** A session's transcript in the folder Claude Code would give it, last written `agoMinutes` before now. */
export function writeSession(claudeDir: string, cwd: string, sessionId: string, lines: string[], agoMinutes = 10, now = NOW): string {
  const dir = path.join(claudeDir, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${sessionId}.jsonl`);
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const t = new Date(now - agoMinutes * 60_000);
  fs.utimesSync(file, t, t);
  return file;
}

/**
 * The sample project inside a folder of its own, with three sub-projects in its board's table: one with a repository
 * beside it and a Team Lead's window in the machine folder, one with a repository and no window, one not there.
 */
export function makeOrg(claudeDir: string, now?: number): { parent: string; root: string; sub: string } {
  const base = now ?? NOW;
  const parent = tmp('org');
  const root = path.join(parent, 'sample-hub');
  fs.renameSync(makeProject({ now }), root);
  fs.appendFileSync(
    path.join(root, 'board', 'BOARD.md'),
    '\n## Sub-projects\n\n| Sub-project | Repository | TL command |\n|---|---|---|\n| The tool | `sample-tool` | `/tool-tl` |\n| The docs | `sample-docs` | `/docs-tl` |\n| The rest | `sample-gone` | `/gone-tl` |\n',
  );
  const sub = path.join(parent, 'sample-tool');
  fs.mkdirSync(path.join(sub, 'board', 'state'), { recursive: true });
  fs.mkdirSync(path.join(parent, 'sample-docs'));
  fs.writeFileSync(path.join(sub, 'board', 'state', 'tl.md'), `# State\n\nLast event covered: the parser began in ${sub}.\n\n## Work in flight\n\n- The parser, in ${path.join(sub, 'src')}\n`);
  const at = (minAgo: number) => new Date(base - minAgo * 60_000).toISOString();
  const file = writeSession(claudeDir, sub, SUB_SID, [
    commandLine(sub, '/tool-tl', 60, base),
    JSON.stringify({
      type: 'assistant',
      timestamp: at(12),
      message: {
        role: 'assistant',
        model: 'model-a',
        usage: { input_tokens: 4, cache_read_input_tokens: 1200, cache_creation_input_tokens: 30 },
        content: [
          { type: 'text', text: `The parser is being built in ${path.join(sub, 'notes.md')}.` },
          { type: 'tool_use', id: 'toolu_s1', name: 'Agent', input: { description: 'Build the parser', prompt: 'Build it.', subagent_type: 'sample-worker', run_in_background: true } },
        ],
      },
    }),
  ], 10, base);
  const subs = path.join(file.slice(0, -'.jsonl'.length), 'subagents');
  fs.mkdirSync(subs, { recursive: true });
  const agent = (name: string, toolUseId: string, description: string, finished: boolean) => {
    fs.writeFileSync(path.join(subs, `agent-${name}.jsonl`), JSON.stringify({ type: 'user', isSidechain: true, timestamp: at(20), message: { role: 'user', content: 'Build it.' } }) + '\n');
    fs.writeFileSync(path.join(subs, `agent-${name}.meta.json`), JSON.stringify({ agentType: finished ? 'sample-reviewer' : 'sample-worker', description, toolUseId, requestShape: 'background', finished }));
    const t = new Date(base - 60_000);
    fs.utimesSync(path.join(subs, `agent-${name}.jsonl`), t, t);
  };
  agent('s1', 'toolu_s1', 'Build the parser', false);
  agent('s2', 'toolu_s2', 'Review the parser', true);
  return { parent, root, sub };
}
