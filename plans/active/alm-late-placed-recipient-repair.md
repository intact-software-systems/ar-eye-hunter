# ALM slice C: a late-placed recipient loses messages under hop or receiver repair behind a relay

Status: slice 1 (evidence) done; F4's fix under way; F1h, F1r/F2 and F3j wait on rulings and file owners. Started 2026-12-19 from `main` `444f18b53c` (#1207).

## The problem

#1207 (D1118) found four RTC faults and left them on `plans/backlog.md` ("found in #1207, not fixed there"). Each was
reported as present on the code before #1207 too.

1. An ordered recipient in a message's frozen audience that no accepted layout places when the message is sent, and
   that a later layout places below a relay. Under `none` its gap is repaired in about 600 ms
   (`rtc-relay-unplaced-ordered-gap-repair.test.ts`). Under `hop` the relay leaves its gap NACK `not-handled`, so seq 3
   comes after about 7.85 s and seq 1 and 2 are lost. Under `receiver` the relay drops the repair copies as
   duplicates, so seq 3 comes after about 9.65 s and seq 1 and 2 are lost.
2. Under a `receiver` receipt the ack-timeout retry goes to the recipient's new parent, which drops it as a duplicate
   and does not forward it to its newly placed child. The receipt ends `receipt-exhausted` at about 8 s.
3. An ordered late joiner asks for a sequence it was never in the audience for, and stalls about 8 s.
4. F3: during a layout overlap the origin's subtree repair copy toward a relay lists a frozen recipient in
   `visitedPeerIds` that never got a copy. The relay never forwards to it, and sends the sequence to a peer outside the
   audience instead.

## Rules in force

D519 (PL22), D530 and D1118. A repair never widens the audience its origin froze. Under a hop receipt a hop is admitted
only when its copy serves a frozen recipient. An unplaced recipient is served later only where a resend exists
(`receiver` and `leader` receipts, ordered gap repair). Shared helpers: `isALSessionPlaced` and
`toRtcServedRecipientPeerIds`.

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

| Fault                 | Red test                                                                                 | Root cause                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Owner of the fix                                                       |
| --------------------- | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| F1r and F2: one cause | `rtc-relay-late-placed-child-receiver-repair.test.ts` (2 cases)                          | A relay answers a receipted duplicate from the parent from its relay row alone (`toParentAnswer`, `packages/shared/alm/inbound/admission/compute-al-inbound-duplicate-changes.ts:219-240`). The row's `expectedFromPeerIds` holds the children of the first admission (`compute-al-inbound-admission.ts:315`), so a child a newer layout placed gets nothing. Under `none` the duplicate goes to the current layout's next hops instead (`:109-121`). A forward alone is not enough: the child's ACK is refused as owing nothing (`validate-al-inbound-control-admission.ts:25`, inferred). | Inbound (another session's files)                                      |
| F1h                   | `rtc-relay-late-placed-child-hop-gap-repair.test.ts`                                     | Not a bug: D706 closes relayed gap recovery under `hop` and `subtree` on purpose. Three gates refuse it: the relay forwards a rowless gap NACK only under `none` (`al-inbound-control-admission.ts:446-450`, D728 6c), the origin takes only the recipient's own word under a hop receipt (`validate-al-outbound-relayed-nack.ts:27-47`), and the recipient signs no gap NACK under `hop` (`is-al-inbound-recipient-receipt.ts:43-54`, ruling 19). D1118's target admission admits the repair.                                                                                              | Maintainer ruling on D706                                              |
| F3j                   | `rtc-ordered-late-joiner-gap.test.ts`                                                    | The receiver ignores prior `0` on a track it holds at position 0 (`isALOrderingInformativePrior`, `packages/shared/alm/inbound/admission/is-al-ordering-track-start-owed.ts:86`; D527's rule). D710 opens such a track for a joiner whose first copy was held by F1, so it holds for seq 1, which the origin refuses silently (D1118, D530), until its bounded hold ends 7 to 10.5 s later (`gap-renewal/al-inbound-gap-renewal.ts:125-129`). The repaired seq 2 already states prior 0 for the joiner. A test-local mock of the rule delivered at 500 ms.                                  | Inbound (another session's files); amends D527                         |
| F4                    | `rtc-repair-frozen-audience.test.ts` (hop and subtree with the replaced layout in force) | The targeted repair reuses the re-plan's copy toward the relay (`toRtcTargetedRepairCopy`, `packages/shared/multicast/web-rtc-overlay-missing-recipient-repair.ts:204-207`). During an overlap the re-plan also addresses `c` through the replaced layout, so the copy's `visitedPeerIds` names `c` (`web-rtc-overlay-multicast-service.ts:90-95`), but only the relay's copy is sent. The relay skips `c` and, holding one layout, falls back to every ownable neighbour (`resolve-al-owned-child-peer-ids.ts:52-56`).                                                                     | This slice: restores D1118 (the copy serves what its admission states) |

The patch's second case (a receipt retry through a relay whose subtree holds none of the audience) passes on `main`:
#1207's re-routed retry fixed it.

Production exposure (read from the code, not measured live). No production caller sends an ALM ordering track over
RTC, and none asks for `hop` or `subtree`, so F1h, F1r, F3j and F4 reach no production traffic today. F2 reaches one:
AR Eye's whole-room director lifecycle events (`director-match-started`, `director-match-ended`), sent unordered
with a `receiver` receipt over `rtc-with-ws-fallback`
(`apps/ar-eye-hunter-v1/src/game/arena-runtime/match/use-arena-match-delivery.ts:66`,
`packages/shared-web/browser/director/browser-director-relay-transport.ts:124-127`). It needs a room of 5 or more
sessions (a tree with relays; below 5 the layout is a star), and a session that joins or moves during the receipt's
8 s and is placed below a relay that already holds the copy. Hosted joins are placed p50 0.86 s, max 2.3 s
(`docs/rallar-alm-limits.md:139`).

## Boundaries

Not edited here: `packages/shared/alm/inbound/**`, `packages/tests/shared/alm/inbound/**`,
`packages/shared-web/browser/messages`, `packages/shared-web/browser/al-runtime`, and the files #1204 and the sender
resend work change.
