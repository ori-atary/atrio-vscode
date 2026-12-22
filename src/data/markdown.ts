// Tolerant readers for the board's markdown. The records are written by people and agents, so every reader here
// accepts small variations (a heading in singular or plural, CRLF line ends, a table with extra columns) and returns
// line numbers, so the panel can always point at the line it read.

export interface Line {
  text: string;
  /** 1-based. */
  line: number;
}

export function lines(text: string): Line[] {
  return text.split(/\r?\n/).map((t, i) => ({ text: t, line: i + 1 }));
}

export interface Frontmatter {
  fields: Record<string, string>;
  /** The first line after the closing fence (1-based), or 1 when there is none. */
  bodyStart: number;
}

/** The YAML-like block between two `---` lines at the top. Only `key: value` lines; anything else is skipped. */
export function frontmatter(text: string): Frontmatter {
  const ls = lines(text);
  if (ls.length === 0 || ls[0].text.trim() !== '---') {
    return { fields: {}, bodyStart: 1 };
  }
  const fields: Record<string, string> = {};
  for (let i = 1; i < ls.length; i++) {
    const t = ls[i].text;
    if (t.trim() === '---') {
      return { fields, bodyStart: i + 2 };
    }
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(t);
    if (m) {
      fields[m[1]] = m[2].trim();
    }
  }
  return { fields: {}, bodyStart: 1 };
}

/** The first `# ` heading. */
export function title(text: string): Line | undefined {
  return lines(text).find((l) => /^#\s+\S/.test(l.text));
}

export interface Section {
  heading: string;
  level: number;
  line: number;
  body: Line[];
}

/** Splits a document at its headings. A heading inside a fenced code block is not a heading. */
export function sections(text: string): Section[] {
  const out: Section[] = [];
  let cur: Section | undefined;
  let fence = false;
  for (const l of lines(text)) {
    if (/^\s*(```|~~~)/.test(l.text)) {
      fence = !fence;
    }
    const m = fence ? null : /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l.text);
    if (m) {
      cur = { heading: m[2], level: m[1].length, line: l.line, body: [] };
      out.push(cur);
    } else if (cur) {
      cur.body.push(l);
    }
  }
  return out;
}

export function findSection(text: string, pattern: RegExp): Section | undefined {
  return sections(text).find((s) => pattern.test(s.heading));
}

const ITEM = /^([-*]|\d+[.)])\s+(.*)$/;
const CONTINUATION = /^\s{2,}\S/;

/** Top-level list items of a section body, with wrapped continuation lines joined to their item. */
export function bullets(body: Line[]): Line[] {
  const out: Line[] = [];
  for (const l of body) {
    const m = ITEM.exec(l.text);
    if (m) {
      out.push({ text: m[2], line: l.line });
    } else if (out.length && CONTINUATION.test(l.text)) {
      out[out.length - 1].text += ' ' + l.text.trim();
    } else if (l.text.trim() === '') {
      continue;
    }
  }
  return out;
}

/**
 * The lines of a section body with words that `bullets` leaves out: neither a list item nor an item's continuation
 * line. HTML comments, also over several lines, and lines of tags or marks only (a rule) hold no words.
 */
export function outsideBullets(body: Line[]): Line[] {
  const bare = body
    .map((l) => l.text)
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ''))
    .split('\n');
  let item = false;
  return body.flatMap((l, i) => {
    const t = bare[i];
    if (ITEM.test(t)) {
      item = true;
      return [];
    }
    const words = /[\p{L}\p{N}]/u.test(t) && !/^\s*<.*>\s*$/.test(t);
    return words && !(item && CONTINUATION.test(t)) ? [{ text: t, line: l.line }] : [];
  });
}

export interface Table {
  header: string[];
  rows: { cells: string[]; line: number }[];
  line: number;
}

/** Every pipe table in the document. */
export function tables(text: string): Table[] {
  const out: Table[] = [];
  const ls = lines(text);
  for (let i = 0; i + 1 < ls.length; i++) {
    if (!isRow(ls[i].text) || !/^\s*\|?\s*:?-{2,}/.test(ls[i + 1].text)) {
      continue;
    }
    const t: Table = { header: cells(ls[i].text), rows: [], line: ls[i].line };
    let j = i + 2;
    for (; j < ls.length && isRow(ls[j].text); j++) {
      t.rows.push({ cells: cells(ls[j].text), line: ls[j].line });
    }
    out.push(t);
    i = j - 1;
  }
  return out;
}

function isRow(t: string): boolean {
  return /^\s*\|.*\|\s*$/.test(t);
}

/** Splits a row at pipes that are not escaped and not inside backticks. */
export function cells(row: string): string[] {
  const s = row.trim().replace(/^\|/, '').replace(/\|$/, '');
  const out: string[] = [];
  let cur = '';
  let code = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (c === '`') {
      code = !code;
      cur += c;
    } else if (c === '|' && !code) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += c;
    }
  }
  out.push(cur.trim());
  return out;
}

/** Markdown to one plain line for the UI: no emphasis marks, no link targets, collapsed spaces. */
export function plain(md: string, max = 400): string {
  let s = md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1$2')
    // A code span keeps its text as written (a placeholder such as `<board>/CHARTER.md`); a tag outside one is dropped.
    .replace(/`([^`]*)`|<[^>]+>/g, (_m, code: string | undefined) => code ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length > max) {
    s = s.slice(0, max - 1).trimEnd() + '…';
  }
  return s;
}

/** The first sentence of a text, for short labels. */
export function firstSentence(text: string, max = 160): string {
  const p = plain(text, 2000);
  const m = /^(.+?[.!?])(\s|$)/.exec(p);
  const s = m ? m[1] : p;
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}
