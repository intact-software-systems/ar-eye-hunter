# ALM: a bound on ordered room tracks (design)

The follow-up design under item 38 of [the ALM readiness plan](alm-v1-production-readiness.md) ("Follow-up design: a
bound on ordered room tracks (D632, D641)"), ruled 2026-12-09 under item 35: "Fold into item 38 design
(Recommended)" (D1063). The plan says: design first, put to the maintainer before code. This file is that design.
It changes no product code. Its question is in section 5; section 6 is the implementation outline for the
recommended option, to start only after the ruling.

Every fact below is marked **shown** (read in the code at `origin/main` `444f18b53c`, or measured), **inferred**
(follows from shown facts) or **not measured**. Paths are from the repository root.

## 1. The problem in plain words

A page can number its room messages on a named conversation (an ordering key). Each such conversation, a "track",
leaves rows behind on the sending page and state at every receiver. A page's volatile bound counts at most 64 tracks,
but it judges only volatile sends, and an ordered room send never reaches it: it is moved to the durable lane. So, in
the browser, nothing limits how many ordered room conversations one page opens. Over WS the server counts them (256
per sender); over pure RTC no one does. Each receiver keeps 256 tracks across all senders and evicts the one that
ends first (least recently updated on `main`), so one sender with many keys pushes every other sender's tracks out.

## 2. Facts

### 2.1 What is bounded today, by carrier and side

The track key almost everywhere is `${orderingKey}:${senderId}:${epoch ?? 0}`: the room is not part of it
(`toTrackKey`, `packages/shared/al-contracts/al-runtime.ts:152-154`; `toALOrderingTrackKey` `:94-103` requires a
`seq`, `toALSequenceTrackKey` `:147-150` does not). **Shown.** The one exception is the browser's rate key,
`[senderId, roomKey | null, orderingKey]` with no epoch (`toALOrderedTrackRateTrackId`,
`packages/shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts:27-34`). **Shown.**

| Side                            | `ws`                                 | `rtc`                 | `rtc-with-ws-fallback`    |
| ------------------------------- | ------------------------------------ | --------------------- | ------------------------- |
| Browser sender: count of tracks | none for room sends                  | none                  | none                      |
| Browser sender: rate per track  | 2/s, burst 2                         | same                  | same                      |
| WS server: count per sender     | 256 per proven peer id, per instance | not reached           | the sends that go over WS |
| RTC relay                       | n/a                                  | per-message rows only | per-message rows only     |
| Receiver (browser)              | 256 tracks per store, all senders    | same                  | same                      |

- **Browser sender, count.** `toALOutboundMintingPlan` sets `lane: 'durable'` on every sequenced room send
  (`to-al-outbound-minting-plan.ts:38` for a hand-over, `:43` for an admission). `planAdmission` applies the volatile
  budget only when the chosen lane is the volatile one (`packages/shared/alm/outbound/al-outbound-message-runtime.ts:1090-1097`).
  The budget's 64 (`AL_VOLATILE_SESSION_MAX_TRACKS`, `packages/shared/alm/volatile-budget/al-volatile-session-budget.ts:9`,
  judged at `:201-202`) therefore never sees an ordered room send. **Shown**, and measured in 2.2: `usage.tracks`
  stayed 0 after 1,000 room tracks.
- **Browser sender, rate.** `AL_ORDERED_TRACK_RATE_LIMITS = { sendsPerSecond: 2, burst: 2 }`
  (`al-ordered-track-rate.ts:15`), charged in `planAdmission` before the lane is chosen (`al-outbound-message-runtime.ts:1084-1088`).
  It has no key bound: its `LatestRepository` is built with `evictsPerWindow: 0` and no `maxEntries` (`:67`). One
  instance per connect, shared by both carriers (`packages/shared-web/browser/connection/initialise-browser-middleware.ts:440`).
  **Shown.** It is a rate, not a count: one send per new key never meets it (2.2). **Shown.**
- **WS server.** `tracks: 256` (`packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts:81`),
  judged by `computeTrackRefusal` (`compute-ws-queue-box-server-send-admission.ts:166-180`) on the track key with the
  connection's proven peer id (`:108-110`). It refuses only a message that opens a new track at the bound. The held
  set is `WsQueueBoxServerSenderTracks` (`ws-queue-box-server-sender-tracks.ts`): each track is held for `holdMs`
  after its last message, and `holdMs` is the inbound stores' `orderingTrackTtlMs`
  (`ws-queue-box-server-service.ts:808-813`), 1 h by default (`DEFAULT_AL_REPOSITORY_TTL_MS`,
  `packages/shared/alm/ALStoreRetention.ts:2`). Memory only, per instance, per proven peer id across its connections.
  **Shown.** The sender sees one rate-limited NACK with `reason: 'overloaded'` and no limit field
  (`ws-queue-box-server-capacity-nack.ts`, `to-ws-queue-box-server-sender-nack.ts`), so a browser cannot report it as
  `tracks`. **Shown** for the NACK shape; that no browser code maps it to `tracks` is **inferred** (none found).
  Pinned by `packages/tests/shared/services/ws-queue-box-server-capacity/send-admission.test.ts:435-534` (300 keys:
  the 257th is refused; 1 h hold; reuse renews). **Shown.** Server-originated publications (Relic's) do not pass this
  socket-ingress gate. **Inferred** from the gate's only caller, `ws-queue-box-server-socket-ingress.ts`.
- **RTC relay.** A pure relay has observer role `none` and keeps no ordering snapshot
  (`resolve-al-ordering-observer-role.ts`, `compute-al-ordering-observation.ts`). It charges no rate
  (`al-outbound-message-runtime.ts:696`). A forward writes one `ordering-message` row per message to its deadline.
  **Shown** for the role and the rate; the forward's rows are **inferred** from `computeDispatchWrites`.
- **Receiver.** `AL_INBOUND_MAX_ORDERING_TRACKS = 256`
  (`packages/shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts:17`), passed to the session's
  durable and volatile inbound stores (`browser-al-runtime-stores.ts:102`, `:271`). The server passes no cap
  (`create-p-sql-al-runtime-stores.ts:85-106`). It is one cap per receiving store across every sender. **Shown.**

### 2.2 What an unbounded count costs (measured)

A throwaway Vitest file, `measure-room-tracks.test.ts`, was run on the real `ALOutboundMessageRuntime`: the
fixture's `createOutboundTestRuntimeFor`, the durable pair over `InMemoryAdmissionBackend` with the browser's
namespaces, a real `ALOrderedTrackRate` and `ALVolatileSessionBudget`, and both carriers' minting planners. One
sender, N room multicasts to 3 recipients, one send per distinct key, `ttlMs` 30 s. The file was not committed. It is
kept, with its raw output, in the session scratchpad under `alm-ordered-room-track-cap/`. **Shown** (8 of 8 passed).

- Every send was admitted at N = 1, 64, 256 and 1,000. No refusal, and the volatile budget read 0 tracks.
- Rows per track that outlive the 30 s message, all expiring at **now + 1 h**:
  - `ws`: the head and the room sent floor, 2 rows and about 217 B.
  - `rtc`: the head and one sent position per recipient (3 here), 4 rows and about 409 B.
- Rows per send that are also kept 1 h: the message row, its owner and its version.
  - About 1.24 kB a send on `ws` and 1.51 kB on `rtc`.
- `ordering-message` rows (one per send) and the work rows end at the message deadline.
- Backend rows: 5N + 1 on `ws`, 8N + 1 on `rtc`. At N = 1,000 about 1.6 MB (`ws`) or 2.05 MB (`rtc`) is held for an
  hour, plus 3.7 MB or 6.4 MB of work rows for 30 s.
- Why 1 h: track-position rows expire at `max(deadline, now + repositoryTtl, now + controlHistoryTtl)`
  (`computeTrackPositionWrite`, `al-outbound-admission-mutations.ts:455-466`). The comment there says why: so a
  durable pair continues a track for as long as a receiver keeps its position.
- `ALOrderedTrackRate` held N entries after admission. Each expires once its bucket refills (about 1 s), but it is
  deleted only by the next `charge()` on any track (`al-ordered-track-rate.ts:94`).
- The browser's durable pair is IndexedDB. Its sizes and how it expires rows were **not measured**. The in-memory
  durable lane is built with no sweep (`create-al-outbound-store-lanes.ts:64`), so expired rows there leave only when
  read. **Shown** in the measurement.

Scaled by hand (**inferred**): a page that opens 10 new keys a second (5 times what one key's rate allows) holds
36,000 tracks after an hour. That is about 8 MB (`ws`) to 15 MB (`rtc`) of track rows alone, before message rows.
Nothing refuses it.

### 2.3 A sender with more keys than a receiver keeps

On `main` the receiver evicts the least recently updated snapshot past 256. On #1195's head it evicts the one that
ends first (`resolveFirstEndingTracks`). The evicted keys go in an evicted-track row for one TTL. **Shown** at both
heads (`evict-al-inbound-ordering-tracks-past-cap.ts`).

The next copy on an evicted track:

- **A recorded copy** (a frozen RTC multicast, carrying `priorSeqByRecipient`) re-enters at its own sequence
  (`is-al-ordering-track-start-owed.ts:52-56`).
- **An unrecorded copy** reads as a fresh track's first. It is expected at seq 1, opens a gap for sequences already
  delivered, and past the repair window reads `resync-required` and is not delivered
  (`compute-al-ordering-observation.ts:116-156`).

Both are **shown**, pinned by `packages/tests/shared/alm/inbound/evict-al-inbound-ordering-tracks-past-cap.test.ts`
(`:71`, `:151`, `:317`) and the lane cell `fairness/churn-bounded-tracks.ts` (256 + 24 tracks, the count reads 256).

The cap is per receiver across all senders. So one sender with 256 live keys can evict every other sender's tracks at
that receiver, and the app hears resyncs on conversations that did nothing wrong. **Inferred.** No sender-side cap can
prevent that for several senders together: 4 senders at 64 already fill 256. **Inferred.**

### 2.4 Who uses ordering keys on room sends today

- **Browser, production: nobody. Shown.** A key exists only when the caller passes `orderingKey`, or passes `seq` on
  an RTC room send. A WS send passes the caller's key through (`browser-rallar-message-sender.ts:740`). An RTC send
  with a `seq` and no key defaults to one key per room (`:771-772`). No file in these places passes either option:
  `apps/ar-eye-hunter-v1`, `apps/relic-hunters-v1`, `apps/dropworks`, `apps/grumpy-town`, `apps/rallar-black-box*`,
  `packages/ar-eye-hunter`, `packages/relic-hunters` (browser), `packages/shared-web` game and director code,
  `packages/shared-react`, `packages/shared/rallar-game`, `rallar-motion` and `rallar-match`.
  - The director's output channel is edge-ordered (`order: 'edge'`, `browser-director-output-channels.ts:55-66`),
    a stamp in the payload, and its validator refuses `orderingKey` (`validate-edge-order-send.ts:95`).
- **Server, production: one sender. Shown.** Relic Hunters' round transitions
  (`packages/relic-hunters/server/compute-relic-game-publications.ts:214-228`) are room broadcasts on
  `toRelicRoundTrackKey` = `${gameId}:${createdAtEpochMs}` (`packages/relic-hunters/src/model.ts:388-390`): one key
  per game incarnation. The server is not a browser sender, so no browser cap reaches it.
  - The state-sync client event's ordering targets a principal, not a room
    (`state-sync-entry-computation.ts:185-187`). The app-outbox work rows have no targets. Neither is a room send.
- **Test harness:** the black-box runner passes whatever key a scenario names. The lane cells `capacity-tracks`,
  `churn-bounded-tracks` (280 keys) and `relayed-gap-renewal` open several keys on purpose. **Shown.**

So a browser cap of any figure refuses no production caller today. It would refuse `churn-bounded-tracks` only if
that cell's sender went past the figure (it sends 280 keys today). **Inferred.**

### 2.5 #1195's table

`BrowserOrderedTrackStorage` (`packages/shared-web/browser/messages/browser-ordered-track-storage.ts` on
`origin/claude/alm-ordered-delivery`, head `87878b9361`) keeps, per page, whether each room track was sent stored
or unstored, to refuse a mixed send (`unsupported`). **Shown.** What it does and does not do:

- It is a `LatestRepository` capped at `AL_INBOUND_MAX_ORDERING_TRACKS` (256), on `toALSequenceTrackKey`.
- Past the cap it forgets the track sent on least recently.
- It never refuses for count, charges nothing and holds no sequence state. **Shown.**

#1195 also edits `browser-rallar-message-dispatch.ts` and `initialise-browser-middleware.ts`. It has not touched
`to-al-outbound-minting-plan.ts`, `al-outbound-message-runtime.ts` or `al-ordered-track-rate.ts`. **Shown** by
`git diff --name-only origin/main...origin/claude/alm-ordered-delivery`.

## 3. What the bound is for

A bound on tracks protects three things:

1. The sender's own rows: about 0.2 to 0.4 kB per track, plus its message rows, for an hour.
2. The WS server's memory and stored rows. The 256 gate already does this, for WS.
3. Each receiver's 256 tracks, shared by every sender.

A sender-side cap does all of 1 on every carrier. It makes the server's gate unreachable for a well-behaved
browser; the gate stays as the server's own defence against any client. It limits 3 per sender only. The receiver's
eviction stays the bound across senders.

The cap must count what the rows do: a track from its first send until one hold (1 h) after its last. The rate's
buckets live about 1 s. So a key bound on the rate (`KeyedRateLimiter.maxKeys`) bounds how many tracks send within
one second, not how many are open. It cannot be the track cap. **Inferred** from `keyed-rate-limiter.ts:14-18` (a key
is dropped once its bucket refills).

## 4. Options

### Option A (recommended): one room-track cap of 256 at the browser sender, held as the server holds it

- **What it does.** A page's own sends that name an ordering key on a room (`isALOutboundSequencedRoomSend`)
  count against 256 tracks:
  - The key is the track key (`toALSequenceTrackKey`).
  - A track is held until 1 h after its last send, the same hold as the WS server's gate and the sender's own head
    rows.
  - A send that opens the 257th held track is refused before any attempt, on every carrier, as
    `{ kind: 'refused', reason: 'capacity', limit: 'room-tracks' }`. Nothing is written and no sequence is taken.
  - A send on a held track always passes.
  - The check runs in `planAdmission` beside the rate charge, so `ws`, `rtc` and `rtc-with-ws-fallback` share one
    count. A hand-over re-counts nothing: its track is already held.
- **Why 256.** It is the figure the WS server already uses, on the same key and the same 1 h hold. The receiver's cap
  and #1195's table are 256 too. Over WS the server's refusal becomes unreachable for a browser, and the app hears a
  `capacity` refusal with a limit instead of an `overloaded` NACK.
- **Evidence for it.**
  - It refuses no production caller (2.4).
  - It bounds the measured growth (2.2) at about 56 kB (`ws`) to 105 kB (`rtc`) of track rows per page.
  - It closes the pure-RTC gap, because the check sits in the shared outbound admission, not in a carrier.
  - It reuses the server's mechanism: `WsQueueBoxServerSenderTracks` moves to a shared primitive used by both
    sides, so there is no second copy.
- **For the `KeyedRateLimiter` follow-up.** Its bound becomes the same 256, and it cannot refuse once the cap
  admits first, provided the rate is keyed by the same track key. Today the rate key adds the room and drops the
  epoch (2.1). The follow-up re-keys it on `toALSequenceTrackKey` for room sends; world broadcasts keep their
  volatile 64.
- **What it does to #1195's table: align now, merge later.** No cap can evict a track, so the table's sole first
  send (`soleMsgId`) is never taken away. Within an hour the table's count can no longer pass 256, and after an hour
  it forgets only tracks the cap has already released. Once both are on `main`, the table can keep its setting in
  the cap's held set: one bound, one key and one release rule, timed like the receivers' record. That is step 3 of
  the outline and needs no further ruling.
- **Costs.**
  - A new refusal a future app can meet: its 257th live ordered conversation within an hour.
  - One more facade limit literal, and a usage figure in `rallar.messages.readUsage()`.
  - The count lives in page memory. A reload or a second tab starts at 0 while the earlier page's rows live out
    their hour, so per session it is 256 per page life (a stated limit, the same as #1195's table).
  - A receiver can still be filled by several senders together (2.3).
  - About 6 files of product code plus one lane cell.

### Option B: the same mechanism with the session's figure, 64

Option A with 64 in place of 256, the figure of `maxTracks`.

- Four senders at their limit then fit one receiver's 256.
- The server's 256 gate stays unreachable, and #1195's table aligns the same way.
- **Costs.** A fourth different reason to stop at 64. It is the first figure that a plausible app (one conversation
  per entity) meets. The lane's `churn-bounded-tracks` cell must then send from more than one page to fill a
  receiver. The `KeyedRateLimiter` bound then reads 64.

### Option C: count room tracks in the volatile budget's `maxTracks` (64)

This is the D1063 option "Count room tracks now": route ordered room sends through `ALVolatileSessionBudget`.

- **Costs.** That budget releases a track with its last counted message, at its deadline: 30 s by default
  (`al-volatile-session-budget.ts`, "a track leaves the count with its last counted admission"). The rows it should
  bound live 1 h, so it would admit a new set of 64 every 30 s, about 7,700 an hour, and not bound them.
- It also mixes two lanes with different lifetimes in one count, and charges a durable send to a volatile budget.
- Not recommended.

### Option D: confirm as built; state it

- **What it does.** No browser count. The limits page keeps its "Decision deferred" entry as a stated limit: pure
  RTC sender rows grow without bound for an hour (2.2), and over WS the server refuses the 257th with
  `overloaded`.
- The `KeyedRateLimiter` follow-up then needs its own figure for keys, unrelated to any track count.
- #1195's table stays as it is: its forgetting stays reachable, and a forgotten track can be mixed.
- **Costs.** Nothing to build. The gap stays open on RTC and in the browser, and the server's refusal stays opaque
  to the app.

## 5. The question for the maintainer

> **A bound on ordered room conversations (item 38 follow-up, D632, D641, D1063).** A page can open any number of
> ordered room conversations (ordering keys). Each one keeps its numbering rows for an hour after its last message:
> measured, 0.2 to 0.4 kB a conversation plus about 1.2 to 1.5 kB a message, with no limit. Over WS the server
> already stops a sender at 256 (as an opaque "overloaded"); over pure RTC nothing does. Every receiver keeps 256
> conversations across all senders, so one sender with many keys pushes the others out. No app uses ordered room
> sends from a browser today (Relic's are sent by the server), so a cap refuses nobody now.
>
> - **A: cap at 256, held an hour, like the server (Recommended).** The 257th conversation a page opens within an
>   hour is refused `capacity` / `room-tracks` on every carrier, before anything is sent. It is the same figure, key
>   and hold as the server's gate, which moves into a shared primitive. #1195's 256-conversation table can then
>   never forget a live one, and later merges into it. The `KeyedRateLimiter` follow-up takes 256 as its key bound.
>   Built after #1195 lands.
> - **B: the same, at 64.** As A with the session's figure, so four senders fit one receiver. It is the first figure
>   a plausible app would meet.
> - **C: count them in the volatile bound (64).** That bound releases a conversation at its message's 30 s
>   deadline, so it does not bound rows that live an hour. Not recommended.
> - **D: keep as built, state it.** No cap. The limits page states the pure-RTC gap and the server's opaque refusal.

## 6. Implementation outline for Option A (after the ruling, and after #1195 lands)

### Where the code belongs

- The check belongs in outbound admission planning: `packages/shared/alm/outbound/admission/sequencing/`, called
  from `planAdmission` (`al-outbound-message-runtime.ts:1063-1097`). That is the one place every carrier's first
  admission passes, before the lane commits. **Confirmed.**
- `alm/work/**` is wrong for it: the work loop runs after admission, so a refusal there would come after rows are
  written.
- The browser dispatch (`browser-rallar-message-dispatch.ts`) is wrong for it too. It is the browser facade only,
  and a carrier composed from the package entry would bypass it.

### Steps

1. **Shared primitive (TDD).**
   - Move `WsQueueBoxServerSenderTracks` out of `ws-queue-box-server/capacity/` into a shared, runtime-agnostic home
     (`packages/shared/cache/`, the package for in-memory caches), under a name for what it is: a held-key count
     with a hold after last use.
   - The WS server gate keeps its behaviour; its tests in `send-admission.test.ts:435-534` stay as they are.
   - The primitive's own unit tests carry the cases those tests pin: hold, renew, clock step-back and the expired
     prefix.
2. **The cap (TDD).**
   - `admit-al-outbound-room-track-cap.ts` beside `admit-al-outbound-ordered-track-rate.ts`. It refuses a sequenced
     room send that opens a track past the bound, as a `capacity` drop on the memory lane with
     `capacityLimit: 'room-tracks'` and no prepared copy, the same shape as the rate's refusal.
   - It takes a hold only for a plan that is admitted. A later commit failure leaves the hold, which fails safe: it
     can refuse earlier, never later.
   - One instance per connect, constructed beside `ALOrderedTrackRate` (`initialise-browser-middleware.ts:440`),
     with its figure decoded at the limits seam, as `readOrderedTrackRateLimits` is, so the lane can lower it.
   - The hold is the outbound pair's `repositoryTtlMs`.
   - Tests:
     - the 257th key is refused, with nothing written and no sequence taken;
     - a held key at the bound passes;
     - a key reusable 1 h after its last send;
     - one count across both carriers;
     - a hand-over does not count twice;
     - a world broadcast is not counted (the volatile 64 stays its bound).
3. **#1195's table onto the held set.** `BrowserOrderedTrackStorage` keeps its setting as the value beside the hold.
   One bound, and the release by time matches the receivers' record end. Its `soleMsgId` and `releaseTrack`
   behaviour are unchanged, and its tests stay. This step is in `packages/shared-web/browser/messages/**`, so it
   waits for #1195 and its owner.
4. **Facade.**
   - The refusal reaches the app as `capacity` with `limit: 'room-tracks'`.
   - `rallar.messages.readUsage()` reports the held count and the bound.
   - Public API snapshots and the browser bundle-boundary checks are updated (CLAUDE.md, "shared-web public surface
     changes").
5. **Lane cell `capacity-room-tracks`** (`volatile-bound/` family, beside `capacity-tracks`), over `ws`, `rtc` and
   `rtc-with-ws-fallback`:
   - Reconnect with the bound lowered to 2.
   - Send three ordered room sends on three keys. The third is refused `capacity` / `room-tracks` with no carrier
     attempt, and the first two are delivered in order.
   - Usage reads 2 of 2; then restore the limits.
   - `capacity-tracks` is unchanged: it keeps the volatile bound on world broadcasts (D641).
   - Register the cell in the catalogs, the pin tests and the Bun tests.
   - `churn-bounded-tracks` sends 280 keys from one page. Under a 256 cap it must spread them over two senders, or
     lower the receiver's cap instead. That cell change is part of this step.
6. **Docs.**
   - The limits page's "Decision deferred" entry becomes a stated limit: the figure, the per-page-life count, and
     the receiver's shared 256.
   - The API reference gets the refusal.
   - The outbound README gets the bound.
   - Add a decision entry recording the ruling word for word.
   - Item 38's follow-up line is marked done.
   - The `KeyedRateLimiter` follow-up's line records 256 as its key bound and the re-keying on the track key.

### Order against the open pull requests

- **#1195** (ordered delivery). Steps 3 and 4 touch the browser messages tree and middleware that #1195 changes.
  Steps 1 and 2 do not touch #1195's files, except one line in `initialise-browser-middleware.ts`, which it also
  edits. Build after #1195 merges, as agreed with its owner. Folding it into #1195 is not proposed: that pull request
  already spans 299 files.
- **#1204** (RTC connection) also edits `initialise-browser-middleware.ts`, with a timers line beside the RTC
  runtime. This is a one-line overlap; whichever lands second merges.
- **#1211** (sender resend, slice A) changes `plans/active/alm-sender-resend.md` only at its head. Its plan names
  the repair path (`al-outbound-store-lane.ts`, `al-outbound-repair-admission.ts`, `al-work-loop.ts`), not
  `planAdmission`. There is no overlap and no order.
- The limits page, the readiness plan and the decision files are edited by three open pull requests. This design
  edits none of them; step 6 does, after they land.

### Proof

- Unit tests per step, TDD.
- The new lane cell on all three carriers.
- The measurement test of 2.2, rerun on the slice: N = 1,000 opens 256 tracks and refuses 744, and the rows stop
  at 256 tracks.
- `test:unit` (both projects), `test:bun` for the WS server gate, and the ALM lane's `full` scope over `ws`, which
  the Branch Release Gate selects.
