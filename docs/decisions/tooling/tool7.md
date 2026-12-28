# The documentation tests have a lane of their own, and an earlier green run still counts after a merge of `main` that needed only documents resolved

### TOOL7

- Date: 2026-12-27
- Status: In force; amended by TOOL9
- Question: "Shall I start a session that builds both?" It was put with a proposal of two parts, and this entry carries the
  second: "Your docs lane: the documentation tests get their own short lane. If the only conflicts with main are in documents,
  the PR's earlier green build still counts; only the docs lane, the governance check and a quick type check run. The second
  part changes which tests a merge requires. It's no riskier than today, though: a PR without conflicts can already be merged
  without a new build, even if main has moved on." The first part is TOOL6.
- Options: "Build both" and "Only the docs lane".
- Decision: "Build both".
- The lane: the Vitest project `docs` (`DOCUMENTATION_TESTS` in `vitest.config.ts`, `npm run test:unit:docs`) holds the tests
  of what the documents say, and the ALM carrier matrix test, which compares its matrix with the text of the documents. It is the lane `docs` of `release-gate.yml`, and no other project runs its files.
- When an earlier green run counts: the build-affecting files of the candidate are, byte for byte, those that Git's own merge
  of the green head and the newest `main` commit in the candidate gives (`git merge-tree`). So a person resolved nothing but
  documents, and changed no code beside it. The run must still be a successful run of the same pull request, at most seven
  days old, with its own evidence; a run that reused another one leaves no evidence, so reuse does not chain. Its evidence must name every
  lane the candidate selects (TOOL9). Then the
  Governance Gate, the lane `docs` and `npm run typecheck` run on the candidate, and `Branch Release Gate result` needs all three.
- When the broad gate runs: a candidate that undoes what `main` changed, and so changes more on `main` than the green run
  covered; a code line changed by hand in the merge commit or after it; a conflict in a build-affecting file,
  a build-affecting document included; a merged commit that is not on `main`; a `main` that changed a lockfile or `.nvmrc`; an
  expired, failed or missing earlier run; and whenever the merge cannot be computed.
- What this gate no longer proves: that `main`'s new code and the pull request's code pass the broad suites together. Each has
  passed them on its own branch, and only the types are checked together. The same holds today for a pull request that is merged while
  behind `main`, which `AGENTS.md` allows. The first broad run of the joined code is then the one of the deployment on `main`.
- A merge of `main` without any conflict counts too, not only one that needed documents resolved. A pull request with a green run
  of at most seven days therefore gets no second broad run when it takes `main` in, as long as the rules above hold.
- What a session does: merge `main` and resolve the documents, and change nothing else in that merge. After a rebase, a squash
  or an amend the green head is no longer in the candidate, and the broad gate runs.
- Green runs from before TOOL9 do not count: their evidence names no lanes. An open pull request needs one new broad run after
  it takes TOOL9 in. The comparison is computed from the green head itself, so an older list of build-affecting files behind
  the digest in an artifact does not matter.
- A workflow that `main` changed does not call for the broad gate. The earlier run then used the older workflow, so a
  check that `main` added to a lane has not seen this pull request until the run on `main`. A new lane that the candidate
  selects does call for it, because the earlier evidence does not name that lane. This includes the version of Bun, which the
  workflows name. 27 of the 207 commits on `main` since 20 December change a workflow, so a fallback for them would undo the
  rule on most days; one changed `package-lock.json`, and that does fall back, because every suite then runs on other packages.
- What counts as build-affecting: every file except Markdown and `performance-observations/`, so 3D assets, configuration and
  any new kind of file count without being named. A document stays on the list in `build-affecting-tree.mjs` when a build, a checker or a test
  outside the lane reads it, or when it binds agents (`AGENTS.md`, `CLAUDE.md`). What only the lane reads is off the list,
  because the lane runs either way. `build-affecting-markdown-coverage.test.ts` holds this for documents that a test names.
- A gap this closes: a pull request that changed only documents after a green run already reused it, and then no test of
  `docs/**` ran at all. The lane now runs there too.
- Measured on `main` at 52c04e6ce: of 34 open pull requests, 9 conflict with it, and in 8 of these a green run of the present
  head would count after the conflict is resolved; #1186 conflicts in code. The last 40 successful gate runs took 13 to 80
  minutes, half of them 39 or more. The lane has 19 test files and takes about 9 seconds without the setup.
- Reason, as the question or the chosen option gives it: "when a doc conflict is resolved, we don't need a complete build."
- Code and tests: `scripts/validation-evidence/joined-main-tree.ts`, `scripts/validation-evidence/validation-evidence-selection.mjs`,
  `scripts/validation-evidence/branch-release-result.mjs`, `.github/workflows/branch-release-gate.yml`,
  `packages/tests/repo/validation-evidence/joined-tree-reuse.test.ts`, `packages/tests/repo/release-gate-lanes.test.ts`
- Source: the maintainer's answer of 2026-12-27, relayed by the coordinating session.
