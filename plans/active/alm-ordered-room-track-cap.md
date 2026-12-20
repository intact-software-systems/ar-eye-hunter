# ALM: a bound on ordered room tracks (design)

The follow-up design under item 38 of [the ALM readiness plan](alm-v1-production-readiness.md) ("Follow-up design: a
bound on ordered room tracks (D632, D641)"), ruled 2026-12-09 under item 35: "Fold into item 38 design
(Recommended)" (D1063). The plan says: design first, put to the maintainer before code. This file is that design.
It changes no product code. Its question is in section 5; section 6 is the implementation outline for the
recommended option, to start only after the ruling.

Every fact below is marked **shown** (read in the code, or measured), **inferred** (follows from shown facts) or
**not measured**. The code is read at `main` `e8f7246718`, after #1195 and #1204 merged, re-checked 2026-12-20 (2.6).
The measurements in 2.2 were taken at `444f18b53c` and are marked so. Paths are from the repository root.

## 1. The problem in plain words

A page can number its room messages on a named conversation (an ordering key). Each such conversation is a "track".
It leaves rows behind on the sending page and state at every receiver.

- A page's volatile bound counts at most 64 tracks, but it judges only volatile sends. An ordered room send never
  reaches it, because it is moved to the durable lane.
- So in the browser nothing limits how many ordered room conversations one page opens.
- Over WS the server counts them, at 256 per sender. Over pure RTC no one does.
- Each of a receiver's inbound stores keeps 256 tracks across all senders and evicts past that. So one sender with
  many keys pushes every other sender's tracks out.

## 2. Facts

### 2.1 What is bounded today, by carrier and side

**The track key.** Almost everywhere it is `${orderingKey}:${senderId}:${epoch ?? 0}`, and the room is not part of
it. **Shown:**

- `toTrackKey` builds it (`packages/shared/al-contracts/al-runtime.ts:143-145`).
- `toALOrderingTrackKey` (`:85-94`) requires a `seq`; `toALSequenceTrackKey` (`:138-141`) does not.
- Browser sends never set `epoch` (`browser-rallar-message-sender.ts:740`, `:769-771`). For an honest page the key
  therefore matches the WS server's key on the proven peer id.

The one exception is the browser's rate key, `[senderId, roomKey | null, orderingKey]`, which has no epoch
(`toALOrderedTrackRateTrackId`, `packages/shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts:27-34`).
**Shown.**

| Side                            | `ws`                                      | `rtc`                 | `rtc-with-ws-fallback`    |
| ------------------------------- | ----------------------------------------- | --------------------- | ------------------------- |
| Browser sender: count of tracks | none for room sends                       | none                  | none                      |
| Browser sender: rate per track  | 2/s, burst 2                              | same                  | same                      |
| WS server: count per sender     | 256 per proven peer id, per instance      | not reached           | the sends that go over WS |
| RTC relay                       | n/a                                       | per-message rows only | per-message rows only     |
| Receiver (browser)              | 256 tracks per inbound store, all senders | same                  | same                      |

**Browser sender, count.** Nothing counts an ordered room send's track. **Shown**, and measured in 2.2:
`usage.tracks` stayed 0 after 1,000 room tracks.

- `toALOutboundMintingPlan` sets `lane: 'durable'` on every sequenced room send (`to-al-outbound-minting-plan.ts:38`
  for a hand-over, `:43` for an admission).
- `planAdmission` applies the volatile budget only when the chosen lane is the volatile one
  (`packages/shared/alm/outbound/al-outbound-message-runtime.ts:1090-1097`).
- The budget's 64 (`AL_VOLATILE_SESSION_MAX_TRACKS`,
  `packages/shared/alm/volatile-budget/al-volatile-session-budget.ts:9`, judged at `:202`) therefore never sees one.
- The same lane rule leaves an ordered world broadcast sent durable uncounted as well. **Inferred** from the lane
  routing; not run.

**Browser sender, rate.** Each track is limited to 2 sends a second; nothing limits how many tracks there are.

- The limit is `AL_ORDERED_TRACK_RATE_LIMITS = { sendsPerSecond: 2, burst: 2 }` (`al-ordered-track-rate.ts:15`).
  There is one ledger per connect, shared by both carriers
  (`packages/shared-web/browser/connection/initialise-browser-middleware.ts:454`).
- The browser facade charges it first, in dispatch, before any carrier admission
  (`ledger.beginOffer`, `packages/shared-web/browser/messages/browser-rallar-message-dispatch.ts:257`; the rate id is
  taken at `:241`).
- The outbound's own charge in `planAdmission` (`al-outbound-message-runtime.ts:1084-1088`) then reads
  `already-charged` (`al-ordered-track-rate.ts:91-93`). It is the first charge only for a carrier composed from the
  package entry.
- The ledger has no key bound: its `LatestRepository` has `evictsPerWindow: 0` and no `maxEntries` (`:67`).
- It is a rate, not a count: one send per new key never meets it (2.2).

All of this is **shown**.

**WS server.** The server refuses a sender's 257th track, and the browser cannot tell why.

- The limit is `tracks: 256` (`packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts:81`).
  `computeTrackRefusal` judges it (`compute-ws-queue-box-server-send-admission.ts:166-180`) on `toALOrderingTrackKey`
  with the connection's proven peer id (`:108-110`).
- It counts every own ordered send that states a `seq`: room, world or peer.
- It refuses only a message that opens a new track at the bound.
- The held set is `WsQueueBoxServerSenderTracks`, a `Map` of last-use times (`ws-queue-box-server-sender-tracks.ts`).
  - Each track is held for `holdMs` after its last message.
  - `holdMs` is the longer of the two inbound stores' `orderingTrackTtlMs`, durable and volatile
    (`trackHoldMs: Math.max(...)`, `ws-queue-box-server-service.ts:814-817`): 1 h by default
    (`DEFAULT_AL_REPOSITORY_TTL_MS`, `packages/shared/alm/ALStoreRetention.ts:2`).
- The count is in memory, per instance, per proven peer id across all its connections.
- Tests pin it (`packages/tests/shared/services/ws-queue-box-server-capacity/send-admission.test.ts:435-534`):
  300 keys, the 257th is refused, a 1 h hold, and reuse renews the hold.

All of the above is **shown**. Two more facts:

- The sender sees one rate-limited NACK with `reason: 'overloaded'` and no limit field
  (`ws-queue-box-server-capacity-nack.ts`, `to-ws-queue-box-server-sender-nack.ts`). **Shown.** That no browser code
  maps it to `tracks` is **inferred**: none was found.
- Server-originated publications, such as Relic's, do not pass this socket-ingress gate. **Inferred** from the
  gate's only caller, `ws-queue-box-server-socket-ingress.ts`.

**RTC relay.** A relay keeps per-message rows only.

- A pure relay has observer role `none` and keeps no ordering snapshot (`resolve-al-ordering-observer-role.ts`,
  `compute-al-ordering-observation.ts`). **Shown.**
- It charges no rate (`al-outbound-message-runtime.ts:693`). **Shown.**
- A forward writes one `ordering-message` row per message, kept to the message's deadline. **Inferred** from
  `computeDispatchWrites`.

**Receiver.** A browser receiver keeps 256 tracks per inbound store, across every sender. **Shown.**

- The cap is `AL_INBOUND_MAX_ORDERING_TRACKS = 256`
  (`packages/shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts:21`), a constant.
- It is passed to the session's durable inbound store and to its volatile one (`browser-al-runtime-stores.ts:102`,
  `:271`).
- The server passes no cap (`create-p-sql-al-runtime-stores.ts:85-106`).

### 2.2 What an unbounded count costs (measured)

**How it was measured.** A throwaway Vitest file, `measure-room-tracks.test.ts`, ran on the real
`ALOutboundMessageRuntime` (8 of 8 passed). It was not committed; it is kept, with its raw output `measure.jsonl`, in
the session scratchpad under `alm-ordered-room-track-cap/`. **Shown** at `444f18b53c`. All results in 2.2 were
measured there, before #1204; the Proof step re-measures them on the slice.

- The runtime came from the fixture's `createOutboundTestRuntimeFor`.
- The durable pair ran over `InMemoryAdmissionBackend`, with the browser's namespaces.
- It used a real `ALOrderedTrackRate` and `ALVolatileSessionBudget`.
- `ws` used the WS client's minting planner. `rtc` used the shared minting plan under a test RTC planner, with 3
  recipients and their sent positions given as inputs.
- One sender sent N room multicasts, one send per distinct key, `ttlMs` 30 s.

**Results.** Every send was admitted at N = 1, 64, 256 and 1,000. There was no refusal, and the volatile budget read
0 tracks.

Rows per track that outlive the 30 s message, all expiring at now + 1 h:

| Carrier | Rows per track                                        | About         |
| ------- | ----------------------------------------------------- | ------------- |
| `ws`    | the head and the room sent floor                      | 2 rows, 217 B |
| `rtc`   | the head and one sent position per recipient (3 here) | 4 rows, 409 B |

This table predates #1204. #1204 adds a `set-dropped-position` row, one per recipient the WS dequeue dropped from a
handed-over sequence, with the same 1 h expiry (`al-outbound-admission-mutations.ts:485-491`, through
`computeTrackPositionWrite`). It appears only after a hand-over, so the measured run, which had none, would not change.
**Shown** for the row; its effect on the totals is **not measured**.

Rows per send that are also kept 1 h: the message row, its owner and its version. They come to about 1.24 kB a send
on `ws` and 1.51 kB on `rtc`.

The `ordering-message` row (one per send) and the work rows end at the message deadline.

Backend totals:

- Rows: 6N + 1 on `ws`, 8N + 1 on `rtc`.
- At N = 1,000, held for an hour: about 1.46 MB (`ws`) or 1.92 MB (`rtc`).
- For 30 s on top of that: 3.7 MB (`ws`) or 6.4 MB (`rtc`) of work rows.

**Why the rows live 1 h.** Durable-pair track-position rows and message rows expire at
`max(deadline, now + repositoryTtl, now + controlHistoryTtl)` (`computeMessageRowExpiryMs`,
`al-outbound-admission-mutations.ts:633-641`, called from `computeTrackPositionWrite`, `:470-481`). The comment there
gives the reason: a durable pair continues a track for as long as a receiver keeps its position.

**The rate ledger.** `ALOrderedTrackRate` held N entries after admission. Each one expires once its bucket refills,
about 1 s later, but it is deleted only by the next `charge()` on any track (`al-ordered-track-rate.ts:94`).

**Not measured.** The browser's durable pair is IndexedDB. Its sizes there, and how it expires rows, were not
measured. The in-memory durable lane is built with no sweep (`create-al-outbound-store-lanes.ts:64`), so expired rows
there leave only when read. **Shown** in the measurement.

**Two scalings by hand (inferred).**

- **Track rows.** A page that opens 10 new keys a second holds 36,000 tracks after an hour. That is about 8 MB on
  `ws` to 15 MB on `rtc` of track rows.
- **Message rows.** These grow per send, not per track. One track at its full rate of 2 a second holds about 7,200
  sends an hour, about 10.8 MB.
  - A track cap bounds the track rows only.
  - On `ws`, message rows are bounded by the per-track rate times the number of tracks. On `rtc` the lower of that
    and the session bucket below bounds them.
  - On `rtc` a session-wide rate already stands in front of them. The RTC carrier refuses `rate-limited` past 20 own
    sends a second (`web-rtc-overlay-multicast-manager.ts:526-527`, `toRateLimiter()` given at
    `initialise-browser-rtc-runtime.ts:144`). That puts own RTC message rows at about 20 × 3,600 × 1.5 kB ≈ 108 MB an
    hour at most. **Shown** for the bucket; the figure is **inferred**.
  - On `ws` the browser has no session rate in front of its own durable rows. The server's send rate refuses only
    after the page has written them. **Inferred.**

### 2.3 A sender with more keys than a receiver keeps

Past 256, the receiver evicts a snapshot:

- On `main` it evicts the snapshot that ends first (`resolveFirstEndingTracks`, by `computeALOrderingRecordEndMs`,
  `evict-al-inbound-ordering-tracks-past-cap.ts:139-145`). This came with #1195. The test name at the test file's
  `:57` still says "least recently updated".
- The evicted keys go in an evicted-track row for one TTL. **Shown.**

The next copy on an evicted track:

- **A recorded copy** (a frozen RTC multicast, carrying `priorSeqByRecipient`) enters at its own sequence. On an
  evicted track no start is owed (`input.evictedTrack`, `is-al-ordering-track-start-owed.ts:54`), so it does not ask
  for the sends before it.
- **An unrecorded copy** reads as a fresh track's first. It is expected at seq 1, so it opens a gap for sequences
  already delivered (`status: 'gap'`, `expectedSeq: 1`).
- **A buffered copy** whose predecessor sat on the evicted snapshot reads `resync-required` and is not delivered.
- The browser receiver takes these through `computeSessionOrdering` (`compute-al-ordering-observation.ts:140`). The
  repair-window `resync-required` at `:222-223` is the WS server's path. The session-conversation code was not
  re-read line by line; the tests below pin the outcomes.

All three are **shown** by tests on `main`, and pinned:

- `packages/tests/shared/alm/inbound/evict-al-inbound-ordering-tracks-past-cap.test.ts`: `:71` (fresh first, gap at
  1), `:151` (buffered release reads `resync-required`), `:339` (a recorded copy enters);
- the lane cell `fairness/churn-bounded-tracks.ts` (`rtc` only): 256 + 24 tracks from one page, and the count reads
  256.

What this means, **inferred**:

- The cap is per receiving store across all senders. One sender with 256 live keys can evict every other sender's
  tracks at that receiver, and the app then hears resyncs on conversations that did nothing wrong.
- No sender-side cap prevents that for several senders together: 4 senders at 64 already fill 256.

### 2.4 Who uses ordering keys on room sends today

**Browser, production: nobody. Shown.** A key exists only when the caller passes one:

- A WS send passes the caller's `orderingKey` through (`browser-rallar-message-sender.ts:740`).
- An RTC send with a `seq` and no key defaults to one key per room (`:770-771`).

No file in any of these passes either option:

- `apps/ar-eye-hunter-v1`, `apps/relic-hunters-v1`, `apps/dropworks`, `apps/grumpy-town`, `apps/rallar-black-box*`
- `packages/ar-eye-hunter`, `packages/relic-hunters` (browser)
- `packages/shared-web` game and director code, `packages/shared-react`
- `packages/shared/rallar-game`, `rallar-motion`, `rallar-match`

The director's output channel is edge-ordered (`order: 'edge'`, `browser-director-output-channels.ts:55-66`). That is
a stamp in the payload, and its validator refuses `orderingKey` (`validate-edge-order-send.ts:95`).

**Server, production: one sender. Shown.** Relic Hunters' round transitions
(`packages/relic-hunters/server/compute-relic-game-publications.ts:214-228`) are room broadcasts.

- Their key is `toRelicRoundTrackKey` = `${gameId}:${createdAtEpochMs}`
  (`packages/relic-hunters/src/model.ts:388-390`, used at `compute-relic-game-publications.ts:224`), with the round as
  the `epoch` (`:225`).
- Because the track key includes the epoch, that is one key per game incarnation but one track per round at every
  receiver.
- The server is not a browser sender, so no browser cap reaches it.

Two other server senders are not room sends:

- the state-sync client event's ordering targets a principal (`state-sync-entry-computation.ts:185-187`);
- the app-outbox work rows have no targets.

**Test harness. Shown.** The black-box runner passes whatever key a scenario names. Three lane cells open several keys
on purpose:

- `capacity-tracks`;
- `churn-bounded-tracks`: 280 keys, on `rtc`, with raised sender limits `CHURN_SENDER_LIMITS`;
- `relayed-gap-renewal`.

So a browser cap of any figure refuses no production caller today. **Inferred.**

### 2.5 #1195's table

`BrowserOrderedTrackStorage` (`packages/shared-web/browser/messages/browser-ordered-track-storage.ts`, on `main` since
#1195) keeps, per page, whether each room track was sent stored or unstored, so that it can refuse a mixed send
(`unsupported`). Dispatch owns one (`browser-rallar-message-dispatch.ts:129`). **Shown:**

- It is a `LatestRepository` with `maxEntries: AL_INBOUND_MAX_ORDERING_TRACKS` (256) and `evictsPerWindow: 0`
  (`:35-38`), keyed on `toALSequenceTrackKey` for sequenced room sends only (`:104-106`).
- It never forgets by time: a setting holds "for the life of the page" (its docstring, `:25-33`).
- Past 256 tracks it forgets the one sent on least recently: `writeSetting` deletes, then accepts (`:96-101`).
- It never refuses for count, charges nothing and holds no sequence state.
- Its methods are `readRefusal` (`:46`), `setTrack` (`:68`) and `releaseTrack` (`:89`); a setting carries
  `soleMsgId` (`:13`).
- In dispatch, `readRefusal` runs before the rate's `beginOffer` (`:251`, `:257`). `setTrack` runs only at carrier
  admission (`:406`, `:449`), and a copy no carrier took is released (`releaseUncarriedTrack`, `:418-425`).

What #1195 touched. **Shown** by `git diff --name-only e8f7246718^1 e8f7246718` (376 files):

- It edits `browser-rallar-message-dispatch.ts`, `initialise-browser-middleware.ts`, `ws-queue-box-client-service.ts`
  and `evict-al-inbound-ordering-tracks-past-cap.ts`, and also the limits page and the API reference.
- It did not touch `to-al-outbound-minting-plan.ts`, `al-outbound-message-runtime.ts` or `al-ordered-track-rate.ts`.

### 2.6 Re-check against main e8f7246718 (2026-12-20)

Every citation was re-read on `main` `e8f7246718`. What changed:

- Line numbers moved in most files; each citation above now gives the current line.
- The WS server's hold is the longer of the durable and volatile inbound TTLs, not one store's TTL (2.1).
- A receiver now evicts the snapshot that ends first, not the least recently updated one (2.3).
- An evicted track owes no start, so a recorded copy enters at its own sequence (`:54`, 2.3).
- #1204 adds a per-recipient dropped-position row with the 1 h expiry (2.2). 2.2's figures predate it.
- `BrowserOrderedTrackStorage` and `computeALOrderingRecordEndMs` are on `main` (2.5).
- The limits page says the head and sent-position rows expire at the last message's deadline
  (`docs/rallar-alm-limits.md:409`). The code keeps them 1 h (`al-outbound-admission-mutations.ts:639`).

What held:

- The rate ledger: its 2/s figure, its `already-charged` short-circuits and its unbounded keys
  (`al-ordered-track-rate.ts`).
- The minting plan's lane rule and the hand-over stage (`to-al-outbound-minting-plan.ts:37-43`).
- The server's 256 gate, its key and its tests; the receiver's 256 cap; nobody in production sends browser room keys.

## 3. What the bound is for

A bound on tracks protects three things:

1. The sender's own track rows: about 0.2 to 0.4 kB per track, for an hour.
2. The WS server's memory and stored rows. The 256 gate already protects these, for WS.
3. Each receiver's 256 tracks per store, shared by every sender.

What a sender-side cap does for each:

- It bounds 1 on every carrier.
- It makes the server's gate reached far less often. It does not make it unreachable (section 4, Option A, "Costs").
  The gate stays as the server's own defence against any client.
- It limits 3 for one sender only. The receiver's eviction stays the bound across senders.
- It does not bound message rows (2.2). They stay bounded by the per-track rate times the number of tracks.

**What it must count.** The cap must count what the rows do: a track from its first send until the rows' hold after
its last send. The rate's buckets live about 1 s.

- A key bound on the rate (`KeyedRateLimiter.maxKeys`) bounds how many tracks send within one second, not how many
  are open. **Inferred** from `keyed-rate-limiter.ts:14-18`: a key is dropped once its bucket refills.
- So the rate's key bound cannot be the track cap. It can take the cap's figure, as section 4 says.

## 4. Options

### Option A (recommended): a room-track cap of 256 in the session's ordered-track ledger, held as the rows are

**What it does.**

- A page's own first admissions of sequenced room sends (`isALOutboundSequencedRoomSend`) count against 256 tracks
  per page. The count is keyed on the track key (`toALSequenceTrackKey`).
- A track is held until its rows' hold after its last send: `max(repositoryTtlMs, controlHistoryTtlMs)`, or the
  send's deadline when that is later. That is 1 h by default: the hold of the sender's head rows. The WS server's gate
  holds for the inbound `orderingTrackTtlMs`, which is also 1 h by default.
- A send that opens the 257th held track is refused before any attempt, on every carrier, as
  `{ kind: 'refused', reason: 'capacity', limit: 'room-tracks' }`. Nothing is written and no sequence is taken.
- A send on a held track always passes.

**Where it runs.** In `ALOrderedTrackRate.charge`, which both first-charge points call:

- the facade's `beginOffer` in dispatch, which is the first charge;
- `planAdmission`, the first charge for a carrier composed from the package.

So `ws`, `rtc` and `rtc-with-ws-fallback` share one count and one judgement.

The cap judgement sits after `charge`'s `already-charged` short-circuits (`al-ordered-track-rate.ts:91-98`). So the
outbound's charge of a send the facade already offered, and the WS fallback leg of the same msgId, are never judged
again.

Inside `charge` the order is:

1. judge the cap;
2. judge the rate;
3. take the hold and spend the token together.

So a send the rate refuses takes no hold.

**The input `charge` needs.** Today `ALOrderedTrackRate.Charge` is `{ msgId, trackKey, nowMs }`
(`al-ordered-track-rate.ts:37-41`), and its `trackKey` is the rate id. That id has no epoch and does not tell a room
send from a world broadcast, so `charge` cannot judge the cap from it.

- `Charge` gains `roomTrack: { trackKey: string; deadlineAtMs: number } | undefined`, for a sequenced room send only.
- The facade's dispatch sets it from `isALOutboundSequencedRoomSend(message)`, `toALSequenceTrackKey(message)` and
  the message's expiry. `beginOffer` is called for every send with an ordering key, world broadcasts included
  (`browser-rallar-message-dispatch.ts:241-257`).
- `admitALOutboundOrderedTrackRate` sets it from the plan's message the same way
  (`admit-al-outbound-ordered-track-rate.ts:24-28`).
- Both derive it through one function, so they cannot differ. A test pins that both give the same value for one
  message.
- `Refusal` gains a `room-tracks` variant, carrying the held count and the bound in place of `waitMs`.
  `describeOrderedTrackRateRefusal` gains the matching text.

**What it does not judge.**

- **Hand-overs and legs resumed after a reload.** The facade re-admits them through `writeTurnLeg`, not
  `admitOfferedLeg`, so `beginOffer` is never called for them: `browser-rallar-message-dispatch.ts:182` for resumed
  legs, `:504` for live hand-overs. Their `admittedCopy` routes them to `enqueueHandedOverIfAbsent`, which plans at
  stage `hand-over` (`ws-queue-box-client-service.ts:342-343`, `:583-592`). That stage is never marked
  `chargesOrderedTrackRate` (`to-al-outbound-minting-plan.ts:37-43`). So the cap never refuses a sequence that was
  already minted. **Shown.**
- **Controls on a room track.** They are minted but never charged (`to-al-outbound-minting-plan.ts:40-42`), so they
  are never counted.
- **World broadcasts.** They are not counted; the volatile 64 stays their bound when they are volatile.

**Why 256.** The figure and the key are those the WS server already uses, and its hold matches by default. The
receiver's cap and #1195's table are 256 too.

**Evidence for it.**

- It refuses no production caller (2.4).
- It bounds the measured track rows (2.2) at about 56 kB (`ws`) to 105 kB (`rtc`) per page.
- It closes the pure-RTC gap: the ledger is shared by the carriers and sits in front of every first admission.
- It reuses what exists: the ledger already holds tracks in a `LatestRepository` (`packages/shared/cache`), and the
  count is a second one with the hold as its expiry. No new mechanism is written.

**For the `KeyedRateLimiter` follow-up.** Its key bound can take the cap's figure. The follow-up should key room sends
on the track key, not on `[sender, room, key]`.

- With the cap judged first in the same `charge`, room sends hold at most 256 rate keys.
- Ordered world broadcasts are not bounded at the rate's charge:
  - the volatile budget runs after the facade's charge;
  - it counts only sends that state a `seq`;
  - it never sees a durable world broadcast.
- So any key figure the follow-up picks can still be reached by world broadcasts within one rate window (about 1 s).
  The follow-up sets its own figure; this design supplies 256 for room sends.

**What it does to #1195's table: aligned, no conflict.**

- The cap refuses and never evicts, so the table's sole first send (`soleMsgId`) is never taken away.
- A send the facade refuses never fixes the table: `readRefusal` and `beginOffer` run before carrier admission, and
  `setTrack` runs only there. A refusal from the outbound's own charge comes back as a verdict no carrier owns, and
  `releaseUncarriedTrack` releases its fix (`releaseTrack`, `browser-rallar-message-dispatch.ts:418-425`).
- Within one hold, the table's count can no longer pass 256: both order tracks by last send.
- After a hold, the table forgets the track sent on least recently. That is a track the cap has already released.
- The table keeps its own rule, for the life of the page. Moving it onto the cap's hold would weaken it: a receiver's
  record ends at its own last write plus the TTL, or later (`computeALOrderingRecordEndMs`,
  `packages/shared/alm/inbound/session-conversation/is-al-ordering-record-live.ts:17`). That is after
  the sender's last send plus the hold, so the table would forget a track the receivers still record.
- Merging the two is not proposed.

**Costs.**

- A new refusal a future app can meet: its 257th live ordered room conversation within an hour.
- One more limit literal (`'room-tracks'`, in `capacityLimit` at `al-outbound-message-runtime.ts:210` and the
  facade), and a usage figure in `rallar.messages.readUsage()`.
- The count is page memory. A reload, or a second tab of the session, starts at 0 while the earlier page's rows live
  out their hour. So the bound is 256 per page life, a stated limit, the same as #1195's table. Seeding the count from
  the stored head rows at connect would remove that, at the cost of one IndexedDB read per connect. It is not
  proposed.
- The WS server's gate stays reachable, as an opaque `overloaded` NACK, because it counts:
  - per proven peer id across reloads and tabs;
  - world and peer ordered sends too;
  - from arrival, not from admission;
  - with the inbound TTL, which equals the outbound one only by default.

  This stays a stated limit, reached far less often than today.
- A receiver can still be filled by several senders together (2.3).
- Message rows stay unbounded by count (2.2), a separate stated limit.
- A planner that throws skips the rate charge (`al-outbound-message-runtime.ts:1066-1071`), and so would skip the
  cap. The durable lane then plans it again. This is a wiring failure, not a send path.
- About 5 product files plus one lane cell.

### Option B: the same at 64

Option A with 64 in place of 256, the figure of `maxTracks`.

- Four senders at their limit then fit one receiver store's 256.
- **Costs.**
  - It adds a fourth different use of 64.
  - It is the first figure a plausible app, with one conversation per entity, would meet.
  - The `KeyedRateLimiter` bound then reads 64 (+ 64).

### Option C: count room tracks in the volatile budget's `maxTracks` (64)

This is D1063's option "Count room tracks now": route ordered room sends through `ALVolatileSessionBudget`.

**Costs.**

- **It would not bound the rows.** The budget releases a track with its last counted message, at that message's
  deadline: 30 s by default (`DEFAULT_MESSAGE_TTL_MS`, `browser-rallar-message-sender.ts:216`). The rows live 1 h. At
  the default it would admit a new 64 every 30 s, about 7,700 an hour.
- **It does not see the track.** It keys tracks on `toALOrderingTrackKey`, which needs a stated `seq`
  (`to-al-volatile-session-admission.ts:29`). A minted room send states none at plan time, so it would open no track
  at all unless the budget is changed.
- **It refuses durable room sends it should not.** It refuses deadlines more than 5 minutes ahead (`age`), and skips
  sends with no named deadline. That would refuse long-lived durable room sends.
- It mixes two lanes with different lifetimes in one count.

Not recommended.

### Option D: confirm as built, and state it

**What it does.** No browser count.

- The limits page's "Decision deferred" entry becomes a stated limit: pure-RTC sender track rows grow without bound
  for an hour (2.2), and over WS the server refuses the 257th with `overloaded`.
- The `KeyedRateLimiter` follow-up needs its own figure for keys.
- #1195's table stays as it is: its forgetting stays reachable while a track is live, and a forgotten live track can
  be mixed.

**Costs.** Nothing to build. The gap stays open on RTC and in the browser, and the server's refusal stays opaque to
the app.

## 5. The question for the maintainer

> **A bound on ordered room conversations (item 38 follow-up, D632, D641, D1063).**
>
> A page can open any number of ordered room conversations (ordering keys). Each keeps its numbering rows for an hour
> after its last message. Measured: 0.2 to 0.4 kB a conversation, with no limit on their number.
>
> - Over WS the server already stops a sender at 256, but the page is told only "overloaded".
> - Over pure RTC nothing stops it.
> - Every receiver keeps 256 conversations across all senders, so one sender with many keys pushes the others out.
> - No app sends ordered room messages from a browser today; Relic's are sent by the server. So a cap refuses nobody
>   now.
>
> Options:
>
> - **A: cap at 256, held an hour, like the server (Recommended).** The 257th conversation a page opens within an
>   hour is refused `capacity` / `room-tracks` on every carrier, before anything is sent. It uses the same figure and key
>   as the server's gate, with the same hour by default, judged in the page's ordered-track rate ledger. #1195's
>   256-conversation table keeps its own rule, and then forgets only a conversation the cap has released, about an
>   hour after its last send. Room sends give the `KeyedRateLimiter` follow-up 256 keys at most; that follow-up still
>   sets its own figure, because world broadcasts are not counted. Built after #1195 lands.
> - **B: the same, at 64.** As A with the session's figure, so four senders fit one receiver. It is the first figure
>   a plausible app would meet.
> - **C: count them in the volatile bound (64).** That bound releases a conversation at its message's 30 s deadline
>   and does not see a conversation before its number is minted. It would not bound rows that live an hour. Not
>   recommended.
> - **D: keep as built, state it.** No cap. The limits page states the pure-RTC gap and the server's opaque refusal.

### Ruling, 2026-12-19

**Option A, a cap of 256 per page held an hour, was chosen.** D1127 is reserved for this ruling. The decision entry
is written when the code is built.

The question and its options, word for word as the coordinating session put them to the maintainer:

> Ordered room track cap (#1212): should the number of ordered room conversations a page can open be capped, and how?
>
> - "Cap at 256 per page, held an hour (Recommended)": the 257th conversation a page opens within an hour is refused
>   with a clear capacity reason on every carrier, before anything is sent; same figure and hour as the server's
>   existing gate; built after #1195 and #1204 land; cost: one sender can still fill a receiver's whole
>   256-conversation table.
> - "Cap at 64 per page"
> - "Count them in the existing 64 bound"
> - "Keep as built and state it"

Answer: "Cap at 256 per page, held an hour (Recommended)".

### The builder's calls (not rulings)

The maintainer was not asked about these and did not object to them. They are the builder's calls:

- The count is per page life, not seeded from stored rows.
- Hand-overs and resumed legs are not judged.
- World broadcasts stay with the volatile 64.
- Message-row growth is stated as its own limit.
- `churn-bounded-tracks` raises the new figure in its raised reconnect.

Both have merged (2026-12-20); building started.

## 6. Implementation outline for Option A (ruled; #1195 and #1204 have merged)

### Where the code belongs

The judgement belongs in the session's ordered-track ledger,
`packages/shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts`. It is reached from both first-charge
points:

- the facade's `beginOffer` (`browser-rallar-message-dispatch.ts:257`);
- the outbound's `planAdmission` (`admit-al-outbound-ordered-track-rate.ts`, called at
  `al-outbound-message-runtime.ts:1084`).

**Confirmed:** the code belongs in outbound admission planning, not `alm/work/**`. The work loop runs after
admission, so a refusal there would come after rows are written.

**Corrected:** the check cannot sit only in `planAdmission`, because the facade charges first. Putting it in the
ledger's `charge` covers both points without a second check.

### Steps

1. **The count (TDD).** `ALOrderedTrackRate` gains a second `LatestRepository` of held room tracks, keyed on
   `toALSequenceTrackKey`, each expiring at its hold after the track's last charge.
   - `Charge` gains `roomTrack` and `Refusal` gains its `room-tracks` variant, both as section 4 (Option A, "The
     input `charge` needs") describes.
   - Inside `charge`, after the `already-charged` short-circuits: judge the cap, then the rate, then take the hold and
     spend the token together.
   - `charge` refuses `room-tracks` for a sequenced room send that opens a track past the bound.
   - The plan's refusal reuses `toOrderedTrackRateRefusedPlan`'s shape: a `capacity` drop on the memory lane, no
     prepared copy.
   - The figure is decoded at the existing limits seam (`readOrderedTrackRateLimits` /
     `decodeALOrderedTrackRateLimits`), so the lane can lower it.
   - The ledger takes its hold from the outbound retention. Today nothing at its construction
     (`createBrowserTransportInput`, `initialise-browser-middleware.ts:454`) holds those figures:
     `configureBrowserALRuntimeStores` (`:641-647`) passes no `retention`, so each outbound pair normalizes the
     defaults itself (`al-runtime-stores.ts:290`) and keeps them private (`al-outbound-admission-store.ts:709`).
     The defaults are `repositoryTtlMs` 1 h and `controlHistoryTtlMs` 30 min (`ALStoreRetention.ts:1-2`, `:36`, `:43`).
   - **Builder's call:** the composition computes `normalizeALRuntimeStoreRetention()` once and passes the same value
     to `configureBrowserALRuntimeStores` and to the ledger. One exported function computes the hold,
     `max(repositoryTtlMs, controlHistoryTtlMs)`, so the stores and the ledger cannot differ. The ledger holds a track
     until `max(nowMs + hold, deadlineAtMs)`, so callers pass only the deadline.
   - Tests:
     - the 257th key is refused, with nothing written and no sequence taken;
     - a held key passes at the bound;
     - a key can be reused one hold after its last send;
     - one count across both carriers;
     - a hand-over and a resumed leg are never judged, checked in dispatch;
     - a send the rate refuses takes no hold;
     - a world broadcast and a control are not counted;
     - the facade and the outbound derive the same `roomTrack` for one message;
     - the facade's `beginOffer` refuses it with no carrier attempt.
2. **One held-key mechanism: not taken (builder's call).** Re-basing `WsQueueBoxServerSenderTracks` onto
   `LatestRepository` was optional. This slice does not change the server's WS admission path; the server gate stays
   as it is, and its tests (`send-admission.test.ts:435-534`) are untouched.
3. **Facade.**
   - The refusal reaches the app as `capacity` with `limit: 'room-tracks'`.
   - `rallar.messages.readUsage()` reports the held count and the bound.
   - Update the public API snapshots and the browser bundle-boundary checks (CLAUDE.md, "shared-web public surface
     changes").
4. **Lane cell `capacity-room-tracks`.** It goes in the `volatile-bound/` family beside `capacity-tracks`, over
   `ws`, `rtc` and `rtc-with-ws-fallback`:
   - Reconnect with the figure lowered to 2.
   - Send three ordered room sends on three keys. The third is refused `capacity` / `room-tracks` with no carrier
     attempt; the first two are delivered in order.
   - Usage reads 2 of 2. Restore the limits.

   Around it:
   - `capacity-tracks` is unchanged: it keeps the volatile bound on world broadcasts (D641).
   - `churn-bounded-tracks` adds the new figure to its raised `CHURN_SENDER_LIMITS` (`churn-bounded-tracks.ts:44`),
     and its stale "ledger counts every live track" comment (`:41`) is corrected.
   - Register the cell in the catalogs, the pin tests and the Bun tests.
5. **Docs.**
   - The limits page's "Decision deferred" entry becomes stated limits: the figure, the per-page-life count, the
     server's remaining `overloaded` refusal, the receiver's shared 256, and message-row growth.
   - That entry (`docs/rallar-alm-limits.md:409`) also says a track's head and sent-position rows expire at its last
     message's deadline. The code keeps them at least 1 h past the send
     (`al-outbound-admission-mutations.ts:639`). The rewritten entry states the 1 h hold.
   - The limits page's RTC rate entry (20 own sends a second, `:417`) reads "Change ruled; not started", but the
     bucket is in the code (`web-rtc-overlay-multicast-manager.ts:526-527`). Tell the owner of item 38 slice B; this
     slice does not edit that entry.
   - The API reference gets the refusal.
   - The outbound README gets the bound.
   - Decision entry D1127 (reserved) records the ruling of 2026-12-19 word for word, with the builder's calls named
     as such.
   - Item 38's follow-up line is marked done.
   - The `KeyedRateLimiter` follow-up's line records its key figure and the re-keying on the track key.

### Order against the open pull requests

- **#1195** (ordered delivery) merged as `e8f7246718`. Its relevant edits, now on `main`:
  - `browser-rallar-message-dispatch.ts`, which holds the `beginOffer` call (step 1 reads it and does not change it);
  - `browser-ordered-track-storage.ts`, the table of 2.5;
  - `initialise-browser-middleware.ts`, where step 1 changes the ledger's constructor line (`:454`);
  - the limits page and the API reference (step 5).
- **#1204** (RTC connection) merged as `560088b185`. What matters here:
  - in `initialise-browser-middleware.ts` it added only a timers line (`:927`) and an import, not the ledger's
    line;
  - in `al-outbound-admission-mutations.ts` it added the `set-dropped-position` row (2.2), and left
    `computeMessageRowExpiryMs` unchanged;
  - in sequencing it added `al-outbound-dropped-positions.ts` and `read-al-outbound-stored-sends.ts`, and edited
    `al-outbound-room-sent-floor.ts`;
  - it did not touch `al-ordered-track-rate.ts`, `to-al-outbound-minting-plan.ts`,
    `admit-al-outbound-ordered-track-rate.ts` or `ws-queue-box-client-service.ts`.

  The measurement of 2.2 is rerun on the slice (Proof).
- **#1211** (sender resend, slice A). At its head it changes `plans/active/alm-sender-resend.md` only. Its plan names
  the repair path, not the ledger or `planAdmission`. There is no overlap.
- The limits page, the readiness plan and the decision files are edited by open pull requests. This design edits
  none of them; step 5 does, after they land.

### Proof

- Unit tests per step, TDD.
- The new lane cell, on all three carriers.
- The measurement test of 2.2, rerun on the slice, which includes #1204: N = 1,000 opens 256 tracks and refuses 744,
  and the track rows stop at 256 tracks. The rerun replaces 2.2's `444f18b53c` figures.
- `test:unit` (both projects).
- The ALM lane's `full` scope over `ws`, which the Branch Release Gate selects.

## 7. Implementation results

The ruling of section 5 is recorded as [D1127](../../docs/decisions/alm/d962-onwards.md#d1127). What each slice
built, in #1212:

- **Slice 1, the count, the refusal and the usage figure: `f13993e6d3`.**
  - `ALOrderedTrackRate` judges `roomTracks` (256) beside the rate, in `charge`, after the `already-charged`
    short-circuits: the bound first, then the rate. A held track always passes. A send the bound refuses spends no
    token; a send the rate refuses takes no hold (`al-ordered-track-rate.ts:157-188`).
  - Both first-charge points derive the charge through `toALOrderedTrackRateCharge` (`al-ordered-track-rate.ts:54-64`):
    the facade's `beginOffer` in dispatch and `admitALOutboundOrderedTrackRate`.
  - A track is held until `max(nowMs + hold, deadline)`. The hold is `computeALOutboundTrackHoldMs`
    (`ALStoreRetention.ts:56-58`) of the retention the page computes once and passes to its stores too
    (`initialise-browser-middleware.ts:196`, `:467-471`, `:662`).
  - The refusal is `capacity` / `room-tracks`, with the held count in its reason. `readUsage().orderedTrackRate` is
    `ALOrderedTrackRateReport`: `{ sendsPerSecond, burst, roomTracks, roomTracksHeld }`.
  - `decodeALOrderedTrackRateLimits` requires `roomTracks`. The black-box failure decoder knows `room-tracks`.
  - Public API snapshots and the `browser/rallar.ts` bundle budget are updated.
- **Review round 1: `1d2abb6d18`.** Findings and fixes:
  - The count was per connect: each connect's ledger held its own set, so a reconnect started at 0. Fixed: the
    page's `BrowserTransportRuntime` owns one held set and hands it to each connect's ledger
    (`browser-transport-runtime.ts:139-143`, `:310`). The buckets and the limits stay per connect. Pinned by "keeps the
    held count through a reconnect ..." in `browser-transport-runtime.test.ts`.
  - The resumed-leg test spied on the ledger's `beginOffer` and `charge`, a coupling check on the implementation.
    Fixed: the spies are gone, and the test asserts the hand-over and the held count the page sees.
  - The usage docstring called a conversation "one `orderingKey` in one room". The held set is keyed on
    `toALSequenceTrackKey`, which has no room, so one key sent to two rooms is one track, as the server counts it.
    Fixed in the docstring (`rallar-message-operations.ts`) and pinned by "counts one key sent to two rooms as one room
    track, as the server does" in `al-ordered-track-rate.test.ts`.
  - The hold's tests: an injected clock for the hold, and one scenario per test.
- **Slice 2, the lane cell `capacity-room-tracks` and the raised figure in `churn-bounded-tracks`: pending.**
- **Slice 3, the documents and D1127: pending** (not committed). D1127 and its index line; the limits page's
  "Decision deferred" entry replaced by five stated limits and a "Closed by #1212" entry; the API reference, the
  guide, the outbound README and the lane-only connect field's description.

**The builder's calls (not rulings).** The maintainer was not asked about these:

- The count lives for the page through its reconnects, not seeded from stored rows. A reload or a second tab starts
  at 0, while the server still counts per proven peer id.
- Hand-overs and resumed legs are not judged.
- Controls, world broadcasts and unordered sends are not counted. World broadcasts stay under the volatile 64 when
  volatile.
- Message-row growth is a separate stated limit.
- `churn-bounded-tracks` raises the figure.
- The server's sender-track set is not re-based. Design step 2 was not taken: no change to the server's WS admission
  path.
- The limits decoder requires `roomTracks`. That breaks any external recipe that passes a two-field
  `almOrderedTrackRate`.
- A send that a carrier refuses after the charge keeps its hold for the hour.
- The `browser/rallar.ts` bundle budget moved from 377.81 to 379 KiB; the bundle measured 378.1 KiB.

**Not yet run** (section 6, Proof): the measurement of 2.2 on the slice, the new lane cell on all three carriers, and
the ALM lane's `full` scope over `ws`.
