# Reviews of the first build

Two fresh reviewers read the build, each with no part in writing it (STANDARD §6, run by hand as `docs/build-plan.md`
explains): reviewer D read lane D (the data readers); reviewer V+A read lanes V and A (the views and the actions).
Both returned **FAIL**. This page lists what they found and what became of each finding. Lane T (tests and package)
was checked by the suites themselves and by the fixes below each adding a test.

## Reviewer D, the data readers: FAIL

**Must fix.**

| Finding | Fixed by | Test |
|---|---|---|
| The integration branch from `.claude/atrio.json` reached `git log` as an argument, so a name like `--output=<file>` made git write a file. | Plain branch names only (`safeBranch`), `main` otherwise; `--end-of-options` before the branch in every call. | unit "git is never run with an option for a branch, and no file is written" |
| A gauge fault, once written, showed for ever: the panel did not apply the gauge's own rule that a newer good reading resolves it. | `openFault` follows the gauge: a fault stands while its signature is set or no reading is newer. | unit "a gauge fault stands until a newer reading" |

**Should fix.**

| Finding | Outcome |
|---|---|
| Needs you took lines from the history bullets of the CTO's state ("for his go" in a report already given). | Narrowed to present-tense wording; such lines stay marked *inferred* with their line. A history line can still match; stated in `docs/data-sources.md`. |
| Lane files use more formats than the reader knew (`1. **G** and **I**` under "Order", `- **I:**` state lines, `## Lane P: parked` headings), and the first "Lane state" section was read, not the last. | All three formats read; the last state section wins; a `Lane X:` heading newer than the state line wins. Checked against the real board. Unit "lane files in the formats the repository uses". |
| Briefs in flight disagreed with the backlog's own **In flight** list (an answered consult the CTO still lists; old unaccepted briefs that are parked). | The backlog's list decides when it exists. Unit "the backlog's own in-flight list". |
| The brief id from frontmatter named a folder, unchecked. | Plain ids only, else the file name. Unit "a brief id from the frontmatter that could leave the briefs folder". |
| The gauge folder holds every session on the machine and was re-read on every poll. | A file's role is read once per change. |

**Nits fixed:** a wrapped "Last event covered" line is joined; briefs are kept newest by the date in their name;
`<id>-tl-1.md` no longer counts as a consult's answer; a worktree outside the project shows by name, never as a
machine path; "booting again" said a compaction happened when any session start was seen, now "booting" with the
three causes named. **Checked, not a finding:** a merge commit is classed as Merged before anything else.

## Reviewer V+A, the views and actions: FAIL

**Must fix.**

| Finding | Fixed by | Test |
|---|---|---|
| Text typed into a terminal could carry a line break, which a terminal takes as Enter, so the panel could send for the CEO. A cloned project's `roleopt.json` could set the `oldtonew` name to such text, and an untrusted folder could type at all. | Text with any control character, and any text in an untrusted folder, goes by the clipboard only. Role keys and `oldtonew` must be plain skill names. | host "the delivery guards", "an untrusted folder"; unit "roleopt.json" |
| Safe reset counted any new session as the compaction, so a resumed window read as reset. | Recorded only on a pre-compact hook at or after the send, a session start after it, and the hand-over mark cleared. | host "Safe reset" (a resume stays *waiting*) |

**Should fix, all done:** the whole text is shown for confirmation when the pick list had to cut it; the Safe reset
gate reads fresh data and checks again after its warning; a 60-second watch runs while a step waits, so *not
recorded* appears without a file change; a webview that reloads asks for its data again; redraws keep focus,
selection and typed drafts, and a draft is cleared only when the step record shows it sent; lanes are drawn in the
sidebar; the Claude Code link is built with `Uri.from`, so `&` or `#` in the text cannot split it (still to be seen in
a real VS Code: `docs/windows-check.md` step 6); `claude -p` runs from the temp folder, not the project, and names the
Windows `.cmd` cause; the path and command settings are restricted in untrusted folders and machine-overridable; the
sidebar view shows only for an ATRIO project; the settings' descriptions match what the code does.

**Nits:** the status bar tooltip printed `**` literally (fixed); the main panel echoed its tab back (fixed); the
sidebar's message handlers piled up on each re-show (fixed); error text could carry a home path (fixed); the summary
process is killed on shutdown (fixed). **Left:** the poll re-reads git history every 10 seconds while visible; it is
bounded (300 commits, a time-out) and a candidate for a cache keyed on `HEAD` if it shows in a profile. UNC paths
(`\\server\share`) for the project are untested.

## Not reviewed by a second pass

The fixes above were checked by their tests and by reading the real board, not by a third reviewer. The CTO may want
one before any of this reaches `main`.

# Reviews of 0.3.0

## The Board and Timeline readers (`design/board-lanes-and-plan`, head 0ff81db): PASS-WITH-MINORS

A fresh reviewer read the branch against `main`, ran the suites (`64 passing`, `1 pending` in the host suite;
`100 passing` in the unit suite) and ran the branch's readers against ATRIO's own board, with LF and CRLF line ends:
eleven lanes of brief `atrio-20261216-2`, each with its latest line; three "Next for the CEO" lines at BOARD.md 12 to
14; twenty plan steps in hours.

**Must fix:** none.

| Should fix | Outcome |
|---|---|
| A lane named by a number ("Lane 2", standing for a brief) pulled backlog row #2 into In progress as *carried*. | To the data lane of 0.3.0. |
| In a lane file with no "## Lanes" list, another brief's lane named in passing ("Lane P (brief 2) rebases onto it") became a lane of this brief. | To the data lane of 0.3.0. |
| `docs/data-sources.md` and the README did not name the new sources. | `docs/data-sources.md` updated; the README in the 0.3.0 pass. |

**Nice to have, taken:** a state of "blocked/held" no longer stripped as a path (data lane); the sidebar's "Next for
you" line gets its link style (views lane). **Filed, not taken:** the plan list's cap of 40 steps and its note when a
plan has no steps; a plan outside the folder linked with `../`; a lane state cut from prose not marked *inferred*.

**Not checked by the reviewer:** a real VS Code window and the integration suite; both run on the merged 0.3.0.

## The data lane (`design/0.3.0-data`): FAIL, then PASS-WITH-MINORS

A fresh reviewer read items A1 to A4, the base review's fixes and the Definitions fix, ran the suites and ran the
readers on ATRIO's own board and on inputs built to break the fold.

**First verdict, FAIL at 24f34b7.**

| Must fix | Fixed by |
|---|---|
| A sentence that itself named the brief was folded into the brief's card even when it asked something else, so a real question hid behind **Also in** and the count was one short. | Fold only on a word match with the decision (6d7c4e1). |
| A lane state cut at its length limit left a cut path ("board/reviews/is…") that read as "in review": on ATRIO's board brief `atrio-20261216-2` and eleven of its cards showed a false stage. | A token ending in "…" is a path (354f400); all cards match the base again. |

Should fix, all done: ATRIO's lane-line form "`issue/...`, backlog item 83" ties the lane to the item (d503471); a
backticked placeholder as a glossary term keeps it (562379e); a finished foreground sub-agent no longer reads as
supervising (2ac0cdd); a placeholder in a state line keeps its brackets (7d851d1).

**Re-review, PASS-WITH-MINORS at 7d851d1**, with one should-fix on a rule the TL had accepted: a sentence naming the
brief and asking something new without "?" or "whether" still folded. The TL turned the rule round so it fails safe:
a pointer folds only when it says nothing but "a question waits" (21631db), and an ask after the pointer clause is
listed too (f15b13f), and so is an ask written before it (cce1bd8, the reviewer's own prescribed fix, merged on its tests).

## The views lane (`design/0.3.0-views`): PASS-WITH-MINORS

A fresh reviewer read items A5 to A9 with a DOM probe of its own and adversarial record text: no markup node reached
the page; the counts agree across sidebar, CEO page and tooltip; no Message control where a role has no window, and
the controller refuses it too.

| Should fix | Outcome |
|---|---|
| The joined ": - a - b" list form split date ranges, code and trailing prose into false items. | Dropped (3321865): only lists written one item per line render. |
| A list in line form ran on past its end, taking a closing paragraph or a second heading into the last item. | Fixed (4bbaf12). |
| The guard's state was colour-only and hover-only. | A word ("Role guard on") and keyboard focus (6db448c). |

Nice to have, taken: a malformed **Also in** entry is skipped (1e88227); a quoted path with a space is hidden whole
(1532959). **Re-check, PASS-WITH-MINORS at 1532959**, with one condition on the plan: the list renderer draws nothing
on today's records, whose line breaks the data layer folds. The TL kept it and recorded why in the plan. The host test
that failed once in the worker's run did not fail in eighteen runs on the head and the base; its 400 ms wait is filed.

## Reviews of 0.4.0

Each lane had a fresh reviewer, checked against ATRIO's live records on this machine. A fix round was reviewed again
by a fresh reviewer.

| Lane | Rounds | Verdicts |
|---|---|---|
| Truth (sub-agents seen, In flight, acceptance, the Timeline note) | 2, then a last fix | FAIL (a finished worker shown as running when its end names only its task), PASS-WITH-MINORS |
| V27 (ATRIO v2.7's gauge) | 2, then a last fix | FAIL (a role shown "booting" for hours), PASS-WITH-MINORS |
| Agents (sub-agents in the Team Lead's tab) | 2 | FAIL (how a sub-agent ended was never found in a growing transcript; a percent shown), PASS-WITH-MINORS |
| Queue (the Timeline as the queue) | 3 | FAIL (the lane being built was dropped; an earlier merge hid a later failure), PASS-WITH-MINORS, PASS-WITH-MINORS |
| Flaky host tests | 1 | PASS-WITH-MINORS |

What each minor was, and what is filed for 0.5.0, is in `docs/plans/2026-12-18-0.4.0-v2.7.md`.

## Reviews of 0.4.1

| Change | Rounds | Verdicts |
|---|---|---|
| Machine paths out of the snapshot (pull request 12) | 1 | PASS-WITH-MINORS |
| Lanes: the latest line by its time, folding only on an explicit finish | 4 | PASS-WITH-MINORS on the order; FAIL (an open lane could fold on words after "signed"); FAIL (a listed lane with a note after its name was missing); PASS-WITH-MINORS |

Filed: a few rare wordings still fold a lane ("done (build); review next.", "folded into Lane B for its text; the code
part goes on here."), and a later "waits for" after a merge keeps a finished lane open.

## Reviews of the hand-over steps (compact-roleopt)

| Head | Verdict |
|---|---|
| `587f756` | FAIL |
| `134bb50` | FAIL (work listed under sub-headings read as nothing in flight) |
| `27c4c72` | FAIL (after a refusal, the window's buttons stayed locked until the notification was closed) |
| `6c2ac72` | PASS-WITH-MINORS (a slow process id could let another terminal be matched by its name; fixed next) |
| `75fe882` | PASS-WITH-MINORS |

What is filed is at the end of `docs/plans/2026-12-22-hand-over-steps.md`.

## Reviews of the CEO page (pull request 13 and its fix round)

| Head | Verdict |
|---|---|
| `8f5edf0` | FAIL (steps could be hidden or merged, a decision's words dropped) |
| `ee96168` | FAIL (an answered question counted as waiting; an item named in passing given as the reason) |
| `39e8532` | FAIL (with no list of decisions on the board, the panel said that nothing waits) |
| `cc2d0f4` | PASS-WITH-MINORS |

What is filed is at the end of `docs/plans/2026-12-22-ceo-page-fix-round.md`.

## Reviews of the named seats

| Head | Verdict |
|---|---|
| `d57705e` | FAIL (with no named seat file in the open folder, "Team Lead" still showed a named one's window) |
| `9c34f2f` | PASS-WITH-MINORS |

## Reviews of the reader of sub-projects' Team Leads

| Head | Verdict |
|---|---|
| `4bcf055` | PASS-WITH-MINORS |
| `082a5a4` | PASS-WITH-MINORS |

What is filed is at the end of `docs/plans/2026-12-22-several-team-leads.md`.

## Reviews of the screens for several Team Leads

| Head | Verdict |
|---|---|
| `9426bf3` | FAIL, by reading (a sub-agent's definition linked to the wrong project's file; the count said that none was at work when nothing had been read) |
| `ae11d02` | PASS-WITH-MINORS, by reading |
| `cd453fc` | PASS-WITH-MINORS, run on Windows: 19 of 20 faults put in on purpose were caught, and the last has a test now |

What is filed is at the end of `docs/plans/2026-12-22-several-team-leads.md`.

## Reviews of 0.8.0: the list of asks, the page of a request, fewer git starts

These commits were joined into one before publishing.

| Head | What | Verdict |
|---|---|---|
| `7878210` | The reader of asks and requests | FAIL (an answer could go out for a question whose exact words had changed; private words shown on an oddly written key) |
| `b1a7a2b` | The same, after its fixes | FAIL (text that fitted no part was dropped without a word) |
| `b6660fc` | The faster answer box | PASS-WITH-MINORS |
| `6a32653` | The list, Commit and Submit | FAIL (words typed under one question could be committed to a changed one; a second Submit left the first message behind) |
| `31c23e2` | The list, after its fixes | FAIL (the box said that an answer in the message was not in it; one question could hide another) |
| `31c23e2` | The page of a request | FAIL (a worker did not lead to its request; a worker could be tied by position to a wrong lane) |
| `23a0c6e` | Both, after their fixes | PASS-WITH-MINORS |
| `35e4a41` | Small mends: the newest line of a lane, options in whole sentences | PASS-WITH-MINORS |
| `8af21a0` | The same, after its fixes | PASS |
| `421758d` | The public texts | FAIL (an answer on the board's bullets was said to wait for its record, but showed as gone; what a project needs was not said); corrected |
| `bbf757d` | A bullet taken off the board counts as recorded | PASS-WITH-MINORS |
| `23e025e` | Fewer git starts | FAIL ("committed and pushed" could stand after it had stopped being true; a crashed git was kept as an answer) |
| `d027d02` | The same, after its fixes | PASS-WITH-MINORS; its first three points were mended after it |

## Reviews of 0.9.0: what moved since the last look

Each by a fresh reviewer who ran the code. These commits were joined into one before publishing.

| Head | What | Verdict |
|---|---|---|
| `eba95de` | The marks and the dropped line in the views | FAIL (an opened line kept the words of an ask that turned private) |
| `72abc6f` | The same, after its fixes | FAIL (still so for one outside the newest thirty closed asks); after it a view keeps no words of a dropped ask at all |
| `4d7a0b4` | What is remembered, and the repairs | FAIL (a reopened ask was not counted after the move from bullets to files; past 500 closed asks an old answer could go out; an answered question could hide an open one) |
| `ed8b3f9` | Both, joined | FAIL (a mark that no press took off; an answer given during a reading could go out for a reopened ask); after it the marks are only for asks in files |
| `2194de5` | The whole, after its fixes | PASS-WITH-MINORS, with 720 random steps: every open ask was listed and counted |

What is filed is at the end of `docs/plans/2026-12-27-0.9.0-live-decisions.md`.
