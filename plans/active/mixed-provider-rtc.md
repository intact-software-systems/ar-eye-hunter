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

## Implementation plan for local mixed RTC acceptance

The earlier local runtime replays simulated the HTTP and RTC operations. The existing live matrix exercises other recipes. The historical 15+15 outcome alone cannot establish what failed, and the deployed site may differ from the checkout. Run the mixed recipe against this branch on loopback and inspect actual controller evidence before extending hosted trials.

## Global Constraints

Use the existing local in-memory full stack, distributed control helpers, real Chromium WebRTC and canonical mixed RTC preparation and analysis. Provider names are fixture labels only. No paid sessions, remote service access or deployment. Never log credentials, URLs, raw payloads, identities or addresses. Keep raw run files private and temporary. Preserve deadlines and failure checks. Reproduce bugs in failing tests before fixes. Do not edit platform behavior without runtime evidence. Remove superseded logic and avoid duplicate checks.

### Task 17. Exercise the pair through real local browsers

Add an opt-in Playwright full-stack test using the existing Rallar black-box full-stack configuration, fresh run scope and isolated authenticated browser contexts. Run the same prepared 1+1 manifest and roster as the hosted pilot through the distributed controller. Collect the actual results and selected candidate observations with existing helpers and verify both receipt directions and successful recipes using the shared pair verifier. Require a selected known route with a measured ICE RTT. Report only a safe aggregate. Guard loopback operation and release all owned resources on failure or success. No test-only shortcuts to delivery. Document an exact repeatable command and explain what it proves. First check the existing full-stack and mixed fixtures. Run the new test and affected type checks. Keep the shared setup reusable by the next test.

### Task 18. Verify a three-browser fleet and replay a missing result

Extend the same local acceptance path to the prepared 2+1 fleet. Run real agents and verify connected reciprocal delivery through the canonical fleet analyzer and streamed controller events. Require real observed formation and check declared versus observed ready targets without treating asynchronous observations as authority. Capture a safe aggregate of receipts and readiness. In memory only, remove exactly one known final start row while preserving actual events. Prove qualification fails, receipt credit remains separate, and commandOnly identifies that agent with its actual runtime recipe completion and step evidence. Never fabricate events. Include cleanup and opt-in documentation, run the pair and fleet together and repeat to check isolation. Resolve any proven analyzer or harness errors at their owner with regression tests. If an assumption is disproved, document the evidence and adapt without weakening delivery requirements.

## Validation and rollback

Run focused analyzer and hosted tests, local Playwright acceptance and maintained type checks. Review combined changes and release gate. Revert the local acceptance additions to remove the new checks. Local Chromium does not establish production rollout, TURN usage outside the sampled run, Cloudflare capacity or geographic distribution.
