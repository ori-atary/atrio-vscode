"""A pseudo ATRIO organisation, for watching ATRIO for VS Code work on a project that uses ATRIO for real.

No signed-in Claude Code runs here, so this script writes what the roles would write, in ATRIO's own formats:
the board comes from ATRIO's own setup step (`atrio_adopt.py board`), the gauge's state comes from ATRIO's own gauge
(`roleopt_gauge.py`, fed the hook input Claude Code would give it), and the role windows' transcripts are written in
Claude Code's transcript format. The project is a small, made-up ledger tool.

    python3 pseudo_org.py setup --project DIR --config DIR --atrio SKILLS_DIR
        A new project at DIR with two days of history: brief 1 goes through the whole work cycle, from the CTO's
        brief to the CTO's acceptance. CONFIG is the Claude Code config folder (gauge state, transcripts).
        SKILLS_DIR holds ATRIO's installed skills (atrio/, compaction-roleopt/).

    python3 pseudo_org.py beat NAME --project DIR --config DIR --atrio SKILLS_DIR
        One step of brief 2, done now. `beats` lists them in order.

    python3 pseudo_org.py window SEAT --project DIR --config DIR --atrio SKILLS_DIR
        A stand-in for a role's Claude Code window, for a terminal: it shows what is typed into it and, on Enter,
        acts on /<role>-oldtonew (runs the gauge's `handed-off`) and /compact (the gauge's pre-compact and
        session-start hooks, and a compaction mark in the transcript). It sends nothing anywhere.

Standard library only. Everything it writes is made up; nothing comes from a real organisation.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import subprocess
import sys
import time
import uuid

PREFIX = 'll'
ROLES = ('cto', 'architect', 'tl')
WINDOW = 400_000  # the project's usable tokens, so the readings move in whole per cents
BRIEF1 = 'll-20261214-1'
BRIEF2 = 'll-20261215-2'


# --- plumbing ---------------------------------------------------------------------------------------------------

class Org:
    def __init__(self, a: argparse.Namespace) -> None:
        self.root = os.path.abspath(a.project)
        self.config = os.path.abspath(a.config)
        self.skills = os.path.abspath(a.atrio)
        self.meta_path = os.path.join(self.config, 'pseudo-org.json')
        self.meta = json.load(open(self.meta_path)) if os.path.isfile(self.meta_path) else {}

    def save(self) -> None:
        os.makedirs(self.config, exist_ok=True)
        with open(self.meta_path, 'w') as f:
            json.dump(self.meta, f, indent=1)

    # files and git
    def write(self, rel: str, text: str) -> None:
        p = os.path.join(self.root, *rel.split('/'))
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p, 'w', encoding='utf-8', newline='\n') as f:
            f.write(text)

    def read(self, rel: str) -> str:
        with open(os.path.join(self.root, *rel.split('/')), encoding='utf-8') as f:
            return f.read()

    def replace(self, rel: str, old: str, new: str) -> None:
        t = self.read(rel)
        assert old in t, (rel, old)
        self.write(rel, t.replace(old, new, 1))

    def git(self, *args: str, when: dt.datetime | None = None, cwd: str | None = None) -> str:
        env = dict(os.environ, GIT_AUTHOR_NAME='Pseudo org', GIT_AUTHOR_EMAIL='pseudo@example.invalid',
                   GIT_COMMITTER_NAME='Pseudo org', GIT_COMMITTER_EMAIL='pseudo@example.invalid')
        if when:
            env['GIT_AUTHOR_DATE'] = env['GIT_COMMITTER_DATE'] = when.isoformat()
        return subprocess.run(['git', *args], cwd=cwd or self.root, env=env, check=True, capture_output=True,
                              text=True).stdout

    def commit(self, subject: str, when: dt.datetime | None = None, cwd: str | None = None) -> None:
        self.git('add', '-A', cwd=cwd)
        self.git('commit', '-q', '-m', subject, when=when, cwd=cwd)

    # role windows: transcript lines and the real gauge
    def sid(self, seat: str) -> str:
        return self.meta['sessions'][seat]

    def transcript(self, seat: str) -> str:
        slug = re.sub(r'[^A-Za-z0-9]', '-', self.root)
        d = os.path.join(self.config, 'projects', slug)
        os.makedirs(d, exist_ok=True)
        return os.path.join(d, self.sid(seat) + '.jsonl')

    def line(self, seat: str, rec: dict, when: dt.datetime | None = None) -> None:
        rec = dict(rec, timestamp=(when or now()).astimezone(dt.timezone.utc).isoformat().replace('+00:00', 'Z'),
                   sessionId=self.sid(seat), cwd=self.root)
        with open(self.transcript(seat), 'a', encoding='utf-8') as f:
            f.write(json.dumps(rec) + '\n')

    def hook(self, seat: str, mode: str, **extra: object) -> str:
        payload = dict(session_id=self.sid(seat), transcript_path=self.transcript(seat), cwd=self.root, **extra)
        env = dict(os.environ, CLAUDE_CONFIG_DIR=self.config, CLAUDE_PROJECT_DIR=self.root)
        gauge = os.path.join(self.skills, 'compaction-roleopt', 'roleopt_gauge.py')
        r = subprocess.run([sys.executable, '-I', gauge, mode], input=json.dumps(payload), env=env,
                           capture_output=True, text=True)
        return (r.stdout + r.stderr).strip()

    def typed(self, seat: str, text: str, when: dt.datetime | None = None) -> str:
        """The CEO types a line into the window: the transcript line, then the UserPromptSubmit hook."""
        self.line(seat, {'type': 'user', 'message': {'role': 'user', 'content': text}}, when)
        return self.hook(seat, 'prompt', prompt=text, hook_event_name='UserPromptSubmit')

    def said(self, seat: str, text: str, pct: int, tools: list | None = None, when: dt.datetime | None = None) -> str:
        """The role answers, at `pct` of its window, then a tool runs (PostToolUse): the gauge reads it."""
        content: list = [{'type': 'text', 'text': text}] + (tools or [])
        used = WINDOW * pct // 100
        self.line(seat, {'type': 'assistant', 'message': {'role': 'assistant', 'model': 'model-tier-strong',
                         'content': content, 'usage': {'input_tokens': 4, 'cache_read_input_tokens': used - 4,
                                                       'cache_creation_input_tokens': 0, 'output_tokens': 300}}}, when)
        return self.hook(seat, 'post-tool', hook_event_name='PostToolUse', tool_name='Bash')

    def agent(self, seat: str, tool_id: str, description: str, prompt: str, kind: str, when: dt.datetime | None = None):
        return {'type': 'tool_use', 'id': tool_id, 'name': 'Agent',
                'input': {'description': description, 'prompt': prompt, 'subagent_type': kind, 'run_in_background': True}}

    def sub(self, seat: str, agent_id: str, prompt: str) -> None:
        d = os.path.join(self.transcript(seat)[:-len('.jsonl')], 'subagents')
        os.makedirs(d, exist_ok=True)
        with open(os.path.join(d, f'agent-{agent_id}.jsonl'), 'a', encoding='utf-8') as f:
            f.write(json.dumps({'type': 'user', 'isSidechain': True, 'timestamp': now().isoformat(),
                                'message': {'role': 'user', 'content': prompt}}) + '\n')

    def launched(self, seat: str, *tool_ids: str) -> None:
        """A background Agent call returns at once; its end comes later as a task notification."""
        self.line(seat, {'type': 'user', 'message': {'role': 'user', 'content': [
            {'type': 'tool_result', 'tool_use_id': t, 'content': 'Async agent launched successfully.'} for t in tool_ids]}})

    def finished(self, seat: str, tool_id: str) -> None:
        """Claude Code's word to the window that a background agent is over, as a user line."""
        self.line(seat, {'type': 'user', 'message': {'role': 'user', 'content':
            f'<task-notification>\n<task-id>{tool_id[-8:]}</task-id>\n<tool-use-id>{tool_id}</tool-use-id>\n'
            f'<task-type>local_agent</task-type>\n<status>completed</status>\n<summary>Agent finished</summary>\n</task-notification>'}})


def now() -> dt.datetime:
    return dt.datetime.now().astimezone()


def ago(days: float = 0, hours: float = 0) -> dt.datetime:
    return (now() - dt.timedelta(days=days, hours=hours)).replace(second=0, microsecond=0)


# --- the setup: a project, ATRIO's board, and brief 1 from start to acceptance -------------------------------------

STATE_TAIL = """
## Messages received and not yet handled

## Messages sent and not yet acknowledged

## Message ids handled since the last hand-over

## Messages drafted and not sent

## Files outside the repo

## Honest misses

## Lessons

## Local procedures

## A checklist
"""


def state(role_title: str, decisions: str, flight: str, checklist: str = '') -> str:
    tail = STATE_TAIL.replace('## A checklist\n', '## A checklist\n' + checklist)
    return (f'# State of the {role_title}\n\nWritten by the {role_title} alone, rewritten in place at each hand-over '
            'and never appended: history goes to git. About 150\nlines at most (STANDARD §8).\n\n'
            f'## Decisions and where each is recorded\n{decisions}\n'
            f'## Work in flight, with agent task ids and brief ids\n{flight}' + tail)


def setup(o: Org) -> None:
    if os.path.exists(o.root):
        sys.exit(f'{o.root} exists; give a new folder')
    os.makedirs(o.root)
    o.meta = {'sessions': {s: str(uuid.uuid4()) for s in ROLES}, 'beats': []}
    o.save()
    o.git('init', '-q', '-b', 'main')
    d0 = ago(days=2, hours=6)

    # The product: a small ledger tool.
    o.write('README.md', '# ledgerline\n\nA small command-line ledger: add entries, read them back, sum them.\n')
    o.write('src/ledgerline/__init__.py', '"""ledgerline: a small command-line ledger."""\n')
    o.write('src/ledgerline/ledger.py', 'def total(entries):\n    return sum(e["amount"] for e in entries)\n')
    o.write('tests/test_ledger.py', 'from ledgerline.ledger import total\n\n\ndef test_total():\n'
            '    assert total([{"amount": 2}, {"amount": 3}]) == 5\n')
    o.write('.gitignore', '__pycache__/\n.worktrees/\n')
    o.commit('ledgerline: the first version', d0)

    # ATRIO, the documented way: the project's config, then the board from ATRIO's own templates.
    o.write('.claude/roleopt.json', json.dumps({
        'usable_tokens': WINDOW, 'compacts_at': 65,
        'roles': {f'{PREFIX}-{r}': {'hand_off_at': 60, 'oldtonew': f'{PREFIX}-{r}-oldtonew'} for r in ROLES}},
        indent=1) + '\n')
    o.write('.claude/atrio.json', json.dumps({'integration_branch': 'main', 'records': {'path': 'board'}}, indent=1) + '\n')
    adopt = os.path.join(o.skills, 'atrio', 'atrio_adopt.py')
    out = subprocess.run([sys.executable, '-I', adopt, 'board', '--project', o.root], capture_output=True, text=True)
    print(out.stdout + out.stderr)
    if out.returncode:
        sys.exit('atrio_adopt.py board failed')
    o.commit('ATRIO: the board, from the standard\'s templates', d0 + dt.timedelta(minutes=20))

    # The three windows start: each typed its role command (the gauge claims the seat).
    for i, r in enumerate(ROLES):
        print(o.typed(r, f'/{PREFIX}-{r}', d0 + dt.timedelta(minutes=30 + i)))
        print(o.said(r, f'Booted as the {r}. Read the board.', 6 + i, when=d0 + dt.timedelta(minutes=31 + i)))

    # Day 1: the CTO files the item and writes brief 1.
    t = ago(days=2, hours=4)
    o.replace('board/BACKLOG.md', '## P1\n\n| Id | Item | Size | Class | Estimate central | Estimate buffered | Measured |\n|---|---|---|---|---|---|---|\n',
              '## P1\n\n| Id | Item | Size | Class | Estimate central | Estimate buffered | Measured |\n|---|---|---|---|---|---|---|\n'
              f'| LL-1 | Import entries from a CSV file (brief {BRIEF1}) | M | standard | 180k | 260k | |\n'
              '| LL-2 | A monthly summary report | M | standard | 150k | 220k | |\n'
              '| LL-3 | Currency per entry | L | high-assurance | 400k | 600k | |\n')
    o.commit('Backlog: LL-1 to LL-3', t)
    o.write(f'board/briefs/{BRIEF1}.md', f"""---
id: {BRIEF1}
kind: brief
from: CTO
to: TL
date: {t.date()}
form: short
class: standard
---
# Brief {BRIEF1}: import ledger entries from a CSV file

**Status and authority.** New work, LL-1, asked by the CEO (board/BOARD.md). Budget 260k tokens. Not authorised: a
change to the entry format.

**Grounding.**
- Entries are dicts with an amount (exists: src/ledgerline/ledger.py)
- The CSV has a header row (designed: this brief)

**The short version.** The CEO can load a month of bank lines in one command.

**Definition of Done.** `ledgerline import FILE` adds the file's rows; bad rows are reported by line; tests pass.

**Out of scope.** Currencies (LL-3).

**Decisions for the CEO.** Whether a bad row stops the import or is skipped. Default: skipped and listed, so one typo
does not block a month.

**Messages.** `{BRIEF1}/cto/1` (kind: brief). Ack with the id.
""")
    o.write('board/state/cto.md', state('CTO', f'- Rounding: half-even, recorded in board/decisions (to come).\n',
                                        f'- {BRIEF1} (LL-1, CSV import): brief out to the TL.\n'))
    o.commit(f'Brief {BRIEF1}: import ledger entries from a CSV file', t + dt.timedelta(minutes=10))
    o.typed('cto', f'Write the brief for LL-1.', t)
    o.said('cto', f'Brief {BRIEF1} is out to the TL. One question waits on you: stop or skip bad rows.', 21, when=t + dt.timedelta(minutes=11))

    # The CEO answers; the CTO records it.
    t = ago(days=2, hours=2)
    o.write('board/decisions/2026-12-13-bad-rows.md', f'# Decision: bad CSV rows are skipped and listed\n\nThe CEO, '
            f'{t.date()}, on {BRIEF1}: skip and list. Recorded by the CTO.\n')
    o.replace(f'board/briefs/{BRIEF1}.md', "**Decisions for the CEO.** Whether a bad row stops the import or is skipped. Default: skipped and listed, so one typo\ndoes not block a month.",
              '**Decisions for the CEO.** None (decided: board/decisions/2026-12-13-bad-rows.md).')
    o.commit('Decision: bad CSV rows are skipped and listed', t)

    # The TL plans two lanes and asks the Architect.
    t = ago(days=1, hours=22)
    lanes = f"""# Lanes of brief {BRIEF1}

**Challenge.** P1 parse (standard): a reader in src/ledgerline/csvin.py. P2 command (fast): `ledgerline import`.

## Consult {BRIEF1}/tl/1
Where does the reader live: in ledger.py or its own module? Waits: lane P1.

## Lane states
- P1 parse: in flight, .worktrees/{BRIEF1}-parse, branch issue/{BRIEF1}-parse.
- P2 command: held until P1 merges.
"""
    o.write(f'board/briefs/{BRIEF1}/lanes.md', lanes)
    o.commit(f'Lanes of brief {BRIEF1}: P1 parse, P2 command', t)
    o.write(f'docs/consults/{BRIEF1}-tl-1.md', f"""# Consult {BRIEF1}/tl/1: where the CSV reader lives

Asked by the TL on {t.date()} under STANDARD §4 step 2. Request: board/briefs/{BRIEF1}/lanes.md. Advice; read-only work.

**The answer.** Its own module, src/ledgerline/csvin.py: ledger.py stays free of file formats.

**Read for it.** src/ledgerline at main. **Not read:** nothing else.

## Who decides what
The module boundary is a standing rule now (docs/architecture.md).
""")
    o.commit(f'Consult {BRIEF1}/tl/1: the CSV reader gets its own module', t + dt.timedelta(minutes=40))

    # A worker builds lane P1 in its worktree; the reviewer reviews; the TL merges.
    t = ago(days=1, hours=18)
    wt = os.path.join(o.root, '.worktrees', f'{BRIEF1}-parse')
    o.git('worktree', 'add', '-q', '-b', f'issue/{BRIEF1}-parse', wt)
    with open(os.path.join(wt, 'src', 'ledgerline', 'csvin.py'), 'w') as f:
        f.write('import csv\n\n\ndef read(path):\n    with open(path, newline="") as f:\n'
                '        return [{"amount": float(r["amount"])} for r in csv.DictReader(f)]\n')
    o.commit('csvin: read entries from a CSV file', t, cwd=wt)
    head = o.git('rev-parse', 'HEAD', cwd=wt).strip()
    o.write(f'board/reviews/issue-{BRIEF1}-parse-{head[:8]}.md', f"""---
brief: {BRIEF1}
branch: issue/{BRIEF1}-parse
head: {head}
stage: 2
verdict: PASS-WITH-MINORS
must_fix: []
ceo_only: []
---
# Review: issue/{BRIEF1}-parse at {head[:8]}

**What this change does.** Adds a CSV reader for ledger entries.
**Read.** Standard. A fresh agent, strong tier. The diff and ledger.py.
**Stage 1, value and placement.** Pass.

## Must fix
None.
## Should fix
1. csvin.py: a row without an amount raises; list it instead (the CEO's decision).

## Evidence
pytest: 2 passed.

**Verdict:** PASS-WITH-MINORS, at {head}.
""")
    o.commit(f'Review of issue/{BRIEF1}-parse: PASS-WITH-MINORS', t + dt.timedelta(hours=1))
    o.git('merge', '-q', '--no-ff', '-m', f'Merge issue/{BRIEF1}-parse (lane P1)', f'issue/{BRIEF1}-parse',
          when=t + dt.timedelta(hours=2))
    o.git('worktree', 'remove', wt)
    o.replace(f'board/briefs/{BRIEF1}/lanes.md', f'- P1 parse: in flight, .worktrees/{BRIEF1}-parse, branch issue/{BRIEF1}-parse.\n- P2 command: held until P1 merges.\n',
              '- P1 parse: merged. Docs made untrue: none.\n- P2 command: merged with P1 (fast class, one file).\n\n'
              '## Report\n- **Definition of Done:** met; the review record and the merge.\n- **Cost:** 170k against 180k, tokens.\n')
    o.commit(f'Report of brief {BRIEF1}', t + dt.timedelta(hours=3))

    # The CTO accepts; the state moves on.
    t = ago(days=1, hours=10)
    o.write(f'board/briefs/{BRIEF1}.md', o.read(f'board/briefs/{BRIEF1}.md') + f"""
## Product acceptance (CTO), {t.strftime('%Y-%m-%d %H:%M')}
**Accepted,** on the report in the lane file and its evidence.
- **Met:** the import, with bad rows listed.
- **Spend:** 170k against 180k, tokens.
""")
    o.replace('board/BACKLOG.md', f'(brief {BRIEF1}) | M | standard | 180k | 260k | |', f'(brief {BRIEF1}, accepted) | M | standard | 180k | 260k | 170k |')
    o.commit(f'Accept brief {BRIEF1}: CSV import', t)
    o.write('board/state/cto.md', state('CTO', '- Bad rows: skipped and listed (board/decisions/2026-12-13-bad-rows.md).\n',
                                        f'- {BRIEF1}: accepted.\n- LL-2, the monthly summary, is next. Planned for {(now() + dt.timedelta(days=2)).strftime("%b %d").replace(" 0", " ")}: its brief out.\n'))
    o.commit('CTO state: LL-1 accepted, LL-2 next', t + dt.timedelta(minutes=5))
    o.said('cto', f'{BRIEF1} is accepted. LL-2 is next.', 34, when=t + dt.timedelta(minutes=6))
    o.said('architect', 'The consult is answered; docs/architecture.md holds the module rule.', 15, when=t)
    o.said('tl', f'Brief {BRIEF1} is merged and reported.', 41, when=t)
    print('setup done:', o.root)


# --- brief 2, one beat at a time, now -------------------------------------------------------------------------------

def b_brief(o: Org) -> None:
    o.typed('cto', 'Go on with LL-2.')
    o.write(f'board/briefs/{BRIEF2}.md', f"""---
id: {BRIEF2}
kind: brief
from: CTO
to: TL
date: {now().date()}
form: short
class: standard
---
# Brief {BRIEF2}: a monthly summary report

**Status and authority.** New work, LL-2. Budget 220k tokens. Not authorised: a change to the CSV reader.

**Grounding.**
- Entries are read by src/ledgerline/csvin.py (exists: main)

**The short version.** The CEO sees each month's total in one table.

**Definition of Done.** `ledgerline report` prints one line per month; tests pass.

**Out of scope.** Charts.

**Decisions for the CEO.** Whether months with no entries show as zero or are left out. Default: shown as zero, so a
gap is visible.

**Messages.** `{BRIEF2}/cto/1` (kind: brief). Ack with the id.
""")
    text = o.read('board/state/cto.md')
    o.write('board/state/cto.md', re.sub(r'^- LL-2, the monthly summary, is next\..*$', f'- {BRIEF2} (LL-2, monthly summary): brief out to the TL; one question waits for the CEO.', text, flags=re.M))
    o.replace('board/BACKLOG.md', '| LL-2 | A monthly summary report |', f'| LL-2 | A monthly summary report (brief {BRIEF2}) |')
    o.commit(f'Brief {BRIEF2}: a monthly summary report')
    o.said('cto', f'Brief {BRIEF2} is out. One question waits on you: show empty months as zero?', 38)


def b_decide(o: Org) -> None:
    o.typed('cto', 'Show empty months as zero.')
    o.write('board/decisions/2026-12-15-empty-months.md', f'# Decision: empty months show as zero\n\nThe CEO, {now().date()}, on {BRIEF2}.\n')
    o.replace(f'board/briefs/{BRIEF2}.md', '**Decisions for the CEO.** Whether months with no entries show as zero or are left out. Default: shown as zero, so a\ngap is visible.',
              '**Decisions for the CEO.** None (decided: board/decisions/2026-12-15-empty-months.md).')
    o.replace('board/state/cto.md', 'brief out to the TL; one question waits for the CEO.', 'brief out to the TL; decided: empty months show as zero.')
    o.commit('Decision: empty months show as zero')
    o.said('cto', 'Recorded: empty months show as zero.', 40)


def b_plan(o: Org) -> None:
    o.typed('tl', f'Ack {BRIEF2}/cto/1.')
    o.write(f'board/briefs/{BRIEF2}/lanes.md', f"""# Lanes of brief {BRIEF2}

**Challenge.** R1 sums (standard): month totals in src/ledgerline/report.py. R2 command (fast): `ledgerline report`.

## Consult {BRIEF2}/tl/1
Does the month key follow the entry's date or the import date? Waits: lane R1.

## Lane states
- R1 sums: waits on the consult.
- R2 command: waits on R1.
""")
    o.commit(f'Lanes of brief {BRIEF2}: R1 sums, R2 command')
    o.said('tl', 'Two lanes planned; one question to the Architect.', 44)


def b_consult(o: Org) -> None:
    o.typed('architect', f'Answer {BRIEF2}/tl/1.')
    o.write(f'docs/consults/{BRIEF2}-tl-1.md', f"""# Consult {BRIEF2}/tl/1: which date makes the month

Asked by the TL on {now().date()} under STANDARD §4 step 2. Request: board/briefs/{BRIEF2}/lanes.md. Advice; read-only work.

**The answer.** The entry's own date. The import date says nothing about the money.

**Read for it.** src/ledgerline at main.
""")
    o.commit(f'Consult {BRIEF2}/tl/1: the entry\'s date makes the month')
    o.said('architect', 'Answered: the entry\'s date makes the month.', 19)


def b_workers(o: Org) -> None:
    for lane in ('sums', 'command'):
        wt = os.path.join(o.root, '.worktrees', f'{BRIEF2}-{lane}')
        o.git('worktree', 'add', '-q', '-b', f'issue/{BRIEF2}-{lane}', wt)
    o.replace(f'board/briefs/{BRIEF2}/lanes.md', '- R1 sums: waits on the consult.\n- R2 command: waits on R1.\n',
              f'- R1 sums: in flight, .worktrees/{BRIEF2}-sums.\n- R2 command: in flight, .worktrees/{BRIEF2}-command.\n')
    o.commit(f'Lanes of brief {BRIEF2}: R1 and R2 in flight')
    tools = [o.agent('tl', 'toolu_w_r1', 'Build lane R1: month totals', f'Build lane R1 of brief {BRIEF2} in .worktrees/{BRIEF2}-sums.', 'atrio-worker'),
             o.agent('tl', 'toolu_w_r2', 'Build lane R2: the report command', f'Build lane R2 of brief {BRIEF2} in .worktrees/{BRIEF2}-command.', 'atrio-worker')]
    o.said('tl', 'Lanes R1 and R2 are with two workers.', 49, tools)
    o.launched('tl', 'toolu_w_r1', 'toolu_w_r2')
    o.sub('tl', 'w1', tools[0]['input']['prompt'])
    o.sub('tl', 'w2', tools[1]['input']['prompt'])


def b_built(o: Org) -> None:
    for lane, body in (('sums', 'def by_month(entries):\n    out = {}\n    for e in entries:\n        k = e["date"][:7]\n        out[k] = out.get(k, 0) + e["amount"]\n    return out\n'),
                       ('command', 'def main():\n    print("report")\n')):
        wt = os.path.join(o.root, '.worktrees', f'{BRIEF2}-{lane}')
        with open(os.path.join(wt, 'src', 'ledgerline', f'{"report" if lane == "sums" else "cli"}.py'), 'w') as f:
            f.write(body)
        o.commit(f'{lane}: lane of {BRIEF2}', cwd=wt)
    o.finished('tl', 'toolu_w_r1')
    o.finished('tl', 'toolu_w_r2')
    head = o.git('rev-parse', f'issue/{BRIEF2}-sums').strip()
    o.meta['head'] = head
    o.save()
    rev = o.agent('tl', 'toolu_rv_r1', f'Review lane R1 at {head[:8]}', f'Review lane R1 of {BRIEF2} at {head[:8]}, two stages.', 'atrio-reviewer')
    o.said('tl', 'Both lanes are built. R1 goes to review.', 53, [rev])
    o.launched('tl', 'toolu_rv_r1')
    o.sub('tl', 'rv1', rev['input']['prompt'])


def b_review(o: Org) -> None:
    head = o.meta['head']
    o.write(f'board/reviews/issue-{BRIEF2}-sums-{head[:8]}.md', f"""---
brief: {BRIEF2}
branch: issue/{BRIEF2}-sums
head: {head}
stage: 2
verdict: PASS
must_fix: []
ceo_only: []
---
# Review: issue/{BRIEF2}-sums at {head[:8]}

**What this change does.** Sums entries by the month of their own date.
**Stage 1, value and placement.** Pass.

## Must fix
None.

**Verdict:** PASS, at {head}.
""")
    o.commit(f'Review of issue/{BRIEF2}-sums: PASS')
    o.finished('tl', 'toolu_rv_r1')
    o.said('tl', 'R1 passed review.', 56)


def b_merge(o: Org) -> None:
    for lane in ('sums', 'command'):
        o.git('merge', '-q', '--no-ff', '-m', f'Merge issue/{BRIEF2}-{lane}', f'issue/{BRIEF2}-{lane}')
        o.git('worktree', 'remove', os.path.join(o.root, '.worktrees', f'{BRIEF2}-{lane}'))
    o.replace(f'board/briefs/{BRIEF2}/lanes.md', f'- R1 sums: in flight, .worktrees/{BRIEF2}-sums.\n- R2 command: in flight, .worktrees/{BRIEF2}-command.\n',
              '- R1 sums: merged. Docs made untrue: none.\n- R2 command: merged. Docs made untrue: README.md (the new command).\n')
    o.commit(f'Lanes of brief {BRIEF2}: R1 and R2 merged')
    o.said('tl', 'R1 and R2 are merged.', 61)


def b_report(o: Org) -> None:
    o.write(f'board/briefs/{BRIEF2}/lanes.md', o.read(f'board/briefs/{BRIEF2}/lanes.md') +
            '\n## Report\n- **Definition of Done:** met; the review record and the merges.\n- **Cost:** 150k against 150k, tokens.\n')
    o.commit(f'Report of brief {BRIEF2}')
    o.write(f'board/briefs/{BRIEF2}.md', o.read(f'board/briefs/{BRIEF2}.md') + f"""
## Product acceptance (CTO), {now().strftime('%Y-%m-%d %H:%M')}
**Accepted,** on the report in the lane file.
- **Spend:** 150k against 150k, tokens.
""")
    o.replace('board/BACKLOG.md', f'(brief {BRIEF2}) | M | standard | 150k | 220k | |', f'(brief {BRIEF2}, accepted) | M | standard | 150k | 220k | 150k |')
    o.commit(f'Accept brief {BRIEF2}: the monthly summary')
    o.replace('board/state/cto.md', 'brief out to the TL; decided: empty months show as zero.', 'accepted.')
    o.commit('CTO state: LL-2 accepted')
    o.said('cto', f'{BRIEF2} is accepted.', 43)


BEATS = {'brief': b_brief, 'decide': b_decide, 'plan': b_plan, 'consult': b_consult, 'workers': b_workers,
         'built': b_built, 'review': b_review, 'merge': b_merge, 'report': b_report}


# --- a stand-in role window ----------------------------------------------------------------------------------------

def window(o: Org, seat: str) -> None:
    """Shows each key as it arrives, and acts on Enter. Raw mode, so a typed line is seen before Enter."""
    import termios
    import tty
    log = os.path.join(o.config, f'window-{seat}.log')
    role = f'{PREFIX}-{seat}'
    sys.stdout.write(f'stand-in for the /{role} window (session {o.sid(seat)[:8]}). Nothing here is sent anywhere.\r\n> ')
    sys.stdout.flush()
    fd = sys.stdin.fileno()
    old = termios.tcgetattr(fd)
    tty.setraw(fd)
    buf = ''
    try:
        while True:
            ch = os.read(fd, 1024).decode('utf-8', 'replace')
            if not ch:
                return
            with open(log, 'a') as f:
                f.write(json.dumps({'at': time.time(), 'got': ch}) + '\n')
            for c in ch:
                if c == '\x03':
                    return
                if c in '\r\n':
                    sys.stdout.write('\r\n')
                    out = enter(o, seat, buf.strip())
                    sys.stdout.write(out.replace('\n', '\r\n') + '\r\n> ')
                    buf = ''
                elif c == '\x7f':
                    buf = buf[:-1]
                    sys.stdout.write('\b \b')
                else:
                    buf += c
                    sys.stdout.write(c)
            sys.stdout.flush()
    finally:
        termios.tcsetattr(fd, termios.TCSADRAIN, old)


def enter(o: Org, seat: str, text: str) -> str:
    role = f'{PREFIX}-{seat}'
    if not text:
        return ''
    o.typed(seat, text)
    if text == f'/{role}-oldtonew':
        o.write(f'board/state/{seat}.md', o.read(f'board/state/{seat}.md'))  # the hand-over rewrites its state file
        env = dict(os.environ, CLAUDE_CONFIG_DIR=o.config, CLAUDE_PROJECT_DIR=o.root, CLAUDE_CODE_SESSION_ID=o.sid(seat))
        gauge = os.path.join(o.skills, 'compaction-roleopt', 'roleopt_gauge.py')
        r = subprocess.run([sys.executable, '-I', gauge, 'handed-off', o.sid(seat)[:8]], env=env, capture_output=True, text=True)
        return '(stand-in) hand-over written. ' + (r.stdout + r.stderr).strip()
    if text == '/compact':
        pre = o.hook(seat, 'pre-compact', hook_event_name='PreCompact', trigger='manual')
        o.line(seat, {'type': 'system', 'subtype': 'compact_boundary', 'content': 'Conversation compacted'})
        start = o.hook(seat, 'session-start', hook_event_name='SessionStart', source='compact')
        o.said(seat, f'Booted again as /{role} from the newest hand-over.', 9)
        return f'(stand-in) compacted.\n  pre-compact said: {pre or "(nothing)"}\n  session-start said: {start or "(nothing)"}'
    return '(stand-in) noted: ' + text


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split('\n\n')[0])
    ap.add_argument('cmd', choices=['setup', 'beat', 'beats', 'window', 'gauge'])
    ap.add_argument('arg', nargs='?')
    ap.add_argument('--project', required=True)
    ap.add_argument('--config', required=True)
    ap.add_argument('--atrio', required=True)
    a = ap.parse_args()
    o = Org(a)
    if a.cmd == 'setup':
        setup(o)
    elif a.cmd == 'beats':
        print(' '.join(BEATS))
    elif a.cmd == 'beat':
        BEATS[a.arg](o)
        o.meta['beats'].append([a.arg, time.time()])
        o.save()
    elif a.cmd == 'window':
        window(o, a.arg)
    elif a.cmd == 'gauge':  # gauge SEAT:PCT, a reply at that reading
        seat, pct = a.arg.split(':')
        print(o.said(seat, f'Working, at {pct}%.', int(pct)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
