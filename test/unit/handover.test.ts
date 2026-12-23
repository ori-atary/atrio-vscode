// What compact-roleopt reads: the notice in a transcript (past the tail too), and the state file's commit in git.

import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { prepareText } from '../../src/actions/stepRules';
import { readStateFile } from '../../src/data/board';
import { clearGitAnswers, mergeInFlight, stateCommit } from '../../src/data/git';
import { TAIL_BYTES, parseLines, readTranscriptView, resetEndScans } from '../../src/data/transcripts';
import { cleanup, tmp } from '../helpers';

const at = (s: number) => new Date(Date.parse('2026-12-15T10:00:00Z') + s * 1000).toISOString();
const line = (o: unknown) => JSON.stringify(o) + '\n';
const typed = (text: string, s: number, extra = {}) => line({ type: 'user', timestamp: at(s), message: { role: 'user', content: text }, ...extra });
const turn = (s: number, stop: string) => line({ type: 'assistant', timestamp: at(s), message: { role: 'assistant', stop_reason: stop, content: [{ type: 'text', text: 'ok' }] } });
const queued = (prompt: unknown, s: number, extra: object) => line({ type: 'attachment', timestamp: at(s), attachment: { type: 'queued_command', commandMode: 'prompt', prompt, ...extra } });
const NOTICE = prepareText(60);

suite('the Prepare notice in a transcript', () => {
  test('typed, and answered by the first turn that ends after it', () => {
    assert.deepStrictEqual(parseLines(typed(NOTICE, 1) + turn(2, 'tool_use')).notice, { at: Date.parse(at(1)) });
    assert.deepStrictEqual(parseLines(turn(0, 'end_turn') + typed(NOTICE, 1) + turn(2, 'tool_use') + turn(3, 'end_turn') + turn(4, 'end_turn')).notice, { at: Date.parse(at(1)), answeredAt: Date.parse(at(3)) });
  });

  test('queued while the window was busy: a person\'s counts, a peer\'s message does not', () => {
    assert.ok(parseLines(queued([{ type: 'text', text: NOTICE }], 1, { origin: { kind: 'human' } })).notice);
    assert.strictEqual(parseLines(queued(NOTICE, 1, { origin: { kind: 'peer' }, isMeta: true })).notice, undefined);
    assert.strictEqual(parseLines(typed(NOTICE, 1, { isMeta: true })).notice, undefined);
    assert.strictEqual(parseLines(line({ type: 'assistant', timestamp: at(1), message: { role: 'assistant', content: [{ type: 'text', text: NOTICE }] } })).notice, undefined);
  });

  test('a line Claude Code writes as the assistant (an API error, a usage limit) is no answer', () => {
    const own = (extra: object, model: string) => line({ type: 'assistant', timestamp: at(2), ...extra, message: { role: 'assistant', model, stop_reason: 'stop_sequence', content: [{ type: 'text', text: 'You have hit your weekly limit' }] } });
    for (const reply of [own({ isApiErrorMessage: true }, '<synthetic>'), own({}, '<synthetic>'), own({ isApiErrorMessage: true }, 'model-a')]) {
      assert.deepStrictEqual(parseLines(typed(NOTICE, 1) + reply).notice, { at: Date.parse(at(1)) });
      assert.deepStrictEqual(parseLines(typed(NOTICE, 1) + reply + turn(3, 'end_turn')).notice, { at: Date.parse(at(1)), answeredAt: Date.parse(at(3)) });
    }
  });

  test('a notice that has left the tail is still found; one never sent in a long file says how far back it looked', async () => {
    const dir = tmp('notice');
    const filler = typed('x'.repeat(2000), 10).repeat(Math.ceil((TAIL_BYTES + 1000) / 2000));
    try {
      resetEndScans();
      const file = path.join(dir, 'a.jsonl');
      fs.writeFileSync(file, typed(NOTICE, 1) + turn(2, 'end_turn') + filler);
      const v = await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 });
      assert.deepStrictEqual(v.notice, { at: Date.parse(at(1)), answeredAt: Date.parse(at(2)) });
      assert.strictEqual(v.readSince, 0, 'the scan reached the start');
      fs.appendFileSync(file, typed(NOTICE, 20));
      assert.deepStrictEqual((await readTranscriptView(file, { now: Date.now(), activeMinutes: 5 })).notice, { at: Date.parse(at(20)) });
    } finally {
      cleanup(dir);
    }
  });
});

suite('an empty list in a state file', () => {
  test('a "None." bullet is no item', async () => {
    const dir = tmp('none');
    try {
      fs.mkdirSync(path.join(dir, 'board', 'state'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'board', 'state', 'tl.md'), '# TL\n\n## Work in flight\n\n- None.\n\n## Messages received and not yet handled\n\n- none\n- None of the lanes has reported.\n');
      const s = await readStateFile(dir, 'tl');
      assert.deepStrictEqual(s?.inFlight, []);
      assert.deepStrictEqual(s?.received.map((x) => x.text), ['None of the lanes has reported.']);
    } finally {
      cleanup(dir);
    }
  });
});

suite('the state file in git', () => {
  test('committed and pushed, or which it is not; no write is made', async () => {
    const dir = tmp('commit');
    const remote = tmp('commit-remote');
    const git = (...a: string[]) => execFileSync('git', ['-c', 'init.defaultBranch=main', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, encoding: 'utf8' });
    const status = async (f = 'board/state/tl.md') => (await stateCommit(dir, f)).status;
    try {
      git('init', '-q');
      fs.mkdirSync(path.join(dir, 'board', 'state'), { recursive: true });
      const file = path.join(dir, 'board', 'state', 'tl.md');
      assert.strictEqual(await status(), 'missing');
      fs.writeFileSync(file, 'a\n');
      assert.strictEqual(await status(), 'uncommitted');
      git('add', '.');
      git('commit', '-q', '-m', 'one');
      assert.strictEqual(await status(), 'no-remote');
      assert.strictEqual((await stateCommit(dir, 'board/state/tl.md')).commit, git('rev-parse', 'HEAD').trim());
      execFileSync('git', ['init', '-q', '--bare', remote]);
      git('remote', 'add', 'origin', remote);
      // The config is in no stamp: a kept answer would stand for its 30 seconds.
      clearGitAnswers();
      assert.strictEqual(await status(), 'no-upstream');
      git('checkout', '-q', '--detach');
      assert.strictEqual(await status(), 'detached');
      git('checkout', '-q', 'main');
      fs.writeFileSync(path.join(dir, '.git', 'info', 'exclude'), 'board/state/own.md\n');
      fs.writeFileSync(path.join(dir, 'board', 'state', 'own.md'), 'x\n');
      assert.strictEqual(await status('board/state/own.md'), 'ignored');
      git('push', '-q', '-u', 'origin', 'main');
      assert.strictEqual(await status(), 'ok');
      fs.writeFileSync(file, 'b\n');
      assert.strictEqual(await status(), 'uncommitted');
      git('commit', '-q', '-am', 'two');
      assert.strictEqual(await status(), 'unpushed');
      git('push', '-q');
      const head = git('rev-parse', 'HEAD');
      assert.strictEqual(await status(), 'ok');
      assert.strictEqual(git('rev-parse', 'HEAD'), head);
      assert.strictEqual(await status('../outside.md'), 'bad-path');
      assert.strictEqual(await status(file), 'bad-path');
      assert.strictEqual(await mergeInFlight(dir), false);
      fs.writeFileSync(path.join(dir, '.git', 'MERGE_HEAD'), head);
      assert.strictEqual(await mergeInFlight(dir), true);
      git('worktree', 'add', '-q', path.join(dir, 'wt'), '-b', 'side');
      assert.strictEqual(await mergeInFlight(path.join(dir, 'wt')), false, 'a linked worktree reads its own git folder');
      assert.strictEqual((await stateCommit(path.join(dir, 'nowhere'), 'a.md')).status, 'no-git');
    } finally {
      cleanup(dir, remote);
    }
  });
});
