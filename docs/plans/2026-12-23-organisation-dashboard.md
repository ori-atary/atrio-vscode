# The Organisation as a dashboard, and a page for each working agent

**Asked by:** the CEO, 2026-12-23: the Organisation list says too much and helps too little; a click on a running
worker should open an informative view of that agent at work.
**Class:** standard. No new write, no new delivery to a role window. **Release:** 0.7.0.

## The challenge

- The list repeats itself: each role has its activity word, a sentence, a line under its bar, a count of sub-agents, a
  "list" link, a hand-over link and, for a sub-project, two more lines on its window. The one thing a CEO asks, "is it moving,
  and does it need me?", has to be read out of all of them.
- A click on a sub-agent's row opens its raw transcript: lines of JSON. Nobody can follow work in that.
- "Latest step" is often empty of meaning: in a sample of six recent sub-agents, four gave no description with any
  shell command. The page must say what it can derive (phase, files, tests, commits), not wait for a sentence.

## Lane A, `design/0.7.0-org`: the Organisation list

At rest, a role takes **two lines and its bar**:

```
Organisation                         5 agents at work
● Team Lead        supervising 5          212k / 330k
  ▓▓▓▓▓▓▓▓▓▓░░░░|░░
  Lanes E and W are in review.
    worker    engine    testing     12 min
    worker    words     building     9 min
    reviewer  guard     reading      3 min
    and 2 more
● CTO              idle 4 min             96k / 330k
```

1. **Head:** how many agents are at work now, over all roles. Nothing when none is.
2. **First line:** dot, name, one short activity word with its age where known, and the reading against its hand-over
   line. The word is never said twice.
3. **One sentence at most,** cut to one line with the whole on hover. No "source" link here; the role's page has it.
4. **Its live agents are shown without a click,** at most four, then "and N more", which opens the role's page. A row is
   kind, lane (else a short title), phase, running time. **A row opens that agent's page.** The "list" link goes.
5. **What needs a look comes up in colour, in words:** a gauge fault, past the hand-over line, an agent with no write
   for 10 minutes or more ("quiet 14 min", said as a fact, never as "stuck").
6. **compact-roleopt** stays as it is when a role nears its line or a step is done. Otherwise it is reached from the
   role's page, and its link leaves the list.
7. **A sub-project's Team Lead** has the same two lines. "No gauge", the inferred window and the board row move to the
   hover and stay on its page. *Inferred* stays visible as a small mark.
8. A narrow sidebar (200 px) and a keyboard still work; nothing is said by colour alone.

Files: `media/sidebar.js`, the Organisation rules in `media/panel.css`, `test/host/webview.test.ts` (sidebar cases).

## Lane B, `design/0.7.0-agent`: the page of a working agent

A tab, `agent:<seat>:<id>`, opened from the sidebar row, the role's page and the map. From top to bottom:

1. **Who and what:** kind, lane, title, the role it works for, its brief (a link to the Board when known).
2. **Now:** the phase in one word, the latest step in words, how long ago. Phases: *reading*, *building*, *testing*,
   *committing*, *reporting*, *quiet*. Derived from its recent tool calls and marked *inferred*.
3. **Numbers:** running for, steps taken, files changed, test runs with the last one's outcome where the record says
   it, commits made, errors met, context held against its cap.
4. **Files it changed:** base names, newest first, at most twelve, with how many times each.
5. **Its last fifteen steps:** time, and the step in safe words; runs of the same kind fold ("read 6 files").
6. **Ended agents** have the same page, with how it ended in place of Now.
7. **Open its transcript** stays, as a small link at the foot.

Rules: the prompt is never shown; no command, no full path, no output text (as `subagents.ts` does today). A shell call
is classed by what it is (a test run, a commit, a search, a build) from its command, and only the class leaves the
reader. An outcome is said only where the record settles it; when unsure it is "outcome not on record". A test run has
one only where the call holds that one run, in the foreground, not into a file, beside nothing that prints a file or a
log, and its result is not a cut preview. **Passed:** one summary of pytest, unittest or mocha with no failure, nothing
else in the result that reads as red, no error mark, and nothing but `tail` on the way. Through a pipe only a
direct pytest, unittest or mocha run may pass; a script or wrapper needs its whole output and no later command but one joined by `&&`. No exit code says "passed".
**Failed:** that one summary with failures,
or an error exit that only the run could have given. A commit: git's own line where the call holds one commit, or the
exit where that is the commit's. Only the outcome and two numbers leave the reader. Numbers come from the part
of the file that was read; where that is not the whole file, the page says "in the part read". The full page is read
only for the agent whose page is open; the list's phase comes from the tail that is read today.

Files: `src/data/subagents.ts`, `src/data/transcripts.ts`, `src/data/types.ts`, `src/views/viewModel.ts`,
`src/controller.ts`, `src/views/mainPanel.ts`, `src/model.ts`, `media/main.js`, `media/common.js`, a new
`media/agent.css` or a marked block at the end of `media/panel.css`, tests beside each.

## The contract between A and B

- Each live sub-agent in the view model gets `phase: 'reading'|'building'|'testing'|'committing'|'reporting'|'quiet'|undefined`
  and keeps `startedAt`, `lastWrite`, `kind`, `lane`, `title`, `id`. B fills it; A shows nothing where it is undefined.
- `openAgent(r, a)` in `media/common.js` posts `{ type: 'openTab', tab: 'agent:' + r.seat + ':' + a.id }`. **B writes it;** A
  calls it, and tests against the posted message with a stand-in until the join.
- A does not touch `media/common.js`. B does not touch `media/sidebar.js`.

## Held back

- The other sidebar sections, the Board and the CEO page: not asked.
- Tokens per agent as a cost: the transcripts give the context held, not a sum to bill by.

## Definition of Done

1. On ATRIO's own board with live agents, the Organisation section is at most half as tall as in 0.6.0 for the same
   data, and each row's facts agree with its records.
2. A click on a running worker opens its page in one step, and the page says what it is doing without the transcript.
3. No prompt, command, full path or output text reaches the snapshot or a view: tested.
4. Unit and host tests pass; the seven public checks pass; a fresh review of each lane; screenshots looked at by eye.
