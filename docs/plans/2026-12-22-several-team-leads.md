# Several Team Leads, by name

**Asked by:** the CEO, 2026-12-22: the CTO now works with more than one Team Lead; show them by name, with their own
workers and reviewers, under the one CTO and the one Architect.
**Class:** M. **Release:** with the hand-over steps (item 144), after 0.4.1.

## What exists today

Two kinds of extra Team Lead, and the panel must not mix them up.

| Kind | How it is recorded | What the panel does in 0.4 |
|---|---|---|
| **A named seat** in the same project, `tl-<name>` (atrio, `docs/seat-files.md`; backlog item 30, designed, not built) | A seat file, a state file, a gauge | Reads the seat. Its name must show wherever a Team Lead is named |
| **A sub-project's Team Lead**, in a repository of its own | A row in the board's "Sub-projects" table: the sub-project, its repository, its Team Lead's command. No seat file and no gauge | Shows nothing |

ATRIO itself runs two of the second kind now, each with live sub-agents that the CEO cannot see.

## What the panel shows

- **Organisation:** the CTO and the Architect once, then **Team Leads (3)**: each by name ("Team Lead", "Team Lead ·
  The benchmark"), with its state, its workers and reviewers, and its latest line. Its own tab, like any role.
- **Activity map:** one node per Team Lead under the CTO, each with its own workers and reviewers. The Architect is
  shared: every Team Lead may consult it directly (the CEO, 2026-12-22). A line is drawn where a record shows a consult.
- **Status bar:** the count of Team Leads at work, not a gauge for each.
- **One Team Lead:** nothing changes on screen.

## How it is read, and what is not claimed

- The table is the source; no project or repository name is written in the code. A project with no such table gets no
  such rows.
- The repository is looked for only as a folder beside the project's own, and by the exact name in the table. Not
  found: the row says "not on this machine".
- The window is the newest session of that folder that was started with the Team Lead's command. That is found by
  matching, so it is marked *inferred*.
- With no gauge there is no line, no hand-over and no cycle to show. Its context is shown in tokens from its own
  transcript, and the card says "no gauge in this window". The hand-over steps are not offered for it.
- Reading outside the open folder needs a trusted workspace and the transcripts setting, as for the roles.

## Lanes

1. **Read** (now): a new reader, `src/data/subprojects.ts`, its types, the snapshot, tests.
2. **Show** (after item 144's lane merges, since both change the role card, the sidebar and the role page): the cards,
   the tabs, the map, the status bar, README and CHANGELOG.

**Done when:** on ATRIO, all three Team Leads show by name, and the live sub-agents under each match their own files.

## The record of a consult

The CTO set the form on 2026-12-22 (atrio, `2026-12-22-sub-project-tls-consult-the-architect.md`): a question with the
id `<brief id>/<team lead>/<n>`, an answer with the id `<brief id>/architect/<n>` that names it. Lane 2 draws a Team
Lead's line to the Architect from those ids. The record is `board/consults/<brief id>-<n>.md` in the Team Lead's own
repository, cleaned for publication: no quotes of the CEO, no machine paths, nothing private. This work's brief is
`atrio-20261222-4`.

## For lane 2, from lane 1's findings

- **An answer must go to the Team Lead that asked,** should a Team Lead's own questions ever be shown (today all are the
  CTO's). A decision knows only the role kind, and an answer would go to
  plain `tl` (`src/controller.ts:221-235`, `media/common.js:486`, `src/data/types.ts:283`).
- A named seat keeps its name everywhere: `project.ts:140-145` (hyphens and long names), `snapshot.ts:174-194` (settings,
  label, and the gauge fallback that could pick another Team Lead's window), `activity.ts:58-106`, and the map in
  `media/main.js:113, 240-250, 301, 347`.
- Opening a sub-agent's transcript looks only in `roles`; it needs the sub-projects too. So does opening a state file
  that lies outside the project.
- A reviewer run as a general agent counts as "other". Take its kind from its title when the type says nothing, marked
  inferred.
- The README says that sibling folders are read, when, and what is not read.

## Sizing, 2026-12-22 (after the hand-over steps merged)

**Can anything be built before ATRIO 2.8.1? Yes, most of it.** 2.8.1 brings the first kind of extra Team Lead (a named
seat). The second kind (a sub-project's own Team Lead) works today: the built reader, run on ATRIO's live records, finds
both, with what each is doing, its context in tokens and its running sub-agent. Only named seats wait for 2.8.1.

Lane 2 is split, so that each part can ship or stop by itself. Sizes are estimates in tokens, central / buffered, from what
the hand-over steps' lanes measured (a large worker 12M, a fix round 1.4M to 8M, a review 0.4M to 2.8M).

| Part | What | Size | When |
|---|---|---|---|
| **A. Land the reader** | Merge main in (one conflict, `src/data/snapshot.ts`); a fresh review of the fix round `4bcf055`; it reaches main with nothing on screen yet | 2.5M / 4M | first |
| **B. Show them** | The Organisation list ("Team Leads (3)"), a tab for each, their sub-agents' transcripts opening, the status bar's count, README and CHANGELOG | 14M / 21M | after A, and after the CEO page (pull request 13), which changes the same view files |
| **C. The map** | One node per Team Lead under the CTO, each with its workers and reviewers | 7M / 11M | after B, only if the CEO misses it there |
| **D. Named seats** | The plain `tl` never shows another Team Lead's window; names with hyphens or over 16 characters are read; the name everywhere | 2M / 3M | before ATRIO opens its first named seat |
| The Team Lead's window | For A and B | 5M / 7M | |

**Recommended: A and B now, about 21M / 32M; D before 2.8.1's own live proof; C held.**

- **D, corrected.** An earlier note here said that an answer could reach the wrong Team Lead. It cannot: every question the
  panel shows is addressed to the CTO. What is left is small: with no seat file for `tl`, the panel takes the role's newest
  gauge state, which could be another Team Lead's window; and `seatKind` skips names with a hyphen or over 16 characters.
- **Held: lines to the Architect.** They need consult records with the ids agreed on 2026-12-22, and there are too few yet
  to draw from.
- **Speed: no added cost seen.** A whole reading of ATRIO's records took 3.1 to 3.4 s with the reader and 3.2 to 4.2 s on main
  without it (three runs each, side by side, on one busy machine). A reading of over 3 s is slow by itself; that is main's
  own matter, for a later release.

## Part A: what changes before it lands (after the review of `4bcf055`)

The review passed the reader with minors. It lands on top of part D (`design/0.6.0-named-seats`), with these changes only:

1. **An older window is never passed off as the live one.** When another session of the folder was written later than the
   quiet one chosen, the row's reason and its status say so: another window is active there, and it is not known whose. The
   reason says "found", not "typed latest".
2. **The search from the end of a transcript goes.** It found nothing on real records that the search from the start did
   not, and what it found was later lost. The reason then reads: the command was not found in the part that was read.
3. **No messages in the snapshot.** The reader keeps what the plan names: activity, sub-agents, context, the latest line,
   the state file's lists. The window's messages are dropped before the snapshot, which is also the extension's API.
4. **One window, one row.** A row that names the project's own folder is refused with a reason; a second row with the same
   folder and command says that it is the same window as the first.
5. **One bad row does not take the others with it.** Each row is read by itself, with its own warning.
6. **The pattern for web addresses** has a limit on the length of its scheme, so a long word cannot slow a reading.
7. **README:** one sentence on what is read in sibling folders, when, and what is not.

Tests: each change; and the five gaps the review found: another folder's active session, the early stop, the five-session
limit, cutting the known folders, a partial first line.

## For part B, from the review of `082a5a4`

First, in the reader, before a screen shows it:

- A Team Lead that waits on a working sub-agent keeps its own latest line; "another window is active" stands beside it.
- A test that only a **later** session raises that doubt: add an older one to the case of a window alone.
- Two windows started with the same command: say so, in place of "not known whose".
- A repeated folder and command is one Team Lead, whether or not a window was found. Two rows that find one session are
  one too, and the row whose command was typed later has the window. The project's own folder is compared by its real path.

Filed: the scheme-limit test needs a longer word to prove anything; small dead code in `subprojects.ts`.

**Speed, not this reader's:** a whole reading can take over 15 s after a branch moves, because `isReport` in
`src/data/activity.ts` runs one `git show` for each commit of a lane file, one after another. One call for all of them would
do. It is a lane of its own.

## Part B, the lane (2026-12-22)

**Class:** standard. One worker, one lane, on `design/0.6.0-tls-screens`, from `9b83bac`. The brief's ruling of 2026-12-22 puts it
in ATRIO v2.8, not 2.8.1.

**Order:** first the four reader points under "For part B", with their tests, as a commit of their own; then the screens.

**Done when:**

1. With more than one Team Lead, the Organisation list groups them under "Team Leads (n)", each by name, with its state, its
   workers and reviewers, and its latest line. The CTO and the Architect show once.
2. Each Team Lead opens in its own tab. A sub-project's tab says "no gauge in this window", gives its context in tokens, and
   marks its window *inferred*. It offers no hand-over steps and no text to send. One not on this machine says so.
3. The transcripts of its sub-agents open, and so does its state file. A path is opened only if the snapshot itself holds it:
   a message from the view cannot name another file. An untrusted workspace, or the transcripts setting off, reads nothing
   outside the project.
4. A reviewer run as a general agent is counted as a reviewer when its title says so, marked *inferred*.
5. The status bar gives the count of Team Leads at work, when there is more than one.
6. With one Team Lead and no sub-projects, every screen is as it was: a test compares them.
7. README, CHANGELOG and `docs/data-sources.md` say what is read outside the project, when, and what is not.
8. `npm test` and `npm run test:integration` pass, and the TL has looked at the screens.

**Held back:** the activity map (part C), lines to the Architect, any answer sent to a Team Lead other than through today's path,
and the speed of `isReport`.

## Filed after part B's review

- A Team Lead whose command is typed by mistake in another's window, before that one's own, is listed as "the same window" and not
  counted, though its own window is still there. Search again for it, leaving that session out.
- A title such as "fixes after fresh review" counts as a review. No real title seen does this.
- On the map, a Team Lead's reading and state can run past the node's box. This is older than part B.
- The comparison for one Team Lead does not cover the 2.7 gauge, a project with no seats, or what a press sends.
