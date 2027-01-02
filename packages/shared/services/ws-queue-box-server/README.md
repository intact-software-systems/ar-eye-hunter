# WS queue server ownership and navigation

Start with [`WsQueueBoxServerService`](./ws-queue-box-server-service.ts). Its
`createDefaultWsQueueBoxServerService` factory builds the existing inbound and
outbound ALM resources. The constructor creates live delivery, outbound planning
and dequeue authority, then the outbound runtime, receipt aggregation, control
delivery, the [live resend](./live-resend/ws-queue-box-server-live-resend.ts) (which
includes its one task in the engine), track order, inbound authority and delivery,
the inbound runtime, and the [socket ingress](./ingress/ws-queue-box-server-socket-ingress.ts),
which takes each frame from the connection gate through the authority's decision to the inbound runtime
and records the socket decision for an attached receipt observer; its two capacity
gates refuse a frame or message past a limit, and the sender is answered with at
most one `overloaded` NACK ("Capacity gates", below). A receiver's `none-kept`
NACK leaves this path once the authority has decided it ("A none-kept report", below).
It builds no ACK relay: every instance counts in the receipt record they share.
The track order holds no diagnostics sink: a recipient the server sends nothing
is an ACK the aggregation counts in the record, for every origin.
Socket ingress registration is last; every captured dependency exists first.
An ingress whose admission throws before its commit writes answers its sender
nothing: the [socket bridge](../../websocket/json-web-socket-server.ts) logs one
`Callback onMessage failed:` line and keeps the connection open, no `admitted`
and no NACK is written, and a client whose receipted send waits on its first hop
offers the frame again. A throw there is a real fault, such as a stored row that
fails its decoder or a buffered slot whose message row is lost or names another
track or sequence, or one of the faults the inbound README's "A buffered copy
that expires during a read." names. A buffered copy that expires while the
admission reads it, or whose rows the expiry sweep deletes meanwhile, is no
slot, not a throw.
`dispose` first clears the live resend's schedule and removes its task, then
unregisters ingress, stops the receipt record's worker and disposes both ALM
runtimes. A supplied engine retains its other tasks. The record's rows,
operations, clocks, pinned costs and stated limits are the
[receipt record README](../../alm/receipt-record/README.md). Its measurement shows five
publishers keeping up for unordered receipted sends (a browser's room send is unordered
unless it states an `orderingKey` or a `seq`) and for sends that ask for hop order. Under
the measured load the ordered sends still completed, since the inbound batch that completes
a delivery hands its track's next one on (D785), but they keep up only while a message
completes before its sender's next one arrives; when it does not, a lagging track's lag
climbs while the rate holds. One ordered track keeps up at 3 messages a second in both
runs; at 4 a second every message completes but the track runs seconds behind; at 5 a
second only its first messages complete; at 10 a second the sends parked at admission
dominate. A batch stops handing on at half its work lease (D786), which costs ordered
latency on a saturated database and bounds when hand-ons stop, not when a batch ends: the
claims it already holds still run (D784, D785, `plans/backlog.md`, "What stays of the limit
of one ordered track"; the inbound README's "Under load." gives both). A room channel
declared `order: 'edge'` sends unordered messages that the receiving page sorts, so it does
not take that path.

| Entry and family                            | Decision owner                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Effect and result owner                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `acceptIncomingMessage`                     | [inbound authority](./ws-queue-box-server-inbound-authority.ts): live connection, peer, scope, protocol, application authorization, then current-connection/scope recheck                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | The service decodes the frame; the [socket ingress](./ingress/ws-queue-box-server-socket-ingress.ts) has the existing inbound ALM runtime admit or retain it and returns the existing rejection/acceptance. [Inbound delivery](./ws-queue-box-server-inbound-delivery.ts) runs queued recipient effects later.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `enqueueOutboxIfAbsent` and outbound worker | [outbound planning](./ws-queue-box-server-outbound-planning.ts), [dequeue authority](./ws-queue-box-server-dequeue-authority.ts) and [prepared-message decoder](./decode-ws-queue-box-server-prepared-message.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Existing outbound ALM runtime owns admission, work and settlement. Service sends the prepared recipient or [cluster publication](./ws-queue-box-server-cluster-publication.ts) publishes the owned row.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Tracked outbound row order                  | [track order](./ws-queue-box-server-track-order.ts): a dequeued tracked row waits for the pending lower sequences of its track that its batch did not claim                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Track order reads the positions every copy takes its entry from, judges a captured session from durable presence at the dequeue and records a dropped one outside, and records a skipped or dropped recipient outside the origin's receipt as the server's outside-audience ACK, which the receipt aggregation counts in the record for a relayed origin; for the server's own publication a dropped recipient is one `outside` confirmation once the publication's pending row exists, and a first dequeue's drop, which precedes that row, writes nothing. The outbound README is the account of positions.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Receiver ACK and receipt                    | [receipt aggregation](./ws-queue-box-server-receipt-aggregation.ts) translates admissions, the server's own receipted publications, ACKs and re-sent copies to the [receipt record](../../alm/receipt-record/al-receipt-record.ts) every instance shares. It proves an ACK that finds no head: a client send's against its stored admission (the room's audience, or the addressee of a unicast that names no room and asks a logical receipt, in the scope its origin authenticated in), an ACK of a server publication (the server's own `not-sent` too) against the server's pending receipt row. An ACK of a unicast that names no room is proven against its stored admission even when its head exists, since the head records no scope. The record owns the count, the deadline and the end | Aggregation writes an `admitted` receipt with a head behind it, at an admission or as the answer to a re-sent copy, to the origin's sockets on the instance that answers it through [live delivery](./ws-queue-box-server-live-delivery.ts), and enqueues it through the existing outbound owner only when no socket there took it; an `admitted` that expects nobody and a copy's terminal answer are always enqueued. The record's [worker](../../alm/receipt-record/al-receipt-record-worker.ts) claims the deadline work on any instance and delivers every terminal receipt through the aggregation's `writeEndedReceipt`, which then settles the server's pending row. A server publication's terminal receipt is enqueued nowhere: the ended work only settles the server's pending row, which keeps the retransmission schedule, and the admin read learns of the receipt at that end. Only a publication whose opening the record or the codec refuses is still counted per ACK in that row. Enqueue is separate from later publication or sender acknowledgement. |
| Direct/live/control send                    | [target resolution](./ws-queue-box-server-target-resolution.ts) and [recipient selection](./ws-queue-box-server-recipient-selection.ts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | [Live delivery](./ws-queue-box-server-live-delivery.ts) checks the current recipient and sends; [control delivery](./ws-queue-box-server-control-delivery.ts) uses the live target or owned cluster outbox. [Delivery reporting](./ws-queue-box-server-delivery-reporting.ts) exposes existing outcome ports.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

Account-wide view notices have a distinct `accountView` authority decoded by
[`ALAccountViewAuthority`](../../alm/outbound/admission/al-outbound-scope-authority.ts).
Their exact reserved envelope is unicast to the account, with `scope: null` in the
notice. The committed producer proof and captured AL policy contain no session
list or recipient scope. Cluster key delivery and the standalone `account-view`
prepared effect both enter live delivery, where recipient selection reads only
this node's current authenticated sockets. Final submission rechecks account,
auth expiry, message expiry and the selected socket generation. Repair retains
the same account authority and resolves the local sockets again. Scoped notices
continue to use their exact scoped principal authority.

Supporting translations remain beside their owner: [inbound planning](./ws-queue-box-server-inbound-plan.ts),
[inbound recipient projection](./ws-queue-box-server-inbound-recipients.ts),
[addressee authorization](./to-ws-queue-box-server-addressee-authorization.ts), and
[receipt row recognition/republish delay](./ws-queue-box-server-receipt-row.ts).
The `receipt/` subfolder holds the aggregation's pure translations, one concern
each: [a client's send and a re-sent copy as an opening](./receipt/to-ws-queue-box-server-receipt-opening.ts)
with the frozen audience; [a server publication's opening](./receipt/to-ws-queue-box-server-own-receipt-opening.ts)
from the server's pending receipt row; [a receipt as a control](./receipt/to-ws-queue-box-server-receipt-control.ts),
its encodability and the ended receipt's derived control id;
[which ACKs the record counts](./receipt/to-ws-queue-box-server-counted-ack.ts) and the count's
observation; [where an ACK that finds no head goes](./receipt/resolve-ws-queue-box-server-head-absent-ack.ts);
[an outside-audience NACK as an `outside` confirmation](./receipt/to-ws-queue-box-server-outside-audience-confirmation.ts)
and the retry window's reconciliation from the row;
[a retry narrowed by the record](./receipt/to-ws-queue-box-server-unconfirmed-repair-request.ts);
[what the ended work does with the outbox's verdict on a terminal receipt](./receipt/resolve-ws-queue-box-server-terminal-receipt-storage.ts);
and
[the recipients a record has not answered](./receipt/compute-ws-queue-box-server-unconfirmed-recipients.ts),
which that retry and the live resend both use. The `live-resend/` subfolder holds the
[owner](./live-resend/ws-queue-box-server-live-resend.ts) and its two pure decisions:
[which first publication is scheduled](./live-resend/compute-ws-queue-box-server-live-resend-entry.ts)
and [what one tick does](./live-resend/compute-ws-queue-box-server-live-resend-tick.ts).
[Contracts](./ws-queue-box-server-contracts.ts) declare the external authority,
target, scope and delivery ports. The `scope/` translations prove producer and
recipient scope at their current admission/send boundaries; they add no second
scope authority or lifecycle.

## Captured-audience re-check

[`readWsQueueBoxServerEligibleAudience`](./scope/read-ws-queue-box-server-eligible-audience.ts)
is the one re-check of a captured audience. It answers within
`WS_CAPTURED_AUDIENCE_READ_DEADLINE_MS` (half the outbound work lease) or rejects,
as a failed read does, so the row retries and a held send releases the session's
next held row. Its five filters (`WsCapturedRecipientEligibilityFilters`):
`durable` judges at the dequeue and the repair, `socket` narrows a send its
dequeue already judged by this instance's open sockets and reads nothing,
`local` re-checks a send that carries no judgement (a held send, a cluster notice
without one) afresh, `keptCopy` judges the recipient of a kept copy (below), and
`roomAudience` finds, at the dequeue, which frozen
recipients the route left out the room holds connected, before a topic's
subscriptions narrow it. Those the dequeue records outside the receipt, beside the
sessions the re-check drops (B6,
`WsQueueBoxServerDequeueAuthority.readUnroutedFrozenRecipients`); the two reads
run together, so the dequeue still settles within one deadline. The dequeue's
judgement reaches the cluster publisher's send as `Handoff.judgedDrops` and every
other instance's send as the notice's `droppedSessionIds`, so a granted cluster
row reads its snapshot once per attempt, or twice at a dequeue whose route left
frozen recipients out.
A dequeue that passed the captured audience through (no filters wired, a session
invalidation, a row admitted to no audience) hands no judgement: the authority's
`audienceJudged` carries that one decision from `readCurrentAudience`.
The planner reads the same decision (`ALOutboundPlanningAuthority.audienceJudged`,
and `RepairRequest.audienceJudged` on a repair). With no cluster publisher, a
dequeue of a frozen-audience row whose audience no re-check judged at that
attempt plans nobody: the row completes having sent nothing and opens no receipt
wait, and when it was admitted to a non-empty audience it is reported
`no-current-recipient`; only the awaited-connection hold, which re-checks its one
session, can still deliver it. That includes a row whose authority was read for
another row (a canonical row that won). With a cluster publisher the dequeue
sends nobody itself and each instance's send re-checks, as before. A repair of a
frozen-audience row whose audience no re-check judged resends to nobody, with or
without a cluster publisher, and reports nothing.

## A copy whose connection is not open

A server without a cluster publisher stores one copy per socket at the dequeue, and any server stores one per
recipient of a repair. When the copy's connection is not open at the send, a socket whose upgrade was admitted
here is waited for 50 ms at a time. Any other connection ended, or another process of the same database holds it,
and no process can tell which: the copy is tried again, uncharged, after a thirtieth of its age, and ends after about
six minutes (D1453). `computeWsQueueBoxServerUnopenedRecipientResult` decides it.

Before it sends a kept copy, the server checks whether the recipient may read it (D1491). The judgement of its plan
serves a room copy for `PLANNED_JUDGEMENT_LIFETIME_MS`, and only a connection that was open that long before the plan;
any other room copy is a kept copy (`isWsQueueBoxServerKeptCopy`).
`WsQueueBoxServerDequeueAuthority.readKeptCopyRefusal` runs the re-check above with the `keptCopy` filter: a granted
topic asks for the grant and the captured subscription, and for the publisher's grant unless the publisher has no session
in the room; any other for active membership, not presence. A refused recipient is recorded outside the receipt; a read
that fails leaves the copy for its retry. One room read for each kept copy; other copies use the judgement of their plan.
A refused copy keeps its position on an ordered track, so a later message names it as earlier.

## Private receipt evidence

[`WsQueueBoxServerReceiptObservation`](./ws-queue-box-server-receipt-observation.ts)
is the private typed union for socket decision, ACK refusal, count, receipt
outbox, receipt work, transport and publication results. An ACK refusal names its
owner, the inbound authority (currentness) or the receipt aggregation (the hook's
guards); a count names no source, since every instance counts the ACKs it receives
and none is relayed to another. The authority carries its already-read
peer/scope/clock facts; the socket ingress reports its final actual socket result, and a
business message's `not-admitted` answer with its reason (`notAdmittedReason`, as
`admission-outcome` states it).

`acceptControlMessage`, the one path that counts an ACK, reports what its count
read (the outcome, and the view a counted ACK returned) in `finally` after any
`end`; a count the store failed reports nothing. The `outside` confirmations the
record takes from a server publication's outside-audience NACK, or from its
pending row at a retry window, report no count. The ended work's terminal receipt
reports its outbox observation in `finally` after the settlement; a server
publication's enqueues nothing and reports none.
A thrown enqueue exposes no enqueue verdict; an actual returned enqueue verdict
is captured before the settlement consumer and remains observable if settlement
throws. Sink failures are guarded. Diagnostics have no authority over delivery.

`createOutboundRuntime` installs the [AL receipt/work owner's](../../alm/outbound/lane/al-outbound-receipt-observation.ts)
optional `Capture` only when `receiptObserver` exists. Its concrete evidence factory
reads the decoded claim once, and its observer adds this server's identity. It also
installs the concrete [batch observation resource](../../alm/work/al-work-batch-observations.ts)
constructor; the handler invokes its guarded `tryCreate` and drains the result at
the mandatory batch boundary. The
shared lane holds only a type dependency on that owner; browser composition does
not install or bundle receipt projection. Per-claim construction failure loses optional work
evidence without changing the claim or its transport's post-release deferral.
Receipt claims add `receipt-work` through this capability.
`receipt-transport` comes from the prepared recipient or cluster receipt owner, and, for a live `admitted`, from the
aggregation (`writeLiveReceipt`): one per connection the live delivery wrote, `transport: 'recipient'`,
`publisherCall: 'absent'`, `originIsHere: true`, `outcome` `sent`, or `failed` for a write that threw, which also
leaves the receipt to its row when no other connection took it. A live `admitted` enqueued nothing, so it records no
`receipt-outbox`. With no observer attached the live write collects no evidence.
The [JSON socket owner](../../websocket/json-web-socket-server.ts) updates a private
caller-owned buffer immediately before and after actual `socket.send`; it invokes
no sink and reads no clock. `nativeCall` distinguishes `not-called`, `invoked` and
`returned`, independently of the wrapper's `outcome`. Native return establishes
submission, not arrival; a later failure can coexist with `returned`. A carrier
throw's generic settlement `submissionAttempted: false` does not contradict an
observed native invocation.

The registered [pubsub publisher](../../../shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts)
reports `receipt-publication`: actual publish call, direct call and direct returned
status/counts. Publisher return may accompany cluster-wrapper `not-ready` when
this instance has no origin session. A direct failed-count result may make the
publisher throw after publication returned. These facts remain separate.

Work, transport and publication facts are frozen at their actual owners. Their
sink calls share the current AL work batch's private deferral boundary and run
after its mandatory release, clocks and end logic. Deferral is not evidence that
release succeeded. No observer is constructed by disabled composition, and no
receipt copies, native buffer or diagnostic batch collection are then created. If
an enabled batch resource fails to construct, its canonical inert `discard` deferral suppresses all
optional work/native/cluster records for that batch while business effects continue.
This is diagnostic loss, not delayed publication or a negative transport result.

The API default composition gates this observer with existing `timingLogs` and
[`createApiV1WsReceiptObserver`](../../../../apps/api-v1/src/composition/create-api-v1-ws-receipt-observer.ts).
The existing console timing transport carries a private property through the
[API child wrapper](../../../../apps/rallar-black-box/scripts/run-full-stack-api-with-timing.ts).
Its [safe receipt projection](../../../../apps/rallar-black-box/scripts/to-safe-api-ws-receipt-observation.ts)
retains closed identities, enums, finite clocks and exact safe audience arrays.
Its [scalar projection](../../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts)
is the sole scalar timing allowlist. The wrapper owns exclusive private files,
65,536-byte lines, child exit/signal/reaping and explicit loss summaries. Missing
records do not prove missing ACKs, and capture does not verify durable request
completion or native cross-instance behavior.

## Receipt losses

The [ALM operations runbook](../../../../docs/rallar-alm-operations-runbook.md)
says what an operator does about each count below and about the live-resend
counters.

[`WsQueueBoxServerReceiptLosses`](./ws-queue-box-server-receipt-losses.ts) counts,
in the process's memory and whether or not a receipt observer is wired, the
receipts the aggregation loses. It writes nothing. The service takes it as
`receiptLosses`, and `createDefaultWsQueueBoxServerService` builds one when none
is given; API-v1 builds it at its composition root, and its admin realtime read
reports it as `almReceipts.losses`, process-local. `metrics.reset` does not reset
it: like the receipt diagnostics beside it, it has no reset category, and a loss
is a stated limit an operator reads, not a rate to restart. Five of its counts
are losses nothing retries; the other three, `failedEnds`, `failedOpens` and
`failedCounts`, are writes the aggregation does not retry and a later attempt
can still make good.

- `droppedCounts`: dropped attempts, one per `count` or `countAhead` the record
  answers `conflict`, from every caller in the process, not only the
  confirmation row exception's paths: a session's ACK and the server's
  own `not-sent` (`acceptAck`, which the excluded not-sent callers reach too:
  the dequeue and `sendPreparedRecipient`),
  a recipient's outside-audience NACK of a server publication
  (`writeOutsideAudienceNack`), and a retry window's outside confirmations
  (`writeUnrecordedOutside`). An attempt is not retried (the maintainer's
  ruling "Lost count"), but a later count can still write that recipient: a
  retry window counts a dropped outside confirmation again, and a NACK can take
  both the not-sent path and `writeOutsideAudienceNack`. So one recipient can be
  counted more than once.
- `expiredOpenReceipts`: every deadline pass of the record's worker on this
  process that finds no head, at its `end` or at the re-read after a conflict:
  the head expired open with its deadline row, so no terminal receipt is sent.
  A deadline row no instance claims before it expires is seen by no process and
  is not counted, and each process counts only its own passes. It can
  over-count: on a store whose clock runs ahead of the queue's, an ended head can
  be gone by the time a late pass runs; and a pass that counts and then fails to
  complete its queue row, or whose lease expires and is claimed again, counts
  that receipt twice.
- `unstoredTerminalReceipts`: every ended head of a client's send whose terminal
  receipt the outbox answered with a verdict that stores no row and that no later
  attempt can change (`settleServerRow`, by
  `resolveWsQueueBoxServerTerminalReceiptStorage`): `expired`, `superseded`,
  `deferred`, a refusal other than `capacity` or `congested`, `unroutable`
  `no-route`, and a skip other than `disposed`. The server's own pending row is
  still settled with the receipt. Every other verdict that stores no row throws,
  so the ended row retries.
- `absentEndedHeads`: every ended row whose claim reads no ended head
  (`ALReceiptRecordWorker.writeEnded`): the head expired before the row's
  terminal receipt was written, so none is.
- `abandonedEndedReceipts`: every ended row the work queue gives up on once this
  process's release of it is written: a delivery that fails on the row's last
  attempt, a lease that ran out on that attempt, or a claim that ended
  non-retryable. An ended row that expires before a claim delivers it, never
  claimed or between two attempts, is seen by no process and is not counted.

Those three are the counts the maintainer's ruling of 2026-11-29 on the terminal
receipt asked for, "Keep two steps (Recommended)": the receipt record's `end`
keeps writing an `AL_RECEIPT_ENDED` work row, the record's worker writes the
terminal `WS_OUTBOX` row in a later transaction, and each ended head of a
client's send yields exactly one such row under its one control id
(`toWsQueueBoxServerEndedReceiptControlId`), or one counted loss. The receipt
record README's "The terminal receipt: two steps" states the invariant, its
limits, its test and the measured cost of the second step. A row the ended work
delivers again counts its loss again.

- `failedEnds`: every `end` of the receipt record the aggregation asks for
  (`endReceipt`) that rejects, one per call, from every caller in the process:
  an ACK or an outside-audience NACK that completes the set (`acceptAck`,
  `writeOutsideAudienceNack`), an opening or a re-sent copy that finds the set
  complete (`answerOpened`, `writeOwnReceiptOpening`), and the repair planning
  that finds an open head complete (`planRepairMessage`). The head stays as it
  stood and the rejection still reaches the caller, as before the count. An
  `end` that answers `conflict`, `head-absent` or `not-due` is an answer, not a
  failure, and is not counted. What then ends the receipt is a later `end`: a
  re-sent copy or ACK that reads the set complete, the repair planning at a
  retry window, or the deadline work. The count includes an `end` a work row
  started (a server publication's dequeue, an outbound row's repair claim),
  which that row's retry may repeat, so one receipt can be counted more than
  once. The deadline work's own `end` (`ALReceiptRecordWorker`) does not pass
  through `endReceipt` and is not counted: its queue row retries it.

That count is the one the maintainer's ruling of 2026-12-22 (D1147) asked for:
"a failed `end` on an incoming path is counted like the other receipt losses".

- `failedOpens`: every `open` of the receipt record the aggregation asks for
  (`openReceipt`) that rejects, one per call, from every caller in the process:
  an admitted message (`openAdmittedReceipt`), a copy sent again that finds no
  head (`answerCopy`), and a server publication at its dequeue or at a retry
  window (`openOwnReceipt`). The rejection still reaches the caller, so the
  sender gets no `admitted`. `conflict` and an opening the record refuses are
  answers and are not counted. A copy the sender sends again opens the receipt
  when it can; when none can, the receipt is lost, and this count is all that
  says so. An instance lost before its `open` counts nothing.
- `failedCounts`: every attempt to count a confirmation that rejects
  (`countOrRecordFailure`), its reads included, from every caller in the
  process: `acceptAck`, `writeOutsideAudienceNack` and `writeUnrecordedOutside`.
  An attempt the record answers `conflict` is in `droppedCounts` instead. A
  cluster notice's failed count is usually asked for again with the notice's
  row, until its attempts are spent; a failed one on an ACK or a socket opening
  is not. When one notice or repair skips several recipients, the first failed
  count stops the rest, which are not attempted and not counted. Unless a later attempt
  writes that recipient, the receipt can end `timed-out` without it, and one
  recipient can be counted more than once.

Both can over-count: the record reads once more after its commit, and a failure
there is counted though the row is written. They are the counts the maintainer's
two rulings of 2026-12-23 (D1214) asked for.

## Capacity gates

The `capacity/` subfolder holds the limits contract, its validator and the two
gates' pure decisions, and the [socket ingress](./ingress/ws-queue-box-server-socket-ingress.ts)
acts on them: a frame or message past a limit is refused. Nothing is stored,
delivered or receipted for it, the ingress's caller reads
`Either.ofLeft({ code: 'capacity', message })` (the refusal's message states the
limit's figures; the refusal itself carries only its code, its `limit` and that
message), and the sender is answered with at most one NACK, reason `overloaded`. The maintainer ruled that the figures are
"enforced only after a counting-only slice" (#994 counted, and refused nothing),
that the limiter state lives "in memory on the server holding the socket", that
the limits are contract and the figures configuration, and that a sender is one
session, the connection's proven peer id, with the same figures for all.

A refusal spends no bucket token, holds nothing in flight, charges no ledger
entry and holds no track; it increments `refused` for the one limit it names
(the first it fails). So a later copy of the same message id is judged afresh,
and is counted again if it is refused again. The gates judge in this order:

- **The connection gate** judges the frame before it is parsed. A frame it
  refuses reaches no authority read, no sender gate and no store. Nothing has
  proved its sender yet, so it is answered with a NACK only when it decoded to a
  data message whose claimed sender is the peer the connection resolves to
  (`resolvePeerIdForConnection(connection.id, message)` equals
  `message.id.senderId`). A control, an undecodable frame or a frame that claims
  another sender is refused with no NACK.
- **The read allowance** decides whether a frame that gate refused is parsed at
  all, which its NACK needs. Besides what the gate admits, a connection has as
  much again as `connection.frameBytes` for refused frames: 1 MiB a second,
  burst 2 MiB, in a bucket of its own that an admitted frame never spends. Both
  buckets count a text frame in UTF-16 code units, so text outside ASCII can be
  up to three times that in UTF-8 bytes. A refused frame past the allowance is dropped
  unparsed, with no NACK, and counted as `withheld`; the connection stays open.
  An attached receipt observer records nothing for it. The allowance bounds what
  a flood costs, since the parse and the decode are most of a refused frame's
  cost.
- **A guest socket's restriction** (`acceptsInbound` on the connection's socket,
  API-v1's `RoomGuestSocket`) then judges the message, on a guest's connection
  only. A message outside the guest's room goes on as one that did not decode: it
  is dropped silently, and a refusal of its frame counts as `unaddressed`. Guests
  and accounts meet the same connection gate and the same read allowance.
- **The inbound authority** then decides the message as before: its refusals
  (`unauthorized`, `unsupported` and the rest) come before the sender gate.
- **The sender gate** judges a data message before the inbound runtime writes
  it, on the authorized path and on the retain path. A message it refuses
  releases its frame's hold in flight at once; the inbound runtime neither
  admits nor retains it, and the receipt aggregation writes no `admitted`
  receipt. On the retain path no `not-yet-in-sync` advisory NACK is sent, since
  that NACK ends a receipted sender's wait and nothing was retained: the sender
  reads the `overloaded` NACK instead. A control is not judged by the sender
  gate. The service's public `acceptIncomingMessage` takes no frame, so it meets
  no connection gate, and its sender gate answers as on the socket path.

Every limit is answered `overloaded`, including the three no retry can cure: a
deadline past the horizon (`deadline-horizon`), a key over the id rule
(`id-length`), and a cost above a bucket's burst. No retry-after travels on the
wire: `ALNackPayload` has no such field. A WS origin reads `overloaded` as a NACK
that does not end its send (`mayALOutboundControlEndSend` is false for it), so a
receipted send keeps its first-hop wait and writes the same message id again at
the wait's deadline (2 s, then up to three resends 2 s apart), and a receipted
send no retry can cure ends `receipt-exhausted` after its three resends. An unreceipted
send is not retried by the transport: an ordered one is recovered by the gap
NACK its next sequence draws, and an unordered one is lost, the NACK its only
trace (pinned in
`packages/tests/shared/services/ws-queue-box-client-own-hop-retry.test.ts`,
"commits the server's overloaded NACK on a receipted room send…").

**The NACK.** [`WsQueueBoxServerCapacityNack`](./ingress/ws-queue-box-server-capacity-nack.ts)
owns it. Its envelope comes from
[`toWsQueueBoxServerSenderNack`](./ingress/to-ws-queue-box-server-sender-nack.ts), which
the inbound authority's advisory NACK uses too: an `al.control.nack` naming the
refused message's `msgId`, with `proof: null`, the server as `fromPeerId` and
`logicalRecipientPeerId`, and the sender as `toPeerId` and `originPeerId`. The
owner writes it with `liveDelivery.sendToResolvedPeer`, the synchronous write to
a socket this server holds, and with nothing else: it holds no outbound runtime,
no control delivery and no store, so it writes no row, no `WS_OUTBOX` row and
nothing outside AppInbox. A sender with no open socket on this server is not
answered, and neither is a connection that is no longer open, whose budget state
is not started again. Each connection generation has a budget of refusal NACKs,
`connection.refusalNackRate` (10 a second, burst 10), a bucket in the
connection gate's state, dropped with that state on close and on `dispose`. A
refusal past the budget is still a refusal, answered with no NACK. A token is
spent only for a NACK written: one the control limits refuse to build (an id
long enough to fill the payload), or one no socket of the sender's here takes,
spends nothing. A sender with two sockets here gets the NACK on both, under the
one budget of the connection generation its refused message came in. On the direct
path, which no frame started, the first refusal NACK starts the connection's
state. A NACK the server writes is not a frame the connection gate judges.

**A none-kept report.** A receiver that keeps none of some senders' unreceipted live values says so with a NACK of its own
reason, `none-kept`, which names a room, topic and type and up to 256 of its origins, each with how late its newest value came
(`refusedChannel`), and is addressed to the first of them in that room. The [socket ingress](./ingress/ws-queue-box-server-socket-ingress.ts)
knows it by its envelope, the only NACK addressed in a room, and takes it off the way of every other control:

1. Its connection's report rate is spent first, before anything reads the room: a bucket in the connection gate's state,
   of the figure one stream's floor has (`sender.streamSendRate`, 2 a second, burst 4).
2. The [inbound authority](./ws-queue-box-server-inbound-authority.ts) decides it as it decides every frame: the
   connection's proven peer sends it and speaks for itself, and the room lies in the connection's proven scope.
3. The installed authorizer says who it may be handed to. In a server with the topic router,
   [`authorizeRallarServerWsNoneKeptReport`](../../../shared-server/rallar-system/websocket/router/authorize-rallar-server-ws-none-kept-report.ts)
   names each origin of which a value on that topic in that room would reach the reporter now. Every origin is judged by
   itself, all on the same reads and one audience: that is one read of the room's current snapshot (one version probe while the room is unchanged), and on a granted topic
   the topic's subscription rows as well; it writes nothing.
4. [`WsQueueBoxServerNoneKeptReports`](./ingress/ws-queue-box-server-none-kept-reports.ts) writes each of those origins
   a report that names it alone with `liveDelivery.sendToResolvedPeer`, or drops it. Each origin's connection has a rate of its own, spent just
   before the write, of the figure and limiter of the refusal NACKs written to a connection
   (`connection.refusalNackRate`, 10 a second, burst 10). Each reporting session has a share of it, three at once and one
   more every two seconds (`NONE_KEPT_REPORTER_SHARE`). It is judged first, and held with the origin's connection until
   it is refilled, so a new connection of the reporter finds it as it was. The report never reaches the inbound runtime, a store, the
   outbox or another instance, so it writes no row.

The ingress's own answer says only whether it was handed on (`handled`). Nothing counts it and no one sends the answer to
the reporter, who therefore cannot learn whether an origin exists or is connected. The rule by which a receiver reports is
[`ALNoneKeptStreams`](../../alm/inbound/none-kept/al-none-kept-streams.ts).

Where each gate sits, and the state it keeps:

- **The connection gate**
  ([`WsQueueBoxServerConnectionCapacity`](./capacity/ws-queue-box-server-connection-capacity.ts))
  sits in the socket callback the service registers in `registerSocketIngress`:
  the ingress's `acceptIncomingFrame` judges the raw frame's size (the socket
  event's `data`) before it asks the callback's `decode` to parse it. One state
  per connection, keyed by its generation, since a replaced connection keeps its
  id: the frame-rate and frame-bytes buckets, the frames and bytes in flight,
  the read allowance for refused frames, the refusal NACK budget, and the rates of the `none-kept` reports the connection sends and is written. An admitted
  frame is held in flight until its handling has resolved, or until the sender gate refuses its message; Bun fires message events without awaiting, so many frames of
  one connection can be in flight together. The state leaves when its socket closes, through an `onClose`
  callback the service registers under its name and removes on `dispose`, which
  also drops both gates' states. A frame over 128 KiB is still dropped silently
  before the callback, as ruled, and API-v1 closes a connection at its tenth
  such frame within 10 seconds (see
  [the sizes a frame meets](#the-sizes-a-frame-meets)).
- **The sender gate**
  ([`WsQueueBoxServerSenderCapacity`](./capacity/ws-queue-box-server-sender-capacity.ts))
  sits in the ingress on a decoded message before the inbound runtime writes it:
  before `admitIncomingMessage` on the authorized path, and before
  `retainIncomingMessage` on the retain path, for a message whose application
  authorization is still pending, since that writes a pending row too. One state per proven peer id (`fromPeerId`, or the retained source's
  `peerId`), kept across that peer's connections on this server: the send-rate
  and send-bytes buckets, the stream floors in front of them, the session ledger,
  the tracks and their rate buckets. It judges the
  message under the policy the admission plans it under (the receipt
  aggregation's `resolveClientPolicy`), exempts an RTC signal
  of any size (`isRtcSignalingMessage`, injected by the middleware as `isExemptSignal`;
  none when the service is built without one), and holds a track as long as
  either lane's store keeps it (the stores' `orderingTrackTtlMs`, an hour by
  default). The ledger counts each message id once: the inbound admission
  answers any copy of a live id and sender as a duplicate whatever dedup key,
  deadline or size it names, and stores nothing for it (see the inbound README's
  [dedup retention](../../alm/inbound/README.md#dedup-retention)). A copy that
  claims another sender id never reaches the gate: the inbound authority's origin
  check refuses it first. A copy the gate charged can still be refused past the
  gate without being stored (a stale ordering sequence, superseded, held by
  another session, unmet requirements), and a later copy of that id stored in its
  place, so a copy of a charged id raises the charge to its larger bytes and later
  deadline, under the age and byte bounds; one no larger and no longer-lived
  spends only the send buckets and is judged no further, so a clock that stepped
  back cannot refuse it. The ledger holds one release per charged id, which a
  raise moves in place, so its releases never outnumber its live messages. A sender that holds nothing
  (an empty ledger, no track the stores still keep, both session buckets full,
  no stream floor held) is evicted, at most once a minute, on a later call of the gate. A control is not
  judged at all: the ingress passes it before it resolves any policy.

**Send buckets by stream.** A busy stream must not starve a quiet one of the same
session (item 38, P13). The maintainer ruled on 2026-12-08 "a floor bucket per
stream in front of the ruled session bucket, which keeps its figures and becomes
shared". A stream is the message's topic and `payload.typeId`, digested by
[`toALSendStreamKey`](../../al-contracts/publication/to-al-publication-stream-key.ts)
(the same key RTC will use). Each stream holds a send-rate floor
(`sender.streamSendRate`, 2 a second, burst 4) and a send-bytes floor
(`sender.streamSendBytes`, 16 KiB a second, burst 32 KiB), at most
`sender.streams` (16) streams a session, each a
[`KeyedRateLimiter`](../../cache/keyed-rate-limiter.ts) key.
A send takes one path whole: its stream's floors when both hold it, otherwise
the session's shared buckets; when neither holds it, it is refused `sendRate` or
`sendBytes` as before, and the refusal's message states the shorter of the two
paths' waits. A refusal spends nothing on either path. A stream's floor is held
until it has refilled, and then its slot frees. A stream past the 16th holds no
floor: it draws from the session buckets only and is counted `floorless`; it is
not refused for that. The worst case a session can send is the session figures
plus 16 floors: 52 sends a second (104 at burst) and 512 KiB a second. A floor
admits sends the shared buckets alone would refuse, which is how a quiet stream
keeps sending beside a busy one. A floor send also leaves the session buckets
unspent where the shared buckets alone would have spent them, and a full session
bucket stops refilling, so its fractional tokens can differ from theirs. By send
rate, the floors never admit fewer in total than the shared buckets alone
(fuzzed over 9,000 single-stream sequences, with and without the floors), though
under load several individual sends differ: some the shared buckets alone admit
are refused `sendRate`, and others they refuse are admitted; a pinned sequence
in the sender gate's unit tests is one exact example. By bytes, a byte-bound
sender can admit fewer, larger sends: a floor send leaves session bytes unspent,
which a large send can then take ahead of several smaller ones, as a second
pinned sequence shows. The ledger is different. A floor send charges it like any
other, so a sender can reach its unchanged 1,000 live messages or 4 MiB sooner
than the shared buckets alone would let it, and a later send is then refused
`liveMessages` or `liveBytes`; a sender whose floor sends fill the ledger with
long deadlines can admit fewer in total than the shared buckets alone, as a
third pinned sequence shows. The maintainer re-confirmed enforcement on these
premises on 2026-12-08 and 2026-12-09, "Keep enforcing (Recommended)". The
validator refuses a stream figure whose rate or burst exceeds the session's
(`stream-above-session`).

**The track rate.** A browser session refuses a hop-ordered send past its
track's rate, 2 sends a second with a burst of 2 (R1, `AL_ORDERED_TRACK_RATE_LIMITS`
in the outbound's
[`al-ordered-track-rate.ts`](../../alm/outbound/admission/sequencing/al-ordered-track-rate.ts)).
A client that skips that check could still send one track faster over WS, so
the sender gate holds a rate per track, `sender.trackSendRate`, and refuses an
ordered data send past it as `track-rate`, after the send buckets and the
tracks have passed it (S7, item 10; ruled 2026-11-29, "A caps limit, in caps
work"). It counted first and refused nothing: no lane cell at the browser's
figure sent a track past it over `ws`.

Its default is the browser's rate with a larger burst, 2 a second with a burst
of 4 (ruled 2026-12-09, "Server headroom (Recommended)"). The browser charges a
send at its offer, before any queue, track wait or fallback, while the server
judges it at its arrival, so delay that differs between one track's sends bunches
their frames. The browser offers at most 2 + 2t sends of a track in any t
seconds; the frames that arrive within t seconds were offered within t + d
seconds, where d is how much more the earliest of them was delayed than the
latest; and the server admits 4 + 2t in any t seconds. So it admits every send
of an honest track whose frames bunch by at most 1 s, `(4 - 2) / 2` seconds at
the defaults. Past that, a queue held for more than 1 s and flushed at once, for
example, the sends past the server's burst are refused `track-rate` with the
`overloaded` NACK: an unreceipted one is asked for again by the gap NACK its next
sequence draws, but after a connection loss that did not recover a waiting batch
([limits page](../../../../docs/rallar-alm-limits.md#delivery-and-repeats)), and a receipted one is offered again at its first-hop deadline.
A modified client still stores at most 4 + 2t sends of one track over WS in any
t seconds: no more than 2 a second beyond that burst.

The server keys a rate bucket as the browser keys a track, with
`toALOrderedTrackRateTrackId`: the sender, the room the message names (none for
a world broadcast) and the ordering key, not the epoch. So an honest client that
sends one key 2 a second in each of two rooms is not refused, though the tracks
gate (keyed by ordering key, sender and epoch, `toALOrderingTrackKey`) counts
those sends as one track. A copy of a message id already charged to the same
rate track spends nothing until the deadline it was charged with, as the browser
charges a message once; a copy that names another rate track is charged to it,
so a client cannot pay for an id on a spare track, where the store refuses that
copy behind the gate, and then store it on a track past that track's rate. A
refused id spends nothing, so its next copy is judged afresh. A bucket is held
from its spend until it has refilled, at most `sender.tracks` (256) a sender;
since buckets are keyed by room and the tracks gate's tracks are not, one key in
more than 256 rooms inside one refill window is refused `track-rate` though the
browser admits it. A send on a new rate track while all 256 are held is refused
`track-rate` until one of them has refilled, which is within one refill window
(2 s at the default; the refusal states that whole window), rather than evicting
one. The ALM conformance lane's API raises the figure to 1,000 a second (burst
1,000), the harness's raised browser figure, through
`RALLAR_WS_CAPACITY_LIMITS_JSON` in both `test:rallar:full-stack:*:alm` scripts:
17 cells raise the browser's check to stress ordering, loss and jitter (ruling 6
of 2026-12-02), and the maintainer ruled on 2026-12-09 "Raise it on the lane's
API (Recommended)" (S7-T2). The `ordered-track-rate` cell keeps proving the
browser's own check.

The three wiring conditions `resolveWsQueueBoxServerMessageDeadline` states hold:
the gates read the inbound runtime's own clock (`inboundRuntime.clock`, which the
admission reads, not the service's outbound clock); the sender gate receives the
`durableEffectTtlMs` of the store the message's lane writes it to, which
`ALInboundMessageRuntime.resolveDurableEffectTtlMs` answers from the same lane
choice the admission makes, asking that lane for its store's retention; and the
connection gate settles a frame the sender gate charged only after
`acceptIncomingMessage` has resolved for it. A test pins each.

The figures come in with the counts: the service takes
[`WsQueueBoxServerCapacityCounts`](./capacity/ws-queue-box-server-capacity-counts.ts)
as `capacityCounts`. The counts are built over the limits and refuse to
construct when `validateWsQueueBoxServerCapacityLimits` answers any issue, so no
server starts on such figures. `createDefaultWsQueueBoxServerCapacityCounts`
builds them over `WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS`, and
`createDefaultWsQueueBoxServerService` uses it when none is given.

API-v1 builds the counts at its composition root over its configured figures:
the top-level configuration key `wsCapacityLimits`, or the environment override
`RALLAR_WS_CAPACITY_LIMITS_JSON`, which replaces the whole configured value.
Either is a sparse object
`{ connection?: {…}, sender?: {…} }` with exact keys at both levels and each
rate given whole as `{ perSecond, burst }`;
[`decodeApiV1WsCapacityLimits`](../../../../apps/api-v1/src/configuration/decode-api-v1-ws-capacity-limits.ts)
merges it over `WS_QUEUE_BOX_SERVER_DEFAULT_CAPACITY_LIMITS` and then validates
the result, so an unknown key, a half-given rate or a figure the validator
refuses fails configuration decoding and the process does not start. The
figures are read at start: a change takes a restart. No replica share applies:
the state is in memory on the server holding the socket, and a socket is on one
server. There is no count-only mode; to stop refusing, raise the figures and
restart, or revert.

The admin realtime read reports the counts as `almCapacity.counts`,
process-local, in the process's memory since it started. Nothing resets them.
They hold:

- the configured `limits`, so the read explains itself.
- `refused`: one per refusal answered, under `frameRate`, `frameBytes`,
  `framesInFlight`, `bytesInFlight`, `sendRate`, `sendBytes`, `trackRate`,
  `liveMessages`, `liveBytes`, `tracks`, `deadlineHorizon` or `idLength`.
  `sendRate` and `sendBytes` count a send that neither its stream's floor nor
  the session's buckets hold; `trackRate`, an ordered send past its track's
  rate.
- `floorless`: admitted sends of a stream that found no floor slot free, which
  drew from the session buckets alone.
- `refusalNacks`: what became of each refusal's one NACK, so the three sum to
  the `refused` total. `sent`: written to a socket of the refused sender.
  `withheld`: refused without a reply because the connection had spent a budget,
  either its refusal NACK budget or its read allowance for refused frames; a frame
  past that allowance counts here whatever it held, since nothing parsed it. `unaddressed`:
  not sendable (a control, an undecodable frame, a foreign claimed sender, a
  closed connection, no open socket of the sender here, or a NACK envelope the
  control limits refuse).
- `peaks`: the highest seen over all connections and senders, read after each
  admitted spend: frames and bytes in flight, live messages and bytes, tracks;
  `streams`, the most stream floors one session held; each bucket's deepest
  draw (tokens spent below its burst; for the sender, the session buckets, not
  the floors); and the farthest
  deadline ahead of the admission's clock the sender gate admitted, for a data
  message and for an exempt signal. A deadline past its horizon raises no peak:
  it is refused under `deadlineHorizon`.
- `longestKeys`: the longest message id, ordering key,
  supersedence key and replaced message id, in characters, on every message
  that is no control and reached the sender gate, whether or not it is
  refused.
- `held`: the connection and sender states held now.

The gates and the refusal NACK write nothing to any database.

### The memory pair's bound

API-v1's memory pair is its WS server's inbound volatile stores, created with no
budget (`createServerWsQBoxALVolatileInboundRuntimeStores` is given none in
`create-api-v1-runtime.ts`). The caps bound it. Per sender session, on one
instance, it holds at most:

- **Data messages, on a single instance only.** With memory pub/sub every
  volatile message stays in the pair; with PostgreSQL pub/sub the API has no
  pair, and every message takes the shared store. A message's
  rows live until its deadline plus the 30 s receipt grace
  (`AL_RECEIPT_DEADLINE_GRACE_MS`; a named deadline is the value the gate
  charges), and the sweep reclaims them at most once a minute
  (`AL_VOLATILE_STORE_EVICTION_INTERVAL_MS`): a 90 s tail. A message admitted
  more than 90 s ago and still held was live 90 s ago, so the ledger bounds
  those: 1,000 messages and 4 MiB of envelopes. The send buckets bound those
  admitted within the 90 s: the session's bursts and rates (40, then 20 a
  second; 512 KiB, then 256 KiB a second) plus 16 stream floors (4, then 2 a
  second; 32 KiB, then 16 KiB a second each): 104 + 52 × 90 = 4,784 messages
  and 1 MiB + 512 KiB × 90 = 46 MiB. In all, **5,784 messages and 50 MiB of
  envelopes**. The track rate lowers this for ordered sends only; unordered
  sends reach it.
- **Ordering tracks.** At most `tracks` (256) of the sender's tracks, each kept
  an hour after its last message.

An RTC signal is in no store: it goes from the connection gate straight to its
topic's direct handler (`onDirectMessageDo`), and that gate bounds it (200
frames and 1 MiB a second, 400 frames and 4 MiB in flight, a deadline at most 60 s
ahead). A signal is in flight until the handler has delivered or dropped it.

The figures count messages and their envelope bytes, not the rows each keeps
beside it (the inbound README's retention lists them). **Nothing bounds the
number of sender sessions on an instance**, so the memory pair has no instance
bound: it is the figures above times the sessions connected.

### The sizes a frame meets

The maintainer ruled "Keep dropping it silently, as today (Recommended)" for an
oversized frame, and on 2026-11-30, asked whether that stands at the size `main`
enforces, "Stands; trace the sizes (Recommended)". On 2026-12-25 the maintainer ruled
"Lower it to 1 MiB" for limit 1, which had been Bun's default of 16 MiB: a frame
between the two, dropped silently until then, now closes the connection. A frame a client builds meets
four size limits on the server. Limits 1 and 2 come before the connection gate,
limit 3 after the connection gate judged the frame, and limit 4
between the connection gate and the sender gate:

1. **Bun's transport, 1 MiB.** The API sets `maxPayloadLength` to 1,048,576
   bytes, counted after decompression on a compressed connection, so a small
   compressed frame cannot make the server unpack more: a larger frame closes the
   connection. The client sees close code 1009; the server's own close handler
   sees 1006.
2. **The socket server, 128 KiB.** The service registers its callback with
   `maxMessageBytes` of `AL_MESSAGE_RESOURCE_LIMITS.envelopeBytes`, 131,072
   bytes, measured as the UTF-8 length of the raw frame text, whitespace
   included (a binary frame by its byte length). `JsonWebSocketServer` drops a
   larger frame before it parses it, with no reply and no log. This is the drop
   the ruling keeps, for a guest's socket too.

   `dispatchConnectionMessage` resolves to that rejection, so the frame is measured
   once, and API-v1 counts these frames per connection. The tenth
   within 10 seconds closes the connection with code 1009 and writes one warning
   with the connection id (ruled 2026-12-25, "Build with all three"). Each may have
   made the server unpack up to 1 MiB, and Bun unpacks no further frame of a closed
   connection. The client may reconnect at once.

   The connection gate then judges every frame that passed limits 1 and 2,
   including one the decoder would refuse, and holds each it admits.
3. **The AL decoder, 64 KiB of payload and 128 KiB of envelope.** The ingress
   decodes a frame the connection gate admitted, and one it refused while the
   read allowance holds the frame's bytes. An undecodable frame the gate refuses
   is counted as its refusal, with no NACK. `decodeALMessageValue`
   refuses a payload whose `payload.resource` is over 65,536 UTF-8 bytes, and an
   envelope whose compact JSON, counted in UTF-8 bytes after the parse, is over
   131,072. A JSON frame already carries a payload's re-escaped form, so limit 2
   drops such a frame first. A frame in the
   [slim form](../../../../docs/rallar-api-reference.md#the-text-of-a-message-on-the-wire)
   carries the payload as it is, so a frame under 128 KiB can hold an envelope
   over it, which this check drops. It also refuses route ids over 128
   characters, collections over 256 entries, and a `ttlHops` or visited list
   over 64. The socket ingress records nothing for a frame that does not decode,
   and the service discards the answer, so this drop is silent too.
4. **The router's payload limit, per topic.** The router's
   `authorizeBeforeAdmission` refuses a payload over its topic's
   `maxPayloadBytes`, else over the router's own limit on a carried topic that
   declares none, before the sender gate, and the sender gets a NACK with reason
   `overloaded`. The router's default limit,
   `RALLAR_DEFAULT_MAX_MESSAGE_PAYLOAD_BYTES` (65,536 bytes, which
   `AL_MESSAGE_RESOURCE_LIMITS.payloadBytes` is defined from), never fires,
   since the decoder applies the same figure first. Only a limit below it
   refuses here: a topic's cap, such as the CRDT update topic's 16 KiB, or the
   router's own limit when a server sets it lower with its `maxPayloadBytes`
   option. The router states that limit and each topic's cap in
   `wsTopicPolicy`. Rallar Web refuses, at the origin, on every carrier, as
   `oversized`, a send over its topic's declared cap, or over the router's limit
   on a carried topic that declares none.

None of these is configurable without a code change, and the sender gate judges
only a message that passed limits 1 to 4. Rallar Web refuses a payload over
64 KiB or an envelope over 128 KiB before it sends, with
`{ kind: 'refused', reason: 'oversized' }`, so only a raw or modified client
reaches the silent drops. The server caps no outgoing frame on an ordinary
socket; the receiving browser drops a frame over 128 KiB.

## Parked messages

A data frame its room authority cannot judge yet (`not-yet-in-sync`) is parked:
the [socket ingress](./ingress/ws-queue-box-server-socket-ingress.ts) has the
inbound runtime write one pending-admission work row through
`ALInboundMessageAdmission.retainPending`, and its replay asks the authority
again. The replay asks after a fiftieth of the time since the park, at least 50 ms.
A sender has at most 4 messages waiting for their room at once, each holding its
place until its deadline; a further one is refused as `live-messages` and answered
`overloaded`. This figure is a constant, not configuration.
The ingress sends the advisory NACK only when the park answers
`pending-admission`, which includes a row an earlier arrival of the same message
saved. That NACK ends a receipted send's wait for its first hop, so a park that
throws or answers anything else sends none and that sender keeps retrying; an
unreceipted send has no such wait, so its lost park loses it, and is counted.
This is the
order the maintainer's approval of the parked row named ("Written exception, fix
the order (Recommended)"); the registry's exception
`alm-inbound-admission/parked-message` holds it.

[`ALInboundParkLosses`](../../alm/inbound/lane/al-inbound-park-losses.ts) counts, in
the process's memory and whether or not inbound diagnostics are wired, each park
whose work-row write failed, on both paths that park: a frame the authority
cannot judge yet, and an admitted frame whose in-call attempts all lost their
write or that waits for its first delivery. It writes nothing. The service takes
it as `parkLosses`, and `createDefaultWsQueueBoxServerService` builds one when
none is given; API-v1 builds it at its composition root, and its admin realtime
read reports it as `almInbound.losses.lostParks`, process-local. `metrics.reset`
does not reset it. It counts failed write calls, not lost messages, so it can
over-count: a write whose call fails after its row committed is counted though
the row exists, and a message whose park a later call saves (the sender's retry,
or the next retention of a lost admission) was counted once for each call that
failed. A park refused because a different message holds its slot fails closed
and is not counted.

The same counter holds the `identity-conflict` NACKs the server dropped. The
inbound runtime sends one to the sender of a control refused because a parked
control of other content holds its identity. `WsQueueBoxServerControlDelivery`
sends it live only, ruled 2026-11-29 ("Live only, no row"): with no socket of
the sender on this instance it is dropped and counted, never handed to the
cluster outbox, so it writes no row. A hand-off that fails is counted the same
way, and the refusal stands. The admin realtime read reports it as
`almInbound.losses.droppedIdentityConflictNacks`. The NACK of a receipted list
that names nobody in the room is live only in the same way (D1433). The server
refuses such a list after the sender gate and before it writes anything
([`WsQueueBoxServerUnreachableListRefusal`](./ingress/ws-queue-box-server-unreachable-list-refusal.ts));
only a list judged so reads the stores, to keep one it admitted before.
A NACK that finds no socket is counted as
`almInbound.losses.droppedUnreachableListNacks`; a unicast's refusal still goes to
the cluster outbox.

## Two steps before a final outbox row

Question 6 of `plans/active/app-inbox-direct-writes-review.md` asked whether an
intermediate work row may come before a final `WS_OUTBOX` row on the direct path,
or whether the outbox row must be written in the deciding transaction. The
maintainer ruled on 2026-11-29, after the one-transaction review, on both paths
that have that shape:

- **The terminal receipt**: "Keep two steps (Recommended)" (above, and the
  receipt record README).
- **The inbound path**: "Keep two steps (Recommended)". An admission's
  `AL_INBOUND` work row comes before the `WS_OUTBOX` row the router writes at
  dispatch, and stays. The reason recorded with the ruling: the final outbox row
  depends on what only dispatch decides, in
  `RallarServerWsRouter.route`
  (`packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts`):
  the authority read at dispatch (`readAuthorizedIngress`), the application's
  listeners (`notifyListeners`), its proxy rules (`dispatchProxyRules`, which can
  publish elsewhere and suppress the default fan-out), and the topic's fan-out
  choice (`resolveRallarServerWsTopicFanout`). The admission's transaction holds
  none of those, so it cannot write that row.

Neither ruling adds or approves a database write outside AppInbox; each keeps a
shape that already exists.

## A copy missed on the live path

A room send on the live path is written once to each recipient's socket. A recipient
that misses that one write (its socket died, its server process never heard of the
message, or its socket opened a moment later) is repaired from the publishing
process's memory, for a send that asks a logical receipt. A send whose first notice
the transport refused, so that nobody was written it, is published again from the
same memory, whatever receipt it asked. The contract:

> A room send over WS on a topic open to all room members whose fan-out is
> `live-only` (a topic that declares no fan-out of its own while the router's
> default is `live-only`, as it is unless the composition sets another, and a
> topic that declares `live-only`) is written once to every session of the room
> it was admitted to that is connected when the server hands it on. **If the send
> asks a logical receipt** (`receiver`, `all-logical-recipients` or
> `group-leader`; the `command` and `notification` channels do for a room
> audience) **and the server has a live publication wired**,
> the server sends it again to each recipient that has not confirmed it and is
> still in the room and live, wherever that recipient is then connected: one ACK
> timeout after the last copy, up to the send's retry count, never sooner than
> 2 s apart and never more than three times (2 s and three times by default, so
> within about 6 s of the send), and never at or after the message's deadline. A
> sender may ask for a longer wait or fewer resends, never a shorter wait or more,
> and a server application's shorter ACK timeout for the topic is held to the same
> 2 s floor. The floor is for the server's WS resends only: over RTC the origin's
> own retries keep the send's figures.
> The resend judges its sender as a member of the room, not by its presence: a
> sender that lost its connection keeps the repair; a removed, banned or spectator
> sender does not, nor any message of a halted or closed room. The receipt reads
> `complete` when every recipient confirmed and `timed-out`, naming who did not,
> otherwise. A page hands its application a message once, and may hand it twice
> only if it reloaded in between. **If the send asks no logical receipt**, a
> recipient that misses the one write is not sent the message again, and nothing
> reports it. **If the NOTIFY of an at-least-once send's first publication throws**
> (the live publication's transport refused the notice, so no process wrote a
> copy), the server publishes it again one ACK timeout later, receipted or not, in
> a room or with none, under the same floor, attempts and deadline, while its
> policy keeps a retry: a room send, or a unicast that names no room, that asks a
> logical receipt for its receipt, as above, even one that asks an ACK timeout of 0;
> any other once, to the audience it
> was admitted to less its sender, cut to the room as it is now and live, or, for a
> send that names no room, to its addressees as they are now, nothing narrowed, so a
> session that connected since the send is written it too. **A `live` send** is
> never sent again.

The resend writes to no database. It reads the receipt record (`read`, never
`writeRepairView`, `open`, `count` or `end`) for a receipted send only, and the
shared inbound store's stored send, and publishes with the live publication, which
stores nothing. A copy resent for a receipt brings its recipient's ACK to the receipt
record's existing confirmation row, as a first copy's does; a send published again
without a receipt brings none. A topic
handler or proxy rule never runs a second time; the topic's own `validate` and
`authorize` do, with the room's authorization.

**Stated limits.** The [ALM limits page](../../../../docs/rallar-alm-limits.md)
lists each of them, with every other ALM limit and its state; this section stays
their full text.

1. A send that asks no logical receipt is not sent again when a recipient misses
   its copy, and nothing reports it; only a NOTIFY that threw is published again
   (limit 13). A `hop` or `subtree` receipt is the server's own answer and counts as
   none here.
2. The schedule dies with the process that published. A message whose publisher
   stops or crashes is not sent again; its receipt reads `timed-out` naming who
   did not confirm, at its deadline, from a surviving process. The sender is not
   told that a repair was abandoned.
3. A recipient's gap NACK for a hop-ordered send on the live path is refused, as
   before. A hop-ordered receipted send's missed copy is repaired by the resend,
   in publication order; an unreceipted one is not.
4. A session that joined the room after the message was admitted is not sent it.
5. An API with no live publication (any `pubSub` mode but `postgres`), with one
   process or several, does not resend.
6. A recipient lost with a crashed server stays expected and is sent each
   receipted message of its room up to the retry count more, until its presence
   ends.
7. A recipient whose ACK was lost is not counted by a resend: a page drops a copy
   it has and answers nothing. It is sent the copy again up to the retry count,
   the receipt names it unconfirmed, and the sender can read `timed-out` for a
   message every recipient has. How often an ACK is lost is not measured.
8. A recipient that reconnects after the last resend is not repaired; `timed-out`
   names it.
9. A receipted send that names no deadline is never sent again: its receipt ends
   one ACK timeout after admission, before the first resend is due.
10. A send whose origin id and message id together exceed 256 UTF-16 code units,
    or whose sender's member id exceeds 128, is not scheduled.
11. A topic that needs a publication grant is not resent, and a send on one whose
    NOTIFY failed is not published again. Nor are what the server application
    publishes itself (its `publish` is told `failed` and can publish again) and what a
    server rule forwards. A broadcast that names no room, to the workspace, has no
    receipt, so it is published again only after a failed NOTIFY (limit 13); a
    client cannot address a principal's sessions without naming the room, which is
    refused at admission. A unicast that names no room is handed to the router
    as a room unicast is, so the topic's fan-out governs it: on a `live-only` topic it
    takes the live publication and reaches its addressee on whichever process the
    addressee is connected to, on an `outbox` topic it is enqueued, and on a `none`
    topic it is written to nobody. The topic's handlers and proxy rules are handed it.
    One addressed to its own sender is handed to nobody. One that asks a logical
    receipt has a receipt of one, as a room unicast has: `admitted` expects its
    addressee alone, at snapshot version 0 since no room was read, the addressee's
    ACK counts on whichever process it reaches, and the receipt ends `complete` or
    `timed-out`; it is sent again to an addressee that has not confirmed, as above.
    The addressee is not proven to exist or be connected: one that nobody is, or that
    is authenticated in another application or workspace than the origin, stays
    expected and unconfirmed, its ACK is refused, and the receipt ends `timed-out`.
    One addressed to its own sender or to the server opens no receipt; `hop` and
    `subtree` read the server's own `delivered` ACK, as for a room unicast, and an
    ACK of such an unreceipted unicast is refused and writes nothing. A browser asks
    for the receipt of one with `rallar.messages.ws.send({ peerId, ack: 'receiver' })`
    in world scope, over `ws` only: on `rtc` and `rtc-with-ws-fallback` the page refuses
    a peer send that names no room at the call, so no RTC leg exists to hand to WS.
    An ACK the record
    admits costs two reads more than a room ACK's (D776 pins a room ACK that does not
    complete at 8 round trips): the inbound admission row's provenance and its stored
    message, which prove the addressee's scope. Those two reads are counted from the
    code, not measured.
12. A resend of a room broadcast or multicast too large for an inline notice
    (8,000 bytes or more) travels as a key and is written to every session it was
    admitted to on the other processes: the ones that confirmed, and the ones that
    have left the room or been removed from it since, if they are still connected.
    On the publishing process the resend reaches only the owed recipients still in
    the room. A client's unicast of that size travels as a key too, and a receiving
    process writes it to its addressee alone: a room unicast, at its first
    publication and at each resend, when the stored send's admitted audience names
    that session and the room's scope is the notice's; a unicast that names no room, when the notice's scope is the one its
    sender authenticated in. A unicast on a room topic that names no room is refused
    at admission. A key a
    receiving process cannot resolve (no stored send, another sender or message id,
    a stored deadline before the notice's, an audience it cannot rebuild) is dropped
    there, with one error line that names the reason.
13. A first publication whose NOTIFY throws is published again, receipted or not,
    with a room or without: a receipted send from the resend's schedule,
    because nobody confirmed it; any other at-least-once send once, its entry ended
    by the first republication the transport takes. A NOTIFY that throws again
    spends an attempt, three at most, with one error line each time. A first
    publication that fails for a deterministic reason (a notice with no form: a key
    notice that is itself 8,000 bytes or more, or a notice with no stored send over
    256 KiB) is never published again, and prints one error line. A NOTIFY that
    threw after the database delivered it gives a second copy, which a page drops as
    a duplicate.
14. One busy sender can want more resends than a process allows. At 20 receipted
    sends a second with one recipient that never confirms, 60 resends a second are
    wanted against 50. Repairs then come late for every sender on that process,
    a first resend can come later than 3 s (the wait a page holds a missing
    edge-order event for), and an entry that reaches its deadline in the queue is
    dropped unserved. The allowance is the process's, not a sender's: one sender's
    resends delay every other sender's on the same process. A sender at 20 a second
    also fills its own 128 scheduled entries, since each lives about 6 s and longer
    while passes are held; its next sends are then not resent at all. The room-send
    cell measured it with one session of fifteen that never ACKs
    (`--silent-recipients=1`, three processes, sends ordered by key, no sender
    recovery, 20 s, one run each, on a machine at a one-minute load average of
    4.8 to 5.8 from other work):
    - 5 publishers at 4 sends a second: at most 25 resends a second a process, no
      pass held. Every send was written to the silent session four times, the
      second write 2.00 s after the first at p50 and 2.08 s at p99.
    - 10 publishers at 6 sends a second, 370 to 427 sends handed on by each process:
      each republished at the allowance, 539 to 549 in 10 s (50 a second after a
      starting burst of 50), held 248 to 797 passes and ran up to 507 ticks more than
      1 s late. The second write came 2.01 s after the first at p50 and 3.82 s at
      p99. Every send was still written four times, and no entry reached its
      deadline.
    - 1 publisher at 20 sends a second, all 400 handed on by one process: it
      republished at the allowance and held 491 passes, and the sender's bound
      refused 24 sends (`notScheduled.ownerFull`), each written to the silent
      session once. The second write came 2.15 s after the first at p50 and 2.59 s
      at p99.
    - 5 publishers at 4 sends a second with 5 ms added to each database round trip:
      24 sends answered `pending-admission`, and without sender recovery three of
      the five ordered tracks waited for a repair, so first writes came 12.31 s
      late at p50 (the same wait happens with no silent session). A send handed on
      that late has less of its deadline left: 23 sends were written to the silent
      session once, 29 twice and 12 three times. No pass was held; the second write
      came 2.03 s after the first at p50 and 3.80 s at p99, and the one entry that
      reached its deadline did so without a held pass.

    In the first two runs each process republished exactly three times the sends it
    handed on, and in the third every resend came from the one process that handed
    the sends on: a process's resends follow the sends that reach its application
    subscriber, not the sessions connected to it.
    With a session that never ACKs, no receipt completed, as expected, and no session
    that ACKs was written a copy again.
15. When ACK counting on the server runs more than one ACK timeout behind, the
    resend sends copies again to recipients that already have them; their pages
    drop them as duplicates and answer nothing new. The room-send cell measured it
    at 30 sends a second with 5 ms added to each database round trip: counting ran
    about 22 s behind, and 987 of 8,400 copies were written a second time, while all
    600 receipts completed and none timed out. The first resend stays 2 s after the
    send, as the maintainer ruled ("Keep 2 s, state the limit"). The admin reads'
    `wsLiveResend` counters show how often it republishes, and the room-send cell
    counts the copies written again at recipients that ACK.
16. On a cluster a sender can read a terminal receipt more than once. An instance
    that takes a receipt row without holding the sender's socket announces it and
    leaves the row to be taken again, until an instance holding the socket takes it
    or the row expires
    ([`ws-queue-box-server-cluster-publication.ts`](./ws-queue-box-server-cluster-publication.ts)).
    The admitting instance writes `admitted` straight to the sender's socket when it
    holds it; the terminal receipt still travels as a row. Measured on ordered
    sends: in five-publisher runs with no database latency added, 118 to 161 of 200
    sends read more than one terminal receipt. The sender keeps the first terminal
    settlement: a repeated `complete`, or a `timed-out` after it, writes nothing and
    settles nothing (pinned in
    `packages/tests/shared/services/ws-queue-box-client-receipt-tracking.test.ts`,
    "keeps the first terminal settlement when a complete receipt is read twice and a
    timed-out receipt follows"). The maintainer ruled it a stated limit on
    2026-11-27.
17. What the server application publishes itself and what a handler replies, on
    the live-only fan-out, has no stored send, so no key can name it. For a unicast
    the publishing process asks its session route, and reads nothing (D1254). When
    it holds the addressee's connection, it writes the unicast there, publishes no
    notice, and `publish` reads `sent-live`. When the addressee has no connection
    here, when its socket here is not the session's newest connection, or when the
    write reached nobody or failed, the notice is published as for any other
    audience, and a socket here that is not the session's connection is written
    nothing. While the process's own lease is not valid, a unicast for an addressee
    whose connection it holds is neither written nor published, and `publish` reads
    `no-recipients`; for an addressee whose socket it does not hold, it publishes
    as above. A notice of 8,000 bytes or more crosses as fragments:
    one NOTIFY per 5,500 bytes to every process, 13 for a reply of 64 KiB of text,
    and about 16 for 64 KiB of JSON, which the notice escapes again. A lost fragment
    loses the message on that process, with no repair and no error line, as a lost
    NOTIFY does. Fragments are staged apart from a room snapshot's, at most 64
    transfers and 4 MiB a process; past either a new transfer is dropped. During a
    deploy a process on the earlier version ignores them. A message over the AL
    limits (a 64 KiB payload, a 128 KiB envelope) is told `failed` before any write;
    only a room or principal audience with a long session list can make a notice
    reach 256 KiB, past which `publish` is told `failed` too.

**Bounds.** At most 4,096 scheduled messages a process and 128 an origin session;
the scheduling refuses past either, and the send is then not resent. 50
republications a second, sustained: the limiter starts full, so the first second
after an idle period allows up to 100. The limiter is asked before a tick reads
anything; a held pass takes nothing and wakes the engine when the next token is
due, 20 ms later, so entries keep their order and their attempts. One tick at a
time: a backlog is served in due order, and a slow database delays repairs
without multiplying reads. An entry holds the message's reference, the sender's
member id, the due time, the interval, the attempts left and the deadline, and
no envelope or audience; with the 256 and 128 code-unit bounds the schedule holds
at most about 5 to 7 MiB a process and under 256 KiB a sender. An entry is
`unconfirmed`, read against its receipt, or `unpublished`, a send whose NOTIFY threw.

**Counters.** The resend owner tells the service's WS delivery diagnostics sink one
`live-resend` event for each thing it does, and API-v1's group formation metrics
recorder counts them as `wsLiveResend` in `RallarGroupFormationMetrics`, read as
`realtime.groupFormationMetrics` by the admin overview and as
`groupFormation.metrics` by the admin realtime read. They count both entry kinds,
`unconfirmed` and `unpublished`, in process memory: the figures are those of the
process that answers the read, and the admin metrics reset's `group-formation`
category resets them with the rest of the formation metrics.

- `republished`: republications that published a copy. A resend refused at
  authorization, or owed to nobody still live in the room, wrote nobody a copy
  and counts in none of these counters.
- `recipientsResent`: the recipients the router published those copies to, the
  owed ones still live in the room; a send with no room names none and adds 0.
- `failed`: ticks whose receipt read, stored-send read or republication threw, or
  whose republication's transport threw again.
- `heldPasses`: passes that found a due entry and stopped for want of a
  rate-limiter token.
- `lateResends`: ticks taken more than 1,000 ms after their due time. A late tick
  is counted besides whatever it then did, so the counters are not mutually
  exclusive.
- `droppedAtDeadline`: ticks dropped because the entry's own deadline had passed.
- `notScheduled.full`, `.ownerFull`, `.referenceTooLong`, `.memberIdTooLong` and
  `.failed`: first publications the schedule refused, for the 4,096 or 128 bound,
  the 256 or 128 code-unit bound, or a policy or schedule that threw. A send the
  resend does not cover (`not-covered`) is ordinary and not counted.

## Navigation probes and failure boundaries

Follow these production paths directly when reviewing a change:

1. Socket ACK: service `acceptIncomingMessage` → socket ingress
   `acceptIncomingMessage` → authority `readSocketAdmission`
   → `readScopedSocketOrigin`, whose `readALInboundMessageAuthorization` calls
   the receipt hook at the ingress stage (`readIngressProtocolAckRejection`: aggregation
   `readRelayedAckRejection` checks only that the ACK addresses the origin it
   names), and `resolveAuthorizedSocketAdmission` → socket ingress
   `admitAuthorizedMessage` → inbound runtime `admitIncomingMessage` →
   `readALInboundMessageAuthorization` → the receipt hook at the runtime stage
   (`readRelayedAckRejection`, asynchronous: aggregation `readRecordRefusal` reads
   the head and applies `validateALReceiptRecordConfirmation`, and proves a sender
   that finds no head, or that answers a receipt that read no room, against the
   stored admission and the scope its session authenticated in) → inbound runtime control
   callback → aggregation `acceptControlMessage`. Refusal returns the same typed
   rejection; an operational exception propagates. The hook's name
   `readRelayedAckRejection` names the WS server's relay of the origin's message
   (the server admits a recipient's ACK for a message it relayed), not the
   deleted cross-instance notice.
2. Admission and count/completion: an admission (the socket ingress, or a kept
   send's replay on the instance whose worker claims it) → aggregation
   `writeAdmittedReceipt` → `openAdmittedReceipt` → `ALReceiptRecord.open` →
   `writeAnswer` → `writeReceipt` → `writeLiveReceipt`, which writes an `admitted`
   with a head behind it to the origin's sockets here
   (`sendToResolvedPeer`, or `sendToResolvedPeerWithEvidence` with an observer
   attached) and returns before any enqueue when one took
   it; otherwise, and for an `admitted` that expects nobody, the existing outbound
   enqueue. A re-sent copy takes the same `writeReceipt` from `answerCopy`. Then
   aggregation `acceptControlMessage` → `ALReceiptRecord.count`,
   or `countAhead` for an ACK the hook proved and that finds no head (the record's
   `writeConfirmation`: guard, then the confirmation `set`) → the `Counted` view →
   `end` when the view is complete → worker `committed` → the worker's ended work
   → aggregation `writeEndedReceipt` → existing outbound enqueue for a client's
   send (a server publication's ended work enqueues nothing and admits the
   receipt into the server's row, probe 4) → server receipt settlement → guarded
   outbox/count observations. A count the record answers `conflict` is counted
   in `receiptLosses` (`recordDroppedCount`) and goes no further. A losing `end` does nothing;
   only `end`'s result is authoritative.
3. Deadline: the record's worker task on the engine → worker `runClaim` on
   whichever instance claims the deadline work → `claimCommitted()`, then record
   `end` (`computeALReceiptRecordEnding`, the head's `setFence`) → the ended head
   and its ended work → the worker's next claim finds the ended work (no
   `committed` call on this path) → `writeEndedReceipt`, then the server receipt
   settlement and observations as in probe 2. A store failure in any of
   these reads or writes propagates; a refused or conflicting count is a typed
   outcome. No relay path remains: an ACK counts on the instance it reaches.
4. Server publication. Opening: the dequeue commit writes the server's pending
   receipt row → service `afterDequeueAdmission` → service `writeOwnReceiptOpening`
   (the server's own message, a logical ACK mode) → admission store
   `readPendingAck` → aggregation `writeOwnReceiptOpening` → `openOwnReceipt` →
   `toWsQueueBoxServerOwnReceiptOpening` (the row's expected set; a deadline half
   an ACK window before the row's retransmission budget ends) → `isEncodable` →
   `ALReceiptRecord.open` (the absent head is its guard) → worker `committed`; a
   view already complete is ended at once. An opening the codec or the record
   refuses opens nothing and writes its "was not opened" warning, here and again
   at each of the row's windows, which try it anew. The hook's `finally` publishes the
   cluster copies; a record failure then propagates and the outbound work dequeues
   the row again, which sends every copy again.
   Its ACK: a session's ACK addressed to the server passes no refusal hook (the
   inbound authorization admits a control addressed to its own receiver before the
   hook, and the origin bypass `isALOriginAcknowledgement` skips the control-owner
   read) → aggregation `acceptControlMessage` →
   `acceptAck` → `writeConfirmation` → `ALReceiptRecord.count`; on `head-absent`,
   `readHeadAbsentAck` reads the pending row (`readOwnPendingReceipt`, which
   answers nothing for a message that has ended) and
   `resolveWsQueueBoxServerHeadAbsentAck` routes it: `countAhead` when the row's
   opening would open and expects the sender, refused when it expects another,
   and otherwise to the outbound owner: when the opening would not open, the owner
   counts it in the row per ACK, fenced; with no logical row, a `hop` row counts
   it; with no row at all, or an ended message, the owner refuses it and writes
   nothing, as before. The server's own `not-sent` is proven by the same row: it
   is counted ahead when the row would open and expects its recipient; otherwise
   it is the server's word, unproven (`own-not-sent-unproven`: a first dequeue's
   drop precedes the row), and `acceptAck` counts, writes and observes nothing.
   A complete view →
   `endReceipt` → `end` → worker `committed` → ended work → `writeEndedReceipt` →
   `admitServerReceipt` → `acceptServerReceipt`, which settles the pending row.
   An outside-audience NACK reaches the outbound owner first; `writeOutsideAudienceNack`
   then counts it `outside` when the row of a message not ended names that
   recipient outside (`readOwnPendingReceipt`, as for an ACK).
   Its retry: the row's `ack-timeout` window → service `planRepairMessage` →
   `writeRepairView` → aggregation `writeRepairView`. A missing head opens from the
   pending row (`openOwnRepairView` → `readOwnPendingReceipt` → `openOwnReceipt`,
   as at the dequeue; on `conflict` the winning head is read); an open head first
   counts `outside` each recipient the row places outside and the record does not
   name (`writeUnrecordedOutside`). A complete open view is ended (`endReceipt`)
   and plans nothing; otherwise `toWsQueueBoxServerUnconfirmedRepairRequest`
   narrows the retransmission to the recipients the record has not answered, and
   an ended head, or one past its deadline, plans none.
   A re-sent copy is answered under a fresh control id (`newControlId`); only the
   ended work's deliveries share `toWsQueueBoxServerEndedReceiptControlId`.
5. Queued send: outbound runtime → service `sendPreparedMessage` → dequeue
   authority and cluster publication or actual recipient scope/identity check →
   socket send/owned settled result. Receipt-row retries are separate from enqueue.
6. Evidence: each owner → private union → API adapter → stdout → safe JSONL and
   summary. Unsafe exact sets and oversized lines are rejected, never truncated
   into a claimed complete set. Default-off skips diagnostic copies and clocks.
7. Live resend. Registration: router `install` → service `onLiveResendDueDo` →
   owner `onResendDueDo`, before the inbox hook, so no tick runs without a
   republication. Scheduling: router `route` → `publishDefaultFanout` →
   `publishToFanout` (the first publication, and whether its notice's transport threw)
   → `toRallarServerWsFirstLivePublication` (a members topic, the `live-only` fan-out,
   a live publication wired, a notice published or refused by the transport) → service
   `scheduleLiveResend` → owner `schedule`, which never throws → aggregation
   `resolveClientPolicy` → `computeWsQueueBoxServerLiveResendEntry` →
   `BoundedDueSchedule.schedule` and the engine's `wakeAt`. Tick: the engine's pass
   (`isTickReady`: an entry due and a token) → owner `runDueTicks` → `runTick` → `resendOrSpend`
   → `resendOnce` → aggregation `readReceiptView` (the record's `read`, for an
   `unconfirmed` entry only) → `computeWsQueueBoxServerLiveResendTick` → the inbound store's
   `readDeliverySurface` → the limiter's `allowAt` → the router's
   `republishRallarServerWsLiveCopy` → `computeAdmittedRallarServerWsMessage` (the
   clamp) → router `readAuthorizedIngress` with `resendSenderPrincipalId` (the room
   authorizer judges the sender as a member) → `publishLiveCopy` →
   `publishToFanout` on the `live-only` fan-out, whose answer
   `resolveWsQueueBoxServerLiveResendNextEntry` reads: an `unpublished` entry ends
   unless its notice's transport threw again. A refused authorization returns
   before `publishLiveCopy` and writes nothing, not even a NACK to the origin. A failed read
   or republication spends the attempt and is logged; the next tick reads afresh.
   There is no transaction, no durable result and no after-commit effect.

Semantic coverage lives in `packages/tests/shared/services/ws-queue-box-server-*`,
`packages/tests/shared-server/rallar-system/{middleware,websocket,queue-pubsub}`,
`packages/tests/rallar-black-box/full-stack-api-*-capture.test.ts`, and the API
composition tests. Transport/store/clock/sink fixtures replace external ports;
the production authority, count and settlement owners remain under test.
