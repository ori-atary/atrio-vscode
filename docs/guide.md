# The panel in detail

Every view, step and setting of ATRIO for VS Code. For what the panel is and how to install it, see the
[README](../README.md); for where each item is read from, file by file, see [the data sources](data-sources.md).

## What it shows

**The sidebar** (the ATRIO trio in the activity bar) is the short version: each list shows its first four items
with a count, such as **4 of 6**, and the count opens the full list in a tab. Its head has **Map**, **Board**, a
refresh button and **?** for help.

- **Needs you, asks with an ID.** Where the CTO numbers what it asks you (CEO-1, CEO-2...), the sidebar shows these first,
  one line each, with **Submit** under them: see [Answer what waits for you](#answer-what-waits-for-you).
- **Needs you, the rest.** Questions with no ID come after, under **Also asked, with no ID**; a project without any ID
  shows only these. Two groups, each counted, and the headline names both ("0 decisions · 3 next steps"):
  **Decisions** waiting for your answer and **Your next steps**, the "Next for the CEO" list of your page on the board
  (`board/BOARD.md`), which come to you next and have no answer box. Every line there is shown,
  whole; one that opens "Done:" comes after the plain steps, since it can still leave you something. A step's own
  "So what:" is shown as its reason, in its words; a step without one shows, in grey, the words of the one backlog
  item it names. Only the "Decisions waiting" list of your page is counted as waiting, in the page's first sentence,
  the tab, the headline and the status bar. The "Decisions for the CEO" of each brief in flight and the lines of the
  CTO's state worded as a wait on you (marked *inferred*) come after it, under **Named in a brief or a state file:
  may come later, or be answered already**: you can answer them, but no button is marked as the one to press.
  "None open." gives no card, nor does a brief's question once its answer stands behind it in one sentence, as in
  "May the menus go? Default: yes. Answered (2026-12-22): yes." Written any other way, it stays listed. Where your board keeps no "Decisions waiting" list, the page, the sidebar and the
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
- **Organisation.** The CTO, the Architect and each Team Lead, with the number of agents at work at the head.
  - A role is two lines and its bar: what it is doing in a word, its reading against its hand-over line, and one
    sentence. A gauge fault or a line passed takes the sentence's place, in words.
  - Its live agents show under it, at most four, then *and N more*: kind, lane or title, phase and running time.
    A row opens the agent's page. One with no write for ten minutes reads *quiet 14 min* and is not counted; with no
    end on record it stays listed for six hours, and after one hour it has no row, only *2 quiet over 1 h*.
  - [compact-roleopt](#compact-roleopt-the-three-steps) shows as one line when a role nears its line or a step is
    done, with any warning of that step under it. The whole set is always on the role's page. With no seat file on this machine there are no buttons.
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
  The role's tab has a short card per live sub-agent and, folded, those that ended today; each opens its page. The
  prompt a sub-agent was given is never shown. A general agent counts as a reviewer when its title says it reviews,
  marked *inferred*.
- **A sub-agent's page**, from its row, its card or the map.
  - At the top, its phase (*reading*, *building*, *testing*, *committing* or *reporting*, inferred from its latest
    tool calls; or *quiet*), how long it has been running and its latest step. One no longer listed, with no end
    recorded, says so.
  - Its last fifteen steps, newest first, in safe words: never a command, a path or an output.
  - Steps, files its editing tools changed, test runs, commits, errors and the context it holds, against the cap its
    definition declares (`autoCompactWindow`).
  - A test run or a commit reads passed or failed only where the record settles it: the one summary of pytest,
    unittest or mocha (with the numbers), git's own line, or the call's exit (never for a test's pass).
    In doubt it reads *outcome not on record*: two runs or a loop, a filtered or cut output, a script with no summary, the background, a file.
  - At most the last 16 MB of its transcript is read, only while the page is open. A link at the foot opens it.
- **Several Team Leads** are grouped under **Team Leads (3)**, each by name; a named seat reads **Team Lead
  (backend)**. A sub-project's, from a row of the board's "Sub-projects" table, reads **Team Lead · <name>**: it has
  no gauge and its window is marked *inferred*. Its page has its sub-agents and its state file, both read-only. A row
  whose folder is missing, or that repeats another, is named under the list with the reason and not counted.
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
  ![The Timeline as the queue on the sample project: a brief's lanes in progress with their state and date, then the backlog next in rank; the sample keeps no plan, so its forecast says none is given](images/timeline-light.png)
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
- **The CEO page.** One sentence on what waits for you, then your asks with IDs, **Submit** and the closed ones (see
  [Answer what waits for you](#answer-what-waits-for-you)), then every decision with no ID in full (the board's list first, then
  those a brief or a state file names) and your next steps, the lines the CTO marked done
  after them, in sight; how things stand (the briefs in flight with their lanes finished, what is blocked,
  the risks); the project's glossary, folded; and a link to the page the CTO keeps for you, on record in
  `board/BOARD.md` or the CTO's state file.
- **Help.** Short answers to common questions, a few tips, and buttons to report a bug or ask for help in this
  extension's GitHub issues. **Copy details for a report** copies the versions and the system only, never a path or
  a project's name.

![A role's tab next to the sidebar: its gauge, its buttons, its last messages and its state file](images/role-cto-dark.png)

The pictures show a sample project, not a real organisation. The one of the role's tab is from an earlier version: its
buttons are now compact-roleopt.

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

## Answer what waits for you

The CTO numbers what it needs from you: CEO-1, CEO-2 and so on. A number stays with its question for good. The CEO
page lists every open one: those that still need your answer first (of these, those that hold up work), then those you
committed, then those you submitted. The counts are of what still needs your answer. The sidebar shows the same in short. Each is a
decision, your input, or something only you can do. A card says why it matters; then come the options, each a row you
pick, with what it means under it and the recommended one marked (short ones stand side by side); a box, **In your own
words, if you like** (in the sidebar, behind **Add your own words**); **Commit**; and what waits for your answer and
what goes on without it. Where it matters, what your yes covers is shown exactly. A long extra part is folded under its
name, with its first line in sight.

**The panel.** From 900 pixels of page width, a panel stays in sight on the right: how many you have committed of those
still yours to commit (**7 of 15 committed**), every open ask with a tick where committed, **copied** where submitted and a
warning where it needs another look (press one to go to it), the message exactly as **Submit** would copy it, and
**Submit committed answers**. Narrower, it is a bar with the count and the button, and **Show the message** under it.

1. **Answer what you can.** Pick an option, write in your own words, or both, and press **Commit**. Nothing is sent.
   The arrow keys move between options and Space picks; **Clear this answer** empties what is not committed.
   The card folds to one line showing your answer, with **Change** and **Take back**, and you are moved to the next
   question. A committed answer stays until you submit it or take
   it back, also after you close VS Code. What you are still picking or typing is a draft: VS Code keeps it with the
   view, a reload may keep it or lose it, and each view keeps its own. The line by **Submit** says which are not committed.
2. **Leave the rest.** They stay on the list.
3. **Press Submit committed answers.** You see a short line per answer and then the whole message. **Copy** marks those answers
   as submitted. Paste the message into the CTO's window and press Enter: the CTO wakes once and gets all your answers together, each with its number. The panel never
   types or sends it.
4. **Wait for the record.** An answer reads "Submitted at 10:42, not recorded yet" until the CTO records it: it
   closes the ask's file, or takes its bullet off the board. After 30 days without a record the panel forgets a submitted
   answer, and an ask that is still open wants an answer again. **Copy submitted answers again** gives you one message of all of those, as they stand now; any
   that no longer holds is named and left out, and so is a letter that stands for other words since the question moved
   from the board into a file.

**What moved since you last looked.** Where each ask has a file of its own, one that moved carries a mark: **New**,
**Changed**, or **Back again** for one that was closed and is open again. A line over the list counts them. A mark goes when you
press on the card, on the mark, or on its row in the panel beside it; in the sidebar, when you open its line or press the
mark. It never goes only because the page was on the screen. **Mark all as seen** takes off all of them. Marks change neither the order of the list nor the count of
what waits for you. The first time the panel sees a project's asks, nothing is marked. An ask whose record cannot be read has no mark.

**Dropped since you last looked** is one line for asks you had on your list that were withdrawn or overtaken by events, or
whose file is gone. Open it to read how each ended and, where the record says it, why; that also marks them as seen. They
stay in sight there until you fold the line, or restart or reload VS Code. Those with a file are also under **Closed asks** on
the CEO page, which shows the newest thirty. A private one shows only its number and how it ended. An ask that was
answered is not in the line: that one is settled. The status bar shows the number of changes after the bell, these included.

**If a question changes** after you answered it, your answer is not sent. The card opens again, says what changed and
shows what you had answered, with your words still in the box, to commit again. If the question was closed in the
meantime, your answer shows under the list on the CEO page, with the reason where the question was dropped and the record
gives one, to read and take back. If it was closed and is open again, your
earlier answer does not stand by itself, even where not a word has changed: look once more and commit again. The panel knows this from
what it saw, or from a new revision or a line under "Changes" in the ask's file. If VS Code was closed all the while and the file says
neither, it cannot know. When the CTO first moves the questions from the
board into files of their own, look once more at what you had committed and not yet submitted. One you had submitted then stays "not recorded yet", but **Copy submitted answers again** leaves it out
and says so.

**Closed asks** are folded under the list, each with how it closed, your answer and its record, where the CTO keeps a
file for each ask. A bullet only leaves the board: the panel then takes your submitted answer as recorded, and cannot tell
whether the CTO wrote it down or withdrew the question. A question whose
record the panel cannot read is listed too, with the reason, is counted apart, and cannot be answered until the CTO
puts it right.

**Where it is kept.** The questions are the CTO's files, `board/decisions/asks/CEO-<n>.md` (before that folder
exists, the "Decisions waiting" bullets of `board/BOARD.md` that begin with an ID). Your committed answers are kept
by VS Code in this workspace on this machine, not in the project: the panel writes no project file. There it also keeps which revision of each ask
you last looked at, with no word of the question. VS Code keeps drafts
with the view that holds them.

## The page of a request

A request is one thing you asked for, with its backlog number. Its page says what you asked, why, when it is done and
its result, its lanes and who works on them, and the questions it raised: open ones first, each a link to its card on
the CEO page, then the closed ones, folded. The list of lanes is headed **Who works on it now** only while something
runs, else **Lanes and workers**, and **Who worked on it** once the request is done or dropped. A lane says its latest
state line; where none can be tied to it, **state not read**.

**Ways to it:** the request link on an ask's card; a card's number on the Board, where the project keeps request files
(the sidebar's Backlog rows still open the Board, one click from there); and a sub-agent's page, which says
**Works on request 12** for a worker, **Reviews work on request 12** for a reviewer, where the records tie it. A
worker on the request's page opens its own page.

**The tie.** A lane serves a request when its contract begins with `- Serves: 12`. A worker is tied to a lane when a
state line of that lane names its id, before it names another lane; an id named on any lane is never tied to another. Else, while a sub-agent is at work, its
title or the Board may put it on one lane: that is marked *inferred*, and a title that fits two lanes ties nothing.
The request's page lists an inferred worker (at most three to a lane), never a reviewer. The lanes files read are
those of the sub-agents' briefs, the briefs in flight and the newest ones not yet accepted, twelve at most, and the
first 200 lanes of each. With transcripts off, or in a folder you have not trusted, a worker is shown by its id alone.

The panel reads `board/decisions/requests/<n>.md` and writes nothing. A file that only has a slip (a missing part,
`briefs: none`) still shows your words, with a note. A number with no file shows the backlog row's own words, and
says so. A private request shows its number, its state and that its words are private; a file that cannot be opened
shows its number and that its record cannot be read.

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

## Settings

| Setting | Default | What it does |
|---|---|---|
| `atrio.projectFolder` | empty | The project to show, as a path. Empty: the first workspace folder that is an ATRIO project. |
| `atrio.claudeConfigDir` | empty | Claude Code's configuration folder. Empty: `CLAUDE_CONFIG_DIR`, else `.claude` in your home folder. |
| `atrio.gaugeStateDir` | empty | The gauge's state folder. Empty: `ROLEOPT_STATE_DIR`, else `roleopt-state` in the configuration folder. |
| `atrio.readTranscripts` | on | Read the tails of the role windows' transcripts on this machine, and, for the sub-agent whose page is open, its own transcript (at most the last 16 MB). It also controls reading the folders beside the project's own, where a sub-project's Team Lead is read. Off: those parts show "not read", and nothing is read in those folders. |
| `atrio.backlogTop` | 4 | Backlog items in the sidebar (0 hides it). |
| `atrio.pollSeconds` | 10 | How often the gauge and transcripts are read while a view is visible (four times slower while hidden). |
| `atrio.activityHours` | 24 | How far back the activity map reaches (up to two weeks). |
| `atrio.roadmapFile` | empty | The CTO's roadmap plan JSON, for the timeline. Empty: `board/roadmap/plan.json` when the project keeps one. |
| `atrio.delivery` | ask | How text reaches a role window: ask, clipboard, terminal or claudePanel. |
| `atrio.heavyWorkAt` | 55 | Your line on each gauge that runs the earlier (ATRIO 2.6) gauge, in percent; a 2.7 seat uses the gauge's own named lines instead. From here, start no high-volume task in that window. At or past the notice line, the notice mark carries it. `0` turns it off. |
| `atrio.grillMe` | off | Add **Grill me first** to each decision with no ID: the role that asked questions you on it, one hard question at a time, before you answer. |
| `atrio.experimental.claudePanelLink` | off | Allow the Claude Code tab way (above). |
| `atrio.experimental.modelSummaries` | off | Offer a two-sentence summary of an activity event by `claude -p` (no tools, no saved session, run outside the project folder), each after you confirm its cost cap. |
| `atrio.modelSummaryBudgetUsd` | 0.25 | The cost cap of one summary. |
| `atrio.claudeCommand` | claude | The command the summary runs. On Windows, give the full path of `claude.exe`. |

The paths and the command can only be set in a trusted folder's settings, not by a folder you have not trusted.

## Which project it shows, and trust

The panel shows the first open folder, or folder one level below it, that holds
`.claude/roleopt.json`, `.claude/atrio.json` or `board/BACKLOG.md`, or the folder `atrio.projectFolder` names.
With none, the sidebar says so and offers to open or choose the project folder.

Without trust the panel shows the records only, and runs no git command, types
into no terminal and makes no model call.

## What it never does, in full

- Write to the project, the board, a role's state, a seat file, the gauge's state or a transcript.
- Press Enter or Send in a role window, launch or close a role, or answer for one.
- Send anything off this machine, except the opt-in summary, which goes through your own Claude Code after you
  confirm it. The Help buttons only open the extension's GitHub issues in your browser; you write the report.
- Load remote content in its views. They run with a strict content policy and set record text as text, never markup.

## How it is tested

CI reads a fresh checkout of ATRIO main every day with the panel's own readers (`tools/check-atrio.js`) and fails when a format
it depends on changes.

The unit tests read fixtures that copy the real board formats. The host tests run the extension against a stand-in
for VS Code's API and its webviews in a DOM, so they run anywhere. The integration suite runs the same steps in a
real VS Code; CI runs it on Linux, Windows and macOS, against VS Code 1.94 and the current stable.

`demo/pseudo_org.py` sets up a small made-up project on ATRIO's own board and gauge and plays a work cycle into it,
and `test/integration/live/` watches that in a real VS Code and takes screenshots (Linux, under `xvfb-run`). Neither
is part of the test suite or the .vsix.
