// The CEO's committed answers: the one message that carries them, and whether each still answers the ask it was given
// to. Pure; nothing here reads or sends.

import { Ask, HIDDEN } from './asks';

export interface Answer {
  id: string;
  rev: number;
  letter?: string;
  words?: string;
}

/** What he saw when he committed: the ask's revision, fingerprint and question, and the words of the option he picked. */
export interface Seen {
  rev: number;
  print: string;
  question: string;
  option?: string;
}

export type Verdict = 'holds' | 'changed' | 'closed' | 'gone' | 'unreadable' | 'no such option';
export type Changed = 'revision' | 'question' | 'options' | 'recommendation' | 'exact words' | 'other words';

export interface Check {
  verdict: Verdict;
  /** With 'changed': the first thing that differs. */
  what?: Changed;
}

/** The answer for what he did: an option by its place among the ask's, his words, or both. Nothing else composes one. */
export function answerOf(ask: Ask, did: { choice?: number; words?: string }): Answer {
  const option = did.choice === undefined ? undefined : ask.options[did.choice];
  if (ask.state !== 'open') {
    throw new Error(`${ask.id} is not open to answer.`);
  }
  if (did.choice !== undefined && !(option?.letter || option?.words)) {
    throw new Error(`${ask.id} has no such option.`);
  }
  const own = wordLines(did.words ?? '').length ? did.words : undefined;
  const base = { id: ask.id, rev: ask.rev };
  if (option?.letter) {
    return { ...base, letter: option.letter, ...(own ? { words: own } : {}) };
  }
  const words = [option?.words, own].filter(Boolean).join('\n');
  if (!words) {
    throw new Error(`${ask.id}: there is nothing to answer with.`);
  }
  return { ...base, words };
}

/** His words as lines: line ends made one kind, hidden characters and outer blank lines dropped. Nothing else. */
function wordLines(words: string): string[] {
  const all = words.replace(/\r\n?|[\v\f\u0085\u2028\u2029]/g, '\n').replace(HIDDEN, '').split('\n');
  const first = all.findIndex((l) => l.trim());
  return first < 0 ? [] : all.slice(first, all.length - [...all].reverse().findIndex((l) => l.trim()));
}

/** Throws rather than build a message that could be read wrongly. */
export function answersMessage(prefix: string, answers: Answer[], open: number): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(prefix)) {
    throw new Error('The project\'s prefix is not a plain name.');
  }
  if (!answers.length) {
    throw new Error('There is no answer to send.');
  }
  if (!Number.isInteger(open) || open < answers.length) {
    throw new Error('The number of open asks does not fit the number of answers.');
  }
  const seen = new Set<string>();
  const out = [`CEO answers (${prefix}): ${answers.length} of ${open} open`];
  for (const a of answers) {
    if (!/^CEO-[1-9]\d*$/.test(a.id) || !Number.isInteger(a.rev) || a.rev < 1) {
      throw new Error('An answer has a bad ID or revision.');
    }
    if (seen.has(a.id)) {
      throw new Error(`${a.id} is answered twice.`);
    }
    seen.add(a.id);
    if (a.letter !== undefined && !/^[A-Z]$/.test(a.letter)) {
      throw new Error(`${a.id}: the choice is not one capital letter.`);
    }
    const words = wordLines(a.words ?? '');
    if (a.letter === undefined && !words.length) {
      throw new Error(`${a.id} has neither a letter nor words.`);
    }
    out.push(`${a.id} r${a.rev}: ${a.letter ?? 'words'}`, ...words.map((l) => (l ? `> ${l}` : '>')));
  }
  return out.join('\n');
}

// In the order of the print's pieces.
const PIECES: Changed[] = ['question', 'options', 'recommendation', 'exact words', 'other words'];

/** Whether a committed answer may still go out: any difference from what he saw holds it back. */
export function checkAnswer(answer: Answer, seen: Seen, asks: Ask[]): Check {
  const found = asks.filter((a) => a.id === answer.id);
  const ask = found[0];
  if (!ask) {
    // Past the limit of closed asks an old one is no longer listed.
    const below = Number(answer.id.slice(4)) < Math.max(0, ...asks.map((a) => a.n));
    return { verdict: below ? 'closed' : 'gone' };
  }
  if (found.length > 1 || ask.state === 'unreadable') {
    return { verdict: 'unreadable' };
  }
  if (ask.state !== 'open') {
    return { verdict: 'closed' };
  }
  if (ask.rev !== answer.rev || ask.rev !== seen.rev) {
    return { verdict: 'changed', what: 'revision' };
  }
  const [now, then] = [ask.print.split('.'), seen.print.split('.')];
  const differs = PIECES.find((_p, i) => now[i] !== then[i]) ?? (ask.question !== seen.question ? 'question' : undefined);
  if (differs) {
    return { verdict: 'changed', what: differs };
  }
  if (answer.letter !== undefined) {
    const option = ask.options.find((o) => o.letter === answer.letter);
    if (!option) {
      return { verdict: 'no such option' };
    }
    return seen.option === undefined || option.words === seen.option ? { verdict: 'holds' } : { verdict: 'changed', what: 'options' };
  }
  return seen.option === undefined || ask.options.some((o) => o.words === seen.option) ? { verdict: 'holds' } : { verdict: 'changed', what: 'options' };
}
