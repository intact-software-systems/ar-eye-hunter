# Black-box testing decisions

This list is closed. A new decision has a file of its own in `docs/decisions/black-box/`, as [the record's README](README.md#the-rule) says.

| Id          | Decision                                               | Status                   |
| ----------- | ------------------------------------------------------ | ------------------------ |
| [BB1](#bb1) | Coordinate mixed RTC sends through the test controller | In force, amended by BB2 |
| [BB2](#bb2) | Separate initial connection from layout convergence    | In force                 |
| [BB3](#bb3) | Require independent trials before scaling the roster | In force |
| [BB4](#bb4) | Probe Chromium before funding the mixed roster | In force |
| [BB5](#bb5) | Separate a failed verdict from outstanding records | In force |
| [BB6](#bb6) | Observe convergence independently of qualification | In force |

### BB1

- Date: 2026-12-14
- Status: In force, amended by BB2
- Question: When may the mixed RTC recipe send?
- Options: A fixed settling delay followed by individual waits, or coordinated readiness.
- Decision: “Agreed. Implement coordinated readiness in the distributed recipe, then run 1+1 → 5+5 → 15+15 capped at $2.50. Follow repo guidelines. Use sub-agents, strict TDD and evidence-first. Prove the bug before changing Rallar. Document in the PR.” Each observation round uses a fresh test barrier for all started agents. Only a common active layout with complete, connected, reciprocal ready sets authorizes a send. Each sender rechecks its own observation. Ordinary barriers retain their existing semantics.
- Reason, as the plan states it: Different send layouts can deliver every attempted message and still omit reverse directions. Preserve round evidence and verify delivery separately.
- Code and tests: `packages/shared-test/rallar-bb-test/barrier/wait-for-layout.ts`, `apps/rallar-black-box-control-server/src/recipe-barrier/compute-control-recipe-barrier.ts`, `tests/playwright/rallar-black-box/full-stack-local-mixed-rtc.spec.ts`
- Source: [PR #1184](https://github.com/intact-software-systems/ar-eye-hunter/pull/1184)

### BB2

- Date: 2026-12-14
- Status: In force
- Other entries: amends BB1
- Question: When does the mixed recipe start measuring layout convergence?
- Options: On each agent's initial connection, or after all started agents reach a separate rendezvous.
- Decision: “Agreed. Implement the two-phase barrier, reproduce the 14s stagger locally, then run 1+1 → 5+5 → 15+15 capped at $2.50. Follow repo guidelines. Use sub-agents, strict TDD and evidence-first. Prove the bug before changing Rallar. Document in the PR.” After the ordinary all-agent barrier releases, each sender starts its 15-second layout wait. All BB1 graph and send checks still apply.
- Reason, as the plan states it: The first agent spent over 14 seconds waiting for the other arrivals, leaving too little time to observe another layout round.
- Code and tests: `scripts/hosted-rallar/mixed-rtc/prepare.ts`, `tests/playwright/rallar-black-box/full-stack-local-mixed-rtc.spec.ts`
- Source: [PR #1184](https://github.com/intact-software-systems/ar-eye-hunter/pull/1184), [hosted timing](https://github.com/intact-software-systems/ar-eye-hunter/issues/1189#issuecomment-7710758062)

### BB3

- Date: 2026-12-14
- Status: In force
- Question: How can the mixed pilot test repeatability and scale to 100 agents?
- Options: Increase one job's browser count, or share the roster across multiple GitHub runners.
- Decision: “Agreed. Plan and implement slices 42 and 43 completely.” After smaller gates, require three independent 15+15 successes before 25+25 and 50+50. Partition GitHub browsers across jobs and keep one room, one controller and the two BB2 phases for the entire cohort. Require all measured observers and verified cleanup. Preserve failed attempts. Record observed egress and edge separately from physical placement.
- Reason: One success does not measure repeatability. Independent jobs must still exercise the same distributed graph.
- Code and tests: `scripts/hosted-rallar/mixed-rtc/dispatch.ts`, `.github/workflows/github-free-distributed-recipe.yml`, `packages/tests/rallar-black-box/mixed-rtc-qualification.test.ts`, `packages/tests/rallar-black-box/mixed-rtc-shards.test.ts`
- Source: [PR #1184](https://github.com/intact-software-systems/ar-eye-hunter/pull/1184)

### BB4

- Date: 2026-12-15
- Status: In force
- Question: How should GitHub runners establish browser readiness within the existing startup deadline?
- Options: Install Linux packages on every runner, extend the deadline, or verify the runner libraries with the locked Chromium build.
- Decision: Use the runner libraries and exercise Chromium launch, local RTC data channel creation and cleanup before the hosted step on every shard. Keep the system package comparison in the isolated rehearsal only.
- Reason: Fetching 36.3 MB of system packages took 265 seconds on a cancelled run. Two independent five-job rehearsals using the runner libraries finished within 59 seconds including queueing. A changed runner image can still break launch. Fail before acquiring paid browsers and repeat the comparison if that happens.
- Code and tests: `.github/workflows/github-free-distributed-recipe.yml`, `scripts/hosted-rallar/mixed-rtc/github-shards/probe-browser.ts`, `packages/tests/rallar-black-box/mixed-rtc-probe.test.ts`
- Source: [setup failure](https://github.com/intact-software-systems/ar-eye-hunter/issues/1189#issuecomment-7716416355), [first rehearsal](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49501900499), [repeat](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49502129939)

### BB5

- Date: 2026-12-15
- Status: In force
- Question: When may a secondary GitHub worker close a browser after a distributed failure?
- Options: Close at the first terminal rollup, poll that rollup again, or wait for assigned result rows within the existing evidence budget.
- Decision: Preserve the terminal verdict. After failure, use the same scoped result reader as the primary, waiting only for the worker's assignments. Cancellation and the evidence deadline still bound the wait. Count recorded failures separately from delivery success. Reject a snapshot that loses a previously recorded assignment.
- Reason: A single failed participant can settle the rollup before other agents report. Seven browser results from two secondary workers were absent in the first 25+25 attempt. Waiting for result rows can improve evidence after that failure. It cannot repair the earlier RTC timeout.
- Code and tests: `scripts/hosted-rallar/mixed-rtc/github-shards/run-github-worker.ts`, `scripts/hosted-rallar/mixed-rtc/read-hosted-evidence.ts`, `packages/tests/rallar-black-box/mixed-rtc-shards.test.ts`, `packages/tests/rallar-black-box/mixed-rtc-collection.test.ts`
- Source: [25+25 investigation](https://github.com/intact-software-systems/ar-eye-hunter/issues/1189#issuecomment-7731051551), [PR #1184](https://github.com/intact-software-systems/ar-eye-hunter/pull/1184)

### BB6

- Date: 2026-12-15
- Status: In force
- Question: Can an operator measure eventual room convergence without changing product timeouts?
- Options: Increase the qualification deadline, repeatedly reconnect peers, or observe the existing room independently of the finite startup commands.
- Decision: Start membership and connection once. In passive mode omit the optional readiness request. The active control retains the same bounded request as qualification. Keep the observation loop alive through incomplete snapshots, individual probe failures and healthy intervals until an operator stop or separate infrastructure limit. Count only correlated receipts on a shared active layout with a connected reciprocal graph. Require fresh successful probes across the stability window. A healthy layout change restarts the window without implying dropped messages.
- Reason: Forty browsers timed out in a hosted 50-browser run. A terminal recipe cannot tell when those browsers would have become ready. Automatic reconnects could conceal a missing recovery. A stopped observer is never a qualification pass.
- Code and tests: `scripts/hosted-rallar/mixed-rtc/endurance/run-endurance.ts`, `packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/endurance/compute-convergence.ts`, `tests/playwright/rallar-black-box/full-stack-local-mixed-rtc-endurance.spec.ts`
- Source: [50-browser evidence](https://github.com/intact-software-systems/ar-eye-hunter/issues/1189#issuecomment-7734651595), [PR #1184](https://github.com/intact-software-systems/ar-eye-hunter/pull/1184)
