# The CEO page: the last fix round (pull request 13)

**Asked by:** the CEO, 2026-12-21: a page that is calm and friendly to a manager, with a "So what" that says why each item
matters and what to do. **Base:** `ee96168`, with main merged in. **Class:** standard. **Size:** 5M / 8M tokens.

A review of `ee96168` found that no step or fact is hidden any more, and two statements that are untrue on ATRIO's own
records. ATRIO's CTO has since written a "So what:" into each step on the board, and says "None open" in a brief whose
question is answered.

## What changes, and nothing else

1. **Only what waits is said to wait.** The page's first sentence, its counts, the tab, the sidebar's headline and the status
   bar count as decisions waiting only those in the board's "Decisions waiting" list. A question found in a brief, or
   inferred from a state file, is still shown, in a group of its own after them: "Named in a brief or a state file: may come
   later, or be answered already". Such a card has no primary button and no option marked as the one to press; its
   recommendation, if any, stays as text. The CEO can still answer it. With no decision on the board's list, the first
   sentence says that none waits, and says how many are in the other group.
2. **A default is not the question.** A sentence that opens with "Default:" or "Recommended:" is never a card's What. A
   section that says "None open" gives no card.
3. **No reason from an item named in passing.** On a card, a backlog item gives the So what only when the question's own
   sentence names it. On a step it is never "Part of ...": it reads "Item 22, which it names: ...", in grey, and only
   when the step gives no "So what:" of its own.
4. **A step's own "So what:" is its reason.** Shown as So what, at normal size, in the record's words, and not repeated in
   the rest of the line.
5. **What the CEO must do is easy to read.** The text after a step's colon ("Your yes to release it", "Your go",
   "Recommended: ...") is at normal size and colour. Only references and the backlog's words are grey.
6. **A missing reason is admitted.** The note under the steps counts every step that gives no reason, not only those with
   no text after the colon.

**Unchanged:** no line of the two lists is ever hidden, folded or cut without a mark; every item links to its line; an
inference is marked; a record's words are quoted as written.

**Order:** merge main first, in a commit of its own (five files conflict, one hunk each: keep both sides), then the changes.

**Done when:** each change has a test that fails without it, on lines shaped like the board's own of 2026-12-22; typecheck,
unit, host and integration suites pass on the merged tree; and the page, drawn from ATRIO's live records, says what the
board says.

**Held back:** simpler text rules in `summary.ts`, a "more" note on long Blocked and Risks lists, Yes and No on an open
question that starts with a label.

## After the review of `39e8532`

The page is right on ATRIO's records. For a project whose board keeps no "Decisions waiting" list, rule 1 above went too
far: it said that nothing waits while a brief asks. So:

1. **The panel never says that nothing waits while any record asks.** The snapshot carries whether the board keeps the list.
   Without one, the page, the sidebar and the tooltip say so and give the number: "The board keeps no list of decisions
   waiting; 2 questions are named in a brief or a state file". That number then also shows on the tab and in the sidebar's
   headline, in words that do not call them decisions waiting. With a list that is empty, the first sentence says that none
   waits and the tooltip still names the other questions with their number.
2. A line of the board's list that opens "None open" or "Nothing" is left out only when the rest of it asks nothing: no
   question mark and no choice to make.
3. `docs/data-sources.md` says what is counted as waiting, and where a reason may come from.
4. Each group of cards is cut at its limit by itself, and says how many it leaves out.
5. "So what:" is also read after a closing quotation mark or bracket.
6. The three pictures `docs/images/ceo-page-146-*.png` go: they show an older page, and nothing links to them.

## Filed after the last review (`cc2d0f4`, passed with minors)

None of these happens on ATRIO's records today.

- A line of the board's list that opens "None open" and goes on with a plain "or" ("answered or withdrawn") is still shown
  as a decision waiting.
- A "Decisions waiting" section written as prose, a table, sub-headings or indented items reads as an empty list. The page
  should say that it could not read it, and link to it.
- A brief that says "None open. But shall ...?" gives no card.
- The README says the panel names a missing list always; it does so only when a question is found elsewhere.
