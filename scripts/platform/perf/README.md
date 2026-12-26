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

## Wire capture and replay

`wire-capture/` records what a room member's browser receives and sends, then replays the recording
offline to show what each wire change would save before anyone builds it.

```sh
npx playwright test --config scripts/platform/perf/wire-capture/playwright.config.ts --workers=2 --trace off
node scripts/platform/perf/wire-capture/replay-wire-captures.ts
```

- The capture starts its own in-memory API, Grumpy Town and a bare room page. It records idle rooms of 2, 4 and
  8 members at the 1 s and 20 s heartbeats, a room of small messages, and Grumpy Town rounds, three times each.
- Run the 8-member scenarios with `--workers=1` (`-g "8 "`) on a four-core machine. A capture in which a session
  reconnects fails, because it measures the reconnect instead of the room.
- The replay writes `tmp/perf/wire/replay.md`: bytes per second now, with each change alone and stacked, both
  uncompressed and deflated. Deflate is Node's zlib over the recorded messages, not a compressed socket.
- Only WebSocket and HTTP traffic is recorded, not RTC. Recordings hold session details and stay in `tmp/perf/`.
- Set `WIRE_CAPTURE_CHROMIUM` to use an installed Chromium instead of Playwright's own.

### Compression trial

`wire-capture/compression-trial/` measures compression on the wire instead of computing it. It preloads a switch into
an unchanged API-v1, one API per mode, and passes every browser through a proxy that counts bytes.

```sh
npx playwright test --config scripts/platform/perf/wire-capture/compression-trial/playwright.config.ts --trace off
node scripts/platform/perf/wire-capture/compression-trial/summarize-compression-trial.ts
bun scripts/platform/perf/wire-capture/compression-trial/bench-socket-compression.ts
```

- The first command takes about 16 minutes: a Grumpy Town round and a note room, four modes, three times each, one at
  a time. The second prints its table.
- The third plays a recorded round to 300 sockets per mode for CPU and memory. It needs a wire capture first.
- `off` is the control: its wire bytes should match the frame bytes to within about 1%.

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
- A window fails when a page's WebSocket closed, opened or was replaced inside it.
- RTC frames, the guest booking watch's notices and TLS overhead are not counted.
- The figures name topics and types only. No recorded frame is written.
- Set `WIRE_METER_CHROMIUM` to use an installed Chromium instead of Playwright's own.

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
