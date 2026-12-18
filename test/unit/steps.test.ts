import * as assert from 'assert';
import { SAFE_RESET_TEXT, prepareText, refusal, saveText, warnings } from '../../src/actions/stepRules';
import { addedLines, fromNewRecord, summaryPrompt } from '../../src/actions/explain';
import { roleCard, toView } from '../../src/views/viewModel';
import { shortTokens, tokensText } from '../../src/views/gaugeLines';
import { tokenCount } from '../../src/data/workboard';
import { RoleView, Snapshot } from '../../src/data/types';

const role = (over: Partial<RoleView> = {}): RoleView =>
  ({
    seat: 'tl',
    kind: 'tl',
    skill: 'atrio-tl',
    label: 'Team Lead',
    sessionId: '33333333-aaaa',
    handOffAt: 60,
    oldtonew: 'atrio-tl-oldtonew',
    activity: 'idle',
    status: '',
    gauge: { form: 'earlier', pct: 57, handedOff: false, fired: ['soon'], alarm: false, seen: {}, src: { file: 'g' } },
    ...over,
  }) as RoleView;

suite('the reset buttons\' rules', () => {
  test('the texts each button delivers', () => {
    assert.match(prepareText(60), /^Manual 55% step from the CEO/);
    assert.strictEqual(saveText('atrio-cto-oldtonew'), '/atrio-cto-oldtonew');
    assert.strictEqual(SAFE_RESET_TEXT, '/compact');
  });

  test('no seat file: every button refuses, naming why', () => {
    for (const k of ['prepare', 'save', 'safeReset', 'message'] as const) {
      assert.match(refusal(k, role({ sessionId: undefined }), true) ?? '', /No seat file/);
    }
  });

  test('safe reset: off by default; on, it still needs a recorded hand-over', () => {
    assert.match(refusal('safeReset', role(), false) ?? '', /experimental and off/);
    assert.match(refusal('safeReset', role(), true) ?? '', /no hand-over/);
    assert.match(refusal('safeReset', role({ gauge: undefined }), true) ?? '', /no state/);
    assert.strictEqual(refusal('safeReset', role({ gauge: { ...role().gauge!, handedOff: true } }), true), undefined);
    assert.strictEqual(refusal('prepare', role(), false), undefined);
  });

  test('warnings: a working window, a second hand-over, live sub-agents', () => {
    const subs = { found: true, messages: [], recentSubAgentFiles: 1, compactions: 0, subAgents: [{ id: 'a', kind: 'worker' as const, title: 'Build E1', background: false, src: { file: 't' } }] };
    const w = warnings('save', role({ activity: 'working', gauge: { ...role().gauge!, handedOff: true }, transcript: subs }));
    assert.strictEqual(w.length, 3);
    assert.match(w[2], /1 sub-agent still runs from this window: worker: Build E1/);
    assert.ok(warnings('safeReset', role()).some((x) => /not yet proven/.test(x)));
    assert.deepStrictEqual(warnings('prepare', role()), []);
  });
});

suite('event text', () => {
  test('a new record: title, its facts and first paragraph', () => {
    const out = fromNewRecord('---\nverdict: FAIL\nmust_fix: [1]\n---\n# Review of lane X: FAIL\n\nOne block is still silent.\nIt needs a test.\n\n## More\n');
    assert.deepStrictEqual(out, ['Review of lane X: FAIL', 'verdict: FAIL; must fix: [1]', 'One block is still silent. It needs a test.']);
  });

  test('a changed record: only the prose lines the diff added', () => {
    const diff = '+++ b/x.md\n@@ -1 +1,3 @@\n+## Heading\n+| a | b |\n+- 2026-12-15: Lane E1 merged.\n-old line\n';
    assert.deepStrictEqual(addedLines(diff), ['2026-12-15: Lane E1 merged.']);
  });

  test('the summary prompt holds only the subject, the files and the record text', () => {
    const p = summaryPrompt({ id: '1', at: 0, kind: 'Review', from: 'reviewers', to: 'tl', what: 'Record the review', commit: 'abc', files: ['board/reviews/x.md'] }, { eventId: '1', short: '', long: ['line one'], from: [] });
    assert.match(p, /Commit subject: Record the review/);
    assert.match(p, /line one$/);
  });
});

suite('view data', () => {
  test('a role card carries the gauge lines and no full session id', () => {
    const c = roleCard(role());
    assert.strictEqual(c.soonAt, 55);
    assert.strictEqual(c.lineAt, 60);
    assert.strictEqual(c.session, '33333333');
  });

  test('a hand-over line of 60: the 55% line for high-volume work rides on the notice mark, no third mark', () => {
    const c = roleCard(role());
    assert.strictEqual(c.heavyAt, undefined);
    assert.deepStrictEqual(c.marks.map((m) => [m.kind, m.at]), [['soon', 55], ['line', 60]]);
    assert.match(c.marks[0].label, /^55%: .*start no long step and no high-volume task/);
    assert.strictEqual(c.past, 'Past 55%: start no long step and no high-volume task');
    assert.strictEqual(c.tokens, 'The reading gives no token count, only the percentage');
  });

  test('a hand-over line of 65: three marks, each with its words, and the line passed is said', () => {
    const g = { form: 'earlier' as const, pct: 57, usedTokens: 551190, capacity: { window: 967000, source: 'legacy' }, handedOff: false, fired: [], alarm: false, seen: {}, src: { file: 'g' } };
    const c = roleCard(role({ handOffAt: 65, gauge: g as RoleView['gauge'] }));
    assert.strictEqual(c.heavyAt, 55);
    assert.deepStrictEqual(c.marks.map((m) => [m.kind, m.at]), [['heavy', 55], ['soon', 60], ['line', 65]]);
    assert.match(c.marks[0].label, /start no high-volume task/);
    assert.match(c.marks[2].label, /hand over now \(\/atrio-tl-oldtonew\)/);
    assert.strictEqual(c.past, 'Past 55%: start no high-volume task');
    assert.strictEqual(c.tokens, '551k of 967k tokens in use');
    assert.strictEqual(roleCard(role({ handOffAt: 65, gauge: { ...g, pct: 61 } as RoleView['gauge'] })).past, 'Past 60%: start no long step');
    assert.strictEqual(roleCard(role({ handOffAt: 65, gauge: { ...g, pct: 50 } as RoleView['gauge'] })).past, undefined);
  });

  test('the high-volume line can move or be turned off', () => {
    assert.strictEqual(roleCard(role({ handOffAt: 65 }), 50).heavyAt, 50);
    assert.strictEqual(roleCard(role({ handOffAt: 65 }), 0).heavyAt, undefined);
    assert.deepStrictEqual(roleCard(role({ handOffAt: 65 }), 0).marks.map((m) => m.kind), ['soon', 'line']);
    assert.doesNotMatch(roleCard(role(), 0).marks[0].label, /high-volume/);
  });

  test('a Board card\'s estimate and cost as numbers, only when the text gives one plainly', () => {
    assert.strictEqual(tokenCount('120k central, 180k buffered'), 120_000);
    assert.strictEqual(tokenCount('20M central, 30M ceiling'), 20_000_000);
    assert.strictEqual(tokenCount('1.5M'), 1_500_000);
    assert.strictEqual(tokenCount('120,000'), 120_000);
    assert.strictEqual(tokenCount('about 90,000 tokens'), 90_000);
    assert.strictEqual(tokenCount('P1 level, granted on 2026-12-15'), undefined);
    assert.strictEqual(tokenCount(undefined), undefined);
  });

  test('tokens on hover: short numbers, and no guessed window', () => {
    assert.strictEqual(shortTokens(520000), '520k');
    assert.strictEqual(shortTokens(1_000_000), '1M');
    assert.strictEqual(shortTokens(1_250_000), '1.25M');
    assert.strictEqual(tokensText(52, 520000, 1_000_000), '520k of 1M tokens in use');
    assert.match(tokensText(52, 520000, undefined) ?? '', /^520k tokens in use; the reading gives no window size/);
    assert.strictEqual(tokensText(null, 520000, 1_000_000), undefined);
  });

  test('view data is bounded: long text is cut, old briefs counted, not sent', () => {
    const briefs = Array.from({ length: 9 }, (_, i) => ({ id: `b-${i}`, title: 't', accepted: false, consult: false, lanes: [], src: { file: 'f' } }));
    const snap = {
      ok: true, builtAt: 0, project: { name: 'p', root: '/x', prefix: 'atrio', integrationBranch: 'main' }, trusted: true,
      roles: [{ ...role(), transcript: { found: true, messages: [{ who: 'assistant' as const, text: 'x'.repeat(9000) }], subAgents: [], recentSubAgentFiles: 0, compactions: 0 } }],
      needs: [], glossary: [], board: [], briefs, backlog: [], backlogTotal: 0, activity: [], timeline: { days: [], rows: [], source: 'board' as const }, worktrees: [], warnings: [],
    } as Snapshot;
    const v = toView(snap, [], { safeReset: false, claudePanelLink: false, modelSummaries: false, readTranscripts: true, delivery: 'ask' } as never);
    assert.strictEqual(v.inFlight.length, 6);
    assert.strictEqual(v.inFlightMore, 3);
    assert.strictEqual(v.inFlight[0].id, 'b-8');
    assert.ok(v.roles[0].messages[0].text.length < 4100);
    assert.ok(!JSON.stringify(v).includes('"/x"'), 'the root path is not sent to the webview');
  });
});
