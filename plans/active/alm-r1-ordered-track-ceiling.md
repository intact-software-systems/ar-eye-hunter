# R1: the ceiling of one hop-ordered track, and its typed refusal

Design only, all five questions ruled on 2026-11-29 (below). Queue item 21 of `plans/active/alm-v1-production-readiness.md` (finding R1, a 1.0 Blocker). Written
2026-11-29 against `origin/main` `ba2b97dad`. Nothing here is built until its questions are ruled and the files it
names are free.

## The ruling this design follows

Decision 18, ruled 2026-11-29: "No: limit plus refusal (Recommended)": "State the ceiling in the limits page and
refuse a faster ordered track with a typed value; a fast ordered stream uses edge order. No lever is built. R1 stops
being a Blocker when the refusal is on main." The question and every option are quoted under decision 18 in the 1.0
plan. Where the refusal is decided and what it returns was left to this slice.

## What `main` does today

**Where a send becomes hop-ordered.** In the browser, a room send is hop-ordered only when it names an
`orderingKey`, or, over RTC, a `seq` alone, which orders on the room's key
(`packages/shared-web/browser/messages/browser-rallar-message-sender.ts:667` for WS, `:697` for RTC). A WS send that
states `seq` without a key is refused at the call (`missing-ordering-key`,
`browser-message-input-validator.ts:158`). An ordered world broadcast over WS states both. A channel declared
`order: 'edge'` refuses `orderingKey` and `seq` at the call, so edge order never takes this path. No game sends a
hop-ordered room send from a browser (decision 18's check).

**Where the browser handles it.** Both browser carriers mark a send's first admission that names a key
(`toALOutboundMintingPlan`, `packages/shared/alm/outbound/admission/sequencing/to-al-outbound-minting-plan.ts`):
the session's outbound mints the next sequence or checks a stated one against the track's head, and it runs the send
on the IndexedDB lane whatever its durability. The WS client (`ws-queue-box-client-service.ts:331`) and the RTC
origin (`web-rtc-overlay-multicast-manager.ts:778`) both call it, and they keep one head per track. A copy handed to
WS after its RTC admission is planned at stage `hand-over` and is never minted or checked again. This is the one
place in the browser where every hop-ordered send passes once, on every carrier.

**Where the cost is.** On the WS server an ordered message takes no separate branch at the socket ingress. Its track
key (`toALOrderingTrackKey`, `al-contracts/al-runtime.ts:94`) makes the inbound admission read and write the track's
ordering snapshot, buffered slots and delivery progress in PostgreSQL, cluster-wide (`al-inbound-admission-store.ts`
`readOrderingState`, `readDeliveryProgress`). The stall of R1 comes from that per-track state: each admission
rewrites the track's delivery-progress row, a completion or release that read it loses its compare-and-set, and a
track whose messages arrive faster than one dispatch-and-completion cycle falls behind (the inbound README, "Under
load"). Over `rtc` the WS server never sees the data send. Over `rtc-with-ws-fallback` it sees the send after a
fallback trigger.

**A fast track costs other senders too.** By the inbound README's runs on #885's build, one track at 5 a second
beside five unordered publishers left the unordered sends complete, but at a read p50 of 0.83 and 1.44 s against
0.454 s without the track. Messages on that lane waited for the track's batch.

**What a send's handle can already end with.** A refusal before any carrier attempt ends the handle `rejected` with
`evidence.failure = { kind: 'refused', reason, limit? }` (`packages/shared/alm/delivery/al-delivery-failure.ts`).
`reason: 'capacity'` with a named `limit` is the session's volatile bound (`'admissions'`, `'bytes'`, `'age'`,
`'tracks'`, D179) or the publication stage's (D477). `capacity` is not a fallback trigger
(`resolve-al-delivery-fallback-trigger.ts`), so a `capacity` refusal hands nothing to the other carrier. The
volatile bound is the precedent for a shared session ledger: one `ALVolatileSessionBudget` per session, shared by both
carriers through the runtime stores (`al-runtime-stores.ts`), its figures a constant with a composition seam
(`readVolatileSessionLimits` in `browser-session-composition.ts:92`; the black-box runner lowers them).

The volatile bound does not judge an ordered room send: since D529 it runs on the durable lane, which the bound does
not count. Its `'tracks'` limit judges only an ordered world broadcast.

**The caps (S7).** `main` holds the caps' pure decisions and calls none of them (#964). The figures are
`WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS`
(`packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts:39`). The one that
bounds a sender's rate is 20 sends a second, with a burst of 40, per proven sender session, as a `RateLimiter` token
bucket. Nothing is per track: tracks are counted, up to 256, and not rated. #994 (draft) wires the gate to count what
it would refuse, in memory on the instance that holds the socket, and refuses nothing. The ruled wire answer is one
`overloaded` NACK, at most 10 a second per connection, and a capacity refusal is retryable. The caps ruled "Limits are
contract, figures are configuration (Recommended)".

**The limits page.** It does not exist yet. Queue item 9 (A5) writes it. #885's ceiling is printed only in the inbound
README's "Under load": one track keeps up at 3 a second, lags at 4, and ends `resync-required` at 5, in #885's harness
on its build.

## The measurement on `main` as merged

**What ran.** The room-send cell (`apps/api-v1/scripts/perf/alm-room-send/`) at `ba2b97dad`, a clean tree, on
2026-11-29 from 21:34 to 22:05 UTC. Each run used a fresh database made from one migrated template, on the pinned
perf-bench PostgreSQL 16.14 container (port 5433). Every run had `--ordering=ordering-key`, 20 s of sends, the client
stand-in, and the API's default pool of 5. It was one publisher, so one track, unless the table says otherwise. Three
controls ran too: five publishers at 2 a second (the reference shape that kept up on #885's tree), the same shape
unordered, and repeats at +5 ms near the boundary. The host was an Apple M2 Max with 12 cores, 96 GiB, macOS 27.2.0
and Bun 1.4.5.

**The machine was not quiet.** The 1-minute load average was 13 to 58 at the runs' starts and ends, rising through
the session. The load came from other sessions' test processes on the same machine and from the Docker VM, which held
up to 2.2 cores. The cell's own process used 0.24 cores while offering. Each figure below is one run on a loaded host.
A quiet host may hold more, as #885's harness did.

**What "keeps up" means here.** Every expected copy is written to every recipient's socket, every receipt completes,
and the stand-in ends every send on its terminal receipt, with none `first-hop-exhausted` or `expired`.

| #  | Start (UTC) | Shape              | Added | Load at start → end | Copies written | First write, p50 / p95 | Receipts complete | Kept up                      |
| -- | ----------- | ------------------ | ----- | ------------------- | -------------- | ---------------------- | ----------------- | ---------------------------- |
| 1  | 21:34       | 1 × 2/s            | +5 ms | 29.3 → 24.4         | 560 / 560      | 21.08 s / 22.15 s      | 40 / 40           | no: 10 `first-hop-exhausted` |
| 2  | 21:36       | 1 × 3/s            | +5 ms | 23.3 → 18.1         | 840 / 840      | 1.00 s / 2.10 s        | 60 / 60           | yes                          |
| 3  | 21:37       | 1 × 3/s            | +0    | 18.1 → 13.1         | 840 / 840      | 20 ms / 37 ms          | 60 / 60           | yes                          |
| 4  | 21:39       | 1 × 4/s            | +5 ms | 13.1 → 26.9         | 238 / 1,120    | not reached            | 17 / 80           | no                           |
| 5  | 21:40       | 1 × 5/s            | +5 ms | 26.9 → 21.9         | 140 / 1,400    | not reached            | 10 / 100          | no                           |
| 6  | 21:42       | 1 × 5/s            | +0    | 21.9 → 21.1         | 1,400 / 1,400  | 24 ms / 168 ms         | 100 / 100         | yes                          |
| 7  | 21:44       | 1 × 10/s           | +5 ms | 20.4 → 24.1         | 56 / 2,800     | not reached            | 4 / 200           | no                           |
| 8  | 21:45       | 1 × 10/s           | +0    | 24.1 → 25.1         | 70 / 2,800     | not reached            | 5 / 200           | no                           |
| 9  | 21:47       | 5 × 2/s            | +5 ms | 24.3 → 26.8         | 2,800 / 2,800  | 0.60 s / 2.02 s        | 200 / 200         | yes                          |
| 10 | 21:48       | 1 × 1/s            | +5 ms | 26.8 → 32.6         | 280 / 280      | 0.42 s / 0.50 s        | 20 / 20           | yes                          |
| 11 | 21:50       | 1 × 2/s            | +0    | 32.6 → 40.5         | 560 / 560      | 0.19 s / 0.39 s        | 40 / 40           | yes                          |
| 12 | 21:52       | 1 × 2/s            | +5 ms | 40.5 → 29.6         | 560 / 560      | 0.73 s / 1.05 s        | 40 / 40           | yes                          |
| 13 | 21:53       | 5 × 2/s, unordered | +5 ms | 29.9 → 23.6         | 2,800 / 2,800  | 0.34 s / 0.49 s        | 200 / 200         | yes                          |
| 14 | 21:55       | 1 × 3/s            | +5 ms | 23.3 → 43.7         | 672 / 840      | 24.13 s / not reached  | 47 / 60           | no                           |
| 15 | 21:57       | 1 × 4/s            | +5 ms | 43.7 → 54.7         | 154 / 1,120    | not reached            | 11 / 80           | no                           |
| 16 | 21:58       | 1 × 2/s            | +5 ms | 54.7 → 46.4         | 560 / 560      | 0.38 s / 0.60 s        | 40 / 40           | yes                          |
| 17 | 22:00       | 1 × 3/s            | +5 ms | 46.1 → 58.4         | 322 / 840      | not reached            | 23 / 60           | no                           |
| 18 | 22:01       | 1 × 4/s            | +5 ms | 58.4 → 53.2         | 126 / 1,120    | not reached            | 8 / 80            | no                           |
| 19 | 22:03       | 1 × 5/s            | +5 ms | 53.2 → 52.5         | 84 / 1,400     | not reached            | 6 / 100           | no                           |

No run wrote a copy ahead of a lower sequence of its track, wrote a copy twice, or handed a send to its subscriber
more than once. Where a track fell behind, most of its sends were answered `pending-admission` (24 of 40 in run 1,
188 of 200 in run 7). The server sent one gap NACK and one repair request per send that drew one, and the sends that
were not written ended `expired` or `first-hop-exhausted`.

**What it reads, one track at +5 ms:**

| Rate | Kept up                                                                    |
| ---- | -------------------------------------------------------------------------- |
| 1/s  | 1 of 1                                                                     |
| 2/s  | 2 of 3 (the one miss, run 1, was the session's first run, at a load of 29) |
| 3/s  | 1 of 3                                                                     |
| 4/s  | 0 of 3                                                                     |
| 5/s  | 0 of 2                                                                     |
| 10/s | 0 of 1                                                                     |

With no latency added, one track kept up at 2, 3 and 5 a second and not at 10 (70 of 2,800 copies). The
five-publisher shape kept up at +5 ms, ordered and unordered.

**Against the record.** The ceiling on record is about 3 a second at +5 ms, in #885's harness on a quiet host. On
`main` as merged, in the cell and on this loaded host, 3 a second held in one run of three, and 2 a second in three of
four. The one track at 10 a second with no latency added wrote 70 of 2,800. On `main` before #885 that shape wrote
2,800 of 2,800 in one run, and on #885's tree at `29e4c50c` it kept up in one run of three. That fits the candidate
cause #885's comment named, more statements per message, but one run on a loaded host does not establish it. No
reading of `main` as merged on a quiet host exists. The artifacts of all 19 runs are kept in the session group's
notes folder (`r1-cell-artifacts/`), not in the repository.

## The design

### 1. What is refused: one rule, at the browser's call, on every carrier

A session's own data send whose envelope names an ordering key is charged to its track at the send's first admission.
A track is the sender session, the key, and the room the send names (none for a world broadcast). A send the track's
rate cannot take is refused before any carrier attempt. The rule covers every hop-ordered send a browser makes:

- a room send that names a key, with or without `seq`, on WS, RTC and both fallback strategies;
- an RTC room send that names `seq` alone, on the room's key;
- an ordered world broadcast over WS.

The check runs where the sequence is minted: in the session's outbound, at stage `admission`, before the IndexedDB
commit. It is charged once per `msgId`. These spend nothing:

- a replan, a dequeue, or a commit retried after a moved head;
- a copy handed over to WS after its RTC admission, at stage `hand-over`;
- the WS admission that follows an RTC leg refused at admission (`no-route`, `circuit-open`, `rate-limited`,
  `unsupported`, `congested`). That leg calls `enqueueOutboxIfAbsent` again at stage `admission`
  (`writeCarrierOutboxAdmission`, `browser-rallar-message-dispatch.ts:490`), with the same `msgId`.
  The ledger is in memory and shared by both carriers of one session,
  as the volatile budget is, so `rtc-with-ws-fallback` cannot pass the rate by splitting a track across carriers.

Why the browser and every carrier:

- The browser is the only place that sees every hop-ordered send: on `rtc` the WS server never does.
- A send refused before its mint takes no sequence, so the track has no gap and nobody waits for a repair.
- `rtc-with-ws-fallback` can move the track onto the WS server at any send. A track paced for RTC alone could then
  stall the server at a fallback.
- One rule is simpler to state: "a hop-ordered track is limited to R sends a second, on every carrier".

What it rests on: the server's ceiling is measured only over WS on PostgreSQL. Over pure RTC, ordering runs in each
receiver's page, and no measurement shows a ceiling there. Refusing it on RTC too follows from the fallback hand-over
and from the ruling's "a fast ordered stream uses edge order". It is not a measured RTC limit. Ruling 1 chose it.

### 2. What is measured: a token bucket per track

A track holds a `RateLimiter` (`packages/shared/resilience/rate-limiter.ts`), the bucket the caps and the RTC carrier
already use: R tokens a second, refilled continuously, holding at most B. A send spends one token, and a send that
finds none is refused. The ledger drops a track's bucket once it has refilled, so it holds only the tracks that sent
within the last B/R seconds, and a dropped track starts full again.

This counts what the sender offers, at the call. It does not count a declared rate: no API declares one, and a
declaration would not stop the burst that stalls the track. It does not count the observed rate at the server either:
the server does not see RTC sends, and a server refusal arrives after the sequence is taken.

The burst B allows a short run of sends above R that the server absorbs as backlog, then drains. Ruling 3 set R to
2 a second and B to 2. B is not measured: the cell offers a steady rate.

### 3. What the sender reads

The handle ends `rejected` with
`evidence.failure = { kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' }`, before any carrier attempt.
Its `reason` names the figure and the wait (`"... 2 sends a second on this track, burst 2; next in 210 ms"`).

- `capacity` is not a fallback trigger, so no other carrier is tried: both carriers share the ledger.
- The refusal is retryable. The same send offered again after the bucket refills is admitted. A send that named no
  `seq` takes the next sequence then. A send that stated `seq` keeps it: it took no position, so the caller sends the
  same `seq` again, not the next one.
- `limit` widens from `ALVolatileSessionLimit | ALPublicationStageLimit` to include `'ordered-track-rate'`. Code
  that switches on `failure.limit` sees one more value.
- `rallar.messages.readUsage()` adds `orderedTrackRate: { sendsPerSecond, burst }` to its report, so a page can pace
  itself without sending to learn the figure (ruling 2).

### 4. Per carrier

| Strategy                    | Who decides                                                                      | What the sender reads                              |
| --------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------- |
| `ws`                        | the session's outbound, before the WS client's commit                            | `rejected`, `capacity`, `ordered-track-rate`       |
| `rtc`                       | the session's outbound, before the RTC origin's commit                           | the same                                           |
| `rtc-with-ws-fallback`      | the first admission, on the RTC leg; a WS leg of the same `msgId` spends nothing | the same; no fallback                              |
| `ws-then-rtc`               | the first admission, on its first carrier                                        | the same                                           |
| a modified client, over WS  | the WS server, once the caps work adds its per-track limit (ruling 4)            | the caps' `overloaded` NACK                        |
| a modified client, over RTC | nobody                                                                           | nothing: a stated limit, as S3's RTC receivers are |

### 5. How it meets the caps' rate limit

The two limits measure different things and do not overlap:

- The caps' sender rate (20 a second, burst 40) bounds everything one session sends to the WS server. It protects the
  server from one member. It does not see a track, and 20 a second on one track is far past the ceiling.
- The track rate bounds one hop-ordered track, on every carrier, at the sender. It protects the track from stalling,
  and the server's ordered path from the cost a fast track puts on other senders.

A browser send is checked by the track rate first, at the call. If admitted, it is counted again by the caps at the
server's socket ingress, as every WS frame is. The track rate's R is below the caps' 20, so a well-behaved browser
never meets the caps' rate on account of one track. A modified client skips the browser's check. The caps then bound
its total rate, but not one track's. Ruling 4: the caps add a per-track send rate in their own slices (queue item 10), counted first and then refused
with their `overloaded` NACK. It is not built here, and R1 does not wait for it.

### 6. Contract and configuration

Following the caps' ruling, "Limits are contract, figures are configuration": the limit, its refusal value and its
retryability are contract, in the API reference. The figures R and B are configuration: a frozen default constant
beside the volatile limits, and a composition seam beside `readVolatileSessionLimits`. Tests and the black-box runner
lower it through that seam. No public connect option is added, since a page that raises its own figure stalls a track
on a server it does not run. If the server's capacity differs by deployment, the follow-up is for the server to state
the figure at connect. That is not in this slice.

### 7. The documents

- **The limits page** (`docs/alm-limits.md`, new). Its first entry is R1's sentence. It gives the ceiling as measured
  on `main`, the figure the browser refuses at, and the instruction: "for a stream faster than this, use edge order
  (`order: 'edge'`)". Queue item 9 adds the other stated limits to the same page. Ruling 5 starts the page here.
- **The API reference** (`docs/rallar-api-reference.md`). In "Ordering, Repair And Resynchronization": the rule,
  the refusal value, retry with the same `seq`, and per-carrier behaviour. In the edge/hop/neither table: a row "Rate
  of one track" (unordered: the caps' 20 a second; edge: the unordered path's; hop: R, refused above). In
  `readUsage()`: the new `orderedTrackRate` field.
- **The outbound README** (`packages/shared/alm/outbound/README.md`). Beside `toALOutboundMintingPlan`: where the
  charge runs, once per `msgId`, and that a hand-over spends nothing.
- **The inbound README.** "Under load" keeps #885's figures and points to the limits page for the figure on `main`.
- **The room-send cell's README.** It adds the one-track figures on `main` as merged, with their machine and load.
  The cell offers frames directly to the server and does not pass the browser's check, so its shapes stay valid as
  they are.
- **The 1.0 plan.** R1 closes when the refusal is on `main`. R18 ("see R1") is reread then.

### 8. Tests and lane cells

Test first, in this order:

1. **The ledger** (`packages/tests/shared/alm/...`). The bucket per track. A burst of B is admitted and B+1 is
   refused, carrying the wait. The bucket refills at R. Tracks are kept apart by key and by room. A refilled bucket
   is dropped and starts full again. One `msgId` is charged once.
2. **The outbound runtime, per carrier.**
   - A refused send writes nothing to IndexedDB and takes no sequence, and the next admitted send takes the sequence
     the refused one would have.
   - A stated `seq` refused, then sent again, is admitted at the same `seq`.
   - A WS hand-over after an RTC admission spends nothing.
   - A commit retried on a moved head spends nothing.
   - The refusal triggers no fallback.
   - An unordered send and an edge-ordered send are never charged.
3. **The browser facade.** The handle ends `rejected` with `limit: 'ordered-track-rate'` on `ws`, `rtc` and
   `rtc-with-ws-fallback`. It also covers `readUsage()`'s `orderedTrackRate`. This is a public surface
   change, so it carries the public API snapshots (`shared-web-public-api-snapshots.test.ts`) and the bundle boundary
   checks.
4. **A lane cell, `ordered-track-rate`**, in the volatile-bound family's folder or beside `ordering-resync`, on `ws`,
   `rtc` and `rtc-with-ws-fallback`, with a figure lowered through the seam:
   - the sender offers B+1 ordered room sends at once on one key, and the last ends `rejected` with the limit and no
     carrier attempt;
   - after the refill, one more send is admitted at sequence B+1;
   - the receiver reads 1 to B+1 in order, with no gap and no NACK.
     It is registered by the lane's checklist: the catalogs, the five pin tests and the Bun tests.
5. **The carrier matrix.** One capability row, "a hop-ordered track past its rate is refused at the call", with this
   cell as its proof on three carriers.

The room-send cell gates nothing and is not changed. The medium-scale gate is not touched, since no server path
changes.

### 9. Database writes

This writes nothing to any database. The ledger is in memory in the browser, and a refused send writes nothing to
IndexedDB. No incoming path on the server changes. The per-track limit ruling 4 gives the caps is the caps'
in-memory sender gate, which writes nothing.

### 10. Files it meets

| File                                                                                                                    | Change                             | Open pull requests that touch it |
| ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------- | -------------------------------- |
| `packages/shared/alm/outbound/admission/sequencing/` (a new ledger file)                                                | new                                | none                             |
| `packages/shared/alm/outbound/al-outbound-message-runtime.ts`                                                           | the charge at first admission      | #999                             |
| `packages/shared/alm/al-runtime-stores.ts`, `packages/shared-web/browser/al-runtime/browser-al-runtime-stores.ts`       | carry the ledger beside the budget | none                             |
| `packages/shared/alm/delivery/al-delivery-failure.ts`, `al-delivery-lifecycle.ts`                                       | the `limit` union                  | none                             |
| `packages/shared-web/browser/composition/browser-session-composition.ts`, `connection/initialise-browser-middleware.ts` | the seam                           | none                             |
| `packages/shared-web/browser/messages/rallar-message-operations.ts`                                                     | `readUsage()`'s `orderedTrackRate` | none                             |
| `packages/shared/resilience/rate-limiter.ts`                                                                            | read, not changed                  | #994 changes it                  |
| `docs/rallar-api-reference.md`                                                                                          | the ordering section and the table | #992                             |
| `packages/shared/alm/outbound/README.md`                                                                                | the charge                         | #999, #997, #992                 |
| `docs/alm-limits.md`                                                                                                    | new                                | none                             |
| `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/...` and the lane catalogs                               | the cell                           | none checked                     |

The browser facade budget is 339.06 of 340 KiB. The ledger is shared code that reaches `browser/rallar.ts`. Its
size is measured when built and not estimated here. If it passes 340, the rise is put to the maintainer then, with
the figure.

## Questions, in the order asked

Each is asked one at a time, with the recommended option first. The answers are recorded here word for word.

1. Where the refusal is decided, and on which carriers.
2. What the sender reads: the refusal value, and whether `readUsage()` states the figure.
3. The figures R and B. The measurement leads to 2 a second, with a burst of 2: the highest rate that kept up in
   most runs at +5 ms on `main`. The cell offers a steady rate, so no burst is measured.
4. A client that skips the browser's check: a per-track limit in the caps, or a stated limit.
5. The limits page: started here with R1's entry, or a sentence in the API reference until queue item 9.

All five were ruled on 2026-11-29, each on its recommended option.

## Before the build starts

- **The files it meets must be free.** `al-outbound-message-runtime.ts` and the outbound README are changed by #999,
  and the API reference by #992. The build starts on `main` once those merge, or rebases onto them. #994 changes
  `rate-limiter.ts`, which this slice only reads.
- **The bundle.** The browser facade is at 339.06 of 340 KiB. The build measures the ledger's cost and puts any rise
  past 340 to the maintainer with the figure.
- **The 1.0 plan** records these rulings under decision 18 and queue item 21. Ruling 4 adds a per-track send rate to
  queue item 10, the caps. That is for the session that keeps the plan's records (#993), not this pull request.
- **The build** goes test first, by subagents, in this pull request or a successor. The order is:
  1. the ledger;
  2. the runtime charge on both carriers;
  3. the facade, `readUsage()` and the snapshots;
  4. the lane cell and the matrix row;
  5. the documents and the limits page.
- **Built** in this pull request, in that order. The ledger and the charge at a carrier's first admission:
  `012cde7d9`, `f3edfa26d`. One ledger per connect, shared by both carriers, and `readUsage().orderedTrackRate`:
  `818dc1afb`. The lane-only connect field `almOrderedTrackRate`: `9ef126998`. The `ordered-track-rate` cell and the
  matrix row `ordered-track-past-its-rate`: `9e8c0f5f0`. The bursting cells' raised figure and `ordering-resync`'s
  pause (rulings 6 and 7): `1ff47729c`, `81a154348`, `5e2f5bd6d`. The shared limits decoder (ruling 8): `ee4735a06`,
  `ef2c53507`, `3296c9f38`. The documents: the commit that adds this note. The limits page already existed when they
  were written (`docs/rallar-alm-limits.md`, from #1001, after ruling 5), so R1's entry replaced the one in its
  "Ordering" section rather than starting `docs/alm-limits.md`.

## Rulings

**A correction, 2026-12-02.** Rulings 1 and 3 were asked with "2/s in 3 of 4" runs at +5 ms. The table above has
three runs at 2 a second and +5 ms (runs 1, 12 and 16), of which two kept up. The fourth run counted, run 11, was at
+0 ms. So the count was 2 of 3. The rulings are quoted below as asked. Ruling 3's reason still holds on the corrected
count: 2 a second is the highest rate that kept up in most runs at +5 ms (2 of 3, against 1 of 3 at 3 a second).

### Ruling 1, 2026-11-29: where the refusal is decided

Question: "R1 (decision 18), question 1 of 5: a hop-ordered track (one that names an orderingKey, or over RTC a seq)
faster than the ceiling is to be refused with a typed value. On main as merged, one track at +5 ms kept up at 2/s in 3
of 4 runs and at 3/s in 1 of 3 (19 runs, loaded host). Over pure RTC no ceiling is measured; the WS server never sees
those sends. Where should the refusal be decided, and on which carriers?"

- "Browser, every carrier (Recommended)": "At the send's first admission in the browser, where its sequence is minted,
  on ws, rtc, rtc-with-ws-fallback and ws-then-rtc. A token bucket per track, in memory, shared by the session's
  carriers and charged once per msgId. A refused send takes no sequence, so the track has no gap.
  rtc-with-ws-fallback can move a track onto the WS server at any send, so a fast RTC track would stall the server at
  fallback. The WS server adds no refusal here; a client that skips the check is asked later (question 4)."
- "Browser, WS-bound only": "The same browser check, but only for sends that can reach the WS server: ws, ws-then-rtc
  and rtc-with-ws-fallback. A send on pure rtc is not rated, because no ceiling is measured there."
- "WS server only": "At the WS server's socket ingress, per track, in memory beside the caps' sender gate. The sender
  reads the caps' overloaded NACK after its sequence is taken, so receivers see a gap. Pure rtc is not rated. Meets the
  ws-queue-box-server files of four open pull requests (#984, #994, #997 and the caps work)."

Answer: "Browser, every carrier (Recommended)".

### Ruling 2, 2026-11-29: what the sender reads

Question: "R1, question 2 of 5: the browser refuses a hop-ordered send past its track's rate at the send's first
admission, before any carrier attempt (ruling 1). What should the sender read? Today a send that would pass the
session's volatile bound ends `rejected` with failure { kind: 'refused', reason: 'capacity', limit: 'admissions' |
'bytes' | 'age' | 'tracks' }. `capacity` triggers no fallback to the other carrier. Edge-order channels and unordered
sends are never charged."

- "Capacity + limit, usage (Recommended)": "`rejected` with { kind: 'refused', reason: 'capacity', limit:
  'ordered-track-rate' }, and a reason that states the figure and the wait. Retryable: the send takes no sequence, so
  a send that names no seq takes the next one when retried, and a send that stated seq retries the same seq.
  readUsage() states the figure as orderedTrackRate: { sendsPerSecond, burst }, so a page can pace itself without
  sending to learn it. Widens the public `limit` union by one value."
- "Capacity + limit only": "The same refusal value and retry rule, with nothing added to readUsage(). A page learns
  the figure only from a refusal's reason, or from the limits page."
- "A new refusal reason": "`rejected` with { kind: 'refused', reason: 'rate-limited' }, a new value of the refusal
  reason union, kept apart from the volatile bound's `capacity`. Code that switches on `reason` sees one more value.
  (Note: `rate-limited` already exists as an unroutable reason that does trigger fallback; this would be a refusal that
  does not.)"

Answer: "Capacity + limit, usage (Recommended)".

### Ruling 3, 2026-11-29: the figures

Question: "R1, question 3 of 5: the figures of the per-track token bucket (rate R a second, burst B). Measured on main
ba2b97dad: one track at +5 ms kept up at 1/s in 1 of 1 runs, 2/s in 3 of 4 (the miss was the first run, at load 29),
3/s in 1 of 3, 4/s in 0 of 3, and 5/s in 0 of 2. The host's load was 13 to 58 on 12 cores. The record is about 3/s in
#885's harness on a quiet host. The cell offers a steady rate, so no burst is measured. The figures are configuration:
a default constant with a composition seam, as the volatile limits are. Which figures?"

- "2 a second, burst 2 (Recommended)": "The highest rate that kept up in most runs at +5 ms on main as merged. The
  burst is one second's sends; it is not measured. The limits page states the ceiling as about 2 a second at +5 ms and
  gives the figures of the runs, the loaded host included."
- "3 a second, burst 3": "The figure on record, from #885's harness on a quiet host. On main as merged in the cell on
  a loaded host it held in only 1 of 3 runs."
- "1 a second, burst 1": "The only rate with no miss, from one run. It leaves the most margin and refuses the most."
- "Measure on a quiet host first": "Rerun the boundary cells (2 to 4 a second at +5 ms, three runs each) on a quiet
  host or hosted runner before fixing a figure. R1 stays a Blocker meanwhile."

Answer: "2 a second, burst 2 (Recommended)".

### Ruling 4, 2026-11-29: a client that skips the browser's check

Question: "R1, question 4 of 5: a client that skips the browser's check (a modified client) can still send a fast
hop-ordered track over WS. The caps' sender rate (20/s, burst 40, per session, not per track; #994 counts it and
refuses nothing yet) does not bound one track. A fast track also slows other senders: on #885's build, one track at
5/s left five unordered publishers complete, but at a read p50 of 0.83 and 1.44 s against 0.45 s. Over pure RTC nothing
on the server sees the send. What should bound such a client? R1 closes on the browser refusal either way."

- "A caps limit, in caps work (Recommended)": "One more limit in the caps' in-memory sender gate (S7): a send rate per
  sender track, its figure configuration (default 2/s, burst 2). It follows the caps' rulings: counted first, then
  refused with the caps' one overloaded NACK. Built in the caps slices (queue item 10), after #994, not in this slice.
  It writes nothing to a database. Over RTC it stays a stated limit."
- "Stated limit only": "No server enforcement. The limits page states that a modified client can run a track faster
  than the ceiling over WS, slowing the server's ordered path for others, bounded only by the caps' 20/s per sender."
- "In this slice": "Add the server's per-track rate here, beside the browser refusal. It meets the ws-queue-box-server
  files of the open caps and R21/R22 pull requests, so this slice waits for #994."

Answer: "A caps limit, in caps work (Recommended)".

### Ruling 5, 2026-11-29: the limits page

Question: "R1, question 5 of 5: decision 18 says \"State the ceiling in the limits page\". No limits page exists yet;
queue item 9 (A5) is to write it, collecting R4, R17, R19, P10, P11, T2's three, the caps' and the live-path repair's
limits. Where does R1's ceiling go in this slice?"

- "Start docs/alm-limits.md (Recommended)": "Create the limits page now, as docs/alm-limits.md, with R1's entry: the
  ceiling of about 2 a second at +5 ms on main, with the runs and their loaded host; the figures the browser refuses
  at; the refusal value; and \"for a faster stream, use edge order (order: 'edge')\". Queue item 9 adds the other
  stated limits to the same page. The API reference links to it."
- "API reference only, for now": "State the ceiling and the refusal in the API reference's ordering section only.
  Queue item 9 creates the limits page and moves the sentence there. R1 closes on that sentence."

Answer: "Start docs/alm-limits.md (Recommended)".

### Ruling 6, 2026-12-02: the lane cells that burst on one ordering key

Question: "R1 build: since the refusal is on (2 sends/s, burst 2 per hop-ordered track, every browser session), 12 ALM
lane cells that burst on one ordering key would now be refused: buffered-track-drains (66 at once),
churn-bounded-tracks, lost-stream-start and -bounded, seeded-jitter-stream, granted-rtc-ordered-relay, ordering-resync,
ordering-gap-repair (hosted), relayed-gap-renewal, the two ordered topic-subscription cells, and capacity-tracks. Their
subject is ordering mechanics under bursts (gap repair, resync, drain, entry). How should those cells run?"

- "Raise the figure per cell (Recommended)": "Add a harness connect option almOrderedTrackRate, exactly as
  almVolatileLimits is, and have each bursting cell reconnect with a raised figure, so it keeps testing ordering
  mechanics under bursts. The figure is configuration (design section 6). The new ordered-track-rate cell runs at the
  shipped default and proves the refusal. Cost: the lane exercises hop order at rates an app can no longer send (a
  modified client still can, over WS)."
- "Pace each cell": "Rewrite each bursting cell to send at most 2 a second with a burst of 2, so the lane runs only
  shapes an app can send. Cost: cells whose subject is a burst (buffered-track-drains, seeded-jitter-stream, the gap
  cells) lose what they test or get much slower; some may need redesign."
- "Raise for the lane as a whole": "The runner connects every lane session with a raised figure, and only the
  ordered-track-rate cell reconnects at the shipped default. No per-cell edits, but no lane cell runs at the shipped
  figure except the new one."

Answer: "Raise the figure per cell (Recommended)".

### Ruling 7, 2026-12-02: `ordering-resync`, the one cell that cannot raise the figure

Question: "R1 lane, ordering-resync (over rtc and rtc-with-ws-fallback; it is in hosted manifest 18): your ruling 6
says bursting cells raise the figure per cell. This one cell cannot raise it at its own first connect in the hosted
combined recipe, which keeps only one prologue. A mid-cell reconnect would move the cell to the end of manifest 18. Its
burst is seq 299 and 300 after seq 1 is acknowledged. How should it run?"

- "Pause before the pair (Recommended)": "Wait 600 ms (one refill) after seq 1's acknowledgement, before 299 and 300;
  nothing else in the cell changes. Its subject, the resync after a gap past the repair window, does not depend on the
  pace: 299 and 300 still go back to back inside the burst of 2. Manifest 18 keeps its order and gains this wait."
- "Reconnect raised, reorder": "Reconnect the sender with the raised figure inside the cell, as ruling 6 reads, and
  accept that the hosted combined recipe moves ordering-resync to the end of manifest 18 (its closing-senders pin is
  updated)."

Answer: "Pause before the pair (Recommended)".

### Ruling 8, 2026-12-02: the shared limits decoder's home

Question: "R1 build: the three limits decoders (volatile bound, publication stage, ordered track rate) now share one
decoder, decodePositiveIntegerLimits, in a new file packages/shared/api/decode-positive-integer-limits.ts. That new file
takes packages/shared/api past its reviewed directory-density cap, so the implementer raised the cap from 27 to 28 in
scripts/repo-style-check/reviewed-dispositions.mjs, with its pin test. Putting the function inside
exact-object-decoding.ts instead would give that file 13 runtime exports, which the style check flags for a split
review. Which do you approve?"

- "Confirm the cap at 28 (Recommended)": "Keep the decoder in its own file beside exact-object-decoding.ts and approve
  the reviewed density of packages/shared/api at 28, with its reason recorded in the disposition entry."
- "Into exact-object-decoding.ts": "Move the decoder into exact-object-decoding.ts, restore the cap to 27, and register
  that file's 13 runtime exports as a reviewed export-count disposition instead."
- "Another home": "Put the shared decoder in another feature folder (say which); the cap stays 27."

Answer: "Confirm the cap at 28 (Recommended)".
