# Named seats: one Team Lead's window is never shown as another's

**Asked by:** ATRIO's CTO (brief `atrio-20261222-13`, part D), before ATRIO opens a second Team Lead in one project.
**Class:** high-assurance: the hand-over steps and messages go to the window a role's card names. **Size:** 2M / 3M tokens.

**The fault.** A role with no seat file takes the newest gauge state of its role's command (`newestForRole`, used in
`src/data/snapshot.ts`). A named Team Lead, `tl-backend`, runs the same command as the plain `tl`. So with a seat file for
`tl-backend` and none for `tl`, the card "Team Lead" shows `tl-backend`'s window: its session, gauge, transcript and steps.

**The change.** That fallback never takes a session that any seat file names, as its holder or in its `replaced` list. It
goes on to the next newest, and with none left the role has no window. When any named Team Lead's seat file exists, or a
seat file cannot be read, the plain `tl` gets no window from the fallback at all: a newer state could then be a named
Team Lead's that no file ties to it, and an empty card is better than a wrong one. The card says why, in one sentence.

**Unchanged:** a project with one Team Lead, with or without a seat file; the names that are read (`tl-` and a lower-case
letter, then up to 15 lower-case letters or digits), which is ATRIO's own rule in its gauge and its guard. A file with any
other name is no seat there, so it is none here.

**Done when** tests on made-up records show: `tl-backend` seated and `tl` not, with `tl-backend`'s state the newest; the same
with a session only in a `replaced` list; an unreadable seat file; both seated, each with its own window and its own name on
the card, the role page and the status bar; one Team Lead with no seat file, as today; and no step or message can go
to `tl` in the first case. Each fails without the change, except those that guard today's behaviour.
