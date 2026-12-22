# State: Team Lead, ATRIO for VS Code

Written 2026-12-22, by the fresh window. Kept clean for a public repository: no quotes, no machine
paths. In git since 2026-12-22, on the CEO's yes.

## Work in flight

- **Brief `atrio-20261222-4`.** Last ruling: cto/6. The several-Team-Leads screens need their own number first.
- **Item 144, the hand-over steps: merged to main** on 2026-12-22, after two passing reviews (`6c2ac72`, `75fe882`). What is
  filed is at the end of `docs/plans/2026-12-22-hand-over-steps.md`.
  - A 0.5.0 `.vsix` is built from the local branch `release/0.5.0` (the version bump, not pushed). The release waits for
    the CEO's yes: then push the bump to main, tag, and attach that file.
  - One live run by the CEO on a quiet role settles the "not yet proven by hand" label on step 3.
- **Several Team Leads:** branch `design/0.5.0-tls`, head `4bcf055` plus plan commits, local only. The reading half is
  built; its fix round has not been reviewed. Next: merge main in, review the
  fix round, size the screens again, and take the number to the CTO before starting them. Plan:
  `docs/plans/2026-12-22-several-team-leads.md` on that branch.

## Waiting on others

- **PR 13** (the CEO page) and **PR 11** (Install ATRIO) failed their reviews; their author fixes them. Review the next
  heads, starting from the saved reports. PR 13 has new commits, up to `ee96168`. PR 11 gets a release of its own, not in the next two.
- **Machine hold:** ended (`atrio-20261219-1/cto/15`; the last quiet merge run has landed).

## Released

- **0.4.1:** main and tag `v0.4.1` at `76e9819`, a pre-release on GitHub with the `.vsix`, compared and identical. CI on
  it was still queued on 2026-12-22 at 07:00: check it.

## Open checklist

- [ ] The release of 0.5.0: waits for the CEO's own yes.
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
