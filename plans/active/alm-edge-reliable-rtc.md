# Reliable RTC delivery owned by the two ends

A room message over RTC should be repaired and accounted for by the page that sent it and the pages
that receive it. Relays in between should only forward. Today a relay also keeps receipt state for
each message, and several stated limits exist because that state goes stale when players move.

This is a design with a trial in front of it. Nothing here is built or measured. The first slice
finds out whether the sender can carry the repair load. If it cannot, the plan stops there.

**Scope.** RTC room sends with a `receiver` receipt, `volatile` durability. It is a track after ALM
1.0 and changes none of the exit criteria in [the readiness plan](alm-v1-production-readiness.md).
WebSocket receipts stay as they are: the server is a good place to count there. The plan adds no
database write.

## What exists today

The accounting is already end to end, and retry is mostly driven by the origin:

| Part                           | Who does it today                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Audience                       | The origin freezes it once, at most 256 recipients on the wire.                                          |
| Confirmation                   | Each recipient signs its own ACK (D582), and the origin counts it.                                       |
| Retry                          | The origin, on its ACK timeout. A relay passes the retried copy to the children it still waits on (D25). |
| Memory of who still owes       | The origin, **and every relay**: up to six rows for a relayed volatile message.                          |
| Rules for a changed layout     | At the relay: new parents, late-placed children, former siblings and the 60 s sweep (D1126, D1161).      |
| Order between one page's sends | The two ends, for a channel with `order: 'edge'`. No relay takes part.                                   |

The relay rows are described in the
[inbound README](../../packages/shared/alm/inbound/README.md) and pinned by
`packages/tests/shared/multicast/rtc-relay-row-retention.test.ts`. Edge order is in
`packages/shared-web/browser/messages/edge-order/`.

So this plan does not add end-to-end accounting. It removes the relay's share of it.

### Evidence and limits

[#1267](https://github.com/intact-software-systems/ar-eye-hunter/pull/1267) measured today's
`receiver` receipt over plain `rtc`: 7 pages, 8 runs of 90 s, a join or leave about every 6.5 s,
in-memory API, nothing injected.

| Measurement                             |       Today |
| --------------------------------------- | ----------: |
| Message and recipient pairs             |       5,879 |
| Missed, two steps below a relay (D1215) | 10 (0.17 %) |
| Missed, every cause                     |          16 |
| RTC data frames for each message        |        4.56 |
| ACK frames for each message             |        8.61 |

Those runs say nothing about rooms above 7, about sender CPU or upload, or about hosted networks.
The scripts were not kept.

## The design

### What each part keeps

- **Sender, for each stream.** A stream id minted when the page starts the stream, the next position,
  each open message with its deadline and frozen audience, and which recipients have confirmed it.
- **Receiver, for each stream.** The position ranges it has received, above the lowest position the
  sender still has open, and the at-most-once record that already exists (`AtMostOnceRuns`). No
  second duplicate record.
- **Relay.** No receipt state. It keeps the short duplicate check it needs to forward a frame once.

A stream is one sender page and one room. The ledger is in memory only
([D1340](../../docs/decisions/alm/d962-onwards.md#d1340)).

### The rules

1. **An ACK states ranges, not one highest position.** Audiences differ from message to message and
   players join late, so a receiver cannot know whether a position it lacks was meant for it. It
   states what it has; the sender compares that with what the recipient owes.
2. **ACKs are combined.** A receiver answers for all it received since its last ACK, after a short
   delay, and one frame can answer several senders. Each ACK stays signed by its author.
3. **The sender states its lowest open position** on each frame, as an edge-order stamp does, so a
   receiver can forget everything below it.
4. **A resend is a new frame.** It has its own frame id, because a relay that forwarded the first one
   may drop a repeat. The stream and position identify the message, and only the receiver judges
   duplicates by them.
5. **A resend goes to the missing recipients only**, routed over the layout in force at that moment.
   It never moves the message's deadline.
6. **Every message ends.** At its deadline at the latest, the handle reads acknowledged, expired or
   failed, and names the recipients that did not confirm. "Acknowledged" keeps today's meaning: the
   receiver's ALM admitted it, not that the application handled it.
7. **The ledger is bounded** in messages and bytes for each session. A send past the bound is refused
   with an existing typed reason. Nothing is dropped silently.

### What an application gives up

- **The sender reloads.** Its unconfirmed messages are lost, and the page starts a new stream.
  Receivers drop the old stream's record after a time bound.
- **The receiver reloads.** Its record is gone, so a resend can reach the application again.
- **The sender leaves during a repair.** Nobody else completes the delivery.

### What it does not solve

- **The room limit.** The audience still travels in each message, so 257 sessions stays the most.
- **One ACK per message at low rates.** Combining saves only when a receiver gets several messages
  within one ACK delay. At one message a second it saves nothing.
- **A hostile relay.** It can still withhold frames and ACKs, as today. It cannot forge an ACK.
- **Repair load.** It moves to the sender. A relay lost near the sender costs its whole subtree a
  first copy at once, and the sender resends for all of it.

## Relation to other work

- **[Live delivery](live-delivery.md).** Its immediate send refuses receipts and retries (D1121), so
  this layer sits above it and never inside it. The immediate RTC send could carry these frames once
  it exists. That comes after slice 3 there. This plan does not wait for it.
- **[Adaptive ALM](alm-adaptiveness.md).** Its link estimate is the natural source for the resend
  timeout. The trial uses fixed figures, so that one thing changes at a time.
- **[Per-recipient fallback](alm-per-recipient-fallback.md).** A sender that knows who is missing can
  hand only those recipients to WS. Slice 2 designs this together with that plan's narrowing.

## First two slices

### 1. Trial: can the sender carry the repair?

Build the smallest form of the design as a trial on a branch. It is not merged as a mode.

It rides on RTC room sends with `ack: 'none'`, for which a relay already keeps no relay row
(inbound README, "A send that asks for no receipt leaves no relay row"):

- A data frame is such a send, with stream and position wrapped around the payload.
- A resend is a new send to a fixed list, the missing recipients, with the original deadline.
- An ACK is a send to a fixed list, the senders it answers. The publisher proof on every RTC room send
  signs it. This needs no new relay code. RTC unicast would not work, since it is never relayed.

Compare two arms: today's `receiver` receipt and the trial.

- **Workload.** The #1267 shape first: 7 pages, a join or leave about every 6.5 s. Then rooms of 15
  and 30, each at a low rate and at a rate where combining ACKs should pay.
- **Order.** Alternate the arms from round to round on the same machine.
- **Sample.** At least 20,000 pairs an arm for the 7-page room, about 27 runs at #1267's yield.
  Telling 0.17 % from 0.05 % needs about 9,400 independent pairs an arm (one-sided 5 %, power 80 %),
  and pairs of one message are not independent. #1267's 5,900 were too few.
- **Rates.** A page's own RTC sends are limited to 20 a second. In the trial, resends and ACKs count
  against it as ordinary sends. Record every refusal; a run with one is void for the comparison.
- **Placement.** Whether one machine holds 30 real pages without distorting the result is not
  established. Check it first. A hosted run needs its own authorization.

Record for each arm: missed pairs by cause, duplicates given to the application, time from send to
last receipt for repaired pairs, data and ACK frames and bytes for each message, and at the sender
its upload, CPU time, signatures made and signatures verified.

Write the pass marks into the pull request before the first counted run. Proposed:

| Question                             | Pass                                                                        |
| ------------------------------------ | --------------------------------------------------------------------------- |
| Does it miss fewer pairs at 7 pages? | Two-step misses drop, by the planned one-sided test at 5 %.                 |
| Does it lose anything new?           | Misses of every cause are no higher than today in every room size.          |
| Does it repair as fast?              | The 95th percentile of repair time is no higher than today.                 |
| Can the sender carry it at 30?       | Its peak upload and CPU time are at most 1.5 times today's.                 |
| Does combining ACKs pay?             | Fewer ACK frames for each message at the higher rate, no more at the lower. |

Done when the results are in the pull request, with the scripts kept there, and the maintainer has
ruled go, hybrid or stop.

**Hybrid**, if only the sender's load fails: the ends keep the accounting, and a relay keeps a small
cache of recent frames that it may use to answer a repair. Losing the cache costs speed, never
correctness.

### 2. Contract and cutover design

Only after a go. Settle, with the trial's figures:

- The wire form: the stream, position and lowest open position on a frame, and the ACK with ranges.
  This is a message-format change and follows the [upgrade rule](../../docs/rallar-alm-upgrade-rule.md).
- How a relay passes an ACK upstream without a row. A gap NACK on an unreceipted send already travels
  that way.
- Whether resends and ACKs are exempt from the own-send limit, as retransmissions and control
  hand-offs are today.
- One owner for positions, so that an edge-ordered channel does not carry two numberings.
- The questions below.

Done when each question is ruled and the change that replaces the relay's receipt state is planned as
its own slices.

## After that

The outcome, not yet split into slices: the RTC `receiver` receipt runs on the new ledger, and the
relay receipt rows, their widening and re-parenting rules, and the limits that describe them are
deleted in the same series. No second reliable mode is left beside it. The ALM conformance lane's
relay cells, the carrier matrix, the limits page and the developer guide change with it.

The decisions this would amend are D25, D582, D686, D1126, D1161, D1215 and D1218. They stand until
then.

## To be asked

Each when its slice has the evidence:

1. **Stored sends.** A `local-checkpoint` send keeps its message across a reload, and this ledger does
   not. Refuse the pair over RTC, or keep today's path for it? Keeping it means the relay's receipt
   code cannot be deleted.
2. **`group-leader` and hop order.** Does a `group-leader` receipt move to the ledger as an audience
   of one? Does hop order over RTC keep its own gap repair?
3. **`hop` and `subtree` receipts over RTC.** They are preview capabilities that report on hops. Are
   they removed with the relay rows?
4. **Go, hybrid or stop**, after slice 1.

## Validation

Slice 1 needs unit tests for the ledger's pure decisions (what a recipient owes, what an ACK closes,
when a message ends) before the browser runs, and the trial counts beside them. Later slices follow
red/green tests, the affected package type checks, and the ALM lane's full scope over all three
carriers. The pull request that completes or stops this plan deletes this file and keeps the
decisions in the record.
