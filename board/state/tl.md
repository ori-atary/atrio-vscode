# State: Team Lead, ATRIO for VS Code

Written 2026-12-22, last changed late that evening; no agent runs. Kept clean for a public repository: no quotes, no machine
paths. In git since 2026-12-22, on the CEO's yes.

## Work in flight

- **No open brief.** `atrio-20261222-18` (the website true at v2.8) is accepted and closed. Site pull request 14
  merged at `b750180`, deployed, read live. Built again the same evening for the new README, and read live: nothing to correct. With the CTO: two
  lines in ATRIO's `docs/vision.md`. Site pull request 15 (small tasks, no claim on speed or cost) merged at `84c204d`, read live (vscode-tl/6).
- `atrio-20261222-13` (several Team Leads) is accepted and closed (cto/12): PR 14 merged at `d4a4879`, released as
  0.6.0. What is filed is ATRIO's backlog item 168, and the end of the plan.
- **Brief `atrio-20261222-4`:** accepted and closed (cto/11).
- **The CEO page (item 146, PR 13): merged to main** on 2026-12-22 with its seven public checks green. It ships in the version
  after 0.5.0. What is filed: the end of `docs/plans/2026-12-22-ceo-page-fix-round.md`.
- **Item 144, the hand-over steps: merged to main** on 2026-12-22, after two passing reviews (`6c2ac72`, `75fe882`). What is
  filed is at the end of `docs/plans/2026-12-22-hand-over-steps.md`.
  - One live run by the CEO on a quiet role settles the "not yet proven by hand" label on step 3.
## Waiting on others

- **PR 11** (Install ATRIO): failed at `dc9e407`; its author fixes it. It gets a release of its own, not in the next two.
- **Machine hold:** none now; no heavy build or test while an ATRIO merge run goes.

## Released

- **0.6.0** (several Team Leads, the CEO page): main and tag `v0.6.0` at `7db5687`, seven public checks green, a pre-release on GitHub with
  the `.vsix` (SHA-256 begins `a8ff2a99`), downloaded and compared: identical. GitHub only, not the Marketplace.
- **0.5.0** (the hand-over steps): main and tag `v0.5.0`, on the CEO's yes of 2026-12-22. No release page of its own; 0.6.0's note covers it.
- **0.4.1:** tag `v0.4.1` at `76e9819`, a pre-release on GitHub with the `.vsix`, compared and identical.

## Checklist

- [ ] Speed: `isReport` in `src/data/activity.ts` runs one `git show` per commit in sequence, over 15 s after a branch moves. A
      small lane of its own; offer it to the CTO.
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
- `gh` is installed and signed in, but not on the PATH: use "/c/Program Files/GitHub CLI/gh.exe". Public checks run only on main and on
  pull requests. A hook blocks `git commit -a`, and a command that holds `git commit` and `git tag -a` together.
- While `atrio-merge.lock` stands in ATRIO's git folder, run only the tests of the files changed.
- Questions go to the CTO. Pushes to main, releases and anything public need the CEO's own yes.
