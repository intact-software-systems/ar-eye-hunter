# Rallar

Rallar is a browser-first realtime platform for room-based applications. A room
is the product surface. Behind it, API-v1 stores authoritative group state,
serves WebSocket topics, and computes WebRTC overlay topology. Browser code
talks to that server through the Rallar facade.

The platform is the substrate. Games and tools built on it keep their own match
rules, rendering, and product policy.

## Planes

- Control: REST authentication, tickets, and room membership.
- Events: WebSocket topics with server validation, authorization, and fanout.
- Realtime: WebRTC data channels for low-latency peer traffic.
- Persistence: browser `rallar.data` for local latest values, and server app
  data for durable application records.

## What belongs where

- Rallar Data is browser-local latest-value state. It is not live match truth.
- Rallar CRDT is collaborative authored documents. It is not competitive match
  authority.
- Rallar Motion smooths presentation. It is not the simulation.
- Rallar Game keeps match truth on the server. Clients send commands and render
  published snapshots.
- RallarAI output is a proposal until domain code validates and accepts it.

`docs/architecture.md` records why these boundaries exist. `examples/README.md`
shows the smallest copyable use of each surface.

## Recovering a room deadline

An active room owner or admin can publish a named UTC deadline through
`rallar.rooms.setDeadline(roomRef, change, requestId)`. Use expected revision
zero to create it. To extend it, supply the last accepted revision and a later
instant before the current deadline expires. Two editors can propose different
extensions from the same revision. One succeeds, and the other receives a
revision conflict. Reusing the same request ID and payload recovers the original
acknowledgement after a lost response.

An appointed room director can extend a published deadline during its live
window. Pass the appointment epoch captured when the director chose to extend.

```ts
await rallar.rooms.setDeadline(roomRef, {
    name: deadline.name,
    expectedRevision: deadline.revision,
    expectedDirectorEpoch: appointment.epoch,
    atEpochMs: deadline.atEpochMs + 60_000
}, requestId);
```

The authenticated principal and session must still hold that appointment in
the room. A leadership change returns HTTP 409 with mutation failure code
`room-director-changed`. Discard the old director intent. A concurrent extension
returns `room-deadline-revision-conflict`; read the winning deadline before
deciding whether to propose a new change. Both codes are available on the
SDK error’s `mutationFailure.code`.

A member can call `rallar.rooms.readDeadline(roomRef, name)` without switching
the selected room. It reads the durable deadline or returns `null` for a name
that has never been published. PostgreSQL deployments retain the instant and
revision across API restarts. Each room supports up to 32 distinct names over
its lifetime. At or after expiry, an owner or admin can reuse the same slot for a new round:
pass `operation: 'start-next-occurrence'`, the last observed `expectedRevision` and a future
`atEpochMs` to `setDeadline`. Competing starts have one winner. Use
`deadline.startedAtRevision ?? 1` as the occurrence identity. It stays constant across extensions
and changes on every new round, even when a participant misses several updates.
Deploy occurrence-aware readers and writers before starting a second occurrence.

Connected room participants can use `rooms.watchDeadline` to observe an extension
while the room is open. The server’s room WebSocket event announces the revision.
The SDK reads durable state on entry, revision changes, reconnect and resume.
An idle deadline requires no polling. The calibrated clock drives the countdown
on each device, and the receiving application decides whether an action arrived in time.

Deploy the deadline-aware API on all writers before publishing the first
deadline. Applications that replace room metadata must omit the reserved
`rallarRoomDeadlines` field. Upgrade browser clients that use
`rooms.updateMetadata` before enabling deadlines in those rooms.

The [two-room poll](../examples/shared-deadline-poll/README.md) uses the closing
instant to decide whether to accept a ballot. Rallar owns the deadline and its
revision. The application owns voting rules and receipts. The deadline causes
no automatic action when it passes.

## Pausing a room clock

An appointed room director can run a named countdown. For example, a referee starts a ten-minute period with
`rooms.changeClock(roomRef, { name: 'period', operation: 'start', durationMs: 600000, expectedRevision: 0, expectedDirectorEpoch: appointment.epoch }, requestId)`.
Send `pause` or `resume` with the current revision and appointment epoch and omit the duration. Retrying the same command
uses the same request ID. A stale revision returns `room-clock-revision-conflict`; an obsolete director receives
`room-director-changed`. An expired clock can start again at its current revision. Each room supports 32 clock names.

`rooms.readClock` returns the durable record or `null`. `rooms.watchClock` delivers a current or stale observation, rereads
on WebSocket invalidation and recovery, and makes no periodic clock reads. A running record stores its UTC end; clients use
the calibrated clock to display time and derive expiry. A paused record stores the exact remaining milliseconds. Passing time,
room changes, director replacement and server restarts leave a pause intact. Losing the director does not automatically pause a
running clock. The [scoreboard](../examples/room-scoreboard/README.md) demonstrates these controls.
Deploy clock-aware writers before creating clocks and before permitting raw room metadata replacement.

## Director-controlled room timelines

A room owner or admin can enable director succession, designate a deputy, or appoint a specific
present session through `rooms.changeDirector`. The present director may appoint another
player's present session in its own place; only an owner or admin may appoint a spectator.
An explicitly appointed or designated spectator
can direct the room. `rooms.readDirector` and `rooms.watchDirector` expose the current appointment
and succession state to a room client. The observer recovers over the existing room WebSocket. It
reports an appointment, a policy change, a loss, a recovery and a takeover, not the renewals of the
director's lease: a renewal that only moves the lease end is stored without a new room revision and
without publishing an event.

By default the director has 30 seconds to reconnect, followed by 30 seconds for the designated
deputy to claim. The organizer can change either duration. Each claim checks server time, current
room presence and the observed appointment epoch. An explicit admin appointment takes precedence.
Handover preserves running and paused programs, and invalidates delayed clock writes from the
former director.

After the reconnect window, a present player can send `claim-player` when the room has no
eligible deputy or the deputy has declined or timed out. The first accepted claim establishes a new
appointment epoch. Waiting and away lobby commitments do not confer director authority. Ordinary
spectators remain ineligible for this fallback. A returning participant recovers the winning
appointment alongside the room program.

Use `rooms.advanceTimeline(roomRef, { name: 'match', phase: 'halftime', durationMs: 180000, expectedRevision, expectedDirectorEpoch }, requestId)`
to start a phase and its countdown in one durable group update. Revision zero starts a new name. An advance can replace a running,
paused or expired phase. Reusing a phase label creates a new occurrence. The director chooses the label and when to advance.
A phase is an application-defined identifier of 1–64 ASCII letters, digits, dots, underscores or hyphens. The application supplies display text.

`rooms.readTimeline` and `rooms.watchTimeline` accept the room and clock name. Each observation combines the phase identifier,
its `startedAtRevision`, the current clock revision and either `endsAtEpochMs` or `remainingMs` from one room snapshot.
A missing timeline returns null. Members can keep room B selected while following a named timeline in A
in the same application and workspace. Retain membership in A when switching rooms.
Private WebSocket notices identify the affected room and program. The SDK reads the phase and clock together
at startup, on matching changes and after reconnect. A change to a different clock leaves the watch idle.
Access loss clears the cached timeline. Use the existing clock pause/resume commands with the same name.
The occurrence stays stable across those changes. At zero a phase with no configured successor remains current.

Use `rooms.extendTimeline(roomRef, { name: 'match', durationMs, expectedRevision, expectedDirectorEpoch }, requestId)`
to add a positive whole number of milliseconds to a running or paused phase. A running phase extends from its existing end.
A paused phase stays paused with a larger balance. Both keep the phase label and starting revision. An expired running phase
requires an explicit advance. Retry the original request unchanged with the same ID to recover its receipt.

A director can include `successor: { phase, durationMs }` in `advanceTimeline`, or call
`rooms.setTimelineSuccessor(roomRef, { name, expectedRevision, expectedDirectorEpoch, successor }, requestId)`
to configure, replace or cancel the next phase. Pass `null` to cancel. Authorized observers can read the planned phase
and its duration through `watchTimeline`. Pausing freezes the countdown, extending moves the boundary, and resuming
uses the saved balance. A replacement director inherits the plan. An early manual advance clears the previous plan.

When the countdown expires, the server starts the configured successor at the scheduled boundary, even if processing
resumes later or every browser has left. During a worker outage, reads return the last committed snapshot.
A late command cannot extend the old phase. When processing recovers, the successor uses the original boundary. The successor has its own duration
and no further automatic transition. Reconnecting participants recover the committed occurrence and clock together.

An empty temporary room stays available through the successor’s end. A temporary room with a paused named timeline
uses its `retention.pausedTimelineRetentionMs` window (1 ms to 24 hours, one hour by default), starting when it is both empty and paused.
Entering interrupts cleanup. Watching from another room leaves that deadline unchanged. Explicit room deletion still takes effect.

Timelines share the room's 32 clock slots. An advance can adopt an existing clock at its current revision. Retry a command with
its original request ID. A competing change reports `room-clock-revision-conflict`, and a lost appointment reports
`room-director-changed`. Upgrade group writers and clock readers before enabling timelines.
The server stores phase and starting revision on the named `rallarRoomClocks` record. Clock-only records remain valid.

## Fixed room schedules

An appointed director publishes a named sequence of 1–32 strictly increasing UTC starts in one room revision.
Use `rooms.publishSchedule(room, { name, expectedDirectorEpoch, expectedRevision, phases }, requestId)`,
where each phase contains `phase` and `startsAtEpochMs`. Revision zero creates the schedule; retry the same
publication with its original request ID. A later revision may edit future boundaries. Boundaries already reached
at the server, including those reached at any earlier accepted publication, must match the previous revision, including their labels. A schedule and a manually controlled clock
have separate names and share the room's existing capacity. Upgrade room clock readers and writers before publishing schedules.

A member can follow A’s program while staying in B. Pass A’s full room reference to
`rooms.watchSchedule(roomA, name, listener)` and keep the returned unsubscribe function.
Retain membership in A when switching to B with `rooms.enter(roomB, { preserveCurrentMembership: true })`.
The observer reads A on startup, on a scoped WebSocket notification, and on reconnect. It makes no
periodic HTTP requests. During a disconnect it marks the last schedule stale. When access is
revoked it clears that schedule. `rooms.readSchedule` reads the durable revision directly.
On each local display update call `rallar.schedulePosition(schedule, authority?)`. It uses one calibrated time window.
A current position supplies `current` and `next` with their UTC starts. Before the first start, current is null.
At a start the new phase applies inclusively, and the final phase continues. A window crossing a start returns
`uncertain`; loss of calibration returns `unavailable`. The app displays recovery while a watch is stale.
A boundary crossing requires no server write or network read and triggers no gameplay side effects.

The appointed director can freeze a published program with `rooms.pauseProgram` and restart it with
`rooms.resumeProgram`. Both accept the program name, expected revision, director epoch and request ID.
During a pause, a returning participant can read the frozen phase and milliseconds until the next
start even before clock calibration finishes. Resume shifts future program starts once. Independent
UTC deadlines retain their published times. A director disconnect preserves the program's state.

## Saving a room checkpoint

The appointed room director can save the application's latest state as the room checkpoint. Use
`rooms.saveCheckpoint({ room: roomRef, save: { expectedDirectorEpoch: appointment.epoch, expectedRevision, value }, requestId })`.
Revision zero makes the first save. Each accepted save resolves to `{ revision, value }` with the next revision.
The value is a JSON object of at most 64 KiB. Rallar stores it without interpreting it; the application owns its format.
Retry a save with its original request ID.

The authenticated principal and session must still hold that appointment in the room. A save from any session that
does not, including one in a room with no director, returns HTTP 409 with `room-director-changed`; discard that save.
A save from a stale revision returns `room-checkpoint-revision-conflict`; read the current checkpoint before deciding
what to save. Both codes are available on the SDK error's `mutationFailure.code`.

A member calls `rooms.readCheckpoint(roomRef)` to read the latest save, or `null` before the first save. A successor
director reads it there even after the original director and the player who made the save have left. The room's
WebSocket events do not carry the checkpoint, so members read it when they need it. Each accepted save still updates
the room record, which is how it fences the director's appointment, so every member receives one room update per save.
Pace automatic saves accordingly. The checkpoint is deleted with the room. Deploy checkpoint-aware API processes on
every writer before saving checkpoints.

## Sharing a move list and agreeing on a result

A turn-based app can keep a room's moves without a server of its own. Use `RallarRoomMoveList` from
`@shared-web/browser/rooms/move-list/rallar-room-move-list.ts` and create
`new RallarRoomMoveList(rallar, roomRef, { place: 'server' })`. Rallar Server then runs the list. With
`place: createHostedRoomMoveList` the browser of the room's director runs it by the same rules; see "Running a move list in the
host's browser" below.
A present player calls `moveList.open({ listId, rulesId, requestId })`. The server seats the players present at that moment,
in the order they joined; spectators get no seat and nobody can name one. `rulesId` names the app's rules and their version.
Opening the same `listId` again returns the same list. A room has one current list. A new `listId` replaces it, and deletes
its moves, once it has a result or none of its seats is present. An event's court room has the list of its own match only:
its `listId` is `eventRoom.destination.matchId`, and it opens while at least `eventRoom.destination.minimumPlayers` of the
court's players are present, or every one of them when the court names no minimum. Another id is refused as `another-match`, too few players as
`players-missing`.

A seated player calls `moveList.append({ listId, expectedNumber, value, requestId })`. The value is JSON of at
most 4 KiB, and a list holds up to 2,000 moves and 1 MiB. The server gives the move its number, seat and time. It judges
neither the move nor the turn: every page replays the list with the same rules and ignores what they do not allow.
A refusal is a returned value, `{ status: 'refused', code }`. After `number-conflict`, read the list before trying again.
Retry a change after a lost answer with its original request ID; the server then returns the first answer.

`moveList.watch(listener)` delivers each move once and in order, to spectators and guests too. Start it after
entering the room and call the returned function to stop it. It reads on a small room notice and after a reconnect, and never
polls. `moveList.read({ fromNumber })` reads one page of up to 100 moves.

At the end each seated player calls `moveList.report({ listId, lastNumber, value, requestId })` with the
result it computed. When every seat reports equal JSON for the same last move, the result is `agreed` and final.
It is `unconfirmed` while some seats are silent, and `disputed` when two reports differ. A seat cannot change its report
for the same last move. Another move removes the earlier reports, because they described a shorter list.
The result's `trust` is `player-agreed` or `player-reported`: players made the claim and the server did not check it.
Do not use it where a player could gain by an agreement between players. Every member can read every move, so
do not put a secret in one; deal it instead. The list is deleted with the room. Deploy move-list-aware API processes everywhere before
opening lists.

### Dealing values that only their seat may see

A list on Rallar Server can hide values, such as cards. Every other value of a list stays public. A list in the host's
browser refuses these changes as `server-only`.

- A seated player calls `moveList.deal({ listId, expectedNumber, values, pass, requestId })` with texts. The server shuffles
  them, gives each seat the same number and stores the shares apart from the moves. Every page sees which texts were dealt, and
  only a seat reads its own share, with `moveList.readShare(deal)`. `deal` is the number of the deal's entry in the list.
- A deal can ask for one round of passing, `pass: { count, offset }`. Each seat then calls
  `moveList.pass({ listId, deal, values, requestId })` with texts from its share. The list shows that the seat passed, not what.
  The texts change seats once every seat has passed, so read the share again then.
- A move can carry a `proof: { deal, holds, lacks }`: texts that the seat holds, and texts that it does not. Both are public. The server takes the
  move only when they are true of the share. It does not remove anything from a share, so the app's rules say what was
  played already.

The server does not know what a text means. The shares are deleted with their list and with the room.
Deploy API processes that know shares everywhere before the first deal.

### Telling an away player that it is their turn

In a slow game a player locks the phone between moves. With the list on the server, the mover's page can name the seats that
now wait: `moveList.append({ …, alertSeats: [2] })`. The server does not know the rules, so it takes the page's word for it. It refuses
a seat the list does not have, and the mover's own, as `alert-seat-invalid`. A list in the host's browser refuses every alert as
`alerts-need-server`.

Each player decides for their own device and this room. Read the key with `readCourtAlertPublicKey()` from
`@shared-web/browser/rooms/events/court-ready-notifications.ts` while the page mounts; `null` means that the server sends no alerts. From
the player's tap, call `enableRoomTurnAlerts(rallar, roomRef, { manager: registration.pushManager, applicationServerKey, requestId })` from
`@shared-web/browser/rooms/move-list/turn-alerts/room-turn-alerts.ts`. It returns `enabled`, `denied` when the person refuses
notifications, or `refused` with `not-present-player` or `too-many-devices`, which means more than eight. `disableRoomTurnAlerts` withdraws
this room's consent on this device. Guests and accounts do the same.

Ten seconds after the move the server looks again. It sends a Web Push only when the player is still a member of the open room, has
no live session in it, that move is still the last one, and the result is not agreed. A deal and a pass name no seats, and as entries of the list they
end the alert of an earlier move. The push service may deliver it until 24
hours after the move, or until the room or the guest's time in it ends, if that is sooner. An alert it already has cannot be called
back, so one can still arrive after the game went on or ended: let the app read the list when it opens. A phone that dropped out without closing its connection still counts as present until its session's lease
ends, two minutes by default. The server then waits for that end and looks again. The app's service worker decodes it with `decodeRoomTurnAlertMessage` from
`@shared/api/room-move-lists/turn-alerts/room-turn-alert-message.ts`: the room, the list id, the move number and a `tag` that is the
same for every alert of this player in this room, so that a newer alert replaces an older one. It holds no name and no move.

The consent ends when the player turns it off, leaves the room or is removed from it, when a guest's time is over, when the push service
says that the device is gone, when the room is archived or deleted, and with the account. Signing out does not end it. Deploy
turn-alert-aware API processes everywhere before a page enables turn alerts or sends `alertSeats`.

### Running a move list in the host's browser

Import `createHostedRoomMoveList` from `@shared-web/browser/rooms/move-list/host/create-hosted-room-move-list.ts`. A page whose list
runs on the server does not load that code. With `{ place: createHostedRoomMoveList }` the moves go straight between the players' browsers, and over the WebSocket when no direct way is open.
Rallar Server takes no part in a move and keeps no list. A browser that does not answer twice gets the third and later
attempts as ordinary messages, which the server's message store holds until they expire, and so does an answer to one of those
when no direct way is open. The app's calls stay the same, and every page of the room creates the
list with the same place. The host is the room's appointed director. When the room has none, the page of an
owner or admin takes the seat.

`watch` delivers these updates:

- `current`: the list and its new moves.
- `stale`: the page cannot reach the host now, or it only watched and holds a list while the host has none.
  `hostReturnsByEpochMs` says until when a lost host may return, so the app can show a wait.
- `diverged`: this page held accepted moves that the host does not have, in `lostMoves`. Show it; do not play on as if nothing happened.
  The page shows it until another list opens or the host gets the moves back. A reload does not keep it.

A change can also return `{ status: 'unanswered' }` when no host answered in time. Send it again with its original request ID.

A host that loses its connection has 60 seconds to return, and may reload its page meanwhile. That time holds in a room whose
succession nobody configured before; a room with another succession policy keeps its own time. A host that wants to stop
calls `moveList.handOver({ principalId })`, or passes `null` to let the list choose among the present players. The list
changes the host only after the next one confirmed every move, and returns `handed-over` or `refused` with a code. Its `signal` stops the hand-over until the room is
asked to change the host; after that the answer tells how it ended. A host that stays away longer is replaced by the page of another
player, by itself, and the list goes on with every move, whether the host played or watched. It returns as an ordinary player. A host
that leaves the room is replaced at once. Call `moveList.close()` when the page leaves the room, and as the host only after
the hand-over: after one that just closes, the others wait that minute. A closed list takes no further call.

Choose the host's browser for games where the players stay on the page. A locked phone or another app in front stops the page, and
with it the list, until the next host takes over. For a slow game whose players put the phone away between moves, use
`{ place: 'server' }`: nobody hosts, and any page may be away at any time.

To keep the final result on the server, create a second list with `{ place: 'server' }` and open it when the game starts,
while every player is present. After the game let every seated player report on it with `lastNumber: 0`. The record shows an
agreed result of a list without moves, because the server saw none. Do not open it after the game: it seats only the
players present at that moment, so a player left alone would record an `agreed` result. Opened at the start, one report
alone stays `unconfirmed`. Report on a broken-off game too, because the next record can open only after a report or when none
of the seats is present.
Players trust the host as they trust each other, so use the server for a list whose players have something to gain.

### Playing one match of a room

`createRallarRoomMatch(rallar, roomRef, { place, matchId, rulesId, computeRanks, minimumPlayers, findDeal })` from
`@shared-web/browser/rooms/move-list/rallar-room-match.ts` plays one match, such as an event's court, over the room's move list.
Create it after entering the room, on every player's page. The app gives it `computeRanks(moves, list)`, a pure function that
returns the rank of each of `list.seats` in their order, or `null` while the match goes on. `list` also has the `listId` and the
`openedAtEpochMs`, from which a timed game can take its start. It skips a move that the rules do not allow, so that every page gets
the same answer. Everything else a turn needs comes with the match:

- Without `minimumPlayers` it opens the list once `maxMembers` players are present.
- With `minimumPlayers` the first match never opens by itself. A present player starts it with `match.start()` while the view's `canStart` is true: that many
  players are present, and in an event's court as many as the court needs. The players present then get the seats. A start without an
  answer goes out again by itself, two starts at once give one list, and a refused start is named in `refusal`. An unanswered start
  lapses when the page loses its connection, its player is no longer present or too few players are present. A player then starts again.
- A page without a seat, such as a spectator's or one that came after the start, shows the match and sends nothing. Its `seat` is `null`.
- `match.play(value)` sends this player's move after the moves shown now. Without an answer it goes out again by itself, with the same
  request ID, so it counts once. A move that another one overtook is not sent again: the view says so in `refusal`.
- A game that deals hidden values gives `findDeal(moves)`, a pure function that returns the number of the deal in play, or `null`.
  `match.deal({ values, pass })` and `match.pass(deal, values)` go out like a move, and `match.play(value, proof)` adds a proof. When
  two players deal at once the second deal is dropped without a word. The view's `share` is what this player's seat holds after the
  moves shown. It is read once after the deal and once after the passing, and `null` meanwhile.
- When the match is over, each page reports `{ standings: [{ principalId, rank }, …] }` by itself. A page that was closed reports
  when it is open again.
- With `place: 'server'` any page may close, lock or lose its connection at any time, also all at once. It shows every move when it
  is back, as long as the room exists. An event closes, with its court rooms, once nobody was connected to any of its rooms for its
  `emptyReturnWindowMs`, 15 minutes by default.

`match.getView()` and `match.onChange(listener)` give the moves, this player's seat and one `status`:

| Status                           | What it means                                                                        |
| -------------------------------- | ------------------------------------------------------------------------------------ |
| `waiting-for-players`, `opening` | The match has not started.                                                           |
| `waiting-for-start`              | Enough players are present, and one of them has to start the match.                  |
| `playing`                        | The app offers the move when its rules say that it is this seat's turn.              |
| `reporting`, `report-missing`    | The match is over. The list waits for this player's report, or for another player's. |
| `agreed`, `disputed`             | Every player reported the same, or two reports differ.                               |
| `rules-differ`                   | The list belongs to another version of the rules.                                    |

Beside it, `isConnected` is false while this page cannot hear of new moves, `isFull` is false while the room lacks a player,
`list` says when the match started and who plays, and `ownMove` tells whether this player's move is `sending` or `unanswered`. Call `match.close()` when the page
leaves the room.

A court's match has its own id. In another room give `matchId: null`, and the match follows the room's list. After a
match that `computeRanks` calls finished and that has a report, a match of other rules whose reports agree or differ, or once none of an unfinished match's players is present (the view's `canPlayAgain`), the page of any present player can then call `match.playAgain()`, which opens the next one for all once the room is full,
or with `minimumPlayers` once that many players are present. It seats whoever is present then: a player who left has no seat in it, and one who
only watched the match before gets one. The call keeps waiting until enough players are there, also while this page is away, and the page
first sends its own report on the finished match. Until it opens, the pages keep showing the finished match. The page of a spectator shows the moves, and never
opens a list.

In React, `useRoomMatch(seat, options)` from `@shared-react/temporary-game/use-room-match.ts` does this for a seat in a court or in a
private room with the list on the server, and takes the seat again after the page was hidden or offline. An event's court room has
nobody who may take the host's seat, so its list does not run in a browser.

## Agreeing that a room may be viewed

Players can agree that people outside their room may view it. What such a viewer then sees is the next section.
Use `RallarRoomViewing` from `@shared-web/browser/rooms/viewing/rallar-room-viewing.ts` and create `new
RallarRoomViewing(rallar, roomRef)`. Call `start()` after entering the room and `stop()` when the page leaves it.
`onChange(listener)` delivers the current state, which the class reads again after a room notice, a reconnect and a
change of who is in the room.

To agree means that whoever gets the link may view. It is no agreement to appear in a public list; that will need its
own separate choice, so say so on the page.

A present player calls `agree(subjectId)` for themselves. The subject is an id that the app chooses for what it would
show, for example the match: up to 128 letters, digits and `. _ : @ -`. Agreeing to another subject starts from nothing,
with a new link and only that player's agreement. Call it only for what the page shows now. A player whose page is
behind gets a refusal in `error`. Guests can agree; spectators cannot, and nobody can agree for somebody else.

The viewing is open while every player of the room has agreed, also those who are away, and at least one is present. A
player who enters without having agreed therefore closes it until they agree or leave. Losing the connection changes no
agreement. Leaving the room, returning to it, becoming a spectator or getting another role ends the player's agreement,
so they have to agree again.

Every member calls `withdraw()` to take their agreement back, also as a spectator. It does not wait for an agreement that is
still on its way: the page gives that request up, and the server refuses it when it arrives later. When the withdrawal could
not be sent, `error` says so; call it again. A withdrawal also refuses every agreement that
was decided before it and arrives later, from any player of the room. `error` then asks that player to look and decide
again. When the answer to either call was lost, or did not come within 10 seconds, `retryPending` is true: nobody knows on the page whether
the server got it. The next call takes its place.

A member reads `{ subjectId, agreed, agreedCount, playerCount, open, viewingId, choiceToken }`. The counts name nobody.
`viewingId` is given to present players, and only while the viewing is open. A withdrawal ends that id for good: when the
players agree again, the viewing has another one. `choiceToken` is for the class itself, which sends it with `agree`. The
record is deleted with the room.

## Showing a room to people outside it

Once the players agreed, one player's page sends a public view of the game, and anybody with the viewing id can watch. The
app supplies one pure function that turns its state into that view.

**Build the view from nothing, field by field.** Never copy the state and remove fields: a field that somebody adds to the
state later would reach strangers. Leave out cards in a hand, answers before they are shown, words to guess, names, account
and session ids, the room's id and its invitation. The server cannot know what an app hides, and it does not look. Test the
function with a state that holds secrets, and compare the whole view with what you expect.

Every player's page creates a sender with `createRoomViewSender({ browser: rallar, room: roomRef, viewing, toView })` from
`@shared-web/browser/rooms/viewing/rallar-room-view-sender.ts`, where `viewing` is the page's started `RallarRoomViewing`.

```ts
const sender = createRoomViewSender<Match>({
    browser: rallar,
    room: roomRef,
    viewing,
    toView: (match) => ({
        score: match.score,
        board: match.board.map(({ x, y, colour }) => ({ x, y, colour }))
    })
});
sender.show(match.id, match); // after every change, with the subject that the players agree to
sender.stop(); // when the page leaves the room
```

- The page of the player who entered first sends, and one page for a player with several devices. The others take over in
  a fixed order, after 7 seconds for each silent page before them: the second page after 7 seconds, the third after 14.
  Every page calls `show`, so each must be able to compute the same public view. Who is present goes by the server's clock, so a
  device with a wrong clock still sends.
- A locked phone keeps its place in that order for up to about 3 minutes after its page last renewed the session. The
  session lease ends after 2 minutes, the server looks for lapsed sessions once a minute, and the other pages wait for its
  word.
- At most four views a second leave the page, and only the newest counts. A view that does not change is repeated every 3 seconds.
- A view and its subject may take 16 KiB as JSON. A larger one is not shown, and the console says so once.
  The same happens when `toView` throws. The next state that gives a good view is shown.
- Players are trusted to send a true view. The room's other members receive it too.

**Choose the subject with care.** When the first player agrees to another subject, the old viewing ends for good: its link
is used up and its viewers read `ended`. The sender also stops for the old subject once `show` gets the new one. So:

- One subject for each match gives a new link and a new agreement for each match.
- One subject for a whole session gives one link and one agreement. That agreement covers everything that the session
  shows, so say so on the page that asks for it.

The viewer's page needs no account and no room client. `watchRoomViewing(viewingId, onChange)` from
`@shared-web/browser/rooms/viewing/rallar-room-viewer.ts` calls `onChange` with a `status` and returns a function that stops it:

- `live`, with the newest `view`.
- `paused`: there is nothing to show now. Not every player agrees, for example because somebody entered, no player is
  present, no page sends, or the pages show another subject. The next view at this link shows at once.
- `connecting`: no current picture. The page tries again by itself.
- `ended`: for good. A link that was never valid reads the same.

When the viewer's page is on another host than the API, it calls `configureApiClient({ apiBaseUrl })` first. Otherwise it
asks its own host. A whole viewer:

```ts
import { configureApiClient } from '@shared-web/browser/api-client-config.ts';
import { watchRoomViewing } from '@shared-web/browser/rooms/viewing/rallar-room-viewer.ts';

configureApiClient({ apiBaseUrl: 'https://api.example.com' }); // leave it out when the API has the page's own host
const stop = watchRoomViewing(location.hash.slice(1), ({ status, view }) => {
    document.body.textContent = status === 'live' && typeof view.score === 'string'
        ? view.score
        : status;
});
// stop() closes the connection, for a page that goes on without the viewing.
```

One API process takes 200 viewers of one viewing and 1,024 in all; above that the page reads `connecting` and tries again.

`view` is `null` in all but `live`, so a page cannot go on showing an old picture. Check the view's fields before you draw
them: a player's page made it, perhaps an older build. The link to share is the app's own page with the viewing id in it.
Put the id after `#`, so that it is not sent to the server that hosts the page.

After a withdrawal the viewers are cut off at once. A view that is on its way can still pass within one second. What somebody
saw or recorded before cannot be taken back, so say that on the page that asks for the agreement.

## Page parts for viewing

A React app uses the parts in `@shared-react/room-viewing/` for both sides. Import
`@shared-react/room-viewing/room-viewing-panel.css` for the panel's layout. The colours and the fonts are the app's.

On the players' side, `useRoomViewing` owns the agreement and the sender for one room. Call it once, in the component that lives as
long as the player is in the room, and after entering it. A new `state` object is shown at once. `RoomViewingPanel` explains
what agreeing means, counts who agreed without naming anybody, and offers the buttons and the link. A player can take an
agreement back while it is still on its way. When its answer was lost, the panel says so until a read
shows what became of it. While nothing can be read, a player who may have agreed can still take it back. The panel starts closed, as one line
that also says when others can watch. Opening and closing it does not stop the view. `whatViewersSee` is the app's own sentence on what viewers see and what they do not.

```tsx
const viewing = useRoomViewing({
    browser: rallar,
    room: roomRef,
    subjectId: match.id,
    state: match,
    toView: toPublicMatch
});
return (
    <RoomViewingPanel
        viewing={viewing}
        whatViewersSee="Viewers see the board and the score. They see no cards."
        viewerPage="/watch"
    />
);
```

For a match in a room's move list, `RoomMatchViewing` from `@shared-react/temporary-game/room-match-viewing.tsx` does both. It
takes what `useRoomMatch` gives, and the id of the list is the subject:

```tsx
<RoomMatchViewing
    match={match}
    room={seat.roomRef}
    toView={(moves) => toPublicMatch(replayMatch(moves))}
    whatViewersSee="Viewers see the board. They see no name."
    viewerPage="/watch"
/>;
```

When the app shows another subject than the one that the players agreed to, the panel asks for a new agreement and shows no link.

The viewer's page needs one part. It reads the viewing id after `#`, follows a change of the address, and shows one sentence
whenever there is no picture. `decodeView` gets JSON that a player's page made: it throws for what it refuses, and the page
then says that there is nothing to show. It says the same when `renderView` throws, and tries again with the next view.

```tsx
configureApiClient({ apiBaseUrl: 'https://api.example.com' }); // leave it out when the API has the page's own host
createRoot(document.body).render(
    <RoomViewer decodeView={decodePublicMatch} renderView={(match) => <Board match={match} />} />
);
```

Keep the viewer's page apart from the players' page, so that it does not load the room client. The link is `viewerPage` with the
id after `#`. So `viewerPage` needs a path of its own: the panel throws for one with a query, which may name the room, or with a part
after `#`, such as `/#/watch`. `room-viewing-link.ts` makes the link and reads it.

## Temporary games and pickup events

An app can enable private games for players with temporary identities. Starting a game creates the room and seats its creator in one operation. An invitation preview shows the room name and available seats. Joining takes an explicit action. The room has a fixed expiry, an empty-room return window, and an app-configured capacity that includes the creator. Grumpy Town uses four seats by default. Opening the shared link on a different device creates a separate visit.

Room management belongs to one player at a time. An explicit transfer gives a present player the invitation and moderation rights while the previous manager stays seated. The match director keeps running the current game. A lost connection can trigger game director succession while leaving room management with its current holder.

Operators grant organizer rights per application through `group.eventOrganizerIdsByApplication`. Deployment administrators can also organize events. An authorized organizer can use a private lobby to run several event-owned courts. Players consent to queue as a party, receive an offer for one court, and choose when to enter. A guest keeps their player identity and lobby membership when taking the court grant. The oldest group that fits has priority and individual offers expire after the configured claim window. The organizer or the current court director releases a court by its occurrence. Releasing one court leaves the other matches running. Event removal ends lobby and court access for that player, and optional link rotation stops new arrivals through the old invitation.

An organizer can watch the whole event while playing on one court. The private roster shows event-local player names, parties in queue order, occupied courts and individual claim deadlines. After a dropped connection the organizer recovers the current roster over the same observation. Players continue to see their own event commitments.

An event organizer can offer control to another authorized organizer present in the event. The recipient accepts from the lobby or a claimed court. Offers expire after the configurable `group.eventHandoverWindowMs`, ten minutes by default. The sender can cancel. An outstanding offer remains available after the sender disconnects, until it expires or control changes.

Events can also enable organizer recovery. The grace period starts when the organizer’s last session across the lobby and courts ends. By default, staff can claim after two minutes. A designated replacement has first priority, followed by a deputy and then other authorized event staff. Each occupied tier gets a one-minute head start and stays eligible when the next tier opens. The event can configure both durations. Returning before someone claims closes recovery. A successful claim changes who controls the event while preserving court assignments and clocks.

A guest or signed-in player can opt a device into court-ready notifications for an event.
An installed app receives a generic Web Push alert when the server offers that player a court.
Reopening the app retrieves their current allocation. If they missed a claim deadline, their
private event view remembers the expired offer until they requeue or receive a new offer.
The next player's seat remains theirs.

A waiting guest can move that event to another browser, including an installed Home Screen app.
Get a transfer code on the original device, open the same event on the receiving device, and enter
the code there. The original browser stays in control until the transfer succeeds. The guest keeps
their queue position or the remaining time on their offer. If the offer expired during the move,
they can requeue. Entering a live game ends the pending transfer. After a successful move, enable
court alerts on the receiving device. Opening an old alert on the previous device explains where
the place went.

## Sharing rooms

AR Eye Hunter and Relic Hunters let hosts create code-protected or invite-only
rooms, share a link, rotate a code, and invite an account or revoke its invitation.
Hosts can also create an open unlisted room or hide an existing open room. Unlisted rooms stay
outside discovery and Quick Join, while anyone with the scoped link can request entry. Owners and
admins can list them again without changing membership. Listing does not bypass capacity, bans,
or lifecycle admission rules. Private rooms stay outside the open directory regardless of listing. A link identifies its application,
workspace, and room; an invite-only link still requires an account invitation.

Owners and admins can confirm Remove, Ban or Unban from Room moderation in both games. Owners
cannot be removed; admins cannot moderate other admins, and nobody can target themselves there.
Remove requires a new invitation to return. Unban permits a fresh admission attempt and never
joins the player automatically. Explicit revocation stops the affected player's room participation,
explains the loss of access and leaves other rooms available. Leaving locally never erases a ban.
Both games use the SDK's `rooms.watchAccess(roomRef, listener)` to observe membership, including in ordinary
rooms. It checks the authorized room snapshot on startup, private access notifications, and recovery.
Idle observation makes no periodic access requests. For a room with a storage expiry time, the SDK
rechecks access when the earliest calibrated server time reaches the cutoff. If storage still reports the same cutoff,
the SDK rechecks with backoff until storage confirms expiry or supplies a new cutoff. A disconnect marks the observation stale.
An authoritative refusal distinguishes a ban, removal or unavailable access. Archiving or deleting a room, or closing its
event, notifies every active member. An archived room counts as unavailable, although members may still read it. Relic's
existing Keeper takeover and round timeout preserve ongoing play; accepted plans and saved expedition progress remain.

Both games refresh public room discovery automatically while signed in, visible, and online.
They refresh on returning to the foreground and then wait 30 seconds after each completed refresh.
Manual Refresh remains available; a failed refresh labels the last complete list as stale. Discovery
never changes the selected room or joins an activity. Browser suspension, slow requests, and network
failures can delay fresh results.

Guests keep the intended destination through sign-in and tab reload. They can
correct a rejected code, retry, cancel, or open a newer invitation. Successful
entry discards the saved code and associates the return destination with that
account. Active members can return after code rotation or expiry; new entrants
still need valid admission, and banned members and inactive rooms remain denied.

Both games keep up to ten recent rooms on this device for each account and application/workspace.
Return checks current server admission without saving a room code. A fresh invitation still takes
precedence over a restored destination. Forget removes only the local shortcut; it does not leave
the room or change membership. History loading or storage failures are shown separately from entry
failures and can be retried.

New rooms in both games are temporary: empty rooms disappear from discovery, and server maintenance
archives them after observing ten minutes of uninterrupted inactivity. Current members may reconnect
during that grace period under normal admission rules. Activity between observations restarts grace.
Existing rooms and other applications stay persistent unless creation explicitly selects temporary
retention. After seven archived days, maintenance permanently removes the room, memberships,
presence, and its Relic expedition save. The events of rooms and players are kept 90 days, also after
the room is gone, and the presence renewals among them 2 days.
A deleted room cannot be recreated by returning to it or replaying an old game command.

Room admission is separate from gameplay participation. Relic still requires
Join Expedition; AR Eye keeps its director and match lifecycle. The shared
browser entry owner and a host-sharing example are documented in
`examples/browser-startup-room/README.md`.

## Watching games

AR Eye Hunter and Relic Hunters offer Watch alongside player entry. A new AR Eye arena takes at
most 16 players. New Arena, a new Relic room and a scheduled session also allow 16 spectators, who do not
take a player's place. The dates of a weekly series allow none.
Existing rooms enable watching only when their owner configures spectator capacity. Code protection,
invitations, bans, room expiry, and removal apply to watchers.
Directory counts distinguish players and spectators, so a full player room can still be watched.

Watching creates an active spectator membership and live presence, without a gameplay participant.
AR Eye provides a spectator camera and the public arena state; Relic shows its existing public
expedition view. An unfinished expedition participant must explicitly leave before switching to Watch;
watching does not silently abandon their expedition role. Watchers cannot move, attack, submit turns, start AI work, modify room documents,
or become the game director. Relic reads do not initialize an absent expedition.

Join as player is an explicit admission attempt. It checks player capacity and the current game's
entry rules; refusal leaves the watcher in place. Reload and recent-room Return preserve the
server's current role. Membership roles apply to the account across its sessions. An owner or admin
must transfer or relinquish governance before switching to read-only watching. Live spectator
sessions keep temporary rooms active under the normal retention policy.

## Playing again together

After completed results, players in AR Eye and Relic can confirm Play again, cancel that confirmation,
and see who is ready or away. The current director or Keeper starts explicitly after every remaining
present candidate confirms, including the leader. Spectators do not block readiness; newcomers must
opt in. Settings changes clear confirmations. Reload preserves the same session's accepted readiness;
changed membership or a different session requires a fresh confirmation.

The next game stays in the same room and includes only eligible consenting players. Relic retains
their characters and resets expedition progress; AR Eye starts fresh score baselines. Finished results
remain visible until accepted start. Reset and the old start controls cannot bypass this consent flow.

## Individual tournaments

Both games offer four-account tournaments with two registration-order semifinals and a final.
The organizer creates and shares the bracket; each player registers explicitly. The organizer
schedules each match, both competitors check in, and the organizer starts at or after its scheduled
time. Enter tournament match opens the admitted room without removing earlier room memberships. The bracket
and accepted results survive reload and account sessions.

The game server decides native scores: AR Eye runs a one-minute arena match; Relic runs ten rounds.
Relic keeps the 60-second planning timeout, waits 5 seconds more for plans sent at its end, and
advances each round review after 10 seconds, even if the Keeper disconnects. Tournament rooms remain recoverable for 15 minutes after everyone
disconnects, then follow the seven-day archived-room deletion policy. Ordinary rooms keep their
10-minute reconnect grace. Only the two bound accounts can play. Spectators remain read-only. A tie requires a new attempt in a
fresh room; secondary statistics never select a tournament winner. Ordinary rematch, reset and
settings controls cannot change an active tournament or rewrite its accepted result.

The no-show grace defaults to ten minutes and is configurable per game. After the deadline, only a
checked-in opponent may advance, including when the other entrant withdrew. Neither checking in
leaves the match unresolved for organizer rescheduling or cancellation. A disconnected player is not
an explicit withdrawal. While a match is played, its room keeps both seats for the two competitors
and stays open. A match also runs on to its result, a tie included, when a competitor leaves its
room or chooses to watch; that competitor can do nothing in it until they join again as a player,
which "Enter tournament match" in the bracket does while the match runs. Leaving is no withdrawal.
Cancellation stops unfinished play and keeps completed evidence available.

## Guest-hosted events

Applications opt in through `group.guestEventPoliciesByApplication`. A signed-out visitor can create a private event with multiple courts, share its participant link and play. The creating browser retains a separate host credential. The host can hand control to a present player. Recovery after the host disconnects considers presence across the event and gives the designated replacement, deputy and eligible participants successive opportunities to claim.

## Scheduled sessions

AR Eye and Relic let an organizer schedule an unlisted temporary room, copy its session link,
and change or cancel the schedule before its lobby opens. Following the link previews the session
without leaving the current game. Signed-in accounts can reserve one player seat, withdraw that
reservation, and find their sessions again after reload. The organizer occupies one player seat.
When a session fills, guests and signed-in players can join its waitlist. A vacancy gives the oldest eligible waiter an exclusive offer. A direct reservation cannot take that seat while the offer is open. The default acceptance window is 12 hours when the start is more than a day away and 10 minutes otherwise. Each application can set `farMs` and `nearMs` in `group.sessionOfferWindowsByApplication`. The reservation cutoff caps both windows. A date supports up to 64 seats and tracks up to 128 distinct players across reservations, offers and the waitlist.

Rescheduling asks players to reconfirm. Returning booked players have first priority. Waiters who reconfirm retain their original order ahead of new arrivals. A transfer to another browser preserves the queue position or the original offer deadline. Open browsers receive WebSocket updates. An opted-in device can receive a Web Push notification, then reads the current offer when reopened.

A signed-in organizer can publish a weekly series in a named time zone through an inclusive end date. One invitation lists up to 104 weekly dates, each with independent seats and hosts. If a clock change skips the scheduled local time, that occurrence moves forward by the gap. If the local time occurs twice, Rallar uses the first occurrence. The organizer previews single-date or future-date changes before confirming. Dates whose lobbies have opened are protected. Individual moves and cancellations survive a series-wide schedule move. Shortening the season shows affected dates and bookings. A present guest can accept an offer to host one date from their current seat.

Applications can enable guest booking with `group.guestBookingByApplication`. The organizer then
selects **Allow guest reservations** when scheduling. A signed-out visitor with the session link
can reserve a lobby seat weeks ahead, withdraw it, or return in the same browser to review a changed
time. Forwarding the link lets another visitor book an available seat with their own browser.
To move an existing reservation, request a single-use code in the browser that reserved it.
Entering the code in another browser moves the same seat. A receiving browser that already holds a
place keeps it and the transfer is declined. Codes expire after five minutes by default. Apps can
set their own duration through `group.guestTransferWindowMsByApplication`. A guest can cancel a
pending code or replace it with a new one.
At lobby opening the guest explicitly claims the reservation to receive room access. Booking
provides no court assignment. Existing sessions continue to accept signed-in reservations only.

The lobby opens ten minutes before the scheduled start. Entry claims the account's reserved seat;
accounts without reservations can enter only if an unreserved seat is available. The current host
starts gameplay explicitly at or after the scheduled time. Passing the start time never starts a
game automatically. Unclaimed reservations expire ten minutes after start, releasing their seats.
Spectators use the separate spectator capacity. Reservation identities are private to each account;
shared room events carry only an anonymous change notification.

A future session survives an empty room until the reservation deadline, then receives the usual
reconnect grace. Live presence keeps the room active. Normal temporary-room archival and seven-day
deletion apply afterward, including private session records and room-owned game saves.

### Live standby

Organizers can enable live standby for a scheduled session or as the default for dates in a weekly series. The invitation shows that choice. When the lobby opens, scheduled waiters can confirm from their current room. Confirmed scheduled waiters retain their original order and receive priority over newcomers. If there were scheduled waiters at opening, they have one lobby claim window before newcomers can receive offers. Issued offers stay valid when an earlier waiter confirms later.

Each vacant seat can have one exclusive offer. Accepting it starts the lobby return window for entry. Players choose when to enter. Switching standby queues or giving up a prior seat requires reviewing the prior room. The server commits both sides of the change together. Players who miss either deadline can rejoin at the back. After the opening priority window, a free seat with no eligible waiter is available for direct entry.

WebSocket updates let a player follow standby from another room. Opted-in devices can receive an opening prompt and a seat offer via Web Push. Opening either reads current state. A guest can transfer their place to a new device, retaining queue priority or the original deadline. The receiving device chooses its own notification settings.

Starting the session closes standby and withdraws outstanding offers. Players who already accepted retain their displayed entry deadlines. The current host sees counts of players checked in, players awaiting entry, offers outstanding and waiters, plus the next offer or entry expiry. A replacement host receives the same view.

## Keep a seat while visiting another room

For a finite-capacity player lobby, set `roomLobby: { returnWindowMs: 120000, claimWindowMs: 60000 }`
at creation or use the lobby owner's `configure(roomRef, policy)`. Ordinary room entry is the default.
An account can hold one lobby commitment per application and workspace. Its seat survives a room switch
or disconnect. When the last player arrives, absent holders get a return deadline. When the roster drops
below capacity their countdowns stop. A new fill gives them a fresh window. An accepted arrival in the
original room secures the seat before its deadline. The room directory counts occupied player seats, including
provisional arrivals, and reports how many seat holders are online. Quick Join uses the same ordering
and checks live capacity when admitting a player. Seat holder identities stay private.

Use `RallarRoomLobby` from `@shared-web/browser/rooms/lobby/rallar-room-lobby.ts`. Create
`new RallarRoomLobby(rallar, scope)` at application scope and call `start()`. Subscribe with
`onChange(listener)` or inspect `getState().view`. Its private seat identifies the room, arrival or
presence status, and current deadline. Scoped account WebSocket changes and returning to the foreground
wake a durable read. Use `release(roomRef)` for an explicit release, `retry()` for an uncertain command,
and `stop()` when the application ends observation. Stopping observation preserves the commitment.

Use `wait(roomRef)` to request the next available place without entering the room. For a room with
a join code, supply `{ joinCode }` as the second argument. A waiting player can visit another room,
disconnect, or cancel with `release(roomRef)`. When a place opens, the server offers it to the oldest
eligible waiter and protects the place until the offer expires. The private seat changes from
`waiting` to `offered` and includes the deadline. Enter the room through normal room admission
to claim it. A decline, expired offer, or loss of access frees the place for the next eligible waiter.
Scheduled reservations keep their places until withdrawal or the no-show deadline.

An organizer can set a UTC cutoff with `setRegistrationCutoff(roomRef, { expectedRevision, atEpochMs })`.
Read the current revision and status with `RallarRoomLobby.registration(snapshot.group.metadata, rallar)`.
Before the cutoff, pass a new time to reschedule or null to cancel. At the cutoff the server stops
new registrations and offers. Settling closure clears the waiting list and releases its scoped commitments.
If the timer worker is recovering, a waiting player can claim another managed room once settlement commits.
An offer issued before closure remains claimable
until its displayed deadline. The SDK reports `uncertain` while the calibrated time window crosses
the cutoff and `unavailable` when a scheduled cutoff cannot be compared with server time.

To close registration when play begins, use `lobby.setRegistrationBoundary(roomRef,
{ expectedRevision, expectedProgramRevision, program: 'match', phase: 'play' })`.
Use the registration revision from the current room snapshot. Re-enabling a lobby starts a new revision, so a delayed command from its previous activation is rejected.
The organizer chooses a phase that occurs exactly once in the published program. The cutoff
moves with revisions to that phase. Pausing before it suspends the cutoff; resuming sets its
new UTC instant. The registration view exposes the binding and its effective `atEpochMs`,
which is null while the future boundary is paused. A running worker closes registration even
when the room is empty. Seat offers issued before closure keep their original claim deadlines.
To remove or rename a bound phase, clear or replace the cutoff while registration is open.

## Find players and start together

AR Eye's Find a game and Relic's Find an expedition form a new group in the current game and
workspace. Each account has one active search in that scope. Defaults are two players, two minutes
to find a group and thirty seconds for everyone to confirm; operators can configure these per game.
Nobody enters until all players confirm and the server admits the whole group to one unlisted,
temporary room. Each player then chooses Enter matched room and uses the normal game lobby;
the director or Keeper starts gameplay explicitly.

A player can switch rooms while searching and confirm from the room they are visiting. Confirmation
leaves that room selected. The SDK listens for private WebSocket updates scoped to the account,
application and workspace. It reads the current search on notification, reconnect or foreground
return, including restoration from the browser's back/forward cache. Idle searches require no HTTP polling.

Cancel, decline and timeout end the whole pending group. They never automatically requeue players.
A new search is always an explicit choice, including after a successful match. Reload recovers the
account's current search or result. An uncertain write offers Retry with the same request identity.
Signing out clears the browser view; server deadlines continue without an open browser. Quick Join
continues to offer immediate admission to an existing suitable room.

## Parties that stay together

AR Eye and Relic let mutual friends create a party, invite each other and explicitly accept or
decline. Parties belong to one game and workspace; each account can belong to one party in that
scope. The roster distinguishes Present from Away. Invitations expire after ten minutes by default;
party capacity follows the game's configured match size.

The party leader searches for everyone while all members are present. A party stays indivisible;
other searching parties or solo players fill remaining seats. A full party proceeds directly to
confirmation. Every member confirms separately. A roster change cancels a pending search or
confirmation. Every party member still needs a live connection at admission. If anyone in a party
loses their last connection before the match is committed, nobody enters.

Games can also offer **Find another party**. In that search a pair waits for another pair,
and a trio waits for another trio. If the game does not support the group's size the leader can
choose an ordinary search or change the roster. Waiting never switches formats automatically.
Only the original players can enter this match. A player who leaves can return to their own side.
The vacancy stays with that player.

Party membership survives reload, gameplay, Play again and Move together. The leader can transfer
leadership or disband; leaving transfers leadership to the earliest remaining member. When the
leader's server presence expires, a present member can explicitly take leadership. Reconnecting
does not reclaim it. Party leadership grants no director or Keeper authority. Leaving the party
keeps existing room memberships and game participation.

### Find another gathering

A temporary party can look for another group to play a rotating activity. Both hosts choose
**Find another party**. They can be on different networks, with nearby discovery turned off.
A group of three can meet a group of two when all five fit in the lobby. The hosts see how many
people would come from each group and which host can start the event. Nobody joins by searching.

Either host can cancel. A changed roster or a competing private invitation means the hosts need
to search again. Groups that already know each other can still use a private invitation.

The earlier host chooses whether to create the event. The other host can accept or decline.
Only the organizer enters automatically. Everyone else can join, stay in their own gathering,
or join later while the invitation is active. A private gathering name stays with its members.
A matched lobby admits people through these choices and lets an existing guest move their place
to another device. A general link or a nearby listing cannot admit extra players.

Choose **Play next** individually. On a two-seat table your opponent comes from the other
gathering. If both tables need someone from their side, the oldest waiting player gets the next
opponent. Moving your place to another device keeps your side and your remaining seat time.

## Friends and invitations

AR Eye and Relic share an account-wide friend list. Enter an exact username to send a request;
the recipient explicitly accepts or declines. Sending a reciprocal request never accepts it.
Either person can remove the friendship. Blocking removes requests, friendship and pending
invitations in both directions; unblocking does not restore consent. These actions do not remove
independent room memberships.

Online sharing is off by default and can be turned off again. Mutual friends see only whether a
sharing account is online in the current game and workspace, never its current room or sessions.
The panel refreshes while foreground and online, every thirty seconds, and on explicit Refresh.
Room location is disclosed only by an explicit invitation. Invitations expire after seven days by
default. Opening one rechecks consent and uses the normal room admission or scheduled-session
preview and RSVP flow; it grants no seat, membership, join code, or gameplay authority by itself.
Reload restores the private list. An uncertain write offers Retry with the same request identity;
signing out clears the view and pending browser work.

## Moving together

AR Eye and Relic let present players propose another room in the same application and workspace.
When in a party, only its leader proposes and every party member must be present in the source
room; unrelated room members stay. Without a party, the proposal includes the room's present players.
Every selected player session confirms, then the organizer explicitly chooses Move everyone.
Spectators stay. Capacity and current access rules are checked for the whole group at commit;
if one player cannot enter, no destination membership changes.

Admission and arrival are separate: each browser connects to the destination before disconnecting
its source presence. Old-room memberships and governance remain. The roster labels members
Present or Away; Away members retain access subject to current bans, room lifecycle and entry
rules. Membership alone neither keeps a temporary room live nor makes somebody a gameplay player.
Explicit Leave room remains available separately.

A two-minute proposal can be withdrawn, declined or cancelled before commit. Reload and retries
recover the server decision. A failed browser entry shows an explicit retry while retaining its
admitted membership. AR Eye blocks departure during an active match. Relic requires unfinished
hunters to finish or explicitly Leave expedition, and destination Join Expedition stays explicit.

## Fit

| Kind of product                              | Fit                         | What to use                                                                                      |
| -------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------ |
| Turn-based or async multiplayer              | Strong                      | Rooms, durable group state, validated commands, reconnect, event fanout                          |
| Social or collaborative rooms                | Strong                      | Presence, group state, WebSocket events, local data, server app data                             |
| Casual realtime rooms                        | Good                        | WebRTC realtime lanes for cursors, avatars, and lightweight shared state                         |
| Authoritative matches                        | The game layer              | Server match truth, client commands, Motion only for presentation                                |
| Competitive twitch games or MMO-scale worlds | Outside the current product | Needs interest management, sharding, and game-specific infrastructure this repo does not provide |

## Subproducts

Shared packages are the reusable surface. Apps are consumers.

- `packages/shared` holds runtime-agnostic contracts.
- `packages/shared-web` is the browser facade. Start at
  `packages/shared-web/browser/README.md` and `docs/rallar-api-reference.md`.
- `packages/shared-server` is the server domain. Start at
  `packages/shared-server/README.md`.
- `packages/shared-graph` owns topology generation.
- `packages/shared-test` owns black-box recipes, the control protocol, and
  artifact analysis.
- `apps/api-v1` is the generic Rallar server shell (Bun, Hono, Postgres). It
  is not a game server. See `apps/api-v1/README.md`.
- `apps/ar-eye-hunter-v1` is the broad browser game: rooms, RTC, game
  authority, Motion, and a RallarAI director.
- `packages/ar-eye-hunter` owns renderer-independent arena rules and the native tournament authority.
- `apps/ar-eye-hunter-server-v1` composes that authority with Rallar for tournament matches.
- `apps/relic-hunters-v1` is the browser game with a narrow runtime adapter.
  Its notes live in `apps/relic-hunters-v1/docs/README.md`.
- `apps/relic-hunter-server-v1` composes the Rallar server with Relic rules and
  server-side RallarAI.
- `apps/rallar-black-box` is the operator console for recipes, diagnostics, and
  distributed runs. See `apps/rallar-black-box/docs/README.md`.
- `apps/rallar-black-box-control-server` and `apps/rallar-black-box-headless`
  run and host those distributed browser agents.
- ALM is the message protocol. Its delivery roadmap (Releases 1 to 16,
  `playground/alm/alm-improvement-plan.md`) is delivered; from Release 9 it
  followed the publication QoS and pub/sub addendum,
  `playground/alm/alm-publication-qos-addendum.md`. The product contract is
  `playground/alm/alm-complete-product-description.md`. ALM is 1.0 since 2026-12-29
  ([D1463](./decisions/alm/d1463.md)); what may follow is in `plans/backlog.md`. An application
  developer starts at the [ALM Developer Guide](./rallar-alm-guide.md) and the
  [ALM Limits](./rallar-alm-limits.md); an operator at the
  [ALM Operations Runbook](./rallar-alm-operations-runbook.md) and the
  [ALM Upgrade Rule](./rallar-alm-upgrade-rule.md). The code maps are
  `packages/shared/alm/inbound/README.md` and
  `packages/shared/alm/outbound/README.md`.

## Operating and recovering rooms

The Black Box Recipe Console's Advanced view provides **Room operations and recovery** for
API administrators. Find rooms within one application/workspace, inspect membership versus live
presence and admission/retention facts, then request a topology recompute and observe its exact
retained work outcome. Private and archived rooms are visible to operators without changing
ordinary discovery or player admission. Invalid diagnostic rows are redacted and cannot be selected;
unavailable evidence, including gameplay participation, remains unknown.

A queued receipt is acceptance, not completion. The console rereads room evidence after observing
work completion and does not claim that gameplay or connectivity recovered. An uncertain command
can be retried with the same request identity. Global expired-record maintenance is separately
labelled, requires preview followed by explicit execution, and affects all applications/workspaces
for the selected stores. API authentication is independent of control-server tokens. Logout, lost
authority, account replacement and room/scope changes discard the previous private view and work.

## Where to go next

- Build something small: `docs/rallar-quickstart-and-recipes.md` and
  `examples/README.md`.
- Smooth presentation, or keep match truth on the server:
  `docs/rallar-motion-guide.md` and `docs/rallar-game-guide.md`.
- Operate a deployment: `docs/production-deployment.md`,
  `docs/environment-variables.md`, and
  `docs/rallar-troubleshooting-checklist.md`.
- Change the repo: `AGENTS.md` and the skill for the surface you are touching.
