// What moved since the CEO last looked: the mark on an open ask, and the asks dropped. Pure. What is remembered of an
// ask is revisions, a fingerprint and two flags: no question, no reason, no word of a record.

import type { Ask } from './asks';

export type Since = 'new' | 'changed' | 'back';
export interface Dropped {
  id: string;
  question?: string;
  private?: boolean;
  how: 'withdrawn' | 'overtaken' | 'gone';
  closed?: string;
  why?: string;
  seen?: true;
}

export interface Remembered {
  /** The revision and print he looked at; absent while he never has. */
  rev?: number;
  print?: string;
  /** While he never has: the revision it was last shown open at. It stops moving once the ask was brought back after it. */
  shown?: number;
  /** Seen closed since he last looked at it. */
  closed?: true;
  /** Nothing is left to tell of its end: he looked, it was settled, or it was never shown open. */
  ended?: true;
}
export type Memory = Record<string, Remembered>;

/** The memory, and the IDs of the dropped ones he opened since VS Code started. */
export interface Looked {
  memory: Memory;
  told?: ReadonlySet<string>;
}

const MAX_DROPPED = 500;
const MAX_WHY = 1200;
/** An ask's words on why it ended, cut where they run long; a private one has none. */
export const whyOf = (a: Ask) => (a.answer && a.answer.length > MAX_WHY ? a.answer.slice(0, MAX_WHY - 1).trimEnd() + '\u2026' : a.answer);
const isClosed = (a: Ask) => a.state === 'answered' || a.state === 'withdrawn' || a.state === 'overtaken';
// A line's revision counts no higher than the ask's own, so that a slip leaves no mark that cannot be taken off.
const broughtBackAfter = (a: Ask, rev: number | undefined) => rev !== undefined && Math.min(a.broughtBack ?? 0, a.rev) > rev;

/**
 * The memory after a reading of the files that succeeded; bullets are never remembered. With no memory yet, what is
 * there counts as looked at. An ask that cannot be read keeps what is remembered of it.
 */
export function remember(memory: Memory | undefined, asks: Ask[]): Memory {
  const out: Memory = { ...memory };
  for (const a of asks) {
    const was = memory?.[a.id];
    if (a.state === 'open') {
      if (!memory) {
        out[a.id] = { rev: a.rev, print: a.print };
      } else {
        const { ended: _told, ...kept } = was ?? {};
        out[a.id] = kept.rev === undefined && !broughtBackAfter(a, kept.shown) ? { ...kept, shown: a.rev } : kept;
      }
    } else if (isClosed(a)) {
      out[a.id] = { ...was, closed: true, ...(!was || a.state === 'answered' ? { ended: true } : {}) };
    }
  }
  const listed = new Set(asks.map((a) => a.id));
  for (const [id, was] of Object.entries(memory ?? {})) {
    if (listed.has(id)) {
      continue;
    }
    if (was.ended) {
      delete out[id];
    } else {
      out[id] = { ...was, closed: true };
    }
  }
  return out;
}

/** The mark on an open ask, the first that fits. */
export function sinceOf(memory: Memory, a: Ask): Since | undefined {
  if (a.state !== 'open') {
    return undefined;
  }
  const m = memory[a.id];
  if (!m) {
    return 'new';
  }
  if (m.closed || broughtBackAfter(a, m.rev ?? m.shown)) {
    return 'back';
  }
  if (m.rev === undefined) {
    return 'new';
  }
  return m.rev !== a.rev || m.print !== a.print ? 'changed' : undefined;
}

/** How a dropped ask stands in the records now, or undefined where it is not dropped. */
function droppedNow(id: string, a: Ask | undefined): Dropped | undefined {
  if (!a) {
    return { id, how: 'gone' };
  }
  if (a.state !== 'withdrawn' && a.state !== 'overtaken') {
    return undefined;
  }
  // One past the reader's limit comes without its words.
  const words = a.private ? { private: true } : a.question ? { question: a.question, ...(a.answer ? { why: whyOf(a) } : {}) } : {};
  return { id, how: a.state, ...(a.closed ? { closed: a.closed } : {}), ...words };
}

/** The asks dropped that he has not looked at, and those in `told`, marked as seen; by number. */
export function droppedOf(memory: Memory, asks: Ask[], told?: ReadonlySet<string>): Dropped[] {
  const find = (id: string) => asks.find((x) => x.id === id);
  const out = Object.entries(memory).flatMap(([id, m]) => (!m.closed || m.ended ? [] : droppedNow(id, find(id)) ?? []));
  for (const id of told ?? []) {
    const d = out.some((x) => x.id === id) ? undefined : droppedNow(id, find(id));
    if (d) {
      out.push({ ...d, seen: true });
    }
  }
  return out.sort((a, b) => Number(a.id.slice(4)) - Number(b.id.slice(4))).slice(0, MAX_DROPPED);
}

/** A press on an open ask; undefined where what it saw is not the ask as it is now. */
export function lookAt(memory: Memory, asks: Ask[], id: string, rev: number, print: string): Memory | undefined {
  return asks.some((a) => a.id === id && a.state === 'open' && a.rev === rev && a.print === print) ? { ...memory, [id]: { rev, print } } : undefined;
}

/** The dropped line was opened: what it showed is told. One no longer on record is forgotten. */
export function lookAtDropped(memory: Memory, asks: Ask[], ids: string[]): Memory {
  const out = { ...memory };
  for (const d of droppedOf(memory, asks)) {
    if (!ids.includes(d.id)) {
      continue;
    }
    if (d.how === 'gone') {
      delete out[d.id];
    } else {
      out[d.id] = { ...out[d.id], ended: true };
    }
  }
  return out;
}
