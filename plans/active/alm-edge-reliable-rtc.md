# Reliable RTC delivery owned by the two ends

A room message over RTC should be repaired and accounted for by the page that sent it and the pages
that receive it. Relays in between should only forward, and at most lend a cached copy. Today a relay also keeps receipt state for
each message, and several stated limits exist because that state goes stale when players move.

This is a design with a trial in front of it. The trial is built and its [pilot](#pilot-results) has run: the two ends
did the job alone and the cache added little on one machine without network delay or loss. The pass marks are set, and an unreceipted send to a small part of a mesh
room now takes one path to each recipient, the one product change so far. The [counted runs](#counted-results) are done: the two ends
lost no sent pair, and pass the marks, one of them as the maintainer ruled it. Against Rallar's default carrier, which
lost nothing either, the [follow-up runs](#follow-up-runs) show a shorter tail and less traffic, on a good network. On a poor one the default is better
([third check](#2-contract-and-cutover-design)). A [cheaper fix](alm-edge-reliable-rtc-early-handover.md) removes the long tail too. Rooms of 2 to 200 or more have to work, and nothing is measured above 30.
This design is now one candidate in a [wider search](#the-search-for-the-best-way-proposed), of which step 1 is done.

**Scope.** RTC room sends with a `receiver` receipt, `volatile` or `local-checkpoint` (D1406). The trial covered `volatile` only. It changes none of the exit
criteria in [the readiness plan](alm-v1-production-readiness.md), and does not wait for ALM 1.0 (the maintainer, 2026-12-28).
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

The same trial had an arm B, in which a relay kept the last 10 s of messages and replayed them to a
member newly placed below it. It missed 3 of 5,974 pairs two steps below a relay, against 10 of
5,879 today, with about 6 % more ACK frames. The planned test did not show that drop to be real (one-sided
0.11). It is a hint in favour of the cache below, not evidence for it.

## The design

### What each part keeps

- **Sender, for each stream.** A stream id minted when the page starts the stream, the next position,
  each open message with its deadline and frozen audience, and which recipients have confirmed it.
- **Receiver, for each stream.** The position ranges it has received, above the lowest position the
  sender still has open, and the at-most-once record that already exists (`AtMostOnceRuns`). No
  second duplicate record.
- **Relay.** No receipt state. It keeps the short duplicate check it needs to forward a frame once,
  and may keep the optional cache described below.

A stream is one sender page and one room. The ledger is in memory only
([D1340](../../docs/decisions/alm/d962-onwards.md#d1340)).

### The rules

1. **A receiver states what it has, as ranges.** Audiences differ from message to message and
   players join late, so a receiver cannot know whether a position it lacks was meant for it. The
   sender compares the ranges with what the recipient owes. The same statement, sent to a neighbour,
   is a request to the cache.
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

### The optional cache

Any page may keep the room frames it recently received and lend them to a direct neighbour. This is
an optimisation. The rules above deliver without it, only later and at more cost to the sender.

**When a receiver asks.** It sends its ranges to its upstream neighbour in two cases:

- A gap appears in a stream and outlasts a short wait for reordering.
- It gets a new upstream neighbour. This is the case behind most of today's stated limits.

The neighbour sends the cached frames that the ranges do not cover and whose signed audience names
the requester. It sends each frame as it first came, so the sender's signature still proves it. A
receiver that relays forwards such a frame as it does any first copy, so a subtree refills itself.

| The cache may                                                         | The cache must never                                 |
| --------------------------------------------------------------------- | ---------------------------------------------------- |
| Keep recent frames, bounded in bytes, age and each frame's deadline   | Record who has confirmed a message                   |
| Answer a direct neighbour, at a bounded rate                          | Retry, or run a timer for a recipient                |
| Check that the requester may still receive the frame (room and grant) | Pass a miss upstream, or acknowledge for anyone else |
| Forget any frame at any time                                          | Be needed for a delivery to be correct               |

A miss is silent, and the sender's resend covers it. The sender's resend also covers a lost last
message, which shows the receiver no gap.

**The test that keeps it honest.** With the cache off, and with it evicting at random, every delivery
guarantee holds. Only repair time and load may differ.

**What it costs.**

- The cache and the sender can both repair one message. The receiver drops the repeat, and the
  sender's timeout has to leave the cache time to answer first.
- Memory on every page. As an example, 30 senders at 5 messages a second and 2 KB each are about
  3 MB for 10 s. It counts within the session's volatile bounds.

Today's in-memory store does not serve as the cache unchanged. It holds received messages, but a
sweep every 60 s releases the finished ones, so how long a message stays is a matter of chance.

**Not planned.** The sender does not order a relay to resend from its cache. That saves some upload,
and costs logic at the relay and a further delay on every miss.

### How the facade runs

**It reuses the page's event loop.** The ledger is one task on the page's shared `InboxOutboxEngine`
(`qboxEngine`), registered with `includeTask`. It tells the engine its earliest deadline with
`wakeAt`: the next resend, combined ACK, cache request or expiry. It has no timer of its own for a
message, a recipient or a stream. `ALOutboundPublicationStage` already works this way, with values
held in memory, no queue rows, and `dispose` at the end of the connect. The ledger follows it.

**It writes no queue row.** Its state is plain maps and position ranges, changed in the turn an ACK or
a frame arrives. A send or a resend still enters the RTC carrier, whose own admission is unchanged.

**A faster queue is not planned.** The in-memory queue box is not where the time goes. Measured on
2026-12-25 on a 4-core Linux container with Node 26, in the relay test fixture, as a rough guide only:

| Step                                                                   |          Time |
| ---------------------------------------------------------------------- | ------------: |
| Write one row to the in-memory queue box, with 0 to 4,096 rows waiting |      0.008 ms |
| Drain one empty row through `ALWorkLoop` (960 rows)                    |       0.54 ms |
| Open a message in a map and close it by 29 recipients                  |     0.0014 ms |
| Sign once, check once (ECDSA P-256)                                    | 0.07, 0.11 ms |
| CPU for a relay to receive and forward one message, `receiver` receipt |        ~12 ms |
| The same with `ack: 'none'`                                            |         ~9 ms |

The last two include the fixture's own work and spread widely (8 to 19 ms and 5 to 13 ms), so they
show the order of size and not the gain. In a CPU profile of them, queue box code and all it calls is 13 to
15 % of the time. Decoding, validation, planning and the outbound admission are most of the rest. So
the saving is in the rows and steps a message does not need, not in a faster store for them. Slice 1
profiles a real page before anything in the carrier path is changed.

### What an application gives up

- **The sender reloads.** The page starts a new stream, and its unconfirmed messages are lost unless they were sent with
  `local-checkpoint`. Such a message is saved, the ledger is not: after the reload the page sends it again to its whole audience, over the carrier the application asked for, and a receiver that has it must drop the repeat ([D1406](../../docs/decisions/alm/d962-onwards.md#d1406)).
  Receivers drop the old stream's record after a time bound.
- **The receiver reloads.** Its record is gone, so a resend can reach the application again.
- **The sender leaves during a repair.** Nobody else completes the delivery.

### What it does not solve

- **The room limit.** The audience still travels in each message, so 257 sessions stays the most.
- **One ACK per message at low rates.** Combining saves only when a receiver gets several messages
  within one ACK delay. At one message a second it saves nothing.
- **A hostile relay.** It can still withhold frames and ACKs, as today. It cannot forge an ACK.
- **Repair load.** It moves to the sender. A relay lost near the sender costs its whole subtree a
  first copy at once, and without the cache the sender resends for all of it.

## Relation to other work

- **[Live delivery](live-delivery.md).** Its immediate send refuses receipts and retries (D1121), so
  this layer sits above it and never inside it. The immediate RTC send could carry these frames once
  it exists. That comes after slice 3 there. This plan does not wait for it.
- **[Adaptive ALM](alm-adaptiveness.md).** Its link estimate is the natural source for the resend
  timeout. The trial uses fixed figures, so that one thing changes at a time.
- **[Per-recipient fallback](alm-per-recipient-fallback.md).** A sender that knows who is missing can
  hand only those recipients to WS. Slice 2 designs this together with that plan's narrowing.

## Pilot results

Run on 2026-12-25 on one 4-core Linux container: real browser pages and WebRTC, the real API in memory, nothing
injected, a closed tab or a join about every 6.5 s. Three rounds of 90 s for each arm and setting, 36 runs, none void.
The scripts are in `tests/playwright/alm/edge-reliable-rtc/`. These runs are a pilot and will not be counted.

### Missed pairs

| Setting                              | Pairs an arm | A missed | Of those never sent | Of those sent and lost | B missed | C missed |
| ------------------------------------ | -----------: | -------: | ------------------: | ---------------------: | -------: | -------: |
| 7 pages, 1 message a second each     |        7,500 |      145 |                  95 |            50 (0.67 %) |        0 |        0 |
| 7 pages, one every 0.4 s             |       18,800 |      341 |                 235 |           106 (0.57 %) |        0 |        0 |
| 15 pages, one every 2.5 s            |       19,000 |      214 |                 104 |           110 (0.58 %) |        0 |        0 |
| 30 pages kept a tree, one every 15 s |       14,400 |       56 |                   0 |            56 (0.39 %) |        0 |        0 |

- **Never sent** means that the carrier refused the message with `no-route` within milliseconds, the sender was told
  `failed`, and nothing tried again. No relay had it. B wins these only because its ledger resends, which a retry in
  today's path might also do. That retry was not tried. The fair figure for the relay's share is **sent and lost**.
- No arm stated a message acknowledged that a counted recipient had missed.
- With 10 % of the frames dropped on purpose at 7 pages, one run each: A missed 27 of 1,008 pairs, B 4 and C none, the
  cache then also forgetting half its frames.

### Load and repair

Means of the three runs. "Busiest" is the one page with the highest figure.

| Setting        | Arm | ACK frames a message | Data frames a message | Busiest upload | Busiest page's CPU | Signatures made, checked a message | Resends | Late arrivals: median |
| -------------- | --- | -------------------: | --------------------: | -------------: | -----------------: | ---------------------------------: | ------: | --------------------: |
| 7 pages, 1 s   | A   |                 13.8 |                   5.4 |        72 kB/s |               21 % |                          8.8, 11.9 |         |                2.05 s |
|                | B   |                  7.5 |                   5.5 |        73 kB/s |               15 % |                          3.3, 13.0 |     249 |                2.02 s |
|                | C   |                  7.1 |                   5.3 |        79 kB/s |               15 % |                          3.2, 12.4 |     180 |                2.01 s |
| 7 pages, 0.4 s | A   |                 13.2 |                   5.4 |       191 kB/s |               44 % |                          8.5, 11.8 |         |                2.05 s |
|                | B   |                  5.4 |                   5.5 |       200 kB/s |               27 % |                          2.1, 10.8 |     636 |                2.02 s |
|                | C   |                  5.5 |                   5.3 |       138 kB/s |               26 % |                          2.1, 10.8 |     420 |                2.01 s |
| 15 pages       | A   |                 44.6 |                  13.4 |       134 kB/s |               50 % |                         19.5, 27.9 |         |                2.08 s |
|                | B   |                 27.2 |                  13.6 |       140 kB/s |               35 % |                          6.7, 40.8 |     239 |                2.04 s |
|                | C   |                 27.2 |                  13.3 |       146 kB/s |               36 % |                          6.3, 40.5 |     162 |                2.03 s |
| 30 pages, tree | A   |                123.4 |                  28.6 |        79 kB/s |               62 % |                         40.1, 57.9 |         |                0.77 s |
|                | B   |                 94.6 |                  31.4 |        87 kB/s |               47 % |                        19.3, 122.1 |     189 |                0.72 s |
|                | C   |                 92.8 |                  28.6 |        86 kB/s |               45 % |                        19.4, 121.3 |     107 |                0.69 s |

- Resends are the sum of the three runs; A's are not counted by the trial.
- At 30 pages the machine was 67 to 83 % busy, and many arrivals were late from load alone. Read those times with care.
  One machine does not hold 30 pages at one message a second each.
- **Whether the cache pays on a real network is open.** The pilot had no network delay and, but for one round, no added loss,
  which is the case where a cache next door helps least. It was also judged by the median alone. One round lost 10 % of the
  frames: B missed 4 of 1,008 pairs, C none, with the same median. That is too little to decide. Three rounds at 30 pages on a stalling machine
  favour it: 928 late pairs against 1,558, 95th percentile 1.16 s against 2.03 s. With delay the sender's timer has to grow with the whole
  path and a request to a neighbour with one hop only, so the gain should grow with room and latency. Against that, a room's
  RTC channel resends lost packets itself on each hop, so packet loss arrives as delay, and the cache helps only with frames that were
  refused or lost with a link. None of this is measured. The cache stays in the plan until B and C are compared on a delayed, lossy network.
- The check on impaired networks has since measured it: see [slice 2](#2-contract-and-cutover-design).
- **In the pilot the cache paid little.** It saved 28 to 43 % of the resends, but at 7 and 15 pages the median repair stayed
  at 2 s, the sender's first resend. 43 to 72 % of its requests found nothing to lend.
- **The trial's cache does not carry the sender's proof.** A lent frame is wrapped in the lender's own message, which
  the design does not allow. The traffic is as designed, the security is not.

### CPU profiles

One separate run of each arm without churn; CPU time for each message of the room.

| Pages, page       |      A |      B |      C |
| ----------------- | -----: | -----: | -----: |
| 7, busiest relay  |  36 ms |  20 ms |  18 ms |
| 7, a leaf         |  18 ms |  12 ms |  11 ms |
| 15, busiest relay | 117 ms | 100 ms |  78 ms |
| 30, busiest relay | 250 ms | 299 ms | 285 ms |

The 30-page profile does not agree with the pilot's own CPU figures, where B was lower, so nothing is concluded there.
Queue box code and what it calls is 14 to 22 % in every arm. Decoding, validation and the outbound admission are the
larger part. That confirms that a faster queue is not the first thing to build.

### Two problems found

**A mesh floods.** From 16 sessions the server plans a mesh by default. A relay keeps each neighbour that has any route
to a recipient (`resolve-al-owned-child-peer-ids.ts`), and in a mesh that is nearly all of them, so a confirmation
for one sender crosses the whole room. One message in an idle room of 30:

| Layout            | A: data, ACK frames |           B: data, ACK frames |
| ----------------- | ------------------: | ----------------------------: |
| Tree              |             29, 105 |                       29, 129 |
| Mesh, the default |             75, 254 | 213, 2,340 (with two resends) |

With a message from each page every 10 s, the 30-page mesh under B used the whole machine and missed 80 of 3,053 pairs.
The pilot's 30 pages were therefore kept a tree. The ways out:

1. Send a narrow audience along one shortest path. A relay change, small in idea. It gives up the mesh's spare paths for
   those frames, and the resend covers a loss.
2. Send a confirmation back along the path its message came by. It needs relay state or a path in the frame, and the
   path may be gone.
3. Keep reliable rooms a tree. No new code, but a lost relay then costs its subtree more often.

The maintainer chose the first on 2026-12-25 ([D1370](../../docs/decisions/alm/d962-onwards.md#d1370)), and it is built:
an unreceipted send to fewer than half of the room takes one shortest path to each recipient. The 30-page mesh with it:

| One message in an idle room      | Data frames | ACK frames |
| -------------------------------- | ----------: | ---------: |
| B before, run again the same day |         266 |      2,649 |
| B with the path                  |          64 |         72 |
| A                                |          70 |        242 |

| A message from each page every 45 s, two runs an arm, with joins and leaves |          A |          B |
| --------------------------------------------------------------------------- | ---------: | ---------: |
| Pairs                                                                       |      3,301 |      3,303 |
| Missed                                                                      |          4 |          0 |
| Data frames for each message                                                |       66.5 |       71.0 |
| ACK frames for each message                                                 |      270.9 |       81.1 |
| Busiest page's upload, bytes a second                                       |     22,692 |     12,808 |
| Pairs later than 500 ms                                                     |      9.2 % |      0.6 % |
| 95th percentile of those late pairs, by run                                 | 1.0, 1.2 s | 2.0, 2.1 s |

These runs are few and are not counted. B's few late pairs waited for its resend, which starts later than A's. One
machine does not carry the 30-page mesh at one message every 15 s: its processors were full in both arms, A missed 1,258
of 4,436 pairs and B 221 of 4,639, and nothing about the design can be read from that. Counted runs at 30 pages need a
rate of about one every 45 s, or a hosted run.

It costs a spare. A resend takes the same path unless a page on the way knows of a closed link, so it can meet the same
dead end, and a resend to one recipient always does. In a simulation of the routing alone, on recorded layouts of 16 pages with each link closed
in turn, 226 of 264,480 sends to one recipient were missed; with every way used, none. A confirmation to one
sender is such a send, so its message would end `failed`. The [limits page](../../docs/rallar-alm-limits.md) states it.
Slice 2 has to give a resend another way.

**The shared engine can hold the ledger back.** A pass of `InboxOutboxEngine` ends only when every task has answered
whether it has work, and a deadline that falls due meanwhile waits for the next pass. In the 30-page rooms the ALM
inbound tasks' answers waited 1 to 2 s for IndexedDB reads, and the ledger ran late with them. In 6 further runs the
longest delay was 0.8 to 8.5 s; the 8.5 s case itself was not traced. At 7 and 15 pages messages ended within
0.2 s of their time. The cost is a wrong bad report: in one pilot run 13 messages read `failed` though every
recipient had them. Thirty pages sharing one browser's storage make this worse than one page on a player's machine
would, by an amount not measured. The ledger should stay on the shared engine, and the engine should start a due
in-memory task while another task's answer is outstanding. Slice 2 designs that.

## First two slices

### 1. Trial: do the two ends suffice, and does the cache pay?

Build the smallest form of the design as a trial on a branch. It is not merged as a mode.

It rides on RTC room sends with `ack: 'none'`, for which a relay already keeps no relay row
(inbound README, "A send that asks for no receipt leaves no relay row"):

- A data frame is such a send, with stream and position wrapped around the payload.
- A resend is a new send to a fixed list, the missing recipients, with the original deadline.
- An ACK is a send to a fixed list, the senders it answers. The publisher proof on every RTC room send
  signs it. This needs no new relay code, so arm B needs none. RTC unicast would not work, since it is never relayed.

Compare three arms:

- **A, today:** the `receiver` receipt.
- **B, ends only:** the design without the cache.
- **C, ends and cache:** the same with the cache. It needs a little new code at the relay: the bounded
  store and the answer to a neighbour. The request itself goes over the direct link.

B is built and correct before C is started, so the cache cannot hide a fault in it.

- **Workload.** The #1267 shape first: 7 pages, a join or leave about every 6.5 s. Then rooms of 15
  and 30, each at a low rate and at a rate where combining ACKs should pay.
- **Order.** Rotate the arms from round to round on the same machine.
- **Sample.** At least 20,000 pairs an arm for the 7-page room, about 27 runs at #1267's yield.
  Telling 0.17 % from 0.05 % needs about 9,400 independent pairs an arm (one-sided 5 %, power 80 %),
  and pairs of one message are not independent. #1267's 5,900 were too few.
- **Rates.** A page's own RTC sends are limited to 20 a second. In the trial, resends and ACKs count
  against it as ordinary sends. Record every refusal. A run with a rate or congestion refusal is void for the comparison. A `no-route`
  refusal is not: a send that names someone who just left gets one.
- **Placement.** Whether one machine holds 30 real pages without distorting the result is not
  established. Check it first. A hosted run needs its own authorization.

Record for each arm: missed pairs by cause, duplicates given to the application, time from send to
last receipt for repaired pairs, data and ACK frames and bytes for each message, and at the sender
its upload, CPU time, signatures made and signatures verified, with one CPU profile of a sender and of
a relay in each room size. For C also record requests, hits,
misses, cache bytes, and messages repaired by both the cache and the sender.

**The pass marks were set after the pilot.** Marks chosen after the final result would prove little, so the trial has
two stages:

1. **Pilot.** All three arms, a few runs each in every room size. It shows the spread, the sender's
   real load and whether the setup holds. The marks were then discussed and set.
2. **Counted runs.** New runs of A and B, judged by those marks. Pilot runs are not counted.

One thing is not open: B has to be correct without the cache.

The maintainer accepted these marks on 2026-12-25, after the pilot
([D1370](../../docs/decisions/alm/d962-onwards.md#d1370)). C is left out of the counted runs: it would fail its own mark
of a 30 % faster median repair at 15 pages.

**How the counted runs are judged**, written before the first of them:

- Each run lasts 90 s, with a join or a leave about every 6.5 s. A and B of one round share a seed, and their order
  turns from round to round. The seeds are new, not the pilot's.

  | Pages | One message a page every | Rounds | Layout            |
  | ----: | -----------------------: | -----: | ----------------- |
  |     7 |                      1 s |      8 | Tree              |
  |     7 |                    0.4 s |      4 | Tree              |
  |    15 |                    2.5 s |      4 | Tree              |
  |    30 |                     45 s |      8 | Mesh, the default |

- A round is void, both arms, when either had a rate or congestion refusal or a host busier than 90 %. Void rounds are
  listed, and replaced with new seeds if a 7-page arm would fall below 20,000 pairs.
- The counted runs were started once on 2026-12-25 and stopped after two rounds at 7 pages, because the path rule had a
  fault: right after a member left, a relay followed only the replaced layout, and messages everyone had were told
  `failed`. The rule was corrected and the same seeds then showed none. The two rounds had 33 pairs sent and lost of 5,013
  under A and none of 5,009 under B. They do not count, and all counted rounds use seeds not seen before.
- A wrong bad report is a message told `failed` though every recipient had it and stayed until then, as in the pilot's
  figure of 13. A message whose recipient had it but closed the tab before it confirmed is reported apart: B waits up to
  250 ms to combine confirmations, so it has more of these than A.
- The one-sided test takes the round as its unit, since pairs of one message, and messages of one run, are not
  independent: an exact sign-flip test on A's rate minus B's, over all 7-page rounds.
- Repair time is the 95th percentile of the pairs later than 500 ms, pooled over a setting's runs.
- Load at 30 is the busiest page's upload and the busiest page's CPU share, each the mean over the runs.
- Every upload rate in this plan is up to an eighth too high, in all arms alike: it counted the bytes of the drain but not its time. The judge is repaired, so it prints lower rates for the same runs.

For B against A:

| Question                             | B passes when                                                                                     |
| ------------------------------------ | ------------------------------------------------------------------------------------------------- |
| Does it miss fewer pairs at 7 pages? | Pairs sent and lost drop, by the planned one-sided test at 5 %.                                   |
| Does it lose anything new?           | Pairs sent and lost are no more than A's in every room size. Pairs never sent are reported apart. |
| Does it report truthfully?           | Messages told `failed` though every recipient had them are no more than A's.                      |
| Does it repair as fast?              | The 95th percentile of repair time is no higher than A's.                                         |
| Can the sender carry it at 30?       | Its peak upload and CPU time are at most 1.25 times A's.                                          |
| Does combining ACKs pay?             | Fewer ACK frames for each message at the higher rate, no more at the lower.                       |

The first three are correctness marks. For C against B, kept for the case that C is counted after all:

| Question              | C passes when                                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------- |
| Is it still correct?  | It misses no more than B, also in a run where the cache evicts at random.                          |
| Does the cache pay?   | At 15 or 30 pages, median repair time or the sender's peak upload is at least 30 % lower than B's. |
| Is the overlap small? | RTC data frames for each message are at most 5 % above B's.                                        |

#### Counted results

Run on 2026-12-25 at commit `919e78dd5`, on the pilot's machine: 24 rounds, 48 runs, nothing else running. Five
rounds are void because the machine was busier than 90 % under A: one at 15 pages, four at 30. The 19 others, each figure as A / B:

| Figure                                             | 7 pages, 1 s    | 7 pages, 0.4 s  | 15 pages        | 30 pages, mesh |
| -------------------------------------------------- | --------------- | --------------- | --------------- | -------------- |
| Rounds counted                                     | 8               | 4               | 3               | 4              |
| Pairs                                              | 20,003 / 20,049 | 25,057 / 25,086 | 18,890 / 18,920 | 6,315 / 6,387  |
| Sent and lost                                      | 105 / 0         | 133 / 0         | 110 / 0         | 8 / 0          |
| Never sent                                         | 235 / 0         | 275 / 0         | 65 / 0          | 0 / 0          |
| Told `failed`, all had it and stayed               | 0 / 0           | 0 / 0           | 0 / 0           | 4 / 0          |
| Told `failed`, all had it, one left before the end | 0 / 59          | 0 / 38          | 3 / 16          | 14 / 1         |
| Repair time, 95th percentile                       | 2.30 / 2.07 s   | 2.54 / 2.10 s   | 2.37 / 2.23 s   | 3.54 / 1.11 s  |
| ACK frames a message                               | 13.5 / 7.3      | 13.1 / 5.4      | 45.8 / 25.3     | 316 / 82       |
| Data frames a message                              | 5.4 / 5.5       | 5.4 / 5.5       | 13.4 / 13.6     | 75 / 71        |
| Busiest upload, kB/s                               | 77 / 79         | 196 / 181       | 132 / 132       | 22 / 14        |
| Busiest page's CPU                                 | 30 / 23 %       | 74 / 44 %       | 69 / 47 %       | 66 / 30 %      |

| Mark                                 | Result                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------- |
| Does it miss fewer pairs at 7 pages? | Pass. B was lower in all 12 rounds, p = 1 in 4,096.                                      |
| Does it lose anything new?           | Pass. B lost no sent pair in any size.                                                   |
| Does it report truthfully?           | Pass as applied, 0 against 4. **Fail as the mark is worded**, 114 against 21. See below. |
| Does it repair as fast?              | Pass in every setting.                                                                   |
| Can the sender carry it at 30?       | Pass. Upload 0.65 and CPU 0.46 times A's.                                                |
| Does combining ACKs pay?             | Pass. Fewer frames at both rates.                                                        |

- The void rounds do not favour B. With them B still lost none of 83,115 pairs, and A's sent and lost at 15 and 30 pages
  rise to 1,178 and 107, which is a full machine rather than a fault of the design.
- **B's own weakness is the player who leaves.** A recipient takes the message, closes the tab before its confirmation
  went out, and the sender reads `failed` 9 s later. In 127 of the 128 such messages, void rounds included, the recipient
  left within the 250 ms that B waits to combine confirmations. The statement is that this
  recipient did not confirm, which is true, but the message was delivered. The narrower reading of the mark was written
  after the stopped rounds had shown this, so the maintainer was asked. Slice 2 can shorten
  the wait or end a message by naming who left; the follow-up runs tried the first.
- The runs predate the merge of `main` that brought D1352 (a page's own sends over a replaced layout), which could lower
  A's losses. The follow-up runs measured both with it.
- One machine, no real network between the pages, and four counted rounds at 30 pages: the 30-page figures are the
  weakest.
- **Which reading holds.** The maintainer ruled that a recipient who left is counted apart, so the mark passes ([D1406](../../docs/decisions/alm/d962-onwards.md#d1406)).
  Slice 2 has to report such a message as what it is, not as a plain failure.
- **A here is RTC alone, not Rallar's default.** An application that names no carrier gets the WebSocket as a fallback, and
  #1267 missed no pair that way, at the price of repairs 8 to 9.6 s late. So these losses are not what most
  senders see today. The follow-up runs below compare with the default.
- **The trial compares two whole designs, not one change.** B also retries a refused message, sends a resend as a new
  frame to the missing recipients only, combines confirmations, and sends them by D1370's one path. Most of what A lost at 7 pages (about 7 of 10 pairs)
  was to a recipient that had just joined. A resend in a new frame inside today's path might repair much of that. It was not tried.
- "Upload" and "CPU" are the busiest page's average over its stay. The burst a sender carries when a relay near it is
  lost was not measured.
- At 30 pages the repair time is mostly a full machine under A, not repair: few of B's late pairs waited for a resend.
- **Larger groups are not shown.** At 30 pages the room had about 0.7 messages a second in all. ACK frames for each pair
  grow more slowly under B, 1.2, 1.8 and 2.8 at 7, 15 and 30 pages against 2.2, 3.3 and 10.9, which is a direction and
  no proof.
- The sender hears later that all is well: at 7 pages the median is about 0.3 s under B and 0.1 s under A, because of the
  250 ms wait. The ledger again ran late on the shared engine, by up to 2.1 s at 15 pages and 4.2 s at 30.

#### Follow-up runs

A review of slice 1 found two gaps in the counted runs. Arm A was RTC alone, while Rallar's default for a room send is RTC with
the WebSocket as its fallback, for which #1267 missed no pair and paid in lateness. And both arms ran before the merge of
`main` with D1352. Written down before these runs start, on the merged code and with new seeds:

- Arms: A, **F** (A over the default carrier) and B. 7 pages at 1 s, six rounds; the 30-page mesh at 45 s, two rounds.
- B alone with a confirmation wait of 50 ms in place of 250 ms: 7 pages at 1 s and at 0.4 s, four and two rounds.
- A message handed to the WebSocket ends after 30 s as `expired`, not after 8 s as `failed`. The figures count both as told undelivered, and
  the pages are read 32 s after the last send, in every arm. WebSocket traffic is counted apart, before compression.
- They answer three questions and move no mark: does B still lose nothing on the merged code; what does B gain over F
  in repair time, traffic and CPU; and does a shorter wait remove the wrong `failed` for a player who left, at what cost
  in ACK frames.

Results, run on 2026-12-25 at commit `d199fcd01`, no round void for a rate or congestion refusal. One of the two 30-page rounds is void, the machine 95 %
busy under F, so 30 pages have one round and are only a hint.

| Figure                                     | 7 pages: A |           F |         B | 30 pages: A |          F |        B |
| ------------------------------------------ | ---------: | ----------: | --------: | ----------: | ---------: | -------: |
| Pairs                                      |     15,063 |      15,061 |    15,073 |       1,580 |      1,578 |    1,579 |
| Sent and lost; never sent                  |    74; 175 |        0; 0 |      0; 0 |        3; 0 |       0; 0 |     0; 0 |
| Told undelivered, all had it, one left     |          0 |          46 |        34 |           0 |          3 |        1 |
| Pairs later than 0.5 s; than 3 s; than 7 s |  260; 6; 0 | 308; 80; 71 | 483; 0; 0 |   260; 0; 0 | 432; 13; 4 | 11; 0; 0 |
| Slowest pair                               |      6.1 s |       8.4 s |     2.1 s |       2.0 s |      9.9 s |    2.0 s |
| Repair time, 95th percentile               |     2.22 s |      8.14 s |    2.08 s |      1.33 s |     2.31 s |   2.03 s |
| RTC ACK frames a message                   |       13.5 |        13.1 |       7.4 |         277 |        294 |       80 |
| RTC bytes a message                        |     27,867 |      27,282 |    24,119 |     574,599 |    597,606 |  342,980 |
| Busiest page's CPU                         |       28 % |        29 % |      22 % |        53 % |       55 % |     26 % |
| Median time to `acknowledged`              |      70 ms |       69 ms |    305 ms |             |            |          |

- **Loss does not separate B from the default.** Neither lost a pair, on the merged code. A still loses pairs with D1352.
- **What B gains over the default** is the long tail (no pair later than 2.2 s, where F had 71 of 15,061 later than 7 s), 44 % fewer ACK
  frames and 12 % fewer bytes at 7 pages, less CPU, and no use of the server for the data.
- **What B is worse at.** More pairs are late at all, 3.2 % against 2.0 %: a message the carrier refuses goes to the server at once under F,
  and waits 2 s for B's first resend. And the sender hears of success later.
- **A 50 ms wait makes the wrong report about a leaver much rarer, at a cost.** On the same four seeds it fell from 34 to 2, by run 4, 10, 7, 13
  against 0, 2, 0, 0, which is few departures. Two rounds at 0.4 s had 9. The 11 that remain left within 30 ms of the
  arrival. The gains below were not measured together with the 250 ms ones above, so they must not be added up:

  | Seeds 40 to 43, 7 pages       | B, 250 ms | B, 50 ms |      F |
  | ----------------------------- | --------: | -------: | -----: |
  | RTC ACK frames a message      |       7.3 |      9.6 |   12.7 |
  | RTC bytes a message           |    23,914 |   26,121 | 26,827 |
  | Busiest page's CPU            |      22 % |     28 % |   28 % |
  | Median time to `acknowledged` |    0.30 s |   0.11 s | 0.06 s |

  With 50 ms the CPU gain over F is gone and the byte gain is 3 %. The machine was a little busier in those runs.
- F's wrong reports differ in kind. Its leavers had the message 4 to 5 s before they left, B's under 0.25 s. Why F did not hear
  from them was not traced.
- F's count of wrong reports was corrected after the runs: a message whose deadline passes is stated `expired` only when its handle is
  read, and the trial did not read it. 18 such messages at 7 pages, 10 of them with every recipient reached, are
  counted here as expired from their send time.
- F also moved 386 bytes sent and 531 received a message over the WebSocket at 7 pages, 3,396 and 7,091 at 30.
- Not run: a link that stays closed, so the dead end of a repeated resend is known from the simulation only.

What would follow from the results:

| B's correctness marks | B's speed and load marks | C      | Outcome                                                    |
| --------------------- | ------------------------ | ------ | ---------------------------------------------------------- |
| Fail                  | Any                      | Any    | Stop, or change the design. The cache is no remedy.        |
| Pass                  | Pass                     | Fails  | Go without the cache.                                      |
| Pass                  | Pass                     | Passes | Go with the cache.                                         |
| Pass                  | Fail                     | Passes | Go with the cache only if C meets the marks that B failed. |
| Pass                  | Fail                     | Fails  | Stop.                                                      |

Done when the results are in the pull request, with the scripts kept there, and the maintainer has
ruled.

### 2. Contract and cutover design

Two checks come first ([D1407](../../docs/decisions/alm/d962-onwards.md#d1407)), and neither builds new delivery code: item 1 below,
from the code as it is, and the run of item 4 with a link that stays closed, in a real browser room. If the relay's receipt code
has to stay, the advice is to stop this plan. If both turn out well, the design is next compared with a smaller change, an improved
resend in today's path.

**First check, done: the relay's receipt code can go, on conditions** ([result](alm-edge-reliable-rtc-relay-code-check.md)).

- `receiver`, `group-leader` and `subtree` share one stored row, so the three have to leave it together. `group-leader` is live in AR Eye Hunter; it
  would run on the ledger as an audience of one. No application asks for `subtree` or `hop`.
- About 2,000 lines of about 50,000 go, with four stored rows. That is a simpler relay, not a simpler ALM.
- The ledger must also give what this plan had not listed: the `no-leader` answer, "not subscribed" apart from "missing", the ends that edge
  order reads, and `superseded`. Whether it can was not shown.
- **Today's 8 s are four waits of 2 s.** In the main case the resends between them cannot help, as a relay whose row is complete forwards nothing.
  Handing over to the server after one resend would end RTC's part at 4 s. It looks small. It was compared with this plan ([result](alm-edge-reliable-rtc-early-handover.md), [D1409](../../docs/decisions/alm/d962-onwards.md#d1409)):
  "undecided" by the marks set beforehand. It takes 29 added lines in 2 product files. On the good network no pair took longer than 5.4 s, against 8.5 s at 7 pages and 17.5 s at 15 today; the ends alone stay under 3 s.
  On the bad networks it was the best of the three. It lowers no traffic: in a mesh of 30 the ends alone send 71 % fewer ACK frames and 42 % fewer RTC bytes than today, with half the CPU on the busiest page (4 rounds).

**No recommendation stands.** Claude recommended on 2026-12-26 to ship the cheaper fix and park this design, as rooms of 30 looked like a case for later. The maintainer answered that rooms of 2 to 200
or more matter, that the comparison has to be fair, and that this design is one candidate among others ([D1380](../../docs/decisions/alm/d962-onwards.md#d1380)). See [The search for the best way](#the-search-for-the-best-way-proposed).

**Second check, done: a link that stays closed does defeat a resend in a real mesh room** ([result](alm-edge-reliable-rtc-closed-link-check.md)).

- With one badly placed link closed, the watched pair lost its messages for the whole 50 s in 15 of 15 runs of 16 pages, and for 180 s in two longer
  runs. The server does not plan a mesh anew for one dead link (D1324), so nothing ends it. The link was chosen for its effect: one closed link, any one, cuts 0.38 % of the pairs.
- The new design lost no data to it, but told 46 of 400 messages `failed` that everyone had, because their confirmations died. Today's paths told none.
- Most of these dead ends, 778 of 1,004 calculated, are a fault in D1370's rule: a page that a detour reached takes the copy for one on its
  normal path. It is corrected (D1370), and 226 remain. The rest needs repeats that go every way, which slice 2 item 4 has to build and prove.
- Proved in browser rooms of 16, seeds 200 to 204, `ends-only`, a link closed for 50 s that the old rule had a dead end behind and the new rule
  does not: the watched pair lost 0 of 3,973 messages in five runs of the final code, where each run before lost all of the 50 s. False `failed` fell from 46 to 5 of 400. All 5 are of the one room with a dead end left, and of the one sender that the calculation names.
- A link that dies in silence is noticed after 6.0 to 7.6 s, later than the ledger's last resend at 6 s. That resend has to move to about 8 s.

**Third check, done: on a bad network Rallar's default is better than the ends alone, and the cache does not change that** ([result](alm-edge-reliable-rtc-cache-network-check.md),
[D1408](../../docs/decisions/alm/d962-onwards.md#d1408)).

| Network, 7 pages | Missed, default / ends alone | 99th percentile | Slowest         |
| ---------------- | ---------------------------: | --------------- | --------------- |
| Good             |                        0 / 0 | 2.1 / 1.0 s     | 8.6 / 2.1 s     |
| Mobile-like      |                        0 / 0 | 5.2 / 5.1 s     | 9.0 / 9.9 s     |
| Poor             |              0 / 27 of 3,279 | 12.3 / 27.8 s   | 14.0 s / missed |

- **So the faster delivery of the follow-up runs holds on a good network only.** The ends alone were worse than the default in all six rounds on the poor one. They still
  send 13 to 26 % fewer RTC bytes.
- **The default goes round a clogged link over the server, and the trial's ledger has no such way.** With a ledger that may use the server for the missing recipients, slice 2 item 3, this was not
  measured. That item is therefore no refinement: without it the design must not replace the default. A trace of 21 missed pairs found mixed causes: relays that left, frames lost on a link, and
  a single resend that in 7 pairs never left the sender. So a resend that the carrier refuses has to be tried again soon, which the trial's ledger does not do. The trial's server path loses no packet, which favours the default.
- **A fixed resend time does harm.** 2 s in place of 4 s gave 34 missed pairs in place of none on the mobile-like network, and 8 s in place of 15 s gave 136 against 23 on the poor one. The time has to follow the
  measured round trip. That was not tried.
- **The cache is not shown to pay in any of eight settings.** On the poor network it did not, by the criteria set beforehand. In deep rooms it repaired more the deeper the recipient, as expected, and the outcome was not better;
  with 3 to 6 rounds a gain of a fifth or a quarter could hide. It is not built unless new evidence speaks for it.

The rest only after a go. Settle, with the trial's figures and in this order, as the first can still end the plan:

1. **What cannot move.** Whether `group-leader`, hop order and the `hop` and `subtree` receipts leave the relay's
   receipt code (questions 1 to 3 below). If they keep it, the plan does not delete what it set out to delete.
2. **A player who leaves, and a page that reloads** ([D1406](../../docs/decisions/alm/d962-onwards.md#d1406)): a shorter wait before confirming and an end that names who left;
   and a saved send resumed over RTC, or over the server where the application allows the fallback, with proof that a receiver that has it does not hand it to its application again. Rule 4 names a message by stream and position,
   which a reload replaces, so a saved message also needs an id that stays the same. Limits to state: a receiver that reloaded too,
   or that has forgotten the message, gets it again; it arrives out of order; and what was sent in about the last second before the
   reload may not be saved. Explore saving some metadata beside the message, who confirmed first of all: such a send is
   persisted anyway, as the maintainer noted on 2026-12-25 ("let's keep that in mind"). It would spare most repeats, and it is
   an idea to test, not a ruling: D1340 keeps the ledger in memory until it is amended.
3. **The WebSocket fallback**, for the missing recipients only, with
   [per-recipient fallback](alm-per-recipient-fallback.md).
4. **Another way for a resend and for a confirmation** than the copy it replaces, in a mesh. Proved by a run in which a
   link stays closed.
5. **An engine that starts due in-memory work on time** while another task's answer is outstanding. Proved by the longest ledger
   delay at 30 pages.
6. How a relay passes an ACK upstream without a row. A gap NACK on an unreceipted send already travels that way.
7. Whether resends and ACKs are exempt from the own-send limit, as retransmissions and control hand-offs are today.
8. The ledger's bound in bytes, which rule 7 asks for and the trial does not have.
9. With the cache: its bounds, the wait before a request, and the sender's timeout beside it.
10. One owner for positions, so that an edge-ordered channel does not carry two numberings.
11. The wire form last, as it is the dearest to change: the stream, position and lowest open position on a frame, and the
    ACK with ranges. It follows the [upgrade rule](../../docs/rallar-alm-upgrade-rule.md).

Done when each question is ruled and the change that replaces the relay's receipt state is planned as
its own slices.

### The search for the best way, proposed

Step 1 is done: [the bench may be used for some things and not for others](alm-edge-reliable-rtc-large-room-bench.md). Step 2 is approved for when the bench can be trusted ("Start step 2 when the bench can be trusted", 2026-12-26). It can be trusted in part only, so the maintainer was asked again and said on 2026-12-26: "start both in separate sub-sessions". **One is [done](alm-edge-reliable-rtc-large-room-today.md):** a smaller step 2, today's way at 50, 100 and 200 pages for traffic and lost messages only, which can name no winner. The other, [why the bench shows too few late messages](alm-edge-reliable-rtc-bench-lateness.md), has its answer. One part of step 3 is approved beside them, "Build the trial" (the same day): a hand-over to the server for the missing recipients only, on `claude/edge-rtc-early-handover`, for measurement. The rest of steps 3 and 4 waits. The question is no longer whether this design should ship. It is which way of reliable delivery is best for rooms of 2 to 200 or more. What Rallar ships today is
the baseline to beat, and "today's is good enough" is a possible answer. The runs so far cannot settle it:

- **They stop at 30 pages**, with four rounds there.
- **The new design ran unfinished**: no server for who is still missing, no new try after a refused resend, a fixed wait before a resend.
- **The earlier hand-over ran unfinished too**: it hands over to the whole room when one player is missing, and that grows with the room. The server sent on 0.34 copies a message at 7 pages and 3.92 at 30 (today 0.28 and 2.37).
- **The server's path lost no packets**, which favours whoever uses it.
- **Other ways were left out.**

**What the planner's own layouts say.** Calculated on 2026-12-26 with the server's planner: at most 5 links a page, no measured round trips, one message, each recipient's confirmation on its own shortest path and none combined.
At 30 pages the runs measured 86 ACK frames for the ends alone, against 75 calculated.

| Room | Confirmations the sender gets | ACK frames, all links | Farthest page | Passed on by the busiest relay |
| ---: | ----------------------------: | --------------------: | ------------: | -----------------------------: |
|   16 |                            15 |                    33 |        4 hops |                              7 |
|   30 |                            29 |                    75 |        5 hops |                             13 |
|   50 |                            49 |                   145 |        6 hops |                             23 |
|  100 |                            99 |                   354 |        6 hops |                             47 |
|  200 |                           199 |                   845 |        8 hops |                             98 |

So one confirmation from each recipient to the sender costs hundreds of frames a message at 200, in the new design too. That is why ways with fewer confirmations are among the candidates. Today's path was not calculated.
**Above 256 recipients nothing here works yet**: RTC refuses the audience and the server gives no receipt.

**The candidates.** Each is measured in the form that would ship. All get the same rule for the wait before a resend, following the measured round trip, and the same hand-over to the server for the missing recipients only.

| Way | What it is                                                                                                  | What speaks for it                                                                                                                                                                               | What speaks against it                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T   | Today, unchanged                                                                                            | Shipped; missed nothing in any counted run                                                                                                                                                       | Repairs take about 8 s; most ACK frames                                                                                                                 |
| O   | Today, with confirmations bundled in one frame and each frame handled in one step                           | On the bench a third of today's ACK frames or less from 50 pages on, and the lightest at 15 pages; a relay page keeps up with 15 to 30 % more confirmations than with bundling alone at 30 pages | Relays keep their records; diagnostics no longer name each confirmation of a frame; an older build drops a stored bundle row; no browser above 15 pages |
| H   | Today, with the earlier hand-over                                                                           | Small; about 4 s                                                                                                                                                                                 | Leans on the server; at 30 pages it sent on 2.6 times today's data and gained nothing; whether it plays a part in collapsed rooms of 15 is open         |
| P   | Today, with a resend that a finished relay passes on (option A of D1215)                                    | Repairs the main cause itself                                                                                                                                                                    | Relays keep their records; small test only                                                                                                              |
| E   | The two ends own delivery: this plan                                                                        | Fast on a good network, simpler relays                                                                                                                                                           | Each recipient still confirms to the sender                                                                                                             |
| EB  | E, whose relays join confirmations for 25 ms                                                                | By calculation about a quarter off E's busiest page at 100 pages with one sender                                                                                                                 | Gives the relays a small job again                                                                                                                      |
| EQ  | E, that asks for a gap at once and confirms the rest slowly, the maintainer's idea and a half-way form of N | The lightest with one busy sender on the bench                                                                                                                                                   | Success is heard about 2 s later; tells messages undelivered when a player leaves before confirming                                                     |
| N   | The receiver asks for what it misses, and states what it has only now and then                              | Few confirmations, so it may suit 100 and more                                                                                                                                                   | The sender learns later that all have it; a lost last message needs a signal of its own                                                                 |
| G   | Neighbours compare what they have now and then and fill each other's gaps                                   | Repair is local, however large the room                                                                                                                                                          | Steady background traffic; the relay cache, a near relative, was not shown to pay                                                                       |

N and G are ideas and have not been built or measured. A channel with `order: 'edge'` already asks for gaps, which N could build on. Extra repair data sent beforehand is left out: the losses seen came from players
who moved, links that closed and full queues, not from single packets, which the channel repairs itself.

**Rooms:** 2, 7, 15, 30, 50, 100 and 200. **Networks:** good, mobile-like and poor, with the server's path impaired as well. **Load:** one sender, and all pages sending. Joins, leaves and a closed link in each.

**In steps, and each can stop the search:**

1. **A test bench for large rooms.** One machine holds 30 browser pages at most, so the real send, relay and receive code runs in one process over simulated links. It gives deliveries, frames, bytes and times, and no browser CPU.
   It is first checked against the browser runs at 7, 15 and 30. If it does not reproduce them, it is not used.
   **Result, 2026-12-26:** it reproduces the traffic between pages, and why and by which path a message is late. It does not reproduce how often today's long tail occurs (0.24 to 0.36 % of the pairs at 7 pages, against 0.57 %), nor the delays on a
   bad network. So it can judge mark 3 for the bytes between pages on the good network, and losses it does find. It cannot judge mark 2, and above 30 pages nothing could be compared with a browser.
   **Later the same day** the cause was [found and the bench corrected](alm-edge-reliable-rtc-bench-lateness.md). How often pairs are late may now be read from it on the good network at 7 and 15 pages, within a factor of 2: a share under 0.05 % is a pass, one over 0.2 % a fail, and between them it cannot tell.
   **Checked by the orchestrating session** at 7 pages, on 32 fresh rounds of its own (7000 to 7031). All 52 rounds pooled, as fixed before the last 20: 593 of 132,071 pairs later than 5 s, 0.45 %, 0.39 to 0.51. That is inside the mark, and the browser has 0.51 %, 0.42 to 0.61.
   The judged rounds alone gave 0.54 % and the fresh ones 0.39 %. One seed gives one run on both machines, so only the rounds differ. **So 20 rounds are too few to tell ways apart by their late share**, and the 15-page figure rests on 8.
   **Last judgement, 2026-12-27**, with the browser's round trips in the bench and 136 runs with marks set first: today's share later than 5 s is 0.46 % at 7 pages and 0.44 % at 15, inside the marks. Losses, repeats, ACK frames and bytes hold too, for today's way and the two ends.
   The orchestrating session got 0.41 % at 7 pages on 12 fresh rounds (7040 to 7051, 127 of 30,618 pairs), nothing missed.
   **What the bench cannot answer:** how long messages take on a bad network, what today's way makes the server send at 15 pages and more, and how often messages are late above 15 pages. This was its last judgement of lateness.
   **For step 3:** ways are compared on the same seeds, at least 40 rounds at 7 pages and 20 at 15. No difference in the share later than 3 s under 0.14 and 0.16 points is claimed, unless the spread between the ways on the same seeds, measured first, allows it.
   Found on the way and not repaired: the server throws a measured round trip away when a lease of another peer runs out while it is written (`computeRtcRttMutation`, the same on `main`). The value is missing until the next heartbeat, and no message is touched. On 2026-12-30 the maintainer approved checking this and the server's hand-over of controls ("approved, start both"). Each has a session of its own, `claude/rtt-measurement-peer-lease` and `claude/ws-server-control-hand-over`: a failing test first, no change if the fault cannot be shown, else a pull request of its own. **The first is real:** a peer's lease that ends between the read and the write time makes the check throw, AppInbox takes that as a command it must not try again, and the measurement is gone until the next report, normally 5 s later. Two tests failed on `main`; repaired by #1566, merged on 2026-12-30 (`a296d4bf4`). **The second cannot happen on the deployed server:** `storage-unavailable` comes only from the browser's store, the server's database throws, and a throw is tried again. Shown on PostgreSQL with three kinds of failure. Nothing was changed.
2. **Today at 50, 100 and 200.** This shows whether today's way has a problem there at all, and which.
   **Result, 2026-12-27** ([page](alm-edge-reliable-rtc-large-room-today.md), 80 runs on the bench before its last corrections): nothing was missed, given twice or told wrongly by the marks. The weight is the confirmations: 539, 1,354 and 3,047 ACK frames a message at 50, 100 and 200 pages.
   They pile up when **one** page sends, because one of its neighbours passes on a third to all of them. At one message a second that neighbour would upload 68 to 105 kB a second at 50 pages, 110 to 297 at 100 and 255 to 396 at 200. With all pages sending it is 39 to 48, 58 to 64 and 87 to 140.
   The line for a problem is 94 kB a second, a quarter of an upload of 3 Mbit/s. Claude proposed it before the runs, and the maintainer chose it on 2026-12-27 ("Use a quarter"). So one sender at 100 pages is a problem and at 200 too. With all pages sending the worst round at 200 is past the line as well, and the rest is heavy.
   **Checked by the orchestrating session** with one sender on fresh rounds, on the corrected bench: 249 and 159 kB a second at 100 pages (rounds 7101 and 7102), 109 at 50 (7103), nothing missed. So 100 pages are past the line in all six rounds, and 50 pages on both sides of it.
   **Told failed though everybody who stayed had it:** 411 of 8,266 messages on the good network, each with a page of its list gone. Marks 1 to 6 do not count this.
   Not shown: a collapse, any browser above 30 pages, and joins at 200 (the trial room is full there).
   **Again on `main` of 2026-12-27:** at 7 pages the traffic is the same as before it, and at 30 nothing was lost. **At 50 and 100 pages `main` is open.** It checks the room for every connection signal (#1423, D1256), and the bench's database ran one statement at a time, so signals waited up to 30 s and pairs were missed.
   With five statements side by side, the server's own default, the same six rounds missed none. But that bench relays 607 signals a second at 50 pages where its mark, set first, allowed 602, and D1256 measured 241 to 301. So it is too fast, the runs were not repeated, and the change stays out of this branch.
   The corrected bench also gives more traffic at 50 pages on the code before `main`: 596 to 646 ACK frames a message, not 525 to 561.
   At 100 pages uncounted runs on `main` gave 1,666 to 1,745 ACK frames a message, not 1,333 to 1,389. The bench does that and not `main`: the orchestrating session ran two of those rounds (9180 and 9181) on the code before `main`, on the bench with five statements side by side, and got 1,654 and 1,680, with 73 and 67 kB a second at the busiest page and nothing missed.
   So today's confirmations in large rooms are about a quarter heavier than first published. From 30 to 100 pages they grow about with the power of 1.5, where the line for a problem is. That is no verdict, since the bench missed its mark and only two rounds were run.
3. **All candidates on the bench**, on trial branches. The weak ones go out, by the marks.
   **Started in part, 2026-12-28** (the maintainer: "Run the comparison"), for measurement only, on `claude/alm-large-room-today`: today as it is live, today with bundling and one step, and the two ends finished with the server for the missing recipients, at 30, 50, 100 and 200 pages. P, N and G are not in it. A fourth way was added the same day (the maintainer: "Add it to the comparison"): the two ends, where a receiver says at once what it misses and confirms the rest slowly.

**Stage 1, the tuning, is done (2026-12-29)** and judges nothing: one round a cell, on the bench, above 30 pages never compared with a browser. It is on `claude/alm-large-room-today`, in `plans/active/alm-edge-reliable-rtc-large-room-comparison.md`; the coordinating session recounted the raw figures. In 58 runs and 225,331 pairs nothing was missed, given twice or wrongly told `acknowledged` to someone who stayed.

| One round each, good network, typical pace                         |   Today | Today with bundling and one step | Two ends | Two ends, ask fast and confirm slowly |
| ------------------------------------------------------------------ | ------: | -------------------------------: | -------: | ------------------------------------: |
| Busiest page, kB/s, one sender, 50 pages (limit 94)                |      82 |                               36 |       52 |                                    30 |
| Busiest page, kB/s, one sender, 100 pages                          |     137 |                               58 |       69 |                                    41 |
| ACK frames a message, one sender, 100 pages                        |   1,664 |                              484 |      368 |                                   149 |
| RTC kB a message, 15 pages, all send                               |      93 |                               65 |       91 |                                    86 |
| RTC kB a message, 100 pages, all send                              |   3,764 |                            2,470 |    2,104 |                                 2,786 |
| Told undelivered since someone left, 100 pages, one sender and all | 0 and 0 |                          0 and 0 |  0 and 0 |                16 of 90 and 29 of 101 |

- **Today's way with bundling and one step is close to the two ends**: lightest at 15 pages, lighter on the busiest page with one sender, heavier in all from 30 pages on.
- **The two ends arrive earlier partly by their times** (a resend after 0.5 s, the server after about 1.5 s; today 2 and 8 s), which today's way can take over. Tuning runs, one round each on the bench at 7 and 15 pages: with a resend at 0.5 and 1 s and the server at 1.5 s, today's way has no pair later than 3 s either, at the same traffic, by settings of the send alone. **So lateness on a good network is no reason for the two ends.** Shorter fixed waits did harm on bad networks in the [earlier check](alm-edge-reliable-rtc-early-handover.md), so the adjustment for today's way would be a wait that follows the round trip, which needs code and is not built.
- **Asking fast and confirming slowly** is the lightest with one sender, and pays with messages told undelivered because a player left before the slow confirmation. By [D1406](../../docs/decisions/alm/d962-onwards.md#d1406) they are counted apart.
- **Shipping the two ends** would delete about 1,900 lines, only if `group-leader` and `subtree` leave the relay code too.
- Stage 2 has its go: 30, 50 and 100 pages at the typical pace in five rounds first, then the other paces, then one round at 200. It decides traffic, the busiest page and truth. Lateness needs browsers. Its marks and rounds were committed before the first run (`dfd9da3c`).
- **A fifth way joins it** (the maintainer, 2026-12-30: "Test edge with bundling"): the two ends, whose relays hold confirmations for 25 ms and send them in one frame. The calculation shown to the maintainer, from 69 to about 35 kB a second on the busiest page with one sender at 100 pages, was too good: it took 0.33 kB for each further confirmation, as today's small receipts need, and real frames show about 1.0 kB, since a confirmation of the two ends is a whole signed room message. About 50 is expected, near the 58 of today's way with bundling. Tuning will tell. It gives the relays a small job again, so it has to show that it is still simpler than today's way with bundling.

**The deciding cell is in: 100 pages, one sender, typical pace, five rounds (2026-12-30).** The coordinating session recounted it. In every way 450 messages, nothing missed, given twice or wrongly told `acknowledged`.

| Way                                        | Busiest page, kB/s, mean (lowest to highest) | Against the limit of 94 | Told undelivered since someone left |
| ------------------------------------------ | -------------------------------------------: | ----------------------- | ----------------------------------: |
| T, today                                   |                             139 (107 to 170) | past it in all five     |                                   0 |
| O, today with bundling and one step        |                                56 (46 to 62) | under it in all five    |                                   0 |
| E, the two ends                            |                               83 (68 to 113) | on both sides           |                                   0 |
| EB, the two ends with joined confirmations |                                55 (49 to 64) | under it in all five    |                                   0 |
| EQ, ask fast, confirm slowly               |                                46 (41 to 58) | under it in all five    |                           93 of 450 |

- **O and EB are close** by the mark set beforehand: EB is lighter in three rounds and O in two. E is heavier than O in all five.

**All six cells at the typical pace are in (2026-12-31)**, 141 runs, no void round, recounted by the coordinating session. In 724,975 pairs nothing was missed, given twice or wrongly told `acknowledged`. Busiest page in kB a second, mean of five rounds (EQ with all sending: two), limit 94:

| Pages, who sends |   T |  O |  E | EB | EQ | EB against O           |
| ---------------- | --: | -: | -: | -: | -: | ---------------------- |
| 30, one          |  51 | 25 | 31 | 23 | 19 | close                  |
| 50, one          |  78 | 34 | 46 | 33 | 27 | close                  |
| 100, one         | 139 | 56 | 83 | 55 | 46 | close                  |
| 30, all          |  31 | 21 | 18 | 16 | 21 | EB lighter in all five |
| 50, all          |  44 | 27 | 25 | 22 | 30 | EB lighter in all five |
| 100, all         |  76 | 41 | 42 | 32 | 50 | EB lighter in all five |

- **EB is ahead of O by load:** 19 to 26 % lighter where all send, level where one page sends, which is where a page comes nearest to the limit. Both stay far under it, 64 and 62 at most. So "close everywhere, the simpler wins" does not settle it.
- **All four are lighter than today's way in every round.** E alone does not beat O; the joining makes the difference.
- EQ told 194 of 1,877 messages undelivered since someone had left, the others none.
- **What the figures do not hold:** the two ends on a bad network in their finished form, a browser above 30 pages, an overloaded page, the other paces. An unfinished form of the two ends missed 21 pairs on the poor network. And EB's joining exists in the harness only, so its lines in a shipped form are not known.
- **Corrected after an independent recount (2026-12-31): the two ends are not quite clean when somebody leaves.** Told undelivered though the player who left very probably had the message: T 0, O 2, E 7, EB 8 of 2,682 messages each, and EQ 2 beside its 194. The cause is the wait of up to 50 ms before a page confirms: with it at 0, two chosen rounds fell from 2 to 0 and from 29 to 2 for EB, at the same traffic. Whether that breaches mark 1 is for the verdict.
- **The other paces (60 runs, two rounds a cell and one at 100 pages, so they judge nothing):** EB is lighter than O in 16 of 17 rounds. With stays of 90 s, 100 pages and one sender: T 211, O 89, EB 59, EQ 41 kB a second on the busiest page, limit 94. Over all pages together EB sent more there than O, 3.0 against 2.6 MB a message, so its load is spread better, not smaller. EQ told 10 of 90 messages `acknowledged` there.
- **What today's `acknowledged` means for a leaver:** "every expected recipient confirmed or outside the audience" (`compute-al-delivery-lifecycle.ts`, D532). So once the server has taken a message, somebody who left counts as outside and the sender reads `acknowledged`. That is the rule as written, not a fault. E, EB and EQ count only the confirmed, so the ways do not say quite the same thing.
- Lateness favours neither: O with shorter waits had none on the small rounds.
- No verdict yet. The other paces and one round at 200 pages follow.

4. **The best two and today in browser rooms** up to 30. A hosted run with 50 browsers is a later check that needs its own approval.

**A room can collapse, and the bench cannot show it.** At 15 pages in browsers, rooms collapsed in 1 of 14 runs of today's way, 2 of 14 with the earlier hand-over, 2 of 7 with no resend and 0 of 7 with the ends alone. The counts are too few to rank the ways.
In the one that was traced (round 1526) an overloaded page and a page that got no message over RTC for 39 s came first, and then the hand-overs to the whole room. Whether those kept the room down is open. An overloaded processor is left out of the bench,
so "no problem on the bench" does not rule a collapse out, and step 4 needs rounds with one deliberately slow page.

**Late messages come from joins and leaves.** Today's late pairs were sent before their sender held the layout that places a new player, or within about a second after a player left. So how often players come and go decides the first figure of mark 2, 99.9 % within 3 s, at least as much as the size of the room.
The trial replaces one of 7 players every 13 s, so a player stays about 90 s. **The maintainer on 2026-12-28: "10 minutes or more is the typical. 1-2 minutes, we don't have example apps with this behavior at the moment."** So lateness is judged with a mean stay of 10 minutes: one join and one leave about every 20 s at 30 players and every 3 s at 200. The maintainer then asked for three paces ("low dynamics, medium dynamics and high dynamics"). Claude set them as mean stays of 30 minutes, 10 minutes and 90 seconds. Medium is judged; low and high are reported apart.
Every run in this plan before that date had one join or one leave every 6.5 s, whatever the size of the room. That is a mean stay of 90 s at 7 players only; at 30 it is 6.5 minutes, at 50 11 and at 100 22. So the late shares at 7 and 15 are of a restless room, and those from 30 up are near the typical pace.

**Every browser figure in this plan shows players who vanish like a crash, not players who close the tab.** The runner closed the leaver's browser context, and Chromium then tells the page nothing: in a check of five closes each, no `pagehide` came with the context and one came every time with the page.
Lateness after an ordinary close has not been measured in a browser. Step 4 closes some of the leavers each way.

**Rooms of 200 are judged by the heavier case**: all pages send messages that everyone must confirm, one a second or more in the whole room. The maintainer on 2026-12-26: "Both must work", a few senders and everyone.

**The baseline has moved.** Every run so far is of code from before `main` of 2026-12-26. Since then `main` keeps a page's own room message until the link to a new neighbour opens (#1399), and confirms a held message only at its release (#1421).
Both touch what is measured here. `main` of 2026-12-27 is now in this branch, after the runs, as the maintainer agreed. Today's way is measured again in part, before any verdict. Since #1407 `main` also names a room more briefly in every message, and since #1428 a page catches up after a late room state.

**This is research, so adjustments are looked for all the time**, in today's ALM as much as in the new ways. Each run and each reading of the code may show one. It is noted here with its evidence, and tried on a
trial branch when it looks worthwhile. An adjusted way is a new candidate with a name of its own and runs again on the same seeds; figures of the version before it are kept. A change of today's path still needs
its evidence first, and the maintainer's word before it ships.

| Adjustment seen                                                                                                   | Where                                                            | Evidence so far                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Hand over to the server for the missing recipients only                                                           | Today, and every way with the server                             | The server's copies a message rose from 0.28 at 7 pages to 2.37 at 30. In a [collapsed room of 15](alm-edge-reliable-rtc-early-handover.md#handing-over-at-the-first-missed-deadline-in-rotated-rounds) most messages went to the whole room again. **Tried, see [the trial](#the-trial-the-server-gets-only-the-missing-recipients)**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Hand over with no resend at all                                                                                   | Today                                                            | Slowest 2.6 s against 4.5 s at 7 pages, 1.6 times the server traffic; not run on larger rooms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Let a resend pass a relay that has finished                                                                       | Today                                                            | All 126 slow pairs at 7 pages had their resends stop at pages that had the message; on the bench all 266. At 30 pages and more, every resend of 111 of 114 late pairs ended at pages that had it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| A wait before a resend that follows the round trip                                                                | All                                                              | 2 s in place of 4 s, and 8 s in place of 15 s, each did harm on a bad network SCTP has a rule to borrow (RFC 9260): a smoothed round trip plus four times its variation, doubled after each miss, never measured on a message that was sent twice. **Being prepared** (the maintainer, 2026-12-30: "Prepare the trial") on `claude/alm-resend-wait-trial`: rules, limits and marks on a page (`plans/active/alm-edge-reliable-rtc-resend-wait.md` there), no code. Replayed on recorded confirmation times of three players, the textbook rule resends more than today on mobile-like, 11.3 against 6.7 for 100 messages; with a least wait of 2 s it is 3.5, and 11 against 244 on poor (calculated). It makes nothing sooner on a good network, since what is late there waits for the server. The simplest rival, no resend and the server after 2 s, is in the comparison. Its first look, 8 browser rounds of today's code ("Start the 8 short runs", 2026-12-31), is done: the wait alone stays, with 25 % of today's resends on mobile-like and 7 % on poor (calculated by replay); the form with an earlier hand-over dropped out by its rule. Today's way missed, repeated and wrongly ended nothing in these rounds; later than 3 s were 2.4 % of the pairs on mobile-like and 51.7 % on poor. On both bad networks one relaying page a round tried copies again thousands of times without writing one, up to 23,905 times. **That is explained:** a full link answers every waiting copy with the ruled wait of 50 ms (D185). It costs processor time; with 500 ms no gain in late pairs or hand-overs showed in two rounds, so it stays. **Why those links seem to stand still is found (measured in two bare pages, 2026-12-31):** Chromium lowers `bufferedAmount` only after more than 100 KiB have left, or at zero, and the low event follows it. The limit of 64 KiB lies under one step, so a page holds copies back while its messages flow. The test relay is not at fault. Real silences exist too, up to 10 s around a stall of the network. How much lateness on the poor network the number explains is not known; rounds with limits of 64 and 256 KiB follow. Until then no figure on the poor network decides anything here. A limit found on the way: a copy that waits at a relay is not sent once the relay learns that its sender has left (D1017, D1482); the marks leave such messages out. Nothing of the rule is built. Building waits for the large-room comparison, for the answer on #1512, which changes the same timing, and for a new yes |
| Send again as soon as a recipient confirms later messages but not this one, as SCTP does after three such reports | The two ends                                                     | Not measured. The trial's confirmations already state ranges, but its sender resends on the timer only (`edge-sender-stream.ts`). It helps only a sender that has sent more meanwhile, and copies on different ways can arrive out of order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Try a refused resend again soon                                                                                   | The two ends                                                     | 7 of 21 missed pairs had a resend that never left the sender                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Send again when the layout first places a recipient, not only on the timer                                        | Today, and the two ends                                          | In browsers 364 of 387 pairs sent while the sender had no layout with the joiner went wrong, and 8 of 111 sent with it. The layout is there after about 0.6 s, the resend after 2 s, the server after 8 s                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Plan the layout sooner when one player joins a settled room                                                       | The server, or a room's own settings                             | 500 of the 786 ms from a joiner's presence to the layout are a wait on purpose (`formationDebounceMs`). More layouts would be the cost                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Stop sending to a neighbour that the server says has left                                                         | Today, and the two ends                                          | Neighbours kept the dead link for 5.1 to 8.3 s, the server knew after 0.1 s. What is sent over such a link meanwhile has not been counted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Send again when a route or link opens, not only on the timer                                                      | The two ends                                                     | Bench: all 590 late pairs at 7 pages came at about 2 s, the timer; in 274 a page of the pair had just joined                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| No hand-over when all that is missing are players who left                                                        | Today                                                            | Two browser rounds at 7 pages: 45 of 92 messages sent to the server lacked only a leaver. At 7 to 200 pages 411 of 8,266 messages were told failed because of a leaver                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Another way when the busiest relay leaves                                                                         | The two ends                                                     | One browser round on mobile-like missed 10 pairs after that; the bench never showed it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| One more try per new layout, for the missing recipients only and within the message's lifetime                    | Today over `rtc` alone; the two ends to compare                  | Reported by the Adaptive ALM research on 2026-12-26, not checked here: with a relay's page frozen for 90 s, about 6 of 128 messages never arrived over `rtc` in two browser runs. The tries ended 6 to 8 s after the send, and the new layout came at about 22 s, with a lifetime of 30 s. `rtc-with-ws-fallback` lost none. Open: the sender has read `failed` by then                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Keep the messages that open a link from waiting behind other work at the server                                   | The server, so every way                                         | In [four of five collapsed rooms of 15](alm-edge-reliable-rtc-early-handover.md#pages-that-lose-their-only-link) the server passed them on after 1 to 6 s at the median, against 1 ms in calm runs. A cut-off page then stayed without RTC for up to 39 s, where 1.5 s is usual. Not known: whether handed-over messages fill the queue, or the server only lacked processor time, as it shared one overloaded machine with all pages. Its own timing rows (`ws-volatile-worker`) count both kinds of work and could tell; today's collapse showed no such wait. Measured in the trial with one page slowed: both causes are real. 118 of 270 signalling messages waited over 1 s, 114 of them more than twice as long as the server's thread was held up                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Send room state in smaller pieces (a hint)                                                                        | The server                                                       | One bench run at 200 pages: 3.7 MB to each page beside the messages, before compression                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Check and store the confirmations of one frame in one step                                                        | Today, on top of bundling                                        | **Built and measured, for measurement only** (the maintainer on 2026-12-28: "Try one-step handling", then "Build one-step handling"), on `claude/alm-bundled-confirmations` up to ddc4113be, with its page `plans/active/alm-edge-reliable-rtc-one-step-confirmations.md`. What one relay page in Chromium keeps up with, confirmations a second, bundling alone against one step: 361 and 417 with the frame sizes of 15 pages; 334 and 500 at 30 pages; 390 and 696 at 50 (today 250 at 30, below 251 at 50). At 30 pages one step kept up with 417 to 445 in a later session, on a day when bundling alone was not run again, so read +15 to +30 % there and not +50 %. With all rows in IndexedDB 28 and 42. **In browser rooms of 15 it brings nothing that a player would see**: 8 rounds, over 500 ms 5.2 and 5.5 % with bundling alone against 6.5 %, over 3 s 0.54 and 0.49 against 0.55 %, within chance. On the bench and in every counted browser round nothing was missed, given twice or wrongly acknowledged. 405 lines added and 232 removed in `packages/shared`, no new state or timer, one read, one commit and one queue row a frame. An older build drops a stored bundle row. The orchestrating session recounted the figures, read the code and ran the inbound, multicast and contract tests: the same five fail as with bundling alone. Not run: browsers above 15 pages, rooms above 50, phones, the conformance lane                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Hand a parked confirmation over again when its retry was cut off                                                  | Today, for single confirmations too                              | Found and built in the one-step trial (29653677, 24 lines, two tests that fail without it). A page cut off while it retries a parked confirmation never offers it to its own sending side; its record of the copy it passed on then ends unconfirmed after about 8 s. The author's outcome stays right. On `main` since 2026-12-28 ([#1516](https://github.com/intact-software-systems/ar-eye-hunter/pull/1516), eef4b2e17), which also covers a page that closes during the retry or the hand-over                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Let the WebSocket server's inbound side know when its outbound store could not keep a control                     | Today, on the server                                             | Closed on 2026-12-30, nothing to repair. The server passes on only an identity conflict, but its database never answers `storage-unavailable`: it throws, and the retry of #1516 then hands the control over again. Shown on PostgreSQL with a killed connection, a timeout and a missing table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Say "I miss this" at once and "I have it" slowly (the maintainer's idea, 2026-12-28)                              | The two ends first; today only in part                           | Not measured, read from the code. **Two ends:** each frame has a position in its sender's stream, a confirmation states ranges, and the trial's receiver already finds gaps, which it uses for the cache only. A gap would go to the sender at once after a short wait for reordering, all other confirmations could wait longer, and the resend timer must then count that wait in. **Today:** an unordered message has no position, so a receiver cannot know that it missed one; only ordered tracks ask for gaps. A slower confirmation there waits again at each relay and comes nearer to the resend. Open for both: a lost last message shows no gap until the next one, many pages below one lost link would ask at the same time, and a wait saves frames only when more arrives meanwhile. This is a half-way form of N. The maintainer: "in tcp there is the concept of fast-retransmit which is a similar idea". Its relatives may help with the last message: a probe for a lost tail (RFC 8985), or a sender that asks for one confirmation at once (RFC 7053)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| A confirmation of the two ends as a small signed statement of its own kind                                        | The two ends, with and without bundling                          | Calculated on 2026-12-30 from 18 real frames, not built. One confirmation is 1,537 bytes, since it is a whole signed room message; about 325 of them carry the answer and its signature. Today's receipt is already such a statement (`packages/shared/al-contracts/receipt-proof/al-receipt-proof.ts`). In a joined frame each further one would take about 0.3 to 0.4 kB in place of 1.0. It needs a new kind of control message and a rule how a relay passes it on without keeping a row. The comparison judges the ways as measured and shows this beside them, marked as calculated. If it would change which way wins, it is built and measured first                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Drop a confirmation that has run out of open ways, and let the resend ask again                                   | E, EB and EQ                                                     | Traced in one heavy round (50 pages, all sending): 3 % of the confirmations made 44 % of the confirmation frames. While a page holds two layouts, 15 s after a change, such a confirmation finds no path by the one-path rule and goes to every neighbour. Calculated 170 in place of 295 frames a message there. Not built; more resends are possible                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Confirm at once, or wait only when messages come thick; and send on `pagehide` what a page still holds            | E and EB                                                         | Two rounds with the wait at 0: wrong "undelivered" for leavers all but gone, traffic the same at one message a second in the room (measured). Rooms that send more were not run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Do not check the form and size of the same message again inside one page                                          | Every way, all messages                                          | Read from the code and two profiles, nothing built: such checks take 17 % of a busy relay page's time, of which 3.9 points guard outside frames and stored rows and stay. Best case +12 to 15 % confirmations a second, the simplest cut about +6 %. Checking our own rows before they are written also keeps a fault out of the store                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Spend less on dates in the page's queue rows                                                                      | Every way                                                        | Seen in the same profiles, not checked: 14 to 18 % of a busy relay page's time is the date library (`@js-temporal/polyfill`). It would change nothing that pages send                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Do not pass on `subtree-complete` when the page's `accepted` was passed on                                        | Today                                                            | 43, 50 and 55 % of the ACK frames at 30, 50 and 100 pages, the most it can save. It guards against forged and lost confirmations, so a new rule must keep both The bundling trial's recount found 12 to 15 % when both statements must have the same author, so the figure has to be settled before anybody builds on it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Name the audience in fewer bytes                                                                                  | Every way with a frozen list                                     | At 200 pages the list is about 7 of a data frame's 9 kB                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Combine confirmations on their way to the sender                                                                  | Today, and the two ends                                          | The load on the sender's neighbour at 100 and 200 pages consists of them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| All confirmations of one relay's answer in one frame, each still signed by its author                             | Today; for the two ends, those that leave over one link together | Proposed by the Adaptive ALM research on 2026-12-27 (`playground/alm/alm-shed-trial.md` on `claude/alm-shed-trial`), not checked here. It counts L+2 frames for a message at a relay with L neighbours below it and L+1 more for every repeat, and calculates about 1,200 confirmations a second at the busiest page of a healthy room of 50 with 21 senders. Run later in Node with the page's real code, one machine and not reviewed: a page keeps up to about 300 a second, which a room of 30 reaches at about 5 senders with 3 messages a second each. So the processor is a limit beside the bytes. The frames would no longer grow with the room, the bytes would, as each keeps its signature. **They could be far fewer all the same** (calculated here on 2026-12-27): a confirmation frame is 1,323 bytes on the bench at 100 pages, 60 % of all RTC bytes there, and what differs between two confirmations of one message, the signature included, is about 300 in the plain form of today. The rest is the envelope and the message's names, which one frame needs once. So at most about three quarters of those bytes can go. What is really saved depends on how many confirmations a relay holds when it answers. The maintainer on 2026-12-27: "Try bundling", for measurement only. **Tried** on `claude/alm-bundled-confirmations`, its page there is `alm-edge-reliable-rtc-bundled-confirmations.md`: one frame for the confirmations of one message, which a relay holds back to the next 25 ms mark; 208 lines, no new state, timer or database write. Bench, 7 to 100 pages: 42 to 67 % fewer ACK frames, 21 to 32 % fewer RTC bytes; busiest page at 100 pages with one sender 106 and 184 to 65 and 66 kB. Browsers at 7 and 15 pages: 21 to 36 % and 10 to 19 %. Nothing lost or given twice; told `acknowledged` 19 to 182 ms later. The planner repeated two bench pairs: 276 to 130 frames at 30 pages, 630 to 241 at 50. The frames still grow with the room. Twelve more rounds at 15 pages in browsers show no message made late by it (over 500 ms: 6.2 and 5.9 % today, 3.8 % bundled). One relay page alone in Chromium keeps up with 278 confirmations a second today and 361 bundled. Not decided: anything more The two ends do not make it needless: they still send 145, 354 and 845 frames a message at 50, 100 and 200 pages (calculated)                                                                                                                                                                                              |

#### The trial: the server gets only the missing recipients

Built and measured on `claude/edge-rtc-early-handover`, not in this pull request; its page there is `alm-edge-reliable-rtc-missing-recipients.md`. 63 lines in the sender's page, nothing at the server, in a contract or in the database.

| Server copies a message | Today | Today, missing only |
| ----------------------- | ----: | ------------------: |
| 7 pages                 |  0.24 |                0.10 |
| 15 pages                |  1.03 |                0.19 |
| 30 pages                |  3.08 |                0.26 |
| 7 pages on poor         |  4.10 |                3.05 |

- **All four rooms pass the marks set before the runs**, over 25 counted rounds. No pair was missed and nothing was given twice. "Expired" though everybody had it fell from 270 to 27 over both pairs of arms. Delivery is no faster, and 99.9 % within 3 s is still missed.
- **One page slowed 8 times:** the whole-room arms lost messages between the other pages in 15 of 18 runs, the narrowed arms in none of 12. No mark had been set for that figure.
- **Repeated by the orchestrating session** in browsers. At 7 pages, rounds 690 to 693, all fit: 0.305 copies against 0.090, 70 % fewer, nothing missed or given twice, and 26 against 0 told undelivered though all had it. At 15 pages, rounds 680 to 682, only 682 counts: 0.74 copies against 0.08, nothing missed. In 680 and 681 the machine was more than 90 % busy.
  **Void round 680 speaks against a general gain under overload:** at 96 to 98 % busy today's way missed 54 pairs and the narrowed one 80, the narrowed one with a single resend none.
- **Two wrong reports were found in it and are closed, 2026-12-27.** On a topic that the server stores, a message could end `expired` where today says `acknowledged`, if the last missing page left just after the hand-over. And a page that reloaded within about a second of the hand-over could say `failed` for a stored send that still went out.
  Now a message that the server or the page stores goes to the whole room, as today. The page knows it from the server's topic policy, and no contract changes. One gap is left: a page that stays connected does not notice a policy that changed meanwhile, as in its other policy checks today.
  The price is small: on a stored topic the 108 false `expired` of twelve rounds stay as they are today. No application here lets the server store a player's room message; the orchestrating session checked that.
- **Stored topics with connections that drop and come back** (7 pages, 14 rounds, one page cut off every 17 s, far more than real): narrowed there too, 160 of 3,702 hand-overs ended `expired` where today says `acknowledged`, and in 158 of them a page really never got the message.
  Messages told wrong either way were 1,041 today and 748 narrowed, **but that is not shown to come from narrowing**: 222 of the 293 are messages that RTC refused at once, which both arms send to the whole room. After a hand-over it is 496 against 425, within chance (p = 0.31). A review of the trial found this.
  So stored topics keep the whole room, as built: nothing shows a gain there, and no outcome changes. The lost pairs of that cell prove nothing either, since the trial's server was full under today's way.
  **A limit of today's way:** on a stored topic `acknowledged` does not mean that a page that was cut off got the message. In that cell 612 messages were told so though one never did.
- **The rule in one sentence:** if RTC does not get every confirmation in time, the server gets the message for those who have not confirmed; a message that is stored, ordered or on a granted topic goes to the whole room, as today.
- **Live topic with connections that drop and come back** (7 pages, 14 rounds, none void, one page cut off every 17 s): 11,266 server copies today against 5,019 narrowed, 55 % fewer. After a hand-over, told undelivered though all had it: 108 against 22. Never told `acknowledged` for a page that missed it, nothing given twice, and no difference in lost pairs shown (876 against 821, nearly all of the page that was cut off).
- **Two separate reviews** of the code and of the fit with the plan found small things only, which are fixed.
- **A known limit of today's way, met in both arms:** when RTC refuses a message at once just as a page is cut off, the sender can be told `acknowledged` though that page never got it (9 of 715 such messages). The message then goes to the server without a list of recipients, and the server takes who is in the room at that moment. `docs/rallar-alm-limits.md` states it (D1221, D1242), but not as run over RTC with the server as fallback.
- **The page that never got a message again** did not come up in 140 drops on the live topic. It was seen on the stored topic only, and its cause is unknown.
- **On `main` of 2026-12-27** (`41f7076f`), half of the leavers closing the tab and half as in a crash, all marks set before the runs pass again. In the table, "told wrong" is told undelivered though all had it, in messages over all rounds.

  | Today / missing only       | Server copies a message | Later than 3 s | Told wrong | Missed, given twice |
  | -------------------------- | ----------------------: | -------------: | ---------: | ------------------: |
  | 7 pages, 10 rounds         |             0.27 / 0.09 |      109 / 108 |     67 / 0 |                   0 |
  | 15 pages, 7 of 8 rounds    |             0.94 / 0.16 |      177 / 198 |     78 / 0 |                   0 |
  | 7 pages, 4 rounds repeated |             0.32 / 0.09 |        65 / 69 |     41 / 0 |                   0 |

  The last row is the orchestrating session's own repeat, rounds 960 to 963. The late pairs are within chance in all three. One row without a mark looks worse at 15 pages: told confirmed though the page's record lacks the message, 6 against 17 (p = 0.03), all of pages that left within 0.15 s of the send. The repeat had 5 and 5. **Explained since:** a page confirms before its application has the message, and these pages closed in between. Today a hand-over asks everyone again, so such a message ends `failed`; narrowed, the confirmation stands and it ends `acknowledged`, as it does today when RTC gets every confirmation. No more messages are lost. The maintainer on 2026-12-27: "Accept it as a limit".
- **A hand-over beside a held copy (#1399)** can happen. Tests show that the waiting copy then never leaves, and that a page which gets both drops the second.
- **Three resends, not one.** With one resend three of #1399's tests fail, because the RTC leg ends before a late link opens; the orchestrating session ran them. So only the narrowing is proposed, with today's three resends. The tests written for one resend have to be adapted.
- **The conformance lane** passes in its smoke scope over all three carriers, in memory, on both branches. Its full scope, the Bun and PostgreSQL suites, and on the new `main` 30 pages, the poor network and dropping connections were not run.
- **What it is and is not.** It lightens the server and ends wrong reports. It is no faster, does not meet the 3 s limit and does not touch the confirmations that load a page in large rooms. So by the marks it is no winner of the search but an adjustment of today's way. The maintainer on 2026-12-27: "Finish it in a draft PR". It is the draft [#1473](https://github.com/intact-software-systems/ar-eye-hunter/pull/1473) (D1440). The maintainer on 2026-12-28: "Merge PR 1473"; it is in `main` as f52696030, so **today's way now is this one**, and new comparisons use it as the baseline.
- **Counted again on that code, 40 runs in Chromium:** server copies a message 0.306 to 0.104 at 7 pages, 0.910 to 0.101 at 15, 3.956 to 2.737 on the poor network at 7. Told undelivered though all had it: 51 to 0, 98 to 0, 48 to 31 (the last not shown). Nothing missed or given twice, and no faster.
- **Found and closed there:** a page loaded again after it confirmed would have missed a message that today reaches it again. The server's copy now also names a confirmed recipient that is in the room under another stay than at the send. Taken out, 5 tests fail; without the narrowing, 11 (checked by the planner in three test files).
- **An edge-ordered message is narrowed too**, as in the trial; only hop order goes to the whole room.

**Marks, agreed with the maintainer on 2026-12-26, before any run of step 2.** A way beats today only when all of this holds:

1. It misses no pair, gives no application a message twice and tells no wrong outcome, on every network and size where today manages that.
2. Its 99th percentile and slowest delivery are better than today's, beyond the range that chance explains, on the good and the mobile-like network, and no worse on the poor one. And on the good network at least 99.9 % of the pairs arrive within 3 s, at every room size: a way that only beats a bad figure does not pass.
   The maintainer set the limit on 2026-12-26: "After 3 seconds". The share within 1 s is reported beside it and is no mark. On the poor network: "Not worse is enough".
3. Its busiest page (frames, bytes, and CPU where measured) and the server's traffic are at most a quarter above today's, and any extra only where mark 2 is met. Agreed by the maintainer on 2026-12-26: "Up to a quarter more".
   It read "no worse than today's" before, which almost nothing could meet. Where today's figure is near zero, half a server copy a message is allowed on top. Claude proposed that, and the maintainer did not object.
4. It is better at one or more room sizes and not worse at any other; the maintainer on 2026-12-26: "Better somewhere is fine". Not worse includes the limit of 3 s, no lost message, and extra traffic only at a size where it is clearly faster. If different ways win at different sizes, that is reported as it is, with the cost of keeping two.
5. **When two ways are close, the simpler one wins.** Close means that chance could explain the difference in marks 2 and 3. A more complex way has to show a gain beyond that. A clear gain on the poor network decides before simplicity does; Claude proposed that too, without objection.
6. "Undecided" stays a possible answer, and so does "none is good enough at 200".

**How simplicity is judged**, for every way in its finished form and by the same count, today's included:

- What each page has to remember for a message, at the sender, a relay and a receiver, and for how long.
- How many timers and kinds of control message there are.
- How many rules exist only for a player who joins, leaves or moves, as most of the known faults came from those.
- What a change of the way would delete and add, in lines and stored rows, with what must stay for other uses.
- Whether the promise can be explained in a few sentences, and its limits too.

A count is no verdict by itself, so the reviewer who does not know the figures of marks 1 to 3 also ranks the ways by how easily each can be followed.

Rounds are set from the spread of a pilot. An agent that does not know which way is which judges the figures.

## After that

The outcome, not yet split into slices: the RTC `receiver` receipt runs on the new ledger, and the
relay receipt rows, their widening and re-parenting rules, and the limits that describe them are
deleted in the same series. No second reliable mode is left beside it. The ALM conformance lane's
relay cells, the carrier matrix, the limits page and the developer guide change with it.

The decisions this would amend are D25, D582, D686, D1126, D1161, D1215 and D1218. They stand until
then.

## To be asked

Each when its slice has the evidence:

1. **Durable sends.** `local-checkpoint` is ruled ([D1406](../../docs/decisions/alm/d962-onwards.md#d1406)). Do the preview tiers `local-outbox` and `local-inbox` follow it?
2. **`group-leader` and hop order.** Does a `group-leader` receipt move to the ledger as an audience
   of one? Does hop order over RTC keep its own gap repair?
3. **`hop` and `subtree` receipts over RTC.** They are preview capabilities that report on hops. Are
   they removed with the relay rows?
4. **Go, go with the cache, or stop**, after slice 1's follow-up runs, with questions 2 and 3 in view.

## Validation

Slice 1 needs unit tests for the ledger's pure decisions (what a recipient owes, what an ACK closes,
when a message ends, which cached frames answer a request) before the browser runs, and the trial counts beside them. Later slices follow
red/green tests, the affected package type checks, and the ALM lane's full scope over all three
carriers. The pull request that completes or stops this plan deletes this file and keeps the
decisions in the record.
