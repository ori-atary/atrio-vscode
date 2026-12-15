// The board's records: briefs and their lane files, the backlog, the role state files, the CEO's page. Each reader
// returns what it found with the file and line it found it on, and never guesses past the record: a brief without a
// lane file has no lanes, a backlog without a table has no items.

import * as path from 'path';
import { listDir, readText, rel } from './fsutil';
import { bullets, findSection, firstSentence, frontmatter, lines, plain, sections, tables, title } from './markdown';
import { BacklogItem, BriefView, NeedItem, StateFileSummary } from './types';

const MAX_BRIEFS = 400;

export async function readBriefs(root: string): Promise<BriefView[]> {
  const dir = path.join(root, 'board', 'briefs');
  const names = (await listDir(dir)).filter((n) => n.endsWith('.md')).sort().slice(-MAX_BRIEFS);
  const out: BriefView[] = [];
  for (const name of names) {
    const file = path.join(dir, name);
    const text = await readText(file);
    if (text === null) {
      continue;
    }
    out.push(await parseBrief(root, file, text));
  }
  return out.sort(briefOrder);
}

export async function parseBrief(root: string, file: string, text: string): Promise<BriefView> {
  const fm = frontmatter(text);
  const id = fm.fields.id || path.basename(file, '.md');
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
  }
  const laneFile = path.join(path.dirname(file), id, 'lanes.md');
  const lanesText = await readText(laneFile);
  if (lanesText !== null) {
    const lf = rel(root, laneFile);
    const plan = findSection(lanesText, /^The plan\b/i) ?? findSection(lanesText, /^Lanes?\b/i);
    const names = new Map<string, number>();
    for (const l of plan ? plan.body : lines(lanesText)) {
      for (const m of l.text.matchAll(/\*\*Lane ([A-Za-z0-9][\w.-]*)\*\*/g)) {
        if (!names.has(m[1])) {
          names.set(m[1], l.line);
        }
      }
    }
    const state = findSection(lanesText, /^Lane states?\b/i);
    const items = state ? bullets(state.body) : [];
    const latest = items[items.length - 1];
    const merged = sections(lanesText).some((s) => /^Merged\b/i.test(s.heading) || /^Report\b/i.test(s.heading));
    for (const [name, line] of names) {
      const mine = [...items].reverse().find((b) => new RegExp('\\b' + escapeRe(name) + '\\b').test(b.text));
      brief.lanes.push({
        name,
        state: mine ? firstSentence(stripDate(mine.text), 120) : merged ? 'merged' : 'no state line yet',
        src: { file: lf, line: mine?.line ?? line },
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

function stripDate(t: string): string {
  return t.replace(/^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?(?:,?\s*\w+)?\s*:\s*/, '');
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
  items: BacklogItem[];
  total: number;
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
  for (const t of tables(text)) {
    const h = t.header.map((x) => plain(x).toLowerCase());
    const iItem = h.findIndex((x) => x === 'item' || x === 'what');
    const iNum = h.findIndex((x) => x === '#' || x === 'id' || x === 'item #');
    const iP = h.findIndex((x) => x === 'p' || x === 'level' || x === 'priority');
    const iSize = h.findIndex((x) => x === 'size');
    if (iItem < 0 || isUnranked(t.line)) {
      continue;
    }
    for (const r of t.rows) {
      const cell = (i: number) => (i >= 0 && i < r.cells.length ? r.cells[i] : '');
      const raw = cell(iItem);
      if (!raw.trim() || /^<.*>$/.test(raw.trim())) {
        continue;
      }
      const bold = /\*\*([^*]+)\*\*/.exec(raw);
      items.push({
        num: plain(cell(iNum), 20),
        level: (plain(cell(iP), 8) || levelAt(t.line)).toUpperCase(),
        title: (bold ? plain(bold[1], 160) : firstSentence(raw, 160)).replace(/[:.]\s*$/, ''),
        size: plain(cell(iSize), 12),
        src: { file: f, line: r.line },
      });
    }
  }
  return { items, total: items.length };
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
  for (const l of lines(text)) {
    const m = /^\**Last event covered:?\**:?\s*(.*)$/i.exec(l.text);
    if (m) {
      out.lastEvent = { text: plain(m[1], 300), line: l.line };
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
const CEO_WAIT = /\b(Open for the CEO|his evening list|for (?:the CEO's|his) (?:call|answer|decision|go)\b(?! \d)|wait(?:s|ing)? (?:for|on) (?:the CEO|him|his go)|the CEO decides|needs the CEO|asks? the CEO)/i;

/** The decisions waiting for the CEO, from the records that hold them, most authoritative first. */
export async function readNeeds(root: string, briefs: BriefView[], cto: StateFileSummary | undefined): Promise<NeedItem[]> {
  const out: NeedItem[] = [];
  const seen = new Set<string>();
  const add = (n: NeedItem) => {
    const key = n.question.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(n);
    }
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
      add({ id: `board:${b.line}`, question: plain(b.text, 300), askRole: 'cto', src: { file: rel(root, boardFile), line: b.line } });
    }
  }
  // 2. Each brief not yet accepted that names decisions for the CEO.
  for (const b of briefs) {
    if (!b.accepted && b.decisionsForCeo) {
      add({
        id: `brief:${b.id}`,
        question: `Brief ${b.id}: ${b.decisionsForCeo.text}`,
        askRole: 'cto',
        src: { file: b.src.file, line: b.decisionsForCeo.line },
      });
    }
  }
  // 3. Lines in the CTO's state that say something waits on the CEO. A sentence, not the whole bullet.
  if (cto) {
    const pool = [...cto.inFlight, ...cto.openChecklist];
    let n = 0;
    for (const item of pool) {
      for (const sentence of item.text.split(/(?<=[.;])\s+/)) {
        if (CEO_WAIT.test(sentence) && n < 6) {
          add({ id: `cto:${item.line}:${n}`, question: plain(sentence, 280), detail: plain(item.text, 600), askRole: 'cto', inferred: true, src: { file: cto.file, line: item.line } });
          n++;
        }
      }
    }
  }
  return out;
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
 * The CTO records acceptance in a few shapes across the board's history: a
 * "Product acceptance" or "Accepted" or "Acceptance" section, a bold
 * "**accepted**" in the text, or a ruling marked "(ruling, acceptance)".
 * "Held open at acceptance" does not count.
 */
export function isAccepted(text: string): boolean {
  if (sections(text).some((s) => /^(product acceptance|accepted|acceptance)\b/i.test(s.heading))) {
    return true;
  }
  return /\*\*accepted\b/i.test(text) || /\(ruling, acceptance\)/i.test(text);
}

async function consultAnswer(root: string, id: string): Promise<string | undefined> {
  const dir = path.join(root, 'docs', 'consults');
  const names = await listDir(dir);
  const hit = names.filter((n) => n === id + '.md' || (n.startsWith(id + '-') && n.endsWith('.md'))).sort()[0];
  return hit ? rel(root, path.join(dir, hit)) : undefined;
}

/** A brief is in flight until it is accepted, or, for a consult, until its answer is on file. */
export function inFlight(b: BriefView): boolean {
  return !b.accepted && !b.answered;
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
