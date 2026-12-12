# Mixed-provider WebRTC testing for Rallar

## Product plan

An operator should be able to dispatch one test and answer three separate questions. Which browsers joined? Did each intended recipient observe the other browser's message? Which ICE path carried traffic, and how long did round trips take?

The [manual pilot](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49015371432) paired one GitHub Chromium with one Cloudflare browser under an external Rallar controller. Both positive controls arrived. A selected relay and a 171 ms ICE RTT were observed on that run. This is a feasibility result only. GitHub job success alone cannot establish receipt, and a TURN configuration cannot establish route selection.

| Phase | Operator outcome | Exit evidence |
| --- | --- | --- |
| 1. Reproducible pilot inputs and evidence | Prepare a 1+1 test offline and independently replay its artifacts | Isolated manifest, separate provider allocations, two correlated receipts, explicit gaps in route evidence |
| 2. One dispatch | Run the pair with the existing Rallar TURN configuration from GitHub Actions | Both agents reach the same barrier, both directions pass, selected pair and ICE RTT recorded, cleanup verified after success, timeout, cancellation and provider refusal |
| 3. Mixed fleets | Select GitHub and Browser Run counts independently | Qualify 5+5, 15+15 and finally 50+50 after smaller runs pass capacity and spend checks. Report planned, ready, sent, received, missing and duplicate counts per provider pair |
| 4. TURN comparison | Compare the existing provider with Cloudflare TURN | Matched builds, location observations, payload sizes and repeated runs in alternating order. Separate natural selection from forced relay trials. Show sample counts, median and p95 ICE and application RTT, loss and relay usage |
| 5. Geographic coverage | See where agents actually ran | Report observed region with source and unknowns. Use regional runners where placement must be guaranteed. Count distinct networks separately from browser count |
| 6. Sustained operation | Opt into a weekly ten-minute run | Versioned, sanitized history, regression thresholds by comparable cohort, spending limits, retention and a disable switch. Demonstrate cancellation and an actionable failed-run report |
| 7. Resilience | Exercise realistic room traffic and recovery | Compare pair, fan-out and bounded mesh workloads. Track ordering, duplicates, reconnect time and missing messages during controlled churn and network changes |

Scale and provider comparison both depend on the unattended pair. Scheduling waits for repeatable costs and cleanup. A hundred participants do not imply a hundred distinct locations or a requirement for a full mesh.

### Operating constraints

- Keep the existing GitHub-only recipe and hosted controller usable. Separate GitHub matrix size from total expected participants. Resolve the exact planned roster before starting. Abort on substitutions, partial startup or expired readiness.
- Use fresh disposable identities and an isolated group. Only a short-lived agent ticket may enter the Cloudflare browser URL fragment. Keep operator, control and provider credentials in their owning environment. Fail closed if registration needs additional credentials. Exclude raw URLs, tokens, addresses and browser state from reports.
- Bound provisioning, retries and runtime. Respect provider throttling and fail visibly when capacity is exhausted. Close only sessions owned by this run and verify expiry after an interrupted cleanup. Track leftover test identities and rooms under the hosted retention policy.
- Estimate browser minutes including setup, GitHub job minutes, daily peak concurrency impact and relay traffic before dispatch. Use current account allowances and reject requests beyond configured budgets. Default to the pair. Larger runs and recurring spend require explicit opt-in.
- Keep delivery, diagnostics and infrastructure outcomes separate. Classify each selected pair with a relay endpoint as TURN, two known non-relay endpoints as direct, and incomplete evidence as unknown. Preserve route changes. Measure application RTT using correlated echoes on one monotonic clock.

## Implementation plan for unattended dispatch

The [offline commands](../../scripts/hosted-rallar/mixed-rtc/README.md) prepare the isolated room and verify recorded results. The next two slices use those same boundaries. The scope is one pair with the deployed TURN policy.

### 3. Own two browser lifetimes

1. Launch one Chromium locally on the GitHub runner and acquire one ephemeral Cloudflare browser via authenticated Playwright CDP. Use fixed service origins. Avoid passing the runner environment to Chromium.
2. Register separate disposable Rallar identities. Request one ticket per identity, bound to its planned agent. Navigate to the hosted root with session storage and the ticket in the fragment. Never forward provider or control credentials to either page.
3. Observe the active transport's selected candidate pair while the recipe runs. Retain candidate types and ICE RTT only. Preserve changes and unknowns. Keep sampling bounded by the run deadline.
4. Close both sessions after success, partial startup, provider refusal, timeout or cancellation. Surface cleanup failure separately. Test the lifecycle using controlled browser ports and exercise the browser instrumentation.

### 4. Dispatch one mixed recipe

1. Extend the existing GitHub dispatch selector with an isolated mixed mode. Use its production environment and concurrency group. Ignore fleet, rollout and URL overrides in this mode. Derive unique run and room IDs from the workflow run and attempt.
2. Prepare the pair, poll the control snapshot for exactly the two connected agent IDs, then run the existing controller recipe over pinned SSH with the isolated manifest. Refuse missing or substituted participants. Keep controller administration on the controller.
3. Read the recorded results, run the shared verifier and retain only a sanitized report. Separate provisioning, readiness, controller, delivery, selected route and teardown outcomes. Require both directions and usable ICE evidence for a green hosted pilot.
4. Cover failures and success in focused tests, type-check the runner and shared analysis, and dispatch the feature branch. Inspect the resulting report and release checks. If production permission or capacity refuses launch, keep the failure visible and identify the precise prerequisite.

Rollback by removing the new execution mode and hosted runner. The original GitHub, local and offline paths stay independently usable. No scheduled runs, fleet expansion, production rollout or TURN setting changes.
