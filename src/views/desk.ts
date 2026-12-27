// The desk as the views draw it: the asks of the snapshot with what the CEO has committed to each. Pure.

import { isWaiting, judge, messageOf, noSubmit, StoredAnswer } from '../actions/answerDesk';
import { Ask, everyAsk } from '../data/asks';
import { inProject } from '../data/fsutil';
import { Dropped, droppedOf, Looked, Since, sinceOf, whyOf } from '../data/since';
import { REQUEST_NUMBER } from './requestPage';
import { BoardCard, Snapshot, Source } from '../data/types';

export type { Dropped, Since };

export interface Mark {
  id: string;
  rev: number;
  /** As he saw it. */
  question: string;
  choice?: string;
  words?: string;
  at: number;
  /** 'held' is never sent. */
  state: 'committed' | 'submitted' | 'held';
  submittedAt?: number;
  /** Why it is not sent; on a submitted one, why Copy again leaves it out. */
  held?: string;
  /** The ask's own words on what changed. */
  changes?: string;
  /** Why its ask was dropped. */
  why?: string;
}

export interface AskCard extends Ask {
  mark?: Mark;
  since?: Since;
  /** `request`: the number whose page the link opens; `boardKey`: its card, where there is no page. */
  links: { label: string; boardKey?: string; request?: string }[];
}

export interface Desk {
  from: 'files' | 'board';
  open: AskCard[];
  closed: AskCard[];
  closedTotal: number;
  /** His answers whose ask is not in `open`. */
  strays: Mark[];
  ready: number;
  submitted: number;
  noSubmit?: string;
  /** Exactly what Submit would copy now; empty with nothing to send or where Submit is refused. */
  message: string;
  dropped: Dropped[];
  since: Record<Since, number>;
}

const MAX_CLOSED_SHOWN = 30;

const countMarks = (marks: Map<string, Since>): Record<Since, number> => {
  const n = { new: 0, changed: 0, back: 0 };
  for (const since of marks.values()) {
    n[since]++;
  }
  return n;
};

const openAsks = (s: Snapshot): Ask[] => (s.asks?.asks ?? []).filter(isWaiting);

/**
 * What moved since he last looked: the open asks' marks by ID, and the dropped ones. Nothing before the panel has met
 * the project's files, or from a reading that was not of them.
 */
export function movedOf(s: Snapshot, looked: Looked | undefined): { marks: Map<string, Since>; dropped: Dropped[] } {
  if (!looked || s.asksRead !== 'files') {
    return { marks: new Map(), dropped: [] };
  }
  const marks = new Map(
    openAsks(s).flatMap((a): [string, Since][] => {
      const since = sinceOf(looked.memory, a);
      return since ? [[a.id, since]] : [];
    }),
  );
  return { marks, dropped: droppedOf(looked.memory, everyAsk(s.asks), looked.told) };
}

/**
 * What still needs him: the open asks with no committed or submitted answer (a held one counts) and the board's
 * bullets that are no ask. The views count the same from the cards' marks. One whose record cannot be read he cannot
 * answer: it counts apart.
 */
export function waitingCount(s: Snapshot, stored: Record<string, StoredAnswer> = {}): number {
  const asks = everyAsk(s.asks);
  const answered = (a: Ask) => !!stored[a.id] && judge(stored[a.id], asks).state !== 'held';
  return openAsks(s).filter((a) => a.state === 'open' && !answered(a)).length + s.needs.filter((n) => n.listed).length;
}

/** "1 ask cannot be read; the CTO must repair its record", or undefined. */
export function unreadableText(s: Snapshot): string | undefined {
  const n = openAsks(s).filter((a) => a.state === 'unreadable').length;
  return n ? `${n} ask${n === 1 ? '' : 's'} cannot be read; the CTO must repair ${n === 1 ? 'its record' : 'their records'}` : undefined;
}

/** The committed answers that still hold and wait for Submit. */
export function readyCount(s: Snapshot, stored: Record<string, StoredAnswer> = {}): number {
  const asks = everyAsk(s.asks);
  return openAsks(s).filter((a) => stored[a.id] && judge(stored[a.id], asks).state === 'committed').length;
}

/** A record's link is kept only where the panel would open it, and never for a file outside the project. */
const openable = (file: string | undefined, s: Snapshot) =>
  file && inProject(file) && !s.subprojects?.some((p) => p.state?.file === file) ? file : undefined;

function links(ask: Ask, s: Snapshot): AskCard['links'] {
  const board: BoardCard[] = s.board ?? [];
  const ofBrief = (id: string) => board.find((c) => c.brief === id || c.key === 'brief:' + id);
  return ask.requests.slice(0, 8).map((r) => {
    const brief = /-\d{8}-\d+$/.test(r);
    const card = brief
      ? ofBrief(r)
      : (board.find((c) => c.key === 'row:' + r) ?? s.asks?.requests.find((q) => q.number === r)?.briefs.map(ofBrief).find((c) => c));
    return { label: brief ? r : `Request ${r}`, ...(REQUEST_NUMBER.test(r) ? { request: r } : {}), ...(card ? { boardKey: card.key } : {}) };
  });
}

/** Undefined where no ask is on record and no answer of his is left without one. */
export function buildDesk(s: Snapshot, stored: Record<string, StoredAnswer>, looked?: Looked): Desk | undefined {
  const asks = everyAsk(s.asks);
  const marks: { mark: Mark; done: boolean }[] = Object.values(stored).map((a) => {
    const j = judge(a, asks);
    const ask = asks.find((x) => x.id === a.answer.id);
    // A dropped one says why; what changed before that would only mislead.
    const droppedAsk = ask?.state === 'withdrawn' || ask?.state === 'overtaken';
    const changes = j.state === 'held' && !droppedAsk ? ask?.changes : undefined;
    const why = droppedAsk ? whyOf(ask) : undefined;
    // Of an ask that turned private, only its ID and his own answer are shown: not what he was shown before.
    const hidden = !!ask?.private;
    return {
      done: j.state === 'done',
      mark: {
        id: a.answer.id,
        rev: a.seen.rev,
        question: hidden ? ask.question : a.seen.question,
        choice: hidden ? a.answer.letter : a.choice,
        words: a.words,
        at: a.at,
        state: j.state === 'done' ? 'submitted' : j.state,
        submittedAt: a.submittedAt,
        held: j.held,
        changes,
        ...(why ? { why } : {}),
      },
    };
  });
  const moved = movedOf(s, looked);
  const card = (a: Ask): AskCard => ({
    ...a,
    // The views get the mark, not what it was made from.
    broughtBack: undefined,
    changesPrint: undefined,
    since: moved.marks.get(a.id),
    record: openable(a.record, s),
    alsoIn: a.alsoIn?.slice(0, 6) as Source[] | undefined,
    links: links(a, s),
    mark: marks.find((m) => m.mark.id === a.id && (isWaiting(a) || m.done))?.mark,
  });
  const open = openAsks(s);
  const closed = (s.asks?.asks ?? []).filter((a) => !isWaiting(a));
  const strays = marks.filter((m) => !m.done && !open.some((a) => a.id === m.mark.id)).map((m) => m.mark);
  // Dropped ones are told only from files, where the asks are on the snapshot even when none is left.
  if (!s.asks && !strays.length) {
    return undefined;
  }
  const cards = open.map(card);
  const refused = noSubmit(s.project.prefix, s.project.prefixRead);
  return {
    from: s.asks?.from ?? 'board',
    open: cards,
    closed: closed.slice(0, MAX_CLOSED_SHOWN).map(card),
    closedTotal: closed.length,
    strays: strays.sort((a, b) => b.at - a.at),
    ready: cards.filter((c) => c.mark?.state === 'committed').length,
    submitted: cards.filter((c) => c.mark?.state === 'submitted').length,
    noSubmit: refused,
    message: refused ? '' : messageOf(stored, s.project.prefix, asks),
    dropped: moved.dropped,
    since: countMarks(moved.marks),
  };
}
