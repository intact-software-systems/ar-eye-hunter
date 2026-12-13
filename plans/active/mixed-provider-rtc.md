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

## Implementation plan for incomplete fleet runs

The [15+15 trial](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49037906538) lacked one final start result despite two outbound receipts and one inbound for github-11. Three other agents returned no peers. The latest observed formation for those agents had zero ready peers. An asynchronous observation cannot establish the state at selection time. The original run predates room-scoped target selection.

## Global Constraints

Use existing shared-test evidence contracts and decoders. Keep diagnostics separate from delivery, qualification and each other. Never infer root cause from missing observations. Do not change platform behavior, launch browsers or access private telemetry. Preserve privacy by emitting only planned labels, fixed command names, statuses and counts. Reproduce bugs with failing behavioral tests before fixes. Remove superseded logic and keep the streamed reader selective.

### Task 13. Show how far an agent got without a final result

The streaming reader currently keeps only connect and send command results. Inspect the actual recipe and recorded result contract first. For planned agents missing a final start row, report evidence for each recipe step from connect through stats, including positive control and both absence checks. Distinguish observed success, observed failure, missing and ambiguous evidence. Use the existing run-scoped stream and require an unambiguous successful connection to this run before attributing downstream steps. Never count replayed, malformed, mismatched or duplicate records as success. Do not assume order of arrival, expose payloads, or promote command evidence to a final result. Reuse the existing command-only path and one shared definition for selecting command evidence in streaming and analysis. Keep independent receipt evidence even if a later step is ambiguous. Document the report and limitations. Prove missing, failed, complete, ambiguous, foreign, partial and out-of-order observations, streamed selection and verdict isolation with focused tests.

### Task 14. Explain empty and changing room readiness

Extend the existing observed formation comparison with counts of ready peers omitted from declared targets, declared targets not ready in that snapshot, and the desired peers still unready. Distinguish an empty desired set, a nonempty desired set with no ready neighbors, partially ready and fully ready. Use the validated peer sets and existing clock, actor and room checks once. Unknown formation must remain unknown. Do not add another status probe or infer a current room state. Demonstrate a no-peers send with and without desired neighbors, equal-size disjoint sets, partial and full readiness, stale or unusable evidence and independence from delivery. Document how to read these counts with age and the no-peers result.

## Validation and rollback

Exercise shared-test analysis, the hosted reader and offline replay using local fixtures. Run both affected TypeScript checks and maintained test type checks. Review the combined diff before handoff. Revert the diagnostics and reader changes to restore the prior report. No new live qualification.
