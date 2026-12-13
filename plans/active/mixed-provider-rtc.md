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

## Implementation plan for fleet ICE coverage and replay

The local pair and fleet proved delivery with real Chromium. The hosted fleet pools routes and can complete with a measurement on one browser. The offline fleet verifier rejected an additional evidence path with exit 2. Expose missing measurements without changing qualification and make the existing sanitized artifact independently useful.

## Global Constraints

Use canonical mixed RTC preparation, room-scoped analysis and shared-test ownership. Keep delivery, controller outcome, ICE and cleanup independent. Never infer remote provider, geography, transport identity, route transitions or application RTT from observer samples. Use fixture provider labels locally. No paid sessions, remote service access or deployment. Never log credentials, URLs, raw payloads, identities or addresses. Keep raw run files private and temporary. Preserve existing deadlines, artifact safety, consumer fields and exit semantics. Prove gaps before implementation and reproduce bugs with failing tests before fixes. No speculative platform changes. Avoid duplicate logic and remove superseded code.

### Task 19. Report fleet ICE coverage by observing browser

Use shared-test to compute one canonical fleet ICE report from selected samples. Keep the existing observations and pooled routes. Include runId and a deterministic coverage entry for every planned agent in roster order with observer provider, route summaries and whether any known route has a measurement. Include counts for planned, sampled and known-route measured agents. Missing agents have empty routes. Preserve zero RTT and distinguish unknown routes from missing measurements. Never include untrusted extra sample fields. Use this report for hosted fleet ice.json before results collection and the fleet receipts, preserving hosted outcome criteria and the existing pair. Test mixed direct, relay, unknown, missing, invalid, foreign and repeated evidence, partial collection failure and successful equivalence. Document interpretation. Run focused tests, type checks and review.

### Task 20. Replay hosted fleet ICE and prove real browser coverage

Accept an optional trailing ice.json after fleet events in verify.ts. Validate the run and exact planned roster against Task 19 context, validate normalized observations and recompute all summaries from them using the shared owner. Never trust or print supplied aggregates or extra fields. Reject malformed or mismatched evidence safely with exit 2. Retain delivery-only invocation, pair grammar and exit 0/1 delivery meaning. Prove with real CLI tests including tampered summaries, mismatches and absent evidence. Extend the opt-in local fleet acceptance to collect actual selected samples alongside events and results, require known measured routes on all three observers, and replay the sanitized artifact through the same offline path with equivalent coverage and receipts. Preserve the missing-row test and cleanup. Document exact commands, repeat both local tests and verify isolation.

## Validation and rollback

Run affected shared-test and hosted suites, maintained type checks and local Chromium acceptance. Review the branch and verify its release gate. Revert replay before the shared reporting change to roll back. No hosted qualification follows from loopback measurements.
