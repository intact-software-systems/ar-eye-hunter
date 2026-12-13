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

## Implementation plan for missing results and collection failures

The [15+15 trial](https://github.com/intact-software-systems/ar-eye-hunter/actions/runs/49037906538) left a controller-stage outcome without receipts and lacked one final start row despite observed traffic. A local replay of the prepared fleet recipe produced separate recipe.run summary events for both success and timeout. The existing report drops them. These observations motivate separate runtime and collection diagnostics. They do not establish what happened to the historical run.

## Global Constraints

Use existing shared-test evidence contracts and decoders. Keep diagnostics independent from delivery and qualification. Never infer root cause from missing observations. Do not change platform behavior, launch browsers or access private telemetry. Emit only sanitized fixed labels, statuses and counts. Reproduce bugs with failing behavioral tests before fixes. Remove superseded logic and keep the streamed reader selective.

### Task 15. Report runtime recipe completion without a final controller result

For each commandOnly agent, show the runtime recipe summary independently of the seven child steps. Use the recorded recipe.run result for the exact distributed start command, run and agent, checking runtime provenance and the actual prepared fleet recipe. Distinguish observed success, observed failure, missing and ambiguous. Include only validated child totals, passed and failed counts when observed. Defend against replay, contradictory totals or identities, duplicates, wrong recipe and impossible success. Reuse the command envelope validation and streaming selection. A missing or invalid summary cannot erase child or receipt evidence, grant delivery credit or substitute for the missing final row. Keep unrelated roots and nested payloads out of retained evidence. Prove behavior with focused tests and native offline replay of actual runtime and controller output. Document the limits.

### Task 16. Preserve the collection failure location in the hosted outcome

The old trial retained only a coarse stage. Exercise the current hosted flow with local failures before implementation. Add sanitized detail to the existing outcome for where collection failed, distinguishing ICE persistence, results retrieval and decoding, event retrieval and stream processing, report analysis and receipt persistence. Preserve controller success or failure when known even if evidence collection also fails. Use fixed labels and safe numeric HTTP status when available. Preserve existing stage precedence, deadlines, cancellation, cleanup, pair and fleet paths, streamed event filtering and no-overwrite behavior. Do not expose error text, raw logs, credentials, remote URLs or arbitrary fields. Keep the existing workflow artifact and avoid new endpoints or retries. Cover network and HTTP errors, malformed bodies, interrupted streams, write failures, controller failure with and without receipts, success and privacy through focused behavioral tests. Document operator interpretation.

## Validation and rollback

Run affected shared-test and hosted tests, native replay, both affected TypeScript projects and maintained test checks. Review the combined diff before handoff. Revert the two diagnostics to restore the earlier report. No hosted qualification is implied.
