# ALM per-recipient carrier fallback product plan

Prepared: 2026-12-06\
Decided: 2026-12-08 (section 11, rulings 1, 2 and 3)\
Motivated by: Grumpy Town's `TownMatchTransport`, which hand-rolled a per-recipient WS
fallback around `rallar.realtime` because no built-in carrier does it.\
Related: T1, closed by #1204 (one send lifecycle across the hand-over of `rtc-with-ws-fallback`;
its plan, deleted then, is [`plans/active/alm-fallback-continuity.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/95b78b32bf6b284719222d53b9bb00bf4cd1ca83/plans/active/alm-fallback-continuity.md) at `95b78b32bf`). That work fixes the _whole-audience_ hand-over's continuity; this one
adds a _per-recipient_ hand-over for `live` channels. They compose, and neither blocks the other.

## 1. Summary

Rallar offers two delivery surfaces for room-scoped game traffic, and neither expresses the one
pattern a real-time game most often wants — _RTC first, and WS delivers only to the peers RTC did
not accept_:

- `rallar.realtime.room<T>(...)` sends raw JSON over RTC data-channel lanes and returns per-peer
  results, but has no envelope, receipt, or fallback (`packages/shared-web/browser/rallar-realtime-facade.ts`).
- ALM's `rtc-with-ws-fallback` strategy hands the **whole frozen audience** to WS on a fallback
  trigger; it cannot narrow the WS leg to the peers the RTC leg missed.

The result is a split-channel anti-pattern: one typed WS channel plus one raw realtime channel,
with the application owning carrier selection, per-peer retry, frame identity, and cross-carrier
dedup. Grumpy Town's `TownMatchTransport`
(`apps/grumpy-town/src/match/realtime/town-match-transport.ts`) is that pattern realized.

This plan closes the gap in ALM (ruling 1, section 11): a per-recipient fallback that reuses ALM's envelope,
dedup, and receipt machinery, while narrowing the WS leg to the peers the RTC leg did not accept.
It leaves `rallar.realtime` exactly as it is — the raw-bytes / custom per-peer escape hatch.

## 2. The gap, stated in code

`rallar.realtime.room(...).send(...)` resolves to per-peer results:

```102:104:packages/shared-web/browser/rallar-realtime-facade.ts
readonly readiness?: RallarRtcRoomLaneWaitResult;
readonly transportStatus?: RallarRoomTransportStatus;
readonly results: readonly RallarRealtimeSendResult[];
```

Each `RallarRealtimeSendResult` carries one `peerId` and one data-channel verdict. That is exactly
the signal a per-recipient fallback needs, and it is not reachable from ALM.

ALM's fallback hands the message over whole. `watchFallbackLeg` builds the WS leg from the _same_
admitted message, whose frozen audience travels unchanged:

```326:346:packages/shared-web/browser/messages/browser-rallar-message-dispatch.ts
private watchFallbackLeg(
    delivery: BrowserRallarMessageDispatch.Delivery,
    result: CapturedMessageAdmission,
    lifetime: BrowserDeliverySettlements.Epoch
): void {
    if (!delivery.canFallback || delivery.carrier !== 'rtc' || !isCarrierOwnedVerdict(result.verdict)) {
        return;
    }
    const wsLeg: BrowserRallarMessageDispatch.Delivery = {
        ...delivery,
        carrier: 'ws',
        message: result.message,
        canFallback: false,
        admittedCopy: true
    };
```

`result.message` is the envelope whose `targets` still names the whole audience. There is no
narrowing step, because the RTC outbox admission reports one aggregate verdict
(`admitted` / `duplicate` / `pending`), not per-peer acceptance.

Grumpy Town's fallback is the missing step, written by hand:

```75:82:apps/grumpy-town/src/match/realtime/town-match-transport.ts
const acceptedPeers = await this.writeRealtime(frame, wire);
if (this.lifetime.signal.aborted) return;
const missing = recipientPeerIds.filter(peer => !acceptedPeers.includes(peer));
this.liveSend = missing.length === 0 ? 'rtc' : acceptedPeers.length > 0 ? 'mixed' : 'ws';
if (missing.length === 0) return;
const sent = await this.sendWs(wire, missing, 250);
```

## 3. Why `live` is the natural home

A live pose channel is already the designed answer to 20 Hz replaceable values:
best-effort, no receipt, volatile, 1 s default TTL, paced and conflated latest-wins
(`packages/shared/al-contracts/resolve-al-channel-send-defaults.ts`). But a live send is also the exact
traffic that a whole-audience fallback hurts most:

- A live send asks for **no receipt**, so ALM has no per-recipient confirmation round trip to read.
- Its value is replaceable, so a per-peer WS retry of the same `msgId`/`resourceId` is cheap and
  already dedup-safe on the receiver.
- It runs at a rate where re-fanning the whole room over WS for one missing peer is measurable
  server cost and unnecessary duplicate traffic.

So per-recipient fallback belongs with `live` first. Whether it generalizes to `command` /
`notification` is a follow-up; their receipted semantics already have a different
per-recipient picture (`confirmedRecipientPeerIds` in
`packages/shared/alm/delivery/al-delivery-lifecycle.ts`).

## 4. Options

| Option                                         | Shape                                                                                                                                              | Reuses                                                                                    | Cost / risk                                                                                                   |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| A. Do nothing                                  | Keep `realtime` as the documented escape hatch; the skill change already routes the common case to a live channel with whole-audience fallback.    | everything                                                                                | The split-channel pattern persists for any app that needs per-peer efficiency; Grumpy Town stays hand-rolled. |
| B. Add fallback to `realtime`                  | Give `realtime.room.send` a `fallback`/`strategy` option that consumes its per-peer results into a WS send.                                        | realtime per-peer results; WS outbox                                                      | Two envelope-free carriers still; no shared identity/dedup contract; recreates ALM's machinery outside ALM.   |
| C. Per-recipient fallback in ALM (recommended) | A live channel send option that narrows the WS leg to the peers the RTC leg did not accept, keeping one `msgId` and ALM's dedup/receipt lifecycle. | ALM envelope, registry, dedup, live publication stage; the RTC fan-out's per-peer results | New: surfacing per-peer RTC acceptance to the dispatch layer.                                                 |

Option C was chosen (ruling 1) because the fallback is, by definition, a delivery-semantics concern, and
ALM already owns identity, dedup, deadlines, and the carrier lifecycle. B would create a second,
envelope-free carrier pair that must independently re-learn dedup and ordering.

## 5. Contract (Option C)

For a `purpose: 'live'` room channel send under `rtc-with-ws-fallback`:

1. **First leg unchanged.** The RTC leg is admitted as today: the whole room audience, frozen at the
   sender's snapshot, through `rtcRxStreamer.enqueueOutboxIfAbsent`.
2. **Per-peer acceptance is observed, not invented.** The RTC fan-out already computes a per-peer
   data-channel verdict (the same signal `realtime.room` exposes). It is surfaced on the RTC leg's
   admission evidence as `acceptedPeerIds` / `refusedPeerIds`, with no behavior change.
   Corrected by ruling 3 (section 11) and "Slice 1 as built" (section 8): the signal is the fan-out's
   per-hop lane readiness at admission, not the data-channel send verdict `realtime.room` returns.
3. **The WS leg is narrowed.** On a fallback trigger, the WS leg re-admits the same `msgId` as a
   room broadcast with `recipientPeerIds` narrowed to the peers the RTC leg did not accept, in place
   of today's whole-audience hand-over. A peer accepted by both carriers receives one copy, because
   the receiver's existing dedup already drops the second (Grumpy Town relies on the same property).
4. **No receipt, no ordering.** A live send already asks no receipt and no ordering; the narrowed WS
   leg inherits that. It carries the same `resourceId` and deadline, so a stale value still expires
   at the same time.
5. **Terminal behavior unchanged.** If the RTC leg accepted nothing, the WS leg is the whole
   audience (today's behavior). If the RTC leg accepted everything, no WS leg is written.
6. **Evidence.** The handle's `carrierFallback` settlement names the narrowed recipient set, so a
   consumer can tell "partial hand-over" from "whole hand-over".

Out of scope for the first slice: per-recipient fallback for `command` / `notification` (receipted),
granted topics, and `ws-then-rtc`.

## 6. Settings

A send-scoped opt-in on the live channel, not a new global. Decided (ruling 2, section 11): a
`fallback: 'per-recipient'` modifier accepted beside `strategy: 'rtc-with-ws-fallback'`. The
rejected alternative was a new `strategy` value `rtc-with-per-recipient-ws-fallback`.

The modifier keeps the carrier verb (`rtc-with-ws-fallback`) and only narrows the hand-over
granularity. Absent, behavior is unchanged — a live send keeps today's whole-audience fallback.

## 7. Proof and acceptance

- **Semantic tests** in `packages/tests/shared-web/messages/**` and
  `packages/tests/shared/alm/**`:
  - an RTC leg that accepts a strict subset produces a WS leg whose `recipientPeerIds` is exactly
    the complement;
  - a full RTC acceptance produces no WS leg;
  - a full RTC miss produces a whole-audience WS leg;
  - a receiver that gets both copies hands its application one.
- **Conformance lane cells** (`packages/shared-test/rallar-bb-test/conformance/alm/scenarios/`):
  - `per-recipient-fallback`: a live stream to a half-ready audience, asserting no duplicate
    delivery and that WS reached only the missing peers;
  - `per-recipient-fallback-duplicate`: a peer that accepts RTC then also receives WS hands one copy.
- **Carrier matrix** rows under `rtc-with-ws-fallback` gain the per-recipient outcome
  (`packages/shared-test/rallar-bb-test/docs/alm-carrier-matrix.md`).
- **Consumer proof:** Grumpy Town's `TownMatchTransport` collapses to one live channel with the
  modifier, and its `match-transport.test.ts` behavior (per-missing-peer WS, no duplicate relay) is
  re-expressed through the new path. This is the exit evidence, not a prerequisite for the slices.

## 8. Delivery slices

Two concrete slices; the rest stays outcome-shaped. Both are startable: the maintainer ruled for
Option C and the `fallback: 'per-recipient'` spelling on 2026-12-08 (section 11).

- **Slice 1 — observe per-peer RTC acceptance.** Surface `acceptedPeerIds` / `refusedPeerIds` on the
  RTC leg's admission evidence from the fan-out it already performs. No fallback behavior changes.
  Focused validation: the affected delivery-lifecycle unit tests; the live-channel send tests.
  **Slice 1 as built.** Section 5.2's "the same signal `realtime.room` exposes" was wrong. ALM's RTC leg has no
  per-peer data-channel verdict at admission. The fan-out plans the owned children whose lane is open as next hops
  (`resolveNextHopPeerIds` in `packages/shared/al-contracts/al-policy.ts`) and dropped the rest without recording them.
  The native per-hop send result arrives later on `attempt-settled`, which names no peer. Under a relayed layout a hop
  is not a recipient. Ruling 3 chose hop-level acceptance at admission, from the plan the fan-out commits:
  - `computeRtcOriginHopAcceptance` (`packages/shared/multicast/compute-rtc-origin-hop-acceptance.ts`) splits the
    owned children of this session's own send by whether their lane is open. It is the computation the route check
    (`isRtcOriginRouteUnavailable`) already made, so no second one was added.
  - The RTC planner (`planOverlayDispatch` in `web-rtc-overlay-multicast-manager.ts`) states that split on its plan
    as `ALOutboundDispatchPlan.hopAcceptance`, for an `admission` or `hand-over` plan only (a stored message's `dequeue`
    and `replan` plans state none). `acceptedPeerIds` is narrowed to the next hops the plan addressed.
  - The admission returns the split (`ALOutboundComputedDto` → `ALOutboundEnqueueResult.hopAcceptance`). This covers
    both the admitted plan and the `no-route` a hand-over leg answers when no lane is open.
  - The dispatch states it just before the RTC leg's admission settlement, so it is never late to an admission that
    ends the message, as the settlement
    `{ kind: 'hop-acceptance', carrier: 'rtc', acceptedPeerIds, refusedPeerIds }`. The lifecycle folds it into
    `ALDeliveryEvidence.rtcHopAcceptance: ALDeliveryHopAcceptance | undefined`, read from
    `handle.lifecycle().evidence`. The field is an additive public field of the handle's lifecycle, and
    `ALDeliveryHopAcceptance` is exported beside its siblings from `rallar.ts`, `rallar-core.ts` and
    `rallar-messages.ts`.
  - Both lists are required and empty when none. The evidence is undefined until an RTC leg states one, and a leg
    refused before its fan-out, a carrier gap or a unicast states none.
  - The shape is identical when the send takes today's whole-audience fallback (accepted empty, every owned child
    refused).
  - Refused means the owned children whose lane was not open, not what the fan-out dropped. With no lane open the
    fan-out plans every owned child, and the frame of an `rtc`-alone leg ends `unroutable` `no-route`, yet the lists
    still name every child refused.
  - A ready owned child that a fan-out `limit` (or `random-k`) selection does not address is in neither list. Slice 2
    must decide whether the WS leg covers it or the addressed hops' relay does.
  - The settlement carries no `lane`, so the session channel never relays it.
  - Side finding: today a live send under `rtc-with-ws-fallback` skips a closed-lane recipient while other peers are
    ready. Its attempts to the ready hops settle `sent`, so no fallback fires. This is the gap slice 2 closes.
  - Slice 2 hands the whole audience over when a refused hop relays other recipients. The lists name hops, and only
    under a mesh layout are those exactly recipients.
  - Tests:
    - `packages/tests/shared/multicast/compute-rtc-origin-hop-acceptance.test.ts`
    - `packages/tests/shared-web/messages/browser-message-rtc-hop-acceptance.test.ts`
    - `packages/tests/shared/alm/delivery/compute-al-delivery-lifecycle.test.ts`
- **Slice 2 — narrow the WS leg.** Add the `fallback: 'per-recipient'` modifier and the narrowed WS
  re-admission for live channels, with the evidence and cells of section 7. Focused validation: the
  new semantic tests; `npm run test:api-v1:black-box:memory` for the WS leg.

Later, only after the cells pass and Grumpy Town migrates: decide whether `command` /
`notification` get the same narrowing, and whether the skill's "custom per-peer targeting" escape
hatch can be tightened further.

## 9. Boundaries

- `rallar.realtime` is **not** removed or changed; it remains the raw-bytes / custom per-peer
  escape hatch, and its consumers (AR Eye Hunter combat, Relic Hunters motion, Rallar Game egress,
  RallarAI delivery) are untouched.
- The server's WS broadcast path is unchanged; the narrowed leg rides the existing
  `recipientPeerIds` room broadcast the server already supports.
- No new envelope field is required in Slice 1 or 2; if one becomes necessary it is a coordinated
  cutover (the D3 rule), not a silent widening.

## 10. Broader opportunities, ordered by impact

Beyond the per-recipient fallback, the same evidence surfaced these. Ordered by impact for the
agents and consumers that hit this surface every day.

### Tier 1 — close the gap (API work)

1. **Per-recipient carrier fallback (Option C, sections 4–8).** The one missing primitive. Grumpy
   Town hand-rolled it because nothing built-in does it.
2. **Per-peer RTC acceptance on the leg (Slice 1).** Surface `acceptedPeerIds` / `refusedPeerIds` on
   the RTC leg's admission evidence. A prerequisite of (1) but independently useful for diagnostics
   and for apps that stay on raw `realtime`.
3. **Carrier attribution in shared diagnostics.** Games hand-build `liveSend`/`inputTransport`
   (`rtc`/`ws`/`mixed`/`none`) and render `data-live-send`. "What fraction of a channel went RTC vs
   WS" is a shared need; it belongs in `messages.readUsage()`, not per-app.
4. **A sendability signal.** Games poll `rtc.status()` health to throttle. A `canSend(room, lane)`
   or throttle-hint on the room channel removes the remaining inline readiness logic.
5. **A `messages.live(...)` shorthand.** `purpose: 'live'` plus a required `publication` policy is
   verbose and easy to get wrong; a thin wrapper raises the floor for every new game.

### Tier 2 — make the right choice legible (guidance and examples)

6. **Name the anti-pattern.** The skills say "don't hand-roll a WS fallback" but never show the
   shape. A short "this is what it looks like" snippet (a `realtime` channel beside a `sendWs` with
   a `recipientPeerIds`-narrowing loop) helps agents recognize and avoid it.
7. **A transport-selection table in one place.** Raw bytes vs replaceable live vs must-arrive vs
   per-peer, with the recommended API per row. Today that lives fragmented across `rallar-realtime`,
   `rallar-games`, and `example-map.md`; the fragmentation is the ambiguity that caused this.
8. **A migration example.** `examples/` shows live channels but not _migrating a `realtime.room`
   pose loop to a live channel_. That is the decision an agent facing existing game code makes, and
   nothing currently demonstrates it.
9. **State the cost at the choice point.** The API reference's `realtime` section should carry the
   same "no envelope, receipt, or repair — see live channels" note the skills now do, so docs and
   skills agree.
10. **One envelope-cost benchmark.** Nobody can justify staying on raw `realtime` without knowing
    what the ALM envelope costs at 20 Hz. One figure settles "when is raw justified."

### Tier 3 — hygiene (pre-existing, cheap, already red on `main`)

11. **Delete `.agents/skills/.claude/.cc-writes`.** A stray directory inflating the skill-directory
    list and failing `rallar-skill-plugin-publication-integrity.test.ts`, independent of this work.
12. **Fix the `general-agent-guidance-evidence.test.ts` timeout** on `git rev-parse HEAD` (likely
    `execFileSync`/sandbox-related).
13. **A warning-only heuristic check** that flags a file calling both `realtime.room` and a
    `recipientPeerIds`-narrowed WS send as the suspected anti-pattern, catching reproduction before
    review.

### Tier 4 — naming

14. **Disambiguate `purpose` vs `strategy`.** Two axes, one required (`purpose`), one defaulted
    (`strategy`), neither name self-explaining. A one-line "purpose = delivery defaults, strategy =
    carrier" in the reference would preempt misuse; the `rtc-with-ws-fallback` literal is also long.

## 11. Rulings

Each question is recorded with the words it was asked in, the options offered, and the answer, word
for word.

1. 2026-12-08, the plan's open decision. Asked: "Rallar has no per-recipient carrier fallback:
   `realtime.room` reports per-peer results but has no fallback, and ALM's `rtc-with-ws-fallback`
   hands the whole audience to WS. Should ALM gain a per-recipient fallback for `live` channels
   (Option C above), or is the split-channel pattern with `realtime` acceptable long-term?"
   - Options:
     - "(1) build Option C (recommended)"
     - "(2) build Option B in `realtime`"
     - "(3) leave as-is (Option A) and keep the skill's escape hatch"
   - Answer: "Build Option C in ALM (Recommended)"
   - Slices 1 and 2 (section 8) are startable.
2. 2026-12-08, section 6's spelling, which the plan left "to be decided".
   - Options:
     - "a `fallback: 'per-recipient'` modifier beside `strategy: 'rtc-with-ws-fallback'`
       (recommended)"
     - "a new strategy value `rtc-with-per-recipient-ws-fallback`"
   - Answer: "fallback: 'per-recipient' (Recommended)"
   - Section 6 records the modifier; Slice 2 builds it.
3. 2026-12-08, the premise of Slice 1. Asked: "Per-recipient fallback slice 1 hit a wrong premise in the plan.
   ALM's RTC leg has no per-peer data-channel verdict at admission: the fan-out only plans next hops whose lane is open
   (dropping the rest unrecorded), the native per-hop send result arrives later on attempt-settled with no peer id, and
   under a relayed layout a hop is not a recipient. Which per-peer acceptance should slice 1 surface on the RTC leg?"
   - Options:
     - "Hop-level at admission (Recommended)" — "accepted = planned next hops (lane open), refused = owned children
       dropped for a closed lane; exact in a mesh layout. Lane readiness, not the send result. Slice 2 hands the
       whole audience over when a refused hop relays others. ~1 day; minimal touch of T1 slice 4's dispatch file."
     - "Recipient-level at admission" — "accepted = frozen recipients reached through an open-lane hop (direct or in
       its subtree); exact in any layout. Needs a new reachability computation over the layout adjacency. ~1.5–2
       days."
     - "Hop-level after the send" — "Each RTC attempt-settled names its hop and folds realtime's sent/queued/replaced
       verdict into evidence. Asynchronous; bumps the cross-tab session-channel envelope version; still hop-level and
       blind to unplanned peers. ~1.5 days."
   - Recommended: "Hop-level at admission".
   - Answer: "Hop-level at admission (Recommended)"
   - Section 5.2 is corrected by section 8's "Slice 1 as built".

## 12. Before slice 2 is built (2026-12-27)

Slice 2 is ruled (D1013 to D1015) and not built. Three things found since then come first.

**What the gap does,** measured on `main` 1ee562edc: a player whose peer links never open gets none of the `live` messages of a page that has another
link open. The figures are in the limits page, under Carriers. In AR Eye Hunter such a guest gets no arena snapshot either, and so never sees the match.

**A later ruling points the other way for AR Eye Hunter.** D1325, 2026-12-24: for "players who can't get any direct connection" the maintainer chose
"Keep it as a limit". Whether slice 2 still stands for other apps is the maintainer's to say.

**Its writes were never put.** Ruling 1's question did not say that they are outside AppInbox.

### The question, not yet asked

It waits until 1.0's own work is done, unless another app of ours is shown to be hit today.

**Slice 2 for `live` channels.** "This writes outside AppInbox. It departs from "AppInbox is mandatory for incoming database mutations". On 8 December you decided that a `live` channel can send a copy
through the server to only the players its direct links do not reach. On 24 December you kept the limit for AR Eye. Should the first be built for other apps? An app would have to ask for it. For one such player and a sender of 5 messages a second the server then
inserts about 25 rows a second, updates 15 and deletes 12, for as long as that player is in the room, in the same approved stores and the same transaction. For a player who has vanished it would do that for up to about 104 s for nobody; so it stops for a link that was open and
closed more than 10 s ago. What AppInbox would cost: not measured."

- "**A (recommended): not before 1.0.** First we measure on the live server whether the relay service already helps these players."
- "**B: build it now,** for rooms of 2 to 4. In rooms of 5 or more it helps only a sender that is directly linked to that player."
- "**C: only through AppInbox.** Nothing is built until its cost is measured."
- "**D: drop it.** The limits page keeps the case."

The 5, 3 and 2 to 3 rows a message are measured (row X4 of the comparison of the server path hold, at 3 and 7 players); the rows for one player are calculated from them.
The 104 s are measured (3 runs of 3 players: 103 to 104 s until the member list dropped the player). The 10 s are a proposal and not tried. They have a price: a link that closed and stays closed
is then the limit again after 10 s. Telling the two apart needs a sign of life of the member that peers do not get today.

### Slice 2, if it is wanted

One pull request of its own, from `main`; not #1413.

1. **Failing tests first**, in `packages/tests/shared-web/messages/`: with one next hop open and one closed, exactly the closed one is named on the server leg; with all open
   there is none; with all closed it is the whole audience, as today; a closed hop that passes the message on to others hands over the whole audience (ruling 3); a receiver of both copies hands
   its application one; an own link that was open and closed more than 10 s ago hands over nothing; a send without the modifier does what it does today.
2. **The change:** the modifier `fallback: 'per-recipient'` for `live` channels, and a second leg beside the RTC leg. It must not call the whole-message hand-over, which ends the RTC work, and the server
   copy is a room send with narrowed recipients.
3. **Before and after in real browsers,** the same seeds in turn: 3 players, links that never open, links silent for 60 s, a player who vanishes, and a good network, with the rows counted. Pass
   marks to be written before the runs. With links that never open: `live` to that player at least 95 % in time. With silent links: the same from the moment the page notices, until the stated 10 s are over. On a good
   network no row more, for a vanished player no row after the 10 s, and nothing twice anywhere.
4. **The lane cells** of section 7, and the public API snapshot.

**What it does not give.** In a room of 5 or more the closed link is often a relay's, and a relay cannot hand over a message that is not its own; the sender does not see it. That needs the layout to say
"this player is reached through the server", which nothing does today. It also covers `live` channels only, not sends without a receipt on others, such as AR Eye Hunter's snapshots.

## 13. AR Eye Hunter: the match that a guest without links never sees (2026-12-27)

**Cause, proven.** The match start does reach the page, over the server and 8 to 9 s late. `acceptArenaDirectorMatchUpdate` drops it because the page holds no arena snapshot. A small test fails there
and passes when a snapshot came first; two traced browser runs show the same. The snapshot never comes, because the director sends it to the whole room by the rule of section 12.

**Two steps, smallest first.** Step 1 is built and tested on a branch of its own, not yet published (D1430 there). Step 2 is not built.

| Step | What it does                                                                                                                                   | Messages through the server                                                             | What it covers                                                                          |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| 1    | A page that holds no snapshot takes the match start anyway, on a fresh arena. The next snapshot replaces it, as it does today                  | None. The match start and the match end go to that player over the server today already | A guest who is in the room when the match starts: the match, its clock and its result   |
| 2    | The director answers a request for the arena's state that came to it over the server with one snapshot over the server, to the page that asked | One for each such request                                                               | A guest who enters while a match runs, and the arena's targets and score at that moment |

**Step 1 writes no rows and needs no question.** Its risk is a guest whose snapshot is only late: for that moment the page shows a fresh arena with the right match, where today it shows none. That is to be tested.

**How often step 2 would send,** counted in the code, not yet run:

| Who                              | Requests a page makes today                                                       | Snapshots over the server with step 2                                                              |
| -------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| A healthy guest, room of 3       | 1 on entering, and 1 each time its count of ready snapshot links changes: up to 2 | At most 1: the request made before its first link is open                                          |
| The same, 7 or 15 players        | The same, up to 5, the most neighbours a tree gives                               | At most 1                                                                                          |
| A guest without links, any size  | 1 on entering                                                                     | 1                                                                                                  |
| A page that asks again and again | Each request                                                                      | 1 for all requests within 250 ms, by the window that exists: at most 4 a second for the whole room |

- So it does not grow with the room, only with the number of players who enter. One answer is about 5 rows inserted, 3 updated and 2 or 3 deleted. The worst case of 4 a second is about 20 rows inserted a second; a limit of one answer
  in 5 s for one player would make that 1 a second.
- That a request came over the server tells the director that no link of that page was open. No other sign is needed.
- Step 2 sends more messages into the transport stores outside AppInbox, so it needs its own question. Step 1 may make it unnecessary; that is to be judged first.

**Tests first, for step 1:** a match start without a snapshot shows the match (fails today); a snapshot that comes after it replaces the arena and keeps the match; an older start after a newer one changes nothing;
a match end without a snapshot shows the result. Then the three-page browser run with a guest without links, before and after.

## 14. Does TURN reach such a player on the live system? (what a measurement needs)

Nothing here was run. The live system is not to be touched by a session, so this is for the maintainer to do or to hand out.

- **Why:** two rulings lean on TURN (D1325, and the wait for slice 2), and the limits page says that no evidence covers it.
- **Who and with what:** one person, three browsers on one computer, one of them forced to do without UDP. About 30 minutes. No change to the server and no new account beyond three guests.
- **Page:** the live AR Eye Hunter, a private room, three guests, one match.
- **Steps:**
  1. In a normal browser open `chrome://webrtc-internals`, then the game in two windows with separate profiles. Start a match. Both players see each other move.
  2. Start a third browser that may not use UDP, and enter the same room. In Chrome the start option `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` does that. Tried on 2026-12-28 on a local page (Chromium 159, headless): the page offered no UDP address and got no connection to a normal browser; without the option both connected at once.
     Whether such a browser then uses TURN over TCP or TLS was not tried; that is what this measurement is for. The option without `force-` had no effect.
     A firewall rule that blocks outgoing UDP for that browser is the surer way.
  3. Look for one minute: does the third player see the others move, and do they see the third?
  4. In the third browser's `chrome://webrtc-internals` read the chosen candidate pair of each connection: its type and its relay protocol.
- **What it proves:** a pair of type `relay` over `tcp` or `tls`, with movement both ways, means that TURN carries a player without UDP. No pair at all means it does not, or that the server gives no TURN addresses;
  the answer of `/api/webrtc/ice` in the network tab tells which (an empty list, or `turn:`/`turns:` addresses).
- **What it does not prove:** how many real players need it, how well it holds under load, what it costs at the provider, or how a network behaves that also inspects or blocks TLS.
- **To repeat it:** three times, since one connection can fail by chance, and once with a phone on a mobile network as the third player.

## 15. A room after one player's links return: `main`, and the rule for its repair (2026-12-27)

One page of seven loses its peer links for a while and gets them back. The page that relays to it then has a full channel, retries every held copy each 50 ms and has no time left for anything else.

**`main` 1ee562edc alone.** Time after the return until live, command and notification reach the returning player within 1 s again. An independent reviewer computed the same figures with other scripts.

| Silence                     | Bad for 45 s or more | How long                                                                |
| --------------------------- | -------------------- | ----------------------------------------------------------------------- |
| 5 s                         | 5 of 5               | Still bad after the 60 s watched; 85 and 90 s in two more runs of 120 s |
| 15 s                        | 1 of 5               | 55 s                                                                    |
| 30 s                        | 2 of 5               | Still bad after the 60 s watched                                        |
| 60 s                        | 3 of 8               | 73, 79 and 87 s                                                         |
| 60 s, everything over `rtc` | 5 of 5               | 75 to 93 s in four, over 120 s in one                                   |

- In 12 of the 16 bad runs, and in both runs of 120 s, a page left its session 66 to 88 s after the return. Those two recorded why: its clock requests over the open socket had failed for 50 s (`socket-clock-watch.ts`). For the others
  that is inferred from the time.
- One more 60 s run is not counted, because another program ran beside it. It was bad for 86 s; its repeat was not.
- Limits: seven pages and the server share four cores. The cells ran one after another and each run has another layout, so that 5 s is worse than 15 s is not proven.

**First, does it need a machine short of processor time?** Fixed before its outcome was read: five pages in a tree, about 50 % of the machine in use before the silence, 5 s of silence, five seeds, 120 s watched. A run is bad when any
of the three kinds is still not in time (below 95 % within 1 s, in steps of 5 s) 15 s after the return. Bad runs here mean that the product jams without a shortage; five good ones mean that the size above belongs to the test machine.

Outcome (`main`, own scripts, not reviewed; "well" as in the rule below):

| Runs with 5 s of silence                     | Bad    | Well again after          | Most copies held in one second |
| -------------------------------------------- | ------ | ------------------------- | ------------------------------ |
| Five pages, 48 to 53 % of the machine in use | 0 of 8 | 5 s in seven, 10 s in one | 104 to 191                     |
| Five pages, artificial load, 71 to 73 %      | 0 of 5 | 5, 5, 5, 10 and 15 s      | 139 to 168                     |
| Seven pages, 65 to 67 %, with 120 s watched  | 3 of 3 | 70, 80 and 90 s           | 1,307 to 1,407                 |

- With seven pages the jammed page's main thread ran 83 to 90 % of a core for more than a minute and waited for a free one 10 to 16 % of the time; the other pages ran 8 to 26 % of one. So the jam is for the larger part the product's.
- Direct check, three runs on `main` with the jammed page's browser put first, so that it waited for a core only 0 to 3 % of the time: two of three jammed all the same (80 and 75 s, 1,561 and 1,479 copies held), one was well after 10 s with 199
  held. The counted block below was set to start only if this check did not clear all three.
- The amount of copies held is the likely condition. Whether the size of the room or the relay's number of neighbours (3 against 4 or 5) makes it is open, and so is every real phone.

**Then the rule for the repair, set by the orchestrating session before any run of it in these cells:**

- Arms: `main` 1ee562edc, and the repair as in commit 6199fb459 of `claude/alm-shed-trial` (turns 20 ms apart, never more than 1 s ahead). A second form is out: it held back newer values of an ordered stream.
- Cells: 5 s of silence with fallback, and 60 s with everything over `rtc`. Seven pages, ten seeds each, the arms alternating, 120 s watched after the return, nothing else on the machine.
- The repair passes a cell when all four hold:
  1. In at least 9 of 10 runs live, command and notification to every player are in time again at the latest 15 s after the return, and stay so to the end; no run is bad for longer than 30 s. In time: 95 % within 1 s, in steps of 5 s.
  2. No page leaves its session in any run.
  3. Not more commands or notifications are lost than on `main` in the same seeds, summed.
  4. Before the silence it is no worse than `main` by more than 1 point.
- If `main` is bad in fewer than 5 of 10 runs of a cell, that cell cannot carry the proposal.
- Added before the first run: the jammed page's share of a core, and the share of time it waited for one, are written down for each run; a run in which it waited more than 25 % of the time is reported apart.
- Added before the first run: a claim from these cells names the condition, a relay with 4 or 5 neighbours in a room of seven on one machine. Only for a form that passes, a second question follows: five pages, the relay four times slower,
  five seeds.
- No outcome is looked at before a cell is complete. The most copies held at once is recorded for each run.

**Outcome of these two cells (40 runs, none void or repeated): the ceiling alone does not pass.** An independent reviewer computed the figures of this section from here on, and the load check above, with other scripts; the corrections are in the text.

| Cell                        | Form    | Bad for more than 15 s | Well again after                                                                          | Runs in which a page left | Lost commands, notifications |
| --------------------------- | ------- | ---------------------- | ----------------------------------------------------------------------------------------- | ------------------------- | ---------------------------- |
| 5 s, with fallback          | `main`  | 10 of 10               | 35 to 85 s                                                                                | 8                         | 71, 71                       |
| 5 s, with fallback          | Ceiling | 0 of 10                | 5 s for the returning player, at most 15 s for the others                                 | 0                         | 0, 0                         |
| 60 s, everything over `rtc` | `main`  | 10 of 10               | 60 to 85 s in four; one page never again in six, the rest of the room after 70 to 80 s    | 8                         | 6,004, 6,115                 |
| 60 s, everything over `rtc` | Ceiling | 9 of 10                | 10, 20, 45, 95 and 110 s in five; one page never again in five, the rest after 60 to 90 s | 6                         | 5,762, 5,946                 |

- A page that left and did not come back counts as not reached to the end. In the test only the three pages that send come back, about 1 s later, since a later send reconnects them; a game rejoins by itself (`startRejoinAfterSuspension`).
- Losses in the second cell include what was sent during the silence. Of what was sent after the return to pages still there, the ceiling lost more than `main`: about 3,700 against 2,900. Its lower total comes from the silence and from
  fewer sends to absent pages. Before the silence every run of it had 100 % in time.
- In the first cell the ceiling's pages held 81 to 282 copies at most, in the second 731 to 1,525 in the nine runs that failed and 362 in the one that did not. 91 to 97 % of them were confirmations in the eight worst. The ceiling lets each
  held copy try once a second, so that many copies still make 1,008 to 1,266 tries a second on average from 5 to 30 s after the return (`main`: 1,073 to 1,439).
- During 60 s of silence the layout changes. In 15 of the 20 runs of the second cell the page that jammed had one neighbour before the silence, so it was not the relay of that time.
- In the first 5 s after the return the jammed page of the second cell waited for a core more than 25 % of the time in 6 runs of `main` and 9 of the ceiling, later rarely; in one run of `main` (seed 10) it waited 24 to 39 % throughout.

**Two more forms, under the same rule. Written down before their first run:**

- Forms: "shorter life" (commit 43cde84e2 of `claude/alm-shed-trial`: a confirmation over RTC ends when its sender no longer waits for it), and that together with the ceiling. `main` 1ee562edc runs beside them on the same seeds, 1 to 10.
- Same two cells, machine, rule and recordings. The three take turns, and the first of each seed changes. The 60 s cell runs first, because it is the one the ceiling failed. It is run to its end. If neither form passes it, the 5 s cell is not run.
- For each run it is written down whether the layout changed during the silence, which page became the returning player's parent, and whether that page is the one that jammed.
- The session that made the forms wrote down its expectation before any run: the shorter life alone fails in most runs, both together pass in every run (770ded4dd).

**Outcome of the 60 s cell (30 runs, none void or repeated): neither form passes, so the 5 s cell was not run.**

| Form                             | In time within 15 s | Well again after, seeds 1 to 10                       | Runs in which a page left | Lost commands, notifications | Most copies held in one second |
| -------------------------------- | ------------------- | ----------------------------------------------------- | ------------------------- | ---------------------------- | ------------------------------ |
| `main`                           | 0 of 10             | 75, 115, 120+, 120+, 120+, 120+, 95, 70, 120+, 120+ s | 5                         | 5,583, 5,688                 | 495 to 1,574                   |
| Shorter life                     | 0 of 10             | 120+, 80, 120+, 65, 120+, 75, 120+, 70, 45, 65 s      | 7                         | 5,341, 5,491                 | 500 to 943                     |
| Both, shorter life after ceiling | 5 of 10             | 25, 15, 10, 10, 120+, 10, 90, 15, 25, 35 s            | 1                         | 3,904, 4,029                 | 147 to 1,269                   |

- 120+: not everyone in time to the end of the 120 s watched. In `main` seeds 3, 6, 10, shorter life seeds 1, 7 and both seed 5 only a page that left for good was missing; the rest of the room was in time again after 70 to 80 s. In `main`
  seeds 4, 5, 9 and shorter life seeds 3, 5 others were not in time to the end either.
- Before the silence every run had 100 % in time.
- Both together are clearly better than `main` and the shorter life beside them, and probably than the ceiling, which ran in the earlier block. They fail the rule: 9 of 10 within 15 s, and nobody leaves. Three runs were bad for more than
  30 s; in one of them a page left for good and the rest was in time after 80 s.
- Lost after the return to pages still there: about 3,000 on `main`, 3,000 with the shorter life, 570 with both.
- In the five runs of both that passed, 147 to 597 copies were held at most; in the five that failed 1,052 to 1,269. 79 to 97 % of them were confirmations. The most tries a second in any 5 s (another measure than above): 93 to 531 in the good, 979 to 1,303 in the
  failed ones; `main` 1,466 to 1,669, shorter life alone 1,375 to 1,536.
- The expectation written down before (shorter life alone fails in most runs, both pass in every run) holds for the first half only.
- The layout changed during the silence in 30 of 30 runs. In 28 the returning player had another parent afterwards; in two (`main` seed 9, both seed 7) it had no open link yet 12 s after the return, and the jam came later. The page that
  tried most over the whole watch was the new parent in 17 of 30; the new parent made more than 500 tries a second in 25 of 30, at times beside a second page. (Reviewer's count.)
- So the condition of a claim from the 60 s cell is another one than of the 5 s cell: a new parent with mostly 2 or 3 neighbours, in a room of seven on one machine.
- The verdicts of all forms in both cells stay the same with 90 % instead of 95 %, with the steps shifted by 2.5 s, and however a page that left is counted.
- `main` was slower here than in the earlier 60 s block, with the same code and settings (70 to 115 s or never, against 60 to 85 s without pages gone for good). Why is not known, so single figures are not compared across blocks.
- No run waited for a core more than 20 % of the first 60 s after the return.
- The queue stood still for 71 s between two runs, for a type check. A merge and a push ran for some seconds beside seed 2 of `main` and of the shorter life.

**Where the held confirmations come from (both forms together, 60 s cell, one recorder run each with seeds 5 and 4; own script, not reviewed).** One run missed the 15 s (20 s, 999 copies held at most), the other just met it (15 s, 405). Neither jammed for a minute.

| On the busiest page, 0 to 16 s after the return        | Seed 5       | Seed 4     |
| ------------------------------------------------------ | ------------ | ---------- |
| Confirmations written                                  | 2,319        | 1,580      |
| For messages of the returning page                     | 1,850        | 857        |
| Repeats of a confirmation it had written before        | 1,345 (58 %) | 548 (35 %) |
| ... while the earlier one was still waiting to leave   | 643          | 221        |
| Share of all bytes the page sent (1,350 bytes a frame) | 77 %         | 38 %       |
| Held at least once, whole run: first ones, repeats     | 498, 1,182   | 478, 433   |
| Held ones that never left                              | 533 of 1,680 | 14 of 911  |

- **Who sends the burst:** the returning page. In the 16 s it sends about 265 to 280 frames for its commands, notifications and rtc-only messages, of which about 100 different ones were answered: the last ones of the silence, whose senders still
  wait, and the new ones. So a message goes out about three times, since no confirmation came in time.
- **Why it grows:** every such copy draws a full round of confirmations again, one frame for each recipient and state. In seed 5 a message of the returning page got 22 frames at the median, for 7 different contents. So a late confirmation causes a
  retry, and the retry causes more confirmations.
- **Do ended ones stay on the lane?** No sign of it: no confirmation was tried after the end of its life (last try 3 ms or more before it), each was tried at most 10 times. The recorder does not see the removal of the row itself.
- **Would one frame for all confirmations of an answer remove them** (`claude/alm-bundled-confirmations`, frames leave at 25 ms marks)? It would shorten them, by this estimate on paper: the held 1,680 frames of seed 5 become about 610, and
  half of the bytes stay, because every confirmation keeps its own signature (about 300 bytes assumed). The repeats stay. Seed 4: 911 to about 480 frames, 64 % of the bytes. Not run.
