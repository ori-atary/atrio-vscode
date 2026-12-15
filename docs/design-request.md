# Design request: a CTO panel in VS Code

**Asked by:** the CEO, 2026-12-14. **Kind:** a request for a full design, not for a build. **Status:** not for now.
It waits behind the launch items (Linux and macOS, item 48; the plugin, item 49; first value in ten minutes, item
53), under the CEO's key rule (item 67): build the right strategic items first. The backlog line it asks for is at the
end of this page, for the CTO to rank.

## What the CEO asked for, in his words

- "a graphical overview of where things stand, between the entities, and the task brief (from cto) and the planning
  (from the tl) and some consultations, things we can overview that took place. short near future timeline by
  tasks."
- "eventually ... the ultimate complete piece to that [is a separate, fuller control panel], so i dont want to fight
  it". On the five-day timeline: "i like that it's 5 days only, not trying to match or fighting with" it.
- "a button ... that the user can force the 3 on each session of the organisation: prepare to reset, safe before
  reset, safe reset. which just do the same actions as - 55% warning, 60% old to new, and 65% as manual and not
  waiting for it. im not sure it's possible but if so".
- "if we have n workers and m reviewers, it will present different multiple entities under the team lead. and they
  will have a short title of what they are currently doing. ... going over with mouse over any entity, will present
  a short 1-2 sentence on whats the current state. and ability to expand with bigger explanation. that might be an
  active whole outer ai llm usage for this" (2026-12-14).

A clickable mock-up with sample data exists outside this repository; the CEO can show it to whoever designs this.
Nothing in it is a measured number or a real session.

## The ask

A design, by the Architect, for a VS Code extension that shows the CEO the state of an ATRIO organisation in one
panel and lets him take a few well-defined actions from it. The design says what to build, what it reads, how it
acts, what it must never do, and what is still unknown. No code until the CTO ranks it and the CEO gives his go.

## The views

1. **Needs you.** The decisions waiting for the CEO, each with the CTO's recommendation and the record it rests on,
   taken from the CEO's page (STANDARD §13 point 6). A button on a decision only opens that role's window with the
   decision named; the CEO's answer is still typed by him, in that window (see "Authority").
2. **Organisation.** The tree of the CEO, the CTO, the Architect and each TL seat, drawn large enough to read at a
   glance. Each role shows its context gauge, its state (working, idle, handing over, booting again, no reading) and
   its seat. Under each TL, every live worker and reviewer is its own node (n workers, m reviewers), each with a short
   title of what it is doing now. Hovering any node shows one or two sentences on its current state; clicking it
   expands a longer explanation. A finished sub-agent leaves the tree.
3. **In flight.** Each brief with its lanes and their state, from the brief's lane file.
4. **Backlog, top items.** The first items of `board/BACKLOG.md` with level and size, read-only.
5. **A tab per role.** A way to reach each role's window from the panel (see "How it reaches a role window").
6. **Status bar.** Each role's context percentage, whether its guard is recorded as live, and token spend against
   the grant where item 29's reading exists.
7. **Activity map.** Who sent what to whom in the last 24 hours: the CEO's requests, the CTO's briefs, the TL's plans,
   consults and the Architect's rulings, as arrows between the roles. Built only from records and message ids that
   exist (`<brief-id>/<role>/<n>`, STANDARD §13 point 2).
8. **Timeline, five days.** The next five days by task, and nothing beyond. The five-day window is deliberate: long
   range planning belongs to the fuller control panel, not here. Where the roadmap page skill
   (`skills/roadmap-page/`, item 61) already computes stages, reuse its plan data instead of a second model.
9. **Manual reset buttons, per role** (see the next section).

## The manual reset buttons

Three buttons on each role, each doing on demand what the gauge does at its line today:

| Button | Today's trigger | What it would do on demand |
|---|---|---|
| Prepare to reset | the gauge's line at hand_off_at minus 5 (55 %): "start no long step" | send the role the same instruction now |
| Save before reset | the gauge's line at hand_off_at (60 %): run `/<p>-<role>-oldtonew` in place | send the role its own old-to-new command now; the skill ends with the gauge's `handed-off` command |
| Safe reset | Claude Code's automatic compaction near 65 % | compact the window now, after the hand-over is recorded |

**What reading this repository shows about feasibility** (read 2026-12-14 at 5ff2b61):
- The 55 % step is only a line of context the gauge adds through a hook (`roleopt_gauge.py`, the `soon` line). It
  runs nothing. A manual equivalent is a message to the role with the same words.
- The 60 % step is a skill command the role runs itself: `/<p>-<role>-oldtonew`, which ends with
  `roleopt_gauge.py handed-off <first 8 of the session id>` (STANDARD §8). The CEO or the CTO can already ask a role
  for it. So the button is a way to deliver that command to the right window; no new hand-over logic is needed.
- The 65 % step is the harness's compaction. Claude Code has a `/compact` command. The gauge's PreCompact hook asks
  for a pointer-only summary only when the hand-over is recorded, and its SessionStart line orders the re-boot.
- The gauge's state file per session already records `handed_off`, so the panel can enable Safe reset only after
  Save before reset has finished, and show a warning otherwise. The gauge already says, after a compaction with no
  hand-over: "reconcile with reality first".

**Not verified, and the design must settle each before a build:**
- Whether an extension can type into a role window at all. A terminal that VS Code itself opened takes text from an
  extension; a role window in the Claude Code extension's own panel, or in a terminal outside VS Code, may not. No
  API for the Claude Code panel was read for this request.
- Whether a manual `/compact` fires the same PreCompact and SessionStart(compact) hooks as an automatic compaction,
  and whether the gauge's summary instructions reach a manual compaction. `docs/harness-facts.md` records the
  automatic case in the panel (seen once) and a headless `/compact` that did not compact.
- Whether the window then boots again on its own, or waits for someone to type (item 16: an idle compaction stops a
  role until someone types).
- What happens when the button arrives while the role is mid-turn: a message reaches a busy session between tool
  calls (harness facts). The design says whether the panel waits for idle, queues, or refuses.

If any of these fails, the design names the fallback (for example: the button copies the exact command for the CEO to
paste into the role window, and the panel watches the gauge's state for the result).

## Data sources: read, never invent

The panel reads what the organisation already writes, and writes nothing of its own to the board:
- `board/BACKLOG.md`, `board/briefs/*.md` and their `lanes.md`, `board/decisions/`, `docs/consults/`;
- the role state files, `board/state/<role>.md`;
- the seat files under `.claude/atrio/seats/` (`docs/seat-files.md`);
- the gauge's per-session state and its `status` and `seats` commands (`docs/gauge-failures.md`), with the
  percentage on the model's own window once item 54 lands;
- the CEO's page, where item 34 makes it a board file;
- token spend from item 29's tool, when it exists. Until then the panel shows no spend rather than a guess.

Where a view needs data that no record holds (for example, a consult that left no record), the design says so and
proposes the record to the role that owns it, instead of having the panel infer it. Transcripts are machine-local and
private: the design says whether the panel reads them at all, and if so, what never leaves the machine.

## How it reaches a role window

The design compares the ways a role window runs today (a terminal with the launch line; the Claude Code extension's
panel, item 12) and says, for each, what the extension can do: open or focus it, show its gauge, deliver a command,
or only point to it. A role window it cannot reach is shown read-only with a plain note, never faked.

## Authority and guards

- The panel acts for the CEO and only as the CEO could by typing. It never answers a decision for him, never gives a
  go, and never writes a governing or CEO-gated path (`.claude/atrio.json`, `paths.ceo_gated` and `governing`).
- It never bypasses the guard or the merge tool, and holds no seat. It is not a role.
- It writes nothing to `board/**`; each record keeps its one writer (STANDARD §13).
- Every button shows what it will send and to which window before it sends it.
- The guards stop drift and accidents; they are not a security boundary (`docs/atrio-guard.md`). The panel adds no
  claim beyond that.

## Non-goals

- Long-range planning, portfolio views, or anything past five days: that is the fuller control panel's job.
- Replacing the CEO's page or the roadmap page skill.
- Running, launching or killing role windows on its own.
- Any change to the standard's hand-over rules: the buttons only trigger the steps that exist.

## Open questions for the design

1. Which way of reaching a role window works in the panel and in a terminal, and what is the fallback where none does.
2. Whether manual compaction behaves like automatic compaction for the gauge's hooks (a live test, recorded in
   `docs/harness-facts.md`).
3. Whether the panel should refuse Safe reset while sub-agents are running, or only warn (STANDARD §8: sub-agents
   survive a compaction).
4. Where the Activity map's arrows come from when a message has no record in a lane file or state file.
5. How the panel finds the project and its seats when several projects follow the standard on one machine.
6. Where each node's texts come from. The short title and the hover line should come from what the organisation
   already writes (state files, lane files, the gauge's state, the TL's record of each sub-agent and its brief) at no
   extra model cost. The longer explanation may need a model call: if so, only when the CEO clicks, never on a
   timer, with its token cost per call named and counted against the grant, and with what it may read (records only,
   or transcripts) settled under "Data sources".
7. Whether it ships with the plugin (item 49) or apart from it, and what it needs from the installer.
8. Its size in tokens to design and to build, as a central and a buffered estimate.

## Acceptance for the design

- Every view names its record and its writer; nothing is drawn from data that does not exist.
- Each of the four unverified points above has a live result or a named fallback.
- Every text on a node (title, hover line, longer explanation) names its source, and any model call names its cost.
- The authority section is checked against STANDARD §2 and §13 by the Architect, and the CEO reads it.
- The non-goals hold: nothing in the design reaches past five days or duplicates the fuller control panel.
- An estimate in tokens for the build, and a recommendation: build, shrink, or drop.

## The backlog line asked for

Proposed for the CTO, who issues the number and the rank (STANDARD §13 point 2, §14 point 2). The board is main-only,
so this branch does not carry it:

| # | P | Item | Size |
|---|---|---|---|
| (next) | P2 | **A CTO panel in VS Code, designed, not built** (the CEO, 2026-12-14; `docs/requests/vscode-cto-panel.md`): a design for an extension that shows the organisation (needs you, the role tree with gauges, briefs in flight, the backlog's top, an activity map of the last 24 hours, a five-day timeline) and offers per-role "Prepare to reset", "Save before reset" and "Safe reset" buttons that trigger the existing 55 %, 60 % and 65 % steps on demand. Reads records only; never acts for the CEO. Not for now: after items 48, 49 and 53. An Architect consult first, with the live checks the request lists. | M |
