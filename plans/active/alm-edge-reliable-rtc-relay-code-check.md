# Can the relay's receipt code go?

A check for [reliable RTC delivery owned by the two ends](alm-edge-reliable-rtc.md), asked for in
[D1372](../../docs/decisions/alm/d962-onwards.md#d1372). It reads the code at `3c80da26f` and runs small probe tests
through the real send and receive code. The probes are deleted; nothing in the product or its tests changed.
**Inferred** marks what was not shown by a file or a probe.

## Conclusions

1. **Yes, the relay's receipt code can go, if `group-leader` and `subtree` leave it too.** No 1.0 feature needs it for
   something the two-ended ledger could not give. This check does not end the plan.
2. **`subtree` decides it.** The relay's stored receipt row is one mechanism for `receiver`, `group-leader` and
   `subtree`. If only `receiver` moves, almost nothing can be deleted. If `subtree` stays, about 550 lines go and the main row stays.
   `subtree` is a preview receipt with no application caller.
3. **How much goes:** about 2,000 lines of product code, of about 50,000 in the three folders that hold it, and four of
   the stored rows. It is a real simplification of the relay, not of ALM as a whole.
4. **What stays on RTC:** gap repair for hop-ordered sends, the receipt of a send to one peer, and the short duplicate check. The first
   two are repair or receipt paths of their own, so "no second reliable mode" needs rulings 3 and 4 below. Ruling 3 is
   also a condition of the deletion: without it a receipted, hop-ordered send would lose its gap repair behind a relay.
5. **A smaller change can halve the 8 s wait, or better, without the new design.** The 8 s are four waits of 2 s before the
   sender hands over to the server. The three resends in between cannot help in the main case. Handing over after the first resend
   ends that wait at 4 s; the delivery over WebSocket that follows was not timed. It looks small, was not built, and should be the
   plan's comparison.

## 1. What the relay keeps

### Which receipt uses what

Probe: a relay `b` between the sender `a` and a page `c` that never answers, and a second probe that lists the relay's stored inbound rows.

| Receipt        | Inbound receipt row and owner index | Outbound receipt row with timer | Copies sent to `c` in 12 s |
| -------------- | ----------------------------------- | ------------------------------- | -------------------------: |
| `none`         | no                                  | no                              |                          1 |
| `hop`          | **no**                              | yes                             |                          1 |
| `subtree`      | yes                                 | yes                             |                          1 |
| `receiver`     | yes                                 | yes                             |                          4 |
| `group-leader` | yes                                 | yes                             |                          4 |

So a relay keeps receipt state twice: the inbound row that the plan describes, and a receipt of its own for the copy it forwards. The
plan's "six rows" counts the inbound side only. `hop` opens no inbound row because its answer is never deferred
(`packages/shared/al-contracts/al-policy.ts:632`, `packages/shared/alm/inbound/admission/compute-al-inbound-admission.ts:300-306`).

### Stored rows

| Row                                    | Key or place                                       | Only for relay receipts?                                       |
| -------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------- |
| Receipt row                            | `control:pending`, `al-inbound-control-rows.ts:38` | Yes                                                            |
| Owner index                            | `control:owners`, `:42`                            | Yes                                                            |
| Child ACK history                      | `control:acks`, `:29`                              | Yes                                                            |
| Child "not subscribed" history         | `control:nacks`, `:34`                             | Yes                                                            |
| Relay's own outbound receipt and timer | the outbound store's receipt row                   | The row kind is shared with the sender and with WebSocket      |
| Message copy, message owner, dedup     | `message`, `msg-owner`, `dedup`                    | No: forwarding, duplicate checks, cross-carrier copies, repair |

### Code

Sizes are lines with their comments. They come from counting whole functions, so call sites, store fields and decoders are extra.

| File under `packages/shared/`                                         | Goes |    Of | What stays in it                                                                                                         |
| --------------------------------------------------------------------- | ---: | ----: | ------------------------------------------------------------------------------------------------------------------------ |
| `alm/inbound/transition-al-pending-ack.ts`                            |  226 |   226 |                                                                                                                          |
| `alm/inbound/control/al-inbound-control-rows.ts`                      |  205 |   205 |                                                                                                                          |
| `alm/inbound/control/is-al-same-receipt-statement.ts`                 |  129 |   129 |                                                                                                                          |
| `alm/inbound/control/compute-al-inbound-control-admission.ts`         | ~140 |   169 | What a forwarded gap request observes                                                                                    |
| `alm/inbound/control/to-al-inbound-widened-hops-row.ts`               |   87 |    92 | "From the first parent", used for unreceipted repair                                                                     |
| `alm/inbound/control/validate-al-inbound-control-admission.ts`        |   65 |    65 |                                                                                                                          |
| `alm/inbound/admission/compute-al-inbound-duplicate-changes.ts`       | ~290 |   473 | A page's own repeated ACK (WebSocket too), unreceipted repair                                                            |
| `alm/inbound/control/al-inbound-control-admission.ts`                 | ~130 |   576 | Gap requests about messages without a row                                                                                |
| `alm/inbound/control/{compute,validate}-al-inbound-nack-admission.ts` | ~110 |   501 | The same                                                                                                                 |
| `alm/inbound/admission/compute-al-inbound-admission.ts`               |  ~70 |   443 | Everything but the row                                                                                                   |
| `alm/outbound/relay-forward/` (two files)                             |  ~50 |    55 | "Is this another sender's copy?", which also reports a refused unreceipted forward. The third file is delivery and stays |
| `alm/outbound/`: the end rule, repair admission, retransmission       |  ~90 | 1,115 | The sender's own receipt, WebSocket's, and gap repair                                                                    |
| `multicast/web-rtc-overlay-missing-recipient-repair.ts`               | ~275 |   484 | The targeted copy for a gap request, the unreceipted retried forward                                                     |

That is about 1,870 lines, and an **inferred** 100 to 250 more in call sites, decoders and store fields. The last row is the sender's retry
through the relay tree, not relay state. It goes for the same reason.

**Two more files must change with them.** `alm/inbound/admission/evict-terminal-volatile-inbound-messages.ts` reads the rows to decide which
message copies to keep (`:100-107`, `:246-251`), and `alm/inbound/control/al-inbound-acknowledgement-evidence.ts` (379 lines of diagnostics)
describes the child ACKs a relay admits.

**What others use, and so stays:** the sender's receipt core in `alm/outbound/` (the WebSocket client and server run on it), the server's
receipt record, the signature on a gap request (`packages/shared/alm/inbound/receipt-proof/is-al-inbound-recipient-receipt.ts:51-53`), and the copies a relay
holds for a child whose link is still opening (`packages/shared/multicast/dispatch-plan/rtc-relay-late-child-copies.ts`), which is delivery.

### Tests

Under `packages/tests/shared/`. These pin only the relay's receipt behaviour and would go with it, about 1,900 lines:
`alm/inbound/transition-al-pending-ack.test.ts`, `alm/inbound/al-inbound-control-rows.test.ts`, the two `is-al-same-receipt-statement*` tests,
`alm/inbound/al-inbound-ws-relay-retried-copy.test.ts`, and in `multicast/`: `rtc-relay-late-placed-child-receiver-repair`,
`rtc-relay-late-placed-child-hop-gap-repair`, `rtc-relay-late-child-receipt`, `rtc-relay-ack-timeout`, and part of `rtc-relay-row-retention`.
These are mixed and need splitting, about 6,600 lines: `compute-al-inbound-duplicate-changes`, `al-inbound-control-admission`,
`compute-al-inbound-nack-admission`, `web-rtc-overlay-missing-recipient-repair`, `rtc-leader-audience`, `rtc-relay-not-subscribed` and
`rtc-relay-child-not-yet-in-sync`. In the ALM lane, `receipted-relay-path` and the three `leader-ack` cells change.

## 2. The other users

| User                                | Who calls it over RTC today                                                                                                                                                                                                                                           | What it needs from the relay                                                                                                                       | Can the ledger serve it, and what is lost                                                                                                                                                                                       |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `group-leader`                      | **Live.** AR Eye Hunter's accepted shots, player hits, match start and rematch, the answer to a director's hand-over offer, and the director relay's sync request (on join, hand-over and an order gap). A pickup is an exclusive claim and goes over WebSocket only. | The same row, even when the relay is not counted                                                                                                   | Yes, as an audience of one. The ledger must freeze who the director is and still answer `no-leader`, which the game reads as "no director". Today's resend uses every way through a mesh; a ledger send takes one path (D1370). |
| `receiver` with `order: 'edge'`     | **Live.** AR Eye Hunter's match start and end events, through the director's output channel                                                                                                                                                                           | The row                                                                                                                                            | Yes. The channel reads the handle's end to know what can still arrive, so the ledger must report the same ends.                                                                                                                 |
| Hop order and gap repair            | None found in `apps/` or `examples/`. Relic Hunters' ordered events come from the server.                                                                                                                                                                             | Without a receipt, nothing. With one, the row.                                                                                                     | An **unreceipted** send keeps its repair without the row, in about 600 ms. The way without a row refuses a receipted send, which so depends on the row today. And a ledger resend **cannot carry the order**, see below.        |
| `subtree`                           | None. Tests and the black-box runner only                                                                                                                                                                                                                             | The row, by its meaning: "my subtree answered"                                                                                                     | No. The statement disappears.                                                                                                                                                                                                   |
| `hop`                               | None, as above                                                                                                                                                                                                                                                        | Little. The sender counts its first hop's immediate answer. The relay's own outbound receipt only sends again to a child that was not yet in sync. | Not needed for the deletion. `hop` can stay on RTC at almost no cost if that one resend is given up.                                                                                                                            |
| `local-checkpoint`                  | None over RTC. Relic Hunters' command uses it over WebSocket.                                                                                                                                                                                                         | Nothing beyond the sent message's own receipt                                                                                                      | Yes, as ruled in D1371.                                                                                                                                                                                                         |
| `local-outbox`                      | None                                                                                                                                                                                                                                                                  | The same                                                                                                                                           | Yes, like `local-checkpoint`. The sender's receipt also survives a reload today; with a ledger in memory the message goes to everyone again.                                                                                    |
| `local-inbox`                       | None                                                                                                                                                                                                                                                                  | The same rows, but in the relay's IndexedDB                                                                                                        | The receiver can keep storing the message. The ledger's record of it is gone after a reload, so a resend can reach the application twice.                                                                                       |
| Hand-over of `rtc-with-ws-fallback` | **The default carrier**                                                                                                                                                                                                                                               | Nothing. It reads the sender's settlements.                                                                                                        | Yes, and better: the ledger knows who is missing. The server's copy must carry an identity that the receiver matches with the RTC copy.                                                                                         |
| Per-recipient fallback              | Not built past its first slice                                                                                                                                                                                                                                        | Nothing. It is for `live` sends, which ask no receipt.                                                                                             | Independent. Its narrowed server copy is what a ledger hand-over would use.                                                                                                                                                     |
| Latest-wins                         | Live channels, without a receipt                                                                                                                                                                                                                                      | Nothing                                                                                                                                            | Unchanged. With a receipt, no caller was found; the ledger would have to end a replaced message as `superseded`.                                                                                                                |
| Exclusive claims                    | Never over RTC                                                                                                                                                                                                                                                        | Nothing                                                                                                                                            | Unchanged: RTC refuses them.                                                                                                                                                                                                    |
| Granted topics (preview)            | None                                                                                                                                                                                                                                                                  | The row and the "not subscribed" history                                                                                                           | Yes, if the ledger can say "not subscribed" apart from "missing". A subscriber may lack the right to publish on the topic, so its confirmation needs a route of its own.                                                        |
| Receipt of an RTC send to one peer  | None found in `apps/`                                                                                                                                                                                                                                                 | Nothing: such a send is never relayed                                                                                                              | Not needed for the deletion. It runs on the sender's receipt core.                                                                                                                                                              |
| `subtree` at a WebSocket server     | None in the product                                                                                                                                                                                                                                                   | The same inbound row                                                                                                                               | Only when the server forwards room sends itself. Rallar's server turns that off, yet the bare service constructor defaults to on.                                                                                               |

Evidence:

- **`group-leader`.** `packages/shared-web/browser/director/browser-director-relay-transport.ts:93-99` sends it with the fallback carrier.
  Callers: `apps/ar-eye-hunter-v1/src/game/arena-runtime/game-actions/use-arena-combat-actions.ts:71` and `:117`, `use-arena-world-actions.ts:152` and `:201`,
  and the claim at `:110-113`;
  beside them `match/create-arena-match-runtime.ts:151` (hand-over answer) and `match/hand-over-arena-director.ts:198` (sync). `requestSync` is `browser-director-relay-session.ts:187-199`. The refusal is
  `packages/shared/multicast/web-rtc-overlay-frozen-audience.ts:207-223`, read by `browser-director-relay-transport.ts:241-250`.
- **Match events.** `apps/ar-eye-hunter-v1/src/game/arena-runtime/match/use-arena-match-delivery.ts:11`;
  `packages/shared-web/browser/director/browser-director-output-channels.ts:55-62`.
- **A gap request without a row.** `packages/shared/alm/inbound/control/al-inbound-control-admission.ts:293-298` and `:315-320`, and
  `rtc-relay-unplaced-ordered-gap-repair.test.ts`, which passes at this commit.
- **`hop` and `subtree` are never a browser default.** `packages/shared-web/browser/messages/to-browser-message-send-defaults.ts:121-141` always states an `ack`.
- **Durability.** Only `local-inbox` moves the receiver's and relay's rows to IndexedDB:
  `packages/shared/alm/inbound/lane/resolve-al-inbound-store-durability.ts:12-14`.
- **Exclusive.** `packages/shared/multicast/compute-rtc-exclusive-refusal.ts`; `to-browser-message-send-defaults.ts:63-66`.
- **One peer.** A relay plans no forward for it: `packages/shared/multicast/web-rtc-overlay-multicast-manager.ts:693-695`.
- **WebSocket server.** The default is `packages/shared/services/ws-queue-box-server/ws-queue-box-server-service.ts:1313`, and Rallar's server sets it off at
  `packages/shared-server/rallar-system/middleware/create-rallar-middleware-infrastructure.ts:300`. It still forwards some broadcasts that name no room (`:763-766`), but refuses them
  from a client (`packages/shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-scope-authorization.ts:68-88`). A raw frame that names no target at all was not checked.

**A resend in a new frame, probed on the main loss case** (a page placed below a relay's child that already confirmed):

| The new frame                                   | Result                                                                              |
| ----------------------------------------------- | ----------------------------------------------------------------------------------- |
| Plain, to the missing page only                 | Delivered through both relays, once; the others got nothing twice                   |
| With the same hop-order sequence                | **Refused by the sender's own store**: "Sequence 1 is not above sequence 1 ..."     |
| With a shared `semantic-key` to spot the repeat | **Stopped at the first relay**, which takes it for a duplicate and does not forward |

So the ledger has to judge repeats above ALM's admission, as the plan says, and a hop-ordered send cannot use the ledger's resend as it is.

## 3. Verdict

**Can be deleted**, once `receiver`, `group-leader` and `subtree` no longer run over RTC relays: the four `control:*` rows, the widening and
re-parenting rules, the forwarded and repeated child answers, the relay's own receipt and retry for its forwards, and the sender's retry through the tree.

**Must stay:**

- The gap request's way through a relay and the retried forward of an unreceipted message. Hop order needs them.
- The message copy, owner and dedup rows. Forwarding and duplicate checks need them.
- The sender's receipt core. WebSocket needs it.
- A page's answer to a repeated copy, on both carriers. The server's own resend needs it.

**The ledger must also provide** what the plan does not list yet: the `no-leader` answer, "not subscribed" apart from "missing", the ends that edge
order reads, and `superseded`. The handle's lists of confirmed hops lose their meaning over RTC
(`packages/shared/alm/outbound/transition-al-outbound-pending-ack.ts:204-224`).

Sizes by what moves:

| What leaves the relay's receipt code | Lines that go                                                                                                                                                                       |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `receiver` only                      | Almost none: `group-leader` runs the same functions                                                                                                                                 |
| `receiver` and `group-leader`        | About 550: widening, late-placed children, the tree retry, the comparison of signed statements, and the "not subscribed" history, which `subtree` never writes. The main row stays. |
| Those and `subtree`                  | About 1,800 to 2,000. All four rows go. `hop` can stay; keeping its late-child resend too keeps about 150 to 200 lines.                                                             |
| Those and `hop`                      | About 2,000                                                                                                                                                                         |

### Rulings needed

1. **May a `group-leader` receipt over RTC run on the ledger, as an audience of one?**
   (a) Yes. (b) No, it keeps today's path. (c) Send it over WebSocket only.
   Recommended: (a). With (b) nothing can be deleted, and the plan should stop.
2. **May RTC stop offering the preview receipts `subtree` and `hop`?**
   (a) Remove both. (b) Remove `subtree`; keep `hop` without the relay's resend to a late child. (c) Keep both.
   Recommended: (a). No application asks for either. Only `subtree` has to go for the deletion; removing `hop` is a choice for fewer modes. (c) keeps the
   relay's main row. WebSocket can keep both, where the server answers.
3. **What happens to a hop-ordered room send that asks for a receipt over RTC?**
   (a) RTC refuses it, so the fallback carrier sends it over WebSocket; unreceipted hop order keeps its gap repair. (b) The ledger learns to resend it under its first
   message id. (c) Hop order leaves RTC altogether, and edge order takes its place.
   Recommended: (a). No application was found that sends one. One of the three is required before the rows can go.
4. **Does a receipted RTC send to one peer move to the ledger?**
   (a) Leave it as it is. (b) Move it. (c) Refuse the receipt over RTC.
   Recommended: (a) for now. It uses no relay code. It does mean that RTC keeps two kinds of receipt, one for rooms and one for a single peer.
5. **Do `local-outbox` and `local-inbox` follow `local-checkpoint` over RTC (D1371)?**
   (a) Both follow it, with the limits in the table. (b) Refuse both over RTC.
   Recommended: (a). Neither has a caller, and neither keeps relay code alive.
6. **May the matching public pieces go in the same change?** `packages/shared/mod.ts:77` exports the row's functions, and the WebSocket service's own room
   forwarding is the row's last other user.
   (a) Remove both. (b) Keep them behind a registered exception.
   Recommended: (a).

## 4. A smaller change to today's path

### Where the 8 s come from

1. An at-least-once send waits 2 s for its receipt and has three retries: `packages/shared/al-contracts/normalize-al-qos-policy.ts:249` and `:190-196`.
2. Each deadline charges one retry and waits 2 s more; the fourth ends the receipt:
   `packages/shared/alm/outbound/attempt-deadline/compute-al-outbound-attempt-deadline.ts:26-29`, `al-outbound-repair-admission.ts:299-308`.
   So 4 × 2 s. The probe read 8,003 ms.
3. Only that end hands the message to WebSocket: `packages/shared/alm/delivery/resolve-al-delivery-fallback-trigger.ts:73-75`,
   `packages/shared-web/browser/messages/browser-message-fallback-controller.ts:188-216`. A single missed deadline reaches no one outside the sender's store.
4. The resends keep the message id, and the relay stops them. It passes a resend only to children it never waited for
   (`to-al-inbound-widened-hops-row.ts:72-74`) or that have not answered; a complete row answers its parent and forwards nothing
   (`compute-al-inbound-duplicate-changes.ts:301-303`). The probe saw four copies reach the first relay and one reach the next.

That this case is most of the 71 pairs later than 7 s in the follow-up runs is **inferred**: the RTC-only arm lost 74 sent pairs on the same workload,
and #1267 traced 10 of its 16 misses to this case. A refused message is not part of it, since it goes to the server at once.

### The options

| Change                                                     |                              When | Size and cost                                                                                                                                                                                                                                         |
| ---------------------------------------------------------- | --------------------------------: | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Hand over after one resend**, for a send with a fallback | RTC ends at 4 s (probe: 4,001 ms) | Looks small, not built. The RTC leg gets a retry budget of its own. The planner already knows that a fallback exists (`to-al-outbound-fallback-carrier-planner.ts:8-13`). More sends reach the server, each for the whole audience.                   |
| Hand over at the first missed deadline                     | RTC ends at 2 s (probe: 2,000 ms) | The same change with a budget of 0. Every send that is not fully confirmed in 2 s then goes to the server, also those that one resend repairs today.                                                                                                  |
| Keep three resends, but wait 500 ms for each               | RTC ends at 2 s (probe: 2,003 ms) | Also a setting for RTC alone. It keeps the resends. It costs more of them, and hand-overs on a slow link, where an honest confirmation can take longer than 0.5 s.                                                                                    |
| Let a relay pass a resend to a child that confirmed        |                    ~2 s, over RTC | Option A of [D1215](../../docs/decisions/alm/d962-onwards.md#d1215): the measured late pairs fell from 11 to 4, too few to prove. It amends D686 and adds relay receipt code.                                                                         |
| Resend in a new frame to the missing pages only            |                    ~2 s, over RTC | Works for plain sends (probe). It needs the first message's id on the wire, repeats judged above ALM's admission, the new frame's answers counted for the first message, and another answer for hop order. That is a good part of the ledger already. |

- **These are the times at which RTC gives up, not deliveries.** The probe had no WebSocket. In the follow-up runs the 95th percentile of the late
  pairs was 8.14 s and the slowest 8.4 s, so the server leg added about 0.1 to 0.4 s. That it adds the same at 4 s is **inferred**.
- **The hand-over change must be made inside Rallar.** An application can set `qos.retry` for a send today, but the same setting travels to WebSocket and weakens its wait
  for the server (`packages/shared/services/ws-queue-box-client/ws-queue-box-client-receipt-tracking.ts:44-52`).
- **Extra server traffic at 4 s should be small.** In the follow-up runs 80 of 15,061 pairs were later than 3 s and 71 later than 7 s, so today's second and third resend
  repair at most 9 pairs. A message that everyone has but whose last confirmation is slow would also be handed over; how often was not measured.
- **What it does not give:** repairs under 2 s, less ACK traffic or CPU, simpler relay code, or anything for plain `rtc`.

**Recommendation.** Compare the plan with "hand over after one resend", alone and with option A, before a go. If the long tail is the only reason for the plan, that change
is far cheaper. The plan's own case is then the traffic, the CPU, plain `rtc`, and the 2,000 lines.

## Not checked

- No browser run, no delivery timed after an earlier hand-over, and no mesh with a closed link; the latter is the other check of D1372.
- That a ledger can meet the needs listed in section 3. This check shows only that nothing else requires the relay's rows.
- Applications outside this repository that ask for `hop` or `subtree`.
- The cost of the change to stored rows for a page that updates in the middle of a send.
