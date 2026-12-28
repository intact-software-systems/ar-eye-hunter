# Repository tooling decisions

This list is closed. A new decision has a file of its own in `docs/decisions/tooling/`, as [the record's README](README.md#the-rule) says.

| Id              | Decision                                                                                         | Status   |
| --------------- | ------------------------------------------------------------------------------------------------ | -------- |
| [TOOL1](#tool1) | A Node version below the declared one stops Vitest before any test, by name                      | In force |
| [TOOL2](#tool2) | A session with the maintainer's go-ahead may merge a green, settled pull request to `main`       | In force |
| [TOOL3](#tool3) | The Hetzner install script states the declared Node major itself, and a test keeps the two equal | In force |
| [TOOL4](#tool4) | CI fails a pull request on newly unformatted files and lists old ones                            | In force |
| [TOOL5](#tool5) | Pull requests run a Fjordfall smoke set when relevant; the full browser suite runs nightly       | In force |

### TOOL1

- Date: 2026-12-24
- Status: In force
- Question: "How loudly should a wrong Node version fail?" The repository needs Node 26: below it there is no
  native `Temporal`, the test setup installs the polyfill, and every unit test that calls `vi.useFakeTimers()`
  fails with `Cannot redefine property: Now` (4,358 tests of the `unit` project on Node 22.24.0 and on 24.24.0, none on 26.15.1).
  `.nvmrc` and the root `package.json` `engines` field declare the version; on another version npm only warns
  at install.
- Options: "A. Declaration only." Nothing more; #1321 is ready for handoff as it stands. "B. Strict install." Add
  `engine-strict=true`, so `npm ci` and `npm install` stop with an error naming the required version. This breaks
  the Hetzner controller's install, which runs Node 24, unless the same pull request moves it to Node 26, and
  that change cannot be tested from the session. "C. Guard in the test config (recommended)." `vitest.config.ts`
  stops before any test runs with "this repository needs Node >=26, running vX". It fails exactly where the
  unexplained failures appear and leaves installs and the Hetzner hosts alone. The cost is an edit to shared
  test configuration and a second place that reads the version. "D. Both B and C."
- Decision: "guard in the test config" (option C). Each Vitest configuration that loads the test setup reads the major from `.nvmrc` and throws
  `This repository needs Node >=<major> (.nvmrc), running v<version>` when the running Node is older. There is no
  `engine-strict`. Workflow steps that set up Node keep their own `node-version`, because a pull request's gate
  checks out a head commit that may predate `.nvmrc`; a repository test keeps them, `engines` and `.nvmrc` equal.
- Reason, as the question or the chosen option gives it: "It fails exactly where the unexplained failures appear
  and leaves installs and the Hetzner hosts alone."
- Code and tests: `.nvmrc`, `package.json`, `packages/tests/assert-declared-node-version.ts`, `vitest.config.ts`,
  `packages/tests/shared-server/vitest.bun.config.mjs`,
  `packages/tests/repo/node-version-declaration.test.ts`
- Source: the maintainer's answer of 2026-12-24, relayed by the coordinating session;
  [PR #1321](https://github.com/intact-software-systems/ar-eye-hunter/pull/1321)

### TOOL2

- Date: 2026-12-24
- Status: In force
- Question: none was put for the go-ahead itself; the maintainer said it to one agent session. Asked afterwards,
  first: "Does your go-ahead include merging without an approving review, which uses administrator rights?" `main`
  requires one approving review, and GitHub does not let an author approve their own pull request. Second: "Who should
  hold the go-ahead to merge green, settled pull requests?"
- Options, for the first: "A (recommended): yes. I merge #1339, #1352 and #1353 one at a time, rechecking each against
  the latest `main`, and #1355 once its question is settled." "B: no. You approve or merge each one yourself." "C: ask
  each time." An earlier message gave the costs. A: "Every report says when administrator rights were used. The cost
  is that nobody has to look at a change before it reaches `main`". B: "With one account, you'd have to merge each one
  yourself or have a second account approve it". C: "One request per merge, which is close to today's rule". For the
  second: "A. Only a session you give it to yourself (recommended, as drafted). You'd repeat it for each new session
  that should merge, including a new coordinating session like this one. B. A session you give it to, and any session
  that one passes it on to. Less repeating, but a message between sessions would be enough to merge to `main`, and you
  might not know which sessions can. C. Every agent working in this repo. Nothing to repeat, but any session could
  merge its own work without a review or a request."
- Decision: "Note, when a branch is green and all is settled you can merge it to main". A session to which the
  maintainer has given this go-ahead may merge a pull request into `main` through GitHub without a permission request
  for that merge. To the question on administrator rights: "yes, included, report when administrator rights were used"
  (option A). To the question on who holds the go-ahead: "only sessions I give it to myself" (option A). The statement
  does not define its terms. `AGENTS.md` does, and its conditions are the wording of the sessions that wrote it, not
  the maintainer's words: what green and settled mean, the pinned head, the rest of the report and the pull requests
  it leaves out. Direct commits, direct pushes, force pushes and history rewrites keep their per-operation approval.
  The maintainer then approved the text of the rule: "I approve this wording".
- Reason not recorded.
- Code and tests: `AGENTS.md`, `CLAUDE.md`, `.agents/skills/publishing-plan-progress/SKILL.md`,
  `packages/tests/repo/general-agent-guidance/general-agent-guidance-contract.test.ts`
- Source: the maintainer's statement of 2026-12-24, relayed by the coordinating session;
  [PR #1354](https://github.com/intact-software-systems/ar-eye-hunter/pull/1354)

### TOOL3

- Date: 2026-12-24
- Status: In force
- Question: whether to move the Hetzner controller's install script from Node 24 to the Node 26 that TOOL1 declares.
  The question's wording is not recorded. The maintainer accepted the work on this statement: "It would change only
  the repo, not any live machine."
- Options: not recorded
- Decision: `01-install-runtime.sh` installs the major that `.nvmrc` names. The script states the number itself, and a
  test runs the script against stand-in commands and fails when the two differ. Merging changes no server: an operator
  runs the script on each one, and the maintainer decides when. The script fails when apt leaves another major.
- Reason, as the pull request states it: the script reaches a server as a copy of its own folder, on a new server
  before any checkout exists, so it cannot read `.nvmrc`. A checkout already on the server can be at another commit
  than the script.
- Code and tests: `scripts/hosted-rallar/controller/01-install-runtime.sh`,
  `scripts/hosted-rallar/controller/README.md` ("Changing the Node.js Major"),
  `packages/tests/hetzner/controller-runtime-install.test.ts`
- Source: the maintainer's answer of 2026-12-24, relayed by the coordinating session;
  [PR #1355](https://github.com/intact-software-systems/ar-eye-hunter/pull/1355)

### TOOL4

- Date: 2026-12-24
- Status: In force
- Question: "When a pull request changes a file that was already badly formatted before it, should the check fail until
  the whole file is reformatted?" dprint owns all formatting and no workflow ran it; 494 files on `main` at d4c4000 were
  unformatted (dprint 0.64.3, shfmt 3.15.0).
- Options: "A. Every changed file must be clean." "Would fail 7 of the 14 open pull requests: #1351, #1347, #1289,
  #1268, #1238, #1186, #1181." "Would have failed 20 of the last 100 merges to main (22 to 24 December)." "Cost:
  unrelated lines in the diff. #1186 changes one line in register-room-event-routes.ts, and formatting that file gives
  141 diff lines. #1351 and #1289 would both have to reformat api-v1-openapi.yaml, so whichever merges second is likely
  to get a conflict." "Gain: the 494 files shrink as they are touched. It also fits AGENTS.md's rule that a touched file
  is brought up to standard." "B. Ratchet (my recommendation). A file that is new, or was clean at the merge base, must
  be clean. A file that was already unformatted is listed in the output but does not fail." "Would fail 2 of the 14:
  #1238 (games-release-gate.yml and plans/active/rallar-table-advanced-classics.md) and #1181 (108 files, all under its
  own changes). One dprint command fixes each." "Would have failed 3 of the last 100 merges, one file each." "Cost: the
  494 files stay until someone formats them, and an already unformatted file can get worse without failing. It departs
  from the AGENTS.md rule above for formatting only, and the decision record would say so."
- Decision: "B". `npm run check:changed-format` compares the worktree with the merge base of `origin/main` and `HEAD`. A
  file is judged there by the version, the path and the `dprint.json` the merge base has: a renamed file by its old path,
  and a file `dprint.json` excluded there counts as new. `npm run check:changed-format -- --fix` formats exactly the
  failing files. dprint failing to check a file, a missing `shfmt` included, fails the check, and so does a file name
  dprint cannot be given (one with `*`, `?`, a backslash or a line break, or one that is not UTF-8). It is
  a phase of the Governance Gate, so it runs on draft and ready pull requests and not on the main-push deploy. The
  `skip-changed-gates` label does not reach it: a full reformat leaves its files formatted and passes without it.
- Correction: #1181 has 139 failing files, not the 108 the question gave; the measurement had read only part of its
  4,681 changed files. Which pull requests and merges fail is unchanged.
- Accepted costs: the 494 files stay until someone formats them; one of them can get worse without failing; and it
  departs from the touched-file rule of `AGENTS.md`, for formatting only.
- Reason, as the question or the chosen option gives it: "it stops new drift without putting unrelated changes into other
  people's pull requests."
- Code and tests: `scripts/check-changed-format.mjs`, `scripts/changed-format/`, `.github/workflows/governance-gate.yml`,
  `scripts/format-changed.mjs`, `packages/tests/repo/changed-format/`
- Source: the maintainer's answer of 2026-12-24, relayed by the coordinating session, which put the question to them in
  condensed wording; [PR #1353](https://github.com/intact-software-systems/ar-eye-hunter/pull/1353)

### TOOL5

- Date: 2026-12-26
- Status: In force; amended by TOOL9
- Question: "should I limit the Fjordfall browser lanes to relevant changes on this branch, with a 4-shard smoke set on
  PRs and the full suite nightly?" The full solo suite is 3,628 tests on 20 runners and took 344 minutes of test time in
  its last green run (6dcbb2575). It ran on every ready pull request the games gate selects, 99 of the last 100 merges.
- Options: the one proposed, or leaving the full suite on every such pull request.
- Decision: "Yes do that." `scripts/fjordfall-lane-selection.mjs` skips the Fjordfall jobs when every changed path is one
  that cannot affect them; an unknown path or a failed detection runs them. A selected pull request runs
  `apps/fjordfall/smoke.config.ts` on four runners, about 43 minutes of test time, and the multiplayer tests. The full
  solo suite runs nightly on `main` and on dispatch. By the same rule 63 of those 100 merges would have run the smoke set.
- Accepted costs: a regression outside the smoke set, such as a layout fault on one device, shows up the night after it
  merges instead of on its pull request.
- Reason, as the question or the chosen option gives it: the suite's runner time on later pull requests.
- Code and tests: `scripts/fjordfall-lane-selection/`, `apps/fjordfall/smoke.config.ts`,
  `.github/workflows/games-release-gate.yml`, `.github/workflows/fjordfall-browser-observation.yml`,
  `packages/tests/repo/fjordfall-lane-selection/`, `packages/tests/repo/games-release-gate-lanes.test.ts`
- Source: the maintainer's answer of 2026-12-26;
  [PR #1181](https://github.com/intact-software-systems/ar-eye-hunter/pull/1181)
