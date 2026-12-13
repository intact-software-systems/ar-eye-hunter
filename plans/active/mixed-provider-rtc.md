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

## Implementation plan for room-scoped sends

The retained [15+15 trial](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49037906538) has 19 omitted per-peer outcomes. Comparing send_started and send_completed with the last formation.changed observation before each send matched every omitted peer to a peer outside the observed desired set across 30 browsers. This suggests a scope mismatch. Observations are asynchronous and cannot prove selection-time state. Preserve the [5+5 baseline](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49034201469).

## Global Constraints

Use the existing shared contracts and room APIs. Never change room authority, weaken receipt verification, retry sends, or launch paid browsers. Reproduce a defect with a failing test at its owner before any fix. Remove superseded code. Keep raw identities and credentials out of reports.

### Task 11. Explain declared targets against recorded room formation

In shared-test mixed RTC artifact analysis and the hosted streaming reader, correlate the unique scoped realtime send_started observation with the latest relevant formation.changed snapshot at or before that send, on the same agent's payload clock. For agents with a final result, compare the actual declared peer set and missing per-peer outcomes to the recorded desired peers. Report counts, observation age and exact set agreement in each agent report, or explicit unknown if evidence is missing, inconsistent, ambiguous, foreign or malformed. Reject mismatched target sets, wrong room or scope, later snapshots and ambiguous same-time ties. Keep the matrix and verdict independent. Use shared decoders and avoid retaining unrelated bulk events. Cover these cases with focused behavioral tests, including streaming. Document the fields and their limits. Replay of both retained runs is owned by the parent.

### Task 12. Prove and correct implicit realtime selection at its owner

Trace the black-box rtc.send path to the real room target resolver and its existing coverage. Reproduce a discrepancy between global ready peers and scoped room readiness with a red test exercising the existing black-box runtime. Only after reproduction, use the existing room-scoped RTC readiness API for implicit scoped realtime sends, with the effective room and lane. Preserve explicit peer choices including empty lists, unscoped behavior, and messages.rtc. Ensure the actual request, diagnostics and results agree on intended peers, including a room with no ready neighbors. Never substitute global peers on an empty room result. Leave shared-web authority unchanged. Prove behavior with focused regression tests and explain what would remain unexplained in the hosted trial. If the premise is disproved, stop before edits and report the evidence.

## Validation and rollback

Run the focused suites, type checks, affected app build and release gate. Revert the two isolated changes if required. No new qualification is implied.
