# Lessons taken from other VS Code extensions, and from agent tools in particular

The CEO asked the build to learn from where others went wrong. These are the failures that recur in public issue
trackers and in VS Code's own guidance for extensions that watch files, draw webviews or drive an agent, and what
this panel does about each. Each rule names the code that keeps it and the test that checks it.

## Watching and refreshing

| What goes wrong elsewhere | What the panel does | Where |
|---|---|---|
| A watcher on the whole workspace (`**/*`) wakes on every build output and `node_modules` change, and the extension host runs hot. | Narrow watchers on the board, the seat files and `.claude/` only. The gauge and transcripts live outside the workspace, where watchers are unreliable, so they are polled, and only while a view is visible (four times slower while hidden). | `src/model.ts` |
| Each file event starts a full re-read; a burst of events (a merge, a checkout) starts dozens that overlap and finish out of order. | One refresh at a time, a 400 ms debounce, and a dirty flag: events during a refresh cause exactly one more. | `src/model.ts`; host test "a hidden sidebar slows the poll" |
| Every refresh re-posts the whole state to the webview, which redraws and loses the scroll position and focus. | A view is posted only when the snapshot changed; the page keeps focus, selection and typed drafts across a redraw. | `src/model.ts`, `media/main.js`; page test "state survives a reload" |
| A timer is left running after the extension is deactivated, or restarted by a view that reports itself hidden during shutdown. | Every timer is owned by a disposable and checked against a disposed flag. | `src/model.ts`; host test "after deactivation no timer is left running" |

## Webviews

| What goes wrong elsewhere | What the panel does | Where |
|---|---|---|
| `retainContextWhenHidden` keeps every hidden webview alive and its memory with it. | Not used. The page saves its own small state (open tab, selection, drafts) with `setState` and is posted fresh data when shown. | `src/views/*.ts`, `media/*.js` |
| Record text (a commit subject, a brief title, a transcript line) set as HTML, so a crafted line runs script in the webview. | A content security policy with a per-load nonce, local scripts only, no inline handlers; every text set with `textContent`; styles set through the CSSOM. | `src/views/html.ts`, `media/common.js`; page test "a record's text is never markup" |
| The webview can ask the extension to do anything (open any path, run any command). | The page sends intents from a fixed list, each checked for type; a file it asks to open must be inside the project, or be a sub-project's state file that the snapshot itself names, in a trusted folder with transcripts on (`test/host/teamLeads.test.ts`). | `src/controller.ts`; host test "webview asks the controller rejects" |

## Driving an agent

| What goes wrong elsewhere | What the panel does | Where |
|---|---|---|
| An extension types into an agent's terminal and presses Enter for the user, so a wrong or stale text runs. | Nothing is ever sent. Text is copied, or typed into a terminal with no Enter, or opened in a Claude Code tab typed and not sent. | `src/actions/deliver.ts` |
| A line break inside typed text acts as Enter in a terminal. | Text with a line break or any control character goes by the clipboard only. | `deliver.ts` `clipboardOnly`; host test "the delivery guards" |
| A project's own config is trusted to say what to type or run, so a cloned repository can make the extension type a command. | In an untrusted folder: clipboard only, no git, no model call, and the path and command settings cannot be set by the folder. Names typed after `/` must be plain skill names. | `deliver.ts`, `package.json` `restrictedConfigurations`, `src/data/project.ts`; unit tests "guards" |
| A branch name from config reaches git as an option (`--output=...`). | Plain branch names only, and `--end-of-options` before the branch. | `src/data/project.ts`, `src/data/activity.ts`; unit test "git is never run with an option" |
| The same conversation opened in two places writes over itself. | The Claude Code tab way is experimental and says to close the role's other tab first. | `package.json` setting text, `docs/windows-check.md` step 6 |
| A button reports success because the text was sent, not because the effect happened. | A save is *waiting* until the gauge records the hand-over, then *recorded*, or *not recorded* after 20 minutes. Safe reset counts only a pre-compact hook followed by a new session with the hand-over mark cleared; a resumed window does not count. | `src/actions/resetSteps.ts`; host tests on the save and Safe reset |
| A destructive step offered while the agent is mid-task. | Safe reset is off by default, refused without a recorded hand-over, warns on a busy window or live sub-agents, and checks again after the warning. | `resetSteps.ts`, `stepRules.ts` |
| A model call started on every refresh, with no cap, from the project folder (so it loads the project's hooks). | One call per click, after a modal that names the cap; `--max-budget-usd`, no tools, no saved session; run from the temp folder; killed on shutdown. | `src/actions/explain.ts`, `src/controller.ts` |

## Windows

| What goes wrong elsewhere | What the panel does |
|---|---|
| `spawn('claude')` fails on Windows, where the command is a `.cmd` launcher that needs a shell; using a shell instead opens the door to quoting bugs. | No shell. The error says to give the full path of `claude.exe`. |
| A debounce that restarts on every event never fires while a tool keeps writing (a long agent run, a watch build), so the view freezes on stale data. | The debounce has a ceiling: under a steady stream of events the views still rebuild within two seconds. | `src/model.ts`; host test "a steady stream of file events still rebuilds within two seconds" |
| The same git history is read again on every refresh, though nothing moved. | The history is kept for two minutes and read again at once when the branch tip moves. | `src/data/activity.ts`; unit test "the history is read again when the branch moves" |
| Paths built with `/` or compared as strings break on `C:\` and on case. | `path` throughout; record links are relative with `/`, converted on open. |
| Tests that only ever ran on Linux. | The integration suite is written to run on Windows (`docs/windows-check.md` step 1). |

## Honesty in the UI

- A view with no record says so ("no reading", "no state line yet", "not read") instead of drawing a guess.
- Lines inferred from wording, not from a record meant for the purpose, are marked *inferred* with their source line.
- Each experimental setting says in its own description what is not proven.

## From the live run (December 2026)

Run in a real VS Code against ATRIO's own board, the first board with weeks of real history. What a fixture did not show:

- One arrow per event is unreadable on a real day (sixty moves, most between the same two roles). The map draws one
  line per direction and counts its moves; the list keeps every move.
- A sentence split on `;` or `.` cuts a real state line mid-clause or inside a file name. Needs you splits only where
  a sentence ends and the next starts with a capital.
- A raw git error ("fatal: ambiguous argument") reaches the user on a new repository. The panel says what is missing
  and where the branch name comes from.

## From the second live run (December 2026)

A pseudo organisation on ATRIO 2.6, written in ATRIO's own formats, with the panel watching in a real VS Code:

- A background agent's end does not arrive as a tool result. Claude Code writes a task notification later, as a user
  line. Reading only tool results kept finished workers "running" until a timeout and raised a false warning.
- A compaction ends foreground tool calls, not background ones. Dropping both lost agents that were still working.
- Files outside the folder (gauge, transcripts) have no watcher. A slow poll made a gauge change take up to ten
  seconds to show; a quick look at the known files' times, only while a view is visible, brings it to about two.
- ATRIO's templates keep accepted items on the backlog with their measured cost. A reader that lists every row
  shows finished work as open.
- The same question can sit in a brief record and in the CTO's state. Needs you should list it once.

