# Mixed-provider WebRTC testing for Rallar

## Product plan

An operator should be able to dispatch one test and answer three separate questions. Which browsers joined? Did each intended recipient observe the other browser's message? Which ICE path carried traffic, and how long did round trips take?

The [manual pilot](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49015371432) paired one GitHub Chromium with one Cloudflare browser under an external Rallar controller. Both positive controls arrived. A selected relay and a 171 ms ICE RTT were observed on that run. This is a feasibility result only. GitHub job success alone cannot establish receipt, and a TURN configuration cannot establish route selection.

| Phase                                     | Operator outcome                                                             | Exit evidence                                                                                                                                                                                                                      |
| ----------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Reproducible pilot inputs and evidence | Prepare a 1+1 test offline and independently replay its artifacts            | Isolated manifest, separate provider allocations, two correlated receipts, explicit gaps in route evidence                                                                                                                         |
| 2. One dispatch                           | Run the pair with the existing Rallar TURN configuration from GitHub Actions | Both agents reach the same barrier, both directions pass, selected pair and ICE RTT recorded, cleanup verified after success, timeout, cancellation and provider refusal                                                           |
| 3. Mixed fleets                           | Select GitHub and Browser Run counts independently                           | Qualify 5+5, 15+15 and finally 50+50 after smaller runs pass capacity and spend checks. Report planned, ready, sent, received, missing and duplicate counts per provider pair                                                      |
| 4. TURN comparison                        | Compare the existing provider with Cloudflare TURN                           | Matched builds, location observations, payload sizes and repeated runs in alternating order. Separate natural selection from forced relay trials. Show sample counts, median and p95 ICE and application RTT, loss and relay usage |
| 5. Geographic coverage                    | See where agents actually ran                                                | Report observed region with source and unknowns. Use regional runners where placement must be guaranteed. Count distinct networks separately from browser count                                                                    |
| 6. Sustained operation                    | Opt into a weekly ten-minute run                                             | Versioned, sanitized history, regression thresholds by comparable cohort, spending limits, retention and a disable switch. Demonstrate cancellation and an actionable failed-run report                                            |
| 7. Resilience                             | Exercise realistic room traffic and recovery                                 | Compare pair, fan-out and bounded mesh workloads. Track ordering, duplicates, reconnect time and missing messages during controlled churn and network changes                                                                      |

Scale and provider comparison both depend on the unattended pair. Scheduling waits for repeatable costs and cleanup. A hundred participants do not imply a hundred distinct locations or a requirement for a full mesh.

### Operating constraints

- Keep the existing GitHub-only recipe and hosted controller usable. Separate GitHub matrix size from total expected participants. Resolve the exact planned roster before starting. Abort on substitutions, partial startup or expired readiness.
- Use fresh disposable identities and an isolated group. Only a short-lived agent ticket may enter the Cloudflare browser URL fragment. Keep operator, control and provider credentials in their owning environment. Fail closed if registration needs additional credentials. Exclude raw URLs, tokens, addresses and browser state from reports.
- Bound provisioning, retries and runtime. Respect provider throttling and fail visibly when capacity is exhausted. Close only sessions owned by this run and verify expiry after an interrupted cleanup. Track leftover test identities and rooms under the hosted retention policy.
- Estimate browser minutes including setup, GitHub job minutes, daily peak concurrency impact and relay traffic before dispatch. Use current account allowances and reject requests beyond configured budgets. Default to the pair. Larger runs and recurring spend require explicit opt-in.
- Keep delivery, diagnostics and infrastructure outcomes separate. Classify each selected pair with a relay endpoint as TURN, two known non-relay endpoints as direct, and incomplete evidence as unknown. Preserve route changes. Measure application RTT using correlated echoes on one monotonic clock.

## Implementation plan for send-time evidence

The [large trial](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49150293343) reported 134 declared targets and 113 sends with receipts. All 21 missing outcomes across 16 agents were outside the last observed desired sets. Those observations were 1,434 to 8,637 ms old. The retained summary has no selection snapshot. A historical correlation must remain separate from evidence collected by new browsers.

## Global Constraints

Use TypeScript and the existing black-box runtime, shared-test artifact analysis and mixed CLI. Prove observations before editing, run failing behavior tests before fixes or feature code. No Rallar product, transport, routing, deployment, qualification policy or spend changes. Do not expose raw peer IDs, identities, addresses, payloads or credentials in reports. No provider calls by implementers. Keep declared targets, returned outcomes, receipts and asynchronous formation distinct.

### Task 23. Capture peer selection in the browser test adapter

Capture a scoped selection snapshot in the black-box realtime send diagnostics at send_started and in the final command value. Record selection source (explicit, room-ready, global-ready), effective lane, room identity already on the command, and the room's desired and ready peer IDs from one synchronous roomStatus lookup at selection, with transport state. Preserve explicit targets, unscoped behavior, no-peers and errors. Do not make optional diagnostics a new failure for explicit sends. Snapshot arrays before asynchronous work. Keep existing result rows as the exact evidence of peers selected by a completed sendJson. Prove via real BrowserRealtimeSendRuntime tests that an out-of-room requested peer can disappear before lane open while revocation after selection yields a closed row. Exercise adapter diagnostics through real command tests including changed state. No duplicate room selection rules or extra waits. Report contract to next owner.

### Task 24. Diagnose missing outcomes in fleet replay

Consume Task 23 evidence in computeFleetReceipts and existing hosted and offline reporting. Validate scoped command, lane, actor, source, peer sets and results. Show sanitized per-agent and fleet totals separating missing outcomes inside ready, desired but not ready, outside desired and unknown. Report actual selected result coverage, reported non-sends and sent without receipt separately. Never infer selection from a stale snapshot. Reject malformed or contradictory evidence for attribution without relaxing delivery. Make historical sanitized receipts.json independently diagnosable offline, reporting missing selection evidence, affected agents, formation agreement and age range. Reuse existing decoders and aggregation. Test a representative 134/113/21 case, contradictory and missing evidence, scope, privacy and live local fleet through the existing local Chromium spec. Document operator usage and evidence limits in the mixed RTC README. Parent runs historical artifact and local Chromium verification.

## Validation and rollback

Run focused runtime, fleet, replay and consumer tests, type checks and release validation. Keep the room selection and send semantics unchanged. Revert report consumption before removing capture.
