# ALM ordered delivery: the conversation knows its gaps, the sender repairs them

Written 2026-12-17 on `main` at `b3d37b0426`. This plan replaces pull requests #1185 (a page ends every gap by
surviving timers) and #1172 (one report per gap). Neither lands; their tests and findings are carried over where this
plan says so. The pull request of each slice is its delivery record. Only the next two slices are concrete. The pull
request that meets section 8 deletes this file; decisions go to `docs/decisions/alm/`.

**Where the plan stands (2026-12-20, D1129, D1130): stopped, not finished.** Slices 1 and 2 are built and on `main`
(#1195). Slice 3 is designed and not built. Slices 4 to 6 are paused. No work is under way on this plan and none is
queued. Section 8 is not met.

## 1. The product

Ordered, reliable messages between browsers that can disappear at any moment, where every wait ends and nobody is left
guessing. A receiver cannot tell "lost", "late" and "the sender is gone" apart, so the protocol makes the choice
explicit instead of hiding it.

**Two promises, for every ordered conversation (one sender session, one room, one `orderingKey`):**

1. **Never wrong.** No reordering and no false report, and no second delivery beyond what the at-least-once contract
   states. A message is never both delivered and reported skipped.
2. **Never stuck.** Every gap is filled, or skipped once the receiver's stated wait has run out, while the page runs;
   the wait is a setting its timers keep as best they can, not a delivery time. A `local-inbox` conversation keeps
   that promise after a reload. Every skipped message the receiver can know of is reported to the
   app, with the true reason.

**No time promise. Said by the maintainer in person on 2026-12-20, as a governing statement:** "This is not something
any application or framework can promise: "the message gets there in under 10 seconds". It is impossible. It is a
best-effort promise." It was said about the summary line "the sender must get the repair there in under" the receiver's
7 to 10.5 s wait. What it means for the work is not ruled yet. From then on no claim in the pull request, the plan, the
docs or a decision is worded as a time promise: a wait is a setting the page's timers keep as best they can, and a speed
is a measurement, stated as one.

**What a reload keeps.** Every channel is `volatile` unless the app asks for `local-inbox`, and a volatile page forgets
its position when it closes. It starts again at the first message it meets. A late joiner is in the same place, so
both tell the app the
same: the conversation starts here, with a reason of its own, and never that earlier messages were given up. The
conversation is tracked today by key, sender and epoch, without the room
(`toALOrderingTrackKey`); slice 3's design settles that for the report (`plans/active/alm-one-report-design.md`,
5.1), and it is not built (D1130).

**What an app sees:** messages in order; `rallar.messages.onOrderingTrackBreak` for each skipped range; and a send
handle that does not say `failed` while the receiver holds the message.

**Not goals:** history for a page that joins later, keeping a message alive after its sender's page has closed, order
across senders, and delivery of messages past their lifetime. A lost last message
sent without a receipt stays a stated limit. Edge-order streams (`docs/rallar-alm-limits.md`) keep their own rules.

## 2. Ruled by the maintainer

| Date       | Question in short                                                                                                                                       | Answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-12-18 | The app's handler fails for good on message 2: what follows?                                                                                            | "Deliver 3, tell skip (Recommended)".                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-12-18 | Message 2's lifetime ends while the handler holds it                                                                                                    | "Wait for the handler (Recommended)".                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-12-18 | A refused held message is never reported when its record was dropped                                                                                    | "Fix it in this task (Recommended)".                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-12-18 | A delivery ended for good, cause unknown: one reason or several?                                                                                        | "One reason for all (Recommended)": `delivery-unfinished`.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-12-18 | A tab's 10 s work claim is never renewed                                                                                                                | "Wait up to the claim (Recommended)". A handler slower than its claim is a stated limit; renewing claims is its own PR (#1203).                                                                                                                                                                                                                                                                                                                                                      |
| 2026-12-18 | How does a second tab learn that a message is held?                                                                                                     | "Keep the claim row (Recommended)". Superseded the same day: the claim row alone cannot let a handler that returns after the lifetime record its delivery.                                                                                                                                                                                                                                                                                                                           |
| 2026-12-18 | A handler returns after the message's lifetime                                                                                                          | "Let's do keep rows 10 seconds longer. However, when we have two tabs and async delivery we need to also rely on idempotency inside each tab."                                                                                                                                                                                                                                                                                                                                       |
| 2026-12-18 | The model for a message being handled                                                                                                                   | "a message should be \"RESERVED\", exactly like in Appinbox while being handled. ... A message can not be expired when still RESERVED, unless timeout barrier reached." and "Do not hand out more than one RESERVED for each tab." Asked whether to build this rule in place of the lease timer: "Build it".                                                                                                                                                                         |
| 2026-12-18 | Duplicate handling at the app                                                                                                                           | The maintainer's claim, confirmed: ALM delivers at-least-once, and a shared-web layer makes each tab process a message at most once (a per-tab set of message ids, checked right before the handler). Goes into task 4.                                                                                                                                                                                                                                                              |
| 2026-12-17 | Must others still get a message if the sender's page closes right after sending?                                                                        | "'only the sender repairs' is my pick. I like this." What the WS server already accepted stays with the server, as today.                                                                                                                                                                                                                                                                                                                                                            |
| 2026-12-17 | Which traffic must ALM never slow down?                                                                                                                 | "Live game updates is my pick." Offered as: input and positions first, then new ALM messages, then repairs; within one ordered conversation, repairs first.                                                                                                                                                                                                                                                                                                                          |
| 2026-12-17 | #1185                                                                                                                                                   | "1185 choices are not what we need long term. I think we should write up the product and implementation plan we have now worked on in a new PR and start working on that. We can take relevant tests from 1185 and other relevant parts if needed."                                                                                                                                                                                                                                  |
| 2026-12-17 | What to do with resends still arriving at the give-up (asked for #1185)                                                                                 | "State it as a limit (Recommended)": the wait stays 7 to 10.5 s.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2026-12-17 | Should the app be told when a page refuses a held message at delivery?                                                                                  | "Yes with a new reason."                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-12-17 | A page's first message is number 41, after a reload or a late join: what does the app hear?                                                             | "\"Starts here, at 41\" (Recommended)": one notice with a reason of its own.                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-12-17 | May a page that slept past the wait skip at once?                                                                                                       | "Skip at once". The plan had proposed one more ask first.                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-12-17 | A `local-inbox` page closes while it tells the app of a skip: again, or at most once?                                                                   | "Tell it again (Recommended)".                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-12-16 | Give up also where no repair can be asked                                                                                                               | "Give up here too (Recommended)".                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2026-12-16 | The WS server's wait without a bound                                                                                                                    | "Design it now, own PR (Recommended)": a design, with no code approved.                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-12-18 | A page finds a stored conversation record it cannot read                                                                                                | "Drop it and tell the app (Recommended)": the page deletes the record and the messages stored under it, tells the app once with a new reason, and the next message starts the conversation fresh. The other options were "Keep as today, state the limit" and "Drop it silently".                                                                                                                                                                                                    |
| 2026-12-18 | Claim renewal (#1203): an upper bound on renewal (asked by the orchestrator session, relayed)                                                           | "Ceiling of N leases (Recommended)": renew only up to a ceiling, for example 6 leases, 60 s; then the claim lapses and the sweep recovers it.                                                                                                                                                                                                                                                                                                                                        |
| 2026-12-18 | Claim renewal with this plan: a renewed browser claim that outlives its message's rows (asked by the orchestrator session, relayed)                     | "Renewal stops at the rows' end (Recommended)": renewal never carries a lease past the rows' own end; the claim lapses with the rows and the live tab tells `delivery-unfinished`; no extra writes. The other options were "Rows follow the renewed lease" and "Keep as is, state the limit".                                                                                                                                                                                        |
| 2026-12-19 | "Do not hand out more than one RESERVED for each tab": one per conversation, or one per tab in total?                                                   | "One per conversation (Recommended)": as built. Each conversation keeps its own order; a slow handler in one does not hold up the others. The other option was "One per tab in total".                                                                                                                                                                                                                                                                                               |
| 2026-12-19 | Claim renewal (#1203): should renewal stop a margin before the rows' end? (asked by the orchestrator session, relayed)                                  | "Stop half a lease earlier (Recommended)": the last renewed lease ends at least half a lease before the rows do, so another tab has time to recover the claim and tell `delivery-unfinished`. The other options were "Keep as built, state the limit" and "Leave it to #1195 only".                                                                                                                                                                                                  |
| 2026-12-19 | An app's message listener throws while handling a message: what happens to the message?                                                                 | "Count as delivered (Recommended)": the error is logged, the message counts as delivered and is not handed over again. The other option was "Deliver it again".                                                                                                                                                                                                                                                                                                                      |
| 2026-12-19 | At most once per tab: once per message, or once per listener?                                                                                           | "The way I think about notifier/listener pattern is one-to-many, and I believe this is what most of the world thinks too. We can say that the application listener callback must handle exceptions, and the notifier in Rallar will only promise to try once for each listener."                                                                                                                                                                                                     |
| 2026-12-19 | A room send whose stored/unstored setting differs from its conversation's                                                                               | "Refuse room sends (Recommended)": refused with an error at the sender; no extra read or write. An app that numbers its own messages and mixes them stays a stated limit.                                                                                                                                                                                                                                                                                                            |
| 2026-12-19 | A gap opened by a message without repair, with a "repair" message held above it                                                                         | "Yes, 6 asks for 4 (Recommended)": the gap takes the ask of the first "repair" message held above it.                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-12-19 | Should Relic Hunters listen for skips, and where?                                                                                                       | "Yes, in #1195 (Recommended)": the game refreshes once per skip; #1195 then also runs the games release gate.                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-12-19 | `buffered-track-drains` over rtc: 32 or 64 buffered sends                                                                                               | "Keep the test as strong as today, so 64 is it?": 64 on both carriers; the rtc family limit rises only as far as the arithmetic needs.                                                                                                                                                                                                                                                                                                                                               |
| 2026-12-19 | Storage fails mid-page on a stored room conversation whose channel says "send unstored anyway"                                                          | "Refuse that send (Recommended)": the send fails with an error the app can act on; the option no longer applies to ordered room conversations that already sent stored messages.                                                                                                                                                                                                                                                                                                     |
| 2026-12-19 | Relayed RTC at the default 15 s re-plan age: the sender resends a lost message after 8 to 55 s (on `main` too); the receiver gives up after 7 to 10.5 s | "Accept skip, fix sender next (Recommended)": the give-up stays; the lane cell accepts the message delivered or a skip told, never silence; the limits page states it; why the sender takes 10 to 20 s is the first item of the sender slice, in its own PR. The other options were "Fix the sender first" and "Wait longer before giving up".                                                                                                                                       |
| 2026-12-20 | `relayed-gap-renewal` with receipts and `granted-rtc-ordered-relay`: what should #1195 do? (relayed)                                                    | "Accept skip here too (Recommended)": both cells pass when the message is delivered in order or exactly one skip is told. Until the sender is faster (#1211, slice 4), a lost relayed RTC message is often skipped; the app is always told. Not picked: "Wait longer once the sender answers", "Hold #1195 for the sender fix". D1120.                                                                                                                                               |
| 2026-12-20 | `delivery-unfinished` for a message no app code received: expired before any listener ran, or its only listener left (relayed)                          | "Keep delivery-unfinished (Recommended)": the reason means "a handler may have run"; the app resyncs either way; no code or storage change. Not picked: "Exact reason when nothing ran". D1120.                                                                                                                                                                                                                                                                                      |
| 2026-12-20 | A conversation dropped at the 256-record cap: its next message tells `started-here` from 1, too wide a range (relayed)                                  | "Keep it and state it (Recommended)": told once, the app resyncs; no code or storage change; an exact range needs the record the cap removed. Not picked: "Keep a marker per dropped one", "Raise the cap above 256". D1120.                                                                                                                                                                                                                                                         |
| 2026-12-20 | Should `held-message-lost` stay a separate public reason? (relayed)                                                                                     | "Keep held-message-lost (Recommended)": the message did not expire, the page ran out of time to keep it; the public list stays at eight reasons. Not picked: "Fold into held-message-expired". D1120.                                                                                                                                                                                                                                                                                |
| 2026-12-20 | O1, seed 15: a skip told twice under 5 s of refused writes (in person; first decided overnight)                                                         | "Keep it as a limit (Recommended)": the limits page keeps the stated cost: the rule test does not by itself catch a tab that never renews; that bug has its own unit test. Not picked: "Narrow the test's excuse", "Never tell twice". D1120.                                                                                                                                                                                                                                        |
| 2026-12-20 | O2 (C2): a skip told before any listener (in person; first decided overnight)                                                                           | "State it: subscribe first (Recommended)": it stays listed as open against Done, as a stated limit. Not picked: "Replay to a late listener", "Hold the notice for a listener". D1120.                                                                                                                                                                                                                                                                                                |
| 2026-12-20 | O5, outage loss: `buffered-track-drains` over rtc, a sender's out-of-order backlog resend after an outage (in person)                                   | "Fix the sender first (Recommended)": the sender resends a conversation's backlog oldest first, test-first in its own change (#1214, D1128) after #1211; #1195 stays in draft until it lands, then its cell must pass under the 6x throttle. #1195 changes no cell and no burst. Not picked: "Land #1195 now, fix sender next", "State the limit, no sender fix", "Shrink the test burst". Superseded as to ordering by "We merge whichever is ready first." D1120. Paused by D1129. |
| 2026-12-20 | O3 (C3e): the told start of `lost-stream-start-bounded` where a run records no told notice (in person; first decided overnight)                         | "Record the notice in the harness (Recommended)": every run of the cell records it; the cell waits for it in every run (`7f3f254543`). Not picked: "Accept the stated gap", "Add a product diagnostic". D1120.                                                                                                                                                                                                                                                                       |
| 2026-12-20 | O4: a message listener that never settles (in person; first decided overnight)                                                                          | "State the limit, pin with a test (Recommended)": pinned by `al-session-unsettled-listener.test.ts` (`c48c886806`); the whole lane stops, not only the conversation. Not picked: "Stop and tell the app", "Give up and move on". D1120.                                                                                                                                                                                                                                              |
| 2026-12-20 | O4 again, with the corrected facts: a stuck listener stops its carrier's lane (in person)                                                               | "Keep as a limit, corrected wording (Recommended)": the limits page states the lane-wide freeze and the telling after the rows end; it supersedes the first O4 ruling's premise. Not picked: "Fix it in its own slice after #1195", "Fix it inside #1195". D1120.                                                                                                                                                                                                                    |
| 2026-12-20 | Principle: no time promise (in person, a governing statement, not a ruling with options)                                                                | "This is not something any application or framework can promise: "the message gets there in under 10 seconds". It is impossible. It is a best-effort promise." Said about the summary line "the sender must get the repair there in under" the receiver's 7 to 10.5 s wait. What it means for the work is not ruled. No claim is worded as a time promise; speeds are measurements. D1120.                                                                                           |
| 2026-12-20 | Merge order: should #1195 wait for #1214? (in person, typed by the maintainer)                                                                          | "We merge whichever is ready first." Supersedes O5's "Fix the sender first (Recommended)" as far as ordering goes: #1195 no longer waits for #1214 or #1211, and no 6x run is a condition for it. Options shown: "Wait for #1214 only (Recommended)", "Land #1195 now, #1214 after". D1120. #1214 paused by D1129.                                                                                                                                                                   |
| 2026-12-20 | `buffered-track-drains` over RTC until #1214: what should the cell require? (in person)                                                                 | "Leave the test as it is (Recommended)": no assertion changes; "keep 64" stands; the RTC run can be red in the observation. Not picked: "Accept told skips over RTC", "Accept skips now, restore in #1214". D1120. #1214 paused by D1129.                                                                                                                                                                                                                                            |

Everything else here is a proposal of this plan.

### Decided while building, not asked

- **How the RESERVED rule is built (2026-12-18).** AppInbox does not exempt a reserved row from expiry: its sweep
  deletes any expired row (`resource-inbox-maintenance.ts:29-35`) and a finish needs a live row
  (`resource-inbox-reservation-write.ts:49`). It keeps rows at least an hour against a 60 s lease
  (`app-inbox-options.ts:6`, `:13-25`), so a row never expires under a live claim. Slice 2 does the same in the
  browser: the lifetime decides whether a copy may be claimed and handed out; the copy's rows are kept to the lifetime
  plus one work claim (10 s), set in the writes that already store them. No timer and no write per message. The lease
  timer built earlier in this slice is deleted: a hidden tab fires timers late, and a tab that dies writes nothing.
- **What a claim that ends unfinished is told.** `delivery-unfinished`, in three places: a claim recovered by timeout
  after the lifetime, a holder whose own claim has ended (it does not complete), and a handler that fails after the
  lifetime.
- **One reserved message per conversation** holds across tabs: no tab reserves message 3 while 2 is reserved. Ruled
  on 2026-12-19 (table above).
- **Left open, stated as a limit:** a holding tab that dies with no other tab open until the rows end is told
  `held-message-expired` by the next tab. A literal "never expire while reserved" would close it but changes two shared
  storage backends.
- **Claim renewal (#1203) and the 10 s.** Ruled (table above): renewal stops at the rows' end and never moves them.
  #1203 is merged, and this slice judges the holder against its renewed claim.
- **Two tabs.** Ordered receiving across two live tabs is not a claimed feature (`docs/rallar-alm-limits.md`: no order
  between two tabs of one login; a newer tab replaces an older tab's connection). Two tabs is a takeover.
- **A test from `main` (#1184)** expected a receiver to hold message 3 for 30 s behind a stalled 2. Under the
  give-up ruling the receiver gives 2 up after 7 to 10.5 s, tells it and delivers 3; the test now expects that.
- **Round 14, by the controller (not product decisions).** The `conversations-listed` start-up storage event, which
  the `volatile-default` cell waits for; and the seed-31 teller fix: each telling look claims anew.

Round 14 (D1120). O1 and O2 were first decided overnight under the maintainer's standing instruction of 2026-12-20 ('Choose evidence first if the recommended option is a hand-wave opinion by an agent. Then choose recommended options through the night.'), by the analysis session; the maintainer then ruled both in person on 2026-12-20, by their own picks via question cards, relayed by the analysis session (section 2's table). O5 was ruled the same way, and so were O3 and O4, first decided overnight under that instruction:

- **O1, seed 15: a skip told twice under refused writes.** Ruled: "Keep it as a limit (Recommended)". Not picked:
  "Narrow the test's excuse", "Never tell twice". The limits page keeps the stated cost: the rule test does not by
  itself catch a tab that never renews; that bug has its own unit test. As decided overnight: tab A tells a skip, its
  removal write is refused, its claim renewal is refused, the clock jumps; A's 5 s claim lapses and tab B tells the skip
  again. A claim the storage will not let you renew cannot be held. Options: (a, chosen overnight) state the limit and
  let the test accept exactly that case: the telling tab committed nothing on that track for at least the claim's length
  and the second telling is by a different tab; (b) make the claim survive refused writes (longer lease or renewal
  retries): moves the window, does not close it; (c) leave seed 15 red. A test oracle change made overnight without the
  maintainer, since ruled; a change to promise 1. Seed-31 caveat: "the widened excuse hides one class the rule used to
  catch, covered by a unit test instead" (with the seed-31 fix reverted the rule passes and the teller test `b38629044e`
  fails, 2 tests). Ignoring another tab's claim still fails the rule (pages seeds 1, 5). How often a real browser
  refuses a tab's every write for 5 s: not measured.
- **O2 (C2), a skip told before the app subscribes is lost**, and a `local-inbox` reload does not tell it again. Ruled:
  "State it: subscribe first (Recommended)". Not picked: "Replay to a late listener", "Hold the notice for a listener".
  It stays listed as open against Done, as a stated limit. As decided overnight, options: (a, chosen) keep it and state
  "subscribe before connecting"; (b) hold the notice until a first listener, stalling the conversation up to the
  notice's lifetime when no one listens, with a shared-web change; (c) tell it again at the next listener without
  holding deliveries (a bounded replay buffer per page). Not settled overnight: (a) it is a product choice among three
  behaviours, and "try once for each listener" was said about listeners that exist; (b) the maintainer was told earlier,
  as decided while building, that the notice would wait for the first subscriber, and this reverses it on the finding
  that a held notice holds back later messages (shown: `al-session-notice-teller.test.ts:151-189`; the stall under (b)
  is inferred); (c) it leaves one skip the app is not told open against section 8. Pinned by
  `al-session-late-track-break-listener.test.ts`. No first-party app is exposed: Relic re-reads after every subscribe
  (pinned in `relic-hunters-runtime.test.ts`, "round skip told while connecting"); AR Eye and the black-box app do not
  use the listener.
- **O5, outage loss (the `buffered-track-drains` rtc failure).** Ruled: "Fix the sender first (Recommended)". Not
  picked: "Land #1195 now, fix sender next", "State the limit, no sender fix", "Shrink the test burst". The question and
  options as shown are in D1120. After a short RTC outage the sender resends its backlog out of order, 16 at a time with
  pauses; a #1195 receiver gives up on an earlier message after 7 to 10.5 s and refuses it as stale when it arrives
  (hosted: 12 of 66 delivered, 54 refused; locally under a 6x CPU throttle the branch fails 5 of 5, `main` passes 5 of
  5). The sender fix is draft PR #1214 (D1128): after an outage the sender resends a conversation's backlog oldest
  first. The picked option also said #1195 would stay in draft until it lands and its cell then pass under the 6x
  throttle; that ordering is superseded by the merge-order ruling below: #1195 no longer waits for #1214 or #1211, and
  no 6x run is a condition for it. #1195 changes no cell and no burst. **Paused 2026-12-20 (D1129):** #1214 and its
  successor #1216 are paused, their branches kept and not merged; only the server sends hop order in production, so
  `main` keeps the outage loss as a stated limit.
- **O3 (C3e), the told start of `lost-stream-start-bounded` where a run records no told notice. Ruled by the maintainer
  in person on 2026-12-20.** Question as shown: "#1195, a test-strength question; nothing changes for apps. When the
  first message of an ordered conversation never arrives, a tab waits 7 to 10.5 s, tells the app 'started here' and
  delivers from message 2. Some test-lab runs do not record what the app is told. There the test still sees 2 and 3
  arrive in order, 1 never arrive, and the receiver ask for 1, but not the 'started here' notice itself. Overnight I
  accepted that as a stated gap. How should the start be proven in those runs?" Picked: "Record the notice in the
  harness (Recommended)". Not picked: "Accept the stated gap", "Add a product diagnostic". Found from the code: the gate
  `isAlmToldSkipRecorded` (`alm-cell-told-skip-waits.ts`) is false only where a caller of `createAlmConformanceRecipes`
  passes no `trackBreakListener`: the Hetzner entries (manifests 18 and 22, `hetzner-alm-manifest-entries.ts`, the
  hosted combined recipe) and unit-test fixtures. The lane (`full-stack-alm-conformance.spec.ts`), local and in every
  hosted Actions lane, always passes `record`. The Hetzner entries withhold `lost-stream-start-bounded` on its every
  carrier (D669; pinned in `hetzner-alm-manifest-entries.test.ts`), so no run of the cell went without the notice: the
  overnight record that the hosted combined recipe ran it unrecorded was wrong. Built (`7f3f254543`, the pin test red
  first): the cell waits for the told `started-here` 1-1 whatever its caller records; its unrecorded branch, dead in
  every run, is deleted, and a run that recorded none would fail the wait, not pass without it. No second check was
  added. The gate stays: other cells use it, and `volatile-default`, which the Hetzner entries carry, uses it to wait
  for a start-up event of the cell's own connect, which a combined recipe drops. Recording was not turned on for
  Hetzner: it runs no cell with the told check, it would add told-skip guard waits to every cell it carries, and
  manifests 18 and 22 stay as recorded. Not proven: nothing left for this cell. The same for the four other cells behind
  the gate, `715e997592` (one test red first for each: "creates %s with the same commands whatever its caller records"
  in `alm-cell-told-skip-guard.test.ts`): `hand-over-late-joiner`, `repair-exhausted`, `ordering-skips-told` and the two
  relayed gap renewal cells, each withheld from Hetzner (`hetzner-alm-manifest-entries.ts` :162, :147, :153, :234 and
  :235; pinned in `hetzner-alm-manifest-entries.test.ts` :292, :288, :207, :297 and :298). The control-server port model
  now tells each receiver the gap it gives up. The gate stays for `volatile-default` and `granted-rtc-ordered-relay`.
  The superseded record, as first decided overnight: the `entered-2` witness is not restored; a session states no
  ordering position and no give-up diagnostic, so where no listener is recorded the entry is witnessed only by 2 and 3
  in order, 1 absent, and the sender's gap NACK; accepted as stated, not proven.
- **O4, a message listener that never settles. Ruled by the maintainer in person on 2026-12-20.** Question as shown:
  "#1195. If an app's message listener for an ordered conversation never finishes (its promise never resolves), that
  conversation delivers nothing more while the tab is open: every later message waits behind the stuck one, and the app
  is not told why. Other conversations keep working. It is a bug in the app's listener, but the platform answers it with
  silence. What should the platform do?" Picked: "State the limit, pin with a test (Recommended)". Not picked: "Stop and
  tell the app", "Give up and move on". No product change and no timer. Pinned by
  `al-session-unsettled-listener.test.ts` ("a session whose app listener never settles on one ordered conversation",
  three cases, memory and IndexedDB; `c48c886806`). It shows more than the question said. The page's lane hands its
  claims one at a time (`runClaimedWork` in `al-work-loop.ts`; the inbound lane passes no `runClaimGroup`), so the stuck
  lane delivers nothing more at all: not that conversation, not another conversation on the same carrier (`beside 1`),
  not an unordered message. Only the page's other carrier's lane delivers on (`other-lane 1`, `other-lane 2`). So "Other
  conversations keep working" holds only for conversations that arrive over the other carrier. Nothing is told while the
  stuck copies' rows last (copies living 600 s, run to 90 s, past the claim's 60 s hold ceiling; the stuck conversation
  has no gap, so no give-up applies). Once their rows end (lifetime plus 10 s; copies living 30 s, run to 120 s) the
  other lane tells each ordered copy the stuck lane holds: `delivery-unfinished` for the one the listener holds,
  `held-message-expired` for the others; the unordered copy ends untold; with only the stuck lane running nothing is
  told. On `main` (84b353ee88) the first case's shape freezes the same: delivered exactly `stuck 1`, `other-lane 1`,
  `other-lane 2` on memory and IndexedDB, no resync. Adapted for main only where it lacks: no session-conversation
  fixtures (head's `session()` copied inline with a fixed 600 s lifetime, `T0`, the storages and a 0.5 s run loop
  inline), no told-skip listener and no `appHandOvers` (lanes straight from `createInboundTestRuntime`, ws and rtc on
  the same stores; "nothing told" read through `onResyncRequired`), only `Date` faked, a 120 s case timeout. The limits
  page states it so. It stays listed under "Open against Done" as a stated limit. As first decided overnight: the limits
  page's entry (`f3f1ef9628`, "Stated; not measured"), open against section 8.
- **O4, again, with the corrected facts. Ruled by the maintainer in person on 2026-12-20.** Question as shown: "The
  facts behind your 'stuck listener' ruling changed. You ruled 'State the limit, pin with a test' believing one stuck
  listener freezes one ordered conversation. The new test shows more: an app listener that never finishes stops every
  message arriving over the same carrier (WS or RTC) on that page, other conversations and unordered messages included,
  because that carrier's inbound work runs one item at a time. Messages over the page's other carrier keep working. The
  app is told only via the other carrier, after the stuck message's lifetime plus 10 s; with one carrier in use, never.
  main freezes the same way today (shown for one of three cases; the other two are running). Do you still want it stated
  as a limit?" Picked: "Keep as a limit, corrected wording (Recommended)". Not picked: "Fix it in its own slice after
  #1195", "Fix it inside #1195". It supersedes the premise of the first O4 ruling, kept word for word above: one stuck
  listener stops its carrier's lane, not one conversation. No product change and no timer. Main 84b353ee88, all three
  cases in head's shape at 34d0a547d4 (memory and IndexedDB, `Tests 6 passed (6)`): delivery matches head in every case
  (cases 1 and 2 `stuck 1`, `other-lane 1`, `other-lane 2`; case 3 `stuck 1`; `beside 1` and the unordered copy never
  delivered), so main freezes the same way. Telling differs in case 2: main tells the app nothing when the stuck copies'
  rows end (no `onResyncRequired`, no `omitted` ordering position), where head's other lane tells `delivery-unfinished`
  and `held-message-expired`; cases 1 and 3 tell nothing on either. Adapted for main only where it lacks: no
  session-conversation fixtures (head's `session()` inline, with the lifetime as a parameter; `T0` and the storages
  inline); lanes straight from `createInboundTestRuntime` on one store pair, with no `appHandOvers`; only `Date` faked,
  as main's `runInboundWorkDueNow` awaits a real `setTimeout(0)`, so no claim renewal runs (main has none); "told" read
  as `onResyncRequired` on either lane, main's only app callback for it, with `omitted` ordering positions recorded
  besides; a 600 s case timeout.
- **No time promise. Said by the maintainer in person on 2026-12-20, as a governing statement:** "This is not something
  any application or framework can promise: "the message gets there in under 10 seconds". It is impossible. It is a
  best-effort promise." It was said about the summary line "the sender must get the repair there in under" the
  receiver's 7 to 10.5 s wait. What it means for the work is not ruled yet. From then on no claim in the pull request,
  the plan, the docs or a decision is worded as a time promise: a wait is a setting the page's timers keep as best they
  can, and a speed is a measurement, stated as one.
- **Merge order. Ruled by the maintainer in person on 2026-12-20, typed by the maintainer.** Question as shown: "#1195
  makes the receiver give up on a missing ordered message after 7 to 10.5 s and tell the app 'skipped'. Today, after a
  short RTC outage, the sender resends its queued messages out of order (4, 5, 6, 55, 7 …). On main the receiver waits
  and all arrive. With #1195 it gives up, and late ones are refused: in one hosted run 12 of 64 were delivered and the
  app was told about the rest; locally it happened 5 of 5 with the CPU slowed 6x and 0 of 5 at normal speed. #1214 makes
  the sender resend in order (failing test exists, fix not built). Should #1195 wait for #1214?" (Its "12 of 64" counts
  the 64 buffered sends; the cell sends 66.) Options shown: "Wait for #1214 only (Recommended)"; "Land #1195 now, #1214
  after". Answer, typed: "We merge whichever is ready first." It supersedes O5's "Fix the sender first (Recommended)" as
  far as ordering goes: #1195 no longer waits for #1214 or #1211, and no 6x run is a condition for it.
- **`buffered-track-drains` over RTC. Ruled by the maintainer in person on 2026-12-20, their own pick.** Question as
  shown: "A correction first: the test cell 'buffered-track-drains' over RTC does not block merging. Only its WebSocket
  run is required; the RTC run is an observation nothing waits for. So #1195 can go green with it red. The cell requires
  all 66 messages delivered. With #1195 and the sender still resending out of order, it failed in the one hosted RTC run
  (12 of 66, rest told as skipped) and passes locally at normal speed 5 of 5. How often it fails hosted is not measured.
  Until #1214 fixes the resend order, what should the cell require over RTC?" Picked: "Leave the test as it is
  (Recommended)". Not picked: "Accept told skips over RTC"; "Accept skips now, restore in #1214". No assertion of the
  cell changes; "keep 64" (2026-12-19) stands. `buffered-track-drains` can be red in the RTC observation; #1214 is
  paused (D1129). Why: after the cell's RTC hold is released the sender resends its held backlog out of sequence
  order, the receiver gives an earlier sequence up while it still waits at the sender, and refuses the late copies as
  stale.
  Nothing is silent: each skip is told to the app. Measured, not promised: hosted run 50596648729 (job 156122129341,
  head `d5db4bb48a`) delivered 12 of 66; locally, the cell only, head `6132d3e757` failed 5 of 5 under a 6x CPU throttle
  and passed 5 of 5 unthrottled, and `main` passed 5 of 5 both ways. How often it fails hosted is not measured. The RTC
  run is an observation nothing waits for; the cell's `ws` run is required. Its cause is entered in the lane's flake
  ledger (`alm-lane-flake-causes.json`, key `rtc/two-agent/buffered-track-drains`), though the ledger lists every
  failure of that key against it; the entry's text says which failures it explains (a failure whose artifact shows
  another cause is not explained by it); the ledger is a report and excuses or reruns nothing.

## 3. Why the design changes

- **Progress hung on one stored timer.** In #1185, 45 product faults of three pull requests were sorted: 17 were one
  class, a timer row that should have existed did not, or had died. Each fix closed one way to lose it.
- **The sender ends a message before the receiver stops waiting.** With receipts a sender gives up about 8 s after the
  send (`maxRepairs: 4`, ack timeout 2 s), while a message lives 30 s by default. In the resend runs of 2026-12-17 most
  messages skipped after a long outage could not be resent any more.
- **The sender never says so.** An ended message is "served nothing" (`packages/shared/alm/outbound/README.md`), so the
  page guesses from a timer.
- **A held message looks lost.** A page confirms on delivery only, so one lost message makes the ones behind it read
  `receipt-exhausted`.
- **Repair is the expensive part.** In the same runs, over direct RTC with receipts, repair jobs took 56.6 s of queue
  time against 6.4 s for wire sends, and 3,471 of 5,342 repair evaluations sent nothing, at about nine reads each.
  That is #1185's code at up to 10 sends a second, with heavy loss, in elapsed time. CPU, bytes, the shipped limit of
  2 a second and traffic without loss are not measured.

SCTP, under every WebRTC data channel, solves the same problems with a cumulative report that also lists what arrived
beyond a gap, a sender that keeps data until it is reported, and a sender that says "move past this" when it gives up
(RFC 9260, RFC 3758). ALM needs the same three above the link, because links break, relays sit between, and pages
reload. It differs in two ways: a conversation has many receivers, and it goes on after a loss.

## 4. The mechanisms

|    | Mechanism                                          | Rule                                                                                                                                                                                                                                                                                                           |
| -- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1 | **Gaps are part of the conversation's state**      | The arrival that opens a gap stores it in the track's own record, with its deadlines and everything an ask needs: the message that revealed it, the peer, the carrier and whether to sign. One pure function says what is due now: ask, skip, or nothing.                                                      |
| M2 | **Every wake-up runs M1**                          | An arrival, a finished delivery, the reminder, a regular sweep and a `local-inbox` page start ask the same question. The order is always: take in what arrived, then do what is due, in one guarded commit. The reminder only says when to look; if it is wrong or lost, the sweep finds the gap.              |
| M3 | **One report**                                     | "Passed through 4, holding 6 to 9, did not deliver 3". It is cumulative, signed by the receiver, names the page life it speaks for, and replaces the gap NACK, the repair request and the per-message confirmation of ordered messages. "Holding" stops resends; only a delivered message completes a receipt. |
| M4 | **The sender keeps and repairs**                   | A message is kept until every current recipient reported it or its lifetime ends. Only the origin repairs, or the WS server for what it accepted or sent itself. A relay passes reports and resends on for as long as the origin may resend, and answers for nobody.                                           |
| M5 | **The sender says what it no longer has, and why** | In answer to a report and with its next message, in a signed field of its own. The prior-sequence fields cannot carry it: they mean "not sent to you", which the app is not told about. A replaced message is not a lost one.                                                                                  |
| M6 | **The receiver's own limit is the last resort**    | It ends a wait only when the sender is silent.                                                                                                                                                                                                                                                                 |
| M7 | **Repair is bounded work**                         | One outstanding resend per message and recipient; reads and writes in pages, not per message; a fixed share of sending, below new messages of other conversations, and far below live game updates.                                                                                                            |
| M8 | **Reports are rare**                               | At once for a new gap; otherwise after a short delay or with a message already going out. Nothing when nothing changed, except that a second copy always draws a report, because the last one may be lost.                                                                                                     |

```text
sender                           receiver
  1 2 3 4 5  ------ 3 lost ---->   delivers 1 2, holds 4 5, stores gap {3, opened at t}
             <--- through 2, holding 4-5 ---   at once
  has 3:     ------ 3 ---------->   delivers 3 4 5
  ended 3:   ------ no longer 3 ->  skips 3, tells the app, delivers 4 5
  silent:                           asks again; at its own limit skips 3, tells the app, delivers 4 5
```

**What goes away** when its slice lands, with no migration (the WS server keeps its timer rows;
slice 6, which would replace them, is paused, D1129): the page's `renew-gap` rows as the
owner of a wait, with `heldStart`; the gap NACK and repair request pair; per-message ordered confirmations; the receipt
retry count as a message's end.

**Who owns what.** The rule and its state live in `packages/shared/alm` and know nothing of browsers. A page and the WS
server run the same rule; each supplies its own store, clock and wake-ups.

## 5. Slices

### Slice 1: proof before change (concrete)

1. **The rule test, design-free.** Carry over #1185's random gap test and its held-track steps, and judge only what an
   app and the stored position can show: order, deliveries, reports, time. Nothing in it may name a timer row.
   It must fail on `main`, and the failures must be the known ones (`main` has no end for a gap above a page's start).
2. **The model as a check of the rule.** Carry over the small exhaustive model of M1 and M2, which found four known
   faults of the old design. It stays small and runs in seconds, or stays out of the repository.
3. **A traffic baseline.** On a quiet machine, in real browsers, over `ws`, direct `rtc` and relayed `rtc`: frames and
   bytes per message, main-thread blocking, and the delay of live game updates, each without loss, with light loss, and
   after an outage of 20 messages, at the shipped limit of 2 ordered sends a second. Slices 3 to 5 set their limits
   from it; slice 2 does not wait for it.

Done when the rule test is red on `main` for the listed reasons.

### Slice 2: a page's gaps live in the conversation (concrete)

Browser sessions only; nothing is written on the server.

1. Red first: "a session whose reminder is gone still ends the gap", on a running page and after a `local-inbox`
   reload, and the rule test of slice 1.
2. A session's track gets a record type and decoder of its own, holding its open gaps as M1 says. The shared
   `ALOrderingTrackSnapshot` and its decoder stay as they are, because the WS server's PostgreSQL rows use them.
3. One pure "what is due" function, beside `compute-al-ordering-held-entry.ts`, used by every wake-up in M2. Every ask
   and every skip writes the record under the same guard, so two lanes or two tabs cannot both act.
4. There is no reminder row. The page's lane reports the earliest deadline stored in its conversations, and the engine
   wakes at that instant. It lists the conversations once at start. After that the store object tells every lane over
   it of each write or removal of a conversation record, with the commit's number, and a lane ignores a change older
   than what it holds. A lane lists every 3 s only when its tab owns the work beside another tab (a browser without
   Locks), where nothing signals between the two. Only the carrier that revealed a gap asks for it; either carrier's lane may skip it.
5. A sender out of presence, or an app that is not listening, postpones a skip; neither can end the wait for good.
6. The app is told: `onOrderingTrackBreak` with `gave-up`, `held-message-expired` and `held-message-replaced`, carried
   over from #1185 with its tests, and a new reason for a held message the page refuses at delivery, as ruled. As
   built the reasons are eight: those three, `held-message-refused`, `started-here`, `delivery-unfinished`,
   `conversation-broken`, and `held-message-lost`, kept as its own public reason by the ruling of 2026-12-20 (D1120):
   a held message the page could no longer deliver before its lifetime ended (its rows were gone first), told apart
   from one that expired.
   What is still to be told is stored in the skip's own commit and told in its place between the messages around it. The
   resynchronization
   callback stays for copies refused past the window or the hold limits.
7. The waits stay 1 s, 3 s and 7 to 10.5 s, as ruled. Time asleep, or with the page closed, counts: a page that wakes
   past a deadline takes in what has arrived and then skips at once, without asking again.
8. A page whose first delivered message is not the conversation's first tells the app one notice that the conversation
   starts there. What is missing after that start is a gap like any other. A notice interrupted by the page closing
   is told again after a `local-inbox` reload.

Done when the rule test is green over 50 seeds in each mode, every deliberate break of #1185's reviews still fails a
committed test, the WS server's rows and answers are unchanged against `main`, and the full-scope lane passes hosted.

#### Where slice 2 stands (2026-12-20)

Tasks 1 to 3 are built. Task 3, "the app is told of every skip, in order", was reviewed ready at `e901e93796`; its unreadable-record part at `853b09bc09`.

- **A message the app still holds when its lifetime ends.** Built as AppInbox does it: in the browser, an ordered
  message's rows end at its lifetime plus one 10 s claim, set in the write that already stores it. The lifetime alone
  decides claim and hand-out. A claim that ends without a recorded delivery is told `delivery-unfinished`. No write,
  turn or timer is added; the lease timer of the earlier rounds is deleted; the WS server is unchanged.
- **Task 4, built (2026-12-19; reviewed ready after one fix round, a second small round not re-reviewed).**
  `rallar.messages.onOrderingTrackBreak(listener)` tells every skip on every carrier, in its place among the
  deliveries. A skip does not name its room: the conversation's key is sender, key and epoch, and finding the room
  would cost a read. At most once per tab, as ruled: a tab notifies each message once, to every listener subscribed at
  that moment, and tries each listener once; a listener handles its own errors, and no later copy runs any listener
  again. The record is in memory, the last 4,096 messages, keyed by the login session, with no timer and no added
  write, read or turn per message. A second hand-over of a message whose listeners still run waits for them, so the
  next ordered message never reaches the app beside them (proven by a test on the real gate). The lanes read the same
  record to tell `delivery-unfinished`, so one per-tab record remains; the WS server passes "never handed".
- **Claim renewal (#1203, merged 2026-12-19), joined.** The holder is judged against the current end of its own
  claim, read for that claim and not for the row, and never before its first lease's end: the store refuses to renew
  a claim within half a lease of the rows' end, and such a claim keeps its first lease (D1117, ruling 10). A renewed
  lease keeps its "recovered" mark. Reviewed ready at `b7a88c91f0` after two rounds.
- **Task 5, built (2026-12-19; fix rounds through 13d, the last review ready; pushed at `190817e6ae`).** #1185's value is carried: its 260 test
  titles were classified (63 already covered, 52 carried, the rest dropped with the design they tested), and its
  breaks have equivalents. Also built, each by a ruling in section 2:
  - _Late repair ask._ A gap opened by a message with no repair takes the ask of the first "repair" message held above
    it, at ask times still ahead; the give-up does not move. No added read, write or timer.
  - _Mixed stored and unstored room sends are refused_ in the browser with `unsupported`, before the rate charge and
    the sequence. A room conversation's setting is fixed for the life of the page (page memory, 256 conversations,
    the one sent on least recently forgotten first; no timer, no stored row). A send that missing storage would
    downgrade on a conversation fixed as stored is refused too; a mix that only arises after the offer is refused with
    the rate charge standing. The server is unchanged.
  - _Relic Hunters listens for skips_ on its own game's round conversations and feeds its existing throttled resync.
  - _Lane._ New cell `ordering-skips-told` (rtc); receivers that record skips and expect none end each cell with a
    zero-told-skips check; `buffered-track-drains` buffers 64 on both carriers and the family limit is 2,682 s (the
    rtc two-agent family's 2,490 s worst case plus the 192 s it cleared before).
- **Bird's-eye review of slice 2 (2026-12-19), no critical finding.** Its three important findings and their state:
  - _The server shares store code this slice changed, and nothing proved the server unchanged._ The server's own
    files are unchanged since the head before task 5 (rechecked each round). Proof of its rows and answers is the
    hosted medium-scale Postgres job and the ready gate's Postgres lanes; not yet read on the current head.
  - _A standing 3 s read on an idle page._ Kept in round 10 with proof of what it covers, then shown wrong by the
    hosted lane (next bullet). Removed in round 12: an idle lane reads nothing after its first list. The review of
    round 12 showed an older change told last could erase a gap and stall the conversation untold; round 12b orders
    changes by commit number, with that case as a test that failed first.
  - _Three skips the app is not told_, against section 8. Listed under "Open against Done" below.
  - Also done from it: the at-most-once gate runs on the shared single-flight helper and a bounded cache (no second
    implementation); a conversation's "stored" mark is taken back when no carrier takes the send.
- **Hosted full scope on `d54c5ff755` (run 50526692993, 2026-12-19).** `ws` (both families) and `rtc-with-ws-fallback`
  passed, the new `ordering-skips-told` cell and the zero-told-skips check included. Three `rtc` jobs failed, one cell
  each:
  - `volatile-default` (two-agent): **caused by this slice.** The cell wants no admission-store operation while
    unstored messages are sent; the 3 s conversation list is one. It fails whenever a list falls in the cell's
    window. The check stays; round 12 makes an idle lane read nothing. Round 13 has the
    cell open its window only after both receive lanes report their first batch, which follows the start-up list;
    the zero check is unchanged. Connect does not wait for the browser lock, which
    another tab may hold for as long as it lives (decided while building, not asked).
  - `relayed-gap-renewal` (three-agent): the same command and message fail on `main` (runs 50380170582, 50463885070).
    The sender admitted request 2 after an 11.2 s queue wait and never request 3.
  - `relayed-unreceipted-gap-renewal` (re-plan exposure job, which nothing waits for): the receiver gave message 2 up
    about 9 s after the gap opened and told the skip, as ruled; the sender's repair was committed 13.2 s after it and
    was refused as stale. On `main` the receiver waits without bound, so the same slow repair is delivered. The
    sender is as slow on `main`: in its last 8 re-plan jobs the copy reached the receiver 1.9, 2.8, 7.9, 19.1, 29.1
    and 55.4 s after the gap opened, and never in two. The wait is the sender's stored-work drain, which runs its
    claims one at a time (`al-work-loop.ts:729-748`). Ruled the same day (section 2): the give-up stays, the cell
    accepts a told skip, and the sender's delay opens the sender slice.
  - Round 13, as ruled ("Accept skip, fix sender next"): the cell `relayed-unreceipted-gap-renewal` passes when,
    on each track a page hears, message 2 is delivered in order or exactly one `gave-up` skip is told for it. Silence,
    both, two skips, another reason or range, and a skip on a track the cell does not judge all fail. The lane
    harness's general wait takes a `count` for this. Its timing is unchanged.
  - A measurement run of #1211's head merged with round 12b (run 50548823312) had the `rtc` two-agent and
    three-agent families and the re-plan exposure green. One run, not this branch's own head.
  - Hosted on `190817e6ae` (run 50556019699): three cells red. `relayed-gap-renewal` and `granted-rtc-ordered-relay`
    skipped a lost relayed message where they wanted it repaired, ruled the same way (R-A2, "Accept skip here too");
    the hand-over-mid-stream sender drain stall is not a regression of this slice (A3 below).
  - Hosted observation 50596648729 at `d5db4bb48a`: pending.
- **A late joiner still waits 7 to 10.5 s (found 2026-12-19, test handed over from #1210).** A page placed below a
  relay after message 1 gets 3 as its first copy; 3 names 2 before it, so the page asks for 1 and 2. Message 2 is
  resent with "0 before this"; nothing answers the ask for 1, which the page was never sent (D1118 with D530: a
  refused requester gets nothing back). The page gives up, is told `started-here 1-1`, and delivers 2 and 3. Order
  and notice are right; the wait is by design and is slice 4's: the sender marks a 0 that means "nothing before this
  was sent to you", and only a marked 0 ends the wait. The red test is kept for that slice (paused, D1129).
- **Renewed claims, checked 2026-12-19.** `main` has a defect from #1203 on the sending side: a claim renewed while
  held conflicts with its own commit (fixed in #1213). The receiving side does not have it: a handler held 6 s
  under a 10 s lease gets one renewal and one recorded delivery on its first attempt, on both storages; the
  session test now pins the single attempt.
- **Round 14 (2026-12-20, `fcbe25aced..d5db4bb48a`).**
  - _A._ `volatile-default` waits for each lane's `conversations-listed` start-up event in place of `recovery`
    (`f7b63ef5f3`). Local lane, two-agent, `ws` and `rtc`: passed.
  - _A2._ Both relayed cells share one judge (`relayed-gap-outcome.ts`), as ruled (R-A2). The origin's
    receipt-exhausted branch waits for a receiver's cue `<origin>-held-send-given-up`, sent only by a receiver told
    `gave-up` of p2 (`c724e08835`, red first).
  - _A3, no code._ The hand-over-mid-stream sender drain stall is not a regression: `ALWorkLoop.shiftClaim` awaits
    `this.turns.runWaiting()` between two claims (`al-work-loop.ts:793`, same on `main`), and no bound counts that
    time. Local longest drain: head 167 ms, `main` 153 ms unthrottled (cell passes); under 6x CPU throttle head
    12.1 s and 7.5 s, `main` 8.1 s and 10.2 s (cell fails both). Shown locally; the hosted difference is inferred and
    checked on the next run. Slice 4's first item (paused, D1129).
  - _Seeds._ 15: O1 above. 20: oracle correction, following Q1 and the oracle's header: `delivery-unfinished` is
    accepted exactly for a copy handed to the app whose delivery writes were all refused (`c2307540a8`, red first);
    telling it for a copy never handed, or one whose completion committed, still fails in all four modes. 31: a
    product bug from round 12, a lane retrying a lost removal of a notice it told never renewed its claim
    (`b71ccd3e5f`, red first).
  - _Final review, C0 to C3f._ C1 pins `applyForeignCommit` then forget; C2 is O2; C3a bounds the told map; C3b fixes
    the teller key; C3c did not reproduce; C3d deletes `computeALSeqRangeIntersection`; C3e is O3; C3f is O4's
    limits entry.
  - _Review fixes R1 to R7._ R2 deletes `ordering-skip-dropped` and makes the skip listener required; R3 pins the
    once-guard; R4, R5 the API reference; R6 commits seed 15; R7 shares `HELD_SEQ`. Re-review: one minor, fixed.
  - _Comparison case 111_ pinned (`c4275146fd`): a released held message superseded before its delivery is told
    replaced at a session and nowhere at the WS server.
  - _Merges._ `main` with #1204 (`d44961d5d6`) and #1210 (`9be3ee300d`); #1210's relay test passes.
  - _Evidence._ Gap rule, 50 seeds in each of 4 modes at `9be3ee300d`: no failure. Breaks B1 to B17, N1 to N3 and
    S31 each fail committed tests.
- **Left in slice 2.** Nothing: #1195 merged on 2026-12-20. Ruled 2026-12-20, "We merge
  whichever is ready first.": #1195 waits neither for #1214 nor for #1211, and no 6x run is a condition for it; its
  `buffered-track-drains` RTC run can be red in the observation ("Leave the test as it is"). #1214 is paused (D1129),
  so nothing is due to change that.

Open against Done (section 8); 1, 4 and 5 are ruled stated limits, 2 and 3 are open:

1. A skip told before a listener subscribes (O2): a stated limit, ruled by the maintainer on 2026-12-20 ("State it:
   subscribe first").
2. A buffer past 256 held messages: the app hears `onResyncRequired`, not a skip per message.
3. An unreadable record with no later message: nothing is told (also in the limits of task 3).
4. A listener that never settles stops its lane, untold while the stuck copies' rows last (O4): a stated limit, ruled
   by the maintainer on 2026-12-20 ("State the limit, pin with a test"), and again with the corrected facts ("Keep as a
   limit, corrected wording").
5. The N-tab repeat telling under refused writes (O1): a change to promise 1, ruled by the maintainer on 2026-12-20
   ("Keep it as a limit").

Not proven: the relayed cells' skip branch live, pending the hosted 15 s re-plan job; `buffered-track-drains` over rtc
(O5), red in hosted runs (50596648729, and `main`'s 50666729901) and locally under a 6x CPU throttle; its sender fix,
#1214, is paused (D1129); nothing waits for it.

- **A conversation record the page cannot read.** As ruled: the page deletes the record and the copies held under
  it, tells the app `conversation-broken` once, and the next message enters as a fresh start. Decided while building,
  not asked: the fresh start is one field on the record, and nothing below the entering message is asked for again; a
  record that nothing names is still dropped, and the next message tells; the notice claims only the range the page
  can know; it is the only notice, with no `started-here` after it. The WS server keeps refusing a conversation whose
  own row it cannot read. Also decided while building, not asked: the dropped copies are told whatever message
  arrives next, in up to two notices around it; a message at or below the broken position is refused as stale, as a
  healthy conversation refuses it; the rows of dropped copies stay until their own end, so a resend is answered as a
  duplicate and never delivered after being told. Reviewed twice; the second review found it ready.

Limits of task 3, stated and not ruled:

- A holding tab that dies with no other tab open until its rows end has the message told `held-message-expired` by
  the next tab.
- The memory of handed messages is per tab and login session, the last 4,096 messages. Another tab, a reloaded tab
  or a new login tells `held-message-expired` unless it took over a lapsed claim, and can run a listener for a message
  again.
- A listener on another carrier, or added after the tab notified a message, does not hear that message. An app that
  wants a retry does it inside its listener.
- A listener that never returns keeps its message for the life of the tab and holds every later message its lane hands,
  of any conversation and unordered (O4, ruled 2026-12-20 a stated limit; `al-session-unsettled-listener.test.ts`). Its
  claim does not last: it lapses at the 60 s renewal ceiling or at the rows' end.
- A message no consumer received can be told `delivery-unfinished` where `held-message-expired` is right: the carrier
  answers "retry" both when a consumer failed and when none was there. Telling them apart needs a new value on the
  carrier's answer in both services. Decided while building, not asked; pinned by a test.
- A skip can be told again by a new connection after a lost removal, and a listener added after a skip was told never
  hears it.
- A message no claim holds when its lifetime ends is told when its rows end, up to 10 s later, and only when nothing
  follows it. Telling it at the lifetime would need an added write per message.
- A message that failed with nothing after it is told only at its lifetime or when its rows end.
- A hidden tab ends its connection and runs no stored delivery work.
- Two tabs of one login are a takeover, not a supported way to share a conversation.

- A full buffer: a held message past its lifetime counts toward the 256-message buffer for up to 10 s, so a buffer
  full of such messages refuses the gap-closing message up to 10 s longer.
- An unreadable record: if no message ever arrives again, the app is told nothing. If only messages the page
  witnesses arrive for longer than the broken record lives (one hour by default), the app hears `started-here`, never
  `conversation-broken`. If the page's delivery progress is unreadable too, the notice starts at 1 and messages
  already released are told `delivery-unfinished`. Notices of the dropped record not yet told are lost with it. The
  sender of a dropped message gets no answer: three resends over about 8 s, then its receipt runs out of retries.
- On IndexedDB, a stored row of any other kind that cannot be decoded never leaves the store. Found, not changed.

- A handler that outlives its claim: the app can hear the message handled and then `delivery-unfinished` for it.
  This is the one exception to "never both delivered and reported skipped" in section 1.
- From a bird's-eye review (2026-12-19): one function now picks between expired, lost and unfinished. The per-tab
  memory of handed messages stays: deleting it would turn "handled, then unfinished" into "handled, then expired".
  Task 4 folded it into the per-tab at-most-once record.

- Another tab that claims, after the lifetime, a message this tab's handler failed tells `held-message-expired`.
  Reading the stored attempt count to say `delivery-unfinished` was tried and taken back: the count also counts
  claims that handed nothing, so a single tab would be told unfinished of a message it was never handed.

Limits of task 5, stated:

- The refusal's memory is per page: a reload or another tab starts empty, and so does a conversation forgotten past
  256. An app that numbers its own messages and mixes stored and unstored on one key is not refused.
- `relayed-gap-renewal` over rtc keeps about 2.5 s between the latest request 3 (4.5 s) and the earliest give-up (7 s).
- Two first sends over RTC that overlap on one conversation and are both refused by their carrier leave the
  conversation's setting fixed.
- A slow sender loses where it used to be late: a repair that arrives after the give-up (7 to 10.5 s) is refused as
  stale and the app has already been told the skip. Seen in the hosted re-plan exposure job (repair at 13.2 s).
- Found, not changed: the sign-in fence test (`browser-rtc-capture-acquisition.test.ts`, "fences capture after missing
  storage") passes on an incidental pause in the send path, on `main` too. It is in `plans/backlog.md`.

Notes for slice 3, from this work and its neighbours:

- Settled by D1494: a page answers nothing to a copy below its position, one before its entry included.
- #1199 adds diagnostics for the slow gap cell; its cause is to be read from hosted runs. The fix of that
  failure is paused (D1129).
- #1200 puts the lost not-yet-in-sync retry schedule in one admission commit.
- A failed local RTC offer is never renegotiated (three hosted occurrences in 354 runs); it belongs to no open slice.
- The design of slice 3, with who the report serves and the questions for the maintainer, is
  `plans/active/alm-one-report-design.md`. It is not built (D1130).

### Later, outcome-shaped

- **Paused 2026-12-20 (D1129): the backlog order after an outage (#1214, #1216), ruled earlier the same day (O5).**
  After an outage the sender would resend a conversation's backlog oldest first. Paused with the rest of the browser
  hop-order sender work: only the server sends hop order in production (D1129 lists the senders). With the cell
  unchanged the hold failed 5 of 5 runs unthrottled and 5 of 5 at 6x; with the cell's loss moved after submission it
  passed 4 of 5 at 6x, where `main` failed 5 of 5. On #1216's model the hold released the backlog 4.8 times slower than
  `main` (31.0 s to 6.5 s), its best candidate (`1ecaaafe7b`) 1.8 times, and a send stuck not-ready holds the track's
  later sends until it ends. The branches are kept, not merged.
  It reopens with a production browser sender of hop order, or evidence that a server-sent track is harmed.
- **Its own pull request, now: the audience check.** On `main` the RTC sender re-sends a message meant for others to a
  neighbour that asks. #1185's records hold the proof and a tried patch. No later slice waits for it.

**2026-12-20 (D1130): slice 3 is designed, not built.** The maintainer, in person, on the design's first question,
how much of slice 3 to build: "Build nothing now (Recommended)". It supersedes "I think we should do slice 3" below
as far as building goes. The design is kept until an app sends ordered messages between pages.

**2026-12-20 (D1129, amended by D1130): slices 4 to 6 are paused.** The maintainer, in person, relayed by the analysis
session: "I think we should do slice 3. regarding slice 6, Missing messages over websockets is a bit hypothetical
right?" To the analysis session's question whether to record "slice 3 stays open and is next, slice 6 is paused":
"Yes." Slices 4 and 5 are paused as the analysis session read the first
ruling, not by the maintainer's words: they make the browser sender of a hop-ordered track keep, repair and bound its
sends, and in production only the server sends hop order; no browser app does (D1129, as D836 says). Slice 6 is paused
by the maintainer's words above. Nothing in slices 4 to 6 is promised. They reopen with a production browser sender of
hop order, or evidence that a server-sent track is harmed; section 6's questions for them wait with them.

- **Slice 3: one report (M3, M8).** A new control replaces the pair and the ordered confirmations between pages over
  RTC. Designed first: which room a conversation belongs to, who confirms a WS copy in a mixed `rtc-with-ws-fallback`
  range, `hop` and `subtree` receipts, what a reload does to a report, and what a relay's receipt row then lives on.
  **Designed, not built (D1130):** the design is `plans/active/alm-one-report-design.md`, kept until an app sends
  ordered messages between pages. It found that the report serves no shipped path, that it would not replace today's
  controls on WS, and what old and new pages would do to each other. Section 6's item 1 was not asked.
- **Slice 4: the sender keeps, repairs and says (M4 to M6), with one outstanding resend per message and recipient.**
  First item, as ruled on 2026-12-19 and in its own pull request (#1211, split as #1215; both paused, D1129): why a
  resend waits 10 to 20 s in the sender's stored-work drain on relayed RTC at the default re-plan age. Round 14
  shows the cause locally:
  `ALWorkLoop.shiftClaim` awaits `turns.runWaiting()` (`al-work-loop.ts:793`), which runs every waiting control
  admission between two claims with no bound on the time; `main` stalls the same under 6x CPU throttle. Slice 5's
  traffic-order baseline measures the fix. A
  message lives to its lifetime, not to its retry count. A member that leaves stops counting. The gap ends as soon as
  the sender says the message is gone. A resend names its target, and a relay forwards it for the message's lifetime.
  The sender also says which of two things a prior of 0 means: "nothing before this was sent to you", or "I no longer
  know". Today it writes 0 for both, so a page that waits for the start of a conversation must keep asking after a 0.
- **Slice 5: repair as bounded work (the rest of M7).** Pages of work, and the order of traffic as ruled. Live game
  updates are no slower during an outage's repair than without it, within the limit set from the baseline.
- **Slice 6: the WS server.** The same rule there. **This writes outside AppInbox** on the approved
  `alm-inbound-admission` store (the ordering row, and the rows of a skip), departing from "AppInbox is mandatory for
  every incoming database mutation"; the AppInbox cost is not measured. No code before the maintainer has approved the
  exact rows and path.

Slices 1 and 2 are built in the pull request that adds this plan. Each later slice has its own.

## 6. Still to be asked, each when its slice needs it

0. Answered on 2026-12-18 (section 2): a page drops a conversation record it cannot read and tells the app. Built in
   slice 2, on `main` (#1195); "Where slice 2 stands" has the state.
1. Slice 3, not asked, since slice 3 is not built (D1130): how late may a sender learn of a normal delivery
   (proposal: up to 200 ms), and what does it see for a message the receiver skipped? The design words both
   (`plans/active/alm-one-report-design.md`, section 9, Q3 and Q2).
2. Slice 4: while the sender answers, may a page wait longer than 10.5 s, up to the message's lifetime? This reopens
   the ruling of 2026-12-17 only for a sender that is known to be alive. Declined once for the relayed cells on
   2026-12-20 ("Wait longer once the sender answers", not picked; R-A2).
3. Slice 5: the share of sending that repair may use, from the baseline.
4. Slice 6, and any server part of slices 3 and 4 (storing a "holding" report, or what the server no longer has): the
   server's writes outside AppInbox, with rows, path and AppInbox cost; and who is told when the server skips.

## 7. How it is proven

- **Level.** The rule is proven as a pure function, then through the runtime on memory and IndexedDB, then through the
  real RTC chain, then in browsers. A fault is fixed where the lowest of these can show it.
- **Both directions.** Every fix has a test that was red before it, and every important line a deliberate break that a
  committed test catches.
- **Reviews.** Each slice gets one review of the whole picture and one of the code, by separate reviewers; their
  findings are fixed test-first until none are left.
- **Not proof:** a run on a loaded machine, a time limit raised to pass, or a green run whose fault never fired.

## 8. Done

Not met, and nothing is working toward it. Slices 1 and 2 are on `main`. Slice 3 is designed and not built (D1130).
Slices 4 and 5 are paused as the analysis session read the ruling of D1129, and slice 6 by the maintainer's words
there. Each reopens when an app sends ordered messages between pages, or on evidence that a server-sent track is
harmed.

Of the conditions below, as they stand: the rule test is green over its seeds in every mode (slice 2); the hosted
full-scope lane is not green on every carrier (`buffered-track-drains` over `rtc` is red in the observation, and
the relayed cells' skip branch is not proven live); the limits page's entries are as slice 2 left them; the traffic
limits of slices 3 to 5 do not exist, because those slices are not built and the baseline of slice 1, item 3, was
never taken; the five items under "Open against Done" are three ruled as stated limits (1, 4 and 5) and two still
open (2 and 3).

The plan is stopped, not finished, so this file is not deleted. `plans/README.md` deletes a plan in the pull request
that finishes it; this plan's own finish is the paragraph below.

Both promises hold in the rule test and the hosted full-scope lane on every carrier; the limits page has no entry left
that says an ordered conversation can stop untold, other than a lost last message sent without a receipt and a listener
that never settles (O4, ruled 2026-12-20 a stated limit); the traffic limits of slices 3 to 5 are met and checked; the
five items under "Open against Done" in slice 2 are closed or ruled, a skip told before the app subscribes (O2) among
them; and [`plans/active/alm-v1-production-readiness.md`](https://github.com/intact-software-systems/ar-eye-hunter/blob/deb50f9787f3d3f38191806ff78b757ccc77daa5/plans/active/alm-v1-production-readiness.md) records the result. Then this file is deleted.

## 9. Risks

- Slice 2 replaces the code where most of the 45 faults were found. The carried tests and breaks are the gate.
- Slice 3 would change the wire; its design says what old and new pages would do to each other
  (`plans/active/alm-one-report-design.md`, section 7). It is not built (D1130), so nothing changes on the wire.
- Keeping messages to their lifetime costs at most 60 a conversation at 2 a second and 30 s, which are stored today; the
  cost is in serving them, which is why slice 4 (paused, D1129) would bring the single outstanding resend.
- A silent stop in a sleeping page is shown in the model only, not yet in a browser.
