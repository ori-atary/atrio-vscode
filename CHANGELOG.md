# Changelog

## 0.9.0 (experimental)

The list of what waits for you follows the records more closely, and you see at a glance what moved.

**Install it from a VS Code window that holds no role panels, or into its own VS Code profile:** installing can reload
the window, and a reload ends every Claude Code panel in it.

- **What moved since you last looked.** An ask is marked **New**, **Changed** or **Back again** until you press on it, in
  the sidebar and on the CEO page. **Mark all as seen** takes all marks off. The status bar says how many changes there are.
- **Dropped since you last looked.** Asks you had on your list that were withdrawn or overtaken, or whose file is gone,
  stand in one line until you open it, each with how it ended and, where the record says it, why.
- **An ask that is open again counts again.** An answer you gave before it was closed no longer stands by itself when it
  comes back, even in the same words: the card asks you to look once more. The guide names the one case the panel cannot
  see.
- **A dropped ask says why,** also on the card of the answer you had already given.
- **An answered question in a brief leaves the list,** where its answer stands behind it as
  `Answered (2026-12-22): yes.`

**What it needs in your project.** The marks and the dropped line are for asks that have a file each, in
`board/decisions/asks/`. Where asks are bullets on the board there are no marks and no dropped line; the rest of
this version applies. The first time you open a project nothing is marked: what is there counts as seen.

## 0.8.0 (experimental)

One list of what waits for you, answered at your own pace and copied as one message, and a page for each request.

**Install it from a VS Code window that holds no role panels, or into its own VS Code profile:** installing can reload
the window, and a reload ends every Claude Code panel in it.

- **One list of every open ask.** CEO-1, CEO-2 and so on, on the CEO page and in short in the sidebar. Those that hold
  up work come first, each with its reason, its options and the recommended one.
- **Commit an answer now, submit them all once.** Answer the ones you can, in any order, and press **Commit**: nothing
  is sent. **Submit committed answers** shows them as one message; copy it and paste it into the CTO's window. The CTO
  wakes once, and the rest stay open.
- **An answer is held back if what you answered changes:** the question, an option, the recommendation or what your yes
  covers. The card says what changed, and your words stay in the box to commit again.
- **A submitted answer says "not recorded yet"** until the CTO records it, and one button copies all of those again.
- **A page for each request,** by its backlog number: what you asked, its lanes, who works on them, and the asks it
  raised. A sub-agent's page names the request it works on, where the records say so.
- **Faster.** The box with your message opens without waiting for git, and a refresh asks git only for what may have
  changed. Before, one refresh of a large project could start git dozens of times.

**What it needs in your project.** No released ATRIO writes these records by itself yet; without them the lists are as
in 0.7.0.

- **For the list of asks:** ask your CTO to begin each bullet under "Decisions waiting" in `board/BOARD.md` with an ID
  that is never used again (`CEO-1:`, `CEO-2:`), or to keep a file for each in `board/decisions/asks/`,
  [in the form the plan gives](docs/plans/2026-12-23-0.8.0-one-list-of-asks.md). With bullets there is no list of closed asks: an answered one leaves the board.
- **For the page of a request:** a file in `board/decisions/requests/`, and `- Serves: <number>` as the first line of
  each lane's contract. With no file, the page shows the request's backlog row.

**When you come from 0.7.0.** Bullets that already have an ID move to the new list. Their answers are only copied, not
typed into a terminal, and they have no **Grill me first** or **Ask why**. Words you typed under any question in
0.7.0 and did not send are no longer shown.

## 0.7.0 (experimental)

A shorter Organisation list that shows the agents at work, and a page for each of them.

**Install it from a VS Code window that holds no role panels, or into its own VS Code profile:** installing can reload
the window, and a reload ends every Claude Code panel in it.

- **The Organisation list says less and shows more.** Each role is two lines and its bar. Its agents show without a
  click: what each is, its lane, what it is doing (reading, building, testing, committing) and for how long.
- **An agent with no write for ten minutes is "quiet",** shown first and not counted as at work. It is a fact, not a
  verdict: a long test run is quiet too. After an hour it has no row of its own, only a line that counts it.
- **Click an agent for its page:** what it is doing now, its last steps in words, its test runs, commits and errors, and
  the files its editing tools changed. The page leaves out prompts, commands, full paths and outputs; an agent's title is
  shown as it was given. Its raw transcript, which holds them all, is one link further.
- **"Passed" is said only when the record is plain:** one test run, one summary, no sign of a failure. A failure
  is said where the record shows one. In doubt it reads "outcome not on record", and many runs do.
- **compact-roleopt is one line** when a role nears its line: the step that is open, and a link to all three.
- **Fixed:** a to-do item of an agent could show a command or a key it held. The check of such texts is stricter
  everywhere.
- **A shorter README,** with the detail in [the guide](docs/guide.md).

## 0.6.0 (experimental)

Several Team Leads by name, each with its own state and work, and the CEO page as a page for a manager.

**Install it from a VS Code window that holds no role panels, or into its own VS Code profile:** installing can reload
the window, and a reload ends every Claude Code panel in it.

- **Several Team Leads, by name.** With more than one, the Organisation list groups them under **Team Leads (n)**, and
  the status bar says how many are at work and of how many that is not known. A sub-project's Team Lead, from the board's "Sub-projects" table, has a card
  and a tab of its own, with its sub-agents' transcripts and its state file. A sub-project's Team Lead has no gauge: the
  panel offers it no hand-over steps and prepares no text for it, and its window is inferred. In a sibling folder it
  reads only that state file, the agent definitions and the transcripts of the sessions that ran there, and only in a
  trusted folder with `atrio.readTranscripts` on. The activity map has no new node.
- **A general agent that reviews counts as a reviewer** when its title says so, marked *inferred*, on the
  activity map too.
- **Another window in a sub-project's folder** no longer replaces the line of a Team Lead that waits on a working
  sub-agent. When the window shown has been quiet for 30 minutes and another, started with the same command, was
  written to after it, the panel says so.
- **One Team Lead's window is never shown as another's.** A role with no seat file takes the newest gauge state of its
  command, but never a session a seat file names, as its holder or as replaced, nor one the gauge marks as another
  seat's. With a named Team Lead's seat file, or a seat file that cannot be read, the plain Team Lead gets no window that
  way, and its card says why.
- **The CEO page reads as a page for a manager** (ATRIO's backlog item 146). One sentence says what waits on you; each
  decision is a card headed by its feature, or by the question itself, with **So what** and **Now what** in plain
  type. Every line of "Next for the CEO" is shown whole, the plain steps first and those that open "Done:" after them,
  and two lines are one only when their text is the same. **How things stand** shows the briefs in flight with their lanes finished, and the
  page's own Blocked and Risks. A bracket that holds only references (files, ids, branches, commits) is set small and
  quiet, not removed. A long text ends in "...", and the whole text of a decision on the board or in
  a brief is under **Details**.
- **Only what waits is said to wait.** The first sentence, the counts, the tab, the headlines and the status bar count
  the board's "Decisions waiting" list alone. A question named in a brief or a state file is shown after it, in a group
  of its own, with no button marked as the one to press. A board that keeps no such list is said to keep none, with the
  number of questions named elsewhere. "Default: ..." is never a card's question, and "None open."
  gives no card.
- **So what is a reason or it is *Not given*.** It is the reason the ask states outright ("because ..."). When it states
  none, it is read from the brief's short version, else the first line of its Definition of Done; then from a backlog
  item the question's own sentence names, or one a brief ties to it in the same words, and the card says which. The ask's other words are
  quoted after *The record adds*. When nothing gives a reason, **Ask why** starts that answer. Nothing new is asked of
  the CTO's records. A step's own "So what:" is its reason; else the one backlog item it names is quoted in grey. The
  note under the steps counts every step that gives no reason.
- **Now what says what to do** in one sentence, and finds the options in "keep or delete", in "(A ..., B ..., C ...)"
  and in a yes or no the record recommends. An id inside a branch name no longer ties a decision to the wrong brief.

## 0.5.0 (experimental)

The hand-over of a role window as three buttons, in order, each ticked only on a record.

**Install it from a VS Code window that holds no role panels, or into its own VS Code profile:** installing can reload
the window, and a reload ends every Claude Code panel in it.

- **One button set per role: compact-roleopt.** It replaces Reset and message: **1 Prepare to reset** (a yes-or-no box
  first, saying whether the role is working or quiet, what its state file holds, and its reading against its lines),
  **2 Save before reset** and **3 Compact**. Each is open only when the one before is done, and is ticked only on a
  record: the window's transcript or the gauge for step 1, the gauge's hand-over and the state file committed and pushed
  for step 2. Where the transcript cannot be read, you can confirm step 1 yourself. Where the file is committed and the
  push cannot be checked (no remote, no upstream or a detached HEAD), you can confirm the push yourself.
- **The lock is read again at the last moment.** After your last box, and immediately before anything is copied, typed
  or opened, the panel reads the records again. If the step may no longer go, nothing is sent and it says why. Step 3
  is also locked while a compaction runs, or while one you sent is not recorded yet.
- **Work still running.** Before steps 2 and 3, a notice lists the live sub-agents, or says a merge is not finished, or
  that it cannot see sub-agents because it read no transcript; **Wait** is the default. A Team Lead's Prepare notice
  also asks it to start no new worker or reviewer.
- **A hand-over that has aged is said so.** A done step 2 says how long ago it was recorded. Step 3 advises saving
  again when that is more than 30 minutes, or when the role has worked since.
- **The free message box is gone** from the role cards and the role page. Answering a decision is unchanged, and the
  command **ATRIO: Write to a role window** is still there; it no longer sends `/compact` or `/clear`.
- **Compact no longer needs a setting.** `atrio.experimental.safeReset` is removed; if you have it set, the panel says
  once that it does nothing now. Step 3 says it is not yet proven by hand.
- **A "None." bullet in a state file is an empty list.**

## 0.4.1 (experimental)

The Timeline shows ATRIO v2.7's lanes as they stand, and no machine path is left in the extension's own data.

**Install it from a VS Code window that holds no role panels, or into its own VS Code profile:** installing can reload
the window, and a reload ends every Claude Code panel in it.

- **A lane's latest line is the latest by its time.** ATRIO now writes some lane files newest first, and 0.4.0 took the
  last line in the file, so it showed merged lanes as being built. Lines are compared by the date and time they open
  with, in the time zone they state.
- **A lane folds away only when its record plainly says it is finished:** a line that opens with "merged", "done" or
  "folded into Lane X", or a sentence that opens with "MERGED at <commit>", with nothing as new or newer that says
  otherwise. When in doubt, the lane stays in view.
- **"signed" and "accepted" are shown as written,** and such a lane stays open.
- **No open lane is left out.** "Lanes A and B:" counts for both, and a listed lane with a note after its name, such as
  "Lane C (B)", is shown.

- **No path from the Claude config folder in the snapshot.** Since 0.4.0 the snapshot held the full path of each
  sub-agent's own transcript, under the Claude config folder, for its "Open its transcript" button. The views never
  showed it, but the snapshot is also what the extension hands out as its API. It now holds only the file name,
  `agent-<id>.jsonl`; on a click the host finds the file again in that role's session's `subagents` folder, and opens
  nothing else. The project's own folder is still in the snapshot, as before.
- **The test that guards this now holds on Windows.** "No absolute path from the machine reaches the snapshot" looked
  for the path in the snapshot's JSON text, where every backslash is doubled, so on Windows it could never match and
  passed while the path was there. It failed on Linux and macOS, which was the real finding. It now looks at each
  string as it is, on all three systems.

## 0.4.0 (experimental)

The version frozen with ATRIO v2.7. It reads v2.7's gauge, fixes what 0.3.0 got wrong on ATRIO's live records, shows
the Team Lead's sub-agents in full, and turns the Timeline into the queue. The plan is
`docs/plans/2026-12-18-0.4.0-v2.7.md`.

**Install it from a VS Code window that holds no role panels, or after the roles have saved:** installing can reload
the window, and a reload ends every Claude Code panel in it. Installing into its own VS Code profile keeps the role
windows out of it.

### Records read as they are

- **Sub-agents are seen.** Claude Code now starts sub-agents in the background, and 0.3.0 took the "launched" reply for
  their end, so a Team Lead with three workers read as having none. A sub-agent is now live or ended by its latest
  state: its own meta file, its end notification (also when the notification names only its task, as after a
  SendMessage, or is still queued), and later writes to its transcript. A worker woken again shows as running again;
  a worker's own sub-agents are not listed as the Team Lead's.
- **In flight is the backlog's list.** A brief was read as accepted because a bullet inside one of its lanes began
  "**Accepted"; it is accepted now only by its own acceptance heading or the backlog's Accepted list. Where the backlog
  keeps an In flight list, it alone decides, so a parked brief is not in flight.
- **The Timeline's note** says only what is true of the grid under it.

### ATRIO v2.7's gauge

- The context lines are named amounts of tokens, as the gauge names them: the short-step line, the hand-over line, the
  compaction point, the auto-compact setting. No percent is shown for a 2.7 seat, in text, hover, the status bar or the
  Prepare step.
- The role's word comes from the gauge's cycle (working, past the short-step line, at the hand-over line, handed over,
  compacting, booting), with its last moves on the role's tab. A boot the gauge never saw end is not shown as booting
  for hours. A Team Lead past the short-step line with live sub-agents reads "draining".
- The earlier gauge still reads as before, and the role's tab says which gauge a seat runs.

### Sub-agents, one click from the Team Lead

- The sidebar's "1 worker, 1 reviewer running" opens the role's tab on its **Sub-agents** section: one card per live
  sub-agent with its lane and brief (inferred, and marked), model, how long it has run, its latest step, and the
  context it holds against the cap its definition declares (684,000 tokens for ATRIO's workers and reviewers). Those
  that ended today fold below, each with how it ended. No prompt, command or path is shown.

### The Timeline is the queue

- **In progress:** each brief in flight, its open lanes first, each with the state its latest line gives and that
  line's date; finished lanes fold into one line. A lane labelled in the lanes file but missing from its list is
  shown and marked so.
- **Next:** the backlog in rank, with its own "after" wording quoted.
- **The CTO's plan:** its steps, its age, steps the board records as done (matched by name, inferred), and lanes at
  work that the plan lacks.
- **Forecast:** the CTO's own figures, quoted with their age. The panel computes no forecast and turns no hours into
  dates.

### Tests

- Three host tests that failed under load now wait for the prompt they test, not a fixed time.

## 0.3.0 (experimental)

The panel says only true things. A senior UI/UX review of 0.2.1 found the Needs you count wrong in both directions,
words that talk about you rather than to you, and roles marked idle while their workers ran. This release fixes those,
and folds in the Board and timeline work that was 0.2.2. The plan, with what was taken from the review, what was
changed and what was held back, is `docs/plans/2026-12-18-ux-review-0.2.1.md`.

**Install it from a VS Code window that holds no role panels, or after the roles have saved:** installing can reload
the window, and a reload ends every Claude Code panel in it.

### Needs you counts what waits on you, once

- **Two groups, each counted.** **Decisions** (with the answer box) and **Your next steps** (the board page's "Next for
  the CEO", no answer box), in the sidebar, the CEO page and the status bar tooltip. The headline names both, such as
  "0 decisions · 3 next steps". "Nothing waiting on you" shows only when both are empty. On ATRIO's own board this
  reads 0 decisions and 3 next steps, matching `board/BOARD.md`.
- **One ask, one card.** A line of the CTO's state that asks the same question as a brief's decision is no longer a
  second card: it is folded into the brief's card, which shows it under **Also in** with a link to its line. It folds
  only when its bullet names the brief and its words match the decision, or when it says nothing but "a question
  waits"; anything else stays its own item, so a duplicate can show but an ask is never hidden. On the sample project
  Needs you is 2, not 3.
- **Inferred asks read as summaries.** An item read from the CTO's state borrows the named brief's feature and effect,
  and its options when it matches one of the brief's decisions. With no reason given, **So what** reads *Not given*.
- **Spoken to you.** Inside the waiting phrase the panel matched ("waits for him", "his go"), an inferred question reads
  "you" and "your". The record's own words, under Details, are shown as written.

### Words that agree with the screen

- A role whose window is quiet while its workers or reviewers run reads **supervising 1 worker, 1 reviewer**, not
  idle. A finished sub-agent no longer counts as running.
- The role guard is a dot with its state in a word (**Role guard on**, **partly set**, **off**); the detail is in its
  hover and reachable by keyboard. A role's model is in its hover.
- In flight shows the brief's title first, its id muted after. Lane lines drop worktree folders and machine paths.
- With no seat on this machine, the status bar is one item, "ATRIO · no seats on this machine", not dashes. A role
  that cannot take a message shows no message box. A timeline with nothing dated says so in one sentence.
- Help's platform line says what the README says, and **Ask for help** is its main button.

### Records read as written

- A brief's **Definitions** list is read one term per item. Before, ATRIO's own list became one term, "Charter",
  holding all the others.
- A placeholder in code (`` `<board>/CHARTER.md` ``) keeps its brackets.
- A lane numbered for a brief ("Lane 2", meaning brief 2) is no longer taken for backlog item 2, and another brief's
  lane named in passing ("Lane P (brief 2) rebases onto it") is no longer this brief's lane. A lane's own line that says
  "backlog item 83" ties it to that item.
- A state cut short at its length limit no longer reads as "in review" because of a cut path; "blocked/held" is no
  longer blanked.

### From the 0.2.2 work, now part of 0.3.0

The Board and the timeline read what ATRIO already keeps for its own work, and nothing more: the roles add no record
for the panel (ATRIO's decision `board/decisions/2026-12-18-tools-read-what-atrio-keeps.md`).

- **A row per lane.** A brief's card in In progress lists its lanes, one row each with that lane's latest state line,
  taken from the lane file as it is. Where the lane file lists its lanes ("**Lane Gauge**: ..."), those are the lanes:
  a state line counts for a lane by its label ("2026-12-18 02:20 UTC Lane 83: not yet opened") or by naming it ("the
  gauge lane"), and a passing mention adds none. The file's own title is no longer read as a lane named "Planning".
- **Every item a brief carries.** A brief's `items:` line puts each of its items in In progress. A brief without one
  falls back to the backlog rows that say `(brief <id>)`, or whose words put the item in one of the brief's lanes, and
  those rows are marked as carried.
- **The plan in hours.** With no setting, the timeline reads `board/roadmap/plan.json` when the project keeps one. A
  plan in hours of work is listed below the days in its own order, with no date on any step: the panel never turns
  hours into dates.
- A path in a state line ("board/reviews/...") no longer reads as a review running.

## 0.2.1 (unreleased, experimental)

Version 0.2.1 so this build can be told apart from 0.2.0, which was also handed out as a `.vsix`.

### A box before anything is typed, and a gauge that names its lines

- Every way that types into a terminal or opens a Claude Code tab now shows a modal box first, with the whole text,
  where it goes, and **Send** or **Cancel**. Before, in the default "ask each time" mode, a short text went once you
  picked the way, with no box. A plain copy still needs no box. The panel still never presses Enter.
- Hover over a role's percentage for the tokens in use out of the window the gauge measures against, from the gauge's
  own reading (for example *551k of 967k tokens in use*). When the reading has no window size, the panel says so.
- A third line on each gauge, your own: from it, start no high-volume task in that window. It is the setting
  `atrio.heavyWorkAt` (55 by default, `0` turns it off), not a key in ATRIO's `roleopt.json`, because the gauge does
  not know it and sends nothing there. When it falls at or past the gauge's notice, the notice mark carries it.
- Each Board column has its own order, remembered: Priority (the default), Newest created, Latest finished (Done
  only), Largest estimate and Most tokens used. The two by tokens are offered only when that column's records carry
  the number (the backlog template's estimate and measured columns, a brief's grant, a report's cost), so no order
  is shown that would sort nothing.
- Each mark names its line on hover, and once the reading passes a line, a line under the bar says what it asks. The
  status bar marks a role past your line too.

### A missing reason shows

- A decision that asks you something without saying why shows **So what: Not given**, in muted italics, instead of
  leaving the row out, so a missing reason stands out. Its hover text says you can ask the role for the reason
  before you answer. This replaces the earlier rule that an empty "So what" is left out.
- The one exception is a sentence read from the CTO's state file that asks no question and offers no options. It may
  be a status note rather than an ask, so the panel cannot tell whether a reason was owed, and the row stays out.
- Nothing is filled in: the panel never writes a reason the record does not give.

## 0.2.0 (unreleased, experimental)

Version 0.2.0 so a build from here on can be told apart from the earlier 0.1.0 builds handed out by hand. The
notes below cover everything since the first build.

### CI on macOS

- CI runs the tests and the real-VS-Code suite on macOS too, beside Linux and Windows.

### A shorter sidebar and a denser Board

- One decision open at a time in the sidebar: opening one folds the others, and folded ones are plain rows.
- The Organisation block shows a role's reset buttons only when it nears its notice line or has handed over;
  otherwise one link opens them. Safe reset hides in the sidebar while its setting is off. With no seat file on the
  machine, the roles are one line each.
- The sidebar no longer repeats the view's own Map, Board, refresh and help buttons; the ATRIO version moves to its
  footer.
- Board cards are two lines while closed, with the dates in the details; brief ids drop the project prefix.

### The Board reads ATRIO's own board; the sidebar opens it; a calmer Needs you

- A backlog row is tied to a brief only when the record says that brief does it (a Brief column, `(brief <id>)`, or
  the brief naming the item in its frontmatter or title). Before, any brief id in a row moved it, so on ATRIO's own
  board a row that cited the brief a finding came from was shown as done, and a brief cited by several rows showed
  more than once. Now each row is one card, keeps its own id and title, and names its brief in its details.
- An empty Backlog column says why, and the panel's log lists how the board was read.
- Clicking a Backlog or In flight item in the sidebar opens the Board on its card, opened and marked, instead of
  the backlog file's line. A redraw keeps where each column was scrolled.
- In the sidebar each decision waiting on you is one line until you open it, with Expand all and Collapse all; the
  panel remembers which you opened. The count and the card edge use the theme's own accent, not the warning colour.
- The editor tabs no longer start with a hexagon.
- After a design review: a decision with no feature named takes its headline from its first sentence, with an
  "inferred" tag, not a note about where it came from; an empty "So what" is left out.
- The Board opens in rank order, the same order as the sidebar; one ring marks the card a click opened.
- Sidebar rows, timeline rows and map nodes work from the keyboard (Tab, then Enter or Space), with labels for
  screen readers.
- Calmer colours: priority and stage text stays in the normal text colour, with the colour on the border; footnote
  marks are muted.

### Board, Help, and a shorter sidebar

- A Board tab in the middle of the window: Backlog, In progress (with its stage in the work cycle) and Done, each
  scrolling on its own, newest first or by rank, with a filter. A row shows the task's id; opened, it shows what the
  task was given and what it took, in tokens, and its calendar days from brief to acceptance, with links to the brief,
  the lane file, the report and the backlog line. It only reads. Dates ATRIO 2.6 does not record are taken from git
  and marked as such.
- A Help tab (the `?` button): common questions, tips, and buttons to report a bug or ask for help in this
  extension's GitHub issues, plus one that copies the versions and the system for a report.
- The sidebar is the short version: each list shows its first four items with a count such as "4 of 6"; the sidebar's Backlog counts the same items as the Board's, and the count
  opens the full tab. New commands open the Board, the decisions waiting on you, and Help.

### One logo

- The extension uses ATRIO's three-people logo: the full logo as the Marketplace icon, and a one-colour cut of it
  (the lead and arc over the trio) in the activity bar, the sidebar view and the panel's tab. The placeholder
  hexagon is gone.
- Publisher is `atriostandard`, so the extension's ID is `atriostandard.atrio-vscode`.

### Decisions as an executive summary

- Each decision waiting on you shows the feature and its effect on top, then What, So what and Now what, with the
  options as buttons and the recommended one marked; the record's full text folds away under Details. Where ATRIO
  2.6 has no labelled field for a part, it is cut from the record's words and marked with `*`.
- You answer right under the question, in the sidebar and on the CEO page: pick an option or type your own words.
  The confirmation that shows the whole text opens in the middle of the window, not at its top edge.
- A brief that lists several decisions shows each one on its own.
- A project glossary (`board/GLOSSARY.md` or `docs/glossary.md`, and the in-flight briefs' Definitions) is read, never
  written: its terms are underlined in decisions with their meaning on hover, and listed on the CEO page.
- `atrio.grillMe` (off by default) adds Grill me first: the role that asked questions you on the decision before you
  answer, through the same confirmation as any message.

### The ATRIO icon always shows

- The extension starts in every window, so its icon is in the activity bar even when no ATRIO project is open (it
  was hidden then, which looked like a failed install).
- With no project, the sidebar says why, with buttons to open the project folder, choose it, or show the log. A
  chosen folder is remembered for the window; no settings file is written.
- A window opened on the folder above the repo finds the project one level below it.
- The integration suite also runs in a window with no project, on Windows and Linux.

### Second live run: a pseudo organisation

A small made-up project (`demo/pseudo_org.py`) set up with ATRIO 2.6's own board and gauge, driven through a two-brief
work cycle in a real VS Code on Linux while the panel watched (`test/integration/live/`). Fixed from what it showed:

- Background workers and reviewers now show as finished when Claude Code's task notification arrives, instead of
  staying "running" for minutes; the false "sub-agents still run" warning before Save and Safe reset is gone.
- A compaction no longer drops background agents that still run.
- A new gauge reading shows within about two seconds while a panel view is visible (it could take ten).
- The Team Lead's report to the CTO is mapped as Report, Team Lead to CTO (it showed as a plan to the workers), and
  commits made in the same second keep their order.
- Backlog items accepted with a measured cost (ATRIO's template keeps them on the backlog) are no longer listed as
  open; the sidebar says how many it left out.
- Lanes written as "R1 sums: ..." are read; Needs you no longer repeats a question that a brief record already asks,
  and keeps brief ids in their own case.
- A role's page shows its window size and where that number comes from (installation profile or the project's
  `.claude/roleopt.json`).

### Live test and polish

Run in a real VS Code on Linux against ATRIO's own board (v2.6), a sample project and broken or very large ones.

- Activity map: one line per direction between two roles instead of one arrow per move, so a busy day stays
  readable; `×N` on a line counts its moves and a click lists them. Arrowheads touch the boxes; the two directions
  of a pair part. The list keeps every move.
- Needs you: lines from the CTO's state are cut at whole sentences, never mid-clause.
- The map names its span in words, such as "the last 2 days" (it said "the last hours"), keeps the time column on one line, and no longer repeats a
  review's verdict.
- A folder with no history, or no commit on the integration branch, says so in words instead of showing a git error.
- The history is read again only when the branch moves; a steady stream of file changes still refreshes the views
  within two seconds.
- Several ATRIO projects in one window: the sidebar names the one shown and offers Switch.
- An empty backlog says so; a Safe reset that is turned off no longer looks like a warning.
- The README shows the views; the Marketplace entry is marked preview.

The first build, from the CEO's design request (`docs/design-request.md`). Built inside the ATRIO repo as the
"CTO panel", then moved to its own repo, with its history, as ATRIO for VS Code: it shows the whole organisation,
not only the CTO's seat. Settings, commands and views now use the `atrio.` prefix.

- Sidebar: Needs you (with Answer), the organisation with each role's gauge, state and reset buttons, the workers and
  reviewers under each Team Lead, the briefs in flight with their lanes, the top of the backlog.
- Editor tabs: the activity map of the last 24 hours, the five-day timeline, one tab per role, the CEO's page.
- Status bar: each role's gauge and the role guard.
- Prepare (55 %) and Save (60 %) deliver the gauge's own texts by clipboard or terminal, never sent for you; a save
  is marked recorded when the gauge records the hand-over.
- Experimental, off by default: Safe reset (`/compact`), the Claude Code tab link, the model summary of an event.
- Read-only: no file is written. Untrusted folders get the records only.
