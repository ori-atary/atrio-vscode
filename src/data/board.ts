// The board's records: briefs and their lane files, the backlog, the role state files, the CEO's page. Each reader
// returns what it found with the file and line it found it on, and never guesses past the record: a brief without a
// lane file has no lanes, a backlog without a table has no items.

import { createHash } from 'crypto';
import * as path from 'path';
import { Ask, namesAsk } from './asks';
import { listDir, readText, rel } from './fsutil';
import { bullets, findSection, firstSentence, frontmatter, lines, outsideBullets, plain, sections, tables, title } from './markdown';
import { BacklogItem, BacklogRow, BriefView, GlossaryTerm, NeedItem, NextStep, Source, StateFileSummary } from './types';
import { cap, namedItems, sentences, summarise, whyOfItem } from './summary';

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
    // A lane is named in bold ("**Lane C**", or with a note after it, "**Lane C (B)**", "- **S, ...**" under the plan) or by a heading ("## Lane P: plan").
    for (const l of plan ? plan.body : lines(lanesText)) {
      for (const m of l.text.matchAll(/\*\*Lane ([A-Za-z0-9][\w.-]*)(?:\s*\([^)*]*\))?\*\*/g)) {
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
    const latest = latestLine(items);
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
      // "Lanes A, B and C:" is a line for each of them.
      const several = SEVERAL.exec(u);
      if (several) {
        const lanes = several[1].split(AND).filter((n) => !NOT_A_NAME.test(n)).map((n) => (declared.length && canonLane(n, declared)) || n);
        return { length: several[0].length, lanes };
      }
      const one = oneLabel(u);
      return one ? { length: one[0].length, lanes: [one.lane] } : undefined;
    };
    const oneLabel = (u: string) => {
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
    const labelsOf = (t: string) => labelMatch(t)?.lanes ?? [];
    if (!declared.length) {
      for (const b of items) {
        for (const lab of labelsOf(b.text)) {
          note(lab, b.line);
        }
        // Lanes named in the state lines' own prose: "lane T merged", "lanes S and K", "the guard lane", "item 83's lane".
        // A lane of another brief ("Lane P of brief 2", "Lane P (brief 2)") is not one of this brief's lanes.
        // "the gauge lane's brief" is a reference to work, not news of a lane: it makes none up.
        for (const m of laneMentions(stripDate(b.text).replace(/\b[Tt]he [a-z][a-z-]+ lane['\u2019]s\b/g, ' ').replace(/\b[Ll]anes?\s+[\w.-]+\s*(?:of\s+(?:the\s+)?brief\b|\(\s*brief\b)/g, ' '))) {
          note(m, b.line);
        }
      }
    }
    // Labelled lanes the list does not declare, after the declared ones, in the order they first appear.
    const undeclared = new Set<string>();
    if (declared.length) {
      for (const b of items) {
        for (const lab of labelsOf(b.text)) {
          if (!names.has(lab)) {
            note(lab, b.line);
            undeclared.add(lab);
          }
        }
      }
    }
    const known = declared.length ? declared : undefined;
    for (const [name, line] of names) {
      // The lane's lines are those labelled with it, and the unlabelled ones that name it in their prose.
      const segment = (b: { text: string }) => {
        const lab = labelMatch(b.text);
        return lab?.lanes.includes(name) ? stripDate(b.text).slice(lab.length) : laneSentence(b.text, name, known) ?? stripDate(b.text);
      };
      const others = [...names.keys()].filter((n) => n !== name);
      const { line: mine, finish, mergeLine } = standing(
        items.filter((b) => {
          const labs = labelsOf(b.text);
          return labs.includes(name) || (!labs.length && laneSentence(b.text, name, known) !== undefined);
        }),
        (b) => segment(b),
        name,
        others,
      );
      const head = headed.get(name);
      const useHead = head && (!mine || head.line > mine.line);
      // The whole of the lane's part of its latest line, for its state word; its first sentence, for the view.
      const full = mine ? segment(mine) : undefined;
      const said = full !== undefined ? firstSentence(full, 120) : undefined;
      // The lane's own line may say which backlog item it does ("**Lane 83**: backlog item 83", or after a short run of
      // text such as its branch, "**Lane 83**: `issue/ll-5-83`, backlog item 83").
      const own = lineText.get(line) ?? '';
      const item = new RegExp('\\*\\*Lane ' + escapeRe(name) + '\\*\\*\\s*[:(]?[^.;\\n]{0,60}?\\bbacklog item\\s+#?([A-Za-z]{0,6}-?\\d{1,5}[a-z]?)\\b', 'i').exec(own)?.[1];
      // The date (and time) the lane's latest state line opens with, as written ("2026-12-18 21:56 UTC").
      const at = !useHead && mine ? lineDate(mine.text) : undefined;
      // A heading states a finish by the same opening words; a "Merged" or "Report" heading alone finishes no lane.
      const finished = useHead ? (statesUnfinished(head.state, name, others, false) ? undefined : finishOf(head.state, name, others)) : finish;
      brief.lanes.push({
        name,
        ...(item ? { item } : {}),
        ...(at ? { at } : {}),
        ...(undeclared.has(name) ? { undeclared: true } : {}),
        ...(useHead ? { fromHeading: true } : {}),
        ...(!useHead && full !== undefined ? { full: plain(full, 2000) } : {}),
        ...(finished && finished !== 'part merged' ? { finish: finished } : {}),
        ...(!useHead && mergeLine ? { merged: { ...(lineDate(mergeLine.text) ? { at: lineDate(mergeLine.text) } : {}), line: mergeLine.line } } : {}),
        state: useHead ? head.state : said ?? 'no state line yet',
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

type Finish = 'merged' | 'part merged' | 'done' | 'folded';

/** The words that state a finish where they open a lane's words, as the lane files write them. */
const OPENING: [Finish, RegExp][] = [
  // "MERGED at <sha>", "merged <sha>", "merged through the merge tool", "merged 2026-12-12 through ..." or "merged"
  // alone; "merged main into the branch" is work, not the lane's merge.
  ['merged', /^merged(?=$|\s*[.;,(\u2014]|:?\s+(?:at\s+)?[0-9a-f]{7,40}\b|\s+(?:through|by)\s+(?:the merge tool\b|tools\/merge\.py)|\s+\d{4}-\d{2}-\d{2}\b)/i],
  ['done', /^done(?=$|\s*[.;,(:\u2014])/i],
  ['folded', /^fold(?:s|ed)\s+into\s+lane\s+[A-Za-z0-9]/i],
];

/** A sentence without its references: what stands in brackets, and an "after ..." clause. */
function ownWords(s: string): string {
  let t = s;
  for (let i = 0; i < 2; i++) {
    t = t.replace(/\([^()]*\)/g, ' ');
  }
  return t.replace(/\bafter\b[^,;.:]*/gi, ' ');
}

/** Whether a sentence names a lane that is not this one. */
function namesAnother(s: string, name: string, others: string[]): boolean {
  const own = name.toLowerCase();
  return (
    [...s.matchAll(/\b[Ll]anes?\s+([A-Z0-9][\w-]*)/g)].some((m) => m[1].toLowerCase() !== own) ||
    laneMentions(s).some((m) => m.toLowerCase() !== own) ||
    others.some((o) => o.length > 2 && /[A-Za-z]/.test(o) && new RegExp('(?<![\\w-])' + escapeRe(o) + '(?![\\w-])').test(s))
  );
}

/**
 * The finish a lane's words state, or none: their own opening words are the finish, or a later sentence says
 * opens with "MERGED at <sha>" and names no other lane. A part merged is named as such, and finishes no lane. Nothing
 * else is read as a finish, and no words after another word are read as if they opened the line.
 */
export function finishOf(said: string, name = '', others: string[] = []): Finish | undefined {
  const parts = sentencesOf(plain(said, 4000));
  if (!parts.length) {
    return undefined;
  }
  const subject = name ? new RegExp('^(?:lane\\s+' + escapeRe(name) + '|the\\s+' + escapeRe(name) + '\\s+lane)(?![\\w-])\\s*', 'i') : undefined;
  const first = subject ? parts[0].replace(subject, '') : parts[0];
  const opening = OPENING.find(([, re]) => re.test(first));
  if (opening) {
    return opening[0];
  }
  for (const p of parts) {
    const words = ownWords(p);
    const m = /\bMERGED at\b/.exec(words);
    if (!m || namesAnother(words, name, others)) {
      continue;
    }
    const before = words.slice(0, m.index);
    if (/\bpart\b/i.test(before)) {
      return 'part merged';
    }
    // It must open its sentence: "phase 1 MERGED at <sha>" or "PR 9 MERGED at <sha>" is a piece of the lane's work.
    if (!before.trim() && /^MERGED at [0-9a-f]{7,40}\b/.test(words.slice(m.index))) {
      return 'merged';
    }
  }
  return undefined;
}

/** Words that say a lane is not finished, in the line that states its finish: what is under way, not a cost account. */
const UNDER_WAY = [
  /\bre-?open(?:s|ed|ing)?\b/i,
  /\bFAIL(?:S|ED|ed)?\b/,
  /\b(?:review|checks?|round|fold)\b[^.;]*\b(?:is running|are running|runs|running|launched|started)\b/i,
  /\bworker (?:runs|resumed)\b/i,
  /\b(?:round(?: \d+)?|fold) (?:is )?opened\b/i,
  /\bfix round\b[^.;]*\b(?:opened|built)\b/i,
  /\bbeing (?:built|fixed|reviewed|redone)\b/i,
  /\bbuilt (?:again\b|at [0-9a-f]{7})/i,
  /\breverted\b|\bunmerged\b|\bnot (?:yet )?merged\b/i,
  /\bworker (?:goes on|is still|still)\b|\bwork goes on\b/i,
  /\b(?:phase|part|step|half) (?:\d+|two|three|B)\b[^.;]*\b(?:next|opened|opens|waits)\b/i,
  /^\W*(?:done|merged)\b[^.;]*,? (?:except|but)\b/i,
  /\bfix (?:is )?due\b/i,
];
/** And, in a line of its own that states no finish: any build, round, failure, opening or worker. */
const AT_WORK_LATER = [/\b(?:built|building|drafted|opened|launched|running|resumed|merging|rebased|worker|waits for|not finished|new branch)\b/i, /\bREFUSED\b|\b[Mm]erge\b[^.;]*\brefused\b/, /\bfix round\b|\bfold round\b/i, /(?<!\b(?:0|no) )\bfail(?:s|ed)?\b/i];

/** Checks on the merged code, under way or started, are no news against the merge. */
const CHECKS_ON_MERGED = /\bchecks?\b[^.;]*\bon (?:the )?(?:merged|main)\b/gi;

/** Whether a lane's words say it is at work or open; `later` for a line that states no finish of its own. */
export function statesUnfinished(said: string, name: string, others: string[], later: boolean): boolean {
  const patterns = later ? [...UNDER_WAY, ...AT_WORK_LATER] : UNDER_WAY;
  return sentencesOf(plain(said, 4000)).some((s) => {
    const words = ownWords(s).replace(CHECKS_ON_MERGED, ' ');
    // In the line that states the finish, news of another lane is not this lane's.
    if (!later && namesAnother(words, name, others) && !new RegExp('\\b[Ll]ane\\s+' + escapeRe(name) + '(?![\\w-])').test(words)) {
      return false;
    }
    return patterns.some((re) => re.test(words));
  });
}

/**
 * Whether line `u` is certainly older than line `f`: by the two times where both lines give one, by the two days where
 * either gives a date alone, and by place where either gives no date. The same minute, or the same day with a date
 * alone, cannot be told.
 */
function certainlyBefore(u: { text: string; line: number }, f: { text: string; line: number }): boolean {
  const [a, b] = [lineDate(u.text), lineDate(f.text)];
  if (!a || !b) {
    return u.line < f.line;
  }
  if (/\d:\d\d/.test(a) && /\d:\d\d/.test(b)) {
    return (recordTime(a) as number) < (recordTime(b) as number);
  }
  return a.slice(0, 10) < b.slice(0, 10);
}

/**
 * Where a lane stands by all its lines. It is finished only where its latest line, or an earlier merge line, states
 * the finish and every line that says otherwise is certainly older. Then `finish` is that word, and `mergeLine` the
 * earlier line it stands on. Otherwise `line` is the latest line, or, where that one states a finish which another
 * line overturns, the latest line that overturns it.
 */
function standing<T extends { text: string; line: number }>(
  ls: T[],
  segment: (l: T) => string,
  name: string,
  others: string[],
): { line?: T; finish?: Finish; mergeLine?: T } {
  const latest = latestLine(ls);
  if (!latest) {
    return {};
  }
  const read = ls.map((l) => {
    const said = segment(l);
    const finish = finishOf(said, name, others);
    const done = finish && finish !== 'part merged';
    return { l, finish, open: statesUnfinished(said, name, others, !done) };
  });
  const overturning = (f: T) => read.filter((u) => u.open && u.l !== f && !certainlyBefore(u.l, f)).map((u) => u.l);
  const candidates = read.filter((x) => !x.open && x.finish && x.finish !== 'part merged' && (x.finish === 'merged' || x.l === latest));
  const holds = candidates.filter((x) => !overturning(x.l).length);
  const hit = holds.find((x) => x.l === latest) ?? holds.find((x) => x.l === latestLine(holds.map((h) => h.l)));
  if (hit) {
    return { line: latest, finish: hit.finish, ...(hit.l !== latest ? { mergeLine: hit.l } : {}) };
  }
  const last = read.find((x) => x.l === latest) as (typeof read)[number];
  const over = last.finish && !last.open ? latestLine(overturning(latest)) : undefined;
  return { line: over ?? latest };
}

/**
 * The latest of a lane's state lines, in one total order: by the time each line opens with, read in the zone it states
 * (recordTime); a line that gives a date and no time stands where its place puts it among that day's lines, at the
 * time of the last timed line of the same date above it (or the start of that day, in UTC, when none is); the later
 * place breaks a tie. An undated line counts as latest only when it comes after the last dated line in the file.
 */
export function latestLine<T extends { text: string; line: number }>(ls: T[]): T | undefined {
  if (!ls.length) {
    return undefined;
  }
  const byPlace = [...ls].sort((x, y) => x.line - y.line);
  const dated = byPlace.map((l) => ({ l, d: lineDate(l.text) })).filter((x): x is { l: T; d: string } => x.d !== undefined);
  if (!dated.length) {
    return byPlace[byPlace.length - 1];
  }
  const lastDated = dated[dated.length - 1].l.line;
  const after = byPlace.filter((l) => l.line > lastDated && lineDate(l.text) === undefined);
  if (after.length) {
    return after[after.length - 1];
  }
  const keyed: { l: T; t: number }[] = [];
  const lastTimed = new Map<string, number>();
  for (const { l, d } of dated) {
    const day = d.slice(0, 10);
    const timed = /\d{1,2}:\d{2}/.test(d) ? recordTime(d) : undefined;
    if (timed !== undefined) {
      lastTimed.set(day, timed);
      keyed.push({ l, t: timed });
    } else {
      keyed.push({ l, t: lastTimed.get(day) ?? Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) });
    }
  }
  keyed.sort((x, y) => x.t - y.t || x.l.line - y.l.line);
  return keyed[keyed.length - 1].l;
}

/**
 * A date as a record writes it ("2026-12-18", "2026-12-18 21:56 UTC", "2026-12-19 01:27 local"), in epoch ms: a time
 * in the zone it names, local where it names none or says local.
 */
export function recordTime(at: string, endOfDay = false): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*(UTC|GMT|Z|local)?/.exec(at.trim());
  if (!m) {
    return undefined;
  }
  const [y, mo, d] = [Number(m[1]), Number(m[2]) - 1, Number(m[3])];
  // An impossible date or time ("2026-12-91", month 13, "25:99") is no date: it is never rolled forward.
  const day = new Date(Date.UTC(y, mo, d));
  if (day.getUTCMonth() !== mo || day.getUTCDate() !== d || Number(m[4] ?? 0) > 23 || Number(m[5] ?? 0) > 59 || Number(m[6] ?? 0) > 59) {
    return undefined;
  }
  if (m[4] === undefined) {
    return endOfDay ? new Date(y, mo, d, 23, 59, 59).getTime() : new Date(y, mo, d).getTime();
  }
  const [h, mi, sec] = [Number(m[4]), Number(m[5]), Number(m[6] ?? 0)];
  return m[7] && m[7] !== 'local' ? Date.UTC(y, mo, d, h, mi, sec) : new Date(y, mo, d, h, mi, sec).getTime();
}

/** The date a state line opens with, and its time and zone where it gives them, as written. */
export function lineDate(t: string): string | undefined {
  const d = /^\s*(\d{4}-\d{2}-\d{2}(?:(?:,\s*|[ T])\d{1,2}:\d{2}(?::\d{2})?)?(?:\s*(?:UTC|GMT|Z|local)\b)?)/.exec(t);
  const at = d?.[1].replace(/^(\S+),\s*/, '$1 ').trim();
  return at && recordTime(at) !== undefined ? at : undefined;
}

/** "Lane <name>:" at a state line's start: letters, digits and hyphens, up to 25 characters, in any case. */
const STRICT_LABEL = /^\*{0,2}Lane\s+([A-Za-z0-9][A-Za-z0-9-]{0,24})\*{0,2}\s*:\s*(?:\*\*\s*)?/;
/** "Lanes A and B:", "Lanes A, B and C:" at a state line's start. */
const SEVERAL = /^\*{0,2}Lanes\s+([A-Za-z0-9][A-Za-z0-9-]{0,24}(?:(?:\s*,\s*|,?\s+and\s+|\s*&\s*)[A-Za-z0-9][A-Za-z0-9-]{0,24})+)\*{0,2}\s*:\s*(?:\*\*\s*)?/;
const AND = /\s*,\s*|,?\s+and\s+|\s*&\s*/;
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
  return out.map((o) => ({ text: plain(o.text, 4000), line: o.line })).filter((o) => o.text && !/^none\b/i.test(o.text));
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
    const p = plain(body, 4000);
    // "None open." says so as prose or as the only item of a list; a list that also asks something is kept.
    if (!p || (/^(?:(?:[-*]|\d+[.)])\s+)?none\b/i.test(p) && !decisionItems(text).length) || /^<.*>$/.test(body.trim())) {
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
  // A bullet that only says "None." is how a role writes an empty list.
  const some = (x: { text: string }) => !/^(none|nothing)( yet| now| open)?\.?$/i.test(x.text.trim());
  // These two lists run through their sub-headings, up to the next heading of the same or a higher level. Words that
  // belong to no list item are flagged: with no items so nobody is told the section is empty, with items so nobody
  // takes the list for all of it.
  const all = sections(text);
  const listOf = (heading: RegExp, max: number): { items: { text: string; line: number }[]; unread: boolean; outside: boolean } => {
    const at = all.findIndex((s) => heading.test(s.heading));
    if (at < 0) {
      return { items: [], unread: false, outside: false };
    }
    let end = at + 1;
    while (end < all.length && all[end].level > all[at].level) {
      end++;
    }
    // Each part on its own, so a line under a sub-heading never runs on into the item above it.
    const parts = all.slice(at, end);
    const found = parts.flatMap((s) => bullets(s.body));
    const items = found.map((b) => ({ text: plain(b.text, max), line: b.line })).filter(some);
    const words = parts.some((s) => outsideBullets(s.body).some((l) => some({ text: plain(l.text, 300) })));
    return { items, unread: !items.length && words, outside: !!items.length && words };
  };
  const inFlight = listOf(/^Work in flight\b/i, 2000);
  out.inFlight = inFlight.items;
  if (inFlight.unread) {
    out.inFlightUnread = true;
  }
  if (inFlight.outside) {
    out.inFlightOutside = true;
  }
  const received = listOf(/^Messages received\b/i, 300);
  out.received = received.items;
  if (received.unread) {
    out.receivedUnread = true;
  }
  if (received.outside) {
    out.receivedOutside = true;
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

/** How a bullet that says the list is empty opens ("None open."), as one that opens with "none" and goes on does not. */
const NONE_OPEN = /^(?:none|nothing)(?: open| now| yet| waiting| right now)?\s*(?:$|[.;(])/i;

/** Whether the board keeps a "Decisions waiting" list, empty or not: without one, no question is said to wait or not. */
export async function keepsDecisionsList(root: string): Promise<boolean> {
  const board = await readText(path.join(root, 'board', 'BOARD.md'));
  return board !== null && findSection(board, /^Decisions waiting\b/i) !== undefined;
}

// The question marks of every script.
const MARKS = '?\\u037e\\u055e\\u061f\\u1367\\u1945\\u203d\\u2047-\\u2049\\u2cfa\\u2cfb\\u2e2e\\ua60f\\ua6f7\\ufe16\\ufe56\\uff1f\\u{11143}';
const QUESTION = new RegExp(`[\\u00bf${MARKS}]`, 'u');
// Not the inverted mark, which opens the question its partner closes.
const EACH_QUESTION = new RegExp(`[${MARKS}]`, 'gu');
/** A sentence ends at its stop, with the quotes and brackets that close on it; the full-width stops need no space. */
const SENTENCE_END = new RegExp(`(?<=[.!\\u2026${MARKS}]["'\\u201d\\u2019)\\]]*)\\s+|(?<=[\\u3002\\uff01\\uff1f])`, 'u');
const AFTER_QUESTION = /^(?:Asked\b|Default:|Recommended:|Options:|So what:)/;

/**
 * The question of a brief's item whose answer stands behind it, in the one strict form: at most one question mark;
 * after the first sentence only sentences that begin with "Asked", "Default:", "Recommended:", "Options:" or
 * "So what:"; then "Answered (YYYY-MM-DD...): " and one sentence, which asks nothing and ends the item. Undefined for
 * any other writing, a list numbered "(1) ... (2)" and a text that was cut among them: it stays a question.
 */
function answeredQuestion(item: string): string | undefined {
  const m = /^(.*?\S)\s+Answered \(\d{4}-\d{2}-\d{2}[^()]*\):\s+(.*)$/.exec(item);
  if (!m || item.endsWith('\u2026')) {
    return undefined;
  }
  const [, before, answer] = m;
  const [asked, ...rest] = before.split(SENTENCE_END).filter(Boolean);
  const one = answer.split(SENTENCE_END).filter(Boolean).length === 1 && /[\p{L}\p{N}]/u.test(answer) && !QUESTION.test(answer);
  return one && !before.includes('(2)') && (before.match(EACH_QUESTION)?.length ?? 0) <= 1 && rest.every((s) => AFTER_QUESTION.test(s)) ? asked : undefined;
}

/**
 * The decisions for the CEO, from the records that hold them, most authoritative first. Only those on the board's own
 * list are `listed`, and only they are said to wait: a brief or a state file may name one early, or after its answer.
 */
export async function readNeeds(root: string, briefs: BriefView[], cto: StateFileSummary | undefined, rows: BacklogRow[] = [], asks: Ask[] = []): Promise<NeedItem[]> {
  const out: NeedItem[] = [];
  const seen = new Set<string>();
  // A line that names an ask on record is no need of its own: the ask lists it in `alsoIn`.
  const known = new Map(asks.filter((a) => a.n).map((a) => [a.id, a]));
  const named = (ids: string[]) => ids.flatMap((id) => known.get(id) ?? []);
  // A brief's or a state line may name an ask and ask something else ("after CEO-2, which vendor?"): it folds into one
  // only where it opens with that ID, says "Answered", or its question is the ask's word for word. Anything cleverer
  // could hide a question.
  const words = (s: string, id: string) =>
    stripDate(s)
      .split(id)
      .join(' ')
      .toLowerCase()
      .replace(/[*_`"'\u2018\u2019\u201c\u201d()\[\]]/g, '')
      .replace(/\s+/g, ' ')
      .replace(/^[\s:;,.?!\u2013\u2014-]+|[\s:;,.?!\u2013\u2014-]+$/g, '');
  const itsAsks = (text: string): Ask[] => {
    const opens = stripDate(text).replace(/^[\s*_:]+/, '');
    const answered = /^answered\b/i.test(opens);
    return named(namesAsk(text)).filter(
      (a) => answered || (opens.startsWith(a.id) && !/^[\w-]/.test(opens.slice(a.id.length))) || words(text, a.id) === words(a.question, a.id),
    );
  };
  const decisionsOf = (b: BriefView) => b.decisionItems ?? (b.decisionsForCeo ? [b.decisionsForCeo] : []);
  // Each brief's decision that is answered in its own item, with its question.
  const answered = new Map(briefs.flatMap((b) => decisionsOf(b).flatMap((d) => { const q = answeredQuestion(d.text); return q === undefined ? [] : [[d, { q, brief: b }] as const]; })));
  // One takes a line with it only where the words are the same.
  const settled = [...answered.values()].filter((x) => inFlight(x.brief));
  const folded = new Map<NeedItem, Ask[]>();
  const also = (into: { alsoIn?: Source[] }, src: Source) => {
    if (!(into.alsoIn ?? []).some((s) => s.file === src.file && s.line === src.line)) {
      into.alsoIn = [...(into.alsoIn ?? []), src];
    }
  };
  const add = (n: NeedItem, ids: string[] = []): NeedItem | undefined => {
    const into = named(ids);
    if (into.length) {
      // A board bullet that is itself the ask is not one more place that names it.
      into.filter((a) => a.src.file !== n.src.file || a.src.line !== n.src.line).forEach((a) => also(a, n.src));
      folded.set(n, into);
      return n;
    }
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
    // The ID the last bullet at the margin began with: an indented bullet under an ask's is part of it.
    let under: string | undefined;
    for (const b of s ? bullets(s.body) : []) {
      if (!/^\s/.test(s?.body.find((l) => l.line === b.line)?.text ?? '')) {
        const n = /^\**CEO-(\d{1,9})(?![\w-])/.exec(b.text.trim())?.[1];
        under = n ? `CEO-${Number(n)}` : undefined;
      }
      const q = plain(b.text, 4000);
      // "None open" or "Nothing" says the list is empty only where the rest of the line asks nothing.
      const asks = () => /\?|\bwhether\b|\bor\b/i.test(q) || summarise(q, { briefs }).options.length > 0;
      if (/^<.*>$/.test(b.text.trim()) || (NONE_OPEN.test(q) && !asks())) {
        continue;
      }
      add({ id: needId('board', q), listed: true, question: q, askRole: 'cto', src: { file: rel(root, boardFile), line: b.line }, summary: summarise(q, { briefs, rows }) }, under ? [under] : []);
    }
  }
  // 2. Each brief not yet accepted that names decisions for the CEO.
  const asked: string[] = [];
  // Each brief's cards, one per decision in the brief's order (undefined where the same question was already listed).
  const cards = new Map<string, (NeedItem | undefined)[]>();
  for (const b of briefs) {
    if (inFlight(b) && b.decisionsForCeo) {
      const items = decisionsOf(b);
      // A brief whose every question is answered asks none: a line that only points at it is listed as it stands.
      if (!items.every((d) => answered.has(d))) {
        asked.push(b.id);
      }
      cards.set(
        b.id,
        items.map((d) =>
          answered.has(d) ? undefined : add(
            {
            id: needId(`brief:${b.id}`, d.text),
            question: `Brief ${b.id}: ${d.text}`,
            askRole: 'cto',
            src: { file: b.src.file, line: d.line },
            summary: summarise(d.text, { briefs, rows, briefId: b.id, shaped: /\bDefault\s*:/i.test(d.text) }),
            },
            itsAsks(d.text).map((a) => a.id),
          ),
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
        if (settled.some((x) => words(sentence, x.brief.id) === words(x.q, x.brief.id))) {
          continue;
        }
        const into = itsAsks(sentence);
        if (into.length) {
          into.forEach((a) => also(a, src));
          continue;
        }
        // A folded line is never invisible: the card names it, once per line.
        const fold = (card: NeedItem) => (folded.get(card) ?? [card]).forEach((into) => also(into, src));
        const askMatch = (b: BriefView) =>
          decisionsOf(b).findIndex((d) => !answered.has(d) && sameAsk(sentence, summarise(d.text, { briefs: [] }).what));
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
        const decisions = brief ? decisionsOf(brief) : [];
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
        if (add({ id: needId('cto', sentence), question: q, detail: clip(item.text, 600), askRole: 'cto', inferred: true, src, summary })) {
          n++;
        }
      }
    }
  }
  return out;
}

/**
 * A need's id follows its words, not its place: the view keys the CEO's draft by it, and a line added above must not
 * move that draft to another question. Any rewording is another id.
 */
function needId(source: string, words: string): string {
  return `${source}:${createHash('sha1').update(words.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12)}`;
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

/** "So what:" after the end of a sentence, a closing quotation mark or a bracket: what follows is the step's own reason. */
const SO_WHAT = /(?<=[.!?;)\]}"'\u201d\u2019\u00bb\u2013\u2014]\s)So what:\s*(?=\S)/i;

/** A line of the CEO's page that opens as closed: "Done: ...", "Recorded: ...". */
const SETTLED = /^(?:Done|Recorded|Settled|Closed)\s*(?:\([^()]*\)\s*)?:\s*/i;
/**
 * The CEO's page's "Next for the CEO" (or "Next for you"): what will reach the CEO next. Not yet a question, so it gets
 * no answer box; it shows beside the decisions waiting so the page is not empty while work heads his way.
 * Every line is kept, whole. A line that opens "Done:" can still leave him something, in words no reader knows for
 * sure, so it is never hidden: it comes after the plain steps. Two lines are one only when their text is the same.
 */
export async function readCeoNext(root: string, rows: BacklogRow[] = []): Promise<NextStep[]> {
  const open: NextStep[] = [];
  const key = (s: string) => s.replace(/\s+/g, ' ').trim();
  for (const { text, src } of await boardList(root, /^Next for (?:the CEO|you)\b/i, 1200)) {
    const same = open.find((o) => key(o.text) === key(text));
    if (same) {
      same.alsoIn = [...(same.alsoIn ?? []), src];
      continue;
    }
    // The step's own "So what:" is its reason, and it is not said again in the rest of the line.
    const said = SO_WHAT.exec(text);
    const line = said ? text.slice(0, said.index).trim() : text;
    const soWhat = said ? text.slice(said.index + said[0].length).trim() : undefined;
    // Else one item named says what the step is for; several are a list, and no one of them says why.
    const items = namedItems(text);
    const w = !soWhat && items.length === 1 ? whyOfItem(items[0], rows) : undefined;
    // A line that opens "Done:" is shown as written: its colon does not part a step from what it is about.
    open.push({
      text,
      src,
      ...(SETTLED.test(line) ? { step: yours(line), saysDone: true } : stepOf(line)),
      ...(soWhat ? { soWhat } : {}),
      why: w ? { text: `Item ${items[0]}, which it names: ${w.text}`, src: w.src, said: `backlog item ${items[0]}` } : undefined,
    });
  }
  return [...open.filter((o) => !o.saysDone), ...open.filter((o) => o.saysDone)];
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
  return { step: cap(yours(body.slice(0, end).replace(/[.\s]+$/, ''))), about: about ? cap(yours(about)) : undefined };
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
