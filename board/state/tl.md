# State: Team Lead, ATRIO for VS Code

Written 2026-12-22, by the fresh window. Kept clean for a public repository: no quotes, no machine
paths. In git since 2026-12-22, on the CEO's yes.

## Work in flight

- **Brief `atrio-20261222-13`** (several Team Leads; 23M / 35M; last ruling cto/2). Order D, A, B. A lane past its buffered size
  stops and tells the CTO before its next round.
  - **D**, a Team Lead's window is never shown as another's: branch `design/0.6.0-named-seats`, head `d57705e`, in review.
  - **A**, the built reader on `design/0.5.0-tls`: in review; it merges after D (both change `src/data/snapshot.ts`).
  - **B**, the screens: after A. Sizes at the end of `docs/plans/2026-12-22-several-team-leads.md` on that branch.
- **Brief `atrio-20261222-4`:** all merged; the closing report goes to the CTO.
- **The CEO page (item 146, PR 13): merged to main** on 2026-12-22 with its seven public checks green. It ships in the version
  after 0.5.0. What is filed: the end of `docs/plans/2026-12-22-ceo-page-fix-round.md`.
- **Item 144, the hand-over steps: merged to main** on 2026-12-22, after two passing reviews (`6c2ac72`, `75fe882`). What is
  filed is at the end of `docs/plans/2026-12-22-hand-over-steps.md`.
  - One live run by the CEO on a quiet role settles the "not yet proven by hand" label on step 3.
## Waiting on others

- **PR 11** (Install ATRIO): failed at `dc9e407`; its author fixes it. It gets a release of its own, not in the next two.
- **Machine hold:** ended (`atrio-20261219-1/cto/15`; the last quiet merge run has landed).

## Released

- **0.5.0** (the hand-over steps): main and tag `v0.5.0`, on the CEO's yes of 2026-12-22. The CEO attaches the `.vsix` to the
  GitHub release (SHA-256 begins `94f002b8`): compare it once it is there. Its seven public checks are green.
- **0.4.1:** tag `v0.4.1` at `76e9819`, a pre-release on GitHub with the `.vsix`, compared and identical.

## Open checklist

- [ ] Next release: show a lane's last known state when its latest line gives none.
- [ ] A test in `webview.test.ts` ("Ended today") fails in the first 15 minutes after 00:00 UTC. The "quick look" host
      test fails under load.
- [ ] Remove the worktrees of merged lanes.

## Local notes

- Full review reports: `.claude/reviews/` (never in git: some describe gaps that are still open).
- Consults with the Architect: `board/consults/<brief id>-<n>.md`, cleaned. First id: `atrio-20261222-4/vscode-tl/1`.
- A role does not edit its own skill (cto/6): ask first. The CEO confirmed the two earlier edits on 2026-12-22: the boot
  step that reads this file, and the rule against killing processes by image name.
- When a lane passes its token limit, tell the CTO before the next round starts (cto/10). Measure after every round.
- Questions go to the CTO. Pushes to main, releases and anything public need the CEO's own yes.
