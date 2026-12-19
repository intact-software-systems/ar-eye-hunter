# ALM slice C: a late-placed recipient loses messages under hop or receiver repair behind a relay

Status: slice 1 (evidence) under way. Started 2026-12-19 from `main` `444f18b53c` (#1207).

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

## Boundaries

Not edited here: `packages/shared/alm/inbound/**`, `packages/tests/shared/alm/inbound/**`,
`packages/shared-web/browser/messages`, `packages/shared-web/browser/al-runtime`, and the files #1204 and the sender
resend work change.
