# Live standby at scheduled sessions

## Product outcome

A player can wait for a scheduled room from another room, accept a seat, and choose when to enter. The host can tell how many players have arrived and when the next vacancy may appear. Server time and committed room state govern both views.

## Slice 1 — Live standby admission

1. Offer standby as a per-session organizer setting and a recurring-series default. Show it on the invitation before booking. At lobby opening, notify scheduled waiters once. Confirmation is explicit from any room. Rank confirmed scheduled waiters by original wait order, then newcomers by join order. Where scheduled waiters exist at opening, reserve the first lobby claim window for them. Preserve offers already issued when someone with higher priority confirms later.
2. Use the scheduled reservation and lobby admission owners to settle due holds before any admission decision. Allocate one exclusive offer per vacant seat. Use the lobby claim window for the offer. Acceptance starts the lobby return window for entry and leaves room navigation to the player. A newcomer may enter directly only when capacity and priority permit. A missed deadline releases the seat. Explicit rejoining goes to the back.
3. Enforce one live standby queue per player per app and workspace. Admit to the new queue and release the old place atomically. Accepting a seat shows the player which prior seat they give up and transfers the commitment atomically. Stale offers, failed switches and retries preserve the correct prior state. Future reservations remain independent. Starting closes waiting and unaccepted offers while honoring accepted entry deadlines.
4. Extend existing AppInbox commands, durable deadlines, scoped WebSocket recovery, opt-in Web Push and guest transfer. Web Push covers the opening prompt and the individual offer. Reopening reads current state. Transfer preserves order and deadlines, retires the old browser's authority and obtains consent separately on the new device. Avoid HTTP polling.
5. Start with failing policy tests for reversed confirmation order, eligibility, simultaneous vacancies, retry and exact expiry. Exercise public commands on two PostgreSQL-backed API nodes and visible browser controls. Accept in B, verify navigation remains in B, then enter A. Race acceptance with expiry and ordinary entry. Verify original seat retention on failure, reconnect, transfer, concurrent switches, start and lost notifications.

## Slice 2 — Live host attendance

1. Derive checked-in, accepted awaiting entry, outstanding offer and waiting totals plus the earliest active offer or entry expiry from the same authoritative state. Restrict that view to the current host. Keep participant names and individual queue positions private.
2. Expose a scoped SDK observation and a visible host view. Hydrate at subscription and reconnect. Follow changes by WebSocket. Recheck authority on succession and invalidate the former host's subscription.
3. Test with two browsers on different API nodes. Hand off with one offer and one accepted player still elsewhere. Verify the replacement sees equal counts and deadline, then sees the subsequent entry and expiry. Check access loss and absence of idle HTTP polling.

## Delivery

Keep the behavioral owners in shared packages. Use test-first changes, remove superseded paths, and share admission and expiry rules across callers. Validate focused unit, real PostgreSQL and browser journeys, public SDK boundaries, package typechecks and the release gate. Update product documentation to describe the resulting user-visible behavior.
