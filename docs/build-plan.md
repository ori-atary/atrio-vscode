# Build plan: the CTO panel for VS Code

This page is the brief, the lane plan and the architecture note for the first build of the panel, written the way an
ATRIO organisation writes them (STANDARD §4). It was run by hand, in one cloud session, not by a live ATRIO
organisation: no role windows, seats or guards ran there. Where a step of the standard needed a role, the step was
followed in writing and a fresh reviewer read the result. The board is untouched: this page stands in for the brief
and the lane file, and the CTO decides what, if anything, goes on the board.

The design request is `docs/requests/vscode-cto-panel.md`. The CEO moved it from "not for now" to "build it now" on
2026-12-15, with the words: "VFS should cover everything we talked about in the mock. Be extensive and in details",
and "make sure you cover things properly. Try to learn from lessons that others failed with doing a VS Code
extension, especially for agentic workflows."

## The brief

**Outcome.** The CEO opens VS Code on an ATRIO project and sees, without typing anything: what waits on him, each
role with its context gauge and what it is doing, the workers and reviewers under each Team Lead, the briefs in
flight, the top of the backlog, who sent what to whom in the last 24 hours, and the next five days by task. From the
same panel he can put the 55 % and 60 % steps, a message, or his answer to a decision into the right role window,
and he sends it himself. Nothing is drawn from data that does not exist; a view with no record says so.

**Class.** Standard. The panel writes no repository file, holds no seat and is not a role. The one step with an
unproven effect (Safe reset, a manual compaction) ships off, behind an experimental setting that says what is unproven.

**In scope.** Every view of the CEO's mock-up: the sidebar (Needs you, Organisation with gauges and per-role
buttons, In flight, Backlog top), the editor tabs (Activity map with hover and click detail, Timeline of five days, a
tab per role, the CEO's page) and the status bar. Unit tests on fixtures that copy the real board formats, a headless
integration test in a real VS Code, a `.vsix`.

**Out of scope.** Anything past five days, portfolio views or long-range planning (the fuller control panel's job);
token spend before item 29's reading exists; launching, killing or answering for a role; any change to the standard,
the board, the gauge or the guards; publishing to the Marketplace.

**Decisions for the CEO.**
1. The build's development tools come from npm (TypeScript, esbuild, mocha, the VS Code test runner and packager).
   They are dev-only: the shipped `.vsix` has no runtime dependency. ATRIO's rule is that a new dependency needs the
   CEO's go. Default: keep them, dev-only, in this folder alone.
2. Whether the panel ships inside the plugin (item 49) or apart. Default: apart, as a `.vsix` the CEO installs, until
   the plugin exists.

**Acceptance.** Each view names its record; every button shows what it sends and to which window and sends nothing
by itself; the unit and integration suites pass; the `.vsix` installs; ATRIO's own suite still passes; a reviewer
who did not build it reads each lane.

## The challenge (STANDARD §4 step 2)

- **The panel cannot type into a Claude Code panel window.** The Claude Code extension offers no API for it. What it
  does offer, documented: a link, `vscode://anthropic.claude-code/open`, that opens a tab with a prompt already
  typed in and not sent, optionally resuming a session by id. Opening a session that is already open in another tab
  is not documented; the docs warn that one conversation used in two places can mix its messages. So this road is
  experimental, and the default road is the clipboard plus focusing the Claude Code view.
- **A role window in an integrated terminal can take typed text** (`Terminal.sendText` with no Enter). The CEO
  presses Enter. The panel never presses Enter for him.
- **A manual `/compact` is not proven to fire the gauge's hooks the way an automatic compaction does**
  (`docs/harness-facts.md`). Safe reset therefore stays off unless the CEO turns on its experimental setting, and it
  is refused until the gauge's state shows the hand-over recorded.
- **Workers and reviewers have no record of their own while they run.** The only live trace is the Team Lead's
  transcript (the sub-agent call with its short description) and the sub-agent transcripts beside it. The panel reads
  those on the CEO's machine only, and can be told not to.

## The lanes

| Lane | What | Files | Hands to |
|---|---|---|---|
| D, data | Read every record into one snapshot, with each item's source file and line. No `vscode` import, so it is unit-tested in plain Node. | `src/data/**` | V, A |
| V, views | The sidebar and editor webviews, the status bar, the HTML shell with a strict content policy. | `src/views/**`, `media/**` | A |
| A, actions | Reaching a role window: clipboard, terminal, Claude Code link; the reset steps and their guards; the opt-in long explanation. | `src/actions/**` | T |
| T, tests and package | Fixtures copied from the real formats, unit and integration suites, the `.vsix`, the Windows check list. | `test/**`, `docs/windows-check.md` | the CEO |

Merge order: D, then V and A, then T. Each lane gets a review by a fresh reviewer that did not write it; the review
notes are in `docs/reviews.md`.

## The architecture

```
 workspace folder (an ATRIO project)            the machine, outside the project
 |- board/BACKLOG.md, briefs/, decisions/      |- <claude config>/roleopt-state/<session>.json  (the gauge)
 |- board/state/<role>.md                      `- <claude config>/projects/<slug>/<session>.jsonl (transcripts)
 |- docs/consults/, board/reviews/
 |- .claude/roleopt.json, atrio.json, settings.json
 |- .claude/atrio/seats/<seat>.json
 `- git log of the integration branch
            |                                       |
            `--------------> src/data (plain Node) <+   read-only, bounded reads, each item with file:line
                                   | Snapshot (JSON)
                                   v
                     src/model.ts: one refresh at a time, debounced
                     file watchers on the project; polling of the gauge and transcripts while a view is visible
                                   | postMessage
              +--------------------+---------------------+
              v                    v                     v
       sidebar webview      editor webview          status bar
       (needs, org,         (map, timeline,          (per role %, guard)
        flight, backlog)     role tabs)
              | button: an intent, never text to run
              v
       src/actions: shows what goes where, asks, then clipboard / terminal (no Enter) / Claude Code link (prefilled)
```

Rules the build keeps:
- **Read, never write.** No file in the project or the machine's Claude folder is written. The only state the panel
  keeps is VS Code's own workspace memory of which window the CEO picked for a role.
- **One source per item, shown.** Every item carries the file and line it came from, and the UI links to it.
- **Bounded work.** Files over a size cap are read in part; transcripts are read from their tail only; git runs with a
  time-out and a commit cap; a refresh never overlaps the previous one; updates to the UI are coalesced.
- **No runtime dependencies.** VS Code's API and Node's standard library only.
- **Workspace trust.** In an untrusted folder the panel shows the records and nothing else: no git, no terminal, no
  model call.
- **Plain text in the UI.** Record text reaches the webview as data and is set with `textContent`; the webview has a
  content security policy with a nonce and no remote content.

## Estimate

Not in tokens: this build ran on the CEO's Duet credit, not an ATRIO grant, so it has no grant to measure against.
