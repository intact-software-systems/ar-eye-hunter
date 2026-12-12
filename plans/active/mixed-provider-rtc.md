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

## Implementation plan for the first mixed fleet

The [pilot scripts](../../scripts/hosted-rallar/mixed-rtc/README.md) and the [successful pair](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49027228357) establish the baseline. Both slices keep one isolated room and the deployed TURN policy. The realtime lane sends to ready neighbors. A tree of ten browsers can legitimately have fewer than ninety directed sends.

### 5. Plan and verify a bounded fleet

- Accept separate GitHub and Cloudflare counts from one through five. Preserve the default pair and its existing IDs. Validate before dispatch, produce a deterministic roster and scope the checked-in recipe to the entire cohort. Allow topology convergence before the single send.
- Show the job time limit, browser minutes, possible peak concurrency and maximum directed payload count before launch. Bound cost exposure through explicit fleet selection, one job, five remote sessions and a short deadline. Price and relay byte accounting require separate account and traffic measurements.
- In shared-test, match exact successful starts to unique runtime clients and sessions. Use each send's target sessions as the delivery denominator. Correlate recorded message events to the room, marker, sender and recipient. Count intended, sent, received, missing and duplicate deliveries by provider direction.
- Require one connected graph with reciprocal successful exchanges and both cross-provider directions. Fail on missing or substituted participants, duplicate starts, unexpected deliveries or ambiguous identities. Test uneven counts, boundaries, tree routing, one-way loss, duplicate and foreign evidence, and the original pair.

### 6. Launch the fleet and qualify 5+5

- Add explicit fleet modes to the existing dispatch selector. Use total agents and agents per GitHub job for total and local counts. Keep the original pair modes fixed. Validate both counts before provisioning and give each browser a fresh ticket.
- Extend runner and CLI lifetimes to all acquired sessions. Wait for the complete scoped roster, abort on mismatch and close every owned session after failure or cancellation. Leave deployment credentials, production topology and other fleets untouched.
- Preserve the pair output. For fleets publish only the provider matrix, participation, verification outcome and sanitized selected ICE samples. Report unavailable observations separately from delivery. Test partial acquisition, cleanup failures and routing isolation.
- Run the signed-in CLI for five GitHub and five Cloudflare browsers, inspect actual receipts, routes and cleanup, and verify the release gate. Unattended execution requires the dedicated Browser Run secret. Qualify larger runs only after this cohort succeeds and the next resource budget is set.

Rollback by removing fleet selection and restoring the fixed pair commands. Scheduling and TURN changes remain outside these slices.
