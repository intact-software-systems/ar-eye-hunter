# Decision Records

The repository's architecture, contract and design decisions, by area. Code, tests and
documents cite a decision by its id; the record says what was decided, when, why where the source
says why, and where it is carried out.

| Area                                       | Index                            | Entries                        | Ids                       |
| ------------------------------------------ | -------------------------------- | ------------------------------ | ------------------------- |
| ALM, the application-level multicast layer | [alm.md](alm.md)                 | [`alm/`](alm/)                 | `D1` onwards, bare `D<n>` |
| Fjordfall, the creative sandbox            | [fjordfall.md](fjordfall.md)     | [`fjordfall/`](fjordfall/)     | `FJ1` onwards             |
| Game assets                                | [game-assets.md](game-assets.md) | [`game-assets/`](game-assets/) | `GA1` onwards             |
| Tournaments                                | [tournaments.md](tournaments.md) | [`tournaments/`](tournaments/) | `TN1` onwards             |
| Black-box testing                          | [black-box.md](black-box.md)     | [black-box.md](black-box.md)   | `BB1` onwards             |
| Rallar Table                               | [rallar-table.md][table]         | [rallar-table.md][table]       | `RT1` onwards             |
| WebRTC                                     | [rtc.md](rtc.md)                 | [rtc.md](rtc.md)               | `RTC1` onwards            |
| Rallar Wire, what products cost in bytes   | [wire.md](wire.md)               | [wire.md](wire.md)             | `RW1` onwards             |
| Repository tooling                         | [tooling.md](tooling.md)         | [tooling.md](tooling.md)       | `TOOL1` onwards           |
| Rooms                                      | [rooms.md](rooms.md)             | [rooms.md](rooms.md)           | `RM1` onwards             |

## Looking a decision up

Every entry is a level-3 heading that is its id alone, so one search finds it, whichever file of
the area holds it. The heading's anchor is the id in lower case:

```sh
grep -rn '^### D515$' docs/decisions/          # the entry
grep -rnw 'D515' docs/decisions/                 # the entry, and later entries that name it
grep -rnw 'D515' packages apps tests             # where the code cites it
grep -rn '^# ' docs/decisions/alm/               # the titles of the entries with a file of their own
```

An entry has a file of its own (`alm/d1432.md`), with its title as the first heading. The entries
from before that rule share files, in ALM by id range, and the area's index (`alm.md`) lists their
titles. The index is closed: it takes no new line, and the statuses in it are those of the day it was
closed; the entry's own status line is the current one. From a question rather than an id, search the
text: `grep -rni 'hop order' docs/decisions/`. The "Code and tests" lines
lead from an entry to the code only for ids the code cites or the entry names; the other way, from
a file to its decisions, is a search for the ids the file cites.

Read the entry's status before relying on it. When it is amended, read the amending entries too;
when it is superseded, the replacing entry is the decision. A status can be incomplete: it lists
the changes that the later entries state in words that were read for it. Before relying on an
entry, `grep -rnw 'D515' docs/decisions/` also finds later entries that name it.

Short ids from other lists (the live resend's design, the WS caps, two recipes, the schema guide)
appear in some files as `D1` to `D16`. The ALM index maps them under "Other numberings in the code".

## Entry format

```markdown
# The decision in one line

### D<n>

- Date: the day it was decided
- Status: In force | In force; amended by D<x>, D<y> | Superseded by D<x>
- Other entries: amends D<x>; confirms D<y>; supersedes D<z> (only on an entry that does so)
- Question: what was asked
- Options: the options, where the source records them, or "not recorded"
- Decision: the answer, with the maintainer's words quoted verbatim where the source quotes them
- Reason, as the question or the chosen option gives it: the reason the source gives, or "Reason not recorded"
- Code and tests: paths that carry the decision out
- Source: the pull request, or the plan and section it came from
```

- **Status.** `In force` is a decision no later decision changes. `amended by` names later
  entries that change, narrow, extend or retire a part of it, or that order such a change (the
  later entry says which); the rest stands. `Superseded by` names the decision that replaced it
  whole. `confirmed by` names a later ruling that states the decision stands, as built or as
  amended: a decision taken on the maintainer's behalf that the maintainer then confirmed, or a
  ruling of the maintainer's own that a later question put again. An id that was never given a
  decision keeps a heading whose status says so, and an entry that records a stated consequence
  rather than a ruling says so in its status.
- **Other entries.** The same relations seen from the later entry: which earlier entries it
  amends, confirms or supersedes. An entry that lists more than twelve names them in its text
  instead.
- **Decision.** Only the text in quotation marks is the maintainer's own words, unless the entry
  names another speaker for it (for example "#777 lists it as:"). The rest of the line says what
  the answer means, from the source.
- **Reason.** The label says whose reason it is. Most rulings were put as a question with options
  written by the session that asked, so the reason is the one the question or the chosen option
  gives ("Reason, as the question or the chosen option gives it"); a reason the plan states in its
  own text is labelled "Reason, as the plan states it". Write "Reason not recorded" when the source
  states none. Do not infer one.
- **Code and tests.** Paths, not prose. The list can be incomplete; `grep -rnw` for the id finds
  the rest.
- **Record.** An entry may end with "Record, verbatim from the source:" and a quote of the source
  lines, links rewritten to resolve from the entry's folder; `[…]` joins two passages cut from one
  source. A ruling asked in a session and not written down in the repository quotes its question
  and every option instead, word for word as they were put.

## The rule

- A new area takes a folder of its own, a row in the table above and an id prefix that no other area
  uses, so a citation in code names one decision.
- An id is never renumbered, reused or deleted.
- A new decision takes the next id in its area and a file of its own, `<area>/<id>.md` with the id in
  lower case. No file that others edit too gains a line for it, so two pull requests that each record a
  decision do not conflict, and two that take the same id add the same file, which Git reports (TOOL6).
  The next id is the one after the highest on any branch, open pull requests included:

  ```sh
  git fetch origin '+refs/heads/*:refs/remotes/origin/*'
  git for-each-ref --format='%(refname)' refs/remotes/origin |
    xargs -I{} git grep -hoE '^### D[0-9]+$' {} -- docs/decisions/ | sort -Vu | tail -1
  ```

  If a check or a conflict shows that an id is taken, the later pull request takes a new one: rename the
  file, change its `###` heading, and change the citations of it in that pull request.
- A decision that changes an earlier one is a new entry; the earlier entry keeps its text, and its
  status line names the new id. Only that line changes, not the closed index.
- `npm run check:decision-records` holds this, as a phase of the Governance Gate: a new entry outside
  its own file, without a title or with more than its id in the heading, an added or changed index line, an entry that is gone or has lost its text, and an id with two
  entries in the branch or in the tree that merging it into `origin/main` gives, all fail. It reads commits, not uncommitted
  edits. With `-- --move` it moves the branch's new entries into their own files, titles and links included, and undoes its
  edits of the index. Where that could lose text it writes nothing and says what to do by hand. A branch from before this
  rule follows the steps in [TOOL6](tooling/tool6.md#tool6). A new area may start with all its first entries in one file.
- Carry decisions only: architecture, contracts and design. One-off process rulings (merge
  approvals, budget raises, scheduling, rounds that ask a question again) stay in their pull
  requests.
- No work status. A new entry states what was decided, never what is open, planned or in flight.
  Entries moved unchanged from an older ledger (ALM's D1 to D794) keep the notes their rows carry,
  such as "as applied" notes and gate counts; read those as the row's history, not as current work.
- An AppInbox ruling, a question that approves or declines a database write outside AppInbox,
  keeps its question, options and answer word for word in
  [the AppInbox direct-write registry](../app-inbox-direct-write-registry.md). Its entry here links
  the registry entry instead of copying them. A ruling on a write the registry has no such place for,
  a surface of its class `downstream-work` for one, keeps them in its entry here (D1267).

## How the ALM record was made

- **D1 to D794** are the rows of the decision ledger in
  [`playground/alm/alm-improvement-plan.md`](../../playground/alm/alm-improvement-plan.md) as of
  `2bce325bb6`, moved by script with their ids and text unchanged: the table padding is stripped,
  the table escape `\|` undone, relative links rewritten and the text wrapped. The ledger has no row
  for D436, D437, D737 to D739, D745 to D749 and D764 to D769; those headings say so. The date is the
  ledger header's for D1 to D16 and otherwise the day the row first reached `main`. The status
  comes from the rows' own words (amends, narrows, replaces, overturns, supersedes, amended by,
  superseded by, and words such as "widened by", "extended", "corrects" and "as D527 did", read by
  hand) and from the later rulings below. The code and tests are the files under `packages/`,
  `apps/`, `tests/` and `scripts/` that cite the id, and the paths the row names. A row states its
  question, options and reason within its decision text where it states them at all, so these
  entries carry one line for the three.
- **D795 to D1016** are the rulings of 2026-11-27 to 2026-12-09 that were recorded only in the
  active ALM plans under `plans/active/` (the 1.0 readiness plan, the fallback-continuity,
  per-recipient fallback and adaptiveness plans, and the AppInbox direct-writes review), numbered
  in date order.
- **D1017 to D1067** were added after those ids were published, numbered in date order among
  themselves: rulings of the same period that the first pass missed, and the eight item 35 rulings
  of 2026-12-09 (D1060 to D1067). Those eight were asked in a session and not written down in the
  repository, so each quotes its question and every option word for word, and its source is the
  maintainer's answer in that session. D1066 and D1067 also list, by name, the rows of Slices 3 and
  4 (PL and S4ii-R) that the maintainer confirmed or retired and that have no id of their own, each
  with the entry that carries it and its text as its pull request lists it.
- **D1068 to D1095** were added after those, numbered in date order among themselves: the rulings
  of the same period on the conformance lane, the publication workload family and the caps' tests.
- **D1096 onwards** are added one at a time, each by the pull request that records it.
- From D795 on, each quoted answer was checked, by script, to occur word for word in the source
  lines the entry cites, or for D1060 to D1067 to equal the answer the maintainer gave.

[table]: rallar-table.md
