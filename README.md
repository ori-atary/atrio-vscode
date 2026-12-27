# ATRIO for VS Code

**See where your ATRIO organisation stands, and what needs you, without leaving VS Code.**

Experimental, version 0.9.0. Not on the Marketplace: [install the `.vsix` by hand](#install).

![The activity map: the organisation as nodes, one line per direction between two roles, and the moves of the last two days listed under it](docs/images/map-wide-dark.png)

[ATRIO](https://github.com/ori-atary/atrio) runs Claude Code as three standing roles, a CTO, an Architect and a Team
Lead, with you as the CEO. They keep their records in your project; this panel shows them in one place. It works with
ATRIO 2.8, 2.7 and 2.6.

## What you get

- **Needs you:** the decisions waiting for your answer, and your next steps. Where your CTO numbers them (CEO-1, CEO-2...),
  answer them one by one, then copy all your answers as one message. Where each has its own file, the panel marks what is
  new, changed or back since you last looked, and says what was dropped.
- **Organisation:** what each role is doing, how full its context is, and its agents at work. Click an agent for its own
  page: what it is doing now, its last steps, its test runs and the files its editing tools changed.
- **In flight** and **Backlog:** the work under way, and what comes next.
- **Tabs with the full picture:** an activity map, a timeline, a board, a CEO page, one page per role and
  one per request.
- **compact-roleopt:** three guided steps to save a role's knowledge and compact its window.

Items name the record they came from, and most open it at its line. The picture above shows a sample project.
[The guide](docs/guide.md) explains every view, step and setting.

## What it never does

- **It never changes your project.** It writes to no project file, board, role state or transcript.
- **It never sends for you.** It prepares text for a role; you press Enter or Send.
- **It sends nothing off your machine,** except an optional summary through your own Claude Code, off by default and
  confirmed each time.

It also reads, outside the project: ATRIO's record of how full each role's context is; Claude Code's transcripts of the
roles and their agents; and, for sub-projects your board names, the Team Lead's state file, agent definitions and
transcripts. Turning off `atrio.readTranscripts` (on by default) stops the last two.

## Install

You need VS Code 1.94 or later, and a project already set up with [ATRIO](https://github.com/ori-atary/atrio).

1. Download `atrio-vscode-0.9.0.vsix` from the [releases page](https://github.com/ori-atary/atrio-vscode/releases).
2. In VS Code, open **Extensions**, then the `...` menu, **Install from VSIX...**, and pick the file.
3. Open your ATRIO project: the folder that holds `.claude` and `board`. Trust it if VS Code asks: without
   trust the panel runs no git, reads no transcripts and types into no terminal.
4. Click the ATRIO icon in the activity bar.

> **Install from a window with no role panels open, or after the roles have saved.** Installing can reload the window,
> and a reload ends every Claude Code panel in it.

## Known limits

- CI runs the full suite on Windows, Linux and macOS in a real VS Code, 1.94 and the current stable, and it has
  been run by hand on Linux against ATRIO's own board. No one has yet used it on a Mac with a signed-in Claude Code
  session.
- Not yet tried against a live role: the Compact step, typing into a role's terminal, and opening a Claude Code tab.
- It shows one project and about five days. Portfolio views and long-range planning are out of scope.

## Build and test

```
npm ci
npm test                 # unit and host tests, in plain Node
npm run test:integration # the suite in a real VS Code (downloads it once)
npm run package          # builds the .vsix
```

## More

[Guide](docs/guide.md) · [Changelog](CHANGELOG.md) · [Data sources, file by file](docs/data-sources.md) ·
[Checks to run on Windows](docs/windows-check.md) · [Lessons from other agent extensions](docs/lessons.md) ·
[Reviews](docs/reviews.md)

Problems and ideas: [open an issue](https://github.com/ori-atary/atrio-vscode/issues). Licence: [Apache-2.0](LICENSE).
