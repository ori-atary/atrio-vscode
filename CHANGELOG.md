# Changelog

## 0.1.0 (unreleased, experimental)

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
