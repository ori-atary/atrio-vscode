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
