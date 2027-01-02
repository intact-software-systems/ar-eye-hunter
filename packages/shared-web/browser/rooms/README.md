# Browser room ownership

`browser-rallar-rooms.ts` composes the public `rallar.rooms` facade. Its public inputs,
results, and state live in `rallar-room-contracts.ts`. Start at the concrete facade
method, then follow its named workflow below.

`rallar.rooms.selected()` reads a defensive copy of this authenticated session's
explicit room selection. It can remain available while `rooms.current()` is empty:
after a refused return, or once the room's snapshot has expired in a long outage. While
the page returns to the room, `rooms.current()` names it too (D1200).
It is intent, not proof of membership, room existence or permission. Explicit
departure and observed membership revocation clear selection; session replacement
cannot inherit it. `entry/entered-room-recovery.ts` restores presence after an
outage in every room the page entered, selected or not.
Applications must keep a bounded unavailable outcome and local exit for a room
that cannot be restored, including a missing or inactive room.

`rooms.state().shownRoom` is `currentRoom`, or, once that snapshot has expired, the last
one the page knew until the server answers (D1363). A game reads it in two places only:
where it shows the room, and where it resets what it shows because the room is gone.
Whatever sends, accepts, appoints or changes reads `currentRoom`. `toShownRooms` in
`room-group-state-translation.ts` gives the room list with the shown room in it.

| Capability                                                                    | Owner                                                                             |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Private link, pending sign-in destination, scoped reload, and cancellation    | `entry/rallar-room-entry.ts` and `entry/room-entry-validation.ts`                 |
| Account-scoped recent history and local Forget                                | `recent-rooms/rallar-recent-rooms.ts`; Return uses the entry owner above          |
| Create a room                                                                 | `create-and-join-room.ts`                                                         |
| Join, Watch, Quick Join, Move, and clean up the previous room                 | `join-room.ts`                                                                    |
| Restore presence in entered rooms on a new socket; check access on notice     | `entry/entered-room-recovery.ts`; one room in `entry/entered-room-restore.ts`     |
| Remember which rooms this page entered and has not left                       | `entry/entered-rooms.ts`, held by `room-state-store.ts`                           |
| Remember the rooms no return is assumed to, after a refusal or a leave        | `entry/room-absences.ts`, held by `room-state-store.ts`                           |
| Remember the room to show once its snapshot expired, until the server answers | `entry/kept-room.ts`, held by `room-state-store.ts`                               |
| Wait until a presence write is listed in the room's presence summary          | `room-presence.ts`                                                                |
| Adopt admitted snapshots and recover conflicting observations                 | `adopt-joined-room.ts`                                                            |
| Leave membership and presence                                                 | `leave-room.ts`                                                                   |
| Invite, revoke, rotate codes, and govern members                              | `room-membership.ts`                                                              |
| Read or conditionally extend a durable named room deadline                    | `deadlines/room-deadlines.ts`                                                     |
| Run the room's shared move list, on the server or in the host's browser       | `move-list/rallar-room-move-list.ts`, imported directly from its path             |
| Play one match of a full room over its move list                              | `move-list/rallar-room-match.ts`, imported directly from its path                 |
| Apply a targeted room mutation and accept its snapshot                        | `update-room.ts`                                                                  |
| Resolve scope and fence replaced sessions or aborted operations               | `room-target.ts`, `room-session-fence.ts`                                         |
| Observe current state, presence readiness, and accepted transport targets     | `room-state-store.ts`, `room-presence.ts`, `room-transport-target-observation.ts` |
| Plan and observe formation/layout commands                                    | `formation/`                                                                      |

The group-state workflows own command identity and HTTP retry policy. Creation,
admission, and presence use `room-group-state-workflows.ts`; lifecycle/configuration
uses `room-group-state-mutation-workflows.ts`; membership policy operations use
`room-membership-group-state-workflows.ts`. Their HTTP boundary is
`room-group-state-http-api.ts`, and canonical state-to-room translation is
`room-group-state-translation.ts`.

`read-room-membership-revocation.ts` classifies only explicit membership-denial HTTP errors.
The leave workflow uses it to finish local departure without rewriting a ban; the facade's
single-room refresh uses it to clear matching selection and conditionally evict the observed cache.
`shared-react/room-moderation-panel.tsx` presents confirmation and access-loss outcomes in both games.
It observes room state and performs bounded access reads; entry cancellation remains owned below.

`RallarRoomEntry` coordinates browser intent and persistence. It delegates admission
to the existing join facade; it does not authorize membership or implement another
join algorithm. The server's AppInbox operations remain the mutation authority.
Room admission and an application's activity participation are separate decisions.

Import the entry, recent-room, and directory owners directly from their paths above. They
use `packages/shared/cache/synchronous-notifications.ts` for synchronous listener delivery,
replay, and reentrant state changes. Their domain state and lifecycle decisions remain local.

Watch is an explicit join intent, not a second admission owner. The same membership/presence
workflow forwards `participation`; player promotion uses the same path and current server policy.
Entry persistence records `preserve` after admission so recovery follows the authoritative role.

`adopt-joined-room.ts` resolves conflicting admission observations through the existing
scoped authoritative point read. Explicit destination selection waits for hydration and
the initiating session fence; previous-room cleanup follows successful adoption. Cache
notifications may still restore a room from authoritative session presence, as on reload.

## Guest invitations

A signed-in owner creates an invitation using a fresh secret and sends its verifier in the room update. Share the secret only with invited players. Before signing in, the invited browser can call `redeemRoomGuestInvitation` from the shared-web package with the room reference, invitation secret, its own secret generated by `createRoomGuestSecret`, and a request ID. Keep that browser secret and request ID for retries after a lost response. A successful redemption returns a session scoped to that room. Store the original admission expiry and the exact room reference in the auth session’s `guestRoom` field. When its calibrated clock reaches admission expiry, the browser SDK asks the room how long the seat may finish, again with growing waits until the server answers; until then the guest stays connected. A participant in the active guest-play occurrence can finish it until its recorded cutoff or an earlier close. Reloading or reconnecting with the original credential repeats that verification. A transport failure preserves the credential for reconnect. After a reconnect, refresh the room and subscribe to its events. The server enforces seat capacity, expiry and removal.

A guest is told that the seat has ended through `auth.onChange`, as the end of the session with the reason `expired` (D1296). While the guest's socket is closed, the browser SDK asks the room whether the seat stands: at once after a policy close (code 1008) or a socket ticket refused with 403, otherwise after 2 seconds, and again with waits that grow to 30 seconds until the socket opens or the room answers 401, 403 or 404. A connect refused with 403 asks once. No other failure ends the session. The server answers every ended seat alike, so an app says that the seat has ended and names no cause. A guest who leaves the room with `leave` is signed out with the reason `logout` instead, so the same app text does not appear after the guest's own leave. An app may keep the results of a finished round on the screen beside the notice; `isGuestSeatEnd` tells the two ends apart.

A view that needs the session, such as `RallarRoomEvent`, says as its `error` that the guest's seat has ended (D1312), or that a registered player's session has ended without a logout (D1320). It tells a registered player the same when the server refuses one of its requests with 401, which can come before the page notices the end. A guest's 401 keeps its own text, since account routes answer it to a guest whose seat stands; so does every other refusal.

## Scheduled sessions

Import `sessions/rallar-scheduled-sessions.ts` directly. Its account-bound owner loads personal
sessions and a selected preview, preserves stable IDs across uncertain writes, and fences replaced
accounts and destinations. `sessions/scheduled-session-http-api.ts` owns exact HTTP decoding and
bounded transport attempts. Shared timing and preview contracts live in `shared/api/group-sessions`.
`RallarRoomEntry` persists `preview-session` intent and performs admission only after explicit lobby
entry. The optional React view lives in `shared-react/scheduled-sessions-panel.tsx`.

## Named deadlines

After authentication, call `rallar.rooms.readDeadline(roomRef, name, { signal })` for the durable
deadline or `null` if the room has no deadline with that name. Supply the full application,
workspace, and group reference. To create one, use
`rallar.rooms.setDeadline(roomRef, { name, expectedRevision: 0, atEpochMs }, requestId, { signal })`.
The returned deadline carries its committed revision. An authorized extension supplies that revision
and a later instant before the current deadline expires. Keep one request ID (such as
`crypto.randomUUID()`) per intended write and reuse it when retrying after a lost response.

Call `rallar.rooms.watchDeadline(roomRef, name, listener, { signal })` after connecting
and entering the room. The listener receives `{ status, deadline }`. A current
null means the name is absent. A stale value is the previous observation during
initial load, suspension, disconnection or read failure. Dispose with the returned
function or abort the signal when switching rooms.

The initial durable read is followed by server WebSocket group events. A higher
named revision triggers a durable read. Unchanged deadlines generate no periodic
requests. Reconnect and page resume reread current authority. Transient transport failures retry while the watcher is active, with delays capped at 30 seconds.
Other read failures have three retries per wakeup. An authoritative denial ends the retry cycle. Display countdowns locally using the calibrated
clock and enforce time-sensitive actions at their receiving authority.

An app enabled for temporary games can start a room before account sign-in.
Configure the API client first, then construct `TemporaryRoomCreation` from
`rooms/entry/temporary-room-creation.ts` with the application/workspace scope. Its `start({ capacity, displayName }, signal)` saves the
request ID and private creation proof before sending. Both options may be omitted.
Retry with the same scope on this device after a lost response or a reload. The SDK keeps the private proof in its encrypted browser credential store. Save
the returned room, room-scoped guest access and invitation secret before awaiting
`clear()`. Only the invitation secret belongs in the shared link.
`previewRoomGuestInvitation(room, secret, signal)` reads the room name and seat
availability without admitting the visitor. An uncapped room returns null for
both seat counts. The visitor explicitly redeems the invitation to join.

Nearby discovery is optional. The [pickup example](../../../../examples/pickup-event/README.md)
shows both a temporary room and a guest-hosted event. Keep a private link available. A shared
network exit is only a hint. Never present a result as a verified household or Wi-Fi connection.

- Start `NearbyAdvertisement` from `rooms/nearby/nearby-advertisement.ts` on explicit host consent.
  Await the returned stop function on withdrawal. Show its uncertain state if a response was lost.
- Start `watchNearbyRooms` from `rooms/nearby/watch-nearby-rooms.ts` on explicit search and unsubscribe
  on exit. Its labels and handles expire independently of room membership.
- On selection call `NearbyAdmission.request({ scope, handle, displayName, signal })` from
  `rooms/nearby/nearby-admission.ts`. Use `resume(scope, signal)` on reload. Construct
  `new NearbyAdmission(visit)` and call `watch` until a decision. The applicant has no socket yet.
  An admitted result saves the scoped guest access before delivery. Call `clear()` after saving
  the room reference or acknowledging a refusal. Call `NearbyAdmission.withdraw(scope, signal)` when the visitor
  leaves, also before a request was answered. If it fails, the next `resume` withdraws the request. A disappearing listing never withdraws a granted seat.
- Use `new NearbyApplicants(rallar, roomRef)` from `rooms/nearby/nearby-applicants.ts` to read pending
  names as the advertising host. Match the short prefix on both screens and pass the full application
  to `act({ action, application })` for approval or decline. Stop the private view on exit.
- In React, use the finished screens in [`shared-react/room-nearby/`](../../../shared-react/room-nearby/) instead of
  building on the owners above. `NearbyHost` takes `roomRef` and `subject`, what the page calls the room. It starts
  hidden and asks for the host's consent. `NearbySearch` takes `scope`, `subject`, `subjects`, `onAdmitted` and `onClose`.
  Import `nearby.css` beside them. Its head names the colours that a game can set.
- Call `configureNearbyApi(baseUrl)` from `rooms/nearby/nearby-api-address.ts` at startup when the page's own
  API address is a Cloudflare Worker, and pass the API's address. Rallar Server finds no network for a relayed
  request. Only nearby requests go there. Without it, or with an empty address, they go where all others go.
  Saved proofs and seats stay keyed by the page's API address, so the rest of the page finds an admitted seat.

To invite another party to an event, use `new EventInvitations(rallar, source)` from
`rooms/events/event-invitations.ts`. Call `start()`, subscribe with `onChange` and call `stop()`
on exit. Private notices and reconnects refresh the view. Use `retry()` when `retryPending` is true.

- For a guest party, pass its temporary room reference. Keep both the source room and organizer
  lobby admissions in the browser credential store. Call `open(lobby)` and share the returned
  secret only in a private URL fragment. The sender can recover it from `pairingSecret` while
  pairing. The other host calls `act({ action: 'offer', pairingSecret })`. Compare the party
  name and code before the sender calls `act({ action: 'confirm', invitationId, matchingCode })`.
- For an account party, pass its `PartyRef`. The organizer calls
  `act({ action: 'invite', lobby, recipientId })` for a mutual friend leading the other party.
- The recipient leader can `accept` or `decline` and the sender can `revoke` using
  `act({ action, invitationId })`. Acceptance reserves no places. Each joining player calls
  `act({ action: 'claim', invitationId, lobby, displayName })` with a guest name or null for an
  account. A successful guest claim saves the destination access for `GuestEventTransfer.savedAccess()`.
  If the response was lost before reload, repeat the claim with the same invitation and lobby.

`RallarRoomEvent` from `rooms/events/rallar-room-event.ts` follows a specific
event lobby. Construct it with the browser facade and lobby reference. Call
`start()` on mount, subscribe with `onChange`, and call `stop()` on unmount.
The initial read, a private WebSocket notice, reconnect or foreground return
recovers the player's current event view. Before an organizer creates the event,
an authorized lobby member sees an empty view. An idle watcher sends no timer reads.

Send organizer and queue commands with `act(command)`. A proposed party enters
the queue once every invited player consents. Pass the displayed proposal's
`proposalRevision` when accepting and the offer's `offerRevision` when declining. `enterCourt()` claims the current
offer and enters the matching court. Its saved request recovers a committed
claim after transport loss or reload. `returnToLobby()` reselects the event
lobby without surrendering its membership. A temporary player uses distinct
room credentials for those two connections under the same player identity. When the seat in a court
ends while the court session's own time still lasts, its connection stops and the session stays, so
`returnToLobby()` still works, also after that time: without a connection the page has no server clock that could end
the session. A court seat that ends once the time is over ends the session as `expired` (D1296).
Start a guest visit with `auth.activateGuest({room, access, username})` using
the admission Rallar returned for that room. After a page reload, restore the same player
by passing their previously saved room admission to `activateGuest` again; for a court, pass the event's
lobby as `eventLobby` too, or the end of the court seat ends the session. A guest visit is a login
in its tab: it leaves a signed-in account's stored session in place, but deletes that account
session's unsent local messages unless another open tab still runs as it (D1135). A signed-out event
watcher waits for authentication. When a guest's session ends because the seat has, the `error`
of the watcher and of its `organizerView()` says so, also when it is started again
afterwards (D1312). With an active court visit, the watcher retrieves the same player's lobby grant from the protected credential store before reading the event.

A signed-in event organizer can mount `event.organizerView()` independently of the player view.
Call `start()`, subscribe with `onChange`, and call `stop()` when the roster closes.
Its snapshot contains event-local player names, parties in queue order, court occurrences,
and seats. A seat's numeric deadline is its claim cutoff; a null deadline identifies a
claimed seat. Private changes, foreground return and reconnect refresh the roster.
Watching another court preserves room selection. A denied read clears the roster.

To hand over an event, the current organizer sends `offer-handover` with a
`recipientId`. The recipient must be an app-authorized organizer with a live
session in the lobby or their claimed court. The sender and recipient see the
pending offer on their private event view. Pass its `offerId` to
`cancel-handover` or `accept-handover`. Acceptance rechecks presence,
authorization and server time. The former organizer then loses event management
and roster access; occupied courts keep their existing clock and allocation.

### Scheduled guest reservations

For a scheduled room in an enabled application, pass `guestBooking: true` to
`RallarScheduledSessions.create`. A signed-out client opens the usual session link and creates a
`GuestSessionBooking` for its scoped room. Call `preview()` to read current timing, availability
and that browser’s participation. Pass the displayed revision to `change('reserve', revision)`
or `change('withdraw', revision)`. At arrival, `claim(revision)` returns the scoped guest
admission used by `auth.activateGuest`. The SDK stores the browser proof separately from the link
and retries interrupted writes against the same decision. Opening the ordinary link on another browser starts a separate visit.

To move the existing seat, call `issueTransfer(revision)` on the holding browser. Display the returned code there. Call `redeemTransfer(code, revision)` on the receiving browser, or `cancelTransfer(revision)` on the holding browser to invalidate the outstanding code. Issuing another code replaces the previous one. After redemption, the original preview reports `transferred`. Mount `booking.watch(invalidate)` and refresh the preview on each hint, including connection readiness. Call the returned function when the view unmounts. The watch authenticates with the browser's private proof and never admits a player to the room.

### Court-ready notifications

For optional device alerts, import `readCourtAlertPublicKey`, `enableCourtReadyNotifications`
and `disableCourtReadyNotifications` from `events/court-ready-notifications.ts`.
Read the public key while mounting the event. A null value means delivery is disabled.
From the player's tap handler, call
`enableCourtReadyNotifications(event, registration.pushManager, publicKey)`.
The same operations apply to an admitted guest and a signed-in player. Disabling alerts
withdraws consent for that device and event. Enabling alerts checks the browser subscription’s
application server key before storing consent. On a key mismatch, an organizer can restore
the previous VAPID identity or enroll under a separate service-worker registration.

In the service worker, use `courtReadyNotification` to display the generic alert and
`openCourtAlertClick` to remember the tapped offer before focusing or opening the app.
On startup, foreground return or the `COURT_ALERT_OPENED` worker message, read
`readCourtAlertClick` for this exact event and refresh the player's private view.
Use `courtAlertStatus` to compare the clicked offer against current authority. The player's
private `view.lastExpiredOffer` also reports an unclaimed deadline after a bare app launch,
even when the OS supplies no notification data. Rallar clears the missed offer on
requeue or reassignment. Call `clearCourtAlertClick` after their successful action.
The installable [pickup example](../../../../examples/pickup-event/README.md) shows the
full journey.
