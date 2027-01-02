# Platform performance validation scripts

These scripts preserve the reusable shared-server harnesses created during the
July 2026 runtime performance validation pass. They are intended to make the
measured findings repeatable without checking in generated benchmark artifacts.

The July 2026 audit reports are git history. These scripts are the repeatable
harness. API-v1 state-write harnesses live under `apps/api-v1/scripts/perf/`.

## Motivation

The static audit produced several performance hypotheses around:

- eager state event listing loading full histories;
- broad runtime/app-data prefix scans;
- expired latest-value cache entries staying retained;
- per-recipient WebSocket JSON serialization;
- rate-limiter cache cleanup scans;
- queue runnable-row query behavior under dense and sparse distributions;
- CRDT quota byte-sum scans;
- WebRTC/RTC topology, signaling, reconnect, and retained-resource churn.

The scripts in this directory keep small, targeted validation workloads close to
the repository so future optimization work can collect before/after data using
the same shapes.

## Artifact Policy

Run outputs belong under `tmp/perf/`.

Do not check in:

- `tmp/perf/results/**`
- `tmp/perf/profiles/**`
- `tmp/perf/logs/**`
- `tmp/perf/artifacts/**`

The scripts are reusable; their outputs are local measurements and are expected
to vary by machine, Postgres state, runtime version, cache warmth, and load.

## Scripts

| File                                   | Purpose                                                                                                                                                                          |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runtime-validation-bench.ts`          | Bun benchmark harness for event parsing, runtime prefix reads, cache retention, rate limiter cleanup, state-sync recipient resolution, WebSocket serialization, and cache churn. |
| `summarize-runtime-results.mjs`        | Node helper that summarizes harness JSON into per-case duration and memory deltas.                                                                                               |
| `seed-perf-db.sql`                     | Synthetic Postgres fixture for runtime state, app data, state events, queue rows, and CRDT rows.                                                                                 |
| `explain-perf-db.sql`                  | EXPLAIN ANALYZE script for the seeded Postgres fixture.                                                                                                                          |
| `seed-perf-db-sparse-queue.sql`        | Worst-case sparse queue fixture and EXPLAIN for runnable-row selection.                                                                                                          |
| `client-list-fanout-bench.ts`          | Client snapshot fanout/pagination workload.                                                                                                                                      |
| `group-list-fanout-bench.ts`           | Group snapshot fanout/pagination workload.                                                                                                                                       |
| `counting-runtime-state-repository.ts` | In-memory counting runtime-state repository shared by the group list fanout harness and its unit test.                                                                           |

## RTC/WebRTC benchmark package

All RTC/WebRTC performance executables, their owning tests, exact commands,
inputs, measured production symbols, timing boundaries, validation, output
classes, and accepted/diagnostic status are catalogued in
[`packages/shared-rtc-bench/README.md`](../../../packages/shared-rtc-bench/README.md).
Use the private `@ar-eye-hunter/shared-rtc-bench` workspace for package checks.
The root commands `perf:rtc-baseline`, `perf:rtc-topology:delivery-log`, and
`perf:rtc-topology:replay-drain` retain their existing CLI grammar and now enter
that package directly. RTC production implementations remain authoritative;
the benchmark package measures them and does not reimplement RTC behavior.

RTC-B05 is also captured as a continuous browser observation stream. The
`RTC-B05 Performance Observation` workflow runs nightly at 03:17 UTC and by
manual dispatch, measures the `main` snapshot selected when the run starts,
and records the exact source commit rather than waiting for a permanently
stable head. Each verified result is retained as a workflow artifact and is
published through an observation-only pull request when
`RTC_OBSERVATION_PR_TOKEN` is configured with repository Contents and Pull
Requests access. Archive-only merges are excluded from product deploy and
supported distributed-manifest push triggers.

RTC-B06 E3-memory uses a separate manual-only workflow. It runs the governed
default, all-scenarios, and 100-cycle retention catalog attempts through the
actual three-browser memory-mode recipe, captures a controlled repeat only
when required, and publishes the same verified append-only archive shape under
`performance-observations/rtc-b06/**`. The producer strips inherited database,
ICE, and scenario configuration before applying the selected case.

Local capture and archive verification commands, archive contents, and
failure semantics are documented in the package README. Local outputs still
belong under `tmp/perf/`; only the scheduled publication path writes the
append-only `performance-observations/rtc-b05/**` or
`performance-observations/rtc-b06/**` repository stream.

## Wire meter

`npm run perf:wire` measures the bytes a room member receives and sends: in a two-member room without a director or a
game, idle and then with about five small messages a second, and in a two-player Grumpy Town round. It runs each workload
twice without compression and twice with API-v1's default, on servers of its own, and writes
`tmp/perf/wire-meter/report.md`. It takes about twenty minutes. No figure fails a run. It deletes the earlier results
first: to compare before and after a change, copy that folder away before the second run.

- The report states three instruments side by side: the server's `wsEgressBytesByTopicId`, the frames the browsers
  received, and a proxy that counts each connection's bytes. Read its first table before any other: where the
  instruments disagree by more than a few percent, a frame crossed the edge of the window or something is not counted.
- **Measured** figures were counted on the running system. **Derived** ones were computed from the recorded frames: what
  deflate leaves of them, and what they would hold without JSON text inside JSON text.
- The proxy cannot tell topics apart, so the only compressed figure per topic is a Derived one. It is computed with the
  sender's zlib: Bun's for the server, in a `bun` process of its own, and Node's for a browser. On the same frames Bun's
  left up to 22% more than Node's. Its context holds everything the connection carried before the window, as the real one
  does. "Derived against the wire" says how far it is from the proxy: more than 2% means a frame crossed the edge of the
  window, or that the calculation no longer does what the server does.
- Without a GPU, Grumpy Town sends more or fewer match frames from run to run, and its KiB/s follow. Choose the comparison
  by what a change does:
  - a message has another shape: bytes per message of that type. The match frames are a steady 2:1 mix of about 1.5 KB
    and 22 KB, so their mean says nothing about either size;
  - messages are gone: messages a second and KiB/s of that topic. Bytes per message do not show it;
  - the whole of Grumpy Town: "Received for each message of the pacing topic", the member's bytes divided by the match
    frames it received. The guest's stayed within 5% over six runs whose KiB/s were up to 36% apart. The host's did not:
    most of what it receives is not match traffic.
- In the idle room one of the two members sends the RTT reports, and not the same one in every run. Compare the
  "all members" rows there.
- A window fails when a page's WebSocket closed, opened or was replaced inside it. The moving Town window also fails when
  a player did not walk through it, when more than four live frames left RTC, or when the round no longer played at its end.
- Both players walk back and forth in the moving Town window. Until 2026-12-28 each held one key: in the run that read their
  positions, the guest stood at a wall after 2 s of the 20 and the host after 8. That gave a guest 584 to 616 B a match frame,
  against 614 to 640 B walking. Do not compare the two.
- RTC frames, the guest booking watch's notices, preflights and TLS overhead are not counted.
- The figures name topics and types only. No recorded frame is written.
- Set `WIRE_METER_CHROMIUM` to use an installed Chromium instead of Playwright's own.

### The wire budgets

`npm run perf:wire:budgets` checks the accepted limits in `packages/shared-test/wire-meter/wire-budgets.ts` (RW26,
RW28, RW32). It measures each budget's workload three times on servers of its own, takes about eight minutes, writes
`tmp/perf/wire-meter/budget-report.md`, and exits with 0 only when every budget is **within**:

| Budget                                                                                                  | Limit for each                                     |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| All that a moving Grumpy Town guest receives over the WebSocket, for each match frame                   | 460 B on the wire and 6,000 B before compression   |
| All that a member of an idle room of two receives, WebSocket and HTTP, for each renewal of its presence | 2,250 B on the wire and 7,500 B before compression |

- **Exceeded**: at least one run was above a limit. A median would hide it, and the limits already stand above the highest
  run they were set from.
- **Not measured**: a run gave no figure to trust, and no run was above a limit. That is never a pass. A run gives none when
  it failed or when a condition below did not hold. The report still gives the figures of its window.
- Either workload can fail without the other: each budget is judged by its own runs.
- The check takes the server's default compression, `server-default` in the report. An inherited `RALLAR_WS_COMPRESSION`
  replaces it, and the report then names that value.
- It does not see RTC, what the players or members send, a room of more than two, a renewal at the platform's default of 20 s,
  or a director's renewals and whether they are announced to the room.

**Grumpy Town.** The moving Town window without the window of standing still.

- A run is not measured when fewer than 7 or more than 15 match frames came a second, when the proxy counted more than
  3% less than the recorded frames compress to, or when no bytes before compression were recorded. The same traffic reads higher at a slower pace, and below 7 a second the
  traffic the limit was set for could pass it by itself.
- Too many match frames would be a false pass: when RTC fails, the live poses go over the WebSocket too, and the many small
  frames lower the bytes a frame. On 2026-12-28 that took a fifth off.
- Lost compression shows as exceeded, with the wire figure near the one before compression.
- The figure depends on the pace: a frame alone is 327 to 332 B compressed, and everything else 381 to 469 B a second
  however many frames come, together 365 to 379 B a frame (nine runs since every message is in its slim form, here and on GitHub's
  machines). More frames
  a second lower the bytes a frame while the guest receives more, so the report gives both parts and the total a second. Read
  them before you say what grew.
- The limit of 460 B was set before the slim form, 5% above the highest of 33 runs (410 to 437 B). It now stands 21% above the highest, so a
  setback of less than about 80 B a frame does not show. Then, on 2026-12-31, the same traffic read 558 to 583 B without PR 1474 and
  459.5 to 470 B without PR 1574. Seven of those last nine runs, at least two of each check's three, were above the limit; the two
  others had 11.1 and 12.3 frames a second. Losing PR 1574 again, about 45 B, would probably not show now (Derived).
- Before compression twelve runs had 5,625 to 5,689 B since every message is in its slim form (2027-01-01 and 02), and fifteen had 8,346 to
  8,451 B before that. The pace hardly moves it: everything else is at most 1,366 B a second, so about 5,760 B at 7 a second (Derived).
- Without the 20 s of standing still first, the window lies earlier in the round, and the same traffic read about 20 B a frame
  lower on 2026-12-28, before PR 1474 and 1574 (six runs: 601 to 625 B, against 608 to 662 B). Do not compare its figures with those of `npm run perf:wire`.

**The idle room.** Two members of a room with nobody else, each a page with the platform and no app, renew their presence every
second for 60 s, 15 s after the last one joined. They reach the API over TLS and HTTP/2, through the api role's own Caddyfile.

- Unlike a user of the hosted API, they do not use the HTTP/3 that Caddy offers, the API is one process in memory and not replicas
  on PostgreSQL, Caddy signs its certificate itself, and the network adds no delay.
- Caddy is 2.11.9, with which the limits were measured. The hosts install the newest of the stable channel, which can be a later one.
- This needs Docker on Linux, or Docker Desktop with host networking turned on: Caddy runs on the machine's network, where it
  listens on every interface. The run fails when something else has its ports, such as a container left behind.
- On the wire: every byte of a member's connections, counted by a proxy between its browser and Caddy, so with TLS records,
  HTTP headers and preflights. Before compression: the WebSocket's texts and frame headers, and of every HTTP answer, also a
  preflight's, the headers as HTTP/1.1 text and the body. Both are divided by the room renewals answered in the window, and the two
  members are taken together. The report's "one alone" is the renewal's answer; "everything else" includes the preflights.
- The limits were set from 2,047 to 2,060 B and 7,068 to 7,074 B, counted the same way. A member also renews its client session two
  or three times in a window; one more adds 1 to 3% to its figures, so both members with three read about 2,080 B and
  7,180 B.
- A run is not measured unless both members were there, every room renewal's answer listed two sessions, every answer came whole
  over HTTP/2, a preflight came for each renewal, each member renewed 0.75 to 1.05 times a second, the answers' bytes before compression were recorded, and the proxy counted at least
  97% of the HTTP bytes and 75% of the WebSocket bytes expected from what the browser received.
- A change that saves preflights must also change "a preflight came for each renewal", or its saving reads "not measured".
- When a renewal's answer came uncompressed, or the WebSocket did not compress, a run is never within: it is exceeded if it is
  above a limit, and else not measured.

`.github/workflows/wire-budget-observation.yml` runs it once a day on `main` and on dispatch. It turns red unless every
budget is within, and no pull request or deployment waits for it. An annotation on the run's page tells exceeded from not
measured, and the run keeps the figure files for 14 days.

## Prerequisites

Run commands from the repository root.

Useful environment checks:

```sh
node --version
npm --version
bun --version
docker --version
docker compose version
mkdir -p tmp/perf/results tmp/perf/profiles tmp/perf/logs tmp/perf/artifacts
```

The Bun harnesses resolve `@shared/` and `@shared-server/` import aliases through
the repository `tsconfig.json` paths.

## Focused Runtime Harness

Run the full focused harness with three measured runs:

```sh
bun run scripts/platform/perf/runtime-validation-bench.ts \
  --mode=full \
  --runs=3 \
  --out=tmp/perf/results/runtime-validation-focused-runs3.json
```

Summarize the results:

```sh
node scripts/platform/perf/summarize-runtime-results.mjs \
  tmp/perf/results/runtime-validation-focused-runs3.json \
  tmp/perf/results/runtime-validation-focused-summary.json
```

Supported harness modes:

- `full`
- `events`
- `runtime-prefix`
- `cache`
- `rate-limit`
- `state-sync`
- `serialization`
- `latest-cleanup`
- `leak`

Example narrow event-listing run:

```sh
bun run scripts/platform/perf/runtime-validation-bench.ts \
  --mode=events \
  --runs=3 \
  --out=tmp/perf/results/events-runs3.json
```

## CPU Profiling

Run one profiled pass:

```sh
bun run scripts/platform/perf/runtime-validation-bench.ts \
  --mode=full \
  --runs=1 \
  --out=tmp/perf/results/runtime-validation-focused-profiled-run.json
```

Bun runs on JavaScriptCore rather than V8, so the legacy V8 CPU-profile flags
(`--v8-flags=--prof,--expose-gc`, `node --prof-process`) have no equivalent.
Profiling under Bun is a maintainer decision and is not reimplemented here.

## GC Trace

Use a short mode because `--trace-gc` is noisy:

```sh
bun run scripts/platform/perf/runtime-validation-bench.ts \
  --mode=events \
  --runs=3 \
  --out=tmp/perf/results/runtime-validation-events-gc-run.json \
  > tmp/perf/logs/runtime-validation-events-gc-stdout.log \
  2> tmp/perf/logs/runtime-validation-events-gc-stderr.log
```

## Postgres Query Plans

Start the local Postgres service:

```sh
npm run db:up
```

Apply migrations if the schema is missing:

```sh
DATABASE_URL=postgres://app:app@localhost:5432/appdb npm run db:migrate
```

Seed synthetic perf data:

```sh
docker compose exec -T postgres psql -U app -d appdb \
  < scripts/platform/perf/seed-perf-db.sql
```

Update planner statistics:

```sh
docker compose exec -T postgres psql -U app -d appdb \
  -c "ANALYZE runtime_state_store; ANALYZE app_data_store; ANALYZE client_state_events; ANALYZE resource_inbox; ANALYZE crdt_documents; ANALYZE crdt_updates;"
```

Run the main EXPLAIN suite:

```sh
docker compose exec -T postgres psql -U app -d appdb \
  < scripts/platform/perf/explain-perf-db.sql \
  > tmp/perf/results/postgres-explain-perf-db-after-analyze.txt
```

Run the sparse queue worst-case fixture:

```sh
docker compose exec -T postgres psql -U app -d appdb \
  < scripts/platform/perf/seed-perf-db-sparse-queue.sql \
  > tmp/perf/results/postgres-explain-sparse-queue.txt
```

### Database Safety

The SQL fixture scripts insert rows using `perf-*` namespaces, document keys,
application IDs, and queue types. They do not delete data.

This is intentional:

- cleanup is destructive;
- repeated runs should not hide what was measured;
- local developers may want to inspect rows after a run.

If cleanup is needed, do it manually with a targeted transaction after checking
the row predicates.

## Interpreting Results

Treat these scripts as validation tools, not production benchmarks.

Good signals:

- relative differences between full-list and paged-list paths;
- growth shape as row counts, keys, recipients, or payload sizes increase;
- EXPLAIN scan type, rows removed by filter, buffers, sorts, and execution time;
- post-GC heap shape across repeated cache churn.

Noisy signals:

- absolute wall time on a laptop;
- RSS after forced GC;
- CPU profile percentages processed across different V8 versions;
- Postgres timings before `ANALYZE`;
- Docker-backed database timings under unrelated local load.

When using these scripts to validate an optimization, record:

- branch and commit;
- machine/runtime versions;
- exact command;
- input size and mode;
- number of runs;
- before and after artifacts under `tmp/perf/`.
