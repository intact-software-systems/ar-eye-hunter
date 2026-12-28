# A pull request runs only the lanes its changed paths can change

### TOOL9

- Date: 2026-12-27
- Status: In force
- Other entries: amends D794, whose `alm-changes` job this replaces
- Question: "Shall the new session build both of these as well, after the docs lane?" It was put after the maintainer asked
  "Another oportunity for faster build times. If a PR is only changing tests, it should be enough to run those tests?
  Analyse" and "Another oportunity. If changes are isolated to a SPA, build only that?". What they had read about the first:
  "It should be the whole lane those tests belong to, plus the general checks."
- Options: "Build both too" and "Only the test-only rule".
- Decision: "Build both too". The coordinating session joined the two ideas into one table; that is not a separate answer.
- The rule: `scripts/lane-selection/lanes-by-changed-path.ts` says for each path which lanes it can change. The first row that
  matches decides, and the lanes of all changed paths add up. A path without a row runs every lane: a new app, a shared
  package or a loose file in `packages/tests/` does. So a change of tests runs their whole lanes, and a change of one game
  runs that game's lanes and the unit tests, without a mode for either.
- What always runs: the static checks, `unit-tooling` and `docs`, beside the Governance Gate. The static checks hold the type
  check of every workspace and of the tests, so a lane left out is still type checked.
- The comparison is always with the merge base with `main`, never with the base branch of the pull request. A stacked pull
  request that is retargeted to `main` keeps its tree and reuses its evidence (TOOL7), so that evidence must cover everything
  it changes on `main`.
- When the selection fails, is cancelled or writes nothing, every lane runs, and `Branch Release Gate result` fails until the
  selection succeeds. A lane that was not selected is skipped, and that counts as success. A selected lane that is skipped or
  fails does not.
- What it replaces: the step that detected game changes and `scripts/alm-lane-selection`. Their answers for product paths
  stay: a change of the platform alone runs no game lane, and what cannot change the ALM lane does not run its full scope.
- What the gate no longer checks: for a change of tests or of one game, the lanes that open none of its files. The table is
  held by `packages/tests/repo/lane-selection/lane-reach.test.ts`, which follows every import and every path written as text
  from what each lane starts. It does not see a path that a program puts together from variables, or a file a page fetches by
  a computed address.
- What still finds a mistake in the table: the deployment on `main` runs every platform lane but the ALM full scope, which is
  observed on `main`. No run on `main` holds a game lane, so a game lane that was wrongly left out shows only in the next
  pull request that selects it.
- A deployment never runs the ALM full scope: the lane itself runs on pull requests only (D702, D794, D1236).
- Measured on the 228 commits of `main` from 13 December to 52c04e6ce, with the job times of one full run: 35 commits would run
  fewer lanes than before, which saves about 5,200 of 83,100 runner minutes (6 %), 148 a narrowed commit. A run of every lane
  is about 385 runner minutes. The other 193 commits run what they ran before, and none runs more. The figures count one run
  a commit, where a pull request often has several. The saved time is of runners; a run waits as long as its slowest lane.
- Reason, as the question or the chosen option gives it: "faster build times".
- Code and tests: `scripts/lane-selection/lanes-by-changed-path.ts`, `scripts/lane-selection/select-lanes.ts`,
  `.github/workflows/branch-release-gate.yml`, `.github/workflows/release-gate.yml`,
  `.github/workflows/games-release-gate.yml`, `packages/tests/repo/lane-selection/lane-reach.test.ts`,
  `packages/tests/repo/lane-selection/lane-selection-workflow.test.ts`
- Source: the maintainer's answer of 2026-12-27, relayed by the coordinating session.
