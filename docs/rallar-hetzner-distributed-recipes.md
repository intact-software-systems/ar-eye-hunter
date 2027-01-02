# Rallar Hetzner Distributed Recipes

Use the `Run Hetzner Distributed Recipe` GitHub Action to run a checked-in
distributed manifest against Hetzner-hosted headless browser agents.

## Workflow

Workflow file:

```text
.github/workflows/hetzner-distributed-recipe.yml
```

Inputs and their defaults:

```text
ref: main
rollout_before_run: true
agent_source: hetzner              # hetzner | external | mixed
operator_phase: full               # full | prepare | run
agent_count: <blank derives targetPolicy.expectedParticipantCount>
run_id: <blank derives gh-<run id>-<attempt>>
room_id: <blank isolates each spawned Hetzner run>
agent_prefix: controller
control_url: wss://control.rallar.intactss.com/control
control_http_url: https://control.rallar.intactss.com
manifest_path: path/to/distributed-manifest.json
application_id: rallar-server
workspace_id: default
register_before_login: true
browser_log_level: warning         # warning | info | debug
headless_entry: headless           # operator-spa keeps the rollback route
browser_engine: chromium           # chromium | firefox | webkit
install_playwright: true
wait_for_agents: true
ready_timeout_seconds: 120
terminal_timeout_seconds: <blank uses metadata.recommendedTerminalTimeoutSeconds, else 300>
stop_after_run: true
```

## Checked-In Manifests

Use these repo manifests with `manifest_path`. Green manifests are ordered from
cheapest confidence check to the low-risk RTC stability baseline. They are
exactly the set `.github/workflows/hetzner-supported-distributed-manifests.yml`
runs on a push to `main` that carries distributed risk, and by hand: one `prepare`
rollout, then each manifest serially with `operator_phase=run`.

| Order | Manifest                                                                             | Agents | Purpose                                                                                                |
| ----- | ------------------------------------------------------------------------------------ | -----: | ------------------------------------------------------------------------------------------------------ |
| 1     | `apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json`                     |      2 | Control/headless reachability with `health` and `stats`.                                               |
| 2     | `apps/rallar-black-box/manifests/hetzner/02-composite-evidence-2-agent.json`         |      2 | Loop, parallel, wait, and assert evidence without live RTC dependency.                                 |
| 3     | `apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json`                  |      2 | Live RTC connect/send/stats smoke.                                                                     |
| 4     | `apps/rallar-black-box/manifests/hetzner/04-provider-parity-2-agent.json`            |      2 | Browser-rallar provider parity across connect, direct, multicast, broadcast, health, close, and reset. |
| 5     | `apps/rallar-black-box/manifests/hetzner/05a-rtc-realtime-stability-2-agent-5s.json` |      2 | Lower-risk 5 Hz RTC realtime stability stream.                                                         |

Extended manifests keep heavier or longer realtime baselines out of the default
green order:

| Manifest                                                                                                                                                      |   Agents | Purpose                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------: | ---------------------------------------------------------------------------------------------- |
| `apps/rallar-black-box/manifests/hetzner/05-rtc-realtime-2-agent-5s.json`                                                                                     |        2 | Short 10 Hz RTC realtime `rtc.stream` performance baseline.                                    |
| `apps/rallar-black-box/manifests/hetzner/05b-rtc-realtime-stability-2-agent-30s.json`                                                                         |        2 | Longer 30 second, 5 Hz RTC realtime stability stream.                                          |
| `apps/rallar-black-box/manifests/hetzner/05c-rtc-realtime-stability-2-agent-30s-10hz.json`                                                                    |        2 | Longer 30 second, 10 Hz RTC realtime stability stream.                                         |
| `apps/rallar-black-box/manifests/hetzner/05d-rtc-realtime-stability-2-agent-30s-15hz.json`                                                                    |        2 | Longer 30 second, 15 Hz RTC realtime stability stream.                                         |
| `apps/rallar-black-box/manifests/hetzner/05e-rtc-realtime-stability-2-agent-30s-20hz.json`                                                                    |        2 | Longer 30 second, 20 Hz RTC realtime stability stream.                                         |
| `apps/rallar-black-box/manifests/hetzner/06-rtc-realtime-3-agent-15s.json`                                                                                    |        3 | Heavier three-agent realtime/load `rtc.stream` baseline.                                       |
| `apps/rallar-black-box/manifests/hetzner/07-rtc-messages-principal-50-agent-30s-20hz-tree.json`                                                               |       50 | One sender multicasts RTC messages at 20 Hz to 49 receivers over a forced tree. Needs rollout. |
| `apps/rallar-black-box/manifests/hetzner/08-rtc-messages-principal-50-agent-30s-20hz-mesh.json`                                                               |       50 | Same traffic over the mesh topology. Needs rollout.                                            |
| `apps/rallar-black-box/manifests/hetzner/09-rtc-messages-all-peer-50-agent-30s-5hz-tree.json`                                                                 |       50 | All 50 peers multicast at 5 Hz over a forced tree. Needs rollout.                              |
| `apps/rallar-black-box/manifests/hetzner/10-rtc-messages-principal-15-agent-30s-20hz-tree.json` through `15-rtc-messages-all-peer-30-agent-30s-5hz-tree.json` |    15/30 | The same principal tree/mesh and all-peer tree runs at 15 and 30 agents. Need rollout.         |
| `apps/rallar-black-box/manifests/hetzner/16-rtc-absence-wait-2-agent.json`                                                                                    |        2 | Positive delivery followed by absence waits (no leak frame, no silent send failure).           |
| `apps/rallar-black-box/manifests/hetzner/17-group-assertions-2-agent.json`                                                                                    |        2 | Coordinator group assertions: `allEqual` convergence and `noneMatch` isolation.                |
| `apps/rallar-black-box/manifests/hetzner/18-alm-conformance-2-agent.json`                                                                                     |        2 | ALM conformance family (two peers).                                                            |
| `apps/rallar-black-box/manifests/hetzner/22-alm-conformance-3-agent.json`                                                                                     |        3 | ALM conformance three-peer family.                                                             |
| `apps/rallar-black-box/manifests/hetzner/19-alm-conformance-15-agent-30s.json` through `21-alm-conformance-50-agent-30s.json`                                 | 15/30/50 | ALM storage counters over a principal RTC multicast tree. Need rollout.                        |
| `apps/rallar-black-box/manifests/hetzner/23-rtc-messages-principal-15-agent-78m-2hz-tree.json`                                                                |       15 | One sender, 2 Hz, 78 minutes over a tree; every agent reads its ALM ledger every 30 s.         |
| `apps/rallar-black-box/manifests/hetzner/24-view-push-2-agent.json`                                                                                           |        2 | Two accounts observe their own view invalidations, then recover offline changes by reads.      |
| `apps/rallar-black-box/manifests/hetzner/25-publication-workload-granted-5-agent-30s.json`                                                                    |        5 | Publication workload on its granted topic over `rtc`, 60 frames. Runs only from GitHub Free.   |
| `apps/rallar-black-box/manifests/hetzner/26-publication-workload-rtc-15-agent-5m-2hz.json`                                                                    |       15 | Publication workload: one publisher, 2 Hz, 5 minutes over `rtc`; default topology, checked.    |
| `apps/rallar-black-box/manifests/hetzner/27-publication-workload-ws-15-agent-5m-2hz.json`                                                                     |       15 | The same point over `ws`.                                                                      |
| `apps/rallar-black-box/manifests/hetzner/28-publication-workload-rtc-with-ws-fallback-15-agent-5m-2hz.json`                                                   |       15 | The same point over `rtc-with-ws-fallback`.                                                    |
| `apps/rallar-black-box/manifests/hetzner/29-publication-workload-rtc-loss-15-agent-5m-2hz.json`                                                               |       15 | Manifest 26's point with a tenth of the publisher's frames lost, by seed.                      |
| `apps/rallar-black-box/manifests/hetzner/30-publication-workload-ws-loss-15-agent-5m-2hz.json`                                                                |       15 | Manifest 27's point under the same seeded loss.                                                |
| `apps/rallar-black-box/manifests/hetzner/31-publication-workload-rtc-with-ws-fallback-loss-15-agent-5m-2hz.json`                                              |       15 | Manifest 28's point under the same seeded loss.                                                |
| `apps/rallar-black-box/manifests/hetzner/32-publication-workload-rtc-replica-fault-15-agent-5m-2hz.json`                                                      |       15 | Manifest 26's point while one of three API replicas is stopped for 30 s.                       |
| `apps/rallar-black-box/manifests/hetzner/33-publication-workload-rtc-with-ws-fallback-replica-fault-15-agent-5m-2hz.json`                                     |       15 | Manifest 28's point under the same stop.                                                       |
| `apps/rallar-black-box/manifests/hetzner/34-publication-workload-rtc-five-rooms-50-agent-5m-2hz.json`                                                         |       50 | Manifest 26's point in five rooms of ten agents at once, one publisher in each room.           |
| `apps/rallar-black-box/manifests/hetzner/35-publication-workload-ws-50-agent-5m-2hz.json`                                                                     |       50 | Manifest 27's point in one room of 50, which the API plans as a mesh.                          |
| `apps/rallar-black-box/manifests/hetzner/36-publication-workload-ws-75-agent-5m-2hz.json`                                                                     |       75 | Manifest 27's point in one room of 75, which the API plans as a mesh.                          |
| `apps/rallar-black-box/manifests/hetzner/37-publication-workload-ws-100-agent-5m-2hz.json`                                                                    |      100 | Manifest 27's point in one room of 100, which the API plans as a mesh.                         |

Manifests 26 to 33 are the first rung of the first hosted ALM campaign
(decision D1144). None has run hosted. They carry no topology key, so they need
no rollout for their topology (a run still rolls the API out when its
`server_timing` input differs from what the last rollout left, and a topology
key another run left fails them at the owner's first assert until a rollout
clears it): each room's owner reads the room's effective topology config and its
accepted layout, and its run fails unless they are the API's defaults and a
tree. `packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md`
describes the family, and manifest 25 with it. Its section
"Whether two runs agree" gives the command that compares the two runs of a point.

Manifest 34 is the campaign's stretch rung (decision D643): 50 agents as five
rooms of ten over `rtc`, one publisher in each room, no loss and no fault. It
has run hosted since 2026-12-27 ([D1392](decisions/alm/d962-onwards.md#d1392)). Like the first rung it carries no topology key, and the owner
of each room checks its own room.

Manifests 35 to 37 are manifest 27's point in one larger room: 50, 75 and 100
agents over `ws`, one of them sending twice a second for 5 minutes. None has run
hosted. They carry no topology key. The room's owner checks that the API uses its
default topology config and has planned a mesh. Start them with "Run GitHub Free
Distributed Recipe" in the mode `hetzner-control`. Set `rollout_control_plane` to
`false`: its default rolls the API out again, which these runs do not need. Give each
run a `room_id` of its own, and `agents_per_job` 3: that is 17, 25 and 34 agent jobs beside the operator's
job. Run them in that order, and start the next one only when the one before has passed.

Their subscribers connect 15 at a time, 12 s apart: over 36, 48 and 72 s. Each request of a room join that the server
answers 503 is asked again with the same request id, 4 times in all at most, and the verdict states every 503. The five
measured minutes start once all are in, and nothing about them changed.

#### Pass criteria of manifests 35 to 37

They were written before the first run. They are the same for 50, 75 and 100. Read them in
`analysis/publication-workload-verdict.md`. Start the next size only when the one before has met every row.

| What       | Passes                                                                                                                  | Otherwise                                                                                                                             |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Deliveries | The verdict is passed: every frame the publisher's page admitted reached every subscriber once, or is proven overtaken. | The run failed. The ladder stops.                                                                                                     |
| Delays     | 95 % of the frames arrive within 1 second. The verdict also names each subscriber over it.                              | The run passes, but the ladder waits until the cause is known. The level is ruled for 15 players only (D1414); here it is a proposal. |
| Joins      | Every agent states its join. No 503, and the longest join took at most 30 s.                                            | The run passes, but the ladder waits until the cause is known. State all three figures.                                               |
| Returns    | 0: these recipes state no way back.                                                                                     | A page that loses its room fails the run if it also misses a frame.                                                                   |
| Room       | The owner's two checks pass: the API's default topology config, and a mesh.                                             | The run failed. Clear the topology key an earlier run left, and repeat the same size.                                                 |

A run that fails before its first frame says nothing about deliveries. Find the cause, then repeat the same size. Report
a pass with its joins: how many 503, how often asked again, the longest.

Manifest 23 is the workload of the local ALM growth proof. It streams for 78
minutes so traffic covers the proof's whole 75-minute window, at 2 Hz because
agents refuse an `rtc.stream` above 10,000 frames (78 minutes at 2 Hz is
9,360). The script creates and migrates a fresh `growth_proof_*` database on the
dev Postgres container, launches three API processes on the one database as the
medium-scale gate runs them (timing logs and `--expose-gc` on, every retention
at its committed default), the control server, the headless SPA and one worker
with fixed agent credentials and the browser census on every 30 s, drives
manifest 23 against the first API and loops the medium-scale churn recipes
through all three beside it, and samples the database, the admin reads, process
memory and the agents' stats every 30 s. Each API process's forced-GC heap
samples go to `samples/api-heap.jsonl`, judged per process, and its console
lines to `api-<n>.log`; its other timing lines are dropped. After the window it
waits for the manifest to finish, records the runner's outcome, the churn
iterations started, passed and failed and the manifest's agents in `run.json`
(the verdict fails without a passed manifest and a clean churn loop), stops
everything, drops the database and writes `verdict.md` from
`write-growth-verdict.ts`. A 75-minute run directory takes about 4.2 GB
(proof run 2 without its timing log: control-server storage 1.9 GB, world-fleet
artefacts 2.0 GB, churn artefacts 0.2 GB). It is a manual run; launch it from a
terminal whose Chromium can connect WebRTC on the local network.
`tests/manual-suites.json` claims only test files, so its entry lives here, in
the same fields:

```json
{
  "paths": ["apps/rallar-black-box/scripts/run-growth-proof.sh"],
  "owner": "Knut-Helge Vik",
  "command": "apps/rallar-black-box/scripts/run-growth-proof.sh --minutes 75",
  "reason": "The ALM growth proof: 75 minutes of a 15-browser fleet, the churn recipes and a sampler on one local Postgres-backed stack, judged by the growth verdict. Too long and too heavy for any CI lane; run it on a quiet machine with no worktree edits during the run."
}
```

Diagnostic manifests live under
`apps/rallar-black-box/manifests/hetzner/diagnostic/` and are not part of the
green run order:

| Manifest                                                                | Agents | Purpose                                                                               |
| ----------------------------------------------------------------------- | -----: | ------------------------------------------------------------------------------------- |
| `diagnostic/barrier-health-2-agent.json`                                |      2 | Validates synchronized barrier orchestration before start.                            |
| `diagnostic/expected-failure-1-agent.json`                              |      1 | Intentionally fails to verify analyzer fix proposals and artifact capture.            |
| `diagnostic/rtc-realtime-2-agent-20hz-stress.json`                      |      2 | Strict 20 Hz realtime stress run for stream pacing and backlog diagnostics.           |
| `diagnostic/rtc-messages-all-peer-50-agent-30s-20hz-tree.json`          |     50 | 20 Hz all-peer multicast over a forced tree.                                          |
| `diagnostic/rtc-messages-{all-peer,principal}-50-agent-60m-*-tree.json` |     50 | 60-minute tree soaks at 5, 10, or 20 Hz.                                              |
| `diagnostic/rtc-convergence-{75,100}-agent.json`                        | 75/100 | Two coordinated realtime checks with the same layout and neighbours.                  |
| `diagnostic/rtc-messages-all-peer-{75,100}-agent-30s-5hz-tree.json`     | 75/100 | Every agent multicasts at 5 Hz over a forced tree. Requires rollout.                  |
| `diagnostic/matrix/*.json`                                              |  10–30 | Principal and all-peer tree matrix at 10/15/20/30 agents, 30 s or 5 min, 10 or 20 Hz. |
| `diagnostic/alm-conformance-{6,11}-agent-30s.json`                      |   6/11 | The ALM scale workload at six and eleven browsers, with the ALM diagnostic stream on. |

For these four large diagnostics choose **Run GitHub Free Distributed Recipe** with
`execution_mode=hetzner-control`, Chromium, registration enabled and a fresh room ID.
Use the full manifest path with one numeric size and the same `target_agent_count`.
Three agents per job require 25 simultaneous jobs at 75 or 34 at 100, plus the
operator. Use `max_parallel_jobs=39` only with available capacity. Confirm all three
Hetzner API replicas use PostgreSQL and the test controller is idle before dispatch.

Rehearse the same manifest and worker allocation with `execution_mode=github-provision`
before the live run. For 75 Chromium agents set `agents_per_job=3`,
`max_parallel_jobs=25`, `target_agent_count=75` and `install_playwright=false`.
Both modes always install the locked browser. The switch adds Linux package
installation when enabled. The rehearsal has no production environment and stops
after each runner launches Chromium, creates a local RTC data channel and closes
the browser. Check all 25 distinct probes succeeded on the intended commit and
that the jobs overlapped. This only tests runner setup. Keep the same settings for
the live run, changing the mode to `hetzner-control` with a fresh room. Reserve one
additional job slot for the operator. Stop the workers if a required shard fails.

Run convergence first with `rollout_control_plane=false` on a deployment supporting
layout barriers. Match `server_timing` to the deployed API because a mismatch
triggers a rollout even when `rollout_control_plane=false`. Each browser waits for a quiet accepted layout and all browsers
must agree on one connected reciprocal graph before each send. Every participant
must report `sent` for the first outbound peer result and receive at least one
matching message at each checkpoint. Distinct
topics prevent an opening receipt from satisfying the closing wait. The closing
check compares each browser's layout identity and selected peer set after at least
30 seconds. This bounded diagnostic cannot prove continuous availability or
exactly one receipt on every directed edge.

The multicast runs use `messages.rtc` and require an approved API and controller
rollout to set the mesh threshold to 76 or 101. Even `preserve-public-settings`
restarts services and can interrupt existing workers. Record and restore the previous
topology settings after the experiment. Each agent sends 150 frames. The 90% receive
threshold is 9,990 of 11,100 messages at 75 or 13,365 of 14,850 at 100.

The ALM scale manifests share one recipe builder and differ in the connect's
`almDiagnostics` flag. The canonical 15/30/50-agent manifests (19–21) connect
with it off: no scale assertion reads the `rallar.browser.alm.*` topics, and at
50 agents that stream was measured at about 9,000 events per second, 94 % of the
harness events, with 75 % of events reaching the control server more than a second
late and 13 agents' recipe results lost. The congestion, hand-off refusal and
ordering-track counters the assertions and samplers read are counted before the
flag, so they hold with the stream off. The 6- and 11-browser diagnostic
checkpoints keep it on, for the per-message inbound and ACK evidence a diagnosis
needs. The flag also takes `"admissions"`, which records a page's inbound admission
rows and no other ALM row; no checked-in manifest states it.

Regenerate or verify the checked-in JSON from the TypeScript catalog:

```sh
npx tsx apps/rallar-black-box/scripts/write-hetzner-distributed-manifests.ts
npx tsx apps/rallar-black-box/scripts/write-hetzner-distributed-manifests.ts --check
```

The manifests use inline recipes so the control server can load them during
staging without relying on SPA state. Every checked-in manifest declares
`applicationId=rallar-server`, `workspaceId=default`, and
`groupId=hetzner-headless-room`. That `groupId` is a template: with a blank
`room_id` (the workflow default) and `agent_source=hetzner`, the runner
materializes a copy whose group is a deterministic `hetzner-run-<sha256>` id
unique to the workflow run attempt, so spawned runs never share a room. A
non-empty `room_id` pins an explicit stable group; `external` and `mixed` runs
and the `prepare` phase keep the manifest group.

A manifest of several rooms (34 is the only one) gives the ids of the rooms after
its `group` in `metadata.furtherRooms`. All its rooms share the group's
application and workspace, and each recipe names exactly one of them. The
materialized copy names the second room `<group id>-2`, the third
`<group id>-3` and so on, and writes these ids back into `metadata.furtherRooms`,
where the verdict reads them. A run that keeps the manifest group keeps the
authored ids of all rooms. The runner refuses a manifest with a recipe in no
declared room or in more than one, a declared room without a recipe, a room
declared twice, or a list that is not an array of one room id or more. A manifest
of one room has no `metadata.furtherRooms`. Every agent still registers with the
control server under the manifest's `group`, whatever room its recipe is in.

Give each run of such a manifest a `room_id` that is not another run's with `-2`
to `-5` after it: `stretch-<date>-a` and `stretch-<date>-b`, not `stretch` and
`stretch-2`. The second run would otherwise meet the first run's full room and
fail. The default `room_id` of the GitHub workflow is one fixed room, so two runs
need their own.

The checked-in Hetzner manifests are generated from shared-test recipe builders
and shared distributed-run manifest contracts, and write every author setting
explicitly (a disabled barrier is `{ "enabled": false }`, empty variables and
assignments are `{}` and `[]`). Regenerate them instead of editing the JSON. If a
manifest fails validation in
remote browser agents, check `packages/shared-test/rallar-bb-test/schema.ts`,
`control-protocol.ts`, and the generated manifest JSON together; these must
agree before dispatching on `main`.

## A Manifest That Names Its Agents' Principals

Manifest 25 grants agents by principal (`{principal:controller-02}`), which exists only once the agent's user does. The
runner's step `Read agent principals` registers those users, or signs them in when they exist, before it materializes the
manifest. Start such a manifest with `github-free-distributed-recipe.yml` in `hetzner-control` mode; with
`agent_source=hetzner` or `mixed` it is refused before anything reaches a host. The API must know the manifest's granted
topic: `02-deploy-controller.sh` and `08-rollout-controller.sh` declare it, so an API last rolled out before that change
needs a rollout (`rollout_control_plane=true`). `GET /api/config` then lists `room.publication-workload.granted`.

If the step says that a user exists but its login got HTTP 401, that room's users have another password: use another
`room_id`.

## Dispatching Runs

Recommended first run after the manifests are merged to `main`, or whenever the
controller VM should be redeployed from the selected ref:

```sh
scripts/hosted-rallar/dispatch-distributed-recipe.sh \
  apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json \
  --ref main
```

The workflow input and the dispatch helper both default
`register_before_login=true` so first-run disposable users are created; a direct
`gh workflow run` that left the input at its former `false` default failed with
a 401 at the first login. Controller rollouts now preserve those users. Override
with `--register-before-login false` (or
`-f register_before_login=false`) when the target API already has
persistent pre-provisioned users; those runs keep signing every agent in as the
shared `RALLAR_BLACK_BOX_USERNAME`. With registration on, each hosted agent
registers and signs in as its own user with the shared password, as the
all-local lifecycle and the GitHub Free job do, because every WebSocket connect
of one shared principal fans out a full snapshot to all of that principal's
sessions on the serial AppInbox and stalls a 15-agent room join. The user is
named after the agent id and the run's room: `controller-01-<digest>`,
`controller-02-<digest>`, ..., where the digest is the first twelve hex digits
of the room id's SHA-256. Member rows never expire and a connect lists every
group its user is a member of, so a user shared by runs in different rooms
would carry each earlier room into every later connect. A default dispatch has
a room of its own and therefore users no earlier run used; a run that reuses a
room with `--room-id` reuses that room's users, so a stable room's roster does
not grow with each run. Only a spawned run (`agent_source=hetzner`) with a
blank `room_id` gets a room of its own: mixed and external runs keep the
manifest's room, and `hetzner-headless-browsers.yml` defaults to
`hetzner-headless-room`, so their agents sign in as that room's users every
time. Each run in a new room leaves its users in the kept store, one per
agent; nothing removes them. Agent ids stay `controller-NN`. The
`RALLAR_BLACK_BOX_USERNAME` secret remains the operator credential for the
controller smoke and other operator phases. The ALM scale recipes (19–21 and
their diagnostic checkpoints) sign in as their first step, a read of the
workspace's `clients` collection (the session's own client snapshot, one point
read under strict state reads) under the 45-second setup allowance, because a
cohort's registrations serialize on the API and must not consume the group
requests' allowance (5 seconds plus 250 ms per participant, capped by the setup
allowance).
Only the director writes the group: it creates it under the default replanning,
which plans once after the stream of joins (a 2-second replanning cap was tried
and refuted hosted: every acceptance queued behind the joins and was superseded),
joins it, connects without an RTC readiness wait, and appoints itself before the
`group-created` barrier releases the players. The first layout with peers is therefore already
rooted at the director and no rebuild follows the appointment; its stable-layout
wait gates its traffic instead. The wait also reads the formation view once the layout has settled, and
waits a reshape the gate holds out, up to 60 s longer. Each player joins the open group inside its
`rtc.connect` room join, under the whole setup allowance; a player's connect
and its RTC readiness wait each get the setup allowance plus 650 ms per participant,
because the hosted lane admits about 1.5 joining players per second at 50 members. The runtime
waits for readiness only after the connect's own timeout, so the `connected` barrier covers both,
one after the other. A `director.status`
with `refresh: true` refreshes the one room under one deadline (its cached group
read and the topology read-through) instead of listing every client and group of
the workspace.

Headless agents on the controller VM register and log in from one IP. The API
default of 20 registrations and 30 logins per IP per minute refuses cohorts
above 20 agents, so `02-deploy-controller.sh` sets
`RALLAR_REGISTRATION_IP_RATE_LIMIT` and `RALLAR_LOGIN_IP_RATE_LIMIT` to 200 in
`/etc/rallar/api-v1.env`, and `08-rollout-controller.sh` keeps them; a
controller deployed before that change needs a redeploy. A refused sign-in
fails an `operator-spa` agent at start with the refusal text; the default
`headless` entry registers at the recipe's first connection, where a refused
registration still reports the following login's 401.

For faster iteration after a successful deploy of the same ref, skip the rollout
and the Playwright install:

```sh
scripts/hosted-rallar/dispatch-distributed-recipe.sh \
  apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json \
  --ref main \
  --fast
```

If a fast run reports a missing Playwright browser executable, repair the
browser cache once without redeploying the apps:

```sh
scripts/hosted-rallar/dispatch-distributed-recipe.sh \
  apps/rallar-black-box/manifests/hetzner/01-health-2-agent.json \
  --ref main \
  --rollout-before-run false \
  --install-playwright true \
  --register-before-login true
```

The remote installer stages the selected browser under
`/var/lib/rallar-playwright/versions/<playwright-version>-<browser>-<lockfile-sha>`
(root `RALLAR_PLAYWRIGHT_ROOT`), verifies it, and switches the
`/var/lib/rallar-playwright/active` link that headless workers read through
`PLAYWRIGHT_BROWSERS_PATH`. It removes a stale Playwright `__dirlock` only when
no active installer process is running and the lock is older than
`RALLAR_PLAYWRIGHT_LOCK_STALE_SECONDS` seconds (`600` by default). After that
repair succeeds, use `--fast` again.

The helper derives `agent_count`, `application_id`, and `workspace_id` from the
manifest and sends `room_id` only when `--room-id <id>` is supplied, so each
spawned run is isolated by default. It creates a sanitized run id from the
manifest file name plus a UTC timestamp (or `--run-id`), uses the manifest's
`metadata.recommendedTerminalTimeoutSeconds` unless
`--terminal-timeout-seconds` is given, and calls
`gh workflow run`. It preflights the required repository or `production`
environment secrets and refuses diagnostic manifests unless `--allow-diagnostic`
is supplied. The `--fast` flag maps to `rollout_before_run=false`,
`install_playwright=false`, `wait_for_agents=true`,
and `ready_timeout_seconds=60`; it skips setup, not the run, so the manifest's
recommended terminal timeout still bounds it, and `terminal_timeout_seconds=180`
applies only to a manifest that recommends none. The helper also
defaults `register_before_login=true` and `stop_after_run=true`. Passing only
`rollout_before_run=false` does not skip Playwright unless
`install_playwright=false` is also supplied. Pass `--keep-headless` only when
you intentionally want to leave browser processes running after artifact capture
for live debugging or back-to-back warm experiments.

Before it dispatches, the helper prints whether the run restarts the API, from
the rule the runner itself uses
(`scripts/hosted-rallar/controller/rallar-api-rollout-cause.sh`, read from your
checkout; the run uses the one at `--ref`):

- `WILL`: `rollout_before_run` is true. A rollout stops and starts every replica.
- `MAY`: it is false (`--fast`), and the run still rolls the API out unless the
  API already runs with the requested server timing. Only the host knows that.
  `Deploy Hetzner Controller` with `action=inspect` shows its
  `RALLAR_TIMING_LOGS`, which a run queued before yours can still change.
- `WILL NOT`: `--operator-phase run`. The run uses the build and server timing
  the API already has. It fails when the deployed commit is not the ref's as the
  host last fetched it, so it does not notice a branch that has moved since.

A rollback started on GitHub, from `main` with an older commit as `ref`, runs that
commit's controller scripts, but the rule is always the workflow's own, so it also
works for a commit from before the rule. An API rolled back to a commit from before
`room.publication-workload.granted` was declared no longer declares it.

`--dry-run` prints that and every input it would send, and calls no `gh`: it
dispatches nothing and does not check the secrets.

The GitHub Free workflow has the same rule in its prepare job:
`rollout_control_plane` `true` or `preserve-public-settings` restarts the API,
`false` may, and no input rules it out. The helper cannot dispatch that workflow.

Pass `--server-timing` to attribute where a run's time goes on the server. It
sends `server_timing=true`, the run rolls the API out with its timing and
AppInbox phase timing logs on, and the operation artifact's `api-journal.log`
then carries the run's own HTTP requests and AppInbox phases. The flag is sent
only when given, so the helper still dispatches a ref whose workflow has no such
input. The next run without it rolls the API out uninstrumented again.

The distributed recipe runner sends control-server admin API calls to the
`control_http_url` input (default `https://control.rallar.intactss.com`)
because distributed-run creation requires TLS; `control_url` (default
`wss://control.rallar.intactss.com/control`) is the agents' control WebSocket.

Manual full-rollout equivalent:

```sh
gh workflow run hetzner-distributed-recipe.yml \
  --ref main \
  -f manifest_path=apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json \
  -f agent_count=2 \
  -f application_id=rallar-server \
  -f workspace_id=default \
  -f register_before_login=true \
  -f ref=main \
  -f stop_after_run=true \
  -f rollout_before_run=true
```

Manual fast-iteration equivalent:

```sh
gh workflow run hetzner-distributed-recipe.yml \
  --ref main \
  -f manifest_path=apps/rallar-black-box/manifests/hetzner/03-rtc-smoke-2-agent.json \
  -f agent_count=2 \
  -f application_id=rallar-server \
  -f workspace_id=default \
  -f register_before_login=true \
  -f ref=main \
  -f rollout_before_run=false \
  -f install_playwright=false \
  -f wait_for_agents=true \
  -f ready_timeout_seconds=60 \
  -f stop_after_run=true
```

Leave `terminal_timeout_seconds` out so the workflow takes the manifest's
`metadata.recommendedTerminalTimeoutSeconds`.

The rollout records `/var/lib/rallar-black-box-control/deployment-readiness.json`
(deployed commit, `package-lock.json` sha256, Playwright version, browser
engine and path, operating system, and service health), and `run`-phase jobs
reject a stale record. Rollout itself still redeploys fully; recording an SPA
build hash and a service config hash would let it repair only stale pieces.

Required production secrets:

```text
HETZNER_HOST
HETZNER_USER
HETZNER_SSH_PRIVATE_KEY
HETZNER_KNOWN_HOSTS
RALLAR_BLACK_BOX_USERNAME
RALLAR_BLACK_BOX_PASSWORD
RALLAR_BLACK_BOX_INVITATION_CODE   # docs/hosted-accounts.md
```

For the control server, also:

```text
RALLAR_BLACK_BOX_CONTROL_READ_TOKEN   # its admin token, for reading runs and issuing the agents' run tokens
```

### What a run of manifest 07 or 09 changes on the live API

Both set a topology key, so the run rolls the API out. Read from the scripts and from the logs of two runs (43382453664 of
2026-11-13 and 51073243189 of 2026-12-22):

- **The API is down for about 8 seconds.** All three replicas stop at once, the page is published, the migrations run and the
  replicas start again. Every WebSocket session drops and reconnects.
- **`RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE` becomes 51** and the other three topology keys are removed. While it is 51, every room of
  16 to 50 active sessions on that API is planned as a tree where it would have been a mesh. Smaller rooms do not change. Not
  verified: whether a live room reaches 16 sessions.
- **The key stays until the next rollout.** What clears it: a push to `main` that rolls the API out; `Deploy Hetzner Controller`
  with `apply_topology` true and the four values empty; or a run of a small manifest without a topology key, such as 01. Each is
  another restart. A push that changes no code of the API leaves the key.
- **50 users and one group stay in the store.** Give the run a `room_id` of its own: with it the run users are new ones.

## Remote Execution

The workflow materializes the manifest on the runner
(`scripts/hosted-rallar/actions/materialize-hetzner-run-manifest.mjs`), copies
`scripts/hosted-rallar/controller` and the materialized manifest to the VM, then
runs:

```text
10-stop-headless-workers.sh    # before rollout and before starting hetzner/mixed agents
08-rollout-controller.sh       # rollout_before_run=true and operator_phase is not run
09-start-headless-workers.sh   # agent_source=hetzner or mixed: starts N browser agents
16-wait-for-control-agents.sh  # agent_source=external or mixed, when wait_for_agents=true
14-run-distributed-recipe.sh   # creates, stages, starts, polls, exports
```

`operator_phase=prepare` stops after the rollout. It first asks the control server
to resolve the run's targets (`POST /distributed-runs/resolve-targets`), which
decodes the manifest as creating the run does and creates nothing. When the control
server refuses the manifest or does not answer, the phase fails with that answer in
the log and the stage `manifest-acceptance`, before any agent starts. Agents that are
not connected yet do not fail it. Then the phase writes the marker
`/tmp/rallar-distributed-prepare-<distributedRunId>.json`; it runs no recipe and
uploads no distributed artifacts. The control server is on a host of its own, which
this rollout does not touch: when it does not know a property of the manifest, it runs
an older build than the run and needs its own rollout (role `control`).

The check covers the manifest the `prepare` phase was given. A `full` run has no such
phase, the supported-manifests workflow prepares once with its first manifest, and a
run id that is already in use is refused only when the run is created.

`operator_phase=run` skips rollout, checks
`/var/lib/rallar-black-box-control/deployment-readiness.json` against the ref
for non-external agents, and checks the prepare marker when the manifest sets
`metadata.rtcTopologyEnv`. Outside the `run` phase such a manifest requires
`rollout_before_run=true`.

The workflow sets `RALLAR_DISTRIBUTED_CONTROL_RUN_ID` to the same value as
`RALLAR_BLACK_BOX_RUN_ID` so the distributed run targets the control run where
the headless browser agents registered.

## Artifacts

The remote runner writes:

```text
/tmp/rallar-distributed-runs/<distributedRunId>/
```

The GitHub workflow uploads that directory as
`hetzner-distributed-<distributedRunId>`, then writes analyzer output under
`analysis/` and uploads it separately as
`hetzner-distributed-analysis-<distributedRunId>`. The summary, fix proposal,
and performance report are appended to the GitHub Actions step summary when
artifacts were copied. Every run, including `prepare` and runs that fail before
a recipe starts, also uploads `hetzner-operation-<distributedRunId>` with
`operation-report.json`, `summary.md`, and a sanitized `evidence.log`. Read it
first: when its `recipeStarted` is `false`, a missing distributed artifact is
expected.

Important files:

```text
runner-summary.json
api-host-figures.json         # api replica builds and memory, and store row counts
api-replica-fault.json        # manifests with metadata.apiReplicaFault, when the stop was tried
distributed-run.json
distributed-artifact-bundle.json
manifest.json
control-run.json
report.json
results.jsonl
events.jsonl
failures.json
fleet-report.json
fleet-report-artifact-bundle.json
fleet-report-summary.md
analysis/analysis.json
analysis/summary.md
analysis/fix-proposal.md      # failed runs
analysis/performance.md       # whenever control-run.json was analyzed, passed or failed
analysis/publication-workload-verdict.json   # manifests of the publication workload family
analysis/publication-workload-verdict.md     # the same, for a reader
analysis/publication-workload-figures.json   # the same family, where its evidence is whole
```

`results.jsonl` and `events.jsonl` are the control server's recorder files, whole. Its
`RALLAR_BLACK_BOX_RUNTIME_RETAIN_*` limits trim only what it holds in memory, and so
`control-run.json` and the artifact bundles.

`api-host-figures.json` is written on the api host by `19-record-api-host-figures.sh`, which
`14-run-distributed-recipe.sh` starts just before it creates the run and ends once the run's final
state is known. It states figures only and judges nothing:

| Field                                                        | Meaning                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `schemaVersion`                                              | `1`                                                                                                                                                                                                                                                                                  |
| `startedAtEpochMs`, `endedAtEpochMs`                         | When the recorder started and ended, on the api host's clock, as every time in the file. No end: the recorder was killed, or the file was copied while it ran                                                                                                                        |
| `endedBy`                                                    | `run-ended`; `runner-gone`: the runner's script was gone; `output-gone`: nobody read the output any more, as after a lost connection; `sample-limit`: 1,440 samples, two hours; `not-an-api-host`; `null` with no end                                                                |
| `sampleIntervalSeconds`                                      | The pause between two samples, 5                                                                                                                                                                                                                                                     |
| `replicaBuilds`                                              | By unit name, the commit id each API replica states as its build (`GET /api/time` on its own port), read once, as the recorder starts. `null`: the replica states no build. Absent in an older file                                                                                  |
| `replicaMemory.samples[]`                                    | `atEpochMs`, and in `replicas`, by unit name, one reading for each API replica                                                                                                                                                                                                       |
| `processId`, `residentKiB`                                   | The unit's main process and its resident memory (`VmRSS`), in KiB. Both `null`: the unit had no process, as while a replica is stopped. Another `processId` than before: the replica was restarted                                                                                   |
| `storeRows.before`, `storeRows.after`                        | `atEpochMs`, and the rows of one moment: `tableRows`, by table name (below), and `authUserRows` and `groupRows`, the parts of `runtime_state_store` the `inspect` action prints under the same names. `before` is taken as the run is created, when its agents are already connected |
| `notRecorded`, in place of a build, reading, count or memory | The figure could not be read; the text says why                                                                                                                                                                                                                                      |

`tableRows` counts the tables a run adds rows to and leaves them in, so that two runs can be compared at a
similar store size: `runtime_state_store`, `resource_inbox` (the inbox and every outbox, the ALM work rows
included), `resource_inbox_results`, `client_state_events`, `group_state_events` and
`rtc_topology_delivery_log`. Not counted: the topology streams and replay cursors, whose number follows the API
processes and not the run, and the app data and CRDT tables, which no checked-in Hetzner manifest writes.

A count that was cut off has a `notRecorded` that begins "the row count was cut off" and names the limit:
2 s of waiting for a lock (another session holds a table, as a migration does), 15 s in the database server
for the first count and 8 s for the last (the store is too large or too slow to count), or a second more
without any answer. The first two limits are the
database server's own, so no query of the recorder is left there after it. Compare such a run with no other
by store size. A run that ends during the first count is not counted again, and its `after` says so.

The run waits for the recorder at its end: 1 to 3 s on the hosted store, about 13 s at worst, when neither
systemd nor the database server answers. A run that ends during the first count waits for it, 17 s at most, and
2 s more if no replica answers for its build.
The first memory sample and the file itself come after the first count, so a recorder killed before then leaves none.

A recorder that fails never fails the run. The run's log says "The api host figures were not recorded" when
there is no file, and "The api host figures end before the run did" when the file could not be written any
more, as on a full disk; it then holds the figures up to that moment, with no end.

When the control server rejects the create request, the runner never gets a
distributed run: the folder holds `control-post-create-error.json` (the response
body, when there was one), `control-post-error-metadata.json` (method, path,
HTTP and curl status, exit code), `runner-summary.json` and `manifest.json`, and
no `distributed-run.json`. The analyzer recognises that folder as a control
request failure and writes `analysis/analysis.json`, `analysis/summary.md` and
`analysis/fix-proposal.md` naming the failed request, its status and the error
body. It writes no `performance.md`, because no run exists to measure.

`Unexpected property` in that error usually means that the control server's build is
older than the manifest. `build.id` in its `/health` names the build; the workflow
**Deploy Hetzner Control Server** updates it.

## Failure Handling

The recipe step is allowed to fail while the workflow continues long enough to
copy artifacts and run analysis. The final workflow step fails the job if the
distributed run did not pass.

A manifest of the publication workload family (25 to 37) is judged once more, by the
`Judge publication workload run` step. Its recipes pass a subscriber that got 95 % of the
frames; the step fails the job unless every admitted frame reached every subscriber
exactly once or is proven overtaken by a newer one, and also when the artifacts are
missing or cut. The proof needs subscribers that connect with `almDiagnostics` `true` or
`"admissions"`: manifests 26 to 37 state `"admissions"`; 25 states `false`, so every missing
frame fails it. A run that itself failed is judged failed, with what its logs lack so far
and who was not compared. A run that has not ended is unusable evidence.
A run of manifest 32 or 33 also fails if a session the stop dropped is not back in time or the
replica did not come back. It is void, to be run again, if the stop was not made as planned, has no record or dropped
none. Artifacts that cannot be read are no void run: fetch them again and judge again.
With no verdict written, the step exits 2 and the reason is in its log. Read
`analysis/publication-workload-verdict.md`, which is in the step summary too. "The verdict" in
`packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md` states the rule.

For failed runs, start with:

```text
analysis/fix-proposal.md
analysis/analysis.json
```

The proposal reports the likely cause, affected agents or regions, first useful
evidence, minimal fix area, and a focused verification command.

Malformed optional artifacts and malformed JSONL rows are reported as parse
warnings in `analysis/analysis.json` and `analysis/summary.md`. A missing
`manifest.json` is a warning too: the analysis still runs, but no artifact
bundle is formed.

`distributed-run.json` must match the control server's snapshot contract. When
it is missing, empty, not JSON, or missing a field the control server always
writes (for example `createdAtEpochMs` or a rollup counter), the analyzer prints
the rejection naming the file and the field, writes no analysis files, and exits
with status 1. The one exception is the failed control request folder described
above.

The runner exports `control-run.json` only when it has a control run id and its
GET succeeds, so the analyzer treats that file as optional evidence. When it is
missing or does not match the control run snapshot contract, the analysis still
runs: a parse warning names the file, `analysis/summary.md` says that performance
and the SPA report and verdict were not analyzed, and `analysis.json` omits
`performance` and `spa` (and, without a fleet report, the agent count). No
`performance.md` is written, and where the failure focus would use the SPA
report it explains the first failure `distributed-run.json` records.

When `control-run.json` holds no results or events, `results.jsonl` and
`events.jsonl` rows that name their agent, command and outcome stand in for
them; the analysis never invents command links or placeholder identities from
those rows. A row that cannot stand in is a parse warning naming its line and
the missing field.

## Success Handling

For passed runs, start with:

```text
analysis/performance.md
analysis/analysis.json
```

Review pass rate, run duration, command p50/p95/max, reconnect count,
diagnostic count, exported event count, agent-reported event count, and
stale/missing/flaky agent counts. If no baseline exists, treat the first clean
run as the baseline.

For realtime manifests, also review the stream timing section: stream count,
completed/planned frames, attempted frames, failed frames, dropped frames,
backpressure count, p50/p95/p99/max stream send duration, achieved Hz, and
slowest stream agents. These manifests use one bounded `rtc.stream` command per
agent instead of expanding the realtime traffic into many sequential `rtc.send`
commands, so stream frame metrics are the primary performance baseline. The
backpressure count counts frames a carrier refused at admission for its own rate
limit or open circuit (`rate-limited`, `circuit-open`), not channel
backpressure: a carrier at its high watermark refuses an ALM send `congested`
or holds it `not-ready`, which the agent's `stats.rallar.congestion` counters
read. The same block counts the refused hand-offs per reason (`rateLimited`,
`circuitOpen`) and the most bytes an RTC data channel held queued at a
submission (`queuedBytesHighWater`).

## SPA Review

Download the raw distributed artifact from GitHub Actions and import its JSON
and JSONL files in the `rallar-black-box` Runs panel with `Import CI artifact`.
The SPA uses the same analysis core as the CLI and rejects the same
non-conforming folders; a failed control request folder has no run to import,
so read its `analysis/fix-proposal.md` instead. For a valid run it shows the verdict,
likely cause, next action, minimal fix area, evidence file, warnings, and
performance baseline beside the live distributed run monitor. Imported stream
runs show stream frames, p50/p95/p99 stream send duration, drops, backpressure
(admission refusals), achieved Hz, and slowest stream agent rows in the Performance Health band.
