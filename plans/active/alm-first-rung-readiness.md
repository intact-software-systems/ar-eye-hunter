# ALM 1.0: readiness of the first hosted rung

What is proven for the 16 runs of the first hosted rung, by which run, and what is open. The maintainer
decides on the go-ahead with this table; nothing here starts a hosted run. The plan it serves is
[`alm-hosted-chain-preparation.md`](alm-hosted-chain-preparation.md) (sections 4, 6 and 11).

Each figure is marked: **ran** (a run on 2026-12-24 for #1333, on one 4-vCPU machine with all 15 pages, one
run each unless a count is given), **hosted** (read from a hosted run's artifact or log), **read** (from the
code or the plan) or **estimate**.

## 1. The parts of a run

| Part                                                          | State          | Evidence                                                                                                                                                                                                                                       |
| ------------------------------------------------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manifests 27 to 30 at the full payload                        | proven locally | ran: section 2. Manifests 26 and 31 ran earlier (section 11.2 of the plan)                                                                                                                                                                     |
| Fallback, steady, on three API processes with PostgreSQL      | proven locally | ran: 15 of 15 agents, 8,400 of 8,400 frames                                                                                                                                                                                                    |
| Judge: pass and fail                                          | proven locally | ran: passed five full runs, failed the run with the stopped replica                                                                                                                                                                            |
| Stopping and starting one replica on systemd                  | proven locally | ran: section 3                                                                                                                                                                                                                                 |
| Memory of each API replica, store rows                        | proven hosted  | hosted: manifests 01 to 05a. The first count was cut off once in ten; its limit is now 15 s                                                                                                                                                    |
| Deliveries survive a clean stop of a replica                  | proven locally | ran with #1289: 7 of 8 full runs lost none, one lost 2; with D1326 too: 7 of 8 lost none, one lost 5 before the repair of D1352; without either 4 of 4 lost 17 to 54 of 8,400. With all repairs, 2026-12-26: 16 of 16 lost none (section 4)    |
| Fault 1 on `rtc` and on fallback                              | proven locally | ran: manifests 32 and 33, four times each, through the hosted run's own scripts and judge, and the same again with D1326: 33 passed all four, 32 three of four. With all repairs each passed 8 of 8, and 6 of 6 on the later build (section 4) |
| `ws` at full length on three processes                        | open           | ran on one process only                                                                                                                                                                                                                        |
| Fault 1 inside a hosted run                                   | open           | built (section 4); only a hosted run proves the parts named there                                                                                                                                                                              |
| Connect times, direct or relayed pairs, periodic ALM counters | proven locally | ran: three whole runs with them, all passed; cost in section 2.1                                                                                                                                                                               |
| 15 browsers on five runners against the hosted API            | proven hosted  | hosted: run 51938332485 of 2026-12-26, manifest 26, `rtc`, 5 min without a fault: 8,400 of 8,400 deliveries, none overtaken. One run; `ws`, the fallback and the faults have not run hosted                                                    |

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
| KILL                                           | **the replica stays stopped**; the workflow's step starts every unit (section 4)                |
| The store-failure mark appears during the hold | the replica does not come back and the record says `unhealthy`                                  |

Only a hosted run proves: SSH from the runner as the deploy user, Caddy's own switch to the other replicas (a
stand-in proxy ran here), and how the real players' pages behave.

## 4. Fault 1 inside a hosted run

Built. Manifests 32 (`rtc`) and 33 (fallback) are manifests 26 and 28 with the fault named in their metadata.

1. **When.** `20-fault-api-replica-in-window.sh` waits until all 14 subscribers count messages in the control server's
   statistics, waits 60 s more and becomes script 18.
2. **Hook.** `14-run-distributed-recipe.sh` checks the fault before it creates the run, starts script 20 beside it and ends
   it with the run. The record, `api-replica-fault.json`, is among the artifacts.
3. **After the run.** The runner workflow starts every API unit with `always()` (`21-start-api-replicas.sh`), for the KILL
   case. Ran on real units: all three ran again after 0.1 s; while script 18 still held the lock it waited for it.
4. **Judge.** The rule of D1144: every admitted frame arrives once, every dropped session is connected again within 45 s of
   the replica being healthy, and the run is void when no session dropped. It is also void when the stop has no record, was
   refused, interrupted or failed, or came outside the window. A replica that was started and does not answer within its
   health wait makes the run **failed**: decided by the orchestrator, 2026-12-24, as the stricter reading, because D1144 does
   not name the case.

| Run, three processes on PostgreSQL, with #1289 | #1289 at  | Lost of 8,400 | Slowest | Pages dropped | Longest away | Judge  |
| ---------------------------------------------- | --------- | ------------- | ------- | ------------- | ------------ | ------ |
| 33 fallback                                    | f5ae2671a | 0             | 0.7 s   | 3             | 0.6 s        | passed |
| 33 fallback                                    | f5ae2671a | 0             | 2.0 s   | 9             | 1.7 s        | passed |
| 32 `rtc`, the publisher cut off too            | f5ae2671a | 0             | 1.8 s   | 9             | 1.0 s        | passed |
| 32 `rtc`, the publisher cut off too            | f5ae2671a | 0             | 1.1 s   | 5             | 0.8 s        | passed |
| 33 fallback, the publisher cut off too         | 609be5120 | 0             | 0.6 s   | 6             | 0.7 s        | passed |
| 33 fallback                                    | 609be5120 | 2             | 0.6 s   | 4             | 1.3 s        | failed |
| 32 `rtc`, the publisher cut off too            | 609be5120 | 0             | 0.5 s   | 5             | 0.6 s        | passed |
| 32 `rtc`, the publisher cut off too            | 609be5120 | 0             | 0.7 s   | 3             | 1.1 s        | passed |

In the failed run a page without its server connection refused a frame sent under a newer layout, and the layout came 0.22 s later.
The page read the room's state and tried once more, but that read brings no layout. The page behind it missed the frame too. `main`
without #1289 has the same gap. D1326 lets such a frame wait for the layout.

| Run on `main` with D1326 (ed2292e6e)   | Lost of 8,400 | Slowest | Pages dropped | Longest away | Judge  |
| -------------------------------------- | ------------- | ------- | ------------- | ------------ | ------ |
| 33 fallback                            | 0             | 0.5 s   | 4             | 0.6 s        | passed |
| 33 fallback, the publisher cut off too | 0             | 0.7 s   | 6             | 1.0 s        | passed |
| 33 fallback                            | 0             | 0.8 s   | 4             | 0.8 s        | passed |
| 33 fallback                            | 0             | 0.5 s   | 4             | 1.6 s        | passed |
| 32 `rtc`, the publisher cut off too    | 0             | 0.8 s   | 6             | 1.2 s        | passed |
| 32 `rtc`                               | 0             | 0.5 s   | 7             | 1.4 s        | passed |
| 32 `rtc`                               | 0             | 1.1 s   | 5             | 0.7 s        | passed |
| 32 `rtc`                               | 5             | 0.9 s   | 5             | 1.1 s        | failed |

D1326 kept two frames in these eight runs: one was let in, the other is among the 5 lost. All 5 come from the limit of D1230. The
layout changed twice within a second, and the page that fed two others got a newer layout than the one its room state had named, so
it no longer took frames from its old neighbour nor passed them to its old child. The new link opened 10 ms too late. The four
fault runs wait for D1326, D1352, D1353, D1354 and D1359, all on `main` since 2026-12-26, to be live; the other 12 do not. The repeat of the local fault runs with all five is done, see the end of this section.

On the final head with newer `main` (1fdaa96ab) manifest 33 passed and **manifest 32 failed**: 1 lost, 4 overtaken. Frame 439
was sent 160 s after the stop, while the layout changed. The lost page's new relay had the frame 0.3 s before the link between
them opened, and on the old way the next frame overtook it. No frame waited for its layout in that run, which is not proof that
D1326 has no part in the slowness. A run without any fault can fail this way too.

A made case shows what D1326 does: every third page got the server's messages 1 s late for the first 5 s after the stop. `main`
lost 34 deliveries in 2 of 4 runs; with D1326 4 of 4 runs lost none, and five frames that `main` would have given up were let in.

A further run failed while its pages connected, because the test machine lacked a network interface: nothing was
stopped, and the judge said void.

The same `main` (60d8d1356) without #1289 failed all four runs, with every dropped page back within 1.4 s: manifest 33 lost 53
and 17 deliveries, manifest 32 lost 29 and 54, of frames sent in the first 5 s after the stop.

**Repeated with all repairs on 2026-12-26** (`main` 590dd705a, one of three API processes stopped for 30 s; the coordinating session's
runs, read here and not run): manifest 32 passed 8 of 8 and manifest 33 passed 8 of 8. All 134,400 deliveries arrived, none lost,
overtaken, twice or later than 1 s; the slowest took 891 ms. The longest time a page was away was 1,471 ms, and the publisher sat on the
stopped process in 6 of the 16 runs. Sixteen runs without a loss leave room for a rare one: at 95 % confidence the share of runs that lose
something is below about 17 %. These updates ask for no receipt. The case of D1359, an update sent
while a link to a new neighbour is still opening, came up once in the sixteen runs: one update, and it reached all 14 pages. So these runs
are no evidence for D1359; that is its own tests with links held shut (#1399).

**With receipts, the same day and the same `main`** (the coordinating session's runs, read here): four runs with manifest 33's room and
fault and a changed recipe that is kept outside the repository. All 1,200 `hop` and all 1,200 `subtree` messages were confirmed, 262 of each
around the stop. None was confirmed falsely, and none failed though every page had it. All 33,600 deliveries arrived, the slowest after
699 ms. The publisher's own connection fell in 3 of the 4. What they do not show: nothing was lost, so no receipt could be false; every
receipt went over RTC and none over the WebSocket fallback; and four runs bound the share of runs with a false receipt only at 53 % (95 %
confidence).

**Repeated on the build with D1372, D1373, D1388 and D1390, 2026-12-26**, 18:59 to 21:27 UTC (another session's runs, read here): `main`
769e82af5 with #1441 and #1440 merged in locally. #1441 is on `main` with the same code; #1440 (D1389, how often a page reads one RTC value)
merged after the first eight runs (`0bc825cd1`), so this is `main` with that change. One machine, PostgreSQL, 15 pages, one of three API processes stopped for 30 s.

| Runs                                | Passed | Arrived          | Slowest                  | Longest away             | Publisher on the stopped process |
| ----------------------------------- | ------ | ---------------- | ------------------------ | ------------------------ | -------------------------------- |
| Manifest 32, `rtc`                  | 6 of 6 | 50,400 of 50,400 | 1,322 ms, over both rows | 1,493 ms, over both rows | 4 of 12, over both rows          |
| Manifest 33, `rtc-with-ws-fallback` | 6 of 6 | 50,400 of 50,400 |                          |                          |                                  |

None was lost, overtaken or delivered twice. Twelve runs without a loss leave room for a rare one: below about 22 % of the
runs at 95 % confidence. The slowest times cannot be compared with the series above, which ran on another machine. On one machine the slowest
delivery of a run was 249 to 1,322 ms over these 12 runs, against 200 to 1,167 ms over 8 runs of 590dd705a; no difference is proven, and
equality is not either.

Four more runs with receipts over `rtc-with-ws-fallback`: all 1,200 `hop` sends were confirmed over RTC, and 1,199 of 1,200 `subtree` sends;
the last one was confirmed by the server after about 8 s. None was confirmed falsely, none failed, none was lost. The limits page states that one case.

How they are run: the rig is a private systemd that runs the repository's own hosted scripts. It is not in the repository; the session that ran them
keeps it. Its `share/run.sh <32 or 33> <label>` fills in the manifest (`materialize-hetzner-run-manifest.mjs`), starts 15 pages
(`headless-worker.ts`), waits with `16-wait-for-control-agents.sh` and runs `14-run-distributed-recipe.sh`, which stops the process through
`20-` and `18-`. The judge is the command of
[the workload document](../../packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md). The runs with receipts take manifest 33 with
its publisher loop replaced by one `hop` and one `subtree` send a second, 300 of each, lifetime 30 s, each receipt read 35 s later, and are judged
from `events.jsonl` and `results.jsonl`.

**While players join and leave, the same day** (the coordinating session's runs, read here; no rung run does this): 15 pages in a tree, one
update a second, somebody joining or leaving every 2.5 s, no receipts. About 2.6 to 3.2 % of the updates missed a page, on `main` before and
after #1393, #1399 and #1404 (042afdeac and 590dd705a); single runs 1.6 to 4.9 %. In the deciding round, old and new in turn over ten fresh
seeds, the new build missed 0.34 points less (95 % interval 1.06 less to 0.39 more, p 0.34). So no worsening is shown, and one above about 0.4
points is unlikely; the two are not shown to be equal either, as such a round finds a difference of 1.0 point in 8 of 10 cases. An earlier
comparison, not in turn, had the new build 0.44 points worse (p 0.031), which did not repeat. What moves the share most is whether a closed
tab was one that passes updates on.

Only a hosted run proves: SSH as the deploy user and a cancelled job, Caddy's switch of live sockets, reconnects and
relayed pairs over the internet, and real players on the stopped replica.

## 5. What the rung costs and touches

| Question                                   | Answer                                                                                                                                                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Runs                                       | 16: three carriers steady twice; fault 1 on `rtc` and fallback twice; seeded loss on three carriers twice (read)                                                                                                                                 |
| Wall time                                  | about 11 min a run, about 3 h in all (estimate, from the plan)                                                                                                                                                                                   |
| Runner time                                | about 50 job-minutes a run, 700 to 800 in all; not billed, the repository is public (estimate)                                                                                                                                                   |
| Players during the 12 runs without fault 1 | 15 more sessions in a room of their own (read)                                                                                                                                                                                                   |
| Players during the 4 fault runs            | each stops one of three API processes for 30 s; every player connected to it reconnects, and players can in rare cases miss an update, with D1326 too (ran, with the run's own pages)                                                            |
| API restart                                | none asked for with `rollout_control_plane` `false`, but a different `server_timing` can still cause one (read)                                                                                                                                  |
| Left behind for good, a run                | 15 users with about 7 state rows each, and one room with about 7 (ran)                                                                                                                                                                           |
| Left behind for a day, a run               | about 3,000 inbox and outbox rows (ran)                                                                                                                                                                                                          |
| Relayed traffic                            | cannot be bounded by a run: the pages use whatever ICE servers the API returns. In `local` mode it returns none; the hosted API does return them, as the runs of 2026-12-26 relayed 392,928 bytes (manifest 25) and 4,718 (manifest 26) (hosted) |

The hosted store also holds about 755,000 inbox rows and 577,000 result rows of October 2026 that have no end (hosted, run
51579299615). They stay, and #698 stopped that kind (ran). So for a run's own rows compare an `inspect` before with one after,
or count the current month only.

## 6. Before the go-ahead

In this order:

1. Done: fault 1's hosted parts are on `main` (#1360, f6421b480), and so is #1289 (dfc9c2184).
2. D1326 live; it is on `main` since 2026-12-25 (#1362, af78fa93e). Its local fault runs are done (section 4).
3. D1352 live; it is on `main` since 2026-12-25 (#1381, 0999df569): the maintainer ruled the repair of D1230 in on 2026-12-25. Three other causes are repaired
   separately: a relay without a layout (D1354, on `main` since 2026-12-25, #1393; since D1439 of 2026-12-28 a relay keeps the layout it holds until the new one works), and a new connection that opens late (D1353, on `main` since 2026-12-25, #1384), which cost 3 of 67,200 deliveries in eight runs with D1352's first version. The sender's side of the latter is D1359: a page's own messages over a link that is still opening, ruled 2026-12-25 "Build it for 1.0", on `main` since 2026-12-26 (#1399, 590dd705a). With all four on `main` the local fault runs were repeated on 2026-12-26: 16 of 16 passed (section 4). Only the four runs that stop a replica wait for 2 and 3.
4. The maintainer's go-ahead for the runs. Given on 2026-12-26 for one of the 16, manifest 26 once, and only after manifest 25 has passed; both passed that day. The rest, as 16 runs on the final build, that one included: given the same day, "Start the 16 runs when ready", relayed by the coordinating session. It does not cover manifests 07 and 09.

`GET /api/time` states the build that runs; read it before the first fault run. Each run's `api-host-figures.json` states it
for each replica.

Also:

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
