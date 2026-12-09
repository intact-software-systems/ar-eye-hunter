# Rallar ALM Limits

What ALM does not do in its 1.0 modes, what each gap costs an application or an operator, and what
removes it. Read it beside the [developer guide](rallar-alm-guide.md), the
[operations runbook](rallar-alm-operations-runbook.md) and the
[upgrade rule](rallar-alm-upgrade-rule.md).

## How to read this page

This page is a list, not the full text. Each entry says in one or two sentences what an application
sees and what to do about it, and links to the one place that describes it in full: a README's
numbered limit, the API reference, a test, or a pull request. When an entry and its source differ, the
source and the code win; report the difference.

Each entry starts with its state in bold, then the limit. Under it:

- **Applies to**: the carrier (`ws`, `rtc`, `rtc-with-ws-fallback`), the mode (receipt, ordering,
  durability, audience) and the deployment (one API process, a cluster on PostgreSQL) it holds for.
- **Removed by**: the work that would remove it, or "nothing planned" when no work is planned.
- **Source**: where the full statement lives, and the maintainer's ruling by date and words. A
  bracketed id such as [R1] is the id of the item in the ALM 1.0 plan, which is deleted at 1.0.

The states:

| State                            | Meaning                                                                                                                                           |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stated limit for 1.0             | Ruled, or stated in a README or the API reference, as part of the 1.0 contract. Build around it.                                                  |
| Stated; not ruled                | A README, the API reference or the code states it; no ruling makes it a 1.0 limit or orders a fix. Build around it until a ruling says otherwise. |
| Change ruled; not started        | The maintainer ruled a change and no pull request holds it yet. Today's behaviour is the one the entry states.                                    |
| Open: changed by #N              | An open pull request changes it. The entry states `main`; one sentence says what #N changes. Nothing here is permanent until #N is decided.       |
| Open: added by #N                | An open pull request adds it. It is not on `main`; it applies once #N merges.                                                                     |
| Blocker for 1.0; fix not started | 1.0 is not called while it is open, and no pull request holds the fix yet.                                                                        |
| Blocker for 1.0; fix in #N       | 1.0 is not called while it is open; the open pull request #N holds the fix.                                                                       |
| Outside 1.0                      | Ruled out of 1.0. Nothing in 1.0 covers it.                                                                                                       |
| Decision deferred                | A ruling that is due at a named point, such as after the first hosted rung. Nothing is built meanwhile.                                           |
| Closed by #N                     | A merged pull request removed it. It is listed under [Closed](#closed) and kept out of the sections.                                              |
| Preview                          | A capability that ships labelled preview (see [Preview capabilities](#preview-capabilities)).                                                     |

Every entry states `main` as of #1011, except an entry whose source names a later pull request, which states
`main` as of that pull request. Pull requests that are open are listed in
[Changed by open pull requests](#changed-by-open-pull-requests).

## Ordering

- **Stated limit for 1.0.** One hop-ordered track held about 2 messages a second at +5 ms of database latency on `main` (2 runs of 3, on a loaded host), and a browser session refuses a hop-ordered send past that figure: 2 sends a second on its track, with a burst of 2. A track is one sender session's sends on one `orderingKey` in one room, or in none for a world broadcast; an RTC room send that states `seq` alone is on the room's key. A send past the rate ends `rejected` with `evidence.failure` `{ kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' }`, before any carrier attempt and with no fallback, on every carrier. It took no sequence: send it again once the track has refilled, and a send that stated `seq` keeps that `seq`. `rallar.messages.readUsage().orderedTrackRate` states the figures. For a faster ordered stream, use edge order (`order: 'edge'`), which kept up at 5 and 10 a second from one sender at +0 and +5 ms.
  - Applies to: Browser sessions on every carrier (`ws`, `rtc`, `rtc-with-ws-fallback`, `ws-then-rtc`); sends that name an ordering key. Unordered and edge-ordered sends are never charged.
  - Removed by: Nothing planned.
  - Source: #1002; [API reference, "Rate of one track"](rallar-api-reference.md#ordering-repair-and-resynchronization); [outbound README, "The ordered track rate (R1)"](../packages/shared/alm/outbound/README.md); `AL_ORDERED_TRACK_RATE_LIMITS` in [`al-ordered-track-rate.ts`](../packages/shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts). The ceiling it rests on is about 2 a second at +5 ms of database latency on `main`, measured in the [room-send cell](../apps/api-v1/scripts/perf/alm-room-send/README.md#one-track-on-main-as-merged) at `ba2b97dad` on 2026-11-29, one run at a time on a loaded host (1-minute load 13 to 58 on 12 cores): one track kept up at 1 a second in 1 run of 1, at 2 in 2 of 3, at 3 in 1 of 3, at 4 in 0 of 3, at 5 in 0 of 2 and at 10 in 0 of 1; with no latency added it kept up at 2, 3 and 5 a second and not at 10. #885's harness held about 3 a second on a quiet host. Edge order: #946. Ruled 2026-11-29: "No: limit plus refusal (Recommended)", then "Browser, every carrier (Recommended)", "Capacity + limit, usage (Recommended)" and "2 a second, burst 2 (Recommended)". [R1, decision 18]
- **Change ruled; not started.** A client that skips the browser's check, a modified client, can send one hop-ordered track faster than the rate. Over WS the server then bounds it only by the caps' per-sender rate (20 a second, burst 40), which counts and refuses nothing yet; such a track slows the server's ordered path for other senders. Over RTC nothing on the server sees it.
  - Applies to: Modified clients; `ws`, `ws-then-rtc`, and the WS leg of `rtc-with-ws-fallback`.
  - Removed by: A per-track send rate in the WS server's caps (queue item 10), counted first and then refused with the caps' `overloaded` NACK. Over RTC it stays a stated limit.
  - Source: the caps' sender rate in [WS server README, "Capacity gates: counting only"](../packages/shared/services/ws-queue-box-server/README.md#capacity-gates-counting-only). Ruled 2026-11-29: "A caps limit, in caps work (Recommended)". [R1, S7]
- **Stated limit for 1.0.** A recipient's gap NACK for a hop-ordered send on the live path is refused. A receipted hop-ordered send's missed copy is repaired by the server's resend, in publication order; an unreceipted one is not repaired.
  - Applies to: `ws`; a room send on a `live-only` topic.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 3](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Stated limit for 1.0.** The WS server does not keep the order of a room's messages on the wire. A Rallar receiver's hop ordering restores the order of an ordered track; an unordered send promises no order. A raw socket can read two closely spaced messages of one track out of order, and can read a frame twice; nothing was lost, the subscriber was handed each message once, and a page drops the repeat.
  - Applies to: `ws`; room sends through the WS server.
  - Removed by: Nothing planned.
  - Source: the receipt record README's measurements, not traced in code: a raw socket read 14 frames out of order in one loaded run, and a Rallar receiver's ordered delivery restored the order; recipients read room frames twice on one track at 10 a second, though the subscriber was handed each message once ([Receipt record README, "Stated limits"](../packages/shared/alm/receipt-record/README.md#stated-limits)). Ruled 2026-12-02: "Stated limit (Recommended)".
- **Stated limit for 1.0.** Two publications of one server track that are published at the same time can be sequenced in the order they commit, and so are delivered in it, not in the order they were published: a publication that loses the server's sender version takes the next sequence when it commits again. A receiver still reads the track in sequence order with nothing lost. A server publisher that needs publish order on one track publishes its next message only after the previous publish has returned its message with a `seq`; under contention a publish can also return `pending` with no `seq`, and its sequence is minted when its replay commits. Read the result's `verdict.kind` or its message's `ordering.seq`, not `status`, which reads `queued-outbox` for both. After a `pending` return the publish reports nothing more to its caller: a later message that commits before the replay takes the earlier sequence, so treat `pending` as publish order not kept. The server states the replay's verdict to its settlement sink as an `admission` settlement, which api-v1's ALM receipt read does not list.
  - Applies to: `ws`; a server track whose sequence the WS server mints.
  - Removed by: Nothing planned. First-in-first-out per track before the mint (D155's follow-up) would remove it.
  - Source: [API reference, "Ordering, repair and resynchronization"](rallar-api-reference.md#ordering-repair-and-resynchronization): "Sequences follow commit order"; the outbound and inbound READMEs state the same. Ruled 2026-12-03: "Leave R13 as the stated limit." [R13]
- **Stated limit for 1.0.** A receiver buffers at most 256 sequences ahead of the expected one, 256 messages or 1 MiB a track. A copy past any of these is refused `resync-required` and its sender is NACKed; the application's recovery handler resynchronizes. A held message that a later message of its `supersedenceKey` replaced still counts toward the 256 messages until the gap below it closes, so for a latest-wins feed behind a gap the cap is 256 sequences, replaced or not.
  - Applies to: Every carrier; hop-ordered tracks.
  - Removed by: Nothing planned.
  - Source: `AL_MESSAGE_RESOURCE_LIMITS` (`repairWindow`, `bufferedMessages`, `bufferedBytes`) in [`al-message-resource-limits.ts`](../packages/shared/al-contracts/al-message-resource-limits.ts); [API reference](rallar-api-reference.md#ordering-repair-and-resynchronization).
- **Stated limit for 1.0.** Each browser inbound store keeps 256 ordering snapshots. The track that opens a 257th evicts the least recently updated one; a later message on an evicted track enters it again, reads a gap from sequence 1, or reads `resync-required` on a buffered release.
  - Applies to: Browser receivers, both carriers.
  - Removed by: Nothing planned.
  - Source: `AL_INBOUND_MAX_ORDERING_TRACKS` in [`evict-al-inbound-ordering-tracks-past-cap.ts`](../packages/shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts); [API reference](rallar-api-reference.md#ordering-repair-and-resynchronization).
- **Stated limit for 1.0.** A fresh receiver whose copy's prior sequence is more than 256 behind enters past the lost frames. A start the origin can no longer serve holds the later copies until the bounded hold ends (7 to 10.5 s after the gap), and the start is then lost. The application's own state read supplies the past of an entered track.
  - Applies to: Every carrier; hop-ordered room tracks.
  - Removed by: Nothing planned.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization).
- **Stated limit for 1.0.** A live-only hand-over copy carries no position record and is dropped with no NACK: `ordering-rejected` over RTC, `stale` over plain `ws`, where it stays unconfirmed and nothing repairs it.
  - Applies to: Hop-ordered live-only sends.
  - Removed by: Nothing planned.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization).
- **Stated limit for 1.0.** A server-ordered row whose predecessor keeps answering deferred or pending waits for that predecessor's deadline, as it does when the write that clears an ended predecessor fails.
  - Applies to: `ws`; server-ordered rows.
  - Removed by: Nothing planned.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization).

- **Stated limit for 1.0.** Edge order promises one sender page's order only: no order between senders, none across a sender's reload or between two tabs of one login, none at the server, no history for a page that joins late (it waits its entry window, 500 ms by default), and nothing survives a crash. An edge-ordered channel is volatile; the `ws-then-rtc` strategy, `group-leader`, a `qos.ack` other than `receiver` or `none`, `scope: 'world'`, `orderingKey`, `seq` and a supersedence other than latest-wins by `supersedenceKey` alone are refused at the send.
  - Applies to: Every carrier; room channels declared `order: 'edge'`.
  - Removed by: Nothing planned.
  - Source: [API reference, Edge Order](rallar-api-reference.md#edge-order) ("What it does not promise", "Refused `unsupported`"); [`validate-edge-order-send.ts`](../packages/shared-web/browser/messages/edge-order/validate-edge-order-send.ts). Ruled 2026-11-29: edge order is a 1.0 mode, "1.0 mode (Recommended)".
- **Stated limit for 1.0.** A receiving page holds at most 256 messages and 1 MiB waiting in one edge-order stream and follows at most 256 streams. Past a hold cap the missing positions are skipped with a `held-message-cap` or `held-byte-cap` gap; a stream pushed out at the stream cap enters as new when it is heard again once its kept position is gone too. A message acknowledged by every recipient whose copy is held up more than 500 ms past that can still be skipped and dropped as late.
  - Applies to: Every carrier; edge-ordered room channels.
  - Removed by: Nothing planned.
  - Source: `EDGE_ORDER_RECEIVER_DEFAULT_LIMITS` in [`edge-order-receiver-limits.ts`](../packages/shared-web/browser/messages/edge-order/edge-order-receiver-limits.ts); [API reference, Edge Order](rallar-api-reference.md#edge-order) ("Gaps", "An acknowledged message can still be skipped").

The ordering gaps of `rtc-with-ws-fallback` are under [Carriers](#carriers).

## Delivery and repeats

- **Stated limit for 1.0.** Delivery is at-least-once: an application can be handed one message twice. Write every handler so that a repeat changes nothing, keyed by the message id. A retried copy meets the receiver's dedup row; a repeat comes when the message's own delivery work runs twice: all three completion attempts lose their write, the process stops between hand-off and completion, or another instance claims the work after a lease ran out (a batch stops handing on at 5 s, half its 10 s lease). A page that reloaded can hand it over again.
  - Applies to: Every carrier and durability.
  - Removed by: Nothing planned.
  - Source: [Developer guide](rallar-alm-guide.md#delivery-is-at-least-once); [inbound README](../packages/shared/alm/inbound/README.md) ("No retried copy is delivered locally twice"); `AL_INBOUND_HAND_ON_BATCH_AGE_MS` in [`al-inbound-work-entry.ts`](../packages/shared/alm/inbound/al-inbound-work-entry.ts); [receipt record README](../packages/shared/alm/receipt-record/README.md#stated-limits). Ruled 2026-11-27: the application contract is at-least-once, documented, with idempotent handlers. [R8, decision 7]
- **Stated limit for 1.0.** A receiver that forgot a track it delivered (evicted past 256 later evictions, a storage reset, or a new connect that keeps the peer id) asks for its start again and receives once more the frames the origin still keeps.
  - Applies to: Every carrier; hop-ordered tracks.
  - Removed by: Nothing planned.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization).
- **Stated limit for 1.0.** A receipted WS send that the server answered `not-yet-in-sync` and kept, and that the server then lost in a restart, is not recovered by the client: its handle reads `expired` at its deadline, with no other answer. The server never reports a kept send it later refuses or lets expire. Treat `expired` as "may or may not have been delivered".
  - Applies to: `ws` and the WS leg of `rtc-with-ws-fallback`; receipted room sends.
  - Removed by: Nothing planned, unless the restart recipes show it.
  - Source: [Outbound README, "The first-hop wait"](../packages/shared/alm/outbound/README.md#server-receipts-on-ws); roadmap row D694 in `playground/alm/alm-improvement-plan.md`. Ruled 2026-11-27: a stated limit for 1.0 unless the restart recipes show it. [R4, decision 6]
- **Stated limit for 1.0.** A room send that asks no logical receipt is written once to each recipient. A recipient that misses that write is not sent it again and nothing reports it; only a first publication whose NOTIFY threw is published again. A `hop` or `subtree` receipt counts as none here. Ask `receiver` (the `command` and `notification` channels do for a room) when every member must get it.
  - Applies to: `ws`; room sends on `live-only` topics.
  - Removed by: Nothing planned.
  - Source: [WS server README, limits 1 and 13](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Stated limit for 1.0.** A send with `ack: 'none'` has no receipt; a lost only or last frame of an ordered stream is never recovered and nothing reports it, since a lost frame is repaired only when a later frame reveals the gap. Ask `receiver` when the end of a stream must arrive.
  - Applies to: Every carrier; hop-ordered sends with `ack: 'none'`.
  - Removed by: Nothing planned for 1.0. A statement of a stream's end, so a receiver can see a lost tail, is new capability for after 1.0.
  - Source: [`lost-repair-frame-stream.test.ts`](../packages/tests/shared/alm/lost-repair-frame-stream.test.ts) (a gap is reported only when a later frame arrives; a receipted stream's lost last frame is recovered by its first-hop wait). Ruled 2026-12-02: "Stated limit (Recommended)". [R11]
- **Stated limit for 1.0.** Over RTC, an unreceipted room send can be lost when a relay's layout changes twice inside one overlap window and the copy on the new path is also lost; nothing repairs it. Ask `receiver` when every member must get it.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`; unreceipted room sends through a relay.
  - Removed by: Nothing planned.
  - Source: derived from the code, and no test pins the loss: a relay prunes the children it owns as the [inbound README, "Which children a relay owns"](../packages/shared/alm/inbound/README.md) states, so a peer that lags across a second promotion forwards over a layout outside that set. Ruled 2026-12-02 with R11: "Stated limit (Recommended)". [R11]
- **Stated limit for 1.0.** A cancel or an end races a copy already on its way to the carrier: at most one frame of the message can still leave after `cancel()` resolves, and a receiver may deliver it. Ignore a late copy by its message id. `cancel()` also resolves before its end is stored, so a page that closes right after it can lose the cancel and a receiver may get the message; a sender that must know the end reached storage waits for the outbound diagnostic `message-end-stored`, stated once the end is committed or its `end-message` row is retained in the durable lane (IndexedDB in the browser).
  - Applies to: Every carrier; a send its sender cancels or ends.
  - Removed by: Nothing planned. Fencing the guard read on the message's version would narrow the window but cannot close it, since the carrier's write is not in the guard's transaction.
  - Source: `readSendGuards` in [`al-outbound-admission-store.ts`](../packages/shared/alm/outbound/admission/al-outbound-admission-store.ts), read before the carrier runs and not fenced; [outbound README, "Receipt ends and the hand-over"](../packages/shared/alm/outbound/README.md#receipt-ends-and-the-hand-over); roadmap row D686; for the cancel, limit 1 of D754 and `message-end-stored` in the [runtime diagnostic contract](../packages/shared-test/rallar-bb-test/docs/runtime-diagnostic-contract.md) and [outbound README, "A cancel and a hand-over end the message"](../packages/shared/alm/outbound/README.md#a-cancel-and-a-hand-over-end-the-message) (#999, D790, decision 9). Ruled 2026-12-02: "Stated limit (Recommended)". [R9]
- **Stated limit for 1.0.** A held send with no receipt row can end `rejected` although its recipients hold the copy. It takes a reload that lands between the commit that sent its copies and the completion of its queue row, and then a refusal `unsupported` of the plan the re-claimed row is given; no concrete cause of that refusal has been found. Treat `rejected` with `unsupported` on a send that was held across a reload as "may have been delivered".
  - Applies to: Every carrier; a send that tracks no receipt, and a WS client's `receiver` or `leader` send until the server's first receipt arrives. A send with an open receipt row is not affected (#1042).
  - Removed by: Nothing planned. A marker on the sent row, or completing the claimed queue row, in the dispatch commit would remove it; that is a write in the `alm-outbound-admission` store and is not built.
  - Source: `plans/backlog.md`, "The dequeue settle's residual risk"; roadmap row D597; #1042 (`dequeue-open-receipt`) and #1047. Ruled 2026-12-04: "Keep as a stated limit (Recommended)". [item 26 (c)]
- **Stated limit for 1.0.** A held send's lapse is stated at its deadline only by a browser lane of a running page that released it held or for a retry: its handle then settles `expired` and the lane writes the `held-send-expired` outbound diagnostic, once per message (a copy the lane never held, released after the statement, writes it a second time). Not stated: a row that lapses while no lane of a running page watches it (the page closed; it turned hidden or froze, or its API was unreachable for about 30 s, either of which closes its server-clock session and disposes its lanes; or its lane never claimed the row), a hold past the lane's 1,024 watched work rows (one per prepared copy), and any row of the WS server's lane. For these, and for a sent message that is never answered, a handle reads `expired` only when it is read.
  - Applies to: Every carrier; held sends.
  - Removed by: Nothing planned.
  - Source: [Outbound README, "Transport attempt settlement"](../packages/shared/alm/outbound/README.md#transport-attempt-settlement); `AL_OUTBOUND_HELD_SEND_DEADLINE_LIMIT` in [`al-outbound-held-send-deadlines.ts`](../packages/shared/alm/outbound/lane/al-outbound-held-send-deadlines.ts); roadmap row D693; #1057. The WS server's lane: ruled 2026-12-04, "Should the WS server's lane also state a held send's deadline?", answered "Browser lanes only (Recommended)". The rest is stated in the outbound README. [plan item 28]
- **Stated limit for 1.0.** A session's room presence follows its socket. When the API process holding the socket is lost, a surviving process finds the loss and enqueues the socket's closes as `server-lost` within 90 s: a detection bound, covering finding and enqueuing, not running. The closes then run at room-cleanup throughput, one after another within a scope. A receipted broadcast sent at the crash still expects the lost session and ends `timed-out`; one sent after the close reads `complete`. A process that misses its liveness lease, a slow one included, is fenced as a whole: its sessions leave presence and, when it runs again, it closes its own sockets with `1012`, so its clients reconnect and are present again. With one server, the replacement closes the old sessions once the old lease has lapsed. The stated limits:
  - A connect the lost process accepted but never upgraded ends within 90 s plus the time to run one close.
  - Presence declared without a socket ends by the lease its client named, 24 h when it named none.
  - A pushed change whose queued work the lost process had claimed can lag by the outbox lease, five minutes.
  - Once a socket's close is recorded, a delayed presence naming its generation that the generation policy admits is refused whatever its stamp (D793); a replay of an already-recorded command or a no-op of that generation now completes `inactive` too (the same `200` and snapshot; the stored result and the metric differ), as the time rule already does at or before the close. Three cases stay open, each ended by presence expiry: a presence naming the generation, stamped after the close's instant, that commits before the close is recorded, since the close's cleanup ends only presence connected and last heartbeated at or before that instant, and a survivor enqueues, within 90 s, a close dated at the lapse, recorded when it runs; a presence the generation policy admits, stamped after the recorded close, naming a generation older than the one the session's close row records, as when two sockets of one session close newer first, as after a later socket of the session has closed too; and a presence naming a generation whose close row has been removed.
  - A renewal slower than the 30 s lease fences a live process; when the whole host sleeps or its virtual machine is paused, the process fences at its first refused renewal instead of at its own deadline.
  - Applies to: `ws`; a cluster on PostgreSQL, and a single server's restart.
  - Removed by: Nothing planned.
  - Source: [Persistence and replay, "WebSocket connection holders"](../packages/shared-server/docs/persistence-and-replay.md#websocket-connection-holders); cluster recipes `api-v1-cluster-subscriber-instance-loss`, `api-v1-cluster-lost-server-presence-bound` and `api-v1-cluster-suspended-server-fenced` in [`packages/shared-test/black-box-runner/tests/api-v1/`](../packages/shared-test/black-box-runner/tests/api-v1/); #987, #1004; #1010 (1,000 closes of one lost server finish in about 30 s locally and 50.5 s on CI from the lapse to the last close; `lost-ws-connection-holder-closes.test.ts` asserts under 60 s). [R3]
- **Stated limit for 1.0.** A lapsed presence lease is removed by a sweep that runs every 60 s, so a session can stay present up to 60 s past its lease. The interval is not configurable. A receipted room send sent before the sweep still expects that session, one retry longer, as it does a session whose socket closed before its AppInbox close committed.
  - Applies to: `ws`; every deployment; presence and receipted room sends.
  - Removed by: Nothing planned.
  - Source: `DEFAULT_PRESENCE_EXPIRY_RECONCILIATION_INTERVAL_MSECS` in [`reconcile-expired-group-presence.ts`](../packages/shared-server/rallar-system/group-state/presence/reconcile-expired-group-presence.ts), passed as a constant in [`create-api-v1-runtime.ts`](../apps/api-v1/src/composition/create-api-v1-runtime.ts); the one retry longer is roadmap rows D568 and D569; [runbook](rallar-alm-operations-runbook.md#receipts-ending-timed-out). Ruled 2026-12-02: "Stated limit (Recommended)".
- **Stated limit for 1.0.** A room's presence-summary work row that fails its 20 attempts ends `FAILED`. Its summary and its delta commit in one transaction with the row's completion, so neither is written and nothing sends them again: members keep the summary they had until the room's next presence or membership change, whose work computes the summary again from the stored rows, and a page whose cached revision is not that delta's predecessor reads the room's snapshot again. The outbox reader counts the row under `GROUP_PRESENCE_SUMMARY` when it releases it `FAILED` after its last attempt failed, and logs it once; a row whose lease lapses on its last attempt stays `RESERVED` and is not counted. The admin realtime read reports the count as `appOutbox.exhaustedRowsByType`, held in the process's memory, so a restart resets it and each server counts only its own rows ([runbook](rallar-alm-operations-runbook.md#where-to-read)).
  - Applies to: `ws`; API-v1 on PostgreSQL; room presence summaries.
  - Removed by: Nothing planned.
  - Source: [`outbox-queue-reader.ts`](../packages/shared/services/outbox-queue-reader.ts), which counts the row and sets no exhaustion finalizer; `DEFAULT_RESOURCE_INBOX_RETRY_POLICY` in [`ResourceInboxRetryPolicy.ts`](../packages/shared/queuebox/ResourceInboxRetryPolicy.ts); the page's one transaction in [`group-presence-summary-worker.ts`](../packages/shared-server/rallar-system/group-state/presence/group-presence-summary-worker.ts); `resolveGroupStateDeltaPredecessorCausalRevision` in [`group-presence-summary-effects.ts`](../packages/shared-server/rallar-system/group-state/presence/group-presence-summary-effects.ts); the page's `gap-pull` in [`reconcile-group-state-delta.ts`](../packages/shared-web/browser/state-read/reconcile-group-state-delta.ts). Ruled 2026-12-02: "Count and report (Recommended)". [R14]
- **Stated limit for 1.0.** A tab whose connect another tab of the session replaced stays disconnected until the application calls `rallar.connect()`. An operation on that tab (a send, a room call, any connect it starts on demand) is refused at the call with "Rallar is not connected. Call rallar.connect() first." and does not connect the tab again, so the tab cannot take the socket back from the tab that replaced it. When the application connects it, it replaces the other tab in turn and must enter its rooms again.
  - Applies to: Every carrier; two tabs of one session in one browser.
  - Removed by: Nothing planned.
  - Source: `replacedUntilApplicationConnects` in [`session-connection-lifecycle.ts`](../packages/shared-web/browser/session/session-connection-lifecycle.ts); `packages/tests/shared-web/connection/browser-transport-cleanup.test.ts` ("refuses a connect an operation starts after its socket was replaced, until the application connects again"); `tests/playwright/rallar-black-box/full-stack-two-page-session.spec.ts`; #1070. Ruled 2026-12-05: "Accept, state it on limits page". [plan item 39, ruling 17]
- **Change ruled; not started.** A queue retry's due time is written from the API process's clock and compared with PostgreSQL's `now()`, so each retry comes early or late by the drift between the two clocks; the retry still runs. Keep every API host's clock in sync with the PostgreSQL host.
  - Applies to: Every deployment on PostgreSQL; every queue, AppInbox included.
  - Removed by: Plan item 30: the due time computed from the database's clock.
  - Source: `releaseEntries` in [`p-sql-queue-box.ts`](../packages/shared-server/queuebox/postgres/p-sql-queue-box.ts); `toEligibleRowPredicate` in [`p-sql-resource-inbox-reservation-repository.ts`](../packages/shared-server/queuebox/postgres/p-sql-resource-inbox-reservation-repository.ts); [runbook](rallar-alm-operations-runbook.md#deploys). Ruled 2026-12-02: "Queue the fix (Recommended)". [C5]
- **Stated limit for 1.0.** The resend schedule lives in the publishing process's memory. If that process stops or crashes, nothing is sent again; the receipt reads `timed-out` at its deadline, naming who did not confirm. A recipient lost with a crashed server stays expected and is sent each receipted message of its room again up to the retry count, until its presence ends.
  - Applies to: `ws`; a cluster.
  - Removed by: Nothing planned.
  - Source: [WS server README, limits 2 and 6](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Stated limit for 1.0.** A session that joined the room after the message was admitted is not sent it. A recipient that reconnects after the last resend (about 6 s after the send by default) is not repaired; `timed-out` names it.
  - Applies to: `ws`; receipted room sends.
  - Removed by: Nothing planned.
  - Source: [WS server README, limits 4 and 8](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Stated limit for 1.0.** An API with no live publication (any `pubSub` mode but `postgres`) does not resend, with one process or several.
  - Applies to: `ws`; API-v1 not in `postgres` pub/sub mode.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 5](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Stated limit for 1.0.** A recipient whose ACK was lost is sent the copy again up to the retry count; its page drops the copy and answers nothing, so the sender can read `timed-out` for a message every recipient has. How often an ACK is lost is not measured.
  - Applies to: `ws`; receipted room sends.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 7](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Stated limit for 1.0.** A receipted send that names no deadline is never sent again: its receipt ends one ACK timeout after admission.
  - Applies to: `ws`; receipted room sends.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 9](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Stated limit for 1.0.** A send whose origin id and message id together pass 256 UTF-16 code units, or whose sender's member id passes 128, is not scheduled for a resend. Keep ids short.
  - Applies to: `ws`; receipted room sends.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 10](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Stated limit for 1.0.** What the server application publishes itself and what a server rule forwards are not resent; its `publish` is told `failed` and can publish again. A broadcast that names no room (to the workspace or to a principal's sessions) has no receipt and is published again only after a failed NOTIFY.
  - Applies to: `ws`; server publications and sends that name no room.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 11](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path). Granted topics: see [Preview capabilities](#preview-capabilities).
- **Stated limit for 1.0.** A unicast that names no room reaches its addressee on whichever process the addressee is connected to, on a `live-only` topic, since #990. On an `outbox` topic it is enqueued, on a `none` topic it is written to nobody, and one addressed to its own sender is handed to nobody. The topic's server handlers and proxy rules are now handed it, as they are a room unicast. One that asks a `receiver` receipt has a receipt of one since #997: see [Receipts](#receipts).
  - Applies to: `ws`; unicasts that name no room.
  - Removed by: Nothing planned for delivery.
  - Source: [WS server README, limit 11](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #990; #997; cluster recipe `api-v1-cluster-room-less-unicast` (#985, turned by #990). Ruled 2026-11-29: "Router's live notice (Recommended)" and "Yes, as a room unicast (Recommended)". [R21]
- **Stated; not ruled.** The WS server decides whether a live publication may use a topic from its proxy rules' declarations, without running their `authorize` or `targets`. A rule that publishes to an `outbox` topic makes the server refuse a live publication `unsupported` even when that rule would skip it. A rule that suppresses the topic's own fan-out but would skip at runtime still leaves that fan-out published, so the server can admit a live publication the rule would have suppressed. No application registers a proxy rule today.
  - Applies to: `ws`; server applications that register proxy rules.
  - Removed by: Nothing planned: running a rule's callbacks there would put application code inside the pure check before admission.
  - Source: `resolveFanouts` in [`rallar-server-ws-topic-registry.ts`](../packages/shared-server/rallar-system/websocket/router/rallar-server-ws-topic-registry.ts) and its comment; `RallarServerWsRouter.proxy` in [`rallar-server-ws-router.ts`](../packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts), called only from tests; roadmap row D482.
- **Stated limit for 1.0.** What the server application publishes itself and what a handler replies has no stored send, so no key can name it. A unicast is written to its addressee's socket on the publishing process when that socket is open there, and is published to every process unless that socket is the session's current connection (one database query a reply). A notice of 8,000 bytes or more crosses as fragments, one NOTIFY per 5,500 bytes to every process (13 for a reply of 64 KiB of text); a lost fragment loses the message on that process, with no repair and no error line, and a process stages at most 64 transfers and 4 MiB, past which a new transfer is dropped. A message over the AL limits, or a notice over 256 KiB, is told `failed` before any write.
  - Applies to: `ws`; API-v1 in `postgres` pub/sub mode; server publications and handler replies.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 17](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #984. [R16, R22]
- **Stated limit for 1.0.** A resend of a room broadcast or multicast of 8,000 bytes or more travels as a key and is written to every session it was admitted to on the other processes, including those that confirmed or have left the room since, if still connected. Pages drop the repeat. A client's unicast of that size travels as a key too and reaches its addressee alone; a key a receiving process cannot resolve is dropped there with one error line.
  - Applies to: `ws`; API-v1 in `postgres` pub/sub mode; sends of 8,000 bytes or more.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 12](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #984.
- **Stated limit for 1.0.** A first publication whose NOTIFY throws is published again, up to three attempts with one error line each. One that fails for a deterministic reason (a key notice that is itself 8,000 bytes or more, or a notice with no stored send over 256 KiB) is never published again and prints one error line. A NOTIFY that threw after the database delivered it gives a second copy, which a page drops.
  - Applies to: `ws`; at-least-once sends on API-v1 in `postgres` pub/sub mode.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 13](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #974; #984.
- **Stated limit for 1.0.** One busy sender can want more resends than a process allows (50 a second, shared by every sender on the process). Repairs then come late for every sender there, and a first resend can come later than 3 s. A sender at 20 receipted sends a second also fills its own 128 scheduled entries, and its next sends are not resent at all. Watch `wsLiveResend.heldPasses` and `notScheduled.ownerFull`.
  - Applies to: `ws`; receipted room sends with a recipient that does not confirm.
  - Removed by: A per-sender share of the allowance, kept for later with the server-side limits decision.
  - Source: [WS server README, limit 14](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #977; [runbook](rallar-alm-operations-runbook.md#live-resends). Ruled 2026-11-29: "Keep it, state limit" (recorded in #977's description).
- **Stated limit for 1.0.** When ACK counting on the server runs more than one ACK timeout behind, the resend sends copies again to recipients that already have them; pages drop them as duplicates. Measured at 30 sends a second with +5 ms a round trip: counting about 22 s behind, 987 of 8,400 copies written twice, every receipt complete.
  - Applies to: `ws`; receipted room sends under database load.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 15](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #968. Ruled: "Keep 2 s, state the limit".
- **Stated limit for 1.0.** A receiver that completed a held message without handing it to the application (a later message of its `supersedenceKey` replaced it while held, or its release or completion delivered nothing) answers a later copy of it, on either carrier, `subtree-complete-not-subscribed` when it is a frozen recipient or the unicast addressee: the answer says "not subscribed" of a recipient that was subscribed and did not deliver, so the receipt can end with that recipient recorded outside the audience. A retried copy that arrives after the gap-closing copy was admitted and before the release completes is answered nothing and recorded on the held slot, and the release confirms it only if it delivers; one recorded after the release committed is answered only at its next retry, and its record before the completion's write does not make the release's completion lose. A retried copy after the message's deadline is answered nothing: its admission finds it expired before it writes.
  - Applies to: Every carrier; hop-ordered tracks.
  - Removed by: Nothing planned.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization); [inbound README](../packages/shared/alm/inbound/README.md) on the owner row; #965; #1125; #1132. Ruled 2026-11-29: "Fix it on the second path"; 2026-12-08, on the window before the release: "Hold and record"; 2026-12-08, on the owner row's rewrite: "Approve, in store entry (Recommended)"; 2026-12-08, on the answer once the row reads `false`: "not-subscribed, both (Recommended)". [R20]
- **Open: changed by #1138.** On an ordered track, a later message of a `supersedenceKey` that arrives while an older message of the key is held for a gap deletes the older message's slot, and the track then stalls. Once the gap closes, the release of the deleted sequence finds no slot and ends `NON_RETRYABLE`, the track's progress stays below it, and the newer message and every later message of the track are never delivered and are sent `resync-required`. It also happens when the older message was already admitted in order or released, whose own delivery then ends `NON_RETRYABLE`. On a track whose record skips sequences for this receiver (an audience that changes between sends, a member that joined mid-track), so that the older message's prior is below the sequence just under it, the track stops with no failed row and no `resync-required`, and the application is told nothing, whether a copy or the bounded hold ends the gap. #1138 removes the stall in each of these: the newer message is delivered in order. On a record that contradicts itself, two copies of one track naming one prior for the receiver, which no consistent sender writes, `main` stops every later admission on the track with `ALAdmissionCorruptionError`; #1138 instead leaves each held message the release steps over undelivered until its slot expires.
  - Applies to: Every carrier; hop-ordered tracks with a `supersedenceKey`.
  - Removed by: #1138 (open).
  - Source: [inbound README](../packages/shared/alm/inbound/README.md) on the superseded held slot; #1132; #1138. Ruled 2026-12-09, on the rewrite of the waiting slot of another message: "Approve, in store entry (Recommended)". [R20]
- **Open: added by #1138.** A later message of a `supersedenceKey` replaces an older held message of the key only when the receiver already holds the copy that waits on the older one, or the later message is that copy. Otherwise the older message is kept and delivered in its turn, the later one after it. Which older messages of a key reach the application therefore depends on the order their copies arrive; the newest always does, last among them.
  - Applies to: Every carrier; hop-ordered tracks with a `supersedenceKey`.
  - Removed by: Nothing planned. Dropping the older message in that case too would be a new write in the gap-closing commit, asked separately.
  - Source: [inbound README](../packages/shared/alm/inbound/README.md) on the superseded held slot; #1138. [R20]
- **Stated; not ruled.** At the WS server, two held WS-leg copies of one ordered track that name the same carrier prior, their sequences not adjacent, stall behind it: when the send they name arrives the lower is released and the higher stays held, with every later copy that waits on it; no row fails and no `resync-required` is sent. A later copy whose carrier prior is at or below the server's position is delivered, and the held copy is then never delivered. An origin names one carrier prior on two copies when the server confirmed the lower while the send below it is still awaited. The higher copy is delivered when it arrives after the lower was released. It follows from the origin's carrier-prior walk, which does not end at a send the server confirmed ([`to-al-outbound-origin-ordering.ts`](../packages/shared/alm/outbound/admission/sequencing/to-al-outbound-origin-ordering.ts), lines 9 to 12, pinned by "names the highest lower WS send the server has not answered for, below one it has" in `al-outbound-ws-leg-origin-record.test.ts`, lines 239 to 248), together with a sequence between the two copies that never reaches the server: one sent over RTC alone, or one that ended. The receiving side is shown in the inbound runtime at the WS server's setting. Not traced at a running WS server: that trace, red first, then a ruling, is its own item in [`plans/backlog.md`](../plans/backlog.md).
  - Applies to: `ws` and the WS leg of `rtc-with-ws-fallback`, at the WS server; hop-ordered tracks, with or without a `supersedenceKey`.
  - Removed by: Nothing planned.
  - Source: [inbound README](../packages/shared/alm/inbound/README.md) on the superseded held slot ("One stall of the release rule"); `resolveALOutboundCarrierPriorSeq` in [`to-al-outbound-origin-ordering.ts`](../packages/shared/alm/outbound/admission/sequencing/to-al-outbound-origin-ordering.ts). The same on `main` before #1138, which does not change it.
- **Stated limit for 1.0.** A receiver confirms `delivered` for an unordered message, and for an ordered one admitted in order, when it admits it, before the application has it. If the plan at dispatch then drops it, the application never gets it and the confirmation stands.
  - Applies to: Every carrier; receipted sends that are unordered or arrive in order.
  - Removed by: Nothing planned. Correcting it would be a new write in the completion of an unordered message, asked separately.
  - Source: [`compute-al-inbound-admission.ts`](../packages/shared/alm/inbound/admission/compute-al-inbound-admission.ts) (`toImmediateAckStatus`) and [`al-inbound-admitted-delivery.ts`](../packages/shared/alm/inbound/al-inbound-admitted-delivery.ts) (the dispatch's `plan-dropped` and `local-disabled` completions); #1125. Ruled 2026-12-08: left out of item 17 and named here. [R20]
- **Open: added by #1018.** A message id is refused for reuse while its owner row lives: a later copy of the same id and sender is a duplicate whatever dedup key or window it names, for up to an hour (`msgOwnerTtlMs`) on a durable lane and until the deadline plus 30 s on an in-memory lane. On the in-memory lane the hour cap holds for an unreceipted message's live-id marker only; a receipted message's owner row there lives to its deadline plus 30 s, however far that is. Give every new message a new id.
  - Applies to: Every carrier and durability.
  - Removed by: Nothing planned.
  - Source: [inbound README, dedup retention](../packages/shared/alm/inbound/README.md#dedup-retention); #1018. Ruled 2026-11-29: "While owner row lives (Recommended)"; 2026-12-02: "Yes, the id governs (Recommended)", "Keep the row to deadline+30s (Recommended)", then "Keep a small id marker (Recommended)". [S7]
- **Open: added by #1018.** A copy that names another durability than the first copy goes to the other lane's store, whose owner row it does not see, so it is admitted again there.
  - Applies to: Every carrier; a copy whose durability differs from its first copy's.
  - Removed by: Nothing planned.
  - Source: [inbound README, dedup retention](../packages/shared/alm/inbound/README.md#dedup-retention); #1018's review. [S7]
- **Open: added by #1018.** The in-memory lane's owner rows are per instance: a copy that reaches another API instance, or a page that reloaded, finds no owner row there and is admitted again. The WS server's PostgreSQL lane is shared by every instance.
  - Applies to: `ws` and `rtc`; in-memory (volatile) lanes; a cluster, and a reloaded page.
  - Removed by: Nothing planned.
  - Source: [inbound README, dedup retention](../packages/shared/alm/inbound/README.md#dedup-retention); #1018's review. [S7]
- **Open: changed by #1019.** A latest-wins row is keyed by its `supersedenceKey` alone, in a namespace every WS client shares, and a replacement row by message id alone. A room member that names another member's key, or its message id in `replacesMsgId`, supersedes that member's values at the WS server and in a receiving store.
  - Applies to: Every carrier; latest-wins and replacement supersedence.
  - Removed by: #1019 (open): both rows keyed by the proven sender, in the inbound and the outbound admission stores.
  - Source: the comment on inbound latest-wins in [`to-al-publication-stream-key.ts`](../packages/shared/al-contracts/publication/to-al-publication-stream-key.ts); #1008's and #1019's descriptions. Ruled 2026-11-30: "Own streams only (Recommended)". [S7]

## Receipts

- **Stated limit for 1.0.** On a cluster a sender can read a terminal receipt more than once (118 to 161 of 200 sends in five-publisher runs). The client keeps the first terminal settlement: a repeated `complete`, or a `timed-out` after it, settles nothing. Read the handle, not the receipt frames. An `admitted` receipt can repeat too, on one server or a cluster: the server answers each re-sent copy `admitted` again, and the client writes nothing for a repeated receipt.
  - Applies to: `ws`; a cluster; receipted sends.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 16](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); `ws-queue-box-server-cluster-publication.ts`; test "keeps the first terminal settlement when a complete receipt is read twice and a timed-out receipt follows" in `packages/tests/shared/services/ws-queue-box-client-receipt-tracking.test.ts`; #979. The repeated `admitted`: the re-sent copy's `['admitted', 'admitted']` in `packages/tests/shared/services/ws-queue-box-server-ingress.test.ts`, and "writes nothing for a repeated receipt or one about a message this origin never sent" in `ws-queue-box-client-receipt-tracking.test.ts`. Ruled a stated limit on 2026-11-27. [R17]
- **Stated limit for 1.0.** A receipted WS send waits for its server's first answer about 8 s at the defaults (a 2 s timeout and 3 retries), then ends `receipt-exhausted` ("The first hop did not answer after N of M retries."), even when the server admitted it and its `admitted` receipt is late. Under heavy database load treat `receipt-exhausted` as "may have been delivered".
  - Applies to: `ws` and the WS leg of `rtc-with-ws-fallback`; receipted sends.
  - Removed by: Nothing planned; asked again only if one fast ordered track or `main` as merged shows it.
  - Source: `ALOutboundFirstHopWait` in [`al-outbound-first-hop-wait.ts`](../packages/shared/alm/outbound/first-hop/al-outbound-first-hop-wait.ts); [outbound README, "The first-hop wait"](../packages/shared/alm/outbound/README.md#server-receipts-on-ws). Ruled 2026-11-27: the client's first-hop rule stays as it is for 1.0. [R19, decision 17]
- **Stated limit for 1.0.** A receipted send to a recipient whose connection is not ready is charged a retry at each 2 s deadline and ends `receipt-exhausted` after about 9 s; a later release can hand the carrier more than one copy, which the page drops as a duplicate. The receipt decides "held" per attempt, not per recipient: only a first attempt whose every planned copy is still queued charges nothing, and a held send commits one timer row per receipt timeout until its deadline (up to 15 at a 30 s deadline). No message is lost, and none reaches an application twice beyond [at-least-once delivery](#delivery-and-repeats); treat `receipt-exhausted` as "may have been delivered", as above.
  - Applies to: Every carrier; receipted sends to a recipient whose connection is not ready. The about 9 s is the roadmap's figure (row D693); its WS server half, a recipient answering `not-ready`, is not traced in code.
  - Removed by: Nothing planned. A hold per recipient (a send row per recipient per attempt) would remove it, in a slice of its own.
  - Source: [Outbound README, "Receipt ends and the hand-over"](../packages/shared/alm/outbound/README.md#receipt-ends-and-the-hand-over) ("A deadline whose attempt has not left"); `computeALOutboundAttemptDeadline` in [`compute-al-outbound-attempt-deadline.ts`](../packages/shared/alm/outbound/attempt-deadline/compute-al-outbound-attempt-deadline.ts); [`read-al-outbound-send-attempt-held.ts`](../packages/shared/alm/outbound/attempt-deadline/read-al-outbound-send-attempt-held.ts); [`al-outbound-repair-admission.ts`](../packages/shared/alm/outbound/al-outbound-repair-admission.ts). Ruled 2026-12-02: "Stated limit (Recommended)".
- **Stated; not ruled.** A receipted WS send's first-hop wait can spend one of its retries without writing a frame, after a crash between its two commits or when its resend's re-plan drops silently, so it can end `receipt-exhausted` one retry early; an `admitted` receipt that lands between the two commits still lets that one frame out.
  - Applies to: `ws` and the WS leg of `rtc-with-ws-fallback`; receipted sends.
  - Removed by: Nothing ruled; it goes to the design of the receipt rules below (decision 10).
  - Source: `ALOutboundFirstHopWait` in [`al-outbound-first-hop-wait.ts`](../packages/shared/alm/outbound/first-hop/al-outbound-first-hop-wait.ts); [outbound README, "Server receipts on WS"](../packages/shared/alm/outbound/README.md#server-receipts-on-ws). [R10]
- **Stated; not ruled.** A gap renewal can come after the first-hop wait ran out (about 8 s): it finds the message ended and is served nothing. A request past one receiver's repair budget (4 by default) ends the message `repair-exhausted` for every receiver, and its other receivers lose their remaining receipt retries.
  - Applies to: Every carrier; receipted hop-ordered sends. The first-hop wait is the WS client's: `ws` and the WS leg of `rtc-with-ws-fallback`.
  - Removed by: Nothing ruled.
  - Source: [API reference](rallar-api-reference.md#ordering-repair-and-resynchronization) ("An in-window gap is repaired by the sender"). [R10]
- **Stated limit for 1.0.** A repair budget is counted by the receiver's request number: a receiver's requests numbered 1 to `maxRepairs` are served, each charged once however many hops report it, and a higher number finds the budget spent. A request lost on its way counts as spent.
  - Applies to: Every carrier; ordered sends with repair.
  - Removed by: Nothing planned.
  - Source: [API reference](rallar-api-reference.md#ordering-repair-and-resynchronization); `computeALOutboundRepairAttemptCharge` in [`compute-al-outbound-repair-attempt-charge.ts`](../packages/shared/alm/outbound/repair-budget/compute-al-outbound-repair-attempt-charge.ts); `packages/tests/shared/multicast/rtc-two-route-repair-charge.test.ts`. Ruled 2026-11-27: an attempt identity keyed by the receiver alone; how the charge is found was confirmed on 2026-12-03 ("From the count and number (Recommended)"), and that each route's report draws a frame was ruled the same day ("Serve each route (Recommended)"). [R10, decision 10]
- **Stated limit for 1.0.** Over RTC an origin sends a recipient that refused its receipted send (a terminal NACK in its own word) no retry and routes none through it, so a recipient reachable only through that one is not retried, and the receipt ends `receipt-exhausted` by its budget; a copy another hop forwards can still reach it. A receipt that anybody refused ends `failed` with cause `hop-refused` once it owes nobody, even when every other recipient confirmed.
  - Applies to: `rtc` and the RTC leg of `rtc-with-ws-fallback`; receipted sends with more than one recipient.
  - Removed by: Nothing planned.
  - Source: [outbound README](../packages/shared/alm/outbound/README.md); `packages/tests/shared/alm/outbound/al-outbound-terminal-nack-receipt-end.test.ts`; `packages/tests/shared/multicast/rtc-terminal-nack-receipt-end.test.ts`. Ruled 2026-11-27: a terminal NACK that ends only its sender's part of a receipt; confirmed 2026-12-03, "`failed`, hop-refused (Recommended)"; the refusal kept in the receipt row, ruled 2026-12-03, "Widen the row (Recommended)". [R10, decision 10]
- **Stated limit for 1.0.** On `ws` an origin learns that a session refused its receipted send only as `timed-out` at the message deadline, with the refusing session unconfirmed.
  - Applies to: `ws`; receipted room sends.
  - Removed by: Nothing planned. A refusal counted in the receipt record was put to the maintainer and declined for 1.0.
  - Source: `packages/tests/shared/services/ws-queue-box-server-terminal-nack-receipt-end.test.ts`; [receipt record README](../packages/shared/alm/receipt-record/README.md). Ruled 2026-12-03: "Stated limit for 1.0 (Recommended)". [R10, decision 10]
- **Stated limit for 1.0.** Over RTC a room member below a relay can send that relay any number of forged receipt statements about other recipients, and the relay stores and forwards each. The origin never counts a forgery, but a flood can push a recipient's true confirmation out of the relay's last 256, so that recipient can read as unconfirmed and the receipt can end `timed-out` for a message it received.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`; receipted room sends through a relay (signed receipts through relays are a [preview capability](#preview-capabilities)).
  - Removed by: Nothing planned: verifying at the relay was declined.
  - Source: [Inbound README](../packages/shared/alm/inbound/README.md) ("The relay keeps the last 256 child ACKs and the last 256 outside-audience NACKs per message"); roadmap rows D600 and D602; relay-side verification declined by ruling S8ii-R1. [S4]
- **Stated limit for 1.0.** A unicast that names no room and asks a `receiver` receipt has a receipt of one: `admitted` names the addressee alone, its ACK counts on whichever process it reaches, and the receipt ends `complete` or `timed-out`. The addressee is not proven to exist or to be connected: one that nobody is, or that is authenticated in another application or workspace, stays expected and the receipt ends `timed-out`. Send it with `rallar.messages.ws.send({ peerId, ack: 'receiver' })`; under `rtc` and `rtc-with-ws-fallback` the page refuses a peer send that names no room at the call (`$.scope`, `unsupported`). One addressed to its own sender or to the server opens no receipt, and `hop` and `subtree` read the server's own `delivered` ACK.
  - Applies to: `ws`; unicasts that name no room.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 11](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #990; #997; cluster recipe `api-v1-cluster-room-less-unicast`; lane cell `room-less-unicast-receipt`. Ruled 2026-11-29: "A receipt of one (Recommended)", and its write "Approve, same review (Recommended)". [R21]
- **Stated limit for 1.0.** A send expected by more than 256 recipients is admitted and gets no receipt. A receipt the control cannot carry opens nothing.
  - Applies to: `ws`; receipted sends.
  - Removed by: Nothing planned.
  - Source: [Receipt record README, "More than 256 recipients"](../packages/shared/alm/receipt-record/README.md#stated-limits).
- **Stated limit for 1.0.** A send with no first-hop wait (retry `none`, or a kept send whose wait the server's `not-yet-in-sync` ended) whose `admitted` frame is lost reads its terminal receipt alone.
  - Applies to: `ws`; receipted sends.
  - Removed by: Nothing planned.
  - Source: [Receipt record README, "No first-hop wait"](../packages/shared/alm/receipt-record/README.md#stated-limits).
- **Stated limit for 1.0.** The server can lose a receipt count or a terminal receipt (a count whose commit rolls back, a head that expires open, a terminal receipt no outbox row stores). The recipient is then missing from the tally, or the sender reads no terminal receipt. Each loss is counted in the process's memory and read as `almReceipts.losses` in the admin realtime read.
  - Applies to: `ws`; receipted sends.
  - Removed by: Nothing planned.
  - Source: [WS server README, "Receipt losses"](../packages/shared/services/ws-queue-box-server/README.md#receipt-losses); [receipt record README](../packages/shared/alm/receipt-record/README.md#the-terminal-receipt-two-steps); [runbook](rallar-alm-operations-runbook.md#receipt-losses). Ruled 2026-11-28: "State it as a limit, always count it (Recommended)".
- **Stated limit for 1.0.** A burst of terminal receipts that one instance cannot deliver within 30 s leaves rows that expire undelivered, counted nowhere. A crash between the last confirmation and the end makes the receipt late, by at most the deadline, not wrong.
  - Applies to: `ws`; a cluster.
  - Removed by: Nothing planned.
  - Source: [Receipt record README, "A burst of terminal receipts"](../packages/shared/alm/receipt-record/README.md#stated-limits).
- **Stated limit for 1.0.** Every instance of one cluster must share one server name: the receipt record's namespace derives from it.
  - Applies to: `ws`; a cluster.
  - Removed by: Nothing planned.
  - Source: [Receipt record README, "One server name per cluster"](../packages/shared/alm/receipt-record/README.md#stated-limits).
- **Open: changed by #1003.** A control (an ACK or a NACK) the server keeps until it can judge it: a differing control for the same slot is dropped silently, and a replayed control is not checked against the sender's current permissions.
  - Applies to: `ws`; the WS server's inbound and outbound stores.
  - Removed by: A differing control refused with a NACK, and permission checked again on each replay; built in #1003 (open).
  - Source: `plans/active/app-inbox-direct-writes-review.md`, question 1. Ruled 2026-11-29: "Fix both in their own slice (Recommended)". [R1b]
- **Stated limit for 1.0.** Three more on granted receipted unicasts, judged by the sending page from its cached room. Over RTC, a send that states no receipt and takes `receiver` from a carrier's QoS provider default is not judged, and one to an addressee the check would refuse reads `acknowledged` with zero recipients; the facade installs no provider, so only a carrier composed from the package entry can send one. Over RTC, a peer that holds `subscribe` but no active subscription is sent the frame, answers `not-subscribed`, and the receipt runs out: under `rtc` the handle ends `failed`, under `rtc-with-ws-fallback` the send moves to WS, which refuses it `unauthorized`. Under `rtc` alone a cache older than the addressee's grant refuses a send the server would deliver, until the grant's delta or the next snapshot reaches the page.
  - Applies to: `rtc`, `rtc-with-ws-fallback`; granted topics (preview).
  - Removed by: Nothing planned.
  - Source: [API reference, WS And RTC Messages](rallar-api-reference.md#ws-and-rtc-messages), the **Limits:** paragraph on receipted peer sends (#992). Ruled 2026-11-27: state the other three as limits. [T2]

## Capacity

- **Stated limit for 1.0.** A browser session's volatile messages share one bound on both carriers: 1,000 messages and 4 MiB of envelopes (sent and received together; half is the session's own share), a deadline at most 5 minutes ahead, and 64 live ordering tracks of its own ordered volatile sends. A send past a limit ends `rejected` with `{ kind: 'refused', reason: 'capacity', limit }` and no fallback. Poll `rallar.messages.readUsage()` and slow down while `overloaded`; send long-lived messages durable.
  - Applies to: Browser sessions; volatile sends on both carriers.
  - Removed by: Nothing planned.
  - Source: `AL_VOLATILE_SESSION_*` in [`al-volatile-session-budget.ts`](../packages/shared/alm/volatile-budget/al-volatile-session-budget.ts); [API reference](rallar-api-reference.md#ws-and-rtc-messages).
- **Stated limit for 1.0.** While a session is `overloaded`, the RTC carrier's congestion drop also sheds a best-effort RTC room send; that refusal is `capacity` with no `limit`. Handle `failure.limit === undefined` as the count or byte limit.
  - Applies to: Browser sessions; best-effort RTC room sends.
  - Removed by: Nothing planned.
  - Source: [API reference](rallar-api-reference.md#ws-and-rtc-messages).
- **Change ruled; not started.** The RTC carrier hands on at most 20 of a session's own sends a second, with a burst of 20. A send past that is refused `rate-limited` before any attempt. Under `rtc-with-ws-fallback` it is handed to WS at admission. On `rtc` alone it ends there, and a live frame is not sent again; the publication stage has already counted it `admitted`. So a live publication with a cadence under 50 ms needs `rtc-with-ws-fallback`: nothing refuses the cadence, the stage paces to it, and the carrier refuses what is over 20 a second. Control and ACK hand-offs, relay forwards and retransmissions do not count against the limit.
  - Applies to: Browser sessions; a session's own sends on `rtc` and `rtc-with-ws-fallback`.
  - Removed by: Item 38 slice B, after #1122: a floor per stream (topic and message type) in front of this bucket, as slice A (#1126) put in front of the WS server's send buckets, so one busy stream of a page does not take the allowance of its others. Until then every own RTC send of a page draws from the one bucket: AR Eye's director was measured past it from two players, at 37 own sends a second (#1037). Since #1078 the director sends one pose frame a tick on a `live` channel, and was measured at 10.6 own sends a second in rooms of 2, 3, 4 and 8 players, 10.4 of them on RTC and the 0.2 a second of its heartbeat on WS.
  - Source: `toRateLimiter` in [`rate-limiter.ts`](../packages/shared/resilience/rate-limiter.ts), given to the carrier in [`initialise-browser-rtc-runtime.ts`](../packages/shared-web/browser/rtc/initialise-browser-rtc-runtime.ts); [API reference](rallar-api-reference.md#ws-and-rtc-messages); measured in ["A rate above 20 a second on `rtc`"](../packages/shared-test/rallar-bb-test/docs/alm-publication-workload.md#a-rate-above-20-a-second-on-rtc) (#1031). Ruled 2026-12-03: "Read the director first (Recommended)"; ruled 2026-12-05, after that read: "One pose frame a tick (Recommended)" for the director and "Yes, queue a slice" for limits scoped by stream. [P13]
- **Stated limit for 1.0.** A page's live publications of one topic and message type share one lane, one cadence and one stage budget across every room it publishes them in. A page that publishes the same channel in two rooms has them paced together; the streams inside the lane are per room.
  - Applies to: Browser sessions; live publications on both carriers.
  - Removed by: Nothing planned for 1.0. A lane per room is decided with RallarActor, after 1.0.
  - Source: `toALPublicationLaneKey` in [`to-al-publication-stream-key.ts`](../packages/shared/al-contracts/publication/to-al-publication-stream-key.ts), which keys a lane by topic and message type. Ruled 2026-12-02: "Stated limit (Recommended)".
- **Stated limit for 1.0.** The WS server's live resend holds at most 4,096 scheduled messages a process and 128 an origin session, and republishes at most 50 a second (up to 100 in the first second after idle). A send past either bound is not resent. The schedule holds about 5 to 7 MiB a process at most.
  - Applies to: `ws`; API-v1 in `postgres` pub/sub mode.
  - Removed by: Nothing planned.
  - Source: `MAX_SCHEDULED`, `MAX_SCHEDULED_PER_ORIGIN`, `MAX_REPUBLICATIONS_PER_SECOND` in [`ws-queue-box-server-live-resend.ts`](../packages/shared/services/ws-queue-box-server/live-resend/ws-queue-box-server-live-resend.ts); [WS server README, "Bounds"](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); [runbook](rallar-alm-operations-runbook.md#live-resends).
- **Open: added by #1029.** The WS server refuses a frame or message past a capacity limit. The ruled defaults: per connection, frames 200 a second (burst 400) and 1 MiB a second (burst 2 MiB), 400 frames and 4 MiB in flight; per sender session, sends 20 a second (burst 40) and 256 KiB a second (burst 512 KiB), shared by its streams behind a floor per stream (topic and message type) of 2 sends a second (burst 4) and 16 KiB a second (burst 32 KiB) for at most 16 streams, a stream past the 16th drawing from the shared buckets alone (#1126; at most 52 sends and 512 KiB a second a session; by send rate the floors never admit fewer in total than the shared buckets alone, fuzzed over 9,000 single-stream sequences, though under load several individual sends differ; by bytes a byte-bound sender can admit fewer, larger sends, as a pinned sequence shows), 1,000 live messages and 4 MiB (a floor send counts against them too, so a sender on its floors can reach them sooner, and a sender whose floor sends fill them with long deadlines can admit fewer in total than the shared buckets alone would, as a pinned sequence shows), 256 tracks, a deadline horizon of 30 minutes (30 minutes 30 s in the code's default; 60 s for signalling), and sender-chosen ids up to 128 characters. Nothing is stored, delivered or receipted for a refused message. Its sender reads one NACK `overloaded`, at most 10 a second a connection and only on a socket it holds on that server, with no retry-after; a receipted send is offered again at its first-hop deadline (2 s, up to three resends). The admin realtime read counts the refusals as `almCapacity.counts.refused`. The figures are configuration, read at start only, and each server keeps its own state: a session that reconnects to another server meets fresh buckets there.
  - Applies to: `ws`; every deployment. Controls are judged by the frame limits only.
  - Removed by: Nothing planned.
  - Source: `WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS` in [`ws-queue-box-server-capacity-limits.ts`](../packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts); [WS server README, "Capacity gates"](../packages/shared/services/ws-queue-box-server/README.md#capacity-gates) (#964, #978, #994, #1029); [runbook](rallar-alm-operations-runbook.md#capacity-counters). Ruled 2026-11-28: "These figures, enforced only after a counting-only slice (Recommended)". The answers, the NACK budget with its burst of 10, the configuration key `wsCapacityLimits` and the absence of a count-only switch were confirmed by the maintainer on 2026-12-03 (D1, D2, D4 to D9, D11). The stream floors were ruled on 2026-12-08: "a floor bucket per stream in front of the ruled session bucket", enforced with the slice (item 38, Q1 to Q4, Q8); Q8 was asked again on 2026-12-08 on the true premise, that the floors can bring a sender to its live-message bounds sooner, a third time on 2026-12-09 on the bucket-edge premise, a fourth time on 2026-12-09 on the fuzzed premise, that the floors never admit fewer in total but can refuse several sends the shared buckets alone admit, and a fifth time on 2026-12-09 on the full premise, that this holds for the rate buckets only and a sender whose floor sends fill the ledger with long deadlines can admit fewer, and a sixth time on 2026-12-09 on the corrected bytes premise, that the never-fewer claim holds for the send-rate bucket only and a byte-bound sender can admit fewer, larger sends, and answered "Keep enforcing (Recommended)" each time. [S7, decision 11, P13]
- **Open: added by #1029.** A refusal no retry can cure is answered `overloaded` like any other: a deadline past the horizon (`deadline-horizon`), a sender-chosen key over 128 characters (`id-length`), or a cost above a bucket's burst. A receipted send offers it three more times, 2 s apart, and then ends `receipt-exhausted`. Keep deadlines within 30 minutes and every sender-chosen key within 128 characters.
  - Applies to: `ws`; receipted sends.
  - Removed by: Nothing planned. A terminal NACK reason for these three, the alternative to D3, would end such a send at once.
  - Source: [WS server README, "Capacity gates"](../packages/shared/services/ws-queue-box-server/README.md#capacity-gates); [`compute-al-outbound-control-admission.ts`](../packages/shared/alm/outbound/compute-al-outbound-control-admission.ts) (`mayALOutboundControlEndSend`). Confirmed by the maintainer on 2026-12-03: "`overloaded` for all (Recommended)" (D3). [S7]
- **Open: added by #1029.** A WS send that asks no logical receipt (`ack: 'none'`, `hop`, `subtree`) is not offered again by the transport when the server refuses it for capacity. An ordered one is repaired when its next sequence draws a gap NACK; an unordered one is lost, and the `overloaded` NACK on the wire is its only trace. Ask `receiver` for a send that must arrive.
  - Applies to: `ws`; sends that ask no logical receipt.
  - Removed by: Nothing planned.
  - Source: [WS server README, "Capacity gates"](../packages/shared/services/ws-queue-box-server/README.md#capacity-gates); `packages/tests/shared/services/ws-queue-box-client-own-hop-retry.test.ts`. The router's per-topic payload cap answers `overloaded` the same way. [S7]
- **Stated limit for 1.0.** A configured rate figure must refill in whole milliseconds: a burst must be a multiple of `perSecond / gcd(perSecond, 1000)` (any burst at 20 a second, multiples of 32 KiB at 256 KiB a second). API-v1 refuses such figures when it decodes its configuration (`wsCapacityLimits`, or `RALLAR_WS_CAPACITY_LIMITS_JSON`), and the counts refuse to construct on figures `validateWsQueueBoxServerCapacityLimits` refuses, so no server starts on them. Limits are contract; figures are configuration.
  - Applies to: `ws`; operators who configure the caps.
  - Removed by: Nothing planned.
  - Source: `createWsQueueBoxServerRateLimiter` in [`ws-queue-box-server-capacity-limits.ts`](../packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts); [`ws-queue-box-server-capacity-counts.ts`](../packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts) (#994). Ruled 2026-11-28: "Limits are contract, figures are configuration (Recommended)".
- **Stated limit for 1.0.** Rallar Web refuses a payload over 64 KiB (65,536 bytes of UTF-8) or an envelope over 128 KiB (131,072 bytes) at the call, with `{ kind: 'refused', reason: 'oversized' }`, so it never sends one. `defaults.messages.maxPayloadBytes` can lower the payload limit, never raise it. Only a raw or modified client meets the server's size limits below.
  - Applies to: Browser sessions on every carrier.
  - Removed by: Nothing planned.
  - Source: `BrowserMessageInputValidator` in [`browser-message-input-validator.ts`](../packages/shared-web/browser/messages/browser-message-input-validator.ts) and `readAdmissionRefusal` in [`browser-rallar-message-dispatch.ts`](../packages/shared-web/browser/messages/browser-rallar-message-dispatch.ts); `readMessageMaxPayloadBytes` in [`browser-communication-composition.ts`](../packages/shared-web/browser/composition/browser-communication-composition.ts); `AL_MESSAGE_RESOURCE_LIMITS` in [`al-message-resource-limits.ts`](../packages/shared/al-contracts/al-message-resource-limits.ts). Ruled 2026-11-30: "Stands; trace the sizes (Recommended)", that is, the limits page and the caps contract state each size exactly. [S7]
- **Stated limit for 1.0.** The WS server meets a client frame with four size limits, in this order. (1) A WebSocket message over 16 MiB (Bun's default `maxPayloadLength`, which the API does not set) closes the connection with code 1009. (2) A frame over 131,072 bytes (the UTF-8 of the raw frame text, whitespace included) is dropped before it is parsed. (3) The message decoder drops a message whose payload is over 65,536 bytes, whose envelope re-measured as canonical JSON is over 131,072 bytes (re-escaping can push a payload under 64 KiB over it), or that breaks the route-id (128 characters), collection (256 entries), hop (64) or visited-peer (64) limits. (4) A carried topic whose limit is below 64 KiB (its own `maxPayloadBytes`, else the router's advertised one) refuses a larger payload before admission, and the sender gets a NACK `overloaded`. Limits 2 and 3 drop silently: no reply and no log line. The capacity counts do not see a frame limit 2 drops; the connection gate judges a frame limit 3 drops before the drop. A topic cap above 64 KiB has no effect, since limit 3 applies first.
  - Applies to: `ws`; every deployment. A guest socket applies limits 2 and 3 earlier, as silently.
  - Removed by: Nothing planned.
  - Source: (1) [`to-api-bun-serve-options.ts`](../apps/api-v1/src/runtime/to-api-bun-serve-options.ts) sets no `maxPayloadLength`; (2) `maxMessageBytes: AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes` in `registerSocketIngress` of [`ws-queue-box-server-service.ts`](../packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts) with no `onRejected`, and `validateJsonMessageSize` in [`json-web-socket-server.ts`](../packages/shared/websocket/json-web-socket-server.ts); (3) [`al-message-persistence-validation.ts`](../packages/shared/al-contracts/al-message-persistence-validation.ts) and [`al-message-resource-limits.ts`](../packages/shared/al-contracts/al-message-resource-limits.ts); (4) `isRallarServerWsOversizedPayload` in [`is-rallar-server-ws-oversized-payload.ts`](../packages/shared/api/ws-topic-policy/is-rallar-server-ws-oversized-payload.ts) and the `oversized` rejection with reason `overloaded` in [`rallar-server-ws-router.ts`](../packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts), default `RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES`. The caps session's trace of 2026-11-30, with a probe at each boundary. Ruled 2026-11-28: "Keep dropping it silently, as today (Recommended)", asked of 256 KiB; the code drops at 128 KiB. Ruled 2026-11-30: "Stands; trace the sizes (Recommended)". [S7]
- **Stated limit for 1.0.** The server puts no size limit on a frame it sends on an ordinary socket, short of Bun's limits and its backpressure close. A receiving page drops a WS frame over 128 KiB silently, and an RTC receiver drops a frame over 128 KiB.
  - Applies to: Every carrier; frames to a page.
  - Removed by: Nothing planned.
  - Source: [`json-web-socket-server.ts`](../packages/shared/websocket/json-web-socket-server.ts) (send); [`to-api-bun-serve-options.ts`](../apps/api-v1/src/runtime/to-api-bun-serve-options.ts) (`closeOnBackpressureLimit`); [`json-web-socket-client.ts`](../packages/shared/websocket/json-web-socket-client.ts) and [`ws-queue-box-client-service.ts`](../packages/shared/services/ws-queue-box-client-service.ts) (page); [`web-rtc-rx-streamer-service.ts`](../packages/shared/services/web-rtc-rx-streamer-service.ts) (RTC). The caps session's trace of 2026-11-30.
- **Stated limit for 1.0.** No room-level cap and no cap on connection floods: the caps defend against one member, not against many sessions together.
  - Applies to: `ws`; every deployment.
  - Removed by: Nothing planned.
  - Source: Ruled 2026-11-28: "No: the threat is one member (Recommended)". [S7]
- **Stated limit for 1.0.** The capacity counts (`almCapacity.counts`) are process-local, as every ALM counter is, and nothing resets them: read each API process. A frame the socket drops for its size is not counted.
  - Applies to: `ws`; a cluster.
  - Removed by: Nothing planned.
  - Source: [WS server README, "Capacity gates"](../packages/shared/services/ws-queue-box-server/README.md#capacity-gates) (#994, #1029); [runbook](rallar-alm-operations-runbook.md#capacity-counters).
- **Blocker for 1.0; fix not started.** Hosted scale is not measured: no hosted run of the publication workload family exists yet, and the first hosted rung has not run, so this page states no capacity figure for a hosted deployment.
  - Applies to: Every deployment.
  - Removed by: The first hosted rung, passed (1.0 criterion 5).
  - Source: [P1; 1.0 criterion 5]

## Carriers

Some carrier differences stay by design: `exclusive` over WS only; `world` refused on RTC; a send to
the server peer refused on `rtc`; RTC unicast never relayed; over WS the server is the one gap
requester; a room audience over 256 sessions refused on RTC (handed to WS under the fallback
strategy); relays can read a payload on RTC, so a topic that needs subscriber-only bytes stays on
`ws`; an unread revoke takes 20 to 60 s on RTC; RTC signs and WS trusts the server's channel; a
topic the WS server does not carry is a peer-only topic that RTC still carries; a topic's fanout
says what the WS server does with its own copy, so a fanout of `none` still reaches the room's
peers over RTC. The
[carrier matrix](../packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md) states each
with its proof. Ruled 2026-11-27: the by-design differences are confirmed as written, and a unit
test or a documented limit may prove a cell the lane cannot stage.

- **Stated limit for 1.0.** An exclusive claim (`ownership: 'exclusive'`) is decided by the WS server alone, and RTC refuses it. Its lease is the message's lifetime, at most 5 minutes for a volatile send (a longer `ttlMs` is refused `capacity`/`age`); there is no renewal or release call. A holder renews by sending again. A receiver that refuses the claiming message, or a holder that leaves, frees nothing until the lease ends, so name the lifetime the decision needs.
  - Applies to: `ws`, `rtc-with-ws-fallback`; sends with `ownership: 'exclusive'`.
  - Removed by: Nothing planned.
  - Source: [API reference, Exclusive Ownership](rallar-api-reference.md#exclusive-ownership); matrix row `exclusive-claim`; lane cells `claim-first-wins`, `claim-expires-reclaims`, `claim-refused-on-rtc`. Ruled 2026-11-29: the exclusive claim is a 1.0 mode, "1.0 mode (Recommended)".
- **Stated limit for 1.0.** No RTC receiver checks a room send's `contextId`. The browser refuses a room send whose `contextId` is not its room at the call (`context-room-mismatch`) and the WS server refuses it `unauthorized`, but a frame that did not pass the call's check (a modified client's, or one an earlier release stored and this one retries) is still delivered over RTC.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`.
  - Removed by: Nothing planned.
  - Source: [API reference](rallar-api-reference.md#ws-and-rtc-messages); #937; #943; matrix row `room-send-naming-another-room`. Ruled 2026-11-27: the browser refuses at the call; no check is added at an RTC receiver. [S3]
- **Stated limit for 1.0.** A `supersedenceKey` is scoped to its sender: latest-wins keeps one stream per sender and key, so two senders naming one key keep two streams and neither supersedes the other, and a `replacesMsgId` reaches only the sender's own messages. An application that wants one value across senders names it in its own state, not in one key. The sender a stream is kept under is proven on every carrier, so no member can supersede another's stream: the WS server proves a client's sender, a browser takes it from the server over WS, and over RTC every room send carries its origin's signature, which every hop checks before it plans, forwards or delivers (#1005). The RTC copies still sent unsigned are those that are no room send, a unicast or a copy room-scoped by its topic alone, and each must arrive over its sender's own channel, which no relay forwards.
  - Applies to: Every carrier; latest-wins sends.
  - Removed by: Nothing planned; it is the contract.
  - Source: [API reference, Edge Order, "A supersedence key is its sender's"](rallar-api-reference.md#edge-order); [inbound README](../packages/shared/alm/inbound/README.md) and [outbound README](../packages/shared/alm/outbound/README.md) on the supersedence rows; `isRtcPublisherProofRequired` in [`is-rtc-publisher-proof-required.ts`](../packages/shared/multicast/publication/is-rtc-publisher-proof-required.ts) and `isALSenderBoundToPeer` in [`read-al-inbound-message-authorization.ts`](../packages/shared/alm/inbound/read-al-inbound-message-authorization.ts); #1005; #1019. Ruled 2026-11-30, "Own streams only (Recommended)", and 2026-12-02, "At the store row key (Recommended)", "msg.id.senderId (Recommended)", "Key it by sender (Recommended)", "Scope outbound too (Recommended)". [S1, S2, S7]
- **Stated limit for 1.0.** A page whose publication key could not be created sends its gap request for an `ack: 'none'` RTC room send unsigned: the origin admits it directly, but a relay refuses to forward it (`missing-proof`), so such a page behind a relay gets no repair and recovers by resync or the track's expiry. A relayed request for a recipient the room no longer keys is refused `unknown-key`.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`; `ack: 'none'` hop-ordered room sends through a relay.
  - Removed by: Nothing planned.
  - Source: `RtcReceiptProofSigner` in [`rtc-receipt-proof-signer.ts`](../packages/shared/multicast/receipt-proof/rtc-receipt-proof-signer.ts); [`read-or-create-publication-crypto.ts`](../packages/shared/signature/read-or-create-publication-crypto.ts); the relayed cases pinned in [`rtc-relay-gap-repair.test.ts`](../packages/tests/shared/multicast/rtc-relay-gap-repair.test.ts); roadmap rows D728 and D791; #1005.
- **Stated limit for 1.0.** A page without WebCrypto (outside a secure context, such as plain `http` on a LAN address) can neither send nor receive an RTC room send: every room send over RTC carries its origin's signature, which such a page can neither make nor check. Its own room sends are refused `unsupported` over RTC, so `rtc-with-ws-fallback` sends them over WS and `rtc` alone ends `rejected`. A room send addressed to it over RTC is refused there: a receipted one's receipt runs out and `rtc-with-ws-fallback` then hands it to WS, which delivers it; an unreceipted one is lost to that page. Serve the application over `https`.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`; room sends.
  - Removed by: Nothing planned.
  - Source: `isRtcPublisherProofRequired` in [`is-rtc-publisher-proof-required.ts`](../packages/shared/multicast/publication/is-rtc-publisher-proof-required.ts); the sender's refusal in [`rtc-signed-publication-carrier.test.ts`](../packages/tests/shared/multicast/publication/rtc-signed-publication-carrier.test.ts) and the WS hand-over of that refusal in [`browser-room-send-signing.test.ts`](../packages/tests/shared-web/messages/browser-room-send-signing.test.ts) (shown for a key not yet registered); the receiver's in [`rtc-publication-proof-verifier.test.ts`](../packages/tests/shared/multicast/publication/rtc-publication-proof-verifier.test.ts); [API reference](rallar-api-reference.md#ws-and-rtc-messages); roadmap row D791; #1005. [S1, S2]
- **Change ruled; not started.** A peer-addressed send to the server under `rtc-with-ws-fallback` is refused at the call (`$.peerId`, `unsupported`). Send it with `strategy: 'ws'` until it is routed.
  - Applies to: `rtc-with-ws-fallback`.
  - Removed by: Routing the send over WS under that strategy; the refusal stays under `rtc`.
  - Source: `validateBrowserPeerServer` in [`create-browser-unicast-message.ts`](../packages/shared-web/browser/messages/create-browser-unicast-message.ts); `packages/tests/shared-web/messages/browser-rtc-peer-send.test.ts`. Ruled 2026-11-27: under that strategy the send is routed over WS. [T5, decision 16]
- **Stated limit for 1.0.** A reply travels over WS whatever carrier the request used. A reply that arrives over RTC is dropped `reply-late` (cause `unobserved`). A request on a topic WS cannot carry resolves `unanswerable` at the call. A request that resumes after a reload has no handle and no reply slot.
  - Applies to: Every carrier; `awaitReply` and `message.reply`.
  - Removed by: Nothing planned for 1.0.
  - Source: [API reference, "Replies"](rallar-api-reference.md#replies); #930. [T3, A9]
- **Blocker for 1.0; fix not started.** The hand-over of `rtc-with-ws-fallback`, the browser's default strategy, does not keep one lifecycle: a durable RTC message resumed after a reload hands over to WS once the reloaded page owns the session's durable work, which runs none of its work before the page watches it, but it has no handle, so its end is read only from the `resumed-send-outcome` outbound diagnostic, and a resumed send whose stored row another build wrote is skipped and stated as `resumed-send-refused` ([Upgrade skew](#upgrade-skew)); a handed-over message leaves its ordering and supersedence track on the first carrier; a handed-over send that WS then holds reads `submitted` to its 30 s deadline and `expired` after it; a session that never subscribes after a hand-over stays expected and unconfirmed on WS. #1114 (open) changes the last: the WS dequeue records such a session outside the receipt when the room holds it connected, as RTC's `not-subscribed` answer does, so the handle reads `acknowledged` (B6); one the room does not hold connected still stays expected on both carriers.
  - Applies to: `rtc-with-ws-fallback`.
  - Removed by: One lifecycle across the hand-over; starts with a design, since part needs a receipt field (a protocol change). The design is in #1006 (open).
  - Source: Carrier matrix proofs marked `unproven` for the fallback strategy; `packages/tests/shared-test/alm-carrier-matrix.test.ts`; for B6, #1114's `WsQueueBoxServerDequeueAuthority.readUnroutedFrozenRecipients` and its `hand-over-frozen-unsubscribed` lane cell. [T1, T4]
- **Stated; not ruled.** A receiptless durable send that the replaced owner's batch was still sending when another tab of the session took over the durable work is listed as resumed by the new owner, and then sent by the old batch, which settles it only on its own page. Nothing on the new owner's page ends it: its `resumed-send-outcome` reads `expired` at the send's deadline, although the frame went out over RTC; and if a WS send of its ordering track is admitted first inside that deadline, it is handed over and goes out again over WS, which the receiver's dedup row absorbs. The listing cannot tell a batch still running elsewhere from one that died, whose send the new owner then runs and settles itself: a released ownership proves nothing about a batch still running. It needs two tabs of one session, a takeover with a batch in flight, and a receiptless send with a WS fallback; a batch hands on nothing after 5 s, half its 10 s lease, so only a send that batch had already handed on is exposed. A send that asks for a receipt is not exposed: its open receipt lists it, and the new owner's lane settles it.
  - Applies to: `rtc-with-ws-fallback`; receiptless durable sends; two tabs of one session.
  - Removed by: Nothing planned; ending it needs the new owner to learn of a send another page completed, which the session channel does not carry.
  - Source: `readALOutboundWorkingMessages` in [`read-al-outbound-working-messages.ts`](../packages/shared/alm/outbound/fallback-carrier/read-al-outbound-working-messages.ts) and `readALOutboundResumedFallbacks` in [`read-al-outbound-resumed-fallbacks.ts`](../packages/shared/alm/outbound/fallback-carrier/read-al-outbound-resumed-fallbacks.ts); `ALWorkEngineMembership` in [`al-work-engine-membership.ts`](../packages/shared/alm/work/al-work-engine-membership.ts); `packages/tests/shared/alm/outbound/al-outbound-resumed-fallbacks.test.ts` ("reads a receiptless send a replaced owner's running batch then sends, which nothing on this page settles"); #1070. [T1]
- **Blocker for 1.0; fix not started.** Under `rtc-with-ws-fallback` a recipient the WS server left out of a WS-leg send reads a gap the RTC origin cannot serve, and its track stalls until resync or expiry, in three cases: the server's dequeue dropped the session after the route captured the audience, the send asked no logical receipt, or `admitted` arrived after `complete`. A genuine late joiner can ask a range the RTC origin cannot serve and waits out its 7 to 10.5 s hold.
  - Applies to: `rtc-with-ws-fallback`; hop-ordered room tracks.
  - Removed by: Part of the one-lifecycle work above.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization). [R5, T1]
- **Blocker for 1.0; fix not started.** Under `rtc-with-ws-fallback` a server copy can read as an omission while the RTC frame for an earlier sequence is in flight, since the server's record does not count the RTC origin's sends; that frame then arrives stale.
  - Applies to: `rtc-with-ws-fallback`; hop-ordered room tracks.
  - Removed by: Part of the one-lifecycle work above.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization). [T1]
- **Stated limit for 1.0.** A relay whose page unloads or crashes has no time to drain: the members below it get no live frame until the next layout is accepted, about 0.8 to 1.6 s in local runs.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`; `live` sends through a relay.
  - Removed by: Nothing planned for 1.0.
  - Source: [plan item 22](../plans/active/alm-v1-production-readiness.md) and #1011. Ruled 2026-11-30: "State it as a 1.0 limit (Recommended)". [plan item 22, ruling 5]
- **Stated; not ruled.** A relay's departure that fails after its drain (a 5xx or a network failure) rejects `rooms.leave` and leaves the session marked draining, so the room keeps planning it out while it still relays over the layout it holds. It stays so until the app retries the leave, the page reconnects with a new presence generation, or the presence lease ends.
  - Applies to: `rtc`; `rooms.leave` of a relay.
  - Removed by: Nothing planned; retry the leave.
  - Source: [API reference, `rooms.leave`](rallar-api-reference.md); `packages/tests/shared-web/rooms/leave-room-relay.test.ts`; #1011. [plan item 22]
- **Stated; not ruled.** A drain's re-plan is frozen as any re-plan is while the room's lifecycle stage freezes topology work (`connecting`, `reconnecting`). The relay then sees no promotion, waits its 5 s cap and leaves as it did before the drain, so the members below it can lose live frames until the next layout. A drain the server does not mark because the room has already replaced the relay layout the browser holds leaves at once: the drain's answer names the newer accepted layout. A drain that fails (a 5xx after the retries, a timed-out command) leaves at once, as before the drain.
  - Applies to: `rtc`; a relay that leaves while its room connects or reconnects.
  - Removed by: Nothing planned.
  - Source: `resolveGroupTopologyWorkDisposition` in [`resolve-group-topology-work-disposition.ts`](../packages/shared/api/group-lifecycle/resolve-group-topology-work-disposition.ts); `RELAY_DRAIN_PROMOTION_CAP_MS` in [`leave-room.ts`](../packages/shared-web/browser/rooms/leave-room.ts); #1011. [plan item 22]
- **Stated; not ruled.** A topic the WS server does not carry (implicit topics off and no declaration, or a type a granted topic's declarations do not name) is carried over RTC and refused on a WS leg, at the origin: `rejected`, `refused` `unsupported`. Under `rtc-with-ws-fallback` such a send rides RTC and a hand-over to WS ends it `rejected`. Declare the topic on the server if both carriers must carry it.
  - Applies to: Every carrier; servers with `allowImplicitUserTopics: false`, and granted topics declared per type.
  - Removed by: Nothing planned; decided under the maintainer's overnight instruction of 2026-12-02, to be confirmed.
  - Source: [API reference, Topic Policy](rallar-api-reference.md#topic-policy); matrix row `topic-ws-does-not-carry`; `packages/tests/shared-web/messages/publication/browser-topic-policy-dispatch.test.ts`. [A7]
- **Stated limit for 1.0.** A send whose payload is over the `maxPayloadBytes` its topic's declaration states is refused at the origin on every carrier: `rejected`, `refused` `oversized`, no attempt. It binds a peer-to-peer send that no server would have carried. The CRDT topics declare a limit (16 KiB for an update, 64 KiB for a sync frame): a CRDT update over the update topic's declared 16 KiB, which peers used to receive over RTC while the server refused it, is refused at the origin on every carrier, and CRDT refuses such an edit before it is applied. `applyLocal` and the ten mutation methods that call it build the edit's update, measure it after encryption against the smaller of the update topic's limit in the topic policy the page read at its last connect (its declared limit, else the router's advertised limit when the server carries the topic), which it keeps through a disconnect and a logout until its next connect reads the policy again, and the page's own payload limit, and over it answer `Left` `{ kind: 'refused', reason: 'oversized', payloadBytes, maxPayloadBytes }`: the edit never enters the document, and nothing of it is pending, stored, or sent to other tabs or carriers. Before the page has read any topic policy it measures against its own limit only, so an edit within that limit is applied and answers `Right` even when it is over the update topic's limit; the same holds when that limit falls at a reconnect. The page refuses that update when it sends it: it stays pending and is listed in `failedPendingUpdates()` with `retryable: false`, counted by `health().failedPendingUpdateCount` and still by `pendingUpdateCount`; nothing removes it from either list. The server never stores it. A peer receives it only inside a sync response it asked this page for, under the sync frame's 64 KiB limit. The page's later updates name it as a parent, so a peer that has not received it holds them as dependency-blocked. A manual `sync()` sends it again, is refused again, and leaves the listed entry as it is; when it sent nothing else it ends `deferred` with the first reason a carrier gave during that sync, which is the refusal's text when the refused update is the only one pending and its first carrier refused it. The application learns of such a refusal from `failedPendingUpdates()` and `health()`. A refusal the server sends after the send, which only a page holding an older policy than its server meets, is not stated this way.
  - Applies to: Every carrier; topics whose declaration states `maxPayloadBytes` (the CRDT topics, Relic's command and AI planning topics).
  - Removed by: Nothing planned. CRDT states the refusal to the application since #1044 (ruled 2026-12-03: "Refuse, and CRDT tells the app (Recommended)"), and the edit is now refused before it is applied, built in #1044 (ruled 2026-12-05: "Refuse before applying, in #1044 (Recommended)"); a way to discard a failed update is not built.
  - Source: [API reference, Topic Policy](rallar-api-reference.md#topic-policy); matrix row `payload-over-declared-topic-limit`; `isRallarServerWsOversizedPayload` in [`is-rallar-server-ws-oversized-payload.ts`](../packages/shared/api/ws-topic-policy/is-rallar-server-ws-oversized-payload.ts); `computeRallarCrdtUpdateRefusal` in [`compute-rallar-crdt-update-refusal.ts`](../packages/shared-web/browser/crdt/compute-rallar-crdt-update-refusal.ts); `resolveRallarCrdtOversizedRefusal` in [`resolve-rallar-crdt-oversized-refusal.ts`](../packages/shared-web/browser/crdt/resolve-rallar-crdt-oversized-refusal.ts); [CRDT guide, A refused update](rallar-crdt-guide.md#a-refused-update). Ruled 2026-12-03: "Bind on every carrier (Recommended)". [A7]
- **Stated limit for 1.0.** A send whose payload is over the WS server's own payload limit, on a topic the server carries that no declaration limits (an implicit topic, or a declared one that states no `maxPayloadBytes`), is refused at the origin on every carrier: `rejected`, `refused` `oversized`, no attempt. The server advertises that limit as `wsTopicPolicy.maxPayloadBytes`: the router's `maxPayloadBytes` option, 64 KiB when absent. It does not bind a topic the server does not carry, which is a peer-only topic. The page's own limit is 64 KiB and answers first, with the same reason, so the router's limit is felt only when a server sets it under 64 KiB; no composition in this repository does.
  - Applies to: Every carrier; topics the WS server carries that no declaration limits, on a server that sets its own limit under 64 KiB.
  - Removed by: Nothing planned; it is the contract.
  - Source: [API reference, Topic Policy](rallar-api-reference.md#topic-policy); matrix row `payload-over-router-limit`; `isRallarServerWsOversizedPayload` in [`is-rallar-server-ws-oversized-payload.ts`](../packages/shared/api/ws-topic-policy/is-rallar-server-ws-oversized-payload.ts). Ruled 2026-12-05: "Advertise and bind it (Recommended)". [A7]
- **Stated limit for 1.0.** A send on a topic the server declares `scope: 'room'` whose targets name no room `GroupRef` is refused at the origin on every carrier: `rejected`, `refused` `unauthorized`, no attempt. "Names no room" means the targets carry no `GroupRef`, as a world send or a unicast that states none; a bare room id, such as a `room.` topic's route context, is not a room identity. The router refuses the same send `unauthorized` before its room authorizer. So a custom `authorizeRoomMessage` that admitted such a send by room id alone no longer sees it, and API-v1 answers a roomless send that stamped a snapshot floor `unauthorized`, where it answered `not-yet-in-sync`. Under strategy `rtc` a world send on such a topic now ends `unauthorized` at the origin, where its RTC leg answered `unsupported`. A granted topic's roomless send keeps `unsupported`, on the page and in the router, which both ask it before the scope rule; an oversized roomless send on a granted topic reads `oversized` at the page, which asks the payload limit first, and `unsupported` at the router. Two roomless sends get a different reason from the page and from the server. The page refuses them at the call: a world send on a `room.` topic (`$.topicId`, `world-on-room-topic`), and a room or principal send that resolves no room (`missing-room`, `missing-room-ref`). A client that sends either anyway meets the WS service before the router: a world send on a `room.` topic, or a principal send that names no room, gets `malformed` (NACK `no-route`); a room broadcast that names no `GroupRef` does not decode, and the service drops it with no answer.
  - Applies to: Every carrier; topics declared `scope: 'room'` and not `granted`, such as `room.crdt`, Relic's `room.relic.command`, the game authority topics, and API-v1's `roomScopedWsTopics` topics. A granted topic's roomless send keeps `unsupported`.
  - Removed by: Nothing planned; it is the contract.
  - Source: [API reference, Topic Policy](rallar-api-reference.md#topic-policy); matrix row `room-scoped-send-without-room`; `isRallarServerWsRoomlessRoomTopicSend` in [`is-rallar-server-ws-roomless-room-topic-send.ts`](../packages/shared/api/ws-topic-policy/is-rallar-server-ws-roomless-room-topic-send.ts). Ruled 2026-12-05: "Advertise scope, refuse at origin (Recommended)"; what "names no room" means, answered 2026-12-06: "No room GroupRef (Recommended)". [A7]
- **Stated limit for 1.0.** The page does not know a declared topic's `validate` and `authorize` callbacks. The WS server refuses by them after the send (`no-route`, `unauthorized`), a receiptless handle then stays `transport-accepted`, and over RTC nothing checks them.
  - Applies to: `ws` (after the send); `rtc` and the RTC leg of `rtc-with-ws-fallback` (never).
  - Removed by: Nothing planned; the callbacks are server code and cannot be advertised.
  - Source: [API reference, Topic Policy](rallar-api-reference.md#topic-policy); the callbacks' refusals in [`rallar-server-ws-router.ts`](../packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts). [A7]
- **Stated limit for 1.0.** A copy a relay handed over while it was an authorized neighbour is delivered after that relay left the room or was removed. The copy carries its origin's signature, so the relay vouches only for when it handed it over.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`.
  - Removed by: Nothing planned.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization); #965; #1005.

## Upgrade skew

ALM keeps no compatibility window between builds: the roadmap's rule of 2026-09-08 says incompatible
browser storage is refused and kept, "no data migration, no compatibility window". Ruled
2026-11-27: no wire freeze for 1.0, and a written upgrade rule, in which web and API deploy
together, an open tab is told to reload, this page lists what a skew costs, and an unreadable
browser store is reclaimed. The rule is [the upgrade rule](rallar-alm-upgrade-rule.md#the-rule). No
window below has been run against a previous build.

- **Stated limit for 1.0.** A page loaded before the NACK became `al.control.nack.v5` has every NACK it sends refused `unsupported`, on `rtc` and by the server on `ws`, until it reloads, and it refuses the new pages' NACKs. Gap repair does not work for it in that window. A retained `send-control` or `admit-control` row that holds a NACK is dropped once as corrupt, and an origin's previous-build `nacks` history row that holds a gap NACK fails to decode until it expires (30 minutes).
  - Applies to: Every carrier; an open tab across a deploy.
  - Removed by: Telling an open tab to reload ([upgrade rule](rallar-alm-upgrade-rule.md#telling-an-open-tab-to-reload)), not built.
  - Source: `AL_CONTROL_NACK_TYPE_ID` and `isALControlTypeId` in [`al-control-type-ids.ts`](../packages/shared/al-contracts/al-control-type-ids.ts); roadmap row D734.
- **Stated limit for 1.0.** Over RTC an older hop refuses a signed unreceipted room send (`proof-not-required`), and a newer hop refuses an older origin's unsigned one; a receipted send also loses its receipt, which runs out after about three 2 s windows (about 6 s), and `rtc-with-ws-fallback` then hands it to WS. An unreceipted send is not handed over, so a room of mixed tabs loses its unreceipted RTC room sends between them until the older tabs reload. An older build marked most inbound owner rows origin-authenticated, every WS-delivered copy's among them; a newer tab on the same IndexedDB cannot decode such a row until the message's retention ends.
  - Applies to: `rtc`, `rtc-with-ws-fallback`; room sends.
  - Removed by: Telling an open tab to reload, not built.
  - Source: `isRtcPublisherProofRequired` in [`is-rtc-publisher-proof-required.ts`](../packages/shared/multicast/publication/is-rtc-publisher-proof-required.ts); roadmap rows D759 (limit 4) and D791; #1005. The older build's side is not verified for this page.
- **Open: added by #1029.** A tab loaded before #1008 sends a `supersedenceKey` of 160 characters or more on every live-channel send over WS. The WS server refuses each under the 128-character id rule (`id-length`) and answers `overloaded`, so such a tab loses its live-channel sends over WS until it reloads. Live-channel sends over RTC are not affected: the key reaches no WS server there.
  - Applies to: `ws`; live channels; an open tab across a deploy.
  - Removed by: Telling an open tab to reload ([upgrade rule](rallar-alm-upgrade-rule.md#telling-an-open-tab-to-reload)), not built.
  - Source: [`validate-ws-queue-box-server-message-keys.ts`](../packages/shared/services/ws-queue-box-server/capacity/validate-ws-queue-box-server-message-keys.ts); [WS server README, "Capacity gates"](../packages/shared/services/ws-queue-box-server/README.md#capacity-gates). Confirmed by the maintainer on 2026-12-03 (D10), in the maintainer's words "No legacy to retain, no migration logic or code": enforce now, with no exemption for the key. [S7]
- **Stated limit for 1.0.** A buffered ordering slot that the previous build wrote fails strict decoding until the expiry sweep removes it (the message's lifetime, or 60 minutes), and until then every admission on that one ordered track stalls. It holds in the browser and on the server.
  - Applies to: Every carrier; hop-ordered tracks with buffered messages at the deploy.
  - Removed by: Nothing planned.
  - Source: The slot's `copyCarriers` decoding in [`al-inbound-ordering-validation.ts`](../packages/shared/alm/inbound/al-inbound-ordering-validation.ts); roadmap row D726.
- **Stated limit for 1.0.** In a mixed-version API cluster, an instance running code from before the cluster notice carried `droppedSessionIds` refuses such a notice as malformed, so its sessions miss live delivery of those rows until every instance runs one build. Stop every API replica and start them on one checkout.
  - Applies to: `ws`; a cluster during a rolling deploy.
  - Removed by: Nothing planned; the deploy rule avoids the window.
  - Source: `QueueBoxPubSubMessage.droppedSessionIds` in [`queue-box-pub-sub-contracts.ts`](../packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts); roadmap row D722; `scripts/hosted-rallar/controller/README.md`.
- **Stated; not ruled.** A page reads the server's topic policy (`wsTopicPolicy` in `/api/config`) when it connects. A page that stays connected across a deploy that changes a topic's declaration keeps the old policy until it connects again; until then it may send what the server now refuses, and the server's refusal answers after the send, as it did before the policy was advertised. Over RTC no server answers: between two pages that hold different policies, a frame on a topic one reads as granted and the other does not is judged by the grants of the receiver's snapshot, and is dropped or only forwarded with no answer unless its sender holds `publish` and the receiver subscribes.
  - Applies to: Every carrier; an open tab across a deploy that changes a topic declaration.
  - Removed by: Telling an open tab to reload ([upgrade rule](rallar-alm-upgrade-rule.md#telling-an-open-tab-to-reload)), not built.
  - Source: [API reference, Topic Policy](rallar-api-reference.md#topic-policy); decided under the maintainer's overnight instruction of 2026-12-02, to be confirmed. [A7]
- **Stated; not ruled.** A page from a build that reads `wsTopicPolicy` cannot connect to an API that predates it: it refuses the `/api/config` response, as it refuses one without `serverPeerId` or `rtcReplacedLayoutOverlapMs`. A page from before it connects to a newer API and behaves as before: it ignores the policy's `maxPayloadBytes` and a topic's `scope`, and over WS the server refuses after the send a payload over its own limit (`oversized`, NACK `overloaded`) and a room-scoped send that names no room (`unauthorized`); over RTC nothing checks either. Deploy the API before or with the web app.
  - Applies to: Every carrier; a new page against an older API, an older page against a newer API.
  - Removed by: Nothing planned; the deploy rule avoids the window.
  - Source: `decodeApiConfigResponse` in [`decode-api-config-response.ts`](../packages/shared-web/browser/connection/decode-api-config-response.ts). [A7]
- **Stated limit for 1.0.** The policy's `maxPayloadBytes` is required. A page from a build that reads it cannot connect to an API from before #1084, which states none: it refuses the `/api/config` response, as it refuses one without `wsTopicPolicy`. Deploy the API before or with the web app.
  - Applies to: Every carrier; a page of this build against an API from before #1084.
  - Removed by: Nothing planned; the deploy rule avoids the window.
  - Source: `decodeRallarServerWsTopicPolicy` in [`decode-rallar-server-ws-topic-policy.ts`](../packages/shared/api/ws-topic-policy/decode-rallar-server-ws-topic-policy.ts); `decodeApiConfigResponse` in [`decode-api-config-response.ts`](../packages/shared-web/browser/connection/decode-api-config-response.ts). Ruled 2026-12-06: "Required; connect fails (Recommended)". [A7]
- **Stated limit for 1.0.** In a mixed-version API cluster, a process on a build from before #984 ignores `live-notice-fragment` parts, so a large server reply to a session on that process is lost until it is replaced. Snapshots are unaffected. Stop every API replica and start them on one checkout.
  - Applies to: `ws`; a cluster during a rolling deploy.
  - Removed by: Nothing planned; the deploy rule avoids the window.
  - Source: #984's description, "Rolling deploy"; [WS server README, limit 17](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Stated limit for 1.0.** A build from before the receipt row listed its refused peers and a build from after read each other's `pending-ack` rows as corrupt: the row gained a field, and the store's decoders refuse a row with a missing field or one they do not know. Each such message fails by itself: an ACK or NACK for it throws where it is admitted, its retries and its ACK timer stop for good, a hand-over to the other carrier throws, a cancel states `cancelled` but stores no end, the runtime's disposal then rejects with the corrupt record, and no end is stated at its deadline; the row stays unreadable until the expiry sweep removes it, not merely until it expires. On the server this holds for two API builds on one database and for a receipt in flight across a restart, so stop every API replica, start them on one checkout, and let receipted sends drain first to lose no receipt. In the browser it holds for a tab reloaded across the deploy, and for a tab of one build that takes over the session's durable work from a tab of the other build, in both directions: they share the session's durable stores, so a receipted `local-outbox` or `local-checkpoint` send whose row the other build's tab reads is hit; a `volatile` send's row stays in its tab's memory, and an unreceipted send has no such row. Two tabs of one session are not connected side by side since #1070: the tab that connects last replaces the other, whose connect ends and whose open handles read `unobservable` at once, on one build or two. Those two tabs also ignore each other's messages on the session's cross-tab channel, whose envelope moved to version 2 with the settlement's shape; that now matters only from the newer tab's connect until the replaced tab's connect has ended, and a durable send made in that window on the tab that waits reads no relayed result and is found by the owner on its idle cadence, not at once. The browser's schema id is not bumped for a field-level change of a row, which is refused per row and not per database, so the newer build opens the older database. No other message's rows, no track, ordering head or incoming row is affected.
  - Applies to: Every carrier; receipted sends in flight across a deploy, an open tab across a deploy, a cluster during a rolling deploy.
  - Removed by: Telling an open tab to reload ([upgrade rule](rallar-alm-upgrade-rule.md#telling-an-open-tab-to-reload)), not built, for the two tabs; the deploy rule avoids the cluster window; nothing planned for a receipt in flight across the deploy.
  - Source: `decodeALOutboundPendingAck` in [`al-outbound-admission-validation.ts`](../packages/shared/alm/outbound/admission/al-outbound-admission-validation.ts); `BrowserALSessionChannel` in [`browser-al-session-channel.ts`](../packages/shared-web/browser/al-runtime/browser-al-session-channel.ts); `packages/tests/shared/alm/outbound/al-outbound-terminal-nack-receipt-end.test.ts` ("a receipt row written before the refused list existed"); `packages/tests/shared-web/al-runtime/browser-al-session-channel.test.ts`. The two-tab part is read from the code and was not run against a previous build; #1035, and #1070 for the replaced tab. Ruled 2026-12-03: "Bump to version 2 (Recommended)" for the channel and "No bump; amend the rule (Recommended)" for the schema id. [R10, question A]
- **Stated limit for 1.0.** A build from before the captured policy recorded its fallback carrier (P4) and a build from after read each other's outbound sent rows as corrupt, in both directions: the newer build refuses an older row, which has no `fallbackCarrier`, and the older build refuses a newer row, whose `fallbackCarrier` (`'ws'` or `null`) is a field it does not know. The field is not read for compatibility, and the schema id is not bumped: under the standing rule a row of another build is a corrupt record of its own message, refused per row and not per database. Each such message fails by itself and is dropped, not delayed. On the server, whose WS outbound rows carry the same captured policy, the work that reads the row ends on a corrupt record (`ALM work ended on a corrupt record`); this covers every WS-server outbound row in flight, an ordered track's among them, whose loss its receiver reads as a gap. It holds in a cluster during a rolling deploy, in either direction while two builds run, and in a rollback, which turns the direction round. In the browser it holds for a tab reloaded across the deploy, and for two tabs of one session on different builds, which share the session's IndexedDB: the reloaded or taking-over tab's listing of its resumed sends skips the other build's row and states it as a `resumed-send-refused` outbound diagnostic, and lists and hands over every other row; any other read of that row ends its work on a corrupt record as on the server. The row stays until the expiry sweep removes it.
  - Applies to: Every carrier; durable and checkpoint sends in flight across a deploy, an open tab across a deploy, two tabs of one session on different builds, a cluster during a rolling deploy or a rollback.
  - Removed by: Telling an open tab to reload ([upgrade rule](rallar-alm-upgrade-rule.md#telling-an-open-tab-to-reload)), not built, for the two tabs; the deploy rule avoids the cluster window; nothing planned for a send in flight across the deploy or a rollback.
  - Source: `decodeALOutboundCapturedPolicy` in [`al-outbound-admission-validation.ts`](../packages/shared/alm/outbound/admission/al-outbound-admission-validation.ts), read on stored effects in [`al-outbound-effect-validation.ts`](../packages/shared/alm/outbound/al-outbound-effect-validation.ts); `requirePersistedALFields` in [`persisted-al-value-validation.ts`](../packages/shared/al-contracts/al-message-persistence/persisted-al-value-validation.ts); `readALOutboundResumedFallbacks` in [`read-al-outbound-resumed-fallbacks.ts`](../packages/shared/alm/outbound/fallback-carrier/read-al-outbound-resumed-fallbacks.ts); `packages/tests/shared/alm/outbound/al-outbound-resumed-fallbacks.test.ts` ("skips and reports a sent row another build wrote"). Read from the code, not run against a previous build. The standing rule is the one above for `pending-ack` rows, amended by the #1035 rulings of 2026-12-03, "No bump; amend the rule (Recommended)"; applied to this field by the maintainer's ruling on slice 4 of the fallback-continuity plan. [R10, question A]
- **Stated limit for 1.0.** Over RTC an ACK or NACK for a receipted send whose `pending-ack` row the other build wrote is logged and dropped where it arrives. The outbound owner's read of the row throws, nothing on the RTC path catches it before the data channel's dispatch, and that dispatch logs `Callback onMessage failed` and goes on to the next frame. The channel and the peer connection stay open, the peer that sent the control is told nothing, the store's health is not marked (a corrupt row is not a storage failure), and no other frame is affected. The send then goes as the entry above says: no receipt, no retry and no hand-over to WS. Over `ws` the same control ends the same way in the socket's dispatch, in the browser and on the server.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`; receipted `local-outbox` and `local-checkpoint` sends in flight across a reload over the deploy, or taken over by a tab of the other build.
  - Removed by: Telling an open tab to reload ([upgrade rule](rallar-alm-upgrade-rule.md#telling-an-open-tab-to-reload)), not built, for the two tabs; nothing planned for a send in flight across the reload.
  - Source: `onControlMessage` and `admitObservedRtcMessage` in [`web-rtc-rx-streamer-service.ts`](../packages/shared/services/web-rtc-rx-streamer-service.ts); `acceptControlMessage` in [`web-rtc-overlay-multicast-manager.ts`](../packages/shared/multicast/web-rtc-overlay-multicast-manager.ts); the dispatch's catch in [`qrtc-data-channel.ts`](../packages/shared/webrtc/qrtc-data-channel.ts); `toALStorageUnavailable` in [`al-storage-unavailable.ts`](../packages/shared/alm/storage/al-storage-unavailable.ts). Read from the code after #1035 merged, not run. Ruled 2026-12-04: "Read them after the merge (Recommended)" for the reading, and "Stated limit for 1.0 (Recommended)" for this entry. [R10, question A]
- **Stated limit for 1.0.** No end follows the failed attempt marked `willRetry` that a send states when it reads the other build's receipt row. The attempt is stated before the error is passed on; the work engine then drops that work for good as a corrupt record and logs it (`ALM work ended on a corrupt record`), so nothing is retried and `willRetry` is untrue in this one case. The lane states and stores no end. A handle in that tab stays at the failed attempt until the message's deadline, which every browser send carries, and then reads `expired` once it is read or waited on while the tab has a server-clock reading; a listener alone is told nothing.
  - Applies to: Every carrier; a receipted `local-outbox` or `local-checkpoint` send that a tab of the other build takes over after its first attempt.
  - Removed by: Telling an open tab to reload ([upgrade rule](rallar-alm-upgrade-rule.md#telling-an-open-tab-to-reload)), not built.
  - Source: `writePreparedMessage` in [`al-outbound-message-effects.ts`](../packages/shared/alm/outbound/al-outbound-message-effects.ts); `toALWorkFailureOutcome` and `reportCorruptClaim` in [`al-work-loop.ts`](../packages/shared/alm/work/al-work-loop.ts); `computeALDeliveryDeadline` in [`compute-al-delivery-lifecycle.ts`](../packages/shared/alm/delivery/compute-al-delivery-lifecycle.ts), applied by `readLifecycle` in [`browser-rallar-delivery-registry.ts`](../packages/shared-web/browser/messages/browser-rallar-delivery-registry.ts). Read from the code after #1035 merged, not run. Ruled 2026-12-04: "Read them after the merge (Recommended)" for the reading, and "Stated limit for 1.0 (Recommended)" for this entry. [R10, question A]
- **Stated limit for 1.0.** The WS server's receipt record survives an API restart on PostgreSQL, where its rows are `runtime_state_store` rows, and is lost with every open receipt on a memory-only server, whatever the build. The change of the receipt row did not change the record's rows, so each build reads the other's record. A client's receipted send in flight across the deploy on PostgreSQL keeps every ACK counted before the stop; an ACK after the start that finds the record's head is counted from the record and reads nothing else, and the client's terminal receipt is stored before the server settles any row of its own. The server reads its own `pending-ack` row for a server publication: at the opening after its dequeue, at an ACK that finds no head, at an outside-audience NACK, at each retransmission window and when the ended receipt settles the row. A publication in flight across the deploy fails there as the entry on the receipt row says, by itself: an ACK that throws is logged and dropped by the socket's dispatch, and the record's worker drops the settling once as a corrupt record.
  - Applies to: `ws`; receipted sends in flight across an API deploy; one API process or a cluster on PostgreSQL, and a memory-only server.
  - Removed by: Nothing planned; letting receipted sends drain before the stop avoids it.
  - Source: [receipt record README, "Where its rows live"](../packages/shared/alm/receipt-record/README.md#where-its-rows-live); `writeConfirmation`, `readHeadAbsentAck` and `writeEndedReceipt` in [`ws-queue-box-server-receipt-aggregation.ts`](../packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-aggregation.ts); the dispatch's catch in [`json-web-socket-server.ts`](../packages/shared/websocket/json-web-socket-server.ts). Read from the code after #1035 merged, not run. Ruled 2026-12-04: "Read them after the merge (Recommended)" for the reading, and "Stated limit for 1.0 (Recommended)" for this entry. [R10, question A]
- **Blocker for 1.0; fix not started.** A browser's ALM database whose schema does not match (`AL_ADMISSION_SCHEMA_ID`, today `rallar-alm-2026-10-roster-fence`) is refused with `ALStorageSchemaMismatchError` and kept with its rows. Nothing reclaims it, so every schema bump strands that store until the browser evicts it.
  - Applies to: Browser sessions with durable ALM storage.
  - Removed by: Reclaiming an unreadable store ([upgrade rule](rallar-alm-upgrade-rule.md#reclaiming-an-unreadable-browser-store)).
  - Source: `ALStorageSchemaMismatchError` and `AL_ADMISSION_SCHEMA_ID` in [`open-indexed-db-admission-database.ts`](../packages/shared/alm/open-indexed-db-admission-database.ts); [API reference](rallar-api-reference.md#ws-and-rtc-messages). [C2]

## Outside 1.0

- **Outside 1.0.** TURN: no 1.0 evidence covers RTC through a TURN relay.
  - Applies to: `rtc`, `rtc-with-ws-fallback`.
  - Removed by: Nothing planned for 1.0.
  - Source: Ruled 2026-11-27: TURN and PostgreSQL failover both stay outside 1.0, stated in the limits page. [P11, decision 14]
- **Outside 1.0.** PostgreSQL failover: a deployment runs on one PostgreSQL with no failover, and a PostgreSQL restart or failover has no ALM mechanism.
  - Applies to: Every deployment.
  - Removed by: Nothing planned for 1.0.
  - Source: Same ruling. [P11, decision 14]
- **Outside 1.0.** Phones and a second browser engine: one of each runs in the first hosted rung and is reported, not gated. Nothing is measured on either yet.
  - Applies to: Browser sessions.
  - Removed by: The first hosted rung reports them.
  - Source: Ruled 2026-11-27: one phone and one second browser engine are run in the first rung and reported, not gated. [P10, decision 12]
- **Stated; not ruled.** On a phone, the checkpoint flush a hidden page starts may not finish before the page is frozen; a `local-checkpoint` send admitted since the last completed checkpoint can be lost. Not measured.
  - Applies to: Browser sessions on phones; `local-checkpoint` sends.
  - Removed by: Nothing ruled; the phone in the first hosted rung reads how often the flush completes.
  - Source: [API reference](rallar-api-reference.md#ws-and-rtc-messages) ("The loss window" of `local-checkpoint`); `BrowserPageLifecycleFlush` in [`browser-page-lifecycle-flush.ts`](../packages/shared-web/browser/al-runtime/browser-page-lifecycle-flush.ts), which starts the writes and awaits none. [P10]
- **Decision deferred.** Server-side WS backpressure, and relay fanout reduction, are not built. Whether 1.0 needs them is decided after the first hosted rung.
  - Applies to: `ws`, `rtc`.
  - Removed by: A ruling after the first hosted rung.
  - Source: Ruled 2026-11-27: server-side WS backpressure is decided after the first hosted rung. [P5, decision 11]
- **Stated; not ruled.** A memory-only server keeps its receipt record in memory and loses it at a restart.
  - Applies to: `ws`; API-v1 on memory stores.
  - Removed by: Nothing planned.
  - Source: [Receipt record README, "Where its rows live"](../packages/shared/alm/receipt-record/README.md#where-its-rows-live). [C6]
- **Outside 1.0.** The `ws-then-rtc` strategy is outside the 1.0 modes, which are `ws`, `rtc` and `rtc-with-ws-fallback`; it falls back at admission only.
  - Applies to: `ws-then-rtc`.
  - Removed by: Nothing planned for 1.0.
  - Source: [Carrier matrix](../packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md) (not a column). Ruled 2026-11-27: 1.0 covers the modes with consumers and evidence. [decision 4]
- **Outside 1.0.** Encrypted publications are not built: relays read RTC payloads.
  - Applies to: `rtc`, `rtc-with-ws-fallback`.
  - Removed by: A design of its own when a consumer asks.
  - Source: [Carrier matrix](../packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md). [S5]

## Preview capabilities

These ship labelled preview: granted topics and subscriptions, signed receipts through relays,
ordered subscription entry, and `hop` and `subtree` receipts (ruled 2026-11-27), and the `world`
broadcast (ruled 2026-11-29, "Preview, both (Recommended)"; the exclusive claim asked with it was
made a 1.0 mode the same day, "1.0 mode (Recommended)"). Ruled
2026-11-27: each is promoted one by one, when it has a consumer, hosted evidence and its open items
closed. What preview means for
an application is in the [developer guide](rallar-alm-guide.md#preview-capabilities).

- **Preview.** Granted topics and subscriptions have no consumer in a game and no hosted evidence. A send on a topic that needs a publication grant is not resent when a recipient misses it, and one whose NOTIFY failed is not published again. The granted unicast rows are under [Receipts](#receipts).
  - Applies to: Every carrier.
  - Removed by: Promotion: a consumer, hosted evidence, its open items closed.
  - Source: [WS server README, limit 11](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #939; #992. [decision 4, T2]
- **Preview.** Under a granted topic, an unsubscribe followed by a subscribe on the same connection, before the earlier row's lease ends, counts as one subscription: repair can send that session a message published while it was unsubscribed.
  - Applies to: Every carrier; granted topics and subscriptions.
  - Removed by: Nothing planned. A subscription generation on the row would remove it, reversing D503, after 1.0 if a consumer needs it.
  - Source: the row's key `(ref, sessionId, topicId)` in [`group-topic-subscription-write-descriptors.ts`](../packages/shared-server/rallar-system/group-state/persistence/subscription/group-topic-subscription-write-descriptors.ts); roadmap rows D489 and D503. Ruled 2026-12-02: "Harden now, state two (Recommended)".
- **Preview.** On a topic with subscriptions, a session that is sent ordered copies it may not deliver while earlier deliveries are still pending, and then may deliver again, resynchronizes at its next delivered copy.
  - Applies to: Browser receivers, every carrier; granted topics and subscriptions.
  - Removed by: Nothing planned. Recording the witnessed sequences, so that progress passes them, would remove it.
  - Source: `computeALInboundWitnessedCompletedThrough` in [`al-inbound-delivery-progress.ts`](../packages/shared/alm/inbound/admission/al-inbound-delivery-progress.ts); roadmap row D528. Ruled 2026-12-02: "Harden now, state two (Recommended)".
- **Preview.** A page reads that its topic grant was revoked only at its next subscription renewal, up to 20 s later, or sooner when another `subscribe` on the same topic joins the held subscription and asks the server again; until then the subscription reads `active`.
  - Applies to: Browser sessions, every carrier; granted topics and subscriptions.
  - Removed by: Nothing planned. A pushed revoke would remove it.
  - Source: `BrowserTopicSubscriptions` and its renewal every `SESSION_HEARTBEAT_INTERVAL_MS` in [`browser-topic-subscriptions.ts`](../packages/shared-web/browser/messages/topic-subscription/browser-topic-subscriptions.ts). Ruled 2026-12-02: "Harden now, state two (Recommended)"; the re-grant case, where delivery resumed only at the next renewal, was fixed in #1045.
- **Preview.** A receipted granted publication under `rtc-with-ws-fallback` whose sender has not read its revoke is a proof marked `unproven` in the carrier matrix: it is handed to WS when its receipt runs out, and the server refuses it there.
  - Applies to: `rtc-with-ws-fallback`; granted publications.
  - Removed by: The one-lifecycle work of [Carriers](#carriers).
  - Source: [Carrier matrix](../packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md); `packages/tests/shared-test/alm-carrier-matrix.test.ts`. [T4]
- **Preview.** Signed receipts through relays: no consumer and no hosted evidence. Through an RTC relay, a recipient outside the audience may be recorded as `not-subscribed` when it answered `before-entry`: a relay that receives its hop-end first forwards that, which the origin reads as `not-subscribed`, and refuses its later NACK as the same statement. Neither reason ends a receipt. Forged statements at a relay are under [Receipts](#receipts).
  - Applies to: `rtc`, `rtc-with-ws-fallback`.
  - Removed by: Promotion.
  - Source: `acceptALPendingAckPayload` in [`transition-al-pending-ack.ts`](../packages/shared/alm/inbound/transition-al-pending-ack.ts); [`is-al-implied-not-subscribed-nack.ts`](../packages/shared/alm/delivery/is-al-implied-not-subscribed-nack.ts); [`is-al-outside-audience-nack-reason.ts`](../packages/shared/alm/delivery/is-al-outside-audience-nack-reason.ts); roadmap row D587. [decision 4]
- **Preview.** Ordered subscription entry: no consumer and no hosted evidence.
  - Applies to: Every carrier.
  - Removed by: Promotion.
  - Source: [decision 4]
- **Preview.** `hop` and `subtree` receipts confirm the hop, not the recipients. Over WS they read the server's own `delivered` ACK, and the live resend counts them as no logical receipt.
  - Applies to: Every carrier.
  - Removed by: Promotion.
  - Source: [WS server README, limits 1 and 11](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path). [decision 4]
- **Preview.** A `world` broadcast (`scope: 'world'`) reaches the whole workspace over WS only; RTC refuses it, and `rtc-with-ws-fallback` sends it on WS at once. No game sends one.
  - Applies to: `ws`, `rtc-with-ws-fallback`.
  - Removed by: Promotion: a consumer, hosted evidence, its open items closed.
  - Source: [Carrier matrix](../packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md), row `world-broadcast`. Ruled 2026-11-29: "Preview, both (Recommended)".

## Closed

Limits a merged pull request removed since this page was first written. Each stays here so a reader
who looks for it finds where it went.

- **Closed by #1005.** A room send over RTC that asked no logical receipt (`ack: 'none'`, `hop`,
  `subtree`) carried no publisher proof, so a room member could hand an application content under
  another session's id, and a forged copy that took an ordered send's sequence made the true send end
  `receipt-exhausted`. Every RTC room send now carries its origin's signature, which every hop checks
  before it forwards or delivers, and an RTC copy that is no room send must come from its sender's own
  channel. The sender id of an RTC room send can be trusted. [S1, S2]
- **Closed by #984.** A room unicast of 8,000 bytes or more reached no addressee on an API with a
  live publication, while its sender read `admitted`. It now travels as the key of its stored row,
  and the receiving process writes it to its addressee alone. A server or handler publication of
  that size crosses as fragments; the entry under [Delivery and repeats](#delivery-and-repeats)
  states what is left. [R22]
- **Closed by #992.** A granted `receiver` unicast over RTC to a holder of `subscribe` whose room
  authority does not admit it (its session or member row is in another scope) was frozen to nobody
  and read `acknowledged` with zero recipients. The sending page now refuses it from its cached
  room: under `rtc` it ends `rejected` `unauthorized`, and under `rtc-with-ws-fallback` it moves to
  WS. [T2]
- **Closed by #997.** A unicast that names no room and asked a `receiver` receipt was delivered,
  but its origin read neither a receipt nor an ACK. It now has a receipt of one; the entry under
  [Receipts](#receipts) states what is left. [R21]
- **Closed by #1000.** On a cluster, an RTC signal relayed to a socket this API process held could
  be lost after the session reconnected to another process, because the relay read the socket's
  currentness from a cache. The relay now reads it uncached, so the signal reaches the process
  that holds the session (`rtc-signaling-cluster-delivery.test.ts`).
- **Closed by #1004.** A crashed server's sessions stayed in room presence; the presence entry
  under [Delivery and repeats](#delivery-and-repeats) states what is left. [R3]
- **Closed by #1011.** Over `rtc`, a member that relayed live frames and left the room closed its
  lanes at once, and the members below it got no live frame until the next layout was accepted,
  about 0.8 to 1.6 s in local runs; a live frame is not sent again, and make-before-break covers a
  planned re-plan, not a leave. A relay's `rooms.leave` now drains first: the room re-plans without
  it while it still relays, and it departs half the overlap after its promotion, so a voluntary
  leave loses no live frame. Accepted on 2026-12-02 in eight local `six-agent-churn` runs over
  `rtc`, five with a stable subscriber behind a leaving churner and no frame lost. Found by the
  membership-churn point of the publication workload family (#995);
  `packages/tests/shared/multicast/rtc-relay-leave-delivery.test.ts`. Ruled 2026-11-29: "Record it,
  queue a fix design (Recommended)"; ruled 2026-11-30: "O1 drain, then leave (Recommended)". The
  three relay entries under [Carriers](#carriers) state what is left: a relay that unloads or
  crashes, a departure that fails after the drain, and a drain while the room's stage freezes
  re-plans. [P1, plan item 22]
- **Closed by #1026.** A page could not learn a topic's fanout or participation before it sent, so
  the carriers answered one send differently: a member's send on a topic only the server declared
  granted was carried to every member over RTC and refused by the server over WS, and a live
  publication on an `outbox` topic was delivered over RTC and refused after the send over WS. The
  server now advertises its topic policy in `/api/config` and the page refuses both at the origin
  on every carrier ([API reference, Topic Policy](rallar-api-reference.md#topic-policy)). [A7]
- **Closed by #1070.** With two tabs of one session open in one browser, the newer tab held the
  session's WebSocket and the older tab kept the durable-owner lock, so a durable `ws` send from
  either tab, on a channel that declares `local-outbox` or `local-inbox`, was never submitted: it
  answered `not-ready` until it expired, for as long as both tabs stayed open. The close the server
  sends a replaced socket (code 1000, `connection-replaced`) now ends that tab's connect. The tab
  that connected last owns the session's durable work and sends what the other had admitted; a send
  from the replaced tab is refused at the call until it connects again, which replaces the other tab
  in turn; and a handle the replaced tab holds for a send that had not ended reads `unobservable` at
  once ([API reference, WS And RTC Messages](rallar-api-reference.md#ws-and-rtc-messages);
  `tests/playwright/rallar-black-box/full-stack-two-page-session.spec.ts`, run with a `local-outbox`
  channel on one build). Not run: an RTC send with two tabs open, three tabs, a browser without the
  Locks API, one session in two browser profiles, and two builds; the receipt row entry under
  [Upgrade skew](#upgrade-skew) states what two builds cost. Ruled 2026-12-05: "Fix for 1.0, design
  first (Recommended)", "Yes, still fix for 1.0 (Recommended)", "End the replaced tab's connect
  (Recommended)" and, for the handles, "End them as unobservable at once (Recommended)". [R10,
  question A; plan item 39]
- **Closed by #1132.** A receiver could confirm `delivered` for a message it completed without
  handing it to the application, in three cases: a later message of its `supersedenceKey` replaced it
  while held; that later copy arrived over the other carrier; a retried copy arrived after a release
  that delivered nothing completed it. #1132 writes the owner row's `deliveredLocally: false` in the
  commit that completes the message without a delivery, or that replaces it while held, so a later
  copy on either carrier is answered `subtree-complete-not-subscribed` by a frozen recipient or the
  unicast addressee; #1125 holds a retried copy in the window before the release. The entries under
  [Delivery and repeats](#delivery-and-repeats) state what is left, the track stall of the first case
  among them. Ruled 2026-12-08: "Approve, in store entry (Recommended)". [R20]

## Changed by open pull requests

Each line names the open pull request and the entries on this page it changes. None of them is on
`main`.

- #1003: the parked control's two gaps ([Receipts](#receipts)); the design, the pins and the build.
- #1006: one lifecycle across the hand-over of `rtc-with-ws-fallback` ([Carriers](#carriers),
  three Blockers); a design, nothing built.
- #1114: a frozen recipient that never subscribes after a hand-over is recorded outside the receipt at the WS
  dequeue when the room holds it connected (B6, the hand-over Blocker under [Carriers](#carriers)).
- #1018: a second copy of a live message id under another dedup key is answered as a duplicate of the live id on
  every carrier, and three limits of that rule are added ([Delivery and repeats](#delivery-and-repeats), [S7]).
- #1019: latest-wins and replacement supersedence keyed by the proven sender
  ([Delivery and repeats](#delivery-and-repeats)).
- #1057: a browser lane states `expired` and the `held-send-expired` outbound diagnostic at the
  deadline of a send it held; it adds two entries under [Delivery and repeats](#delivery-and-repeats),
  the lapse residual and the reload limit of plan item 26 (c).
- #1138: a held message of a `supersedenceKey` that a later message of the key replaces no longer stalls its track, on
  a track whose record skips sequences for the receiver too, whether a copy or the bounded hold ends the gap; an older
  message whose next copy has not arrived is kept and delivered; a slot released above a stored copy that names the
  same prior is delivered after it; it also states, and does not change, the stall of two held WS-leg copies that name
  one carrier prior ([Delivery and repeats](#delivery-and-repeats), [R20]).
- #1029, stacked on #1018: the WS server enforces its capacity limits, so the capacity Blocker's entry states the
  enforcement, and three limits of the enforcement are added ([Capacity](#capacity), [Upgrade skew](#upgrade-skew),
  [S7]).

Merged and changing no entry here: #999, the `message-end-stored` outbound diagnostic (D790),
which the `durable-takeover` owner waits on after its cancel, and #998 (lane recipes wait on
`rallar.browser.group_state.applied`). Open and changing no entry here: #1022 (a draft: an
outbound fact the expiry sweep deleted on the database's clock reads as expired, not corrupt).
