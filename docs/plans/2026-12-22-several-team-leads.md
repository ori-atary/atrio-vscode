# Several Team Leads, by name

**Asked by:** the CEO, 2026-12-22: the CTO now works with more than one Team Lead; show them by name, with their own
workers and reviewers, under the one CTO and the one Architect.
**Class:** M. **Release:** with the hand-over steps (item 144), after 0.4.1.

## What exists today

Two kinds of extra Team Lead, and the panel must not mix them up.

| Kind | How it is recorded | What the panel does in 0.4 |
|---|---|---|
| **A named seat** in the same project, `tl-<name>` (atrio, `docs/seat-files.md`; backlog item 30, designed, not built) | A seat file, a state file, a gauge | Reads the seat. Its name must show wherever a Team Lead is named |
| **A sub-project's Team Lead**, in a repository of its own | A row in the board's "Sub-projects" table: the sub-project, its repository, its Team Lead's command. No seat file and no gauge | Shows nothing |

ATRIO itself runs two of the second kind now, each with live sub-agents that the CEO cannot see.

## What the panel shows

- **Organisation:** the CTO and the Architect once, then **Team Leads (3)**: each by name ("Team Lead", "Team Lead ·
  The benchmark"), with its state, its workers and reviewers, and its latest line. Its own tab, like any role.
- **Activity map:** one node per Team Lead under the CTO, each with its own workers and reviewers. The Architect is
  shared: every Team Lead may consult it directly (the CEO, 2026-12-22). A line is drawn where a record shows a consult.
- **Status bar:** the count of Team Leads at work, not a gauge for each.
- **One Team Lead:** nothing changes on screen.

## How it is read, and what is not claimed

- The table is the source; no project or repository name is written in the code. A project with no such table gets no
  such rows.
- The repository is looked for only as a folder beside the project's own, and by the exact name in the table. Not
  found: the row says "not on this machine".
- The window is the newest session of that folder that was started with the Team Lead's command. That is found by
  matching, so it is marked *inferred*.
- With no gauge there is no line, no hand-over and no cycle to show. Its context is shown in tokens from its own
  transcript, and the card says "no gauge in this window". The hand-over steps are not offered for it.
- Reading outside the open folder needs a trusted workspace and the transcripts setting, as for the roles.

## Lanes

1. **Read** (now): a new reader, `src/data/subprojects.ts`, its types, the snapshot, tests.
2. **Show** (after item 144's lane merges, since both change the role card, the sidebar and the role page): the cards,
   the tabs, the map, the status bar, README and CHANGELOG.

**Done when:** on ATRIO, all three Team Leads show by name, and the live sub-agents under each match their own files.

## The record of a consult

The CTO set the form on 2026-12-22 (atrio, `2026-12-22-sub-project-tls-consult-the-architect.md`): a question with the
id `<brief id>/<team lead>/<n>`, an answer with the id `<brief id>/architect/<n>` that names it. Lane 2 draws a Team
Lead's line to the Architect from those ids. The record is `board/consults/<brief id>-<n>.md` in the Team Lead's own
repository, cleaned for publication: no quotes of the CEO, no machine paths, nothing private. This work's brief is
`atrio-20261222-4`.

## For lane 2, from lane 1's findings

- **An answer must go to the Team Lead that asked.** Today a decision knows only the role kind, and an answer would go to
  plain `tl` (`src/controller.ts:221-235`, `media/common.js:486`, `src/data/types.ts:283`).
- A named seat keeps its name everywhere: `project.ts:140-145` (hyphens and long names), `snapshot.ts:174-194` (settings,
  label, and the gauge fallback that could pick another Team Lead's window), `activity.ts:58-106`, and the map in
  `media/main.js:113, 240-250, 301, 347`.
- Opening a sub-agent's transcript looks only in `roles`; it needs the sub-projects too. So does opening a state file
  that lies outside the project.
- A reviewer run as a general agent counts as "other". Take its kind from its title when the type says nothing, marked
  inferred.
- The README says that sibling folders are read, when, and what is not read.
