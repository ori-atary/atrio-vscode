# ATRIO for VS Code

**Status: experimental, version 0.5.0.** Not on the Marketplace. Install the `.vsix` by hand (below).

![The activity map: the organisation as nodes, one line per direction between two roles, and the moves of the last two days listed under it](docs/images/map-wide-dark.png)

**Works with:** the [ATRIO Standard](https://github.com/ori-atary/atrio) 2.7, and 2.6. The panel only reads ATRIO's records
(the board, the role state files, the seat files and the gauge's state), so it lives in its own repo. CI reads a
fresh checkout of ATRIO main every day with the panel's own readers (`tools/check-atrio.js`) and fails when a format
it depends on changes.

The panel shows the CEO of an ATRIO organisation where things stand, in one place inside VS Code, and puts a few
well-defined steps one click away. It reads the project's records and the gauge's state on this machine. It writes
no file, holds no seat, and sends nothing to a role window by itself: every text it prepares is typed or copied for
you, and you press Enter or Send.

It is the five-day, one-project view. Portfolio views and long-range planning belong to a separate, fuller control
panel, and this one does not try to be it.

## What it shows

**The sidebar** (the ATRIO trio in the activity bar) is the short version: each list shows its first four items
with a count, such as **4 of 6**, and the count opens the full list in a tab. Its head has **Map**, **Board**, a
refresh button and **?** for help.

- **Needs you.** Two groups, each counted, and the headline names both ("0 decisions · 3 next steps"):
  **Decisions** waiting for your answer and **Your next steps**, the "Next for the CEO" list of your page on the board
  (`board/BOARD.md`), which come to you next and have no answer box. Every line there is shown,
  whole; one that opens "Done:" comes after the plain steps, since it can still leave you something. A step's own
  "So what:" is shown as its reason, in its words; a step without one shows, in grey, the words of the one backlog
  item it names. Only the "Decisions waiting" list of your page is counted as waiting, in the page's first sentence,
  the tab, the headline and the status bar. The "Decisions for the CEO" of each brief in flight and the lines of the
  CTO's state worded as a wait on you (marked *inferred*) come after it, under **Named in a brief or a state file:
  may come later, or be answered already**: you can answer them, but no button is marked as the one to press.
  "None open." gives no card. Where your board keeps no "Decisions waiting" list, the page, the sidebar and the
  tooltip say so and give the number of questions named elsewhere; where the list is empty, they say that none waits
  and still give that number. Each group shows its first twelve and says how many it leaves out. A state line that asks a brief's own question is not a second card: it shows on the brief's card
  under **Also in**, with a link to its line. It folds only when it names the brief and its words match the decision,
  or when it says nothing but "a question waits"; anything else stays its own item. An inferred item takes the named
  brief's feature and effect, and its options when it matches one of the brief's decisions. Each is a short summary:
  the feature and its effect on top (the brief's one-line outcome and its short version), then **What**, **So what** and **Now what**, with the options as
  buttons and, on a decision from the board's list, the recommended one marked. A sentence that opens "Default:" or
  "Recommended:" is never taken for the question. A part cut from the record's words rather than read from a labelled field
  is named under **Details**, with the record's full text. When a decision states no reason ("because ..."), **So what** is read from its
  brief (the short version, else the first line of the Definition of Done), from a backlog item the question's own
  sentence names, or from one a brief ties to it in the same words, and
  says so with a link; when those say nothing either, it reads *Not given*, with **Ask why** to start that answer. Other words of the
  decision are quoted after *The record adds*.
  Pick an option or type your own words under the question: you see the whole text, quoting the question and its record, before it goes to the window that asked.
  In the sidebar each decision is one line, its feature and effect, until you open it. One is open at a time:
  opening one folds the others, and the panel remembers which you opened. The CEO page shows them all.
- **Glossary.** Where the project keeps one (`board/GLOSSARY.md` or `docs/glossary.md`), and from the Definitions of
  the briefs in flight, each term is underlined where a decision uses it, with its meaning on hover, and listed on
  the CEO page. The panel reads it and never writes it.
- **Organisation.** The CTO, the Architect and each Team Lead seat, each with its context gauge against its hand-over
  line, what it is doing (working, supervising its live workers and reviewers, draining its sub-agents, idle with
  nothing open, past the short-step line, handed over, compacting, booting, gauge fault, no reading), and one set
  of buttons, [compact-roleopt](#compact-roleopt-the-three-steps). In the sidebar the set shows by itself when a
  role nears its notice line, has handed over or has a step done; otherwise the link **compact-roleopt** opens it,
  and sends nothing. With no seat file on this machine the roles are one line each, with no buttons.
  The panel reads both gauges and says on the role's tab which one a seat runs:
  - **The ATRIO 2.7 gauge** names its lines as amounts of tokens, never percents: the short-step line, the
    hand-over line, the compaction point and the auto-compact setting. The bar's marks are those lines, named on
    hover with their tokens (for example *the hand-over line: 330,000 tokens*), and the reading is in tokens. The
    role's word comes from the gauge's own cycle (working, past the short-step line, at the hand-over line, handed
    over, compacting, booting), and its tab lists the cycle's last moves with their times. A boot the gauge never saw
    end (roles do not log it while ATRIO's boot gate is off) is not shown as booting for hours: after 15 minutes, or
    once the window has gone quiet, the role takes its word from its transcript and says *booted at 17:49 (7 h ago);
    the gauge has no record of the boot ending*. A Team Lead past the short-step line with live sub-agents reads
    *draining 2 sub-agents*.
  - **The earlier gauge** (ATRIO 2.6) is shown as before: percent lines from the project's `roleopt.json`, your own
    line for high-volume work (`atrio.heavyWorkAt`, 55 % by default), and a line under the bar once a reading passes
    one, such as *Past 55%: start no high-volume task*.
  A role that has handed over reads *Handed over at 22:57; the compaction comes next*, never "hand over".
  Under each role with live sub-agents, a line such as *1 worker, 1 reviewer running*: one click opens the role's
  tab on its **Sub-agents** section; **list** shows them here, each with its kind, lane and latest step, and a row
  opens the sub-agent's own transcript, read-only. The section on the role's tab has a card per live sub-agent: its
  lane and brief (inferred, and marked so), model, how long it has run, when it last wrote, its latest step (a tool
  call in its own short description, a file by its name, never a command or a path) and the context it holds against
  the cap its definition in `.claude/agents/` declares (`autoCompactWindow`); with none declared it shows tokens only
  and says so. Those that ended today fold under **Ended today**, each with how it ended. The prompt a sub-agent was
  given is never shown. A general agent counts as a reviewer when its title says it reviews, marked *inferred*.
  With more than one Team Lead, they are grouped under **Team Leads (3)**, each by name; the CTO and the Architect show
  once. A named seat reads **Team Lead (backend)**. A sub-project's, from a row of the board's "Sub-projects" table,
  reads **Team Lead · <name>**: its activity, its latest line, its context in tokens by its own transcript, *no gauge
  in this window*, and its window marked *inferred*. Its tab has its sub-agents, whose transcripts open, and its state
  file, both read-only. One whose folder is not beside the project says that it is not on this machine. A row that names
  the project's own folder, repeats another's folder and command, or finds another's window, is named under the list with
  that reason and is not counted.
- **In flight.** The first four briefs in flight (the backlog's own "In flight" list when it keeps one), each with
  its lanes and their latest state line. Click one to see it on the Board. The count opens the Board.
- **Backlog.** The first four items of the Board's Backlog column, in rank order, so an item whose brief is in
  progress counts there and not here. Click one to open the Board on its card, opened and marked. The count opens
  the Board.

**The editor tabs:**

- **Activity map.** The CEO, the CTO, the Architect, the Team Lead, workers and reviewers as nodes, and the recorded
  moves of the last 24 hours, by default (a brief, a consult, a plan, a review, a merge, an acceptance, a decision) as lines
  between them: one line per direction, with the move's number on it, or `×N` when it carries several. The list
  under the map holds every move, newest first, including a role's moves inside its own records. Hover for one or
  two sentences; click a move for the record, opened at its line, or a `×N` line for its moves. An optional, opt-in
  summary by a model call is offered per event (see the settings).
- **Timeline.** The queue of work, top to bottom, every row linked to the line it was read from. *In progress*:
  each brief on the backlog's In flight list, then its open lanes, each with one
  state word read from its latest state line (merged, part merged, in review, built, being built, fix round, not yet
  opened, done, folded, signed, accepted, or "state not read" where no word fits) and the date that line carries.
  A lane folds away as finished only where a line states it (opening with "merged", "done" or "folded into Lane X",
  or saying "MERGED at <commit>") and nothing as new or newer says otherwise; in doubt it stays listed. *Next*: the
  backlog's ranked rows in rank, the first five not in progress, with any "after ..." condition quoted from the row.
  *The CTO's plan* (`board/roadmap/plan.json`, or the file `atrio.roadmapFile` names): its steps in order with its
  age ("as of 2026-12-17, 2 days ago"); a step reads "done per the board" only where its id or label names the same
  item or lane as a merged lane or a done item, marked *matched by name (inferred)*; lanes at work that no step names
  are listed under it, and one line says when the plan is older than the newest merge. *Forecast*: only the CTO's own
  numbers, quoted as written with their age (the plan's lead, its milestones' hours, its spend rows, the board's
  spend table): the panel adds no estimate and never turns hours of work into dates. Below, the next five days are
  drawn only when a record dates something in them; otherwise one sentence says so.
  ![The Timeline as the queue on the sample project: a brief's lanes in progress with their state and date, then the backlog next in rank; the sample keeps no plan, so its forecast says none is given](docs/images/timeline-light.png)
- **One tab per role.** Its gauge, its state file's in-flight lines and open checklist, its last messages (from its
  transcript, on this machine only), its workers and reviewers, its compact-roleopt set, and the steps you sent it with their outcome.
- **Board.** Three columns, **Backlog**, **In progress** and **Done**, each scrolling on its own, with a filter by
  id or words. Each column has its own order, kept when you come back: **Priority** (the sidebar's order, the
  default), **Newest created**, **Latest finished** (Done only), **Largest estimate** and **Most tokens used**. The
  two by tokens show only when that column's records carry an estimate or a measured cost as a plain number; ATRIO's
  backlog template has those columns, and a backlog without them offers neither. A closed card is two lines: the task's
  id, its level, its size and its stage in the work cycle (ranked, briefed, in flight, in review, blocked, held,
  reported, accepted; the column's usual stage is left off), then its title. Open a card for its dates and details:
  **Given** is the backlog's estimate and **Took** the measured cost the CTO wrote at acceptance, both in tokens (or
  the unit the installation profile names), never hours, and the calendar days from the brief to its acceptance, or
  to today while it is open. ATRIO 2.6 records no date on a backlog line, so a date the panel took from git is
  marked *git*. Each row links to its brief, its lane file, its report and its backlog line. The Board only reads.
  A backlog row is one card. It is tied to a brief only when the record says that brief does it: a **Brief** column,
  `(brief <id>)` in the row, or the brief naming the item (`backlog: [74]` in its frontmatter, or "backlog item 74"
  in its title). A brief id the row only mentions, such as the brief a finding came from, moves nothing. A brief
  that names no row is a card of its own. When the Backlog column is empty, it says why.
- **The CEO page.** One sentence on what waits for you, then every decision in full (the board's list first, then
  those a brief or a state file names) and your next steps, the lines the CTO marked done
  after them, in sight; how things stand (the briefs in flight with their lanes finished, what is blocked,
  the risks); the project's glossary, folded; and a link to the page the CTO keeps for you, on record in
  `board/BOARD.md` or the CTO's state file.
- **Help.** Short answers to common questions, a few tips, and buttons to report a bug or ask for help in this
  extension's GitHub issues. **Copy details for a report** copies the versions and the system only, never a path or
  a project's name.

![A role's tab next to the sidebar: its gauge, its buttons, its last messages and its state file](docs/images/role-cto-dark.png)

The pictures show a sample project, not a real organisation.

**The status bar** shows each role's gauge and the role guard's state; click it to open the panel. With more than one
Team Lead it also says how many are at work, and of how many that is not known (**1 of 3 TLs at work, 1 not known**); a sub-project's Team Lead has no entry of its own
there, and is listed in its tooltip.

Every item names the file and line it came from. A view with no record says so; nothing is drawn from data that
does not exist.

With more than one ATRIO project in the window (a multi-root workspace), the panel shows one, names it at the top
of the sidebar and offers **Switch** (or **ATRIO: Choose the ATRIO project**); the choice is kept for the folder.

Where the board has a "Sub-projects" table, the panel also reads in the folder beside the project's own that a row
names, only in a trusted folder with `atrio.readTranscripts` on: its `board/state/tl.md`, its `.claude/agents`
definitions and Claude Code's transcripts of the sessions that ran there. It reads no other file of it, follows no link
out of it. Of those windows' text it keeps each one's latest line, and the title and latest step of each of its
sub-agents. A sub-project's Team Lead has no gauge: the panel offers it no hand-over steps and prepares no text for it,
and its window is inferred.

## compact-roleopt: the three steps

Each role has one set of three steps, in order. A step can be pressed only when the one before it is done, and a step
is ticked only on a record, worked out again at every refresh, so the ticks are the same after a reload. You can start
whenever you like. The panel sends nothing by itself: you confirm each step.

| Step | Sends | Ticked when | If that cannot be read |
|---|---|---|---|
| 1 Prepare to reset (after a yes-or-no box) | The gauge's own notice (the short-step line on ATRIO 2.7); a Team Lead's also asks it to start no new worker or reviewer | The window's transcript shows the notice and a turn of the role's ending after it (a usage-limit or API error line is not one), or the gauge gave its own notice. With only a hand-over on record it reads *Not needed* | With transcripts off or not found, or the notice older than what is read, the panel says so and takes your word: **It answered: confirm**. The tick reads *confirmed by you* |
| 2 Save before reset | `/<role>-oldtonew` | The gauge records the hand-over, and git shows the role's state file committed and pushed | It says which is missing and what to ask the role. Where the file is committed and only the push cannot be checked (no remote, no upstream, a detached HEAD), you may **Confirm it yourself**; the tick reads *confirmed by you* |
| 3 Compact (*not yet proven by hand*) | `/compact` | Never stays ticked: once the gauge records the compaction and the window's boot, the steps start again | *Not recorded* after 20 minutes, with what to look at |

After your last box, and immediately before anything is copied, typed or opened, the panel reads the records again: if
the step may no longer go, nothing is sent and it says why. Step 3 is locked while a compaction is running, or while a
`/compact` you sent is not recorded yet. A done step 2 says how long ago the hand-over was; after 30 minutes, or once
the role has worked since, step 3 advises saving again.

Before steps 2 and 3 a notice opens, with **Wait** as the default, while a role has sub-agents running (it lists them),
or a merge in the project's checkout is not finished, or the panel read no transcript and so cannot see whether any
still run. The merge is read from git's own `MERGE_HEAD`, so only a merge stopped half-way in that checkout shows; a
pull request merged elsewhere does not.

The state file is the role's `state_file` in `.claude/roleopt.json`, else `board/state/<seat>.md` (a named Team Lead
seat with its own file there uses that one). The panel only reads git: no fetch, no write, no push, so *pushed* means
as this checkout last knew its upstream.

A new cycle begins when a compaction is recorded, or when a new notice reaches the window after its hand-over. A notice
you sent from the panel locks steps 2 and 3 again even where no transcript is read.

**Not proven:** that a `/compact` you send by hand fires the gauge's hooks as the automatic one does. Watch the role
after you send it.

## How text reaches a role window

You choose, each time or once in the settings (`atrio.delivery`):

- **Copy** (always available). The text goes to the clipboard; you paste it into the role's window and send it.
- **Type it into a terminal** (a role run in an integrated terminal). The panel types the text without Enter, and
  remembers the terminal for that role in this folder. **Forget the windows** clears that.
- **A Claude Code tab** (experimental, `atrio.experimental.claudePanelLink`). Opens the role's conversation
  in the Claude Code panel with the text typed and not sent, by Claude Code's documented link. What happens when the
  same conversation is already open in another tab is not verified; Claude Code warns that one conversation open in
  two places can mix its messages.

Text with a line break or another control character, and any text in a folder you have not trusted, goes by the
clipboard only, because a terminal takes a line break as Enter.

Before the panel types into a terminal or opens a Claude Code tab, a modal box shows the whole text and where it
goes, with **Send** and **Cancel**; Cancel sends nothing. A plain copy needs no box, because nothing reaches a window
until you paste it. The panel never presses Enter.

## Install

CI runs the full suite on Windows, Linux and macOS in a real VS Code, 1.94 and the current stable, and it has been
run by hand on Linux against ATRIO's own board. At 0.4.0 (`12cfb2a`) that suite passes on all three. In 0.4.0 the
unit test "no absolute path from the machine reaches the snapshot" failed on Linux and macOS: the snapshot held each
sub-agent transcript's full path, and on Windows the test could not see it. Both are fixed in 0.4.1 (see the
[changelog](CHANGELOG.md)); the 0.4.0 .vsix still has the path in its snapshot. No one has yet used it on a Mac
with a signed-in Claude Code session. Compact (step 3), the terminal
typing into a live role window and the Claude Code tab link have not yet been tried against a live role.

1. Get `atrio-vscode-0.5.0.vsix` from the repository's
   [GitHub releases page](https://github.com/ori-atary/atrio-vscode/releases). Or build it: check out the tag `v0.5.0`
   and run `npm ci` and `npm run package` (see [Build and test](#build-and-test)), which writes it in the repository's
   folder.
2. In VS Code: **Extensions** view, the `...` menu, **Install from VSIX...**, pick `atrio-vscode-0.5.0.vsix`.
   **Do this in a window that holds no role panels, or after the roles have saved.** Installing or updating an
   extension can reload the VS Code window, and a reload ends every Claude Code panel in it, role windows included.
   No role is left to notice that the others stopped (ATRIO backlog item 110).
3. Open the folder of an ATRIO project: the one that holds `.claude` and `board`. The ATRIO icon is in the
   activity bar in every window. The panel shows the first open folder, or folder one level below it, that holds
   `.claude/roleopt.json`, `.claude/atrio.json` or `board/BACKLOG.md`, or the folder `atrio.projectFolder` names.
   With none, the sidebar says so and offers to open or choose the project folder.
4. Trust the folder if VS Code asks: without trust the panel shows the records only, and runs no git command, types
   into no terminal and makes no model call.

The checks to run on Windows before relying on it are in [docs/windows-check.md](docs/windows-check.md).

## Settings

| Setting | Default | What it does |
|---|---|---|
| `atrio.projectFolder` | empty | The project to show, as a path. Empty: the first workspace folder that is an ATRIO project. |
| `atrio.claudeConfigDir` | empty | Claude Code's configuration folder. Empty: `CLAUDE_CONFIG_DIR`, else `.claude` in your home folder. |
| `atrio.gaugeStateDir` | empty | The gauge's state folder. Empty: `ROLEOPT_STATE_DIR`, else `roleopt-state` in the configuration folder. |
| `atrio.readTranscripts` | on | Read the tails of the role windows' transcripts on this machine. It also controls reading the folders beside the project's own, where a sub-project's Team Lead is read. Off: those parts show "not read", and nothing is read in those folders. |
| `atrio.backlogTop` | 4 | Backlog items in the sidebar (0 hides it). |
| `atrio.pollSeconds` | 10 | How often the gauge and transcripts are read while a view is visible (four times slower while hidden). |
| `atrio.activityHours` | 24 | How far back the activity map reaches (up to two weeks). |
| `atrio.roadmapFile` | empty | The CTO's roadmap plan JSON, for the timeline. Empty: `board/roadmap/plan.json` when the project keeps one. |
| `atrio.delivery` | ask | How text reaches a role window: ask, clipboard, terminal or claudePanel. |
| `atrio.heavyWorkAt` | 55 | Your line on each gauge that runs the earlier (ATRIO 2.6) gauge, in percent; a 2.7 seat uses the gauge's own named lines instead. From here, start no high-volume task in that window. At or past the notice line, the notice mark carries it. `0` turns it off. |
| `atrio.grillMe` | off | Add **Grill me first** to each decision: the role that asked questions you on it, one hard question at a time, before you answer. |
| `atrio.experimental.claudePanelLink` | off | Allow the Claude Code tab way (above). |
| `atrio.experimental.modelSummaries` | off | Offer a two-sentence summary of an activity event by `claude -p` (no tools, no saved session, run outside the project folder), each after you confirm its cost cap. |
| `atrio.modelSummaryBudgetUsd` | 0.25 | The cost cap of one summary. |
| `atrio.claudeCommand` | claude | The command the summary runs. On Windows, give the full path of `claude.exe`. |

The paths and the command can only be set in a trusted folder's settings, not by a folder you have not trusted.

## What it never does

- Write to the project, the board, a role's state, a seat file, the gauge's state or a transcript.
- Press Enter or Send in a role window, launch or close a role, or answer for one.
- Send anything off this machine, except the opt-in summary, which goes through your own Claude Code after you
  confirm it. The Help buttons only open the extension's GitHub issues in your browser; you write the report.
- Load remote content in its views. They run with a strict content policy and set record text as text, never markup.

## Build and test

```
npm ci
npm run typecheck
npm test                 # unit tests and the stand-in host tests, in plain Node
npm run test:integration # the suite in a real VS Code (downloads VS Code once)
npm run package          # builds the .vsix
```

The unit tests read fixtures that copy the real board formats. The host tests run the extension against a stand-in
for VS Code's API and its webviews in a DOM, so they run anywhere. The integration suite runs the same steps in a
real VS Code; CI runs it on Linux, Windows and macOS, against VS Code 1.94 and the current stable.

`demo/pseudo_org.py` sets up a small made-up project on ATRIO's own board and gauge and plays a work cycle into it,
and `test/integration/live/` watches that in a real VS Code and takes screenshots (Linux, under `xvfb-run`). Neither
is part of the test suite or the .vsix.

More: [the design request](docs/design-request.md), [the data sources, file by file](docs/data-sources.md), [lessons from other agent extensions](docs/lessons.md),
[the build plan](docs/build-plan.md), [the reviews](docs/reviews.md).

## Licence

Apache-2.0, as ATRIO. See [LICENSE](LICENSE).
