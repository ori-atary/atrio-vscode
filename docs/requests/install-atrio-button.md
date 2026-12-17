# Design request: install ATRIO and set up a project from inside VS Code

**Asked by:** the CEO, 2026-12-16. **Kind:** a request for a design, not for a build. **Status:** proposed. Nothing in
this repository's code changes until the CEO gives his go. The open questions for ATRIO's CTO are at the end.

## What the CEO asked for, in his words

- "What's the step to have atrio downloaded from within vscode?"
- On a button that installs ATRIO: "Which will run /atrio behind the scenes on the selected project?"
- "Write the request".

Today there is no such step. The extension shows an ATRIO organisation; it cannot fetch, install or set one up.
ATRIO is installed outside VS Code (clone, then `install.py`), and the extension itself goes in from a `.vsix` file
until it is on the Marketplace.

## Where this sits in the extension today

Read on `main` and on the open branch `always-show-icon` (PR 4), which adds the welcome view this request builds on:

- The extension decides that a folder is an ATRIO project by three markers (`src/data/project.ts`):
  `.claude/roleopt.json`, `.claude/atrio.json` or `board/BACKLOG.md`. It looks in each open folder and one level below.
- With no project found, the sidebar shows the welcome view `atrio.state == none`: "No ATRIO project was found in
  this window", with **Open the project folder**, **Choose the project folder**, **Show the log** and **Help**.
- **Choose the project folder** (`atrio.chooseProjectFolder`) refuses a folder that holds none of the markers.
- Typing into a terminal goes through `src/actions/deliver.ts`: it shows the exact text first, never presses Enter,
  and in a folder that is not trusted only copies to the clipboard.
- The setting `atrio.claudeCommand` (default `claude`) already names the command that starts Claude Code.

**What this means for the request:** a repository where `/atrio` has never run has none of the markers, so it is
exactly the case the "no project" welcome view shows. That is where the new buttons belong. But the current
**Choose the project folder** refuses that repository, so Step 2 needs its own folder picker that accepts a git
repository with no markers (see "Step 2").

## The ask

Two buttons on the "no project" welcome view, beside **Choose the project folder**, one per step (Step 1 also on the "no folder open" view). They stay two
steps because they are different in kind: Step 1 is once per machine, Step 2 is once per project and is the CEO's own
act.

### Step 1: Install ATRIO (once per machine)

What the button does, in order:

1. **Checks the prerequisites and says plainly what is missing.** The list is the one in ATRIO's README, "Quick
   start", read from ATRIO's `main` on 2026-12-16 (quoted, not restated):
   > **You need:** Claude Code 2.1.340 or later, Git, Python 3.13 or later, and on Windows, Git Bash.

   For each item the check names what it found ("Python 3.12 at ...: ATRIO needs 3.13 or later") and stops before
   anything changes. It installs none of them itself: installing a tool on the CEO's machine stays his act.
   The context-window rule (a model window of at least 400,000 tokens, ATRIO `docs/facts.md`) cannot be checked from
   VS Code; the view says so in one line instead of claiming it.
2. **Shows the plan before acting.** The installer already has `--dry-run` ("check and print the plan, change
   nothing"). The button runs that first, shows its output, and asks for one go.
3. **On the go, runs the README's own steps** in a VS Code terminal the CEO can watch, not a hidden process:

   ```text
   git clone https://github.com/ori-atary/atrio.git
   cd atrio
   <python> install.py
   ```

   The extension does not keep its own copy of these lines: it reads them from ATRIO's README or a facts page at
   build time (see the open questions), so the two never drift apart. `<python>` is the interpreter the check found;
   on Windows ATRIO also offers `.\install.ps1 -Python <python>`.
4. **Reports what the installer printed**, in particular its last lines: which release it installed, and "Next: edit
   the profile (...)".

**The profile step that comes between Step 1 and Step 2.** The installer creates `~/.claude/atrio/LOCAL.md` from an
example, and ATRIO's README says it "still has placeholders, such as your model choices and launch commands, that you
fill in by hand before you launch your first role". `/atrio` reads this profile first. So after Step 1 the view shows
**Open the profile**, which opens that file in the editor, and says in one line what to replace (the `<...>` marks).
The extension does not fill it in: the model ids and the owner's rules are the CEO's choices. Step 2 stays greyed,
with that line as the reason, while the profile still holds a `<...>` placeholder.

### Step 2: Set up this project (once per project)

What the button does:

1. **Asks which repository to set up,** with a folder picker that accepts a git repository with no ATRIO markers
   (the existing picker refuses it). The open folder is offered first.
2. **Opens a Claude Code terminal at that repository's root**, in plain view, running `atrio.claudeCommand`.
3. **Puts `/atrio` in that window's prompt and stops.** The CEO presses Enter himself.

Why not "behind the scenes", as asked: three things in ATRIO itself rule it out.

- `/atrio` is set so that a model cannot start it (`disable-model-invocation: true` in its `SKILL.md`): "Type it
  yourself in a window of the project".
- Typing it is the grant of authority. ATRIO's `SKILL.md`, section 0: "The CEO grants governing authority by opening
  a window in the project and typing `/atrio` there". A button that pressed Enter for him would make the grant the
  extension's act. This extension's own rule says the same: it "never presses Enter for him" (`deliver.ts`) and
  "never gives a go" (`docs/design-request.md`, "Authority and guards").
- `/atrio` stops for the CEO more than once. It asks what the levels P0 to P3 mean in this project, shows one page
  and waits for his go, and copies and arms the guards only on his go. A hidden run would sit waiting with no one to
  answer. It also runs `/compaction-roleopt` for the three roles before it arms the guards.

So the button removes the typing, not the decisions: one click opens the right window in the right folder with
`/atrio` ready, and the CEO answers its questions there.

3. **Afterwards:** when `/atrio` finishes, the project has its markers. With no project shown, the extension today
   looks again only when the window's folders change, so it would not notice. The request asks it to watch for the
   three markers in the folder it opened the window in, and then offer the reload it already offers ("... is an ATRIO
   project. The panel shows it after a reload."). `/atrio` ends with the three launch
   commands; the extension does not launch the roles in this request.

## Rules it keeps

- Every step shows the exact command and folder before it runs, as `deliver.ts` does today.
- Nothing runs in a folder that is not trusted: the buttons are hidden there, and the view says to trust the folder
  first (`capabilities.untrustedWorkspaces` already promises "types into no terminal ... until you trust the folder").
- Nothing is installed or changed silently. The extension writes no file of ATRIO's, no profile, and nothing in the
  project; the installer and `/atrio` do, in view.
- The panel's text makes no platform claim beyond ATRIO's own. From ATRIO's README, "Known limitations": "Windows 11
  is the only platform with full tests and real use. On Linux (WSL) the installer and an early test suite passed
  once, in December 2026; no role has run there yet. macOS is untested." On Linux and macOS the buttons work the same
  way, and the view carries that line.

## How to test it

- Unit: the prerequisite check against fake version outputs (Claude Code 2.1.339 / 2.1.340, Python 3.12 / 3.13, no
  Git, no Git Bash on Windows), and the placeholder check on a profile with and without `<...>`.
- Host tests: the welcome view shows both buttons when no project is found, hides them in an untrusted folder, and the
  Step 2 picker accepts a git repository with no markers.
- Integration: the dry-run on a throwaway config folder (`--config-dir`), on the CI's Windows, Linux and macOS
  runners. A real install and a real `/atrio` stay manual: the second needs a signed-in Claude Code.

## Open questions for ATRIO's CTO

1. **Does `/atrio` ask interactive setup questions?** From its `SKILL.md`: yes (P0 to P3, a one-page go, the go to
   arm the guards, and the skill folder if it cannot find it). Please confirm the full list, so the view can tell
   the CEO what to expect.
2. **Where should ATRIO be cloned?** One shared copy per machine in a fixed place, or a folder the CEO picks once and
   the extension remembers (a user setting)? The installer links a release into the Claude Code config folder, so the
   clone is only the source of releases, not what runs.
3. **How should an existing install be updated?** The installer says: "Upgrade the machine: git pull --tags in this
   checkout, then run install.py again ... Upgrade a project: run /atrio in it." Should the button become **Update
   ATRIO** when a release is already installed, and how does the extension learn the installed release (the
   installer's output, or a file it can read)?
4. **What happens on a machine where ATRIO is already installed?** The installer converges ("Nothing changed:
   everything was already in place") and never edits an existing profile. Is it safe for the button to simply run it
   again, or should it skip Step 1 when it finds `~/.claude/skills/atrio`? What about a clone with no release tag,
   or another config folder (`CLAUDE_CONFIG_DIR`)?
5. **Where should the install commands come from?** Today the README is the only public source for them. A public
   facts page in `docs/` that the extension reads at build time would keep one source.
6. **Platform status.** Only Windows 11 is proven; Linux (WSL) has passed the installer and tests once; macOS is
   untested. Should the buttons be offered on Linux and macOS now, with that line, or only on Windows until the
   support matrix exists?
7. **A project that already runs its own roles.** ATRIO's `docs/adopting.md` says to read
   `docs/adopting-existing-roles.md` first. Should Step 2 detect that case and link that page before it opens the
   window?

## Not in this request

- Launching the three role windows after `/atrio` (a later request, if wanted).
- Installing Claude Code, Git, Python or Git Bash for the CEO.
- Filling in the installation profile.
- Publishing the extension on the Marketplace.
