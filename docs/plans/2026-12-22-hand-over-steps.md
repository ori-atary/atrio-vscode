# The hand-over as three steps, in order (ATRIO item 144)

**Asked by:** the CEO, 2026-12-21, with an addendum (atrio, `board/decisions/2026-12-21-request-vscode-handover-option.md`).
**Class:** M. **Release:** the one after 0.4.1. **Base:** 0.4.1 once it is merged; it shares `media/common.js`,
`media/main.js` and `viewModel.ts` with PR 13, so it rebases on that if PR 13 lands first.

## Outcome

Each role has one button set, **compact-roleopt**, in place of Reset and message: **1 Prepare to reset**, **2 Save
before reset**, **3 Compact**. A step can be pressed only when the one before it is done. A done step has a green tick
and says what was done and when. The CEO can start the set at any time, before or after the short-step line. The panel
still sends nothing by itself: he confirms each step.

## When a step counts as done

A tick is a claim, so each needs a record. "Sent" is not "done".

| Step | Done when | If that cannot be read |
|---|---|---|
| 1 Prepare | The role's transcript shows the notice arriving after it was sent, and the role's turn after it ended; or the gauge's cycle says it gave its own notice (`warned` or later) | With transcripts off or not found, the panel says so and asks the CEO to confirm the role answered. The tick then reads "confirmed by you" |
| 2 Save | The gauge shows the hand-over (`handed_off`, dated after step 1), and git shows the role's state file committed and pushed | It says which of the two is missing. Step 3 stays off |
| 3 Compact | The gauge saw a pre-compact, then a session start, and cleared the hand-over mark | "Not recorded", as today |

A finished step 3 clears the ticks, for a new cycle. A new step 1 does too. Ticks are worked out from the records on
each refresh, not remembered from a press, so they survive a reload of the window.

## The boxes

- **Step 1 is a yes/no box** that states: what the role is doing now (working or quiet, live sub-agents, a merge or a
  hold in flight, messages its state file lists as not handled), its reading against its named lines, and that the
  window will compact and boot again in place, as the same role.
- **Work still running.** For a Team Lead with live workers or reviewers, or a merge in flight, steps 2 and 3 open a
  plain notice first, such as: "The Team Lead still has 2 workers and 1 reviewer running. Let them finish first: their
  results would arrive after the hand-over." It names them. **Wait** is the default button, **Go on anyway** the other.
- A disabled step says why, in words, on the button's hover and to a screen reader.

## Decided, and why

- **The free message box goes** from the role cards, as asked. Answering a decision from Needs you stays.
- **Step 3 leaves the "experimental" setting** and becomes part of the set, since the CEO asks for it as the third step.
  A compaction typed by hand is still not proven live to run the gauge's hooks (atrio, `docs/harness-facts.md`), so the
  button says "not yet proven by hand" until one real run is recorded.
- **The panel does not run git push or any write.** It only reads whether the state file is committed and pushed.

## Definition of Done

- Tests for every row of the table, for order (2 refused before 1, 3 before 2), for ticks after a reload, for the
  notice with live sub-agents, and for each fallback. Host tests press the real buttons.
- A read-only check on ATRIO's live roles shows the right step for each.
- README and CHANGELOG. A fresh reviewer.
- **One live run by the CEO** on a quiet role, all three steps. It settles the "not yet proven" label.

## Lane

One lane, one worker: `src/actions/resetSteps.ts`, `stepRules.ts`, the role card in `viewModel.ts`, `media/common.js`,
`media/sidebar.js`, the role page in `media/main.js`, `package.json`, tests. No other lane runs in those files.

## Last fix round (after the third review)

**The run guard, read whole.** One run per seat at a time, for all four kinds of press (the three steps and a message),
held in memory by `ResetSteps.run`.

- **It locks** when `run` starts, before anything is awaited. The two "confirmed by you" boxes do not use it.
- **It unlocks** in one place, the `finally` in `run`: on success, on No or Esc in any box, on a refusal, on an error. A
  window reload drops it.
- **So it sticks exactly when something awaited inside never settles.** What is awaited: a fresh reading (settles: at most
  two builds, and git has a time limit); the modal boxes and pick lists (settle when closed, and the CEO sees them); the
  workspace memory and the clipboard (settle); and two that may not settle with nothing on screen:
  1. **a refusal's notification**, which settles only when it is closed, and hides itself long before that;
  2. **a terminal's `processId`**, which VS Code settles only when the terminal gets one. It is awaited for every open
     terminal once a seat is bound to one.

**What this round changes, and nothing else:**

1. A refusal is shown and not waited for, everywhere in `ResetSteps`. A failure to show it is logged, never thrown.
2. Reading a terminal's process id waits at most two seconds, then counts as unknown (the match by name still applies), in
   `boundTerminal` and in `bind`. The timer is cleared.
3. Words in "Work in flight" or "Messages received" that belong to no list item are never dropped without a word. With no
   items, today's "has text ... did not read as a list" sentence stays, also where the only item was "None.". With items,
   the box adds one sentence after the list, saying that the section also has text outside the list, to read there. A plain
   "None." line, blank lines, HTML comments and an item's own continuation lines are not such words.
4. The guard's sentence is true before the first box shows: "The last press for this window is still open or being
   checked. If a box is open, answer it first."

**Done when** each change has a test that fails without it: a `refuse` that never settles, then a second press on the same
seat that goes through; a terminal whose `processId` never settles, then the same; a list with a paragraph above it, and
"- None." with a paragraph under it. Typecheck, unit and host suites pass.

**Correction to the list of what is awaited:** opening a Claude Code tab (experimental, off by default) also waits, on
VS Code's own dialogs, so never with nothing on screen.

## Filed, not fixed

- **Finding a bound terminal:** names are matched on the list taken before the wait of up to two seconds, so a terminal
  opened or closed in that time is missed; the wait is not cut short once the right id is in; an id that comes back
  empty counts as not in yet; a rejected id is not caught.
- **Kept knowingly:** when every id is known and none matches, the one terminal with the bound name is still offered,
  because ids change when VS Code restarts. The box names the terminal before anything is typed.
- **Reading a state file:** words in a sub-heading with nothing under it are dropped; a line that opens with `<` and ends
  with `>` counts as no words; list items inside an HTML comment are read as work.
- **Not proven live:** step 3 on a real role window.
