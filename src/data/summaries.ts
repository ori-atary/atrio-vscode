// What a result itself says of a test run or a commit: the one summary of pytest, unittest or mocha, anything that
// speaks against a pass, or git's line for a commit it made. Only whole lines of those forms count. What leaves here
// is two numbers and yes or no: never a line, a test's name, a branch or a message.

export interface TestResult {
  /** The counts of the result's one summary; absent with none, or with more than one. */
  passes?: number;
  fails?: number;
  /** Nothing speaks against a pass: no second summary, no red line, no line saying that nothing was run. */
  clean: boolean;
}

const PYTEST = /^(?:=+ )?((?:\d+ (?:failed|passed|skipped|deselected|xfailed|xpassed|warnings?|errors?|rerun|subtests passed)(?:, )?)+) in [\d.]+s(?: \([\d:]+\))?(?: =+)?$/;
const RAN = /^Ran (\d+) tests? in [\d.]+s$/;
const UNITTEST_END = /^(OK|FAILED)(?: \(([\w ]+=\d+(?:, [\w ]+=\d+)*)\))?$/;
const MOCHA = /^(\d+) (passing|failing|pending)(?: \([\d.]+(?:ms|s|m|h)\))?$/;
const FAIL_LINE = /^(?:--- )?FAIL(?:ED)?\b|\btest result: FAILED\b|^BUILD FAIL/;
const RED =
  /^(?:!{3,} |INTERNALERROR>|exit(?:[ _]?(?:code|status))? ?[:=] ?[1-9]\d*$|error:|npm (?:error\b|ERR!)|(?:[#\u2139] )?(?:fail|cancelled|errors?) [1-9]|[1-9]\d* (?:errors?|cancelled)\b)|(?<![\w.])[1-9]\d* (?:failed|failing|failures?)\b|\b(?:fail(?:ed|ures?)?|errors|cancelled) ?[:=] ?[1-9]/i;
const NOTHING_RUN = /\bno tests? (?:ran\b|found|were found|to run|collected|is available|files?\b|suites? found)|\bcollected 0 items\b|\bis up to date\b|\bNothing to be done for\b/i;
/** A result shown only in part. */
const CUT = /<persisted-output>|\[\d+ lines truncated\]/;
// eslint-disable-next-line no-control-regex
const COLOURS = /\u001b\[[0-9;]*m/g;

/** The number before a word in "4 failed, 120 passed"; 0 where the word is not there. */
function count(text: string, word: RegExp): number {
  return Number(new RegExp(`(\\d+) (?:${word.source})`).exec(text)?.[1] ?? 0);
}

/** What a whole result says of its tests; undefined for a cut preview, of which nothing is said. */
export function testResult(text: string): TestResult | undefined {
  if (CUT.test(text)) {
    return undefined;
  }
  const lines = text
    .replace(COLOURS, '')
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const found: { passes: number; fails: number }[] = [];
  let red = false;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m: RegExpExecArray | null;
    if (MOCHA.test(l)) {
      const block = { passing: 0, failing: 0, pending: 0 };
      for (let b = MOCHA.exec(l); b; b = MOCHA.exec(lines[++i] ?? '')) {
        block[b[2] as keyof typeof block] += Number(b[1]);
      }
      i--;
      found.push({ passes: block.passing, fails: block.failing });
    } else if ((m = PYTEST.exec(l))) {
      found.push({ passes: count(m[1], /passed/), fails: count(m[1], /failed/) + count(m[1], /errors?/) });
    } else if ((m = RAN.exec(l)) && UNITTEST_END.test(lines[i + 1] ?? '')) {
      const end = UNITTEST_END.exec(lines[++i])!;
      const n = (name: string) => Number(new RegExp(`(?:^|, )${name}=(\\d+)`).exec(end[2] ?? '')?.[1] ?? 0);
      const fails = n('failures') + n('errors') + n('unexpected successes') || (end[1] === 'FAILED' ? 1 : 0);
      found.push({ passes: Number(m[1]) - fails - n('skipped') - n('expected failures'), fails });
    } else {
      red = red || FAIL_LINE.test(l) || RED.test(l) || NOTHING_RUN.test(l);
    }
  }
  return { ...(found.length === 1 ? found[0] : {}), clean: !red && found.length < 2 };
}

/**
 * "[main abc1234] ...", "[main (root-commit) abc1234] ...", "[detached HEAD abc1234] ...". The hash holds a letter,
 * so that a log's "[INFO 20261223] " is none.
 */
const COMMITTED = /^\[(?:detached HEAD|[^\s\[\]]+)(?: \(root-commit\))? (?=\d*[a-f])[0-9a-f]{7,40}\] /m;

export function saysCommitted(text: string): boolean {
  return COMMITTED.test(text.replace(COLOURS, ''));
}
