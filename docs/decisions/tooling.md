# Repository tooling decisions

| Id              | Decision                                                                                         | Status   |
| --------------- | ------------------------------------------------------------------------------------------------ | -------- |
| [TOOL1](#tool1) | A Node version below the declared one stops Vitest before any test, by name                      | In force |
| [TOOL3](#tool3) | The Hetzner install script states the declared Node major itself, and a test keeps the two equal | In force |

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
