# Changelog

## 0.1.0 (unreleased, experimental)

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
