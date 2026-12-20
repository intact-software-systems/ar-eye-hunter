# ALM ordered delivery, slice 3: the design of the one report

Written 2026-12-20 on `main` at `e8f7246718`. This is the design that `plans/active/alm-ordered-delivery.md` asks for
before slice 3 ("one report", its mechanisms M3 and M8) gets any code. It holds no product code and approves none.
Every file and line below is at `e8f7246718`. The pull request that builds or drops slice 3 deletes this file.

Words used here. A _conversation_ is one ordered track: one sender session, one `orderingKey`, one epoch. _Hop order_
is the ordering an `orderingKey` asks for. The _pair_ is the two controls a receiver sends for a gap today, the gap
NACK and the `missing-seq` repair request. The _origin_ is the page that sent a message.

## 1. What opens this work

Said by the maintainer in person on 2026-12-20, relayed by the coordinating session: "I think we should do slice 3.
regarding slice 6, Missing messages over websockets is a bit hypothetical right?" The coordinating session answered
that slice 6 is largely hypothetical, pointed out that slice 3 as scoped runs between pages over RTC, the path paused
that day, so it would be groundwork with no shipped caller, and asked whether to record "slice 3 stays open and is
next, slice 6 is paused". The answer: "Yes."

The same day the maintainer paused the pull requests on the browser hop-order send path (#1211, #1212, #1214, #1215,
#1216): "Pause these, close the PRs when we have the useful code in main, if anything." And earlier: "Hop order is
counter-intuitive and how does it help any app?" That is recorded as D1129 in draft pull request #1217.

The governing statement of 2026-12-20 holds for every line here: "This is not something any application or framework
can promise: "the message gets there in under 10 seconds". It is impossible. It is a best-effort promise." No claim
below is a time promise. A wait is a setting the page's timers keep as best they can; a figure is a measurement.

## 2. Who the one report serves

**In short: nobody that ships today.** The report as the plan scopes it, "between pages over RTC"
(`plans/active/alm-ordered-delivery.md:569`), replaces controls that run only in the test lanes. The one shipped path
that uses those controls is a page answering the server over WebSocket, and the report does not touch it.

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
- **A Relic round track is two messages long.** Its key is the round, its epoch the round number, its `seq` 1 or 2
  (`compute-relic-game-publications.ts:224-226`). A cumulative report has nothing to add up there.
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
  (`packages/shared/al-contracts/al-runtime.ts:85-94`). Its receipts are per-message ACKs, which a cumulative report
  cannot replace.
- **"Replaces" does not mean "deletes".** The same three control types stay in use after slice 3: the pair and the
  ACK on WS toward the server, and the ACK, the `retransmit` repair request and the non-gap NACKs for unordered RTC
  traffic. The report is a fourth control beside them, and hop order then has two repair protocols, one per carrier,
  until the WS server speaks the report too. That is slice 6, which is paused and which needs the maintainer's word on
  the server's writes.

## 3. What was measured

Unit level, on memory and IndexedDB, with the repository's own fixtures and constructors; no lane was run. The scratch
test is kept outside the repository and is in the pull request's body.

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
sees a gap (`al-policy.ts:657-664`), whatever the conversation's record already holds. Each of the 20 names its own
message, so the sender builds 20 separate repair hints for the one missing message
(`packages/shared/alm/outbound/control/to-al-outbound-effect-id.ts:116-125`). This is the shipped WS path too: the
receiving code is the same.

**M-2. The repair request adds writes and no work.** Read from the code, not run: the pair of one ask builds one hint,
"written once and absorbed the second time" (`packages/shared/alm/outbound/control/to-al-outbound-control-repair-hint.ts:9`).
Each control still commits its own transaction at the sender, the server included, with a history row
(`packages/shared/alm/outbound/control/al-outbound-control-admission.ts:239-251`).

**M-3. Sizes**, built with `newALNackControlMessage`, `newALRepairControlMessage` and `newALAckControlMessage`, UUID
ids, a room-default key, real ES256 proofs; the report is a candidate object with the fields of section 6 in the same
envelope. Bytes of the whole envelope as JSON:

| Control                        | Unsigned | Signed |
| ------------------------------ | -------- | ------ |
| gap NACK                       | 1,243    | 1,421  |
| `missing-seq` repair request   | 1,090    | never  |
| ACK `delivered`                | 995      | 1,173  |
| the report (candidate payload) | 1,429    | 1,607  |

**M-4. The case of M-1 with receipts, in bytes.** Today: 64 controls, 71,226 bytes unsigned (WS), 78,702 signed (RTC).
With "ask once per gap" (section 4, step A) and today's controls: 3 pairs and 20 ACKs, 26,899 bytes unsigned. With the
report: 4 controls (the opening, two asks, one after the release), 5,716 bytes unsigned, 6,428 signed.

**Not measured:** how often a gap opens on the shipped WS path; anything in a real browser or over a real link; CPU;
the traffic baseline of slice 1, item 3, which does not exist (the plan's box for it is unchecked, and
`performance-observations/` holds no ALM figures); the effect of any of this on live game updates.

## 4. What to build, smallest first

The scope is the first question for the maintainer (section 9, Q1). The design offers three steps. Each stands alone.

**Step A, "ask once per gap". No wire change. It serves the shipped path.** A message that arrives behind a gap the
conversation already holds sends nothing; the gap's own asks, which the record already schedules
(`packages/shared/alm/inbound/session-conversation/al-session-conversation.ts:185-199`), are the only asks. Browser
receivers only, both carriers. In M-1 it takes 44 gap controls to 6. The rulings of slice 2 stay as they are: the gap
of a message without repair still takes the ask of the first "repair" message held above it. The server's code and
rows are untouched. It receives fewer of the controls it already accepts, so it commits fewer of the rows it already
writes; no new row, kind or path. This is M8's "nothing when nothing changed", applied to today's controls.

Step A also drops nothing a sender relies on, as far as the code shows: the sender charges the 20 hints of M-1 as one
attempt on one sequence (`packages/shared/alm/outbound/al-outbound-repair-retransmission.ts:195-202`), so 19 of them
ask for a resend already asked for. To be proven red-first before it is built: that no cell or test depends on a
later arrival's ask reaching a peer the first ask could not.

**Step B, the report between pages over RTC. A wire change. No shipped caller.** Sections 5 to 8 design it.

**Step C, the report toward the WS server. Not designed here, not built.** It is slice 6's, paused, and it changes
what the server's transport admission path receives and writes (section 8).

**What should not be built, whatever the scope:**

- The report on WS, and any stored "holding" at the server (step C).
- A report for unordered messages. They have no sequence to add up.
- A report that rides on a message already going out (part of M8). A receiver of a one-way conversation sends nothing
  to ride on, and no shipped conversation is two-way.
- The sender's word for what it no longer has (M5) and the longer keeping of messages (M4). They are slice 4, paused.
- A second copy of the gap rule. The report is computed from the conversation record slice 2 built, by one pure
  function beside `computeALSessionDue`
  (`packages/shared/alm/inbound/session-conversation/compute-al-session-conversation.ts:210`).

## 5. The five things the plan says the design must settle

### 5.1 Which room a conversation belongs to

**Today.** A conversation is keyed by key, sender and epoch, with no room (`al-runtime.ts:143-145`). The sender numbers
one sequence per such key (`packages/shared/alm/outbound/admission/sequencing/compute-al-outbound-sequence-mint.ts:38-45`).
A room send without an explicit key gets the room's own key (`packages/shared/al-contracts/al-contract.ts:373`), so
only an explicit key can span two rooms. A copy does carry its room (`al-contract.ts:44-48`, `:67`), but the
receiver's record does not keep it (`al-session-conversation.ts:46-50`), and a skip told to the app names no room
(`packages/shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts:38-47`).

**Why the report needs one.** A report speaks for many messages at once, so it cannot borrow a room from the one
message a gap NACK names. It needs the room for two things: the origin finds the receiver's signing key through the
room (`packages/shared-web/browser/multicast/receipt-proof/create-rtc-recipient-authentication.ts:27-31`), and a relay
finds the way up to the origin through the room's layout
(`packages/shared-web/browser/multicast/resolve-rtc-upstream-peer-id.ts:172-183`).

**Design.** One conversation, one room, as section 1 of the plan already words the product.

- The receiver stores the room of the first copy in the conversation's record, in the write that creates the record.
  No added read or write. A later copy of the same conversation that names another room is refused as the page
  refuses any copy it cannot place, and told nothing.
- The sender refuses, at the call, an RTC room send whose explicit key it already used for another room in this page
  life. This reuses the page memory that already fixes a conversation's stored or unstored setting
  (`packages/shared-web/browser/messages/browser-ordered-track-storage.ts:25-37`, 256 conversations, page memory only),
  with the limits that memory already states: a reload or a second tab starts empty.
- The track key does not change. The WS server's rows are keyed by it
  (`packages/shared/services/ws-queue-box-server/ws-queue-box-server-track-order.ts:65`, `:94`), and nothing here
  touches them. A server-sent conversation with no room (a state-sync event goes to a principal, not a room) stores
  "no room" and never sends a report, because it never arrives over RTC.
- Whether a skip told to the app should name its room is not part of this slice; the record would make it free.

The refusal at the sender is Q4.

### 5.2 Who confirms a WS copy in a mixed `rtc-with-ws-fallback` range

**Today.** The fallback moves a whole message to WS, with its frozen audience
(`packages/shared-web/browser/messages/browser-message-fallback-controller.ts:78-94`). The WS server confirms and
repairs the copies it sent: it counts the ACKs and sends the origin its aggregate receipt
(`ws-queue-box-server-receipt-aggregation.ts:362-378`, `packages/shared/al-contracts/al-control.ts:116-127`). The
receiver has one record for both carriers
(`packages/shared-web/browser/al-runtime/browser-al-runtime-stores.ts:108-114`), only the carrier that revealed a gap
asks for it, and either carrier's lane may skip it (`compute-al-session-conversation.ts:214`, `:328`).

**Design. The server keeps confirming what it sent; nothing changes on WS.**

- A copy that arrived over WS is ACKed over WS, as today. A gap revealed by a WS copy is asked of the server with the
  pair, as today.
- The report goes over RTC only and speaks for the whole conversation, whichever carrier brought a message, because
  the record is one. The origin counts a receiver confirmed for a message when either the server's receipt or the
  receiver's own report says so; the confirmed set is a set, so two words count once.
- "Holding" in a report stops the origin's own resends of a message that reached the receiver over WS as well.
- A receiver with no RTC way to the origin sends no report; its WS copies are confirmed by the server alone.

### 5.3 `hop` and `subtree` receipts

**Today.** They are a preview, out of reach of the browser's send option (`al-contract.ts:141`;
`packages/shared/alm/normalize-al-qos-policy.ts:480-490`), and no code outside tests asks for them. Under them a
receiver behind a relay gets no gap repair, by D706 and the ruling of D1126, F1h: "Keep D706 and state the limit
(Recommended)" (`docs/decisions/alm/d962-onwards.md:6424-6430`). Three gates hold that closed
(`packages/shared/alm/inbound/control/al-inbound-control-admission.ts:446-450`,
`packages/shared/alm/outbound/control/validate-al-outbound-relayed-nack.ts:27-47`,
`is-al-inbound-recipient-receipt.ts:43-54`).

**Design. A hop-ordered room send over RTC that asks a `hop` or `subtree` receipt is refused at the call.** The report
is the receiver's own signed word to the origin, end to end. A `hop` receipt wants the next peer's word about one
message, and a relay keeps no order, so it has no cumulative word to give. Keeping today's controls alive on RTC for
that one unshipped combination would keep the whole pair in the RTC code that the report is meant to replace. Refusing
it lets that code, and the three gates, be deleted. Unordered sends keep `hop` and `subtree` exactly as they are. This
is Q5.

### 5.4 What a reload does to a report

**Today.** A volatile page forgets its conversations when it closes; a `local-inbox` page keeps them
(`packages/shared/alm/inbound/lane/resolve-al-inbound-store-durability.ts:8-14`;
`browser-al-runtime-stores.ts:255-277`). No control names a page life: none sets the envelope's session id
(`packages/shared/alm/inbound/prepare-al-inbound-commit-bundle.ts:242-247`), and the origin has no guard against an
older control arriving late.

**Design. The report names the life of the receiver's record, not of the page.**

- The record gets a `life`: a random id and the instant it was made, written once in the write that creates the
  record. A `local-inbox` record survives a reload, so its life does too, and the held messages it reports are really
  still held. A volatile record dies with the page, so the next page starts a new life. A record dropped at the
  256-conversation cap or as unreadable starts a new life the same way.
- Each report carries a number that only grows within a life.
- The origin keeps, per conversation and receiver, the newest report: it takes a report of the same life with a
  higher number, or of a life made later, and ignores every other one. A new life voids the old life's "holding":
  those copies are gone, so the origin may resend them.
- What an old life confirmed stays confirmed. A message the old life neither confirmed nor reported, and that the new
  life entered above, is one the new life was never owed: the report shows it below the position and outside what
  the life delivered, and the origin counts the receiver out for that message, as a `before-entry` NACK does today
  (`al-policy.ts:649-655`; `packages/shared/alm/delivery/is-al-outside-audience-nack-reason.ts:8-12`). This answers
  the plan's note for slice 3 on a NACK before the conversation's entry: the report says it.
- An old report replayed later, by anyone, loses to the newer life or number. The instant is the receiver's own clock;
  a receiver whose clock steps back across a reload can have its new life ignored until the old one's row ends. Stated,
  not measured.

### 5.5 What a relay's receipt row lives on

**Today.** For a receipted message a relay that forwards holds a pending row. It completes when the relay is ready
and every child confirmed, then sends one closing ACK up (`packages/shared/alm/transition-al-pending-ack.ts:205-207`;
`packages/shared/alm/inbound/admission/compute-al-inbound-admission.ts:429-446`). The relay's own forward row waits for
the child's ACK and gives up after three windows of 2 s (`normalize-al-qos-policy.ts:326`, `:332`;
`al-outbound-repair-admission.ts:269-307`). Both rows live on the per-message ACK of the receivers below. For an
unreceipted message a relay opens neither row (`al-policy.ts:607-612`;
`packages/shared/alm/outbound/tracking/to-al-outbound-tracking-plans.ts:16-18`): it forwards once, passes a gap NACK
up by the layout, and forwards the parent's resend again
(`packages/shared/alm/inbound/admission/compute-al-inbound-duplicate-changes.ts:116-127`).

**Design. For a hop-ordered message the relay keeps no receipt row. It lives on nothing.** If the per-message ACK
stopped and the rows stayed, each forward row would run to its three windows and end as exhausted for every ordered
message through a relay. So:

- A relay treats a hop-ordered receipted message as it treats an unreceipted one today: it forwards it, opens no
  pending row and tracks no receipt. This is the plan's M4 in its relay half, "answers for nobody".
- A relay passes a report toward the origin by the room's layout, rewriting only who it is from and to and lowering
  the hop count, which lie outside the signature, as it passes a gap NACK today. It does not read it.
- A relay forwards the origin's resend down each time, by the rule unreceipted copies already follow.
- What is lost: the relay's own second try toward a child that answered "not yet in sync" exists only with a receipt
  row. Such a child now shows the loss as a gap and reports it, or, if nothing follows, is covered by the origin's own
  receipt wait. How often that case occurs: not measured.

## 6. The report

A new control, `al.control.report.v1`, from a receiving page to the origin of one conversation, over RTC.

| Field                             | Meaning                                                                                                    |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| origin, receiver                  | The conversation's sender and the session the report speaks for.                                           |
| from, to, hops left               | The link it travels now; a relay rewrites them; outside the signature.                                     |
| room, key, epoch                  | The conversation, with the room of 5.1.                                                                    |
| life, number                      | 5.4.                                                                                                       |
| position                          | Every sequence sent to this receiver up to here is delivered, handed to the app's lane, or skipped.        |
| delivered from, delivered through | Within these bounds, every sequence not listed as skipped was handed to the app and its delivery recorded. |
| skipped, with the reason told     | The ranges this life gave up or could not deliver, as the app was told them. At most 8, the newest kept.   |
| holding                           | Ranges above the position that the receiver has stored.                                                    |
| missing                           | Ranges sent to this receiver that it does not have and still waits for: the ask.                           |
| observed at, proof                | The receiver's clock, and its signature over everything but the link fields.                               |

Rules:

- **Never a false confirmation.** Only "delivered from … through" confirms a receipt. When the list of skipped ranges
  is full, "delivered from" moves up past the range that is dropped, so the report then says nothing about it instead
  of something wrong. "Holding" never confirms; it only stops resends and keeps the sender's handle from saying
  `failed` while the receiver has the message, which the plan's product statement asks for.
- **Signed by the receiver, checked against the room's current key** for it (5.1). A receipted message froze the
  receiver's key when it was sent
  (`packages/shared/alm/outbound/control/read-al-outbound-recipient-proof.ts:115`); a report confirms that message
  only when the two keys are the same. A room with no key for the receiver, or a receiver that cannot sign, sends and
  counts nothing: there is no unsigned report.
- **The origin answers a report as it answers a gap NACK today**, per missing sequence and never outside the audience
  it froze for that sequence (D1118;
  `packages/shared-web/browser/multicast/compute-rtc-repair-target-admission.ts:43-46`). The request budget and the
  hop limit carry over from the gap NACK unchanged.
- **Computed, not kept.** One pure function turns the record into the report's content. The record gains the room,
  the life, the report number, the short list of skipped ranges and "delivered from", each written by a commit that
  already writes the record.

**When a report is sent (M8).**

- At once when a gap opens, in the commit that stores the gap.
- At each ask the gap already schedules. With stretch 1 that is 1 s and 3 s after the opening.
- In the commit that records a delivery, once no other message of the conversation waits to be delivered. A release
  of 20 held messages then ends in one report, not 20.
- In the commit of a skip.
- Whenever a copy arrives that the record already has or has passed: the last report may be lost.
- Never otherwise. No timer and no stored row is added for reports. Whether a delivery's report should wait is Q2.

**What it replaces between pages over RTC, for hop-ordered messages:** the gap NACK, the `missing-seq` repair request,
the ACK, and the `before-entry` NACK. The receipt's retry count stays the end of a message for now; changing that is
slice 4.

**At the origin.** One new row per conversation and receiver in the page's own outbound store, beside the
sent-position row, which holds one number and has no room for more
(`packages/shared/alm/outbound/admission/sequencing/decode-al-outbound-track-position-row.ts:8-17`). It is
browser-local storage, IndexedDB, as D1126 states for the relay's rows (`d962-onwards.md:6587-6590`).

## 7. The wire: old and new pages in one room

There is no migration, no window in which both are spoken, and no legacy kept.

- **A new control id.** An old page refuses `al.control.report.v1` as `unsupported`
  (`al-control.ts:264-265`). Over RTC the sender of a refused frame is told nothing; the refusal is a local diagnostic
  (`packages/shared/services/web-rtc-rx-streamer-service.ts:240-243`).
- **The old controls keep their ids**, because WS and unordered RTC traffic still use them. So a new page refuses them
  by content: over RTC, for a hop-ordered message, a gap NACK, a `missing-seq` repair request, a `before-entry` NACK
  and an ACK are refused `unsupported`.
- **What a mixed room sees, for hop order over RTC only:** between an old and a new page no gap is repaired and no
  ordered receipt completes, in either direction. A receipted ordered send between them ends `receipt-exhausted`; a
  gap ends in the receiver's give-up and the app is told the skip. Nothing is delivered wrongly or twice. It lasts
  until the old tab reloads; the page-reload signal exists
  (`packages/shared-web/browser/page-reload/browser-page-reload.ts:62-70`). This is the same cost the limits page
  states for the NACK's last version change (`docs/rallar-alm-limits.md:592`).
- **What a mixed room does not see:** every WS path, every unordered message and every edge-ordered stream work as
  before. No shipped app sends hop order over RTC (section 2), so no shipped app is exposed to the mixed window.
- **Stored state.** The receiver's conversation record gains required fields, and a record of the previous build
  lacks them. With no migration there are two honest choices, and both reach shipped apps, because every page keeps
  the same store: change the store's schema id, which empties the page's ALM database once at the upgrade, as earlier
  schema changes did (`docs/rallar-alm-limits.md:652`); or leave the id and let each old `local-inbox` record be
  dropped as unreadable and told `conversation-broken`. The design takes the schema id: one clean cut, nothing told
  falsely. A `local-inbox` page then loses the messages it had stored and not delivered at the moment of the upgrade.
  How many pages hold such messages at an upgrade: not measured.

## 8. The server and AppInbox

**Steps A and B write nothing outside AppInbox and add no server write.** Step B's controls travel between pages over
RTC and never reach the server; its new state is browser-local. Step A changes only which controls a page sends: the
server gets fewer gap NACKs and repair requests of the kinds it already admits, and so commits fewer of the rows it
already writes on its transport admission path. No row, kind or path is added or widened. It is named here so the
maintainer hears it before any code, in Q1.

**Step C is held, and nothing here is designed around a yes.** If it is ever wanted, the question must be put in the
form the rule requires: "This writes outside AppInbox", departing from "AppInbox is mandatory for every incoming
database mutation", with the rows (the server's stored report per conversation and receiver, and its receipt record),
the path (the WS server's transport admission store), and the AppInbox cost, which is not measured.

## 9. Questions for the maintainer

One at a time, in this order. Each is worded to be answered without this document.

**Q1. How much of slice 3 to build.**

"Slice 3, 'one report'. I checked who it would serve. Today only the server sends ordered messages to pages, over
WebSocket: Relic's round changes (two messages per round) and state-sync events. No app sends ordered messages
between pages over RTC; only the test lanes do. The report, as planned, runs between pages over RTC, so it would serve
no shipped path, and it would sit beside today's controls, which WebSocket and unordered messages keep using. I also
measured something that does touch the shipped path: when one ordered message is lost and 20 more arrive behind it,
the page sends 44 repair controls where 6 would do, because every held message asks again. What should slice 3
build?"

1. **Ask once per gap, and stop there (Recommended).** A page asks for a missing message when the gap opens and at
   its two scheduled retries, not once more for every message held behind it. No wire change, nothing for old and new
   pages to disagree on. The server's code is untouched; it receives fewer of the controls it already handles. The
   report stays a design until an app sends ordered messages between pages.
   Measured: 44 gap controls become 6 in the 20-message case (unit level). How often a gap opens on WebSocket in
   production: not measured.
2. **Ask once per gap, then the report between pages over RTC.** The full slice as planned, after the small step. A
   wire change: until every open tab has reloaded, ordered messages between an old and a new tab over RTC get no
   repair and no receipt. It also empties each page's stored ALM messages once at the upgrade.
   Measured: the same case costs 4 controls and about 6 kB with the report, against 64 controls and about 79 kB today
   (unit level, signed). No shipped app would see the gain. Everything in a browser: not measured.
3. **The report only, as planned.** Skips the small step; the shipped WebSocket path keeps sending 44.
   Measured: as option 2 for RTC. Nothing changes on the shipped path.
4. **Build nothing now.** Keep this design and return when an app sends ordered messages between pages.
   Not measured.

**Q2. When a sender learns of a normal delivery** (only if Q1 picks the report).

"With the report, a receiving page no longer confirms each ordered message on its own. When should it tell the sender
that messages arrived and nothing is missing? The plan proposed 'up to 200 ms late'. An ordered conversation may send
2 messages a second, so messages are normally 500 ms apart and a 200 ms wait would group almost nothing; it would add
a timer and a storage write per message."

1. **With the delivery, once nothing else is waiting (Recommended).** No timer and no added write. One report per
   message in a steady flow; one report for a whole burst. The sender's "acknowledged" comes as early as today.
   Not measured; the grouping follows from the 2-a-second limit.
2. **Up to 200 ms later, as the plan proposed.** Groups two messages only when they come as a burst. Adds a timer and
   a storage write per quiet period. The sender's "acknowledged" comes later by up to that setting, as the page's
   timers keep it.
   Not measured.
3. **Up to 1 s later.** Groups up to two or three messages in a steady flow. The sender waits correspondingly longer
   to hear "acknowledged", and its 2 s retry comes closer.
   Not measured.

**Q3. What a sender sees for a message a receiver skipped** (only if Q1 picks the report).

"A receiver gives up on a missing ordered message and tells its app 'skipped'. What should the sender's handle for
that message show? Today the sender is told nothing at the give-up. If its resend arrives afterwards, the receiver
answers as if it had never been meant to get the message, the sender counts that receiver out, and the handle can end
'acknowledged' although one receiver skipped the message."

1. **Failed, with a reason of its own that names the receivers (Recommended).** The handle ends `failed`,
   "skipped by a receiver", as soon as the receiver's report arrives. True, and the app can act on it.
   Not measured.
2. **Acknowledged, with the skipping receivers listed.** The handle ends `acknowledged` once all others confirmed; the
   skippers appear in a list beside it. Closest to today; an app that reads only the state sees success.
   Not measured.
3. **Keep today's behaviour.** The receiver is counted out without a word of why. No new public reason.
   Not measured.

**Q4. One ordering key, one room** (only if Q1 picks the report).

"An ordered conversation is named by a key the app may choose. If an app used the same key for sends to two different
rooms from one page, they would be one conversation with one numbering. The report must name one room, to find the
receiver's signing key and the way through relays. No shipped app does this. What should happen?"

1. **Refuse the second room at the send (Recommended).** The send fails with an error the app can act on. Remembered
   per page, for the last 256 conversations, like the stored-or-unstored rule; a reload starts fresh. No added
   storage.
   Not measured.
2. **Number each room separately.** The room becomes part of the conversation's name everywhere, the server's stored
   rows included. A far larger change that touches the server.
   Not measured.
3. **Allow it; state the limit.** The second room's receivers get no repair and no receipts from the report.
   Not measured.

**Q5. Ordered sends with per-relay receipts** (only if Q1 picks the report).

"There are two preview receipt kinds where each relay, not the final receiver, confirms a message ('hop' and
'subtree'). An app cannot ask for them through the normal send option, and nothing shipped uses them. Under them a
receiver behind a relay already gets no repair of an ordered gap; that was ruled a stated limit. The report is the
final receiver's own word, so it does not fit them. What should an ordered send over RTC that asks for one do?"

1. **Refuse the send (Recommended).** Ordered sends over RTC take the normal receipts only. The old repair controls
   and three special checks can then be deleted from the RTC code. Unordered sends keep both kinds.
   Not measured.
2. **Keep today's controls for these two kinds.** Nothing is refused; the old pair stays in the RTC code beside the
   report, with the stated limit.
   Not measured.
3. **Make the report work for them too.** The receiver behind a relay would get repair. It reopens the ruling that
   closed it and needs its own design.
   Not measured.

## 10. How it would be proven

As the plan's section 7 orders it: the pure function first, then the runtime on memory and IndexedDB, then the RTC
chain, then browsers. Nothing here has been run beyond section 3.

- **Step A.** Red first: "a message held behind an open gap asks nothing", on both carriers and both storages, with
  the counts of M-1 as the failing figures. The rule test of slice 1 stays green over its seeds in every mode. The
  lane's gap cells are read for any that relied on a later arrival's ask.
- **Step B.** The report's content as a pure function over the record, with the model of slice 1 extended by "no
  false confirmation". Each rule of section 6 gets a deliberate break that a committed test catches: a held message
  confirmed, a full skip list that confirms a dropped range, an old life's report accepted over a newer one, a report
  under another key confirming a frozen-key message, a relay that opens a receipt row. The mixed-version refusals of
  section 7 get one test each way. The full-scope lane over `rtc` and `rtc-with-ws-fallback` is asked for before it is
  run.
- **Not proof:** the sizes and counts of section 3 say nothing about a browser, a real link or a loaded machine.

## 11. Risks and what is open

- **Two protocols for one job.** After step B hop order is repaired by the pair on WS and by the report on RTC, until
  a slice that is paused. That is duplication the standing constraints warn against, bought for a path nothing ships
  on. It is the main reason option 1 of Q1 is recommended.
- **Step B leans on paused work.** The origin can answer a report only while it still has the message: about 8 s with
  receipts (`packages/shared/alm/outbound/README.md:2047-2049`), the message's lifetime without. Keeping messages
  longer is slice 4. Until then a report can ask for what the origin no longer has, and the receiver's own give-up
  ends the wait, as today.
- **The relay change removes a ruled behaviour for ordered receipted sends:** the relay's own second try toward a
  late or not-yet-in-sync child (D1126, F1r and F2). 5.5 says what covers it; none of it is measured.
- **The upgrade empties stored ALM messages on every page** (section 7), shipped apps included, for step B alone.
- **A stuck listener still stops its lane** (the ruled limit O4). A report that waits behind it is not sent; the
  origin sees silence and its receipt runs out, as its ACK would today.
- **Open, not asked yet:** whether a skip told to the app should name its room, which the record of 5.1 would allow.
