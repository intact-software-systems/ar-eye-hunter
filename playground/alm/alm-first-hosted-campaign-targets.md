# First hosted campaign: targets

Ruled by the maintainer: 2026-11-13 (D643 in the [improvement roadmap](alm-improvement-plan.md)).

D642 ends its ruled sequence with a first campaign on the three-replica fleet and leaves the campaign's targets to the
maintainer. This document records those targets: what is run, what counts as passing, what is only reported, and what
must exist before the first run.

**What ran.** Sections 1 to 6 were written before the campaign and state what was known then. The first rung's 16 runs and
the stretch rung passed on 2026-12-27 and 2026-12-29: section 7.

**What this document is not.** Nothing in sections 1 to 6 is a measurement of the campaign. Every number is either a repository fact
with its source, or a value chosen for this campaign and marked as such; a chosen value is not a repository number.
Hosted results stay guidance (D434) until a later decision says otherwise. The addendum (§9) says a numeric service
level needs its own representative workload and not a copied historical figure, so a level that no run has yet
informed is reported first and set afterwards.

## 1. The fleet today

- Three servers: `api` in fsn1 (api-v1, Caddy, a local Postgres), `control` in hel1 (control server and headless
  workers), `games` in hel1 (`scripts/hosted-rallar/controller/README.md`, server table).
- The api role runs three api-v1 replicas on ports 8080, 8081 and 8082 behind one Postgres, with
  `RALLAR_DB_PUBSUB=postgres` for cross-instance fanout. Caddy health-checks `GET /api/config` and skips a replica that
  is down, so a down or restarting replica costs no new HTTP request or WebSocket upgrade
  (`scripts/hosted-rallar/controller/rallar-controller-role.sh`, the replica block near the top).
- Postgres is one local instance on the api host. There is no failover.
- Browser agents come from one of two flows:
  - `Run GitHub Free Distributed Recipe` in `hetzner-control` mode runs the browsers in GitHub-hosted jobs: 3 agents per
    job, 50 agents and 39 parallel jobs by default, at most 39 jobs
    (`.github/workflows/github-free-distributed-recipe.yml` inputs;
    `scripts/hosted-rallar/actions/plan-github-free-headless-matrix.mjs`, `MAX_GITHUB_PRO_AGENT_JOBS`). The agent job
    has `timeout-minutes: 75`, so no run can exceed 75 minutes.
  - `Run Hetzner Distributed Recipe` runs the workers on the single `HETZNER_HOST`, the api host
    (`plans/active/deno-to-bun-validation.md`, "Follow-up (out of scope here)"; `plans/backlog.md`, the entry on workers sharing the api
    host), so the load generator shares the API's machine. The campaign does not use it.
- Every hosted manifest uses one room, manifest 34 five (D1392): one effective group per run, unique to the workflow run attempt
  (`.agents/skills/rallar-hetzner-ops/SKILL.md`, "Do not reset the database").
- The workflow concurrency group `hetzner-production-distributed-recipe` queues every distributed run, the main-push
  `Run Hetzner Supported Distributed Manifests` included (`.github/workflows/hetzner-supported-distributed-manifests.yml`,
  `github-free-distributed-recipe.yml`, `hetzner-distributed-recipe.yml`: each `concurrency` block).
- Hosted formation time is paused and hosted results are guidance (D434).

### Load anchors

Logical deliveries per second are the manifest's `logicalFanoutMessages` divided by its run length.

| Manifest                 | Agents | Shape                                          | Deliveries per second | Hosted result recorded                                                                                                                                                                                            |
| ------------------------ | ------ | ---------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 21 ALM conformance       | 50     | one director, 6 shots plus 2 lifecycle in 30 s | 392 / 30 = 13         | Passed (run 43131389341); failed once before it on an RTT re-plan (`plans/active/deno-to-bun-validation.md`)                                                                                                      |
| 23 principal tree, 2 Hz  | 15     | 1 sender, 78 minutes                           | 131,040 / 4,680 = 28  | None found                                                                                                                                                                                                        |
| 07 principal tree, 20 Hz | 50     | 1 sender, 30 s                                 | 29,400 / 30 = 980     | After #813 (run 43382453664): the failing step named 2 of 49 receivers under 570 of 600 frames; the recorded events show 8. A re-plan without make-before-break (section 4). See the comment on pull request #813 |
| 09 all-peer tree, 5 Hz   | 50     | 50 senders, 30 s                               | 367,500 / 30 = 12,250 | After #813 (run 43383760956): 9 agents at 0.89 to 0.94 send success against 0.95, in 2 to 3 s bursts of `RALLAR_BB_RTC_SEND_FAILED`. The same cause (section 4). See the same comment                             |

The evidence supports this pattern: 50 agents pass at about 13 deliveries per second and fail at 980 and 12,250. Whether
50 agents pass at about 100 per second is not established. The two failures are not a size limit: section 4 gives the
cause, which applies at any room size.

## 2. Targets

### 2.1 Size, shape and duration

| Target             | Ruled value                                                                                                            | Rests on                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| First rung         | 15 agents, one room, one publisher at 2 messages a second, 3 API replicas                                              | Manifests 10 to 12 and 23 are 15-agent manifests (`apps/rallar-black-box/manifests/hetzner/`). Manifest 23 has the same load, 28 deliveries per second (`hetzner-multicast-manifest-entries.ts`, `rateHz: 2`, `participantCount: 15`). Hosted formation at 15 passed (D435, manifest 19; guidance).                                                                                                                                                    |
| Stretch rung       | 50 agents as five rooms of ten, one publisher per room at 2 messages a second: 5 x 2 x 9 = 90 deliveries per second    | Manifest 21 passed at 50 agents on this fleet at about 13 deliveries per second; manifest 07 fails at 980. 50 is the fleet's design size (17 jobs of 3 agents is 51). Five rooms of ten is chosen for this campaign; it is not a repository number. A multi-room hosted run needs the workload family to name more than one room; manifest 34 does (D1392), over `rtc` alone.                                                                          |
| Measurement window | 5 minutes, starting after every agent is connected and traffic-ready                                                   | The hosted windows today are 30 s (manifests 07, 09, 21) and 78 minutes (manifest 23). 30 s gives 60 frames per receiver at 2 Hz, too few for a tail; 5 minutes gives 600. 78 minutes does not fit the 75-minute job cap once connect time is added.                                                                                                                                                                                                   |
| Carriers           | `rtc` is the headline. `ws` is the control. `rtc-with-ws-fallback` runs as well, and carries the fault legs with `rtc` | The addendum's "After Slice 9" names the three carriers (`packages/shared-test/rallar-bb-test/conformance/alm/alm-conformance-carriers.ts`). Hosted large manifests carry `messages.rtc` only (`create-alm-scale-manifest-entries.ts`). `ws` is the run that isolates the API from the browser mesh.                                                                                                                                                   |
| Cadence            | Declared per run and reported beside the measured rate                                                                 | Addendum §9: never call the configured cadence a measured delivered rate.                                                                                                                                                                                                                                                                                                                                                                              |
| Agent source       | `hetzner-control` mode: browsers on GitHub-hosted runners, off the api host                                            | The 50-agent evidence all came from it. The other flow loads the api host with its own load generator (`plans/backlog.md`).                                                                                                                                                                                                                                                                                                                            |
| Database           | The existing single Postgres on the api host                                                                           | README server table. Failover is out of scope (section 3).                                                                                                                                                                                                                                                                                                                                                                                             |
| Payload size       | The byte sizes the games' real frames send, measured first in one small task and then used as they are                 | Measured from the games' own builders and pinned (#1031, `packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md`, "The games' frame sizes"): an AR Eye pose is 1,524 bytes on its lane and 1,867 bytes in a 3,058-byte envelope as its director republishes it; its arena snapshot is 6,939 to 25,782 bytes; a Relic motion frame is 464 bytes and its snapshot repair up to 19,780. The rung sends the lane pose, 1,524 bytes (D1144). |

### 2.2 Faults and recovery

| Target               | Ruled value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Rests on                                                                                                                                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fault 1: one replica | On the first rung, one of the three API replicas is stopped for 30 s, then started. Run on `rtc` and `rtc-with-ws-fallback`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | The role script keeps new requests off a down replica. Sessions already on it drop and reconnect, which is what the leg measures. The 30 s is chosen for this campaign. No hosted fault step exists (section 5).                                               |
| Fault 2: seeded loss | On the first rung, 10 % seeded message loss in the browsers, on `ws`, `rtc` and `rtc-with-ws-fallback`. Over `rtc` and `rtc-with-ws-fallback` the leg measures resubmission, every frame expected; over `ws` a tenth of the frames is lost and nothing repairs them (ruled 2026-11-27, M1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Chosen for this campaign. Whether a seeded loss command to the browser can run hosted without a controller step is not verified.                                                                                                                               |
| Recovery that passes | For receipted workloads, within 45 s after the fault ends: every receiver is back above the delivery level (section 2.3), no message was delivered twice, and every receipt has settled. For `live`, two claims checked during the fault replace the window: over `ws`, every frame the fault let pass arrives, once; over `rtc`, every admitted frame arrives, once, while the publish interval is longer than the resubmissions take (ruled 2026-11-27, M2). For fault 1 on a `live` point, a run passes when every admitted frame arrives, once, and every session whose socket dropped is connected again within 45 s of the replica being healthy, and at least one session dropped; a run where none dropped is void and rerun (ruled 2026-12-22, D1144) | 45 s is `RALLAR_BLACK_BOX_RTC_READINESS_TIMEOUT_MS` (`packages/shared-test/rallar-bb-test/fixtures/live-rtc-setup.ts`), the budget for a cold RTC edge, taken here as the recovery budget. No recorded hosted reconnect figure exists to anchor a tighter one. |

One replica is the limit of the campaign's fault tolerance (section 3).

### 2.3 Service levels that pass

| Target                       | Ruled value                                                   | Rests on                                                                                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delivery, one publisher      | Each receiver gets at least 95 % of that publisher's messages | Manifests 07, 10 to 15 and 23 use `minReceiveRatio` 0.95 (`packages/shared-test/rallar-bb-test/fixtures/rtc-multicast-recipes.ts`, the `minReceiveRatio` default; manifest 07: 570 of 600). On the first rung's window, 570 of 600. |
| Delivery, several publishers | At least 90 %                                                 | The same default is 0.9 when every peer sends (manifest 09 metadata).                                                                                                                                                               |
| Send success                 | Each publisher at least 95 %                                  | `minSendSuccessRatio` 0.95 in manifests 07 and 09. The schema allows 0 to 1 (`packages/shared-test/rallar-bb-test/schema.ts`); a recipe-console fixture uses 0.99 (`recipe-console-tune-scale-fixture.ts`).                         |

### 2.4 Reported, not gated

Each of these is recorded with every run. None can fail a run until a level is set.

| Figure                                  | Rule                                                                                                                                                                                                                                                                                      |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Delivery latency and missed windows     | Report median, 95th and 99th percentile of delivered sample age (from payload timestamps, D642) and the share of missed windows. A level is set afterwards from two runs of the same build.                                                                                               |
| API replica memory                      | Report resident memory per replica. A ceiling is set afterwards from two runs of the same build. The existing bounds are per browser session, not per replica.                                                                                                                            |
| Connect time                            | Report it. Hosted formation time is paused (D434).                                                                                                                                                                                                                                        |
| Direct connections that failed          | Each report lists the browser pairs that could not connect directly (section 3, TURN).                                                                                                                                                                                                    |
| Regions                                 | Each report states that the agents' region was not controlled: GitHub-hosted runners take no region input in any workflow, and the servers are in fsn1 and hel1.                                                                                                                          |
| Store size                              | Each run records the hosted store's row counts. Runs are compared only at a similar store size.                                                                                                                                                                                           |
| Send duration, 95th and 99th percentile | Report them. The recipes' existing budgets are 200 ms and 1,000 ms at 2 agents and 2,500 ms and 4,000 ms at 50 agents (`apps/rallar-black-box/src/hetzner/hetzner-rtc-manifest-entries.ts`, `hetzner-multicast-manifest-entries.ts`). They are send-call durations, not delivery latency. |
| ALM per-session counters                | Sample every 5 s. The scale recipe's limits are 1,000 admissions, 4,194,304 bytes, 300,000 ms oldest age, 64 tracks, 512 ordering tracks, no overload and no congestion drop (`create-alm-scale-acceptance.ts`).                                                                          |

### 2.5 Repetitions, environment and what counts as a result

| Target                  | Ruled value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runs per point          | 2, of the same build, on the same fleet state and shape.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| When a rung passes      | Both runs of every point pass and agree within the tolerance fixed beforehand (D1397): their delivery-age medians differ by at most 100 ms and their 95th percentiles by at most 150 ms. A pair with a run partly through the relay is not compared, which is no failure: both runs are reported (the limits are in the family's document, "Whether two runs agree"). A pair outside the tolerance is followed by one new pair, and both are reported. A red run is reported, not dropped, and the point is rerun as a new pair. |
| Runs for the first rung | The full rung: 3 carriers x 2 = 6 steady-state runs, plus fault 1 on 2 carriers x 2 = 4, plus fault 2 on 3 carriers x 2 = 6 (ruled 2026-12-22, D1144). Total 16.                                                                                                                                                                                                                                                                                                                                                                 |
| Approval                | The campaign needs its own go-ahead before its first run. The standing approval covers exactly two hosted guidance runs (D642).                                                                                                                                                                                                                                                                                                                                                                                                  |
| Baseline                | The local half of a same-regime baseline is built (D642, D652; D31), then a hosted same-build-twice pair.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Database between runs   | No reset; a unique group per run (the operations rule in section 1). The row counts in section 2.4 let a reader tell drift from change.                                                                                                                                                                                                                                                                                                                                                                                          |
| Scheduling              | A campaign run starts only while no push to `main` is pending. Merges to `main` are held until a compared pair has finished. The shared concurrency group queues every run behind the main-push manifests otherwise.                                                                                                                                                                                                                                                                                                             |

## 3. Out of scope

- TURN. The controller writes `RALLAR_ICE_MODE=local`, which returns no ICE servers, until Metered is configured with
  `METERED_APP_NAME` and `METERED_API_KEY` (`scripts/hosted-rallar/controller/README.md`, the Metered TURN section).
  Cross-region RTC may fail without it, and that is part of what a report shows through its list of pairs that could
  not connect directly. Whether the live API returns Metered servers is not established from the repository.
- Loss of the api host, and a Postgres restart or failover. Each has no mechanism and no designed recovery claim, and
  each is its own slice starting with a design.
- A relay partition, one RTC edge cut while the others stay. No fault step exists and the transport fault port sees no
  edge (`plans/backlog.md`).
- A database-session cut and a sustained-overload leg. Neither is part of these targets.

## 4. First rung and stretch rung

**What caps both rungs.** The 50-agent RTC delivery loss is a layout re-plan landing inside a running stream, in a browser
without make-before-break routing, which is what those runs measured (built since: D645). This was found by an analysis of the recorded events of runs
43382453664 (manifest 07) and 43383760956 (manifest 09); the repository itself cannot show it.

- The server published a new tree layout around or inside the stream (layout 635 in run 07, 653 in run 09). Each browser
  then routed only over the new layout's edges before those edges were open. For 0.7 to 2.4 s a sender or relay dropped
  its own sends (`planner-drop`, "No downstream forwarding candidates resolved for group message", which is the recipe's
  `RALLAR_BB_RTC_SEND_FAILED`), a receiver refused frames still arriving from its old parent (`unauthorized`), and a relay
  that had switched stopped forwarding.
- It was not a link drop, backpressure or CPU starvation. In run 07, 8 of 49 receivers ended under the delivery level, all
  of them with a changed parent; six were still polling when the run ended, so the failing step named only 2.
- It is not a 50-agent limit. The RTT re-plan minimum layout age defaults to 15 s (`rttReplanMinimumLayoutAgeMs` in
  `apps/api-v1/resources/configuration/defaults-config.json`; environment name
  `RALLAR_RTC_TOPOLOGY_RTT_REPLAN_MINIMUM_LAYOUT_AGE_MS`, read in
  `apps/api-v1/src/configuration/read-api-v1-configuration-environment.ts`), and #810's churn gate was in the build. The
  layouts replaced in the two runs were 32 s and 37 s old. A re-plan can therefore land inside any stream longer than 15 s,
  at any room size, including the first rung's 5-minute window.
- Make-before-break routing, where a new layout's edges open before routing moves to them, is built (D644, D645). D643's condition on it is met when this slice is merged. The maintainer approved two guidance
  runs after the merge (hosted manifests 07 and 09, once each); no hosted run has read it yet.
- Reproduced in unit tests of the routing code before D645, for an at-least-once and a best-effort frame: a browser routed only over
  the layout it held as accepted and kept no copy of the previous one, and in an active or reconfiguring group
  the new layout's edges were dialled only after the switch, so all three signatures appear while the previous edges are
  still open (dropped links stay open for 15 s). With the layout switch removed from the same fixtures, every frame is
  delivered.
- The `unauthorized` refusal was confirmed from the code before D645: a hop that was not a neighbour in the accepted layout was
  refused with "RTC relay edge is not permitted by current server room topology", and no NACK was sent. Today the rule owner
  (`resolveRtcRoomRoutingEdges`, with `resolveRtcRoomEdgeDenial`) admits a hop that is a neighbour of a replaced layout inside its
  open window, holds a hop that is a neighbour of a planned layout as `pending` and answers it not yet in sync, and refuses any
  other hop as `unauthorized` with no NACK.
- Still open: which server path produced the two hosted re-plans, with neither run recording the server's planning
  decision. Two paths can switch to a high-churn layout with no membership change and both skip #810's churn gate: the
  rebuild used as it is when a tree's leader-rooting or an update failure asks for a full rebuild, and the mesh rebuild,
  which is used unconditionally. Which applied is not verified. Also open: run 09's full coverage (22 recorded agents),
  and a browser-level reproduction. Three browsers form a star, whose plan ignores RTT, and a leaderless tree on loopback
  never passes #810's gate, so the only local trigger is an owner's topology reconfigure mid-stream, which needs a new
  spec. Reproduced locally on 2026-12-22 with
  15 browsers: a page whose clock is ahead of the API's loses the overlap for as long as it is ahead, 1 to 47 of 1,260
  deliveries lost in a run of up to four re-plans, and none when the clocks agree. One of those re-plans was the server's own RTT
  refinement on loopback, so #810's gate can pass there ([hosted chain preparation](https://github.com/intact-software-systems/ar-eye-hunter/blob/deb50f9787f3d3f38191806ff78b757ccc77daa5/plans/active/alm-hosted-chain-preparation.md), 11.7).

**First rung.** 15 agents, one room, one publisher at 2 messages a second, a 5-minute window, 3 API replicas; `rtc`,
`ws` and `rtc-with-ws-fallback`, plus fault 1 on `rtc` and `rtc-with-ws-fallback` and fault 2 on all three (D1144).

- The load equals manifest 23's, a manifest the catalog already carries.
- Formation at 15 passed hosted (D435).
- Manifest 21 passed at 50 agents on this fleet at about 13 deliveries per second.
- Browsers run on GitHub-hosted runners, off the api host.
- It waits for make-before-break routing (D643, D644): a 5-minute window is long enough for a re-plan to land inside it.
- Not established: that any 15-agent delivery manifest has a recorded hosted pass. The first action is to find or make
  one.

**Stretch rung.** 50 agents as five rooms of ten, one publisher per room at 2 messages a second, 90 deliveries per
second. Five publishers per room would be 450 per second, about half of manifest 07's failing load, and waits.

It is not attempted until make-before-break routing is built (D643); that condition is met when this slice is merged. Other known limits:

- A re-plan in the middle of a window can fail a run for a reason that is not the platform's service level until then
  (`plans/active/deno-to-bun-validation.md`).
- Hosted load generators vary run to run: 17 concurrent GitHub jobs at 50 agents, connect 32 to 69 s on the two runs
  above (see the comment on pull request #813).
- No relay-partition step.

## 5. Before the campaign can be measured

From D642 and the addendum's "After Slice 9":

1. **Lane determinism.** Every lane cell starts from a declared, settled room.
2. **Make-before-break routing in the browser** (D644, built in D645). A re-plan landing in a stream drops
   sends and refuses frames without it (section 4), at any room size; the build has no hosted read yet.
3. **Publication figures.** Built (D650, D651): selection age, selection to admission, missed windows and drain usage
   in the stage, on one bounded histogram with a nearest-rank percentile in `packages/shared/measurement`. Congestion
   duration is built (D665); admission-to-native-submission age is not (`plans/backlog.md`).
4. **A same-regime baseline.** The local half is built (D652): an environment record and a comparator whose band is
   declared before any run. The hosted half is not, and the median command time is not stable inside the band between
   two runs of one commit on the maintainer's machine; what the band or the figure should be for it is open.
5. **Delivered sample age from payload timestamps.** Built for one machine: the workload family's payload carries the
   publisher's clock at the send, and the harness reads each delivered message's age from it into the stage's age
   buckets; no envelope field (D642). The age is reported per subscriber, per room and for the point, with the median,
   the 95th and the 99th percentile each as a bucket range; a room's figure and the point's read the subscribers'
   histograms merged into one. The
   offset between two machines' clocks, which every hosted age also held, is measured per agent and taken out in the
   first rung's manifests; it ran locally, and no hosted reading exists.
6. **Platform fault steps**, locally first: the runner `SERVER` step, the database-session cut, seeded loss and
   jittered delay.
7. **Receipt truth and the held-send path**, so a settled receipt in the recovery rule is true.
8. **The publication workload family.** Partly built: one or more rooms of one shape with one or more publishers in
   each, where the groups, a room's agent count and publisher count, the carrier, the send interval, the window, the
   publication policy with its drain budgets, the payload size, the lifetime, the receive ratio and the send-success
   ratio are required parameters; a figures record of what a point asked for beside what its run observed; and two
   local runs on `rtc`, three agents in one room and six agents in two rooms of two publishers each
   (`packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md`). The stretch rung's shape, five rooms of
   ten, is hosted manifest 34 (D1392). Its first hosted run ended at the sign-in, before any room was complete; the
   start's limits now grow with the number of pages (D1416). Since then the
   family has seeded loss, membership and subscription churn, a granted topic, and a rate at and above the publication
   cadence with its lateness measured, fifteen local points in all (#953, #995, #1009, #1031). Hosted manifest 25, the
   granted room of five, names each grantee by its agent, and the materialiser resolves the principals from a file
   (#1031); the runner's step that reads each agent's principal is not built, and no hosted run has run it. The
   first rung's steady-state and seeded-loss points are hosted manifests 26 to 31, with the lane pose payload of
   1,524 bytes and the API's default topology checked by the room's owner at the start (D1144); two of them ran locally with 15 browsers against the in-memory API and passed, all six pass the schema, the
   control validation and the preflight, and
   none has run hosted.
9. **Probes at the owners**, so a miss can be assigned to an owner.
10. **The byte sizes of the games' real frames**, measured once: done, from the games' own builders (#1031).
11. **A hosted fault step in the controller scripts.** The replica stop of fault 1 needs a controller step over the api
    role's systemd units (`RALLAR_ROLE_APP_SERVICES`). The script exists,
    `scripts/hosted-rallar/controller/18-fault-api-replica.sh`, and since manifests 32 and 33 a run's own
    script places it in the publishing window, the workflow starts every replica after the run, and the judge holds fault 1's
    rule. Proven locally on systemd units; not run hosted.
12. **The connect fix, met.** Pull request #813 is merged. On `main` at `2eb11a707`, manifests 07 and 09 failed at
    `rtc.connect` with a 10 s command timeout (the two `main` runs 43362135791 and 43363180415); the recipe now names a 65 s connect
    bound. Runs 43382453664 (manifest 07) and 43383760956 (manifest 09) connected every agent and failed later, on
    delivery. The runs are recorded in the comment on that pull request and in its squash commit message.
13. **The campaign's own go-ahead** for 16 hosted runs on the first rung (section 2.5).

## 6. Not established

- Whether any hosted 15-agent delivery manifest has a recorded pass.
- Whether the live API returns Metered ICE servers.
- Whether a seeded loss command to the browser can run hosted without a controller step.
- The byte sizes of the multicast position frame of the recipe fixtures. The games' own frames are measured (#1031).
- How many agents a single GitHub-hosted runner can carry beyond 3 per job.
- Which server path produced the re-plans of runs 43382453664 and 43383760956; neither run records the server's
  planning decision. The candidates are the rebuild used as it is for a tree's leader-rooting or update failure, and the
  unconditional mesh rebuild; both skip #810's churn gate.
- Run 09's full coverage: the recorded events cover 22 agents.
- Closed locally: a browser-level reproduction of the re-plan loss, with its cause (a page's clock ahead of the API's).
  Its fix is on `main` (#1249). Open: whether the hosted losses had this cause.

## 7. What ran

Moved here on 2026-12-29 from the hosted chain preparation, which is deleted
([its text on `main` before that](https://github.com/intact-software-systems/ar-eye-hunter/blob/deb50f9787f3d3f38191806ff78b757ccc77daa5/plans/active/alm-hosted-chain-preparation.md)).

### 7.1 The first rung: the levels and the figures of the 16 runs

Written on 2026-12-26, before any of the rung's 16 runs, so that no figure can shape its own rule. Ruled by the maintainer: the band the same day (D1397), both levels on 2026-12-27, after the runs ("A: Take both levels", D1414). The figures of the two earlier hosted runs, 51937688051 and 51938332485, were known and are not used for a level.

**How exact a figure is.** The judge states the median, 95th and 99th percentile of the delivery time as a bucket (its bounds are 20, 50, 100,
200, 500, 1,000 and 2,000 ms in the range that matters); only the smallest and the largest are exact. A time compares two pages' clocks, which
adds up to the two pages' uncertainties, 105 to 130 ms in the earlier runs. So a level cannot be stated finer than a bucket.
The band can: it uses the ages computed again from each run's `events.jsonl`, corrected for each page's clock, and is ruled as medians within
100 ms and 95th percentiles within 150 ms ([D1397](../../docs/decisions/alm/d962-onwards.md#d1397) has the whole rule).

**Delivery time.** One row for each carrier in each condition, from its two runs:

| Point                    | Manifest | Median, run 1 and 2 | 95 %, run 1 and 2 | 99 %, run 1 and 2 | Largest, run 1 and 2 | Missed windows | Level for 95 % |
| ------------------------ | -------- | ------------------- | ----------------- | ----------------- | -------------------- | -------------- | -------------- |
| `rtc`, steady            | 26       | 38 and 33           | 58.5 and 297      | 69 and 302        | 117 and 555          | 0 and 0        | 1,000          |
| `ws`, steady             | 27       | 198.5 and 154       | 389 and 358.5     | 589 and 765.5     | 821.5 and 1,162      | 0 and 0        | 1,000          |
| fallback, steady         | 28       | 63 and 49           | 288.5 and 268.5   | 292.5 and 286     | 949.5 and 541.5      | 0 and 0        | 1,000          |
| `rtc`, 10 % loss         | 29       | 153.5 and 63        | 297 and 113.5     | 414.5 and 154.5   | 1,200.5 and 390.5    | 0 and 0        | 1,000          |
| `ws`, 10 % loss          | 30       | 191.5 and 200       | 420 and 430       | 815.5 and 687     | 1,154.5 and 1,055.5  | 0 and 0        | 1,000          |
| fallback, 10 % loss      | 31       | 208 and 60.5        | 468 and 111.5     | 696 and 145.5     | 1,424.5 and 260.5    | 0 and 0        | 1,000          |
| `rtc`, server stopped    | 32       | 31 and 314.5        | 67.5 and 615      | 73.5 and 628      | 430 and 1,745        | 0 and 0        | none           |
| fallback, server stopped | 33       | 65 and 67.5         | 333.5 and 168.5   | 491.5 and 423     | 1,995 and 899.5      | 0 and 0        | none           |

**The first half, 2026-12-27** (build `1ee562edc`; read on GitHub: all eight runs green; the figures are those of the session that ran them, in ms,
from the ages computed again, not from the judge's buckets; missed windows are of 600 in each run). Every
owed message arrived exactly once: none lost, none overtaken.

| Manifest       | Runs                     | Relayed pairs at the end | Relayed         | The two runs                                                                     |
| -------------- | ------------------------ | ------------------------ | --------------- | -------------------------------------------------------------------------------- |
| 26, `rtc`      | 52066570436, 52067667850 | 0 of 14, 6 of 14         | 0.002, 14.60 MB | not comparable: different routes                                                 |
| 27, `ws`       | 52068819828, 52069957039 | none                     | none            | agree: 44.5 and 30.5 apart                                                       |
| 28, fallback   | 52071082725, 52072082974 | 6 of 24, 9 of 20         | 9.61, 10.89 MB  | not comparable; all 8,400 of each over RTC                                       |
| 30, `ws`, loss | 52073245853, 52074465868 | none                     | none            | agree: 8.5 and 10 apart; 7,644 of 7,644 owed, 54 of 600 sends dropped as planned |

In run 52067667850 the time follows the route: a median of 20.5 ms over direct steps only, 147 with one relayed step and 298 with two. So a level
for `rtc` depends on how many pairs a run happens to relay. Memory of an API replica in these eight: 200 to 221 MiB at a run's start (124, 123 and 122 for the
three processes before the first run, just after the rollout), 273 at most, no restart.
The largest joint clock uncertainty was 133 and 142 ms (26), 178 and 120 (27), 156 and 151 (28), 159 and 164 (30). With them the rule below gave the same level for all four points, 1,000 ms: each 95th percentile lies in the bucket up to 500, and any uncertainty then passes it. The maintainer took it (D1414). Relay: 35.23 MB measured in all; the provider's page counts about 1.3 times that.

**The rung is complete, 2026-12-27: 16 runs passed.** Read on GitHub: the state and the build of each run. The figures are those of the session that
ran them. In each passed run below all 8,400 deliveries arrived, 0 lost, 0 missed windows of 600.

| Manifest              | Runs                                    | Build       | Relayed pairs at the end | Relayed       |
| --------------------- | --------------------------------------- | ----------- | ------------------------ | ------------- |
| 29, `rtc`, loss       | 52075492116, 52076589362                | `1ee562edc` | 12 of 20, 0              | 19.88 MB, 0   |
| 31, fallback, loss    | 52077687945, 52078828577                | `1ee562edc` | 12 of 22, 0              | 16.10 MB, 0   |
| 32, `rtc`, stopped    | 52079974317, **failed**, 8,389 of 8,400 | `1ee562edc` | 8 of 24                  | 12.29 MB      |
| 32, `rtc`, stopped    | 52108270020, 52110199649                | `0abd40831` | 0, 8 of 21               | 0, 14.55 MB   |
| 33, fallback, stopped | 52111599113, 52113102906                | `0abd40831` | 10 of 31, 6 of 29        | 9.19, 5.46 MB |

- **The pairs (D1397).** Two of the eight points are comparable, manifests 27 and 30, both `ws`, and both agree. The other six are not: a relay
  carried part of at least one run. Ruled by the maintainer the same day (D1403): "A: Count them as they are", with a note. The
  note: two hosted runs with only direct connections were never seen, so that they take about the same time stays unproven.
- **The stopped server.** The process stopped and came back as planned. 6, 4, 3 and 5 pages lost their connection and were back after 1.9 to 4.0 s.
  The case that #1452 repairs did not occur in these four runs; its proof is the local runs and the tests in that pull request.
- **Joining** took longer in the last three of the four than before: a median of 23 to 30 s until all links stood, against 17 to 21 s. It is no part of the
  pass rule. Told by the coordinating session: not from #1452, since no layout was read before the first frame. The cause is open.
- **Relay over all 17 runs:** 112.69 MB measured. Largest joint clock uncertainty: 179 ms.

**Ruled by the maintainer the same day (D1401), told by the coordinating session:** "A", to an option that said "Run 13 is repeated and then come 14 to
16, on the new version", after the text "it only happens after a lost connection, so runs 1 to 12 stand". So the rung is 12 runs on `1ee562edc` and
four fault runs, manifests 32 and 33 twice each, on the repaired build; each pair is on one build. Run 13 stays in the record as failed.

Told by #1452 (D1401, merged that day as `0abd40831`): one of 600 live frames did not reach 11 of 14 receivers. A page that had reconnected took a layout its room state did
not name yet, so it took frames in and passed none on for 0.9 s. The server's answer was not recorded in run 13; the cause is inferred from the
order of events, and the same gap was then seen in local runs. #1452 also names a second way a frame can be lost, not repaired: the room state names a layout before the page has it. Ruled a stated limit the
same day (D1450, "A"), knowing that one of the four runs can fail by it. D1439 repaired it on 2026-12-28, but for a send from a neighbour that only the coming layout names.

- **The level:** take the upper bound of the 95 % bucket in the slower of the two runs, add the largest joint clock uncertainty of the publisher
  and a subscriber in that run, and round up to the next bucket bound. An example with made-up figures: a bucket of 50 to 100 ms and 120 ms of
  uncertainty give 220, so the level is 500 ms.
- **What it is for:** a later hosted run of the same manifest that passes its level is looked into. It is no promise to an application and no
  alarm for an operator: a deployed API has no counter of delivery time.
- **No level** for the largest time, which is one of 8,400 deliveries, for the points with a stopped server, whose rule is the reconnect bound of
  D1144, or for a lost message, which the judge rules on.

**Memory of an API replica**, every 5 s in `api-host-figures.json`:

| Runs                   | Smallest | Largest | Largest at the first run's start and the last run's end, by replica            | Level   |
| ---------------------- | -------- | ------- | ------------------------------------------------------------------------------ | ------- |
| The 16, three replicas | 122 MiB  | 281 MiB | 122 to 124 at 06:08 UTC on `1ee562edc`; 175 to 232 at 13:16 UTC on `0abd40831` | 450 MiB |

- **The level:** the largest reading of any replica in the runs without a stopped server, and half as much again, rounded up to 50 MiB. (281 is the largest in any run; 273 was read in a run without a stopped server, and both give 450.) The half is
  a choice, not a finding. It holds for 15 players in one room and what else the servers did in those minutes.
- **What five minutes cannot show** is a slow leak, and the runs do not show it either: a rollout lay between the first run and the last, at about 12:25
  UTC, so no process ran through all of them.

### 7.2 The stretch rung: 50 browsers in five rooms of ten

Manifest 34, `rtc` only, one publisher a room at 2 messages a second, 27,000 deliveries owed in a run
([D1392](../../docs/decisions/alm/d962-onwards.md#d1392)). Seven runs. The figures are those of the session that ran them.

| Run         | Date       | Build       | Result                                                                                                                                  |
| ----------- | ---------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 52117905643 | 2026-12-27 |             | Failed at sign-in, before any room started: the test's own time limit did not grow with the number of pages (D1416)                     |
| 52142421096 | 2026-12-27 | `46c9f3b51` | Passed: 27,000, median 43.5 ms, 95 % within 136 ms, 6.63 MB relayed                                                                     |
| 52144329329 | 2026-12-27 | `46c9f3b51` | Failed: 135 lost around a layout change; 132 by a fault that D1417 repaired, 3 overtaken (D1418)                                        |
| 52173371690 | 2026-12-27 | `5b32daf9e` | Failed: 4 lost at one page. The sender learned the new layout about 8.8 s after its relay; why so late is not known                     |
| 52260423092 | 2026-12-28 | `4e31a02dd` | Failed: 43 lost, 1 overtaken, in two rooms: a page dropped its old layout before it had the new one. Repaired by D1439                  |
| 52470134560 | 2026-12-29 | `8785eaf18` | Passed: none lost, 7 overtaken; median 40 ms, 95 % within 159 ms (clocks not corrected); 14.34 MB relayed, 11 of 63 connections relayed |
| 52474213762 | 2026-12-29 | `8785eaf18` | Passed: none lost, none overtaken; 15.99 MB relayed, 7 of 49 connections relayed                                                        |

- The last two ran with the API on `fd638060e`; the two builds differ in Fjordfall only. They cannot be compared by D1397, because connections
  were relayed. So it is not shown that two such runs take about the same time.
- In neither did a page need a neighbour to keep an old route on request (D1439), so that part is proven locally only.
- Not run: `ws` and the fallback at this size, and 50 players in one room (manifests 07 and 09, after 1.0, D1460).
- One Firefox run of the first rung's shape passed on 2026-12-27 (52114577386, D1399).
- What 1.0 states from all this: at most 50 players at once on the present server
  ([D1462](../../docs/decisions/alm/d1462.md)).
