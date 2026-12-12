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

## Implementation plan for 15+15

The [pilot scripts](../../scripts/hosted-rallar/mixed-rtc/README.md) verified the [pair](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49027228357) and [5+5](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49034201469). The ten browsers exchanged 18 directed neighbor messages without loss or duplicates. The operator approved one larger CLI trial conditional on capacity. Unattended mode still requires separate credentials.

### 7. Bound the larger dispatch

- Preserve pair defaults and independent counts through five. Add exactly one larger cohort, 15 GitHub browsers and 15 Browser Run sessions, behind an explicit workstation flag. Do not expand unattended acquisition. Validate the workflow allocation independently.
- Print the time and concurrency envelope, including provider minutes and maximum directed payload count. Require an empty active session list before dispatch and again before acquisition, and fail closed on unknown capacity. The prior five-session run establishes paid access. Check the published paid limits and allow no automatic provisioning retries.
- Test invalid and uneven larger allocations, mode restrictions, malformed capacity evidence, scoped preparation and deterministic participant IDs. Review workflow routing and credential isolation.

### 8. Qualify thirty browsers

- Keep the single hosted controller and existing TURN configuration. Bound Cloudflare startup, preserve every acquired handle for teardown, wait for the full roster and leave time for the actual recipe. Keep local and remote cleanup visible.
- Verify a thirty-participant graph offline including missing and duplicate evidence. Report route sample counts and median and p95 ICE RTT separately from delivery. Preserve unknown routes and missing RTT values. No inference of individual message routes or geographic spread.
- Attempt one signed-in 15+15 run after checks pass. Inspect the sanitized matrix, selected routes, and teardown even on failure. Record actual evidence, including any gaps, in the PR. Run focused tests, type and style checks and follow the branch release gate.

Rollback by removing the qualification option and restoring the smaller limits. No schedule, TURN replacement, second large attempt or 50+50 run is authorized here.
