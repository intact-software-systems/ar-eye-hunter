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

| State                            | Meaning                                                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Stated limit for 1.0             | Ruled, or stated in a README or the API reference, as part of the 1.0 contract. Build around it.                                            |
| Stated; not ruled                | A README or the API reference states it; no ruling makes it a 1.0 limit or orders a fix. Build around it until a ruling says otherwise.     |
| Change ruled; not started        | The maintainer ruled a change and no pull request holds it yet. Today's behaviour is the one the entry states.                              |
| Open: changed by #N              | An open pull request changes it. The entry states `main`; one sentence says what #N changes. Nothing here is permanent until #N is decided. |
| Open: added by #N                | An open pull request adds it. It is not on `main`; it applies once #N merges.                                                               |
| Blocker for 1.0; fix not started | 1.0 is not called while it is open, and no pull request holds the fix yet.                                                                  |
| Blocker for 1.0; fix in #N       | 1.0 is not called while it is open; the open pull request #N holds the fix.                                                                 |
| Outside 1.0                      | Ruled out of 1.0. Nothing in 1.0 covers it.                                                                                                 |
| Decision deferred                | A ruling that is due at a named point, such as after the first hosted rung. Nothing is built meanwhile.                                     |
| Closed by #N                     | A merged pull request removed it. It is listed under [Closed](#closed) and kept out of the sections.                                        |
| Preview                          | A capability that ships labelled preview (see [Preview capabilities](#preview-capabilities)).                                               |

Every entry states `main` as of #990. Pull requests that are open are listed in
[Changed by open pull requests](#changed-by-open-pull-requests).

## Ordering

- **Blocker for 1.0; fix not started.** One hop-ordered track (a send that states `orderingKey` or `seq`) holds about 3 messages a second at +5 ms of database latency; at 5 a second only its first messages complete and the track ends `resync-required`. Nothing refuses a faster track today. Send a fast ordered stream on a room channel declared `order: 'edge'`, which kept up at 5 and 10 a second from one sender at +0 and +5 ms.
  - Applies to: `ws` and the WS leg of `rtc-with-ws-fallback`; ordered room sends through the WS server.
  - Removed by: A typed refusal of a faster hop-ordered track, designed in #1002 (open), and this sentence as the stated ceiling.
  - Source: [Receipt record README, "One ordered track"](../packages/shared/alm/receipt-record/README.md#stated-limits); #885; edge order #946 and `packages/tests/shared-server/integration/postgres/edge-order-measurement/`. Ruled 2026-11-29: "No: limit plus refusal (Recommended)", that is, state the ceiling and refuse a faster ordered track with a typed value; a fast ordered stream uses edge order. [R1, decision 18]
- **Stated limit for 1.0.** A recipient's gap NACK for a hop-ordered send on the live path is refused. A receipted hop-ordered send's missed copy is repaired by the server's resend, in publication order; an unreceipted one is not repaired.
  - Applies to: `ws`; a room send on a `live-only` topic.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 3](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Stated limit for 1.0.** A receiver buffers at most 256 sequences ahead of the expected one, 256 messages or 1 MiB a track. A copy past any of these is refused `resync-required` and its sender is NACKed; the application's recovery handler resynchronizes.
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
- **Stated limit for 1.0.** A session's room presence follows its socket. When the API process holding the socket is lost, a surviving process finds the loss and enqueues the socket's closes as `server-lost` within 90 s: a detection bound, covering finding and enqueuing, not running. The closes then run at room-cleanup throughput, one after another within a scope. A receipted broadcast sent at the crash still expects the lost session and ends `timed-out`; one sent after the close reads `complete`. A process that misses its liveness lease, a slow one included, is fenced as a whole: its sessions leave presence and, when it runs again, it closes its own sockets with `1012`, so its clients reconnect and are present again. With one server, the replacement closes the old sessions once the old lease has lapsed. The stated limits:
  - A connect the lost process accepted but never upgraded ends within 90 s plus the time to run one close.
  - Presence declared without a socket ends by the lease its client named, 24 h when it named none.
  - A pushed change whose queued work the lost process had claimed can lag by the outbox lease, five minutes.
  - A delayed presence of a generation, stamped between a survivor's close at the lapse and a later-dated clean close of that generation, is not refused; presence expiry removes it.
  - A renewal slower than the 30 s lease fences a live process; when the whole host sleeps or its virtual machine is paused, the process fences at its first refused renewal instead of at its own deadline.
  - Applies to: `ws`; a cluster on PostgreSQL, and a single server's restart.
  - Removed by: Nothing planned.
  - Source: [Persistence and replay, "WebSocket connection holders"](../packages/shared-server/docs/persistence-and-replay.md#websocket-connection-holders); cluster recipes `api-v1-cluster-subscriber-instance-loss`, `api-v1-cluster-lost-server-presence-bound` and `api-v1-cluster-suspended-server-fenced` in [`packages/shared-test/black-box-runner/tests/api-v1/`](../packages/shared-test/black-box-runner/tests/api-v1/); #987, #1004. [R3]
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
- **Stated limit for 1.0.** A unicast that names no room reaches its addressee on whichever process the addressee is connected to, on a `live-only` topic, since #990. On an `outbox` topic it is enqueued, on a `none` topic it is written to nobody, and one addressed to its own sender is handed to nobody. The topic's server handlers and proxy rules are now handed it, as they are a room unicast. It has no receipt yet: see [Receipts](#receipts).
  - Applies to: `ws`; unicasts that name no room.
  - Removed by: Nothing planned for delivery.
  - Source: [WS server README, limit 11](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #990; cluster recipe `api-v1-cluster-room-less-unicast` (#985, turned by #990). Ruled 2026-11-29: "Router's live notice (Recommended)" and "Yes, as a room unicast (Recommended)". [R21]
- **Blocker for 1.0; fix in #984.** A room unicast of 8,000 bytes or more reaches no addressee on an API with a live publication: its notice cannot be encoded for a peer audience, and the failure returns before the local write. Its sender still reads `admitted`. A server or handler publication of that size to a peer or a principal with no stored row reaches nobody either. Keep room unicasts under 8,000 bytes until the fix lands.
  - Applies to: `ws`; API-v1 in `postgres` pub/sub mode; room unicasts and server unicast publications.
  - Removed by: #984 (open): the room unicast travels as the key of its stored row; a publication with no stored row crosses as fragments up to 256 KiB.
  - Source: `encodeLiveWsNotice` in [`live-ws-notice.ts`](../packages/shared-server/rallar-system/queue-pubsub/live-ws-notice.ts) (`MAX_LIVE_WS_NOTICE_BYTES`, `oversize`); `publishRallarServerLiveWsNotice` in [`publish-rallar-server-live-ws-notice.ts`](../packages/shared-server/rallar-system/websocket/router/publish-rallar-server-live-ws-notice.ts). Ruled 2026-11-29: "Fix it in its own slice (Recommended)" and "Yes: both are Blockers (Recommended)". [R22]
- **Open: changed by #984.** A resend of a message of 8,000 bytes or more travels as a key and is written to every session it was admitted to on the other processes, including those that confirmed or have left the room since, if still connected. Pages drop the repeat.
  - Applies to: `ws`; receipted room sends of 8,000 bytes or more.
  - Removed by: #984 restates the limit for its key notice.
  - Source: [WS server README, limit 12](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path).
- **Open: changed by #984.** A first publication whose NOTIFY throws is published again, up to three attempts with one error line each. One that fails for a deterministic reason (a notice that cannot be encoded) is never published again and prints one error line. A NOTIFY that threw after the database delivered it gives a second copy, which a page drops.
  - Applies to: `ws`; at-least-once sends on API-v1 in `postgres` pub/sub mode.
  - Removed by: #984 restates the limit, since its notices for large unicasts no longer fail to encode.
  - Source: [WS server README, limit 13](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #974.
- **Stated limit for 1.0.** One busy sender can want more resends than a process allows (50 a second, shared by every sender on the process). Repairs then come late for every sender there, and a first resend can come later than 3 s. A sender at 20 receipted sends a second also fills its own 128 scheduled entries, and its next sends are not resent at all. Watch `wsLiveResend.heldPasses` and `notScheduled.ownerFull`.
  - Applies to: `ws`; receipted room sends with a recipient that does not confirm.
  - Removed by: A per-sender share of the allowance, kept for later with the server-side limits decision.
  - Source: [WS server README, limit 14](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #977; [runbook](rallar-alm-operations-runbook.md#live-resends). Ruled 2026-11-29: "Keep it, state limit" (recorded in #977's description).
- **Stated limit for 1.0.** When ACK counting on the server runs more than one ACK timeout behind, the resend sends copies again to recipients that already have them; pages drop them as duplicates. Measured at 30 sends a second with +5 ms a round trip: counting about 22 s behind, 987 of 8,400 copies written twice, every receipt complete.
  - Applies to: `ws`; receipted room sends under database load.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 15](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #968. Ruled: "Keep 2 s, state the limit".
- **Change ruled; not started.** A receiver can confirm `delivered` for a message it completed without handing it to the application, in three cases: a later message of its `supersedenceKey` replaced it while held; that later copy arrived over the other carrier; a retried copy arrived after the gap-closing copy was admitted and before a release that delivered nothing. A retried copy after the message's deadline is answered nothing: its admission finds it expired before it writes.
  - Applies to: Every carrier; hop-ordered tracks.
  - Removed by: Rewriting the owner row's `deliveredLocally` in the same direct transaction that completes the message without a delivery.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization); #965. Ruled 2026-11-29: "Fix it on the second path". [R20]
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

## Receipts

- **Stated limit for 1.0.** On a cluster a sender can read a terminal receipt more than once (118 to 161 of 200 sends in five-publisher runs). The client keeps the first terminal settlement: a repeated `complete`, or a `timed-out` after it, settles nothing. Read the handle, not the receipt frames.
  - Applies to: `ws`; a cluster; receipted sends.
  - Removed by: Nothing planned.
  - Source: [WS server README, limit 16](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); `ws-queue-box-server-cluster-publication.ts`; test "keeps the first terminal settlement when a complete receipt is read twice and a timed-out receipt follows" in `packages/tests/shared/services/ws-queue-box-client-receipt-tracking.test.ts`; #979. Ruled a stated limit on 2026-11-27. [R17]
- **Stated limit for 1.0.** A receipted WS send waits for its server's first answer about 8 s at the defaults (a 2 s timeout and 3 retries), then ends `receipt-exhausted` ("The first hop did not answer after N of M retries."), even when the server admitted it and its `admitted` receipt is late. Under heavy database load treat `receipt-exhausted` as "may have been delivered".
  - Applies to: `ws` and the WS leg of `rtc-with-ws-fallback`; receipted sends.
  - Removed by: Nothing planned; asked again only if one fast ordered track or `main` as merged shows it.
  - Source: `ALOutboundFirstHopWait` in [`al-outbound-first-hop-wait.ts`](../packages/shared/alm/outbound/first-hop/al-outbound-first-hop-wait.ts); [outbound README, "The first-hop wait"](../packages/shared/alm/outbound/README.md#server-receipts-on-ws). Ruled 2026-11-27: the client's first-hop rule stays as it is for 1.0. [R19, decision 17]
- **Stated; not ruled.** A gap renewal can come after the first-hop wait ran out (about 8 s): it finds the message ended and is served nothing. A request past one receiver's repair budget (4 by default) ends the message `repair-exhausted` for every receiver, and its other receivers lose their remaining receipt retries.
  - Applies to: Every carrier; receipted hop-ordered sends. The first-hop wait is the WS client's: `ws` and the WS leg of `rtc-with-ws-fallback`.
  - Removed by: Nothing ruled.
  - Source: [API reference](rallar-api-reference.md#ordering-repair-and-resynchronization) ("An in-window gap is repaired by the sender"). [R10]
- **Change ruled; not started.** A receiver reported both directly and through a relay spends two attempts of its one repair budget per request. One counted recipient's terminal NACK ends the receipt for every recipient.
  - Applies to: Every carrier; receipted sends.
  - Removed by: An attempt identity keyed by the receiver alone, and a terminal NACK that ends only its sender's part of a receipt. Design first.
  - Source: [API reference](rallar-api-reference.md#ordering-repair-and-resynchronization); `computeALOutboundControlAdmission` in [`compute-al-outbound-control-admission.ts`](../packages/shared/alm/outbound/compute-al-outbound-control-admission.ts). Ruled 2026-11-27: change both receipt rules, design first. [R10, decision 10]
- **Blocker for 1.0; fix in #997.** A unicast that names no room and asks a `receiver` receipt is delivered, but its origin reads neither a receipt nor an ACK. `hop` and `subtree` read the server's own `delivered` ACK. Do not wait on a receipt for such a unicast.
  - Applies to: `ws`; unicasts that name no room.
  - Removed by: #997 (open): a receipt of one, `admitted` naming the addressee, then `complete` or `timed-out`.
  - Source: [WS server README, limit 11](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); #990. Ruled 2026-11-29: "A receipt of one (Recommended)", and its write "Approve, same review (Recommended)". [R21]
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
- **Change ruled; not started.** A control (an ACK or a NACK) the server keeps until it can judge it: a differing control for the same slot is dropped silently, and a replayed control is not checked against the sender's current permissions.
  - Applies to: `ws`; the WS server's inbound and outbound stores.
  - Removed by: A differing control refused with a NACK, and permission checked again on each replay; designed in #1003 (open).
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
- **Stated limit for 1.0.** The WS server's live resend holds at most 4,096 scheduled messages a process and 128 an origin session, and republishes at most 50 a second (up to 100 in the first second after idle). A send past either bound is not resent. The schedule holds about 5 to 7 MiB a process at most.
  - Applies to: `ws`; API-v1 in `postgres` pub/sub mode.
  - Removed by: Nothing planned.
  - Source: `MAX_SCHEDULED`, `MAX_SCHEDULED_PER_ORIGIN`, `MAX_REPUBLICATIONS_PER_SECOND` in [`ws-queue-box-server-live-resend.ts`](../packages/shared/services/ws-queue-box-server/live-resend/ws-queue-box-server-live-resend.ts); [WS server README, "Bounds"](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path); [runbook](rallar-alm-operations-runbook.md#live-resends).
- **Open: added by #1029.** The WS server refuses a frame or message past a capacity limit. The ruled defaults: per connection, frames 200 a second (burst 400) and 1 MiB a second (burst 2 MiB), 400 frames and 4 MiB in flight; per sender session, sends 20 a second (burst 40) and 256 KiB a second (burst 512 KiB), 1,000 live messages and 4 MiB, 256 tracks, a deadline horizon of 30 minutes (30 minutes 30 s in the code's default; 60 s for signalling), and sender-chosen ids up to 128 characters. Nothing is stored, delivered or receipted for a refused message. Its sender reads one NACK `overloaded`, at most 10 a second a connection and only on a socket it holds on that server, with no retry-after; a receipted send is offered again at its first-hop deadline (2 s, up to three resends). The admin realtime read counts the refusals as `almCapacity.counts.refused`. The figures are configuration, read at start only, and each server keeps its own state: a session that reconnects to another server meets fresh buckets there.
  - Applies to: `ws`; every deployment. Controls are judged by the frame limits only.
  - Removed by: Nothing planned.
  - Source: `WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS` in [`ws-queue-box-server-capacity-limits.ts`](../packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts); [WS server README, "Capacity gates"](../packages/shared/services/ws-queue-box-server/README.md#capacity-gates) (#964, #978, #994, #1029); [runbook](rallar-alm-operations-runbook.md#capacity-counters). Ruled 2026-11-28: "These figures, enforced only after a counting-only slice (Recommended)". The answers, the NACK budget (its burst of 10 is not ruled), the configuration key `wsCapacityLimits` and the absence of a count-only switch were decided 2026-12-02 under the maintainer's overnight instruction, to be confirmed (D1, D2, D4 to D9, D11). [S7, decision 11]
- **Open: added by #1029.** A refusal no retry can cure is answered `overloaded` like any other: a deadline past the horizon (`deadline-horizon`), a sender-chosen key over 128 characters (`id-length`), or a cost above a bucket's burst. A receipted send offers it three more times, 2 s apart, and then ends `receipt-exhausted`. Keep deadlines within 30 minutes and every sender-chosen key within 128 characters.
  - Applies to: `ws`; receipted sends.
  - Removed by: Nothing planned. A terminal NACK reason for these three, the alternative to D3, would end such a send at once.
  - Source: [WS server README, "Capacity gates"](../packages/shared/services/ws-queue-box-server/README.md#capacity-gates); [`compute-al-outbound-control-admission.ts`](../packages/shared/alm/outbound/compute-al-outbound-control-admission.ts) (`mayALOutboundControlEndSend`). Decided 2026-12-02 under the maintainer's overnight instruction, to be confirmed (D3). [S7]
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
- **Stated limit for 1.0.** The WS server meets a client frame with four size limits, in this order. (1) A WebSocket message over 16 MiB (Bun's default `maxPayloadLength`, which the API does not set) closes the connection with code 1009. (2) A frame over 131,072 bytes (the UTF-8 of the raw frame text, whitespace included) is dropped before it is parsed. (3) The message decoder drops a message whose payload is over 65,536 bytes, whose envelope re-measured as canonical JSON is over 131,072 bytes (re-escaping can push a payload under 64 KiB over it), or that breaks the route-id (128 characters), collection (256 entries), hop (64) or visited-peer (64) limits. (4) A topic whose own `maxPayloadBytes` is below 64 KiB refuses a larger payload before admission, and the sender gets a NACK `overloaded`. Limits 2 and 3 drop silently: no reply and no log line. The capacity counts do not see a frame limit 2 drops; the connection gate judges a frame limit 3 drops before the drop. A topic cap above 64 KiB has no effect, since limit 3 applies first.
  - Applies to: `ws`; every deployment. A guest socket applies limits 2 and 3 earlier, as silently.
  - Removed by: Nothing planned.
  - Source: (1) [`to-api-bun-serve-options.ts`](../apps/api-v1/src/runtime/to-api-bun-serve-options.ts) sets no `maxPayloadLength`; (2) `maxMessageBytes: AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes` in `registerSocketIngress` of [`ws-queue-box-server-service.ts`](../packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts) with no `onRejected`, and `validateJsonMessageSize` in [`json-web-socket-server.ts`](../packages/shared/websocket/json-web-socket-server.ts); (3) [`al-message-persistence-validation.ts`](../packages/shared/al-contracts/al-message-persistence-validation.ts) and [`al-message-resource-limits.ts`](../packages/shared/al-contracts/al-message-resource-limits.ts); (4) `isPayloadSizeAllowed` and the `oversized` rejection with reason `overloaded` in [`rallar-server-ws-router.ts`](../packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts), default `RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES`. The caps session's trace of 2026-11-30, with a probe at each boundary. Ruled 2026-11-28: "Keep dropping it silently, as today (Recommended)", asked of 256 KiB; the code drops at 128 KiB. Ruled 2026-11-30: "Stands; trace the sizes (Recommended)". [S7]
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
`ws`; an unread revoke takes 20 to 60 s on RTC; RTC signs and WS trusts the server's channel. The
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
- **Blocker for 1.0; fix not started.** A room send over RTC that asks no logical receipt (`ack: 'none'`, `hop`, `subtree`) carries no publisher proof, so a room member can hand an application content under another session's id, and a forged copy that takes an ordered send's sequence makes the true send end `receipt-exhausted`. Do not trust the sender id of an unreceipted RTC room send for authority.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`; unreceipted room sends.
  - Removed by: Signing every ordinary RTC room send, in a slice of its own with a phone timing; designed in #1005 (open).
  - Source: `isRtcPublisherProofRequired` in [`is-rtc-publisher-proof-required.ts`](../packages/shared/multicast/publication/is-rtc-publisher-proof-required.ts); [outbound README](../packages/shared/alm/outbound/README.md); roadmap row D759. Ruled 2026-11-27: every ordinary RTC room send is signed for 1.0. [S1, S2, decision 3]
- **Change ruled; not started.** A peer-addressed send to the server under `rtc-with-ws-fallback` is refused at the call (`$.peerId`, `unsupported`). Send it with `strategy: 'ws'` until it is routed.
  - Applies to: `rtc-with-ws-fallback`.
  - Removed by: Routing the send over WS under that strategy; the refusal stays under `rtc`.
  - Source: `validateBrowserPeerServer` in [`create-browser-unicast-message.ts`](../packages/shared-web/browser/messages/create-browser-unicast-message.ts); `packages/tests/shared-web/messages/browser-rtc-peer-send.test.ts`. Ruled 2026-11-27: under that strategy the send is routed over WS. [T5, decision 16]
- **Stated limit for 1.0.** A reply travels over WS whatever carrier the request used. A reply that arrives over RTC is dropped `reply-late` (cause `unobserved`). A request on a topic WS cannot carry resolves `unanswerable` at the call. A request that resumes after a reload has no handle and no reply slot.
  - Applies to: Every carrier; `awaitReply` and `message.reply`.
  - Removed by: Nothing planned for 1.0.
  - Source: [API reference, "Replies"](rallar-api-reference.md#replies); #930. [T3, A9]
- **Blocker for 1.0; fix not started.** The hand-over of `rtc-with-ws-fallback`, the browser's default strategy, does not keep one lifecycle: a durable RTC message resumed after a reload has no handle and never hands over; a handed-over message leaves its ordering and supersedence track on the first carrier; a handed-over send that WS then holds reads `submitted` to its 30 s deadline and `expired` after it; a session that never subscribes after a hand-over stays expected and unconfirmed on WS.
  - Applies to: `rtc-with-ws-fallback`.
  - Removed by: One lifecycle across the hand-over; starts with a design, since part needs a receipt field (a protocol change). The design is in #1006 (open).
  - Source: Carrier matrix proofs marked `unproven` for the fallback strategy; `packages/tests/shared-test/alm-carrier-matrix.test.ts`. [T1, T4]
- **Blocker for 1.0; fix not started.** Under `rtc-with-ws-fallback` a recipient the WS server left out of a WS-leg send reads a gap the RTC origin cannot serve, and its track stalls until resync or expiry, in three cases: the server's dequeue dropped the session after the route captured the audience, the send asked no logical receipt, or `admitted` arrived after `complete`. A genuine late joiner can ask a range the RTC origin cannot serve and waits out its 7 to 10.5 s hold.
  - Applies to: `rtc-with-ws-fallback`; hop-ordered room tracks.
  - Removed by: Part of the one-lifecycle work above.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization). [R5, T1]
- **Blocker for 1.0; fix not started.** Under `rtc-with-ws-fallback` a server copy can read as an omission while the RTC frame for an earlier sequence is in flight, since the server's record does not count the RTC origin's sends; that frame then arrives stale.
  - Applies to: `rtc-with-ws-fallback`; hop-ordered room tracks.
  - Removed by: Part of the one-lifecycle work above.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization). [T1]
- **Change ruled; not started.** Over `rtc`, a member that relays live frames and leaves the room closes its lanes at once, and the members below it get no live frame until the next layout is accepted, about 0.8 to 1.6 s in local runs. A live frame is not sent again. Make-before-break covers a planned re-plan, not a leave.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`; `live` sends through a relay.
  - Removed by: A fix designed first; the reproduction and design are open in #1011.
  - Source: the membership-churn point of the publication workload family (#995); `packages/tests/shared/multicast/rtc-relay-leave-delivery.test.ts` in #1011. Ruled 2026-11-29: "Record it, queue a fix design (Recommended)". [P1, plan item 22]
- **Stated limit for 1.0.** A copy a relay handed over while it was an authorized neighbour is delivered after that relay left the room or was removed; for a send with no publisher proof that relay is the only witness of its content.
  - Applies to: `rtc`, the RTC leg of `rtc-with-ws-fallback`.
  - Removed by: Nothing planned.
  - Source: [API reference, the **Limits:** paragraph](rallar-api-reference.md#ordering-repair-and-resynchronization); #965.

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
- **Stated limit for 1.0.** Over RTC an older hop drops a signed receipted frame silently and a newer hop drops an older origin's unsigned one. The receipt runs out after about three 2 s windows (about 6 s), and `rtc-with-ws-fallback` then hands the send to WS. An older tab on the same IndexedDB cannot decode an owner row that carries the mark.
  - Applies to: `rtc`, `rtc-with-ws-fallback`; receipted room sends.
  - Removed by: Telling an open tab to reload, not built.
  - Source: `isRtcPublisherProofRequired` in [`is-rtc-publisher-proof-required.ts`](../packages/shared/multicast/publication/is-rtc-publisher-proof-required.ts); roadmap row D759, limit 4. The older build's side is not verified for this page.
- **Open: added by #1029.** A tab loaded before #1008 sends a `supersedenceKey` of 160 characters or more on every live-channel send over WS. The WS server refuses each under the 128-character id rule (`id-length`) and answers `overloaded`, so such a tab loses its live-channel sends over WS until it reloads. Live-channel sends over RTC are not affected: the key reaches no WS server there.
  - Applies to: `ws`; live channels; an open tab across a deploy.
  - Removed by: Telling an open tab to reload ([upgrade rule](rallar-alm-upgrade-rule.md#telling-an-open-tab-to-reload)), not built.
  - Source: [`validate-ws-queue-box-server-message-keys.ts`](../packages/shared/services/ws-queue-box-server/capacity/validate-ws-queue-box-server-message-keys.ts); [WS server README, "Capacity gates"](../packages/shared/services/ws-queue-box-server/README.md#capacity-gates). Decided 2026-12-02 under the maintainer's overnight instruction, to be confirmed (D10): enforce now, with no exemption for the key. [S7]
- **Stated limit for 1.0.** A buffered ordering slot that the previous build wrote fails strict decoding until the expiry sweep removes it (the message's lifetime, or 60 minutes), and until then every admission on that one ordered track stalls. It holds in the browser and on the server.
  - Applies to: Every carrier; hop-ordered tracks with buffered messages at the deploy.
  - Removed by: Nothing planned.
  - Source: The slot's `copyCarriers` decoding in [`al-inbound-ordering-validation.ts`](../packages/shared/alm/inbound/al-inbound-ordering-validation.ts); roadmap row D726.
- **Stated limit for 1.0.** In a mixed-version API cluster, an instance running code from before the cluster notice carried `droppedSessionIds` refuses such a notice as malformed, so its sessions miss live delivery of those rows until every instance runs one build. Stop every API replica and start them on one checkout.
  - Applies to: `ws`; a cluster during a rolling deploy.
  - Removed by: Nothing planned; the deploy rule avoids the window.
  - Source: `QueueBoxPubSubMessage.droppedSessionIds` in [`queue-box-pub-sub-contracts.ts`](../packages/shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts); roadmap row D722; `scripts/hosted-rallar/controller/README.md`.
- **Open: added by #984.** With #984, a process still on `main` ignores `live-notice-fragment` parts, so large server replies to sessions on that process are lost until it is replaced. Snapshots are unaffected.
  - Applies to: `ws`; a cluster during a rolling deploy.
  - Removed by: Deploying every API replica on one checkout.
  - Source: #984's description, "Rolling deploy".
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
- **Preview.** A receipted granted publication under `rtc-with-ws-fallback` whose sender has not read its revoke is a proof marked `unproven` in the carrier matrix: it is handed to WS when its receipt runs out, and the server refuses it there.
  - Applies to: `rtc-with-ws-fallback`; granted publications.
  - Removed by: The one-lifecycle work of [Carriers](#carriers).
  - Source: [Carrier matrix](../packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md); `packages/tests/shared-test/alm-carrier-matrix.test.ts`. [T4]
- **Preview.** Signed receipts through relays: no consumer and no hosted evidence.
  - Applies to: `rtc`, `rtc-with-ws-fallback`.
  - Removed by: Promotion.
  - Source: [decision 4]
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

- **Closed by #992.** A granted `receiver` unicast over RTC to a holder of `subscribe` whose room
  authority does not admit it (its session or member row is in another scope) was frozen to nobody
  and read `acknowledged` with zero recipients. The sending page now refuses it from its cached
  room: under `rtc` it ends `rejected` `unauthorized`, and under `rtc-with-ws-fallback` it moves to
  WS. [T2]
- **Closed by #1000.** On a cluster, an RTC signal relayed to a socket this API process held could
  be lost after the session reconnected to another process, because the relay read the socket's
  currentness from a cache. The relay now reads it uncached, so the signal reaches the process
  that holds the session (`rtc-signaling-cluster-delivery.test.ts`).
- **Closed by #1004.** A crashed server's sessions stayed in room presence; the presence entry
  under [Delivery and repeats](#delivery-and-repeats) states what is left. [R3]

## Changed by open pull requests

Each line names the open pull request and the entries on this page it changes. None of them is on
`main`.

- #984: a room unicast of 8,000 bytes or more ([Delivery and repeats](#delivery-and-repeats), fix of
  a Blocker); WS server README limits 11, 12 and 13 restated and a limit 17 added; a new rolling
  deploy window ([Upgrade skew](#upgrade-skew)).
- #997: the receipt of one for a unicast that names no room ([Receipts](#receipts), fix of a
  Blocker).
- #1002: the ceiling of one hop-ordered track and its typed refusal ([Ordering](#ordering)); a
  design, nothing built.
- #1003: the parked control's two gaps ([Receipts](#receipts)); a design and pins, nothing built.
- #1005: signing every ordinary RTC room send ([Carriers](#carriers), a Blocker); a design and a
  desktop measurement, nothing built.
- #1006: one lifecycle across the hand-over of `rtc-with-ws-fallback` ([Carriers](#carriers),
  three Blockers); a design, nothing built.
- #1008: the caps contract states the frame and payload sizes ([Capacity](#capacity)), and the
  browser sends the publication stream key as a fixed-length digest, so the 128-character id rule
  holds for every sender-chosen key.
- #1010: how fast a lost server's closes run ([Delivery and repeats](#delivery-and-repeats), the
  presence entry): 1,000 sockets of one lost holder take about 94 s today, over the 90 s bound.
- #1011: a relay that leaves ([Carriers](#carriers)); the reproduction and a fix design.
- #1018: a second copy of a live message id under another dedup key is answered as a duplicate of the live id on
  every carrier, and three limits of that rule are added ([Delivery and repeats](#delivery-and-repeats), [S7]).
- #1029, stacked on #1018: the WS server enforces its capacity limits, so the capacity Blocker's entry states the
  enforcement, and three limits of the enforcement are added ([Capacity](#capacity), [Upgrade skew](#upgrade-skew),
  [S7]).

Open and changing no entry here: #998 (lane recipes wait on `rallar.browser.group_state.applied`),
#999 (a new `message-end-stored` outbound diagnostic), #1007 (a re-sent control keeps its expiry,
so the WS server does not end its work on a corrupt record) and #1009 (a granted-topic point of the
publication workload family).
