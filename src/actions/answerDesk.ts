// The CEO's committed answers, kept in the workspace's own storage by project and ask ID, and the only way they leave:
// one message, which he reads whole and copies himself. Nothing here writes a project file, sends or logs anything.
// No `vscode` import, so it runs in the unit tests; the box, the clipboard and the storage are handed in.

import { Answer, answerOf, answersMessage, checkAnswer, Seen } from '../data/answers';
import { Ask, everyAsk, HIDDEN, readAsks } from '../data/asks';
import { readProject } from '../data/project';
import { Snapshot } from '../data/types';

export const ANSWERS_KEY = 'atrio.answers';
export const MAX_WORDS = 20_000;
/** A submitted answer and the last message are kept this long; a committed one until he takes it back. */
const KEPT_MS = 30 * 86_400_000;
/** A message longer than this may not show whole in a box, so it can also be opened to be read. */
const LONG_LINES = 20;
const LONG_CHARS = 1500;

export interface StoredAnswer {
  answer: Answer;
  /** `from`: whether the ask stood in its own file or as a bullet on the board. */
  seen: Seen & { from?: 'files' | 'board' };
  /** The option's words with its letter, as he saw them. */
  choice?: string;
  /** His own words, as typed. */
  words?: string;
  at: number;
  submittedAt?: number;
  /** Its ask was seen to end, so it does not stand again by itself where the ask is open again. */
  ended?: true;
}

interface ProjectAnswers {
  answers: Record<string, StoredAnswer>;
}

export interface Store {
  get<T>(key: string): T | undefined;
  update(key: string, value: unknown): PromiseLike<void>;
}

export interface DeskUi {
  /** A modal box; the button he pressed, or undefined. */
  box(message: string, detail: string, buttons: string[]): PromiseLike<string | undefined>;
  say(message: string): void;
  warn(message: string): void;
  /** Shows a text to be read, read-only, without writing a file. */
  open(text: string): PromiseLike<void>;
}

export interface DeskEnv {
  root: string;
  state: Store;
  ui: DeskUi;
  copy(text: string): PromiseLike<void>;
  /** Whether the CTO's window is known on this machine. */
  ctoKnown(): PromiseLike<boolean>;
  /** The records may have moved past what the views show. */
  stale?(): void;
  now?(): number;
}

export const isWaiting = (a: Ask) => a.state === 'open' || a.state === 'unreadable';

/** Why Submit is refused for this project's name, or undefined. */
export function noSubmit(prefix: string, read: boolean | undefined): string | undefined {
  return read && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(prefix)
    ? undefined
    : 'Submit is not offered: this project\'s own name is not in .claude/roleopt.json or .claude/atrio.json, so the message could carry another project\'s name.';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (when: string) => `${Number(when.slice(8, 10))} ${MONTHS[Number(when.slice(5, 7)) - 1] ?? ''}`;

const CHANGED = {
  revision: 'The question changed since you answered.',
  question: 'The question changed since you answered.',
  options: 'An option changed since you answered.',
  recommendation: 'The recommendation changed since you answered.',
  'exact words': 'What your yes covers has changed since you answered.',
  'other words': 'Something else in the question\'s record changed since you answered.',
};
const MOVED = 'ATRIO now keeps this question in a file of its own.';
const MOVED_HELD = `${MOVED} Look at it once more and commit again.`;
const MOVED_SENT = `${MOVED} If you have not pasted the message yet, look at it once more and commit again.`;
const onBoard = (a: Ask) => a.src.file === 'board/BOARD.md';

const REOPENED = 'This question was closed after you answered, and is open again.';
const REWRITTEN = 'The record of what changed in this question is not as it was when you answered.';

export interface Judged {
  /** 'done': submitted, and its ask has since closed as answered or its bullet has left the board. */
  state: 'committed' | 'submitted' | 'held' | 'done';
  /** Why it would not go out as it is: always with 'held', and with 'submitted' where Copy again leaves it out. */
  held?: string;
}

/** Where a stored answer stands against the asks as they are now. */
export function judge(s: StoredAnswer, asks: Ask[]): Judged {
  const check = checkAnswer(s.answer, s.seen, asks);
  const ask = asks.find((a) => a.id === s.answer.id);
  // Before every other reason to let it stand: it was closed after he answered.
  if (s.ended && ask?.state === 'open') {
    return { state: 'held', held: REOPENED };
  }
  if (check.verdict === 'holds') {
    const rewritten = s.seen.changesPrint !== undefined && ask?.changesPrint !== s.seen.changesPrint;
    if (rewritten) {
      return { state: 'held', held: REWRITTEN };
    }
    return { state: s.submittedAt === undefined ? 'committed' : 'submitted' };
  }
  // On the board an answer is recorded by taking its bullet away, and it stays recorded once files hold the asks.
  if (!ask && s.submittedAt !== undefined && s.seen.from === 'board') {
    return { state: 'done' };
  }
  if (check.verdict === 'closed' && s.submittedAt !== undefined && ask?.state === 'answered') {
    return { state: 'done' };
  }
  // The record moved from a bullet to a file at the same revision: its words are written anew there, so nothing of
  // them is compared, and nothing goes out on them again until he has looked.
  if (s.seen.from === 'board' && ask?.state === 'open' && !onBoard(ask) && ask.rev === s.answer.rev) {
    return s.submittedAt === undefined ? { state: 'held', held: MOVED_HELD } : { state: 'submitted', held: MOVED_SENT };
  }
  const held =
    check.verdict === 'changed'
      ? check.what === 'revision' && ask
        ? `The question changed since you answered (r${s.seen.rev} to r${ask.rev}).`
        : CHANGED[check.what ?? 'question']
      : check.verdict === 'closed'
        ? // Closed is only ever said of an ask that is there.
          `This ask is closed: ${ask!.state}${ask!.closed ? ` on ${day(ask!.closed)}` : ''}.`
        : check.verdict === 'gone'
          ? 'This ask is no longer on record.'
          : check.verdict === 'unreadable'
            ? 'The ask\'s record cannot be read now.'
            : 'The option you chose is no longer offered.';
  return { state: 'held', held };
}

/**
 * The message as the records stand now: of the committed answers, or of those submitted and not recorded yet. Those
 * that still hold are in it, in the list's order; the others are named.
 */
function prepare(entries: Record<string, StoredAnswer>, prefix: string, asks: Ask[], which: 'committed' | 'submitted') {
  const ready: StoredAnswer[] = [];
  const held: string[] = [];
  const order = new Map(asks.map((a, i) => [a.id, i]));
  const theirs = Object.values(entries)
    .filter((s) => (s.submittedAt === undefined) === (which === 'committed'))
    .sort((a, b) => (order.get(a.answer.id) ?? Infinity) - (order.get(b.answer.id) ?? Infinity));
  for (const s of theirs) {
    const j = judge(s, asks);
    if (j.state === which && !j.held) {
      ready.push(s);
    } else if (j.held) {
      held.push(`${s.answer.id}: ${j.held}`);
    }
  }
  const message = ready.length ? answersMessage(prefix, ready.map((s) => s.answer), asks.filter(isWaiting).length) : '';
  return { ready, held, message };
}

/** The message Submit would copy now; empty with nothing to send. The one composer of it. */
export function messageOf(entries: Record<string, StoredAnswer>, prefix: string, asks: Ask[]): string {
  return prepare(entries, prefix, asks, 'committed').message;
}

/** One line of record text or of his words, cut to a length. */
const short = (t: string, max: number) => {
  const one = t.replace(HIDDEN, '').replace(/\s+/g, ' ').trim();
  return one.length > max ? one.slice(0, max - 1).trimEnd() + '\u2026' : one;
};

/** "CEO-1 May ...? -> A: yes", for the box; the message below it has his words whole. */
const listed = (s: StoredAnswer) =>
  `${s.answer.id} ${short(s.seen.question, 80)} -> ${[s.choice && short(s.choice, 80), s.words && `"${short(s.words, 60)}"`].filter(Boolean).join(' \u00b7 ')}`;

function when(at: number, now: number): string {
  const d = new Date(at);
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.getDate()} ${MONTHS[d.getMonth()]}, ${time}`;
}

/**
 * What the box says of the picks and words a view has not committed, as far as they name asks still to answer. For an
 * ask that is in the message with his earlier committed answer, it says that the message carries that one.
 */
function uncommittedNotes(ids: unknown, asks: Ask[], ready: StoredAnswer[]): string[] {
  const named = Array.isArray(ids)
    ? [...new Set(ids.slice(0, 200).filter((x): x is string => typeof x === 'string' && ID.test(x)))].filter((id) => asks.some((a) => a.id === id && a.state === 'open'))
    : [];
  const sent = new Map(ready.map((s) => [s.answer.id, s]));
  const carried = named.flatMap((id) => {
    const s = sent.get(id);
    return s ? [`${id}: your new pick is not committed. The message carries your committed answer, ${short(s.choice ?? `"${s.words}"`, 80)}.`] : [];
  });
  const out = named.filter((id) => !sent.has(id));
  return [...carried, ...(out.length ? [`${out.length} answer${out.length === 1 ? '' : 's'} picked but not committed: ${out.join(', ')}.`] : [])];
}

const sameSent = (a: StoredAnswer | undefined, b: StoredAnswer) => !!a && a.seen.print === b.seen.print && JSON.stringify(a.answer) === JSON.stringify(b.answer);
const isStored = (s: StoredAnswer | undefined): s is StoredAnswer => !!s?.answer && typeof s.answer.id === 'string' && typeof s.seen?.print === 'string';
const ID = /^CEO-[1-9]\d{0,8}$/;

export class AnswerDesk {
  private readonly listeners = new Set<() => void>();
  private busy = false;

  constructor(private readonly env: DeskEnv) {}

  set ui(ui: DeskUi) {
    this.env.ui = ui;
  }

  onDidChange(listener: () => void): { dispose(): void } {
    this.listeners.add(listener);
    return { dispose: () => void this.listeners.delete(listener) };
  }

  /** This project's stored answers, by ask ID. */
  entries(): Record<string, StoredAnswer> {
    return this.project().answers;
  }

  private now(): number {
    return this.env.now?.() ?? Date.now();
  }

  private project(): ProjectAnswers {
    const kept = this.env.state.get<Record<string, ProjectAnswers>>(ANSWERS_KEY)?.[this.env.root];
    const old = (at: number | undefined) => at !== undefined && this.now() - at > KEPT_MS;
    const answers = Object.fromEntries(Object.entries(kept?.answers ?? {}).filter(([, s]) => isStored(s) && !old(s.submittedAt)));
    return { answers };
  }

  /** Read, change and written without a wait between, so that no other press is lost. */
  private async change(edit: (p: ProjectAnswers) => void): Promise<void> {
    const all = { ...(this.env.state.get<Record<string, ProjectAnswers>>(ANSWERS_KEY) ?? {}) };
    const p = this.project();
    edit(p);
    all[this.env.root] = p;
    await this.env.state.update(ANSWERS_KEY, all);
    this.redraw();
  }

  private redraw(): void {
    for (const l of [...this.listeners]) {
      l();
    }
  }

  /** Every reading, before any view draws it. */
  async see(s: Snapshot): Promise<void> {
    if (s.ok && s.asksRead) {
      await this.noteEnds(everyAsk(s.asks), s.asksRead, s.builtAt);
    }
  }

  /**
   * Marks the answers whose ask was seen to end: its file closed, or its bullet gone from a list that was read. A
   * missing file, or one that cannot be read, has not ended. An answer given after the reading began is not ended
   * by it.
   */
  private async noteEnds(asks: Ask[], read: 'files' | 'board' | 'none', began: number): Promise<void> {
    const ended = Object.entries(this.entries()).filter(([id, s]) => {
      const found = asks.filter((a) => a.id === id);
      return !s.ended && s.at <= began && (found.some((a) => !isWaiting(a)) || (!found.length && read === 'board' && s.seen.from === 'board'));
    });
    if (ended.length) {
      await this.change((p) => {
        for (const [id] of ended) {
          p.answers[id] = { ...p.answers[id], ended: true };
        }
      });
    }
  }

  /** The records as they are now: the asks and the project's name. No git, no snapshot. */
  private async read() {
    const project = await readProject(this.env.root);
    const began = this.now();
    const records = await readAsks(this.env.root);
    const asks = everyAsk(records);
    await this.noteEnds(asks, records.from, began);
    return { prefix: project.prefix, prefixRead: project.prefixRead, asks };
  }

  /** A view's `commitAnswer`: its fields are data, so each is checked before anything is made of it. */
  async commit(m: { id?: unknown; print?: unknown; choice?: unknown; words?: unknown }): Promise<{ id: string; rev: number; print: string } | void> {
    const no = (why: string) => this.env.ui.warn(`Nothing was committed: ${why}`);
    const { id, print, choice, words } = m;
    if (
      typeof id !== 'string' || !ID.test(id) || typeof print !== 'string' || print.length > 1000 ||
      (choice !== undefined && !(Number.isInteger(choice) && (choice as number) >= 0 && (choice as number) < 100)) ||
      (words !== undefined && typeof words !== 'string')
    ) {
      return no('that answer was not in a form the panel takes.');
    }
    if (words !== undefined && words.length > MAX_WORDS) {
      return no('your words are longer than 20,000 characters, and they are never cut. Shorten them.');
    }
    const { asks } = await this.read();
    const found = asks.filter((a) => a.id === id);
    const ask = found[0];
    const refused =
      !ask
        ? `${id} is no longer on record.`
        : found.length > 1 || ask.state === 'unreadable'
          ? `the record of ${id} cannot be read.`
          : ask.state !== 'open'
            ? `${id} is no longer open.`
            : ask.print !== print
              ? 'the question changed while you answered. Read it again.'
              : undefined;
    if (refused) {
      this.env.stale?.();
      return no(refused);
    }
    const option = choice === undefined ? undefined : ask.options[choice as number];
    if (choice !== undefined && !(option?.letter || option?.words)) {
      return no(`${id} has no such option.`);
    }
    let answer: Answer;
    try {
      answer = answerOf(ask, { choice: choice as number | undefined, words });
    } catch {
      return no('pick an option or write your own words.');
    }
    const stored: StoredAnswer = {
      answer,
      seen: { rev: ask.rev, print: ask.print, question: ask.question, from: ask.src.file === 'board/BOARD.md' ? 'board' : 'files', changesPrint: ask.changesPrint, ...(option ? { option: option.words } : {}) },
      ...(option ? { choice: [option.letter, option.words].filter(Boolean).join(': ') } : {}),
      ...(words?.trim() ? { words } : {}),
      at: this.now(),
    };
    await this.change((p) => {
      // Each commit has a time of its own, the same content too: by it the view knows that its commit landed.
      stored.at = Math.max(stored.at, (p.answers[id]?.at ?? 0) + 1);
      p.answers[id] = stored;
    });
    return { id, rev: ask.rev, print: ask.print };
  }

  async takeBack(id: unknown): Promise<void> {
    if (typeof id !== 'string' || !ID.test(id)) {
      return;
    }
    const was = this.entries()[id];
    if (!was) {
      return;
    }
    await this.change((p) => {
      delete p.answers[id];
    });
    if (was.submittedAt !== undefined) {
      this.env.ui.say(`${id} is taken back here. The message you already pasted still counts: tell the CTO's window if it should not.`);
    }
  }

  private async once(run: () => Promise<void>): Promise<void> {
    if (this.busy) {
      this.env.ui.say('A message is already waiting for your answer in a box.');
      return;
    }
    this.busy = true;
    try {
      await run();
    } finally {
      this.busy = false;
    }
  }

  /** The box with the whole message. True only for Copy. */
  private async show(title: string, notes: string[], text: string): Promise<boolean> {
    const read = 'Read it whole';
    const body = [...notes, `The whole message:\n${text}`].join('\n\n');
    const count = body.split('\n').length;
    const long = body.length > LONG_CHARS || count > LONG_LINES;
    const detail = long ? `This box holds ${count} lines. If it does not show the end of the message, press "${read}".\n\n${body}` : body;
    const got = await this.env.ui.box(title, detail, long ? ['Copy', read] : ['Copy']);
    if (got === read) {
      await this.env.ui.open(text);
      this.env.ui.say('Nothing is copied yet. When you have read it, press the button again.');
    }
    return got === 'Copy';
  }

  private async copy(text: string): Promise<boolean> {
    try {
      await this.env.copy(text);
      return true;
    } catch {
      this.env.ui.warn('The clipboard could not be written, so nothing was copied and nothing is marked as submitted.');
      return false;
    }
  }

  private async copied(): Promise<void> {
    const known = await this.env.ctoKnown();
    this.env.ui.say(`Copied. Paste it into the CTO's window and press Enter.${known ? '' : ' The CTO\'s window is not known on this machine.'}`);
  }

  /** `uncommitted`: the view's picks and words not committed, by ask ID; only named, never sent. */
  submit(uncommitted?: unknown): Promise<void> {
    return this.once(async () => {
      const first = await this.read();
      const refused = noSubmit(first.prefix, first.prefixRead);
      if (refused) {
        return this.env.ui.warn(refused);
      }
      const entries = this.entries();
      const shown = prepare(entries, first.prefix, first.asks, 'committed');
      const picked = uncommittedNotes(uncommitted, first.asks, shown.ready);
      if (shown.held.length) {
        this.env.stale?.();
      }
      if (!shown.ready.length) {
        const why = shown.held.length ? shown.held.join(' ') : 'no answer is committed.';
        return this.env.ui.warn(['Nothing was copied:', why, ...picked].join(' '));
      }
      const notes = [shown.ready.map(listed).join('\n')];
      if (picked.length) {
        // The last says which are not in the message at all.
        notes.push(picked.map((p) => (/^\d+ answers? picked but not committed: /.test(p) ? `${p} Not in this message.` : p)).join('\n'));
      }
      if (shown.held.length) {
        notes.push(`Held back, and not in the message:\n${shown.held.join('\n')}`);
      }
      const earlier = Object.values(entries).filter((s) => s.submittedAt !== undefined && judge(s, first.asks).state !== 'done');
      if (earlier.length) {
        notes.push(earlier.map((s) => `${s.answer.id}, submitted at ${when(s.submittedAt as number, this.now())}, is not recorded yet and not in this message.`).join('\n'));
      }
      if (!(await this.env.ctoKnown())) {
        notes.push('The CTO\'s window is not known on this machine; copying still works.');
      }
      if (!(await this.show('Copy your answers for the CTO\'s window?', notes, shown.message))) {
        return;
      }
      if (!(await this.unchanged(shown.message, 'committed'))) {
        return this.env.ui.warn('Nothing was copied: the records or your answers changed while the box was open. Press Submit again.');
      }
      if (!(await this.copy(shown.message))) {
        return;
      }
      const at = this.now();
      await this.change((p) => {
        for (const s of shown.ready) {
          const mine = p.answers[s.answer.id];
          if (sameSent(mine, s)) {
            p.answers[s.answer.id] = { ...mine, submittedAt: at };
          }
        }
      });
      await this.copied();
    });
  }

  /** Whether the message would still be the one he saw, asked after the box. */
  private async unchanged(message: string, which: 'committed' | 'submitted'): Promise<boolean> {
    const now = await this.read();
    const same = !noSubmit(now.prefix, now.prefixRead) && prepare(this.entries(), now.prefix, now.asks, which).message === message;
    if (!same) {
      this.env.stale?.();
      this.redraw();
    }
    return same;
  }

  /** One message of every submitted answer that is not recorded yet and still holds, built afresh. */
  copyAgain(): Promise<void> {
    return this.once(async () => {
      const first = await this.read();
      const refused = noSubmit(first.prefix, first.prefixRead);
      if (refused) {
        return this.env.ui.warn(refused);
      }
      const shown = prepare(this.entries(), first.prefix, first.asks, 'submitted');
      if (!shown.ready.length) {
        return this.env.ui.warn(`Nothing was copied: ${shown.held.length ? shown.held.join(' ') : 'no submitted answer is waiting to be recorded.'}`);
      }
      const notes = [shown.ready.map(listed).join('\n')];
      if (shown.held.length) {
        notes.push(`Left out, as they no longer hold:\n${shown.held.join('\n')}`);
      }
      if (!(await this.show('Copy your submitted answers again?', notes, shown.message))) {
        return;
      }
      if (!(await this.unchanged(shown.message, 'submitted'))) {
        return this.env.ui.warn('Nothing was copied: the records or your answers changed while the box was open. Press Copy again once more.');
      }
      if (await this.copy(shown.message)) {
        await this.copied();
      }
    });
  }
}
