# Lanes of brief atrio-20261216-2

## Lanes
The fixed names (`/cto/32`). Every state bullet below from 2026-12-18 on starts with its UTC time, then "Lane", the lane's name and a colon.
- **Lane T**: `issue/atrio-20261216-2-t`.
- **Lane Gauge**: `issue/atrio-20261216-2-gauge`.
- **Lane Guard**: `issue/atrio-20261216-2-guard`, the helpers' guard.
- **Lane S**: `issue/atrio-20261216-2-s`, the standard (CEO-gated).
- **Lane K**: `issue/atrio-20261216-2-k`, `/atrio` and the role skills' text (CEO-gated).
- **Lane 83**: backlog item 83, the guard's scanner (PowerShell reading, the monotone continuation join, the further
  gaps); branch to be named at its opening.
- **Lane 107**: backlog item 107, the start-load audit; branch to be named at its opening.
- **Lane Tie**: the docs gate's tie test, its own small code lane; branch to be named at its opening.
- **Lane Drills**: drills 1 and 4 with T3, on the merged main (`/cto/30`).
- **Lane Docs**: the docs gate (the manual, the outsider test, the CEO's go on the README and vision wording).

## Lane states
- 2026-12-16: planned. T waits for G2 (brief `atrio-20261215-1`): its fresh delta review is running. Nothing is open.
- 2026-12-17: the gauge lane, under STANDARD §6. Two failed rounds (top tier at 64d73b33 and 9907d540); the second found that learning from compactions does not work live because of the harness's timing. The lane stopped. The TL challenged it with the Architect (`/tl/8`, answered `/architect/5`) and brought the CTO options (`/tl/9`). The CTO ruled option (b) (`/cto/16`): lines by the rule, a fixed gap of 34,000, no learning and no far line (backlog item 101), and the drain bound at 40 minutes in S and the gauge. Round 3 at ef02b5fe passed with minors (bd75414). Its two Should-fixes (the alarm's percent under an environment value is untested; three stale comments) go with item 101's lane. The merge is queued. The guard lane failed both independent reviews of 42e39521 (adf298d, 075bb73) and is folding round 2. The CTO's ruling `/cto/17`: PushNotification, SendUserFile, RemoteTrigger, ListMcpResourcesTool and ReadMcpResourceTool are refused for every sub-agent. **Named limit:** an outward tool that Claude Code adds later passes for a sub-agent with no tools list until it is named; helpers' allowlists close it for them.
- 2026-12-17: **item 83's lane takes first, before the tag** (`/cto/22` (b) and `/cto/23`): `rd /s` and `rd -Recurse`, `clc`, unquoted `cmd //c del`, `iex "..."`, `Copy-Item -Dest . <src>`, a `<<WORD` inside double quotes, `git worktree remove --force` / `git apply` / `git pull` for a helper and a reviewer, a reviewer's `gh pr merge` (its entry has no `no_merge`), and a continuation inside a here-document body fed to a shell (`bash <<'EOF'`). Then, by `/cto/25` and `/cto/26`, **first of all** the monotone continuation join (refuse if either the unjoined or the joined reading refuses; shell-specific; never inside here-document or here-string bodies), accepted by replaying the 3,340-call corpus with every newly refused call crafted or its reason saying how to type it (`/architect/5`). **Also:** a forbidden interpreter run through a variable assigned in the same command (`python3_=<path>` then `$python3_ -`) passed `forbidden_commands` (seen in lane K's round-5 worker): follow same-command assignments (`NAME=`, `export NAME=`, PowerShell `$NAME =`) and judge the variable as its value. **Its first tests** (the guard's round-5 review, should fix 1, placed here by the TL): round 4's five must-fix forms (record at b410fe45) as rows of `test_a_line_that_only_looks_continued_is_still_read_on_its_own`, so a returning join that glues them fails, with the header at `tools/test_atrio_guard_helpers.py:595` reworded; then that review's nice-to-haves 2 to 5 (an explicit `false` beside `tools`, the helper's git rule before the push form, "each line outside quotes", I4 for a reviewer's merge).
- 2026-12-17 20:00 UTC: **the guard lane merged at 78395cb** through the merge tool (the required check: 4681 passed, 3 skipped; one re-merge over board-only commits). The Architect's docs for it at 2ccfeaa.
- 2026-12-17: for the gauge fold (with item 101's lane, or item 108's): `skills/compaction-roleopt/roleopt_gauge.py:11-12` and `:704` name `--autocompact 650000` as the launch line in the docstring and the alarm text, which goes stale once seats take the v2.7 rule's 684,000 (lane K's round-6 review, nice to have 5). The private machine profile's "compaction fires 15k to 20k below" is the CEO's `/atrio` window's, against harness-facts row 97 (32k to 34k). Records: the guard reviews at 2ed63ee4 (outside findings 2 and 3) and the round-4 worker's report. Lane S final at ef9a3bc5 (round 5, I4's row in the Architect's words, `/architect/3`); lane K final at ff229fc4; the guard's round 4 at b410fe45 is in its top-tier delta review.
- 2026-12-18 02:20 UTC Lane T: merged at 26002e1 (2026-12-17). Open after it: a later fold (`LOCAL.example.md` :37
  and the floor; `tools/atrio_check.py:444`'s comment; lane S's round-1 should-fix 9, the brief template's charter
  section), not yet opened.
- 2026-12-18 02:20 UTC Lane Gauge: merged at 7fe93ef (2026-12-17, round 3 at ef02b5fe, PASS-WITH-MINORS). Open after
  it: the fold with item 101's or item 108's lane (the drain line split for reviewers and helpers, the stale
  `--autocompact 650000` launch line, round 3's two should-fixes).
- 2026-12-18 02:20 UTC Lane Guard: merged at 78395cb (2026-12-17 20:00 UTC; round 4 at b410fe45 FAILed, the CEO chose
  option (a), round 5 at 074f5693 passed with minors). L1 to L4 accepted (`-17-7/cto/7`); the second pass follows the
  CEO's `/atrio` window. The line above that calls round 4 "in its top-tier delta review" is superseded.
- 2026-12-18 02:20 UTC Lane S: final at ef9a3bc5, PASS-WITH-MINORS with no should-fix
  (`board/reviews/issue-atrio-20261216-2-s-ef9a3bc5.md`); full suite at that head 3722 passed, 3 skipped; the CEO's go
  bound to it (`board/decisions/2026-12-17-go-v2-7-standard-s.md`). Merge: the first run was refused at the push (a
  docs commit landed during its check), the second by main's own name check (fixed at b9a6627); the third is running.
- 2026-12-18 02:20 UTC Lane K: final at e9f19560, PASS-WITH-MINORS with no should-fix (records ff229fc4, 0d9df87f,
  f53fae22, 87465b16, e9f19560). Rounds 5 to 8: the old name removed (the suite at ff229fc4 failed only the name
  check); every worker, reviewer and helper on the roles' rule, 65 % of its model's window plus the 34,000 gap, so
  684,000 for 1M (`/cto/26`, `/cto/28`; this replaces the 400,000 and 500,000 of the 16:50 UTC line above); a
  compacted reviewer's remedy is STANDARD §5's smaller scope. The CEO's go bound to e9f19560, counting only if its
  full suite passes there (`board/decisions/2026-12-17-go-v2-7-skills-k.md`); that suite runs after S's merge, then
  K's merge.
- 2026-12-18 02:20 UTC Lane 83: not yet opened. Its scope, in order, is the 2026-12-17 bullet above that begins "item 83's lane takes first" (`/cto/22` (b),
  `/cto/23`, `/cto/25` to `/cto/27`).
- 2026-12-18 02:20 UTC Lane 107: not yet opened; after Lane K merges (`/cto/24`; design in consult
  `atrio-20261217-10`, `/architect/4`).
- 2026-12-18 02:20 UTC Lane Tie: not yet opened; with the docs gate.
- 2026-12-18 02:20 UTC Lane Drills: not yet opened; on the merged main after Lanes S and K (`/cto/30`).
- 2026-12-18 02:20 UTC Lane Docs: not yet opened; its last step before the release note is the CEO's go on the README
  and vision wording (decision ed84adb).

