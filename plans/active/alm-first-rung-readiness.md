# ALM 1.0: readiness of the first hosted rung

What is proven for the 16 runs of the first hosted rung, by which run, and what is open. The maintainer
decides on the go-ahead with this table; nothing here starts a hosted run. The plan it serves is
[`alm-hosted-chain-preparation.md`](alm-hosted-chain-preparation.md) (sections 4, 6 and 11).

Each figure is marked: **ran** (a run on 2026-12-24 for #1333, on one 4-vCPU machine with all 15 pages, one
run each unless a count is given), **hosted** (read from a hosted run's artifact or log), **read** (from the
code or the plan) or **estimate**.

## 1. The parts of a run

| Part                                                          | State          | Evidence                                                                                    |
| ------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------- |
| Manifests 27 to 30 at the full payload                        | proven locally | ran: section 2. Manifests 26 and 31 ran earlier (section 11.2 of the plan)                  |
| Fallback, steady, on three API processes with PostgreSQL      | proven locally | ran: 15 of 15 agents, 8,400 of 8,400 frames                                                 |
| Judge: pass and fail                                          | proven locally | ran: passed five full runs, failed the run with the stopped replica                         |
| Stopping and starting one replica on systemd                  | proven locally | ran: section 3                                                                              |
| Memory of each API replica, store rows                        | proven hosted  | hosted: manifests 01 to 05a. The first count was cut off once in ten; its limit is now 15 s |
| Deliveries survive a clean stop of a replica                  | open           | needs #1289; without it ran: 45 of 8,400 frames lost                                        |
| Fault 1 on `rtc`, and `rtc` and `ws` on three processes       | open           | only fallback ran with a stopped replica, and at full length on three processes             |
| Fault 1 inside a hosted run                                   | open           | designed in section 4; waits for #1289                                                      |
| Connect times, direct or relayed pairs, periodic ALM counters | proven locally | ran: three whole runs with them, all passed; cost in section 2.1                            |
| 15 browsers on five runners against the hosted API            | open           | only a hosted run proves it: no hosted 15-agent delivery pass is on record                  |

## 2. Local runs

600 frames at 500 ms from one publisher to 14 subscribers.

| Manifest                              | API                                        | Observed | Lost        | Slowest  | Run   | Judge  |
| ------------------------------------- | ------------------------------------------ | -------- | ----------- | -------- | ----- | ------ |
| 27 `ws`                               | one process, in memory                     | 8,400    | 0           | 267 ms   | 330 s | passed |
| 28 fallback                           | one process, in memory                     | 8,400    | 0           | 135 ms   | 327 s | passed |
| 29 `rtc`, 10 % loss                   | one process, in memory                     | 8,400    | 0           | 226 ms   | 330 s | passed |
| 30 `ws`, 10 % loss                    | one process, in memory                     | 7,644    | 756, seeded | 446 ms   | 328 s | passed |
| 28 fallback                           | three processes, PostgreSQL                | 8,400    | 0           | 835 ms   | 326 s | passed |
| 28 fallback, one replica stopped 30 s | three processes, PostgreSQL, without #1289 | 8,355    | 45          | 2,507 ms | 338 s | failed |

In the last run 42 frames were lost around the stop. Three subscribers also lost frame 317, about a minute
after the replica was back. No connection failed: one of them, the relay of the other two, was about 0.7 s late with
a room change that came with a new layout, held the frame back for it, and refused it when the next frame had overtaken
it. The judge counts these three as skipped since D1313; the run fails either way, for the other 42.

### 2.1 What the recorders cost

Manifest 28, 15 Chromium pages and one in-memory API on one host, with and without the recorders (D1307) in turn (ran):

| Measured                                               | Without            | With               |
| ------------------------------------------------------ | ------------------ | ------------------ |
| Observed frames, three whole runs each                 | 8,400, three times | 8,400, three times |
| Slowest frame                                          | 250 to 291 ms      | 257 to 330 ms      |
| API, share of a core                                   | 26 to 29 %         | 23 to 30 %         |
| Control server, share of a core                        | 5.7 to 6.5 %       | 5.6 to 6.5 %       |
| All browser processes, share of a core, four runs each | 101 to 111 %       | 100 to 117 %       |
| All browser processes, memory, four runs each          | 1,744 to 1,796 MB  | 1,756 to 1,818 MB  |
| Stored stats row, median                               | 2.1 kB             | 4.3 to 4.5 kB      |
| `events.jsonl` of a run                                | about 54 MB        | about 57 MB        |

No cost in processor time or delivery age shows above the spread of the runs. The rows and the artifact grow.
In the run looked at in detail all 20 pairs were direct. That a relayed pair is read as relayed is proven by unit tests
only; the first hosted run with one shows it.

## 3. The fault script on real units

`18-fault-api-replica.sh`, unchanged, on systemd 255 with three replicas and PostgreSQL 16, each case once (ran):

| Case                                           | Result                                                                                          |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Hold of 30 s                                   | stopped in 76 ms, down 30.0 s, healthy 1.0 s after the start; the other two answered every poll |
| The controller lock is held                    | refused, nothing stopped                                                                        |
| Another replica is down                        | refused, nothing stopped                                                                        |
| The terminal goes away, or TERM                | the replica is started again at once                                                            |
| KILL                                           | **the replica stays stopped**, so the workflow needs a last step that starts every unit         |
| The store-failure mark appears during the hold | the replica does not come back and the record says `unhealthy`                                  |

Only a hosted run proves: SSH from the runner as the deploy user, Caddy's own switch to the other replicas (a
stand-in proxy ran here), and how the real players' pages behave.

## 4. Fault 1 inside a hosted run: the design

To build after #1289, in this order:

1. **When.** The control server already shows each agent's statistics every 5 s. When 14 subscribers count
   messages, the window is open. Ran: the stop came 60 s after that, at frame 125 of 600.
2. **Hook.** `14-run-distributed-recipe.sh` starts script 18 beside the run, as it does the recorder, for a manifest
   that names a fault, and keeps its record among the artifacts.
3. **Last step.** The runner workflow starts every API unit with `always()`, for the KILL case.
4. **Judge.** Void when the record does not say `recovered` or the stop lies outside the window; otherwise pass or
   fail by the gates of the ruling (D1225, D1227).

## 5. What the rung costs and touches

| Question                                   | Answer                                                                                                                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runs                                       | 16: three carriers steady twice; fault 1 on `rtc` and fallback twice; seeded loss on three carriers twice (read)                                                                      |
| Wall time                                  | about 11 min a run, about 3 h in all (estimate, from the plan)                                                                                                                        |
| Runner time                                | about 50 job-minutes a run, 700 to 800 in all; not billed, the repository is public (estimate)                                                                                        |
| Players during the 12 runs without fault 1 | 15 more sessions in a room of their own (read)                                                                                                                                        |
| Players during the 4 fault runs            | each stops one of three API processes for 30 s; every player connected to it reconnects, and until #1289 is live can lose updates (ran, with the run's own pages)                     |
| API restart                                | none asked for with `rollout_control_plane` `false`, but a different `server_timing` can still cause one (read)                                                                       |
| Left behind for good, a run                | 15 users with about 7 state rows each, and one room with about 7 (ran)                                                                                                                |
| Left behind for a day, a run               | about 3,000 inbox and outbox rows (ran)                                                                                                                                               |
| Relayed traffic                            | cannot be bounded by a run: the pages use whatever ICE servers the API returns. In `local` mode it returns none, so nothing is relayed; which mode the hosted API uses is open (read) |

The hosted store also holds about 755,000 inbox rows and 577,000 result rows of October 2026 that have no end (hosted, run
51579299615). They stay, and #698 stopped that kind (ran). So for a run's own rows compare an `inspect` before with one after,
or count the current month only.

## 6. Before the go-ahead

- #1289 on `main` and live, then fault 1's hosted parts.
- The maintainer's word on the runs.
- The next `inspect` proves D1309 on the live store: it counts by month of creation, and December 2026 held 18 queue rows
  with expiry year 9999 on 2026-12-24 (run 51579299615, hosted), before D1309 was live. That number must not grow.

At the start, and for each run (read, from sections 4.1 and 11.2 of the plan):

- The operator's `inspect` shows no `RALLAR_RTC_TOPOLOGY_*` key in the API's environment; run 51579299615 of 2026-12-24
  showed none (hosted). It needs the full commit as `ref`; `main` is refused. With the
  `MESH_MIN_SIZE=51` that manifests 07 and 09 set, every run fails at the owner's config assert.
- `target_agent_count` 15, `agents_per_job` 3, and a `room_id` of the run's own: the default is one fixed room.
- No merge to `main` between the two runs of a pair. GitHub does not hold a deployment back for a run.
- Proposal: judge the first steady run whole, with its recorder's file and its artifacts, before the other 15 are
  started. No hosted delivery pass with 15 agents is on record.
