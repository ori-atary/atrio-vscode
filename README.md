# ATRIO for VS Code

**Status: experimental, version 0.4.0.** Not on the Marketplace. Install the `.vsix` by hand (below).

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
  (`board/BOARD.md`), which come to you next and have no answer box. Decisions come most authoritative first: the
  "Decisions waiting" list of your page on the board, then the "Decisions for the CEO" of each brief in flight, then
  lines of the CTO's state worded as a wait on you (marked *inferred*, and worded to you inside the waiting phrase:
  "waits for you"). A state line that asks a brief's own question is not a second card: it shows on the brief's card
  under **Also in**, with a link to its line. It folds only when it names the brief and its words match the decision,
  or when it says nothing but "a question waits"; anything else stays its own item. An inferred item takes the named
  brief's feature and effect, and its options when it matches one of the brief's decisions. Each is a short summary: the feature and its effect on top (the
  brief's one-line outcome and its short version), then **What**, **So what** and **Now what**, with the options as
  buttons and the recommended one marked. A part cut from the record's words rather than read from a labelled field
  carries a `*`; when a decision gives no reason, **So what** reads *Not given* rather than being left out. The
  record's full text is under **Details**. Pick an option or type your own words under the
  question: you see the whole text, quoting the question and its record, before it goes to the window that asked.
  In the sidebar each decision is one line, its feature and effect, until you open it. One is open at a time:
  opening one folds the others, and the panel remembers which you opened. The CEO page shows them all.
- **Glossary.** Where the project keeps one (`board/GLOSSARY.md` or `docs/glossary.md`), and from the Definitions of
  the briefs in flight, each term is underlined where a decision uses it, with its meaning on hover, and listed on
  the CEO page. The panel reads it and never writes it.
- **Organisation.** The CTO, the Architect and each Team Lead seat, each with its context gauge against its hand-over
  line, what it is doing (working, supervising its live workers and reviewers, draining its sub-agents, idle with
  nothing open, past the short-step line, handed over, compacting, booting, gauge fault, no reading), and its
  buttons: **Prepare** (the gauge's notice), **Save** (`/<role>-oldtonew`) and, when you turn it on, **Safe reset**
  (`/compact`). In the sidebar the buttons show by themselves only when a role nears its notice line or has handed
  over; otherwise one link, **Reset and message**, opens them; the link only shows the buttons and sends nothing.
  With no seat file on this machine the roles are one line each, with no buttons.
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
  given is never shown.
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
  each brief on the backlog's In flight list, then its lanes in the order its lane file lists them, each with one
  state word read from its latest state line (merged, part merged, in review, built, being built, fix round, not yet
  opened, done, folded, or "state not read" where no word fits) and the date that line carries. *Next*: the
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
  transcript, on this machine only), its workers and reviewers, and the steps you sent it with their outcome.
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
- **The CEO page.** Every decision waiting on you in full, your next steps, the project's glossary, and a link to the
  page the CTO keeps for you, on record in `board/BOARD.md` or the CTO's state file.
- **Help.** Short answers to common questions, a few tips, and buttons to report a bug or ask for help in this
  extension's GitHub issues. **Copy details for a report** copies the versions and the system only, never a path or
  a project's name.

![A role's tab next to the sidebar: its gauge, its buttons, its last messages and its state file](docs/images/role-cto-dark.png)

The pictures show a sample project, not a real organisation.

**The status bar** shows each role's gauge and the role guard's state; click it to open the panel.

Every item names the file and line it came from. A view with no record says so; nothing is drawn from data that
does not exist.

With more than one ATRIO project in the window (a multi-root workspace), the panel shows one, names it at the top
of the sidebar and offers **Switch** (or **ATRIO: Choose the ATRIO project**); the choice is kept for the folder.

## The reset buttons, and what is proven

| Button | Sends | Proven | Default |
|---|---|---|---|
| Prepare to reset | The gauge's own notice (the short-step line on ATRIO 2.7) | Only text, which you send | On |
| Save before reset | `/<role>-oldtonew` (from `.claude/roleopt.json`) | Only text, which you send; marked *recorded* when the gauge records the hand-over | On |
| Safe reset | `/compact` | **Not proven** that a manual compaction fires the gauge's hooks as an automatic one does | Off: `atrio.experimental.safeReset` |

Safe reset is refused until the gauge shows the role's hand-over recorded, warns when the window still looks busy or
has live sub-agents, and is marked *recorded* only when the gauge sees a pre-compact hook followed by a new session
with the hand-over mark cleared. A resumed window starts a session too, so it is not counted.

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
run by hand on Linux against ATRIO's own board. No one has yet used it on a Mac with a signed-in Claude Code
session. The Safe reset, the terminal typing into a live role window and the Claude Code tab link have not yet been
tried against a live role.

1. In VS Code: **Extensions** view, the `...` menu, **Install from VSIX...**, pick `atrio-vscode-0.3.0.vsix`.
   **Do this in a window that holds no role panels, or after the roles have saved.** Installing or updating an
   extension can reload the VS Code window, and a reload ends every Claude Code panel in it, role windows included.
   No role is left to notice that the others stopped (ATRIO backlog item 110).
2. Open the folder of an ATRIO project: the one that holds `.claude` and `board`. The ATRIO icon is in the
   activity bar in every window. The panel shows the first open folder, or folder one level below it, that holds
   `.claude/roleopt.json`, `.claude/atrio.json` or `board/BACKLOG.md`, or the folder `atrio.projectFolder` names.
   With none, the sidebar says so and offers to open or choose the project folder.
3. Trust the folder if VS Code asks: without trust the panel shows the records only, and runs no git command, types
   into no terminal and makes no model call.

The checks to run on Windows before relying on it are in [docs/windows-check.md](docs/windows-check.md).

## Install ATRIO and set up a project from here

ATRIO is a Claude Code plugin; this extension is the view. With no ATRIO project in the window, the welcome view says
whether ATRIO is installed on this machine (it reads `claude plugin list --json` and looks for install.py's copy) and
offers the next step. Not yet tried with a signed-in Claude Code, and no marketplace offers ATRIO's plugin yet.

- **Install ATRIO** checks what ATRIO needs (Claude Code 2.1.340 or later, Git, on Windows Git Bash, Python 3.13 or
  later) and installs nothing of that itself. Then it shows the exact command and runs it only on your yes, with its
  output in the **ATRIO install** panel: `claude plugin install` from the marketplace that `atrio.install.marketplace`
  or `atrio.install.plugin` names, confirmed afterwards by reading the plugin list again. While no marketplace offers
  the plugin, it offers ATRIO's installer instead: clone, `install.py --dry-run` to show the plan, then `install.py`.
  Prefer clicking? Type `/plugins` in the Claude Code panel.
- **Set up a project** opens a terminal in the repository you pick, starts Claude Code, and types the entry command
  (`/atrio:atrio` for the plugin, `/atrio` for install.py) without pressing Enter: typing it is how you grant the setup
  its authority, and it stops for your answers. When the setup has written ATRIO's files, the panel offers to show
  the project.
- **Open the profile** opens your private profile, `LOCAL.md`, whose `<...>` placeholders (the models and the launch
  lines) are yours to fill in. With install.py, Set up a project waits until they are filled in.

The design, with its open questions, is `docs/requests/install-atrio-button.md` (draft PR 6).

## Settings

| Setting | Default | What it does |
|---|---|---|
| `atrio.projectFolder` | empty | The project to show, as a path. Empty: the first workspace folder that is an ATRIO project. |
| `atrio.claudeConfigDir` | empty | Claude Code's configuration folder. Empty: `CLAUDE_CONFIG_DIR`, else `.claude` in your home folder. |
| `atrio.gaugeStateDir` | empty | The gauge's state folder. Empty: `ROLEOPT_STATE_DIR`, else `roleopt-state` in the configuration folder. |
| `atrio.readTranscripts` | on | Read the tails of the role windows' transcripts on this machine. Off: those parts show "not read". |
| `atrio.backlogTop` | 4 | Backlog items in the sidebar (0 hides it). |
| `atrio.pollSeconds` | 10 | How often the gauge and transcripts are read while a view is visible (four times slower while hidden). |
| `atrio.activityHours` | 24 | How far back the activity map reaches (up to two weeks). |
| `atrio.roadmapFile` | empty | The CTO's roadmap plan JSON, for the timeline. Empty: `board/roadmap/plan.json` when the project keeps one. |
| `atrio.delivery` | ask | How text reaches a role window: ask, clipboard, terminal or claudePanel. |
| `atrio.heavyWorkAt` | 55 | Your line on each gauge that runs the earlier (ATRIO 2.6) gauge, in percent; a 2.7 seat uses the gauge's own named lines instead. From here, start no high-volume task in that window. At or past the notice line, the notice mark carries it. `0` turns it off. |
| `atrio.grillMe` | off | Add **Grill me first** to each decision: the role that asked questions you on it, one hard question at a time, before you answer. |
| `atrio.experimental.claudePanelLink` | off | Allow the Claude Code tab way (above). |
| `atrio.experimental.safeReset` | off | Show Safe reset (above). |
| `atrio.experimental.modelSummaries` | off | Offer a two-sentence summary of an activity event by `claude -p` (no tools, no saved session, run outside the project folder), each after you confirm its cost cap. |
| `atrio.modelSummaryBudgetUsd` | 0.25 | The cost cap of one summary. |
| `atrio.claudeCommand` | claude | The Claude Code command: for the summary, the install checks and Set up a project. On Windows, give the full path of `claude.exe`. |
| `atrio.install.plugin` | atrio | ATRIO's plugin for Install ATRIO: its name, or `name@marketplace` once a marketplace Claude Code knows lists it. |
| `atrio.install.marketplace` | empty | A marketplace source to install the plugin from in one step. Empty while none offers it: Install ATRIO then offers install.py. |
| `atrio.install.typeDelaySeconds` | 6 | Seconds Set up a project waits for Claude Code to start before it types the entry command. |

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
