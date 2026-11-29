# R1: the ceiling of one hop-ordered track, and its typed refusal

Design only. Queue item 21 of `plans/active/alm-v1-production-readiness.md` (finding R1, a 1.0 Blocker). Written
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

[Filled in from the runs of 2026-11-29; see the table below.]

## The design

### 1. What is refused: one rule, at the browser's call, on every carrier

A session's own data send whose envelope names an ordering key is charged to its track at the send's first admission.
A track is the sender session, the key, and the room the send names (none for a world broadcast). A send the track's
rate cannot take is refused before any carrier attempt. The rule covers every hop-ordered send a browser makes:

- a room send that names a key, with or without `seq`, on WS, RTC and both fallback strategies;
- an RTC room send that names `seq` alone, on the room's key;
- an ordered world broadcast over WS.

The check runs where the sequence is minted: in the session's outbound, at stage `admission`, before the IndexedDB
commit. It is charged once per `msgId`. A replan, a dequeue, a commit retried after a moved head, and a copy handed
over to WS after its RTC admission spend nothing. The ledger is in memory and shared by both carriers of one session,
as the volatile budget is, so `rtc-with-ws-fallback` cannot pass the rate by splitting a track across carriers.

Why the browser and every carrier:

- The browser is the only place that sees every hop-ordered send: on `rtc` the WS server never does.
- A send refused before its mint takes no sequence, so the track has no gap and nobody waits for a repair.
- `rtc-with-ws-fallback` can move the track onto the WS server at any send. A track paced for RTC alone could then
  stall the server at a fallback.
- One rule is simpler to state: "a hop-ordered track is limited to R sends a second, on every carrier".

What it rests on: the server's ceiling is measured only over WS on PostgreSQL. Over pure RTC, ordering runs in each
receiver's page, and no measurement shows a ceiling there. Refusing it on RTC too follows from the fallback hand-over
and from the ruling's "a fast ordered stream uses edge order". It is not a measured RTC limit. Question 1 asks this.

### 2. What is measured: a token bucket per track

A track holds a `RateLimiter` (`packages/shared/resilience/rate-limiter.ts`), the bucket the caps and the RTC carrier
already use: R tokens a second, refilled continuously, holding at most B. A send spends one token, and a send that
finds none is refused. The ledger drops a track's bucket once it has refilled, so it holds only the tracks that sent
within the last B/R seconds, and a dropped track starts full again.

This counts what the sender offers, at the call. It does not count a declared rate: no API declares one, and a
declaration would not stop the burst that stalls the track. It does not count the observed rate at the server either:
the server does not see RTC sends, and a server refusal arrives after the sequence is taken.

The burst B allows a short run of sends above R that the server absorbs as backlog, then drains. The figure for B is
asked with R (question 3).

### 3. What the sender reads

The handle ends `rejected` with
`evidence.failure = { kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' }`, before any carrier attempt.
Its `reason` names the figure and the wait (`"... 3 sends a second on this track, burst 3; next in 210 ms"`).

- `capacity` is not a fallback trigger, so no other carrier is tried: both carriers share the ledger.
- The refusal is retryable. The same send offered again after the bucket refills is admitted. A send that named no
  `seq` takes the next sequence then. A send that stated `seq` keeps it: it took no position, so the caller sends the
  same `seq` again, not the next one.
- `limit` widens from `ALVolatileSessionLimit | ALPublicationStageLimit` to include `'ordered-track-rate'`. Code
  that switches on `failure.limit` sees one more value.
- `rallar.messages.readUsage()` adds `orderedTrackRate: { sendsPerSecond, burst }` to its report, so a page can pace
  itself without sending to learn the figure. Whether to add it is part of question 2.

### 4. Per carrier

| Strategy                    | Who decides                                                          | What the sender reads                              |
| --------------------------- | -------------------------------------------------------------------- | -------------------------------------------------- |
| `ws`                        | the session's outbound, before the WS client's commit                | `rejected`, `capacity`, `ordered-track-rate`       |
| `rtc`                       | the session's outbound, before the RTC origin's commit               | the same                                           |
| `rtc-with-ws-fallback`      | the first admission, on the RTC leg; the WS hand-over spends nothing | the same; no fallback                              |
| `ws-then-rtc`               | the first admission, on its first carrier                            | the same                                           |
| a modified client, over WS  | the WS server, only if question 4 adds a per-track limit to the caps | the caps' `overloaded` NACK                        |
| a modified client, over RTC | nobody                                                               | nothing: a stated limit, as S3's RTC receivers are |

### 5. How it meets the caps' rate limit

The two limits measure different things and do not overlap:

- The caps' sender rate (20 a second, burst 40) bounds everything one session sends to the WS server. It protects the
  server from one member. It does not see a track, and 20 a second on one track is far past the ceiling.
- The track rate bounds one hop-ordered track, on every carrier, at the sender. It protects the track from stalling,
  and the server's ordered path from the cost a fast track puts on other senders.

A browser send is checked by the track rate first, at the call. If admitted, it is counted again by the caps at the
server's socket ingress, as every WS frame is. The track rate's R is below the caps' 20, so a well-behaved browser
never meets the caps' rate on account of one track. A modified client skips the browser's check. The caps then bound
its total rate, but not one track's. Question 4 asks whether the caps also hold a per-track rate.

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
  (`order: 'edge'`)". Queue item 9 adds the other stated limits to the same page. Question 5 asks whether to start
  the page here.
- **The API reference** (`docs/rallar-api-reference.md`). In "Ordering, Repair And Resynchronization": the rule,
  the refusal value, retry with the same `seq`, and per-carrier behaviour. In the edge/hop/neither table: a row "Rate
  of one track" (unordered: the caps' 20 a second; edge: the unordered path's; hop: R, refused above). In
  `readUsage()`: the new field, if question 2 adds it.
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
   `rtc-with-ws-fallback`. It also covers `readUsage()`, if question 2 adds the field. This is a public surface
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
IndexedDB. No incoming path on the server changes. If question 4 adds a per-track limit to the caps, it is the caps'
in-memory sender gate, which writes nothing.

### 10. Files it meets

| File                                                                                                                    | Change                               | Open pull requests that touch it |
| ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | -------------------------------- |
| `packages/shared/alm/outbound/admission/sequencing/` (a new ledger file)                                                | new                                  | none                             |
| `packages/shared/alm/outbound/al-outbound-message-runtime.ts`                                                           | the charge at first admission        | #999                             |
| `packages/shared/alm/al-runtime-stores.ts`, `packages/shared-web/browser/al-runtime/browser-al-runtime-stores.ts`       | carry the ledger beside the budget   | none                             |
| `packages/shared/alm/delivery/al-delivery-failure.ts`, `al-delivery-lifecycle.ts`                                       | the `limit` union                    | none                             |
| `packages/shared-web/browser/composition/browser-session-composition.ts`, `connection/initialise-browser-middleware.ts` | the seam                             | none                             |
| `packages/shared-web/browser/messages/rallar-message-operations.ts`                                                     | `readUsage()`, if question 2 adds it | none                             |
| `packages/shared/resilience/rate-limiter.ts`                                                                            | read, not changed                    | #994 changes it                  |
| `docs/rallar-api-reference.md`                                                                                          | the ordering section and the table   | #992                             |
| `packages/shared/alm/outbound/README.md`                                                                                | the charge                           | #999, #997, #992                 |
| `docs/alm-limits.md`                                                                                                    | new                                  | none                             |
| `packages/shared-test/rallar-bb-test/conformance/alm/scenarios/...` and the lane catalogs                               | the cell                             | none checked                     |

The browser facade budget is 339.06 of 340 KiB. The ledger is shared code that reaches `browser/rallar.ts`. Its
size is measured when built and not estimated here. If it passes 340, the rise is put to the maintainer then, with
the figure.

## Questions, in the order asked

Each is asked one at a time, with the recommended option first. The answers are recorded here word for word.

1. Where the refusal is decided, and on which carriers.
2. What the sender reads: the refusal value, and whether `readUsage()` states the figure.
3. The figures R and B, from the measurement.
4. A client that skips the browser's check: a per-track limit in the caps, or a stated limit.
5. The limits page: started here with R1's entry, or a sentence in the API reference until queue item 9.

## Rulings

None yet.
