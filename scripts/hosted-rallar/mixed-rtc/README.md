# Mixed RTC pilot

## GitHub-only provisioning rehearsal

Use the same branch and matrix as the proposed hosted qualification. The rehearsal has no production environment, controller connection or Cloudflare sessions. For one, three or five GitHub jobs use total and local counts of 30 and 15, 50 and 25, or 100 and 50. 75 and 50 gives the same five jobs as 100 and 50. The counts select the allocation. Each job launches one browser.

```sh
gh workflow run github-free-distributed-recipe.yml --ref "$(git branch --show-current)" \
  -f execution_mode=mixed-provision -f rollout_control_plane=false \
  -f target_agent_count=100 -f agents_per_job=50 -f install_playwright=false
```

In this mode both settings install the Chromium build selected by the lockfile. Set `install_playwright=true` for a comparison that also installs Linux packages. The [probe](github-shards/probe-browser.ts) uses the [hosted launcher](github-shards/launch-github-browser.ts), creates a local RTC data channel and closes the browser. Its log reports launch, local RTC setup and cleanup in milliseconds. No remote messages are sent.

Inspect `gh run view RUN_ID --json headSha,createdAt,conclusion,jobs`. Require the expected revision, every expected rehearsal job, overlapping job windows and successful probes. Measure from workflow creation through the last probe completion, including queue and planning. Check the system dependency step actually ran or was skipped as intended. Require two independent five-job successes within the 300-second startup budget before funding the ladder. Preserve failures and investigate the slowest step. This rehearsal does not establish fleet delivery or ten-minute stability.

## Observe a room until an operator stops it

Use the [endurance recipe](../../../tests/playwright/rallar-black-box/full-stack-local-mixed-rtc-endurance.spec.ts) with the same Node 26, Bun and Chromium prerequisites as the local fleet. It starts a new private loopback stack. The provider names denote roster partitions on this machine. This command never acquires paid sessions or dispatches GitHub jobs.

```sh
umask 077
work=$(mktemp -d)
echo "To stop, run touch $work/history.jsonl.stop"
RALLAR_BLACK_BOX_FULL_STACK=1 RALLAR_BLACK_BOX_API_MODE=memory RALLAR_ICE_MODE=local \
RALLAR_BLACK_BOX_LOCAL_MIXED_RTC=1 RALLAR_BLACK_BOX_STORAGE_DIR="$work/recorder" \
RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_ENDURANCE=1 RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_ACTIVATION=passive \
RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_GITHUB=15 RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_CLOUDFLARE=15 \
RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_OUTPUT="$work/history.jsonl" \
VITE_RALLAR_API_BASE_URL=http://localhost:18080 VITE_RALLAR_SPA_BASE_URL=http://localhost:5177 \
RALLAR_BLACK_BOX_CONTROL_BASE_URL=http://127.0.0.1:5180 \
node_modules/.bin/playwright test --config apps/rallar-black-box/playwright.full-stack.config.ts \
  full-stack-local-mixed-rtc-endurance.spec.ts --workers=1 --reporter=dot --output="$work/results" 2>"$work/stderr"
```

Watch the printed history path with `tail -f` from a second terminal. Create its sibling stop file to end observation and close contexts. Keep the recorder and stderr private. The append-only history and raw controller events consume disk while the run is open. Choose a fresh directory per trial. To impose a separate operator budget, export `RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_DURATION_MS=120000` before starting. Unset it for manual stop. The budget starts after the controller accepts startup. Browser setup, control requests, individual samples and product operations remain bounded.

- Passive mode joins once without the optional readiness request. `active` keeps qualification's initial 60-second readiness request including its room refresh. In both cases the observer continues independently of that recipe's terminal status. It never orders a reconnect. Compare both modes with the same roster. For balanced controls use 1, 5, 15, 20, 25, 35 or 50 per side. Add `RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_STAGGER=1` to pace the room joins over 24.084 seconds once all are pending. Check the printed release span before interpreting that control. The paid ladder stays unchanged.
- Each sample covers a concurrent sweep of the roster. Times use one monotonic observer clock from startup. Page lifecycle offsets use each document's own clock. A page missing its five-second read window cannot stall the fleet. Membership here means the expected browsers reported connected, distinct sessions in the scoped room. Desired and ready counts are directed. A null neighbour means its session could not be mapped. Cumulative document counters record peer and lane changes, offer, answer and ICE candidate application starts, signaling commits, admissions and consumer returns. Some diagnostic topics carry no room identity. The counts come from a dedicated single-room document and do not prove individual message transit. A recent ICE sample describes one selected path on that page. It cannot classify every message.
- Only an agreed active layout with all required reciprocal links and one connected graph can trigger probes. Each sender verifies its actual room selection. Each receiver checks the exact round and sender sessions after a two-second observation window. Missing evidence, duplicates and failed sends disqualify a round. A later round cannot complete it. A sample without its corresponding probe may indicate interruption.
- Check the timeline for first membership, layout, transport, delivery and 30 seconds of verified stability. Changes of session, links or revision restart the stability window. A readiness or probe interruption counts as a loss of verification until another verified delivery. A clean reconfiguration is counted separately. A `stopped` row records operator or budget termination. A missing terminal row is incomplete evidence. Playwright success only indicates the observation finished cleanly. Use the ordinary qualification command for release decisions.

## Local Chromium pair and fleet

From the repository root with Node 26, Bun, npm dependencies and Playwright Chromium installed, run

```sh
(
  set -eu
  umask 077
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  RALLAR_BLACK_BOX_FULL_STACK=1 RALLAR_BLACK_BOX_API_MODE=memory RALLAR_ICE_MODE=local \
  RALLAR_BLACK_BOX_LOCAL_MIXED_RTC=1 RALLAR_BLACK_BOX_STORAGE_DIR="$work/recorder" \
  VITE_RALLAR_API_BASE_URL=http://localhost:18080 VITE_RALLAR_SPA_BASE_URL=http://localhost:5177 \
  RALLAR_BLACK_BOX_CONTROL_BASE_URL=http://127.0.0.1:5180 \
  node_modules/.bin/playwright test --config apps/rallar-black-box/playwright.full-stack.config.ts \
    full-stack-local-mixed-rtc.spec.ts --workers=1 --repeat-each=2 --reporter=dot --output="$work/results" 2>"$work/stderr"
)
```

The opt-in starts fresh loopback services and runs both tests twice against them. Omit `--repeat-each=2` for a single pass. Each test uses a fresh room, disposable accounts and one isolated Chromium context per agent. The harness closes the contexts on success or failure and deletes the prepared manifests and rosters. The shell removes the private recorder, test output and stderr on exit.

The 1+1 pair requires both successful recipes, both correlated positive controls from the controller results and a measured ICE RTT on a known selected route. The summary pools route samples across the browsers.

To exercise larger fleets, add `RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_SCALE=1` alongside `RALLAR_BLACK_BOX_LOCAL_MIXED_RTC=1` above and omit `--repeat-each=2`. Run the whole file with one worker. Playwright runs 1+1, 2+1, 5+5 and 15+15 in order with retries disabled. A failure skips the remaining cases. Allow for 30 concurrent Chromium contexts on the same machine.

For a controlled 14-second arrival stagger, add `RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_STAGGER=1` and select `--grep "14s stagger"` with one worker. The 2+1 case holds one real control arrival for 14 seconds and delays the first layout verdict by two seconds. RTC traffic and command budgets stay unchanged.

For a controlled membership experiment use the local command above with `RALLAR_BLACK_BOX_LOCAL_MIXED_RTC_NEGOTIATION=1` and one repeat. Use a fresh private directory per case. Omit the cleanup trap while investigating, then remove the private recorder when finished. Select one case with `-g`. Use `negotiation synchronized local mixed RTC fleet 15`, `negotiation synchronized local mixed RTC fleet 25`, `negotiation staggered` or `negotiation two waves`. The stagger spans 24.084 seconds. The second wave waits for the first 25 connected arrivals. Measure actual wait starts separately from the imposed membership releases. All browser contexts share one machine, so clock renewal failures and host contention must be checked before comparing to a hosted run.

Each fleet streams controller events and requires a connected set of reciprocal deliveries, observed formation, usable send-time selection and complete per-target results. The summary shows the delivery matrix, send diagnosis and counts of ready peers and declared targets. The test checks that both sets give the same overlap after accounting for their differences. Asynchronous snapshots can lag the send, so a difference alone cannot disqualify delivery.

Every fleet browser must observe a selected direct or TURN route with a measured ICE RTT. The test serializes the sanitized ICE artifact in memory and runs the verifier's offline analysis on it and the same controller evidence. Coverage, routes and receipts must match.

The test then replays the events with only two final start results retained in memory. At 2+1 it retains both GitHub agents. At 5+5 and 15+15 it retains one agent per provider, leaving 8 and 28 missing results respectively. Qualification must fail. Only traffic between the retained agents can earn delivery credit. For each missing result, the test compares `commandOnly` evidence with the original send and checks receipts against the original neighbors, including those missing their own final results. This simulates incomplete collection after successful delivery. It cannot explain why a hosted controller stopped or a browser found no ready peers.

GitHub and Cloudflare are fixture labels here. This checks local WebRTC delivery on the current checkout. It cannot establish hosted deployment, provider capacity, geographic coverage or TURN behavior on another network.

## Compare the public room APIs

In the local command above, replace `full-stack-local-mixed-rtc.spec.ts` with
`full-stack-room-delivery.spec.ts`. Run it separately with one worker. Three
isolated clients join a fresh room. The last browser holds remote descriptions
until the test releases them. Only the test controls that delay.

| Room          | While the last browser is held                                                                                                           | After release                                                                                                                                                                |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Default       | One ready neighbor receives the default send. A typed notification is admitted while the other lane is unavailable.                      | An explicit room wait observes both peers. A non-waiting send must reach both.                                                                                               |
| Common layout | Hold the last handshake and verify agreement is incomplete.                                                                              | Wait until all three report the same active identity and open, reciprocal, connected neighbor sets. Each sends without automatic waiting. Verify all six directed callbacks. |
| Match         | The elected manager plans and the current manager connects. The initial layout is still pending. A non-waiting room send has no targets. | All clients observe automatic activation. Send immediately without a lane wait, then submit the typed notification.                                                          |

The common-layout experiment checks the identity before each public send and
again on its returned transport status. It runs only in the local comparison.
The default and match cases require an acknowledged notification and one matching callback per
receiver at observation time. Check the reported carrier at each receiver.
The raw lane callbacks independently verify sender, full room and marker.
The summary measures elapsed milliseconds on the test runner through setup,
the initial check, release to readiness or activation, and the final send
through verification. These include automation and polling. Use the fleet
test for ICE RTT and reciprocal route coverage.

## One dispatch from a signed-in workstation

Use Node 26, npm ci, authenticated gh and cf CLIs, set CLOUDFLARE_ACCOUNT_ID for the pilot account and RALLAR_CONTROL_READ_TOKEN to an admin or operator token of the control server, with which the CLI asks for its agents' run tokens. From the repository root run

```sh
node scripts/hosted-rallar/mixed-rtc/dispatch.ts codex/mixed-provider-rtc
```

Use main after merge. This starts the mixed-rtc-cli workflow mode and waits up to five minutes for the runner. Keep the terminal open. The CLI acquires one Browser Run session, joins the workflow room, monitors the result and deletes the owned session. The workflow observes ICE from GitHub and reports runner cleanup. The terminal reports Cloudflare deletion separately. A hard interruption leaves the session subject to its nine-minute inactivity timeout. Start a fresh dispatch for retries. Selecting this mode in the Actions UI alone will leave the runner waiting for its peer.

## Bounded fleet

Append the GitHub count followed by the Cloudflare count, each from 1 through 5. For example, after checking available capacity and cost, run

```sh
node scripts/hosted-rallar/mixed-rtc/dispatch.ts codex/mixed-provider-rtc 5 5
```

The CLI prints the resource limits before dispatch. At 5+5 allow one 15-minute job, five concurrent Browser Run sessions, up to 150 combined browser minutes and at most 90 directed sends. These are planning bounds. Check account usage separately. At this size the GitHub browsers share one runner. Geographic spread is unverified.

The CLI selects mixed-fleet-cli for more than two agents. For unattended fleets select mixed-fleet, set target_agent_count to the sum and agents_per_job to the GitHub count. For up to five agents per provider the runner allows 165 seconds for the exact roster. The CLI releases every acquired session even on partial startup. Check its deletion count separately from the runner outcome.

An agent gets into the room by the join of its `rtc.connect`. Each request of that join that the server answers 503 is asked again with the same request id, 4 times in all at most. The barrier below normally ends before a fourth answer. A page that was hidden or offline during the connect, or loses its connection for good later, comes back by itself as the games do (`rejoin: 'after-suspension'`). `roomEntries` in `receipts.json` and in the CLI's result states how many agents stated a join, the joins, the 503s, how often a request was asked again, the longest join and the returns. Its `noted` names each agent that was answered 503 or came back. The 1+1 pair has another receipt, which states no joins.

All agents connect together: a spread as in the WebSocket runs does not fit into the pilot deadline below. An agent waits up to 60 seconds after its own join for its first ready peer, and up to 90 seconds at the barrier.

All cohorts use two phases after `rtc.connect`. An agent enters `mixed-connected` when its connection has at least one ready peer. The controller waits up to 90 seconds from the first arrival for every started agent. Its release lets each browser start its own layout deadline. A failed rendezvous stops the recipe.

The generated manifest budgets 399 seconds for the pair and 444 seconds for a fleet using the shared distributed recipe calculation. The remote shell has a 460-second limit. Startup, roster checks, execution and collection share the existing 480-second pilot deadline. The full 444 seconds fit only after a startup of under about 36 seconds. A slower one reduces the time left for later stages.

Qualification requires exactly one successful `mixed-connected` result with the complete roster between connection and send in each final recipe. Older recordings without it can still show delivery counts but cannot qualify under this recipe.

Both pair and fleet sends set `send.layoutBarrierId` to `mixed-layout` and use one 15-second readiness deadline inside an 18-second command. Every started agent reports its own session, room layout and desired and ready neighbors. The test controller uses the frozen roster and requires one active layout, distinct sessions, open lanes and a connected reciprocal graph. This allows sparse layouts. The first qualifying graph can have fewer links than a later one.

An incomplete or divergent round triggers fresh observations after 250 ms. The wait subscribes before publishing each single-use arrival. Inspect `rallar.bb.barrier.arrived` and `rallar.bb.barrier.resolved` in the controller event log. A released round only authorizes a send when `layoutStatus` is `ready`. A missing verdict, failure, cancellation or timeout stops the send. The adapter rechecks the released session, identity and neighbor set immediately before sending. A change after release may stop an individual sender. The receipt checks still require actual reciprocal delivery.

The optional `send.waitForReadyPeersMs` accepts an integer from 1 through 15000 in an `rtc.send` envelope with implicit realtime room targets. A timeout or cancellation ends the wait without sending. A late successful wait cannot revive a cancelled command. The `rtc.stream` command rejects this option before scheduling frames. A field with that name inside application data is still ordinary data. Verify the deployed browser adapter supports this option before running a fleet.

The delivery matrix counts targeted sessions, successful sends, unique confirmed receipts, missing receipts and duplicates by provider direction. A connected tree can pass with fewer sends than a mesh. Every link must work both ways, including at least one cross-provider link. A failed recipe, extra start, ambiguous identity or unexpected matching delivery fails verification. ICE observations are samples from browsers, so they do not establish the route for every delivery.

## Progressive hosted qualification

A qualification needs explicit funding and version pins. The manual dispatches above still launch the selected small cohort directly and give no credit toward a qualification. Numeric 15 15 and the standalone `--qualify-15` shortcut are rejected.

Use Node 26, curl and authenticated gh and cf CLIs. Set CLOUDFLARE_ACCOUNT_ID for the intended account and RALLAR_CONTROL_READ_TOKEN as for one dispatch. Check its available [session capacity](https://developers.cloudflare.com/browser-run/limits/) and current [browser hours and daily peak pricing](https://developers.cloudflare.com/browser-run/pricing/). Obtain the approved 40-character lowercase workflow commit, the deployed API's 40-character lowercase build ID from `/api/time` and the deployed SPA's module filename (for example, `index-X_2.js`). Supply those as WORKFLOW_SHA, API_BUILD and SPA_ASSET below. The workflow commit must contain the run-aware artifact writers.

To authorize one pair followed by one 5+5 if the pair passes, run

```sh
node scripts/hosted-rallar/mixed-rtc/dispatch.ts codex/mixed-provider-rtc \
  --qualify 5 --commit "$WORKFLOW_SHA" --api-build "$API_BUILD" --spa-asset "$SPA_ASSET" \
  --peak 5 --cloudflare-minutes 90
```

To keep the workstation's ICE evidence for offline comparison, set `RALLAR_MIXED_RTC_EVIDENCE_DIR` for that qualification invocation to a **new absolute directory** under an existing private parent. The CLI creates it with mode `0700` before dispatch. An invalid or existing destination stops the command before any provider call. Manual pilots do not accept this option.

For each workflow that reaches evidence collection, the CLI writes `mixed-<runId>-1.cloudflare.json` with mode `0600` and refuses to overwrite files. It contains the mixed run ID and sanitized Cloudflare observations. Save the CLI output and matching GitHub artifact separately. Check `cloudflareCollectionComplete` and cleanup in the CLI result even when a file exists. Partial samples help diagnose failure but never authorize another cohort. A write failure stops progression. Without the option, samples remain in memory only.

Choose the whole progression before dispatch. The table lists GitHub browsers per stage. Each stage has an equal number of Cloudflare browsers, except 50+25, which has 25. Each has a new workflow ID and a fresh room. Job limits include the two-minute planning job, 15 minutes per browser job and three minutes for each multi-runner merge.

| Target               | Stages per provider         | Peak | Cloudflare minutes | GitHub job minutes | Maximum directed sends |
| -------------------- | --------------------------- | ---: | -----------------: | -----------------: | ---------------------: |
| 1                    | 1                           |    1 |                 15 |                 17 |                      2 |
| 5                    | 1, 5                        |    5 |                 90 |                 34 |                     92 |
| 15 with `--allow-15` | 1, 5, 15                    |   15 |                315 |                 51 |                    962 |
| 15 with three trials | 1, 5, 15 × 3                |   15 |                765 |                 85 |                  2,702 |
| 25                   | 1, 5, 15 × 3, 25            |   25 |              1,140 |                135 |                  5,152 |
| 50-25                | 1, 5, 15 × 3, 25, 50+25     |   25 |              1,515 |                215 |                 10,702 |
| 50                   | 1, 5, 15 × 3, 25, 50+25, 50 |   50 |              2,265 |                295 |                 20,602 |

### Repeatability and scale

Only run a paid progression after approval for its peak and cumulative spend. For three trials add `--allow-15 --repeat-15 3` and set a fresh evidence directory. For larger fleets include each additional size flag up to the chosen target. The following example includes every stage.

```sh
RALLAR_MIXED_RTC_EVIDENCE_DIR="$(mktemp -d)/campaign" \
node scripts/hosted-rallar/mixed-rtc/dispatch.ts codex/mixed-provider-rtc \
  --qualify 50 --allow-15 --repeat-15 3 --allow-25 --allow-50-25 --allow-50 \
  --commit "$WORKFLOW_SHA" --api-build "$API_BUILD" --spa-asset "$SPA_ASSET" \
  --peak 50 --cloudflare-minutes 2265
```

To end at 75 browsers, use this command:

```sh
RALLAR_MIXED_RTC_EVIDENCE_DIR="$(mktemp -d)/campaign" \
node scripts/hosted-rallar/mixed-rtc/dispatch.ts "$(git branch --show-current)" \
  --qualify 50-25 --allow-15 --repeat-15 3 --allow-25 --allow-50-25 \
  --commit "$WORKFLOW_SHA" --api-build "$API_BUILD" --spa-asset "$SPA_ASSET" \
  --peak 25 --cloudflare-minutes 1515
```

Run the [WebSocket manifests 35 to 37](../../../docs/rallar-hetzner-distributed-recipes.md) with 50, 75 and 100 browsers first, and the mixed stages after them. 50+25 starts only after 25+25 has passed.

#### Pass criteria of 25+25, 50+25 and 50+50

They were written before the runs with the asked-again join. They are the same for the three stages. The CLI's result states them all. 1+1 states no joins.

| What       | Passes                                                                                                                                                                               | Otherwise                                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| Deliveries | `stopReason` is absent: every declared send arrived once, over one agreed layout that connects all browsers, both ways on every link, with measured ICE for each one.                | The command stops and starts no later stage.                                                                   |
| Delays     | All agents ready in one layout round within 15 s, and each control message in within 10 s. The recipe's own limits are the rule. Connection, layout and delivery times are reported. | The run failed. The ladder stops.                                                                              |
| Joins      | Every browser states its join. At most 1 browser in 5 was answered 503, and none more than once.                                                                                     | The command stops with `stopReason: 'joins'` and starts no later stage, though every message may have arrived. |
| Returns    | Each return is stated with its browser. A browser that came back and delivered counts as passed.                                                                                     | A browser that does not come back fails the run.                                                               |

Two requests are asked once, so a 503 to either fails the run with `participant-failed`, and the joins do not count it: the opening of the WebSocket, which is a separate change, and `rtc-absence-ensure-group`, the plain HTTP command that prepares the group. That command has no field to ask again.

One command serves the whole ladder, for 2,265 Cloudflare minutes at most. It stops by itself before the next stage when a stage fails or its joins do not meet the row above, which holds for every fleet.

[dispatch.ts](dispatch.ts) checks the [plan](qualification-plan.ts) before funding a workflow. [HostedTrial](hosted-trial.ts) waits for the matching runner steps, acquires sessions, watches the workflow, collects observations and verifies cleanup. The first failed cohort ends the command. Each finished stage produces a private cumulative checkpoint, `through-N.json`, or a final `comparison.json` on completion or failure. Keep prior campaigns including failures. A new invocation starts from 1+1 with no credit for prior runs.

[Trial comparison](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/qualification/compute-trial-comparison.ts) distinguishes three successful 15+15 trials from completion of the requested ladder. Compare startup and per-run p95 timings across successful repetitions. Each attempt includes total elapsed time. Startup runs from waiting for GitHub after dispatch until Cloudflare launch completes. [Receiver timing](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/timing/compute-fleet-timing.ts) uses each browser's own history. Connection measures arrival to release. Layout measures first layout arrival to the common ready round. Delivery measures time from that local release until the last expected inbound control, zero if all were already present. This is a completion interval, not an application RTT. Repeated campaigns require full timing coverage from 15+15 onward. Pair runs have no event timings.

[Job planning](github-shards/plan-mixed-jobs.ts) keeps one GitHub job through 15+15. At 25+25 it assigns 10, 10 and 5 GitHub browsers. At 50+25 and 50+50 five jobs each run ten. Only the primary starts the global recipe. [Workers](github-shards/run-github-worker.ts) stay connected through the shared terminal state. [Merge](github-shards/merge-github-shards.ts) validates each assignment, ICE coverage and cleanup before publishing combined results. The frozen roster and both barriers cover all browsers.

The placement probe reads Cloudflare's public trace once per GitHub runner and from a separate page per Cloudflare browser. Only the exit country and Cloudflare edge code are retained. Unknown values remain explicit. These observations cannot establish physical browser location, network independence or the remote endpoint of an ICE sample.

These are planning limits including setup. Combined browser minutes are twice the Cloudflare minutes for an even stage and three times for 50+25. Relay bytes, actual charges and billing allowances are unmeasured. Account idleness cannot reserve capacity. A hard interruption or failed deletion can incur additional cost until the nine-minute inactivity expiry. Verify residual sessions and remaining budget before any retry.

Before each dispatch, the CLI checks the branch head, API build, SPA entry asset and idle Browser Run account. The qualification CLI passes the expected SHA in the existing `run_id` workflow input. In mixed CLI modes the production job rejects a mismatched SHA before setup and requires a pin above ten agents. The actual mixed run ID always comes from the GitHub run number and attempt. Manual small runs omit the pin. The workstation checks the first attempt's workflow commit before acquisition and at completion. It requires an empty account again before acquisition and after deleting owned sessions. A version check is a point-in-time observation and cannot prevent a deployment during the run.

Each cohort has a 14-minute workstation deadline, leaving time for bounded cleanup. The runner gets up to five minutes to reach the hosted step. Cloudflare startup is serial through 15+15, with a 150-second deadline below 15+15 and 225 seconds from 15+15 onward. Larger cohorts launch in groups of up to three separated by at least one second and collect observations in groups of five. Cleanup attempts up to five deletions at a time.

The CLI dispatches each workflow once. It makes up to three attempts on transient HTTP errors during GitHub status reads and cancellation. If supervision fails, inspect `workflowFailure.phase` (runner startup or final watch) and `workflowFailure.reason`. A completed run or a detected rerun is left alone. For an unfinished run, `cancelRequested` reports whether GitHub accepted cancellation. Verify the terminal state in Actions before retrying, even when the request succeeded.

The CLI prints a budget and a sanitized result per attempted cohort. Use the numeric GitHub `runId` to find the first-attempt artifact. Qualification checks controller success, correlated delivery, GitHub workflow success, runner cleanup, owned session cleanup and measured direct or TURN ICE for **every** observer. Each owned Cloudflare page installs the sampler before navigation. After the workflow finishes, the CLI reads those same sessions before deletion and combines the observations with GitHub-only samples. The hosted artifact alone cannot reproduce this combined summary. Keep the summary for comparison.

A missing fleet receipt can still leave measured observers in the independent ICE artifact. A failed delivery can still report verified send and receipt counts. Neither diagnostic authorizes progression. The downloaded sanitized artifacts are read privately and removed after analysis. Their cohort, run, roster, delivery counts and fleet ICE summaries must agree. The runner owns correlation against the private controller streams. The CLI cannot replay those streams independently. Unknown routes and samples without RTT never establish measured coverage. Missing evidence, contradictory evidence or a failed check stops all later cohorts. Exit 0 means the requested progression passed, 1 means it stopped (see `stopReason`), and 2 means settings or budget were rejected before dispatch.

When a failed GitHub workflow has analyzable artifacts, `evidenceStopReason` preserves the independent diagnosis alongside `stopReason`. For example, a failed workflow can report `delivery` even when every declared send arrived.

Participant results count usable runtime identities. Invalid participants include failed commands and incomplete target results. Targets without a known recipient session stay outside the matrix and appear as unresolved. A missing receipt can mean that the intended send itself failed.

Inspect `oneWayTargets` in the fleet receipts for sender and receiver labels where the receiver did not target the sender. An unknown reverse declaration cannot establish a one-way link. `reachableAgents` counts known agents reachable by following declared targets from the first usable roster entry, including that entry. Full reachability alone does not establish reciprocity. Earlier reports without both fields can still be replayed, but cannot identify specific one-way links.

Fleet receipts include sample counts, measured RTT counts, median and nearest-rank p95 by route. Missing measurements remain null. Samples are pooled across observed transports, with longer connections contributing more observations. ICE RTT does not measure application round-trip time.

### Interpret layout agreement

For fleets, inspect `diagnosis.sendLayouts` in the receipts and
`delivery.sendLayouts` in the qualification result. Groups count senders
by the full active identity (group revision, presence revision, version
and state). The adapter records it with the selected neighbors in one
room snapshot. `incomplete` means at least one sender lacks a usable active
identity. `skew` means all are present but span multiple layouts. `agreed`
is necessary for qualification, along with implicit room selection, open
lanes and reciprocal delivery. The pair recipe uses its own two controls.

A fleet receipt or offline replay can show successful delivery despite
layout skew. Hosted qualification rechecks send-time agreement after collection.
It cannot make all agents start simultaneously. Inspect a failed run before
retrying, especially when a new layout has the same presence revision.
Deploy both the test controller and SPA before qualifying. Older reports without
identity evidence cannot qualify.

### Diagnose a Cloudflare collection

With the evidence directory enabled, the private file and CLI result include
`cloudflareReads`. The one-based observer number is the position in the
combined roster. Observer 21 is the sixth Cloudflare browser in 15+15.
Use the matching run ID and provider counts to verify a saved file offline.

```sh
node --import tsx scripts/hosted-rallar/mixed-rtc/diagnose.ts \
  --cloudflare mixed-12345-1 15 15 /private/path/mixed-12345-1.cloudflare.json
```

| Status        | Meaning                                                                                |
| ------------- | -------------------------------------------------------------------------------------- |
| `success`     | The read returned valid samples. Measurement still requires a known route and RTT.     |
| `empty`       | The read succeeded with zero samples. Collection can be complete while coverage fails. |
| `failed`      | The browser command failed.                                                            |
| `invalid`     | The response or a sample was invalid. Valid samples from the same read are retained.   |
| `interrupted` | Cancellation or timeout stopped collection before this read completed.                 |

The last three statuses make collection incomplete and block progression.
The offline command checks the run, roster order, counts and observations.
Exit 0 means the evidence was readable, including recorded failures. Exit 2
means the input could not be validated. The summary omits raw responses,
session identifiers and exception messages.

## Unattended GitHub dispatch

Select **mixed-rtc** in **Run GitHub Free Distributed Recipe**. Choose a trusted ref containing this mode. For example, run the following from the PR checkout.

```sh
gh workflow run github-free-distributed-recipe.yml --ref codex/mixed-provider-rtc -f execution_mode=mixed-rtc -f rollout_control_plane=false -f target_agent_count=2
```

After merge, use main. The fixed pair mode ignores all other workflow inputs. It launches one GitHub Chromium and one fresh Browser Run session against the deployed Rallar services, using the existing TURN policy. It shares the production recipe queue. No rollout, VM changes or scheduling occur.

Both modes use the production environment's pinned Hetzner SSH settings and control read access. Unattended mode additionally needs CLOUDFLARE_ACCOUNT_ID and a dedicated RALLAR_BROWSER_RUN_TOKEN secret with [Browser Rendering Edit](https://developers.cloudflare.com/browser-run/cdp/playwright/). Keep the deployment token separate. The controller must have its deployed recipe script and admin configuration. Both browsers need ticket login and registration on a new control run, which each joins with a run token of its own.

Each attempt gets a fresh room and one disposable account per browser. Only the agent's session ticket and its run token go in launch fragments. Browser Run acquisition is attempted once. Cancellation triggers cleanup, with a 60-second provider inactivity timeout as backup. The eight-minute pilot deadline excludes runner setup. The hosted controller keeps private artifacts in its temporary directory under normal host retention.

Inspect the job summary and the seven-day artifact named for the run. The outcome records the last stage and cleanup result. HTTP 429 at acquisition indicates throttling. Check account permissions for 401 or 403. A readiness failure means the exact roster could not be confirmed. A controller failure can still have partial receipts. Pair delivery requires two matching positive controls. The ICE check requires a known route and measured RTT from at least one endpoint. The workflow publishes sanitized observations and excludes credentials and raw control snapshots.

## Reading a hosted outcome

Open `outcome.json` in the run artifact. When the runner has a result for the controller command, `controllerSucceeded` records it even if evidence collection failed. An absent field means the result is unknown. A successful command alone cannot prove delivery. For a failed command, check `receipts.json` for partial evidence.

If collection fails, `stage` is `evidence` even when the controller command failed. Cancellation and timeout take precedence over both. In each case, `collectionFailure.step` identifies where collection stopped when a failure was observed.

| Step                                | Interpretation                                                                                        |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `ice-write`                         | The runner could not save the fleet's initial `ice.json`.                                             |
| `results-fetch` or `events-fetch`   | The request failed, the response was unsuccessful or the body was absent. Only fleets request events. |
| `results-decode` or `events-stream` | Reading or decoding the body failed. Each nonblank line must be a UTF-8 JSON object.                  |
| `report-analysis`                   | The runner could not prepare ICE observations or compute the report.                                  |
| `receipts-write`                    | The runner could not save `receipts.json`.                                                            |

The optional `collectionFailure.httpStatus` belongs to that control request. A 2xx response can still have an interrupted or malformed body. Check `providerHttpStatus` separately for browser acquisition. Fleet runs save `ice.json` before fetching results, so it may survive a later collection failure. Existing files are never overwritten. Missing artifacts alone cannot establish why an observation or receipt is absent.

A failed terminal rollup can arrive before peer recipes finish. Each [worker](github-shards/run-github-worker.ts) keeps its own browsers open for its assigned results. The primary waits for the whole roster, including Cloudflare. Both use the [same reader](read-hosted-evidence.ts) for up to seven snapshots over at most 90 seconds, subject to outer cancellation. An empty first snapshot is retryable. A later read that loses a recorded assignment is a collection error. Preserve the earlier snapshot without combining incompatible reads. Only the primary reads the event stream. Success still takes a single snapshot.

In fleet receipts, `startResults` lists every assignment as recorded, invalid or missing. A scoped final failure counts as recorded. It cannot upgrade the controller verdict, release a barrier or qualify a delivery. A failed workflow can still contain useful evidence. Check the primary report and the per-shard cleanup outcomes.

When only one stream is usable, the runner saves `receipts.json` if it can report a final connection or a command observation. The report includes `incomplete: true`, `collectionFailure` and `passed: false`. Missing events leave receipts unverified. Missing results mean the runner cannot tell which command observations eventually received a final result. In either case, zeros describe available evidence only. Pair runs read results once and do not request events.

### Fleet ICE coverage

`ice.json` and completed fleet receipts share the same `runId`, selected `observations`, pooled `routes` and `coverage`. Compare `coverage.planned` with `sampled` (at least one selected sample) and `measured` (at least one direct or TURN sample with a valid RTT). These count browsers once each. The single-runner job checks for at least one measured browser. Sharded jobs require full GitHub observer coverage at merge and qualification requires every observer on both providers. Delivery is evaluated separately.

`coverage.observers` follows roster order, GitHub then Cloudflare. The provider identifies the observing browser. Empty routes mean no selected sample was available. An unknown route can have a measured RTT, and a known route can lack one. Route summaries count repeated samples, include zero milliseconds and show null median and p95 when no RTT was measured. Samples cannot identify the remote provider, location, individual transport, route changes or application latency.

## Offline preparation and replay

Run from the repository root after npm ci. Choose a globally fresh run ID of up to 64 lowercase letters, digits or hyphens, starting with a letter or digit.

```sh
node --import tsx scripts/hosted-rallar/mixed-rtc/prepare.ts mixed-20261212-01 /tmp
```

Use the new directory's manifest.json with the external distributed controller and roster.json for launch. For fleets append the same two counts to prepare.ts and follow the generated roster. For a pair start only github-01 on GitHub and cloudflare-02 on Browser Run. The controller expects both. The offline command leaves provisioning and teardown to the caller and refuses to overwrite a directory. Discard incomplete output after an error.

### Replay negotiation without contacting the controller

Use completed copies of the controller's private JSONL streams. A file changing during a read can invalidate the snapshot. Keep the inputs private, including agent and session identities, and use a new private output directory.

```sh
umask 077
node --import tsx scripts/hosted-rallar/mixed-rtc/diagnose.ts \
  --negotiation "$RUN_ID" 25 25 "$PRIVATE/results.jsonl" "$PRIVATE/events.jsonl" \
  > "$PRIVATE/negotiation.json"
```

The [negotiation report](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/negotiation/compute-fleet-negotiation.ts) follows local runtime ordinals. Milestone offsets are milliseconds relative to that browser's readiness wait. A negative offset precedes the wait. Never subtract offsets from different browsers. The report identifies observers by roster label and masks native identities with ordinals. Unresolved peers remain anonymous. Readiness, historical lane openings, selected targets and received controls are distinct observations. An exit code of zero means scoped diagnostics were found. Use the fleet verifier to qualify delivery.

[Signaling accounting](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/negotiation/compute-signal-transit.ts) matches the signals a page wrote to its socket, receiver admissions and consumer returns using message, trace and session identity. Counts cover offers, answers and ICE candidates together. A consumer return does not prove an accepted description. Unmatched evidence does not locate a lost message. Keep the original recording and use its scope when investigating missing stages.

### Diagnose a Recipe Console export

When the hosted artifact contains only an outcome, save the distributed Recipe Console export privately. Run this offline from the repository root after `npm ci`.

```sh
node --import tsx scripts/hosted-rallar/mixed-rtc/diagnose.ts /private/path/console-export.json
```

Exit 0 means the snapshots could be analyzed. Exit 2 means the input was unreadable, invalid or unrelated. The command prints only aggregate evidence. Keep the original export private.

- `starts.dispatched` counts distinct mixed recipe starts linked to a selected agent with a dispatch count and time. `completed` requires a completion time. Independently, each dispatched start has one matching non-replayed result (`withResult`), none (`missingResult`) or multiple (`ambiguousResult`). A missing result leaves the browser outcome unknown.
- `sends.failed` counts explicit failed `rtc-absence-send-control` children in unambiguous results. Its `noPeers` subset recorded `RALLAR_BB_RTC_NO_PEERS`. Check the sender's application, workspace, room, lane and ready peers at send time. The distributed controller already dispatched that start.
- `connectReadiness` separates missing or unusable ready-peer evidence from explicitly empty and nonempty lists at connect time. It cannot establish send-time readiness or explain why the send resolved no peers.
- `streams` flags nonblank results and events JSONL files. The counts above use only the snapshots. `snapshotEvents` counts retained control events across the run, which can be partial. Without correlated evidence, receipt loss, the selected ICE path and the cause of a missing completion remain unknown. Use fleet replay for delivery evidence.

### Diagnose a fleet from sanitized receipts

Run this command with the hosted fleet artifact, including an older run that predates send-time observations. It works offline with Node and the installed dependencies.

```sh
node --import tsx scripts/hosted-rallar/mixed-rtc/diagnose.ts --receipts /private/path/receipts.json
```

Exit 0 means the agent summaries could be analyzed, even for a failed run. Exit 2 indicates an invalid invocation, unreadable file, unsupported roster or inconsistent diagnostic counts. This mode reads the roster and per-agent counts, ignores any saved `diagnosis`, and emits only the recomputed totals. It cannot authenticate the summary, validate individual messages, or decide delivery or qualification. Use fleet replay with the private streams for that evidence.

Hosted fleet receipts and fleet replay expose the same totals in `diagnosis`. They cover the agents with final connection results. Read `unavailableAgents` and `commandOnly` separately.

- `targets` counts declarations. `selectedResults` counts targets with a distinct returned peer result, including non-sends. An invalid command or result set yields null on the agent, contributes no selected count and increments `invalidResultAgents`. Older sanitized summaries retain only the counts, so their coverage is `targets - withoutResult`. The original rows cannot be checked again.
- `withoutResult` counts declarations with no returned outcome. `affectedAgents` counts senders with at least one such omission. Read `notSent` and `sentWithoutReceipt` separately. The former requires a reported outcome and the latter requires a known recipient. Neither belongs in the omission counts.
- `selectionAgents` counts agents with observed, missing or invalid evidence. Each agent has `selection.status` and `selection.omissions`. Both these omission counts and the fleet's `omissions` split missing outcomes into `ready`, `desiredNotReady`, `outsideDesired` and `unknownSelection`. A room-ready declaration must equal the ready set. Explicit targets may differ. Global selection is invalid for this scoped command.
- `selection.room` records the RTC `state`, `desiredPeers`, `readyPeers` and `readiness` at send selection, even with zero targets. An empty desired set gives `empty-desired`. For a nonempty set, `none-ready`, `partially-ready` and `fully-ready` mean zero, some or all desired peers were ready.
- `sendReadiness` counts agents by that classification. `noPeersReadiness` counts just the agents with a `noPeers` result, including those with zero declarations. Both count absent room summaries as `unknown-room`. Older receipts can show observed selection and still lack the room counts. Never substitute a formation sample for a missing room summary.
- Only the completed command's selection snapshot supports attribution. Missing evidence, including an unavailable room observation for explicit targets, leaves the breakdown unknown. Contradictory evidence also leaves it unknown. The snapshot precedes the product's authorization and lane checks. It cannot explain why a result was omitted or prove that data arrived.
- `diagnosis.formation` covers **affected agents only**. Compare `observedAgents` with `matchingAgents` for exact agreement between the omissions and the targets outside the last observed desired set. `withoutResultOutsideDesired` counts individual omissions in that category. `minAgeMs` and `maxAgeMs` bound those agents' observed ages. `fleetFormationAgeMs` includes every observed agent. Missing ranges are null. This asynchronous comparison never supplies send-time evidence.

### Fleet replay

Use the original run ID, GitHub count, Cloudflare count and the controller's private results and events files. This command performs no network requests and opens no browsers.

```sh
node scripts/hosted-rallar/mixed-rtc/verify.ts mixed-49037906538-1 --fleet 15 15 results.jsonl events.jsonl
node scripts/hosted-rallar/mixed-rtc/verify.ts mixed-49037906538-1 --fleet 15 15 results.jsonl events.jsonl ice.json
```

Use the pair command below for 1+1. For fleets, exit 0 means delivery passed, 1 means incomplete or failed delivery, and 2 means bad arguments, unreadable input or invalid ICE evidence. The events file streams through the same reader used on GitHub. Check controller and cleanup outcomes separately.

The first command reports delivery alone. The second adds the hosted `ice.json` as one UTF-8 JSON object. Its `runId` and ordered `coverage.observers` labels and providers must match the planned roster exactly. Each observation must name a planned observer and a `direct`, `TURN` or `unknown` route. Omit unavailable RTTs. Present `iceRttMs` values must be finite nonnegative numbers. Replay recomputes all summaries from those observations and ignores supplied totals and extra fields. An empty observation list gives zero coverage and leaves the delivery verdict unchanged.

Each entry in `agents` uses the planned agent label. `targetChanges` counts additions and removals between the connect readiness snapshot and the declared send targets. A null value means the comparison is unavailable. These snapshots cannot establish whether a change caused a failure.

- `withoutResult` counts targets with no per-peer outcome. `noPeers` records an empty send outcome even when targets were declared.
- `notSent` counts targets with an explicit outcome other than sent.
- `sentWithoutReceipt` counts successful sends to identified participants that lack a matching recipient event. Check `unresolvedTargets` separately.

`formation.status` is `observed` when one scoped realtime send-start observation matches the final declared targets and one latest room formation snapshot is available at or before that send on the same agent's payload clock. Otherwise the status is `unknown`.

- `observationAgeMs` is the time between the two payload timestamps. `desiredPeers` and `readyPeers` are the snapshot's peer counts.
- `readiness` describes the desired set in that snapshot. `empty-desired` means there were no desired neighbors. For a nonempty set, `none-ready`, `partially-ready` and `fully-ready` mean zero, some or all were ready. `desiredNotReady` counts the desired neighbors still unready.
- `readyNotDeclared` counts ready peers omitted from the send targets. `declaredNotReady` counts targets absent from the snapshot's ready set, including targets outside the desired set. Both counts can be positive even when the totals match.
- `declaredOutsideDesired` counts declared targets outside the recorded desired set. `withoutResultInDesired` and `withoutResultOutsideDesired` break down the omitted per-peer outcomes against that set.
- `omissionsMatchOutsideDesired` is true when the omitted set equals the declared targets outside the desired set, including when both sets are empty.

For a `noPeers` result, check `selection.room` first, then compare `formation.readiness` alongside `formation.observationAgeMs`. An older snapshot can show ready peers even when the send returned no peers. An `unknown` formation gives no readiness counts. Formation events are asynchronous browser observations. Even a zero age leaves ordering within the same clock tick unresolved. The comparison cannot establish the selection-time RTC state or why an outcome is missing. All fields are aggregate diagnostics and leave the delivery matrix and qualification unchanged.

`unavailableAgents` lists planned labels without a usable final connection result. `commandOnly` includes a planned agent only when its final start row is absent. A present but invalid start stays out of this diagnostic.

Each `commandOnly` entry reports `recipe` from the runtime's own `recipe.run` result for that run, agent and distributed start. A `success` or `failed` observation includes `childResultCount`, `passed` and `failed`. The fleet recipe has eight top-level commands. The first prepares the group, then the seven steps below run in order. Success requires all eight to pass. The first failure stops execution. A deadline or cancellation can also end the recipe before any child fails.

A `missing` summary means no matching root event was observed. An `ambiguous` summary means a duplicate, replay, malformed result or contradiction prevented attribution. Neither includes counts. The verifier checks runtime history and compares the summary with available child results, independently of file order. A summary can survive missing child events. Even eight passes cannot prove the controller received a final result or explain why it is absent. The summary leaves step statuses, receipt counts and qualification unchanged.

Each entry's `steps` lists the command ID and status in recipe order, regardless of event arrival order. Look for `rtc-absence-connect`, `mixed-connected`, `rtc-absence-send-control`, `rtc-absence-positive-control`, the two absence checks (`rtc-absence-no-leak-probe` and `rtc-absence-no-send-failures`) and `rtc-absence-stats`.

- `success` means one matching successful result was observed.
- `failed` means one matching non-success result was observed, including cancellation or a skipped command. A failure can lack a value.
- `missing` means no command result was observed. This cannot establish where execution stopped or why a result is absent.
- `ambiguous` covers duplicates, replays, malformed or conflicting evidence. Each result needs runtime history. Any observed step after connect must match the runtime and generation of a unique successful connection to this run. Missing or conflicting ownership makes the step ambiguous.

A command-only agent's `send` summarizes declarations, selected results, missing results, non-sends and the validated `selection.room` at send time. It uses the same readiness and omission categories as final sends. A verified failed command can explain a no-peer outcome or a failed peer send while earning zero send credit. A missing send summary leaves those details unknown. An invalid selection does not by itself invalidate independent peer outcomes.

The browser can report a successful command while some peers are queued or have no recorded outcome. Only distinct peers with an explicit `sent` outcome on a verified successful command count toward `sent` and qualify for `outboundReceipts`. A unique scoped connection can corroborate a receipt even when both agents lack final starts. Each directed send needs one matching message at the intended recipient with the sender's actor and session. Duplicate messages invalidate that direction. The counts in `commandPeerReceipts` are the subsets of inbound and outbound receipts whose other endpoint also has only command evidence. Count each partial-to-partial delivery once using its outbound side. `inboundReceipts` can remain visible without a verified send by this agent. A later ambiguous wait does not erase receipt evidence. Even a complete set of successful commands leaves the final result missing and never changes the delivery matrix or qualification. Use only the selected run's event stream and keep both input files private.

### Pair replay

After collecting results.jsonl, run the verifier with the same ID. Omit the last argument if no ICE observations were captured.

```sh
node --import tsx scripts/hosted-rallar/mixed-rtc/verify.ts mixed-20261212-01 results.jsonl selected-pairs.jsonl
```

Replay reads results, events and optional samples as UTF-8 JSON objects, one per nonblank line. A malformed row exits with code 2. Each sample describes a selected ICE pair. Example input follows.

```json
{
  "runId": "mixed-20261212-01",
  "agentId": "cloudflare-02",
  "selected": true,
  "local": "prflx",
  "remote": "relay",
  "currentRoundTripTime": 0.171
}
```

Use candidate types from the active transport's selected pair. The RTT input is in seconds. Output is in milliseconds. A missing RTT is omitted. An empty observations array means the route is unknown. Samples retain input order. A relay on either end indicates TURN.

Exit 0 means both deliveries are proven and both recipe starts succeeded. Exit 1 means proof is incomplete or a recipe failed. A false direction means unverified delivery. Exit 2 means invalid invocation or unreadable JSON lines. Route evidence is independent of delivery. Keep raw artifacts private.

## Artifact analysis navigation

The [mixed RTC analysis directory](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/) owns the decisions. The scripts here read inputs and publish results.

- [Hosted collection](run-hosted-recipe.ts) with its [snapshot reader](read-hosted-evidence.ts) and [offline verification](verify.ts) send private rows to [computeFleetReceipts](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-receipts.ts). It owns the delivery matrix and verdict. [computeParticipants](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-participants.ts) binds final commands to sessions. [computeFleetSelection](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/send-diagnosis/compute-fleet-selection.ts) classifies omissions. [computeFleetFormation](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-formation.ts) compares asynchronous events. [computeCommandObservations](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-command-observations.ts) describes missing starts and [matches diagnostic receipts](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-command-receipts.ts) without granting delivery credit.
- [Offline diagnosis](diagnose.ts) selects [decodeFleetReceipts](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/send-diagnosis/decode-fleet-receipts.ts) for sanitized fleet summaries. It shares [computeFleetDiagnosis](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/send-diagnosis/compute-fleet-diagnosis.ts) with the private replay path. Recipe Console exports use [computeMixedRtcDiagnosis](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-diagnosis.ts) separately. Both paths report input errors to the CLI.
- [computeFleetReplay](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-fleet-replay.ts) checks optional ICE coverage against the planned roster. [computeMixedRtcReceipts](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-rtc-receipts.ts) verifies pairs. [computeMixedQualification](../../../packages/shared-test/rallar-bb-test/distributed-artifact-analysis/mixed-rtc/compute-mixed-qualification.ts) evaluates progression separately.
