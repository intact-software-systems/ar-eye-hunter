# ALM ordered delivery, slice 3: the design of the one report

Written 2026-12-20 on `main` at `e8f7246718`. This is the design that `plans/active/alm-ordered-delivery.md` asks for
before slice 3 ("one report", its mechanisms M3 and M8) gets any code. It holds no product code and approves none.
Every file and line below is at `e8f7246718`.

**Status: designed, not built; kept until an app sends ordered messages between pages (D1130).** The maintainer
ruled on 2026-12-20, on the first question of section 9: "Build nothing now (Recommended)". D1130 records how the
question was shown, which differed from section 9's wording. Questions Q2 to Q5 of section 9 are not asked. The pull
request that builds slice 3, or that drops it for good, deletes this file.

Words used here. A _conversation_ is one ordered track: one sender session, one `orderingKey`, one epoch. _Hop order_
is the ordering an `orderingKey` asks for. The _pair_ is the two controls a receiver sends for a gap today, the gap
NACK and the `missing-seq` repair request. The _origin_ is the page that sent a message.

## 1. What opens this work

Said by the maintainer in person on 2026-12-20, relayed by the coordinating session: "I think we should do slice 3.
regarding slice 6, Missing messages over websockets is a bit hypothetical right?" The coordinating session answered
that slice 6 is largely hypothetical, pointed out that slice 3 as scoped runs between pages over RTC, the path paused
that day, so it would be groundwork with no shipped caller, and asked whether to record "slice 3 stays open and is
next, slice 6 is paused". The answer: "Yes."

So the maintainer chose slice 3 knowing it has no shipped caller. This design does not reopen that. It says what the
code shows, which costs were not known when the choice was made, and how small the slice can be.

The same day the maintainer paused the pull requests on the browser hop-order send path (#1211, #1212, #1214, #1215,
#1216): "Pause these, close the PRs when we have the useful code in main, if anything." And earlier: "Hop order is
counter-intuitive and how does it help any app?" That is recorded as D1129 (#1217).

The governing statement of 2026-12-20 holds for every line here: "This is not something any application or framework
can promise: "the message gets there in under 10 seconds". It is impossible. It is a best-effort promise." No claim
below is a time promise. A wait is a setting the page's timers keep as best they can; a figure is a measurement.

## 2. Who the one report serves

**In short: nobody that ships today.** The report as the plan scopes it, "between pages over RTC"
(`plans/active/alm-ordered-delivery.md:569-570`), replaces controls that run only in the test lanes. The one shipped
path that uses those controls is a page answering the server over WebSocket, and the report does not touch it.

| Path                                                             | Ships today?                    | Uses the pair and the ordered ACK today?                  | Would the RTC report change it? |
| ---------------------------------------------------------------- | ------------------------------- | --------------------------------------------------------- | ------------------------------- |
| Server sends an ordered track, a page receives it over WS        | Yes, two tracks                 | Yes: the pair to the server; an ACK for one of the tracks | No                              |
| Page sends hop order to pages over RTC, direct or through relays | No: lanes, tests, the black box | Yes                                                       | Yes                             |
| Page sends hop order through the WS server                       | No: lanes and tests             | Yes, answered by the server                               | No                              |
| Ordered `rtc-with-ws-fallback` room send                         | No: lanes and tests             | Yes, on both legs                                         | Its RTC leg only                |
| Unordered messages between pages over RTC, relayed or not        | Yes                             | No: they have no sequence                                 | No                              |

The facts behind each row:

- **Only the server sends hop order to pages, on two tracks.** Relic round transitions:
  `packages/relic-hunters/server/compute-relic-game-publications.ts:223-227` sets `orderingKey`, `epoch` and `seq`;
  the row asks a receipt (`:110`, `ack: 'receiver'`) and is a WS outbox row (`:134`). Client state-sync events:
  `packages/shared-server/rallar-system/state-sync/state-sync-entry-computation.ts:185-187`, sent with `ack: 'none'`
  (`:117`). Group state-sync deltas carry no ordering key (`:182-184`). The server's other `orderingKey` rows
  (topology, timers, triggers, the presence summary) are `APP_OUTBOX` work rows with no targets and never reach a page
  (for example `packages/shared/queuebox/GroupPresenceSummaryEntryContract.ts:73`, `:110`).
- **A Relic round track is at most two messages long.** Its key names the game (`packages/relic-hunters/src/model.ts:388-389`),
  its epoch is the round, and its `seq` is 1 or 2 (`compute-relic-game-publications.ts:224-226`). A cumulative report
  has nothing to add up there.
- **No browser app and no shared browser code sends hop order.** `packages/shared-web/browser` only offers the option
  (`messages/rallar-message-contracts.ts:154`, `:169`) and passes it on (`browser-rallar-message-sender.ts:771-772`);
  nothing inside calls it with a key. `apps/relic-hunters-v1` only reads the key
  (`src/game/subscribe-relic-round-transitions.ts:45`, `:57`). D836 already recorded that no game sends a hop-ordered
  room send from a browser (`docs/decisions/alm/d682-d851.md:5029-5031`).
- **On the shipped path a page answers the server over WS, unsigned.** The page's WS receiver is built with
  `carrier: 'ws'`, `orderingObserver: 'addressed'` and `receiptProofs: { kind: 'carrier-authenticated' }`
  (`packages/shared/services/ws-queue-box-client-service.ts:305-307`), and its controls go into the page's WS outbox
  (`:311-313`, `:333-334`). Only `rtc` signs (`packages/shared/alm/inbound/receipt-proof/is-al-inbound-recipient-receipt.ts:75-78`).
  The server takes them in `acceptControlMessage`
  (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts:362-378`) and serves the
  repair from its own outbound store (`packages/shared/alm/outbound/al-outbound-repair-admission.ts:116-180`).
- **Unordered RTC traffic, which does ship, has no gap and no sequence.** A gap NACK needs an ordering gap
  (`packages/shared/al-contracts/al-policy.ts:657`), and a message without key and sequence has no track
  (`packages/shared/al-contracts/al-runtime.ts:85-94`).
- **"Replaces" does not mean "deletes".** The same three control types stay in use after slice 3: the pair and the
  ACK on WS toward the server, and the ACK, the `retransmit` repair request and the other NACKs for unordered RTC
  traffic. The report is a fourth control beside them. **Hop order then has two repair protocols, the pair on WS and
  the report on RTC**, until the WS server speaks the report too. That is slice 6, which is paused and which needs the
  maintainer's word on the server's writes.

## 3. What was measured

Unit level, on memory and IndexedDB, with the repository's own fixtures and constructors; no lane was run. The scratch
test is kept outside the repository; its source is in the pull request.

**M-1. Each held message asks again.** One sender, sequence 1 to 22, sequence 2 lost, nothing repairs, stretch 1 (asks
at 0, 1 and 3 s, give-up at 7 s). Counted: the controls the receiving session hands on, by type. The same counts on
`ws` and `rtc`, memory and IndexedDB, with and without receipts:

| When                                            | gap NACK | `missing-seq` repair request | ACK |
| ----------------------------------------------- | -------- | ---------------------------- | --- |
| While the 20 later messages arrive              | 20       | 20                           | 0   |
| The ask at 1 s                                  | 1        | 1                            | 0   |
| The ask at 3 s                                  | 1        | 1                            | 0   |
| Total until the give-up                         | 22       | 22                           | 0   |
| With receipts: at the release after the give-up | 0        | 0                            | 20  |

So a message held behind a gap that is already open sends its own pair: the arrival's plan asks whenever its copy
sees a gap (`al-policy.ts:657-664`), whatever the conversation's record already holds. Each of the 20 is request
number 1 (`packages/shared/alm/inbound/al-inbound-effect-intent.ts:204`) and names its own message, so the sender
builds 20 separate repair hints (`packages/shared/alm/outbound/to-al-outbound-effect-id.ts:116-125`) for one resend
attempt, which is keyed by receiver, track, sequence and number (`:127-146`).

**M-2. The repair request adds writes and no work.** Read from the code, not run: the pair of one ask builds one hint,
"written once and absorbed the second time" (`packages/shared/alm/outbound/control/to-al-outbound-control-repair-hint.ts:9`).
Each control still commits its own transaction at the sender, the server included
(`packages/shared/alm/outbound/control/al-outbound-control-admission.ts:239-251`), with a history row (`:382-389`).

**M-3. Sizes**, built with `newALNackControlMessage`, `newALRepairControlMessage` and `newALAckControlMessage`, UUID
ids, a room-default key, real ES256 proofs; the report is a candidate object with the fields of section 6 in the same
envelope. Bytes of the whole envelope as JSON:

| Control                        | Unsigned | Signed |
| ------------------------------ | -------- | ------ |
| gap NACK                       | 1,243    | 1,421  |
| `missing-seq` repair request   | 1,090    | never  |
| ACK `delivered`                | 995      | 1,173  |
| the report (candidate payload) | 1,429    | 1,607  |

**M-4. The case of M-1 with receipts, signed as over RTC, by arithmetic from M-1 and M-3.**

| Design                                                                   | Controls                  | Bytes  |
| ------------------------------------------------------------------------ | ------------------------- | ------ |
| Today                                                                    | 22 pairs and 20 ACKs: 64  | 78,702 |
| Today's controls, asking once per gap (section 4, step A)                | 3 pairs and 20 ACKs: 26   | 30,993 |
| The report for gaps, ACKs kept (step B1): opening, two asks, the skip    | 4 reports and 20 ACKs: 24 | 29,888 |
| The report for gaps and confirmations (step B2): those four, the release | 5 reports: 5              | 8,035  |

**Not measured:** how often a gap opens on the shipped WS path (D1129 records that a WebSocket loses and reorders
nothing within a connection); anything in a real browser or over a real link; CPU; the traffic baseline of slice 1,
item 3, which does not exist (`performance-observations/` holds no ALM figures); the effect on live game updates.

## 4. What can be built, smallest first

How much to build was the first question for the maintainer (section 9, Q1), answered "Build nothing now
(Recommended)" (D1130). What follows is kept as designed.

**Step A, "ask once per gap", on today's controls. No wire change.** A message that arrives behind a gap sends no
pair when that gap already asks over the same carrier and has a scheduled ask still ahead. Browser receivers only.

- This is the behaviour of the closed pull request #1172 ("a receiver reports a gap once, by one gap NACK", D1101,
  which exists only on that closed branch), ruled on 2026-12-11 "One report per gap (Recommended)". The plan replaced
  #1172 and says it does not land (`alm-ordered-delivery.md:3-5`). Step A is the same aim on the record slice 2
  built, not that code. #1172's findings carry over as conditions: an arrival over another carrier asks, because only
  the carrier that revealed a gap asks for it (`packages/shared/alm/inbound/session-conversation/compute-al-session-conversation.ts:328`);
  and its tests `lost-repair-frame-stream.test.ts` and the fixture `lost-repair-frame-link.ts` are the ones to carry.
- An arrival that takes over a gap nothing asks for still asks. The ruling "Yes, 6 asks for 4" is built on that
  arrival's own gap NACK: without one the gap's "gaps ask nothing and only give up"
  (`packages/shared/alm/inbound/session-conversation/to-al-inbound-armed-session-read.ts:19`, `:44-50`).
- It is built where the session sends, not in the shared plan (`al-policy.ts:631`), which the WS server also runs.
- **What it costs.** Today the next arrival repeats an ask that was lost on the way; with step A the next ask is the
  scheduled one. And every scheduled ask names the message that revealed the gap
  (`packages/shared/alm/inbound/gap-renewal/al-inbound-gap-ask.ts:117-124`), which the sender reads before it answers
  (`al-outbound-repair-admission.ts:169-180`); once that message has ended at the sender, the later asks get nothing,
  where today a later arrival names a live one. Neither is measured.
- **What it gives the shipped path.** Little. A Relic round track never holds more than one message behind a gap, so
  nothing changes for Relic. Only client state-sync events gain, and only when two or more queue behind a gap on a
  WebSocket. In M-1 it takes 44 gap controls to 6.
- The server's code and rows are untouched. It receives fewer of the controls it already accepts and so commits fewer
  of the rows it already writes; no row, kind or path is added.

**Step B1, the report for gaps, between pages over RTC. A wire change.** The report replaces the pair. (Since
D1494 a page sends no `before-entry` NACK, which this design also replaced; the passages on it below are of before
that.) The per-message ACK stays as it is. Sections 5 to 7 design it.

**Step B2, the report also confirms deliveries.** The plan's M3 in full: the ACK of a hop-ordered message goes too.
It saves the most traffic (M-4) and costs the most: it reverses a ruled relay fix, refuses a preview receipt kind and
needs three more answers (5.3, 5.5, Q3 to Q5).

**Step C, the report toward the WS server. Not designed here, not built.** It is slice 6's, paused, and it changes
what the server's transport admission path receives and writes (section 8).

**What should not be built, whatever the scope:**

- The report on WS, and any stored "holding" at the server (step C).
- A report for unordered messages. They have no sequence to add up.
- The sender's word for what it no longer has (M5) and the longer keeping of messages (M4). They are slice 4, paused.
- A second copy of the gap rule. The report is computed from the conversation record slice 2 built, by one pure
  function beside `computeALSessionDue` (`compute-al-session-conversation.ts:210`).

**Where this departs from the plan's own wording of M3 and M8**, each a proposal of the plan, not a ruling:

- M3 says the report "names the page life it speaks for". Here it names the life of the receiver's record (5.4), so a
  `local-inbox` page that reloads still speaks for the messages it kept.
- M3 says it "replaces" the pair and the confirmations. It replaces them between pages over RTC only (section 2), and
  in step B1 the confirmations stay.
- M8 says a report goes "after a short delay or with a message already going out". Neither is designed: no report
  waits on a timer (Q3 asks about the delay for step B2), and none rides on another message, because a receiver of a
  one-way conversation sends nothing to ride on and no shipped conversation is two-way.

## 5. The five things the plan says the design must settle

### 5.1 Which room a conversation belongs to

**Today.** A conversation is keyed by key, sender and epoch, with no room (`al-runtime.ts:143-145`). The sender numbers
one sequence per such key (`packages/shared/alm/outbound/admission/sequencing/compute-al-outbound-sequence-mint.ts:38-45`).
A room send without an explicit key gets the room's own key (`packages/shared/al-contracts/al-contract.ts:373`), so
only an explicit key can span two rooms. A copy does carry its room (`al-contract.ts:44-48`, `:67`), but the
receiver's record does not keep it (`packages/shared/alm/inbound/session-conversation/al-session-conversation.ts:46-50`),
and a skip told to the app names no room
(`packages/shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts:26-35`).

**Why the report needs one.** A report speaks for a conversation, not for one message, so it cannot borrow a room
from the message a gap NACK names. The origin finds the receiver's signing key through the room
(`packages/shared/multicast/receipt-proof/create-rtc-recipient-authentication.ts:27-31`), and a relay finds the way up
to the origin through the room's layout (`packages/shared/multicast/resolve-rtc-upstream-peer-id.ts:172-183`).

**Design. One conversation, one room**, as section 1 of the plan already defines a conversation ("one sender session,
one room, one `orderingKey`").

- The receiver stores the room of the first copy in the conversation's record, in the write that creates the record.
  No added read or write. A later copy of that conversation that names another room is refused and told nothing; if
  that leaves a gap, the gap is given up and told like any other.
- The sender refuses, at the call, an RTC room send whose explicit key it already used for another room in this page
  life. This follows the ruling of 2026-12-19, "Refuse room sends (Recommended)", and reuses its page memory
  (`packages/shared-web/browser/messages/browser-ordered-track-storage.ts:25-37`, 256 conversations), with the limits
  that memory already states: a reload or a second tab starts empty. Decided in this design, not asked.
- The track key does not change. The WS server's rows are keyed by it
  (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts:65`, `:94`), and nothing here
  touches them. A server-sent conversation with no room (a state-sync event goes to a principal) stores "no room" and
  never sends a report, because it never arrives over RTC.

### 5.2 Who confirms a WS copy in a mixed `rtc-with-ws-fallback` range

**Today.** The fallback moves a whole message to WS, with its frozen audience
(`packages/shared-web/browser/messages/browser-message-fallback-controller.ts:78-94`). The WS server confirms and
repairs the copies it sent: it counts the ACKs and sends the origin its aggregate receipt
(`ws-queue-box-server-receipt-aggregation.ts:362-378`, `packages/shared/al-contracts/al-control.ts:116-127`). The
receiver's lanes of both carriers share one store, so the record is one
(`packages/shared/alm/inbound/session-conversation/al-session-conversation-read.ts:97-99`); only the carrier that
revealed a gap asks for it, and either carrier's lane may skip it (`compute-al-session-conversation.ts:214`, `:328`).

**Design. The server keeps confirming and repairing what it sent; nothing changes on WS.**

- A copy that arrived over WS is ACKed over WS, as today. A gap revealed by a WS copy is asked of the server with the
  pair, as today, by the WS lane, which has no way over RTC (`ws-queue-box-client-service.ts:323`).
- The report is sent by the RTC lane. Its "missing" lists only gaps an RTC copy revealed, so a gap is never asked of
  the origin and of the server at once. Its "holding" lists every held message that may be listed (section 6), whichever
  carrier brought it.
- In step B2 the origin counts a receiver confirmed for a message when either the server's receipt or the receiver's
  own report says so; the confirmed set is a set, so two words count once.
- A receiver with no RTC way to the origin sends no report.

### 5.3 `hop` and `subtree` receipts

**Today.** They are a preview, out of reach of the browser's send option (`al-contract.ts:141`;
`packages/shared/al-contracts/normalize-al-qos-policy.ts:480-490`), and no application code asks for them; `hop` is only the policy's fallback ack for an at-least-once message
(`normalize-al-qos-policy.ts:324`); a message is at-least-once only by stating a delivery, which then states its ack
(`:241-252`). Under
them a receiver behind a relay gets no gap repair, by D706 and the ruling of D1126, F1h: "Keep D706 and state the
limit (Recommended)" (`docs/decisions/alm/d962-onwards.md:6424-6430`). Three gates hold that closed
(`packages/shared/alm/inbound/control/al-inbound-control-admission.ts:446-450`,
`packages/shared/alm/outbound/control/validate-al-outbound-relayed-nack.ts:27-47`,
`is-al-inbound-recipient-receipt.ts:43-54`).

**Design, step B1. The ruled limit stays as it is.** The three gates judge one message each, so the report
passes them through the message each missing range names (section 6): a range revealed under `hop` or `subtree` is not
listed, and a relay forwards a report under the same checks as a gap NACK for that message. Nothing is refused and nothing
new is asked.

**Design, step B2.** There the report is the receiver's own word about delivery, end to end, and a `hop` receipt
wants the next peer's word, which a relay that keeps no order cannot give cumulatively. The design refuses, at the
call, a hop-ordered RTC room send that asks a `hop` or `subtree` receipt. That turns the ruled, stated limit into a
refusal and deletes D706's three gates for hop order, so it is Q4.

### 5.4 What a reload does to a report

**Today.** A volatile page forgets its conversations when it closes; a `local-inbox` page keeps them
(`packages/shared/alm/inbound/lane/resolve-al-inbound-store-durability.ts:8-14`;
`packages/shared-web/browser/al-runtime/browser-al-runtime-stores.ts:255-277`). No control names a page life: none
sets the envelope's session id (`packages/shared/alm/inbound/prepare-al-inbound-commit-bundle.ts:242-247`), and
nothing at the origin orders two controls of one receiver.

**Design. The report names the life of the receiver's record, not of the page.**

- The record gets a `life`: a random id and the instant it was made, written once in the write that creates the
  record. A `local-inbox` record survives a reload, so its life does too, and the held messages it reports are still
  held. A volatile record dies with the page, so the next page starts a new life. A record dropped at the
  256-conversation cap or as unreadable starts a new life the same way.
- Each report carries a number that lives in the record and grows in every commit that writes the record, so it
  adds no write. A report drawn by a repeated copy carries the current number and writes nothing.
- The origin keeps, per conversation and receiver, the newest report: it replaces what it holds only on a
  higher number of the same life, or on a life made later. A report with the same number is a repeat and changes
  nothing in what the origin holds from the record. Step B2's delivery bounds, which come from the delivery-progress row and not from the record, are merged by
  taking the highest, never replaced. A new life voids the old life's
  "holding": those copies are gone, so the origin may resend them.
- A message the new life entered above is one it was never owed. The report shows it below the position and outside
  this life, and the origin counts the receiver out for that message, as a `before-entry` NACK does today
  (`al-policy.ts:649-655`; `packages/shared/alm/delivery/is-al-outside-audience-nack-reason.ts:8-12`). This answers
  the plan's note for slice 3 on a NACK before the conversation's entry: the report says it, under D530's rule.
- An old report replayed later, by anyone, loses to the newer life or number. The instant is the receiver's own
  clock; a receiver whose clock steps back across a reload can have its new life ignored until the origin's row ends.
  Two tabs of one login are a takeover, as the plan states, and are two lives. Stated, not measured.

### 5.5 What a relay's receipt row lives on

**Today.** For a receipted message a relay that forwards holds a pending row. It completes when the relay is ready
and every child confirmed, then sends one closing ACK up
(`packages/shared/alm/inbound/transition-al-pending-ack.ts:205-207`;
`packages/shared/alm/inbound/admission/compute-al-inbound-admission.ts:429-443`). The relay's own forward row waits
for the child's ACK and gives up after three windows of 2 s (`normalize-al-qos-policy.ts:326`, `:332`;
`al-outbound-repair-admission.ts:269-307`). Both rows live on the per-message ACK of the receivers below. The row
also carries ruled behaviour: it follows a resend that arrives through a new parent
(`computeReparentingCopyChanges` in `packages/shared/alm/inbound/admission/compute-al-inbound-duplicate-changes.ts`) and
it is widened or opened for a child placed late (`toLatePlacedHopsChanges`), the fix ruled in D1126, F1r and F2: "Fix at
the relay (Recommended)", and extended by D1161 to a counted leaf and to a new parent's copy.

**Design, step B1. The row lives on what it lives on today.** The ACK stays, so the relay's rows, the ruled fix and
#1200's retry schedule are untouched. A relay passes a report toward the origin as it passes a gap NACK today,
by the message the report's first missing range names, rewriting only who it is from and to and lowering the hop
count, which lie outside the signature. A report with no missing range, one that only says "holding" or "skipped",
is passed up the way an unheld gap NACK is today: to the one upstream peer toward the origin over the accepted
layouts in which the sender is this relay's child, and to none when no layout answers or they disagree
(`resolve-rtc-upstream-peer-id.ts:117-138`, reached through `:172-183`). No message is read on that path, so no
receipt-kind check applies there; the ranges it carries already leave out `hop` and `subtree` messages (section 6).

**Design, step B2. The row would live on nothing, and the design does not choose that without the maintainer.** If
the ACK of a hop-ordered message goes, a relay's rows for it never complete: each forward row would run its three
windows and end as exhausted. Two ways out, both with a cost, are Q5:

- _The relay keeps no receipt row for a hop-ordered message_, and treats it as it treats an unreceipted one today
  (`al-policy.ts:607-612`; `packages/shared/alm/outbound/tracking/to-al-outbound-tracking-plans.ts:16-18`). Lost with
  the row: the second try toward a child that answered "not yet in sync", the ruled fix for a child placed late, and
  a resend that arrives through a new parent after a reshape, which the unreceipted rule drops because it forwards
  only a copy "from the peer the message first arrived from" (`compute-al-inbound-duplicate-changes.ts:109-110`,
  `:125`).
- _The relay keeps its rows and completes them from the reports it passes._ It then has to read each report and find
  its rows by conversation and sequence, an index a relay does not have today.

## 6. The report

A new control, `al.control.report.v1`, from a receiving page to the origin of one conversation, over RTC.

| Field               | Meaning                                                                                             |
| ------------------- | --------------------------------------------------------------------------------------------------- |
| origin, receiver    | The conversation's sender and the session the report speaks for.                                    |
| from, to, hops left | The link it travels now; a relay rewrites them; outside the signature.                              |
| room, key, epoch    | The conversation, with the room of 5.1.                                                             |
| life, number        | 5.4.                                                                                                |
| position            | Every sequence sent to this receiver up to here is delivered, handed to the app's lane, or skipped. |
| skipped             | The ranges this life gave up or could not deliver, with the reason the app was told. The newest 8.  |
| holding             | Ranges above the position that the receiver has stored.                                             |
| missing             | Ranges sent to this receiver that it lacks and still waits for, revealed over RTC: the ask.         |
| request number      | Which ask this is for the missing ranges, as the gap NACK numbers it today.                         |
| observed at, proof  | The receiver's clock, and its signature over everything but the link fields.                        |

Step B2 adds "delivered from" and "delivered through": within these bounds every sequence not listed as skipped was
handed to the app and its delivery recorded. Delivery progress is a row of its own today, read into the rule as
`completedThrough` (`compute-al-session-conversation.ts:155-172`); the report would read it the same way.

Rules:

- **Computed, not kept.** One pure function turns the record into the report's content. The record gains the room,
  the life, the report number and the short list of skipped ranges, each written by a commit that already writes the
  record. No timer and no row is added at the receiver.
- **Signed by the receiver, checked against the room's current key** for it (5.1). A report is signed whenever the
  receiver's key for the room signs. When the signature cannot be made, today's rule stays
  (`is-al-inbound-recipient-receipt.ts:56-63`): the report is left out, unless every listed range is of unreceipted
  messages and it goes to a direct neighbour, which takes it unsigned, as an ask only.
- **The origin answers a report as it answers a gap NACK today**, per missing sequence and never outside the audience
  it froze for that sequence (D1118; `packages/shared/multicast/publication/compute-rtc-repair-target-admission.ts:43-46`).
  The request budget and the hop limit carry over unchanged.
- **"Holding" never confirms.** It stops the origin's resends of those messages. It does not change the receipt: a
  held message's receipt still ends by its retry count, as today, because that count is one per message for all
  receivers (`packages/shared/alm/outbound/attempt-deadline/compute-al-outbound-attempt-deadline.ts:23-29`). The plan's "a send handle
  that does not say `failed` while the receiver holds the message" needs a count per receiver, which is slice 4's
  (M4), paused. In step B1 the confirmation is still the ACK.
- **Each missing range names the message that revealed it**, which the gap already stores
  (`al-session-conversation.ts:23-34`). Every check and route a gap NACK passes today reads one named message, at
  the relay (`al-inbound-control-admission.ts:260-321`) and at the origin (`al-outbound-repair-admission.ts:169-180`; `al-outbound-control-admission.ts:329-341`);
  a report is routed, gated and answered by those messages in the same places. Receipt kinds are set per message, so
  every range, missing, holding or skipped, is listed only for messages whose receipt is not `hop` or `subtree`
  (5.3); the receiver knows the kind from the stored copy, or for a gap from the copy that revealed it.
- **Step B2 only, never a false confirmation.** Only "delivered from … through" confirms. When the list of skipped
  ranges is full, "delivered from" moves up past the range that is dropped, so the report says nothing about it; that
  message's receipt then runs out at the sender. A receipted message froze the receiver's key when it was sent
  (`packages/shared/alm/outbound/control/read-al-outbound-recipient-proof.ts:115`); a report confirms it only when
  the room's current key is the same one.

**When a report is sent (M8).**

- At once when a gap opens, in the commit that stores the gap.
- At each ask the gap already schedules.
- In the commit of a skip.
- Whenever a copy arrives that the record already has or has passed: the last report may be lost, and a held message
  that is sent again draws "holding".
- Step B2 only: in the commit that records a delivery, once no other message of the conversation waits to be
  delivered, so a release of 20 held messages ends in one report (Q3).
- Never otherwise.

**What it replaces between pages over RTC, for hop-ordered messages.** Step B1: the gap NACK, the `missing-seq`
repair request and the `before-entry` NACK. Step B2: the ACK as well. Every other NACK reason (`not-yet-in-sync`,
`not-subscribed`, `expired`, `overloaded`, `held-by-other`, `resync-required`; `al-policy.ts:640-670`) and the
`retransmit` repair request stay as they are. The receipt's retry count stays the end of a message; changing that is
slice 4.

**At the origin.** One new row per conversation and receiver in the page's own outbound store, beside the
sent-position row, which holds one number
(`packages/shared/alm/outbound/admission/decode-al-outbound-track-position-row.ts:8-17`). It is browser-local storage,
as D1126 states for the relay's rows (`d962-onwards.md:6587-6590`).

**Decided in this design, not asked:** the list of 8 skipped ranges; the record's life taken from the receiver's
clock; one key, one room (5.1); a report for a repeated copy reusing the current number.

## 7. The wire: old and new pages in one room

There is no migration, no window in which both are spoken, and no legacy kept.

- **A new control id.** An old page refuses `al.control.report.v1` as `unsupported`
  (`packages/shared/alm/inbound/read-al-inbound-message-authorization.ts:80`; `al-control.ts:264-265`). Over RTC the
  sender of a refused frame is told nothing (`packages/shared/services/web-rtc-rx-streamer-service.ts:250-251`).
- **The old controls keep their ids**, because WS and unordered RTC traffic still use them. So a new page refuses
  them by content, over RTC, for a hop-ordered message: a gap NACK and a `missing-seq` repair request, which name
  their ordering key; and a `before-entry` NACK, which names no ordering. The origin reads the named message's stored row for every
  control (`packages/shared/alm/outbound/control/al-outbound-control-admission.ts:335-336`), and that row keeps its
  track key (`packages/shared/alm/outbound/admission/al-outbound-admission-validation.ts:42`) but not whether the
  order is hop or edge. So the refusal needs that fact added to the row, or the fuller read that today only a relayed
  gap NACK or an unreceipted send pays (`al-outbound-control-admission.ts:337-339`). In step B2 the ACK too, the same
  way.
- **What a mixed room sees, for hop order over RTC only:** between an old and a new page, and between two new pages
  with an old relay on the way, no gap is repaired; a gap ends in the receiver's give-up and the app is told the
  skip. In step B2 no ordered receipt completes between them either, and such a send ends `receipt-exhausted`.
  Nothing is delivered wrongly or twice. It lasts until the old tabs reload; the page-reload signal exists
  (`packages/shared-web/browser/page-reload/browser-page-reload.ts:62-70`). This is the cost the limits page states
  for the NACK's last version change (`docs/rallar-alm-limits.md:592`).
- **What a mixed room does not see:** every WS path, every unordered message and every edge-ordered stream work as
  before. No shipped app sends hop order over RTC (section 2), so no shipped app meets the mixed window.
- **Stored state, which does reach shipped apps.** The receiver's conversation record gains required fields, and a
  record of the previous build lacks them. With no migration, the path ruled on 2026-12-18 applies as built: "Drop it
  and tell the app (Recommended)". Each `local-inbox` conversation stored by the previous build is dropped at its
  next message, and its held copies with it. The app is told `conversation-broken` for the sequences the drop may
  have cost it, and nothing when the page held none and the next message is the next in order
  (`al-session-conversation.ts:149-153`). This reaches WS conversations too, because every page keeps the same record,
  and it happens the other way round in a rollback or in an old tab that takes over. A volatile conversation does not outlive the reload anyway. The schema id is not changed: that would
  empty the whole ALM database, unsent durable messages included, and tell nobody
  (`docs/rallar-alm-limits.md:652`). How many pages hold a `local-inbox` ordered conversation at an upgrade: not
  measured.

## 8. The server and AppInbox

**Steps A, B1 and B2 write nothing outside AppInbox and add no server write.** The report travels between pages over
RTC and never reaches the server; its new state is browser-local. Step A changes only which controls a page sends:
the server gets fewer gap NACKs and repair requests of the kinds it already admits, and so commits fewer of the rows
it already writes on its transport admission path. No row, kind or path is added or widened. It is named here so the
maintainer hears it before any code, in Q1.

**Step C is held, and nothing here is designed around a yes.** If it is ever wanted, the question must be put in the
form the rule requires: "This writes outside AppInbox", departing from "AppInbox is mandatory for every incoming
database mutation", with the rows (the server's stored report per conversation and receiver, and its receipt record),
the path (the WS server's transport admission store), and the AppInbox cost, which is not measured.

## 9. Questions for the maintainer

Q1 is answered: "Build nothing now (Recommended)", on a card worded by the coordinating session, not as below
(D1130 has the wording shown). Q2 to Q5 are not asked and stay here for the day slice 3 reopens. Each is worded to be
answered without this document. Q2 is asked if Q1 picks a report; Q3 to Q5
only for the larger one.

**Q1. How much of slice 3 to build.**

"Slice 3, 'one report'. You chose it knowing no shipped app would use it yet; this is only about how much of it to
build. What the code shows: today only the server sends ordered messages to pages, over WebSocket (Relic's round
changes and state-sync events). Between pages over RTC only the test lanes do. Three things you were not told when you chose. One: the report would not replace today's repair controls, because WebSocket and unordered messages keep
using them, so ordered messages would have two repair protocols, the old one on WebSocket and the report on RTC,
until the paused WebSocket slice. Two: after the upgrade, a page that kept an ordered conversation in storage drops it, and
its app is told the conversation broke wherever that may have cost messages. Three: if the report also carries delivery confirmations, relays lose a fix you
ruled earlier ('Fix at the relay') and a preview receipt kind must be refused. How much should be built?"

1. **The report for gaps only (Recommended).** One signed report replaces the two controls a page sends for a
   missing message, and tells the sender which later messages the page is holding and which it skipped. Delivery
   confirmations stay as they are, so relays and receipts are untouched; a held message's receipt still ends as today
   until the paused sender slice. A wire change between pages over RTC: until
   old tabs reload, ordered messages between old and new tabs get no gap repair, and the app is told the skip.
   Measured (unit level, one message lost, 20 behind it, with receipts): 24 controls and about 30 kB, against 64 and
   about 79 kB today. Nothing in a browser is measured.
2. **The report for gaps and confirmations.** The plan's version in full. The fewest controls, and three more
   decisions for you: relays, the preview receipts, and when a sender hears of a delivery.
   Measured (same case): 5 controls and about 8 kB. Nothing in a browser is measured.
3. **No report; today's controls ask once per gap.** No wire change. A page stops asking again for every message held
   behind a gap. This is what the closed pull request #1172 did; it loses the repeat that today covers a lost first
   ask, and later asks name the first message, which the sender may already have ended. The server's code is untouched and it receives fewer of the controls it already handles.
   Measured (same case): 26 controls and about 31 kB. On the shipped WebSocket path it changes nothing for Relic and
   little for state-sync; how often a gap opens there is not measured.
4. **Build nothing now.** Keep this design until an app sends ordered messages between pages.
   Not measured.

**Q2. What a sender sees for a message a receiver skipped.**

"A receiver gives up on a missing ordered message and tells its app 'skipped'. What should the sender's handle for
that message show? Today the sender is told nothing at the give-up. If its resend arrives afterwards, the receiver
answers as if it had never been meant to get the message, the sender counts that receiver out, and the handle can end
'acknowledged' although one receiver skipped the message."

1. **Failed, with a reason of its own that names the receivers (Recommended).** The handle ends `failed`, "skipped by
   a receiver", when the receiver's report arrives. A new public reason on the handle.
   Not measured.
2. **Acknowledged, with the skipping receivers listed.** The handle ends `acknowledged` once all others confirmed; the
   skippers appear in a list beside it. Closest to today; an app that reads only the state sees success.
   Not measured.
3. **Keep today's behaviour.** The receiver is counted out without a word of why. No new public reason.
   Not measured.

**Q3. When a sender learns of a normal delivery** (only for the larger report).

"With the larger report a receiving page no longer confirms each ordered message on its own. When should it tell the
sender that messages arrived and nothing is missing? The plan proposed 'up to 200 ms late'. An ordered conversation
is limited to 2 messages a second, so at that rate messages are 500 ms apart and a 200 ms wait would group almost
nothing, while adding a timer and a storage write for each wait."

1. **With the delivery, once nothing else is waiting (Recommended).** No timer and no added write. One report per
   message in a steady flow; one report for a whole burst. The sender hears as early as today.
   Not measured; the grouping follows from the 2-a-second limit.
2. **Up to 200 ms later, as the plan proposed.** Groups messages only when they come as a burst. The sender hears
   later by up to that setting, as the page's timers keep it.
   Not measured.
3. **Up to 1 s later.** Groups two or three messages in a steady flow. The sender hears correspondingly later, and
   its 2 s retry comes closer.
   Not measured.

**Q4. Ordered sends with per-relay receipts** (only for the larger report).

"There are two preview receipt kinds where each relay, not the final receiver, confirms a message ('hop' and
'subtree'). An app cannot ask for them through the normal send option, and nothing shipped uses them. Under them a
receiver behind a relay gets no repair of an ordered gap; you ruled that a stated limit ('Keep D706 and state the
limit'). The larger report is the final receiver's own word, so it does not fit them. What should an ordered send
over RTC that asks for one do?"

1. **Refuse the send (Recommended).** Ordered sends over RTC take the normal receipts only. This turns your stated
   limit into a refusal, and the three checks behind the limit can be deleted for ordered messages. Unordered sends
   keep both kinds.
   Not measured.
2. **Keep per-message confirmations for these two kinds.** Nothing is refused; the old confirmations stay in the RTC
   code beside the report, with the stated limit.
   Not measured.
3. **Make the report work for them too.** The receiver behind a relay would get repair. It reopens your ruling and
   needs its own design.
   Not measured.

**Q5. Relays, when ordered messages are no longer confirmed one by one** (only for the larger report).

"A relay keeps a small record per message it forwards with a receipt, and that record is completed by the
confirmations of the receivers below it. You ruled a fix on that record ('Fix at the relay'): it lets a receiver
placed below the relay late still get the message and the sender its receipt. With the larger report those
per-message confirmations stop for ordered messages. What should a relay do?"

1. **Keep the record; the relay reads the reports it passes (Recommended).** Your fix stays. The relay must look into
   each report and find its records by conversation and number, which needs an index it does not have today.
   Not measured.
2. **Drop the record for ordered messages.** The relay only forwards. Simplest, and it removes your fix for ordered
   messages: a receiver placed late, one that was not ready, and a resend that arrives through a new parent after
   the tree changed are no longer covered by the relay; the receiver's own gap report or give-up covers them.
   Not measured.
3. **Choose the smaller report instead.** Confirmations stay per message and this question goes away.
   Not measured.

## 10. How it would be proven

As the plan's section 7 orders it: the pure function first, then the runtime on memory and IndexedDB, then the RTC
chain, then browsers. Nothing here has been run beyond section 3.

- **Step A.** Red first: "a message held behind a gap that already asks sends nothing", on both carriers and both
  storages, with the counts of M-1 as the failing figures; then, each as its own test, the cases that must still ask:
  an arrival over the other carrier, an arrival that takes over an unasked gap, and a first ask lost on the way.
  #1172's stream test and link fixture are carried.
- **Steps B1 and B2.** The report's content as a pure function over the record, checked by the model of slice 1.
  Each rule of section 6 gets a deliberate break that a committed test catches: a held message confirmed, an old
  life's report taken over a newer one, a gap revealed over WS listed as missing, an unsigned report taken as more
  than an ask, a report forwarded under a `hop` receipt. The mixed-version refusals of section 7 get one test each
  way, an old relay between two new pages included. The upgrade's `conversation-broken` gets a test on a record of
  the previous shape. The full-scope lane over `rtc` and `rtc-with-ws-fallback` is asked for before it is run.
- **Slice 3's traffic limit**, for the plan's section 8: per conversation and receiver, one report per gap opening,
  scheduled ask, skip and repeated copy, and none otherwise (step B2: and one per delivery commit that leaves nothing
  waiting); checked by M-1's counts as a committed test.
- **Not proof:** the sizes and counts of section 3 say nothing about a browser, a real link or a loaded machine.

## 11. Risks and what is open

- **Two protocols for one job** (section 2), on a path nothing ships on. The standing constraints warn against
  duplication; it is in Q1's wording for that reason.
- **The report leans on paused work.** The origin can answer a report only while it still has the message: about 8 s
  with receipts (`packages/shared/alm/outbound/README.md:2047-2049`), the message's lifetime without. Keeping
  messages longer is slice 4. Until then a report can ask for what the origin no longer has, and the receiver's own
  give-up ends the wait, as today. The same pause means "holding" can only stretch a receipt's wait, not a message's
  life.
- **Step B2 reverses or tightens two rulings** (5.3, 5.5) and needs a read at the origin that is not there today
  (section 7).
- **The upgrade tells `conversation-broken`** for every stored ordered conversation of the previous build, shipped
  apps included (section 7).
- **A stuck listener still stops its lane** (the ruled limit O4). A report that waits behind it is not sent.
- **Open, not to be asked unless slice 3 reopens:** whether a skip told to the app should name its room, which the record of 5.1 would allow.

## 12. What the plan needs, by the answer to Q1

Option 4 of section 9 ("Build nothing now", shown first on the card, D1130) was picked, and this pull request makes
its edit. The others are kept for the day slice 3 reopens:

- **Option 1 or 2.** The slice 3 line under "Later" names what was built; section 4's "What goes away" says the pair
  goes between pages over RTC only, and the confirmations only under option 2; M3 and M8 take the wording of section
  4 here; section 9's wire risk takes section 7.
- **Option 3.** Slice 3 is recorded as ending at "ask once per gap"; M3 stays unbuilt, and section 4's "What goes
  away" and section 8's Done say so.
- **Option 4.** Slice 3 is recorded as designed and waiting, with D1129's condition for reopening.
