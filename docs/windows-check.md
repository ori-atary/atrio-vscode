# Checks to run on Windows before relying on the panel

The panel was built and tested in a Linux sandbox where VS Code itself could not be downloaded. What ran there: the
unit tests on the data readers, and the whole extension against a stand-in for VS Code's API with its webviews in a
DOM. What did not run there: a real VS Code, a real Claude Code window, Windows paths. These checks close that gap.
Each says what to do, what you should see, and what it means if you do not.

Run them in a copy of a project or at a quiet moment: the reset checks act on a live role window.

## 1. The integration suite (about five minutes, no role windows involved)

From `extensions/vscode-cto-panel` in a terminal:

```
npm ci
npm run test:integration
```

It downloads VS Code 1.94 once into `.vscode-test/`, opens a copy of the sample project, and runs the panel's steps
in it: activation, the views, Prepare, Save into a terminal with no Enter, the recorded hand-over, the Safe reset
refusals, a new brief appearing without a refresh. To try it against the VS Code you use, set
`VSCODE_TEST_VERSION=stable` first (in PowerShell: `$env:VSCODE_TEST_VERSION="stable"`).

**Expect:** all tests pass. **If one fails:** send the output; it is a real difference between Windows and the stand-in.

## 2. Install and look

1. Install the `.vsix` (Extensions view, `...`, **Install from VSIX...**).
2. Open the ATRIO repository folder. Trust it if asked.
3. Open the hexagon in the activity bar.

**Expect:** the version in the header, the roles with their gauges (or "no reading" for a role with no window
running), the briefs in flight as the backlog lists them, the backlog's top items, and the status bar entry. Click a
few items: each opens its file at the line named. **If the roles all say "no seat":** the seat files are not where
the panel looks (`.claude/atrio/seats/`). **If every gauge says "no reading" while roles run:** set
`atrio.ctoPanel.claudeConfigDir` or `atrio.ctoPanel.gaugeStateDir` to where the gauge writes on this machine.

## 3. Prepare and Save, by the clipboard

1. On a role that is running, press **Prepare**. Choose **Copy**.
2. Paste into a text file, not the role window.

**Expect:** the gauge's 55 % notice, word for word. Do the same with **Save**: `/atrio-<role>-oldtonew` (or the name
in your `.claude/roleopt.json`).

## 4. Save, typed into a terminal

Only if you run a role in VS Code's integrated terminal (the `claude` command):

1. Press **Save** on that role, choose **Choose the terminal...**, pick the role's terminal.
2. Look at the terminal before pressing anything.

**Expect:** `/atrio-<role>-oldtonew` typed at the prompt, **not sent**. Press Escape or clear it if you do not want
the hand-over now. **Unknown until you try:** whether the Claude Code prompt on Windows takes text typed this way
the same as typed keys. If it does not show, or shows garbled, use Copy instead and tell me what you saw.

## 5. The recorded hand-over

After a real Save that you send (when a hand-over is due anyway), watch the role's row.

**Expect:** within one poll (10 seconds) the step is marked *recorded*, when the gauge writes its hand-over mark.
After 20 minutes without the mark it says *not recorded*, with what to look at.

## 6. The Claude Code tab (experimental, off by default)

Only if you use the Claude Code panel (not the terminal) for a role:

1. Turn on `atrio.ctoPanel.experimental.claudePanelLink`.
2. Close the role's own Claude Code tab first.
3. Press **Prepare** on that role and choose **Open it in a Claude Code tab**.

**Expect:** a Claude Code tab on that role's conversation, with the 55 % notice typed and not sent. **Check:** that
the text is exact, including `%` and any quotes, and that it is the right conversation. **Unknown:** what happens if
the same conversation is still open in another tab; Claude Code warns that this can mix its messages, so do not test
that on a live role.

## 7. Safe reset (experimental, off by default)

This is the step that is not proven: whether a `/compact` you send by hand fires the gauge's hooks the way an
automatic compaction does, so that the role boots again on its own.

1. Pick a role whose hand-over is recorded (step 5) and is idle.
2. Turn on `atrio.ctoPanel.experimental.safeReset`, press **Safe reset**, read the warning, choose **Copy**, paste
   `/compact` into the role's window and send it yourself.
3. Watch the role's row and the role window.

**Expect, if the hooks fire:** the row goes to *booting*, the step is marked *recorded*, and the role reads its state
and carries on. **If the step stays *waiting* for 20 minutes, or the role does not boot again:** the hooks did not
fire on a manual compaction on this machine. Turn the setting off, and tell me; that is the finding the design
request asked for.

## 8. The model summary (experimental, off by default; costs at most its cap)

1. Turn on `atrio.ctoPanel.experimental.modelSummaries`. Set `atrio.ctoPanel.claudeCommand` to the full path of
   `claude.exe` (Windows cannot start a `.cmd` launcher without a shell, which the panel does not use).
2. Open the activity map, click an event, press the summary button, confirm the cap.

**Expect:** two sentences under the event within two minutes. **If it says it could not start the command:** the
path is wrong or points at a `.cmd`.

## What to send back

For each check: pass, or what you saw instead. A screenshot of the sidebar and the activity map on the real board
helps most.
