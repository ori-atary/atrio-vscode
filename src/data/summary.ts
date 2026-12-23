// The CEO's executive summary of one decision: the feature and its effect, then What, So what and Now what.
//
// ATRIO 2.6 has no named fields for these. A brief's "Decisions for the CEO" holds, per the template, the question,
// the options, "Default:" and why; the CEO's page holds free bullets "with recommendations"; the CTO's state holds
// prose. So the summary is read where the record has the shape, and derived from the words where it has not, and the
// view says which (`derived`). Nothing here invents a fact: every part is cut from the record's own words. When a
// record asks the CEO something and gives no reason, So what is read from the brief's own protocol or the backlog item
// the ask is about (`soWhatFrom` names it); when those say nothing either, the summary says so (`soWhatMissing`).

import { inFlight } from './board';
import { finishedLanes } from './queue';
import { BacklogRow, BriefView, NeedSummary, Source } from './types';

const OPEN_WORDS = /^(which|what|how|when|where|who|whom|whose|why)\b/i;
// A sentence that states what happens without an answer: never the question.
const A_DEFAULT = /^(?:default|recommended)\s*:/i;

/** Sentences, not split on "e.g." or a file name's dot; each without a stray emphasis mark at its end. */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])(?<!\b(?:approx|[Dd]r|[Mm]r|[Mm]s|vs|cf)\.)(?<!\b[Nn]o\.(?=\s+\d))\s+(?=[A-Z0-9"'(\[*`])/)
    .map((s) => tidy(s))
    .filter(Boolean);
}

/** A part never ends in a stray "*": the half of a bold or italic mark that a sentence break left behind. */
function tidy(s: string): string {
  return s.replace(/\s*\*+(?=[.,;:!?…]*\s*$)/, '').trim();
}

function cut(s: string, max: number): string {
  const t = s.trim();
  return t.length > max ? t.slice(0, max - 3).replace(/\s+\S*$/, '').replace(/[,;:]$/, '') + '...' : t;
}

/** The first sentences that fit, so a text ends where a sentence does; one sentence too long is cut at a word. */
function wholeSentences(s: string, max: number): string {
  let out = '';
  for (const p of sentences(s)) {
    if (out && out.length + 1 + p.length > max) {
      break;
    }
    out += (out ? ' ' : '') + p;
  }
  return cut(out, max);
}

/** A plain first word takes a capital; an id or a name in code stays as written. */
export function cap(s: string): string {
  return /^[a-z][a-z']*(?=[\s,;:.!?]|$)/.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

function cleanOption(s: string): string {
  return s
    .replace(/^\s*(?:\(?[a-z0-9]\)|[a-z0-9][.)]|[-*])\s+/i, '')
    .replace(/^(?:either|or)\s+/i, '')
    .replace(/[.;,\s]+$/, '')
    .trim();
}

/** "Options: A; B; or C." / "Options: (a) A, (b) B." */
function optionsList(text: string): string[] | undefined {
  const m = /\bOptions?\s*[:\-]\s*([\s\S]+?)(?=(?:\.\s|;\s*)?(?:Default|Recommend(?:ed|ation)?|Why|Because)\b|\.\s+[A-Z]|$)/i.exec(text);
  if (!m) {
    return undefined;
  }
  const body = m[1];
  let parts = /\(\s*[a-z0-9]\s*\)/i.test(body) ? body.split(/\(\s*[a-z0-9]\s*\)/i) : body.split(/;|\s\/\s|,?\s+or\s+/i);
  parts = parts.map(cleanOption).filter((p) => p.length > 0 && p.length <= 120);
  return parts.length >= 2 && parts.length <= 6 ? parts : undefined;
}

/** "Default: A, because ..." / "Recommendation: A." / "The CTO recommends A: ...". */
function defaultOf(text: string): { text: string; why?: string; plain?: boolean } | undefined {
  const m = /\b(?:Default|Recommendation|Recommended)\s*[:\-]\s*([^.]+?(?:\.(?=\S)[^.]*)*)(?:\.(?:\s|$)|$)([\s\S]*)/i.exec(text)
    ?? /\b(?:the\s+\w+\s+|I\s+|we\s+)?recommends?\s+([^.:]+?)(?:[:.](?:\s|$)|$)([\s\S]*)/i.exec(text);
  if (!m) {
    return undefined;
  }
  let d = m[1].trim();
  let why: string | undefined;
  const because = /^(.*?)(?:,|;|:)?\s+because\s+(.+)$/i.exec(d);
  if (because) {
    d = because[1].trim();
    why = because[2].trim();
  }
  const rest = m[2]?.trim();
  // Words that only follow the default ("Recommended: yes. Reviews passed.") are not said to be its reason.
  // A colon after it ("recommends the CSV first: it is half the work") does.
  const plain = !why && !!rest && !/^(?:why\s*[:\-]|because\b)/i.test(rest) && !/:\s*$/.test(m[0].slice(0, m[0].length - (m[2] ?? '').length));
  if (!why && rest) {
    why = rest.replace(/^(?:why\s*[:\-]\s*|because\s+)/i, '').trim() || undefined;
  }
  return { text: d.replace(/[.,;:\s]+$/, ''), why, plain };
}

/** "(A a board branch, B a separate repository, C batched commits)": the options lettered in brackets, in order. */
function lettered(text: string): { labels: string[]; bracket: string } | undefined {
  for (const m of text.matchAll(/\(([^()]*)\)/g)) {
    const parts = m[1].split(/[,;]\s+(?:or\s+)?(?=[B-F][:.)]?\s)/);
    const labels = parts.map((p, i) => {
      const x = /^([A-F])[:.)]?\s+(.{2,80})$/.exec(p.trim());
      return x && x[1] === String.fromCharCode(65 + i) ? `${x[1]}: ${cleanOption(x[2])}` : '';
    });
    if (labels.length >= 2 && labels.every(Boolean)) {
      return { labels, bracket: m[0] };
    }
  }
  return undefined;
}

/** "...: keep or delete." A choice that closes the sentence after a colon; brackets inside it are left out. */
function closingChoice(what: string): string[] | undefined {
  let t = what;
  for (let was = ''; was !== t; ) {
    was = t;
    t = t.replace(/\s*\([^()]*\)/g, '');
  }
  const m = /:\s*([a-z][^:,;.?]{1,40}?)\s+or\s+([a-z][^:,;.?]{1,40})[.?]?$/i.exec(t);
  // "yes or no" is a choice; "one or two" is not, nor is a statement ("the logs show two states: merged or open").
  if (!m || /^(one|two|three|more|day|week|hour)\b/i.test(m[1].trim()) || (!/\?$/.test(t) && /\b(?:shows?|is|are|was|were|has|have|had|states?|reads?|says?)\b/i.test(t.slice(0, m.index)))) {
    return undefined;
  }
  return [cleanOption(m[1]), cleanOption(m[2])];
}

/** "Recommended: b." The whole recommendation is one letter, in either case. */
const lcOnly = (s: string) => /^([a-f])\W*$/i.exec(s.trim())?.[1].toUpperCase();

/** "A or B?" in a short question. */
function orChoice(q: string): string[] | undefined {
  const m = /^(?:should\s+(?:we|I|the\s+\w+)\s+)?(.{2,80}?)\s*,?\s+or\s+(.{2,80}?)\?$/i.exec(q.replace(/\s*\([^()]*\)/g, '').trim());
  if (!m || OPEN_WORDS.test(q) || /^(?:none|neither|more|less|fewer|not)\b/i.test(m[2]) || /^(?:do|does|did|is|are|was|can|could|will|would|has|have)\b/i.test(m[1])) {
    return undefined;
  }
  return [cleanOption(m[1]), cleanOption(m[2])].filter(Boolean);
}

// An id inside a branch or a file name ("issue/atrio-20261214-11-standard") names that branch, not the ask's brief. A
// message's id ("atrio-20261219-1/cto/3") does name its brief.
const BRIEF_ID = /(?<![\w/.-])[a-z][a-z0-9]*(?:-[a-z][a-z0-9]*)*-\d{8}-\d+(?![\w-]|\.\w)/gi;

/** "item 137", "items 114 and 115": the backlog items a text names, in order. */
export function namedItems(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\bitems?\s+(#?\d{1,5}[a-z]?(?:(?:\s*,\s*|,?\s+and\s+)#?\d{1,5}[a-z]?)*)/gi)) {
    out.push(...m[1].split(/\s*,\s*|,?\s+and\s+/).map((x) => x.replace('#', '')));
  }
  return out;
}

const words = (s: string) => s.toLowerCase().match(/[a-z0-9][a-z0-9'.-]*[a-z0-9]|[a-z0-9]/g) ?? [];
const SMALL = new Set('the a an of to in on for and or is are it its this that with by at from as be who whom which what where when how his him he her their not no after before then than all any one'.split(' '));

/** Whether two texts share a run of four words or more with two words of content: the same thing, said the same way. */
function samePhrase(a: string, b: string): boolean {
  const [x, y] = [words(a), ` ${words(b).join(' ')} `];
  for (let i = 0; i + 4 <= x.length; i++) {
    const run = x.slice(i, i + 4);
    if (run.filter((w) => !SMALL.has(w) && w.length > 2).length >= 2 && y.includes(` ${run.join(' ')} `)) {
      return true;
    }
  }
  return false;
}

/**
 * What a backlog row says of its item, in its own words: its title and the rest of the row. An accepted row is history.
 * The caller says how the item is tied: "Part of" on a decision, "Item 22, which it names" on a step.
 */
export function whyOfItem(num: string, rows: BacklogRow[]): { text: string; src: Source } | undefined {
  const row = rows.find((r) => r.num === num && !r.accepted);
  if (!row) {
    return undefined;
  }
  const said = (row.said ?? '').replace(/\s+/g, ' ').trim();
  const rest = said.toLowerCase().startsWith(row.title.toLowerCase()) ? said.slice(row.title.length) : said;
  return { text: wholeSentences(`"${row.title}"${/^[\s:;,.(]/.test(rest) || !rest ? '' : ': '}${rest}`, 300), src: row.src };
}

/** The item an ask is about when it names none: a brief's decisions or budget part says "item 137" in the same words. */
function itemBySamePhrase(what: string, briefs: BriefView[]): { num: string; brief: string } | undefined {
  for (const b of [...briefs].reverse()) {
    for (const s of sentences(b.decisionsForCeo?.text ?? '')) {
      const items = namedItems(s);
      if (items.length === 1 && samePhrase(what, s)) {
        return { num: items[0], brief: b.id };
      }
    }
  }
  return undefined;
}

/** The brief's purpose in one or two sentences: a first sentence of a few words ("Two releases.") takes the next. */
function purpose(short: string): { first: string; rest: string } {
  // A budget line ("400M central, 550M ceiling") is about spend, not about what the CEO gets.
  const p = sentences(short).filter((s) => !/^\d[\d.,]*\s*[KMB]?\s+(?:tokens|central)\b/i.test(s));
  const n = p.length > 1 && p[0].length < 20 ? 2 : 1;
  return { first: p.slice(0, n).join(' '), rest: p.slice(n).join(' ') };
}

/** Where the ask's brief stands, from its acceptance and its lanes. */
function standing(b: BriefView, own: boolean): string | undefined {
  const its = own ? 'Its brief' : 'The brief it names';
  if (b.accepted) {
    return `${its} is already accepted.`;
  }
  if (!inFlight(b)) {
    return undefined;
  }
  const all = b.lanes.length;
  const done = finishedLanes(b);
  return all ? `${its} is in flight: ${done} of ${all} lane${all > 1 ? 's' : ''} finished.` : `${its} is in flight, with no lane open yet.`;
}

/** Words that only label a part of an ask: "Recommended: yes", "The CTO recommends", "Options:", "Why:". */
const LABEL_WORDS = new Set('option options default recommend recommended recommends recommendation the a an cto architect i we or and why because'.split(' '));

/** Every word and figure of a text, lower-case, marks and signs of amounts kept: "$400", "5M", "v2.7". */
function tokens(s: string): string[] {
  return (s.toLowerCase().match(/[^\s.,;:!?()"\u201c\u201d]+(?:[.,:][^\s.,;:!?()"\u201c\u201d]+)*/g) ?? []).filter((w) => /[\p{L}\p{N}]/u.test(w));
}

/**
 * The reason an ask states outright: "because ...", "Otherwise ...", "Why: ...",
 * "So what: ...". Not a cause denied ("not ... because") or asked about ("is it slow because ...?"). Other words are
 * no reason.
 */
function statedReason(parts: string[]): string | undefined {
  for (const from of parts) {
    const label = /^(?:so what|why)\s*:\s*(.+)$/i.exec(from) ?? /(?:^|[,;]\s)(otherwise\b(?!\s+(?:agreed|stated|noted)\b).+)$/i.exec(from);
    const m = label ? undefined : /^(.*?)\bbecause\s+(?!of\b)(.+)$/i.exec(from);
    const clause = m?.[1].split(/[;:.]/).pop() ?? '';
    if (label || (m && !/\b(?:not|no|none|never|nobody|nothing|few|neither|nor|hardly|unlikely)\b|n['\u2019]t\b|^\s*if\b/i.test(clause) && (!from.endsWith('?') || /,\s*$/.test(m[1])))) {
      return (label?.[1] ?? m?.[2] ?? '').replace(/[;,.?\s]+$/, '');
    }
  }
  return undefined;
}

/**
 * Whether the recommendation is this option: it opens with the option's own words and says no more than a reason after
 * them. Any other wording ("do not delete", "anything but delete", "delete only if asked", "A or B") marks nothing: the
 * recommendation's words are shown instead.
 */
export function isDefault(said: string, label: string): boolean {
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const d = said.toLowerCase().replace(/^(?:(?:yes|go|we|i|to|just|please|option|the|an?|for|with|on)[,:]?\s+)*(?=\S)/, '').trim();
  const l = label.toLowerCase().replace(/^(?:the|an?)\s+/, '').trim();
  const head = d.split(/[.,;:(]/)[0].trim();
  if (!head || !l || /\b(?:if|unless|once|when|until|after)\b/.test(d.replace(/\([^()]*\)/g, ''))) {
    return false;
  }
  return new RegExp(`^${esc(l)}(?=$|\\s*[.,;:!(])`).test(d) || (head.length >= 3 && new RegExp(`^${esc(head)}(?![\\w-])`).test(l));
}

export function summarise(
  question: string,
  opts: { briefs: BriefView[]; briefId?: string; shaped?: boolean; inferred?: boolean; rows?: BacklogRow[] },
): NeedSummary {
  const text = question.replace(/^Brief\s+\S+:\s*/i, '').replace(/^(?:Open|Waiting) for the CEO\s*:\s*/i, '').trim();
  const parts = sentences(text);
  const derived: NeedSummary['derived'] = [];

  // The feature: the brief this decision belongs to, by its own id or one it cites.
  let brief = opts.briefId ? opts.briefs.find((b) => b.id === opts.briefId) : undefined;
  if (!brief) {
    for (const id of text.match(BRIEF_ID) ?? []) {
      brief = opts.briefs.find((b) => b.id.toLowerCase() === id.toLowerCase());
      if (brief) {
        break;
      }
    }
  }
  const feature = brief
    ? { name: cap(tidy(brief.title)), impact: brief.short ? cut(purpose(brief.short).first, 220) : undefined, briefId: brief.id, src: brief.short ? brief.shortSrc ?? brief.src : brief.src }
    : undefined;

  // What: the first sentence that asks, else the first sentence that is not the default.
  let qi = parts.findIndex((s) => s.endsWith('?') && !A_DEFAULT.test(s));
  if (qi < 0) {
    qi = parts.findIndex((s) => /^whether\b/i.test(s));
  }
  // Letters in a state file's prose are often a finding's or a ruling's, not the CEO's options.
  const letters = opts.inferred ? undefined : lettered(text);
  const first = qi >= 0 ? qi : parts.findIndex((s) => !A_DEFAULT.test(s));
  let what = first >= 0 ? cap(cut(parts[first], 600)) : parts.length ? 'No question is written: the record gives only a default.' : tidy(text);
  if (qi < 0) {
    derived.push('what');
    qi = first;
  }

  // Now what: the options, read from "Options:", or from "A or B?", or a yes or no.
  const listed = optionsList(text);
  let labels = listed ?? letters?.labels ?? closingChoice(parts[qi] ?? what) ?? orChoice(what);
  if (!listed && letters && derived.includes('what')) {
    // The lettered options are buttons now; the sentence without them is easier to read.
    what = cap(what.replace(letters.bracket, '').replace(/\s+([.,;:?])(?=\s|$)/g, '$1').replace(/\s{2,}/g, ' ').trim());
  }
  // "(1) the leaner cut (recommended: yes); (2) ...": several asks in one line have no one answer and no one default.
  const several = new Set([...text.matchAll(/(?:^|[:;.?!])\s*\((\d)\)\s/g)].map((m) => m[1])).size;
  const def = several > 1 ? undefined : defaultOf(text);
  if (several > 1) {
    labels = undefined;
  }
  if (!listed) {
    derived.push('options');
  }
  // "a starting number, or none?" asks for one of two things the panel could not cut apart: yes or no does not answer it.
  if (!labels && several < 2 && what.endsWith('?') && !OPEN_WORDS.test(what) && !/\bor\b(?!\s+(?:no|not)\b)/i.test(what.replace(/\([^()]*\)/g, ''))) {
    labels = ['Yes', 'No'];
  }
  // "A go to delete the old branches. Recommended: yes." is a yes or no, though it has no question mark.
  // So is one that says it waits for his yes or his go.
  if (!labels && several < 2 && ((def && /^(?:yes|no)(?:$|[,:]|\s\()/i.test(def.text)) || (/(?:\bwaits? (?:for|on)|:) (?:the CEO's|his|your) (?:yes|go)\b/i.test(what) && !/\b(?:no longer|not|never|nothing|n't)\b/i.test(what)))) {
    labels = ['Yes', 'No'];
  }
  const recommendation = def ? cut(tidy(def.text), 200) : undefined;
  const options = (labels ?? []).map(tidy).map((label) => {
    const lc = label.toLowerCase();
    const d = def ? tidy(def.text).toLowerCase() : '';
    // The letter as written: a small "a" in the recommendation is an article, not option A.
    const letter = /^([A-F]): /.exec(label)?.[1];
    // A letter, a yes or a no is the default only when it stands alone; the card shows what else the words say.
    const alone = (words: string) => new RegExp(`^(?:${words})(?=$|\\s*[.,;:!(])`, 'i').test(tidy(def?.text ?? ''));
    const recommended = !!def && (letter && letters && !listed ? new RegExp(`^(?:[Oo]ption\\s+)?${letter}(?=$|\\s*[.,;:!(])`).test(tidy(def.text)) || lcOnly(def.text) === letter
      : (lc !== 'yes' && lc !== 'no' && isDefault(d, lc)) || (lc === 'yes' && alone('yes|go|go ahead|do it|approve|approve it')) || (lc === 'no' && alone('no|don[\'\u2019]t|do not|hold|wait')));
    return { label: cap(cut(label, 80)), recommended };
  });
  // One default is a default; two are a reading that went wrong, so none is marked and the words are shown.
  if (options.filter((o) => o.recommended).length > 1) {
    options.forEach((o) => (o.recommended = false));
  }

  // So what: the reason the ask states outright. Its other sentences are kept as a note, never taken for the reason.
  let soWhat = (def?.why && !def.plain ? undefined : statedReason(parts)) ?? (def?.why && !def.plain ? tidy(def.why) || undefined : undefined);
  // A sentence is left out of the note only when every word of it, its label apart, is on the card already.
  const onCard = new Set(tokens([what, cut(soWhat ?? '', 320), recommendation, ...options.map((o) => o.label)].join(' ')));
  const adds = parts.filter((s, i) => i !== qi && !tokens(s).every((w) => onCard.has(w) || LABEL_WORDS.has(w))).join(' ') || undefined;
  if (soWhat && !(opts.shaped && def?.why)) {
    derived.push('soWhat');
  }
  // A feature found by a cited id, or borrowed by a line inferred from a state file, is not the brief's own decision.
  if (feature && (!opts.briefId || opts.inferred)) {
    derived.push('feature');
  }
  // A missing reason is shown, so the CEO sees the gap. The one exception is a sentence read from a state file's
  // prose that asks nothing and offers nothing: it may be a status note, not an ask, so the panel cannot tell
  // whether a reason was owed.
  const asks = what.endsWith('?') || /^whether\b/i.test(what) || options.length > 0 || !!def;
  // The ask gives no reason: read it from the brief's protocol, else from the backlog item the ask is about.
  let soWhatFrom: NeedSummary['soWhatFrom'];
  if (!soWhat) {
    const own = !!brief && !!opts.briefId;
    const found = inferSoWhat(parts[qi] ?? '', what, brief, own, opts.briefs, opts.rows ?? []);
    if (found) {
      soWhat = found.text;
      soWhatFrom = { said: found.said, src: found.src };
    }
  }
  const soWhatMissing = !soWhat && (!opts.inferred || asks);
  const yesNo = options.length === 2 && /^yes$/i.test(options[0].label) && /^no$/i.test(options[1].label);
  const todo = yesNo ? 'Say yes or no.' : options.length ? 'Choose one.' : several > 1 ? `Answer each of its ${several} parts in your own words; the whole text is under Details.` : asks || !opts.inferred ? 'Answer in your own words.' : 'Named in the CTO\'s state: answer in your own words.';

  return {
    feature,
    what,
    soWhat: soWhat ? cap(cut(soWhat.replace(/\s+/g, ' '), 320)) : undefined,
    soWhatFrom,
    soWhatMissing,
    stands: brief ? standing(brief, !!opts.briefId) : undefined,
    todo,
    recordAdds: adds ? cut(adds.replace(/\s+/g, ' '), 600) : undefined,
    options,
    recommendation,
    derived,
  };
}

/**
 * Why an ask that gives no reason of its own matters, from the records ATRIO already keeps, most telling first: its own
 * brief's short version (what the CEO gets and why now) or Definition of Done; the backlog item the question's own
 * sentence names; the backlog item a brief ties to the same words. A brief the ask only names gives none: its aim is not a reason for this ask.
 * The words are the record's; `said` names the record.
 */
function inferSoWhat(asked: string, what: string, brief: BriefView | undefined, own: boolean, briefs: BriefView[], rows: BacklogRow[]): { text: string; said: string; src: Source } | undefined {
  // A brief already accepted is history: its aim no longer says why this one waits.
  if (brief && own && !brief.accepted) {
    const rest = brief.short ? purpose(brief.short).rest : '';
    if (rest) {
      return { text: wholeSentences(rest, 300), said: 'its brief\'s short version', src: brief.shortSrc ?? brief.src };
    }
    if (brief.done) {
      return { text: `Before its brief is done: ${brief.done.text}`, said: 'the first line of its brief\'s Definition of Done', src: { file: brief.src.file, line: brief.done.line } };
    }
  }
  // An item another sentence names in passing is not why this is asked.
  for (const num of namedItems(asked)) {
    const why = whyOfItem(num, rows);
    if (why) {
      return { text: `Part of ${why.text}`, src: why.src, said: `backlog item ${num}, which it names` };
    }
  }
  const tied = itemBySamePhrase(what, briefs);
  const why = tied ? whyOfItem(tied.num, rows) : undefined;
  return tied && why ? { text: `Part of ${why.text}`, src: why.src, said: `backlog item ${tied.num}, which brief ${tied.brief} ties to this choice` } : undefined;
}
