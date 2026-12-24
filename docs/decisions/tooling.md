# Repository tooling decisions

| Id              | Decision                                                                                   | Status   |
| --------------- | ------------------------------------------------------------------------------------------ | -------- |
| [TOOL1](#tool1) | A Node version below the declared one stops Vitest before any test, by name                | In force |
| [TOOL2](#tool2) | A session with the maintainer's go-ahead may merge a green, settled pull request to `main` | In force |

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
- Question: none was put for the go-ahead itself; the maintainer said it to one agent session. Asked afterwards, first: "Does
  your go-ahead include merging without an approving review, which uses administrator rights?" `main` requires one
  approving review, and GitHub does not let an author approve their own pull request.
  Second: "Who should hold the go-ahead to merge green, settled pull requests?"
- Options, for the first: "A (recommended): yes. I merge #1339, #1352 and #1353 one at a time,
  rechecking each against the latest `main`, and #1355 once its question is settled." "B: no. You approve or merge each
  one yourself." "C: ask each time." An earlier message gave the costs. A: "Every report says when administrator rights
  were used. The cost is that nobody has to look at a change before it reaches `main`". B: "With one account, you'd have
  to merge each one yourself or have a second account approve it". C: "One request per merge, which is close to today's
  rule". For the second: "A. Only a session you give it to yourself (recommended, as drafted). You'd repeat it for each
  new session that should merge, including a new coordinating session like this one. B. A session you give it to, and any
  session that one passes it on to. Less repeating, but a message between sessions would be enough to merge to `main`,
  and you might not know which sessions can. C. Every agent working in this repo. Nothing to repeat, but any session
  could merge its own work without a review or a request."
- Decision: "Note, when a branch is green and all is settled you can merge it to main". A session to which the
  maintainer has given this go-ahead may merge a pull request into `main` through GitHub without a permission request
  for that merge. To the question on administrator rights: "yes, included, report when administrator rights were used"
  (option A). To the question on who holds the go-ahead: "only sessions I give it to myself" (option A). The statement does not define its terms. `AGENTS.md` does, and its conditions are the wording of the
  sessions that wrote it, not the maintainer's words: what green and settled mean, the pinned
  head, the rest of the report and the pull requests it leaves out. Direct commits, direct
  pushes, force pushes and history rewrites keep their per-operation approval.
- Reason not recorded.
- Code and tests: `AGENTS.md`, `CLAUDE.md`, `.agents/skills/publishing-plan-progress/SKILL.md`,
  `packages/tests/repo/general-agent-guidance/general-agent-guidance-contract.test.ts`
- Source: the maintainer's statement of 2026-12-24, relayed by the coordinating session;
  [PR #1354](https://github.com/intact-software-systems/ar-eye-hunter/pull/1354)
