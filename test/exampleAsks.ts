// The CEO's own example: fifteen open asks in their files, made up, each written so that a manager can answer it.

import * as fs from 'fs';
import * as path from 'path';

interface Made {
  short: string;
  question: string;
  why: string;
  /** "words. What it means"; the first is recommended unless `best` says another. Empty: an input. */
  options: string[];
  best?: number;
  action?: boolean;
  blocks?: boolean;
  reason?: string;
  waits: string;
  goesOn: string;
}

export const EXAMPLE: Made[] = [
  { short: 'where the help pages live', question: 'Where should the new help pages live?', why: 'The pages are written and cannot be published until they have a place.', blocks: true,
    options: ['A place of their own. You can correct a page the same day, without a new release of the product', 'Inside the product. One place to look after, but a correction waits for the next release', 'On the old site for now. Nothing to set up; customers keep finding two versions'], reason: 'corrections stop waiting for releases.', waits: 'Publishing the help pages.', goesOn: 'The work on the next release.' },
  { short: 'the release day', question: 'Which day should the next release go out?', why: 'The announcement needs a date this week.',
    options: ['Thursday. Two working days remain to put a fault right before the weekend', 'Monday. A full week ahead, but the team finishes over the weekend'], reason: 'a fault can be put right the next day.', waits: 'The announcement.', goesOn: 'The testing.' },
  { short: 'the image service\'s price', question: 'How much may the image service cost each month?', why: 'The free trial ends on 31 December.', blocks: true, best: 1,
    options: ['Up to 20 dollars. At today\'s use it would stop about the twentieth of each month', 'Up to 50 dollars. Covers today\'s use twice over'], reason: 'the lower sum runs out mid-month.', waits: 'Pictures on the product pages.', goesOn: 'Everything else.' },
  { short: 'the welcome message', question: 'What should the welcome message say to a new customer?', why: 'It is the first thing a customer reads, and it should sound like you.', options: [], waits: 'The first screen.', goesOn: 'The rest of the screen, with a stand-in text.' },
  { short: 'the store\'s new terms', question: 'Sign in to the store account and accept its new terms.', why: 'The store refuses new uploads until the account holder accepts them.', action: true, blocks: false,
    options: ['Done'], waits: 'The next upload.', goesOn: 'Building and testing.' },
  { short: 'the old test data', question: 'May the old test data be deleted?', why: 'It takes most of the disk, and nothing has read it since October.',
    options: ['Delete it. A copy stays in the archive for a year', 'Keep it. The disk needs replacing by March'], reason: 'the archive has a copy.', waits: 'The clean-up.', goesOn: 'Everything else.' },
  { short: 'the weekly report', question: 'Do we keep sending the weekly report?', why: 'It takes half a day each week to write.',
    options: ['Stop it. The panel shows the same figures whenever you look', 'Send it monthly. An hour a month, and a written record stays'], reason: 'nobody has replied to one since August.', waits: 'Nothing.', goesOn: 'All work.' },
  { short: 'the trial length', question: 'How long should a free trial last?', why: 'Sales asked for longer; support asks for shorter.', best: 1,
    options: ['30 days. More time to decide, and more help requests from people who never buy', '14 days. What most people use before they decide', '7 days. Quick decisions, but weekends eat half of it'], reason: 'most buyers decide within nine days.', waits: 'The new price page.', goesOn: 'The current 30 days.' },
  { short: 'the support address', question: 'Which address should customers write to for help?', why: 'Two addresses are in use, and replies get missed.',
    options: ['help@', 'support@'], reason: 'it is shorter to say on the phone.', waits: 'The printed card.', goesOn: 'Both addresses keep working.' },
  { short: 'a second tester', question: 'May we ask an outside tester to try the next release?', why: 'Our own team no longer sees what a new customer sees.',
    options: ['Yes, for two days. About 600 dollars, with a written list of what confused them', 'No. We rely on our own testing'], reason: 'the last outside test found nine faults.', waits: 'Booking the tester.', goesOn: 'Our own testing.' },
  { short: 'the logo colour', question: 'Which colour should the new logo use?', why: 'The designer needs one choice to finish the files.',
    options: ['Blue', 'Green'], reason: 'it reads better on dark screens.', waits: 'The final logo files.', goesOn: 'The layout work.' },
  { short: 'holiday cover', question: 'Who answers customers between 24 and 31 December?', why: 'The usual person is away that week.', options: [], waits: 'The automatic reply.', goesOn: 'Orders, which need nobody.' },
  { short: 'old accounts', question: 'What happens to accounts unused for two years?', why: 'We keep personal details we no longer need.',
    options: ['Warn, then delete. A message goes out, and the account is removed 30 days later', 'Keep them. We go on storing details nobody uses'], reason: 'less stored is less to lose.', waits: 'The privacy page.', goesOn: 'Everything else.' },
  { short: 'the second language', question: 'Which language comes after English?', why: 'Translation takes six weeks once it starts.',
    options: ['French. Our largest group of customers who write in another language', 'German. Fewer customers today, but larger orders'], reason: 'more of today\'s customers would use it.', waits: 'Booking the translator.', goesOn: 'The English pages.' },
  { short: 'the meeting note', question: 'May the notes of our planning meeting be shared with the whole team?', why: 'People ask what was decided.',
    options: ['Share them all. Everyone reads the same record', 'Share the decisions only. Names and sums stay with you'], best: 1, reason: 'the notes name salaries.', waits: 'The team note.', goesOn: 'The plan itself.' },
];

export function exampleFile(i: number, closed?: { at: string; answer: string }): string {
  const a = EXAMPLE[i];
  const input = !a.options.length;
  const letter = (n: number) => String.fromCharCode(65 + n);
  return [
    '---', 'kind: ask', `id: CEO-${i + 1}`, 'rev: 1', `type: ${input ? 'input' : a.action ? 'action' : 'decision'}`, `short: ${a.short}`, `state: ${closed ? 'answered' : 'open'}`,
    'request: none', `blocks: ${a.blocks ? 'yes' : 'no'}`, 'private: no', 'asked: 2026-12-21 09:00', ...(closed ? [`closed: ${closed.at}`] : []), '---', '',
    `# ${a.question}`, '', '## Why it matters', '', a.why, '', '## Options', '',
    ...(input ? ['Your own words.'] : a.options.map((o, n) => `- ${letter(n)}: ${a.action ? 'Done.' : o}${a.action || o.endsWith('.') ? '' : '.'}`)), '',
    '## Recommended', '', input ? 'Nothing.' : `${letter(a.best ?? 0)}: ${a.action ? 'only you can.' : a.reason}`, '',
    '## Waits for it', '', a.waits, '', '## Goes on without it', '', a.goesOn, '',
    ...(closed ? ['## Answer', '', closed.answer, ''] : []),
  ].join('\n');
}

export function writeExample(root: string): void {
  const put = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };
  put('.claude/roleopt.json', '{"roles":{"demo-cto":{}}}');
  put('board/BOARD.md', '# Board\n');
  EXAMPLE.forEach((_a, i) => put(`board/decisions/asks/CEO-${i + 1}.md`, exampleFile(i)));
}
