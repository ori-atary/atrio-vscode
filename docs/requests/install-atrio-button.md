# Design request: install ATRIO and set up a project from inside VS Code

**Asked by:** the CEO, 2026-12-16. **Kind:** a request for a design, not for a build. **Status:** proposed. Nothing in
this repository's code changes until the CEO gives his go. The open questions for ATRIO's CTO are at the end.

## What the CEO asked for, in his words

- "What's the step to have atrio downloaded from within vscode?"
- On a button that installs ATRIO: "Which will run /atrio behind the scenes on the selected project?"
- "Write the request".
- 2026-12-20, on whether ATRIO's Claude Code plugin makes this extension "not relevant": the answer was no, they do
  different jobs (the plugin is ATRIO, the extension is the view), and his ask: "great, add that designed vscode so it
  will not be overlooked".

**Update, 2026-12-20.** ATRIO is becoming a Claude Code plugin (the v3 directory plugin request; a prototype is draft
PR 6 on `ori-atary/atrio`, branch `duet/plugin-prototype`, folder `plugins/claude-code/`). So the Install button
installs the plugin first, and `install.py` becomes the fallback. "Step 1" below is rewritten for that. **The plugin is
ATRIO; this extension is the view.** The plugin has no screen of its own, and the extension adds no ATRIO behaviour.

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

Sources for this section: Claude Code's documentation, "Install and manage plugins" and "Plugin commands reference",
read on 2026-12-20 at code.claude.com; the plugin prototype's `README.md` and `plugin.json` on
`duet/plugin-prototype` (version 2.7.1). Anything marked **GUESS** was not confirmed in those sources.

What the button does, in order:

1. **Finds what is already installed.** It runs `claude plugin list --json` (the docs: "With `--json`, Claude Code
   prints an array with one object per installation", each with `id`, `version`, `scope`, `enabled`) and looks for an
   `atrio@...` entry. It also checks for the installer's copy (`~/.claude/skills/atrio`, or under
   `CLAUDE_CONFIG_DIR`). Four outcomes:
   - **The plugin is installed and enabled:** the button reads **ATRIO is installed (plugin, version x)**, and the
     view goes on to Step 2.
   - **Only the installer's copy:** the button reads **ATRIO is installed (install.py)**, with a quiet second link,
     **Move to the plugin**, which shows the README's own step for that (below) before anything runs.
   - **Both:** the view says so in one line and quotes the plugin README: "Use one or the other. With both, you have
     `/atrio` and `/atrio:atrio` side by side, from two copies that may be different releases." It offers the README's
     fix, `<python> install.py --uninstall` from the ATRIO checkout, in a visible terminal, on the CEO's go.
   - **Neither:** the **Install ATRIO** button, as below.
2. **Checks the prerequisites and says plainly what is missing.** The plugin README's "Before you install" list,
   quoted, not restated: Claude Code 2.1.340 or later; Git, "and on Windows, Git for Windows: the hooks ATRIO writes
   run in its Git Bash"; "Python 3.13 or later. Many systems ship an older Python. The entry command stops with a
   plain message if it finds none new enough"; a Git repository to run it in. The plugin needs no installer, but it
   still needs Python: ATRIO's own scripts run with it. For each item the check names what it found and stops before
   anything changes. It installs none of them itself. The context-window rule cannot be checked from VS Code; the view
   says so in one line.
3. **Installs the plugin, the way Claude Code itself installs plugins,** never by copying files. Which command depends
   on where the plugin is offered, and the extension reads that from one place (open question 8), not from code:
   - **Listed in Anthropic's directory (from v3 launch day).** Two routes in the docs:
     - from the shell: `claude plugin install <name>@<marketplace>` ("user scope by default"). For the official
       marketplace that is `<name>@claude-plugins-official`, and "on a machine where no one has opened an interactive
       Claude Code session yet ... a script that installs from it runs
       `claude plugin marketplace add anthropics/claude-plugins-official` before the install";
     - through the CEO's claude.ai account: plugins turned on there "sync in the background each time you start Claude
       Code while signed in" and show in `claude plugin list` "under the ID `<name>@synced`". Here the button only opens
       the plugin's page on claude.ai; turning it on is the CEO's act in his account.
     **GUESS:** which marketplace name the directory listing gets for ATRIO, and whether the shell route or the
     claude.ai route is the one to offer first. Both are to be confirmed once the listing exists.
   - **Before the listing (now): a marketplace on GitHub.** The docs' one-step form is
     `claude plugin install <plugin> --marketplace <owner/repo>` (Claude Code 2.1.292 or later), which "adds the
     marketplace without a confirmation step". This needs a `.claude-plugin/marketplace.json` in the repository it
     names; the prototype branch has none today (only `plugins/claude-code/.claude-plugin/plugin.json`). **GUESS:** a
     marketplace file in `ori-atary/atrio` pointing at `plugins/claude-code/` would make
     `claude plugin install atrio --marketplace ori-atary/atrio` work. That is the CTO's call (open question 9).
   - **For testing a local copy:** `claude --plugin-dir <folder>` loads a plugin "for one session instead of
     installing it". The extension offers this only behind a developer setting, never as the CEO's install.

   In every route the command runs in a VS Code terminal the CEO can watch, after the view has shown the exact command
   and he has pressed **Install**. The docs warn that "a plugin can run hooks and MCP servers, so read the pane before
   you install", and the shell command skips Claude Code's own details pane. So the confirm step shows the plugin
   README's section "What ATRIO runs, writes and sends", or links to it, before the go.

   Under the button, one hint line, and nothing more: **"Prefer clicking? Type /plugins in the Claude Code panel."**
   It is a hint, not a second button, because opening Claude Code's dialog from another extension is not documented
   (below), and the extension could not tell whether the CEO finished an install there.
4. **Reports the result** from the command's own output. With `--json`, "the last line of stdout is one JSON object";
   the extension parses only that line and says which version and scope were installed, or why it failed. It ends
   with one line: open a new Claude Code session, or run `/reload-plugins` in an open one ("Loading the plugin: start a
   new session, or run `/reload-plugins` in a session that's already open").
5. **Confirms it** by running `claude plugin list --json` again and showing **ATRIO installed (plugin, version x)**
   only when an enabled `atrio@...` entry is there; otherwise it shows the install command's error.

**Is there a way for an extension to trigger the install directly?** In the docs read on 2026-12-20 I found none: no
documented link or VS Code command that installs a plugin. Claude Code's VS Code panel installs through its own
`/plugins` dialog, and the documented `vscode://anthropic.claude-code/open?prompt=...` link (already used by
`deliver.ts`) only opens the panel with a prompt. So the button's action is the shell command: it is documented, the
extension can check its result with `claude plugin list`, and with `--marketplace` it can install from the repository
before the directory listing is live (if the repository carries a marketplace file, open question 9). The `/plugins`
dialog stays a hint for the CEO to open himself; the extension does not open it.

**Fallback: `install.py`.** Where the plugin cannot be installed (an older Claude Code, an offline machine, a
development checkout, or before any marketplace exists), the button offers the installer path from ATRIO's README,
read from ATRIO's `main` on 2026-12-16:
> **You need:** Claude Code 2.1.340 or later, Git, Python 3.13 or later, and on Windows, Git Bash.

```text
git clone https://github.com/ori-atary/atrio.git
cd atrio
<python> install.py
```

As before: the installer's `--dry-run` ("check and print the plan, change nothing") runs first and its output is
shown; on the go the steps run in a visible terminal; the extension reads these lines from ATRIO's README or a facts
page at build time rather than keeping its own copy; on Windows ATRIO also offers `.\install.ps1 -Python <python>`.
The view reports the installer's last lines, in particular which release it installed and "Next: edit the profile
(...)".

**The installation profile.** Both routes end in the same private profile, `~/.claude/atrio/LOCAL.md`, whose
placeholders ("the models and the launch lines") are the CEO's to fill in. They differ in when it appears:
- `install.py` creates it during the install, so after Step 1 the view shows **Open the profile** and keeps Step 2
  greyed, with one line of reason, while the profile still holds a `<...>` placeholder.
- The plugin runs no installer. Its entry command creates the profile "when none exists" at the start of its first
  run, and "after a new profile, tell[s] the CEO that its placeholders (the models and the launch lines) are the CEO's
  to fill in before the first role starts". So with the plugin Step 2 is not greyed for the profile; instead, after
  Step 2, the view shows **Open the profile** while a `<...>` placeholder remains, before the CEO launches his roles.

The extension never fills the profile in: the model ids and the owner's rules are the CEO's choices.

### Step 2: Set up this project (once per project)

What the button does:

1. **Asks which repository to set up,** with a folder picker that accepts a git repository with no ATRIO markers
   (the existing picker refuses it). The open folder is offered first.
2. **Opens a Claude Code terminal at that repository's root**, in plain view, running `atrio.claudeCommand`.
3. **Puts the entry command in that window's prompt and stops.** The CEO presses Enter himself. The command depends
   on how ATRIO is installed: `/atrio:atrio` for the plugin ("As a plugin skill it is `/atrio:atrio`", plugin README),
   `/atrio` for `install.py`. The extension types the one that Step 1 found. Whether a bare `/atrio` also works for
   the plugin skill is not checked (the v3 request, item 3.5, says the same).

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

- Unit: reading `claude plugin list --json` (no ATRIO, the plugin enabled, the plugin disabled, `atrio@synced`), and
  finding the installer's copy beside it, so each of the four outcomes in Step 1 shows the right button.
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
2. **Where should ATRIO be cloned (the `install.py` fallback only)?** One shared copy per machine in a fixed place, or a folder the CEO picks once and
   the extension remembers (a user setting)? The installer links a release into the Claude Code config folder, so the
   clone is only the source of releases, not what runs.
3. **How should an existing install be updated?** The installer says: "Upgrade the machine: git pull --tags in this
   checkout, then run install.py again ... Upgrade a project: run /atrio in it." Should the button become **Update
   ATRIO** when a release is already installed, and how does the extension learn the installed release (the
   installer's output, or a file it can read)? For the plugin, the docs say plugins "update automatically when the marketplace they
   came from has auto-update turned on", on by default for `claude-plugins-official` and off by default for most
   others, and `claude plugin update <plugin>@<marketplace>` updates one now. Should the button show **Update ATRIO**
   only for the `install.py` route, and for the plugin just show the installed version beside the newest release?
4. **What happens on a machine where ATRIO is already installed?** The installer converges ("Nothing changed:
   everything was already in place") and never edits an existing profile. Is it safe for the button to simply run it
   again, or should it skip Step 1 when it finds `~/.claude/skills/atrio`? What about a clone with no release tag,
   or another config folder (`CLAUDE_CONFIG_DIR`)?
5. **Where should the install commands come from?** Today the README is the only public source for them. A public
   facts page in `docs/` that the extension reads at build time would keep one source.
6. **Platform status.** Only Windows 11 is proven; Linux (WSL) has passed the installer and tests once; macOS is
   untested. Should the buttons be offered on Linux and macOS now, with that line, or only on Windows until the
   support matrix exists? The plugin README (prototype) says: "On Linux the test suite runs in the public check, and this
   plugin was installed and its setup steps run in a scratch project; no role has run there yet. macOS is untested."
7. **A project that already runs its own roles.** ATRIO's `docs/adopting.md` says to read
   `docs/adopting-existing-roles.md` first. Should Step 2 detect that case and link that page before it opens the
   window?
8. **Where does the extension read the install route from?** The marketplace name, the plugin id and whether the
   directory listing is live change on launch day. A small file in ATRIO (or a facts page) the extension reads at
   build time would keep one source, as with the install commands (question 5).
9. **A marketplace file before the listing.** Should `ori-atary/atrio` carry a `.claude-plugin/marketplace.json`
   pointing at `plugins/claude-code/`, so people can install the plugin from GitHub before the directory listing
   exists? Or is the listing the only public route, with `install.py` until then?
10. **Moving from `install.py` to the plugin.** The plugin README gives `install.py --uninstall` (it "removes the
    installer's links only; your profile and your projects stay"). Does a project set up by `install.py` need
    anything more when its owner moves to the plugin, for example the gauge hook paths in `.claude/settings.local.json`
    (v3 request, item 3.3)?

## Not in this request

- Launching the three role windows after `/atrio` (a later request, if wanted).
- Installing Claude Code, Git, Python or Git Bash for the CEO.
- Filling in the installation profile.
- Publishing the extension on the Marketplace.
