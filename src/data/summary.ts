// The CEO's executive summary of one decision: the feature and its effect, then What, So what and Now what.
//
// ATRIO 2.6 has no named fields for these. A brief's "Decisions for the CEO" holds, per the template, the question,
// the options, "Default:" and why; the CEO's page holds free bullets "with recommendations"; the CTO's state holds
// prose. So the summary is read where the record has the shape, and derived from the words where it has not, and the
// view says which (`derived`). Nothing here invents a fact: every part is cut from the record's own words. When a
// record asks the CEO something and gives no reason, the summary says so (`soWhatMissing`) instead of filling it in.

import { BriefView, NeedSummary } from './types';
import { plain } from './markdown';

const OPEN_WORDS = /^(which|what|how|when|where|who|whom|whose|why)\b/i;

/** Sentences, not split on "e.g." or a file name's dot; each without a stray emphasis mark at its end. */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[*`])/)
    .map((s) => tidy(s))
    .filter(Boolean);
}

/** A part never ends in a stray "*": the half of a bold or italic mark that a sentence break left behind. */
function tidy(s: string): string {
  return s.replace(/\s*\*+(?=[.,;:!?…]*\s*$)/, '').trim();
}

function cut(s: string, max: number): string {
  const t = s.trim();
  return t.length > max ? t.slice(0, max - 3).replace(/\s+\S*$/, '') + '...' : t;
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
function defaultOf(text: string): { text: string; why?: string } | undefined {
  const m = /\b(?:Default|Recommendation|Recommended)\s*[:\-]\s*([^.]+?(?:\.(?=\S)[^.]*)*)(?:\.(?:\s|$)|$)([\s\S]*)/i.exec(text)
    ?? /\b(?:the\s+\w+\s+|I\s+|we\s+)?recommends?\s+([^.:]+?)(?:[:.](?:\s|$)|$)([\s\S]*)/i.exec(text);
  if (!m) {
    return undefined;
  }
  let d = m[1].trim();
  let why: string | undefined;
  const because = /^(.*?)(?:,|;|:)?\s+(?:because|since|as)\s+(.+)$/i.exec(d);
  if (because) {
    d = because[1].trim();
    why = because[2].trim();
  }
  const rest = m[2]?.trim();
  if (!why && rest) {
    why = rest.replace(/^(?:why\s*[:\-]\s*|because\s+)/i, '').trim() || undefined;
  }
  return { text: d.replace(/[.,;:\s]+$/, ''), why };
}

/** "A or B?" in a short question. */
function orChoice(q: string): string[] | undefined {
  const m = /^(?:should\s+(?:we|I|the\s+\w+)\s+)?(.{2,80}?)\s*,?\s+or\s+(.{2,80}?)\?$/i.exec(q.trim());
  if (!m || OPEN_WORDS.test(q)) {
    return undefined;
  }
  return [cleanOption(m[1]), cleanOption(m[2])].filter(Boolean);
}

const BRIEF_ID = /\b[a-z][a-z0-9]*-\d{8}-\d+\b/gi;

export function summarise(
  question: string,
  opts: { briefs: BriefView[]; briefId?: string; shaped?: boolean; inferred?: boolean },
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
    ? { name: cap(tidy(brief.title)), impact: brief.short ? cut(sentences(brief.short)[0] ?? tidy(brief.short), 220) : undefined, briefId: brief.id, src: brief.short ? brief.shortSrc ?? brief.src : brief.src }
    : undefined;

  // What: the first sentence that asks, else the first sentence.
  let qi = parts.findIndex((s) => s.endsWith('?'));
  if (qi < 0) {
    qi = parts.findIndex((s) => /^whether\b/i.test(s));
  }
  const what = cap(cut(qi >= 0 ? parts[qi] : parts[0] ?? tidy(text), 240));
  if (qi < 0) {
    derived.push('what');
    qi = 0;
  }

  // Now what: the options, read from "Options:", or from "A or B?", or a yes or no.
  const listed = optionsList(text);
  let labels = listed ?? orChoice(what);
  const def = defaultOf(text);
  if (!listed) {
    derived.push('options');
  }
  if (!labels && what.endsWith('?') && !OPEN_WORDS.test(what)) {
    labels = ['Yes', 'No'];
  }
  const recommendation = def ? cut(tidy(def.text), 200) : undefined;
  const options = (labels ?? []).map(tidy).map((label) => {
    const lc = label.toLowerCase();
    const d = def ? tidy(def.text).toLowerCase() : '';
    const recommended = !!def && ((lc.length >= 3 && (d.includes(lc) || (lc.length > 8 && lc.includes(d)))) || (lc === 'yes' && /^(yes|go|do it|approve)\b/.test(d)) || (lc === 'no' && /^(no|don't|do not|hold|wait)\b/.test(d)));
    return { label: cap(cut(label, 80)), recommended };
  });

  // So what: the reason given, else the record's other sentences, without the question, options and default.
  let soWhat = def?.why ? tidy(def.why) || undefined : undefined;
  if (!soWhat) {
    const rest = parts.filter((s, i) => i !== qi && !/\b(Options?|Default|Recommend(?:ed|ation|s)?)\b/i.test(s)).join(' ');
    soWhat = rest || undefined;
  }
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
  const soWhatMissing = !soWhat && (!opts.inferred || asks);

  return {
    feature,
    what,
    soWhat: soWhat ? cap(cut(plain(soWhat, 600), 320)) : undefined,
    soWhatMissing,
    options,
    recommendation,
    derived,
  };
}
