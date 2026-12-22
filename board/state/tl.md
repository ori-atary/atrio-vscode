# State: Team Lead, ATRIO for VS Code

Written 2026-12-22, by the fresh window. Kept clean for a public repository: no quotes, no machine
paths. In git since 2026-12-22, on the CEO's yes.

## Work in flight

- **Brief `atrio-20261222-4`.** Last ruling: cto/6. Spend at the hand-over about 101M, half of it in the old window. To
  end item 144: 5M central, 8M buffered, ceiling 109M. The several-Team-Leads screens get their own number later.
- **The run guard, read whole** (cto/6; done 2026-12-22 in the fresh window). It locks when a press starts, before anything
  is awaited, for all three steps and messages. It unlocks in one place, the `finally` in `ResetSteps.run`: success, No
  or Esc, refusal, error; a reload drops it. It sticks only when something awaited never settles with nothing on screen.
  There are two such waits: a refusal's notification (the review's M1) and a terminal's `processId` (new; read in VS
  Code's code, not seen live). A fourth FAIL goes to the CTO with options.
- **Item 144, the hand-over steps:** branch `design/0.5.0-handover`, head `27c4c72` plus the plan of the last fix round (`82a8b29`),
  local only; a worker builds that round. Three reviews; the last
  one is FAIL on one Must:
  - **M1:** the one-run-per-seat guard stays locked after a refusal until its notification is closed
    (`src/actions/resetSteps.ts:222-232`, `refuse` in `src/actions/deliver.ts`). Do not wait for the notification
    inside the guarded run. Test it with a `refuse` that never settles.
  - **S1, S2:** words beside a list in the state file, or after "None.", are dropped without a word
    (`src/data/board.ts:935`). S3: the guard's sentence before the first box shows.
  - Then a review of that commit alone, every suite, merge with main, and the push. The CEO has said yes to that push
    once the review passes. A release needs its own yes.
  - One live run by the CEO on a quiet role settles the "not yet proven by hand" label on step 3.
- **Several Team Leads:** branch `design/0.5.0-tls`, head `4bcf055` plus plan commits, local only. The reading half is
  built; its fix round has not been reviewed. The screens start after item 144 merges, sized again first. Plan:
  `docs/plans/2026-12-22-several-team-leads.md` on that branch.

## Waiting on others

- **PR 13** (the CEO page) and **PR 11** (Install ATRIO) failed their reviews; their author fixes them. Review the next
  heads, starting from the saved reports. PR 11 gets a release of its own, not in the next two.
- **Machine hold:** ended (`atrio-20261219-1/cto/15`; the last quiet merge run has landed).

## Released

- **0.4.1:** main and tag `v0.4.1` at `76e9819`, a pre-release on GitHub with the `.vsix`, compared and identical. CI on
  it was still queued on 2026-12-22 at 07:00: check it.

## Open checklist

- [ ] A release of the hand-over steps needs the CEO's own yes: ask when it is ready.
- [ ] Ping the CEO when the hand-over steps are ready as a `.vsix`; he asked for it.
- [ ] Next release: show a lane's last known state when its latest line gives none.
- [ ] A test in `webview.test.ts` ("Ended today") fails in the first 15 minutes after 00:00 UTC. The "quick look" host
      test fails under load.
- [ ] Remove the worktrees of merged lanes.

## Local notes

- Full review reports: `.claude/reviews/` (never in git: some describe gaps that are still open).
- Consults with the Architect: `board/consults/<brief id>-<n>.md`, cleaned. First id: `atrio-20261222-4/vscode-tl/1`.
- A role does not edit its own skill (cto/6): ask first. The CEO confirmed the two earlier edits on 2026-12-22: the boot
  step that reads this file, and the rule against killing processes by image name.
- Questions go to the CTO. Pushes to main, releases and anything public need the CEO's own yes.
