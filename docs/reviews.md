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
