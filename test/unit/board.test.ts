import * as assert from 'assert';
import { briefOrder, decisionsForCeo, inFlight, isAccepted, readBacklog, readBriefs, readCeoPage, readNeeds, readStateFile, sentencesOf } from '../../src/data/board';
import { BriefView } from '../../src/data/types';
import { cleanup, makeProject } from '../helpers';

suite('board records', () => {
  let root: string;
  suiteSetup(() => {
    root = makeProject();
  });
  suiteTeardown(() => cleanup(root));

  test('briefs: title without its id, lanes from the plan, state from the latest dated line', async () => {
    const briefs = await readBriefs(root);
    const b = briefs.find((x) => x.id === 'demo-20261215-1') as BriefView;
    assert.strictEqual(b.title, 'the export command');
    assert.strictEqual(b.cls, 'standard');
    assert.deepStrictEqual(b.lanes.map((l) => l.name), ['E1', 'E2']);
    assert.match(b.latest?.text ?? '', /Lane E1 built/);
    assert.strictEqual(b.accepted, false);
    assert.match(b.decisionsForCeo?.text ?? '', /includes the reviews/);
  });

  test('acceptance in each shape the board has used counts; a held-open note does not', () => {
    assert.ok(isAccepted('## Product acceptance (CTO), 2026-12-14\n**Accepted,** on the report.'));
    assert.ok(isAccepted('## Acceptance\n2026-12-13: **accepted** on the report.'));
    assert.ok(isAccepted('## Rulings\n- x/cto/3 (ruling, acceptance): the answer is accepted.'));
    assert.ok(!isAccepted('## Held open at acceptance\nnothing yet'));
  });

  test('in flight: not accepted, and a consult only until its answer is on file', async () => {
    const briefs = await readBriefs(root);
    assert.deepStrictEqual(briefs.filter(inFlight).map((b) => b.id), ['demo-20261215-1']);
    const consult = briefs.find((b) => b.id === 'demo-20261214-2') as BriefView;
    assert.strictEqual(consult.consult, true);
    assert.strictEqual(consult.answered?.file, 'docs/consults/demo-20261214-2.md');
    assert.strictEqual(consult.title, 'where the export writes its file');
  });

  test('briefs are ordered by date, then by number (so -10 follows -9)', () => {
    const b = (id: string, date: string) => ({ id, date }) as BriefView;
    const sorted = [b('a-20261214-10', '2026-12-14'), b('a-20261214-9', '2026-12-14'), b('a-20261213-1', '2026-12-13')].sort(briefOrder);
    assert.deepStrictEqual(sorted.map((x) => x.id), ['a-20261213-1', 'a-20261214-9', 'a-20261214-10']);
  });

  test('backlog: ranked rows in document order, the unranked findings left out', async () => {
    const bl = await readBacklog(root);
    assert.deepStrictEqual(bl.items.map((i) => i.num), ['12', '7', '9', '3', '21']);
    assert.strictEqual(bl.total, 5);
    assert.strictEqual(bl.items[0].level, 'P0');
    assert.strictEqual(bl.items[1].title, 'First value in ten minutes');
    assert.strictEqual(bl.items[0].src.line, 10);
  });

  test('state file: last event, work in flight, open checklist only', async () => {
    const s = await readStateFile(root, 'cto');
    assert.match(s?.lastEvent?.text ?? '', /export brief is out/);
    assert.strictEqual(s?.inFlight.length, 3);
    assert.strictEqual(s?.received.length, 1);
    assert.deepStrictEqual(s?.openChecklist.map((c) => c.text), ['Rank the finding in the backlog.']);
  });

  test('needs: the open brief\'s decisions first, then forward-looking lines of the CTO\'s state, marked inferred', async () => {
    const briefs = await readBriefs(root);
    const needs = await readNeeds(root, briefs, await readStateFile(root, 'cto'));
    assert.match(needs[0].question, /^Brief demo-20261215-1: Whether the export includes the reviews/);
    assert.ok(!needs[0].inferred);
    const inferred = needs.filter((n) => n.inferred).map((n) => n.question);
    assert.ok(inferred.some((q) => /Open for the CEO/.test(q)));
    assert.ok(inferred.some((q) => /waits for him/.test(q)));
    assert.ok(!inferred.some((q) => /go 2026-12-14-go-release/.test(q)), 'a go already given is history, not a wait');
  });

  test('needs: a whole sentence, never a clause cut off at a semicolon or a file name', async () => {
    assert.deepStrictEqual(sentencesOf('Open for the CEO: "it" or "them" in CLAUDE.md L6; the website line. Next one.'), [
      'Open for the CEO: "it" or "them" in CLAUDE.md L6; the website line.',
      'Next one.',
    ]);
    assert.deepStrictEqual(sentencesOf('Ceilings to 1.5x; v2.6 is out. 3 items wait.'), ['Ceilings to 1.5x; v2.6 is out.', '3 items wait.']);
    const needs = await readNeeds(root, [], {
      file: 'board/state/cto.md',
      inFlight: [{ text: 'Overnight: the CEO away; ceilings to 1.5x; gated merges and the tag wait for him.', line: 3 }],
      received: [],
      openChecklist: [],
    } as never);
    assert.deepStrictEqual(needs.map((n) => n.question), ['Overnight: the CEO away; ceilings to 1.5x; gated merges and the tag wait for him.']);
  });

  test('the CEO page: the CTO\'s "CEO pages" line when there is no BOARD.md', async () => {
    const fs = await import('fs');
    const page = await readCeoPage(root, fs.readFileSync(`${root}/board/state/cto.md`, 'utf8'));
    assert.strictEqual(page?.url, 'https://claude.ai/artifact/SampleCeoPage01');
  });

  test('decisions for the CEO: none when the paragraph says none', () => {
    assert.strictEqual(decisionsForCeo('**Decisions for the CEO.** None.\n'), undefined);
  });
});
