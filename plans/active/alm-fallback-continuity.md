# ALM fallback continuity: one send lifecycle across the hand-over (T1)

This is queue item 2 of `plans/active/alm-v1-production-readiness.md`, finding T1, a 1.0 Blocker. It is a design. The seven
questions in section 7 were ruled on 2026-11-29, each as recommended. Slices 1 to 4 are on `main` (#1006, #1030, #1114,
#1122) and slice 5 closes the matrix's four proofs and the documents. Rulings 17 and 18 of 2026-12-09 added two slices:
5b, a dequeue drop of a handed-over send, and 5c, a `local-checkpoint` send resumed after a reload. Slice 5c is built
(#1142). Slice 5b is built in #1204, and the maintainer answered both questions it left open on 2026-12-19 (the AppInbox
confirmation of the report's dropped-position rows, and risk 1; section 7, ruling 17). T1 stays open until #1204 lands.

The design was read on `main` at `ba2b97dad`. It was also checked against #993 (branch `claude/alm-plan-records-evening`),
which changes no line of T1, R5, T4 or T6.

## 1. The promise

`rtc-with-ws-fallback` is the browser's default strategy. An application that sends on it should see one lifecycle per
send, whichever carrier carries it:

- the track's order is kept across the hand-over;
- every handle settles to one terminal outcome;
- a page reload does not change any of that.

Today the hand-over keeps the deadline, the frozen audience and the msgId (D56, D64, D66). It does not keep the ordering
track, the receipt's audience or the reload. Section 2 confirms each break on `main`.

## 2. What breaks today, confirmed on `main`

Each claim of the T1 note was checked on `ba2b97dad`.

- **[read]** means the code was read; the file and line are given.
- **[run]** means a temporary probe was run against main's code. Each probe passed as written, was then deleted, and
  is not committed. The slice that fixes a break writes its probe again as its first red test.
- The full notes and probe outputs are in the session group's notes folder:
  - `t1-evidence-r5-stalls.md`
  - `t1-evidence-reload-frozen.md`
  - `t1-evidence-track-held-record.md`
  - `t1-lane-and-pr-files.md`

None of the breaks is already fixed, so none is struck.

### B1. R5's three stall windows, and the late joiner's hold

The common cause is in two parts:

- The RTC pair repairs a gap only from its own ordering index (`al-outbound-repair-retransmission.ts:83-111`). That index
  lives in the RTC pair's namespace (`al-outbound-admission-reads.ts:811-818`).
- A sequence the WS leg sent is in the other namespace. **[run]** A gap NACK for it reaches the RTC origin and gets no
  answer.

So whenever the RTC origin's record tells a recipient "you were sent `n`" and the recipient never got `n`, the
recipient's track stalls until resync or expiry.

The three windows and the hold:

- **W1. The dequeue drops a recipient after the receipt's audience was captured.**
  - [read] The `admitted` receipt is written at ingress (`ws-queue-box-server-socket-ingress.ts:140,149`), from the
    audience captured at `rallar-server-ws-router.ts:356`.
  - [read] The per-recipient re-check runs later, at dequeue (`ws-queue-box-server-dequeue-authority.ts:136,174-204`),
    and records a dropped session outside the audience (`ws-queue-box-server-track-order.ts:110-134`).
  - [read] The browser records every `expectedRecipientPeerIds` entry at the send's sequence and ignores
    `outsideAudienceRecipientPeerIds` (`al-outbound-admission-reads.ts:741-744`).
  - [run] A dropped recipient stays recorded after `complete`, so it reads a gap. A recipient that the `admitted`
    receipt already lists as outside is still recorded too, a second defect in the same lines.
- **W2. A recipient left out of a WS-leg send that asked no logical receipt.**
  - [read] An `ack: 'none'` WS send raises `unreceiptedSeq` (`al-outbound-room-sent-floor.ts:52-53`,
    `compute-al-outbound-sequence-mint.ts:63-69`).
  - [read] No receipt ever answers it: the server sends the origin of such a send no receipt, no outside ACK and no hop
    ACK (`ws-queue-box-server-receipt-aggregation.ts:300-303,580-591`, `ws-queue-box-server-track-order.ts:115-117`).
  - [run] The floor stays at that sequence through later RTC sends, and a left-out recipient reads a gap.
  - `al-outbound-shared-ordering-head.test.ts:198` pins this as intended behaviour today.
- **W3. The `admitted` receipt arrives after the terminal one.**
  - [read] A terminal receipt ends the message (`al-outbound-receipt-admission.ts:175-181`).
  - [read] A later `admitted` is refused (`compute-al-outbound-receipt-admission.ts:94-96`), and positions are read only
    from `admitted`.
  - [run] The floor stays and a left-out recipient reads a gap.
  - Not reproduced as a reorder on the wire. `to-ws-queue-box-server-receipt-control.ts:56-63` states that a lost live
    `admitted` leaves only the terminal receipt.
- **L. The late joiner's hold of 7 to 10.5 s.**
  - [read] The floor raises a fresh recipient's prior (`to-al-outbound-sent-position-priors.ts:28,32`).
  - [run] After an earlier `ack: 'none'` WS send, a fresh recipient reads prior 2, opens the track at 0 and asks `1..2`.
    Nobody can serve that.
  - [read] The hold ends only at the last timer of the held start range (`al-inbound-gap-renewal.ts:126-133`, D713).
  - The only lane cell for the hold, `lost-stream-start-bounded`, runs over `rtc` alone.

### B2. A durable RTC message resumed after a reload never hands over (D64)

- [read] Only a live send registers a watch (`browser-rallar-message-dispatch.ts:206,283-303` →
  `browser-rallar-delivery-registry.ts:153`). The watch is an in-memory map
  (`browser-message-fallback-controller.ts:36`), and its re-admission is a closure over the live dispatch.
- [read] The stored row (`al-outbound-admission-validation.ts:34-80`) and the `ALMessage` record no strategy. The
  strategy lives only in the sender's memory (`browser-rallar-message-sender.ts:330,419`).
- [read] The registry drops a settlement for any msgId it never opened (`browser-rallar-delivery-registry.ts:160-165`).
  No API reads a send's outcome by id after a reload.
- [run] A reloaded owner over IndexedDB behaves as follows:
  - with frames sent and no ACKs, it retransmits three times and states `receipt-exhausted`;
  - with the carrier never ready, it makes eight `not-ready` attempts, past the threshold of three;
  - neither case ends in a hand-over.
- The probe used the generic outbound runtime, not the RTC overlay. No test pins the break.
- `delivery-reload` and `durable-takeover` both hand over before the page dies, so no lane cell meets a resumed RTC leg.
- Built in slice 4: a resumed RTC leg whose row records `fallbackCarrier: 'ws'` hands over, and its end is the
  `resumed-send-outcome` diagnostic ("Slice 4 as built").

### B3. A handed-over message leaves its ordering and supersedence track on the first carrier

- [read] What the hand-over ends:
  - `handOver` aborts the attempt and marks the message ended (`al-outbound-send-controls.ts:69`).
  - The end deletes the repair attempt, the first-hop wait and the receipt row
    (`to-al-outbound-message-end-bundle.ts:34-55`).
  - A later repair of that sequence on RTC answers `skipped`/`message-ended` (`compute-al-outbound-dispatch.ts:331`).
- [run] The WS copy keeps the RTC-minted `seq` (`handed-over-send-held-on-ws.test.ts:90-92`).
- [run] **The WS server gates the handed-over copy as its own gap.** A server already on the origin's track at 1 is
  handed `seq 4`, while 2 and 3 went over RTC. It holds `seq 4` as gap `2..3`, and no carrier can serve that gap
  (`computeALOrderingObservation`).
- [read] The latest-value supersedence row is per carrier pair (`al-outbound-admission-mutations.ts:613`). The receiver's
  supersedence check is shared, so an older WS copy is dropped `superseded` and the application sees no duplicate.
- Not established: which outcome the superseded handed-over send's handle then reads. Slice 1 pins it first.

### B4. A handed-over send that WS then holds reads `submitted` to its deadline and `expired` after it

- [run] `handed-over-send-held-on-ws.test.ts` (3 of 3, both lanes through `it.each`) pins the following:
  - no frame and no receipt row;
  - `submitted` with WS `not-ready` up to the deadline;
  - `expired` after the deadline, with `lateSettlementCount 0`;
  - nothing sent after a late lift.
- **Correction to the T1 note: no WS server gate holds the copy.** The cell's fault holds the sender on both carriers
  (`alm-conformance-fault-commands.ts:251-255`), so WS is `not-ready` and the copy is never submitted.
- [read] The `repair-exhausted` and `ordering-gap-repair` cells take their carriers from the matrix, which names only
  `ws` and `rtc` (`alm-carrier-matrix.ts:626-666`). Neither runs over the strategy.
- D630 records that what a held hand-over ends as is undocumented.

### B5. The server's position record does not count the RTC origin's sends

This break loses frames.

- [read] The server builds a copy's prior from its own sent positions alone
  (`to-ws-queue-box-server-recipient-copy.ts:26-46`), recorded at dequeue
  (`ws-queue-box-server-outbound-planning.ts:390`).
- [run] Take a server that last sent recipient `a` sequence 1, while RTC sequence 2 is in flight to `a`:
  1. The server's copy of 3 carries `{a: 1}`.
  2. `a` reads 2 as `omitted` and moves to 3.
  3. RTC 2 then arrives `stale`: the application never gets it, and a `before-entry` NACK goes back.
- [run] A live-only server copy carries no record, so `a` opens gap `[2]` instead, which RTC 2 closes.
- D525 and D527 document this as a limit, but no test pins the interleaving.

### B6. A frozen session that never subscribes after a hand-over stays expected and unconfirmed on WS

- [read] On WS the receipt expects the frozen set verbatim (`to-ws-queue-box-server-receipt-opening.ts:94-97`).
  Delivery is narrowed to authorized sessions (`al-frozen-multicast-audience.ts:108-118`), but the session the narrowing
  excludes is recorded nowhere.
- [read] The server's outside ACK covers only sessions a dequeue re-check drops from the admitted audience
  (`ws-queue-box-server-track-order.ts:100-133`).
- [read] Over RTC, a reachable frozen recipient without a subscribe grant answers `not-subscribed` and is recorded
  outside (`compute-rtc-publication-admission.ts:88,110-124`, pinned by `rtc-relay-not-subscribed.test.ts`).
- [run] Frozen `[b, c]`, where only `b` ACKs, ends `timed-out {expected: [b, c], confirmed: [b], outside: []}` whether or
  not `c` is authorized, and the handle reads `expired`.
- A frozen recipient that never connects stays expected on both carriers. That is the same outcome on each carrier, so it
  is not a parity break (R3 owns it).
- **Closed by slice 3 (2026-12-08).** The dequeue records a frozen recipient the route left out, connected in the
  room's audience, outside the receipt; the report names it dropped. See "Slice 3 as built".

## 3. The protocol change

The wire is not frozen (decision 5: web and API deploy together, and an open tab is told to reload). An older decoder
refuses each new field and control `malformed`, which is the deploy-together contract. Everything below is stated as a
change.

### P1. The dequeue's audience report (closes W1, W2, W3 and L)

R5's closure needs the origin to learn which recipients a WS-leg send reached. The dequeue is the only place that knows.
Today the browser reads it from the `admitted` receipt, which the server writes before the dequeue and only for a
receipted send.

The design adds a new server-to-origin control, `ordering-report`:

```ts
interface ALOrderingReportPayload {
    readonly msgId: string;
    readonly originPeerId: string;
    readonly orderingKey: string;
    readonly seq: number;
    /** The audience the server routed the send to at ingress: a session outside it was not sent `seq`. */
    readonly audiencePeerIds: readonly string[];
    /** The sessions the dequeue removed from that audience (re-check drop, frozen narrowing): not sent `seq`. */
    readonly droppedPeerIds: readonly string[];
    readonly observedAtEpochMs: number;
}
```

How it is asked for and sent:

- The browser asks for it with a flag on the WS-leg envelope, `ordering.reportAudience: true`. It sets the flag on every
  ordered room send its WS leg carries under `rtc-with-ws-fallback`: a handed-over leg, an `exclusive` or `world` send
  routed to WS, or an admission-time fallback.
- The server sends the report once per row, at the row's first dequeue, receipted or not, live to the origin's socket.

The rule the origin applies on the report:

- Every audience member the report does not name as dropped is recorded at `seq` in the sent positions both carriers
  share.
- A session the report names as dropped, or that is outside the audience, keeps its position.
- The room-wide floor then keeps only the sequences whose report has not landed.
- `unreceiptedSeq` and the `admitted`-driven position write are deleted, and the floor row shrinks to the pending list.

Why each case closes:

- **W1:** the drop is named.
- **W2:** a receiptless send gets its report.
- **W3:** the report does not depend on any receipt phase.
- **L:** a late joiner is outside every earlier audience, so its prior stays 0 and it enters at once.
- The `outside` defect found in W1 goes with the `admitted`-driven write.

The cluster case:

- One instance dequeues the row and the others send to their own sockets.
- So `droppedPeerIds` names only the dequeuing instance's drops. An audience member on another instance is recorded at
  `seq` as today.
- That recipient stalls only if the other instance drops it between ingress and its send. That residue is a stated limit
  (section 5), beside the existing "positions cover the dequeuing instance only" line of the addendum.

**Why a control and not a receipt field.** The T1 note asks for "a receipt field that states the audience the dequeue
recorded". A field on `ALReceiptPayload` exists only for receipted sends, and its `admitted` phase is written before the
dequeue. As a field it would need a new `dequeued` phase and would still leave W2 and L open. Question 1 puts the choice.

### P2. An RTC frame waits for a pending report (closes the window P1 leaves)

An RTC frame sent while a report is pending stamps the floor, so a recipient left out of the pending sequence would still
read a gap.

The design: an RTC send on a track with a pending report waits for that report, bounded by
`AL_ORDERING_REPORT_WAIT_MS` (proposed: 1 000 ms). It then stamps the exact record. If the bound passes, it stamps the
floor, which is today's behaviour, and the hold is bounded by D713.

The cost is small, because the recipient cannot deliver `n+1` before `n` anyway: `n` arrives over WS at about the time
the report reaches the origin. A pending report exists only right after a WS-leg send on that track.

The rejected alternative is a new origin repair answer, `not-sent`, which would let a receiver pass a gap. A repair
payload carries no signature, so a relay could forge it and skip frames. Question 3 puts the choice.

### P3. The origin's record travels on the WS leg (closes B5, and the server half of B3)

The WS-leg envelope gains two fields:

- `ordering.originPriorSeqByRecipient`: for every recipient the origin holds a sent position for on the track, the last
  RTC-carried sequence below `seq` it sent that recipient. A sequence that went over WS is the server's to state. Unlike
  D525's `priorSeqByRecipient`, it is not filtered:
  a recipient the record leaves out means "the origin says nothing", not `seq − 1`. The filtered record cannot speak for a
  recipient outside a frozen audience, and a WS-leg send that is not handed over freezes none (an `exclusive` or `world`
  send, an admission-time fallback). Present only on a browser origin's WS-leg envelope.
- `ordering.carrierPriorSeq`: the highest sequence of this track below this one that the origin admitted over WS and
  that the server may still be waiting for, `0` for none. A WS sequence the server has confirmed, or that the WS pair can
  no longer serve, is not named, so a server that lost its track state (a restart, another instance) does not walk back
  through sequences it cannot get.
- A track's sequences reach WS in ascending order (ruling 9): when any sequence goes to WS, by a hand-over or an
  admission-time fallback, every lower sequence of the track still live on RTC is handed over first, in order.

What the server does with them:

- **B5:** each copy's prior is, per recipient, the maximum of the server's own recorded position and the origin's stated
  prior. An RTC frame in flight is then a gap the recipient waits for, not an omission.
- **B3:** the server's inbound gate on a browser-origin track waits for `carrierPriorSeq`, not `seq − 1`. The sequences
  that went over RTC are not the server's gap.

Trust: the origin's record only raises priors on its own track. A forged high value stalls the forger's own track, which
it could do anyway by not sending. The WS channel already carries the origin's word (D512, D758).

The server's position rows keep recording only what the server sent, so P3 adds no write. The values change only on the
copy.

### P4. The stored row records its fallback (closes B2's hand-over)

The outbound row gains `fallbackCarrier: 'ws' | null`, written at admission from the strategy. A resumed row whose value
is `'ws'` is watched after a reload:

- the composition registers a watch when the store is restored;
- the re-admission is rebuilt from the stored envelope, which carries the frozen audience, deadline and msgId.

This is browser storage, not a server write. The resumed send's outcome surface is question 4.

## 4. How each break closes

| Break                     | Closes by                                                                                                                                                                                | Slice |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| B3 server gate, B5 record | P3: the origin's record and carrier prior on the WS leg; the server takes the maximum                                                                                                    | 1     |
| B3 supersedence           | One latest-value row per track shared by both carriers, like the head (D529); pinned first                                                                                               | 1     |
| B4 held hand-over         | Documented end: `submitted` while WS is not ready, `expired` at the deadline, as `ws` alone (Q6); a held-gap cell over the strategy with an RTC-only hold, delivered in order through WS | 1, 5  |
| W1, W2, W3, L             | P1 report, P2 wait; floor reduced to pending reports; the `admitted` write deleted                                                                                                       | 2     |
| B6 frozen non-subscriber  | The dequeue records a frozen session its narrowing excludes outside the receipt's audience, as RTC's `not-subscribed` does; named in the P1 report's `droppedPeerIds` (built)            | 3     |
| B2 resumed send           | P4, and the outcome surface of Q4; built: the `resumed-send-outcome` diagnostic                                                                                                          | 4     |

## 5. What stays a stated limit, and why

1. **A cross-instance drop between ingress and send.** In a cluster, a recipient on an instance other than the dequeuing
   one, which that instance drops, still reads a gap that stalls until D713's hold or resync. The report names the
   dequeuing instance's drops alone; every instance that holds the origin's socket sends that same report from the row's
   cluster notice (ruling 12). Closing it needs one report per instance, a fan-in the server does not have.
2. **The report wait bound.** An RTC frame sent after `AL_ORDERING_REPORT_WAIT_MS` without a report stamps the floor. A
   left-out recipient then holds for up to 10.5 s (D713), and so does a genuine late joiner. This happens when the
   origin's WS socket is down, and also when the socket is up and the report is slow: one hosted run recorded a report
   about 2.8 s after its WS send, an observation and not a bound (D1099).
3. **A lost report.** The report is live (Q2). An origin whose socket closes before it lands keeps that sequence on the
   floor until its message expires (each floor entry carries its own expiry), which is today's W2 for that one
   sequence. The cost is bounded: the first RTC send on the track to wait the sequence out waits the full 1 s (limit 2)
   and remembers it, so later sends on the track wait only for a pending sequence above it. It remembers only what its
   first read found pending: a sequence minted during its wait had less than the bound, and the next send waits for it. A lost report costs one
   1 s wait per lost sequence, not one per RTC send, while the page holds the record (the last 256 tracks that waited
   one out; past that a track's next send waits once more).
4. **A frozen recipient that never connects** stays expected on both carriers. It is R3's presence question, not parity.
   Slice 3 records outside only a left-out frozen recipient connected in the room's authorized audience at the dequeue.
5. **A resumed send outside the deadline** ends as today. D56's deadline rule applies after a reload too.
6. **An audience past a control's entry limit.** A report carries its audience as a control collection, bounded at
   `collectionEntries` (256). A row whose audience, its origin left out, is larger gets no report, and nothing fails:
   the publication stands, and the origin's bounded wait (limits 2 and 3) covers the missing report. The origin cannot
   tell such a room from a lost report, so in a room over 256 every WS-leg sequence that an own RTC send on its track
   follows costs that send the full 1 s wait once (limit 3), and the RTC record then stamps the floor (limit 2).
7. **A congested fallback leg waits before RTC refuses it.** An own sequenced room send's RTC leg takes its track's turn
   and the report wait (P2) before its admission plans it, and only that plan reads backpressure (D184). A leg the plan
   then refuses as `congested` has waited up to `AL_ORDERING_REPORT_WAIT_MS` (1 s) behind a pending report first.
   Judging congestion before the turn needs the plan's own next hops and its congestion policy (and spends a scripted
   backpressure fault's count), so it would plan every such send twice; the wait applies only while a report is
   pending on the track.

## 6. The lane family: `hand-over`

Seven cells over `rtc-with-ws-fallback` alone, in the existing agent families. Each one is written red before its slice's
product change.

- They need one harness addition: an RTC-only fault on the fallback carrier. `toFaultCarriers` returns `['rtc', 'ws']`
  today (`alm-conformance-fault-commands.ts:251-255`).
- They also need a read of a resumed send's outcome (Q4).

| Cell                            | Family      | What it asserts                                                                                                                                                                                                                                                                                                       | Slice |
| ------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `hand-over-mid-stream`          | three-agent | Ten ordered receipted sends. RTC drops 4 to 6 only, which hand over to WS; 7 to 10 stay on RTC. Both receivers read 1..10 in order, with no `omitted`, `stale` or `before-entry`. Every handle is `acknowledged`.                                                                                                     | 1     |
| `hand-over-ws-leg-reorder`      | two-agent   | Two WS-leg sends reach the server out of order (WS readiness is per message). The server holds the later one behind the one its `carrierPriorSeq` names, and the receiver reads them in order. B5 itself cannot be staged under the strategy, because any RTC hold hands the frame over (D56); a unit test proves it. | 1     |
| `hand-over-left-out`            | three-agent | W2 and W1: a receiptless and a receipted WS-leg send that leave one recipient out. That recipient reads an omission, not a stall, within 1 s.                                                                                                                                                                         | 2     |
| `hand-over-late-joiner`         | three-agent | L: a joiner after a WS-leg send enters within 1 s and holds nothing.                                                                                                                                                                                                                                                  | 2     |
| `hand-over-frozen-unsubscribed` | three-agent | B6: a frozen recipient that holds `subscribe` but never subscribes reads outside, and the handle reads `acknowledged` (built).                                                                                                                                                                                        | 3     |
| `hand-over-reload`              | two-agent   | B2: a durable ordered stream whose RTC leg is held. The sender reloads, and the resumed send hands over to WS. The receiver reads the stream in order, and the resumed send's outcome reads `acknowledged`.                                                                                                           | 4     |
| matrix cells over the strategy  | as today    | `ordering-gap-repair`, `repair-exhausted` (held gap, RTC-only hold), `fenced-catch-up`, and the revoked-publication chain                                                                                                                                                                                             | 5     |

`hand-over-mid-stream` and `hand-over-reload` join `smoke`; the rest run in `full`. `hand-over-reload` was built in
slice 4 with a stream of two, the ordered track rate's burst: the sender reads one `acknowledged` outcome and no
`expired` or `failed` one, and the receiver reads each WS copy refused as a duplicate of its RTC arrival. A new cell
meets these files:

- the id union and the catalogue (`alm-conformance-scenario-definition.ts`, `create-alm-conformance-recipes.ts`);
- the hosted withheld list and its test;
- the five pins in `alm-conformance-recipes.test.ts` and `alm-conformance-recipe-validation.test.ts`;
- `alm-lane-cell-order.test.ts` for a smoke cell;
- the control-server reload test;
- `EXPECTED_CELL_CARRIERS` in `alm-carrier-matrix.test.ts`.

**Matrix proofs closed.** Slice 5 closes four `unproven` proofs, all in `rtc-with-ws-fallback` cells:

- `ordered-gap-repair`
- `repair-budget-exhausted`
- `snapshot-floor-catch-up`
- `revoked-publish-unknown-to-sender`

The fifth, `left-sender-send`'s receipted send over the strategy, closes once T6 has traced the `pending-authority`
hold (queue item 3). `UNPROVEN_CELLS` in `alm-carrier-matrix.test.ts` drops each one in the slice that closes it.

## 7. Questions for the maintainer, one at a time, recommended first

1. **How the server states the dequeue's audience (R5).**
   - (A) The `ordering-report` control, once per ordered WS-leg row the envelope asks for, receipted or not. It closes
     W1, W2, W3 and L. (Recommended)
   - (B) A field on `ALReceiptPayload`, with a new `dequeued` phase. It closes W1 and W3; W2 and L stay limits.
   - (C) Keep today's floor and state all three windows and the hold as limits.
2. **The report's write.** If the report is made durable, this writes outside AppInbox. It departs from the rule
   "AppInbox is mandatory for incoming database mutations".
   - The rows would be one outbound control row per ordered WS-leg row, in the server's outbound runtime store.
   - They would be written at the row's dequeue (`readDequeueAuthority` in `ws-queue-box-server-service.ts`), a new path
     into that store.
   - AppInbox instead would cost one AppInbox transaction per ordered WS-leg send, not measured.
   - (A) Live only: no row and no write, with a lost report as a stated limit. (Recommended)
   - (B) Durable, through the existing outbound receipt-control path, written outside AppInbox.
   - (C) Durable, through AppInbox.
3. **The RTC frame behind a pending report.**
   - (A) Wait, bounded at 1 s, then stamp the floor. (Recommended)
   - (B) Stamp the floor at once, with the window as a stated limit.
   - (C) A new origin repair answer `not-sent`, which brings an unsigned skip.
4. **A resumed send's outcome after a reload (D64).**
   - (A) Hand it over (P4), and expose the outcome through a diagnostic event that the lane reads, with no public API.
     (Recommended)
   - (B) Hand it over, and add a public `rallar.messages.readOutcome(msgId)`, which costs facade bundle.
   - (C) Keep D64 as a stated limit.
5. **The frozen non-subscriber's outside record (B6).** This writes outside AppInbox. It departs from the rule "AppInbox
   is mandatory for incoming database mutations".
   - It widens the receipt-record confirmation rows (store `alm-receipt-record`, under review) that
     `WsQueueBoxServerTrackOrder.writeOutsideAudience` writes at a dequeue, to the frozen sessions the narrowing excludes.
   - The registry lists that dequeue path among the excluded paths of the approved exception
     `alm-receipt-record/confirmation-row`, so no approval covers it today.
   - AppInbox instead would cost one AppInbox transaction per narrowed frozen recipient, not measured.
   - (A) Approve the widening on the dequeue path, as a written exception. (Recommended)
   - (B) Through AppInbox.
   - (C) Do not write, and state B6 as a limit.
6. **A held hand-over's end (B4).**
   - (A) `submitted` while WS is not ready, `expired` at the deadline, the same as `ws` alone, documented. (Recommended)
   - (B) A new terminal before the deadline.
7. **The cross-instance drop (limit 1).**
   - (A) A stated limit for 1.0. (Recommended)
   - (B) One report per sending instance.

### Rulings

Each question is recorded with the words it was asked in, the options offered, and the answer, word for word.

1. 2026-11-29, question 1. Asked: "T1 design, question 1 of 7 (#1006). Under rtc-with-ws-fallback, a recipient left out
   of a WS-leg send reads a gap the RTC origin cannot serve. Today the browser learns the audience only from the
   `admitted` receipt, which is written before the dequeue and only for receipted sends. Confirmed on main: the stall
   windows W1, W2 and W3, and the late joiner's 7 to 10.5 s hold. How should the server state the audience its dequeue
   recorded?"
   - Options:
     - "New ordering-report (Recommended)"
     - "Field on the receipt"
     - "Keep the floor"
   - Answer: "New ordering-report (Recommended)".
   - P1 stands as written.
2. 2026-11-29, question 2. Asked: "T1 design, question 2 of 7 (#1006). The ordering report: if it is made durable, this
   writes outside AppInbox. It departs from the rule \"AppInbox is mandatory for incoming database mutations\". The rows
   would be one outbound control row per ordered WS-leg row, in the WS server's outbound runtime store, written at the
   row's dequeue (readDequeueAuthority in ws-queue-box-server-service.ts), a new path into that store. AppInbox instead:
   one AppInbox transaction per ordered WS-leg send, not measured. How should the report be sent?"
   - Options:
     - "Live only (Recommended)"
     - "Durable, outside AppInbox"
     - "Durable, through AppInbox"
   - Answer: "Live only (Recommended)".
   - The report writes no row. Limit 3 stands.
3. 2026-11-29, question 3. Asked: "T1 design, question 3 of 7 (#1006). An RTC frame sent on a track while a WS-leg send's
   ordering report is still pending must stamp the floor, so a recipient left out of that pending sequence would still
   read a gap. What should such an RTC frame do?"
   - Options:
     - "Wait, bounded 1 s (Recommended)"
     - "Stamp the floor at once"
     - "Origin answers not-sent"
   - Answer: "Wait, bounded 1 s (Recommended)".
   - P2 stands. Limit 2 stands.
4. 2026-11-29, question 4. Asked: "T1 design, question 4 of 7 (#1006). D64: a durable RTC send resumed after a reload
   never hands over to WS, because its stored row records no strategy and it has no handle. The design stores
   `fallbackCarrier` on the row so that the resumed send hands over. No API reads a send's outcome by id after a reload,
   so the lane cannot witness the end. How should the resumed send's outcome be exposed?"
   - Options:
     - "Diagnostic event (Recommended)"
     - "Public readOutcome(msgId)"
     - "Keep D64 as a limit"
   - Answer: "Diagnostic event (Recommended)".
   - Slice 4 adds the event, and `hand-over-reload` reads it. No public API changes.
5. 2026-11-29, question 5. Asked: "T1 design, question 5 of 7 (#1006). B6: a frozen recipient that holds no
   subscription, handed over to WS, stays expected and unconfirmed, so the receipt reads timed-out. Over RTC such a
   recipient answers not-subscribed and is recorded outside. The fix writes outside AppInbox. It departs from the rule
   \"AppInbox is mandatory for incoming database mutations\". It widens the receipt-record confirmation rows (store
   alm-receipt-record, under review) that WsQueueBoxServerTrackOrder.writeOutsideAudience writes at a dequeue, to the
   frozen sessions that the delivery narrowing excludes. The registry lists that dequeue path among the excluded paths of
   the approved exception alm-receipt-record/confirmation-row, so no approval covers it today. AppInbox instead: one
   AppInbox transaction per narrowed frozen recipient, not measured. How should B6 close?"
   - Options:
     - "Approve, written exception (Recommended)"
     - "Through AppInbox"
     - "No write, a stated limit"
   - Answer: "Approve, written exception (Recommended)".
   - The maintainer approved the widened write on the dequeue path. Slice 3 records it as a written exception in
     `docs/app-inbox-direct-write-registry.md`, with this question and answer.
6. 2026-11-29, question 6. Asked: "T1 design, question 6 of 7 (#1006). B4: a send handed over to WS whose WS leg is
   never ready reads `submitted` until its deadline and `expired` after it, with nothing sent after a late lift. The run
   showed the hold is the lane's fault on both carriers, not a server gate. A `ws`-only send held not-ready ends the same
   way. What should the documented end of a held hand-over be?"
   - Options:
     - "Same as ws alone (Recommended)"
     - "A new earlier terminal"
   - Answer: "Same as ws alone (Recommended)".
   - Slice 5 documents it in D630's row and the API reference.
7. 2026-11-29, question 7. Asked: "T1 design, question 7 of 7 (#1006). In a cluster, one instance dequeues a WS-leg row
   and every instance sends to its own sockets, so the ordering report names only the dequeuing instance's drops. A
   recipient on another instance that this instance drops between ingress and its send still reads a gap, held up to
   10.5 s (D713) or until resync. How should 1.0 treat it?"
   - Options:
     - "Stated limit for 1.0 (Recommended)"
     - "One report per instance"
   - Answer: "Stated limit for 1.0 (Recommended)".
   - Limit 1 stands. Slice 5 writes it beside the addendum's line that positions cover the dequeuing instance only.

8. 2026-12-02, a question from slice 1. Asked: "Fallback continuity slice 1 (#1006). The WS server now holds a first
   WS-leg copy behind the WS send it names (`carrierPriorSeq`), and ends in D713's bounded hold (7 s) when that send never
   comes. If the earlier send arrives after the hold has ended, the server drops it as `stale` without answering. The
   sender's handle then retries until `receipt-exhausted`. Over RTC the same case gets a `before-entry` NACK, and the
   origin records the recipient outside the audience. How should slice 1 treat it?"
   - Options:
     - "Fold into slice 2 (Recommended)"
     - "Stale NACK in slice 1"
     - "Stated limit"
   - Answer: "Fold into slice 2 (Recommended)".
   - Slice 2 makes the server answer a WS-leg copy below its position by naming its recipients outside the audience, so
     the handle completes as it does over RTC. Slice 1 leaves it as an open item.

9. 2026-12-02, a question from slice 1's final review. Asked: "Fallback continuity slice 1 (#1006), Fable review. A
   track's sequences can reach WS out of order: send 3 takes an admission-time fallback (no-route, circuit-open,
   congested) or hands over first, while send 2 is still live on RTC and hands over after it. The server reads 3, then
   drops 2 as stale. Recipients told by 3's record that they were sent 2 wait for a 2 the server never forwards. This was
   proven in a scratch test, and for the fresh-send case it is a regression from main. How should it close?"
   - Options:
     - "Track-level hand-over (Recommended)"
     - "Server forwards late copies"
     - "Pin red, stated limit"
   - Answer: "Track-level hand-over (Recommended)".
   - When any sequence of a track goes to WS, every lower sequence of that track still live on RTC is handed over first,
     in order. Slice 1 builds it.
10. 2026-12-02, a question from slice 1's third fix round. Asked: "Ruling 10 (T1 slice 1, item D). Each carrier's
    volatile memory pair has its own memory backend, so the shared supersedence row (its latest-value row per key)
    covers only the durable pairs. Result: an unsequenced volatile latest-value send that is handed over to WS still
    counts as current on WS when a later send on the same key stayed on RTC. The receiver can get the stale value late.
    Durable pairs already share one IndexedDB namespace for heads and supersedence. What should slice 1 do?"
    - Options:
      - "Share one memory backend (Recommended)"
      - "Stated limit for 1.0"
      - "Fold into slice 2"
    - Answer: "Share one memory backend (Recommended)".
    - Both carriers' volatile pairs of one session use one memory backend, so the latest-value row is shared on the
      volatile lane as it is on the durable one. Slice 1 builds it.
11. 2026-12-03, a question from slice 1's sixth fix round, first decided under the maintainer's overnight instruction
    of 2026-12-02 and confirmed by the maintainer on 2026-12-03. Asked: "Fallback continuity slice 1 (#1006), fix round 6. Every WS-leg send now states
    the origin's word, plain `ws` sends included. A send whose sequence the application set past the track's head (1,
    then 300) reaches the server with a carrier prior, which reads 2 to 299 as sent over RTC and passes 300 as an
    omission; the receiver, which the server's copy gives no record, reads a gap past the repair window and invokes its
    recovery owner. On `main` the server refuses the jump `resync-required`, and the ws row of the matrix
    (`resync-recovery-owner`) and the cell `ordering-resync` require that. How should slice 1 treat a send that skips
    sequences?"
    - Options:
      - "A skipping send states no word (Recommended)": a fresh WS-leg send whose sequence lies more than one above the
        head both carriers share states neither record nor carrier prior, so the server keeps its own gap rule there,
        as on `main`. Cost if wrong: on a track RTC also carried, an application-set jump over WS makes the server ask
        for the RTC-carried sequences between its position and the jump, which stall the track to the bounded hold or
        resync, as on `main`.
      - "Only the fallback strategy's WS leg states the word": the strategy travels from the dispatch through the WS
        client to the admission plan; a plain `ws` send behaves as on `main` whatever its sequence. Cost: plumbing
        through four browser files against 0.6 KiB of facade headroom, and a plain `ws` send on a track RTC carried
        meets B3 as on `main`.
      - "The server passes the jump and its copy tells the receiver": moves the ws refusal from the server to the
        receiver, which changes the matrix row a gate asserts; not decided overnight.
    - Taken: "A skipping send states no word". A hand-over mints nothing and keeps the word its RTC admission gave its
      sequence.
    - Answer: "Skipping send: no word (Recommended)".
    - That is the option recorded above as "A skipping send states no word (Recommended)", as built.
12. 2026-12-03, first decided under the maintainer's overnight instruction of 2026-12-02 and confirmed by the
    maintainer on 2026-12-03. Question: "T1
    slice 2 (#1030). In a cluster one instance dequeues a WS-leg row, and that instance rarely holds the origin's
    socket. The report is live only (ruling 2), so it cannot go through the control outbox, which writes a row. Where
    should the report be sent from?"
    - Options:
      - "Every instance, from the row's cluster notice (Recommended)": the dequeuing instance sends it to a local
        origin socket after its dequeue commit, and every instance that receives the row's notice sends it from the
        notice's own judgement (`droppedSessionIds`), so whichever instance holds the origin's socket delivers it.
      - "The dequeuing instance alone": a report is lost whenever the origin is on another instance, so every later
        RTC send on that track waits the full 1 s and then stamps the floor.
      - "A written control row": writes outside AppInbox; departs from ruling 2.
    - Taken: "Every instance, from the row's cluster notice". `queue-box-pub-sub-bridge.ts`
      (`sendRemoteQueueBoxOutboxEntry`) calls `WsQueueBoxServerService.sendOrderingReport`. One control id per row
      (`al-ordering-report:<fnv1a64(origin, msgId)>`), so a repeat is the same report and moves nothing.
    - Cost if wrong: a cluster bridge that sends a control it did not dequeue; reverting it is one call, and the
      reports then reach only an origin on the dequeuing instance.
    - Answer: "Every instance (Recommended)", the option recorded above as "Every instance, from the row's cluster
      notice (Recommended)", as built.
13. 2026-12-03, first decided under the maintainer's overnight instruction of 2026-12-02 and confirmed by the
    maintainer on 2026-12-03. Question: "T1
    slice 2 (#1030). Ruling 1 says the browser asks for the report on every ordered room send its WS leg carries under
    `rtc-with-ws-fallback`. But every WS first admission of a sequenced room send on a shared head (plain `ws` and
    `ws-then-rtc` too) adds its sequence to the room floor, and only a report takes it off. Which sends should ask?"
    - Options:
      - "Every WS-leg copy that states the origin's word (Recommended)": the flag rides beside
        `originPriorSeqByRecipient` and `carrierPriorSeq` (`toALOutboundOriginOrdering`), so every send that adds
        itself to the floor asks; costs one live control per such row.
      - "Only under the strategy": a plain `ws` or `ws-then-rtc` send adds itself to the floor and is never taken off
        until its message expires, so each RTC send on its track waits the full 1 s (P2) and stamps the floor.
      - "Keep `unreceiptedSeq` for sends that ask no report": keeps two floor rules; the W2 stall stays for them.
    - Taken: "Every WS-leg copy that states the origin's word", wider than ruling 1's wording.
    - Measured cost at the origin (fix round, 2026-12-03): each report is one control admission and one sender-fenced
      commit writing a position row per reached recipient. A focused benchmark of ordered plain `ws` sends (`ack:
      'none'`, 4 tracks, a 14-recipient audience, the report 20 ms after each admission) found:
      - memory store, 400 sends at about 400/s: 800 commits instead of 400, no conflict, send admission p50/p95 0.9/1.2
        ms on slice 2 with reports against 0.9/1.3 ms on slice 1;
      - IndexedDB (fake-indexeddb), 100 sends at 50/s: about 70 sender-fence conflicts per 100 sends (none without
        reports), every report committed, send admission p50/p95/p99 3.2/6.4/17.3 ms against 3.1/4.8/17.2 ms on slice
        1;
      - IndexedDB at about 400/s saturates the fake store on either slice (about 17 of 400 sends admitted at once, the
        rest retained); reports add about 3 % to its conflicts.
    - Cost if wrong: one live control per WS-leg sequenced room row outside the strategy; narrowing it later means a
      floor rule for sends that ask no report.
    - Answer: "Every WS-leg copy (Recommended)", the option recorded above as "Every WS-leg copy that states the
      origin's word (Recommended)", as built. Put to the maintainer in the AppInbox rule's words: "This writes outside
      AppInbox: each report the origin page receives is one control admission and one commit that writes a
      `sent-position` row per reached recipient in the page's own alm-outbound-admission store, on the transport
      admission path, which departs from the rule that every incoming database mutation goes through AppInbox; the
      wider the set of sends that ask, the more such commits. What AppInbox would cost instead: not measured."
14. 2026-12-03, first decided under the maintainer's overnight instruction of 2026-12-02 and confirmed by the
    maintainer on 2026-12-03. Question: "T1
    slice 2 (#1030). The server's receipt and its ordering report each had a builder in `al-control.ts`
    (`newALReceiptControlMessage`, `newALOrderingReportControlMessage`), which left the file at 12 runtime value exports
    (the changed-style gate's responsibility-count threshold). `@shared/mod.ts` re-exports the whole file. Should the
    server's two controls share one builder?"
    - Options:
      - "One builder, `newALServerControlMessage(id, control)` (Recommended)": it takes the `ALServerControlMessage`
        union slice 2 already names (`{ type: 'receipt' | 'ordering-report', payload }`), as `isALServerControlMessage`
        and `acceptServerControl` do. Both per-control builders leave `al-control.ts` and the `@shared/mod.ts` surface.
        22 files change their call (2 product, 20 tests); none of them wakes a `boundary.unknown` finding (measured per
        file before the change).
      - "Keep one builder per control": the file stays at 12 and needs a registered exception or a reviewed
        disposition; not decided overnight.
      - "Move another export out of `al-control.ts`": `isALHopCompletionAck`, `toALControlRecipientPeerId` and
        `AL_RECEIPT_DEADLINE_GRACE_MS` each belong to the control contract; no other file owns them.
    - Taken: "One builder, `newALServerControlMessage(id, control)`".
    - Cost if wrong: a consumer outside this repository that imports `newALReceiptControlMessage` from `@shared/mod.ts`
      no longer finds it. Restoring it is one exported function, which takes the file back to 12 exports.
    - Answer: "One builder (Recommended)", the option recorded above as "One builder,
      `newALServerControlMessage(id, control)` (Recommended)", as built.

15. 2026-12-03, first decided under the maintainer's overnight instruction of 2026-12-02, corrected and re-decided in
    the final small round the same day, and confirmed by the maintainer on 2026-12-03. Question: "T1 slice 2 (#1030). The ordering report's commit was
    fenced on the sender, so it conflicted with every concurrent admission of the same sender on any track. Only
    reports write the shared `ordering-head` sent positions (`compute-al-outbound-ordering-report-admission.ts`);
    recording admissions write their pair's own namespace (`al-outbound-admission-mutations.ts`,
    `toALOutboundOrderingTrackMutations`), so a position moved backwards only by two reports of one track that read it
    before either commits. Two such reports already conflict on the `room-sent-floor` guard while the floor still waits
    on their sequences; the sender fence added protection only for a report whose sequence has left the floor (the 64
    cap, `AL_OUTBOUND_MAX_PENDING_REPORT_SEQS`). Should the report's commit keep its sender fence?"
    - Options:
      - "Fence the sender only for a report whose sequence the floor dropped (Recommended, taken)": every report that
        moves a position writes the floor under its guard, changed when the floor waits on its sequence and written
        back unchanged when the floor dropped it. A report that changes the floor commits without the sender fence:
        every other report and every WS-leg mint of the track writes that row. A report whose sequence the floor
        dropped keeps the sender fence, since two of them change nothing on the floor; every mint moves the sender
        version, so it also sees a report whose sequence was minted after its read. `assertALOutboundBundleRows`
        admits a shared position without the sender fence only beside a floor change of its track. No row shape, guard
        kind or backend changes.
      - "Drop the sender fence and have every report guard the floor row" (the review's (a)): rejected, it is not
        correct. Two reports whose sequences the floor both dropped each write the floor back unchanged, so neither
        guard sees the other's commit, and the later commit moves a recipient back (the second pin below fails under
        it: the held report commits instead of conflicting).
      - "Keep the sender fence on every report" (the previous choice): correct, at the measured cost below.
      - "Guard each position row on its read value": a new `sent-position` guard kind in the admission store's mutation
        vocabulary; not needed once the floor carries the guard.
    - Measured (`npm run perf:alm:ordering-report-cost`, IndexedDB, 4 tracks, 50 ordered WS-leg sends a second, each
      report 20 ms after its send, 3 runs each, load 4.3 to 5.3): sender fence on every report, 56, 69 and 58 report
      conflicts and 19, 13 and 20 send conflicts per 100 sends, send admission p95 6.7, 6.1 and 6.1 ms; the floor
      guard, 0 conflicts of either kind, p95 5.0, 4.9 and 5.0 ms; no reports at all, p95 5.1, 4.0 and 4.6 ms.
    - Pinned in `al-outbound-shared-ordering-head.test.ts`: a report of a sequence the floor dropped, held after its
      read while a later report of the track commits, conflicts and leaves the recipients at the later sequence; two
      reports of sequences the floor both dropped do the same. `al-outbound-admission-fences.test.ts` pins that an
      unfenced shared position beside a floor written back unchanged is refused.
    - One effect of the change: an RTC recording admission that read the floor before a report committed no longer
      conflicts with that report, so it stamps the floor as read (each reached recipient at the pending sequence), the
      conservative record limit 2 already allows; before, its retry read the exact positions. The P2 wait keeps the
      window to a report landing between that wait's last read and the admission's commit.
    - Cost if wrong: if the floor guard misses a writer of the shared positions not named here, a recipient's position
      moves back and it reads a sequence it was sent as a gap, held for at most D713's bound. Restoring the fence is
      one field (`fencesSender: true`) in `toALOutboundOrderingReportCommit`.
    - The benchmark is committed as `packages/tests/shared/alm/outbound/al-outbound-ordering-report-cost.test.ts`,
      skipped unless `RALLAR_ORDERING_REPORT_COST_MEASUREMENT=1`; the unit lane selects it, so it needs no
      `tests/manual-suites.json` entry (the registry owns only files no CI command selects).
    - Answer: "Fence only dropped ones (Recommended)", the option recorded above as "Fence the sender only for a report
      whose sequence the floor dropped (Recommended, taken)", as built.
16. 2026-12-03, the registry entry of slice 1 (#1006), put by the controller session to the maintainer. Numbered 16
    because slice 2's branch already holds 12 to 15. Asked: "#1006 (T1 slice 1, fallback continuity) adds one entry to
    docs/app-inbox-direct-write-registry.md and its pins: the row family `toALOutboundSentPositionTrackPrefix`, class
    transport-direct, store alm-outbound-admission. Do you accept that registry entry? What I checked on its head
    ce25559c6: the function is a key prefix for the `sent-position` rows, whose family is already on main
    (`toALOutboundSentPositionKey`); it is used in one place, the admission reads (al-outbound-admission-reads.ts:876),
    and in a key decoder, never in a write; `check:direct-writes` reports +1 −0 ~0, that entry alone, and fails without
    it because the check records every exported key builder of the store. So by my reading this adds no new, moved or
    widened write outside AppInbox; the check does not see everything, so that is a reading, not a proof."
    - Options:
      - "Accept the entry (Recommended)"
      - "No entry: make it private"
      - "Hold #1006"
    - Answer: "Accept the entry (Recommended)".
17. 2026-12-09, the open item of slice 2: a dequeue drop of a handed-over send. Recorded word for word under "Slice 2
    as built", after the open item. Answer: "Reproduce, fix first (Recommended)". Slice 5b builds it.
18. 2026-12-09, a `local-checkpoint` send resumed after a reload. Recorded word for word under "Slice 4 as built",
    after its "Not closed here" note. Answer: "Reproduce, build first (Recommended)". Slice 5c built it (#1142).

### The design after `main` moved (2026-12-02, `7ed657d10`)

Four merged pull requests meet the hand-over area. None changes the design.

- **#997 (R21, a receipt of one for a room-less unicast).** It lifts the WS ACK support rule for a unicast outside a
  room. Under the strategy, such a receipted unicast is refused on RTC at admission and goes to WS before any RTC leg
  exists, so it never hands over after admission and has no ordering track. It also deletes
  `ALInboundAdmissionStore.readIngressAudience`, which nothing in this design reads. Slice 2's report reads the
  dequeue's own audience instead.
- **#984 (R22, a large room unicast as a key).** It changes the WS live notice encoder and subscriber, not the copy's
  ordering fields. Slice 1 checks that a recovered copy keeps the ordering fields it carries.
- **#992 (T2).** It changes RTC room admission and the matrix row
  `granted-receiver-unicast-to-non-subscriber`, none of the rows slice 5 closes.
- **#1008 (the stream key digest).** It changes the publication stage's key, not the ordering track.

One refinement from reading the code for slice 1: the WS leg carries `originPriorSeqByRecipient`, an unfiltered map, not
D525's filtered record (P3 says why). #1011 (relay leave), still open, changes the leave, layout and topology code and
`docs/rallar-api-reference.md`. Slices 1 to 4 keep clear of its files. Slice 5 meets the API reference after it.

### Slice 1 as built (2026-12-02)

What the build found that the design did not say:

- **The WS server's first meeting with a track.** It entered a fresh track at the arriving copy whatever
  `carrierPriorSeq` said, because the track-start rule (D710, D713) read only the session record and the frozen audience,
  and the server is in neither. A real client produces that arrival order, since WS readiness is decided per message
  (socket closed, room presence, backpressure). The server now owes the start when `0 < carrierPriorSeq < seq`, asks for
  `carrierPriorSeq` alone, and ends in D713's bounded hold when it never comes. The lane cell `hand-over-ws-leg-reorder`
  found it.
- **The origin's record speaks only for RTC-carried sequences.** A recipient's last sequence that went over WS (handed
  over, named by a receipt, or on the floor) is the server's to state. Stating it from the origin brought W1 and W2 back
  as stalls through the server's maximum. The origin now states the highest RTC-carried sequence before it, or nothing.
- **The WS leg needs the RTC pair's position rows.** A fresh WS-leg send reads them through a store input,
  `recordingCarrierNamespace`. A handed-over sequenced room send runs on the durable lane, as its first admission does.
- **One latest-value row per supersedence key for both pairs.** Pinned first: after a hand-over, the WS leg still read
  the handed-over message as current when a later one on the same key stayed on RTC.
- **One memory backend for both carriers' volatile pairs (ruling 10).** The connect's composition root builds it once
  and hands each carrier its pair; either lane may run its one sweep, its budget is the session's, and nothing disposes
  it, so it outlives either carrier's runtime and is dropped with the connect.
- **B5 cannot be staged on the lane under the strategy.** Any RTC hold hands the frame over (D56), so no RTC frame
  arrives late. `packages/tests/shared/services/ws-queue-box-server-recipient-copy.test.ts` proves it.

Fix round 4 (the final review's findings):

- **B1. A leg stays takeable until its hand-over runs.** A leg whose settlement starts its hand-over is held as handing
  over, not dropped from the watches, until its task runs in the track's order; a WS first admission that runs first
  takes it. A lower leg that settled while a higher fresh fallback waited in the track, or sat in its RTC admission,
  reached WS after it before.
- **S6. Every WS first admission runs in its track's order.** A plain `ws` send and a `ws-then-rtc` first leg take the
  track's lower RTC legs first, as an admission-time fallback does. A refused leg mints nothing and settles at once.
  Without a server-clock reading the take lets an unjudged leg go (it stays on RTC and never reaches WS late), and a
  track task holds its track at most 10.5 s, the longest a receiver holds a gap.
- **S1. The carrier prior is stated again at each send, from reads alone.** The send guards read it from the send
  the admission named downwards; the stored copy keeps its admission's value, so no write. The server's parked
  admission compares a re-sent copy without the origin's word. The record is not stated again: the RTC pair's
  positions may have moved past the copy. An `ack: 'none'` send stays named while it is servable.
- **S2. The volatile pairs share a supersedence namespace and no ordering head.** The volatile lane mints no sequence
  (a sequenced room send runs durable), so it takes no room-floor read, shared-position read or `admitted`-receipt
  position write.
- **S3. The carrier-prior walk reads at most 32 lower WS sends.** A server's `admitted` receipt does not say its
  position passed the send (a copy held behind a gap is admitted too). A capped walk names the highest servable send
  it read.
- **N3.** The RTC send strips the origin's word, which a shared canonical row holds after a WS leg's hand-over and an
  RTC pair whose hand-over failed could still send from.

Fix round 5 (the final review's findings on round 4):

- **S-1. A track task past its hold bound writes WS no more.** `KeyedSerialRuns` hands each task its turn, which ends
  when the task settles or its bound passes. The dispatch reads the turn just before each WS admission: a task that
  lost it takes no lower leg, and its WS first admission and every hand-over it still had to re-admit settle `failed`
  (the honest end: nothing carries the leg any more, and a late copy would only be dropped as stale). Before, a
  hand-over whose RTC hand-over stalled past 10.5 s re-admitted its lower sequence after the plain `ws` send queued
  behind it had minted the next one, and the server dropped the lower one as stale. Residue: a WS admission already
  past that read when the bound passes, stalled in the WS pair's `ready()` or its commit, cannot be called back and can
  land behind a later sequence (ruling 8's open item then applies to it).
- **N-1. A capped walk still names the highest servable send when every send it read is confirmed.** Naming `0` is not
  safe: a confirmed send can sit buffered behind an unread unconfirmed one, and a server that kept the track reads `0`
  as a prior at its own position and would deliver the new copy ahead of the buffered ones. The outbound README states
  the chain this leaves a server that lost the track: one gap round per confirmed servable send past the cap, within
  the bounded hold.
- **N-2.** The inbound README says a parked row keeps its first copy's `carrierPriorSeq`, so a re-send does not move it.
- **N-3.** The delivery registry takes its `timers` from its input, beside `nowMs`; the composition root passes the
  default timers, and a test clock drives the track hold bound.
- **N-4.** A leg already handing over is taken with no clock reading, and its WS admission, which judges its deadline
  again, fails: the outbound README says so, and a test pins it.
- **N-5. The per-track serialisation of WS first admissions costs no measured throughput.** A burst of 200 ordered `ws`
  sends on one track through the real dispatch and an IndexedDB pair (fake-indexeddb), three runs after a warm-up, to
  all 200 admitted: median 1.90 s at the branch head (runs 1.90, 1.90, 2.42 s), and 2.21 s at `c4ded0457`, the parent
  of the commit that serialised them (runs 2.16, 3.80, 2.21 s). At the parent, 197 of the 200 first admissions lost the
  pair's commit fence to each other and were retained for the durable worker, whose 13 batches admitted them; at the
  head each is admitted at its first attempt, in ascending order. The machine ran at load 18 to 22, so repeated sets
  spread 1.9 to 3.8 s at the head and 2.2 to 4.8 s at the parent.

Fix round 6 (the ready run's hosted ALM observation, run 46987143070 at `90f7cc52c`):

- **A gap at the WS server always names a send.** `computeALOrderingMissingSpan` asked a carrier-prior copy for the one
  WS send its prior names, even where the server already buffered that send: a gap with no missing range, which the
  repair codec refuses (`al-control-value-codec.ts:148`), so the inbound admission threw and the copy was never
  admitted. Any WS stream that loses a send produced it: the copy after a buffered one names it. That failed
  `seeded-loss-unreceipted-stream` (3 of 20 locally, 9 of 20 hosted) and `buffered-track-drains` over ws, 148 throws in
  one local run. The span now follows the buffered chain down to the send it still waits for, each buffered copy naming
  its own prior; a chain that reaches a copy naming none, or the position, asks from the position up to that copy.
- **A send that skips sequences states no word (ruling 11).** `ordering-resync` over ws failed at the receiver's
  `no-recovery-owner-invoked`: the plain `ws` send 300 after 1 carried a carrier prior, so the server passed it as an
  omission and the receiver, given no record, invoked its recovery owner. A fresh WS-leg send whose sequence lies more
  than one above the shared head now states neither record nor carrier prior (`isALOutboundSequenceSkippingHead`), and
  the server refuses the jump `resync-required`, as on `main`.
- **`hand-over-mid-stream` reads sends 4 and 5 `not-ready` or `track-order`.** Each held leg retries on its own
  schedule, so whichever of 4 to 6 reaches its third attempt first takes the lower ones as `track-order` (ruling 9); the
  hosted run saw send 4 taken. Sends 1 and 6, which nothing higher reaches WS before, stay exact, as do `from: rtc`,
  `to: ws` on all four and the recipients' in-order reading. `hand-over-track-order` already asserts its live send's
  legs alone, and `hand-over-ws-leg-reorder` asserts only its highest send.
- The facade measured 341.6 of 342 KiB and the headless agent 444.4 of 445 KiB after this round.

Merge with #1005 (every ordinary RTC room send signed, `main` 9fb620a18, 2026-12-03):

- **The proof never covers the origin's word.** `al-publication-proof.ts` keeps `originPriorSeqByRecipient` and
  `carrierPriorSeq` excluded beside #1005's `signed-when-present` granted mark. The RTC origin signs its row in the
  dispatch read, before any WS leg states the word; the RTC send strips the word (N3), and since signing excludes it,
  the order does not matter. A per-send restamp of `carrierPriorSeq` leaves the proof valid.
- **The server's recipient copy keeps both behaviours.** It drops the proof and the granted mark (#1005, D519) and
  the origin's word (slice 1), and carries the copy prior, the maximum of the server's position and the origin's
  stated prior. No server copy carries a proof, so a WS receiver verifies nothing; the receiver's verifier reads the
  RTC original. A test pins it: the signed RTC original, its RTC copy from the shared row after the hand-over stated
  the word, and the restamped WS-leg envelope all verify at the receiver, while the server's copy reaches it at the
  copy prior as a gap.
- **The parked inbound admission still compares re-sent copies without the origin's word.** #1005 deleted the
  readmission and the owner row's `originAuthenticated` mark but did not touch the comparison; a re-send from the
  stored row carries the same stored proof.

Merge with main 02e623473 (A7, R10, P4, 2026-12-03):

- **An origin refusal takes no track turn and mints nothing (A7).** The dispatch reads the advertised topic policy and
  the cached publish grant before any leg; a refused send settles at once, outside its track's order, and the
  outbound runtime, which mints at admission, never sees it. So a refused lower send holds no track run and leaves no
  sequence the WS server waits on: the next WS send takes the next sequence. A handed-over leg whose WS re-admission
  the origin then refuses (its grant revoked meanwhile) ends alone, `rejected`; its WS leg wrote no sent row, so the
  next WS send's carrier prior names no WS sequence below it. Pinned in `browser-message-track-hand-over.test.ts`,
  each red when the refused leg takes its track's turn or the re-admission ignores the refusal.
- **A terminal NACK on a handed-over send ends that send alone (R10 rule 2).** Over WS the trusted server's terminal
  NACK ends the whole send it names, as on `main`; the lower legs taken with it (`track-order`) and later sends of the
  track keep their receipt rows. A recipient's late RTC terminal NACK of a handed-over send is refused on RTC, where the
  message ended at its hand-over, and ends nothing of its WS leg. Pinned in `al-outbound-ws-leg-origin-record.test.ts`;
  the late NACK's pin is red without the ended-message control check. Settlements are keyed by msgId throughout, so
  no code path joins the legs of a track at control admission.
- **P4's control turn shares no path with the track turn.** P4 admits only a control or a receipt in the WS or RTC
  lane batch's turn (`ALWorkLoop.runInTurn`); the track turn (`KeyedSerialRuns`, 10.5 s) wraps only the dispatch's
  WS first admissions and hand-overs, whose awaits (the RTC admission, the RTC hand-over, the WS enqueue) never go
  through `runInTurn`. A control's settlement reaches the registry synchronously and starts a hand-over with `void`,
  so no control turn waits on a track turn and no track turn waits on a control turn: no deadlock and no double hold,
  each bound runs on its own timer. A receipt P4 defers by up to one batch step (3 s) only makes the carrier-prior
  walk name a lower WS send the server already answered, which a server that kept the track passes and one that lost
  it asks for once: conservative, never a reordering. Not pinned by a test, since no shared path exists.
- The bundles crossed both budgets: 345.0 and 448.1 KiB, raised to 346 and 449.

Open item, folded into slice 2 by ruling 8: a WS-leg copy that reaches the server after its bounded hold has ended is
dropped `stale` without an answer, and the sender's handle runs to `receipt-exhausted`.

### Slice 2 as built (2026-12-03)

- **The report (P1, rulings 1 and 2).** `toWsQueueBoxServerOrderingReport` builds it from the audience less the
  origin and the sessions the server sent nothing. A durable row reports at its dequeue: `publishDequeuedRow` sends it
  live to a local origin socket, from the captured policy's `admittedAudience` and the dequeue's judged drops
  (`toWsQueueBoxServerJudgedDrops`), and every instance that receives the row's cluster notice sends it too
  (ruling 12). Nothing is written.
- **The live-only room publication reports at ingress.** The lane found it: a client's room send on a live-only topic
  is never a dequeued row (the router publishes it live from ingress), so no report was sent and the RTC send behind
  it stamped the floor. The ingress instance, which holds the origin's socket, sends the report after the live notice
  (`publishRallarServerLiveWsNotice`) or the local live-only fanout, naming the audience the router authorized and no
  drops: a session another instance fails to reach is the cluster residue of limit 1.
- **The ask (ruling 13).** `toALOutboundOriginOrdering` stamps `reportAudience: true` with the origin's word, and
  `toALOriginUnstatedMessage` strips all three before a recipient copy.
- **The floor.** A new key, `pending-report-floor`, holds `pendingReportSeqs: [{ seq, expiresAtMs }]`, ascending, capped
  at 64 with the oldest dropped; the priors read its highest live entry. A row under the old key expires on its own,
  so no migration. `unreceiptedSeq`, the `admitted`-driven position write (`readReceiptTrackPositions`,
  `toALOutboundReceiptTrackMutations`) and the receipt's sender fence are deleted; the W2 pin in
  `al-outbound-shared-ordering-head.test.ts` turned.
- **The origin (`ALOutboundOrderingReportAdmission`, `alm/outbound/server-control/`).** The WS client hands it, as
  a receipt, to `acceptServerControl` (renamed from `acceptReceipt`), and `ALOutboundServerControlAdmission` picks the
  report or the receipt admission by type.
  It reads the stored row of the report's message and refuses a sequence that row does not hold; it moves every
  audience member the report does not name dropped to the sequence in the shared namespace, forward only, and removes
  the sequence from the floor, in one commit over the floor it read (fenced on the sender until the final small
  round, ruling 15); a conflict retries, then waits as pending-control work. It takes a report for a message a
  terminal receipt already ended (W3).
- **The wait (P2, ruling 3).** `ALOutboundOrderingReportWait`, which `WebRtcOverlayMulticastManager` runs around an RTC
  admission, reads the floor every 25 ms for an own sequenced room send, up to `AL_ORDERING_REPORT_WAIT_MS` (1 s) from
  its call. Since the fix round, a track's sends take turns through the wait and their admission, and a sequence is
  waited out once. The manager takes `timers`.
- **Ruling 8.** On `not-admitted` for a copy that asked for a report, the server reads its track snapshot
  (`ALInboundMessageRuntime.readOrderingSnapshot`); at or past the copy's sequence it answers live with
  `toWsQueueBoxServerStaleCopyAnswer`: a terminal `complete` receipt naming the ingress audience outside, for a
  receipted copy, and a report naming everybody dropped.
- **The lane.** Two `three-agent` cells over `rtc-with-ws-fallback`, full scope, withheld from hosted manifests. As
  first built their WS-leg sends were post-admission hand-overs, which mint nothing and never touch the floor, so both
  cells passed on slice 1; the fix round made them fresh WS-leg admissions (below).
  `hand-over-left-out` (W2 and W1's audience): sends 2 (`ack: 'none'`) and 4 (receipted) are best-effort sends RTC
  refuses `congested` at admission while its leg is held at the watermark (D185), so each mints on WS, raises the floor
  and asks for its report; both skip `recipient-b` (`exceptPeers`). `recipient-b` reads 1, 3, 5, the sender sees no
  gap NACK, and the sender committed both reports. The lane names `recipient-b` as the session beside the room's
  leader, so `receiver` takes the director's chair for each cell.
  `hand-over-late-joiner` (L): sends 1 and 2 are the same fresh WS-leg admissions and skip `recipient-b`; it reads 3
  with no gap NACK, and the sender committed both reports. The lane admits no fresh page mid-cell, so L's joiner is a
  page fresh on the track, which is the case the floor broke. W1 proper, a dequeue re-check drop, is covered by unit
  tests only (`ws-queue-box-server-ordering-report.test.ts` and `al-outbound-shared-ordering-head.test.ts`).

Open item (not decided overnight): a dequeue drop of a _handed-over_ send. The RTC admission already recorded its
frozen recipients at the send's sequence in the RTC pair's own namespace, and the report moves positions forward only,
so a recipient the WS dequeue drops still reads a gap on the next RTC send. Slice 3's narrowing meets the same rows.

Ruled on 2026-12-09 (ruling 17). Asked (header "T1 open item"): "T1 (RTC-to-WS hand-over) has one recorded open item, and its last slice deletes the plan, so the item needs a new home. Here is the problem. A send can be handed from RTC to WS, and then the server drops one recipient at dequeue. That recipient was already counted as sent in the sender's RTC record. So the next RTC send on the same track looks like a gap to it, and it waits for a message that never comes until its hold expires. What should happen to it?"

- Options:
  - "Reproduce, fix first (Recommended)": A red test first on main; if red, a slice 5b fixes it and T1 closes after it.
    Cost: T1 stays open one slice longer; the fix is in packages/shared/alm/outbound/admission/, where R7 and #1124 are
    active, so it queues behind them.
  - "State as a limit, close T1": The limits page gains the line, the backlog keeps the item. Cost: the promise 'the
    track's order is kept across the hand-over' has a stated hole.
  - "Queue as own item, close T1": The readiness plan gains a queue item. Cost: the same hole, tracked instead of
    stated.
- Answer: "Reproduce, fix first (Recommended)".
- Slice 5b builds it (section 8): a red test on `main` first, then the fix in `packages/shared/alm/outbound/admission/`,
  after R7 and #1124. T1 closes after it.

Slice 5b's correction, ruled on 2026-12-19 (the red test reproduced the gap on the branch: expected `{ d: 1 }`, got
`{}`). The sequence that led to it:

- First ask. Answer: "I don't fully understand option 1. Explain it clearer".
- Second ask, after a plain explanation. Answer: "I am torn between A and B. Why not B?".
- Asked whether to decide now, or whether the builder should first check what depends on the forward-only rule.
  Answer: "Check first".
- The findings, summarized: `main` relies on forward-only sent positions; setting the entry back fails when two
  handed-over messages both drop the recipient and needs a fence exemption; the note was correct in every order tested.
- Asked: "RTC connection (#1204), dropped recipient after a WS hand-over, asked again with the evidence above: which
  correction should be built?"
  - "Separate 'dropped' note (Recommended)": the report writes a note per dropped message that the next send consults;
    entries stay forward-only; the next RTC send after a hand-over waits up to 1 s for the report; ~170 lines in 6
    files, one new stored row kind with the same expiry as the entry it corrects, two readers changed; an early-expired
    note falls back to today's behaviour.
  - "Set the entry back".
  - "Record only when RTC really sends".
- Answer: "Separate 'dropped' note (Recommended)".
- The AppInbox confirmation of the new row, ruled on 2026-12-19. Question: "RTC connection (#1204): This writes outside
  AppInbox. It departs from the rule 'AppInbox is mandatory for every incoming database mutation'. Rows written: one
  'dropped-position' row per dropped recipient of a handed-over message, in the page's own ALM outbound store (browser
  IndexedDB or memory; no server database). Path: an incoming ordering report from the server,
  ALOutboundOrderingReportAdmission to toALOutboundOrderingReportCommit, in the same fenced commit as the existing
  sent-position rows. What AppInbox would cost instead: not measured (AppInbox is a server pipeline; this row is
  browser-local, as its registered sibling rows are). Do you approve the write?"
  - "Approve as built (Recommended)".
  - "Refuse".
- Answer: "Approve as built (Recommended)". The registry records it (`docs/app-inbox-direct-write-registry.md`, store
  `alm-outbound-admission`).
- Risk 1: RTC may already have delivered sequence S to `d` before the hand-over; `d` then drops S as stale if S+1
  arrives first. Earlier answer: "Get evidence first (Recommended)". Then, on 2026-12-19: "RTC connection (#1204), the
  late-RTC-copy risk, with the evidence you asked for. Shown in tests against the real receiver: with the 'dropped'
  note, if RTC had already put message 2 on the wire to d, then the send is handed over and the WS server drops d,
  arrival order 1, 3, 2 delivers [1, 3] and throws 2 away; main delivers [1, 2, 3]. But if 2 never arrives, the note
  delivers [1, 3] while main delivers [1] and d's track stalls for good (400 s simulated, nothing more delivered). The
  bad case needs four things at once: a receipt-tracked hand-over, d's WS down while its RTC link is alive, d still in
  the room, and 2 arriving after 3 (a relay retry or layout change). Which should be built?"
  - "Note only recipients RTC cannot have reached (Recommended)": at hand-over, read which recipients RTC already
    served or confirmed and mark them 'may hold this message'; the report writes no note for them; keeps R7; one read
    per send row at each hand-over and one per report that names drops; no new row kind; cost not measured; left over:
    if RTC reached d but the message is lost for good, d stalls as on main.
  - "Keep as built, state a limit".
  - "Receiver gives up on a gap after a bound".
  - "Record every RTC send per recipient".
- Answer: "Note only recipients RTC cannot have reached (Recommended)". Built in #1204; see slice 5b as built (section
  8) and D1118.

Second round (2026-12-03, on slice 2 merged with slice 1 `a06b15bc2` and `main` bd0b69b55):

- **A WS-leg send that asks for no report leaves nothing on the floor.** A send that skips sequences states no word
  (ruling 11) and so asks for no report, yet its first admission still added its sequence to the floor, which only a
  report takes off: every later RTC send on the track waited the full 1 s and stamped the floor until the message
  expired. On the WS leg (the pair with a recording carrier), the floor now takes a sequence only when the copy asked
  for its report (`toALOutboundReportedOrderingHead`). The RTC pair, which never asks, keeps its rule. The test in
  `al-outbound-shared-ordering-head.test.ts` waited 1 075 ms before the fix.
- **Slice 1's gap-span walk meets no report-driven position.** `computeALOrderingMissingSpan` walks the server's
  buffered copies and the carrier priors they name. The report moves only the origin's shared positions, which feed the
  RTC priors and the origin's record, never `carrierPriorSeq`. Nothing changed.
- **Ruling 8 is proven through the real ingress.** A WS-leg copy of 1 sent after 1 and 2 is refused `not-admitted` by
  the real inbound admission. The socket ingress then answers the origin live with a `complete` receipt naming the
  audience outside and a report naming everybody dropped, and forwards the copy to nobody
  (`ws-queue-box-server-ordering-report.test.ts`). Without the wiring, the origin is sent neither control.
- **What the merge broke.**
  - The room-send cell's socket-read switch (`apps/api-v1/scripts/perf/alm-room-send/to-room-send-socket-read.ts`)
    had no `ordering-report` case, which failed the tests typecheck. A report now stays unclassified, like an ACK.
  - The re-settle pin (`alm-cell-resettle.test.ts`) now lists `hand-over-left-out` and `hand-over-late-joiner`, which
    take the director's chair mid-cell.
- **Bundles.** The facade measured 343.5 KiB and the headless agent 446.2 KiB, so the budgets rose to 344 and 447.
- **Lanes** (PostgreSQL API, database `alm_s2_r2`, ports 18695, 5695 and 5696, load 3 to 5): all green.
  - The five hand-over cells over the strategy passed.
  - Over ws, `ordering-resync`, `ordering-gap-repair`, `seeded-loss-unreceipted-stream`, `lost-stream-start` and
    `buffered-track-drains` passed.
  - The four fallback cells over the strategy passed.
  - `ordering-resync` and `ordering-gap-repair` passed over rtc.

Open item, closed in the third round: the changed-style gate still reports four findings, and no placement clears them
without an exemption, a reviewed disposition, or moving existing helpers.

- `al-control-value-codec.ts` has cognitive load 51 and 12 runtime value exports.
  - The report's decoder needs the codec's private field decoders (`decodeControlRecord`,
    `decodeControlIdentifierArray`, `decodeControlNumber`, `decodeControlIdentifier`).
  - Exporting them adds exports. Moving them loses the boundary dispositions of `readControlArrayEntries` and of the
    module. Rewriting them in a new folder duplicates the dense-array and closed-record checks.
- `al-control.ts` has 12 runtime value exports.
  - `newALOrderingReportControlMessage` needs the private `newALControlMessage`.
  - Exporting that keeps the count at 12. A generic `newALServerControlMessage` in place of
    `newALReceiptControlMessage` touches 21 files, each of which wakes its sleeping `boundary.unknown` findings.
- `web-rtc-overlay-multicast-manager.ts` has 1 203 lines after the discount.
  - `main` sits at 1 199 of 1 200 since #1011, and the report wait adds 4 lines.
  - Every other owner of the wait adds as many lines or more.

Third round (2026-12-03, on `main` 1990046cb):

- **The merge.** `main` brought #1002 (R1, the ordered-track rate) and #1003 (R1b, the `identity-conflict` NACK
  reason). The codec took `identity-conflict` without a conflict.
  - Fourteen files conflicted where `main` added `orderedTrackRate` beside `volatileBudget` and slice 1 had replaced
    `volatileBudget` with the connect's volatile pairs (`outboundVolatileStores`). Each keeps both: the pair and the
    rate ledger. A test `main` added (`initialise-browser-rtc-runtime.test.ts`, R1's ledger) now takes the pair too.
  - `toALOutboundMintingPlan` keeps both rules. An own admission that names an ordering key is charged to the track's
    rate (`main`). A hand-over of a sequenced room send runs on the durable lane and is never charged, since its first
    admission was (slice 1).
  - `main`'s plan rows are in `alm-v1-production-readiness.md`, which this branch does not touch.
- **Bundles.** On the merged tree the facade measured 345.2 KiB and the headless agent 448.2 KiB, over 344 and 447, so
  the budgets rose to 346 and 449 (`main`'s are 343 and 445). After the structural commits the facade measured 345.1.
- **The changed-style gate passes** (`PASS: no new repository style findings`), with no exemption, reviewed disposition
  or registry edit.
  - `web-rtc-overlay-multicast-manager.ts`, 1 203 to 1 169 lines after the discount: its three private tracking plans
    (retry, repair, supersedence), which read only the effective policy, join `toRtcAckTrackingPlan` in
    `multicast/to-rtc-tracking-plans.ts` (was `to-rtc-ack-tracking-plan.ts`). The WS client
    (`to-ws-queue-box-client-dispatch-plan.ts`) and server (`ws-queue-box-server-outbound-planning.ts`) keep private
    copies of the same translations. One carrier-neutral module would add a file to `alm/outbound/`, which sits at its
    reviewed density of 22, so it is not done here.
  - `al-control.ts`, 12 to 11 runtime exports: one builder for the server's two controls (ruling 14).
  - `al-control-value-codec.ts`, cognitive load 51 to 49. The closed-record and dense-array decoders each spelled the
    enumerable-data-property check; it is one predicate now (`isControlDataProperty`). The report's sequence is decoded
    through the ranged decoder the gap request numbers use (`decodeControlNumberWithin`, `POSITIVE_CONTROL_NUMBER_RANGE`),
    not a check of its own.
  - `al-control-value-codec.ts`, 12 to 11 runtime exports: the NACK reasons an inbound plan names belong to the plan.
    `ALInboundNackPlanReason` is a type in `al-policy.ts` beside `ALMessageHandlingPlan`, so `al-policy.ts` no longer
    imports the codec. The list a stored plan is checked against (`AL_INBOUND_NACK_PLAN_REASONS`) is in the plan's
    decoder (`decode-al-inbound-plan.ts`), keyed by each reason, so a reason the type gains or loses fails to compile
    there.
  - Not taken: building the report's decoder on `api/exact-object-decoding.ts` would weaken it, since those primitives
    accept accessors and unbounded identifiers. Moving the codec's field decoders into a module of their own leaves the
    closed record's `unknown` index signature as a new `boundary.unknown` finding, and `al-contracts/` has 20 direct
    files, so any new file there is a density finding.
- **What the merge broke in the lane.** `main`'s R1 refuses a third ordered send on one key inside its burst of 2.
  `hand-over-track-order`, `hand-over-ws-leg-reorder` and `hand-over-mid-stream` send three ordered sends in one burst by
  design (a later send must overtake one still live on RTC), so each failed at its third send's admission. Their sender
  now connects at the raised figure, as `main` connects its ordering cells (R1's ruling 6), and the prologue pin in
  `alm-cell-settle.test.ts` lists them. `hand-over-left-out` and `hand-over-late-joiner` pass at the shipped rate and keep
  it.
- **Validation** (each under the heavy-suite lock, load average at start and end):
  - `npm run typecheck`: pass, tests typecheck 0 errors (05:12, load 1.5).
  - `check:repo-style:changed -- origin/main HEAD`: `PASS: no new repository style findings`;
    `check-test-structure-coupling.mjs --changed origin/main HEAD`: pass; `check:direct-writes`: pass (05:12 to 05:19,
    load 1.5 to 2.1).
  - Focused Vitest (alm, services, al-contracts, the `al-*` tests, multicast, websocket, shared-web messages, al-runtime,
    rtc and connection, shared-server websocket, queue-pubsub and performance, rallar-black-box, shared-test, the public
    API snapshots and both bundle-boundary tests): 1 270 files, 17 370 tests passed, 6 skipped. `check:browser-bundles`:
    ok. `test:bun:platform`: 1 736 passed, 0 failed (05:30 to 05:34, load 3.6 to 4.4).
  - After the cell fix: `packages/tests/shared-test` 5 666 passed; the control server's Bun tests 477 passed (05:41,
    load 1.6).
- **Lanes** (PostgreSQL API, fresh databases `alm_s2_r3` and `alm_s2_r3b`, ports 18695, 5695 and 5696).
  - Over ws, `ordering-resync`, `ordering-gap-repair`, `seeded-loss-unreceipted-stream`, `lost-stream-start` and
    `buffered-track-drains` passed (05:37 to 05:39, load 6.5 to 5.2).
  - The five hand-over cells over the strategy failed three cells on the merged tree, as above, and passed all five after
    the fix (05:42 to 05:45, load 5.4 to 3.8).

Merge with slice 1 after #1005 (2026-12-03, slice 1 `ce25559c6`, which carries `main` 9fb620a18):

- **The inbound authorization keeps both rules.** #1005 binds an RTC copy's sender to its channel peer only when it is
  no room send, leaving a room send's origin to its proof (`isALSenderBoundToPeer`); slice 2 admits a receipt or an
  ordering report only from the trusted server. The control rule runs after the sender rule, so #1005's relaxation never
  reaches a server control. `read-al-inbound-message-authorization.test.ts` now pins the report beside the receipt:
  refused from a WS session and from an RTC peer, admitted from the trusted server, and refused when an RTC relay passes
  either dressed as a frozen room send under another sender.
- **The proof's field classes.** The pin in `al-publication-proof.test.ts` keeps slice 1's `originPriorSeqByRecipient`
  and `carrierPriorSeq` and slice 2's `reportAudience` excluded, and #1005's `targets.granted` `signed-when-present`.
- **The ask rides the signed hand-over unchanged.** `toALOutboundOriginOrdering` stamps `reportAudience: true` with the
  origin's word, so slice 1's #1005 test already carried it: the WS-leg envelope with the ask verifies against the RTC
  original, and the server's copy, compared exactly, carries none of the three fields (`toALOriginUnstatedMessage`).
  The test now names the ask.
- **What the merge broke in the lane.** #1005 dropped RTC's `unsupported` refusal of a receipted room send its origin
  never freezes, so `hand-over-left-out`'s send 4, a receipted list send, went over RTC and the cell failed its
  refused-at-admission assertion. Send 4 now hands over on an RTC hold of its own, as send 2 does, and the cell asserts
  its `not-ready` hand-over; the refused-at-admission helper had no other user and is deleted.
- **Bundles.** The facade measured 344.8 KiB and the headless agent 447.7 KiB, so the budgets returned to slice 1's 345
  and 448.
- **Validation** (each heavy command under the heavy-suite lock).
  - `npm run typecheck`: pass, tests typecheck 0 errors (09:39, load 3.1 to 3.3).
  - `check:repo-style:changed -- origin/main HEAD`: `PASS: no new repository style findings`;
    `check-test-structure-coupling.mjs --changed origin/main HEAD`, `check:test-reachability` and `check:direct-writes`:
    pass (09:36 to 09:44, load 2.7 to 2.7).
  - Focused Vitest (alm, services, al-contracts, the `al-*` tests, multicast, resilience, websocket, all of shared-web,
    shared-server websocket, queue-pubsub and al-runtime, rallar-black-box, shared-test): 1 436 files, 18 583 passed, 44
    skipped, and 21 files that bind ports or signal processes failed in the sandbox (09:40 to 09:48, load 3.0 to 2.3);
    those 21 passed outside it, 313 tests (10:05, load 1.6 to 1.4). `test:bun:platform` outside the sandbox: 1 736
    passed, 0 failed (10:05 to 10:07, load 1.4 to 2.1).
  - After the cell fix: `packages/tests/shared-test` 5 730 passed, the control server's Bun tests 477 passed, the
    shared-test typecheck passed (10:16 to 10:17, load 1.4 to 4.3).
- **Lanes** (PostgreSQL API, a fresh database per set, dropped after, ports 18695, 5695 and 5696).
  - Over the strategy, the five hand-over cells, `fallback-within-deadline` and `receipt-exhausted-fallback`: six passed
    and `hand-over-left-out` failed on the merged tree (`alm_s2_m1`, 10:09 to 10:13, load 1.1 to 2.2); all seven passed
    after the fix (`alm_s2_m1b`, 10:19 to 10:23, load 1.5 to 2.9).
  - Over ws, `ordering-resync`, `ordering-gap-repair`, `seeded-loss-unreceipted-stream`, `lost-stream-start` and
    `buffered-track-drains` passed (`alm_s2_m2`, 10:25 to 10:27, load 1.5 to 2.4).
  - Over rtc, `ordering-gap-repair`, `lost-stream-start` and #1005's `room-rtc-missing-proof`, `room-rtc-forged-sender`
    and `room-rtc-forged-ordered-sequence` passed (`alm_s2_m3`, 10:29 to 10:31, load 1.3 to 2.0).

Fix round after the final review (2026-12-03, on `f9a85c3b7`):

- **The two report cells now fail on slice 1 (blocker).** Every WS-leg send in `hand-over-left-out` and
  `hand-over-late-joiner` was a post-admission hand-over, which plans at stage `hand-over`, mints nothing and never
  touches the floor, so the report was never needed. Their WS-leg sends are now best-effort sends RTC refuses
  `congested` at admission while its leg is held at the watermark (`toCongestedAtAdmissionSends`), so each is a fresh
  WS-leg admission; the sender waits for the committed admission of each report (`toOrderingReportCommittedWait`), so
  neither cell can pass vacuously. The left-out helpers moved to `hand-over-left-out-commands.ts`, which keeps
  `hand-over-commands.ts` under 12 runtime exports.
  - Red with slice 1's runtime product files (`ce25559c6`, `al-control-type-ids.ts` kept for the cells' import) swapped
    in (`alm_s2_f_red`, 11:09 to 11:10, load 4.1 to 2.3): 1 failed. `hand-over-left-out` timed out at
    `observe-acknowledged-3` (`recipient-b` stalled on 2); `hand-over-late-joiner` failed `no-gap-nack` (`recipient-b`
    asked for 1 and 2).
  - Green on slice 2 (`alm_s2_f_a`, the five hand-over cells, 11:12 to 11:15, load 1.4 to 2.5): 3 passed, 4 skipped.
- **The P2 wait keeps a sender's order (finding 2).** Each send polled on its own timer, so a later send could find
  the floor clear and mint before an earlier waiter (the reviewer's probe: A=3, B=2). A track's own sequenced sends
  now take turns (`KeyedSerialRuns`, held at most `2 × AL_ORDERING_REPORT_WAIT_MS`) through the wait and the admission.
  Chaining the wait alone was not enough: the admissions still raced (2 of 5 runs inverted), since nothing serializes
  outbound commits. Red, then green in 6 of 6 runs (`al-outbound-shared-ordering-head.test.ts`).
- **A lost report costs one wait per sequence (finding 3).** A wait that runs out remembers the highest sequence it
  found pending (a `LatestRepository` of 256 tracks); a later send waits only for one above it. Red at 1 085 ms, then
  green; limit 3 states the bound. The wait takes `sessionId` instead of reaching through the connection service.
- **A report past 256 recipients no longer fails its row (finding 4).** `toWsQueueBoxServerOrderingReport` returns
  undefined past `collectionEntries`, `sendOrderingReport` contains its own errors, and the dequeue and the cluster
  bridge send the report after the row's copies; limit 6 states it. A dequeued row with 300 recipients went to `RETRY`
  before and completes now; the bridge test pins the report after the local sends. A client's live-only report names
  the local recipients its fanout failed or found below their position as dropped.
- **Ruling 8 answers only the ordering refusal (finding 5).** The inbound acceptance's `not-admitted` carries the plan's
  `dropReasonCode` (absent for a refusal before any plan), and the ingress answers only `ordering-rejected`. The lane
  reads the snapshot under `runStoreOperation`. Both tests were red (a false terminal on a store blip; a thrown
  `QuotaExceededError`) and are green. Four test files that compared a plan refusal exactly now name its code.
- **Ruling 13's cost is measured (finding 6)** and recorded under ruling 13. The report kept its sender fence
  (ruling 15) in that round; the final small round replaces it with the floor guard.
- **Nits.** A repeated report settles as `duplicate`; the floor's cap note and the outbound README state exactly what a
  dropped wait costs and every place a report is sent from; the dispatch plan's tracking translations of the RTC
  overlay, the WS client and the WS server are one module, `alm/outbound/tracking/to-al-outbound-tracking-plans.ts`
  (a new feature folder, so `alm/outbound/` stays at its reviewed 22 files).
- **Bundles.** The facade measured 345.03 KiB, over 345, so its budget rose to 346; the headless agent stayed under 448.
- **Validation** (heavy commands under the heavy-suite lock).
  - `npm run typecheck`: pass, tests typecheck 0 errors (11:24 to 11:25, load 1.4 to 3.8).
  - Focused Vitest outside the sandbox (alm, services, al-contracts, multicast, resilience, the `al-*` and `webrtc-*`
    tests, all of shared-web, shared-server websocket, queue-pubsub and performance, rallar-black-box and its
    headless agent, shared-test): 1 488 files, 19 407 passed, 6 skipped, 1 failed, the facade budget, fixed above
    (11:25 to 11:27, load 3.8 to 17.8, the governance checks running beside it).
  - `test:bun:platform` outside the sandbox: 1 104 passed, 4 failed, all four in `ws-room-exclusive-claim.test.ts`,
    which compared the refusal without its new drop code; fixed, 5 of 5 pass (11:27 to 11:28, load 17.8 to 11.8).
  - `check:repo-style:changed -- origin/main HEAD`: one finding, `hand-over-commands.ts` at 12 runtime exports, fixed by
    the split above; `check-test-structure-coupling.mjs --changed`, `check:test-reachability` and `check:direct-writes`:
    pass (11:25 to 11:33).
- **Lanes** (PostgreSQL API, a fresh database per set, dropped after, ports 18695, 5695 and 5696).
  - Over ws, `ordering-resync`, `ordering-gap-repair`, `seeded-loss-unreceipted-stream`, `lost-stream-start` and
    `buffered-track-drains` passed (`alm_s2_f_b`, 11:34 to 11:36, load 1.4 to 1.3).
  - Over rtc, `ordering-gap-repair`, `lost-stream-start` and `room-rtc-forged-ordered-sequence` passed (`alm_s2_f_c`,
    11:38 to 11:39, load 1.3 to 8.2).
  - Over the strategy, `fallback-within-deadline` and `receipt-exhausted-fallback` passed (`alm_s2_f_d`, 11:41 to 11:42,
    load 2.1 to 1.9).

Final small round (2026-12-03, on `9319bb10d`):

- **A wait remembers only what it waited the whole bound for (S1).** A wait that ran out remembered the highest
  sequence it found pending at any read, so a sequence the WS leg minted 100 ms before the bound was taken as waited
  out and the track's next RTC send admitted without waiting for its report. It now remembers the highest sequence of
  its first read, and its bound runs from its turn rather than its call, so that first read always has the whole
  bound. `accept` no longer writes the last read (N5). Red (the second send went out at once), then green, in
  `al-outbound-shared-ordering-head.test.ts`.
- **The report fences on the floor (S2, ruling 15).** Ruling 15's text is corrected and its option re-decided: a report
  whose sequence the floor waits on commits over the floor alone; one whose sequence the floor dropped writes it back
  unchanged and keeps the sender fence. The review's (a), the floor guard alone, is rejected: two dropped reports
  would both pass it. Two pins, each red under the variant it rules out (a dropped report without the floor guard;
  the floor guard alone), then green. A report also keeps the floor row's longest wait as its expiry, as a mint does.
  At 50 ordered sends a second on IndexedDB, conflicts per 100 sends fell from 56 to 69 (reports) and 13 to 20 (sends)
  to 0, and the send admission p95 from 6.1 to 6.7 ms to 4.9 to 5.0 ms. The benchmark is committed as
  `al-outbound-ordering-report-cost.test.ts`, skipped unless `npm run perf:alm:ordering-report-cost` sets its variable.
  The floor-fence rule lives in `al-outbound-room-sent-floor.ts`, so `al-outbound-admission-mutations.ts` stays at a
  cognitive load of 46 (main 45; the first placement measured 52 and failed the changed-style gate).
- **The WS client plans its tracking through the one module (N1).** Its ack plan is `toALOutboundAckTrackingPlan` over
  its receipt audience, and a send with no repair algorithm plans no repair tracking instead of a disabled one; every
  reader treats the two alike and the WS client has no repair planner. Red (`toStrictEqual`), then green.
- **Limits 6 and 7 (N2, N4).** Limit 6 states the 1 s a room over 256 costs each WS-leg sequence an RTC send follows.
  Limit 7 states that a congested fallback leg waits up to 1 s before its admission's plan refuses it: judging
  congestion before the turn would plan each such send twice.
- **The live-only report names every session it sent nothing (N3).** That fanout runs only without the live notice
  transport, so no other instance sends the copy: an audience session with no socket here is now named dropped,
  beside a failed write and a position past the sequence. With the transport the report still names no drops (limit
  1). Red, then green, in `rallar-server-ws-publication-audience.test.ts`, whose earlier live-only test now feeds a
  live send that reached its sessions (the fixture's own send resolved nobody).
- **Bundles.** The facade measured 345.0 of 346 KiB and the headless agent 448.1 of 449 KiB; no budget changed.
- **Validation** (heavy commands under the heavy-suite lock).
  - `npm run typecheck`: pass, tests typecheck 0 errors (12:23, load 2.6 to 3.8).
  - Focused Vitest outside the sandbox (alm, services, multicast, al-contracts and the `al-*` tests of shared,
    shared-web messages, al-runtime and websocket, shared-server websocket and queue-pubsub, shared-test, both bundle
    boundary tests): 923 files, 13 471 passed, 7 skipped, 0 failed (12:23 to 12:25, load 3.8 to 12.2).
  - `test:bun:platform` outside the sandbox: 1 736 passed, 0 failed (12:27 to 12:29, load 2.9 to 4.2).
  - `check:repo-style:changed -- origin/main HEAD`: one finding, `al-outbound-admission-mutations.ts` at cognitive load
    52, fixed by moving the floor-fence rule (above); `check-test-structure-coupling.mjs --changed`,
    `check:test-reachability` and `check:direct-writes`: pass (12:29 to 12:37, load 4.2 to 2.5).
- **Lane** (PostgreSQL API, fresh database `alm_s2_final`, dropped after, ports 18695, 5695 and 5696): the five
  hand-over cells over `rtc-with-ws-fallback` passed, 3 passed and 4 skipped (12:37 to 12:41, load 2.4 to 2.8).

### Slice 3 as built (2026-12-08)

- **Where the record is made.** Section 8 named the track order and the outside-audience confirmation; neither changed.
  The dequeue already hands its `dropped` sessions to `trackOrder.writeOutsideAudience`, which writes the server's
  outside ACK through `ALReceiptRecord.count` (ruling 5's write). `WsQueueBoxServerDequeueAuthority` now adds to
  `dropped`, for a sent admission only, `readUnroutedFrozenRecipients`: the row's frozen recipients
  (`resolveALFrozenRecipientsOutsideAudience`, origin excluded) that its captured `admittedAudience` leaves out, kept
  only where a new required eligibility filter, `roomAudience`, finds a live session in the room's authorized audience.
  A frozen recipient not connected in the room stays expected (limit 4). A row that needs no frozen audience, carries
  no admitted audience, or is invalidated records nothing.
- **The filter.** `filterRoomAudienceWsSessionIds` (api-v1) reads the room's publication authority, refuses a foreign
  room or an inactive group, and keeps candidates `toAuthorizedRoomAudience` holds with a live session generation. It
  reads before the subscription narrowing, so a session that holds `subscribe` without a live subscription passes it.
- **The report.** `toWsQueueBoxServerOrderingReport` adds every left-out frozen recipient to the audience and names it
  in `droppedPeerIds`, so the RTC origin treats it as one the WS leg sent nothing.
- **One read deadline (review I1).** The durable re-check and the left-out read are independent, so
  `readAudienceAtDequeue` runs them together: the dequeue still settles within `WS_CAPTURED_AUDIENCE_READ_DEADLINE_MS`,
  half the lease that claimed the row. Red (a re-check settling at 4.9 s and a room read that never settles were still
  pending at 5 s), then green.
- **No write beyond ruling 5.** The rows, table and writer are the existing confirmation row; only the dequeue path is
  widened. The registry entry `alm-receipt-record/confirmation-row` names it, with the ruling, and
  `check:direct-writes` reads `+0 -0 ~2`.
- **The receipt end (review I2).** A count that completes the receipt, at the dequeue or at a later subscriber's ACK
  frame, reaches `ALReceiptRecord.end`, which writes the ended head and the `AL_RECEIPT_ENDED` row; before B6 such a
  receipt ended timed-out from the deadline worker. The end is not covered by the confirmation-row exception: it stays
  under R2 and R3. Asked on 2026-12-08 whether B6 receipts may end on the ACK path, the maintainer answered "Approve,
  R2/R3 still govern (Recommended)"; the registry records the ruling.
- **The open item: a dequeue drop of a handed-over send.** Not needed for B6, and it stays open (ruled on 2026-12-09,
  ruling 17, under slice 2's open item: slice 5b reproduces and fixes it). B6 changes no one's
  delivery, only the receipt's record: the left-out recipient was sent nothing at this sequence before the slice as
  well, and an unsubscribed recipient answers a later RTC send `not-subscribed`, as on RTC alone. The open item is no
  worse after the slice, and nothing in B6's acceptance depends on it.
- **The cell.** `hand-over-frozen-unsubscribed`: recipient-b holds `subscribe` without electing. Section 6's row named
  "a frozen recipient without `subscribe`"; the cell stages a grant holder instead, since the sender's grant-narrowed
  freeze takes in only grant holders, so a recipient with no grant is never frozen in. The product path covers both: the
  `roomAudience` filter keeps a connected member with no grant too (`filter-room-audience-ws-session-ids.test.ts`),
  while the lane stages only the grant holder. A probe over RTC reaches
  both, recipient-b answering `not-subscribed`; the publication's RTC leg then drops until it hands over to WS on its
  third `not-ready` attempt. Red with main's product sources (the handle never read `acknowledged`; recipient-b's cue
  wait ran out at 90 s), green on the branch: `acknowledged`, expected two, confirmed the receiver, outside recipient-b,
  attempts `rtc, rtc, ws`. It names principals, so no hosted manifest or principal-less agent run generates it.
- **Bundles.** The facade measured 351.925 KiB (360,371 bytes) of 352.1; no budget changed.
- **Validation** (heavy commands under the heavy-suite lock).
  - Unit tests red first (the outside-audience resolver, the service, the report, the dequeue authority, the api-v1
    filter), then green.
  - Focused Vitest outside the sandbox (shared services, alm, al-contracts, shared-test, rallar-black-box): 994 files,
    13 734 passed, 1 skipped, 0 failed. `test:bun:platform`: 1 755 passed, 0 failed.
  - `npm run typecheck` and `typecheck:tests`: pass, 0 errors.
  - PostgreSQL on fresh databases: `test:optional:postgres` 134 files, 844 passed; medium-scale 2 842 of 2 842.
  - `check:direct-writes` `+0 -0 ~2`, `check:transaction-writes`, changed-range style and coupling,
    `check:test-reachability`, `test:repo-governance` (705 passed), the control-server reload test (39 passed): pass.
  - Lane over `rtc-with-ws-fallback` on the in-memory API: the hand-over family passed on the branch; on main's product
    sources every cell but `hand-over-frozen-unsubscribed` passed, which failed as written red.

### Slice 4 as built (2026-12-08)

- **The stored row (P4).** The outbound row's captured policy records `fallbackCarrier: 'ws' | null`, a required
  field. The multicast manager writes it at admission from the leg's carrier gap: an RTC leg whose gap is `hand-over`
  records `'ws'`, every other leg `null`. The decoder refuses a row without it or with any other value; there is no
  migration and no compatibility read (below).
- **The read.** A new folder, `outbound/fallback-carrier/`, owns the read, the planner that states the carrier and
  the outcome diagnostics, so `admission/` stays at 20 files. `readALOutboundResumedFallbacks` lists the rows that
  record `'ws'` and are neither ended nor superseded, and whose work still runs: a send or admission work row of the
  message is new, retrying or reserved (`readALOutboundWorkingMessages`), or its receipt row is open. A receiptless
  send whose frame went out has nothing left to hand over and is not listed (fix round 1, I1: red first, it read the
  sent row and stated a false `expired`). Each listed row returns its stored envelope with its frozen audience,
  deadline and msgId. The outbound runtime's `watchResumedFallbacks` waits until the page owns the session's durable
  work (`awaitALDurableWorkOwned`, after #1070) and the durable store is ready, reads, and hands the list to its
  watcher. The listing reads every sent row of the namespace and, for each `'ws'` row, the sent message and its
  guards: its cost grows with the retained sent rows and was not measured (M5).
- **The watch.** A lifecycle participant, `resumed-fallback-sends` (order 46), runs at each connect:
  `BrowserRallarMessageDispatch.watchResumedLegs` opens a registry entry for each resumed RTC leg
  (`BrowserRallarDeliveryRegistry.watchResumed`) and watches it as `watchFallback` does a live leg, so D56's triggers
  hand it over inside its deadline. Its WS re-admission is built from the stored envelope. A msgId this page already
  observes (`observes`) keeps its own entry and watch: a reconnect reads the page's own live sends again. `browser-rallar-message-sender.ts` needed no change: the strategy reaches the row
  through the leg's carrier gap.
- **The outcome (ruling 4).** No caller holds a resumed send's handle, so the dispatch writes one
  `resumed-send-outcome` outbound diagnostic (`msgId`, `state`, `atMs`, trace) when its lifecycle ends. No public API
  changed; `shared-web-public-api-snapshots.test.ts` is unchanged.
- **The lane harness lacked the delivery lifecycle.** The first green run of `hand-over-reload` failed as red did:
  the black-box harness's own composition root (`browser-rallar-runtime-composition.ts`) registered the state and
  transport lifecycles only, so a lane page ran neither this slice's participant nor #1070's
  `replaced-connection-deliveries`. It now registers the delivery lifecycle the product facade registers. Red, then
  green, in `browser-rallar-runtime-delivery-lifecycle.test.ts`.
- **The cell.** `hand-over-reload` (two-agent, `rtc-with-ws-fallback`, smoke) sends an ordered stream of two, the
  ordered track rate's shipped burst (a third quick send is refused `ordered-track-rate`), while the receiver holds
  every RTC ACK. The sender reloads; the resumed sends hand over. The receiver reads 1 and 2 once, in order, and reads
  each WS copy refused as a `duplicate` of its RTC arrival, named by that arrival's msgId. The lane carries no result
  across a reload, so the sender cannot name the old msgIds: it reads one `resumed-send-outcome` of `acknowledged`
  and, in one parallel absence window, none of any other terminal state (fix round 1, M1). `alm-reload-pair.ts` needed no change.
- **A refused stored row (ruled: per row).** A sent row of another build, before this slice without
  `fallbackCarrier` or after it with a field the older build does not know, is a corrupt record of its own message
  under the standing rule, amended per row by the #1035 rulings ("No bump; amend the rule"): no compatibility read,
  no schema bump. The work loop logs "ALM work ended on a corrupt record" and drops that claim as non-retryable. The
  resumed listing refuses such a sent or work row alone (`readALAdmissionVerdict`): it skips the row, the runtime
  states it as a `resumed-send-refused` outbound diagnostic (`key`, `reason`, `atMs`), and every other row is still
  listed and watched (red first: the whole read rejected). The browser's expiry sweep
  (`initBrowserALRuntimeExpiryEviction`, every 60 s) reads the expiry index without decoding, so it deletes such a
  row once its creation expiry passes. Both directions, the cluster and the two-tab case are stated under the limits
  page's "Upgrade skew".
- **The hold (fix round 1, I2).** The durable lane of a browser RTC runtime claims nothing until its connect's
  resumed sends have gone to their watcher: `ALHeldDurableWorkOwnership` reads unowned until
  `watchResumedFallbacks` releases it, in a `finally`, so a failed read, an aborted ownership wait or a disposal still
  lets the lane run. A settlement of a resumed send, such as a receipt timer already due at takeover, therefore never
  reaches the registry before its watch exists (red first: the `ack-timeout` claim ran before the watch). The RTC
  runtime's input states the hold (`holdsResumedFallbacks`), true in the browser middleware, whose every composition
  registers the delivery lifecycle. While held, a live durable RTC send of that connect waits for the listing, and
  the lane announces its commits as a non-owner.
- **Not closed here.** A resumed send still has no handle; its end is read only from the diagnostic (ruling 4). A
  receiptless resumed send that the replaced owner's running batch sends after the takeover is watched with nothing
  on this page to end it, and reads `expired` (fix round 2: reproduced by a test, stated on the limits page; closing
  it needs the new owner to learn of a send another page completed). A `local-checkpoint` send with a WS fallback that
  a reload resumed was not listed: the listing read the durable pair only, and no slice of this plan placed it.
  Ruled on 2026-12-09 (ruling 18). Asked (header "T1 checkpoint"): "T1, second question. T1 slice 4 made one case work:
  a durable RTC send, resumed by a reload, can hand over to WS. A `local-checkpoint` send with a WS fallback is not
  covered, because the resumed listing reads only the durable pair. So after a reload, such a send cannot hand over.
  The plan's words: \"no slice of this plan places it.\" What should happen to it?"
  - Options:
    - "Reproduce, build first (Recommended)": A red test first; the listing reads the checkpoint pair too. Cost: one
      more browser slice, with a bundle measure.
    - "State as a limit, close T1": One line on the limits page under D64. Cost: the reload promise holds for durable
      sends only.
    - "Queue as own item, close T1": The readiness plan gains a queue item; T1 closes without it.
  - Answer: "Reproduce, build first (Recommended)".
  - Slice 5c built it ("Slice 5c as built"): a red test first, then the resumed listing reads the checkpoint pair
    too, with a bundle measure.
- **The line backstop after the merge (fix round 2).** Merged with #1115 and #1116, the outbound runtime read 1 206
  lines after the discount and the multicast manager 1 209. The congestion deferral writer left the runtime for
  `outbound/congestion/`, and a carrier gap's handling plan left the manager for
  `compute-rtc-outbound-carrier-availability.ts` (`planRtcCarrierGapHandling`); both are moves with no behaviour
  change, and the changed-style gate passes.
- **Bundles.** Merged with `main` 038349e3c (#1117, #1118), the facade measured 353.741 KiB against main's budget of
  352.6, so its budget is 353.8, and the headless agent 457.434 KiB against main's 456.3, so its budget stays 457.5.
  Fix round 2 merged with `main` cdbbaec88 (#1115, #1116) measured the facade at 353.544 KiB against
  main's budget of 352.6, so its budget is 353.6 (353.559 after the line-backstop moves), and the headless agent at
  457.458 KiB against main's 456.1, so its budget is 457.5. Fix round 1 merged with `main` fe53d5180 measured 353.453 and 457.028 (353.185
  and 456.899 before the resumed-send watch left the outbound runtime for the line backstop; before the fix round:
  352.878 and 456.575 on code equal to `main` de62da324).
- **Validation.** `npm run typecheck` and `typecheck:tests` pass; both Vitest projects (`test:unit:main` showed two
  cell-structure reds, fixed by reading the outcomes from the cell's mark, and 179 unhandled rejections in facade tests,
  fixed in the shared API middleware double); `check:direct-writes` +0 -0 ~0 (a read-only prefix export first read as
  an unregistered row family; the listing now reads the prefix from the sent key builder); the changed-style gate
  (seven findings first: the admission folder's density, the runtime's and the manager's length backstop, the
  registry's load tier, a four-parameter function and a test's untyped policy, all fixed) and the structure-coupling
  check pass; test reachability, repo governance and the control-server reload Bun test pass.
- **Lane** (in-memory API). `hand-over-reload` ran red on main's product code (the sender's `acknowledged` wait timed
  out), then green three times on the final tree. The `rtc-with-ws-fallback` smoke scope passed (3 passed, 4 skipped), and the full scope
  of the six hand-over cells, `delivery-reload` and `durable-takeover` over `ws`, `rtc` and `rtc-with-ws-fallback`
  passed (10 passed, 11 skipped).

### Slice 5 as built (2026-12-09)

No product code changed. Each cell ran over the strategy on the final tree of its recipe before its proof changed;
each passed on `main`'s product code, since slices 1 to 4 built the product.

- **`ordering-gap-repair`.** Over the strategy the receiver is the hop that buffers seq 3, as over `rtc`, so it keeps
  the two release waits (`carrier === 'ws'` alone drops them). The plan's "the track stays on RTC" holds only while
  the release comes before the held frame's third `not-ready` attempt, about 100 ms after the send (D56). One probe
  run released it 58 ms after the send, after one `not-ready` attempt, and the repair the hint dispatched delivered it;
  that run failed at its own probe assertion, so the RTC path is observed, not proven by a green run. A probe that
  forced the hand-over (`carrierFallback.reason` `not-ready`) passed: the WS copy, held until the
  release, states the origin's record (P3), so the server delivers it at once and the receiver releases seq 3 behind
  it all the same. The cell asserts the receiver's order and its release on either path; it does not assert which
  carrier delivered seq 2, which no lane hold can pin, and the green runs kept no artifact that states their path:
  the proof over the strategy is of order across either path.
- **`repair-exhausted`.** A frame held on both carriers reads `submitted` to its deadline (B4, ruling 6), so the
  strategy's half holds the second send on its RTC leg alone (`toRtcHeldSends`, slice 1's helper) once both
  recipients cued the first, sends 3 and 4, observes send 2 `acknowledged` and asserts the matrix cell's outcome
  facts (`handed-to-ws`, `after-admission`, `not-ready`, read by `toAlmCarrierOutcomeFacts`), then lifts the hold.
  Both receivers read the four sends once, in order. The run showed the outcome the matrix states, so
  `EXPECTED_OUTCOMES` did not move. The control-server reload model replays the exhaustion over the carriers
  whose `repair-budget-exhausted` cell is `undelivered`, read from the matrix (today `ws` and `rtc`): over the strategy
  the cell hands over, and the strategy's evidence is the lane's.
- **`fenced-catch-up`.** Over the strategy the receiver refuses the floored copy `not-yet-in-sync`, and the send is
  delivered once after the move; the cell does not assert which carrier delivered it. A first version asserted
  `acknowledged` on the strategy as on `ws`; that wait timed out at 10 s, and the run's log records only the command
  timeout. Read from the code, not shown: `recipient-b` is frozen into the RTC audience and then leaves, so it never
  confirms, and over the strategy that receipt would later run out and hand over as `receipt-exhausted`, an end no cell
  observes. The sender asserts no handle state over the strategy, as over `rtc`, and the receiver's refusal wait
  applies to both RTC carriers.
- **The revoked-publication chain** is pinned by a unit test, not a lane cell:
  `browser-granted-channel.test.ts`, "a receipted publication under rtc-with-ws-fallback whose sender has not read its
  revoke runs out on RTC, hands over to WS and ends on the server's no-publish-grant", which shares its body with the
  peer-addressed case through one `it.each` table. A lane cell cannot stage the chain: the harness's faults are
  outbound only, so no hop can be made to drop the frame unanswered; a lane page reads its own revoke over WS before
  it sends; and a page that has read it refuses at its origin (S3-R8, A7). Extending `granted-rtc-revoked-publisher`
  would therefore pin the origin's refusal, which it already does.
- **The matrix.** Four `unproven` proofs replaced: three by their lane cells, one by the unit test.
  `UNPROVEN_CELLS` reads three, all `left-sender-send` (T6). `EXPECTED_CELL_CARRIERS` names the strategy for the three
  cells. The hosted test withholds the three cells on every carrier, by their own `.carriers`, so no hosted manifest
  moves.
- **Documents.** The limits page (the hand-over Blocker narrowed to slices 5b and 5c, the stall windows a stated limit
  with section 5's limits, the omission Blocker removed, #1006 and #1114 out of the open list), the API reference
  (the hand-over's lifecycle, B4's end, the ordering report and the origin's record in Ordering, its **Limits:**
  paragraph), the addendum (limit 1 beside the dequeuing-instance line, S4-ii amended), the improvement plan (D64,
  D525, D580, D630, F4), the backlog, the readiness plan (T1, T4, item 2, the criteria and milestones) and the lane
  document's three scenario paragraphs.
- **Lane** (in-memory API). The three cells over the strategy (`RALLAR_BLACK_BOX_ALM_ONLY`, full scope) passed three times
  (3 passed, 4 skipped, each run); the whole `rtc-with-ws-fallback` full scope passed once (7 passed, 29.8 min); the
  three cells passed once over `ws` and once over `rtc` (3 passed, 4 skipped, each). Before their proofs changed,
  `ordering-gap-repair` and `fenced-catch-up` ran green over the strategy with their recipes as written for `rtc`, and
  two probes of `ordering-gap-repair` read the carrier path (the RTC one failed at its own probe assertion); `repair-exhausted`'s both-carrier hold was not run over
  the strategy, since `handed-over-send-held-on-ws.test.ts` already pins that it reads `submitted` past the cell's
  10 s window.
- **Not done here.** This file stays: rulings 17 and 18 place slices 5b and 5c before T1 closes. The cancel that lands
  while the carrier admits a send (joined to queue item 2 on 2026-12-02) is not this plan's: it is the readiness
  plan's queue item 40 (controller ruling, 2026-12-09, not put to the maintainer: its own queue item after T1 slice 5c, shown with evidence first).

### Slice 5c as built (2026-12-09)

- **The red tests (ruled 2026-12-09, "Reproduce, build first").** On `main` 2bce325bb a `local-checkpoint` send with
  a WS fallback, admitted to the checkpoint lane, checkpointed and reloaded, was handed to the resumed-send watcher as
  an empty list, and through
  `BrowserRallarMessageDispatch.watchResumedLegs` it never reached WS
  (`al-outbound-resumed-checkpoint-fallbacks.test.ts`, `browser-message-resumed-checkpoint-hand-over.test.ts`). A test
  established, before any product edit, that a restored checkpoint row keeps `policy.fallbackCarrier`: the checkpoint
  pair's own read listed it, so no stored shape changed.
- **One read path.** Each store lane reads its own pair (`ALOutboundStoreLane.readResumedFallbacks`): the durable
  lane's store as before, and the checkpoint lane's after its restore, which a page that took the session's work over
  runs at the takeover, after the lane opened. `ALOutboundResumedFallbackWatch` waits for every lane's readiness, reads
  each lane, states every refused row as `resumed-send-refused` and hands the watcher one list. The read itself is
  `readALOutboundResumedFallbacks`, unchanged, so a receiptless send whose frame went out is not listed (I1) and a
  refused row is skipped alone, for both pairs.
- **The hold for the checkpoint lane.** Red first: in a held runtime the checkpoint lane claimed a restored
  `ack-timeout` row already due before the watch ran, both when the page owned the work from construction and when it
  took it over. The checkpoint lane runs its work from memory in every runtime, so it cannot follow the durable lane's
  held ownership: the hold would keep a page that does not own the work from sending its own checkpointed sends and
  announce its memory commits to another tab. The work loop instead gained a hold (`ALWorkLoop`'s `hold`): while held,
  no batch starts and no engine round asks for one. The watch holds the checkpoint lane while the page owns the work
  and the first watch has not run, and its release wakes the lane. A page that does not own the work runs its live
  checkpointed sends at once; a test pins it.
- **The loss window stays.** A send admitted after the last completed checkpoint is not restored, so a reload loses it
  and it is not listed; a test pins that boundary, so "resumed" means "restored by the checkpoint". No checkpoint
  flush was added.
- **The cell.** `hand-over-reload-checkpoint` is `hand-over-reload` with two unordered `local-checkpoint` sends over
  `rtc-with-ws-fallback`, two-agent (a `local-checkpoint` send carries no sequence, so the receiver reads each send
  once, `count` 2 present and 3 absent, where the durable cell reads the stream in order): the sender resets its storage counters before the stream, reads the interval's
  checkpoint write one interval after it, then reloads, as `checkpoint-recovery` does. Full scope; withheld from hosted
  manifests as the other hand-over cells are.

## 8. Slices, in order, and the files each meets

Every slice works test first, in a draft pull request, with Opus subagents for building and review. Every slice that
changes browser code measures both bundle budgets after merging `main`:

- the facade `browser/rallar.ts` measured 348.250 KiB (356,608 bytes) on slice 1 merged with `main` fb1812882,
  against main's budget of 346.2, so its budget is 348.3, to the tenth `main` now uses (347.12 merged with 34b7e7ed4,
  345.95 with ea5e6e0e2, 345.8 with d3c6abf17, 345.7 with 1d2af9433, 345.6 with 6104ed608, 345.0 with 02e623473, 343.9
  with 9fb620a18, 344.1 with c1f7ff893);
- the headless agent measured 451.677 KiB on the same tree, against main's budget of 449.6, so its budget is 451.7
  (450.005 merged with 34b7e7ed4, 449.03 with ea5e6e0e2, 449.0 with d3c6abf17, 448.7 with 1d2af9433, 448.8 with
  6104ed608, 448.1 with 02e623473, 446.9 with 9fb620a18, 447.2 with c1f7ff893);
- on slice 2 merged with `main` 501f61987 the facade measured 351.068 KiB (359,494 bytes) against main's budget of
  350, so its budget is 351.1, and the headless agent 454.469 KiB against main's 453.3, so its budget is 454.5
  (349.816 and 453.113 merged with 294d3825b).

A slice that crosses a budget raises it to the smallest whole KiB above its measurement, as D714 did.

1. **Slice 1: one track across the hand-over (P3, B3, B5, B4's cell).**
   - Meets the contract and codec: `packages/shared/al-contracts/al-contract.ts` (ordering fields) and its decoder.
   - Meets the browser outbound: `packages/shared/alm/outbound/admission/` (the WS-leg record and carrier prior, the
     shared supersedence row) and `compute-al-ordering-prior-seq-record.ts`.
   - Meets the server: `packages/shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-recipient-copy.ts`,
     and the server's inbound gate through `packages/shared/alm/inbound/` (`computeALOrderingObservation`).
   - Meets the browser messages: `packages/shared-web/browser/messages/` (`browser-message-fallback-controller.ts`,
     `browser-rallar-message-dispatch.ts`, `browser-rallar-delivery-registry.ts`) and
     `packages/shared/resilience/keyed-serial-runs.ts` (its hold bound).
   - Meets the stores: `packages/shared/alm/al-runtime-stores.ts`, the browser composition root
     (`initialise-browser-middleware.ts`) and the store wiring (`browser-al-runtime-stores.ts`,
     `initialise-browser-rtc-runtime.ts`, `create-browser-web-socket-queue-box.ts`).
   - Meets the send path: `al-outbound-message-effects.ts`, `read-al-outbound-send-guards.ts` and the inbound parked
     admission (`al-inbound-message-admission.ts`).
   - Meets the lane: the fault helper and two cells.
   - Conflicts with:
     - #999 (`al-outbound-message-runtime.ts`, `lane/`, `message-end/`);
     - #994 and #997 (`al-inbound-admission-store.ts`);
     - #992, #997 and #999 (`outbound/README.md`).
2. **Slice 2: the report (P1, P2).**
   - Meets the control contract: `al-control.ts`, `al-control-type-ids.ts` and `al-control-value-codec.ts`.
   - Meets the server: `ws-queue-box-server-outbound-planning.ts`, `ws-queue-box-server-dequeue-authority.ts` and
     `ws-queue-box-server-service.ts`.
   - Meets the browser outbound: `admission/sequencing/al-outbound-room-sent-floor.ts`,
     `to-al-outbound-sent-position-priors.ts`, `al-outbound-admission-reads.ts` and
     `control/compute-al-outbound-receipt-admission.ts`, deleting the `admitted`-driven position write.
   - Meets `al-outbound-shared-ordering-head.test.ts`, whose W2 pin turns.
   - Meets the lane: two cells.
   - Conflicts with #994 and #997 (`ws-queue-box-server-service.ts`).
3. **Slice 3: the frozen non-subscriber (B6).**
   - Met (as built; see "Slice 3 as built"): `al-frozen-multicast-audience.ts`,
     `ws-queue-box-server-dequeue-authority.ts`, `ws-queue-box-server-contracts.ts` (the `roomAudience` filter), the
     ordering report (`to-ws-queue-box-server-ordering-report.ts`), and in api-v1 `filter-room-audience-ws-session-ids.ts`
     and `create-api-v1-captured-recipient-eligibility-filters.ts`. The track order and the outside-audience
     confirmation, named here first, did not change.
   - Meets `docs/app-inbox-direct-write-registry.md` (the widened rows) and one cell.
4. **Slice 4: the resumed send (P4, Q4).**
   - Meets the browser messages: `browser-message-fallback-controller.ts`, `browser-rallar-message-dispatch.ts`,
     `browser-rallar-delivery-registry.ts` and `browser-rallar-message-sender.ts`.
   - Meets the stored row: `packages/shared/alm/outbound/admission/al-outbound-admission-validation.ts`.
   - Meets the lane: `alm-reload-pair.ts` and one cell.
   - Conflicts with #999 (`durable-takeover.ts`).
   - #998 and #999 both change `control-generated-alm-reload.test.ts`.
5. **Slice 5: the matrix cells and the documents.**
   - Meets the four cells over the strategy and `alm-carrier-matrix.ts` with its test. #992 changes the matrix.
   - Meets the addendum's S4-ii paragraph, D525's trade, and the D64 and D630 rows.
   - Meets T1 and T4 in the readiness plan, and `docs/rallar-api-reference.md` for the strategy's lifecycle.
   - Does not delete this file: rulings 17 and 18 placed two more slices, 5b and 5c, before T1 closes.
6. **Slice 5b: a dequeue drop of a handed-over send (ruling 17).**
   - A red test on `main` first: a send handed from RTC to WS whose dequeue drops one recipient, then the next RTC send
     on the track, which that recipient must not read as a gap.
   - Meets `packages/shared/alm/outbound/admission/`, after R7 and #1124.
   - Underway on branch `claude/alm-rtc-connection` (2026-12-19), after R7 (#1133) and #1124 merged. The same pull
     request repairs a failed local RTC offer, which no slice owned (readiness plan, G2's `hand-over-mid-stream` note).
   - As built (the ruling's "separate 'dropped' note", section 7, under ruling 17):
     - The note: `toALOutboundDroppedPositionKey` in the shared head's namespace, one row per (track, recipient,
       handed-over sequence), holding the prior that sequence stated for the recipient (`{ priorSeq }`, 0 allowed;
       `sequencing/al-outbound-dropped-positions.ts`). Only an ordering report writes it, for each audience member it
       names dropped whose sequence stated a prior below it, in the same sender- or floor-fenced commit as its
       sent-position rows, never moved once written, with the track's expiry (`set-dropped-position`).
     - The reader: an RTC send on a shared head reads its own pair's row through the track's notes (one list read per
       track, beside the head's position and floor reads), so a recipient recorded at a dropped sequence reads at what
       that sequence stated, chain by chain. An expired or never-written note reads as before 5b.
     - The wait: the recording carrier's end of the hand-over adds the sequence to the room floor in its commit
       (`toALOutboundHandOverFloorMutation`, review fix: an RTC send admitted between the hand-over and the WS leg's
       admission did not wait), and the WS leg's first admission finds it there (the head is left where the recording
       carrier put it); an end retained as work after a conflict adds nothing, and the WS leg's admission adds it then.
       So every later RTC send of the track waits up to `AL_ORDERING_REPORT_WAIT_MS` (1 s) for the report. A report
       later than that, lost or absent ends the wait at the timeout; that send then reads every recipient at least at
       the pending sequence. That is new for a hand-over: before 5b a hand-over never wrote the floor, so the send read
       each recipient at its own record, and `d` at the sequence. Now a recipient outside the frozen audience, such as
       a later joiner, reads at least the sequence too, and holds behind it up to D713's bound.
     - Not changed: the WS leg's word to the server already reads each WS copy's own origin record, so it names `d` at
       its real prior without the note (pinned by a test).
     - Stated limits: the notes are never pruned; each lives with the track's expiry, at least 1 h on the durable
       pair, and every RTC send of the track lists them all (one list read). Measured on fake-indexeddb, an RTC
       send's admission took p50 about 3 to 4 ms with 0 or 10 notes on its track, 7 ms with 100 and 55 ms with 500, at 22
       to 24 store reads a send whatever the count. The chain walk steps only down, so it ends whatever the notes
       hold.
     - The late RTC copy (risk 1, ruled 2026-12-19): the RTC end of the hand-over stamps `mayHoldPeerIds` on the ended
       sent row (`computeALOutboundHandOverHolders`): each recorded recipient a claimed or sent send serves, or that
       answered the receipt. A send the page completed unsent after its in-memory hand-over mark
       (`ALOutboundSendControls.recordUnsentHandedOverSend`) or that no carrier claimed counts for none; the end
       commit completes each unclaimed send under its read's guard. The report notes no stamped recipient, and none at
       all when the row holds no stamp. A field on the existing sent row, no new row kind, under the AppInbox approval
       of the same day.
     - Proven against the real receiver (`al-outbound-hand-over-late-rtc-copy.test.ts`): RTC sent 2 toward `d`, the
       WS server drops `d`, arrival 1, 3, 2 delivers [1, 2, 3]; RTC never sent 2, `d` gets [1, 3]. The 5b tests'
       handed-over sends are now ones RTC never sent (the channel answers `closed`): before, RTC really sent them, so
       those tests asserted the late-copy case the ruling removes.
     - Measured on fake-indexeddb: a hand-over's end read with one send row takes 2 more store operations (9.1 against
       7.15), about 0.05 to 0.3 ms; a report naming drops takes 1 more (11 against 10), within noise.
     - Left over: a recipient RTC reached whose copy is then lost for good stalls as on `main` until D713's bound or
       resync; an end that read a claim in flight, or another tab's claim, counts it as reached.
     - Recorded as D1118.
7. **Slice 5c: a `local-checkpoint` send resumed after a reload (ruling 18).**
   - A red test first: a `local-checkpoint` send with a WS fallback that a reload resumed is listed and hands over.
   - Met (as built; see "Slice 5c as built"): `outbound/fallback-carrier/` (the resumed listing reads every lane),
     `outbound/lane/` (each lane reads its own pair) and `work/al-work-loop.ts` (the hold); measured both bundle
     budgets.
   - The pull request that closes T1 deletes this file: 5b is built (#1204), and both of its questions are ruled.

Slices 1 and 2 both meet `packages/shared/alm/outbound/admission/`, so they run one after the other. Slices 3 and 4 touch
disjoint files and can run beside 2 once their conflicting pull requests have merged.
