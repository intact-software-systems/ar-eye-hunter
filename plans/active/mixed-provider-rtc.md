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

## Implementation plan for failure diagnosis and progressive qualification

The GitHub artifact for run 49037906538 contains only outcome.json. The seven-file console export retained 30 staged and barrier agents, 29 starts with results, three sends with RALLAR_BB_RTC_NO_PEERS and a dispatched github-11 start without completion. It omits both JSONL streams. The current shared explanation incorrectly reports zero resolved agents for the RTC error. The workstation dispatches one cohort without using the other cohorts as gates.

## Global Constraints

Use TypeScript, canonical shared-test artifact and fleet owners, existing mixed CLI, controller and session lifecycle. TDD for bugs with red evidence first. No speculative Rallar runtime changes. Separate controller, delivery, ICE, cleanup and evidence gaps. Never expose raw artifacts, credentials, identities, addresses, URLs or browser state. No new services, deployments, billing changes or provider calls by implementers. Only the parent can run authorized read-only probes and budgeted hosted cohorts. Do not weaken checks. Keep aggregate reports sanitized and preserve failure evidence.

### Task 21. Separate RTC send failures from distributed targeting

Reproduce the observed misclassification first. Correct the shared distributed analyzer at its owning level so an explicit RALLAR_BB_RTC_NO_PEERS on rtc-absence-send-control is explained as a send with no resolved RTC peers, with actionable scoped evidence guidance. Keep actual distributed targeting and other failures intact. Test through the existing analyzer including the observed message. Provide a repeatable sanitized diagnosis of dispatched versus completed starts, missing results and failed sends from the seven-file Recipe Console export when JSONL is unavailable. Reuse the existing artifact decoder, canonical task identifiers and existing evidence. Distinguish missing readiness and missing events from zero peers and avoid claiming receipt loss or root cause from partial snapshots. Include tests and operator documentation. Parent verifies using the private export and records the incident findings.

### Task 22. Automate progressive hosted qualification

Add a workstation command that reuses mixed dispatch for 1+1 then 5+5 then only separately opted-in 15+15. Default to no spend. Pin the workflow commit, verify expected live API build and SPA asset version before each cohort, require explicit peak capacity and cumulative browser-minute budget, check active sessions before dispatch and acquisition and after cleanup. Reuse computeMixedFleet budgets. Refuse missing or conflicting evidence and stop escalation on any failure. Require successful correlated delivery, measured known-route ICE for every expected observer, matching cohort/run evidence, successful controller, workflow and owned cleanup. Produce a sanitized comparable summary with counts, version, budget and stop reason on failure. Keep pair and smaller manual runs working. Prevent the old standalone 15+15 shortcut bypassing progression. Cover success, partial evidence, capacity, spend, deployment mismatch, cancellation and cleanup with deterministic tests and real CLI simulations. Document invocation and limitations. Parent owns live preflight and any authorized paid trials.

## Validation and rollback

Run focused suites, the independent export diagnosis, offline qualification proof and affected type checks. Verify release gate on reviewed head. Revert the qualification CLI separately from the diagnosis. Never escalate when deployment or cost evidence is missing.
