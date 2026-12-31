# Plans

Finished plans are inert historical reference material. They are not kept in
this directory. Git history is the archive. Documents here do not control
current repository work or pull-request delivery.

Current multi-slice work uses the agent's working plan and the live GitHub
pull request. Ordinary delivery does not update these files or create a
completion record here.

## Written plans

- Decisions a plan settles belong in the decision record, `docs/decisions/`, not only in the plan.
- `plans/backlog.md` names future outcomes in a few lines each. It is not an
  implementation plan and it does not track work that is underway.
- A written multi-slice spec, when one is useful, lives at
  `plans/active/<topic>.md`. The pull request remains the delivery record.
  There is no index of those files.
- The ALM keep-set at `playground/alm/` is six documents: the delivery
  roadmap `alm-improvement-plan.md`, the product contract
  `alm-complete-product-description.md`, the persistence and performance QoS
  plan `alm-qos-product-plan.md`, the publication QoS and pub/sub addendum
  `alm-publication-qos-addendum.md` (the design that continues), the first
  hosted campaign's targets `alm-first-hosted-campaign-targets.md`, and the baseline
  on a bad network `alm-severe-baseline.md` with `alm-severe-baseline-summary.md`, its every figure. Beside them stand the reports of the
  finished trials that the decision record cites: `alm-server-path-hold-comparison.md` with its rules in
  `alm-server-path-hold-rules.md` (D1378), the report of its two later forms
  `alm-server-path-later-forms.md` with its two CSV files (D1448), `alm-shed-trial.md` (D1379), `alm-live-lifetime-trial.md` with its two CSV files (D1383), `alm-live-pace-trial.md` with its rules in
  `alm-live-pace-rules.md` and its runs in a CSV file (D1484), `alm-full-connection-trial.md` with its rules in it and its
  runs in a CSV file (D1483), and `alm-command-kept-trial.md` and `alm-command-kept-second-trial.md`, each with its rules
  (`alm-command-kept-rules.md`, `alm-command-kept-second-rules.md`) and its values in a JSON file (D1446). The snapshot
  readers in `playground/alm/tools/` read a control run snapshot from the hosted
  ALM lane artifact `alm-conformance-lane-<carrier>-<scope>-<sha>`
  (`alm-observation/<carrier>-<scope>-snapshot.json`, such as
  `ws-smoke-snapshot.json`); each takes the snapshot path, as in
  `node playground/alm/tools/lifecycle-trace.mjs <snapshot.json>`. In the
  `full` scope each carrier runs as two jobs split by family, so their
  artifact names end in the family list after the commit,
  `alm-conformance-lane-<carrier>-full-<sha>-<families>`, and each carrier's six
  snapshots are in two artifacts: two-agent in one, addressed, three-agent,
  same-context, same-principal and four-role in the other.

## When a plan is finished

The pull request that finishes a written plan deletes that plan file before merge, and removes the
keep-set line above that names it. Git history is the archive. After the pull request has merged,
that deletion is no longer part of the work.

A later deletion is allowed only when the outcomes are already in the tree or in a merged pull
request, no open pull request still modifies the path, and neither this file nor `docs/README.md`
names the plan as current work. If one of those checks fails, leave the file.

The keep-set is the ALM documents named above. `plans/backlog.md` is not a plan to delete.
