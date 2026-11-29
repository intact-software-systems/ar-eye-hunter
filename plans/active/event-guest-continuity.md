# Moving between browsers and keeping an event running

A guest who starts in Safari can move one event to the installed app without losing their reservation, queue position or outstanding offer. Authorized staff can keep an event running when its organizer disappears. Rallar owns the commands, access checks and recovery reads. Apps decide how to present them.

## Transfer a guest reservation

The browser holding the reservation explicitly issues a one-time code. The guest enters it in the receiving browser. Issuing a code leaves the original browser in control. Cancellation, replacement and expiry invalidate that code. The newest issued code is the only valid one. Codes last five minutes by default, configurable by the app independently of participation deadlines. Limit failed guesses, avoid leaking codes through notices or logs, and keep the ordinary invitation independent of the handoff.

Redeeming the code transfers control of the existing reservation for the selected event. Competing redemptions yield one winner, and the winner can recover a lost response. Reject a receiving browser that already holds a place in the event, preserving both places. Preserve other events, capacity, arrival rights and deadlines. Once accepted, the former browser sees that the place moved and loses the ability to act on it.

Prove the last-seat case through two server instances sharing storage. Race two receiving browsers, discard the winning response, retry, and exercise both the old and new browser's claim rights. Verify the public SDK journey and private WebSocket updates, including recovery after a missed notice.

## Carry a queue place or court offer across browsers

Transfer the guest's current event participation at redemption. If an offer arrives while the guest enters the code, show its original deadline. If it expired, show the actual outcome. If play has started, end the handoff and leave the player in the game on the original browser. Preserve queue order and verify the race between a claim and transfer. Stop future court alerts to the old browser at successful transfer. Opening an already-delivered alert explains the move and offers no claim action. The new browser explicitly opts in to alerts. Use authoritative reads on reconnect and foreground WebSocket notices without idle HTTP polling.

## Recover an unattended event

Recovery is opt-in per event. Expiry of the organizer's last event session starts a configurable grace period, two minutes by default. Moving between event rooms preserves authority. A return before a successor claims closes recovery, even after grace expires. An app-authorized replacement has first opportunity, followed by a designated deputy and then any other participant with event organizer permission. Skip empty tiers. Each eligible tier has a configurable one-minute head start by default and remains eligible when the next tier opens.

Eligible staff receive a private claim action from any event room and can recover it after missing a notice. An outstanding deliberate handover remains valid until its own expiry. Serialize return, acceptance and recovery claims against current authority. One outcome controls the event, and court membership, games and clocks continue. Prove the race across nodes and verify it through browsers on separate courts.

## Qualify Android on a physical device

Join in the Android browser, transfer to the installed app, opt in and close it. Open one current notification and claim exactly once. Open another after its offer has expired and verify the expired outcome and requeue action. Record the device, browser, delivery conditions and observed results. Hardware, device permission and a reachable HTTPS installation are prerequisites for this proof. This exercise can proceed as soon as the queue and offer slice ships.

## Delivery

Publish this design first. On the same branch, plan the reservation implementation against the current owners and drive changes through failing behavior tests. Follow with queue and offer continuity, organizer recovery, and the device qualification. Use the existing mutation authority, shared contracts, SDK and black-box harness. Keep only the next two slices concrete. Validate changed packages, public SDK boundaries, distributed races and browser journeys. Review each implementation batch before publication.

### Task 1: Scheduled reservation handoff authority

Start with the two-node proof beside the scheduled guest reservation proof and observe the missing redemption behavior. Reuse the session guest route's credential derivation and schedule mutation's AppInbox guarded batch. Compare the room and schedule revision, current source reservation and receiving browser's participation. Replace the reserved principal in place, write both principals' intent state and consume the room-scoped code in one atomic decision. Store only a digest for code lookup. Bind successful retry to the winning recipient. Cover issue, cancel, replacement, expiry, conflict, already-claimed source, replay and guess limiting. Ensure possession of an ordinary invitation alone never conveys transfer rights. Prove source and recipient claim rights and capacity after a lost response. Run focused tests and affected server type checks.

### Task 2: Scheduled booking SDK and browsers

Extend the existing GuestSessionBooking facade and the shared scheduled booking panel used by Arena and Relic. Anchor proofs to the full room reference and independent browser credentials. A pre-admission guest has no ordinary room WebSocket session; supply a private proof-authorized notice with an authoritative snapshot on reconnect. Expose issuing, cancelling and redeeming through the public SDK. The receiver can enter a code without consuming another seat. Exercise two independent browser contexts, original-view revocation, a missed notice, conflicting local participation and zero idle HTTP polling. Check package types, public API and browser bundle boundaries.

### Task 3: Transfer a waiting guest in a running event

Begin the two-node proof with an invited guest waiting behind a full court. Issue a code, release the court to create an offer, then redeem from an independent browser proof before the original deadline. Verify party order, occurrence, deadline and claim revision remain intact. Race redemption with the old guest's claim and exercise expiry with the worker held back. If the recipient already occupies any place, preserve both parties. Reuse the scoped code, browser proof and retry semantics from the reservation slice.

Keep the allocation decision in the shared RoomEvent transition, after settling elapsed offers at the authoritative attempt time. Commit the source and recipient lobby membership, guest transport rights, event revision, alerts and private notices under TemporaryEventService and EventRoomAccessEffects. Successful redemption must be possible with a full lobby and must retire the old browser's authority, including on already-open sockets and queued push work. Preserve accepted party consent and the original court offer identity, and ensure other event guests and other events retain their places. Once a player starts playing, reject the transfer without interrupting play.

The pickup consumer opens a code entry path before joining. Share the browser's event-scoped credential between scheduled booking and invitation entry. Exercise the entire flow in independent browser contexts, recover a lost response, display the moved outcome on the old device, and require fresh alert consent on the receiving device. Test delayed existing alerts after transfer. Run the affected API, SDK, service worker, package and black-box checks.

### Task 4: Recover event organizer authority across rooms

Drive the first regression with two staff browsers on different courts. Disconnect one of the organizer's two sessions and prove recovery stays closed. Expire their last event session, cross grace, and verify the eligible replacement can see a private claim action from another court. Exercise deputy priority, skipped empty tiers and broader eligibility after each window. Verify the organizer's return before and after a successful claim. Race recovery, return and deliberate acceptance on different nodes. Assert organizer identity, old authority revocation, both court occurrences, memberships and clocks after the race.

Add the opt-in policy on event creation. Record the loss identity and the furthest eligible tier reached for that loss. A delayed claim from an earlier loss must fail. Use server-observed session ends across the lobby and every court, including the absence of admissions. Fence these observations with non-destructive guards in the same AppInbox decision as the event and room ownership. Reuse the existing event membership and ownership changes on any successful succession. Notify eligible staff privately, authorize every claim against current permissions and presence, and settle overdue boundaries on reads or commands as appropriate. Use durable wakes for expiry, grace and tier advancement, including when a process dies. Show each staff member only their own eligibility. Run the affected unit, two-node, browser, bundle and type checks.
