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

## After the review of `d57705e`

Seat files are kept per checkout and the gauge's states per machine. So a named Team Lead can run with no seat file in the
folder that is open, and the change above does not catch that. The gauge writes the window's own seat into its state
(`seat`), and that settles it:

1. The fallback never takes a state that names another seat than the role's own. A state with no `seat` (an older gauge) is
   judged as before.
2. The test that expected a state marked `tl-backend` as the plain Team Lead's window is wrong and is changed; the case
   of no seat file at all, with a named Team Lead's state the newest, is added, for the unit and for a pressed step.
3. A seat file whose session id is not valid, or whose `replaced` is not a list of strings, counts as one that cannot be
   read, as ATRIO's `docs/seat-files.md` has it, and the card names the file.
4. `docs/data-sources.md` says how a role with no seat file finds its window.

Filed, not built: a seats folder that cannot be listed reads as empty (point 1 covers the harm); one session named in two
seat files shows on both cards (ATRIO's guard refuses that state); a terminal is remembered by seat, not by session.

Filed after the review of `9c34f2f` (passed with minors): for a seat file with a valid session id and a malformed `replaced`,
the card says that the file "names no window", though it does; better "so the panel does not use it", with the way back:
typing the role's command in its window repairs the file. The refusal of a pressed step should say the same.
