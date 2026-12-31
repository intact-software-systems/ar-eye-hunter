# Adaptive ALM

A product plan for adaptiveness in Rallar ALM: what it promises, what it may change, what it never
changes, and the order the work is done in. ALM 1.0 was ruled ready on 2026-12-29
([D1463](../../docs/decisions/alm/d1463.md)) and its plan is deleted, so nothing here waits on it: a mechanism lands once its
evidence is clear and its branch is green ([D1449](../../docs/decisions/alm/d1449.md)). The pull request is the delivery record; this file is not a status list.

## 1. The product statement

Nobody knows in advance which QoS figures work. An ACK timeout, a retry count, a live cadence and a
wait window are each right for one network, one device and one room size, and wrong for the next.
Today ALM takes every such figure as a constant, so a developer who cannot know the right value
still has to choose one, and the room behaves well only where the guess holds.

Adaptive ALM changes what a configured figure means:

> **Configuration is guidance. A configured figure is the target for good conditions. ALM observes
> the path and moves the effective figure inside bounds, so that data keeps flowing when the
> environment is severe, and a room stays online at a minimum level of QoS before it goes offline.**

Three kinds of thing are kept apart, and the whole plan follows from the split:

| Kind        | What it is                                                                                | What adaptiveness does                                                        |
| ----------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| **Promise** | What a send asked for: its receipt mode, durability, ordering, audience and deadline.     | Never changes it. A promise ALM cannot keep ends as a typed value.            |
| **Figure**  | How ALM tries: timeouts, backoff, cadence, carrier choice, wait windows, what is shed.    | Moves it inside bounds, from observation, and states the effective value.     |
| **Floor**   | The traffic a room needs to be online at all, and the application traffic declared vital. | Protects it last. Everything else is slowed or shed first, in a stated order. |

## 2. Rulings

Asked on 2026-12-01 in the session that wrote this plan. Each question is quoted with every option
and the maintainer's answer.

1. **What a configured value means.** "When a developer sets a QoS value in ALM (an ACK timeout, a
   retry count, a live cadence, a wait window), how should adaptive ALM treat that value?"
   - "Target within bounds (Recommended)": adaptive by default. A configured value is the target
     for good conditions; ALM may move the effective value inside bounds (a floor and a ceiling,
     defaulted by the platform, overridable by the developer). A developer can pin a value as
     fixed.
   - "Fixed unless opted in": today's behaviour stays the default. A channel or send becomes
     adaptive only when the developer declares it. Safest rollout, but developers who don't know
     what works get no help.
   - "Fully automatic": the developer declares intent only (purpose, deadline, priority). ALM owns
     every timing and rate figure; individual figures are no longer configurable except by
     operators.
   - Answer: **"Target within bounds (Recommended)"**.
2. **The floor.** "Under severe conditions, what is the 'minimum QoS level that keeps a room
   online': what must ALM protect last, when everything else has been slowed or shed?"
   - "Platform floor + declared priorities (Recommended)": ALM always protects a fixed platform set
     (room membership, presence, topology/layout control, receipts and repair control). Above that,
     application channels are shed in priority order: `live` first, then `notification`, then
     `command` last; a channel can declare itself essential.
   - "Platform floor only": ALM protects only its own room-control traffic. Application traffic is
     slowed or refused evenly under pressure; the app decides what to stop sending from a QoS-level
     signal.
   - "Per-channel declared floors": every channel declares its own minimum. ALM guarantees each
     floor in priority order and reports which floors it can no longer hold.
   - Answer: **"Platform floor + declared priorities (Recommended)"**.
3. **Promises.** "When conditions are severe, may adaptive ALM weaken a promise a send asked for
   (its receipt mode, durability, ordering or deadline), or only change timing, rate and carrier?"
   - "Never weaken; fail typed (Recommended)": adaptation changes only how ALM tries: timeouts,
     backoff, cadence, carrier, wait windows, what is shed first. A promise that cannot be met ends
     as a typed value (expired, refused, capacity). Expiry is never extended. The app always knows.
   - "Weaken only if declared": as above, plus a channel may declare an allowed downgrade ladder;
     ALM steps down it under pressure and states the effective level on the handle.
   - "Weaken automatically": ALM may downgrade receipts or durability on its own to keep data
     flowing, and reports it in diagnostics.
   - Answer: **"Never weaken; fail typed (Recommended)"**.
4. **Timing against 1.0. Replaced on 2026-12-28 by [D1449](../../docs/decisions/alm/d1449.md):** "I think we should go ahead with the adaptive
   behavior into main once the evidence is clear and the branches are green. We don't have to wait for 1.0 cleared." A
   mechanism may land when it has passed the benefit gate (section 7), an independent review has recomputed its
   figures, and its gate is green. ALM 1.0 was ruled ready a day later
   ([D1463](../../docs/decisions/alm/d1463.md)). The ruling it replaces, kept as history: "Where does adaptiveness sit relative to ALM 1.0, which is scoped but
   not yet called?"
   - "After 1.0, measure now (Recommended)": adaptiveness is a post-1.0 product line. Only
     measurement-only slices that change no behaviour (link estimates, a severe-environment
     conformance profile) may land before 1.0, so the evidence exists when 1.0 is called.
   - "Strictly after 1.0": nothing lands until 1.0 is called.
   - "Selected slices in 1.0": pull the slices that reduce a stated 1.0 limit into the 1.0 work,
     behind a benefit gate; the rest follows 1.0.
   - Answer: **"After 1.0, measure now (Recommended)"**.

Asked on 2026-12-23 by the plan's orchestrator, as slice 1 started. Recorded as D1314.

5. **Where the estimate is read.** "Adaptive ALM slice 1 has started in a sub-session. Before ALM
   1.0, where should the browser's link estimate (receipt latency, loss, backpressure) be
   reported?"
   - "Diagnostic read (Recommended)": a separate browser read marked diagnostic and stated as
     outside the 1.0 public surface. The shape can change freely until a mechanism has passed its
     benefit gate.
   - "In readUsage()": add it to rallar.messages.readUsage() now, as the plan first said. Simplest
     for developers, but the unproven shape becomes part of the 1.0 public surface.
   - "Admin realtime read only": operators only. The estimate lives in the browser, so the page
     would have to send it to the server, which departs from principle 3 (the wire never carries a
     measurement).
   - "Not reported yet": slice 1 builds and tests the estimate but exposes it nowhere; only tests
     and slice 2's lane read it. Reporting is decided after 1.0.
   - Answer: **"Diagnostic read (Recommended)"**.
6. **Where the diagnostic read sits.** Asked on 2026-12-23, recorded as D1315. "Adaptive ALM slice
   1: where should the diagnostic link-estimate read sit on the browser object? Today the only
   diagnostic read is rallar.rtc.diagnostics(); rallar.messages has readUsage() and no diagnostic
   member."
   - "Method on messages (Recommended)": rallar.messages.readLinkEstimateDiagnostics(), beside
     readUsage(), as rallar.rtc.diagnostics() sits on rallar.rtc. Documented as diagnostic and
     outside ALM 1.0. Cost: the 1.0 messages interface gains one member name, though not a 1.0
     shape.
   - "diagnostics sub-object": rallar.messages.diagnostics.readLinkEstimates(): a new namespace
     that later diagnostic reads (QoS level internals) can join. Cost: a new namespace for one
     read today.
   - "Off the rallar object": an exported function that takes the rallar instance. The 1.0
     messages interface stays untouched. Cost: harder to find, and it needs a new access path into
     the connect's internals.
   - Answer: **"Method on messages (Recommended)"**.

Asked on 2026-12-24 by the plan's orchestrator, as slice 2 started. Recorded as D1322.

7. **Where the lane's impairment is applied.** "Adaptive ALM slice 2: where should the lane's
   network impairment (latency, jitter, loss, a bandwidth cap, backpressure) be applied? The lane
   today can only fault one page's own sends of one message type; a severe-environment profile
   needs a whole path impaired, in both directions, including receipts, heartbeats and
   signalling."
   - "Relays below the application (Recommended)": the test starts two user-space relays. For ws,
     a TCP relay in front of the API (the page is given the relay's address as the API address,
     because the browser refuses a WS host that differs from the API host). For rtc, a UDP relay;
     an init script in the test page rewrites each ICE host candidate to the relay's port. Each
     holds, drops (UDP only) or meters bytes from a seeded schedule. Backpressure is real:
     bufferedAmount and the server's socket fill because bytes are held. No product code changes;
     no privileges; runs on a GitHub-hosted runner. What it cannot do: lose one frame on ws (TCP
     delivers or closes, so a ws point states latency, jitter, a cap and stalls, and loss is an rtc
     figure only); impair one message type (the existing fault port keeps that job); reproduce a
     run bit for bit (the seed fixes the decision for the n-th packet of each flow and direction,
     not which bytes that packet carries); model a congested router's queue beyond what the relay
     itself models. It is the largest to build: two relays, the candidate rewrite, and the API's
     advertised address split from its listening port in the lane's test wiring.
   - "In-page shims": an init script wraps the page's WebSocket and RTCDataChannel and delays,
     drops or meters messages from a seeded schedule. Smallest to build, no relay, no product
     code. But it acts above TCP and SCTP: a dropped message is a loss that a reliable channel or
     a WebSocket never shows on an open connection, backpressure has to be faked by overriding
     bufferedAmount, the server never feels a slow reader, and it replaces page globals the
     product calls.
   - "Extend the existing fault port": add rtc delay, composition and a byte cap to
     TransportFaultPort. Reuses what cells already use. But it changes product code
     (packages/shared/webrtc/qrtc-data-channel.ts and the port) for a test's sake, and stays
     sender-side and per message type, so it cannot state an operating point for a path or say
     anything about non-ALM traffic on a shared connection, which slice 2 must answer for the
     platform floor.
   - "OS-level shaping (tc netem)": the kernel shapes loopback. Highest fidelity, including real
     TCP loss. But it needs sudo and the sch_netem module (not verified on a hosted runner), is
     not seedable, does not run on a developer's macOS, and shapes the whole loopback, PostgreSQL
     and the control socket included, unless filtered by port, and RTC ports are ephemeral.
   - Answer: **"Option 1."**, which is "Relays below the application (Recommended)".

Asked on 2026-12-24 by the plan's orchestrator, as the severe-environment profile was designed. The questions
are quoted as the slice's session wrote them; the orchestrator put the options in this order in condensed wording and relayed the answer word for word.
Recorded as D1350, D1328, D1342, D1330. Later rulings of the maintainer are D1343, D1351, D1345, D1347, D1348 and D1349.

8. **When the bad network begins.** "Adaptive ALM slice 2: when should the severe-environment
   profile's bad network begin: before the players connect, or after? It matters because a browser
   session refuses to connect at all when a round trip to the server takes more than 500 ms."
   - "After they connect, with one point past the limit (Recommended)": players connect and form
     the room on a good network, then the network turns bad, then it recovers. Most points stay
     under the 500 ms limit, so they measure how today's fixed figures behave. One point goes past
     it for a stated time, to show how long a connected room survives. Cost: it says nothing about
     joining a room on a bad network, and the lane must learn to change the network during a run
     (the harness can already do this).
   - "Before they connect, all points under the limit": the whole run is impaired, joining
     included. Simplest, because the lane can do it today. Loses: no time to recover, which slice
     2 must record, and nothing about conditions past the limit.
   - "Both": the recommended profile, plus one point impaired from the start, under the limit, to
     measure joining. Cost: one more operating point in every run.
   - "Before they connect, past the limit too": Loses: beyond the limit it records only 'cannot
     connect', which is already measured below.
   - Answer: **"after they connect, with one point past the limit"**, which is the first option.
     Accepted cost: the profile says nothing about joining a room on a bad network. The limit is
     read from the build, because #1268 changes it.
9. **What runs on the bad network.** "Adaptive ALM slice 2: what should run on the bad network?
   The plan says the lane's existing test cells. But a cell stops at its first failure, so on a
   bad network it mostly tells us 'passed' or 'failed'. A steady stream of messages tells us how
   many arrived, how late, and how long recovery took."
   - "The steady stream, plus a few existing cells (Recommended)": the stream gives the figures. A
     handful of cells, for example one each for receipts, ordering, carrier hand-over and rejoin
     after a reload, show which features stop working. Cost: roughly 3 to 5 minutes per carrier
     and network condition. Loses: most cells are never tried on a bad network.
   - "The steady stream only": about 1 to 2 minutes per carrier and condition. Loses: nothing says
     which features break, and the plan's 'existing cells' is dropped.
   - "Every existing cell, plus the stream": closest to the plan. Cost: at least 106
     runner-minutes per condition for one pass over the three carriers, so three conditions
     repeated five times is about 26 runner-hours. Failing cells take longer, because they wait
     out their time limits.
   - "Existing cells only": the plan as written. Loses: time to recover and message age, which
     slice 2 must record, because no existing cell sends a steady timed stream.
   - Answer: **"1"**, which is the first option, numbered 1. Accepted loss: most cells are never
     tried on a bad network. Slice 2's "runs existing cells" is amended.
10. **Which network conditions.** "Adaptive ALM slice 2: which network conditions should the
    profile use? Every later adaptive mechanism must beat today's fixed figures on these. In each
    run players connect on a good network, then it turns bad for about a minute, then it recovers."

- "Five conditions from everyday to extreme (Recommended)": good, mobile-like, poor, narrow and
  past the limit, as listed below. Five repeats over three carriers: about 6 runner-hours. The
  baseline is taken after #1268 merges, because "poor" is over today's connection limit and
  under the new one. Loses: when a figure moves, a condition that mixes delay, stalls and loss
  does not say which of them caused it.
- "A ladder of steady delays": good, then 50, 150 and 300 ms each way with nothing else wrong,
  then past the limit. About 6 runner-hours. Easy to read, and based on published delay levels.
  Loses: no stalls, no loss and no narrow bandwidth, which are the conditions under which
  retries and slowing down matter.
- "Three conditions": good, poor and past the limit. About 4 runner-hours. Loses: nothing
  between good and poor, and no bandwidth limit, which the plan asks for.
- Answer: **"option 1"**, which is the first option. The conditions and the origin of each
  figure are in the plan, section 6, slice 2. The orchestrator added, before the answer and not
  in the maintainer's words, that a one-minute bad period of "mobile-like" holds only about two
  stalls; it is 2.5 minutes. The cost is about 7.2 runner-hours, not 6.

11. **When a room is online.** "Adaptive ALM slice 2: when should the profile call a room online?
    The plan promises that a room stays online at a minimum level before it goes offline, so that
    minimum needs a definition we can measure. This only defines the measurement. It adds nothing
    for applications."

- "Connected, listed and delivering (Recommended)": a player is online while their page is
  connected, the server lists them in the room, and the important messages (`command`) sent to
  them arrive before their 30 s deadline. The room is online while every player is. Late or
  missing `live` updates do not count against it, because the maintainer ruled that they are
  given up first. Loses: strict, since one player dropping out makes the room offline. The
  record therefore also states it per player.
- "Connected and listed": what the platform itself tracks today. Loses: a room where nothing
  arrives still counts as online.
- "Delivering only": important messages arrive in time, whatever the connection state. Loses: a
  player who dropped out and came back within 30 s counts as online throughout.
- Answer: **"connected, listed and delivering"**, which is the first option. It defines a
  measurement and adds nothing for applications. The profile's two recovery figures are the
  session's and the orchestrator's definitions, not part of this ruling.

Asked on 2026-12-26 by the plan's orchestrator. Recorded as D1383. It amends ruling 3 for the lifetime of `live` alone.
The scenario, in the maintainer's words: "An app configures time-to-live on live messages to be 250 milliseconds. However,
let's say there is a group of 5 an none of them can receive any data due to them being further away latency wise. This can
be noticed in ALM, if there is 100 percent loss, the ttl can be adaptive to achieve some qos."

12. **Live messages that arrive too late because the players are far away.** "Do you want A, B or C, as the rule we
    test before building anything?"

- "A (recommended): ALM may extend their lifetime, only up to a limit the app has set. Without a limit, nothing changes."
- "B: ALM extends it automatically for all live messages, up to a limit Rallar sets."
- "C: never extend it; only tell the app that its messages arrive too late."
- Answer: **"A: App sets a limit"**. It was the rule to test, not a mechanism. The one tried did not pass and is not built (section 6,
  "What three trials found"). Whether such a rule could land before ALM 1.0 was open at the time; the maintainer's words of 2026-12-28 in
  [D1378](../../docs/decisions/alm/d1378.md#d1378) answer it.

## 3. Principles

1. **A promise is never adapted** (ruling 3). Receipt mode, durability, ordering, audience and
   deadline stay what the send asked. Expiry is a promise to the audience about staleness, so the
   deadline is never moved, in either direction. One mechanism may end a send before its deadline:
   a send the estimate says cannot arrive in time ends `expired` at the sender (section 5.3). That
   ends the attempt early; it does not change the deadline, and its cost is a send ended that would
   have arrived, which the benefit gate counts (section 7). By ruling 12 the lifetime of `live` may be extended up to a limit the
   app sets; nothing does that today.
2. **A figure is a target inside bounds** (ruling 1). Each adaptive figure has a target (what the
   developer configured, or the platform default), a floor and a ceiling. The effective value never
   leaves the bounds. A developer can pin a figure, and a pinned figure is exactly today's
   behaviour.
3. **The wire carries intent and bounds, never a measurement.** The envelope already separates the
   requested policy from the effective one (`ALQosPolicyRequest` and `ALQosEffectivePolicy` in
   [`al-policy.ts`](../../packages/shared/al-contracts/al-policy.ts)). Adaptive values are computed
   by each node from its own observations. This agrees with the ruling of 2026-11-28, "Limits are
   contract, figures are configuration". Section 5.5 states which nodes adapt. One message departs
   from it: a receiver's `none-kept` report carries `lateByMs`, how far past its deadline a value
   came ([D1432](../../docs/decisions/alm/d1432.md)). Only the application reads it.
4. **The effective value is fixed at admission and stated.** A message's adapted figures are
   decided once, when it is admitted, recorded with it, and reported as a normalization note. A
   stored message replays with the figures it was admitted with, and a test injects the clock and
   the observations. A retry interval that grows per attempt is computed from the recorded figures
   and the attempt number, so it is fixed at admission too. Two decisions are not: a carrier
   hand-over and the early end of a doomed send read the estimate at the moment they decide. They
   are the named exceptions, and each records the estimate it read beside its outcome.
5. **Shedding has a stated order and a floor** (ruling 2). Under pressure ALM slows before it
   sheds, sheds `live` before `notification` before `command`, and protects the platform floor and
   every channel declared essential last.
6. **Every adaptation is visible.** The application reads the room's current QoS level and each
   effective figure; an operator reads the same per process. A shed or refused send ends as a
   typed value, as every ALM refusal does.
7. **An adaptive mechanism earns its place by measurement.** The repository has falsified an
   adaptive algorithm before: the four-arm gate of D262 showed no gain for the adaptive RETRY
   quota and the default became fixed, and the backlog admits a dynamic reservation hold "only
   behind an A-B-B-A benefit gate". Each mechanism here is adopted only when it beats the fixed
   figures on the severe profile and does not regress the nominal one (section 7).
8. **Estimator state is bounded, in memory and process-local**, as every ALM counter is. This plan
   adds no database write path and no estimate is stored. Principle 4 does change what an existing
   write stores: a durable message's recorded policy gains the adapted figures, and
   `assertPersistedALQos` accepts only `timeoutMs` for `ack` and `maxAttempts` for `retry` today.
   The slice that records them says so in its design and updates that validation in the same
   change.

## 4. What exists today

`normalizeALQosPolicy`
([`normalize-al-qos-policy.ts`](../../packages/shared/al-contracts/normalize-al-qos-policy.ts))
resolves a message's policy in stages: requested, defaults, capability clamp, authorization, live
state, consistency. `ALQosInputProvider.liveForMessage` feeds the live stage with `overloaded`,
`backpressured`, `connectedNeighborCount` and `hasAlternateRoute`. The stage is nearly empty:
`applyLiveState` clamps fanout to the connected neighbours, and `overloaded` and `backpressured`
feed the congestion plan. That stage is where adaptive figures are computed.

The figures, as the code has them on 2026-12-01:

| Figure            | Today                                                                                                         | Source                                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| ACK timeout       | 2,000 ms for at-least-once, on every carrier and every path.                                                  | `toDefaultDeliveryPolicy`                                                                                                                |
| Retry             | `exp-backoff`, 3 attempts. The timer re-arms at `nowMs + timeoutMs` each time: no growth and no jitter.       | [`compute-al-outbound-attempt-deadline.ts`](../../packages/shared/alm/outbound/attempt-deadline/compute-al-outbound-attempt-deadline.ts) |
| Lifetime          | `live` 1 s; `command` and `notification` 30 s; `fresh-until` 60 s, or 5 s when the type id ends `.typing.v1`. | `AL_CHANNEL_SEND_DEFAULTS`; `toDefaultMaxStalenessMs`                                                                                    |
| Live cadence      | `cadenceMs`, `retainNewest` and `drain`, fixed by the application, with no default.                           | [`al-publication-policy.ts`](../../packages/shared/al-contracts/publication/al-publication-policy.ts)                                    |
| Carrier hand-over | Per message, from counted triggers; no memory between messages and no reading of the deadline left.           | [`resolve-al-delivery-fallback-trigger.ts`](../../packages/shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts)                  |
| Receiver waits    | Edge-order entry window 500 ms; gap hold 7 to 10.5 s; repair budget 4.                                        | The [limits page](../../docs/rallar-alm-limits.md#ordering)                                                                              |
| Overload          | The application is told to "poll `rallar.messages.readUsage()` and slow down while `overloaded`".             | The [limits page](../../docs/rallar-alm-limits.md#capacity)                                                                              |

Two findings from reading them:

- **`exp-backoff` names a behaviour the timer does not have.** Every consumer reads the retry
  algorithm only as `none` or not `none`; the interval is the ACK timeout each time. Section 9 asks
  what to do about the name before 1.0.
- **The fixed ACK timeout has a measured cost, and it is on the server.** The limits page states
  that when ACK counting on the server runs more than one ACK timeout behind, the resend writes
  copies again: 987 of 8,400 copies written twice at 30 sends a second with +5 ms a round trip,
  with counting about 22 s behind. The resend is the WS server's live resend, whose interval is
  the larger of the message's ACK timeout and 2,000 ms
  ([`compute-ws-queue-box-server-live-resend-entry.ts`](../../packages/shared/services/ws-queue-box-server/live-resend/compute-ws-queue-box-server-live-resend-entry.ts)).
  The cause is the server's own counting under database load, not the latency of a path. A
  browser's estimate of receipt latency does not reach it, and a timeout that followed a 22 s lag
  would pass any ceiling near the target and most of a 30 s lifetime. The limit is ruled "Keep
  2 s, state the limit", with nothing planned to remove it. This plan does not claim it; section 9
  asks whether a server-side figure is wanted at all.

Signals ALM already produces and no policy reads: congestion episodes
([`al-outbound-congestion-episodes.ts`](../../packages/shared/alm/outbound/congestion/al-outbound-congestion-episodes.ts)),
dequeue timing and the open circuit's backoff in the outbound lane, receipt settlements, the server
clock samples of the browser connection, and the topology's RTT. Rallar Motion's adaptive
interpolation delay is a working jitter estimator, used for presentation only.

Clocks are not part of this plan. A deadline compared across devices is owned by
[shared time](./rallar-shared-time.md) and the browser's server clock
(`packages/shared-web/browser/connection/server-clock/`). An earlier note in this session said ALM
has no skew correction; that reading was of `packages/shared/alm` alone and is withdrawn.

## 5. The model

### 5.1 QoS levels

A session holds one QoS level per room and carrier, derived from observation with hysteresis so
that it does not flap. The level orders what ALM does; the names, the thresholds and the number of
levels are a proposal until the slice that builds them. Slice 2's record decides how many levels
the observations can tell apart, and fewer than five is an acceptable answer.

Slice 1's estimate has no room in its key: one WebSocket and one peer connection per remote
session carry every room (section 6). A room's level is therefore derived, not measured: on WS it
is the connection's, the same for every room of the connect; on RTC it could be taken from the
peers that room uses, but slice 1 keeps loss and backpressure per carrier, so one bad peer raises
them for every room. Whether the level is per room, or per carrier and set of peers, is asked
before the level model is designed (section 9).

| Level           | Meaning                                             | What ALM does                                                                                               |
| --------------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| **nominal**     | The path meets the targets.                         | Every figure is at its target.                                                                              |
| **constrained** | Latency, loss or backpressure is above the targets. | Timing figures move inside their bounds. `live` cadence slows toward its ceiling. Nothing is shed.          |
| **severe**      | The bounds no longer absorb the conditions.         | Sheds in order: `live` first, then `notification`. `command` and essential channels keep flowing.           |
| **floor**       | Only the minimum fits.                              | The platform floor and essential channels only. Every other send is refused at the call with a typed value. |
| **offline**     | The floor does not fit.                             | Today's behaviour: the room is left or reconnects. Adaptive ALM adds nothing below the floor.               |

The room is **online** while the floor holds. Section 7 turns that into a measured definition.

### 5.2 The floor

By ruling 2 the floor has two parts:

- **The platform floor**, fixed by ALM: room membership, presence, topology and layout control,
  and the receipt and repair controls of messages already admitted. Which frames these are on each
  carrier is not written down anywhere today; identifying them is part of slice 2. Part of this
  set is not ALM traffic: membership and presence have paths of their own. ALM can shed its own
  sends to leave room for them, but it can protect them only if something orders ALM and non-ALM
  traffic on a shared connection. Whether anything does is not verified; slice 2 answers it, and
  until then "protects the platform floor" means "sheds ALM's own traffic first".
- **Essential application channels**, declared by the developer. A `command` channel is shed last
  by default; a channel of any purpose may declare itself essential.

A channel's place in the shed order is `live`, then `notification`, then `command`, then
essential. The envelope already carries a congestion priority (`ALCongestionOptions.priority`, 0
for best-effort and 5 for at-least-once today). That priority orders by reliability and ruling 2
orders by purpose, so the two can disagree about one send. Whether the shed order reuses the
priority or replaces it is settled before the level model is designed, not during it (section 9).

### 5.3 What adapts and what does not

| Figure         | Signal                                            | Direction under pressure                                       | Bounded by                                              |
| -------------- | ------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------- |
| ACK timeout    | Receipt latency and its variation, first attempts | Follows the path, up or down                                   | A floor, the configured timeout's ceiling, the deadline |
| Retry interval | The ACK timeout above, the attempt number         | Grows per attempt, with jitter                                 | The message's remaining lifetime                        |
| `live` cadence | Backpressure, congestion episodes, the QoS level  | Slower; recovers in steps when clean                           | `cadenceMs` as the floor, a declared ceiling            |
| Carrier choice | Lifetime left against each carrier's estimate     | Hands over while the other carrier can still meet the deadline | The carriers the send allows                            |
| Doomed send    | Lifetime left against the estimated one-way delay | Ends `expired` at the sender instead of being sent             | A stated margin; the deadline itself does not move      |
| Receiver waits | Inter-arrival jitter per stream                   | Follows the stream                                             | A floor, today's fixed value as the ceiling             |
| Shed order     | The QoS level                                     | `live`, `notification`, `command`, essential                   | The platform floor                                      |

Never adapted: the receipt mode, durability tier, ordering, audience, deadline, retry count and
repair budget of a send; the size limits; the server's capacity figures, which the ruling of
2026-11-28 makes configuration; and the ceiling of one hop-ordered track, whose ruling is a typed
refusal (#1002). Adaptiveness must not hide a stated limit: a limit stays stated, and a refusal
stays a refusal.

### 5.4 Where it lives

1. **The contract.** A figure gains bounds and a pin beside its target in the requested policy.
   Where an adaptive mode is a new algorithm name, the existing `supported*` capability lists let
   a peer without it fall back with a `downgraded` note. The [upgrade rule](../../docs/rallar-alm-upgrade-rule.md)
   keeps no compatibility window, so the addition needs no migration; the persisted-policy
   validation is updated in the same change.
2. **Estimators.** One bounded, in-memory estimate per path: receipt latency and its variation
   per connection on WS and per peer on RTC, loss and backpressure per carrier (slice 1, section
   6). Inter-arrival jitter per stream is a receiver's figure and is not built yet. Pure update
   functions over settlement observations; only a first attempt's receipt counts as a latency
   sample. A `hop`, a `subtree`, a `receiver` and a `leader` receipt each time a different
   path, so a latency estimate is kept per receipt mode and never mixed.
3. **Normalization.** The live stage reads an estimate snapshot and writes the effective figures,
   each with a note that states target and effective value.
4. **Admission.** The effective figures are recorded with the admitted message, beside the retry
   timing it already records.
5. **The application and the operator.** The QoS level and effective figures are read through
   `rallar.messages.readUsage()` and the admin realtime read. The estimates themselves are not: by
   ruling 5 they are read through a diagnostic browser read outside the 1.0 surface.

### 5.5 Which node adapts

A message's policy is normalized in more than one place: in the sending browser session, in the WS
server's outbound planning and receipt terms
(`packages/shared/services/ws-queue-box-server/`), and in an RTC relay
(`packages/shared/multicast/web-rtc-overlay-multicast-manager.ts`). Each has timers of its own
that read the effective ACK timeout: the browser's receipt wait and the server's live resend are
two of them. If every node adapted from its own observations, one message would carry a different
effective figure at each node.

The proposal, until a mechanism's design says otherwise:

- **Only the sending browser session adapts.** The server and a relay keep normalizing to the
  target, as today. Slice 1 measures in the browser session only.
- **Each mechanism's design lists, per figure, every node whose timer reads it**, and states for
  each pair of nodes whether their values must agree and what happens when they do not.
- **A server-side or relay-side adaptive figure is a separate decision**, put to the maintainer
  (section 9). Section 10 already rules out an adaptive server capacity figure; an adaptive server
  timing figure is not ruled either way.

## 6. Delivery horizon

Only the next two slices are concrete. Both are measurement only and change no behaviour. Each is a pull request of its own with its own design.

### Slice 1: link estimates, observed and reported

A browser session computes a bounded estimate of receipt latency and its variation, loss and
backpressure from the settlements it already observes, and reports it. No policy reads it.

Three things the design settles first:

- **The key.** Latency is kept per receipt mode (section 5.4). Over RTC the path is a peer. Over
  WS the design states whether one connection carries every room of the connect; if it does, a
  per-room WS estimate splits one path into thinner samples, and the WS key is the connection.
- **A room with no receipts.** A best-effort `live` send settles no receipt, so a room that sends
  only `live` gives no latency sample. The estimate then states "no sample", never a figure. The
  design names which of the signals no policy reads today (section 4: the browser's server clock
  samples, the topology's RTT) can stand in, and with what meaning.
- **Where it is read.** By ruling 5 the estimate is read through a separate browser read, marked
  diagnostic and stated as outside the 1.0 public surface. Nothing is added to
  `rallar.messages.readUsage()`, and the page sends no estimate to the server. By ruling 6 the
  read is `rallar.messages.readLinkEstimateDiagnostics()`, and its documentation states that its
  shape may change.

What the code settled, read on 2026-12-23 (the pull request holds the citations):

- **The key has no room in it.** One WebSocket carries every room of a connect, so the WS key is
  the connection, per receipt mode. One peer connection per remote session is shared by every
  room, so the RTC key is the peer, per receipt mode. A settlement names no room.
- **Leaving a room clears nothing, and cannot.** Nothing in the outbound stack is cleared on leave
  today, and with no room in the key there is no room state to return. The estimate lives for the
  connect, as the congestion episodes do; its paths are capped; and a path with no new sample for
  a stated idle bound states "no sample" again. That is what the peers of a left room become,
  unless another room still uses them.
- **A sample is timed on a monotonic clock, not on a settlement's `atMs`.** `atMs` is the server
  clock's work estimate, which includes each clock sample's own round trip and steps at every
  renewal. The owner of the estimate stamps each observation from an injected monotonic clock.
- **A first attempt is recognised by its attempt identity.** A receipt names the message, not the
  attempt. A message is a sample only while every send of it belongs to its first dispatch: the
  identity `initial` for an immediate send, the queue row's claim for a dequeued one. Over RTC a
  message one of whose copies was not submitted at its first run is no sample either, because a
  settlement does not say which copy went to which peer.
- **An attempt with no receipt is not loss.** Best-effort sends and control sends pass through
  the same sinks and are never acknowledged. Loss is counted from receipt-timeout resends (the
  ACK timeout over RTC and for a WS `hop`, the first-hop wait for a WS `receiver`) and spent
  receipt budgets, per carrier, because a resend names no mode and no peer.
- **A relay's forwards are measured with the session's own sends.** A forward is acknowledged by
  its child and resent on its own ACK timeout through the same runtime, and a settlement names no
  origin. The path is the same peer, so the latency sample is a true one; the loss counts of a
  relaying session include other origins' traffic. Section 5.5 lets only the sending session
  adapt, so a mechanism that reads RTC loss says how it treats a relay (section 9).
- **The stand-ins, named and not built.** The server clock's round trip is the browser-to-server
  hop on the same socket, without ALM's work at either end; samples above 500 ms are refused, so
  it is censored on a slow link. The RTC heartbeat's round trip is the hop to one peer on the same
  data channel, measured by only one side of each pair and for at most five peers a room. Neither
  is retained in the browser today. Each could stand in for a `hop` receipt as a lower bound, and
  for no other mode.

- Acceptance: the estimate is a pure function of injected observations and clock; its state is
  capped, lives for the connect, and a path returns to "no sample" after its idle bound; the
  diagnostic read states it, with "no sample" where it has none; no send's effective policy, timing
  or outcome changes, which the existing ALM unit and lane suites show unchanged.
- Validation: unit tests of the estimate under seeded latency, loss and retransmission (a retried
  receipt is not a sample; receipt modes are not mixed); the shared-web public API snapshots and
  browser bundle-boundary checks for the diagnostic read.

### Slice 2: the severe-environment profile and the definition of online

The ALM conformance lane gains a profile that runs a steady stream of messages and a few existing
cells (ruling 9) under stated impairments
(latency, jitter, loss, a bandwidth cap, backpressure) as an observation that no merge waits on,
and records how today's fixed figures behave: completion within the deadline, copies written
twice, delivered age, time to recover after the impairment ends.

- **The impairment harness comes first, and is most of the slice.** Before it, the repository had no
  network impairment below the application for the lane, and the "+5 ms" figures of the limits page
  are database latency. The search of 2026-12-23 that found "none for latency, jitter, loss or a
  bandwidth cap on WS or on WebRTC" was too broad, and is corrected here from the code read on
  2026-12-24: the lane already had a scripted fault port in the sending page
  ([`transport-fault-port.ts`](../../packages/shared/transport-faults/transport-fault-port.ts)),
  with seeded loss on `ws` and `rtc` and seeded jitter and a fixed delay on `ws` only, and full-scope
  cells use it. That port acts on one page's own sends of one message type. It does not delay or
  silently lose an RTC frame, reaches no frame the page receives, no receipt, heartbeat or
  signalling frame, composes no two impairments on one frame, and counts no bytes, so it cannot
  state an operating point for a whole path. The harness is built and merged (#1339).
  The profile follows it in #1358.
- **Where it is applied, by ruling 7: relays below the application.** A TCP relay stands in front
  of the API, and a UDP relay carries each peer connection, the page's ICE host candidates rewritten
  to it by the test (`packages/shared-test/network-impairment/`). A lane run opts in through
  `RALLAR_BLACK_BOX_ALM_RELAYED_API_PORT` and may state one impairment per relay for the whole run
  in `RALLAR_BLACK_BOX_ALM_NETWORK_IMPAIRMENT`; without the first the lane is unchanged. In test code
  a relay's impairment can be replaced or stalled during a run, which answers the time of the change
  and the traffic since that relay's impairment was last set. No lane cell does so yet: the profile's "time to recover" is built on it.
- **How a seed reproduces an impairment.** Each link, one direction of one connection, follows a
  sequence derived from the seed and the link's name. A UDP link is named by its two pages' roles and
  the order of their connections (`sender>receiver#1`), never by a port. Every TCP connection follows
  the one sequence of its direction.
- **Stated limits of the profile.** Every record it writes repeats them:
  - **No single-frame loss on `ws`.** TCP delivers or closes. A `ws` operating point states
    latency, jitter, a cap and stalls; a loss figure is an `rtc` figure only.
  - **No impairment of one message type, and no reading of frames.** A relay acts on a path and
    counts its bytes and packets. The lane's fault port keeps the per-type cells, and which frames
    are ALM's (the platform floor below) is answered from the page, the server and the code.
  - **No bit-for-bit reproduction.** The seed fixes the decision for the n-th unit of each link,
    not which bytes that unit carries, so two runs share an impairment schedule and not a history.
    Two runs that send different numbers of packets meet the same losses at different moments. The
    run-to-run spread states the rest.
  - **Link names are not fully stable.** Two connections of one pair of pages that start together
    are numbered by whichever carries a packet first, and two pages of one browser context share a
    role, so the page that sends first decides their links' names.
  - **One impairment per relay.** It applies to every link of it. A point for one member or one
    direction is not built, and is hard on TCP, where every page connects from one address.
  - **The whole path, set-up included.** The TCP relay impairs a page's HTTP requests and RTC
    signalling with its WebSocket, on every carrier; the UDP relay impairs the ICE checks and the
    DTLS handshake with the data.
  - **A latency is also a cap on TCP.** The relay holds at most 256 KiB a direction, so a direction
    carries no more than that per latency: 2.6 MB a second at 100 ms.
  - **A stall on TCP starts at the relay.** A slow reader still gets what was already written to its
    socket: 4.3 MB in one measurement on loopback, nearly all of it in the kernel's buffers. A reader
    that keeps up gets nothing more.
  - **IPv4 UDP host candidates only**, so a relayed page connects only to pages of the same test.
  - **No router queue model** beyond the relay's own: a serialisation queue behind the cap and a
    tail drop at a stated backlog on UDP. TCP's congestion control sees only the delay.
- **A run** (ruling 8). Three players connect through the relays on a good network and settle for 30 s.
  The network is then bad for 60 s, returns, and is watched for 60 s more, and the last commands are
  given their lifetime to arrive. Joining on a bad network is not measured.
- **The existing cells** (ruling 9). After its stream each run takes four of the lane's cells through the same
  condition, each on pages of its own and unchanged: `missing-recipient-retry` for receipts, `edge-order-stream`
  for ordering, `hand-over-mid-stream` for the hand-over, over the fallback carrier only, and `delivery-reload`
  for the rejoin. The network turns bad once every role is armed, and is good again before the reload. A cell
  passes, fails with its reason or is not run with a reason, and never fails the run. In the first trial runs, one
  seed each, every cell passed on every condition tried. Their sends are over in 0.5 to 7.5 s, before the seed's first
  stall, so a pass says nothing of stalls. The stream measures those.
- **More than one severe point** (ruling 10), so that a later mechanism is not tuned to a single one.
  Each figure's origin stands beside it, here and in every record:

  | Condition                     | Each way                               | Stalls                       | Loss, `rtc` only | Origin                                                                                                                                               |
  | ----------------------------- | -------------------------------------- | ---------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
  | Good                          | nothing added                          | none                         | none             | the nominal profile                                                                                                                                  |
  | Mobile-like, bad for 150 s    | 40 to 150 ms                           | 0.5 to 2 s, about every 30 s | 2%               | chosen, in #1268; the 150 s by the orchestrator and the session, so that a run holds four or five stalls                                             |
  | Poor                          | 100 to 400 ms                          | 1 to 5 s, about every 15 s   | 5%               | chosen, in #1268                                                                                                                                     |
  | Narrow                        | 50 ms, 240 kbit/s                      | none                         | none             | 50 ms published (RFC 8868, read in a search extract); 240 kbit/s from a third-party copy of Apple's EDGE preset; the load, slightly above it, chosen |
  | Past the limit, bad for 150 s | half of 1.5 times the connection limit | none                         | none             | computed from the build; the 1.5 chosen, the 150 s ruled (D1345)                                                                                     |

  The profile refuses to run a condition meant to be under the connection limit that is not. Loss is an
  `rtc` figure. A stall delays bytes on `ws` and drops packets on `rtc`. Nothing was measured on real
  phones.
- **Online** (ruling 11) is judged for each second and player: the page is connected, the server lists
  the player in the room, and every `command` due to them in that second was sent and arrived before the
  deadline the message itself carries. A second can be judged only once its commands have arrived or
  expired. A silent socket stays listed until its 120 s lease lapses, so "listed" lags a real drop.
- **Recovery is two figures**, defined by this slice's session and the orchestrator. "Until online" is
  the time from the network's return to the moment from which the room stays online; short stalls leave
  it near zero, because a delayed command still meets its deadline. "Until back to normal" is the time
  to the first ten seconds in a row in which the median delivered age is at most 50 ms above the
  median of the run's own settled phase, every message sent arrived and no publisher fell silent. If
  there are none, the result is "not recovered". The settled 95th percentile is no reference: over `ws` a
  healthy network has a long tail, which hid 100 ms more on each message. The 50 ms hide a lasting delay
  under about that. Twelve registered
  runs on PostgreSQL say where the figure may judge a mechanism (D1351): over `rtc` and
  `rtc-with-ws-fallback`. Over `ws`, whose healthy tail is long, it is reported only. Past the
  limit, whether and when a page gave up is recorded first, and the return after a triggered reconnect
  separately.
- **The noise of the baseline.** The baseline runs each seed once (D1347), and "mobile-like" twice over
  all three carriers (D1348), which gives the run-to-run spread of each measure for that condition. The
  two identical runs also test the method of section 7: where they differ clearly on any measure, that
  is reported before any comparison is run. The whole set, lane cells included, is about 10.5
  runner-hours by calculation (D1349); its report states how many sends of each cell began during a stall.
  Outcome: 4 of about 200 measures came out clear, where chance allows about 10, so the method stands.
- **PostgreSQL in its own process, for all three carriers** (D1343, ruled by the maintainer on 2026-12-25). The in-memory API runs its database in the one thread that also passes
  messages on. On a healthy network that blocks the thread for 50 to 53 ms at the worst of a median
  second, against 2 ms with PostgreSQL 16, and the settled 95th percentile of `live` over `ws` is 72 to
  107 ms against 42 to 61 (two runs each, alternating). Over `rtc` both read 16 to 20 ms. Each run gets a
  fresh database. All runs in memory stay trials. What is left over `ws` after a `command` has no known
  cause, and every record says so. The figures are of one machine and are not production figures.
- **A hypothesis for slice 3, from trial runs before #1268.** After a mobile-like network over `rtc`
  returns, `live` is back to normal at once, so there is little recovery time to win. What is missing is
  sent in a stall or in the 3.5 s after one, reaches the receiver and is refused there as expired. The
  baseline shows the same over `rtc`: 100% of what is sent in a stall and 40% of what follows it is lost. Over `ws`
  what follows a stall arrives.
- **Three players form a star.** The server builds a tree from 5 players on, and only a tree follows a
  page's report of a dead RTC link (#1289). So the baseline does not exercise that repair, and every
  record states this limit.
- It records slice 1's link estimate in each phase, which section 5.1 needs to decide how many levels
  can be told apart.
- **The platform floor per carrier** (section 5.2), for three players, from trial runs on the in-memory API:
  - **Which frames** (read from code). On the API connections the platform sends session and presence
    heartbeats (HTTP, every 20 s), the client state that follows each, a server-clock sample (15 s), RTT
    reports (5 s for each pair) and, on a change, topology, room state, signalling and dead-link reports.
    On a peer connection it sends a ping (5 s) and the browser's own ICE, DTLS and SCTP traffic. ALM's are
    the application messages, ACKs, NACKs, repairs, receipts, ordering reports and resends.
  - **Which path** (read from code). Client and room state, topology and signalling are the platform's, but
    pass through ALM's own queue, so ALM could order them. Heartbeats, clock samples, RTT and dead-link
    reports and pings do not.
  - **How much** (measured, in trial runs). After the first minute the room's API connections carry 3.8 KB a
    second without ALM (14 runs), and a peer connection about 90 bytes a second each way (6 runs). That is
    at most about 5% of a busy connection of the profile.
  - **Nothing orders the two on a shared connection** (read from code). A WebSocket is one first-in,
    first-out buffer at each end. The work queue goes by time, and a message's congestion priority is
    recorded and orders nothing. Pings share ALM's ordered data channel, and no channel states a priority.
    Only the heartbeats are apart, on their own HTTP connection.
  - **What follows** (computed, not measured). A page held its sends back at 256 KiB unsent, which is 8.7 s
    of queue at 240 kbit/s (128 KiB and 4.4 s since D1429), while a clock sample is refused above a 500 ms round trip. So "protects the
    platform floor" can only mean that ALM sends less, and earlier, until something orders the two.
  - **Limits.** The relays count bytes and read no frames. Their cap is for each connection and direction, so
    in "narrow" the HTTP heartbeats do not compete with ALM. The settled phase ends before the first
    heartbeat, so it carries less platform traffic than the recovery it is compared with.
- **Two steps.** #1358 is the instrument: the profile, its conditions, measures, summary and workflow. It
  holds no baseline, and a condition the build cannot connect within is refused with its reason. A record says it is
  a trial when its phases, build, checkout or database are not the profile's own; a clean run since #1268 may be
  part of a baseline, and is one only when the baseline's pull request takes it.
- **The baseline is taken**, on 2026-12-25 on 9da1c8327, with the runs that D1347 to D1349 set: 90 of 90 recorded, 9.5
  runner-hours. Its report is [`alm-severe-baseline.md`](../../playground/alm/alm-severe-baseline.md).
- Acceptance: each operating point's impairment schedule is reproducible from a seed, within the
  limits above; the record, with its spread, is
  the baseline every later mechanism is compared against; it claims nothing about hosted scale.
- Validation: the lane's own run of the profile, plus the reachability check for any new test file.

### Slice 2b: settings that can never work

The maintainer asked on 2026-12-26 for "spots in which the users of Rallar and ALM can configure them
into an impossible situation where they achieve no QoS at all", and after the review answered "Add and
start the slice". ALM mostly checks each setting alone: not whether the settings fit each other or
the room.

Measured on `main` at `49f0f466` with throwaway simulations of the real planner, RTC runtime and
publication stage (no browser, one run each):

| Setting                                                                  | Result                                                           | What the sender is told         |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------- |
| `ttlMs` 0 or `ttlHops` 0                                                 | Accepted by the validator; every message expires at once         | `expired`                       |
| `ttlMs` 250, 300 ms a link, room of five                                 | 0 of 10 reached anybody                                          | Best effort: nothing            |
| `ttlHops` 2 in a chain of five                                           | The third and fourth step got 0 of 10                            | Nothing, or `receipt-exhausted` |
| `fanoutLimit` 1, four neighbours                                         | One neighbour got 10 of 10, the others 0                         | Nothing                         |
| `random-k` 1 of 4, 2,000 messages, session ids as UUIDs                  | 1,734, 199, 64 and 3; in a second set 1,311, 411, 233 and 45     | Nothing                         |
| `semantic-key` dedup, 10 updates of one `resourceId`                     | Each recipient got 1 of 10                                       | All 10 receipts complete        |
| `live`: 60 streams, a value each 2 s, 1 s lifetime, one message a 100 ms | The same 10 streams were sent, 50 never                          | `expired`                       |
| `live`: 40 streams at 10 Hz, drain 64, the RTC limit of 20 a second      | The same 20 streams passed, 20 never; with drain 2 all 40 passed | `rejected`                      |
| `drain.bytes` below one envelope                                         | Nothing sent                                                     | `rejected`, `oversized`         |
| Receipt timeout 50 ms, 150 ms a link                                     | All arrived, in four times the copies                            | All 10 `receipt-exhausted`      |
| `cadenceMs` 5,000, 1 s lifetime, a value each 2 s                        | 6 of 29 values sent                                              | `superseded` or `expired`       |

A burst of 64 sends did not open the circuit breaker: the carrier took 20 and refused the rest.

- Outcome: a setting that can never deliver is refused where it is stated, with a typed issue, and a
  valid setting never starves the same recipients or streams for good or reports a delivery that did
  not happen.
- Part 1, refusals: only what cannot work on any network or in any room. A refusal changes the public
  surface, so its list goes to the maintainer before it merges. The maintainer answered "A: Refuse all eight" on
  2026-12-26 (D1384), and six of them are refused at the call; the two on `semantic-key` fall away, because 1.0 ships
  without it (D1388). A receipt timeout of 0 is not among them: D64 gives it a
  meaning.
- Part 2, defects, each reproduced by a failing test first: the skew of `random-k`, and the `live` streams served first
  every time. The receipts under `semantic-key` were listed here too; the maintainer ruled "A: Keep and document" (D1382).
- Result of part 2, 2026-12-26 (D1381, D1382): `random-k` and the `live` streams are repaired. The `live` fault was wider
  than the table: it also met more than 64 streams, and `ws`, where the page does not learn what the server refused. Over
  36 settings a carrier, those with a stream below a quarter of the mean went from 18 to 0 on `rtc` and from 36 to 1 on `ws`, where a stream can still wait minutes in
  other settings. The uneven shares left on `ws`, the meaning of a `semantic-key` receipt, and `fanoutLimit`, which always keeps the same first neighbours, are stated on the
  limits page.
- Added to part 1 on 2026-12-26, asked on its own and refused at the call: a `peerId` on `sendRtc`, which sent to the whole
  room (D1402).
- Both parts are built, and the slice stays open for three follow-ups, each its own pull request, in this order:
  1. A receipted send whose stated list leaves nobody who is in the room reads `rejected` instead of `acknowledged`, on
     every carrier. The maintainer answered "A: Reject chosen lists" on 2026-12-26. Alone in the room, or with everyone
     else skipped, it still reads `acknowledged`; on a granted topic `rtc` alone refuses the second as `unsupported`.
     The server refuses before it stores anything: "A: Refuse first". **Built** (D1433).
  2. Two wrong reports on `ws`, evidence first. The orchestrating session, not the maintainer, agreed them as small pull
     requests of their own after D1433:
     - A command that the server handled can read `expired`, because its receipt waits for players who are never sent it.
       The players a receipt expects and the refusal of a list that names nobody come from the same function
       (`toWsQueueBoxServerFrozenAudience`), so a change there must not refuse a list on a server-only topic by mistake.
     - Suspected, not yet run: a send to one player that arrived reads `failed` when the player has left by the time a copy
       is sent again, because the server refuses the copy instead of answering it from the receipt it holds.
  3. `fanoutLimit` picks other neighbours for each message. The maintainer answered "A: Different neighbours" on
     2026-12-26.
- Found by the full connection trial (D1483) and repaired: a `command` sent shortly before its connection ended never read an outcome, also after the page was back (D1489).
- Found by a review of that repair and repaired: a stored `rtc-with-ws-fallback` send lost its way over the server when its connection ended and the page connected again (D1493).
- Not in this slice: what depends on the network or the room (lifetime up to the app's limit, receipt
  timeout from the measured round trip, hops from the layout's depth) and telling an app that a
  recipient of `live` gets nothing. They follow the lifetime trial.
- Open against section 5.3: a doomed send ends `expired` before it is sent. With a lifetime below the
  route's delay that rule guarantees that nothing arrives, so it can only apply once the lifetime the
  app allows is used up.
- Validation: focused unit tests, the public API snapshots, the bundle budgets, and the ALM lane, which runs in
  the gate at each pull request's handoff.

### Later outcomes

None waits on ALM 1.0 ([D1449](../../docs/decisions/alm/d1449.md)). The report of D1432, the first change of behaviour,
adapts nothing by itself: it tells the application, which sets the lifetime.

Outcome-shaped, in the order current evidence suggests. Each needs its own design and its own
benefit gate, and the order follows what slice 2 measures. A mechanism that touches `rtc` delivery
also needs a severe point with at least 5 players before its benefit gate, because the baseline's
three do not exercise the dead-link repair (slice 2).

**Slice 3 started with a new decision of the maintainer, taken with the baseline's numbers** (D1378, D1379, 2026-12-26). Asked
on 2026-12-25 whether this work is on the right path, and told that no slice so far improves ALM and that
adaptive behaviour is not shown to help (D262 found no gain for an adaptive retry), the maintainer answered:
"finish 1358 and the baseline, then we decide on slice 3" (D1356). Between the baseline and that decision a
small step of its own measures a slow, overloaded device (D1357), which the profile does not cover.

The baseline's report is what that decision rests on. For each weakness it states the size with its spread, the
conditions and carriers it appears on, what is known of its cause and what is a hypothesis, and whether a plain
correction would remove it or it needs something adaptive. It says as plainly when a weakness of the trials does
not show. The weaknesses it looks for:

- `command` copies lost on "poor" over `rtc`;
- messages reported failed that had reached every receiver;
- `live` lost in stalls and in the seconds after them;
- `live` that will be too old, in the queue it shares;
- tries charged for copies that never left the page;
- the server's second copies into a connection that is still full.

- **Timing follows the path.** In the sending browser session, retries grow with jitter and the
  ACK timeout follows observed receipt latency inside its bounds. Its named measure comes from
  slice 2's record. It is not aimed at the server's duplicate copies (section 4), which a browser
  figure does not reach.
- **`live` slows before it fails.** A `live` channel's cadence stretches toward a declared ceiling
  under backpressure and recovers in steps, so "slow down while overloaded" becomes the platform's
  work. **Three forms tried, none shown to be worth building** (D1484, [report](../../playground/alm/alm-live-pace-trial.md), uncounted pilots only). With 500 kbit/s of upload over `rtc` the newest value was younger than 500 ms for 9 to 37 % of the time under the last form, against 3 % today and 99 to 100 % at a fixed 200 ms.
  Over `ws` it beat no fixed pace by that measure, but its picture stood still least at 100 kbit/s. The last form forgets a late answer and comes back at once; recovery in steps, as worded here, was not tried, nor a pace that stays below what the path carries. A fixed slower pace is no general answer either: with fallback, one that does not fit
  the upload keeps values from the server path, and the harm of a slower pace in AR Eye Hunter (D1445) was not reproduced. On the trial's bench, with fallback at 400 kbit/s, one run of
  a fixed 200 ms with the form of #1514 gave 84 and 86 %, against 2 to 7 % for today and for the fixed pace alone.
- **QoS levels, the shed order and the floor.** The level of section 5.1 is derived and stated;
  shedding follows the order of ruling 2; a send shed at the call is refused with a typed value.
- **What the addendum of the baseline's report changes** (2026-12-26). The evidence is one game, AR Eye Hunter, with three
  players and only the director's uplink weak, two runs each; the server path never lost packets. Judging `live` alone, by a fixed limit or by a
  measured rate, was not shown to help. The report judges that one plain
  correction comes first: once an uplink is full, what has a fallback goes over the server and stays there, 60 s at first. It changes what `rtc` with fallback means, can hold a server path that carries almost nothing, and can be tripped by a page that stalls, so it is the maintainer's to decide. It was tried in three forms and none passed (D1378, D1448). The room record in every message is repaired (#1407). The server's second copies on a narrow `ws` connection no longer show since #1374. An overloaded device fails alone and comes
  back by itself.
- **What three trials found.** All three are finished, and none of their code is on `main`.
  - **The first switch to the server while an upload is full** (D1378, [comparison](../../playground/alm/alm-server-path-hold-comparison.md)). It brings `live` in time from 35 % to 96 % with three
    players, but it starts on a good network and misses more `command` copies while the weak player's connection to the server is silent, so it broke its rules. With 7 players it shows no clear gain for the weak player at 384 kbit/s; at 1,000 kbit/s it does, measured in the trial of the later forms.
    Always using the server broke a rule too. AR Eye Hunter reaches 100 % on 1.25 Mbit/s by sending less, without a platform change, at the price of about 4 positions a second and not 8.
    On 1.0 Mbit/s it fitted only on a busy machine that sent below the full rate (96 %): at the full rate it needs about 127 of 125 kB a second (calculated), and five runs of another session without painting gave 51 to 87 %.
    **Two later forms were tried and none is proposed** (D1448, [report](../../playground/alm/alm-server-path-later-forms.md)). `live` alone over the server made AR Eye Hunter's other messages arrive far less often in time at 625 kbit/s and started falsely there in a page that stalls. `live` and `notification` together lost more
    `notification` copies when the server fell silent, 1.3 of 100 more than today, though `live` in time rose by 25 points and fewer `command` copies were lost.
  - **A `live` lifetime that stretches to the app's limit** (D1383, [report](../../playground/alm/alm-live-lifetime-trial.md)). The scenario is real, and today's default of 1,000 ms repairs it over `ws`. The stretching rule
    does too, but is worse than that fixed lifetime with a full uplink. Over `rtc` at 350 ms no lifetime repairs it. The report also argues against ending a doomed `live` send early (section 5.3).
  - **Sending less when every route is bad** (D1379, [report](../../playground/alm/alm-shed-trial.md)). Nothing adaptive was shown to help, as in D262: every part that won is a fixed figure. In a room of 3 a later resend and refusing by waiting time
    raised the weak player's `command`s in time by 17 points over `ws` and 46 with fallback, with a limit at the server as well by 44 and 53. The price over `ws`: 3 to 5 % of its own `notification`s arrive in time, 58 to 68 % today.
    In some conditions healthy players lose `live`, and in a room of 8 with fallback some `command`s. The later resend with the server's limit alone gave 23.5 points over `ws` at no price found, in the one condition it was run in, and 9.4 with fallback, below the 10 asked for. Over `ws` the connection was lost in every judged run.
    In a room of 8 over `rtc` a weak player harms the healthy ones first; no repair of the lane passed, and a mesh from 5 players failed too. With the judged mix, a path of 160 kbit/s is full without any `live` past 17 sending players at most (calculated).
    Followed up: a room that stays online (D1447, [report](../../playground/alm/alm-room-online.md)). Three forms of the rule that ends the connection were measured and none is recommended: a player who stays longer receives less, because the server's queue for its socket is emptied only when the socket ends, and without the rule that is about every 5 minutes. A `command` given up while it has time, from the severe baseline, was tried and stopped (D1446, below).
    An ordered `command` a player gave up no longer reads as `acknowledged`: the player stays silent, and the sender reads `failed` or `expired` ([D1494](../../docs/decisions/alm/d1494.md#d1494)).
- **Three candidates from the trials of slice 2.** The figures here are of few runs of one seed, the first two of
  "poor" over `rtc`. All three weaknesses show in the baseline, whose
  [report](../../playground/alm/alm-severe-baseline.md) has their size and what is known of their cause.
  - **`live` that will be too old does not fill the shared queue** (one run). Messages, resends and
    receipts share one ordered channel. It held 64 KiB after 5 to 6 s, and 96 of 1,108 `live` copies
    arrived: 548 were dropped at the full channel and 287 arrived expired. Stalls and the 3.5 s after them
    explain about a third of the loss.
  - **A try is charged only for a copy that left the page** (five runs). A `command` to a recipient whose
    channel is full ends after 8 to 10 s of its 30 s; 11, 7, 11, 13 and 8 of 236 copies never arrived. This is the
    hold per recipient that the [limits page](../../docs/rallar-alm-limits.md) names, and the maintainer
    kept the limit for 1.0 (D1346).
    **Tried twice and stopped** (D1446, [first](../../playground/alm/alm-command-kept-trial.md) and [second report](../../playground/alm/alm-command-kept-second-trial.md)). With three players on a poor network it brought the copies missed from 12.8 to 0.4 of 236. With five it broke limits in both trials: the outbound work, in the second
    for each copy that arrived in time. In the second it missed clearly fewer `command`s in every place, but ordered ones were not shown safe; in the first, with one weak player and ordered `command`s, more were missed than without it. The next attempt is "Timing follows the path" above: the wait before a resend follows how quickly confirmations really arrive.
  - **The server sends no second copy into a connection that is still full** (one run of "narrow" over `ws`).
    The page that only receives is offered twice its cap. 23 of its 120 `command` messages arrived after
    their 30 s and were refused as expired, while the server published 295 messages again in that
    minute. How much those copies added to the delay is not measured.
    **Tried with the page's own second copies and a limit on `live` at the server, and not enough** (D1483, [report](../../playground/alm/alm-full-connection-trial.md), 110 counted runs). Together they brought the weak player's `command`s in time up by 30.6 ± 7.1 points at 160 kbit/s,
    but by 5.2 ± 4.0 at 40 kbit/s with text like a game's, where 10 were asked for. The limit alone did harm, and both together probably the same: a sender is about 30 s longer without a `live` value arriving and without being told. No second copy turns the wrong "failed" of about half of the weak player's `command`s into no end at all. A fault of `main`, a weak upload that switches the compression of the download off, probably takes most of the gain at 40 kbit/s; with it repaired the question needs a new trial.
- **Deadline-aware carrier choice.** A hand-over happens while the other carrier can still meet
  the deadline, and a send that cannot arrive in time ends at the sender. It follows the fallback
  continuity design (#1006).
- **Receiver waits follow the stream.** The edge-order entry window and wait cap follow observed
  jitter, with today's values as ceilings.
- **The server's slow-down hint.** The server states a retry-after or slow-down to a sender it is
  about to refuse, once capacity enforcement (the counting-only gates of #994) is built.
- **The documents.** The guide gains "What adapts and what you can rely on"; the limits page
  states each bound; the runbook names the level and estimates an operator reads.

## 7. Evidence

- **The baseline** is slice 2's record of the fixed figures on the nominal and the severe profile.
- **The benefit gate.** A mechanism is adopted when, at equal work, it improves a named measure on
  the severe profile (completion within the deadline, copies written twice, delivered age, time
  online) and regresses none on the nominal profile, in an A-B-B-A comparison as D262 used. A
  mechanism that fails the gate is not merged as a default, and the finding is recorded.
  - A difference counts as an improvement or a regression only when it is larger than the
    run-to-run spread for that measure, judged as the next point says.
  - **One run for each seed, a second only where it is close** (D1347). Set before any comparison:
    - Before its runs the mechanism names one measure, the conditions and carriers it is for, and the
      smallest gain worth having. It also names either one deciding place, or none: without one, the
      gain counts as shown only when it is clear in every named place. The other measures are watched
      for a regression. Recovery over `ws` is neither (D1351).
    - Each condition and carrier is judged alone. The two builds are compared seed by seed, which gives
      five differences. Their mean is clear when it is further from zero than 2.78 times their
      standard deviation divided by the square root of 5, the 95% interval of five pairs. Otherwise it
      is close.
    - The spread is that of the five differences themselves, from the runners the comparison ran on. No
      spread is carried over from another condition, carrier or machine.
    - Both builds of a pair run in one job on one runner, one after the other. Hosted runners have processors of
      several models, so on two of them the machine would be part of the difference. Each run's file names its
      `processor`; the baseline's own files do not, and its report names them from the jobs' logs.
    - "Narrow" over `ws` is no severe condition on a `main` with #1374, which compresses every API-v1 WebSocket: the profile
      then uses about 6% of the link, and messages that shrink like a recorded game's would use about 12%, by calculation.
      The profile's filler stays as it is. A run records the compression setting, and runs that differ in it are not
      joined.
    - A second run of each seed, on both builds, follows where the named measure is close or a watched
      measure is clearly worse: with many watched measures, one is expected to look worse by chance.
      The first runs are A then B and the second B then A, so together they are the A-B-B-A.
    - Of the two runs, each seed's differences are averaged first. Five values remain, so 2.78 stays
      right; they are never treated as ten independent values. This second judgement is final. A
      difference that is still close is reported as not shown, and is not an improvement.
    - Looking twice raises the chance that two equal builds come out clear from 5% to about 9%, half of
      it as a gain (simulated, normal differences).
    - A clear difference below the smallest gain worth having is not an improvement. The interval is
      reported beside every result, so a reader sees which gain the test could not have found. From
      ten runs of one build, that is about 380 ms for the worst pair's 95th percentile of `command` on
      "mobile-like" over `rtc`, on values of 1,400 to 2,900 ms. The baseline gives 562 ms for one run of each seed.
    - **Cost.** Only runs on one `main` commit are compared, so the baseline is run again beside the
      mechanism once `main` has moved. The full profile then costs about twice one set, 11.8
      runner-hours by calculation and without the lane cells; fewer named places cost less. The tool that
      compares two builds belongs to slice 3.
  - The improvement holds on every severe operating point of the profile, or the points where it
    does not are stated with the mechanism's bounds.
  - A mechanism that ends a send early also reports sends ended that would have arrived, counted
    in the lane by letting the same seeded run deliver them. That count is a measure the gate
    names, with a stated ceiling.
- **Comparable runs only.** A mechanism is compared against a baseline with the same connection limit,
  server settings, workload, API mode and `main` commit. The profile's summary refuses to join runs
  that differ in any of them.
- **Determinism.** Every estimator and every adaptive computation is a pure function with an
  injected clock; the lane seeds its impairments.
- **Found and repaired beside the slices** ([D1495](../../docs/decisions/alm/d1495.md#d1495)): the first ordered message after a quiet hour was lost, since a receiving page kept its position longer than the sender kept its number.
- **Hosted runs were guidance** until the first hosted rung of the readiness plan had passed; it passed on 2026-12-27.

## 8. Risks

- **Feedback between mechanisms.** A longer ACK timeout delays the hand-over that waits for a
  spent receipt. The carrier choice therefore takes its own bound from the deadline, not from the
  receipt.
- **Oscillation.** A level or a cadence that flaps is worse than a fixed one. Hysteresis and step
  sizes are part of each mechanism's gate.
- **Hidden limits.** Adaptation can make a stated limit look absent in a good environment. The
  limits page keeps every limit, and each bound is stated beside it.
- **A harder model to reason about.** Bounds, the pin, notes on every effective value and the
  recorded admission figures are the answer; a developer who wants today's behaviour pins.
- **Unfair shedding between sessions.** Each session adapts alone, so one member can slow while
  another does not. The capacity ruling of 2026-11-28 keeps the threat model at one member; a
  room-wide level is not planned.

## 9. Open questions

None blocks the two slices above. Each is put to the maintainer when its slice is designed.

1. `exp-backoff` is a fixed interval today (section 4). Is the name kept and the
   behaviour stated in the limits page, or is the algorithm renamed? A change of the behaviour itself
   passes the benefit gate first (ruling 4).
2. The default bounds of each figure, and whether a developer overrides them per channel, per
   send or both.
3. How a channel declares itself essential, and whether the count of essential channels is capped
   so that the floor stays small.
4. Whether the shed order reuses the envelope's congestion priority or replaces it. Asked before
   the QoS level model is designed (section 5.2).
5. Whether the QoS level is pushed to the application as an event or only read.
6. Whether a shed `live` value reports per value or as a counted run, as an edge-order gap does.
7. Whether a server-side adaptive timing figure is wanted. The duplicate copies of the WS live
   resend (section 4) are ruled "Keep 2 s, state the limit". A server figure would reopen that
   ruling, and section 5.5 keeps adaptation in the sending browser session until it is asked.
8. Whether an RTC relay adapts, or always forwards with the target figures (section 5.5). Slice 1
   measures a relay's forwards with the session's own sends; a mechanism that reads RTC loss says
   whether that is wanted, or whether a settlement must name its origin first.
9. Whether a room's QoS level is per room, or per carrier and set of peers (section 5.1). Asked
   with question 4, before the level model is designed.
10. What moves an ACK timeout up. Slice 1's latency is censored at the timeout in force: a resend
    ends sampling, so a path slower than the timeout gives no sample, and the loss that then
    rises is per carrier, with no mode and no peer. "Timing follows the path" says in its design
    which signal raises the timeout, and whether a settlement must name more first. The report of D1379 names a second form for `ws` that
    needs no signal: no second copy into a socket on which the first is unanswered. It was tried and did not pass (D1483).
11. May the server refuse a `live` copy to a connection that is already full? A fixed limit, not an adaptive figure (D1379). The trial of D1483 gives no reason to allow it now: alone it did harm, and with no second copy beside it, it missed its mark in one of two places and probably did the same harm.
12. Does section 1 keep "a room stays online" as a promise? The trial of D1379 did not show it.
13. May the second of two repairs of the measuring go in? The trial of D1379 found both. The first is ruled and in (D1485): a page goes on
    pinging a peer that stays silent. The second changes one existing test, so it waits for the maintainer. It is a commit on the
    branch of [#1415](https://github.com/intact-software-systems/ar-eye-hunter/pull/1415):
    - "RTC: a page measures the links of the layout in use" ([`43d354d3f`](https://github.com/intact-software-systems/ar-eye-hunter/commit/43d354d3fb1c28652cde925dc979e5c322f1b00f)). Once a layout is accepted, a page picks the peers it measures by a hash over the whole room, so in rooms of more than 6 many links
      are never measured: 71 % are measured at 8 players, 17 % at 30 (calculated). It would read the accepted layout. It changes "notifies with final desired and canonical degree-limited RTT peers" in
      `webrtc-group-manager.test.ts`: the limit goes from 1 to 2, and the expected peer is the layout's neighbour. It also makes `plannedOverlayCache` of the exported peer ledger private. Not to go in without a change of the
      planner's weight for a link nobody measured: with both repairs and today's weight the planner did clearly worse at 8 players.

## 10. Boundaries

- Not a 1.0 mode, and no 1.0 exit criterion waits on it.
- No promise is weakened, automatically or by declaration (ruling 3), but for the lifetime of `live` up to a limit the app sets (ruling 12).
- No change to clocks or deadlines across devices; [shared time](./rallar-shared-time.md) owns
  them.
- No change to `rallar.realtime`, which is not ALM, or to Rallar Motion, whose estimator is
  presentation only.
- No server-side adaptive capacity figure, no room-wide coordination, no database write path and
  no stored estimate (principle 8 states what an existing write gains).
