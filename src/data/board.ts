// The board's records: briefs and their lane files, the backlog, the role state files, the CEO's page. Each reader
// returns what it found with the file and line it found it on, and never guesses past the record: a brief without a
// lane file has no lanes, a backlog without a table has no items.

import * as path from 'path';
import { listDir, readText, rel } from './fsutil';
import { bullets, findSection, firstSentence, frontmatter, lines, plain, sections, tables, title } from './markdown';
import { BacklogItem, BacklogRow, BriefView, GlossaryTerm, NeedItem, NextStep, Source, StateFileSummary } from './types';
import { cap, cut, namedItems, sentences, summarise, whyOfItem } from './summary';

const MAX_BRIEFS = 400;

export async function readBriefs(root: string): Promise<BriefView[]> {
  const dir = path.join(root, 'board', 'briefs');
  // Newest last by the date in the name (prefix-YYYYMMDD-n), so a long history keeps its newest briefs.
  const names = (await listDir(dir))
    .filter((n) => n.endsWith('.md'))
    .sort((a, b) => fileKey(a).localeCompare(fileKey(b)))
    .slice(-MAX_BRIEFS);
  const out: BriefView[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    const text = await readText(file);
    if (text === null) {
      continue;
    }
    out.push(await parseBrief(root, file, text));
  }
  // The backlog's own lists: where it keeps an In flight list, that list alone says which briefs are in flight (a
  // brief it parks or does not name is not), and its Accepted list names briefs the CTO accepted.
  const backlog = await readText(path.join(root, 'board', 'BACKLOG.md'));
  if (backlog !== null) {
    const listed = inFlightList(backlog);
    const accepted = acceptedList(backlog);
    for (const b of out) {
      if (listed) {
        b.listed = listed.ids.includes(b.id);
      }
      if (accepted.includes(b.id)) {
        b.accepted = true;
      }
    }
  }
  return out.sort(briefOrder);
}

function fileKey(name: string): string {
  const m = /(\d{8})-(\d+)\.md$/.exec(name);
  return m ? `${m[1]}-${m[2].padStart(4, '0')}-${name}` : `00000000-${name}`;
}

/** A brief id names files and folders, so only a plain one is taken from the frontmatter. */
export function safeId(id: string | undefined): boolean {
  return !!id && /^[A-Za-z0-9][\w.-]{0,119}$/.test(id) && !id.includes('..');
}

export async function parseBrief(root: string, file: string, text: string): Promise<BriefView> {
  const fm = frontmatter(text);
  const base = path.basename(file, '.md');
  const id = safeId(fm.fields.id) ? fm.fields.id : base;
  const head = title(text);
  let t = head ? plain(head.text.replace(/^#\s+/, ''), 200) : id;
  t = t.replace(new RegExp('^(Brief|Consult)\\s+' + escapeRe(id) + '\\s*(\\((consult|fast|standard)\\))?\\s*[:.\\-]\\s*', 'i'), '');
  t = t.trim() || '(no title)';
  const accepted = isAccepted(text);
  const consult = /^consult$/i.test(fm.fields.class ?? '') || /^architect$/i.test(fm.fields.to ?? '') || /^Consult\b/i.test(head?.text.replace(/^#\s+/, '') ?? '');
  const brief: BriefView = {
    id,
    title: t,
    date: fm.fields.date,
    cls: fm.fields.class,
    grant: fm.fields.grant_tokens ? plain(fm.fields.grant_tokens, 120) : undefined,
    accepted,
    consult,
    lanes: [],
    src: { file: rel(root, file), line: head?.line },
  };
  if (consult && !accepted) {
    const answer = await consultAnswer(root, id);
    if (answer) {
      brief.answered = { file: answer };
    }
  }
  const dec = decisionsForCeo(text);
  if (dec) {
    brief.decisionsForCeo = dec;
    const items = decisionItems(text);
    if (items.length > 1) {
      brief.decisionItems = items;
    }
  }
  const short = labelledPart(text, /The short version/i);
  if (short && !/^<.*>$/.test(short.raw.trim())) {
    brief.short = plain(short.raw, 600);
    brief.shortSrc = { file: rel(root, file), line: short.line };
  }
  const done = definitionOfDone(text);
  if (done) {
    brief.done = done;
  }
  const defs = labelled(text, /Definitions/i);
  if (defs && !/^<.*>$/.test(defs.raw.trim())) {
    brief.definitions = definitionsOf(defs);
  }
  const items = briefItems(head?.text ?? '', fm.fields);
  if (items.length) {
    brief.items = items;
    if (['backlog', 'item', 'items', 'backlog_item', 'backlog_items'].some((k) => fm.fields[k])) {
      brief.itemsListed = true;
    }
  }
  const budget = briefBudget(text, fm.fields);
  if (budget) {
    brief.budget = budget;
  }
  if (accepted) {
    const on = acceptance(text);
    if (on) {
      brief.acceptedOn = on.date;
      brief.acceptSrc = { file: rel(root, file), line: on.line };
    }
  }
  const laneFile = path.join(path.dirname(file), id, 'lanes.md');
  const lanesText = await readText(laneFile);
  if (lanesText !== null) {
    const lf = rel(root, laneFile);
    // "## Lanes" is a plan; the file's own title ("# Lanes of brief <id>") is not, or every bold word in it would be a lane.
    const plan = findSection(lanesText, /^(The plan|Plan|Order)\b/i) ?? findSection(lanesText, /^Lanes?\s*:?\s*$/i);
    const all = sections(lanesText);
    const lineText = new Map(lines(lanesText).map((l) => [l.line, l.text] as const));
    const names = new Map<string, number>();
    const note = (name: string, line: number) => {
      if (!names.has(name) && !/^(state|states|plan)$/i.test(name)) {
        names.set(name, line);
      }
    };
    // A lane is named in bold ("**Lane C**", "- **S, ...**" under the plan) or by a heading ("## Lane P: plan").
    for (const l of plan ? plan.body : lines(lanesText)) {
      for (const m of l.text.matchAll(/\*\*Lane ([A-Za-z0-9][\w.-]*)\*\*/g)) {
        note(m[1], l.line);
      }
      // In the plan's own list, every short bold name is a lane ("1. **G** (gauge) and **I** (installer)").
      if (plan && /^\s*(?:[-*]|\d+[.)])\s+\*\*/.test(l.text)) {
        for (const b of l.text.matchAll(/\*\*([A-Z0-9][\w.-]{0,11})(?:\*\*|[,.:])/g)) {
          note(b[1], l.line);
        }
      }
    }
    const headed = new Map<string, { state: string; line: number }>();
    for (const sec of all) {
      const m = /^Lane ([A-Za-z0-9][\w.-]*)\s*:\s*(.+)$/.exec(sec.heading);
      if (m && !/^(state|states)$/i.test(m[1])) {
        note(m[1], sec.line);
        headed.set(m[1], { state: plain(m[2].replace(/\s*\((?:TL|CTO|Architect)\b[^)]*\)\s*$/, ''), 120), line: sec.line });
      }
    }
    // The last "Lane state" section is the current one; earlier ones are history.
    const states = all.filter((x) => /^Lane states?\b/i.test(x.heading));
    const state = states[states.length - 1];
    const items = state ? bullets(state.body) : [];
    const latest = items[items.length - 1];
    const merged = all.some((x) => /^Merged\b/i.test(x.heading) || /^Report\b/i.test(x.heading));
    const rep = all.find((x) => /^Report\b/i.test(x.heading));
    if (rep) {
      const costLine = rep.body.find((l) => /^\s*[-*]?\s*\*\*Cost:?\*\*:?/i.test(l.text));
      const cost = costLine ? plain(costLine.text.replace(/^\s*[-*]?\s*\*\*Cost:?\*\*:?\s*/i, ''), 160) : undefined;
      brief.report = { cost: cost && !/^<.*>$/.test(cost) ? cost : undefined, src: { file: lf, line: rep.line } };
    }
    // A state bullet labelled with a lane ("**I:** merged ...", "Lane I: ...") names that lane too.
    // Also "R1 sums: merged": a short lane code with a digit, then up to three words naming it.
    const LABEL = /^\*{0,2}(?:Lane\s+)?([A-Z0-9][\w.-]{0,11})\*{0,2}\s*:\s*(?:\*\*\s*)?/;
    const NAMED = /^\*{0,2}(?:Lane\s+)?([A-Z]{1,3}\d{1,3})(?:\s+[a-z][\w-]*){1,3}\*{0,2}\s*:\s*(?:\*\*\s*)?/;
    // A dated bullet ("2026-12-15: **C1:** merged") is labelled after its date.
    // The lanes the plan lists by name. Where there are some, they are the lanes: a state line's label or prose counts
    // only as one of them ("Lane 83:", "the gauge lane" for Lane Gauge), so a passing mention adds no lane.
    const declared = [...names.keys()];
    const labelMatch = (t: string) => {
      const u = stripDate(t);
      const m = LABEL.exec(u) ?? NAMED.exec(u);
      if (m && declared.length) {
        const c = canonLane(m[1], declared);
        if (c) {
          return Object.assign(m, { lane: c });
        }
      }
      // One rule for a lane no list declares: a line labelled with it in full, "Lane <name>:" at its start (after its
      // date), the name of letters, digits and hyphens, up to 25 characters, in any case. A passing mention in prose
      // never adds one, nor does a word that names no lane ("None:").
      const strict = STRICT_LABEL.exec(u);
      if (strict && !NOT_A_NAME.test(strict[1]) && !(declared.length && canonLane(strict[1], declared))) {
        return Object.assign(strict, { lane: strict[1] });
      }
      if (!m || declared.length || NOT_A_NAME.test(m[1])) {
        return undefined;
      }
      return !/^\d{3,}/.test(m[1]) && !/^\d+$/.test(m[1]) ? Object.assign(m, { lane: m[1] }) : undefined;
    };
    const labelOf = (t: string) => labelMatch(t)?.lane;
    if (!declared.length) {
      for (const b of items) {
        const lab = labelOf(b.text);
        if (lab) {
          note(lab, b.line);
        }
        // Lanes named in the state lines' own prose: "lane T merged", "lanes S and K", "the guard lane", "item 83's lane".
        // A lane of another brief ("Lane P of brief 2", "Lane P (brief 2)") is not one of this brief's lanes.
        for (const m of laneMentions(stripDate(b.text).replace(/\b[Ll]anes?\s+[\w.-]+\s*(?:of\s+(?:the\s+)?brief\b|\(\s*brief\b)/g, ' '))) {
          note(m, b.line);
        }
      }
    }
    // Labelled lanes the list does not declare, after the declared ones, in the order they first appear.
    const undeclared = new Set<string>();
    if (declared.length) {
      for (const b of items) {
        const lab = labelOf(b.text);
        if (lab && !names.has(lab)) {
          note(lab, b.line);
          undeclared.add(lab);
        }
      }
    }
    const known = declared.length ? declared : undefined;
    for (const [name, line] of names) {
      const rev = [...items].reverse();
      const labelled = rev.find((b) => labelOf(b.text) === name);
      const named = rev.find((b) => !labelOf(b.text) && laneSentence(b.text, name, known) !== undefined);
      // The latest line wins, whether it is labelled with the lane or names it in its prose.
      const mine = labelled && (!named || labelled.line > named.line) ? labelled : named ?? labelled;
      const head = headed.get(name);
      const useHead = head && (!mine || head.line > mine.line);
      // The whole of the lane's part of its latest line, for its state word; its first sentence, for the view.
      const full = mine
        ? labelOf(mine.text) === name
          ? stripDate(mine.text).slice((labelMatch(mine.text) as RegExpExecArray)[0].length)
          : laneSentence(mine.text, name, known) ?? stripDate(mine.text)
        : undefined;
      const said = full !== undefined ? firstSentence(full, 120) : undefined;
      // The lane's own line may say which backlog item it does ("**Lane 83**: backlog item 83", or after a short run of
      // text such as its branch, "**Lane 83**: `issue/ll-5-83`, backlog item 83").
      const own = lineText.get(line) ?? '';
      const item = new RegExp('\\*\\*Lane ' + escapeRe(name) + '\\*\\*\\s*[:(]?[^.;\\n]{0,60}?\\bbacklog item\\s+#?([A-Za-z]{0,6}-?\\d{1,5}[a-z]?)\\b', 'i').exec(own)?.[1];
      // The date (and time) the lane's latest state line opens with, as written ("2026-12-18 21:56 UTC").
      const at = !useHead && mine ? lineDate(mine.text) : undefined;
      // A line labelled with the lane that records its merge ("Lane Gates: MERGED at 2bf5064"), the latest one: a merge
      // stays a merge when later lines tell of checks on the merged code. A part merged ("its code part MERGED") is not.
      const mergedLine = rev.find((b) => {
        if (labelOf(b.text) !== name) {
          return false;
        }
        const s = stripDate(b.text).slice((labelMatch(b.text) as RegExpExecArray)[0].length);
        const m = /^merged\b/i.exec(s) ?? /\bMERGED at\b/.exec(s);
        return !!m && !/\bpart\b/i.test(s.slice(0, m.index));
      });
      brief.lanes.push({
        name,
        ...(item ? { item } : {}),
        ...(at ? { at } : {}),
        ...(undeclared.has(name) ? { undeclared: true } : {}),
        ...(useHead ? { fromHeading: true } : {}),
        ...(!useHead && full !== undefined ? { full: plain(full, 2000) } : {}),
        ...(mergedLine && mergedLine !== mine ? { merged: { ...(lineDate(mergedLine.text) ? { at: lineDate(mergedLine.text) } : {}), line: mergedLine.line } } : {}),
        state: useHead ? head.state : said ?? (merged ? 'merged' : 'no state line yet'),
        src: { file: lf, line: useHead ? head.line : mine?.line ?? line },
      });
    }
    if (latest) {
      brief.latest = { text: plain(latest.text, 600), line: latest.line };
    }
    if (merged && !brief.latest) {
      brief.latest = { text: 'Merged; the report is in the lane file.', line: 1 };
    }
  }
  return brief;
}

/** The brief's budget: a grant in its frontmatter, or the sentence of "Status and authority" that names one. */
export function briefBudget(text: string, fields: Record<string, string>): string | undefined {
  for (const k of ['budget', 'grant', 'grant_tokens']) {
    if (fields[k] && !/^<.*>$/.test(fields[k])) {
      return plain(fields[k], 120) + (k === 'grant_tokens' && /^\d[\d.,]*[kKmM]?$/.test(fields[k].trim()) ? ' tokens' : '');
    }
  }
  const s = labelled(text, /Status and authority/i);
  if (!s || /^<.*>$/.test(s.raw.trim())) {
    return undefined;
  }
  const hit = sentencesOf(plain(s.raw, 2000)).find((x) => /\b(budget|grant(ed)?)\b/i.test(x) && !/Not authorised/i.test(x));
  return hit ? plain(hit, 200) : undefined;
}

/** The date of the CTO's acceptance: on the acceptance heading or on the line that says accepted. */
export function acceptance(text: string): { date: string; line: number } | undefined {
  const DATE = /\b(\d{4}-\d{2}-\d{2})\b/;
  const sec = sections(text).find((s) => /^(product acceptance|accepted|acceptance)\b/i.test(s.heading));
  if (sec) {
    const m = DATE.exec(sec.heading);
    if (m) {
      return { date: m[1], line: sec.line };
    }
    for (const l of sec.body) {
      const d = DATE.exec(l.text);
      if (d) {
        return { date: d[1], line: l.line };
      }
    }
  }
  for (const l of lines(text)) {
    if (/\*\*accepted\b/i.test(l.text)) {
      const d = DATE.exec(l.text);
      if (d) {
        return { date: d[1], line: l.line };
      }
    }
  }
  return undefined;
}

/** A short lane code: T, S, K, G2, R1, E1. */
const LANE_CODE = '[A-Z]{1,2}\\d{0,2}';
/** Words that stand before "lane" but name no lane ("the next lane", "the same lane"). */
const NOT_A_LANE = /^(same|next|last|first|second|third|new|old|other|own|one|each|every|whole|current|open|code|small|stopped|merged|single|that|this|its|their|his|her|lane|work)$/;

/**
 * The lanes a line of prose names: "lane T", "Lane S's round", "lanes S and K", "lanes S, K and T", "the guard lane"
 * (as "guard"), "item 83's lane" (as "item 83"). A lane file ("the lane file", "lanes.md") is not a lane.
 */
export function laneMentions(text: string, declared?: string[]): string[] {
  // A lane named only in brackets is a reference ("(lane K's review, nice to have 5)", "(with item 101's lane)").
  const t = plain(text, 4000).replace(/\([^()]*\)/g, ' ').replace(/\([^()]*\)/g, ' ');
  const out: string[] = [];
  // Where the lane file lists its lanes, a mention counts only as one of them, under its listed name
  // ("the gauge lane" is Lane Gauge, "item 83's lane" is Lane 83); one that names no listed lane is dropped.
  const known = declared && declared.length ? declared : undefined;
  const add = (raw: string) => {
    const n = known ? canonLane(raw, known) : raw;
    if (n && !out.includes(n)) {
      out.push(n);
    }
  };
  for (const name of known ?? []) {
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp('\\b[Ll]anes?\\s+(?:[\\w.-]+\\s*,\\s*|[\\w.-]+,?\\s+and\\s+)*' + esc + '(?=$|[^\\w-])').test(t)) {
      add(name);
    }
  }
  const codes = new RegExp('\\b[Ll]anes?\\s+(' + LANE_CODE + "(?:(?:\\s*,\\s*|,?\\s+and\\s+)" + LANE_CODE + ")*)(?=$|[^\\w-])", 'g');
  for (const m of t.matchAll(codes)) {
    for (const c of m[1].split(/\s*,\s*|,?\s+and\s+/)) {
      add(c.trim());
    }
  }
  for (const m of t.matchAll(/\b[Tt]he ([a-z][a-z-]{2,19}) lane(?!s)\b(?!'s file| file)/g)) {
    if (!NOT_A_LANE.test(m[1])) {
      add(m[1]);
    }
  }
  // "item 83's lane takes first" is a lane; "goes with item 101's lane" points at a lane of later work.
  for (const m of t.matchAll(/(?<!\b(?:with|to|into|for|in|and|or) )\b[Ii]tem (\d{1,5}[a-z]?)'s lane\b/g)) {
    add('item ' + m[1]);
  }
  return out;
}

/** A mention as one of the lane file's listed lanes: the same name in any case, or "item 83" for Lane 83. */
export function canonLane(raw: string, declared: string[]): string | undefined {
  const r = raw.toLowerCase().replace(/^item\s+/, '');
  return declared.find((d) => d.toLowerCase() === r || d.toLowerCase() === raw.toLowerCase());
}

/** A sentence's clauses at its semicolons, never splitting inside brackets ("(the check: 4681 passed; one re-merge)"). */
function clauses(sentence: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < sentence.length; i++) {
    const ch = sentence[i];
    depth += ch === '(' ? 1 : ch === ')' && depth > 0 ? -1 : 0;
    if (ch === ';' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

/** The sentence (or clause) of a state line that names the lane, so each lane shows its own news and not its neighbour's. */
export function laneSentence(text: string, name: string, declared?: string[]): string | undefined {
  const body = plain(stripDate(text), 4000);
  for (const s of sentencesOf(body)) {
    if (laneMentions(s, declared).includes(name)) {
      // "Lane S final at ef9a3bc5; lane K final at ff229fc4": the clause that names it, and the clauses after it up to
      // one that names another lane ("Lane E1 built; review running" stays whole).
      const cs = clauses(s);
      const at = cs.findIndex((c) => laneMentions(c, declared).includes(name));
      if (at < 0) {
        return s;
      }
      let end = at + 1;
      while (end < cs.length && !laneMentions(cs[end], declared).some((m) => m !== name)) {
        end++;
      }
      return cs.slice(at, end).join('; ');
    }
  }
  return undefined;
}

/** The date a state line opens with, and its time and zone where it gives them, as written. */
export function lineDate(t: string): string | undefined {
  const d = /^\s*(\d{4}-\d{2}-\d{2}(?:(?:,\s*|[ T])\d{1,2}:\d{2}(?::\d{2})?)?(?:\s*(?:UTC|GMT|Z|local)\b)?)/.exec(t);
  return d ? d[1].replace(/^(\S+),\s*/, '$1 ').trim() : undefined;
}

/** "Lane <name>:" at a state line's start: letters, digits and hyphens, up to 25 characters, in any case. */
const STRICT_LABEL = /^\*{0,2}Lane\s+([A-Za-z0-9][A-Za-z0-9-]{0,24})\*{0,2}\s*:\s*(?:\*\*\s*)?/;
/** Labels that name no lane: "None: this consult opens no lane." */
const NOT_A_NAME = /^(?:none|nothing|n\/?a|tbd|todo|all|any|note|notes|status|update|state|states|plan|summary|today|now|next|later|see|also|other|others)$/i;

function stripDate(t: string): string {
  const d = /^\s*\d{4}-\d{2}-\d{2}(?:(?:,\s*|[ T])\d{1,2}:\d{2}(?::\d{2})?)?(?:\s*(?:UTC|GMT|Z|local)\b)?/.exec(t);
  if (!d) {
    return t;
  }
  const rest = t.slice(d[0].length);
  // "2026-12-15: ...", "2026-12-15, morning: ...", or with no colon, "2026-12-18 02:20 UTC Lane T: ..."
  const c = /^(?:,?\s*\w+)?\s*:\s*/.exec(rest);
  return c ? rest.slice(c[0].length) : rest.replace(/^[\s,]+/, '');
}

/** A bold-labelled paragraph ("**The short version.** ..."), with its continuation lines. */
export function labelled(text: string, label: RegExp): { raw: string; line: number; lines: { text: string; line: number }[] } | undefined {
  const ls = lines(text);
  const re = new RegExp('^\\*\\*(?:' + label.source + ')\\.?\\*\\*\\.?\\s*(.*)$', 'i');
  for (let i = 0; i < ls.length; i++) {
    const m = re.exec(ls[i].text);
    if (!m) {
      continue;
    }
    const out = [{ text: m[1], line: ls[i].line }];
    for (let j = i + 1; j < ls.length && ls[j].text.trim() !== '' && !/^\*\*[^*]+\*\*/.test(ls[j].text) && !/^#/.test(ls[j].text); j++) {
      out.push({ text: ls[j].text, line: ls[j].line });
    }
    return { raw: out.map((l) => l.text.trim()).join(' ').trim(), line: ls[i].line, lines: out };
  }
  return undefined;
}

/** A labelled part whose label stands alone on its line, its words after a blank line: those words, else `labelled`. */
function labelledPart(text: string, label: RegExp): { raw: string; line: number } | undefined {
  const l = labelled(text, label);
  if (!l || l.raw) {
    return l;
  }
  const ls = lines(text);
  let i = ls.findIndex((x) => x.line === l.line) + 1;
  while (i < ls.length && !ls[i].text.trim()) {
    i++;
  }
  const at = i;
  const out: string[] = [];
  while (i < ls.length && ls[i].text.trim() && !/^\*\*[^*]+\*\*/.test(ls[i].text) && !/^(#|\||---)/.test(ls[i].text)) {
    out.push(ls[i].text.trim());
    i++;
  }
  return out.length ? { raw: out.join(' '), line: ls[at].line } : l;
}

/** The first thing a brief's Definition of Done asks for: its first item, or its first sentence where it is prose. */
export function definitionOfDone(text: string): { text: string; line: number } | undefined {
  const RE = /^(?:Definition of Done|Done when)\b/i;
  const ls = lines(text);
  const sec = findSection(text, RE);
  let from = sec ? ls.findIndex((l) => l.line === sec.line) + 1 : -1;
  if (from < 1) {
    const at = ls.findIndex((l) => /^\*\*(?:Definition of Done|Done when)\b[^*]*\*\*/i.test(l.text));
    if (at < 0) {
      return undefined;
    }
    const rest = ls[at].text.replace(/^\*\*[^*]+\*\*[.:]?\s*/, '').trim();
    // Words on the label's line that only lead to a list ("Each line is met and evidenced in the report:") are not it.
    if (rest && !/:$/.test(rest)) {
      let body = rest;
      for (let j = at + 1; j < ls.length && ls[j].text.trim() && !/^\s*(?:[-*]|\d+[.)])\s|^\*\*|^#/.test(ls[j].text); j++) {
        body += ' ' + ls[j].text.trim();
      }
      if (!/:$/.test(body)) {
        return /^<.*>$/.test(body) ? undefined : { text: firstSentence(body, 260), line: ls[at].line };
      }
    }
    from = at + 1;
  }
  // Prose under the heading, with no list first.
  const first = ls.slice(from).findIndex((l) => l.text.trim());
  if (sec && first >= 0 && !/^\s*(?:[-*+]|\d+[.)])\s|^#|^\||^<|^>|^```|^---|:\s*$/.test(ls[from + first].text)) {
    let body = '';
    for (let j = from + first; j < ls.length && ls[j].text.trim() && !/^\s*(?:[-*]|\d+[.)])\s|^#/.test(ls[j].text); j++) {
      body += (body ? ' ' : '') + ls[j].text.trim();
    }
    if (!/:$/.test(body)) {
      return { text: firstSentence(body, 260), line: ls[from + first].line };
    }
  }
  for (let i = from; i < ls.length; i++) {
    const t = ls[i].text;
    if (/^#/.test(t) || (/^\*\*[^*]+\*\*/.test(t) && i > from)) {
      return undefined;
    }
    const m = /^\s*(?:[-*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.*)$/.exec(t);
    if (m) {
      let body = m[1];
      for (let j = i + 1; j < ls.length && /^\s+\S/.test(ls[j].text) && !/^\s*(?:[-*]|\d+[.)])\s/.test(ls[j].text); j++) {
        body += ' ' + ls[j].text.trim();
      }
      return /^<.*>$/.test(body.trim()) ? undefined : { text: firstSentence(body, 260), line: ls[i].line };
    }
  }
  return undefined;
}

/** "Decisions for the CEO" written as a list: one item per decision. */
export function decisionItems(text: string, label: RegExp = /Decisions for the CEO/i): { text: string; line: number }[] {
  const l = labelled(text, label);
  if (!l) {
    return [];
  }
  const out: { text: string; line: number }[] = [];
  for (const x of l.lines) {
    const m = /^\s*(?:[-*]|\d+[.)])\s+(.*)$/.exec(x.text);
    if (m) {
      out.push({ text: m[1], line: x.line });
    } else if (out.length && x.text.trim()) {
      out[out.length - 1].text += ' ' + x.text.trim();
    }
  }
  return out.map((o) => ({ text: plain(o.text, 600), line: o.line })).filter((o) => o.text && !/^none\b/i.test(o.text));
}

/** "Term: meaning", one per line or item, or "Term: meaning; Term: meaning" in one paragraph. */
function definitionsOf(l: { raw: string; lines: { text: string; line: number }[] }): { term: string; meaning: string; line: number }[] {
  const out: { term: string; meaning: string; line: number }[] = [];
  // A list item is plain already (decisionItems); plain twice would read a placeholder left from code as a tag.
  const take = (s: string, line: number, isPlain = false) => {
    const m = /^\s*(?:[-*]\s+)?\**([^:*]{1,60}?)\**\s*(?::|\s[-–—]\s)\s*(.{3,})$/.exec(s);
    if (m) {
      out.push({ term: isPlain ? m[1].trim().slice(0, 60) : plain(m[1], 60), meaning: isPlain ? m[2].slice(0, 300) : plain(m[2], 300), line });
    }
  };
  const lineOf = (s: string) => (l.lines.find((x) => x.text.includes(s.trim().slice(0, 20))) ?? l.lines[0]).line;
  // A list: one term per item, each on its own line. The label's own line may be empty ("**Definitions.**" then the
  // list), and a blank line there would end the list before it starts, so empty lines are left out first.
  const filled = l.lines.filter((x) => x.text.trim());
  const items = decisionItems('**Definitions.**\n' + filled.map((x) => x.text).join('\n'), /Definitions/i);
  if (items.length) {
    for (const i of items) {
      take(i.text, filled[i.line - 2]?.line ?? l.lines[0].line, true);
    }
    return out.slice(0, 40);
  }
  for (const c of l.raw.split(/;\s+(?=\**[A-Za-z][^:;]{0,58}:)/)) {
    take(c, lineOf(c));
  }
  return out.slice(0, 40);
}

export function decisionsForCeo(text: string): { text: string; line: number } | undefined {
  const ls = lines(text);
  for (let i = 0; i < ls.length; i++) {
    const m = /^\*\*Decisions for the CEO\.?\*\*\.?\s*(.*)$/i.exec(ls[i].text);
    if (!m) {
      continue;
    }
    let body = m[1];
    for (let j = i + 1; j < ls.length && ls[j].text.trim() !== '' && !/^\*\*[^*]+\*\*/.test(ls[j].text) && !/^#/.test(ls[j].text); j++) {
      body += ' ' + ls[j].text.trim();
    }
    const p = plain(body, 600);
    if (!p || /^none\b/i.test(p) || /^<.*>$/.test(body.trim())) {
      return undefined;
    }
    return { text: p, line: ls[i].line };
  }
  return undefined;
}

export interface Backlog {
  /** The ids under the backlog's own "**In flight:**" line, when it has one: the CTO's list of what is in flight. */
  inFlight?: { ids: string[]; line: number };
  items: BacklogItem[];
  total: number;
  /** Rows the CTO marked accepted (a measured cost written beside the estimate), which stay on the backlog. */
  accepted?: number;
  /** Every ranked row, accepted ones included, with the template's fields, for the Board. */
  rows?: BacklogRow[];
}

/** The backlog's ranked rows, in the order the CTO wrote them (STANDARD §13: the file is in rank order). */
export async function readBacklog(root: string): Promise<Backlog> {
  const file = path.join(root, 'board', 'BACKLOG.md');
  const text = await readText(file);
  if (text === null) {
    return { items: [], total: 0 };
  }
  const f = rel(root, file);
  // Tables under a heading about findings that wait for a rank are not ranked yet.
  const unranked = sections(text).filter((s) => /awaiting|unranked|not yet ranked/i.test(s.heading));
  const isUnranked = (line: number) =>
    unranked.some((s) => line > s.line && (s.body.length === 0 || line <= s.body[s.body.length - 1].line));
  const levelAt = (line: number) => {
    let level = '';
    for (const s of sections(text)) {
      if (s.line < line) {
        const m = /^(P[0-3])\b/.exec(s.heading);
        level = m ? m[1] : level;
      }
    }
    return level;
  };
  const items: BacklogItem[] = [];
  const rows: BacklogRow[] = [];
  let accepted = 0;
  for (const t of tables(text)) {
    const h = t.header.map((x) => plain(x).toLowerCase());
    const iItem = h.findIndex((x) => x === 'item' || x === 'what');
    const iNum = h.findIndex((x) => x === '#' || x === 'id' || x === 'item #');
    const iP = h.findIndex((x) => x === 'p' || x === 'level' || x === 'priority');
    const iSize = h.findIndex((x) => x === 'size');
    // ATRIO's backlog keeps an accepted item with its measured cost beside the estimate (STANDARD §10).
    const iMeasured = h.findIndex((x) => /^measured\b/.test(x));
    const iClass = h.findIndex((x) => x === 'class');
    const iBrief = h.findIndex((x) => x === 'brief');
    const iCentral = h.findIndex((x) => /^estimate\b.*central|^central\b/.test(x));
    const iBuffered = h.findIndex((x) => /^estimate\b.*buffer|^buffered\b/.test(x));
    const iEstimate = iCentral < 0 ? h.findIndex((x) => /^estimate\b/.test(x)) : -1;
    if (iItem < 0 || isUnranked(t.line)) {
      continue;
    }
    for (const r of t.rows) {
      const cell = (i: number) => (i >= 0 && i < r.cells.length ? r.cells[i] : '');
      const raw = cell(iItem);
      if (!raw.trim() || /^<.*>$/.test(raw.trim())) {
        continue;
      }
      const measured = plain(cell(iMeasured), 40);
      const empty = (v: string) => !v || /^[-\u2013\u2014]$|^<.*>$|^n\/?a$/i.test(v);
      const bold = /\*\*([^*]+)\*\*/.exec(raw);
      const isAcc = !empty(measured) || /^\s*~~.*~~\s*$/.test(raw);
      const cited = ownBrief(raw, iBrief >= 0 ? cell(iBrief) : '');
      const central = plain(cell(iCentral >= 0 ? iCentral : iEstimate), 40);
      const buffered = plain(cell(iBuffered), 40);
      rows.push({
        num: plain(cell(iNum), 20),
        level: (plain(cell(iP), 8) || levelAt(t.line)).toUpperCase(),
        title: (bold ? plain(bold[1], 160) : firstSentence(raw.replace(/~~/g, ''), 160)).replace(/[:.]\s*$/, ''),
        size: plain(cell(iSize), 12),
        cls: empty(plain(cell(iClass), 30)) ? undefined : plain(cell(iClass), 30),
        estimate: empty(central) && empty(buffered) ? undefined : { central: empty(central) ? undefined : central, buffered: empty(buffered) ? undefined : buffered },
        measured: empty(measured) ? undefined : measured,
        briefId: cited ? cited[1] : undefined,
        said: plain(raw, 2000),
        accepted: isAcc,
        src: { file: f, line: r.line },
      });
      if (isAcc) {
        accepted++;
        continue;
      }
      items.push({
        num: plain(cell(iNum), 20),
        level: (plain(cell(iP), 8) || levelAt(t.line)).toUpperCase(),
        title: (bold ? plain(bold[1], 160) : firstSentence(raw, 160)).replace(/[:.]\s*$/, ''),
        size: plain(cell(iSize), 12),
        src: { file: f, line: r.line },
      });
    }
  }
  return { items, total: items.length, accepted, inFlight: inFlightList(text), rows };
}

/** The brief ids listed under "**In flight:**", up to the next bold label or heading. */
export function inFlightList(text: string): { ids: string[]; line: number } | undefined {
  const ls = lines(text);
  const at = ls.findIndex((l) => /^\*\*In flight:?\*\*:?/i.test(l.text));
  if (at < 0) {
    return undefined;
  }
  const ids: string[] = [];
  for (let i = at; i < ls.length; i++) {
    const t = ls[i].text;
    if (i > at && (/^\*\*[^*]+\*\*/.test(t) || /^#/.test(t) || /^\|/.test(t))) {
      break;
    }
    // Only an id at the start of an item counts; ids named later in its text are references.
    const m = /^(?:[-*]\s+)?`([A-Za-z0-9][\w.-]*)`/.exec(i === at ? t.replace(/^\*\*In flight:?\*\*:?\s*/i, '') : t);
    if (m && safeId(m[1])) {
      ids.push(m[1]);
    }
  }
  return { ids, line: ls[at].line };
}

/**
 * The brief ids the backlog's "**Accepted:**" paragraph names: the id that opens each of its entries (the paragraph
 * up to the next blank line or bold label such as "**Done:**", entries split at a "; " outside brackets). An id named
 * inside an entry is a reference.
 */
export function acceptedList(text: string): string[] {
  const ls = lines(text);
  const at = ls.findIndex((l) => /^\*\*Accepted:?\*\*:?/i.test(l.text));
  if (at < 0) {
    return [];
  }
  let para = ls[at].text.replace(/^\*\*Accepted:?\*\*:?\s*/i, '');
  for (let i = at + 1; i < ls.length; i++) {
    const t = ls[i].text;
    // A line that opens with bold words ("**released as v2.6**, ...") goes on; a bold label ("**Done:**") ends it.
    if (!t.trim() || /^\*\*[^*]+:\*\*|^\*\*[^*]+\*\*:/.test(t) || /^#/.test(t) || /^\|/.test(t) || /^[-*]\s/.test(t)) {
      break;
    }
    para += '\n' + t;
  }
  const ids: string[] = [];
  const entries: string[] = [];
  let depth = 0;
  let from = 0;
  // A bracket counts to the end of its line, so one left unclosed cannot hide the entries after it: a line that opens
  // with an id after a ";" is a new entry, whatever the line before left open.
  for (let i = 0; i < para.length; i++) {
    const c = para[i];
    depth = c === '\n' ? 0 : Math.max(0, depth + (c === '(' || c === '[' ? 1 : c === ')' || c === ']' ? -1 : 0));
    const nextLineOpensWithId = para[i + 1] === '\n' && /^\s*`[A-Za-z0-9]/.test(para.slice(i + 2, i + 40));
    if (c === ';' && (depth <= 0 || nextLineOpensWithId) && /\s/.test(para[i + 1] ?? '')) {
      entries.push(para.slice(from, i));
      from = i + 1;
    }
  }
  entries.push(para.slice(from));
  for (const entry of entries) {
    const m = /^\s*`([A-Za-z0-9][\w.-]*)`/.exec(entry);
    if (m && safeId(m[1])) {
      ids.push(m[1]);
    }
  }
  return ids;
}

export async function readStateFile(root: string, seat: string): Promise<StateFileSummary | undefined> {
  if (!/^[a-z][a-z0-9-]{0,30}$/.test(seat)) {
    return undefined;
  }
  const file = path.join(root, 'board', 'state', `${seat}.md`);
  const text = await readText(file);
  if (text === null) {
    return undefined;
  }
  const out: StateFileSummary = { file: rel(root, file), inFlight: [], received: [], openChecklist: [] };
  const ls = lines(text);
  for (let i = 0; i < ls.length; i++) {
    const m = /^\**Last event covered:?\**:?\s*(.*)$/i.exec(ls[i].text);
    if (m) {
      // The line may wrap: its paragraph runs to the next blank line, heading or list item.
      let body = m[1];
      for (let j = i + 1; j < ls.length && ls[j].text.trim() && !/^(#|[-*]\s|\d+[.)]\s|\*\*)/.test(ls[j].text.trim()); j++) {
        body += ' ' + ls[j].text.trim();
      }
      out.lastEvent = { text: plain(body, 300), line: ls[i].line };
      break;
    }
  }
  const inFlight = findSection(text, /^Work in flight\b/i);
  if (inFlight) {
    out.inFlight = bullets(inFlight.body).map((b) => ({ text: plain(b.text, 2000), line: b.line }));
  }
  const received = findSection(text, /^Messages received\b/i);
  if (received) {
    out.received = bullets(received.body).map((b) => ({ text: plain(b.text, 300), line: b.line }));
  }
  const check = findSection(text, /^Checklist\b/i);
  if (check) {
    out.openChecklist = bullets(check.body)
      .filter((b) => /^\[ \]/.test(b.text))
      .map((b) => ({ text: plain(b.text.replace(/^\[ \]\s*/, ''), 1000), line: b.line }));
  }
  return out;
}

/**
 * Forward-looking phrases only: a sentence that records a go already given
 * ("the CEO's go 2026-12-15-...") is history, not a wait.
 */
// Only wording that states a present wait. "For his go" alone is left out: in a history line it names a go that may
// have come since.
const CEO_WAIT = /\b(Open for the CEO|his (?:\w+ )?list\b|wait(?:s|ing)? (?:for|on) (?:the CEO|him|his (?:go|call|answer|word))|the CEO decides|needs the CEO)/i;

/** The decisions waiting for the CEO, from the records that hold them, most authoritative first. */
export async function readNeeds(root: string, briefs: BriefView[], cto: StateFileSummary | undefined, rows: BacklogRow[] = []): Promise<NeedItem[]> {
  const out: NeedItem[] = [];
  const seen = new Set<string>();
  const add = (n: NeedItem): NeedItem | undefined => {
    const key = n.question.toLowerCase();
    if (seen.has(key)) {
      return undefined;
    }
    seen.add(key);
    out.push(n);
    return n;
  };
  // 1. The CEO's page on the board, where the project keeps one (STANDARD §13 rule 6).
  const boardFile = path.join(root, 'board', 'BOARD.md');
  const board = await readText(boardFile);
  if (board !== null) {
    const s = findSection(board, /^Decisions waiting\b/i);
    for (const b of s ? bullets(s.body) : []) {
      if (/^<.*>$/.test(b.text.trim())) {
        continue;
      }
      const q = plain(b.text, 600);
      add({ id: `board:${b.line}`, question: q, askRole: 'cto', src: { file: rel(root, boardFile), line: b.line }, summary: summarise(q, { briefs, rows }) });
    }
  }
  // 2. Each brief not yet accepted that names decisions for the CEO.
  const asked: string[] = [];
  // Each brief's cards, one per decision in the brief's order (undefined where the same question was already listed).
  const cards = new Map<string, (NeedItem | undefined)[]>();
  for (const b of briefs) {
    if (inFlight(b) && b.decisionsForCeo) {
      asked.push(b.id);
      const items = b.decisionItems ?? [b.decisionsForCeo];
      cards.set(
        b.id,
        items.map((d, i) =>
          add({
            id: items.length > 1 ? `brief:${b.id}:${i + 1}` : `brief:${b.id}`,
            question: `Brief ${b.id}: ${d.text}`,
            askRole: 'cto',
            src: { file: b.src.file, line: d.line },
            summary: summarise(d.text, { briefs, rows, briefId: b.id, shaped: /\bDefault\s*:/i.test(d.text) }),
          }),
        ),
      );
    }
  }
  // 3. Lines in the CTO's state that say something waits on the CEO. A whole sentence, not the whole bullet: a
  // semicolon or a file name's dot does not end one, so a clause never shows cut off from what it belongs to.
  if (cto) {
    const pool = [...cto.inFlight, ...cto.openChecklist];
    let n = 0;
    for (const item of pool) {
      for (const sentence of sentencesOf(item.text)) {
        if (!CEO_WAIT.test(sentence)) {
          continue;
        }
        const src = { file: cto.file, line: item.line };
        // A folded line is never invisible: the card names it, once per line.
        const fold = (card: NeedItem) => {
          if (!(card.alsoIn ?? []).some((s) => s.file === src.file && s.line === src.line)) {
            card.alsoIn = [...(card.alsoIn ?? []), src];
          }
        };
        const askMatch = (b: BriefView) =>
          (b.decisionItems ?? (b.decisionsForCeo ? [b.decisionsForCeo] : [])).findIndex((d) => sameAsk(sentence, summarise(d.text, { briefs: [] }).what));
        // A sentence about a brief whose question is listed from the brief itself: when it asks that question (the words
        // match), it folds into that card. When it only points at it ("one question waits for the CEO"), it folds into
        // the brief's first card. Anything else ("the CEO decides which cloud vendor we pay") is listed: fail safe.
        const repeated = briefs.find((b) => asked.includes(b.id) && namesId(sentence, b.id));
        if (repeated) {
          const list = cards.get(repeated.id) ?? [];
          const m = askMatch(repeated);
          if (m >= 0 || pointsOnly(sentence, repeated.id)) {
            const card = m >= 0 ? list[m] : list.find((c) => c);
            if (card) {
              fold(card);
            }
            continue;
          }
        }
        if (n >= 6) {
          continue;
        }
        // The brief the line is about: one its sentence names, else one its bullet names.
        const brief = briefs.find((b) => namesId(sentence, b.id)) ?? briefs.find((b) => namesId(item.text, b.id));
        const decisions = brief ? brief.decisionItems ?? (brief.decisionsForCeo ? [brief.decisionsForCeo] : []) : [];
        const match = brief ? askMatch(brief) : -1;
        // The same ask as a decision already on a card: the card names this line too, and it is not listed again.
        const card = brief && match >= 0 ? cards.get(brief.id)?.[match] : undefined;
        if (card) {
          fold(card);
          continue;
        }
        const q = toYou(asQuestion(clip(sentence, 280)));
        const summary = summarise(q, { briefs, rows, briefId: brief?.id, inferred: true });
        if (brief && match >= 0) {
          // The brief's own decision gives the options the line does not.
          const d = decisions[match];
          const own = summarise(d.text, { briefs, briefId: brief.id, shaped: /\bDefault\s*:/i.test(d.text) });
          summary.options = own.options;
          summary.recommendation = own.recommendation;
          summary.soWhatMissing = !summary.soWhat;
        }
        if (add({ id: `cto:${item.line}:${n}`, question: q, detail: clip(item.text, 600), askRole: 'cto', inferred: true, src, summary })) {
          n++;
        }
      }
    }
  }
  return out;
}

/**
 * Cut text that is plain already (a state file's lines are made plain when read). A second plain() would read a
 * placeholder kept from code, such as "<root>/install.py", as a tag and drop it.
 */
function clip(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/** Words that say a question exists without saying what it is. */
const GENERIC = new Set(['question', 'decision', 'ask', 'brief']);

/**
 * A sentence only points at a brief's question ("one question waits for the CEO") when its first clause that waits on
 * the CEO and every clause after it, without the brief's id, the waiting phrases and stop words, have nothing left but
 * generic words. Clauses before the wait are status ("brief out to the TL") and are not read. Any word of content left
 * over may be an ask of its own, so the sentence is listed rather than hidden.
 */
function pointsOnly(sentence: string, id: string): boolean {
  const cs = clauses(sentence);
  const at = cs.findIndex((c) => CEO_WAIT.test(c));
  // A clause before the wait that asks or speaks of the CEO is not status: it may be the ask itself.
  if (cs.slice(0, Math.max(at, 0)).some((c) => /\?|\bwhether\b|\bthe CEO\b|\b(?:him|his|you)\b/i.test(c))) {
    return false;
  }
  const rest = cs
    .slice(Math.max(at, 0))
    .join(' ')
    .replace(new RegExp(escapeRe(id), 'gi'), ' ')
    .replace(new RegExp(CEO_WAIT.source, 'gi'), ' ');
  return [...keyWords(rest)].every((w) => GENERIC.has(w));
}

function namesId(text: string, id: string): boolean {
  return new RegExp('(^|[^\\w-])' + escapeRe(id) + '($|[^\\w-])', 'i').test(text);
}

const STOP = new Set(
  ('the and for with that this these those whether from into onto about after before then than when what which who whom ' +
    'how why where are was were has have had not but its his him her their them they you your our ceo cto open wait waits ' +
    'waiting decide decides needs need only also just yet still all any some one two can could will would should may might ' +
    'does did done being been there here such').split(' '),
);

/** A sentence's content words: three letters or more, not a stop word, a plain plural taken as its singular. */
function keyWords(s: string): Set<string> {
  const out = new Set<string>();
  for (const w of s.toLowerCase().match(/[a-z][a-z0-9'-]*/g) ?? []) {
    const k = w.replace(/'s$/, '').replace(/(?<=[a-z]{3})s$/, '');
    if (k.length >= 3 && !STOP.has(k) && !STOP.has(w)) {
      out.add(k);
    }
  }
  return out;
}

/**
 * Two sentences ask the same thing when most content words of the shorter are in the longer (at least two). Kept
 * strict on purpose: a loose match that hides a real ask is worse than a duplicate the CEO can see.
 */
export function sameAsk(a: string, b: string): boolean {
  const [x, y] = [keyWords(a), keyWords(b)];
  const [short, long] = x.size <= y.size ? [x, y] : [y, x];
  const shared = [...short].filter((w) => long.has(w)).length;
  return shared >= 2 && shared * 2 > short.size;
}

/**
 * The panel's own wording of an inferred line speaks to the CEO: inside the span CEO_WAIT matched, and only there,
 * "him" and "his" are the CEO by construction, so they read "you" and "your". The record's words (`detail`) are
 * never changed.
 */
export function toYou(q: string): string {
  const m = CEO_WAIT.exec(q);
  if (!m) {
    return q;
  }
  const span = m[0].replace(/\b(him|his)\b/gi, (w) => {
    const to = /^him$/i.test(w) ? 'you' : 'your';
    return w[0] === w[0].toUpperCase() ? to.charAt(0).toUpperCase() + to.slice(1) : to;
  });
  return q.slice(0, m.index) + span + q.slice(m.index + m[0].length);
}

/** A line of the CEO's page the CTO closed: "Done: ...", "Recorded: ...". */
const SETTLED = /^(?:Done|Recorded|Settled|Closed)\s*(?:\([^()]*\)\s*)?:\s*/i;
/** Words that leave the CEO a step: "His step: ...", "His own steps (before Wednesday): ...", "His next step is to ...". */
const OWN_STEPS = /^(?:His|Your|The CEO's)\s+(?:own\s+|next\s+)*steps?\s*(?:\([^()]*\)\s*)?(?::|(?:is|are)(?:\s+to)?\b)\s*/i;
/** Words that open something again. */
const STILL_OPEN = /^(?:(?:Next|(?:Still )?open|Waiting|Remaining|Left|(?:Still )?to ?do|Pending|Decide)\s*:|Now\b:?)\s*/i;
/** The part speaks of the CEO: on this list "he" and "his" are the CEO's. */
const OF_CEO = /\b(?:the CEO|his|him|he|you|your)\b/i;
/** Another role is the part's subject. */
const OTHER_ACTOR = /^(?:the\s+)?(?:TL|Team Lead|CTO|Architect|workers?|reviewers?)\b(?!'s)/i;
/** The closed words themselves name what he has to do ("the plan, but he must approve the price"). */
const CLOSED_BUT_HIS = /\b(?:he|you|the CEO) (?:must|needs? to|has to|have to)\b|\b(?:his|your) (?:own |next )*steps?\s*:|\b(?:ready|up|waiting) for (?:his|your)\b|\b(?:his|your) [\w-]+ (?:is |are )?(?:required|needed|remains?)\b/i;
/** An order opens the part ("approve the budget", "sign in to the portal"): on this list it is the CEO who is told. */
const ORDER = /^(?:please\s+)?(?:approve|sign|open|type|run|install|pick|choose|review|merge|publish|confirm|answer|decide|send|read|check|test|create|delete|give|start|restart|turn|set|reply)\s+(?:the|a|an|your|his|this|these|in|on|off|into|up|out|to|one|it|them|v?\d|\/)/i;

/** The part says there is no step: "no decision is needed", "he does not need to sign in", "his step is done". */
const NO_STEP = /^(?:(?:and|but|so)\s+)?(?:no [\w ]{1,30} (?:is |are )?(?:needed|required)|(?:he|you|the CEO) (?:does|do) not (?:need|have) to [^,;:?]*|(?:his|your|the CEO's) [\w ]{1,30} (?:is|are) (?:done|finished|in))[.\s]*$/i;

/** Closed words with an ask or an order in their tail: "the draft contract (approve it by Friday)", "A or B?". */
function closedButAsks(part: string): boolean {
  return CEO_WAIT.test(part) || CLOSED_BUT_HIS.test(part) || /\?[)"'\s]*$/.test(part) ||
    part.replace(SETTLED, '').split(/[,:(]\s*|\s[-\u2013\u2014]\s/).slice(1).some((x) => ORDER.test(x.replace(/^(?:now|then|and|next)\s+/i, '')) || /^please\b/i.test(x));
}

/** Whether a part of a closed line, past its closed words, reads as a step of the CEO's. */
function leavesAStep(part: string): boolean {
  if (OTHER_ACTOR.test(part) && !OF_CEO.test(part) && !/\?\s*$/.test(part)) {
    return false;
  }
  if (NO_STEP.test(part)) {
    return false;
  }
  return /\?\s*$/.test(part) || STILL_OPEN.test(part) || CEO_WAIT.test(part) || OF_CEO.test(part) || ORDER.test(part.replace(/^(?:then|and|next)\s+/i, '')) ||
    /\b(?:go|yes|answer|decision|approval) (?:follows|is needed|comes)\b|\b(?:needs?|await(?:s|ing)|pending|ready for)\b.*\b(?:approval|sign-?in|go)\b/i.test(part);
}

/** A deadline that closes a step: "before Wednesday", "by 24 December". */
const DEADLINE = /\s*\(?\b(?:before|by|on) (?:\w+day|today|tomorrow|\d{4}-\d\d-\d\d|\d{1,2} [A-Z][a-z]+)\)?[.\s]*$/;

/**
 * Two steps are one only when they use the same words: articles and "in" aside, in the same order or, where no word
 * gives a direction, in another ("the Linux lab sign-in", "the sign-in in the Linux lab before Wednesday"), and at most
 * one of them adds a deadline. A duplicate the CEO can see costs less than a step he cannot.
 */
export function sameStep(a: string, b: string): boolean {
  const bare = [a.replace(DEADLINE, ''), b.replace(DEADLINE, '')];
  const [x, y] = bare[0] !== a && bare[1] !== b ? [a, b] : bare;
  const tokens = (s: string) => s.toLowerCase().split(/[\s,;:()"]+/).map((w) => w.replace(/[.!?]+$/, '')).filter((w) => w && !/^(?:the|an?|in)$/.test(w));
  const [p, q] = [tokens(x), tokens(y)];
  return p.length > 0 && (p.join(' ') === q.join(' ') ||
    (!p.some((w) => /^(?:to|into|from|over|with|before|after|not|no|or|and|than|for|on|off|out|without)$/.test(w)) && p.sort().join(' ') === q.sort().join(' ')));
}

/**
 * The CEO's page's "Next for the CEO" (or "Next for you"): what will reach the CEO next. Not yet a question, so it gets
 * no answer box; it shows beside the decisions waiting so the page is not empty while work heads his way. A CTO keeps
 * the lines it finished there ("Done: ..."), so those are told apart: `open` holds the lines not closed, and each step a
 * closed line leaves him ("His own steps: ..."); `closed` holds the closed lines, whole. No reader knows every wording,
 * so the view calls them what they are, marked done by the CTO, and says that a step it did not know would be there.
 */
export async function readCeoNext(root: string, rows: BacklogRow[] = []): Promise<{ open: NextStep[]; closed: { text: string; src: Source }[] }> {
  const open: NextStep[] = [];
  const closed: { text: string; src: Source }[] = [];
  const why = (text: string): NextStep['why'] => {
    // One item named is what the step is for; several are a list, and no one of them says why.
    const items = namedItems(text);
    const w = items.length === 1 ? whyOfItem(items[0], rows) : undefined;
    return w ? { ...w, said: `backlog item ${items[0]}` } : undefined;
  };
  for (const { text, src } of await boardList(root, /^Next for (?:the CEO|you)\b/i, 1200)) {
    const parts = sentences(text);
    if (!SETTLED.test(text)) {
      const { step, about } = stepOf(text);
      open.push({ text, src, step, about, why: why(text) });
      continue;
    }
    const from = cut(yours((clauses(parts[0])[0] ?? '').replace(SETTLED, '')).replace(/[.;\s]+$/, ''), 120);
    closed.push({ text, src });
    const add = (said: string) => {
      const step = cap(yours(said.replace(SETTLED, '').replace(OWN_STEPS, '').replace(STILL_OPEN, '').replace(/[.;,\s]+$/, '')));
      if (!step || /^(?:none|nothing)(?: (?:now|yet|more|left|else))?$|^no steps?\b|^(?:done|finished)$/i.test(step)) {
        return;
      }
      // The same step left by two lines is one step, in the fuller wording: the first line keeps it and names the other.
      const same = open.find((o) => sameStep(o.step, step));
      if (same) {
        same.alsoIn = [...(same.alsoIn ?? []), src];
        same.step = step.length > same.step.length && DEADLINE.test(step) ? step : same.step;
      } else {
        open.push({ text, src, step, from, why: why(said) ?? why(text) });
      }
    };
    for (const sentence of parts) {
      // "His own steps: a; b; c" goes on over its semicolons, to the end of its sentence.
      let own = false;
      for (const part of clauses(sentence)) {
        own = own || OWN_STEPS.test(part);
        if (own) {
          // A step ends at its own full stop, also where a version number and not a capital opens the next words.
          const [one, ...rest] = part.split(/(?<=\w{2}\.|\)\.)(?<!\b(?:vs|cf|etc)\.)\s+/i);
          add(one);
          for (const x of rest) {
            if (leavesAStep(x)) {
              add(x);
            }
          }
          own = !rest.length;
        } else if (SETTLED.test(part)) {
          if (closedButAsks(part)) {
            add(part);
          }
        } else if (leavesAStep(part)) {
          add(part);
        }
      }
    }
  }
  return { open, closed };
}

/** On this list, "Next for the CEO", "his" is the CEO's, so the page says "your". The record's line is on hover. */
function yours(s: string): string {
  return s
    .replace(/^the CEO (open|sign|approve|decide|pick|answer|start|run|install|give|type)s\b/i, (_m, verb: string) => cap(verb))
    .replace(/\b(?:his|the CEO's)\b/gi, (w) => (/^[A-Z]/.test(w) ? 'Your' : 'your'));
}

/** "Install the GitHub CLI and sign in: the Releases": the step, and what the rest of the line says of it. */
function stepOf(text: string): { step: string; about?: string } {
  const first = sentences(text)[0] ?? text;
  const lead = /^(?:Now|Next)\s*:\s*/i.exec(first)?.[0] ?? '';
  const body = text.slice(lead.length);
  const line = first.slice(lead.length);
  const at = line.search(/:\s/);
  const colon = at >= 12 && at <= 140 && !/\([^)]*$/.test(line.slice(0, at)) ? at : -1;
  const end = colon >= 0 ? colon : line.length;
  const about = body.slice(end + (colon >= 0 ? 1 : 0)).trim();
  return { step: cap(yours(body.slice(0, end).replace(/[.\s]+$/, ''))), about: about ? cap(about) : undefined };
}

/** The CEO's page's own lists by heading, each item as written with its line; "none" and template lines left out. */
export async function boardList(root: string, heading: RegExp, max = 600): Promise<{ text: string; src: { file: string; line: number } }[]> {
  const file = path.join(root, 'board', 'BOARD.md');
  const text = await readText(file);
  const s = text === null ? undefined : findSection(text, heading);
  return (s ? bullets(s.body) : [])
    .filter((b) => !/^<.*>$/.test(b.text.trim()) && !/^none\b/i.test(b.text.trim()))
    .map((b) => ({ text: plain(b.text, max), src: { file: rel(root, file), line: b.line } }));
}

/** Sentences: a stop, then a space, then a capital, a quote, a bracket or emphasis. "CLAUDE.md L6;" stays whole. */
export function sentencesOf(text: string): string[] {
  return text.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(\[*`])/).filter((x) => x.trim());
}

function asQuestion(s: string): string {
  const t = s.replace(/[;,:\s]+$/, '');
  // Only a plain word takes a capital: an id, a path or a name in code ("ll-20261215-2", "src/x.py") stays as written.
  return /^[a-z][a-z']*(?=[\s,;:.!?]|$)/.test(t) ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

export async function readCeoPage(root: string, ctoStateText: string | null): Promise<{ url?: string; file?: string; src: { file: string; line?: number } } | undefined> {
  const boardFile = path.join(root, 'board', 'BOARD.md');
  if ((await readText(boardFile, 1024)) !== null) {
    return { file: rel(root, boardFile), src: { file: rel(root, boardFile) } };
  }
  if (ctoStateText) {
    for (const l of lines(ctoStateText)) {
      const m = /CEO(?:'s)? pages?\b[^h]*?(https:\/\/claude\.ai\/[A-Za-z0-9/_-]+)/i.exec(l.text);
      if (m) {
        return { url: m[1], src: { file: 'board/state/cto.md', line: l.line } };
      }
    }
  }
  return undefined;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * The CTO records a brief's acceptance in a few shapes across the board's history: its own "Product acceptance" or
 * "Accepted" or "Acceptance" section, or a ruling marked "(ruling, acceptance)" (a consult's). The backlog's Accepted
 * list is read beside the briefs (readBriefs). A bold "**Accepted**" elsewhere in the text is not the brief's
 * acceptance: a lane's bullet says "**Accepted, the TL's five points:**" of a scope. "Held open at acceptance" and
 * "Lane T accepted" do not count.
 */
export function isAccepted(text: string): boolean {
  if (sections(text).some((s) => /^(product acceptance|accepted|acceptance)\b/i.test(s.heading))) {
    return true;
  }
  return /\(ruling, acceptance\)/i.test(text);
}

async function consultAnswer(root: string, id: string): Promise<string | undefined> {
  const dir = path.join(root, 'docs', 'consults');
  const names = await listDir(dir);
  // The answer is <id>.md, or <id>-<n>.md for a numbered consult; <id>-tl-1.md and the like answer a lane's question.
  const re = new RegExp('^' + escapeRe(id) + '(-\\d+)?\\.md$');
  const hit = names.filter((n) => re.test(n)).sort()[0];
  return hit ? rel(root, path.join(dir, hit)) : undefined;
}

/**
 * A brief is in flight until it is accepted, or, for a consult, until its answer is on file. Where the backlog keeps
 * its own in-flight list, a brief must also be on it: a brief left unaccepted but parked is not in flight.
 */
export function inFlight(b: BriefView): boolean {
  if (b.accepted) {
    return false;
  }
  if (b.listed === true) {
    return true;
  }
  return !b.answered && (b.consult || b.listed !== false);
}

/** Oldest first, by date, then by the number at the end of the id (so -10 follows -9). */
export function briefOrder(a: BriefView, b: BriefView): number {
  const da = a.date ?? '';
  const db = b.date ?? '';
  if (da !== db) {
    return da < db ? -1 : 1;
  }
  const na = Number(/-(\d+)$/.exec(a.id)?.[1] ?? 0);
  const nb = Number(/-(\d+)$/.exec(b.id)?.[1] ?? 0);
  return na - nb || a.id.localeCompare(b.id);
}

/**
 * The project's glossary: board/GLOSSARY.md where the project keeps one ("**Term**: meaning" items, or a table of
 * term and meaning), then the Definitions of the briefs in flight. ATRIO 2.6 has no glossary file of its own; the
 * file is the one a request to the CTO proposes, and the panel reads it the day it exists.
 */
export async function readGlossary(root: string, briefs: BriefView[]): Promise<GlossaryTerm[]> {
  const out: GlossaryTerm[] = [];
  const seen = new Set<string>();
  const add = (term: string, meaning: string, src: { file: string; line?: number }) => {
    const k = term.toLowerCase();
    if (term && meaning && !seen.has(k) && out.length < 200) {
      seen.add(k);
      out.push({ term, meaning: meaning.charAt(0).toUpperCase() + meaning.slice(1), src });
    }
  };
  for (const name of ['board/GLOSSARY.md', 'docs/glossary.md', 'GLOSSARY.md']) {
    const file = path.join(root, ...name.split('/'));
    const text = await readText(file, 256 * 1024);
    if (text === null) {
      continue;
    }
    const r = rel(root, file);
    for (const tb of tables(text)) {
      for (const row of tb.rows) {
        if (row.cells.length >= 2 && !/^term$/i.test(row.cells[0].trim())) {
          add(plain(row.cells[0], 60), plain(row.cells[1], 400), { file: r, line: row.line });
        }
      }
    }
    for (const l of lines(text)) {
      const m = /^\s*[-*]\s+\*\*([^*]{1,60})\*\*\s*[:.\-–—]?\s*(.{3,})$/.exec(l.text) ?? /^\s*[-*]\s+([^:]{1,60}):\s+(.{3,})$/.exec(l.text);
      if (m && !/^<.*>$/.test(m[2].trim())) {
        add(plain(m[1], 60), plain(m[2], 400), { file: r, line: l.line });
      }
    }
    break;
  }
  for (const b of briefs.filter(inFlight)) {
    for (const d of b.definitions ?? []) {
      add(d.term, d.meaning, { file: b.src.file, line: d.line });
    }
  }
  return out;
}


const BRIEF_ID = '[a-z][a-z0-9]*-\\d{8}-\\d+';

/**
 * The brief a backlog row says does it: a Brief column, "(brief <id>)" or "(brief <id>, accepted)", or the id alone in
 * brackets at the end of the item. Any other id in the row is a reference, such as the brief a finding came from.
 */
export function ownBrief(item: string, briefCell: string): RegExpExecArray | null {
  const col = new RegExp('^`?(' + BRIEF_ID + ')`?$').exec(plain(briefCell, 80));
  if (col) {
    return col;
  }
  return (
    new RegExp('\\(brief\\s+`?(' + BRIEF_ID + ')`?(?:\\s*,\\s*(?:accepted|in flight|in review|merged|held|blocked|done|reported))?\\s*\\)', 'i').exec(item) ??
    new RegExp('\\(`?(' + BRIEF_ID + ')`?\\)\\s*\\**\\s*$').exec(item.trim())
  );
}

/**
 * The backlog items a brief says it does. Only the brief's own claim counts: a frontmatter list (`backlog: [1, 1b]`,
 * `item: 33`, `items: 3, 4`) or "backlog item(s) N" in its title. An id named in a backlog row is often only where a
 * finding came from, so the row's mention alone does not tie it to the brief.
 */
export function briefItems(heading: string, fields: Record<string, string>): string[] {
  const out: string[] = [];
  const add = (v: string) => {
    for (const m of v.matchAll(/(?:^|[\s\[,(#])#?([A-Za-z]{0,6}-?\d{1,5}[a-z]?)(?=$|[\s\],).;:])/g)) {
      if (!out.includes(m[1])) {
        out.push(m[1]);
      }
    }
  };
  for (const k of ['backlog', 'item', 'items', 'backlog_item', 'backlog_items']) {
    if (fields[k]) {
      add(' ' + fields[k].replace(/[\[\]]/g, ' '));
    }
  }
  const t = /\bbacklog items?\s+((?:#?[A-Za-z]{0,6}-?\d{1,5}[a-z]?(?:\s*(?:,|and|&)\s*)?)+)/i.exec(heading);
  if (t) {
    add(' ' + t[1].replace(/\band\b|&/g, ','));
  }
  // "(backlog item 74, P0)": the level beside the number is not an item.
  return out.filter((x) => !/^p\d$/i.test(x)).slice(0, 20);
}
