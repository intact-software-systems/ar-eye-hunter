# Rallar ALM Developer Guide

ALM is the message protocol under `rallar.messages`: the lane sends `messages.ws.send` and
`messages.rtc.send`, the typed channels `messages.channel<T>(...)` and `messages.room<T>(...)`, and
a room session's `message<T>(...)`. One envelope
([`ALMessage`](../packages/shared/al-contracts/al-contract.ts)) travels over the three carriers
`ws`, `rtc` and `rtc-with-ws-fallback`. `rallar.realtime` is not ALM: `realtime.room<T>(...)` and
`realtime.sendJson(...)` write raw JSON to RTC data-channel lanes
([`browser-realtime-send-runtime.ts`](../packages/shared-web/browser/realtime/browser-realtime-send-runtime.ts)),
with no envelope, receipt or repair.

This guide says what an application can rely on. The calls are documented in the API reference,
from [WS And RTC Messages](./rallar-api-reference.md#ws-and-rtc-messages) through
[Ordering, Repair And Resynchronization](./rallar-api-reference.md#ordering-repair-and-resynchronization),
and the server side in [Server Application](./rallar-api-reference.md#server-application). Every
limit is on the [ALM limits page](./rallar-alm-limits.md), and what a release may change is in the
[ALM upgrade rule](./rallar-alm-upgrade-rule.md). The code maps are
[`packages/shared/alm/inbound/README.md`](../packages/shared/alm/inbound/README.md),
[`packages/shared/alm/outbound/README.md`](../packages/shared/alm/outbound/README.md) and
[`packages/shared-web/browser/README.md`](../packages/shared-web/browser/README.md).

## The 1.0 scope

The maintainer ruled on 2026-11-27 that 1.0 covers "the modes with consumers and evidence". The
modes are the carriers `ws`, `rtc` and `rtc-with-ws-fallback`; the purposes `command`,
`notification` and `live`; unicast, room, principal and fixed-list audiences; the receipts `none`,
`receiver`, `all-logical-recipients` and `group-leader`; the durability tiers `volatile` and
`local-checkpoint`; ordering with gap repair; and replies over WS. That ruling counted all four
tiers; on 2026-12-22 the maintainer made `local-outbox` and `local-inbox` preview (D1169, D1170).
Asked on 2026-11-29, the maintainer added edge order to the 1.0 modes ("1.0 mode (Recommended)"),
since the ruling on hop order sends a fast ordered stream to it;
put the `world` broadcast with the preview capabilities ("Preview, both (Recommended)"); and, asked
again once AR Eye Hunter was found to send exclusive claims, made the exclusive claim a 1.0 mode
("1.0 mode (Recommended)"). Each name below is the value the code takes:
[`ALChannelPurpose`](../packages/shared/al-contracts/resolve-al-channel-send-defaults.ts),
[`ALAckMode`](../packages/shared/al-contracts/al-contract.ts),
[`ALDurabilityAlgo`](../packages/shared/al-contracts/al-policy.ts) and
[`RallarTypedMessageSendStrategy`](../packages/shared-web/browser/messages/rallar-message-contracts.ts).

"Where it is proven" names cells of the ALM conformance lane, the scenarios in
[`conformance/alm/scenarios/`](../packages/shared-test/rallar-bb-test/conformance/alm/scenarios/),
and rows of the [carrier matrix](../packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md).
Each cell named here exists on `main` and runs in the lane's `full` scope over the carriers it
names; a cell tagged `smoke` also runs in the release gate's `alm-smoke` lane. The `full` scope
over all three carriers is the release gate's `alm-full` lane, which a pull request that can change
ALM waits on.

| Mode                                                                  | What the application can rely on                                                                                                                                                                                                                                                                                                                                                                                  | Where it is proven                                                                                                                                                                                                                                                | Limits                                                              |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Carrier `ws`                                                          | The send goes through the API's WS server. It carries every audience, `world` (preview) included. The server orders a hop-ordered track and, on an API with a live publication, sends a missed copy of a receipted room send again.                                                                                                                                                                               | `delivery-baseline` (smoke) and every other cell whose carriers include `ws`.                                                                                                                                                                                     | [Carriers](./rallar-alm-limits.md#carriers)                         |
| Carrier `rtc`                                                         | The send travels the room's peer overlay. It carries room audiences only. A `world` send, an exclusive claim and a send to the server peer are refused.                                                                                                                                                                                                                                                           | Matrix rows `world-broadcast`, `exclusive-claim` and `server-peer-unicast`; `delivery-baseline` over `rtc`.                                                                                                                                                       | [Carriers](./rallar-alm-limits.md#carriers)                         |
| Carrier `rtc-with-ws-fallback`                                        | The send starts on RTC and moves to WS on a fallback trigger. A receiver that gets both copies hands its application one.                                                                                                                                                                                                                                                                                         | `fallback-within-deadline` (smoke), `receipt-exhausted-fallback`, `unicast-fallback`, `cross-carrier-duplicate-rtc-then-ws`.                                                                                                                                      | [Carriers](./rallar-alm-limits.md#carriers)                         |
| Purpose `command`                                                     | At-least-once, a `receiver` receipt, volatile, 30 s, unless a send option overrides it (`AL_CHANNEL_SEND_DEFAULTS`). A send with no logical audience asks no receipt.                                                                                                                                                                                                                                             | `ws-unicast-receipt`: the harness opens a `command` channel for a send to a peer.                                                                                                                                                                                 | [Delivery and repeats](./rallar-alm-limits.md#delivery-and-repeats) |
| Purpose `notification`                                                | At-least-once, an `all-logical-recipients` receipt, volatile, 30 s, unless a send option overrides it. A send with no logical audience asks no receipt.                                                                                                                                                                                                                                                           | `delivery-baseline` (smoke), `aggregated-receipt`.                                                                                                                                                                                                                | [Delivery and repeats](./rallar-alm-limits.md#delivery-and-repeats) |
| Purpose `live`                                                        | Best-effort, no receipt, volatile, 1 s, paced before admission; each value is the newest of its stream. A lost value is never sent again. A sender whose channel declares `onNoneKept` is told of a player that keeps none of its values because they come too late ([limits](./rallar-alm-limits.md#carriers)). Over `ws` the server stores none and passes each on at once ([D1521](./decisions/alm/d1521.md)). | `paced-latest`, `paced-newest-n` and `paced-expiry`, all smoke. `onNoneKept`: unit tests and the browser sessions of [D1432](./decisions/alm/d1432.md); no lane cell.                                                                                             | [Capacity](./rallar-alm-limits.md#capacity)                         |
| Send option `reliability: 'fast'`                                     | Straight over WS to the whole room, or to the room narrowed to one principal or a list; stored nowhere, may be lost. Not one of the 1.0 modes. See [Sending fast](#sending-fast).                                                                                                                                                                                                                                 | Cell `fast-delivery`: all three carriers on one API process, `ws` on three as well, in CI; unit tests and the measurements of [D1426](./decisions/alm/d1426.md).                                                                                                  | [Carriers](./rallar-alm-limits.md#carriers)                         |
| Audiences: unicast, room, principal, fixed list                       | A room audience resolves to the room's live sessions at the sender's room snapshot. A principal or a list narrows it and never widens it. A unicast (`peerId`) reaches one session.                                                                                                                                                                                                                               | `ws-unicast-receipt`, `delivery-baseline`, `principal-delivery`, `fixed-list-delivery`.                                                                                                                                                                           | [Delivery and repeats](./rallar-alm-limits.md#delivery-and-repeats) |
| Receipts `none`, `receiver`, `all-logical-recipients`, `group-leader` | See [Receipts](#receipts).                                                                                                                                                                                                                                                                                                                                                                                        | `seeded-loss-unreceipted-stream` (`none`), `ws-unicast-receipt`, `aggregated-receipt`, `missing-recipient-retry`, `leader-confirms`, `no-leader-refused`.                                                                                                         | [Receipts](./rallar-alm-limits.md#receipts)                         |
| Durability `volatile`, `local-checkpoint`                             | `volatile` keeps the send in memory. `local-checkpoint` checkpoints it to IndexedDB about once a second and on hide. `local-outbox` and `local-inbox` are [preview](#preview-capabilities).                                                                                                                                                                                                                       | `volatile-default` (smoke), `checkpoint-recovery`, `flush-on-hide`.                                                                                                                                                                                               | [Delivery and repeats](./rallar-alm-limits.md#delivery-and-repeats) |
| Ordering with gap repair                                              | A hop-ordered track is delivered in sequence; a missing sequence is asked for and repaired; a browser session gives up one it cannot get 7 to 10.5 s after the gap opened, delivers the rest in order and tells `rallar.messages.onOrderingTrackBreak`; at the WS server a passed sequence with no stored copy is skipped unannounced. See [Ordering](#ordering).                                                 | `ordering-gap-repair`, `server-ordered-gap-repair`, `repair-exhausted`, `ordering-resync`, `seeded-loss-unreceipted-stream`; matrix rows `ordered-gap-repair`, `repair-budget-exhausted`, `resync-recovery-owner`.                                                | [Ordering](./rallar-alm-limits.md#ordering)                         |
| Replies over WS                                                       | `message.reply(payload)` travels WS on the request's topic, whichever carrier the request came over. `awaitReply` never throws.                                                                                                                                                                                                                                                                                   | `reply-correlated`, `reply-first-wins`, `reply-timeout-late`, `reply-undelivered`; matrix rows `reply`, `reply-wait-on-topic-ws-cannot-carry`.                                                                                                                    | [Carriers](./rallar-alm-limits.md#carriers)                         |
| Edge order                                                            | Listeners see one sender page's messages in the order it called `send`, whichever carrier each came over; a message that can no longer arrive is skipped and reported to `onOrderGap`. Volatile only; no order across a reload or between senders. See [Ordering](#ordering).                                                                                                                                     | `edge-order-stream`, `edge-order-jitter-stream`, `edge-order-loss-stream`, `edge-order-unretried-loss-stream`, `edge-order-late-join`, `edge-order-reload`, `edge-order-supersedence`, `edge-order-audiences`, `edge-order-live-stream`; the measurement of #946. | [Ordering](./rallar-alm-limits.md#ordering)                         |
| Exclusive claim                                                       | `ownership: 'exclusive'` with a `resourceId`: the first send on a free key is admitted and delivered; another session's send on a live claim is dropped and NACKed `held-by-other`. The lease is the message's lifetime, at most 5 minutes for a volatile send; renew by sending again. WS only.                                                                                                                  | `claim-first-wins`, `claim-expires-reclaims`, `claim-refused-on-rtc`; matrix row `exclusive-claim`; AR Eye Hunter's pickup intent.                                                                                                                                | [Carriers](./rallar-alm-limits.md#carriers)                         |

The edge-order cells are in
[`scenarios/edge-order/`](../packages/shared-test/rallar-bb-test/conformance/alm/scenarios/edge-order/)
and run in the `full` scope. No game declares an edge-ordered channel of its own; the game
director's relay declares one for its output events (#947,
[`browser-director-output-channels.ts`](../packages/shared-web/browser/director/browser-director-output-channels.ts)),
and AR Eye Hunter's match runs on it. The claim cells are in
[`scenarios/claim/`](../packages/shared-test/rallar-bb-test/conformance/alm/scenarios/claim/), and
AR Eye Hunter's pickup intent is an exclusive claim, sent through the game director's relay
([`browser-director-relay-transport.ts`](../packages/shared-web/browser/director/browser-director-relay-transport.ts)).
The `world` broadcast is under [Preview capabilities](#preview-capabilities).
The `ws-then-rtc` strategy is not a column of the carrier matrix. The limits page's
[Outside 1.0](./rallar-alm-limits.md#outside-10) section says what stays outside.

ALM is 1.0 since 2026-12-29: "Yes, 1.0 is ready" ([D1463](./decisions/alm/d1463.md)). The entry says how each criterion was
met. The `full` scope is a required gate over every carrier (#1109 for `ws`,
[D1236](./decisions/alm/d962-onwards.md#d1236) for the other two). What was tested on the real servers, and for how many
players to plan, is in the limits page's [Capacity](./rallar-alm-limits.md#capacity).

## Delivery is at-least-once

The maintainer ruled on 2026-11-27: the application contract is at-least-once, documented, with
idempotent handlers. A handler can be handed the same message twice. Write every handler so a
second run changes nothing.

### A message the page still holds when it ends

With `local-checkpoint`, `admittedDurable: true` does not mean the message is saved yet: it can still
be lost for up to about a second if the page is ended. For a message that must survive the page being
ended, use `local-outbox` and wait until its handle reads `admittedDurable: true`. Until then it can be
lost, and the next page is not told ([D1223](decisions/alm/d962-onwards.md#d1223);
[limits page](rallar-alm-limits.md#delivery-and-repeats)).

A stored message can still be given up before its `ttlMs` ends: when the connection is dead and the page has not noticed,
a send with a receipt over WS ends about 8 s after it was sent, and after a reload no handle tells the application so
([limits page](rallar-alm-limits.md#receipts); [API reference](rallar-api-reference.md#replies)).

### What the page already drops

Every admitted message writes one dedup row keyed by its message id. A copy that meets it reads
`duplicate` and is never handed to the application again
([inbound README, "Dedup retention"](../packages/shared/alm/inbound/README.md#dedup-retention)).
Both carriers share one inbound store per lane, so a copy over the other carrier meets the first
admission; the lane cell `cross-carrier-duplicate-rtc-then-ws` counts one delivery for two copies.
That covers a sender's retries, a WS server's resend, a fallback hand-over, a closed tab's durable
send that the next tab sends again, and a repeated round of the WS server's outbound sends.

The dedup row lives at least 60 s by default, and as long as the message's deadline plus 30 s,
capped at 60 minutes
([`computeALInboundDedupExpiryMs`](../packages/shared/alm/inbound/admission/al-inbound-delivery-mutations.ts)).
A copy of the same id and sender is also dropped while the message-owner row lives, whatever dedup
key or window it names: for 60 minutes on a `local-inbox` lane, and until the deadline plus 30 s on a
page's in-memory lane, where an unreceipted message keeps a small id marker that long, at most 60
minutes, once its owner row is reclaimed. A copy is delivered again only after these expired.

### When a handler sees a message twice

The inbound engine hands a message to the application, then records that delivery. The message
is handed over again when that record is not made (inbound README, the paragraph "No retried copy
is delivered locally twice" under [Dedup retention](../packages/shared/alm/inbound/README.md#dedup-retention),
and [Admission and invocation paths](../packages/shared/alm/inbound/README.md#admission-and-invocation-paths)):

- **All three completion attempts of an ordered message lose their write.** The completion runs
  after the dispatch and tries three times
  ([`retryALInboundLostWrite`](../packages/shared/alm/inbound/admission/retry-al-inbound-lost-write.ts));
  when all three lose, the work goes back and is dispatched again
  ([`ALInboundOrderedDelivery.complete`](../packages/shared/alm/inbound/al-inbound-ordered-delivery.ts)).
- **A shutdown falls between the dispatch and the completion.** The aborted completion answers
  `retry`, and the next owner of the work dispatches it again. A crash at that point does the
  same.
- **Two instances run the same work after a lease expired.** A claim holds its row for the 10 s
  work lease (`AL_INBOUND_WORK_LEASE_MS` in
  [`al-inbound-work-entry.ts`](../packages/shared/alm/inbound/al-inbound-work-entry.ts)), and the
  work loop renews every claim it still holds at half the lease
  ([`ALWorkClaimLeases`](../packages/shared/alm/work/al-work-claim-leases.ts)), so a long batch or
  handler keeps its rows. A lease still runs out when its renewal is missed or loses: a crash, a
  throttled or frozen page, an event loop blocked past the lease, a store that does not answer, or
  a batch that threw, whose unreleased claims are left to their lease end. Another instance then
  claims the row: an ordered message reads `completed` and is not dispatched again, an unordered one
  is handed over a second time, and the first owner's outcome is discarded.
- **The page reloaded.** A receiving page keeps its dedup rows in memory unless the sender sent
  the message `local-inbox`
  ([`resolveALInboundStoreDurability`](../packages/shared/alm/inbound/lane/resolve-al-inbound-store-durability.ts)).
  A reload forgets them. The WS server README states the contract: "A page hands its application a
  message once, and may hand it twice only if it reloaded in between"
  ([WS server README, "A copy missed on the live path"](../packages/shared/services/ws-queue-box-server/README.md#a-copy-missed-on-the-live-path)).

How often these happen on `main` is not measured. In #885's own runs, no send was handed off more
than once (its comments of 2026-11-27). The limits page lists each path under
[Delivery and repeats](./rallar-alm-limits.md#delivery-and-repeats).

A send the application calls again is a new message with a new id, and no layer drops it. If the
application retries a send itself, put its own id in the payload and key on that.

### At most once per tab

A browser tab notifies the listeners of `rallar.messages` of each message once
([`BrowserMessageHandOvers`](../packages/shared-web/browser/messages/tab-inbound/browser-message-hand-overs.ts),
over [`AtMostOnceRuns`](../packages/shared/cache/at-most-once-runs.ts)). The maintainer ruled on
2026-12-19 that a listener that throws counts the message as delivered, and that the notifier
promises "to try once for each listener". So the tab hands a message, once, to every listener
of the carrier it arrived on that is subscribed at that moment, and tries each once. A listener
handles its own errors: one that throws or rejects is logged, the message counts as delivered, and
no later copy runs any listener again. A copy that arrives while the listeners still run waits for
them. A listener on the other carrier, or one added later, does not hear a message the tab already
notified.

This narrows repeats; it does not replace the at-least-once contract. The tab remembers the last
4,096 messages it notified, per login session and in memory only
(`BROWSER_MESSAGE_HAND_OVERS_MAX_MESSAGES`). RTC signals the page took count among them ([D1424](decisions/alm/d1424.md#d1424)). A message it forgot, a copy in another tab, a copy after
a reload and a copy after a login as another session run the listeners again. An app that wants a
retry after its listener failed does it inside the listener.

### Writing an idempotent listener

Key the effect on the message's id, `message.raw.id.msgId`. A typed listener receives it as the
second argument, a [`RallarMessage<T>`](../packages/shared-web/browser/messages/rallar-message-contracts.ts)
(`RallarTypedPayloadListener<T>`, exported from `rallar-messages.ts`). Every copy of one message, on
either carrier, carries the same `msgId` ([`ALMessageId`](../packages/shared/al-contracts/al-contract.ts)).
Then make the effect conditional on that key.

```ts
import type { RallarMessage } from '@shared-web/browser/rallar-messages.ts';

interface ScoreAward {
    readonly playerId: string;
    readonly points: number;
}

const awards = rallar.messages.room<ScoreAward>({
    roomRef: room.roomRef,
    topicId: 'room.match.award',
    typeId: 'match.award.v1',
    purpose: 'command',
    access: 'members'
});

const appliedAwardIds = new Set<string>();

function applyAward(award: ScoreAward, message: RallarMessage<ScoreAward>): void {
    const awardId = message.raw.id.msgId;
    if (appliedAwardIds.has(awardId)) {
        return;
    }
    appliedAwardIds.add(awardId);
    addPoints(award.playerId, award.points);
}

awards.onRtc(applyAward);
awards.onWs(applyAward);
```

On a page, a set like this mostly repeats what the tab does itself ("At most once per tab"): it
helps only for a message the tab forgot. What no layer can decide for you is a repeat you send
yourself, an older value of your own state that arrives after a newer one from another source, and
a rule of your game, such as one pick-up for each item.

A set in memory does not survive a reload, which is one of the repeat paths above. Where a repeat
after a reload would do harm, keep the applied ids where the effect itself is kept, or make the
effect a value that a second write leaves the same: set the score to a total the message carries
instead of adding points.

### On the server

A server application's topic handler sees repeats too. `rallar.ws.on(selector, handler)` runs
from the WS server's inbound dispatch
([`RallarServerWsRouter.route`](../packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts),
called through `WsQueueBoxServerInboundDelivery.dispatchInboxEntry` in
[`ws-queue-box-server-inbound-delivery.ts`](../packages/shared/services/ws-queue-box-server/ws-queue-box-server-inbound-delivery.ts)),
so the first three paths above apply to it, on any instance of a cluster. When the handler runs
again, the router publishes the message's copies again too, and receiving pages drop them. The
live resend never runs a handler: "A topic handler or proxy rule never runs a second time" (WS
server README).

A handler also hears the messages sent as [fast](#sending-fast), and `live` values on a topic without a `validate` or an
`authorize` ([D1521](decisions/alm/d1521.md#d1521)), after they went to their recipients and outside AppInbox, and twice when
one id arrives twice. One that selects by `typeId` alone hears the fast ones of every `room.fast.` and `app.fast.` topic an
app makes up, so name the `topicId` where that is not wanted.

The handler receives a `RallarServerWsMessage<T>` whose `raw` is the envelope
([`rallar-server-ws-router-contracts.ts`](../packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router-contracts.ts)),
so the key is again `message.raw.id.msgId`. Relic Hunters' server hands each command to its inbox
with `requestId: message.raw.id.msgId`
([`relic-game-service.ts`](../apps/relic-hunter-server-v1/src/relic-game-service.ts)). A record in
one instance's memory does not see a repeat another instance runs.

On a hop-ordered track, ordered means that messages start in order, not that one is handled at a
time: with two or more instances on one database, the next message can start while another
instance's handler still runs the one before it (ruled 2026-12-16, a stated limit; the two ways
are on the [limits page](./rallar-alm-limits.md#delivery-and-repeats)). A handler that reads, works
and then writes can put an older value over a newer one, so compare the message's sequence
(`message.raw.ordering.seq`) with the last one written when you write.

## Receipts

A receipt says who confirmed a send. A confirmation is the ALM ACK a recipient's page sends when
its ALM admits the message, never the application's handling of it
([Acknowledgement Modes](./rallar-api-reference.md#acknowledgement-modes); the inbound README:
"Admission is protocol acceptance; application completion requires separate application
evidence"). An ACK can arrive before the receiving page's channel subscribed, and then no listener
ran (the third **Limit** of [WS And RTC Messages](./rallar-api-reference.md#ws-and-rtc-messages)).
If the sender needs to know that the recipient acted, the recipient sends an answer of its own, for
example `message.reply(...)` read with `handle.awaitReply(...)`
([Replies](./rallar-api-reference.md#replies)).

| Receipt                  | Who confirms                                                               | Default for         |
| ------------------------ | -------------------------------------------------------------------------- | ------------------- |
| `none`                   | nobody; `transport-accepted` is the last state                             | `live`, a lane send |
| `receiver`               | the unicast's addressee, or every session of a room send's frozen audience | `command`           |
| `all-logical-recipients` | as `receiver`; the two are one algorithm                                   | `notification`      |
| `group-leader`           | the room's director session alone; refused `no-leader` when there is none  | nothing             |

What the sender reads, on the handle's `lifecycle()`
([`ALDeliveryLifecycle`](../packages/shared/alm/delivery/al-delivery-lifecycle.ts)):

- **`admitted`.** Over WS, the server's first receipt names the frozen audience it expects
  (`expectedRecipientPeerIds`, [`ALReceiptPayload`](../packages/shared/al-contracts/al-control.ts)).
  It ends the page's wait for its first hop; the handle is not done.
- **`complete`.** Every expected recipient confirmed, or answered that it is outside the audience.
  A member outside the audience did not take the message: it does not subscribe, or the server had
  already sent it a later message of the ordered stream ([limits](./rallar-alm-limits.md)). So do not
  take it that its application got the message. `lifecycle().evidence.outsideAudienceRecipientPeerIds`
  lists these members, so read it before you tell a user that everybody has the message.
  The handle reads `acknowledged`
  ([`compute-al-delivery-lifecycle.ts`](../packages/shared/alm/delivery/compute-al-delivery-lifecycle.ts),
  `isAcknowledged`).
- **`timed-out`.** The deadline passed first. The receipt names who did not confirm in
  `evidence.unconfirmedRecipientPeerIds`, and the handle reads `expired`, never `acknowledged`
  (`packages/tests/shared/services/ws-queue-box-client-receipt-tracking.test.ts`, "settles a
  timed-out aggregate at the message deadline, naming the missing recipient, and keeps its final
  snapshot"; the lane cell `missing-recipient-retry`).
- **`failed` with `failure.kind: 'receipt-exhausted'`.** The sender's own retries ran out, or a hop
  refused the message for good. It does not prove the message was not delivered: a receiving
  browser session holding it behind a lost message delivers it once it gives the lost one up, up to
  10.5 s after the gap opened, which can be after the sender's retries ran out (about 8 s at the
  defaults). Treat it as "may have been delivered"
  ([Receipts](./rallar-alm-limits.md#receipts)).
- **`rejected`.** A carrier, the server or a peer refused the send; `evidence.failure` or
  `evidence.relayRejection` names who and why.

A receipted send to chosen players (`recipientPeerIds`) none of whom is in the room reads `rejected`, `unauthorized`, as
one to a single named player (`peerId`) on `ws` does (D1433). Choose again from the room's current members, or send to the whole room.
The server does nothing with such a send, so a server program that listens to the topic does not get it.

`acknowledged` speaks for the members that were in the room when the message was admitted. A member
whose connection to the API was down then never gets the message, and the sender is not told. With nobody
else in the room a send to the whole room still reads `acknowledged`. On a hop-ordered track over `ws` the returning
application can be told `gave-up` for the range it missed; otherwise nothing tells it
([Carriers](./rallar-alm-limits.md#carriers), D1221, D1242). Read the current state again after every
reconnect: `rallar.ws.onLifecycle` delivers `close` when the connection drops and `open` when it is
back.
Wait for the room event `restored` (`rallar.rooms.onPresenceRestore`) before you send something that must arrive at once:
sent earlier, it can take about 9 to 12 s ([Delivery and repeats](./rallar-alm-limits.md#delivery-and-repeats), D1366).

`timed-out` does not prove the recipient lacks the message. A recipient whose ACK was lost still
has it, and a message whose publishing server stopped is not sent again and reads `timed-out` at
its deadline (WS server README, stated limits 2 and 7).

The first terminal settlement is kept. A settlement after a terminal state is counted in
`lateSettlementCount` and never reopens it. On a cluster the sender can read a terminal receipt
more than once; a repeated `complete`, or a `timed-out` after it, writes nothing and settles nothing
(`packages/tests/shared/services/ws-queue-box-client-receipt-tracking.test.ts`, "keeps the first
terminal settlement when a complete receipt is read twice and a timed-out receipt follows"; WS
server README, stated limit 16).

A unicast that names no room and asks `receiver` has a receipt of one since #997: `admitted` names
the addressee alone, and the receipt ends `complete` or `timed-out` (WS server README, stated limit
11). The limits page lists every receipt limit under [Receipts](./rallar-alm-limits.md#receipts).

## Choosing a carrier

A typed channel's `send` takes `rtc-with-ws-fallback` unless the send names another `strategy`
([`browser-typed-message-channels.ts`](../packages/shared-web/browser/messages/browser-typed-message-channels.ts),
`room`; [`BrowserRallarMessageSender.sendTyped`](../packages/shared-web/browser/messages/browser-rallar-message-sender.ts)).
`sendWs` and `sendRtc` pick one carrier, as do the lanes `messages.ws.send` and `messages.rtc.send`.

- **`ws`** goes through the server. Use it for a `world` broadcast, an exclusive claim, a send to the
  server, a payload that relays must not read, and wherever the server's own ordering or resend
  matters.
- **`rtc`** goes peer to peer over the room's overlay. Room peers that are not recipients can relay
  its bytes and read them ([Message Audiences](./rallar-api-reference.md#message-audiences)). Room
  audiences only.
- **`rtc-with-ws-fallback`** sends on RTC and moves the message to WS on a fallback trigger:
  `not-ready` three times in a row; at admission, no route, the sender's rate limit or open
  circuit, or a refusal `unsupported` or `congested`; the `not-yet-in-sync` budget spent; or the
  receipt spent (`resolveALDeliveryFallbackTrigger` and `isALDeliveryAdmissionFallbackVerdict` in
  [`resolve-al-delivery-fallback-trigger.ts`](../packages/shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts);
  the congestion paragraphs of [WS And RTC Messages](./rallar-api-reference.md#ws-and-rtc-messages)).
  A `world` send, an exclusive claim or a send to the server peer goes to WS at once, with no RTC
  leg. A send to the server peer goes so in its room or out of one, whatever its scope (`world` or
  `principal` too), under the checks `ws` applies (ruled 2026-12-09). The handle states a hand-over of an admitted message in `evidence.carrierFallback`.
  A message handed over after its admission goes to the recipients that have not confirmed. One that is stored,
  hop-ordered or on a granted topic goes to its whole audience
  ([A hand-over to WS](./rallar-api-reference.md#ws-and-rtc-messages); [D1440](decisions/alm/d1440.md)).

Some differences between carriers are by design. The maintainer ruled on 2026-11-27 that they are
confirmed as written, that a unit test or a documented limit may prove a cell the lane cannot
stage, and that a proof may stay `unproven` while it names what closes it and a test pins the
list. The [carrier matrix](../packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md)
states each such capability's outcome on each carrier with its proof, in
[`alm-carrier-matrix.ts`](../packages/shared-test/rallar-bb-test/conformance/alm/carrier-matrix/alm-carrier-matrix.ts):
31 capabilities, with no `unproven` proof (`UNPROVEN_CELLS` in
[`alm-carrier-matrix.test.ts`](../packages/tests/shared-test/alm-carrier-matrix.test.ts) is empty
since #1173). Among
the rows: an exclusive claim is decided by the WS server alone; `world` is refused on RTC; a send to
the server peer is refused on `rtc`; an RTC room audience over 256 sessions is refused on RTC;
relays can read an RTC payload; a reply travels WS. The limits page lists what each costs under
[Carriers](./rallar-alm-limits.md#carriers).

## Sending fast

A message is stored by default: the page and the server each keep it until it is delivered, which is what gives it its
receipt, its retries and its order. A button press in a game needs none of that. For such a message a send can say
`reliability: 'fast'`:

```ts
const jumps = rallar.messages.room<Jump>({
    roomRef,
    topicId: 'room.fast.game.jump',
    typeId: 'game.jump.v1',
    purpose: 'command',
    access: 'members'
});
await jumps.send({ height: 2 }, { reliability: 'fast', ttlMs: 1_000 });
```

The page writes it to its open WebSocket at once, and the server passes it straight on to the members of the room it
is for. No outbox and no server's inbox keeps it, nobody tries it again, and it may be lost. In local runs with a room
of 30 the server took 1 to 8 ms to pass one on in the median, against 30 to 65 ms for a stored one
([D1426](decisions/alm/d1426.md#d1426)). `best-effort` alone is no such level: it asks for no receipt, but its message still
passes the page's outbox and the server's inbox, where a fast one passes neither. Between two pages in Chromium that was 29
to 36 ms against 4 to 5 ms. Only the values of a `live` channel skip the server's inbox too, on every topic and without a
permission ([D1521](decisions/alm/d1521.md#d1521)). The recipient's page hands them on as they arrive as well, over WebSocket and RTC, so a
`live` listener too can be called again while an earlier call still runs ([D1527](decisions/alm/d1527.md#d1527)).

- **The topic's name allows it.** An app turns the level on for a topic it makes up by starting the id with `room.fast.` or
  `app.fast.`. That needs no setting and no restart ([D1522](decisions/alm/d1522.md#d1522)). The name says that any member may
  send on the topic without the server storing it; other sends go as on any topic: stored, but for `live` values. On a
  topic of another name that the server does not declare, the handle ends `rejected`, `unsupported`, before anything is sent.
- **A declaration decides over the name.** On a topic the server declares, also one with such a name, `allowsFast: true` is
  needed: in the operator's `roomScopedWsTopics`, or in a Rallar Server application's `ws.defineTopic`. It must be a
  `members` topic of a room with the fanout `live-only` ([Topic Policy](./rallar-api-reference.md#topic-policy)). An operator
  allows a topic of another name like this; the id starts with `app.` or `room.`:

  ```text
  RALLAR_ROOM_SCOPED_WS_TOPICS_JSON=[{"topicId":"app.game.jump","fanout":"live-only","allowsFast":true}]
  ```

- **The recipient checks the payload.** The server runs no `validate` on such a message, so read it as input that may be
  wrong.
- **Use it for** what is worth nothing a second later and does no harm when it is missing: a button press, an emote, a
  "is typing" sign. Give it a short `ttlMs`.
- **Do not use it for** a message that must arrive, a score, a chat line, a claim, or anything the recipient cannot
  do without. Do not use it for values that replace each other many times a second either, such as a position: that is a `live`
  channel or `rallar.realtime`. Fast messages count with a sender's others against
  [what one sender may send](./rallar-alm-limits.md#capacity), and the server refuses what comes beyond.
- **It asks for nothing more.** A send that also asks for a receipt, `orderingKey` or `seq`, storage, a claim or a
  replacement is refused, never sent with less than it asked for. It goes over WS under `ws`, `rtc-with-ws-fallback` and
  `ws-then-rtc`, and is refused under `rtc`.
- **The handle says that the page sent it,** not that it arrived: `transport-accepted`. With the socket closed it
  is `failed` with `no-route`, and with a socket that is behind it is `rejected`, `congested`. Nothing tells the sender what
  happens after that: not a loss, and not a refusal by the server either (the room, the rate limit, or a topic rule it added after the page
  connected), where the sender of a stored message is told of a refusal.
- **Who can send and get it** is up to 1 second old: somebody just removed from the room still can, and a member who just
  joined can miss a message to the whole room.
- **A message that is late is dropped,** not delivered late: at its `ttlMs`, and after one second at most while the server
  waits to read the room. Nobody is told.

The recipient listens with `onWs` as for any message. Its page gives the message to the listeners as it arrives, stores
nothing and shows a repeated copy once. A listener that is added later does not get it, and a listener that takes long
does not hold up the next message, so a new one can start while an older one still runs. A page loaded from a version before
this level never gets a fast message, until it is loaded again. All limits: [Carriers](./rallar-alm-limits.md#carriers).

## Ordering

A room send is unordered unless its channel declares edge order or the send names `orderingKey` or
`seq` (`RallarRtcSendInput` and `RallarWsSendInput` in
[`rallar-message-contracts.ts`](../packages/shared-web/browser/messages/rallar-message-contracts.ts)).
The two orders are different promises
([Edge Order](./rallar-api-reference.md#edge-order), its table "Edge order, hop order or neither"):

- **Edge order** (`order: 'edge'` on `messages.room(...)`, declared by both ends). The sender's page
  numbers each send and each receiving page sorts one sender page's messages in memory. Nothing on
  the way orders them. A missing message is waited for while it can still arrive, then skipped and
  reported to `onOrderGap`. A reload starts a new stream.
- **Hop order** (`orderingKey`, or `seq`). The sender numbers the track in the order its sends are
  admitted, not always the order of the calls: wait for one send's admission before you call the next
  when their order matters. It keeps the track's head in
  IndexedDB, the authority that fixes a copy's audience records what it sent each recipient, and
  each receiver delivers the track in sequence and asks for repair. A browser session that cannot
  get a missing message gives it up 7 to 10.5 s after the gap opened, delivers the rest in order and
  tells `rallar.messages.onOrderingTrackBreak` each skipped range with its reason; a copy refused past
  the repair window or the buffer caps reads `resync-required`, and the channel's
  `recovery.onResyncRequired` is called
  ([Ordering, Repair And Resynchronization](./rallar-api-reference.md#ordering-repair-and-resynchronization),
  where a table says what an app does for each reason).
  The track continues across a sender's reload.

  **Hop order over WebSocket can stop when a message is lost.** The WS server does not give a missing
  message up as a browser session does. If a send without a receipt never reaches it, it holds every
  later send of the track for as long as the sender keeps sending, each held message is lost when its
  lifetime ends (30 s by default), and nobody is told: in one run 145 messages were sent over 85 s and
  2 arrived. A `receiver` receipt helps in part: the sender is told about 8 s after the lost send and
  the track moves at its next send, but messages held until then can still expire, and the receiving
  app is not told. Edge order has no such hold; use it unless you need what only hop order gives. The
  maintainer ruled on 2026-12-22 "Keep the limit for 1.0 (Recommended)"
  ([D1173](decisions/alm/d962-onwards.md#d1173)).

  **An app that states its own `seq` can stop its stream without any loss.** A send past the rate below
  is refused at the call. If the app then sends its next `seq` over WebSocket instead of the refused one, the
  server waits for the skipped one as for a lost message: without a receipt 2 of 40 sends arrived, although
  17 or 18 were accepted, in 4 runs of 4. Send the refused message again with the same `seq` before any
  higher one, or name only the `orderingKey` and let the page number the sends
  ([D1241](decisions/alm/d962-onwards.md#d1241)).

  After a connection loss it can also lose almost everything the page sent meanwhile without a
  receipt, and what it sends afterwards, because the server admits only 2 such sends a second on a
  track: 42 of 45 sends at a 2 s outage, which leaves the page without a socket for about 15 s
  ([limits page](rallar-alm-limits.md#delivery-and-repeats)). Do not use hop order over WebSocket for anything that must
  survive an outage: send without order, ask a `receiver` receipt, and send again what is reported as failed
  ([D1220](decisions/alm/d962-onwards.md#d1220)). Give such messages an id of your own in the payload:
  one reported as failed may still arrive.

  Values that replace each other (`supersedenceKey`) leave their sequences behind on any hop-ordered
  track: the receiving app is told `gave-up` for replaced values it was never sent, and the newest
  value can wait about 7 s for them. A newer value whose lifetime ends first is
  lost. Send such values without an `orderingKey`; if they need one, let them live well over 10 s or, over `ws`, declare
  the topic `outbox`. An `orderingKey` of their own only keeps other messages from waiting with them.

One hop-ordered track keeps up at about 2 messages a second at +5 ms of database latency on
`main`. The maintainer ruled on 2026-11-29 that a hop-ordered track faster than that, sent from a
browser, is not a 1.0 mode: "State the ceiling in the limits page and refuse a faster ordered track
with a typed value; a fast ordered stream uses edge order." A browser session refuses a send past
2 a second, with a burst of 2, on one track: the handle ends `rejected` with
`{ kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' }` before any carrier attempt,
on every carrier. The send took no sequence, so it can be sent again once the track refills
([Ordering, Repair And Resynchronization](./rallar-api-reference.md#ordering-repair-and-resynchronization)).
Use edge order for a fast ordered stream. The ceiling and every ordering limit are under
[Ordering](./rallar-alm-limits.md#ordering).

A hop-ordered track is stored at its receivers (`local-inbox`) or not, never both: a receiver keeps
the two apart, so a mixed track would be heard out of order. The maintainer ruled on 2026-12-19,
"Refuse room sends (Recommended)": the page's first room send on a track fixes it as its copy goes
out, and a later room send of the page on the track whose `local-inbox` setting differs ends
`rejected` with `{ kind: 'refused', reason: 'unsupported' }` before any carrier attempt, having taken
no sequence. A mix the send's first offer already sees is refused before the track's rate is
charged; one that arises after the offer (storage failing or returning before the copy, or two first
sends offered together) is refused at the copy, still with no sequence, and the offer's charge
stands.
The page keeps this in memory for its whole life, since a receiver keeps its record of a track an
hour past its last copy; past 256 tracks the setting of the track sent on least recently is
forgotten. A reload or another tab of the session starts without it. A send counts as its copy is sent: a
first send that missing storage downgrades to memory fixes its track as unstored, one whose storage
returned after its offer fixes it as stored, and on a track fixed
as stored a send that storage would downgrade is refused the same way, naming the storage (ruled
2026-12-19, "Refuse that send"), so `onStorageUnavailable: 'volatile'` no longer covers ordered room
conversations that already sent stored messages. Two room channels of one room that differ in durability share the
room's default key when an RTC send states `seq` alone, so give one its own `orderingKey`. An
application that numbers its own sends outside a room is not checked; mixing there is a stated limit under
[Ordering](./rallar-alm-limits.md#ordering).

## Preview capabilities

These ship as preview, the first four by the ruling of 2026-11-27:

- granted topics and subscriptions (`access: 'granted'`, `subscribe(listener)`). One app uses them,
  [Rallar Stage](../apps/rallar-stage/README.md), with local evidence only: it is not deployed;
- signed receipts through relays;
- ordered subscription entry;
- `hop` and `subtree` receipts (`qos.ack` algorithms in
  [`ALAckAlgo`](../packages/shared/al-contracts/al-policy.ts));
- the `world` broadcast (`scope: 'world'`, over WS only), by the ruling of 2026-11-29 ("Preview,
  both (Recommended)"; the exclusive claim asked with it was made a 1.0 mode the same day). No game
  sends one;
- the durability tiers `local-outbox`, which stores the sender's copy before the send leaves, and
  `local-inbox`, which stores the receiver's copy too, by the rulings of 2026-12-22 ("Preview, find
  the cause (Recommended)", "Preview too (Recommended)"). No game uses either. Admitting such a send
  waits for a chain of IndexedDB results, and the page receives them only between its frames, so
  admission grows with the page's frame time. In Relic Hunters without a GPU, at about 0.4 s a frame,
  it took 6 to 12 s and the commands expired; with the scene not drawing, 9 to 136 ms (D1169). It has
  not been measured with a GPU. The conformance lane covers them in
  `delivery-reload`, `durable-takeover`, `durable-opt-in` (smoke) and `storage-unavailable`.

Each is promoted to 1.0 on its own, "when each has a consumer, hosted evidence and its open items
closed". On 2026-12-09 the maintainer adopted the publication contracts as `main` ships them
("Adopt as shipped (Recommended)"). Their scope is the ruling of 2026-11-27, as amended above: the 1.0
modes, and these capabilities as preview. Their default is `members` with no default grants: a room
session's `message<T>('name')` fills `access: 'members'`
([`room-session.ts`](../packages/shared-web/browser/rooms/room-session.ts)), a lane send names no
channel and is `members`
([`resolveBrowserChannelAccess`](../packages/shared-web/browser/messages/to-browser-message-send-defaults.ts)),
a typed channel states its `access` itself
([`rallar-message-contracts.ts`](../packages/shared-web/browser/messages/rallar-message-contracts.ts)),
any send on a granted topic still needs `publish`, whichever channel or lane it
leaves ([WS And RTC Messages](./rallar-api-reference.md#ws-and-rtc-messages)),
a topic is granted only when its id starts with `room.granted.` or the server declares it so
([D1515](decisions/alm/d1515.md#d1515)), and a room's creator holds a grant only
when it declares one
([Group Policy And State Routes](./rallar-api-reference.md#group-policy-and-state-routes)). Their
cutover is the [ALM upgrade rule](./rallar-alm-upgrade-rule.md): no release keeps a decoder for a
shape it changed, and nothing is migrated. Preview promises only what the limits page prints under
[Preview capabilities](./rallar-alm-limits.md#preview-capabilities). Nothing in the code marks
these capabilities as preview: no type, option, diagnostic or doc comment names one, and a preview
call takes the same API as a 1.0 call. The upgrade rule keeps no compatibility window for any mode,
1.0 or preview. Who may publish and read, and what a revoke changes, is under
[Trust and revocation](#trust-and-revocation).

## Trust and revocation

This section collects what the other documents state; each sentence names its source, and the
source wins where they differ. Granted topics and subscriptions are
[preview](#preview-capabilities).

**Who may publish.** On a `members` topic every active member of the room may publish; on a topic
whose id starts with `room.granted.`, or that the server declares `participation: 'granted'`, only a
principal its room grants `publish`, or a server producer the topic lists
([Group Policy And State Routes](./rallar-api-reference.md#group-policy-and-state-routes)). The WS
server refuses any other send `no-publish-grant` or `topic-not-granted`
([`compute-room-publication-admission.ts`](../packages/shared-server/rallar-system/websocket/room-publication/compute-room-publication-admission.ts)).
Over RTC every room send carries its origin's signature, and every hop verifies it before it
forwards or delivers; a hop whose room snapshot is as new as a granted frame and grants its
publisher no `publish` drops it `no-publish-grant`
([WS And RTC Messages](./rallar-api-reference.md#ws-and-rtc-messages);
[`compute-rtc-publication-admission.ts`](../packages/shared/multicast/publication/compute-rtc-publication-admission.ts)).

**Who may read, and what a relay sees.** A granted publication is delivered only to a session
whose principal holds `subscribe` and whose subscription is `active`
([WS And RTC Messages](./rallar-api-reference.md#ws-and-rtc-messages);
[`compute-rtc-publication-admission.ts`](../packages/shared/multicast/publication/compute-rtc-publication-admission.ts)).
Over RTC a relay needs only room membership to forward it, and a relay can read the payload bytes:
the signature proves who published, not that the payload is secret
([WS And RTC Messages](./rallar-api-reference.md#ws-and-rtc-messages): "The proof authenticates
the publisher, never the payload's confidentiality"). A topic that needs subscriber-only bytes stays
on `ws` ([Carriers](./rallar-alm-limits.md#carriers)), and encrypted publications are outside 1.0
([Outside 1.0](./rallar-alm-limits.md#outside-10)).

**Kept copies.** The WS server keeps a room message's copy for a recipient it cannot send to at once.
Before it sends a kept copy, it checks whether the recipient may read it: on a granted topic by its
grant and subscription, on any other by its membership of the room
([D1491](decisions/alm/d1491.md#d1491)). After a reconnect a page does not get the granted-topic
messages it missed while it was away, even when its grant still holds. On other room topics a member
still gets the copies the server kept.

**How fast a revoke takes effect.** A page reads that its `subscribe` was revoked at its next
subscription renewal, up to 20 s later, and until then its subscription reads `active`
([Preview capabilities](./rallar-alm-limits.md#preview-capabilities); the renewal every
`SESSION_HEARTBEAT_INTERVAL_MS` in
[`browser-topic-subscriptions.ts`](../packages/shared-web/browser/messages/topic-subscription/browser-topic-subscriptions.ts)).
A revoke of `publish` reaches an RTC hop with the room delta or heartbeat that carries it, which
the limits page states as 20 to 60 s ([Carriers](./rallar-alm-limits.md#carriers); matrix row
`revoked-publish-unknown-to-sender` in the
[carrier matrix](../packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md)).

**What a revoked or departed party can still cause.**

- A logged-out session's WebSocket stays open on a server process that does not get the notices
  between processes, and it can still receive and send. When several API processes share one
  PostgreSQL, run every one of them with `RALLAR_DB_PUBSUB=postgres`, which the `prod` and
  `prod-hardened` profiles set; never `disabled`
  ([Delivery and repeats](./rallar-alm-limits.md#delivery-and-repeats);
  [D1219](decisions/alm/d962-onwards.md#d1219)).
- An unsubscribe followed by a subscribe on one connection, before the earlier row's lease ends, is
  one subscription, so repair can send that session a message published in between
  ([Preview capabilities](./rallar-alm-limits.md#preview-capabilities); the row's key
  `(ref, sessionId, topicId)` in
  [`group-topic-subscription-write-descriptors.ts`](../packages/shared-server/rallar-system/group-state/persistence/subscription/group-topic-subscription-write-descriptors.ts)).
- A stored granted publication is re-sent over RTC only while its origin's cached snapshot still
  grants it `publish`; once that snapshot shows the revoke, its next repair, re-plan or dequeue ends
  the handle `rejected` with `no-publish-grant`, and nothing is handed to WS
  ([WS And RTC Messages](./rallar-api-reference.md#ws-and-rtc-messages);
  [`compute-rtc-repair-refusal.ts`](../packages/shared/multicast/publication/compute-rtc-repair-refusal.ts)).
- A copy a relay handed over while it was an authorized neighbour is delivered after that relay
  left the room or was removed; the copy carries its origin's signature, so the relay vouches only
  for when it handed it over ([Carriers](./rallar-alm-limits.md#carriers);
  [inbound README](../packages/shared/alm/inbound/README.md)).
- Over RTC a member that left a room refuses its own room send, a room unicast included, once its
  page read its departure from the answer of its own `rooms.leave`: `rejected`, `refused`
  `unauthorized`, no attempt, and the fallback strategy hands it to no carrier. The exception: an
  exclusive send, a `local-checkpoint` send that asks for a sequence and a send on a granted topic
  are refused `unsupported` before the departure is read, so the fallback strategy hands them to WS,
  whose server fences them. A send made before that answer, or by a page that departed by another
  path, still goes out, and its receivers fence it (D1104; [Carriers](./rallar-alm-limits.md#carriers);
  [Membership Fencing](./rallar-api-reference.md#membership-fencing)).

## Upgrades

A release may change the wire or a stored shape, and no release keeps a decoder for a shape it
changed. The [ALM upgrade rule](./rallar-alm-upgrade-rule.md) says how a release reaches an open
page, and the limits page lists what a version skew costs under
[Upgrade skew](./rallar-alm-limits.md#upgrade-skew).

## Source owners

- The envelope and its policy:
  [`al-contract.ts`](../packages/shared/al-contracts/al-contract.ts),
  [`al-policy.ts`](../packages/shared/al-contracts/al-policy.ts), and the purposes' defaults in
  [`resolve-al-channel-send-defaults.ts`](../packages/shared/al-contracts/resolve-al-channel-send-defaults.ts).
- The browser API: [`rallar-message-contracts.ts`](../packages/shared-web/browser/messages/rallar-message-contracts.ts),
  the typed channels in
  [`browser-typed-message-channels.ts`](../packages/shared-web/browser/messages/browser-typed-message-channels.ts),
  carrier choice in
  [`browser-rallar-message-sender.ts`](../packages/shared-web/browser/messages/browser-rallar-message-sender.ts),
  and edge order in [`messages/edge-order/`](../packages/shared-web/browser/messages/edge-order/).
  The map is [`packages/shared-web/browser/README.md`](../packages/shared-web/browser/README.md).
- A send's handle and its states:
  [`al-delivery-lifecycle.ts`](../packages/shared/alm/delivery/al-delivery-lifecycle.ts).
- Sending, retries, receipts at the origin and durable replay:
  [`packages/shared/alm/outbound/README.md`](../packages/shared/alm/outbound/README.md).
- Admission, dedup, ordering, repair and delivery to the application:
  [`packages/shared/alm/inbound/README.md`](../packages/shared/alm/inbound/README.md).
- The WS server, its receipts, receipt losses and live resend:
  [`packages/shared/services/ws-queue-box-server/README.md`](../packages/shared/services/ws-queue-box-server/README.md),
  and the shared count of confirmations in
  [`packages/shared/alm/receipt-record/README.md`](../packages/shared/alm/receipt-record/README.md).
- Server topics, handlers and proxy rules:
  [`rallar-server-ws-router.ts`](../packages/shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts).
- What differs by carrier, and its proofs:
  [`alm-carrier-matrix.md`](../packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md).
- What an operator watches: the [ALM operations runbook](./rallar-alm-operations-runbook.md).
