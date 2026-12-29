# ALM 1.0: the hosted proof chain, prepared for a go-ahead

Prepared on 2026-12-22 under the maintainer's ruling of that day ("Prepare, ask me again (Recommended)"), as the
orchestrating session relayed it. That ruling and the seven that followed the same day are D1144; section 11 says
what each changed here and what has been built since. It covers
rows 12, 13, 14 and 17 of the 2026-12-18 table in
[alm-v1-production-readiness.md](alm-v1-production-readiness.md). The session that wrote it started no hosted run,
dispatched no workflow, created or changed no secret, and spent nothing.

Every statement carries one of three marks:

- **ran**: a command this session ran, with its result. GitHub facts were read over the REST API.
- **read**: a repository file, cited.
- **not verified**: stated by a document or inferred, and no run or file settles it.

This document is deleted by the pull request that finishes the hosted chain (`plans/README.md`).

## 1. What changed in the picture

Four findings change what the go-ahead is about.

1. **A hosted run buys no machine.** The fleet is three fixed Hetzner servers, `api` in fsn1, `control` and `games` in
   hel1 (read: `scripts/hosted-rallar/controller/README.md`, "Server Roles and DNS"). No workflow or script creates or
   deletes a server (ran: a search of `.github` and `scripts` for `hcloud`, `api.hetzner.cloud`, `terraform` and
   `HCLOUD` returns nothing). The repository is public (ran: `gh api repos/intact-software-systems/ar-eye-hunter`
   returns `private: false`), and standard GitHub-hosted runners are not billed for a public repository (read:
   `docs/github-actions-black-box-headless-runbook.md:115`). The money cost of the rung is therefore, as an estimate, about zero beyond
   the fleet's monthly price, which is paid whether or not a run happens. Section 5 gives the figures and what is
   unknown.
2. **The first rung as ruled does not need the host secret.** The campaign document rules the rung's agent source as
   `hetzner-control` mode, browsers on GitHub-hosted runners (read:
   `playground/alm/alm-first-hosted-campaign-targets.md:25-32` and `:66`). In that mode no browser runs on the api
   host (section 2.1). The secret is needed only for runs whose agents are the Hetzner worker service
   (`agent_source` `hetzner` or `mixed`).
3. **The secret alone would move nothing.** No per-role secret name exists, and the workflows would have to be split
   over two hosts before a worker starts anywhere but the api host (section 2.1).
4. **Two of the chain's pieces are not whole**: the hosted step that stops one API replica, of which only the script
   exists (11.1), and the recorders of "measured capacity", of which the API replicas' memory, the store's row counts and
   the delivered ages are built (section 6). The rung's manifests are built (11.2). What manifest 25 needs is built too,
   and no hosted run has proven it (3.1).

## 2. Row 12: hosted prerequisites

### 2.1 The host secret

**Which secret.** None is defined. Every workflow reads the same four Hetzner secrets of the `production` environment:
`HETZNER_HOST`, `HETZNER_USER`, `HETZNER_KNOWN_HOSTS` and `HETZNER_SSH_PRIVATE_KEY` (read; ran: a search for any other
`HETZNER_*HOST*` name finds only prose in `plans/active/deno-to-bun-validation.md:271`, "per-role `HETZNER_HOST_*`
secrets ... a separate follow-up PR").

| Workflow                                               | Where it reads them                                                                          |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `hetzner-distributed-recipe-runner.yml` (job `run`)    | key and known hosts `:370-378`; host and user `:390-412`, `:526-544`, `:757-791`, `:975-979` |
| `hetzner-headless-browsers.yml` (job `manage`)         | `:180-213`, `:368-383`                                                                       |
| `deploy-hetzner-controller.yml` (job `deploy`)         | `:114-129`, `:149-338`                                                                       |
| `github-free-distributed-recipe.yml` (job `mixed-rtc`) | `:237-253`; its `prepare-hetzner` and `operator` jobs call the runner                        |
| `hetzner-supported-distributed-manifests.yml`          | calls the runner with `secrets: inherit`                                                     |

`scripts/hosted-rallar/dispatch-distributed-recipe.sh:25-32` checks those four and the two black-box credentials, and
`packages/tests/hetzner/distributed-recipe-workflow.test.ts:257` pins them.

**What a second host secret would grant.** SSH as `HETZNER_USER` to the control server, root in effect (read:
`09-start-headless-workers.sh:4` requires root; the runner links into `/usr/local/bin` without `sudo` at `:409`), to
every workflow above that is taught to use it.

**Why a secret alone is not enough** (read):

- No workflow sets `RALLAR_CONTROLLER_ROLE`, so every script runs as `api` (`rallar-controller-role.sh:54`).
- The runner's one SSH session mixes work that belongs on the api host (the rollout `08`, reading
  `/etc/rallar/api-v1.env` at `:583-595`, the journal export `17` at `:694-699`) with worker work (`09` and `10` at
  `:722-737`, and the `Stop headless browsers` step at `:971-980`). Moving the workers means splitting those steps
  over two hosts and copying the scripts and the run environment to the second (`:386-412`, `:522-531`).
- The control host needs its own rollout at the run's ref, as role `control`, before a worker can start there:
  `09` needs a checkout that holds `apps/rallar-black-box` (`:229-232`), and `08` updates the checkout and runs
  `npm ci` under either role (`:549-563`). Since #1417 (2026-12-26, D1371) **Deploy Hetzner Control Server** does that rollout, started by hand.
- `HETZNER_KNOWN_HOSTS` is written from one secret (`:378`), so it needs the control host's key as a second line.
- Not verified: that the existing SSH key is authorised on the control host; what the run-phase readiness check
  (`:703-709`) reads on a control host, since the readiness stamp is written only under role `api` (`08:694-716`) while the inspect run of 2026-11-26
  prints `readiness.note: "deployment-readiness is a control-host marker"`.

**What the first rung needs instead: nothing.** In `hetzner-control` mode (read: `github-free-distributed-recipe.yml`):

- `prepare-hetzner` opens an SSH session to the api host, copies the scripts, rolls the API out if asked, writes the
  prepare marker and exits (runner `:678-690`).
- `github-agents` runs the browsers on `ubuntu-latest`, three agents a job by default (`:523-701`). It reads no
  Hetzner secret.
- `operator` opens a second SSH session in the `run` phase with `agent_source: external` (`:718-748`): no rollout,
  a poll for the agents (`16-wait-for-control-agents.sh`), then `14-run-distributed-recipe.sh`, which is bash, curl
  and jq: it creates, stages and starts the run on the control server, then reads the run's state once a second
  (`:322-356`) and exports the journals.
- Ran: the operator log of run 43382453664 shows `agent_source: external` and `rollout_before_run: false`.
- Not verified: how much CPU that one-a-second poll costs the api host. It is one curl and one jq a second.

**If the maintainer still wants the workers off the api host**, for `agent_source=hetzner` runs, the steps are:

1. In GitHub, Settings, Environments, `production`: add a secret for the control server's address (a name such as
   `HETZNER_HOST_CONTROL`; the name is chosen in the pull request that wires it, since none exists), and append the
   control server's host key line to `HETZNER_KNOWN_HOSTS` (the output of `ssh-keyscan` for that host, checked
   against the server's own key).
2. Confirm the public half of `HETZNER_SSH_PRIVATE_KEY` is in the control server's `authorized_keys` for
   `HETZNER_USER`.
3. A pull request then splits the runner and `hetzner-headless-browsers.yml` as described above, with its tests in
   `packages/tests/hetzner/`. It is not written: nothing can prove it without the secret and a hosted run.

No value of any secret belongs in a chat, a manifest, a workflow input or this file.

### 2.2 Whether the deployed API returns Metered ICE servers

- Read: `08-rollout-controller.sh:164` writes `RALLAR_ICE_MODE=local` into `api-v1.env`.
  `13-configure-metered-turn.sh:130-132` writes `RALLAR_ICE_MODE=metered` and the two Metered values into
  `/etc/rallar/api-v1.secrets.env`, which the unit loads second (`rallar-controller-role.sh:177-178`), so it wins.
- Read: `apps/api-v1/src/routes/ice-route.ts`. `GET /api/webrtc/ice` needs an auth session (`:70`). In `local` mode
  it returns `{ iceServers: [] }` (`:137-145`); in `metered` mode Metered's list (`:110-128`), or 502 when Metered
  refuses (`:93-95`).
- Ran: the log of Deploy Hetzner Controller run 45728329948 (2026-11-26, `main` at `e3f8af42d`, success). Its step
  `Sync optional Metered TURN secrets` logged "Metered TURN secrets installed", a line reached only when both
  `METERED_APP_NAME` and `METERED_API_KEY` are set (`deploy-hetzner-controller.yml:208-216`). So the secrets file was written on the api host on that date, and the
  rollout step followed it in the same run; that the replicas then ran in `metered` mode is an inference, not read.
- Ran: each API replica logs its configuration when it starts, and the rollout prints those lines. In the prepare
  job of the main-push run 51073243189 (2026-12-22, `main` at `6979daa`) all three replicas started at 13:49 UTC with
  `"iceMode":"metered"`, and `RALLAR_ICE_MODE` and `METERED_APP_NAME` among the environment overrides applied. So the
  deployed API runs in `metered` mode today.
- Not verified when this was written: that Metered accepts the key and returns servers. The runs of 2026-12-26 relayed traffic (section 10, item 2), so it does. Nothing hosted records the effective mode:
  the `inspect` action prints no ICE line (ran: the log of inspect run 45728678122 has no match for `RALLAR_ICE`,
  `metered` or `iceServers`), and no run artifact holds an ICE field. The two documents disagree:
  `docs/github-actions-black-box-headless-runbook.md:219` says "TURN is configured on the Hetzner plane", the campaign
  document's section 3 says it is not established.
- Refused here: listing the environment's secret names (403 from this session's network), and any request to the
  deployed API.

**The one command that settles it**, for the maintainer, with `U` and `P` any registered user's name and password in
the shell's environment:

```sh
T=$(curl -fsS -X POST -H 'content-type: application/json' \
  -d "{\"username\":\"$U\",\"password\":\"$P\"}" \
  "https://api.rallar.intactss.com/api/auth/login/requests/ice-check-$(date +%s)") &&
  curl -sS -w '\nstatus %{http_code}\n' -H "Authorization: Bearer $(jq -r .accessToken <<<"$T")" \
    -H "x-client-id: $(jq -r .clientId <<<"$T")" \
    https://api.rallar.intactss.com/api/webrtc/ice
```

It prints the answer's body and then its status. Status 200 with an empty `iceServers` means `local`; 200 with
entries means `metered` and working; 502 means `metered` with Metered refusing; 401 or 429 means the check itself
failed and says nothing about the mode. The
request shape is the black-box recipe's (`packages/shared-test/black-box-runner/tests/api-v1/api-v1-ice-config.json`).
It was not run.

### 2.3 How many agents one runner carries

From the run records (ran, `gh api`, job durations each rounded up to a minute and summed):

| Flow                                      | Runs read | Jobs | Agents a job | Wall time, median             | Job-minutes, median | Range of job-minutes |
| ----------------------------------------- | --------- | ---- | ------------ | ----------------------------- | ------------------- | -------------------- |
| GitHub Free, 50 agents, successful runs   | 81        | 20   | 3            | 7.2 min                       | 75                  | 58 to 389            |
| GitHub Free, 15 agents, successful runs   | 12        | 8    | 3            | 5.7 min                       | 23                  | 16 to 57             |
| Run Hetzner Distributed Recipe, successes | 47        | 1    | all on host  | 16.1 min, queue wait included | 6                   | 2 to 22              |

So three agents a job is proven 93 times on GitHub-hosted runners. Read: the planner allows up to 39 jobs
(`scripts/hosted-rallar/actions/plan-github-free-headless-matrix.mjs:3`) and puts no upper bound on agents a job; the
runbook says one runner carrying the API, the control server and the browsers together passes 6 agents and fails 15
(`docs/github-actions-black-box-headless-runbook.md:235-237`). No per-agent CPU or memory figure was on record.

The local measurement on this session's container is in section 2.5.

### 2.4 A hosted 15-agent delivery pass

Ran: 277 runs since 2026-09-26 classified by the manifest in each run's job log (59 older runs have expired logs).

- Manifests 10 to 15 and 23, the delivery manifests of 15 and 30 agents: **zero runs** in that range, and no
  document cites one. None is on record.
- The only 15-agent hosted manifest that ran is 19 (ALM conformance): 12 passes on GitHub Free, the last run
  41204413182 on 2026-10-31. Its latest run, 44748984466 on 2026-11-20, failed. On the Hetzner worker flow it failed
  19 of 19, last 44746293560 on 2026-11-20. Both runs of that day were on the branch
  `claude/hetzner-recipe-server-timing`, 17 and 18 commits ahead of #823, and both failed in the recipe itself (ran:
  each job log ends "Distributed recipe failed during recipe-execution"). Which step failed is in the runs'
  artifacts, which this network refuses, so the cause is not verified. The newest hosted 15-agent results are
  therefore red, on a branch, for a cause not read.
- Manifest 07: 16 runs, no success. The last is 43382453664 (2026-11-13, at `2a9077c11`): 2 of 49 receivers named
  under 570 of 600 frames. Manifest 09: 5 runs, no success. The last is 43383760956: 9 agents at 0.89 to 0.94 send
  success against 0.95. Before them, 43362135791 and 43363180415 failed in the connect at a 10 s timeout, fixed by
  #813.
- The cause the record gives for the two delivery failures is a layout re-plan landing inside the stream in a
  browser without make-before-break routing (campaign document, section 4). The fix, D644 and D645, is #823, merged
  on 2026-11-15 as `6c603eba62`, an ancestor of `main` (ran: the compare shows `main` 351 ahead, 0 behind). Its code:
  `resolveRtcRoomRoutingEdges` in `packages/shared/multicast/room-authority/resolve-rtc-room-routing-edges.ts`, and
  `rtcReplacedLayoutOverlapMs`.
- Neither manifest has run since 2026-11-13, so the fix has no hosted read and the two approved guidance runs are not
  on record.

### 2.5 The local measurement

All of this ran on this session's container: 4 vCPUs (Intel Xeon at 2.10 GHz), 16 GiB, with the in-memory API, the
control server and a production build of the headless page on the same machine. These are local figures, not hosted
ones. The container holds an older Chromium build (revision 1243, where 1254 is expected) than the repository's Playwright expects, so the worker ran on
that build. CPU is percent of one core over the worker's whole process tree; memory is proportional set size (PSS),
which counts Chromium's shared pages once.

| Agents | Phase                                             | Worker CPU | CPU an agent | Worker memory, mean | Memory an agent | Result                 |
| ------ | ------------------------------------------------- | ---------- | ------------ | ------------------- | --------------- | ---------------------- |
| 1      | idle, connected, 60 s                             | 0.6 %      | 0.6 %        | 351 MiB             | 351 MiB         |                        |
| 3      | idle, 60 s                                        | 1.0 %      | 0.3 %        | 410 MiB             | 137 MiB         |                        |
| 6      | idle, 60 s                                        | 1.9 %      | 0.3 %        | 524 MiB             | 87 MiB          |                        |
| 15     | idle, 60 s                                        | 3.7 %      | 0.25 %       | 804 MiB             | 54 MiB          |                        |
| 3      | one publisher at 2 Hz, 90 s, busiest window       | 22 %       | 7.3 %        | 560 MiB             | 187 MiB         | passed, 3 of 3         |
| 6      | one publisher at 2 Hz, 90 s, busiest window       | 44 %       | 7.3 %        | 726 MiB             | 121 MiB         | passed, 6 of 6         |
| 15     | one publisher at 2 Hz, 90 s, busiest window       | 106 %      | 7.1 %        | 1,523 MiB           | 102 MiB         | passed, 15 of 15       |
| 15     | manifest 10, one publisher at 20 Hz, busiest 30 s | 344 %      | 22.9 %       | 1,772 MiB           | 118 MiB         | passed, 15 of 15       |
| 15     | manifest 19, ALM conformance, whole run           | 72 %       | 4.8 %        | 1,254 MiB           | 84 MiB          | passed, 231 assertions |

The 2 Hz runs are manifest 23's shape, the rung's own load, from the same generator with the length cut from 78
minutes to 90 s and nothing else changed but what follows from the length.

What the figures say:

- An idle agent costs about a quarter of a percent of a core and about 32 MiB beyond a fixed 320 MiB.
- At the rung's load an agent costs about 7 % of a core and about 100 to 190 MiB. Fifteen agents used one core and
  1.5 GiB.
- At 20 Hz fifteen agents filled the machine (the worker at 344 % of 400 %, beside the API and the control server),
  so 22.9 % an agent is a floor, not a clean cost.
- Memory is not the limit at these sizes.

What they license, as an estimate only: on a 4-vCPU runner as fast as this one, with the API and the control server
elsewhere, linear scaling and a 70 % CPU ceiling, about 40 agents at the rung's load and about 12 at 20 Hz. Three
agents a job, the plan on record, is far inside both. They license nothing about a GitHub runner's own CPU, hosted
latency or delivery, the cost of connections across the internet or through TURN, or memory over a long run (memory
rose during every run, and the longest was 90 s).

The runbook's statement that one 4-vCPU runner fails the 15-agent window with everything on it was not reproduced:
manifest 19 passed here once at 15 agents. That is one run on a different page build and driver, so it does not show
the statement wrong for a GitHub runner.

## 3. Row 13: the hosted runs

All use `Run GitHub Free Distributed Recipe` (`github-free-distributed-recipe.yml`) in `hetzner-control` mode at
`main`'s head. Machines: the api and control servers, and GitHub-hosted runners for the browsers. The workflow group
`hetzner-production-distributed-recipe` queues each behind any other distributed run.

| # | Run                                | Inputs                                                                   | Runners | Expected length              | A pass proves                                                          | Ready to dispatch                                |
| - | ---------------------------------- | ------------------------------------------------------------------------ | ------- | ---------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------ |
| 1 | Guidance run, manifest 07          | `manifest_path` 07 (the workflow's default), `target_agent_count` 50     | 17 + 3  | about 10 min wall,75 job-min | 49 receivers at 570 of 600 or more with make-before-break routing (P2) | Yes; approved since 2026-11-13                   |
| 2 | Guidance run, manifest 09          | `manifest_path` 09, `target_agent_count` 50                              | 17 + 3  | about 10 min wall,75 job-min | 50 senders at 0.95 send success or more                                | Yes; approved since 2026-11-13                   |
| 3 | Manifest 25, the granted room of 5 | `manifest_path` 25, `target_agent_count` 5, a `room_id` of the run's own | 2 + 3   | under 17 min (timeout 975 s) | A granted topic over `rtc` hosted; the runner's principal step         | Built; needs a rollout (3.1)                     |
| 4 | Clock offset between machines      | carried by run 3 and by every rung run                                   | none    | none of its own              | Each hosted delivered age stated with its offset range                 | Built locally (11.6)                             |
| 5 | The baseline's hosted half (P3)    | one manifest twice at one build                                          | as run  | as run                       | A hosted same-build pair inside a declared band                        | By a command since #1449 (D1397); no hosted step |

Runs 1 and 2 also carry three readings queue item 4 joined to them: which server re-plan path fired (each plan's
record names its reason since #844; not verified that the reason reaches the exported API journal), the layout-switch
browser spec measured on hosted runners (it runs in no workflow today), and a browser-level reproduction of the
re-plan loss. Both manifests set `metadata.rtcTopologyEnv`, so each needs the prepare phase's rollout.

### 3.1 What manifest 25 needs before it can run hosted

Both missing parts are built. Nothing of them has run hosted.

- **The principal step (built).** The runner's step `Read agent principals` runs before `Materialize run manifest`, in
  the prepare and the operator phase. `write-hetzner-run-manifest-principals.ts` lists the agents the manifest names,
  takes each username from the workers' own function (`rallar-headless-worker-env.sh`), registers the user at the
  deployed API, or signs it in when it exists (409), and writes each `clientId` to the file `--principals` reads. A
  failure names the agent. A second run gives the same file. The password comes from the existing production secret
  `RALLAR_BLACK_BOX_PASSWORD`, in that step's environment only; no new secret.
  - It works for `agent_source=external`, so for the GitHub Free workflow's `hetzner-control` mode, which now passes its
    `api_base_url` on. With `agent_source=hetzner` or `mixed` manifest 25 is refused by name before anything reaches a
    host. This also covers `dispatch-distributed-recipe.sh`, which starts such a run unless told another workflow.
  - A manifest that names no principal makes no request and gets no file. Ran: the runner's own step bodies over all 85
    manifests in the tree, in three shapes, before and after: manifest, record, outputs and log are byte for byte the
    same for the other 84.
  - Each phase signs in, so a user that exists gets one more session, which ends at its own expiry.
- **The topic declaration (built, takes effect at the next rollout of the api role).** `02-deploy-controller.sh` and
  `08-rollout-controller.sh` write `RALLAR_GRANTED_WS_TOPICS_JSON` with the one topic
  `room.publication-workload.granted`, `live-only`, no server producer. It is safe as a permanent setting because it
  takes a right away and gives none: an undeclared `room.*` topic is open to every member of a room
  (`allowImplicitUserTopics` is on), and a declared granted topic only to those the room's owner granted. No other topic
  changes, and no new row is written: grants and subscriptions can be stored for any topic today.
- **Ran locally:** the two runner steps, twice, against an in-memory API: the first registered, the second signed in, and
  both gave the same manifest. Five agents with the hosted usernames then ran it: passed, 60 of 60 frames to each of two
  subscribers, and the judge's command passed. The password is in no file and no log of the run.
- **What only a hosted run proves:** that a GitHub runner reaches the deployed API with the secret's password; that the
  users of the chosen room exist with that password or are new; that systemd hands the declaration to the API as written
  (`GET /api/config` then lists the topic under `wsTopicPolicy`); and delivery over real networks.
- **What the maintainer must approve first:** a rollout of the api role, which restarts the API. It can be the run's own
  (`rollout_control_plane=true`), then the run itself: `manifest_path` 25, `target_agent_count` 5, a `room_id` of its own.

### 3.2 The clock offset

Read: a delivered age is the subscriber's clock at arrival minus the publisher's clock at the send, each
read on its own machine (`compute-alm-received-sample-age.ts:19-23` for the subtraction; the workload document's
"The figures record" for the clocks and for a negative age, which is not recorded and fails the gate). No code measures an offset between two agents. The pieces exist: `readServerClockSample` reads
`GET /api/time` with its round trip, `computeRemoteClockWindow` turns a sample into a window, and
`checkNodeClockOffset` gives the least and greatest offset between two observations.

This is the finding as it stood before the build. The design first written here, an offset reported at the end and
each age stated as a range, was not built: the recipe's own age gate would already have failed the run, and a
histogram that dropped the negative ages cannot be shifted afterwards. What was built is in 11.6.

### 3.3 What ran locally

| Check                                                                                                     | Result                                                                                                                                                                         |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Generator against the 79 checked-in hosted manifests (`write-hetzner-distributed-manifests.ts --check`)   | No drift                                                                                                                                                                       |
| Materialisation of all 79 as the runner does, in three shapes (237 calls)                                 | 78 pass in each shape; manifest 25 refused in each, as designed                                                                                                                |
| Manifests 07 and 09: terminal timeouts 522 s and 705 s, `MESH_MIN_SIZE=51`                                | Materialise in all three shapes                                                                                                                                                |
| Manifest decode, recipe schema, `recipe.load` validation and the distributed preflight                    | 74 of 79 pass; one fails by design; four fail (section 7, finding 1)                                                                                                           |
| The GitHub Free workflow's matrix checks for all 79; the planner at 5, 15 and 50 agents                   | All pass: 2, 5 and 17 jobs                                                                                                                                                     |
| `validate-hetzner-shared-preparation.mjs`                                                                 | Accepts the main-push five; refuses 07 and 09 as needing their own cohort, as designed                                                                                         |
| `bash -n` on the 29 hosted shell scripts                                                                  | All parse                                                                                                                                                                      |
| 56 test files of these surfaces, one at a time                                                            | 52 green; 4 red on this container only (section 7)                                                                                                                             |
| The workload family's fifteen local points, one at a time, in-memory API                                  | 15 of 15 passed on the first attempt, 51 to 82 s each                                                                                                                          |
| Manifest 25 end to end on a local stack: register five users, write the principals file, materialise, run | Passed, 5 of 5 agents, 50 s                                                                                                                                                    |
| Manifest 22 on the in-memory API                                                                          | Failed 5 of 5 at one cell's retried-copy wait, as `conformance/alm/scenarios/receipted-audience.ts:118-120` says it does there; it needs the PostgreSQL API, which was not run |

Not run locally: the controller scripts `01` to `17` (they need the servers), the dispatch helper (it has no dry run
and would dispatch), `shellcheck` (not installed).

## 4. Row 14: the fault step and the first rung

### 4.1 The run list

The rung is 16 runs: three carriers twice in steady state, fault 1 on two carriers twice, fault 2 on three carriers
twice.

**Ruled 2026-12-22 (D1144): "Three carriers, 16 runs (Recommended)".** The campaign document's section 2.5 and
prerequisite 13 now say 16. As found before the ruling: the same document's section 2.2, as ruled on 2026-11-27 (M1), puts fault 2 "on `ws`,
`rtc` and `rtc-with-ws-fallback`" (`:75`), and the readiness plan records "`ws` joins the leg" (P1). Three carriers
make fault 2 six runs and the rung 16. Section 2.5 (`:109`), section 4 (`:166-167`) and prerequisite 13 (`:228`)
said two carriers and 14.

| #      | Point (15 agents, one room, one publisher at 2 messages a second, 5-minute window) | Carrier                | Runs | Manifest exists | What else it needs                                                                                                 |
| ------ | ---------------------------------------------------------------------------------- | ---------------------- | ---- | --------------- | ------------------------------------------------------------------------------------------------------------------ |
| 1, 2   | Steady state                                                                       | `rtc`                  | 2    | Yes: 26         | Nothing more to build                                                                                              |
| 3, 4   | Steady state                                                                       | `ws`                   | 2    | Yes: 27         | Nothing more to build                                                                                              |
| 5, 6   | Steady state                                                                       | `rtc-with-ws-fallback` | 2    | Yes: 28         | Nothing more to build                                                                                              |
| 7, 8   | Fault 1: one API replica stopped for 30 s                                          | `rtc`                  | 2    | Yes: 32         | The go-ahead; the fault step is built (4.3), and the repeat of the local fault runs passed on 2026-12-26, 16 of 16 |
| 9, 10  | Fault 1                                                                            | `rtc-with-ws-fallback` | 2    | Yes: 33         | The go-ahead; the repeat of the local fault runs passed on 2026-12-26, 16 of 16                                    |
| 11, 12 | Fault 2: 10 % seeded loss                                                          | `rtc`                  | 2    | Yes: 29         | A hosted read of seeded loss                                                                                       |
| 13, 14 | Fault 2                                                                            | `rtc-with-ws-fallback` | 2    | Yes: 31         | A hosted read of seeded loss                                                                                       |
| 15, 16 | Fault 2 (a tenth of the frames lost, nothing repairs them)                         | `ws`                   | 2    | Yes: 30         | A hosted read of seeded loss                                                                                       |

Each run: `Run GitHub Free Distributed Recipe`, `hetzner-control` mode, `target_agent_count` 15, five agent jobs and
the prepare, plan and operator jobs. Expected length: about 11 minutes of wall time and about 50 job-minutes, an
estimate from the 15-agent runs on record (5.7 minutes and 23 job-minutes at a 30 s window) plus the longer window on
the six jobs that span it, the five agent jobs and the operator. The manifest's own terminal bound is
1,959 s, and 1,971 s on the loss legs (read from the manifests; 4.2's figures predate the topology and clock checks). The whole rung is about 3 hours of wall time run
one after another, since the concurrency group admits one at a time, and the campaign document holds merges to `main`
while a compared pair runs (section 2.5, "Scheduling").

Decision 12 adds one phone and one second browser engine, reported and not gated. Read: the workflow's
`browser_engine` input offers Firefox and WebKit; no workflow has a phone. One Firefox run followed the 16 and passed on 2026-12-27
(52114577386, D1399). The phone was checked by hand by the maintainer on 2026-12-26, on the live Relic Hunters with one phone and one computer (the plan, after the
criteria table). Whether a hidden page's flush finishes before a phone freezes the page (queue item 7) was not read.

The stretch rung, 50 agents as five rooms of ten, is part of criterion 5 ("The stretch rung is run and reported")
and outside this preparation: it follows the first rung. Since D1392 (#1449) a manifest can name several rooms, and
manifest 34 is this one. Ruled by the maintainer on 2026-12-26: "Build it and run twice", two hosted `rtc` runs after the 16 (D1392; the question and the other option are in the plan, after the criteria table). The first try, 52117905643 on
2026-12-27, failed at sign-in before any room started; the cause and what follows are in the plan too. Of the two
after it, one passed (52142421096) and one failed (52144329329, 135 of 27,000 copies lost);
after the repair of that fault a third failed (52173371690, 4 of 27,000 lost), under investigation, and a fourth (52260423092, 43 of 27,000 lost), whose cause D1439 repairs (#1498, on `main` since 2026-12-28). The first run with D1439 passed (52470134560, 2026-12-29: 27,000 deliveries, none lost, 7 overtaken); it did not need the request to keep an old route, so it does not test that part. The repeat on the same build passed too (52474213762, the same day: 27,000 of 27,000, none lost, none overtaken; "Run it once more"). The two cannot be compared by D1397, because connections were relayed.

### 4.2 The rung's manifests: as found before they were written

Manifests 26 to 31 now exist (section 11.2). What follows is the finding they were built from.

Ran, in scratch only, with the builder that wrote manifest 25 (`createPublicationWorkloadManifestEntry`): 15 agents,
one publisher, the room topic, a 500 ms interval, a 300 s window, a 464-byte payload (the Relic motion frame), no
churn.

| Point                                 | Family's validation | Frames         | Least a subscriber must get | Terminal bound | Schema, `recipe.load`, preflight | Materialises |
| ------------------------------------- | ------------------- | -------------- | --------------------------- | -------------- | -------------------------------- | ------------ |
| `ws`                                  | accepted            | 600            | 570                         | 1,879 s        | pass                             | yes          |
| `rtc`                                 | accepted            | 600            | 570                         | 1,879 s        | pass                             | yes          |
| `rtc-with-ws-fallback`                | accepted            | 600            | 570                         | 1,879 s        | pass                             | yes          |
| `ws` with 10 % loss                   | accepted            | 600, 54 lost   | 519                         | 1,891 s        | pass                             | yes          |
| `rtc` with 10 % loss                  | accepted            | 600, none lost | 570                         | 1,891 s        | pass                             | yes          |
| `rtc-with-ws-fallback` with 10 % loss | accepted            | 600, none lost | 570                         | 1,891 s        | pass                             | yes          |

So the six steady and loss points can be generated today and need no principal. Writing them into the catalogue is a
change to three rules of `packages/tests/rallar-black-box/hetzner-distributed-manifests.test.ts` that hold every
family entry to manifest 25's shape (the granted topic at `:410-412`, the five-agent role map at `:105-123`, the order
pinned to 25 entries at `:205-232`), and to the entry code's profile label, which is `messages.rtc` for every carrier
(`publication-workload-manifest-entries.ts:106`). Open points for that pull request, none proven locally:

- The rung's entry sets no `rtcTopologyEnv`, so it would run on the API's default topology, where manifests 10 to
  12, 19 and 23 force a tree. Which the rung wants is not ruled.
- Which of the games' sizes the rung sends is not chosen (campaign document, "Payload size").
- Whether the hosted page honours a seeded `loss` action: `fault.inject` runs hosted in manifests 18 and 22, with
  `drop`, `not-ready` and `quota` only.
- Whether the hosted API serves the family's room topic over `ws` without a declaration.

### 4.3 The hosted fault step: what existed, and the design

Built, not run hosted: item 1 with #1233 (section 11.1), items 2 to 4 with #1360 (`f6421b480`, 2026-12-25). What is written below is the design as it
was before; section 4 of [`alm-first-rung-readiness.md`](alm-first-rung-readiness.md) states what was built and its local runs.

Exists (read):

- The api role's three units: `rallar-api-v1.service`, `rallar-api-v1-2.service`, `rallar-api-v1-3.service`
  (`rallar-controller-role.sh:26`), each `Restart=always`. Caddy health-checks each replica every 5 s and keeps new
  requests off one that is down.
- The black-box runner's `SERVER` step: stop, restart, suspend, resume, cut the database sessions, restore, against
  a run's own local processes only (`packages/shared-test/black-box-runner/server-faults/`). Its local proofs run in
  the Release Gate's cluster profile.

Missing (read): a script that stops one replica (`04`, `05` and `06` act on every unit); any point in
`14-run-distributed-recipe.sh` between starting the run and waiting for its end where the operator can act.

The design, built since:

1. A controller script that takes a unit name and a hold, stops that one unit, waits the hold, starts it, and waits
   for its `GET /api/config`. A trap on exit starts every api unit, so a script that dies leaves no replica down. It
   refuses any unit that is not one of the role's api replicas.
2. `14-run-distributed-recipe.sh` starts it in the background after the run starts, at an offset the manifest's
   metadata states, and records the stop and start times in the run's artifacts so the analysis can place the fault
   in the window.
3. The runner workflow gains an `always()` step after the run that starts every api unit, as it has one for the
   workers.
4. The fault is timed from the run's start by the wall clock. Tying it to "every agent is traffic-ready" needs the
   operator to read the run's phase from the control server; not verified that the control server exposes one. Built
   otherwise: script 20 waits until all 14 subscribers count messages, and 60 s more.

Provable locally, before any hosted run: the script against a stub `systemctl`, as the tests in
`packages/tests/hetzner/` prove the other controller scripts, with the trap's restart as the first test; and the
manifest metadata's validation. Provable only hosted: that a stopped replica's sessions reconnect and the 45 s
recovery rule holds.

Also not built: the probes at the owners (the campaign's prerequisite 9), and the seven named probes of P7.

## 5. Cost

| Item                             | Figure                                                                                                                                          | Mark                                                                                              |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Hetzner servers bought by a run  | None                                                                                                                                            | ran (no workflow creates one)                                                                     |
| GitHub-hosted runner minutes     | Not billed: the repository is public                                                                                                            | ran (visibility); read (the runbook's statement of GitHub's rule)                                 |
| Runner time used, rows 13 and 14 | About 150 job-minutes for the two guidance runs; about 50 a rung run, 700 to 800 for 14 to 16                                                   | estimate from the runs on record (section 2.3)                                                    |
| Wall time                        | About 20 minutes for the two guidance runs; about 3 hours for the rung, one run at a time                                                       | estimate                                                                                          |
| The fleet's monthly price        | Unknown here                                                                                                                                    | not verified: the README's "Server type" block is unfilled                                        |
| Metered TURN traffic             | At most about 0.4 GB for the 12 rung runs with RTC, 0.12 GB for manifest 07 and 1.5 GB for 09, if every pair were relayed; the price is unknown | estimate from three local runs of manifest 28, 33.5 to 34.2 MB between browsers each (2026-12-24) |
| Account concurrency              | 6 jobs at once for a rung run, 18 for a 50-agent run, of about 20 an account                                                                    | read (runbook `:118-120`, `:218`)                                                                 |

The task asked for a cost derived from Hetzner's prices for the machine types the workflows request. The workflows
request none, and Hetzner's, GitHub's and Metered's price pages are refused by this session's network, so no price in
this document comes from a page this session read. The maintainer's Hetzner invoice states the fleet's monthly price;
no run changes it.

## 6. Row 17: measured capacity

Read: the limits page says "Hosted scale is not measured ... this page states no capacity figure for a hosted
deployment. Removed by: The first hosted rung, passed" (`docs/rallar-alm-limits.md`, "Capacity"); the operations
runbook says "latency and memory levels come from the first hosted rung (not run)"; criterion 5 says "Latency and
memory levels are set from those runs, with the clock offset between machines measured". The figures are the campaign
document's section 2.4, each recorded with every rung run and none gated until a level is set from two runs of one
build.

| Figure                                               | Recorder today                                                                                     |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Delivered age, median, 95th and 99th; missed windows | The family's figures record, on the API's clock (11.6); no hosted step computes it (11.3)          |
| Resident memory of each API replica                  | `api-host-figures.json` in the run's artifacts, every 5 s (11.5, item 4)                           |
| Connect time                                         | Built in #1342 (D1307): the judge's record                                                         |
| Browser pairs that could not connect directly        | Built in #1342 (D1307): direct or relayed per pair; a relayed pair has not been seen in a real run |
| Regions                                              | A statement only: agents are tagged `github-hosted`                                                |
| The store's row counts                               | The same file, before and after the run: the six tables a run adds rows to (11.5, item 4)          |
| Send duration, 95th and 99th                         | The recipes' budgets and the run analysis                                                          |
| ALM per-session counters every 5 s                   | Built in #1342 (D1307): with the stats event every 5 s                                             |
| The same-build pair's band                           | D1397: `compare-publication-workload-runs.ts`, on the artifacts of two runs                        |

So row 17 is the rung's runs read through these recorders. Ran for #1342 on manifest 28, 15 Chromium pages on one machine, recorders off and on in turn: all six whole runs observed 8,400 of 8,400 frames, the slowest 250 to 291 ms off and 257 to 330 ms on, and the API used 26 to 29 % of a core off and 23 to 30 % on; so no cost above the spread of the runs. What "measured capacity" lists
beyond section 2.4 is not defined anywhere; the maintainer names the list or accepts section 2.4 as it. Each
figure comes from every run of the rung, a level is set from the two runs of one point at one build, and the stretch
rung's runs report the same figures at 50 agents.

### 6.1 The levels and decision 11: the rule before the figures

Written on 2026-12-26, before any of the rung's 16 runs, so that no figure can shape its own rule. Ruled by the maintainer: the band the same day (D1397), both levels on 2026-12-27, after the runs ("A: Take both levels", D1414). The empty
cells are filled from the runs. The figures of the two earlier hosted runs (section 10) are known and are not used for a level.

**How exact a figure is.** The judge states the median, 95th and 99th percentile of the delivery time as a bucket (its bounds are 20, 50, 100,
200, 500, 1,000 and 2,000 ms in the range that matters); only the smallest and the largest are exact. A time compares two pages' clocks, which
adds up to the two pages' uncertainties, 105 to 130 ms in the earlier runs. So a level cannot be stated finer than a bucket.
The band can: it uses the ages computed again from each run's `events.jsonl`, corrected for each page's clock, and is ruled as medians within
100 ms and 95th percentiles within 150 ms (the plan has the whole rule, after the criteria table).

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

**Half of the 16, 2026-12-27** (build `1ee562edc`; read on GitHub: all eight runs green; the figures are those of the session that runs them, in ms,
from the ages computed again, not from the judge's buckets; missed windows are of 600 in each run). Every
owed message arrived exactly once: none lost, none overtaken.

| Manifest       | Runs                     | Relayed pairs at the end | Relayed         | The two runs                                                                     |
| -------------- | ------------------------ | ------------------------ | --------------- | -------------------------------------------------------------------------------- |
| 26, `rtc`      | 52066570436, 52067667850 | 0 of 14, 6 of 14         | 0.002, 14.60 MB | not comparable: different routes                                                 |
| 27, `ws`       | 52068819828, 52069957039 | none                     | none            | agree: 44.5 and 30.5 apart                                                       |
| 28, fallback   | 52071082725, 52072082974 | 6 of 24, 9 of 20         | 9.61, 10.89 MB  | not comparable; all 8,400 of each over RTC                                       |
| 30, `ws`, loss | 52073245853, 52074465868 | none                     | none            | agree: 8.5 and 10 apart; 7,644 of 7,644 owed, 54 of 600 sends dropped as planned |

In run 52067667850 the time follows the route: a median of 20.5 ms over direct steps only, 147 with one relayed step and 298 with two. So a level
for `rtc` depends on how many pairs a run happens to relay. Memory of an API replica so far: 200 to 221 MiB at a run's start (124, 123 and 122 for the
three processes before the first run, just after the rollout), 273 at most, no restart.
The largest joint clock uncertainty was 133 and 142 ms (26), 178 and 120 (27), 156 and 151 (28), 159 and 164 (30). With them the rule below gives
the same level for all four points, 1,000 ms: each 95th percentile lies in the bucket up to 500, and any uncertainty then passes it. The maintainer took it (D1414). Relay: 35.23 MB measured in all; the provider's page counts about 1.3 times that.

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
  alarm for an operator: a deployed API has no counter of delivery time. The runbook's sentence that latency levels "come from the first hosted
  rung" has to say so.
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

**Decision 11: does 1.0 need server-side WS backpressure or relay fanout reduction?** For the first half ruled by the maintainer on 2026-12-27
(D1400): "A: State both as limits for 1.0". Both local checks had run, a page that stops reading and a page that vanishes (five pages, `ws`); no
other page missed a message in either. The 16 runs could not have shown it, because every page in them reads fast.

Relay fanout reduction was not in that question. What the runs can show for it is whether a relay gets into trouble with its share of the copies at
15 players, by the pages' counters of dropped, deferred and handed-over sends. 50 players in one room they cannot show; manifests 07 and 09 are the
only hosted runs of that size. Ruled by the maintainer on 2026-12-28 (D1452): "State it as a limit"; the other option was to measure a slowed-down relay first. Decision 11 is closed.

## 7. Findings from the local runs

Where the "ran" marks of this document come from: GitHub facts from `gh api` reads of the repository's workflow runs,
jobs and job logs on 2026-12-22; local results from this session's scratch scripts (a materialise-all loop over the
runner's own command, a validator sweep, a scratch builder of the rung's points, a process-tree sampler). The scripts
and their outputs are not in the repository; each can be rebuilt from the command it wraps, named where the result is
stated. "None found" in sections 2.3 and 6 means a search of `scripts/hosted-rallar`, the workflows, the control
server and the distributed-artifact analysis for the figure's name found nothing; it is not an exhaustive proof.

1. **Proven: four diagnostic manifests cannot be loaded by an agent.** Ran: `recipe.load` validation of
   `manifests/hetzner/diagnostic/rtc-messages-all-peer-50-agent-60m-{5,10,20}hz-tree.json` and
   `rtc-messages-principal-50-agent-60m-20hz-tree.json` fails with "rtc.stream.count must be <= 10000"; their counts
   are 18,000 to 72,000. An agent runs that validator on the control server's `recipe.load` message
   (`control-protocol.ts:137`). The runbook lists the 60-minute principal manifest as a step (`:188`). No test
   validates `recipe.load` across the catalogue. They are off the rung's path. Not fixed here: deleting them,
   expressing them by duration, or raising the limit is a choice, and none can be shown green without a browser run.
2. **Proven: the dispatch helper cannot start the campaign's mode.** Read and ran (`bash -n` only): it takes
   another workflow's name (`--workflow`), but sends six inputs the GitHub Free workflow does not declare
   (`agent_count`, `headless_entry`, `rollout_before_run`, `wait_for_agents`, `stop_after_run`, `ref`).
3. **Proven: manifest 23 cannot finish in `hetzner-control` mode.** Its terminal bound, 5,425 s, exceeds the agent
   job's 75-minute cap, as the campaign document already says.
4. **Container only, not defects:** four test files fail here for want of Docker, a PostgreSQL the inspect test can
   reach, a process-tree behaviour, and a Chromium build Playwright 1.65 expects
   (`rallar-black-box/github-actions-headless-pool-workflow`, 1 of 45; the fourth is new to the known list).

## 8. Risks: what can be left behind or cost more than planned

| Risk                                                           | Guard that exists                                                                                                                                                   | Gap                                                                                                                                                                                                                                               |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A Hetzner server created and left running                      | Nothing creates one                                                                                                                                                 | None                                                                                                                                                                                                                                              |
| The worker service left running on the host                    | The `Stop headless browsers` step (runner `:971`), `stop_after_run` on by default                                                                                   | It keys on an output written after the SSH step returns, so a cancel mid-step may skip it (not verified). Not on the rung's path: `hetzner-control` starts no worker                                                                              |
| An API replica left stopped by fault 1                         | The script's trap, and a workflow step (script 21) that starts every replica, also after a cancel (4.3); not run hosted                                             | None known; units are `Restart=always` only after a crash                                                                                                                                                                                         |
| The API left on a branch's build after a rollout               | A selected `main` push rolls `main` out again                                                                                                                       | None for the API: the next push compares the running build and rolls `main` out (D1441). Dispatch the rung at `main` only                                                                                                                         |
| A rollout that fails before it stops the servers               | Since #1402 (2026-12-26) a rollout asks the new build whether it accepts the configuration before the first stop, and a refusal leaves the replicas running (D1276) | The checkout already holds the new build, so a replica that restarts then may not start, or runs the new build on a database that was not migrated. No run starts until a good rollout; it matters most for fault 1, which starts a replica again |
| `server_timing` or topology keys left in the API's environment | The next runner rollout that passes them empty removes them (`08:278-281`)                                                                                          | Nothing restores them on its own; manifests 07 and 09 set `MESH_MIN_SIZE=51`, the rung's entry sets none                                                                                                                                          |
| Users, groups and rows left in the production store            | By design, no reset; a unique group per run                                                                                                                         | Growth: 242,179 rows, 192 users and 380 groups on 2026-11-26 (ran: the inspect run's log)                                                                                                                                                         |
| A run that hangs                                               | `github-agents` 75 minutes; the manifest's terminal bound; the agents' idle exit                                                                                    | The runner's job, the supported-manifests jobs and the deploy job set no `timeout-minutes`: GitHub's 360-minute default                                                                                                                           |
| Runs queued behind a `main` push                               | One concurrency group, nothing cancelled                                                                                                                            | A rung pair can be split by a main-push run; the campaign holds merges during a pair                                                                                                                                                              |
| Metered TURN usage                                             | The route's rate limit and cache                                                                                                                                    | No usage guard and no price in the repository                                                                                                                                                                                                     |
| GitHub's concurrent-job limit                                  | The planner's 39-job cap                                                                                                                                            | A 50-agent run needs an otherwise idle account                                                                                                                                                                                                    |

## 9. What a guidance run changes on the production API

Shown from the scripts and from the logs of two past runs: the prepare job of run 43382453664 (manifest 07,
2026-11-13) and of the main-push run 51073243189 (2026-12-22).

**The dispatch.** `Run GitHub Free Distributed Recipe` on `main`, every other input at its default:

| Input                   | Manifest 07 run                                                                                           | Manifest 09 run                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `execution_mode`        | `hetzner-control` (default)                                                                               | `hetzner-control`                                                                             |
| `manifest_path`         | `apps/rallar-black-box/manifests/hetzner/07-rtc-messages-principal-50-agent-30s-20hz-tree.json` (default) | `apps/rallar-black-box/manifests/hetzner/09-rtc-messages-all-peer-50-agent-30s-5hz-tree.json` |
| `target_agent_count`    | `50` (default)                                                                                            | `50`                                                                                          |
| `agents_per_job`        | `3` (default)                                                                                             | `3`                                                                                           |
| `rollout_control_plane` | `true` (default; the manifest's topology key refuses a run without it)                                    | `true`                                                                                        |
| `room_id`               | a value of the run's own, such as `alm-guidance-07-20261222`                                              | a value of the run's own                                                                      |
| `server_timing`         | `false` (default)                                                                                         | `false`                                                                                       |

The workflow runs the commit it is dispatched on and takes no ref input (`ref: ${{ github.sha }}` in its prepare and
operator jobs), so dispatching on `main` rolls out `main`'s head. `room_id` defaults to the fixed
`hetzner-headless-room`; a value of the run's own gives the run users no earlier run used (controller README,
"External GitHub Agent Pools").

**What the prepare job does to the api host** (read: `08-rollout-controller.sh`; ran: the two logs):

1. It updates the checkout to the dispatched commit, runs `npm ci` and builds the black-box page, with the API still
   serving (about 2 minutes in both logs). Since #1402 it then asks the new build whether it
   accepts the configuration, before the first stop (D1276; read).
2. It **stops all three API replicas at once** (`08:588-592`, one loop over every service), publishes the page,
   rewrites the API's environment file, applies the database migrations, and starts the replicas again
   (`08:656-659`). In the 2026-11-13 log the stop is at 07:02:19.7 and the replicas' own start lines are at
   07:02:27 and 07:02:28; in the 2026-12-22 log the stop is at 13:49:22.5 and the health stage at 13:49:30.3. So
   **the whole API is down for about 8 seconds**, every WebSocket session on it drops and reconnects, and every
   replica is a new process. This is what every push to `main` does that selects the manifests or changes the API's code.
3. Into `/etc/rallar/api-v1.env` it writes all four topology keys as the manifest gives them
   (`update_api_rtc_topology_env`, `08:269-283`): a key with a value is set, a key given empty is removed
   (`update_env_value`). For manifests 07 and 09 the log shows `RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE: 51` and the other
   three empty. So the run sets `MESH_MIN_SIZE=51` and removes `DEGREE_LIMIT`, `TREE_MIN_SIZE` and `MESH_PARAM_K` if a
   previous run left them. The 2026-11-13 replicas started with `RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE` among their
   applied overrides; today's started with none of the four. On 2026-12-24 the hosted inspect run 51579299615 showed none of the four keys either (the
   coordinating session's report).
4. With `server_timing` false it writes the timing keys off.

Nothing else in the API's environment changes: the rollout keeps only an allowlist of keys (`08:141-167`) and the
Metered secrets file is separate.

**What `MESH_MIN_SIZE=51` means for other rooms on that API.** The key is the smallest active-session count planned
as a mesh instead of a tree; the default is 16 (`docs/environment-variables.md:225`,
`apps/api-v1/resources/configuration/defaults-config.json:93`). While it is 51, every room of 16 to 50 active
sessions on `api.rallar.intactss.com` is planned as a tree where it would have been a mesh. Rooms under 16 are planned
as before. The web apps that use that API are AR Eye Hunter, Grumpy Town and Dropworks (`deploy.yml:51-69`); Relic
Hunters uses the games host. Not verified: whether any live room there reaches 16 sessions.

**For how long, and what clears it.** The key stays in the environment file until the next rollout of the api host
through the runner, which passes the four keys as its own manifest gives them: a run of a manifest without
`rtcTopologyEnv`, or the main-push `Run Hetzner Supported Distributed Manifests` when it rolls the API out, passes
all four empty and removes them (ran: today's log shows the four empty and no topology override applied). A push to
`main` that selects no manifest and changes no code of the API does no rollout and leaves the key. `Deploy Hetzner Controller` leaves it unless
dispatched with `apply_topology` (`deploy-hetzner-controller.yml:23-26`). Between the two guidance runs the key stays
at 51, which the second run wants. So after the second run the key is cleared by one of: the next `main` push
that rolls the API out; a dispatch of `Deploy Hetzner Controller` with `apply_topology` true and the four values empty; a dispatch of
the GitHub Free workflow with a small manifest that sets no topology (manifest 01, two agents). Each is another
8-second restart.

**What the run itself adds to the store:** 50 users named `controller-NN-<room digest>`, one group, and their rows,
which stay (the operations rule: no reset).

The api host has 3.7 GiB of memory by both logs' `free -h`; its server type is still not recorded.

## 10. What is ready and what is not

**The rung's go-ahead is not yet due by its own condition.** Decision 13 asks it again "when the workload family
runs hosted and the hosted fault step exists". The fault step is built since #1360 and has not run hosted; the workload family has run hosted since 2026-12-26, manifests 25 and 26 once each (item 2 below). What can be decided now is the two guidance
runs, which are already approved, and the build work below.

Ruled on 2026-12-29: "1.0 without them" (D1460), so manifests 07 and 09 run after 1.0. Dispatchable when this was written: the two guidance runs of manifests 07 and 09 (approved since 2026-11-13), and the one command of
section 2.2. The runs would answer P2's first question, whether delivery at 50 agents holds with make-before-break
routing. They would not deliver the three readings queue item 4 joined to them (section 3): those are not built.
Each rolls the API out with `MESH_MIN_SIZE=51`; a later rollout that passes the key empty, or a `main` push that rolls the API out,
removes it (section 9).

Not ready, in the order the chain needs them:

1. The rung's manifests in the catalogue, with their tests: built (11.2). Manifest 26 has passed hosted once (item 2); 27 to 33 have not run hosted.
2. Manifest 25 (3.1). Proven hosted: the principal step and the granted topic passed in the second run. A first run on 2026-12-26 (51919478965, `main` 49f0f4669) is void: the control server had an old build. Its operator log says "POST /distributed-runs failed with HTTP 400" and "clockFrom: Unexpected property" (read in the log), so it does not know a field that the manifest uses. Its last recorded update was by hand on 19 December, at that day's merge commit 01033788b (issue #1194, comment of 10:06 UTC). The checkout on the server was still at that commit on 26 December, by the log of the first run of its new workflow (51934779423). No workflow rolled it out then. The maintainer, 2026-12-26: "Build the GitHub action"; it is on `main` since that day (D1371, #1417, `3e36a152a`) and its first rollout brought the server to `3e36a152a` that day (51934779423).
   - **Both approved runs passed on 2026-12-26**, API and control server on `3e36a152a`, browsers from `7e00ad831`. Verdict and inputs are read in the operators' logs; the counts are the coordinating session's. With them the approval is used up.

     | Run         | Manifest                               | Updates    | Deliveries | Lost | Overtaken | Routes                        | Relayed       |
     | ----------- | -------------------------------------- | ---------- | ---------- | ---- | --------- | ----------------------------- | ------------- |
     | 51937688051 | 25, granted room of 5                  | 60 of 60   | 120        | 0    | 0         | 4 pairs direct, 3 relayed     | 392,928 bytes |
     | 51938332485 | 26, `rtc`, 15 browsers, 5 min, no loss | 600 of 600 | 8,400      | 0    | 0         | 14 pairs direct when it ended | 4,718 bytes   |

     After them the maintainer's Metered dashboard showed 73 to 74 MB used of 500 a month.

     Read from the artifacts by the coordinating session (17907867499 and 17908593327), ages as bounds of the recorded buckets:

     | Run | Ages             | Median        | 95 % and 99 %, each | Clock against the API's       | Uncertainty | Connect       | Periodic samples an agent |
     | --- | ---------------- | ------------- | ------------------- | ----------------------------- | ----------- | ------------- | ------------------------- |
     | 25  | 6 to 308 ms, 120 | 200 to 308 ms | 200 to 308 ms       | +2 to +4 ms                   | 52 to 53 ms | 3.6 to 10.0 s | 11 to 13                  |
     | 26  | 30 to 287, 8,400 | 50 to 100 ms  | 100 to 200 ms       | -2 to +20 ms, drift at most 3 | 52 to 66 ms | 6.7 to 20.3 s | 66 to 68                  |

     An age compares the clocks of two pages, so it carries about ±105 to 130 ms. Connecting includes the wait for one ready peer and no sign-in. The counters of dropped, deferred, handed over and rate-limited sends and of an open circuit are all 0. Why manifest 25's median is higher is not known: the publisher's pairs to both receivers were direct, so the 3 relayed pairs are not shown to be the cause. A second session judged both runs again from the raw artifacts with the repository's judge, with the same verdicts, field for field.

     The API host's figures, read by that session from `api-host-figures.json` in the artifact `hetzner-distributed-dist-gh-free-<run>-1`: all three replicas ran `3e36a152a` and none restarted. Rows of any other use of the database in those minutes are included.

     | Run | Memory samples of each replica | Memory of a replica | Rows added in the six tables |
     | --- | ------------------------------ | ------------------- | ---------------------------- |
     | 25  | 13                             | 164 to 212 MiB      | 1,185                        |
     | 26  | 69                             | 176 to 244 MiB      | 8,187                        |

     Manifest 26's rows: `runtime_state_store` 3,893, `resource_inbox` 2,935, `resource_inbox_results` 883, `group_state_events` 247, `client_state_events` 225, `rtc_topology_delivery_log` 4.

     "A level is set from the two runs of one point at one build", as this plan says above. So the rest is 16 runs, not 15: manifest 26 runs twice again on the final build. They come after D1373, on `main` since that day (#1428, `448cccfae`), D1388 (#1432, `769e82af5`) and D1390, a repair of the receipt (#1441, `b9ad939d8`), all on `main`; the local fault runs were repeated on that build the same day, 12 of 12; and with the maintainer's own go-ahead, given on 2026-12-26: "Start the 16 runs when ready", relayed by the coordinating session. There was no question card with options: that session's status of about 15:18 UTC listed under "What comes next" "16 runs on the live server | once #1427 and #1428 are live, and only with your yes". It covers the 16 and not manifests 07 and 09. They start on `main` with #1440 (D1389); that session names the commit.

   Since #1418 the prepare phase asks the control server whether it accepts the manifest, so an old build is refused before any browser starts (read in its text and change, not run here).
   - **The go-ahead for two runs**, the maintainer, 2026-12-26, relayed word for word by the coordinating session. Question: "May I start these two hosted test runs today, once #1402's rollout is reported good, and then stop?" Options: "A: Start both today (my recommendation)." / "B: Wait until tomorrow." Answer: "Start both runs today". The two are manifest 25 (5 browsers) and, only if it passes, manifest 26 (15 browsers, `rtc`, steady). It covers nothing else: the other 15 runs of the rung and manifests 07 and 09 are asked later. If the repeat falls on another day, the coordinating session tells the maintainer first.
   - Told with it: about 800 rows stay for good and about 7,600 for a day (corrected after the answer, no objection), and at most about 170 MB are relayed, of a free plan of 500 MB a month.
3. The clock offset (3.2): read hosted in both runs of 2026-12-26, at most 20 ms with an uncertainty of 52 to 66 ms for each page (item 2).
4. The hosted fault step (4.3): built (#1360), not run hosted. The four runs with a stopped server wait for the go-ahead like the 11 others that have not run, and for the repairs D1326, D1352, D1353, D1354 and D1359 to be live, all on `main` since 2026-12-26. With them the repeat of the local fault runs passed on 2026-12-26, 16 of 16, and with D1372, D1373, D1388 and D1390 12 of 12 (`alm-first-rung-readiness.md`, section 4).
5. The recorders: on `main` with #1342 (section 6); the periodic counters and connect times came through in both hosted runs (item 2). Those of the API replicas' memory and the store's row counts are
   built (11.5, item 4) and have run hosted, in manifests 01 to 05a (`alm-first-rung-readiness.md`) and complete in both runs of 2026-12-26 (item 2).
6. A hosted 15-agent delivery pass: on record since 2026-12-26, the rung's first steady-state run over `rtc` (51938332485, item 2).

## 11. Rulings of 2026-12-22 and what has been built since

Sections 1 to 10 are the preparation as it stood before the rulings. Where they disagree with this section, this
section holds.

D1144 records eight rulings, each with its question, options and answer word for word. In short: prepare and ask
again; build first, no hosted run yet; fault 2 on three carriers, 16 runs; the host secret is dropped for the rung;
the rung's payload is the lane pose, 1,524 bytes (the first answer, 1,867 bytes, rested on a false statement from
this session and was corrected the same day); topology is the API's defaults, checked at the start, with no key in
the manifest and so no restart per run; fault 1 on a `live` point passes on the live claim plus a reconnect bound,
and a run in which no session dropped is void.

Nothing below ran on a host. No workflow was dispatched.

**What merging this pull request starts by itself.** It changes the hosted runner and the controller scripts, so the push
to `main` selects `hetzner-supported-distributed-manifests.yml` (risk family `deployment-runner`). That is the repository's
routine after such a merge: it rolls the API out, which stops and starts every replica and declares manifest 25's topic,
and then runs the hosted manifests 01, 02, 03, 04 and 05a, two agents each. It is not part of the proof chain, proves
nothing of the rung, and is not the go-ahead: manifest 25 and the rung still wait for the maintainer, and the two guidance
runs start only when someone dispatches them.

### 11.1 The one-replica fault script (built, proven against stubs and on real systemd units)

`scripts/hosted-rallar/controller/18-fault-api-replica.sh`, with
`packages/tests/hetzner/api-replica-fault-script.test.ts` (ran: 30 tests pass; the whole `packages/tests/hetzner`
directory passes but the two container-only tests of section 7).

- It stops one API replica unit for a hold, starts it, waits for its own `GET /api/config`, and writes a record:
  unit, port, hold, `stopMode: graceful`, the stop-requested, stopped, started and healthy times in epoch
  milliseconds on the api host's clock, and an outcome (`recovered`, `unhealthy`, `interrupted`, `failed`,
  `refused`).
- It refuses, before any `systemctl` call, a unit that is not an api replica by name and by the role's list, a
  record path that is a symbolic link or not a regular file, and a caller that is not root.
- It refuses, with a record, when a deploy or rollout holds the controller lock, and when any replica is not active.
- Once it has asked for the stop, every way out that runs a trap starts every replica: an error, a failed health
  wait, one signal or several, a closed output pipe. Before the stop it starts nothing.
- Two reviews found twelve and then six defects, each reproduced by a run against stubs before its fix; among the
  first twelve, a second signal during the restore left the replica down, and an environment variable could make
  the script stop `postgresql.service`. Each fix has a test that fails without it, with one exception: the guard
  for a signal that lands as the exit trap begins is argued from a stress run (5 of 100 runs lost a start without
  it, 0 of 100 with it) and has no deterministic test.
- `wait_for_url` moved from `05` and `08` into the role file; for those two scripts the calls and their curl
  arguments are unchanged (ran: byte-identical call logs against stubs for `05`; `08` was not stub-run).
- Not verified: the script's shell formatting locally (`shfmt` is not installed here, and no
  workflow runs `shfmt` or `dprint`, so no check has covered it: `npm run format:check` on a machine with `shfmt`
  settles it). A kill by `SIGKILL`, an out-of-memory kill or a reboot runs no trap: the workflow step of item 3 in
  4.3 is for those, and is built since (#1360, script 21).

- Ran on real systemd units on 2026-12-24 (#1333), eight cases once each, among them a 30 s hold (down 30.0 s, healthy
  1.0 s after the start), the lock held, another replica down, the terminal gone and a stop signal: it works. A `SIGKILL`
  of the script leaves the replica stopped, so the hosted workflow needs a last step that starts every unit.

Corrected from 4.3: `14-run-distributed-recipe.sh` runs on the same machine as the replica units (read: one SSH
session to `HETZNER_HOST` runs `08` and `14`, runner `:533-737`; no workflow sets the role, so it is `api`). The hook
needs no second host.

### 11.2 The rung's manifests (built, proven locally)

Manifests 26 to 31 in `apps/rallar-black-box/manifests/hetzner/`: steady state and 10 % seeded loss (seed 7) over
`rtc`, `ws` and `rtc-with-ws-fallback`; 15 agents, one publisher, 600 frames at 500 ms, the lane pose payload from
the pinned frame table; no `rtcTopologyEnv`; no principals.

- The topology check uses commands the recipe runtime already had (`http.request`, `assert`); the runner and the
  control protocol are unchanged. The room's owner reads `topology/config` before any member joins and the run
  fails unless its five effective fields are the stated ones; after the room is full and before the first frame it
  reads `topology` and the run fails unless the config is still the stated one and the accepted layout is a tree. A
  test holds the stated config to the server's own defaults and to `defaults-config.json`.
- Ran on this container, 15 Chromium agents, in-memory API, the committed manifests: manifest 26, 15 of 15 passed,
  each of 14 subscribers observed 600 of 600; manifest 31, 15 of 15 passed, 600 of 600, the seeded loss dropped 199
  copies over RTC, all made up; manifest 26 against an API started with
  `RALLAR_RTC_TOPOLOGY_MESH_MIN_SIZE=51`, all 15 failed, the owner at its config assert ("expected `meshMinSize`
  16, actual 51"), 3.1 s after the run started. Before the payload changed, manifest 30 (`ws`, loss) passed with
  546 observed and 54 dropped.
- One point of the local browser spec, `one-room`, now carries the check with a stated `star` (three sessions); ran
  here: passed. No workflow runs that spec (ran: a search of `.github/workflows` for the family's name finds
  nothing), so in CI the check is proven by the unit tests of the recipe runtime only.
- Ran on 2026-12-24 (#1333), one run each at the final payload, 15 pages on one machine; frames observed of 8,400 by
  the 14 subscribers together:

  | Manifest                                            | API                           | Observed | Slowest frame | Judge  |
  | --------------------------------------------------- | ----------------------------- | -------- | ------------- | ------ |
  | 27                                                  | one process, in memory        | 8,400    | 267 ms        | passed |
  | 28                                                  | one process, in memory        | 8,400    | 135 ms        | passed |
  | 29                                                  | one process, in memory        | 8,400    | 226 ms        | passed |
  | 30                                                  | one process, in memory        | 7,644    | 446 ms        | passed |
  | 28                                                  | three processes on PostgreSQL | 8,400    | 835 ms        | passed |
  | 28, one of the three stopped for 30 s in the window | three processes on PostgreSQL | 8,355    | 2,507 ms      | failed |

  All 15 agents passed in the first five. Manifest 30's 756 missing are the seeded loss: the same 54 of 600 frames at
  every subscriber. The failed run is without #1289, which repairs most of that loss (11.11; with it 7 of 8 such runs lost nothing and one lost 2 deliveries, D1326): 42 of its 45 missing
  frames lie around the stop. The other three are one frame, 317, at three subscribers, about a minute after the replica
  was back: a relay waited about 0.7 s for a room change that came with a new layout, and the next frame overtook the one
  it held. The maintainer has ruled that such a frame counts as skipped, not lost (D1313, which amends D1181); judged so, the run has 42 lost and still fails. Its record is in
  [`alm-first-rung-readiness.md`](alm-first-rung-readiness.md). Not verified: anything hosted.

Dispatch inputs a rung run needs (read; nothing dispatched): `manifest_path` the manifest, `target_agent_count` 15,
`agents_per_job` 3, a `room_id` of its own for every run (the default is the fixed `hetzner-headless-room`, and a
reused room carries its last layout), and `rollout_control_plane` `false` (its default is `true`, the restart the
topology ruling avoids). A run with `rollout_control_plane` `false` still restarts the API when its `server_timing`
input differs from what the last rollout left in `/etc/rallar/api-v1.env` (`rallar-api-rollout-cause.sh`); see 11.5,
item 6, for what says so up front. After a guidance run of manifest 07 or 09, every rung run
fails at the owner's config assert until a clearing rollout, as designed.

### 11.3 What a hosted rung run still cannot produce (read)

Found by the review of 11.2 against the campaign document's section 2.4:

- No hosted step computed the family's figures record. Built since, not run hosted: 11.10.
- Not a gap after all: the hosted control server keeps the last 2,000 events in memory
  (`02-deploy-controller.sh:238-239`), but the exported `events.jsonl` is its recorder's file, whole
  (`control-artifact-recorder.ts`, `response`). It drops rows only when more than 160 MB wait to be written. Read, not
  run hosted.
- Clock skew alone no longer fails a run (11.6). What still can: a clock that steps during the window, an agent that
  gets no usable reading of the API's clock. A clock 5 s or more ahead made the product itself send nothing over RTC;
  #1249 changed that (D1166).
- Nothing gated M2's "every admitted frame arrives, once" over RTC: the manifests pass a subscriber with 570 of 600,
  in steady state and under loss. The judge of 11.10 holds it, under D1181.
- Closed by #1360: manifests 32 and 33 state the fault, and a fault verdict of their own judges them. As found: fault 1: manifests 26 and 28 unchanged do not judge it. The delivery gate can pass a run that lost frames and
  fail one that should be judged on reconnect; nothing detects a void run; a stop during setup fails the run for
  the wrong reason, so the stop must be timed from the window's start, not the run's.
- Each fault 1 run drops, for 30 s, the sockets of every real user on one production replica; the api host serves
  the games too.

### 11.4 The operator's poll (ran, for the ruling that dropped the host secret)

The body of `wait_for_state` in `14-run-distributed-recipe.sh`, once a second against a local HTTPS server returning
a real 15-agent snapshot of 568,002 bytes: 4.0 to 4.4 CPU-seconds in 65 s over three runs, about 6 to 7 % of one
core of this 4-vCPU container. Not verified: the api host's cores, and the snapshot's size late in a 5-minute
window.

### 11.5 What remains, in order

1. Done: the fix of the re-plan loss (11.7) is on `main` (#1249), which the go-ahead waited for. It ends the losses
   the clocks cause. What remains is in 11.8: overtaken frames, which the judge lists apart (D1181), and two
   platform gaps when layout changes come close together (11.9), first ruled a stated limit for 1.0 (D1230). The
   second is repaired since (D1352), and the first too (D1439, 2026-12-28).
2. Done: the judge step (11.10), and the log setting with which a subscriber's page can prove a skip
   (`subscriberAlmDiagnostics: 'admissions'`), which manifests 26 to 31 state. It does not slow deliveries. Ran on one
   4-vCPU machine with all 15 pages and no other work on it, manifest 26 in full, three runs each way in turn, every
   one of the 8,400 deliveries there in each. Without and with the setting: median 38, 42, 41 and 45, 41, 44 ms; 99 %
   within 142, 146, 166 and 145, 113, 137 ms; the slowest 434, 356, 454 and 467, 287, 368 ms; an event log of 42 to 43
   and 52 to 54 MB; the same CPU and memory. An earlier pair of runs had a slower slowest delivery with the setting,
   while this session used the machine itself.
3. Fault 1: built since, in #1360 (4.3). As planned here: not in this pull request. The platform change comes first: ruled as D1225 (a page reports a dead neighbour,
   and a cleanly stopping server leaves its players in the room) and D1227, on `main` with #1289 since 2026-12-24. The hosted parts follow it in a small pull request of their own: a point
   variant whose gates fit the ruling, the hook in `14` timed from the window, the workflow's `always()` restart step, the
   judge's pass, fail or void.
4. Built, and run hosted in manifests 01 to 05a (`alm-first-rung-readiness.md`): `19-record-api-host-figures.sh`, which `14` starts beside every run and ends with it. It leaves
   the memory of each API replica every 5 s and the store's row counts before and after in `api-host-figures.json`, among
   the run's artifacts; no workflow changed. The counts cover the tables a run adds rows to and leaves them in: the
   runtime state, the queue (inbox and outboxes) and its results, client and group events, and the topology delivery log.
   Ran here with real processes and PostgreSQL 16: about 30 ms of CPU a sample, 0.6 % of one core, without systemd's own
   answer time; the count over 2.2 million rows, 3 GB, took 0.13 s after a vacuum, 1.5 s before one, and 3 s from a cold
   disk. The database server cuts a count off after 2 s of waiting for a lock or 4 s in all (since #1333 the first count has 15 s and the last 8 s). With a table locked and
   systemd silent the run waited 2 s for the recorder at its end, where it waited 20 s before (up to 40 s), and no query stayed
   in the server; 9 s is the worst, with neither answering at all (since #1333 about 13 s, or 17 s for a run that ends during the first count). Only a hosted run shows systemd's answers on the api
   host, the count's time on the real store, and how soon a lost connection is noticed.
5. Built, nothing hosted: manifest 25's principal step and topic declaration (3.1). What remains is the maintainer's
   approval of an api rollout and of the run.
6. Built for `dispatch-distributed-recipe.sh`: it prints whether the run WILL, MAY or WILL NOT restart the API, from the
   function the runner itself decides by (`rallar-api-rollout-cause.sh`), and `--dry-run` prints that and the inputs and
   dispatches nothing. With no rollout asked for, the answer is always MAY, except in the `run` phase
   (`--operator-phase run`), which never rolls out. Not covered: a rung run, which starts through the GitHub Free workflow.
   The helper cannot dispatch it, its prepare job has no input that rules a restart out, and its answer for
   `rollout_control_plane` `false` is MAY. Proposed, not built: an input with which the runner fails on a server timing
   difference instead of rolling out, which makes the answer WILL NOT.

The rung's go-ahead is not due until these exist: decision 13's condition is unchanged.

### 11.6 The clock offset (built locally; nothing hosted)

Ran first, on the code as it was, with the recipe runtime and an injected skew: a publisher 5 s ahead with 20 ms of
transit failed a healthy run at two gates with no age recorded; 5 s behind read 5,020 ms for 20.

Built, for hosted manifests 25 to 31: each publisher and subscriber first runs a new recipe command, `clock.offset`, which reads the
API's `GET /api/time` and records the agent's offset and its uncertainty in its result. The publisher's stamp and
each subscriber's arrival are then put on the API's clock before the age is taken. An age below zero by no more than
the two agents' uncertainties is recorded as 0 and counted; anything lower, or a missing stamp, fails the gate as
before. An agent that gets no reading fails at that command. Each publisher and
subscriber reads the clock again after its last frame, and both readings are in the figures record, so drift or a
step during the window shows; a second reading that fails is recorded and fails nothing.

Ran, 15 Chromium agents, in-memory API, the full 5 minutes of manifest 26 on the slice's first version:

| Clocks                           | Agents passed | Frames observed                                       | Offsets measured       | Ages        |
| -------------------------------- | ------------- | ----------------------------------------------------- | ---------------------- | ----------- |
| As they are                      | 15 of 15      | 600 of 600 at all 14 subscribers                      | 0 to 1 ms, within 5 ms | 8 to 196 ms |
| Set from 5 s behind to 4 s ahead | 15 of 15      | 600 at ten subscribers; 599, 599, 598 and 598 at four | within 2 ms of the set | 8 to 551 ms |

The second run is not a clean pass: see 11.7.

The finished slice ran the full 5 minutes once more with the clocks as they are: 15 of 15 agents, 600 of 600 at every
subscriber, offsets of 0 to 2 ms before and 0 to 1 ms after, no layout event in the window. The skewed run was not
repeated on it.

Only a hosted run shows the skew between runners, the round trips to the
API, and whether the replicas answer from one clock.

**A platform finding, reported and not changed here.** A browser whose clock is ahead of the API's by a message's
lifetime or more sends and forwards nothing over RTC. Read: the deadline is set on the server's clock
(`browser-rallar-message-sender.ts:301`) and checked against `Date.now` (`qrtc-data-channel.ts:238`, `:1225`). Ran:
with a 5 s lifetime a publisher 4 s ahead reached every subscriber and one 5 s ahead reached none; the data channel
alone answers `expired` at 5 s ahead and not at 4. Fixed since on `main`
by #1249, which judges the deadline by the server's clock (D1166); this case was not run again here.

### 11.7 Frames lost at a layout re-plan (cause found; fixed on `main` by #1249)

Found in the skewed run of 11.6: frame 312 (sent at 156.89 s) did not reach two subscribers and frame 313 (157.42 s)
did not reach four, 6 of 8,400 deliveries, as layout version 5 was announced from 156.76 s. The publisher admitted
600 of 600 and every gate passed. The server's log names the re-plan an RTT refinement; no operator action made it.

Cause. Read: a page stamps the moment a layout was replaced with `Date.now`
(`initialise-browser-cache-repositories.ts:18`), and the RTC overlay manager tests the stamp against the server's
clock (`initialise-browser-middleware.ts:357`; `overlay-layout-transition.ts:30` refuses a negative elapsed time). A
page ahead of the API by S has no make-before-break overlap (D645) for S after each re-plan: it stops forwarding over
the old edge before the new one is up, and refuses copies from its old parent. Ran, with the real functions: at 2.5 s
ahead the old edge is admitted from 2.5 s after the change and not before; at 8 s behind nothing is forwarded over it.

Ran, 15 Chromium agents, 90 frames at two a second, up to four re-plans a run made by the room's owner, 1,260
deliveries a run; lost deliveries recounted from the raw events for 16 of the 21 runs:

| Clocks                                       | Carrier                | Runs | Lost in each run |
| -------------------------------------------- | ---------------------- | ---- | ---------------- |
| Agree                                        | `rtc`                  | 5    | 0, 0, 0, 0, 0    |
| Agree                                        | `rtc-with-ws-fallback` | 1    | 0                |
| 5 s behind to 4 s ahead                      | `rtc`                  | 4    | 39, 47, 17, 16   |
| 5 s behind to 4 s ahead                      | `rtc-with-ws-fallback` | 2    | 0, 23            |
| Only the slow ones of that set               | `rtc`                  | 2    | 0, 0             |
| Only the fast ones of that set               | `rtc`                  | 2    | 1, 6             |
| All 4 s ahead                                | `rtc`                  | 1    | 16               |
| All 4 s ahead                                | `rtc-with-ws-fallback` | 1    | 22               |
| Odd agents 8 s behind                        | `rtc`                  | 1    | 15               |
| No re-plan; agree, and 5 s behind to 4 ahead | `rtc`                  | 2    | 0, 0             |

Every one of these runs was reported as passed. The gates that let them pass are the manifests' own 5 % ones: a
subscriber passes from 570 of 600 frames observed, and the publisher from 570 of 600 admitted. The hosted judge
(11.5, item 2) counts each admitted frame at each subscriber instead.

The finding went to the orchestrating session and to #1249, which puts the stamp and the test on one clock.

### 11.8 The same runs with #1249's fix

Ran on a local merge of this branch with #1249 at `097e218`; its later head `f2628754` has the same product code. Same
driver, 15 agents, 90 frames, 1,260 deliveries a run. "Withdrawn" is a frame the publisher's own page replaced with the
next one before sending it: it was never admitted, so it is not a lost delivery.

| Clocks                                  | Carrier                | Without the fix | With it: lost of the admitted | Withdrawn frames |
| --------------------------------------- | ---------------------- | --------------- | ----------------------------- | ---------------- |
| 5 s behind to 4 s ahead                 | `rtc`                  | 39, 47, 17, 16  | 0, 0, 0, 2                    | 0                |
| All 4 s ahead                           | `rtc`                  | 16              | 4, 2, 1                       | 0                |
| 5 s behind to 4 s ahead                 | `rtc-with-ws-fallback` | 0, 23           | 6, 0                          | 1 in the first   |
| All 4 s ahead                           | `rtc-with-ws-fallback` | 22              | 3, 0                          | 0                |
| Odd agents 8 s behind                   | `rtc`                  | 15              | 0                             | 0                |
| Agree                                   | `rtc`                  | 0 in seven runs | 0, 0, 2                       | 0                |
| Agree, three busy processes on the host | `rtc`                  | 3, 2            | 3, 0                          | 1 on each side   |

A third busy run without the fix never started and is not counted.

**What is left is not the clocks'.** It happens with clocks that agree, and without the fix. Two kinds:

- **Overtaken.** The frame is latest-wins: a receiver that already holds a newer frame refuses the older one ("Message
  superseded by"), and does not pass it on. In every losing run with the fix but one, at least one of the agents that
  missed the frame had refused it so; others in those runs got no copy at all, which fits an agent above them having
  refused it but was not traced for each. It happened within about 1.1 s of a layout change, on frames 0.8 to 2.5 s old.
- **Not explained.** One run with agreeing clocks and the fix (frame 47, 2 deliveries): two layouts were accepted about
  0.4 s apart, and agent 09 held the frame with an open connection to agent 12, its child in the layout just replaced,
  and sent it no copy. No refusal is recorded. Not traced further, and not shown to be the fix's or older.

**Ruled (D1181).** A skipped frame is counted and shown on its own, not as a loss. Any other missing frame fails the
run, and so does one that cannot be proven to be a skip. Of the 23 deliveries lost with the fix, 15 were refused by the
agent that missed them, 6 got no copy in runs where another agent had refused the frame, and 2 are the unexplained
loss, traced in 11.9.

**How long a new connection takes to open.** From a layout's acceptance to the lane being ready, over 35 runs and about
1,970 connections: half within 0.6 s, the slowest 4.4 s, on the loaded host. None came near the 7.5 s for which the old
edge still forwards. Two readings of 13.2 s are one connection's two ends, opened in 0.4 s by the next layout and timed
from the previous one. Loopback only: a hosted network was not measured.

**The bundle budget.** The headless budget is 490 KiB, the figure #1248 and #1262 also set.

Not verified: how often a refinement happens in a real room; any of this on hosted machines.

### 11.9 The unexplained loss traced: two gaps when layout changes come close together

Neither is the clocks' and neither is #1249's: both appear on the base without it. Every dispatch of every agent was
logged in a scratch build. All clocks agreed.

**Both gaps are closed by D1439 (2026-12-28, #1498):** a page keeps its route until the new one works, and serves every
replaced layout for at least 7.5 s. What this section says is how it was before.

**Gap 1: an open connection of an older replaced layout goes unused.** A sender or relay forwards over the accepted
layout and the most recently replaced one only, while a receiver admits every replaced layout still in its window
(`resolve-rtc-room-routing-edges.ts:82`). When a second change comes before the first one's connections open, the
connections that work belong to the layout before that, and nothing is sent on them. Ran on the real function: after one
change agent 09 sends to 12; after two changes 388 ms apart it does not, and still admits 12. Ran live, on the base: the
one delivery a run lost was agent 12's, whose neighbour 06 held the frame with an open connection on a layout replaced
574 ms before, 157 ms after the newest change. This is what D645 says: the maintainer ruled on 2026-11-14 that
"forwarding stays on the most recent one". The original loss (11.8, frame 47) fits it; that run had no such log.

**Gap 2: the overlap is off when the layout that arrives is not the one first named.** A group snapshot can name a
newer layout before that layout reaches the page. The page then drops the layout it holds and records its replacement by
the named one. If a still newer layout arrives instead, the record is cleared
(`compute-accepted-layout-transitions.ts:36`), as D645 states. Until then the agent has no layout, and after it the agent
neither sends over the old connections nor admits its old neighbours. Ran on the real function: the record is kept when
the named layout arrives and is `null` when the next one does. Ran live: an agent with no record within 7 s of accepting
a layout was seen in 9 of the 25 traced runs that started, one of them on the base and two with changes 9 s apart. Eight
of the nine lost nothing by it that could be shown; one lost 69 deliveries, 40 of them recorded by the agent as unauthorized.

Ran, 15 agents, pairs of layout changes 200 to 500 ms apart every 6 s. Lost of the admitted frames, per run:

| Forwarding                                                  | Lost                    | Copies received per delivery |
| ----------------------------------------------------------- | ----------------------- | ---------------------------- |
| As it is, base                                              | 17, 1, 0, 0             | 1.64 to 1.75                 |
| As it is, with #1249                                        | 4, 8, 12, 18            | 1.68 to 1.86                 |
| Trial: over every replaced layout in its window, with #1249 | 0, 0, 0, 0, 0, 1, 1, 69 | 1.71 to 2.29                 |

In the trial no delivery was lost to gap 1. The two single losses are skips (D1181); the 69 are mostly gap 2, which the
trial does not touch. One more trial run did not start. The trial is a scratch edit without tests, not a proposal of code.

The pairs were made on purpose. How often two changes come this close by themselves was counted later (D1230): 4 times in
262 layout changes while up to 8 of 15 players kept leaving and rejoining, never in 30 minutes of steady play. Not
verified: a hosted room. Among the runs with changes 9 s apart, one loss of this kind was seen, where an RTT refinement fell beside a requested change. Fault
1 makes sessions leave and return together, which may do the same; that was not run.

Both gaps were known as text: the first was accepted as a stated limit on 2026-12-02 (D907, R11), and D648 keeps the
history "only for the identity the newest record names". Ruled 2026-12-23 (D1230): a
stated limit for 1.0, with the finished fix kept. Ruled again 2026-12-25 (D1352): a repair of gap 2 is built in; what this section says of gap 2, of D648 and of D96
is how it was before. Gap 1 stayed until D1439. The table above counts skips as lost and leaves out frames that reached nobody. Recounted by the judge
of 11.10, which lists proven skips apart, with #1249: neither fix lost 27 of 4,984 deliveries in 4 runs, the second gap's trial fix alone 56 of 10,066 in 8, both
trial fixes 17 of 10,010 in 8. Of these, 42 and 14 were frames sent while the publisher's page held no layout: over
`rtc` alone an unreceipted send is not held then (D96), and its handle ends `failed`, `unroutable`/`no-route` (ran on
the real admission path).

### 11.10 The judge step (built, proven locally; nothing hosted)

`apps/rallar-black-box/scripts/publication-workload-verdict/write-publication-workload-verdict.ts` reads a run's
downloaded artifacts and writes a verdict beside them. The hosted recipe runner's workflow calls it after the run. Exit
0 is a pass, 1 a fail, 2 evidence from which no verdict can be given. The local browser spec uses the same judge.

- Every admitted frame that did not arrive is a loss, one that reached no subscriber included. It is counted apart, as
  overtaken, only when the pages' logs prove that a newer frame came first (D1181).
- A run that has not ended, a cut event log or a row that cannot be read gives no verdict, never a pass.
- A publisher that admitted nothing, or whose every frame the fault dropped, fails.

Ran over 157 recorded local runs, many made to fail: 67 passed, 73 failed, 17 unusable (unfinished, or without results). No hosted run, and no workflow run, has used it.

### 11.11 One of three API processes ends: a clean stop loses frames, a kill does not

Ran, 15 agents, three API processes on PostgreSQL, one ended while the publisher sent, back after 30 s; 4 to 6 agents cut
off, the publisher among them each time; 90 frames in each run. Nine runs each way: three without #1249, three with it
and three with the trial fixes of 11.9 as well.

| How it ends                 | Runs with no loss | Deliveries lost per run  |
| --------------------------- | ----------------- | ------------------------ |
| SIGKILL                     | 9 of 9            | 0                        |
| SIGTERM (what fault 1 does) | 0 of 9            | 28 to 118 of about 1,240 |

**Cause.** A clean stop closes every socket, and each close queues the session's removal from the room
(`ws-lifecycle-service.ts`, `observeClose`). In the logs of the nine clean stops the cut-off sessions were removed within
about 1.1 s; in the nine kills none was, since a killed server's sessions end only when its lease lapses, 126 s by
default, and every agent had a new socket within about half a second. Of the 605 lost deliveries, 280 were sent while the
publisher's page held no layout, 125 while it was cut off and still used the old one, 67 to receivers just back, 5 to
receivers out of the room, and 128 to receivers that were never cut off.

So D1144's rule for fault 1, "every admitted frame arrives", failed on a clean stop as the platform was before #1289 (D1225, D1227). A deployment
stops servers too: `02-deploy-controller.sh` and `08-rollout-controller.sh` stop every replica and then start them all.

**Tried on a scratch copy, not proposed as code: a stopping server leaves the removals to the lease.** All runs with the
trial fixes of 11.9, 90 frames, 1,260 deliveries:

| What happens                             | As the platform is                            | With the trial change                                                      |
| ---------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------- |
| One server stops cleanly                 | 0 of 9 runs without loss                      | 6 of 6 runs without loss                                                   |
| Every server stops, then starts, 3 runs  | 549, 634 and 645 deliveries lost              | 71, 96 and 319 lost; the cause of the rest is not traced                   |
| A player closes the page during the stop | removed at once; everyone misses 2.3 to 3.5 s | removed after 115 to 117 s; those behind that player missed 19 s and 114 s |

Without the second fix of 11.9 the trial change lost 6 deliveries in the one valid run of a clean stop.

The last row is a fault the platform already has after a kill: a relay's neighbours see its data channel close within
0.2 s and stop sending to it, but the server is not told, so everyone behind it gets nothing until the next layout. In
one killed run eight players got nothing for the 32 s that were left; in another the player who left had nobody behind.
D1042 accepts a crashed relay as a 1.0 limit, printed as 0.8 to 1.6 s. Three runs with every server up fit that: updates
sent up to 0.7, 1.0 and 1.1 s after the relay left were missed, two or three per player. The limits page now names the
killed server's case beside it.

The maintainer was asked with three options: state the loss as a limit, leave the removals to the lease, or let fault 1
kill the server instead. The answer is D1225, on `main` with #1289 (11.5, item 3).
