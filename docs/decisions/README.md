# Decision Records

The repository's architecture, contract and design decisions, one file per area. Code, tests and
documents cite a decision by its id; the record says what was decided, when, why where the source
says why, and where it is carried out.

| Area                                       | File             | Ids                       |
| ------------------------------------------ | ---------------- | ------------------------- |
| ALM, the application-level multicast layer | [alm.md](alm.md) | `D1` onwards, bare `D<n>` |

## Looking a decision up

Every entry is a level-3 heading that is its id alone, so one search finds it and the heading's
anchor is the id in lower case:

```sh
grep -n '^### D515$' docs/decisions/alm.md     # the entry; its link is alm.md#d515
grep -rnw 'D515' packages apps tests             # where the code cites it
```

Read the entry's status before relying on it. When it is amended, read the amending entries too;
when it is superseded, the replacing entry is the decision.

## Entry format

```markdown
### D<n>

- Date: the day it was decided
- Status: In force | In force; amended by D<x>, D<y> | Superseded by D<x>
- Question: what was asked
- Options: the options, where the source records them
- Decision: the answer, with the maintainer's words quoted verbatim where the source quotes them
- Reason: the reason the source gives, or "Reason not recorded"
- Code and tests: paths that carry the decision out
- Source: the pull request, or the plan and section it came from
```

- **Status.** `In force` is a decision no later decision changes. `amended by` names later
  decisions that change a part of it; the rest stands. `Superseded by` names the decision that
  replaced it whole. `confirmed by` names a later ruling that confirmed a decision taken on the
  maintainer's behalf. An id that was never given a decision keeps a heading whose status says so.
- **Reason.** Write "Reason not recorded" when the source states none. Do not infer one.
- **Code and tests.** Paths, not prose. The list can be incomplete; `grep -rnw` for the id finds
  the rest.
- **Record.** An entry may end with "Record, verbatim from the source:" and a quote of the source
  lines, links rewritten to resolve from this folder; `[…]` joins two passages cut from one source.

## The rule

- One file per area. A new area takes its own file and an id prefix that no other area uses, so a
  citation in code names one decision.
- An id is never renumbered, reused or deleted.
- A new decision takes the next id in its area's file. A decision that changes an earlier one is a
  new entry; the earlier entry keeps its text and its status line names the new id.
- Carry decisions only: architecture, contracts and design. One-off process rulings (merge
  approvals, budget raises, rounds that ask a question again) stay in their pull requests.
- No work status. An entry states what was decided, never what is open, planned or in flight.
- An AppInbox ruling, a question that approves or declines a database write outside AppInbox,
  keeps its question, options and answer word for word in
  [the AppInbox direct-write registry](../app-inbox-direct-write-registry.md). Its entry here links
  the registry entry instead of copying them.

## How the ALM record was made

- **D1 to D794** are the rows of the decision ledger in
  [`playground/alm/alm-improvement-plan.md`](../../playground/alm/alm-improvement-plan.md) as of
  `2bce325bb6`, moved by script with their ids and text unchanged: the table padding is stripped,
  the table escape `\|` undone, relative links rewritten and the text wrapped. The ledger has no row
  for D436, D437, D737 to D739, D745 to D749 and D764 to D769; those headings say so. The date is the
  ledger header's for D1 to D16 and otherwise the day the row first reached `main`. The status
  comes from the rows' own words (amends, narrows, replaces, overturns, supersedes, amended by,
  superseded by) and from the later rulings below. The code and tests are the files under
  `packages/`, `apps/`, `tests/` and `scripts/` that cite the id, and the paths the row names. A row
  states its question, options and reason within its decision text where it states them at all, so
  these entries carry one line for the three.
- **D795 onwards** are the rulings of 2026-11-27 to 2026-12-09 that were recorded only in the active
  ALM plans under `plans/active/` (the 1.0 readiness plan's section 8, the fallback-continuity,
  per-recipient fallback and adaptiveness plans, and the AppInbox direct-writes review), numbered
  in date order. Each quoted answer was checked, by script, to occur word for word in its source.
