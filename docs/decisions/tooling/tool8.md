# Every lane of a ready pull request starts at once, beside the Governance Gate

### TOOL8

- Date: 2026-12-27
- Status: In force
- Question: "Shall the new session build both of these as well, after the docs lane?" It was put with two proposals, and this
  entry carries the first: "All test lanes currently wait about 4.5 minutes for the governance check. If they start at the
  same time, a build takes about 20 minutes instead of 25. The price: if the governance check fails, some machine time is
  wasted." The other one, a pull request that changes only tests, is a decision of its own.
- Options: "Build both too" and "Only the test-only rule".
- Decision: "Build both too". The selection of the validation and every lane start without the Governance Gate.
  `Branch Release Gate result` still needs its success, and evidence of a green run is published only after it.
- Why no lane is cancelled when the Governance Gate fails, as the working session decided it: of the last 300 runs, 37 were
  ready runs that reached the gate, and it failed in none of them; it failed in 8 draft runs, where no lane runs. A job that
  cancels the run would need write access to Actions for a case that did not occur.
- Measured on 34 of those ready runs, as medians counted from the start of the Governance Gate: it ends after 4.1 minutes, the
  first lane starts after 7.6 minutes, the wait for a runner included, and the last lane ends after 32.4 minutes.
- Reason, as the question or the chosen option gives it: a build takes about five minutes less.
- Code and tests: `.github/workflows/branch-release-gate.yml`,
  `packages/tests/repo/validation-evidence/branch-handoff-workflow.test.ts`
- Source: the maintainer's answer of 2026-12-27, relayed by the coordinating session.
