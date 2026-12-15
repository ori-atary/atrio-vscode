import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { readActivity } from '../../src/data/activity';
import { parseGauge } from '../../src/data/gauge';
import { inFlight, inFlightList, parseBrief, safeId } from '../../src/data/board';
import { readProject, safeBranch } from '../../src/data/project';
import { NOW, cleanup, makeProject, tmp } from '../helpers';

// The guards a reviewer asked for: what the project's own files may make the panel type or run.
suite('guards on what the project files can make the panel do', () => {
  test('a branch name that git could take as an option, or that is not a plain name, is refused', () => {
    for (const ok of ['main', 'release/2.6', 'feature/vscode-cto-panel', 'v2.6']) {
      assert.ok(safeBranch(ok), ok);
    }
    for (const bad of ['--output=/tmp/x', '-p', '', 'a..b', 'a//b', 'a/', 'x.lock', 'a b', 'a;b', 'a\nb']) {
      assert.ok(!safeBranch(bad), JSON.stringify(bad));
    }
  });

  test('git is never run with an option for a branch, and no file is written', async () => {
    const root = makeProject();
    try {
      const target = path.join(root, 'written-by-git.txt');
      const r = await readActivity(root, { hours: 24, now: NOW, branch: `--output=${target}` });
      assert.deepStrictEqual(r.events, []);
      assert.match(r.note ?? '', /not a plain branch name/);
      assert.ok(!fs.existsSync(target));
    } finally {
      cleanup(root);
    }
  });

  test('roleopt.json: a role key or an oldtonew name that is not a plain skill name is not used', async () => {
    const root = tmp('cto-guard-');
    try {
      fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
      fs.writeFileSync(
        path.join(root, '.claude', 'roleopt.json'),
        JSON.stringify({
          roles: {
            'demo-cto': { hand_off_at: 55, oldtonew: 'demo-cto-oldtonew\nrm -rf x' },
            'demo-tl': { hand_off_at: 200 },
            'bad key\n': { hand_off_at: 60 },
          },
        }),
      );
      const p = await readProject(root);
      assert.ok(!Object.keys(p.roles).some((k) => k.includes('\n') || k.includes(' ')));
      assert.strictEqual(p.roles['demo-cto'].oldtonew, 'demo-cto-oldtonew');
      assert.strictEqual(p.roles['demo-cto'].handOffAt, 55);
      assert.strictEqual(p.roles['demo-tl'].handOffAt, 60);
      assert.ok(p.warnings.some((w) => /not a plain skill name/.test(w)));
    } finally {
      cleanup(root);
    }
  });

  test('a gauge fault stands until a newer reading, unless its signature is still set', () => {
    const fault = { at: 100, why: 'the cap moved' };
    assert.strictEqual(parseGauge({ pct: 40, reading: { at: 90 }, last_fault: fault }, 'x')?.fault?.why, 'the cap moved');
    assert.strictEqual(parseGauge({ pct: 40, reading: { at: 120 }, last_fault: fault }, 'x')?.fault, undefined);
    assert.strictEqual(parseGauge({ pct: 40, reading: { at: 120 }, last_fault: fault, fault_sig: 'abc' }, 'x')?.fault?.why, 'the cap moved');
    assert.strictEqual(parseGauge({ pct: 40, last_fault: fault }, 'x')?.fault?.why, 'the cap moved');
  });

  test('a brief id from the frontmatter that could leave the briefs folder is not used', async () => {
    assert.ok(safeId('atrio-20261215-1'));
    for (const bad of ['../x', 'a/../../b', '', '-x', 'a b', 'a/b']) {
      assert.ok(!safeId(bad), bad);
    }
    const root = tmp('cto-brief');
    try {
      const file = path.join(root, 'board', 'briefs', 'demo-20261215-9.md');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const text = '---\nid: ../../outside\n---\n# Brief demo-20261215-9: x\n';
      fs.writeFileSync(file, text);
      assert.strictEqual((await parseBrief(root, file, text)).id, 'demo-20261215-9');
    } finally {
      cleanup(root);
    }
  });

  test('lane files in the formats the repository uses: an Order list, labelled state lines, "Lane P: parked" headings', async () => {
    const root = tmp('cto-lanes');
    try {
      const file = path.join(root, 'board', 'briefs', 'demo-20261211-2.md');
      fs.mkdirSync(path.join(root, 'board', 'briefs', 'demo-20261211-2'), { recursive: true });
      const text = '---\nid: demo-20261211-2\n---\n# Brief demo-20261211-2: adoption\n';
      fs.writeFileSync(file, text);
      fs.writeFileSync(
        path.join(root, 'board', 'briefs', 'demo-20261211-2', 'lanes.md'),
        [
          '# Lanes',
          '## Order',
          '1. **G** (gauge) and **I** (installer), after the consult.',
          '2. **T** after the guards merge.',
          '## Lane state (TL, morning)',
          '- **I:** merged 7e15adb (PASS).',
          '- **G:** PASS-WITH-MINORS at e57eb92. Its merge needs the go.',
          '- **Order hazard:** G must not merge before the example changes.',
          '## Lane T: plan (TL, 2026-12-12)',
          'text',
          '## Lane T: built (TL, 2026-12-12)',
          'text',
          '## Lane state (TL, evening)',
          '- **G:** merged abc1234.',
        ].join('\n'),
      );
      const b = await parseBrief(root, file, text);
      const by = Object.fromEntries(b.lanes.map((l) => [l.name, l.state]));
      assert.strictEqual(by.G, 'merged abc1234.', 'the last state section wins');
      assert.strictEqual(by.T, 'built');
      assert.ok(!('Order' in by) && !('state' in by));
      assert.strictEqual(by.I, 'no state line yet', 'the earlier state section is history');
    } finally {
      cleanup(root);
    }
  });

  test('the backlog\'s own in-flight list decides which briefs are in flight', () => {
    const list = inFlightList('# Backlog\n\n**In flight:**\n- `demo-1`, the export: lane E running; `demo-0` is named, not listed.\n- `demo-2`, a design.\n\n**Accepted:** `demo-0`.\n');
    assert.deepStrictEqual(list?.ids, ['demo-1', 'demo-2']);
    const brief = (id: string, extra: object) => ({ id, title: id, accepted: false, consult: false, lanes: [], src: { file: 'x' }, ...extra }) as never;
    assert.ok(inFlight(brief('demo-1', { listed: true })));
    assert.ok(inFlight(brief('demo-2', { listed: true, consult: true, answered: { file: 'docs/consults/demo-2.md' } })), 'listed: still in flight');
    assert.ok(!inFlight(brief('demo-3', { listed: false })), 'unaccepted but not listed: parked');
    assert.ok(inFlight(brief('demo-4', {})), 'no list kept: unaccepted is in flight');
    assert.ok(!inFlight(brief('demo-1', { listed: true, accepted: true })));
  });
});
