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

## Implementation plan for failed fleet analysis

The [5+5 pilot](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49034201469) passed. The [15+15 trial](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49037906538) reported missing send outcomes and one missing final result. The controller still recorded individual commands. Diagnose the existing runs before another launch.

### 9. Separate target changes, send outcomes and receipts

- In shared-test, compare connect readiness with declared targets when both are available. Report which planned agents lack a usable result or report no peers. Distinguish absent target results, non-sent results and successful sends without receipts. Keep unresolved sessions out of the provider matrix.
- Preserve the strict connected, reciprocal delivery check, pair output and existing counts. Test changed and unknown readiness, missing send outcomes, actual receipt gaps and redaction. No change to the room authority or transport policy.

### 10. Replay controller evidence for fleets

- Add offline fleet replay to the existing verifier. Use the hosted event reader and shared-test analysis. Require explicit provider counts and a scoped run. Stream the event file and keep only relevant messages and commands.
- When a final result is missing, inspect scoped command evidence separately. Reject ambiguous identities and replayed or conflicting evidence. Never promote command observations to a passing final result. Publish only planned agent labels and safe counts.
- Exercise incomplete, malformed and successful inputs and replay both retained pilots without provisioning browsers. Check the shared-test and runner types, focused tests, repository style, structure and release gate.

The existing pair verifier remains required. Roll back by removing the fleet replay option and diagnostic fields. Scaling and TURN changes remain paused.
