# Rallar ALM Operations Runbook

This runbook is for an operator of a deployed API: `apps/api-v1` on PostgreSQL, with one instance
or several. It says which ALM counters to watch, what a value means for the people using the
application, and what to do. It does not define the counters. The full definition of each, with
how it can over- or under-count, is in the
[WS server README](../packages/shared/services/ws-queue-box-server/README.md). What an application
can rely on is in the [limits page](rallar-alm-limits.md), and what a deploy must do is in the
[upgrade rule](rallar-alm-upgrade-rule.md#the-rule).

No alert level is set yet for any counter in this runbook; the two levels set from the first hosted rung on 2026-12-27 (95 % of the messages within 1 second, 450 MiB for an API process) are for later hosted test runs with 15 players in one room, not alarms for a deployment ([D1414](decisions/alm/d1414.md#d1414)). Until then, watch the rate of change of each counter, not its value.

## Where to read

`GET /api/admin/operations/realtime` is the read for every ALM counter. It needs a platform admin
session: a bearer token and the `x-client-id` header of a client named in `AUTH_ADMIN_CLIENT_IDS`
(`apps/api-v1/resources/api-v1-openapi.yaml`, path `/api/admin/operations/realtime`;
[environment variables](environment-variables.md)). The response type is
`AdminOperationsRealtimeResponse` in
[`admin-operations-types.ts`](../packages/shared/api/admin-operations-types.ts). The ALM parts are:

- `almReceipts.losses`: the receipts the WS server lost ([Receipt losses](#receipt-losses)).
- `almReceipts.diagnostics`: who confirmed each of the 256 most recently updated receipts
  (`RALLAR_ALM_RECEIPT_DIAGNOSTICS_CAPACITY` in
  [`alm-receipt-diagnostics.ts`](../packages/shared-server/rallar-system/observability/alm-receipt-diagnostics.ts)).
- `almInbound.losses.lostParks`: parked messages whose park failed ([Parked messages](#parked-messages)).
- `almInbound.losses.droppedIdentityConflictNacks`: `identity-conflict` NACKs dropped because the refused control's
  socket was not on the instance, or because the carrier refused the hand-off. Each answers a control refused because a parked control of other content holds its
  identity; it is sent live only and no row is written for it. A count that rises names a sender reusing control ids.
- `almInbound.losses.droppedUnreachableListNacks`: refusals of a receipted send whose list names nobody in the room
  (D1433), dropped because the sender's socket was not on the instance. They are sent live only and no row is written.
  Such a send reads `rejected` if the sender retries it, else `expired` at its deadline.
- `groupFormation.metrics.wsLiveResend`: what the live resend did ([Live resends](#live-resends)).
- `almCapacity.counts`: what each capacity limit refused, and what became of each refusal's
  `overloaded` NACK ([Capacity counters](#capacity-counters)).
- `appOutbox.exhaustedRowsByType`: the outbox rows whose last attempt (of 20) failed, by the type of work they
  carry, such as `GROUP_PRESENCE_SUMMARY`; each is also logged once as `Outbox row exhausted its attempts` with its
  type, queue and attempt count. A counted row's work is not done and nothing retries it: for a presence summary,
  members keep their summary until the room's next presence or membership change. The count is held in memory, so
  a restart resets it and each instance counts only the rows it ran; a row whose lease ran out on its last attempt
  is not counted. A count that rises means that work fails on every attempt: read the logged failures of that
  type, then check database availability and the instance's load.
- `alm.deliveredMarkers`: the unexpired delivered markers in the shared inbound store. This one is
  read from the database, so it is the same on every instance.

`GET /api/admin/operations/overview` carries the same group formation metrics, `wsLiveResend`
included, as `realtime.groupFormationMetrics`
([`read-admin-overview.ts`](../packages/shared-server/rallar-system/admin-operations/read-admin-overview.ts)).
It does not carry the receipt or park losses.

**Every ALM counter is process-local.** Each counts in the memory of the instance that answered
the read, since that process started, and each of those parts of the response says
`processLocal: true`; `alm`, read from the store, says `processLocal: false`
([`read-admin-realtime.ts`](../packages/shared-server/rallar-system/admin-operations/read-admin-realtime.ts)).
The response's `serverId` names the instance that answered. It is minted at process start
(`myServerId` in
[`runtime-identity.ts`](../apps/api-v1/src/runtime/runtime-identity.ts)), so a new `serverId` means
the counters started again from zero.

The route takes no parameter that picks an instance. On a cluster, send the read to each
instance's own address, not through the load balancer, and keep the answers apart by `serverId`.
The black-box cluster recipe reads three instances this way, one base URL each
([`api-v1-websocket-live-resend-cluster.json`](../packages/shared-test/black-box-runner/tests/api-v1/api-v1-websocket-live-resend-cluster.json)).
If only the load balancer is reachable, there is no way to choose the instance: repeated reads
land where the balancer sends them, and nothing proves every instance was read.

`POST /api/admin/operations/metrics/reset` resets the categories `rtc-topology` and
`group-formation`, both when the request names none
([`reset-admin-metrics.ts`](../packages/shared-server/rallar-system/admin-operations/reset-admin-metrics.ts);
`ADMIN_METRICS_RESET_CATEGORIES` in
[`admin-operations-types.ts`](../packages/shared/api/admin-operations-types.ts)). `group-formation` resets `wsLiveResend` with the rest of the
formation metrics. The receipt losses, the receipt diagnostics and the park losses have no
category, so nothing resets them except a process restart. A reset is process-local too: it resets
the instance that answers it.

## Receipt losses

`almReceipts.losses` counts the receipts the WS server's receipt aggregation lost
([`WsQueueBoxServerReceiptLosses`](../packages/shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts)).
The aggregation retries none of them, but a failed `end`, `open` or count can be made good later
(`failedEnds`, `failedOpens` and `failedCounts` below). Each is a stated limit, and a rise is a
sender who saw a receipt that was wrong, late or missing; a rise of `failedEnds` alone is one who at
most saw it late. The definitions are in the WS server README's
[Receipt losses](../packages/shared/services/ws-queue-box-server/README.md#receipt-losses); the receipt
record README's
[The terminal receipt: two steps](../packages/shared/alm/receipt-record/README.md#the-terminal-receipt-two-steps)
maps each way an ended receipt can end to the counter it moves. Pinned by
`packages/tests/shared/services/ws-queue-box-server-receipt-losses.test.ts`.

Nothing here can be reset ([Where to read](#where-to-read)). Compare two reads of one `serverId`.

- **`droppedCounts`**: a confirmation the receipt record answered `conflict`, so that ACK was not
  counted.
  - The user sees: the sender's receipt can end `timed-out` and name a recipient that did receive
    the message.
  - Over-counting: one recipient can be counted more than once, since a later attempt for the
    same recipient can still write it (a retry window counts a dropped outside confirmation
    again).
  - A rising rate means write conflicts on the record's rows. Check database latency.
- **`expiredOpenReceipts`**: a deadline pass found no head; the receipt expired open, so no
  terminal receipt was sent.
  - The user sees: a receipt that never ends. The sender reads no `complete` or `timed-out` from
    the server for that send.
  - Over-counting: a pass that counts and then fails to complete its queue row counts twice; on a
    store whose clock runs ahead of the queue's, an ended head can be gone at a late pass.
    Under-counting: a deadline row no instance claims before it expires is counted nowhere.
  - A rising rate means the receipt record's worker runs more than one grace (30 s) behind its
    deadlines. Check the work queue: `GET /api/admin/operations/queues` lists `resource_inbox` rows
    by type and status, with `oldestQueuedAgeMs` and `oldestReservedAgeMs`; the record's rows have
    type `AL_RECEIPT_RECORD:<hash of the namespace>`
    ([`al-receipt-record-work-entry.ts`](../packages/shared/alm/receipt-record/al-receipt-record-work-entry.ts)).
    Then check database latency, and the clocks of the instances against the database's.
- **`unstoredTerminalReceipts`**: a terminal receipt the outbox answered with a verdict that stores
  no row and that no later attempt can change (`expired`, `superseded`, `deferred`, most refusals,
  `unroutable` `no-route`, most skips).
  - The user sees: the sender reads no terminal receipt for that send. How the sender's handle
    then ends is its own deadline handling (not verified here).
  - The counter does not name the verdict. When it rises with `expiredOpenReceipts`, terminal
    receipts are reaching the outbox late: the same backlog, with the same checks.
- **`absentEndedHeads`**: an ended row whose claim read no ended head; the head expired before its
  terminal receipt was written.
  - The user sees: a receipt that never ends, as above.
  - A rising rate means ended rows wait more than one grace for a claim. Check the queue read and
    database latency, as above.
- **`abandonedEndedReceipts`**: an ended row the work queue gave up on: its last attempt (of 20)
  failed, its lease ran out on that attempt, or its claim ended non-retryable.
  - The user sees: a receipt that never ends.
  - Under-counting: an ended row that expires before any claim delivers it is not counted.
  - A rising rate means terminal receipt deliveries fail repeatedly. Check database availability
    and instance restarts.
- **`failedEnds`**: an `end` of the receipt record that the WS server asked for and that failed
  (its write rejected). An `end` that lost to another `end` is not counted.
  - The user sees: usually nothing but a later terminal receipt. A re-sent copy or ACK, the repair
    planning at a retry window, or the deadline work ends the receipt; when the deadline work does,
    the receipt ends at its deadline instead of at the last confirmation.
  - It counts more than D1147's condition names. The condition is "a failed `end` on an incoming
    path is counted"; the counter takes every `end` the WS server's receipt aggregation asks for,
    so also every entry a server work row starts (D1147 lists them), and one receipt can be
    counted more than once. The deadline work's own `end` is not
    counted here.
  - A rising rate means the record's writes fail. Check database availability and latency.
- **`failedOpens`**: an `open` of the receipt record that failed, so an accepted message may have no
  receipt.
  - The user sees: usually nothing. The sender gets no `admitted`, its runtime sends the message
    again, and that copy opens the receipt. When no copy can, the sender reads no terminal receipt
    for that send. No copy can for a message with no deadline, with one that ends before the first
    resend (2 s by default) or more than 30 minutes away, or when each copy's `open` fails too.
  - Over-counting: each failed copy of one message counts again, a server publication's `open` counts
    too, and an `open` that fails after its commit is counted though the receipt is open.
    Under-counting: a server lost before the `open` counts nothing.
  - A rising rate means the record's writes fail, as for `failedEnds`. The maintainer allowed this
    direct write on the measured cost of the alternative and an unknown failure rate (D1214), so a
    rate that is not negligible is worth reporting.
- **`failedCounts`**: a confirmation, or the server's own record of a recipient it did not send to,
  whose count failed. A count answered `conflict` is in `droppedCounts` instead.
  - The user sees: as for `droppedCounts`, unless a later attempt counts that recipient. A count on
    another server's notice is usually tried again with the notice's row, until that row's attempts
    are spent; on an ACK or on a socket opening it is not.
  - Over-counting: one recipient can be counted more than once, and a count that fails after its
    commit is counted though its row is written. Under-counting: when one notice or repair skips
    several recipients, the first failed count stops the rest, which are neither attempted nor
    counted here.
  - A receipt that ends `timed-out` because of a lost count ends the exception this write stands on
    (D1033, D1214). Report one.

A loss counter that rises on one instance and not on the others points at that instance: its
database connection, its clock, or its load. A rise on every instance at once points at the
database.

## Parked messages

A data frame that its room authority cannot judge yet (`not-yet-in-sync`) is parked: the inbound
runtime writes one pending-admission work row, and its replay asks the authority again
([Parked messages](../packages/shared/services/ws-queue-box-server/README.md#parked-messages) in the WS
server README; the replay in the inbound README's
[Replay authority and deadlines](../packages/shared/alm/inbound/README.md#replay-authority-and-deadlines)).

The server sends the advisory NACK only after the park answers `pending-admission`
(`WsQueueBoxServerSocketIngress`, in
[`ws-queue-box-server-socket-ingress.ts`](../packages/shared/services/ws-queue-box-server/ingress/ws-queue-box-server-socket-ingress.ts)).
That NACK ends a receipted send's wait for its first hop. So when a park fails, no NACK is sent:
a receipted send keeps retrying from the browser, and an unreceipted send is lost. This order was
approved by the maintainer ("Written exception, fix the order (Recommended)"), and the direct-write
registry's exception `alm-inbound-admission/parked-message` holds it
([registry](app-inbox-direct-write-registry.md)).

`almInbound.losses.lostParks` counts each park whose work-row write failed, on both paths that park
([`ALInboundParkLosses`](../packages/shared/alm/inbound/lane/al-inbound-park-losses.ts)). It counts
failed write calls, not lost messages, so it can over-count: a write that fails after its row
committed is counted, and a message whose park a later call saves was counted once for each call
that failed before it. Nothing resets it.

- The user sees: for a receipted send, a delay while the browser retries; for an unreceipted
  send, a message that never arrives, with nothing reported to anyone.
- A rising rate means the inbound store's writes fail. Check database availability and latency,
  and the instance's log for storage errors.
- Many parks with no loss is a different signal: sends arrive before their room is in sync on that
  instance. With 5 ms added to each database round trip the room-send cell saw 24 sends answered
  `pending-admission` (WS server README limit 14). Parks are not counted by any admin read.

## Live resends

The WS server sends a room send again to a recipient that has not confirmed it, from the memory of
the instance that published it
([A copy missed on the live path](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path)).
Its counters are `wsLiveResend` in `RallarGroupFormationMetrics`
([`group-formation-metrics.ts`](../packages/shared/rtc/group-formation-metrics.ts)), under the
README's **Counters**. They are process-local, and the `group-formation` reset resets them.

An API with no live publication does not resend (WS server README limit 5). The live publication
exists only when the queue pub/sub mode is `postgres`: `database.pubSub`, set by `RALLAR_DB_PUBSUB`
([`create-api-v1-ws-live-publication.ts`](../apps/api-v1/src/composition/create-api-v1-ws-live-publication.ts)).
The `prod` and `prod-hardened` profiles set `postgres`; `dev` and `prod-in-memory` set `local`
([`apps/api-v1/resources/configuration`](../apps/api-v1/resources/configuration)). On such an API
these counters say nothing about missed copies.

| Counter                                                        | What it signals                                                                                                                                                                                  |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `republished`                                                  | Copies sent again. Steady growth means recipients that do not confirm: a silent page, a lost ACK (limit 7), a recipient lost with a crashed server (limit 6), or ACK counting behind (limit 15). |
| `recipientsResent`                                             | The recipients those copies went to. Divide by `republished` to see how many recipients each repair reaches.                                                                                     |
| `failed`                                                       | A tick whose receipt read, stored-send read or republication threw. A rise points at the database or the live publication's transport.                                                           |
| `heldPasses`                                                   | The process ran out of its 50 republications a second. Repairs come late for every sender on that instance (limit 14).                                                                           |
| `lateResends`                                                  | Ticks taken more than 1,000 ms after their due time. Counted besides whatever the tick then did.                                                                                                 |
| `droppedAtDeadline`                                            | Entries that reached their message's deadline unserved: a recipient that will not get the copy.                                                                                                  |
| `notScheduled.full`, `.ownerFull`                              | The 4,096 entries of a process or the 128 of one sender were full, so a send is not resent at all.                                                                                               |
| `notScheduled.referenceTooLong`, `.memberIdTooLong`, `.failed` | A send whose ids are too long to schedule (limit 10), or a policy or schedule that threw.                                                                                                        |

Measured guidance, from the room-send cell with one session of fifteen that never ACKs (WS server
README limit 14; three instances, 20 s, one run each, on a loaded machine; not a hosted
measurement):

- 5 publishers at 4 sends a second: at most 25 resends a second an instance, no held pass.
- 10 publishers at 6 sends a second: each instance republished at the allowance, held 248 to 797
  passes and ran up to 507 ticks more than 1 s late; the second write came 3.82 s after the first
  at p99.
- 1 publisher at 20 sends a second: the sender's bound refused 24 sends (`notScheduled.ownerFull`),
  each written to the silent session once.

And when ACK counting runs more than one ACK timeout behind (limit 15): at 30 sends a second with
5 ms added to each database round trip, counting ran about 22 s behind, and 987 of 8,400 copies were
written a second time to pages that already had them, while every receipt completed. So a rise in
`republished` with receipts that still end `complete` points at slow ACK counting, not at silent
recipients.

What to do:

- `heldPasses`, `lateResends` or `notScheduled.ownerFull` rising: one sender, or a few, wants more
  repairs than the instance allows. The allowance is the instance's, so other senders on it are
  delayed too. Find the busy rooms and the recipient that does not confirm
  (`almReceipts.diagnostics` names the unconfirmed peers of recent receipts).
- `republished` rising with receipts ending `complete`: check database latency and the inbound
  queue; ACK counting is behind.
- `droppedAtDeadline` rising: repairs are not reaching recipients in time; the same causes as
  `heldPasses`.
- The schedule dies with its process (limit 2): after an instance restarts, its pending repairs are
  gone and those receipts end `timed-out` from another instance.

Open: #997 gives a receipted unicast that names no room a receipt of one and resends it as a room
unicast is resent. Open: #984 sends a room unicast of 8,000 bytes or more as a key, at its first
publication and at each resend.

## Capacity counters

The WS server's capacity limits are ruled: per connection, 200 frames a second (burst 400),
1 MiB a second of frames (burst 2 MiB), 400 frames and 4 MiB in flight; per sender session,
20 sends a second (burst 40), 256 KiB a second (burst 512 KiB), shared by its streams behind a floor
per stream (topic and message type) of 2 sends a second (burst 4) and 16 KiB a second (burst 32 KiB)
for at most 16 streams, 1,000 live messages, of which at most 4 wait for their room (a constant, whose
refusals count as `refused.liveMessages` too), 4 MiB live,
256 tracks, 128-character ids, and deadlines at most 30 minutes 30 s ahead for data and 60 s for a
signal (`WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS` in
[`ws-queue-box-server-capacity-limits.ts`](../packages/shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-limits.ts),
merged in #964). The [limits page](rallar-alm-limits.md#capacity) states what each means for an
application.

The WS server refuses a frame or message past a limit: a connection gate judges each frame before
anything reads it, and a sender gate each decoded data message before the inbound store writes it
([Capacity gates](../packages/shared/services/ws-queue-box-server/README.md#capacity-gates) in the WS server README). Nothing is stored, delivered or receipted for a
refused message. Its sender reads one `al.control.nack` with reason `overloaded`, written only to a
socket of that sender on the refusing instance, so the NACK writes no row; a sender with no open
socket there is not answered. Each connection gets at most `connection.refusalNackRate` of those
NACKs, 10 a second with a burst of 10 by default; a refusal past it is still a refusal, with no NACK.
Of the frames the connection gate refuses, the server reads at most as many bytes a connection as
`connection.frameBytes`, 1 MiB a second with a burst of 2 MiB by default, besides those it admits;
past that a refused frame is dropped unread, with no NACK, and the connection stays open. Raising
`connection.frameBytes` raises both.
A refused send spends nothing, so its next copy is judged afresh: a receipted send is offered again
at its first-hop deadline (2 s, up to three resends). The [limits page](rallar-alm-limits.md#capacity)
states what a refusal costs an application, and the
[Upgrade skew](rallar-alm-limits.md#upgrade-skew) entry what it costs a tab loaded before #1008.

The figures are configuration. Set the top-level key `wsCapacityLimits` in the configuration
source, or the environment override `RALLAR_WS_CAPACITY_LIMITS_JSON`, to a sparse JSON object that
names only the figures it changes. The override replaces the whole `wsCapacityLimits` value, which is
then merged over the defaults, so it must name every figure the configured value changed:

```json
{ "connection": { "frameRate": { "perSecond": 400, "burst": 800 }, "framesInFlight": 800 } }
```

The example raises `framesInFlight` with the frame burst, since a count below the burst is refused
(`in-flight-below-frame-burst`).

The keys are those of `almCapacity.counts.limits`, exact at both levels (`connection`, `sender`); a
rate is always given whole, `{ "perSecond", "burst" }`. The given figures are merged over the
defaults and validated; an unknown key, a half-given rate or a figure that
`validateWsQueueBoxServerCapacityLimits` refuses fails configuration decoding, so the instance does
not start. Figures are read at start only: to raise one, change it and restart each instance. They
are not divided among replicas: each instance judges the sockets it holds. There is no switch that
only counts; to stop refusals, raise the figures (all but the 4 waiting messages) and restart, or deploy a revert.

The admin realtime read reports the counts as `almCapacity.counts`, process-local, since the
process started; nothing resets them:

- `limits`: the figures the gates judge by.
- `refused`: one count per refusal answered, under `frameRate`, `frameBytes`, `framesInFlight`,
  `bytesInFlight`, `sendRate`, `sendBytes`, `trackRate`, `liveMessages`, `liveBytes`, `tracks`,
  `deadlineHorizon` or `idLength`. A send is refused `sendRate` or `sendBytes` only when neither its
  stream's floor nor the session's shared buckets hold it. `trackRate` counts hop-ordered sends past
  their track's rate (`sender.trackSendRate`, 2 a second as the browser's, with a burst of 4 to the
  browser's 2), keyed by sender, room and ordering key as the browser keys a track. A browser
  refuses a send past its own 2 a second, burst 2, at its offer, and the server's larger burst
  absorbs frames of one track that arrive up to 1 s more bunched than they were offered, so a
  count above 0 names a client that skipped that check, a track whose frames bunched by more than
  1 s (a send queue held and flushed, for example), or a raised figure that is not the server's.
- `floorless`: admitted sends of a stream past the session's 16th, which hold no floor and draw
  from the shared buckets alone.
- `refusalNacks`: what became of each refusal's NACK, summing to the `refused` total. `sent`:
  written to the sender's socket. `withheld`: refused without a reply because the connection had
  spent a budget, its NACK budget or its allowance for refused frames the server still reads.
  `unaddressed`: not sendable (a control or an undecodable frame, a frame claiming another sender,
  a closed connection, no open socket of the sender on this instance, or a NACK the control limits
  refuse to build); none of these spends a token of the budget.
- `peaks`: the most held for one connection or sender (frames and bytes in flight, live messages
  and bytes, tracks, `streams` with a floor), each bucket's `deepestDraws` (the sender's are its
  shared buckets), and `farthestDeadlineAheadMs` for data and for
  an exempt signal.
- `longestKeys`: the longest message id, ordering key, supersedence key and replaced
  message id seen, in characters.
- `held`: the connection and sender states held now.

What to watch:

- `refused.frameRate`: the connection gate counts ACK controls as frames, so a session in a large,
  busy room that ACKs every arrival (`receiver`) sends one frame per arrival. Past 200 a second its
  ACKs are dropped, which reads as unconfirmed recipients, live resends and `timed-out` receipts.
  Compare with `peaks.deepestDraws.frameRate`; raise `connection.frameRate` (and
  `framesInFlight` with its burst) if the traffic is legitimate.
- `refused.sendRate` with `peaks.streams` low: one busy stream has spent its floor and the shared
  buckets; the session's other streams still send on their floors. A rising `floorless` means a
  session sends more than 16 streams at once, and its streams past the 16th compete for the shared
  buckets alone. Since the floors, the shared buckets can refuse sends they would have admitted
  without them while admitting others they would have refused; by send rate the floors never admit
  fewer in total (fuzzed, 9,000 single-stream sequences). Such refusals at a bucket edge, of sends
  the shared buckets alone would have admitted, are not by themselves a regression.
- `refused.sendBytes` after a deploy of the stream floors: a byte-bound sender can admit fewer,
  larger sends.
- `refused.liveMessages` or `refused.liveBytes` after a deploy of the stream floors: a floor send
  charges the session ledger too, so a sender with long deadlines reaches 1,000 live messages or
  4 MiB sooner than before, and a sender whose floor sends fill the ledger with long deadlines can
  admit fewer in total than before. Compare `peaks.liveMessages` with the limit; the AR Eye director
  peaked at 156 in the measured runs.
- `refused.sendRate`: first-hop copies and repair re-offers each spend a send token, so a retry
  storm can refuse first offers.
- `refused.idLength`: after a deploy, open tabs loaded before #1008 are refused on every
  live-channel send over WS until they reload.
- `refusalNacks.withheld` rising: one connection is refused more than 10 times a second, or sends
  more than 1 MiB a second of refused frames on top of what is admitted. When
  `refused.frameBytes` or `refused.frameRate` rises far faster than `refusalNacks.sent`, a client
  floods the server or sends far more ACKs than the frame rate. Only frames past the read allowance
  are dropped unread. The counts are per process and name no connection, so find it by its traffic at
  the proxy; the server does not close it for this. Raise the limits only for legitimate traffic.
- `refusalNacks.unaddressed` with `refused.frameRate` or `refused.frameBytes`: refused frames the
  server read and could not answer. A guest's frames meet the same gate as an account's, so frames
  outside its room or that do not decode count here too once refused.

A frame the socket drops for its size never reaches the gates and is not counted (the limits page's
[Capacity](rallar-alm-limits.md#capacity) lists the frame and payload sizes).

## Symptoms

### A stuck ordered track

Receivers of one ordered track stop getting its messages, or get them seconds late.

- Read: in the browser, `rallar.messages.readUsage().ordering` and the inbound diagnostics port
  ([Diagnostics to turn on](#diagnostics-to-turn-on)); a buffered release that reads
  `resync-required` means the track was evicted or resynchronized
  ([API reference, WS And RTC Messages](rallar-api-reference.md#ws-and-rtc-messages)). On the
  server, `almInbound.losses.lostParks` and the queues read.
- Likely causes, from the code:
  - A parked message on the track: later sequences wait for its replay, which retries while the
    room is not in sync on that instance. With 5 ms added to each database round trip, three of
    five ordered tracks waited for a repair and first writes came 12.31 s late at p50 (WS server
    README limit 14).
  - A lost park of an unreceipted send: the sequence never arrives, and the receiver waits for a
    repair that may not come.
  - A recipient's gap NACK for a hop-ordered send on the live path is refused; an unreceipted
    hop-ordered send's missed copy is not repaired (limit 3).
  - A track faster than the ruled ceiling, about 2 messages a second at +5 ms on `main`. A
    browser refuses its own send past 2 a second, burst 2, on one track (`capacity`,
    `ordered-track-rate`), so such a track comes from a client without that check (a modified
    client, or a tab on an older bundle). The WS server's caps do not rate one track yet.
- What to do: check database latency and `lostParks`; move a fast ordered stream to edge order.

### A parked control

A control (an ACK or a NACK) whose admission loses its conditional write is kept as an `admit-control` work
row and replayed later (`retainPendingControl` in
[`al-inbound-control-admission.ts`](../packages/shared/alm/inbound/control/al-inbound-control-admission.ts)).

- Read: nothing in the admin reads separates these rows. They are `resource_inbox` rows of type
  `AL_INBOUND:<carrier>:<hash>`
  ([`al-inbound-work-entry.ts`](../packages/shared/alm/inbound/al-inbound-work-entry.ts)), counted
  with the inbound store's other work in `GET /api/admin/operations/queues`.
- Known gaps, ruled 2026-11-29 to be fixed, not built: a differing control for the same slot is
  silently dropped, not refused (the row is written only if absent), and a replayed control is not
  checked again against the sender's current permissions. Open: #1003 holds the design and pins.
- What to do: a parked control is replayed by the inbound worker; a growing inbound backlog in the
  queues read means replays fall behind. Check database latency.

### Receipt-record growth

The receipt record keeps its rows in two tables
([Where its rows live](../packages/shared/alm/receipt-record/README.md#where-its-rows-live)):

- `runtime_state_store` rows of the namespace `server-ws-qbox:default-qbox-server:receipt:record`:
  one head per receipted message and one confirmation per answering recipient.
- `resource_inbox` work rows of type `AL_RECEIPT_RECORD:<hash>`: one deadline row per receipted
  message and one ended row per terminal receipt.

Read: `GET /api/admin/operations/system` gives `runtimeState.byNamespace` and `expiredRows`;
`GET /api/admin/operations/queues` gives the work rows by type and status
([`p-sql-admin-system-reader.ts`](../packages/shared-server/rallar-system/admin-operations/postgres/p-sql-admin-system-reader.ts),
[`p-sql-admin-queue-reader.ts`](../packages/shared-server/rallar-system/admin-operations/postgres/p-sql-admin-queue-reader.ts)).

Every row expires
([Clocks and expiries](../packages/shared/alm/receipt-record/README.md#clocks-and-expiries)): an
open head and its deadline row at the deadline plus 30 s, a confirmation under a head at the
deadline plus 60 s, an ended head and its ended row at the later of deadline and end plus 30 s,
and a confirmation written with no head 30 minutes 30 s after it was written. No row of the
namespace lives longer than 1,860,000 ms, the 30-minute window plus two graces (growth surface 90
in the README). Expired `runtime_state_store` rows
are deleted by the API's `RuntimeStateExpiryWorker`
([`create-api-v1-runtime.ts`](../apps/api-v1/src/composition/create-api-v1-runtime.ts)); an admin
can also delete expired rows with `POST /api/admin/operations/maintenance/prune-expired/requests/{requestId}`
(categories `runtime-state`, `resource-inbox`).

- Rows that grow with traffic and level off are expected: no row outlives 31 minutes, and most
  live one or two graces past their message's deadline.
- `expiredRows` that keep growing mean the expiry worker is behind or failing; look for
  "runtime-state expiry eviction failed" and "Failed to initialise runtime state expiry eviction"
  in the instance's log.
- Work rows that grow in `queued` status mean the record's worker is behind; the same backlog
  raises `expiredOpenReceipts`.
- Every instance of a cluster must share one server name, since the namespace derives from it.
  api-v1 uses `default-qbox-server` on every instance.

### Receipts ending `timed-out`

A sender reads `timed-out`, naming recipients that did not confirm.

- Read: `almReceipts.diagnostics` for recent receipts (confirmed and unconfirmed peers),
  `almReceipts.losses.droppedCounts`, and `wsLiveResend`.
- Likely causes, from the WS server README's stated limits:
  - A recipient that really did not get it, or left the room or disconnected (limit 8).
  - A recipient whose ACK was lost (limit 7), dropped (`droppedCounts`) or failed to be counted
    (`failedCounts`): it has the message.
  - The publishing instance stopped, so its resends died with it (limit 2).
  - No live publication on this API, so nothing is resent (limit 5).
  - A receipted send that names no deadline is never resent (limit 9).
  - A recipient lost with a crashed server stays expected (limit 6).
  - A session whose presence lease lapsed stays present, and expected, until one of the first
    eight other members the room's presence summary lists renews its lease, up to about 20 s at the
    default renewal interval; where none of them does, until the presence sweep removes it, which
    runs every 60 s at an interval that is not configurable
    ([limits page, Delivery and repeats](rallar-alm-limits.md#delivery-and-repeats)).
- What to do: compare `unconfirmedPeerIds` with who is connected; check instance restarts and
  `droppedCounts`. A `timed-out` receipt can name a recipient that has the message, so an
  application must not treat it as proof of non-delivery
  ([limits page, Receipts](rallar-alm-limits.md#receipts)).

### Sends refused `capacity` in the browser

A send's handle ends `rejected` with `failure: { kind: 'refused', reason: 'capacity', limit }`.

- The refusals the API reference names are the browser's own: the session's volatile bound
  (`admissions`, `bytes`, `age`, `tracks`;
  [`al-volatile-session-budget.ts`](../packages/shared/alm/volatile-budget/al-volatile-session-budget.ts)),
  the live channels' publication stage (`streams`, `staged-values`, `staged-bytes`;
  [`al-publication-stage-limits.ts`](../packages/shared/al-contracts/publication/al-publication-stage-limits.ts)),
  or, with no `limit`, the RTC carrier's congestion drop while the session is `overloaded`
  ([API reference, WS And RTC Messages](rallar-api-reference.md#ws-and-rtc-messages)).
- Read: in the browser, `rallar.messages.readUsage()` (`usage`, `limits`, `overloaded`).
- What to do: it is the application's sending pattern, not a server fault. An `age` refusal repeats
  on every retry: the send's `ttlMs` is longer than 5 minutes for a volatile send. A `tracks`
  refusal means more than 64 live ordered volatile tracks. Nothing on the server changes these.
- A refusal by the WS server is not one of these: it ends no handle `capacity`. See
  [Sends the WS server refuses](#sends-the-ws-server-refuses).

### Sends the WS server refuses

A session's sends stop arriving, or receipted sends end `receipt-exhausted`, while
`almCapacity.counts.refused` rises on the instance that holds the session's socket.

- Read: `almCapacity.counts` on each instance ([Capacity counters](#capacity-counters)): which
  `refused` key rises, and `refusalNacks`. On the wire the sender reads an `al.control.nack` with
  reason `overloaded` naming the refused message.
- What happens to the send: a receipted send keeps its first-hop wait and is offered again 2 s
  later, up to three times, and ends `receipt-exhausted` if every copy is refused. An unreceipted ordered send is repaired
  when its next sequence draws a gap NACK; an unreceipted unordered send is lost.
- What to do: `deadlineHorizon` and `idLength` repeat on every retry; they are the application's
  deadlines over 30 minutes 30 s, or its keys over 128 characters (or a tab from before #1008 that
  must reload). For a rate or volume key, find whether the traffic is legitimate; if it is, raise
  that figure in `wsCapacityLimits` and restart ([Capacity counters](#capacity-counters)).

### A mixed-version cluster during a deploy

While instances of two builds run side by side, live deliveries between them can be missed: an
instance drops a live notice it cannot decode, with no error line (`decodeLiveWsNotice`, called in
[`create-postgres-live-ws-notice-transport.ts`](../apps/api-v1/src/db/create-postgres-live-ws-notice-transport.ts)).
Open tabs of the old page and stored rows of the old shape have their own costs.

- Read: the [limits page, Upgrade skew](rallar-alm-limits.md#upgrade-skew) lists what each skew
  costs.
- What to do: follow the [upgrade rule](rallar-alm-upgrade-rule.md#the-rule). Expect `timed-out`
  receipts and `wsLiveResend` activity during the overlap; judge the counters only after every
  instance runs the new build.
- Open: #984 sends a server or handler publication of 8,000 bytes or more that has no stored row
  as `live-notice-fragment` parts, which an instance on the earlier build ignores.

## Diagnostics to turn on

On the server:

- **`RALLAR_TIMING_LOGS`** (`observability.timingLogs`, on in every committed profile:
  `apps/api-v1/resources/configuration/defaults-config.json`). It turns on the console timing
  sink, and with it the WS receipt observer: one `ws-receipt` timing record for each socket
  decision, ACK refusal, count, receipt outbox, receipt work, transport and publication result
  ([`create-api-v1-ws-receipt-observer.ts`](../apps/api-v1/src/composition/create-api-v1-ws-receipt-observer.ts),
  [Private receipt evidence](../packages/shared/services/ws-queue-box-server/README.md#private-receipt-evidence)).
  `0` or `false` turns all of it off. Missing records do not prove missing ACKs. A
  `business-socket-decision` record whose `outcome` is `not-admitted` says why in
  `notAdmittedReason`, the reason the inbound `admission-outcome` states: `expired`,
  `unauthorized`, `pending admission has terminated`, the inbound plan's drop reason, or
  `storage-unavailable` for a store that states its failures so. The server sends the sender no
  frame for it: a receipted send with retries is offered again by its first-hop wait and ends
  `receipt-exhausted` if no copy is admitted; a send with `ack: 'none'` or retry `none` is lost.
  The PostgreSQL inbound store states no `storage-unavailable`: a write it fails throws, and the
  instance logs `Callback onMessage failed:` with the error instead of recording a decision.
- **`RALLAR_APP_INBOX_PHASE_TIMING`**: phase timing in AppInbox processing
  ([environment variables](environment-variables.md)).
- Always on, with no switch: the receipt losses, the park losses, the receipt diagnostics of the
  last 256 messages, and the WS delivery and outbound diagnostics, which feed the group formation
  metrics (`wsLiveResend`, `wsOutboundRejectedWorkCount`;
  [`create-api-v1-runtime.ts`](../apps/api-v1/src/composition/create-api-v1-runtime.ts)), and
  `wsRoomPublicationNoRecipientCount`
  ([`create-default-rallar-server.ts`](../apps/api-v1/src/composition/create-default-rallar-server.ts)).
  `wsRoomPublicationNoRecipientCount` counts the room publications sent live-only (fanout
  `live-only`, not through the outbox) whose audience, when the WS server read it, named no
  session but the sender's own, so they reached nobody else; only a server with `database.pubSub`
  `postgres` publishes live notices and counts them, and a room publication sent on the outbox is
  never counted. It is non-zero in normal use, as a member alone in a room sends to nobody else, so
  it explains a missing delivery after the fact and is no alarm.
  `wsUnicastRefusedLeaseLapsedCount`, in the same metrics, counts the unicasts (RTC signals among
  them) this process did not write to a connection it held because its own topology delivery lease
  was not valid when it decided (D1254); where it was the one to publish such a unicast, it published
  none. The process closes its sockets as it finds its lease lost, so the
  count is expected to stay 0; a non-zero value means a unicast was read between a lapse and that
  close and was dropped.
- **RTC signals.** When peers do not connect, read `rtcSignals.counts` of each API process. The public
  address reaches any one of them, so on the host ask each: `http://127.0.0.1:8080`, `8081` and `8082`
  `/api/admin/operations/realtime`, with an administrator's access token and `x-client-id`. Good:
  `replicaLinks.links` has one entry for each other process, all `up`. No
  signal is stored or tried again, so a lost one is only counted there. `dropped['link-down']`
  that rises means that a process has no link to another: `replicaLinks.links` names the peer and the
  reason. After a process died or was stopped it rises until the process's lease expires, at most 120 s, or a
  process registers with its address. With the reason `refused-by-peer` that stays, look for two processes with the
  same `RALLAR_REPLICA_LINK_ADVERTISED_ADDRESS`: the newer one hides the older. An API process that starts while
  such a lease is valid may wait the whole 2 s for that link before it says it is ready, and then logs
  `started-without-every-link`; processes that start together wait about 1 s. `link-full` means that a peer has not answered for the 8 MiB it was sent: it is
  frozen, or its clients get more in a round trip than a link holds. `waiting` that stays above 0 means that
  signals wait for the database: `waiting.messages` and `waiting.bytes` say how many now and the memory they take, of at
  most 64 MiB. It is 0 at most reads of a healthy process. `lateRoomReads` that rises says why: the database took more
  than a second to answer a read it was sent, and such an answer lets no signal pass
  ([D1279](decisions/alm/d1279.md#d1279)). When `waiting` rises and `lateRoomReads` does not, the reads wait for a
  free connection, fail, or get no answer at all. A signal waits 30 s at most: then `expired` rises on
  the sender's process, with `process-full` beside it at worst. Look at the database's load, and for
  the line `The room a direct message names cannot be read`: one for each outage of a room's read, with the name and code of
  its first error. `not-members` means that one of the two was not live in the room the signal names; a few
  are normal while members come and go. `not-written` means that a recipient is
  connected here and its socket is closing or takes no more, its login expired, or it belongs to
  another scope, and `recipient-not-here` that this process has no link at
  all. `replicaLinks.notices.dropped` counts the notices of a session's move that a link did not take: claims,
  which also go as a NOTIFY, and releases, which go only back the way their claim came. A few do no harm, as a claim
  that nobody answers is repeated. They matter beside the line `session-route-claim notice was not published`, or the same
  line of a release: the database refused a NOTIFY. The process logs that line for the first one only. The next notice that
  gets through logs `Session route notices are published by NOTIFY again`, with the number that failed. That can be much
  later, when no session moves, and what fails until then counts as the same outage and is not logged. `notHere` is normal: of the processes a signal is sent to, all but the recipient's count it; a
  signal to a session connected nowhere shows only there.
- **Fast messages.** What applications sent with `reliability: 'fast'`, and every live value over `ws` ([D1521](decisions/alm/d1521.md#d1521)), is
  counted in `fastMessages.counts`, beside `rtcSignals` and by the same names ([D1426](decisions/alm/d1426.md#d1426)). A loss is part of that level, so a few drops are no alarm.
  `dropped.expired` that rises with `waiting` means that the database does not answer a room read within a second, or
  within the messages' own shorter `ttlMs`.
  `link-full` starts at 4 MiB, half of what signals have, so it rises first when a peer is slow. A sender on a topic that allows
  no fast message is refused and counted in none of these. A topic allows one by its declaration (`allowsFast`) or, without
  one, by an id that starts with `room.fast.` or `app.fast.` ([D1522](decisions/alm/d1522.md#d1522)).
- Always on, on a server with `database.pubSub` `postgres`: one line each time one of its three
  notification listeners makes its `LISTEN` again after a lost database session, with
  `{ channel, subscriptions }`
  ([`create-postgres-resubscription-log.ts`](../apps/api-v1/src/db/create-postgres-resubscription-log.ts)):
  `PostgreSQL QueueBox notification listener subscribed again` (channel `ws-channel`),
  `PostgreSQL live WS notice listener subscribed again` (channel `ws-live-notice`) and
  `PostgreSQL AppInbox completion notice listener subscribed again` (channel
  `app-inbox-completion`). None logs its first `LISTEN`, at start; the QueueBox listener's is the
  `listener-subscribe` timing record (`RALLAR_TIMING_LOGS`). Each `LISTEN` of the QueueBox and live
  WS notice listeners sends the instance's signed-in sessions, guests included, a view resync
  ([`write-view-resync.ts`](../packages/shared-server/rallar-system/websocket/write-view-resync.ts)),
  so they read again what the notifications lost with the session would have told them. A guest also
  gets one, and reads again, after the server could not check its room for a moment. Three
  lines, one per listener, after a database restart or failover are expected; lines that keep
  coming mean the instance keeps losing its database sessions: check the database's availability
  and its connection limits.

In the browser, an application passes diagnostics ports with
`rallar.setDefaults({ diagnosticsPorts })` (`RallarDiagnosticsPortsInput` in
[`rallar-diagnostics-ports.ts`](../packages/shared-web/browser/connection/rallar-diagnostics-ports.ts)):

- `outboundDiagnostics` and `inboundDiagnostics`: the ALM outbound and inbound runtime events of
  both carriers.
- `storage`: every ALM storage event (`ALStorageEvent`); it replaces `onStorageReset`.
- `signalingDiagnostics`: RTC signalling.
- `groupStateDiagnostics`: each change of the group cache.
- `serverClockDiagnostics`: each failed server-clock renewal attempt.
- `indexedDbOperationObserver`: IndexedDB operations.

`transportFaultPort` and `submissionReadinessFaultPort` in the same input inject faults for tests;
they are not diagnostics. `rallar.messages.readUsage()` reads the session's volatile bound and
ordering counters at any time while connected.

`message-end-stored` (outbound) is stated once a cancelled or handed-over message's end is stored in
the durable lane: `committed` by its own commit, or `retained` as a pending `end-message` row that
any later batch runs first (#999, D790). An end that found nothing to end states nothing, and so
does a memory lane's. A runtime composed without stores has a memory-backed durable lane, which
states it for an end that does not outlive the runtime.

`held-send-expired` (outbound) is stated once per message by a browser lane when a send it released
held, or for a retry, reached the message deadline, before the lane claimed it again or during the
attempt of that claim; the handle settles `expired`. A copy the lane never held, released after
the statement, can state it a second time. Check what held it: the carrier that answered `not-ready`
(an RTC channel not open, a WS socket not ready), the authority that was not ready (`effectKind`
`admit-message` or `dequeue-message`), on a relay the child whose channel stayed closed
while its copy was kept (`effectKind` `send-prepared`, for a frame that lived longer than the first hold
of 4 s; no handle of that page settles), or, for a send waiting to retry, the attempts before it that
failed or threw (their `attempt-settled` facts with `willRetry`). The WS server's lane never states it.

## Deploys

Follow the [upgrade rule](rallar-alm-upgrade-rule.md#the-rule). Web and API deploy together.

A queue retry's due time is written and compared on the PostgreSQL host's clock, so drift between an
API host's clock and the database's does not move a retry ([limits page, Closed](rallar-alm-limits.md#closed);
#1121).

Every API process's outbox worker claims every `WS_OUTBOX` row in its database, whatever store
namespace wrote it. Never point two deployments or two test runs at one database
([room-send cell, "Running it"](../apps/api-v1/scripts/perf/alm-room-send/README.md#running-it)).
