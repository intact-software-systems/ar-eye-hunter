# ALM slice C: a late-placed recipient loses messages under hop or receiver repair behind a relay

Status: slice 1 (evidence) done. F4 fixed (D1126). F1h ruled a stated limit (D1126). F3j out of scope, owned by the ordered-delivery work of the inbound
owner (#1195). F1r and F2, with a `leader` variant, wait on maintainer ruling Q1. Started 2026-12-19 from `main`
`444f18b53c` (#1207).

## The problem

#1207 (D1118) found four RTC faults and left them on `plans/backlog.md` ("found in #1207, not fixed there"). Each was
reported as present on the code before #1207 too.

1. An ordered recipient in a message's frozen audience that no accepted layout places when the message is sent, and
   that a later layout places below a relay. Under `none` its gap is repaired in about 600 ms
   (`rtc-relay-unplaced-ordered-gap-repair.test.ts`). Under `hop` the relay leaves its gap NACK `not-handled`, so seq 3
   comes after the receiver's bounded hold, 7.3 to 10.65 s from its send on the pinned fixture (8.85 s in the run
   #1210 first recorded), and seq 1 and 2 are lost. Under `receiver` the relay drops the repair copies as
   duplicates, so seq 3 comes after about 9.65 s and seq 1 and 2 are lost.
2. Under a `receiver` receipt the ack-timeout retry goes to the recipient's new parent, which drops it as a duplicate
   and does not forward it to its newly placed child. The receipt ends `receipt-exhausted` at about 8 s.
3. An ordered late joiner asks for a sequence it was never in the audience for, and stalls about 8 s.
4. F4: during a layout overlap the origin's subtree repair copy toward a relay lists a frozen recipient in
   `visitedPeerIds` that never got a copy. The relay never forwards to it, and sends the sequence to a peer outside the
   audience instead.

## Rules in force

D519 (PL22), D530, D1118 and D1126. A repair never widens the audience its origin froze. Under a hop receipt a hop is
admitted only when its copy serves a frozen recipient. An unplaced recipient is served later only where a resend
exists: `receiver` and `leader` receipts, and ordered gap repair, which behind a relay runs under `none` only (D706,
D1126). A resent copy leaves unvisited only the hops it carries toward a recipient it is sent for: the frozen audience
for a targeted repair, the recipients still missing for a retry; a refused hop stays visited in both
(`resolveRtcCarriedHopPeerIds`, D1126). Shared helpers: `isALSessionPlaced`, `toRtcServedRecipientPeerIds` and
`resolveRtcCarriedHopPeerIds`.

## Slices

1. **Evidence, no product code.** A committed red test for each fault on `main`'s code. The root cause of each, with
   file and line, and which faults share a cause. Who is affected in production: callers that use ordered tracks with
   `hop` or `receiver` receipts over RTC, and how often a recipient is placed after a send. A fix proposal per fault,
   with costs, recommended option first.
2. **Fixes, one fault at a time, test first**, at the level that owns the behaviour. A fix that changes a delivery
   guarantee, adds a stored write or reverses a recorded decision waits for a maintainer ruling. Fault 3 is on the
   receiver's ordering side, which another session owns: described and proved here, not edited.

## Evidence (slice 1)

Each fault has a red test on `main`'s code, committed before any fix (all in `packages/tests/shared/multicast/`).
Root causes below are shown by tests and temporary instrumentation, since reverted, unless marked inferred.

| Fault                 | Test                                                                                     | Root cause                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | State                                                                                                                                                                         |
| --------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1r and F2: one cause | `rtc-relay-late-placed-child-receiver-repair.test.ts` (3 cases, red)                     | A relay answers a receipted duplicate from the parent from its relay row alone (`toParentAnswer`, `packages/shared/alm/inbound/admission/compute-al-inbound-duplicate-changes.ts:219-240`). The row's `expectedFromPeerIds` holds the children of the first admission (`compute-al-inbound-admission.ts:315`), so a child a newer layout placed gets nothing. Under `none` the duplicate goes to the current layout's next hops instead (`:109-121`). The `leader` case (`0c57f8e425`): a relay that admitted the copy before its layout placed the leader forwarded to nobody and keeps no row. | Waits on ruling Q1. Inbound (another session's files)                                                                                                                         |
| F1h                   | `rtc-relay-late-placed-child-hop-gap-repair.test.ts` (limit pin, green)                  | Not a bug: D706 closes relayed gap recovery under `hop` and `subtree`. Three gates: `al-inbound-control-admission.ts:446-450` (D728 6c), `validate-al-outbound-relayed-nack.ts:27-47` (own word), `is-al-inbound-recipient-receipt.ts:43-54` (ruling 19).                                                                                                                                                                                                                                                                                                                                        | Ruled a stated limit (D1126); limits page entry added                                                                                                                         |
| F3j                   | removed from #1210; kept at `ba72e5f18b`                                                 | The receiver ignores prior `0` on a track it holds at position 0 (`packages/shared/alm/inbound/admission/is-al-ordering-track-start-owed.ts:86`; D527 against D710's held start). Its bounded hold ends 7 to 10.5 s later (`gap-renewal/al-inbound-gap-renewal.ts:125-129`).                                                                                                                                                                                                                                                                                                                     | Out of #1210: owned by the ordered-delivery work (#1195), which keeps the red test for its sender-marked "never sent to you" zero; an unmarked-`0` reading is not to be built |
| F4                    | `rtc-repair-frozen-audience.test.ts`, `web-rtc-overlay-missing-recipient-repair.test.ts` | On `main`, the targeted repair reused the re-plan's copy toward the relay, whose `visitedPeerIds` also named the recipient the replaced layout addressed directly; only the relay's copy was sent, so the relay skipped it and fell back to every ownable neighbour (`resolve-al-owned-child-peer-ids.ts:52-56`).                                                                                                                                                                                                                                                                                | Fixed: `4e6701dd8e`, `c64ac1e57e` (red), `fb5f18fc9a`, `77b67d3e44` (red), `b6ef733350` (D1126)                                                                               |

F4, review round 2 (D1126): a hop that refused the message stays visited in the targeted repair as in the retry; of
two unsent paths to one recipient both are carried; the retry judges its carried hops by the recipients it still
misses, so a confirmed recipient on no way to a missing one is not resent through the relay. The receiver retry toward
a recipient a newer layout places below a relay reaches that recipient's new parent only; the recipient waits on the
F1r/F2 fix. The targeted repair's refusals reach it only once the repair admission and retransmission pass the
receipt row's standing refusals (`al-outbound-repair-admission.ts:207`, `al-outbound-repair-retransmission.ts:343`,
both `refusedPeerIds: []` today; outside the files this slice edits).

The patch's second case (a receipt retry through a relay whose subtree holds none of the audience) passes on `main`:
#1207's re-routed retry fixed it.

Production exposure (read from the code, not measured live). No production caller sends an ALM ordering track over
RTC, and none asks for `hop` or `subtree`, so F1h, F1r and F3j reach no production traffic today. F4's receiver-retry
variant did: it is the frozen-audience `receiver` retry that AR Eye's director lifecycle events use over
`rtc-with-ws-fallback` during a layout overlap in rooms of 5 or more sessions (inferred). AR Eye impact:

- F2: AR Eye's whole-room director lifecycle events (`director-match-started`, `director-match-ended`), sent
  unordered with a `receiver` receipt over `rtc-with-ws-fallback`
  (`apps/ar-eye-hunter-v1/src/game/arena-runtime/match/use-arena-match-delivery.ts:66`,
  `packages/shared-web/browser/director/browser-director-relay-transport.ts:124-127`). It needs a room of 5 or more
  sessions (a tree with relays; below 5 the layout is a star), and a session that joins or moves during the receipt's
  8 s and is placed below a relay that already holds the copy. Hosted joins are placed p50 0.86 s, max 2.3 s
  (`docs/rallar-alm-limits.md:139`).
- Case C: a joiner whose first director output is late misses it, since its edge-order stream starts at the later
  output with no gap reported, and the late copy is dropped as late. Only the periodic reliable snapshot repairs the
  match state; the "Arena match started" banner is lost. Shown by a scratch test, not committed; listed in
  `plans/backlog.md` with its file and line references.

## Ruling Q1 (F1r, F2 and the `leader` variant)

Option a's evidence, from prototype patches kept outside the repository and run on the mesh fixture's real inbound and
outbound runtimes (shown): the fix needs three changes, not one. The relay row must widen to the child a newer layout
placed (`compute-al-inbound-duplicate-changes.ts`), the control-owner index must widen with it, or the child's ACK is
dropped at the owner lookup (`al-inbound-control-rows.ts:83-100`), and the relay's own outbound store must resend a
message whose sent row ended when its hop receipt completed (`packages/shared/alm/outbound/compute-al-outbound-dispatch.ts:346-348`).
With all three both receiver cases pass and the `alm` and `multicast` suites show no new failure. The relay's second
terminal ACK is refused by the origin as already admitted and dropped by the RTC lane, with no effect on the receipt.
The `leader` variant needs a fourth piece: open a row on the parent's duplicate when the current layout gives next
hops; with it all three cases pass.

AR Eye impact of F2, from the evidence (receiver side shown on the edge-order page fixture; the WS hand-over shown by
existing unit tests): the sender re-admits the whole frozen envelope on WS when the RTC receipt exhausts. When nothing
follows the event, the WS copy delivers it about 8 s late. When a later output follows, that output waits 3 s, is
skipped as a gap, and the gap's sync request brings a snapshot with the match state; the event itself, and its banner,
is lost. Case C above is the third case.

## Boundaries

Not edited here: `packages/shared/alm/inbound/**`, `packages/tests/shared/alm/inbound/**`,
`packages/shared-web/browser/messages`, `packages/shared-web/browser/al-runtime`, and the files #1204 and the sender
resend work change.
