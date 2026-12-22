# Where each view's data comes from

The panel reads; it never writes. Each item it shows carries the file and line it came from, and the views link to
it. This page lists every source, the rule used to read it, and what the panel does when the source is missing or
does not match the rule. The code is in `src/data/`, which imports nothing from VS Code, so the unit tests run it
in plain Node against fixtures copied from the real formats (`test/fixtures/`).

## In the project

| Source | Read by | What is taken | When it is missing or odd |
|---|---|---|---|
| `.claude/roleopt.json` | `project.ts` | Each role key, its hand-over line (`hand_off_at`, 10 to 95) and its `oldtonew` skill name | Defaults (60 %, `<role>-oldtonew`), with a warning. A role key or skill name that is not a plain name (letters, digits, `.`, `_`, `-`) is not used, because Save types it after a `/`. |
| `.claude/atrio.json` | `project.ts` | The role prefix, the integration branch | The branch defaults to `main`. A branch name git could take as an option (a leading `-`, `..`, a space) is not used, `main` is read instead, and git is always called with `--end-of-options`. |
| `.claude/settings.json`, `.claude/settings.local.json` | `snapshot.ts` | Whether the role guard's hook is in the project settings, and whether `ATRIO_PY` is set | "No hook in the project settings." |
| `.claude/atrio/seats/<seat>.json` | `seats.ts` | Which session holds each seat (CTO, Architect, Team Lead seats) | "No seat file names a window for this role." Every reset button refuses and says why. |
| `skills/atrio/STANDARD.md` | `project.ts` | The standard's version, from its first heading | The header reads "ATRIO standard". |
| `board/BOARD.md` | `board.ts` | The "Decisions waiting" list (Needs you), the "Next for the CEO" (or "Next for you") list, the "Blocked" and "Risks" lists, the CEO's page | Needs you uses the next two sources. "Next for the CEO" lines show with no answer box: they say what comes to you next, not a question. A line folds under "Marked done by the CTO" only when it opens "Done:", "Recorded:", "Settled:" or "Closed:" and is one plain clause that names no CEO, need, wait, ask or coming day. Every other line stays in the list, whole; one that opens "Done:" and says more comes after the plain steps. Two lines are one only when their text is the same. |
| **So what**, when the ask gives no reason | `summary.ts` | When the ask states a reason outright ("because ...", "otherwise ...", "Why:", "So what:"), that is it. Else, in this order: its own brief's short version past its first sentence, else the first line of its Definition of Done (not once the brief is accepted); the backlog row of an item it names; the backlog row of the one item that a brief's "Decisions for the CEO" names in a sentence sharing four words in a row with the ask | *Not given*. The view names the record it was read from and links to its line. A brief the ask only names is shown by its title and gives no reason. An id inside a branch or file name does not count as naming a brief, and an accepted row gives no reason. |
| `board/briefs/<id>.md` | `board.ts` | Id, title, date, class, grant, accepted or not, consult or not, "Decisions for the CEO" | A frontmatter id that is not a plain name is replaced by the file name. Files are read newest last by the date in their name, up to 400. |
| `board/briefs/<id>.md`, its `items:` line | `workboard.ts` | The backlog items the brief says it does; each goes to the Board's In progress column | Without the line, a backlog row that says `(brief <id>)` or whose own words place it in one of the brief's lanes is moved, marked *carried*. |
| `board/briefs/<id>/lanes.md` | `board.ts` | Each lane's name and current state line | Where the file lists its lanes under "## Lanes", only those are lanes, and the file's title never is. Otherwise names come from the plan's list (`**G**`, `- **S, ...**`, `**Lane C**`) and from headings like `## Lane P: parked`. The state is the newer of the lane's line in the **last** "Lane state" section and its last `Lane X:` heading. A lane with neither says "no state line yet". |
| `board/BACKLOG.md` | `board.ts` | The ranked table rows (number, level, title, size); the ids under `**In flight:**` | Tables under an "awaiting rank" heading are left out. With an In flight list, a brief is in flight when it is on the list and not accepted; without one, when it is not accepted and, for a consult, not answered. |
| `docs/consults/<id>.md`, `<id>-<n>.md` | `board.ts` | Whether a consult has its answer on file | `<id>-tl-1.md` and the like answer a lane's question, not the consult. |
| `board/state/<role>.md` | `board.ts` | "Last event covered", "Work in flight", "Messages received", the open checklist, the CEO's page link | The role tab says "no state file". |
| Lines of `board/state/cto.md` worded as a wait on the CEO | `board.ts` | Needs you, marked *inferred* | Only present-tense wording counts ("Open for the CEO", "his evening list", "waits on him"). A history line can still match: the line number is shown so you can judge. |
| `git log` of the integration branch | `activity.ts` | Each commit of the last `activityHours`, classed by the files it adds or touches (brief, consult, plan, review with its verdict, merge, acceptance, decision, backlog, state, docs) | Only in a trusted folder. A commit that touches none of these is not drawn. |
| `git worktree list` | `snapshot.ts` | The worktrees and their branches | Shown relative to the project; one outside it by folder name only. |
| The CTO's roadmap plan JSON (`atrio.roadmapFile`, else `board/roadmap/plan.json`) | `timeline.ts`, `queue.ts` | Rows and milestones dated in the next five days; a plan counted in hours of running work is listed in its order, with no date, each step at its line (found by its `id`). Its `asOf` (the plan's age), its `lead`'s first sentence, its milestones' hours and its `spend` rows, quoted for the Timeline's Forecast | Without a plan, the Timeline has no plan section and its forecast is the board's alone. A step is matched to a lane only by a strong match of names (the same item number, the lane's name as the id or a part of it, "Lane X" in the label); two matches, or a step only the CEO can take, get none. |
| `board/BOARD.md`, "Spend against grant" and "Refreshed:" | `queue.ts` | Each row of the spend table, cells as written with their headers, and the board's refresh time for their age | Without the section, the forecast quotes the plan alone. |
| `board/briefs/<id>/lanes.md`, state lines for the Timeline | `board.ts`, `queue.ts` | Each lane's latest line, the date and time it opens with, and an earlier line of the same lane that records its merge; one state word from the line's words | A line no word fits says "state not read". A merge stays a merge when a later line tells of checks after it; "its code part MERGED" reads "part merged". |
| `board/BACKLOG.md`, for the Timeline's Next | `queue.ts` | The ranked rows in order, less those the Board has in progress, the first five; a clause holding "after" and what it waits for (an item, a brief, a lane, the tag), quoted | A row that states no such condition has none: nothing is inferred. |

## On the machine, outside the project

| Source | Read by | What is taken | Notes |
|---|---|---|---|
| `<claude config>/roleopt-state/<session>.json` (the gauge) | `gauge.ts` | The percentage, the hand-over mark and its time, the hooks seen (`prompt`, `post-tool`, `pre-compact`, `session-start`) and when, the last fault | A fault shows until a newer reading, unless its signature is still set (the gauge's own rule). Read on a poll, since the folder is outside the workspace. A role without a seat falls back to the newest gauge file with that role; a file's role is read once per change. |
| `<claude config>/projects/<slug>/<session>.jsonl` (transcripts) | `transcripts.ts` | The tail only (768 KB): the last messages, whether the window is working, the live sub-agent calls and their short descriptions | Off with `atrio.readTranscripts`. Nothing read leaves the machine. A cut or broken line is skipped. Calls made before a compaction are forgotten. |
| `<session>/subagents/*.jsonl` beside it | `transcripts.ts` | Whether a background worker or reviewer is still writing | A file quiet for longer than the active window counts as stopped. |

## Limits

- No file over 2 MB is read whole; larger files are read in part.
- git runs with a time-out and at most 300 commits.
- One refresh at a time; changes arriving during a refresh are coalesced into one more.
- Error text shown to you has your home and project folders taken out.
