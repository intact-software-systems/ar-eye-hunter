# A pull request runs only the lanes its changed paths can change

### TOOL9

- Date: 2026-12-27
- Status: In force
- Other entries: amends D794, whose `alm-changes` job this replaces, TOOL7, whose reuse it narrows, and TOOL5, whose separate
  selection it takes over
- Question: "Shall the new session build both of these as well, after the docs lane?" It was put after the maintainer's first
  idea: "Another oportunity for faster build times. If a PR is only changing tests, it should be enough to run those tests?
  Analyse". What they had read about it: "It should be the whole lane those tests belong to, plus the general checks."
- Options: "Build both too" and "Only the test-only rule".
- Decision: "Build both too".
- The second idea is the maintainer's own and came after that answer: "Another oportunity. If changes are isolated to a SPA,
  build only that?". The coordinating session joined it to this work and told the maintainer so, who did not object. No card was
  put about it, so the answer above does not cover it.
- The rule: `scripts/lane-selection/lanes-by-changed-path.ts` says for each path which lanes it can change. The first row that
  matches decides, and the lanes of all changed paths add up. A path without a row runs every lane: a new app, a shared
  package or a loose file in `packages/tests/` does. So a change of tests runs their whole lanes, and a change of one game
  runs that game's lanes and the unit tests, without a mode for either.
- Documents, beyond the maintainer's two ideas and asked as a question of its own on 2026-12-28: "May documents count as
  harmless in the rule for test-only and game-only PRs (#1475)? The governance check, static checks, tooling tests and docs
  tests would still run. Yes: 59 of 228 changes would have needed fewer lanes, about 15 % less machine time. No: 35 of 228,
  about 6 % less, and almost no PR would be done sooner. I recommend yes."
  - Options: "Yes" and "No", as the question states them.
  - Decision: "Approved recommended all", the answer to every question of that message, so yes.
  - The rule: a Markdown file that `isBuildAffectingPath` says no build and no test beside the lane `docs` reads asks for no
    lane beside those that always run. TOOL7 already leaves such a file out of the digest of a green run; this applies the
    same function to a first run.
- What always runs: the static checks, `unit-tooling` and `docs`, beside the Governance Gate. The static checks hold the type
  check of every workspace and of the tests, so a lane left out is still type checked. `unit-tooling` holds the tests that
  list the folder of every app or package.
- The comparison is always with the merge base with `main`, never with the base branch of the pull request. A stacked pull
  request that is retargeted to `main` keeps its tree and reuses its evidence (TOOL7), so that evidence must cover everything
  it changes on `main`. A stacked pull request can therefore run more lanes than before.
- The evidence of a green run names the lanes its selection gave, and is published only when both gates succeeded with them. The
  run counts for a later head only when that list holds every lane the head selects, by the table and the `main` of that moment.
  So a pull request that undoes what `main` changed, or whose lanes a corrected row extends, runs the broad gate. Evidence from
  before this decision names no lanes and does not count.
- When the selection of a broad run fails or is cancelled, no lane runs and `Branch Release Gate result` fails. A lane that was not selected
  is skipped, and that counts as success. A selected lane that is skipped or fails does not.
- Two rare limits, traced and left as they are. A run with the label `skip-changed-gates` skips two steps of the lane `checks`
  and its evidence still names that lane, so taking the label off does not make the two run on the same head. And GitHub runs
  the workflows of the merge with `main` with the table of the pull request's head: when `main` renames a lane or a game room,
  a pull request that has not taken `main` in passes without it. The missing name refuses reuse once it has.
- What it replaces: the step that detected game changes, `scripts/alm-lane-selection` and
  `scripts/fjordfall-lane-selection`. Their answers for product paths stay: a change of the platform alone runs no lane
  of the other games, and what cannot change the ALM lane does not run its full scope.
- Fjordfall keeps the rule of TOOL5, as rows of the one table: its lanes run for a change of API-v1's source, for which every other game
  is left out. On the 14,339 files of that day the table and the separate rule differ for 334. The 299 tests of API-v1 no longer
  run Fjordfall, whose lanes read none of them. 33 files without a narrow row, such as the loose files in `packages/tests/`, do
  run it. The other two were the rule itself.
- A selection that fails no longer runs Fjordfall in place of an answer, as TOOL5 had it: no lane runs and the result fails.
  The coordinating session agreed to this on 2026-12-28; it was not put to the maintainer.
- What the gate no longer checks: for a change of tests or of one game, the lanes that open none of its files. The table is
  held by `packages/tests/repo/lane-selection/lane-reach.test.ts`, which follows every import and every path written as text
  from what each lane starts. It does not follow a path that a program puts together from variables, a file a page fetches by
  a computed address, or the reading of a directory; it only fails when a test lists the folder of all apps or packages.
- A deleted or weakened test stays a matter for the review: the lanes it belonged to run, and pass without it.
- What still finds a mistake in the table: the deployment on `main` runs every platform lane but the ALM full scope, which is
  observed on `main`. No run on `main` holds a game lane, so a game lane that was wrongly left out shows only in the next
  pull request that selects it.
- A deployment never runs the ALM full scope: the lane itself runs on pull requests only (D702, D794, D1236).
- Runner time, on the 228 commits of `main` from 13 December to 52c04e6ce with the job times of one full run: 35 commits would
  run fewer lanes than before, which saves about 5,200 of 83,100 runner minutes (6 %). A run of every lane is about 385 runner
  minutes. The other 193 commits run what they ran before. The figures count one run a commit, where a pull request often has
  several. The time of the lane `docs` is assumed to be 1.2 minutes, and the lane of Rallar Table, which is newer, is not in it.
- With the rule for Markdown, 59 of the 228 commits would run fewer lanes, which saves about 12,800 runner minutes (15 %).
- How much sooner a pull request is done, in expected minutes to the result while runners are free. Each figure is an
  estimate: the slowest selected lane in that pull request's own run, and about 1.3 minutes around it.

  | Changed                                | Every lane | Selected lanes |
  | -------------------------------------- | ---------- | -------------- |
  | unit tests only (#1223)                | 23.4       | 14.2           |
  | browser tests of one game only (#1424) | 20.7       | 20.7           |
  | Grumpy Town (#1397)                    | 21.2       | 20.3           |
  | AR Eye Hunter (#1357)                  | 24.6       | 24.6           |
  | Relic Hunters (#1191)                  | 20.6       | 14.4           |
  | documents only (#1427)                 | 20.5       | 7.6 to 12      |

  AR Eye Hunter finishes no sooner, because its own browser lanes are the slowest of all. Five of these six also change a
  document; without the rule for Markdown none of the six would finish more than half a minute sooner. That runs also wait
  less for a free runner is likely, but it was not measured.
- Reason, as the question or the chosen option gives it: "faster build times".
- Code and tests: `scripts/lane-selection/lanes-by-changed-path.ts`, `scripts/lane-selection/read-lane-selection.ts`,
  `scripts/validation-evidence/validation-evidence-selection.mjs`, `.github/workflows/branch-release-gate.yml`,
  `.github/workflows/release-gate.yml`, `.github/workflows/games-release-gate.yml`,
  `packages/tests/repo/lane-selection/lane-reach.test.ts`,
  `packages/tests/repo/lane-selection/lane-selection-workflow.test.ts`
- Source: the maintainer's answers of 2026-12-27 and 2026-12-28, relayed by the coordinating session.
