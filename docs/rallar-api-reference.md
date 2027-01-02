# Rallar API Reference

This document describes the public facade APIs in:

- `packages/shared-web/browser/rallar.ts`
- `packages/shared-web/browser/rallar-data.ts`
- `packages/shared-server/rallar-system/middleware/create-rallar-middleware.ts`

It also references the server facade wrappers where they are the normal way to consume the middleware runtime.

## API-v1 Mutation Ownership

**AppInbox is mandatory for incoming database mutations.** Every HTTP and
WebSocket database mutation uses it, including client/group/topology,
authentication/session/ticket, CRDT append/admin, and mutating admin operations.
AppInbox owns the transaction and retry boundary; synchronous result waiting
never falls back to a direct mutation. The only other path is the transport
admission path: an ALM transport store that
`docs/app-inbox-direct-write-registry.md` holds as `approved`, under the
requirements of "The transport admission path" in
`.agents/skills/rallar-code-writing/references/convergent-service-writing.md`.

The `read` phase loads the repository decision surface outside the write
transaction. Only `compute` and `validate` are pure, and they produce computed
persistence data, not a plan. The service `write(transaction, computed)` applies
it: service write receives the transaction and never opens or retries one.
State, event, receipt, result, and final `APP_OUTBOX`/`WS_OUTBOX` rows commit
together; the final queue rows are written directly through
`PSqlResourceInboxRepository` in the same transaction. There is no intermediate
mutation outbox. Logical WebSocket audience resolution happens only after
commit; queue workers are then woken or poll.

Resource inbox permits 20 total processing attempts: 1, 2, 4, 8, and 16 ms for
attempts one through five, then increasing seconds capped at 30 seconds with
jitter. A separate best-effort fairness lane claims retries more than 30 seconds
overdue. Queue locks are coordination-only, not domain row/advisory/CRDT lock
precedent. Authoritative persisted and shared contracts use mandatory fields by
default.

**Request trace.** Every `/api/*` request may send `x-request-id`, a trace of 1 to
128 characters of `[A-Za-z0-9_-]`. The server validates it, mints a UUID when it is
absent or invalid, and echoes the trace in the `x-request-id` response header; a
WebSocket upgrade gets no echo. The browser mints one per request. The mutation
`requestId` in the path stays the idempotency key, while the trace names one
attempt, so a replay under another trace returns the original result. The AppInbox
command envelope carries the request's trace, and every row and publication the
command writes carries it too. The group and client mutation request bodies take no
`traceId`: a body trace is refused with `400` as an unknown field. The audit stamp
and the state event name the trace of the request whose command ran. The
`x-request-id` response header is observable to black-box recipes: the runner keeps
it among the response headers `expect.headers` compares. A recipe asserts a minted
echo with an `assert` step that `matches` the trace grammar and `notEquals` the
value it sent.

## Browser Rallar

Import one shared facade instance, or create a separate facade with its own connection state, defaults, and current room. Facades in one page still share the API base URL set by `configure(...)` and the stored auth session:

```ts
import { createRallarFacade, rallar } from '@shared-web/browser/rallar.ts';

const isolated = createRallarFacade();
```

### Defaults And Configuration

`configure(config)` sets the browser API base URL. It must be called before the facade connects.

```ts
rallar.configure({ apiBaseUrl: 'http://localhost:8080' });
```

`setDefaults(defaults)` stores facade defaults for scope, room, realtime, RTC, message payload size, operation policies, and diagnostics ports.

```ts
rallar.setDefaults({
    applicationId: 'game',
    workspaceId: 'default',
    room: { roomId: 'lobby' },
    realtime: { laneId: 'realtime', openTimeoutMs: 1000 },
    rtc: {
        waitTimeoutMs: 1000,
        connectOnWait: true,
        maxPeerConnections: 10,
        rttReportingDegreeLimit: 5
    },
    messages: { maxPayloadBytes: 64 * 1024 },
    operations: { timeoutMs: 5000, maxAttempts: 3 }
});
```

`defaults()` returns a clone of the current defaults or `undefined`.

`setup(input)` is the browser golden path. It calls `configure`, stores
defaults, then calls `start`. Unless overridden through `input.start`, it uses
`restoreSession: true`, `connect: true`, `refreshRooms: true`, and
`refreshPeople: false`.

```ts
const started = await rallar.setup({
    apiBaseUrl: 'http://localhost:8080',
    applicationId: 'game',
    workspaceId: 'default',
    rtc: { maxPeerConnections: 10, rttReportingDegreeLimit: 5 }
});
```

Route IDs used for rooms, topics, types, lanes, overlays, and peers must be routable Rallar IDs: already-trimmed strings of 1-128 characters using letters, numbers, `.`, `_`, `:`, or `-`. Room IDs are stable route IDs; display names remain human-readable text.

Browser sends validate caller input before enqueueing. Invalid caller input throws `RallarValidationError` with structured `.issues`; delivery and readiness outcomes arrive as values instead. `messages.*.send(...)` resolves to a `RallarMessageHandle` whose `lifecycle()` reports the delivery `state` and per-attempt outcomes such as `not-ready`, `no-targets`, or `unroutable` (with reason `no-route`), while room realtime sends resolve to results with statuses such as `not-ready` and `no-targets`.

```ts
import { isRallarValidationError } from '@shared/api/rallar-validation.ts';

try {
    await rallar.messages.ws.send({
        scope: 'room',
        roomId: 'lobby',
        topicId: 'room.chat',
        typeId: 'chat.message.v1',
        payload: { text: 'hello' }
    });
}
catch (error) {
    if (isRallarValidationError(error)) {
        console.warn(error.issues);
    }
}
```

User WebSocket topics must start with `app.` or `room.`. RTC topics only need to be route-safe.

Active RTC topology keeps the server graph degree limit at `5` by default. Browser room transitions may retain old inactive RTC peer connections up to `rtc.maxPeerConnections`, default `10`, so changing rooms can be smooth without increasing active graph degree. RTT heartbeat measurement is separately capped by `rtc.rttReportingDegreeLimit`, defaulting to the published overlay degree limit or `5` before an overlay arrives. These are connect-time settings; reconnect to apply changes after middleware exists.

### Lifecycle

`connect(options?)` initializes browser middleware and opens the websocket transport.

`start(options?)` is the higher-level startup API. It can restore a session, connect, and refresh room/people state.

```ts
await rallar.auth.login({ username: 'alice', password: 'secret' });

const started = await rallar.start({
    restoreSession: true,
    connect: true,
    refreshRooms: true,
    refreshPeople: true
});
```

`disconnect()` closes active middleware resources.

`status()` returns `'idle'`, `'connecting'`, or `'connected'`.

`isConnected()` returns whether the facade is connected.

`session()` returns the current stored `AuthSession`, if present.

`subscriptions()` creates a scope for grouping unsubscribe callbacks:

```ts
const scope = rallar.subscriptions();
scope.add(rallar.rooms.onChange((state) => renderRooms(state)));
scope.add(rallar.ws.onLifecycle((event) => console.log(event.kind)));

scope.unsubscribe();
```

`flow(policies?)` creates a `CommandsOrchestrator` for caller-owned command orchestration.

`advanced.middleware()` returns the initialized browser middleware. Use this only when the facade does not expose the lower-level operation you need.

### Auth

`auth.login(request, options?)` logs in, disconnects any existing or initializing middleware, ends the previously stored session and closes its data scopes, writes the new session locally, and emits a `login` auth change.

`auth.register(request, options?)` registers a user. Pass `adminSession` if the API requires an admin session.

`auth.registerAndLogin(request, options?)` registers and then logs in.

`auth.logout(options?)` clears the local session, disconnects, calls the logout API when a session exists, closes authenticated data scopes, purges the ended session's browser ALM rows, emits state and a `logout` auth change, and then rethrows the first cleanup failure, if any. `auth.login` over a stored session, and a `connect` whose stored session changed, purge the replaced session's rows the same way after the disconnect. A purge that fails never keeps the session from ending: it states each of that session's stores `failing` on the `storage` diagnostics port.

The logout API also ends the session's WebSocket on the server (D1141, [`docs/decisions/alm/d962-onwards.md`](decisions/alm/d962-onwards.md#d1141)). The API process that answered the logout closes the socket it holds for the session with close code `1000` and reason `auth-logout`; a client connected there receives the close and no `auth.session.logout` frame. A client whose socket is on another process of a cluster receives the `auth.session.logout` frame and then the same close, later: [the limits page](rallar-alm-limits.md#delivery-and-repeats) states the measured delay and what the socket still carries meanwhile. That process closes the socket whether or not it could write the frame, so a client waits for the close, not for the frame. The close is terminal: a client must not reconnect with that session, and a socket ticket issued before the logout is refused at the upgrade after it. The shared reconnect policy (`packages/shared/websocket/ws-client-reconnect.ts`) reads this close and ends reconnecting without requesting another socket.

`auth.restore()` reads the locally stored session.

`auth.isLoggedIn()` returns whether a stored session exists.

`auth.onChange(listener, options?)` subscribes to `RallarAuthState` changes; the reason is `current`, `login`, `logout`, `expired`, `unauthorized`, or `replaced`. A room guest whose seat has ended reads `expired`, whatever ended the seat, or `unauthorized` when another request was refused first; the guest of an event court reads neither while the session's own time lasts. A guest who left the room with `rooms.leave` reads `logout` (D1296).

```ts
await rallar.auth.registerAndLogin({
    username: 'alice',
    password: 'secret',
    displayName: 'Alice'
});
```

#### Passwords

Both are plain requests with the rate limits of sign-in, and the console's page `/password/` sends them for a player
([hosted accounts](hosted-accounts.md#help-a-player-who-forgot-their-password)). Send the same `:requestId` again when a
response is lost. Each answers `{ username, blocked, endedSessionCount }`; a blocked account takes the new password and
still no sign-in.

- `POST /api/auth/password/change/requests/:requestId` takes `{ currentPassword, newPassword }` with the session of the
  account. Every other session of the account ends; the one that asked goes on. A wrong current password is 403.
- `POST /api/auth/password/reset/requests/:requestId` takes `{ username, code, newPassword }` without a session, with a
  code from the administrator. Every session of the account ends. A code that does not work, for whatever reason, is
  403 with one message.

### Page Reload

`pageReload` tells a page that the platform moved under it. A page knows the build it was built from (`RALLAR_BUILD_ID` and `RALLAR_BUILD_COMMITTED_AT_EPOCH_MS`, stated in its HTML by each app's Vite build; a local build states none). Each connect's server clock reads the server's `build` from every `GET /api/time` and socket clock reply. When the server runs a build other than the page's and committed after it, the page is out of date. A build of `null` on either side, the same build, an earlier build, or a different build committed at the same time never counts. A clock reply without a `build`, or with one that is not a full lower-case commit id and a non-negative whole commit time, is refused as a reply with a bad time is. A page is out of date too once a page of another build reclaimed its ALM storage: its stores then refuse the database (a `health` of `failing` with cause `superseded` on the `storage` port, below), whatever either build is.

`pageReload.onSignal(listener)` returns an unsubscribe function. The listener receives a `RallarPageReloadSignal`, `{ reason: 'server-build-newer', pageBuild, serverBuild }`, for a server build committed after the last one signalled in this tab, or, when none was signalled yet, for any server build newer than the page's: the tab's `sessionStorage` remembers the last server build signalled, so a reload does not signal that build again. A page that reloads onto the same old bundle, as when the CDN still serves it, hears nothing more until the server runs a build committed later still; a new tab is signalled afresh. A tab duplicated from another copies its `sessionStorage`, so it is not a new tab, and same-origin frames of one tab share that memory. A tab whose `sessionStorage` cannot remember the signal, refusing to store it or to read it back, is never signalled: each reload onto the old bundle would signal it again, and an app reloading on the signal would not stop. `state()` still names it stale.

The listener receives `{ reason: 'storage-reclaimed', pageBuild }` (`pageBuild` is `null` for a local build) at the first store that states `superseded`, once per page build in a tab: the tab's `sessionStorage` remembers the page build it signalled, so a reload onto the same bundle is not signalled again. Two tabs on two bundles reclaim each other's database at every load ([upgrade rule](./rallar-alm-upgrade-rule.md#reclaiming-an-unreadable-browser-store)), so an app that reloaded on each such signal would not stop. A reload onto another bundle is signalled at its own first reclaim. A new tab is signalled afresh; a tab that cannot remember it is never signalled. The two reasons are remembered apart: each is signalled on its own rule, in the order it happens.

A page learns of a reclaim only when it next uses its storage: the reclaim closes the page's connection at once (`versionchange`), and a store meets the refusal at its next open, such as for a send or an inbound message. An idle page is not signalled until then.

Subscribe before `rallar.connect()`: the first signal can fire during the connect. A signal with no listener is not replayed, and a later subscriber hears no earlier signal; read `state()` instead.

`pageReload.state()` returns `RallarPageReloadState`, `{ stale }`: the signal that describes why the page is out of date now, or `null`. It stays set after the signal and after a reload onto the same bundle, so an app can ask whether it is still stale; a newer server build clears when the server runs a build that no longer counts, and reclaimed storage stays for the page's life. While both hold, it names the reclaimed storage. Its changes are not pushed: only `onSignal` notifies.

Messaging keeps running while the page is out of date. The app decides when to reload. Reload on the signal, never on `state()`: a page reloaded onto the same old bundle is still stale but not signalled again, so a reload on `state()` would not stop.

`startPageReloadAtSafePoint({ pageReload, reload, tabStorage })`, from `@shared-web/browser/page-reload/page-reload-at-safe-point.ts`, is the shared way to do it: it subscribes at once, holds the first signal of either reason, and calls `reload` once, at the first moment the app states a safe point. The app states its safe point with `reloadIfSafe(safe)` at every change of the state its check reads; until its first statement the page is not at one, and a page already at one when the signal arrives reloads at once. `stop()` ends the subscription, and a signal already held then never reloads. `tabStorage`, the tab's `sessionStorage`, carries a mark across the reload it starts, so `wasOpenedBySignal()` answers on the page that reload opens whether a signal reloaded it; the mark is cleared once read, so a reload by hand after it answers `false`, as does any page in a tab that refuses its storage. The first instance built on a page takes the mark, so an app that reads `wasOpenedBySignal()` builds it once, when the page starts. Known limit: a reload that is started but does not happen leaves the mark, so the tab's next load by hand reads as opened by a signal, once. `startDefaultPageReloadAtSafePoint(pageReload)` reloads with `window.location.reload()` and uses the tab's `sessionStorage`; start it where the page is composed, before `rallar.connect()`:

```ts
const pageReload = startDefaultPageReloadAtSafePoint(rallar.pageReload);
await rallar.connect();

// At each change of the state the check reads, such as in a React effect:
pageReload.reloadIfSafe(!matchIsRunning);

if (rallar.pageReload.state().stale) {
    showUpdateBanner();
}
```

The platform's own apps use it with one safe-point check each (D1116 Q6); a room's director reloads too between matches (D1116 Q7), and a match's result stays on screen until its player leaves it (D1116 Q8): AR Eye Hunter while no match is active and no match result or cancelled tournament match is shown, which ends when its player returns to the tournament bracket or leaves the arena (`isArenaReloadSafePoint`), and at its player's "Play again", before the confirmation is sent, since the next match starts from the result with no break, where the room's director first hands the room by director succession to a player page that answers that it holds the finished match, offering again each second until a player answers, and reloads only once that player directs it, or confirms on its build when it keeps the room, its hand-over fails or another session has taken the room (D1116 Q9, Q10; `handOverArenaDirector`); a page that becomes an AR Eye room's director by any path asks its players for the room's arena before it publishes one, takes the one at the highest arena revision when it is ahead of its own, publishes after at most 5 s, and judges the rematch commands, hits, pickups and match starts that reached it meanwhile against that arena only then (`ArenaDirectorStateRecovery`), and other pages replace a director that left the room's presence or whose heartbeat stayed stale one heartbeat TTL more while their own socket is open, backing off attempts that fail; Relic Hunters outside an expedition, in its lobby, or once this hunter's plan for the round is submitted, a rematch's first round included (`isRelicReloadSafePoint`); neither of these two while its page is disconnected or returning, since a reload takes the connection from another tab; Grumpy Town outside a room, or in a settled lobby, the one a rematch opens included, where its director waits while a write of the guest round clock is in flight or the clock names the lobby's own match (`isTownMatchReloadSafePoint`); Dropworks at the first showing of the attempt its host opens after a finished round, since a workshop has no lobby, or when the seat cannot join the room's workshop version and asks its player to reload; the black-box operator page while no sign-in, sign-out, bootstrap or recipe is in flight, no command's Rallar connection is held, no finished run or command is shown, and the page never joined a run (`isOperatorReloadSafePoint`). A moment that a check does not hold, such as AR Eye's "Play again" or Dropworks' next attempt, reloads a signalled page with `reloadIfSignalled()`, which answers whether it did; `isSignalled()` answers whether the page holds a signal it has not reloaded on, for a moment that does work before it reloads. A React app states its check with `usePageReloadAtSafePoint(pageReload, safe)` from `@shared-react/page-reload/use-page-reload-at-safe-point.ts`. Black-box agent pages and headless agents never reload by themselves: they hold their run's progress in memory, so each records the signal in the run's evidence as the diagnostic `rallar.browser.page_reload.signal`, a page already stale when its agent runtime starts once from `state()`, and stays on its build until the run ends.

### Returning After Suspension

The platform disconnects a page as soon as it is hidden, frozen or left, and when it is offline for so long that its server clock can no longer be calibrated or that it gives up reconnecting its socket. It also disconnects a page whose open socket is too slow to use (see [WebSocket Status And Readiness](#websocket-status-and-readiness)). A device clock that jumps forward by about 1.5 s or more looks like a device that slept and ends the connection too. A connected app hears one `disconnected` event whose reason starts with `server-clock-ended:`, or is `reconnect-exhausted` when it gave up. A page that was hidden, frozen or left is out of its rooms: the first operation after the return connects the page, but outside its room, and a room send made then is lost. A page that stayed visible gets its rooms back on its next connection.

`startRejoinAfterSuspension({ ws, suspended, rejoin, failed })`, from `@shared-web/browser/connection/server-clock/rejoin-after-suspension.ts`, is the shared way back, which an app chooses to use. It returns `{ resume, stop }`.

- **`suspended()`** is called at once when the page is disconnected this way, and by `resume()`. The app stops sending until `rejoin` resolves.
- **`rejoin(signal)`** is called once the page is both visible and online. It must connect and enter the page's room, and reject when it could not. If the room is gone, the app shows that and resolves. The signal aborts when the attempt no longer counts, because another tab took the connection, the page was suspended again, 30 seconds passed, or `stop()` was called. The next attempt can start while an aborted one still runs, so the aborted one must change nothing more.
- **After a 429** the next attempt waits at least as long as its `Retry-After` states, plus a random part, so that pages refused together do not return together. A page suspended again meanwhile still waits; `resume()` does not: it starts afresh. An app that throws its own error passes the refusal on as that error's `cause`; `RallarRoomEntry.Failure` has it as `cause`.
- **`failed(error)`** is called with the last failure once a visible, online page has tried for 15 minutes, with waits of 0.5 s doubling to 8 s between attempts, each at random down to half of that, or at once after an `ApiHttpError` of 401, 403 or 404. Nothing more is attempted; offer the player a button that calls `resume()`. The 15 minutes and the short waits start again when the page is shown or comes online. A browser also reports online when no server can be reached, so an outage is waited out until then.

A page hidden while it connects for the first time fails that connect and hears no `disconnected` event. An app that wants the same way back calls `resume()` when a connect failed and the page was hidden meanwhile.

Call `stop()` before the app disconnects or signs out by itself: a suspended page is already disconnected, so `rallar.disconnect()` then delivers no event, and the page would connect again when it is shown.

It never acts on `connection-replaced`. Only the player may take the connection back from another tab: two visible tabs that each reconnect by themselves would take it from each other in turns. Show that ending with a button that calls `resume()`.

```ts
const wayBack = startRejoinAfterSuspension({
    ws: rallar.ws,
    suspended: () => showStatus('Rejoining...'),
    rejoin: async (signal) => {
        await rallar.connect();
        signal.throwIfAborted();
        await rallar.rooms.join(roomRef);
        if (!signal.aborted) {
            showStatus('Connected');
        }
    },
    failed: (error) => showReconnectButton(error.message)
});
```

### Rooms

`rooms.state()` returns the current derived room state.

`rooms.list()` returns room summaries.

`rooms.refresh(input?)` fetches complete current room and client snapshot
collections from the API and updates local caches. A room session's
`refresh()` performs one group point read for that exact `roomRef`, without a
revision-floor query, followed by that room's topology read-through, and
updates only that room; a `404` drops the unchanged cached room before the
error is rethrown.

`rooms.create(input)` creates a group/room, joins it, and makes it current.
`input` can be a display name string or an object. It does not leave the
previous current room, so use it when multi-room membership is intentional.
Object input can include `groupId`, `displayName`, `description`, `joinMode`,
`directoryListing`, `maxMembers`, `maxSpectators`, `maxSessionsPerMember`, `metadata`, `expiresAtEpochMs`,
`purgeAfterEpochMs`, and `lifecyclePolicy`. `purgeAfterEpochMs` must be in the future; from then on the
room is not found, its data is deleted, and its `groupId` cannot be used again. A `displayName` holds at most 256 characters, a
`description` 4,096, and a `groupId` or a `slug` given in an update 128. `joinMode` is one of `open`,
`invite-only`, or `code`. `lifecyclePolicy` is the sparse `GroupLifecyclePolicyInput`
described in `docs/rallar-group-formation-architecture.md`; omitting it creates the
group with the `optimistic` preset, exactly as before.

`rooms.createAndSwitch(input)` creates a group/room, makes it current, and then
leaves the previous current room when it is different. It accepts the same input
shape as `rooms.create(...)` and is the preferred browser-app helper for "new
arena, leave the old arena" flows.

`rooms.join(roomIdOrRef, options?)` joins a room. By default it leaves the current room if different. `rooms.join({ roomId })` and `rooms.join({ roomRef })` are also supported; if both are present, `roomId` must match `roomRef.groupId`. Pass `joinCode` for code-protected groups. Invite-only membership uses `rooms.acceptInvite(...)`; the `inviteToken` option is reserved for token-verifier invite flows and is not accepted as standalone admission proof. Use `leaveCurrent: false` when the browser should stay in the previous room too.

`rooms.watch(roomIdOrRef, options?)` uses the same admission and presence workflow with
`participation: 'spectator'`. `rooms.join(..., { participation: 'player' })` explicitly requests
player admission. Omitted participation preserves an active member's role; a new or reactivated
membership defaults to player. Failed promotion preserves the active spectator membership.

`maxSpectators` is an integer from 0 through 64 on room creation and update. Zero or absent policy
disables spectator admission; the reserved metadata field is `rallarSpectatorCapacity`.
`maxMembers` bounds active players, while canonical membership counts include all active roles. Room
creation and update cap `maxMembers` at 1,024; a scheduled room keeps its stricter cap of 64.
Directory entries expose `playerCount`, `onlinePlayerCount`, `spectatorCount`, and `maxSpectators`;
`isFull` describes player capacity. Owners and admins cannot use Watch to silently drop governance.

`RallarRoomEntry.Destination.participation` is `player`, `spectator`, or `preserve`. Room links
without this field mean preserve. After admission, stored destinations discard the code and use
preserve so reload does not undo a later role change.

`rooms.quickJoin(input?)` admits the caller to an eligible existing open room. Selection accepts
`kind`, `q`, and `includeEmpty`; omitted fields mean any kind, no name filter, and exclude empty.
The input also accepts scoped operation options and `leaveCurrent`. The result is
`{ status: 'joined', snapshot }` after presence and current-room switching, or
`{ status: 'unavailable' }` with the current room preserved. Selection ranks distinct online
players descending, then group ID ascending, and reuses normal capacity and lifecycle admission.
No room, pending approval request, or application activity participant is created.

The REST command is `POST /api/state/apps/:applicationId/workspaces/:workspaceId/groups/quick-join/requests/:requestId`.
Matching request-ID replay returns the stored joined or unavailable result; conflicting reuse
returns 409. Browser HTTP retries retain one command identity and never reselect after admission.
If presence or adoption fails after admission, `RallarQuickJoinPartialFailureError` carries
`joinedRoom` and `cause`; recover that admitted room explicitly. Leaving the previous room can
raise `RallarRoomSwitchPartialFailureError` with `operation: 'quick-join'` while the new room remains current.

`rooms.enter(roomIdOrRef, options?)` joins a room and returns a
`RallarRoomSession` bound to that room.

`rooms.session(room?)` returns a `RallarRoomSession` for an explicit room, the
default room, or the current room without joining.

`RallarRoomSession` exposes `roomId`, `roomRef`, `snapshot()`, `summary()`,
`leave()`, `refresh()`, `message(...)`, `realtime(...)`, `topicRole(topicId)`,
and `formation`. `topicRole(topicId)` is the signed-in principal's effective
`RallarRoomTopicRole` on a granted topic in the room's cached snapshot:
`publisher`, `subscriber`, `publisher-subscriber`, or `none` with no snapshot
cached, when signed out, or without a grant. Each `RallarRoomMember` carries
`topicGrants`, `{ [topicId]: { publish, subscribe, role } }` for the topics of
its publication grant (`{}` without one), effective as the server decides: a
member that is not active holds nothing and a spectator never publishes.

`rooms.formation(room?)` returns a `RallarRoomFormation` bound to an explicit room, the default
room, or the current room; `RallarRoomSession` exposes the same handle as `formation`. It carries
the eight application-facing formation commands of the group lifecycle
(`docs/rallar-group-formation-architecture.md`): `plan()`, `connect(options?)`, `activate()`,
`reconfigure({ landing? })`, `pause()`, `resume()`, `reset()` and `start()`. Each resolves to the
receipt `GroupSnapshot` once the transition committed; planning, publication and RTC readiness stay
asynchronous. `connect()` names the room's current planned layout and the cached formation epoch;
pass `layout` to name a specific `GroupLayoutIdentity`. When the planned slot is empty, or holds a
layout published past the cached snapshot, `connect()` refreshes the room once (the point read and
the topology read-through) before it posts. It throws a `RallarValidationError` without sending a
lifecycle request when that leaves nothing to name: issue `no-planned-layout` when the read-through
completed and nothing is published, `session-not-present` when the room does not count this session
as present (the read-through fills the slot only for present sessions, so pass `layout`), and
`planned-layout-read-failed` when the read-through did not complete.

A plan covers the sessions the room's `activeSessions` lists when its layout is computed, after
`plan()` resolves, not the room's members. A session's presence answer commits before the room's
summary lists it, so before `plan()` a manager waits for every player with
`rooms.waitForPresence(room, { expect })`, which counts `activeSessions`; the member list says
nothing about presence, and a join waits only for the caller's own session. `connect()` dials the
layout it names as it is, so a player the room lists after that layout was computed has no edge in
it. Under `commanded` replanning (the `match` preset) the room then activates without that player
and stays that way: `readView()` reports `layoutStale: true` and
`remediation: 'awaiting-application'`. The repair is `reconfigure()`, then
`waitForLayout({ after: receipt.causalRevision })` and `connect({ layout })`. A hold-landing
`reconfigure()` advances the formation epoch, which elects the manager again, so `connect` from the
page that sent it can be refused `forbidden-role`; the principal `readView()` names in
`managerPrincipalIds` connects. That hand-over is the code's path; no probe has run it. The contract
is ruled in D1100
([`docs/decisions/alm/d962-onwards.md`](decisions/alm/d962-onwards.md#d1100)).

`formation.status()` is the free, in-memory view: stage, epoch, attempt count, transport state,
which layout roles the browser dials, the accepted and planned layouts it holds, and the pushed
activation condition. Commands reject with `ApiHttpError`; `toRoomFormationDenial(error)`
returns `undefined` for any other error, maps the local `no-planned-layout` refusal to the
`group-connect-no-planned-layout` layout denial, and classifies a rejection as
`{ kind: 'policy', code, message }` for any policy reason code or
`{ kind: 'layout', code, message }` for `group-connect-stale-epoch`, `group-connect-no-planned-layout` and
`group-connect-planned-layout-superseded`, the three typed `409` conflicts of `connect`. Before it
rethrows one, `connect()` reads the room through on a stale epoch and forgets a refused layout, so
waiting for the layout the slot holds and connecting exactly that recovers from all three.

`formation.waitForLayout(options?)` is the explicit wait for a published layout: it observes the
browser's planned and accepted layout slots and resolves `ready` with the layout, or `timeout`,
`aborted` or `not-found`. `role` selects the slot (`planned` by default). `after` is a causal
revision fence, typically a receipt's `causalRevision`: only a layout published at or after it
satisfies the wait, and an incomparable one never does. After `plan` the unfenced form is right;
after `reconfigure` pass the receipt's revision, because the planned slot may still hold the
candidate the reconfigure superseded. `formation.waitForStage(stage | stages, options?)` and
`formation.waitForCondition(condition | conditions, options?)` resolve from the pushed group
snapshot. The waits take `timeoutMs` and `signal`, wake only on changes naming the bound room, and
report what they find at the deadline: a stage or layout that landed without a notification is
still `ready`. `not-found` means this browser has never held the room's snapshot; a snapshot that
expired from the cache keeps the wait going, and a room removed mid-wait ends as `timeout` with
`formation` undefined. `formation.onChange(listener, options?)` emits the status on every
observable change of the snapshot or either layout slot; a room leaving the cache emits nothing
here, because a status cannot represent absence, and is observed through `rooms.onChange`.
`formation.onLayout(listener)` emits `layoutPlanned`, `layoutAccepted` and `layoutRemoved` events
as the differences between consecutive statuses: a bootstrap or tombstoned slot is no layout, a
layout that appears and disappears before the browser observes it raises no event, and
`layoutAccepted` fires once the accepted slot and the snapshot name the same layout.
`formation.readView(options?)` fetches the server's `GroupFormationView` (readiness, managers,
`layoutStale`, `pending`, `heldReshape`, `pendingPresenceSummaryWorkCount`, the attempt budget, both status axes,
the coverage basis and the group's `causalRevision` that `layoutStale` and `condition` were derived at) and decodes
it against the bound room, rejecting a body that is malformed or names another group. `pending`
reports any queued group-revision replan of the group: the coalesced head, a replan parked behind a
settled head, an explicit reconfigure or a topology-config write. Its `dueAtEpochMs` is the earliest
due coalesced row's (not a bound on when the room settles). `dueAtEpochMs` and `generation` are
`null` for a per-command replan and a head that no longer decodes; `generation` is the reported
row's own coalescing count, so it is not comparable across reads. RTT-refresh work is not reported,
and neither is a row other than the head that does not decode. `heldReshape` is `null` unless the
room is `active` and its reshape gate holds a reshape. It then carries the `wantedReasons`
(`kind-change`, `leader-rooting`) and `opensAtEpochMs`, the instant the gate opens. The reshape
follows at the next work that plans the room, so the instant can lie in the past: briefly where the
policy plans automatically, and until the next command in a `commanded` room.
`pendingPresenceSummaryWorkCount` counts the group's presence-summary work rows the queue will still
attempt (waiting, in a retry's backoff or executing), read after the snapshot `causalRevision` names:
`0` means no presence-summary work of a write up to that revision is still queued, though the deltas
that work wrote may still be in delivery. A row that exhausted its
attempts or expired is not counted. Readiness
for application traffic stays `rtc.waitForRoom(...)` and `realtime.room().wait()`, which follow
the accepted layout only.

`rooms.leave(input?)` leaves a room. It can use explicit `roomId`, `roomRef`, the default room, or the current room.
A guest's session is good for its one room, so leaving that room signs the guest out; the guest of an event court stays signed in (D1296).
Both `rooms.leave(...)` and a bound room session's `leave(...)` return the authoritative leave snapshot,
or `undefined` when no room is selected or the self-leave write is denied with `member-banned` or
`member-removed` (HTTP 403). Those exact denials complete local departure without altering the server's
revocation or inventing a snapshot. Other failures still reject. A successful destination entry is
not reported as failed merely because the previous room preserved its ban. Explicit departure also
prevents stale cached presence from reselecting that room; a new successful entry selects it anew.

A session that relays for others in its accepted RTC layout (two of its neighbours are not neighbours of each other, so
frames between them pass it; a full mesh member relays nothing) drains before it leaves: it
writes the drain, waits until its room snapshot shows it draining and then names an accepted layout planned after the
drain (from a presence revision at or past the first one that showed the mark), keeps relaying for the forwarding half
of the replaced-layout overlap, and only then writes its departure, so `rooms.leave` resolves about half the overlap
after the room's re-plan. The drain's own answer can precede the presence summary that shows the mark, so the room's
later snapshot may be the first to show it. A refused or failed drain leaves at once, and so does an answer without the
mark that names an accepted layout other than the one the session holds: the server judged the drain by that newer
layout, so no mark will come. A mark or promotion not seen within 5 s of the drain's answer
(`RELAY_DRAIN_PROMOTION_CAP_MS`) leaves then. A session the layout forwards nothing through leaves at once.
At the default overlap the leave of a session that relays takes about 8 s, any other about 0.2 s.

A message sent just before the leave can still be on its way when the room learns of the leave, and a page that gets it
after that refuses it. To be sure the last messages arrive, send them with a receipt, wait with
`handle.wait({ until: ['acknowledged'] })`, check that they read `acknowledged`, and then call `rooms.leave`. The
[limits page](rallar-alm-limits.md) states two rare exceptions.

An abort of the operation ends the drain, not the leave: the departure (the presence disconnect, then the membership
leave) is still written, outside the aborted signal and with the operation's own retry and timeout, the room is
forgotten locally, and `rooms.leave` then rejects with the abort's reason. A departure that fails after a drain (a 5xx
or a network failure) rejects the leave and leaves the session marked draining, so the room keeps it out of its
layouts, until the app retries the leave, the page reconnects with a new presence generation, or the presence lease
ends.

A room switch waits for that drain. `rooms.join(...)` and `rooms.create(...)` enter the new room first and then leave
the current one, so for a relay they resolve only once its drain and departure have finished, about 6 to 9 s at the
default overlap, and the room-change queue waits with them. A switch aborted during that drain still departs the
previous room and then rejects with the abort's reason; only a leave that failed rejects with
`RallarRoomSwitchPartialFailureError` naming the previous room.

A bound room session's `refresh()` also clears the matching active selection when the server explicitly
reports `member-banned` or `member-removed`, then rejects with that policy error. It evicts only the
snapshot observed when that read began; a newer observation or replacement authentication session
is preserved. Network failures and unrelated access errors do not imply revocation.

`rooms.update(input)` updates owner/admin-controlled room fields, including
display metadata, `joinMode`, `directoryListing`, and capacity limits.

`directoryListing` is `listed` or `unlisted`. Create and update store it in
`Group.metadata.rallarDirectoryListing`; omission at creation uses that metadata value or the
listed default, while omission at update preserves the stored setting. An explicit create intent
overrides the metadata value. Generic metadata replacement and `updateMetadata` preserve the current
listing key: use `rooms.update({ roomRef, directoryListing })` to change discovery policy.
Malformed present settings are rejected on writes and hidden by discovery if encountered in storage.

Open unlisted rooms are absent from `rooms.directory()` and Quick Join. Anyone with a scoped reference
can still request entry; capacity, lifecycle, bans, and normal admission apply. Hiding retains
membership and presence. Code/invite-only rooms stay hidden even when their listing is `listed`.
The next directory revalidation removes a hidden entry; this setting adds no push or polling.
Matching mutation request-ID replay returns its original durable result without another event;
changed reuse conflicts, and concurrent metadata changes are retained after optimistic retry.

`rooms.updateMetadata(room, patch, options?)` merges `patch` into the room's
current metadata, owner/admin-only: a key whose patch value is `null` is
removed, and any other value replaces the key's value, except the reserved listing key described above.

`rooms.archive(room, options?)` marks a room archived through the group update
policy. Archived groups reject joins, presence, room messaging, invites, and
member governance mutations. Members may still read an archived room.

`rooms.delete(room, options?)` marks a room deleted through the group update
policy. Deleted groups are treated as non-active by group policy.

Archiving or deleting a room, or closing its event, sends every active member a notice over their connection. On it a page
reads that room again if it entered it (see `rooms.onPresenceRestore`), and so does each `rooms.watchAccess` of that room.
When notices may have been lost, a page reads every room it entered again.

`rooms.watchAccess(room, listener, options?)` tells whether the player still has access to one room, entered or not. It
returns a function that stops it; `options.signal` does too. It reads the room at the start, on a notice, and after the
page or its connection comes back, and not periodically. The listener gets a `status`:

- `current`: the server let the player read the room, and the room is active.
- `stale`: not known: before the first answer, from a notice until the next answer, while the page is hidden or offline,
  and while a failed read is repeated.
- `denied`: access is lost, with a `reason`. `banned` and `removed` are the server's refusals of this player.
  `unavailable` is any other loss, such as a room that is archived, deleted or gone.

`rooms.invite(room, principalId, options?)` creates an invited member record for
another principal. `rooms.acceptInvite(room, options?)` lets the invited
principal activate that membership.

`rooms.removeMember(room, principalId, options?)`,
`rooms.banMember(room, principalId, options?)`,
`rooms.unbanMember(room, principalId, options?)`,
`rooms.setMemberRole({ room, principalId, role, options? })`, and
`rooms.transferOwnership(room, principalId, options?)` are the browser-safe
membership governance workflows. `rooms.grantTopic({ room, principalId,
options? }, topicId, { publish, subscribe })` adds publication permissions on
one granted topic and `rooms.revokeTopic({ room, principalId, options? },
topicId, { publish, subscribe })` removes the ones that are `true` and keeps the
other, so taking back the right to send leaves the member receiving; each
answers the written `GroupSnapshot` (see Group Policy And State Routes below).
They call server-side policy endpoints instead of exposing raw membership mutation. The legacy self-upsert route remains
limited to self `active` or `left` transitions and ignores role changes.

When a member is removed or banned, every other page closes its peer connection to that member as soon as
its room snapshot shows it. A member that drops, reloads or leaves keeps its connection for the 15-second
grace, so a short absence costs no new connection. When the member's page is also present in another
room the pages share, the connection stays for that room: `realtime.room(...)` listeners of the room it was
removed from get no more of its data, while media, `realtime.onJson(...)`, `realtime.onBinary(...)`, targeted
channels and call channels, which belong to the connection and not to a room, go on. A listener given to two
`realtime.room(...)` channels is called once by each.

`rooms.waitForPresence(room, options?)` waits for active room sessions to match
a readiness expectation. Expectations can be `{ min, max? }`, `{ exact }`, or
`{ sessionIds, allowExtras? }`; the default is `{ min: 1 }`. The result includes
the active session IDs, missing/extra IDs, observed/expected counts, and statuses
such as `ready`, `partial`, `empty`, `timeout`, `over-capacity`, `aborted`, and
`not-found`. A formation `plan()` lays out these same sessions, so a manager waits here, not on the
member list, before it plans.

A session's room presence follows its socket. When the server that holds a
session's socket is lost, a surviving server finds the loss and enqueues the
session's close on the first eligible poll. The configured detection window is
the holder lease plus the lapse margin and one poll interval (120 + 1 + 5 = 126 s
by default). A stalled database or a locked renewal can delay confirmation.
The close then runs at room-cleanup
throughput: the session leaves every room's active sessions with
`disconnectReason: 'server-lost'`, and a send admitted afterwards does not
expect it. A session whose page reconnects through another server in time keeps
its presence on its new socket. A server that was only slow, suspended past its
liveness lease, is treated as lost: its sessions leave presence in the same way,
and the server closes its own sockets with `1012`
(`rtc-topology-delivery-lease-lost`) when it runs again; the page reconnects,
to whichever server its configured address reaches, and restores its
presence. A server that stops in order closes its sessions 20 s later: a page that
reconnects before that stays present throughout, and a player who does not come
back leaves the room then. With one server, its
replacement closes the old sessions once the old lease has lapsed. A connect
the lost server accepted but never upgraded ends after detection plus the time to
run one close. Room presence declared without a socket ends by the lease its client
named, 24 h when it named none and never later than that. See "WebSocket connection holders" in
`packages/shared-server/docs/persistence-and-replay.md` for the bound's parts
and the stated limits.

`rooms.current()` returns the current room snapshot.

After a dropped connection the page keeps naming its selected room while it returns to
it, so an app does not hear "no room" and then the same room again (D1200,
[`docs/decisions/alm/d962-onwards.md`](decisions/alm/d962-onwards.md#d1200)). This page's own session
is missing from the snapshot meanwhile: `rooms.current()` says which room the player is
in, and `rooms.onPresenceRestore` whether the page is back in it. While the return keeps
failing (`retrying`) the room stays named. It is no longer named as soon as the page knows that the
player left or was removed, that the room is archived or deleted, that the server refused the return
(a 403 or 404: `ended` for the room itself, `failed` for the presence write), or that the session
signed out. `rooms.current()` is then empty, or, unless the refused room is still to be returned to,
another room this page is present in. A page that stays connected learns of a removal, an archive or a
deletion from a notice of the server, on which it reads the room again. After `failed` the room is
named again once a later return succeeds or the player enters it again. A return that `failed` for
another reason, such as a reply the page could not read, leaves the room named.

After a leave that failed, the room is no longer named once a snapshot shows this page's presence gone,
whatever ended it, until the page is back in the room.

A page that hears nothing of the room for 60 s drops its snapshot, and `rooms.current()` is then empty too;
`rooms.onChange` reports that only with the next change. `rooms.state().shownRoom` still holds the room: it is
`currentRoom`, or the last snapshot the page knew of it until the server answers or one of the ends above comes
(D1363, [`docs/decisions/alm/d962-onwards.md`](decisions/alm/d962-onwards.md#d1363)), so its member list can be old.
Read `shownRoom` where the app shows the room, and where it resets what it shows because the room is gone. It is
for display only: whatever sends, accepts, appoints or changes reads `currentRoom`, which the page's rights in the
room end with.

`rooms.onChange(listener, options?)` subscribes to derived room state.

`rooms.onPresenceRestore(listener)` hears how each restore of this page's presence
ends after its socket was replaced or its presence expired, once per room and
outcome: `{ roomRef, status, error }`. `restored`: the page is in the room again.
`retrying`: a failure that may pass, tried again with a bounded backoff. `failed`:
a failure that asking again at once would not change, such as a refused presence
write. It is tried again when the socket is next replaced and, with
a `groupPresence` policy, after the same backoff on this one; join the room to try
sooner.
`ended`: the room no longer lists this member, or is gone, and the page does not
return to it. A page that stays connected hears `ended` too: when the server says that the
player's access to a room changed, the page reads that room again, and reports only this
outcome. While that read fails, the room stays named: a failure that may pass is tried again
with the same backoff, an answer the page cannot use at most three times more, and a rejected
session (401) not at all. The notice of the player's own join costs one such read.
`error` is set for `retrying` and `failed`. Each room to return to costs about
four to nine requests, so at the default 300 state requests a minute a page in
about 50 rooms meets `429` and finishes through the retries.

`rooms.onEvent(listener, options?)` subscribes to group state-sync events received over WS.

`rooms.listEvents(input)` lists persisted group events.

`rooms.listEventPage(input)` returns a paged event response with cursor metadata.

`rooms.replayEvents(input, listener?)` fetches pages of persisted room events, dedupes events already seen by the facade, and optionally feeds the events to a listener.

Room switching is best effort after a new room is successfully joined or
created. If joining/creating succeeds but leaving the previous room fails,
`rooms.join(...)` and `rooms.createAndSwitch(...)` reject with
`RallarRoomSwitchPartialFailureError`. The error includes `operation`,
`joinedRoom`, `previousRoomRef`, and `leaveError` so the app can recover while
knowing that the new room is now current.

```ts
interface RoomChatPayload {
    readonly text: string;
}

interface RoomMotionPayload {
    readonly x: number;
    readonly y: number;
}

const created = await rallar.rooms.createAndSwitch({
    displayName: 'Lobby',
    scope: { applicationId: 'game', workspaceId: 'default' }
});

const room = rallar.rooms.session(created.group);
const chat = room.message<RoomChatPayload>('chat');
const motion = room.realtime<RoomMotionPayload>('motion');

const presence = await rallar.rooms.waitForPresence(created.group, {
    expect: { min: 2, max: 8 },
    timeoutMs: 2000
});

rallar.rooms.onEvent((event) => {
    if (event.eventType === 'member-joined') {
        console.log('Room membership changed');
    }
});
```

### Group Policy And State Routes

Group admission, lifecycle, capacity, membership governance, read visibility,
and room-message authorization decisions live server-side. The pure policy layer
returns `GroupPolicyResult`, and denial responses surface stable
`GROUP_POLICY_REASON_CODES`.

Membership, capacity, and governance denials: `group-policy-denied`,
`group-invite-required`, `group-code-required`, `group-code-invalid`,
`group-invite-expired`, `group-archived`, `group-deleted`,
`group-not-active`, `group-full`, `member-session-limit-reached`,
`member-not-active`, `member-removed`, `member-banned`, `forbidden-role`,
and `last-owner`.

Formation-lifecycle denials, raised by the policy layer described in
`docs/rallar-group-formation-architecture.md`: `lifecycle-transition-invalid`
(the command is not legal from the group's current stage),
`lifecycle-manager-unavailable` (the policy names managers and the group
currently resolves none), `formation-attempts-exhausted` (the attempt budget
bounded this series, so `start` is denied until an explicit `reset`),
`group-admission-closed`, `group-admission-deadline-passed`,
`group-admission-capacity-reached` (the three admission windows), and
`group-data-blocked-until-active` (the pre-activation data gate, which denies
over WS only and reaches no HTTP response).

Publication-grant denials: `capacity` (a grant that would hold a 65th topic for
one principal; the denial details carry `limit: 'topics-per-principal'` and
`max: 64`).

Topic-subscription denials, each refusing a subscribe for the asserting session:
`no-subscribe-grant` (the principal holds no effective subscribe on the topic),
`stale-generation` (the asserted connection generation is not the session's
live one), and `no-live-session` (the session has no live client-state row).

REST errors keep two shapes. Read routes answer `{ error }` and may also include
`code`, `message`, and `details`. Mutation routes, including every policy
workflow route below, answer the canonical `ApiMutationFailure` body
(`type`, `version`, `code`, `status`, `message`, `issues`, `denial`, `retry`),
which has no `error` field and carries policy details under `denial.details`.
Browser workflows preserve both on `ApiHttpError` (`mutationFailure`, and
`policyError` for the read shape), so apps can branch on stable policy reason
codes without string matching.

Client and group point reads support optional convergence floors:

- `readStateClientSnapshot(principalId, scope, { minStateRevision? })` returns
  `{ snapshot, source, stateRevision }`.
- `readStateGroupSnapshot(groupId, scope, { minCausalRevision? })` returns
  `{ snapshot, source, groupRevision, presenceRevision }`.
- `findStateGroup(...)` remains the body-only compatibility wrapper and returns
  `Promise<GroupSnapshot>`.

Floors are non-negative safe integers. Group callers provide both components
through `minCausalRevision`; the REST query sends both `minGroupRevision` and
`minPresenceRevision`. Malformed or partial floors return `400`. An authorized
durable snapshot that does not satisfy the requested floor returns `409` with
code `state-revision-floor-not-satisfied`; this is distinct from an
infrastructure `503`.

A point read without a floor observes durable state. An eligible floor-bearing
read may be served from a process cache. Successful responses include
`Cache-Control: no-store`, `rallar-state-source`, and the applicable
`rallar-state-revision` or `rallar-group-revision` plus
`rallar-presence-revision` headers. The browser readers validate the
authoritative body, requested identity, required headers, and header/body
revision agreement before returning.

`setBrowserStateReadDiagnosticsSink(...)` installs an optional browser sink for
bounded point, heartbeat, collection, topology read-through, reopen-resync, and
delta-apply outcomes. Events expose only the event name, feature, operation,
result, source when known, and duration. Do not add application,
workspace, principal, group, session, or request identifiers as metric labels.

The group state routes for the policy workflows are listed below. Each takes the
mutation request id only as the trailing `/requests/{requestId}` path segment
(20–128 characters of `[A-Za-z0-9_-]`); an `Idempotency-Key` header or a body
`requestId` is rejected with `400`.

- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/join/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/invites/accept/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/join-code/rotate/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/invites/{principalId}/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/invites/{principalId}/revoke/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/admissions/{principalId}/grant/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/admissions/{principalId}/decline/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/members/{principalId}/remove/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/members/{principalId}/ban/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/members/{principalId}/unban/requests/{requestId}`
- `PUT /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/members/{principalId}/role/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/owner/transfer/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/publication-grants/{principalId}/grant/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/publication-grants/{principalId}/revoke/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/sessions/{sessionId}/subscribe/requests/{requestId}`
- `POST /api/state/apps/{applicationId}/workspaces/{workspaceId}/groups/{groupId}/sessions/{sessionId}/unsubscribe/requests/{requestId}`

Publication grants decide who publishes on, and who receives, a granted room
topic: one whose id starts with `room.granted.`, which needs no server
configuration, or one declared `participation: 'granted'` (see
`ws.defineTopic` under Server Application). A grant is exact: one group, one
principal, one `app.*` or `room.*` topic, never a wildcard or a role. The grant and
revoke bodies are `{ topicId, publish, subscribe, reason? }`: `topicId` is one
exact user topic (`app.` or `room.` followed by letters, digits, `.`, `_`, `:`
or `-`, at most 128 characters, never `rallar.*`), at least one permission is
`true`, and any other key, a body `requestId` included, is a `400` before
enqueue. The actor is the authenticated session. A grant adds the named
permissions and a revoke removes them; a topic left with neither leaves the
principal's row, and a row left with no topic is deleted. A command that changes
nothing is a no-op: the same snapshot, no event and no version bump. Only an
active owner or admin grants or revokes, an admin to a regular member only;
an owner may grant itself. The target must be an active member
(`member-not-active`), a spectator may be granted `subscribe` but never
`publish` (`forbidden-role`), the group must be active, and a principal holds at
most 64 topics (`capacity`). Both routes answer `200` with the written
`GroupSnapshot`; a reused `requestId` with a changed body is `409`.

`GroupSnapshot.publicationGrants` lists one row per principal holding a grant,
`{ applicationId, workspaceId, groupId, principalId, topics, updated }`, in
`principalId` order, where `topics` maps each topic id to
`{ publish, subscribe }`; a principal without a row holds no grant. A grant or
revoke bumps `snapshotVersion` only, never `rosterVersion`, and writes one
`publication-grant-changed` event whose payload is
`{ principalId, topicId, permissions: { publish, subscribe } }`, the resulting
permissions. The group-state delta carries `publicationGrants`, the rows of the
principals its events wrote, and `removedPublicationGrantPrincipalIds`, those
of them left with no row. Leave, remove, ban and any membership write out of
`active` delete the principal's row in the same write, so a rejoin starts with
no grant. An event court's organizer who leaves its seat stays an active member
and loses the row too, as a `group-updated` event whose payload is
`{ principalId }`; an archived, expired or deleted group keeps its rows and grants
nothing. `CreateGroupRequest.publicationGrants` declares the creator's own
initial grant, `{ [topicId]: { publish, subscribe } }`; absent, the creator
holds none. The browser room facade grants and revokes through
`rooms.grantTopic` and `rooms.revokeTopic` (see Rooms above).

Holding `subscribe` makes a principal eligible; a session receives a granted
topic only once it subscribes. The subscribe and unsubscribe routes act on the
authenticated session only (another `sessionId` is a `403`) and take
`{ topicId, connectionGenerationId, reason? }`, where `connectionGenerationId` is
the session's current WebSocket connection generation, since the HTTP request
is bound to no socket. Both answer `200` with `{ outcome }`: `subscribed` (a new
subscription, or a new generation replacing one), `renewed` (the same
generation again, which extends the lease), `unsubscribed`, or `not-subscribed`
(no subscription, or one held by another generation, which is left in place);
a replay answers the same outcome, and a reused `requestId` with a changed body
is `409`. A subscription lasts 120 seconds from its last subscribe, so a holder
renews it by subscribing again within the lease. A subscribe needs an active
member (`member-not-active`) holding effective `subscribe` on the topic
(`no-subscribe-grant`), a live client-state session (`no-live-session`) and a generation that is one of that
session's live ones (`stale-generation`); an unknown group is `400`
`group-mutation-rejected`. A subscription bumps no group revision and writes no
event. Revoking `subscribe`, and leaving, removal or a ban, delete the
principal's subscriptions in the same write, so a re-grant or a rejoin starts
unsubscribed. `GET .../groups/{groupId}/sessions/{sessionId}/subscriptions`
lists the authenticated session's live subscriptions in topic order, each
`{ sessionId, principalId, topicId, connectionGenerationId,
leaseExpiresAtEpochMs }`; it is always authenticated,
whatever `RALLAR_STATE_STRICT_READ_AUTH` says, and an unknown group lists none.
Browser code subscribes through a granted channel's `subscribe(listener)` (see
WS And RTC Messages), which sends, renews and releases these requests itself.

A room session registers the key its page signs granted RTC publications with.
The group presence connect and heartbeat bodies
(`.../groups/{groupId}/sessions/{sessionId}/requests/{requestId}` and its
`/heartbeat` twin) each require `publicationKey`: `{ keyId, publicJwk }`, where
`publicJwk` is an ECDSA P-256 public JWK of exactly `kty`, `crv`, `x` and `y` and
`keyId` is 43 characters of base64url, or `null` from a page without WebCrypto.
Any other shape, a private `d` member included, is a `400` before enqueue. The
session's row keeps what its latest connect or heartbeat sent, a heartbeat that
changes the key is not a pure lease renewal, and
`GroupSnapshot.activeSessions[].publicationKey` and the group-state delta carry
it; the key leaves the snapshot with its session. A change of keys alone advances
`presenceRevision` and sends the delta but queues no RTC topology replan. The
server checks the shape only: a receiver recomputes the key's thumbprint before it
trusts `keyId`. The browser keeps one key per session in IndexedDB and sends it
itself; where IndexedDB fails, the session's live pages of one origin share it
over a `BroadcastChannel`, settling one at a time under a Web Lock where the
browser has Web Locks, so every page of the session signs with one key except in
the cases the ALM limits document states.

A room session that relays for others asks to drain before it leaves.
`POST .../groups/{groupId}/sessions/{sessionId}/drain/requests/{requestId}` takes
`{ generationId, principalId?, reason? }` for the authenticated session only and sets the
session's `drainingAtEpochMs` to the server's time once; a repeat keeps that
instant and writes nothing, as does a drain naming another generation or a
session that is no longer active. Only a relay may drain: the server marks the
session only when the room's accepted layout forwards through it, two of its
neighbours not being neighbours of each other, the same rule the browser applies.
Any other drain, a leaf's, a full mesh member's or one in a room with no
accepted layout, is a no-op that writes no mark and no event and queues no
re-plan, so it never passes a `commanded` room's hold. The session stays `active`: it is a live member
that relays and delivers. `GroupSnapshot.activeSessions[].drainingAtEpochMs` and
the group-state delta carry the mark, which is `null` until the drain and is
cleared only by a connect of a new presence generation; a re-PUT of the same
generation, as a socket change sends, keeps it. The drain writes one `session-draining`
group event, whose payload is `{ topologyReplanOrigin: 'commanded' }`, and
advances `presenceRevision`. The next RTC layout leaves a draining session out,
and its re-plan is due at once rather than after the debounce window. It is
commanded work, so it also passes the hold of a room whose replanning policy is
`commanded` (the `match` preset); the departure that follows is held there as
any automatic re-plan is.

Join-code rotation is currently exposed through lower-level API integration and
workflow helpers. The plaintext code is returned only by the rotation response;
the group snapshot stores verifier metadata. Codes are reusable until expiry,
and rotation invalidates the previous code. A custom code needs at least 12
letters A-Z or digits, and the room keeps the first 12; a shorter one is refused
`400`. A code that was set earlier admits until it expires or is replaced.

Set `RALLAR_STATE_STRICT_READ_AUTH` to `1` or `true` (`0` or `false` turns it off; any other value is a configuration error) on API-v1 to
align authenticated list/snapshot/event reads with full-state group read
policy. Without strict mode, client and group list, snapshot, and event reads
under `/api/state/*` accept unauthenticated requests; mutation routes and the
SPA statistics routes always require a bearer session. Strict mode requires an
authenticated session on those reads and adds the narrower server-side read
authorization before exposing full group state. The shipped `prod`,
`prod-hardened`, and `prod-in-memory` configuration profiles enable it
(`stateApi.strictReadAuthorization`), and production hardening rejects a
configuration without it.
Strict mode changes only API-v1 REST reads (client and group lists, point
snapshots, events, and graph topology reads). State-sync routing and WS
room-message authorization apply server-side group policy in every mode.

### SPA Statistics REST

API-v1 exposes actor-scoped, read-only SPA statistics under the state namespace:

- `GET /api/state/apps/:applicationId/workspaces/:workspaceId/stats/summary`
  returns workspace counts for the authenticated actor, including full-readable
  group count, joined group count, online member count across those readable
  groups, actor client-session count, actor group-presence count, bounded recent
  visible group activity count, and a limited safe `topGroups` list.
- `GET /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/stats`
  returns room/lobby counts after full group read policy passes: member count,
  online member count, active session count, group status/kind/join mode,
  snapshot/presence versions, actor role, actor active presence count, and a
  bounded recent group event count.
- `GET /api/state/apps/:applicationId/workspaces/:workspaceId/stats/me/realtime`
  returns self-only realtime readiness hints for the current auth session:
  process-local WebSocket openness, actor client-session state, and readable
  groups where that same session has active presence.

SPA statistics routes always require a route-local bearer auth session and
matching `x-client-id`; this is strict read auth independent behavior. They do
not depend on `RALLAR_STATE_STRICT_READ_AUTH` to protect actor, self-session, or
group-policy reads. Responses are actor-specific and return
`Cache-Control: no-store`.

The SPA statistics surface is separate from admin operations and does not expose admin operations DTOs, queue/runtime-state/app-data/auth-session internals,
CRDT storage pressure, raw event payloads, other users' session or connection
ids, or topology graphs. Workspace summary currently counts only groups the
actor can read fully; directory-visible open groups are intentionally omitted
until a limited directory DTO is designed. Activity counts are bounded recent
event counts rather than exact global counters.

### Director

`director.appoint(room?, options?)` appoints the current browser session as the
room director through the narrow state API endpoint
`POST .../groups/{groupId}/director/appoint/requests/{requestId}`. It does not call
`rooms.updateMetadata(...)`, and it does not grant the caller owner/admin
permissions.

Owners and admins can appoint while their own room session is active. For Rallar
Game's default browser-director policy, an active member may also appoint when no
owner/admin session is online and no existing director appointment has an active
session. `rooms.updateMetadata(...)` remains owner/admin-only for generic group
metadata changes.

`director.status(room?, options?)` reads the current appointment from local
state: `isDirector` says the appointment names the local session, and `isFresh`
says the appointed session is active with a fresh heartbeat; check both before
running authoritative work. `director.createRelay(...)` builds the
intent/output/snapshot relay around that appointment.

A relay runs until the app stops it, another session logs in on the page, or the
page leaves all its rooms: by `rallar.disconnect()`, by another page taking the
session over, or by being hidden, frozen or left. A lost connection, one the page
gave up reconnecting included, stops neither the rooms nor the relay (D1177). Its
timers send nothing while the page has no connection, and go on over the next one.

The relay addresses the director by role (D167): its `sendIntent(...)` and
`requestSync(...)` send on the room channel with `ack: 'group-leader'` over
`rtc-with-ws-fallback` and name no session, so the carrier that admits the send
resolves the director from the room snapshot (see Acknowledgement Modes) and
the director's ACK is the receipt. The result is `sent` once that ACK arrives,
within 30 s. An intent that is worthless sooner names its own lifetime,
`sendIntent(intent, { ttlMs })` (D1391): after `ttlMs` it is neither repeated
nor delivered, and without an ACK by then, or within 30 s if that is sooner,
the result is `failed`. Below about 2 s it is never repeated, and below about
8 s an intent that left over RTC and stays unconfirmed is not handed to the
server. A send the carrier refuses `no-leader` returns `status:
'no-director'`. Before it sends, the relay itself returns `no-director` when
no director is appointed, `stale-director` when the appointed director is not
fresh, and `not-director` from `sendIntent(...)` when the local session is the
director.

The director answers a burst of sync requests with one snapshot per 250 ms
window. The first request opens the window, and every request that comes in
while it is open is answered by the one snapshot the relay reads with
`readSnapshot` when the window closes; `onSyncRequest` still runs once per
request. A request the room delivers joins the window whether or not the
director is fresh. On the director's own page `requestSync(...)` sends no sync
request while the director is fresh: it joins the same window and returns
`sent`, so `sent` means the snapshot is read and sent when the window closes.
The relay's `onSyncRequest` does not run for the director's own request; Rallar
Game runs the match's itself. A stale director's own request is refused `stale-director`, as its command is,
and opens no window. A relay whose config has no `readSnapshot` opens no window
and answers no sync request with a snapshot; on the director's own page its
`requestSync(...)` is then refused before sending as a command is,
`not-director` for a fresh director. The snapshot comes from the relay's
`readSnapshot`, so in Rallar Game, whose `readSnapshot` reads none for a
session that holds no role or only a spectator's, it is sent only while the
director's session holds a non-spectator role in the room. A relay stopped
inside the window sends nothing when it closes. A director that lost the
appointment sends nothing, because receivers accept a snapshot only from their
current director. Instead, a running relay opens a window when its page becomes
the director, so the requests its predecessor acknowledged are answered by the
successor, with or without a periodic snapshot. A page appointed again after it
resigned becomes the director again, though its new appointment restarts at
epoch 1; an appointment the relay found already in place when it started opens
nothing. A receiver that reads the succession only after
that snapshot arrives drops it.

`sendIntent(intent, { resourceId, ttlMs })` claims that resource
for the intent (D176, see Exclusive Ownership): the intent goes out as
`ownership: 'exclusive'` on that `resourceId` with that `ttlMs`, over WS, and an
intent whose resource another session holds returns `status: 'held-by-other'`
before it reaches the director; without the claim the intent is shared, as
before. The claim's `ttlMs` is its lease and may be at most 5 minutes: a longer
one passes the session's volatile age limit, so the intent is refused before
any attempt and returns `status: 'failed'`. A claim outlives the receiver's
verdict until its ttl: an intent the director refuses, or whose sender leaves,
still holds the resource until its `ttlMs` has passed, so a claim names the few
seconds the director needs, not the 30 s command default, and the relay waits
for the director's confirmation no longer than the claim lives.
A claiming intent goes over WS only: one server hop where an intent is
RTC-first, and no RTC path while WS reconnects. A director's own intent is
routed locally and claims nothing, so a remote claimant that loses to the
director's local action is refused by the director's rules, never
`held-by-other`.
Rallar Game's `match.sendIntent(intent, { resourceId, ttlMs })` passes the claim to
the relay and returns the same `held-by-other` status; when the local session
is the director, the match routes the intent locally and it claims nothing.
A director heartbeat uses the room WebSocket to reach connected members.
If that carrier fails before local admission, the sender can try RTC. A server
refusal ends the send. While the connection's WebSocket is down, the heartbeat
goes over RTC alone, since a frame queued on a closed socket reaches no member.
A queued receipt confirms local admission only. Each recipient still checks the
appointment and heartbeat freshness. Outputs, heartbeats, snapshots and sync
requests claim nothing.

The director's own outputs go to the whole room on the relay's output type,
which the relay declares edge-ordered (see Edge Order below). Each output is
one room message over `rtc-with-ws-fallback`: at-least-once with
`ack: 'all-logical-recipients'` and a 30 s lifetime when `sendOutput` states
`{ ack: 'all-logical-recipients' }`, best effort with no receipt and a 5 s
lifetime otherwise. Both kinds share one stream, so a receiving page hands the
director's outputs to `onOutput` in the order the director sent them. A later
output waits at most 3 s for a missing one. When the page gives up positions
of the appointed director's output stream, the relay calls `onOutputGap(gap)`
of its config with that `RallarMessageOrderGap`. The stream's next output waits
for that callback to settle, so the callback must not wait on the network.
Heartbeats and snapshots are not edge-ordered. A snapshot is one best-effort
message over RTC, or over WS when no lane to a member is open; its result
carries the message as `receipt`. With some lanes open and one closed, it goes
over the open lanes alone and the member behind the closed one misses it. A
snapshot sent over WS can arrive after a newer one sent over RTC.
`createRallarGameMatch` drops the late one by its sequence; an `onSnapshot` of
your own compares the envelope's `sentAtEpochMs` or a revision in the payload.
A heartbeat is sent best effort over WS, and over RTC when WS does not take
it.

A page on a bundle from before the relay's output type was edge-ordered and a
page on a later one, in the same room, do not receive each other's outputs: the
newer page drops an output that carries no stamp, and the older page ignores a
wrapped one. Heartbeats, intents, sync requests and snapshots still cross. This
lasts until the older tab reloads.

While the local session is the director, its relay acts on an intent
or sync request stamped with its own appointment epoch or an earlier one, since
the carrier addressed the director at admission and an earlier epoch only means
the sender had not yet read the succession; it drops one stamped with a later
epoch, and an output or snapshot that is not the current director's.

`director.resign(room?, options?)` reads the room as the server holds it and,
while the appointment there still names this session, removes the appointment
key with the metadata write `rooms.updateMetadata(...)` makes for a `null`
patch value, so it is subject to the same owner/admin policy; an appointment the
server has since given a successor stays, whatever this session's cache shows.
`director.onStatus(listener)` subscribes to director status changes.

```ts
const room = rallar.rooms.session(created.group);

await rallar.director.appoint(room.roomRef, {
    heartbeatTtlMs: 4_000
});

const status = rallar.director.status(room.roomRef);
if (status.isDirector && status.isFresh) {
    startAuthoritativeLoop();
}
```

`rooms.changeDirector(room, command, requestId)` sends one director succession
command: only an owner or admin configures, and an owner, an admin or the
present director appoints; the present director only a player. `rooms.readDirector` and `rooms.watchDirector` return
the appointment and succession record it acts on. `watchDirector` reports an appointment, a
policy change, a loss, a recovery and a takeover. It does not report the
director's lease renewals: a presence renewal that only moves the lease end is
stored without a new room revision and without publishing an event. The lease end
in a watched view is therefore the one stored when the view was read; `readDirector`
reads the current one. A page's own room snapshot, and with it
`rallar.director.status`, takes the later lease from the page's own presence
renewals and room reads. All pages of one room should therefore use the same `groupPresence`
policy: a page that renews less often than the director's lease lasts sees a
live director as lost until its next renewal answers. The server judges every
claim by the stored lease, so a page that is behind can ask too early but cannot
take the room.

`resolveRoomDirectorSuccessionCommand(input)`
(`@shared/api/room-directors/resolve-room-director-succession-command.ts`)
chooses the command a seat may send now from that record, its seat (principal,
session and role), the app's `initialPolicy` and the caller's
`compareDeadline`, by the rule the server judges: an owner or admin opens an
empty room, first configuring `initialPolicy` when the app gives one and the
room has no succession record; after a lost director's reconnect window the
designated deputy claims until the deputy window ends or it declines; then any
seat but a spectator claims, the returning director included. A loss counts
from the director's last lease end, never before its appointment. A deadline
the server-time window cannot place decides nothing. Several seats may send the
same claim; the server admits one.

### Optional Match Support

Rallar match support is an optional layer for room-based browser activities. It
does not add a top-level `rallar.match` facade in V1. Import named helpers from
`@shared/rallar-match/mod.ts` and `@shared-web/game/mod.ts`.

Use `createRallarBrowserMatch` for browser-director matches where a live
room session holds the director lease and routes commands, snapshots, and
events. Its required `nowEpochMs` is the time every page of the match shares,
such as `createRallarGameMatchClock`'s; it dates and judges the reports a host
is elected by, and dates the result. Its `participants(input)` function is the pure
`deriveRallarMatchParticipants(...)` helper: applications supply either a group
snapshot with members and active sessions or already-normalized browser member
rows. Configure `readStandingRows` to supply app-owned metrics and
`compareStandings` to define their ordering and tie semantics. Rallar does not
calculate points or choose the winning metric.

The match receives the director's events through the director relay, whose
output type is edge-ordered (see Director above and Edge Order below): each
event reaches `onEvent` at most once, in the director's send order, whichever
carrier it came over. The match does not drop an event by its own sequence
number. When the page gives an event up, the match asks the director for a
sync with `{ reason: 'event-order-gap' }`, and a director whose match reads
snapshots (`readSnapshot`) answers with one. It asks nothing when the gap's
reason is `ended-at-sender`, which says the sender said the send is over, most
often for an event sent without a receipt that a later event overtook. The
event itself is not delivered again: a later snapshot from the director brings
the state it led to, when the game sends snapshots. It does so through the
relay's periodic snapshot, which runs while the match sets `readSnapshot` and
leaves `autoSnapshotIntervalMs` on (2 s when absent), or through Rallar Game's
`publishSnapshot(...)` (`match.game.publishSnapshot(...)` here). A game that
sends no snapshots gets neither the event nor its state.

`finalizeResult(summary)` resolves the match `GroupRef`, reads the live
`rallar.director.status(...)`, and returns a `room-trusted` envelope only when
the current browser session holds a fresh director appointment. The envelope's
authority comes from that appointment. The shared
`createRallarMatchResult(...)` helper can construct only `local` or
`room-trusted` results; it cannot assign `server-validated` trust.

Use `createRallarAuthorityBrowserMatch` when the authoritative game or
activity loop lives behind Rallar Game Authority. Its authority must be
`kind: 'server'`; `submitCommand(...)` delegates app-owned commands through
Rallar Game Authority, while `standings()` uses the same app-provided
`readStandingRows` and optional `compareStandings` contract. Browser clients do
not mint `server-validated` results. Server-owned domain code creates those
envelopes with `createRallarServerValidatedMatchResult(...)` from `@shared-server/mod.ts` after validating
the match and server authority.

These helpers only derive values and construct or return envelopes. They do not
publish, transport, or persist participants, standings, or results. The
application must send or store the returned result through its own transport
and persistence path. Default result idempotency keys include the canonical
application/workspace/group scope and protocol as well as match, authority,
epoch, and finish-time components.

Rallar provides participant derivation, standings projection, result envelopes,
and diagnostics. The application still owns command legality, scoring rules,
win conditions, persistence, rewards, global leaderboards, and anti-cheat.

### Stats

`stats.summary(options?)` reads
`GET /api/state/apps/:applicationId/workspaces/:workspaceId/stats/summary`
for the current auth session and resolved scope.

`stats.group(roomIdOrRef, options?)` reads
`GET /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/stats`.
String room IDs use the provided or default scope; `GroupRef` input carries its
own application/workspace scope.

`stats.meRealtime(options?)` reads
`GET /api/state/apps/:applicationId/workspaces/:workspaceId/stats/me/realtime`
for the current auth session.

The lower-level browser API helpers are
`readStateWorkspaceStatsSummary(...)`, `readStateGroupStats(...)`, and
`readStateMyRealtimeStatus(...)`. All stats helpers forward the current
`AuthSession` unless an explicit API integration option overrides it.

### People

`people.state()` returns `{ people }`: the caller and every known co-member.

`people.list()` returns known people. A `RallarPerson` carries `principalId`, `username`, `displayName`,
`isOnline` and `lastSeenAtEpochMs`, and nothing else.

The browser keeps its own principal's full client snapshot. Another principal reaches it only as a
co-member view on the `client-state.co-member-view` snapshot topic: the scoped principal identity,
`stateRevision`, `username`, `displayName`, `isOnline` and `lastSeenAtEpochMs`. The server sends a
view to the live sessions of principals that share a group with the changed principal; it sends the
full snapshot and the `client-state.event` only to the principal's own sessions.

`people.refresh(input?)` fetches the complete client and group snapshot collections from the API and updates local caches;
another principal's snapshot from that read is cached as its co-member view.

`people.get(principalId)` returns one known person.

`people.onChange(listener, options?)` subscribes to derived people state.

`people.onEvent(listener, options?)` subscribes to the caller's own client state-sync events received over WS.

`people.listEvents(principalId, options?)`, `people.listEventPage(...)`, and `people.replayEvents(...)` read persisted client events.

```ts
rallar.people.onChange((state) => {
    for (const person of state.people) {
        console.log(person.principalId, person.isOnline);
    }
});
```

### WS And RTC Messages

What an application can rely on in each ALM 1.0 mode, and that delivery is
at-least-once, is in the [ALM Developer Guide](./rallar-alm-guide.md). Every
stated ALM limit, including the `**Limits:**` paragraphs below, is listed with
its state in [ALM Limits](./rallar-alm-limits.md).

Rallar has two generic message lanes:

- `messages.ws` sends AL messages through websocket routing.
- `messages.rtc` sends AL messages through the WebRTC overlay.

Both lanes expose:

- `send(input)`
- `onMessage(selector, listener)`

A listener handles its own errors. Rallar tries each listener once per message
per tab: a tab notifies a message once, to every listener of the carrier it
arrived on that is subscribed at that moment. A listener that throws or rejects
is logged, and the message counts as delivered; no later copy runs any listener
again. A listener on the other carrier, or one added later, does not hear a
message the tab already notified. A copy handed again while the listeners still
run waits for them, so an ordered conversation never hands its next message
beside them. The tab remembers the last 4,096 messages it notified, per session
and in memory only (`BROWSER_MESSAGE_HAND_OVERS_MAX_MESSAGES`). ALM itself
stays at-least-once: a message the tab forgot, a copy in another tab, after a
reload or after a login as another session, runs the listeners again, so keep
them idempotent ([ALM Limits](./rallar-alm-limits.md#delivery-and-repeats)).

`messages.rtc.send` and `messages.ws.send` (lane sends) are at-least-once and
volatile with a 30 s deadline: kept in the memory pair only, no IndexedDB. They
track no receipt unless the send states `ack` (or `qos.ack`); without one,
`transport-accepted` is terminal. Opt in to browser storage with
`qos: { durability: { algo: 'local-outbox' } }`, or to a checkpointed memory
send with `qos: { durability: { algo: 'local-checkpoint' } }`.

A message's deadline (`ttlMs`, or the default lifetime) is a time on the server's
clock, which the page keeps by its own calibration, so a device whose clock is
wrong neither shortens nor prolongs it. The lifetime starts at the latest time it
can be on the server, and each page judges the deadline by the latest time its own
calibration allows. So a receiving page loses its uncertainty, at most 1 s, from
the lifetime, and a sending page does not (D1199). Without a calibrated server time, an RTC send that has a deadline is
refused, not called expired (D1166).

A send whose settings can never do what they ask throws at the call, before a
handle opens, with an issue that names the setting (D1384, D1402):

| Setting                                                                                           | Issue                                                         |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `ttlMs: 0`, on a reply too                                                                        | `$.ttlMs` `expires-at-once`                                   |
| `ttlHops: 0`, or `qos.expiry.opts.ttlHops: 0`                                                     | `$.ttlHops` or `$.qos.expiry.opts.ttlHops`, `expires-at-once` |
| `qos.expiry` `fresh-until` with `maxStalenessMs: 0`                                               | `$.qos.expiry.opts.maxStalenessMs` `expires-at-once`          |
| `fanoutLimit: 0` on `rtc`, `rtc-with-ws-fallback` or `ws-then-rtc`                                | `$.fanoutLimit` `invalid-fanout-limit`                        |
| every session of `recipientPeerIds` also in `exceptPeerIds`                                       | `$.recipientPeerIds` `empty-audience`                         |
| a `peerId` on `sendRtc` or `messages.rtc.send`, which TypeScript misses in a variable or a spread | `$.peerId` `unsupported`                                      |

`sendRtc` and `messages.rtc.send` go to a room. To reach one session over RTC, use
a channel's `send(payload, { peerId, strategy: 'rtc' })`.

A room send's `contextId` is its room id, which is also its default. The
browser refuses a room send whose `contextId` names anything else at the call,
on every strategy and on both lanes: `send()` throws one `$.contextId` issue,
code `context-room-mismatch`, and returns no handle. The WS server refuses the
same frame `unauthorized`, whatever its audience (D82). No RTC receiver checks
it: a frame that did not pass this refusal is still delivered over RTC, whether
a modified client's or a send an earlier release stored and this one retries.

Every volatile message a session sends or receives counts against the session's
volatile bound, on both carriers and for lane and typed channel sends alike
(D74, D179). The bound has four limits. The count and byte limits, 1 000
messages and 4 MiB of envelopes, hold sent and received messages together, in
two pools (D189): `own`, the session's own sends, and `inbound`, the messages it
receives. Half of each limit is the own share
(`AL_VOLATILE_SESSION_OWN_SHARE`, 0.5, rounded down: 500 messages and 2 MiB). The
age limit admits a deadline at most 5 minutes ahead
(`AL_VOLATILE_SESSION_MAX_AGE_MS`). The track limit holds 64 live ordering
tracks of the session's own ordered volatile sends
(`AL_VOLATILE_SESSION_MAX_TRACKS`, D179). An ordered room send is minted on the
durable lane (D529) and a peer send carries no ordering, so from a browser the
track limit judges an ordered world broadcast, which opens a track on its
`orderingKey`; a send without a `seq` opens none. A sent message counts until its deadline, and its
track until the last counted send on it reaches its deadline. A received
message counts until the earlier of its deadline and 30 s after it arrives; it
never opens a counted track and is never refused.

A send that would pass a limit is refused before any carrier attempt: the
handle ends `rejected` with `evidence.failure`
`{ kind: 'refused', reason: 'capacity', limit }`, where `limit` names the
limit it would pass (`'admissions'`, `'bytes'`, `'age'` or `'tracks'`), and no
fallback is tried, because both carriers share the bound. `failure.limit` has
two more sets of values: a publication stage limit (the `live` channel below)
and `'ordered-track-rate'`, the rate of one hop-ordered track (Ordering,
Repair And Resynchronization below). A send passes the
count or the byte limit only when it would take both the total past the limit
and the own pool past its share, so received messages alone never refuse the
session's own sends: whatever the inbound rate, the session keeps its share,
and while inbound is light its sends may use the rest of the limit. Received
messages are never refused, so the total can exceed the limit. Under one shared
pool, received messages at 34 a second (30 s each) held the count limit and
refused every send of a session sending once a second; with the share that
session's sends stay far under 500 and are admitted. While the session is
`overloaded`, refusing its next send at the count or the byte limit, the RTC carrier's
congestion drop (see Congestion below) also sheds a best-effort RTC room send; that refusal is
`{ kind: 'refused', reason: 'capacity' }` with no `limit`, so code that
switches on `failure.limit` handles `undefined` as the count or byte limit. An
`age` refusal is decided by the send's own `ttlMs` alone, so the same send is
refused again on every retry: shorten the `ttlMs`, or send it durable with
`qos: { durability: { algo: 'local-outbox' } }`, which the bound does not
count. A message whose sender named no deadline, a control, a receipt, a relay
forward and a retransmission count nothing.

`rallar.messages.readUsage()` reads the bound synchronously, with no event
(D180): `usage`, the totals of both pools (`admissions`, `bytes`, `oldestAgeMs`,
the age of the oldest counted message, 0 when none is counted, and `tracks`),
`own` and `inbound` (`admissions` and `bytes` of each pool, D189), `limits`
(`maxAdmissions`, `maxBytes`, `maxAgeMs`, `maxTracks`) and `overloaded`, true
while the smallest next send would be refused at the count or the byte limit:
the total and the own pool both at their bounds. It throws while the session is not
connected, before `connect` and again after `disconnect`, so a poll guards it
with `rallar.isConnected()`. The report is a `RallarMessagesUsage`: beside the
ledger it states `repliesHeld`, the retained deliveries that hold a matched reply, and
`replyWaitsOpen`, the `awaitReply` waits in flight (see Replies below),
`publication`, the live channels' staging (see the `live` channel below), and
`ordering` (`ALInboundOrderingCounters`: `entered`, `omitted`, `witnessed`,
`beforeEntry`), the `ordering-position` events the connect's inbound admissions
stated on either carrier, cumulative over the connect (see Ordering below). It
counts events, not distinct copies: a duplicate `witnessed` counts again.
`beforeEntry` is always `0`: a copy below the position gets no answer (see
Ordering below). `orderedTrackRate` (`{ sendsPerSecond,
burst }`) states the rate one hop-ordered track is admitted at, so a page can
pace itself without sending to learn it (see Ordering below).

```ts
if (rallar.isConnected()) {
    const { usage, limits, overloaded } = rallar.messages.readUsage();
    if (overloaded || usage.tracks >= limits.maxTracks) {
        showSlowDown();
    }
}
```

The age limit bounds the messages the bound counts, not the ordering state a
session keeps (D181). An ordering track stays known for an hour after its last
message unless the snapshot cap below evicts it first, so a sender that resumes
a track within the hour is read in order rather than as a gap. An evicted
track is not: its next recorded copy enters it again at that copy, an
unrecorded one reads as a gap from sequence 1, and a buffered release on it
reads `resync-required`. What the session keeps per message, track or peer is
bounded rather than held for its lifetime: the ids of cancelled and handed-over
sends for 60 minutes, as long as a durable message's own rows, so a cancelled
message picked up late within that hour still does not send; the browser's
record of the tracks it has resynchronized for 5 minutes after the track's last
resynchronization and for at most 256 tracks, so a track that needs a resync
again after longer than that calls the channel's recovery handler again; and
RTC round-trip measurements are numbered from one counter for all peers, with
no entry per peer. Each of the browser's inbound stores also keeps at most 256
ordering snapshots (`AL_INBOUND_MAX_ORDERING_TRACKS`, D191): the track that
opens a 257th evicts the snapshot that ends first, so the tracks of
senders that left go under churn rather than after the hour (see Ordering,
Repair And Resynchronization below). The cap is per store: a browser session
holds two inbound stores, its IndexedDB store and the memory store of its
volatile messages, so up to 512 snapshots, and the black-box harness's
`orderingTracks` is their sum. The WS server's inbound stores are not capped:
one store there holds the tracks of every client the server relays for, so a
cap would evict tracks that are still live.

**Limit:** an idle volatile ordering track still holds two inbound rows for the
hour after its last message, its snapshot (while one of the store's 256) and
the marker of its delivered sequences, which the cap leaves for the hour, and
each sending origin one outbound version row for an hour. A long session
therefore plateaus at no more than 256 snapshots per store, plus one delivered
marker per track it received on in the last hour, rather than returning to
empty within the age limit. The browser's resync record leaves its first
recorded track first, even when that track resynchronized again since.

**Limit:** a receiver holding more than 256 live ordered tracks in one store
thrashes: each new track evicts a live one, whose next arrival then enters it
again when recorded, or reads as a gap from sequence 1 and is repaired or
resynchronized when not, and a buffered release
on it reads `resync-required`. Keep the live ordered tracks a session receives
per store under 256.

**Limit:** an at-least-once `ack: 'receiver'` send can be reported delivered
although no channel listener of the receiver saw it: in one lane run the
message arrived 131 ms before the receiving page's channel had subscribed, was
admitted and acknowledged, and no listener ran. Whether a typed channel replays
an arrival that predates its subscription is an open question of this release.

**Congestion.** A send's QoS names a congestion policy and a priority,
`qos: { congestion: { algo, opts: { priority } } }`: `algo` is `'drop-low'`
(the default), `'reject'` or `'defer'`, and the priority defaults to 5 for an
at-least-once send and 0 otherwise. A lane send defaults to at-least-once, and
a typed channel send is at-least-once under `command` and `notification`;
either is best-effort only when it names `reliability: 'best-effort'`, or `'fast'`,
which goes past admission and storage altogether (below). A `live`
channel send is always best-effort. The policy
applies only while the carrier reads congestion when it plans the session's own
data: `overloaded`, the session refusing its next send at its count or byte
limit (above), on every
plan of the session's own outbound data, dequeue and repair plans included, and
`backpressured` (D184) only on a new send's first plan at admission. The RTC
carrier reads `backpressured` when the reliable channel of every ready next
hop holds at least its high watermark of buffered bytes (64 KiB by default);
the WS carrier when the browser socket's `bufferedAmount` is at least
`AL_WS_BACKPRESSURE_HIGH_WATERMARK_BYTES` (128 KiB, the size of the largest
message envelope; D1429). The WS carrier never reads
`overloaded`: its session bound refuses a send `capacity`, naming the limit,
after the plan; a send the plan already dropped `congested` never reaches the
bound. A control, a receipt, a relay forward and an inbound plan read neither,
and in this release an RTC send reads them only as a room send: an RTC unicast
(a send naming `peerId`) reads neither. A send already admitted never reads
`backpressured`: it waits at submission instead.

Under `drop-low` only a send of priority 0 or lower (`priority <= 0`) is
dropped, `reject` drops every send and `defer` drops none. A drop for
`overloaded` is the `capacity` refusal above. A drop for backpressure is
refused `congested` before any carrier attempt (D185); when both hold,
`overloaded` names the cause. `congested` is a fallback trigger. Under
`rtc-with-ws-fallback` the refused RTC leg hands the send to WS at admission,
as `rate-limited` does: the handle keeps a `refused` attempt row whose
`refusalReason` is `'congested'` before the WS attempt, and no
`carrierFallback`, which only a hand-over of an admitted message writes. With
no fallback, a send on `rtc` or `ws` alone, the handle ends `rejected` with
`evidence.failure` `{ kind: 'refused', reason: 'congested' }` and no attempt. A
send the policy keeps waits at submission: while its carrier is at the
watermark each attempt settles `not-ready` and retries 50 ms later
(`AL_SUBMISSION_NOT_READY_RETRY_MS`) on both carriers, until it is sent or its
deadline ends it, and three consecutive `not-ready` RTC attempts hand an
`rtc-with-ws-fallback` send to WS. A receipted send whose first transmission
its carrier has taken no copy of charges its receipt nothing: its handle stays
pending until a copy leaves or the message's deadline passes, when it reads
`expired`. Its receipt's retries are charged once the first transmission has
left, and a retry whose own copy is held is charged as any retry. At submission a backpressured WS socket
holds every message, controls included.

**A hand-over to WS (`rtc-with-ws-fallback`).** An RTC leg admitted and then
handed over keeps its msgId, its deadline and the
sequence its admission fixed, and its handle's `evidence.carrierFallback`
names `from: 'rtc'`, `to: 'ws'` and the reason: `not-ready` (three consecutive
attempts), `receipt-exhausted`, `not-yet-in-sync-exhausted`, or `track-order`
when an earlier send of its ordering track already went to WS. From the
hand-over the send lives as a `ws` send does. While its WS leg is not ready the
handle reads `submitted`, and a send WS never takes reads `expired` at its
deadline, as the same send over `ws` alone does: nothing is sent after the
deadline, even if the WS leg recovers. A handed-over send on an ordered track
keeps the track's order (Ordering, Repair And Resynchronization, below).

**Whom the server's copy names.** The recipients that have not confirmed to the
sender when the hand-over runs (D1440). The handle still lists the whole frozen
audience: who confirmed over RTC stays confirmed, beside those the server
answers for. A recipient that confirmed and whose page was loaded again since the
send, or joined the room again, is named too: its session is the same, and what
its page had in memory is gone. The copy names the whole frozen audience when the server
stores the topic (`outbox`) or fans it out to nobody, when the sending page
stores the message (`local-checkpoint`, `local-outbox`, `local-inbox`), when the
message has a hop order (`orderingKey`), on a granted topic, under a `hop` or
`subtree` receipt, when the page holds no state of the room at that moment, and
when nobody has confirmed. A message that RTC refused at
once names no recipients at all: the server takes who is in the room at that
moment. An edge-ordered message is narrowed. The page reads the topic policy
once, when it connects; a WebSocket that reopens does not read it again. So a
topic that a restarted server newly stores is still taken for live until the
page is loaded again or calls connect again.

Each decision, a drop, a deferral or a hand-over, is stated as a `congestion`
outbound diagnostic naming its carrier, cause, action, priority and message
(D186), which the black-box harness counts per connection; no facade method
reads it. A deferral is stated for every message the page holds at submission,
relay forwards and controls included, not only for the session's own sends,
so the harness's `deferred` counts them all. A hand-over names the message's
own normalized congestion priority, not the one the carrier's QoS provider
planned with. Channel health itself is `rallar.rtc.status()`: each lane's
`channel` reports its `bufferedAmount`, its `flowControl` watermarks and
overflow policy, its `queuedItemCount` and its send `counters` (see RTC Status
And Readiness below).

Before a congestion decision, the RTC carrier protects its hand-off with a
per-session rate limiter (20 hand-offs per second) and a circuit breaker (open
after 10 consecutive failures, for 10 s). The limiter gates the session's own sends only;
control and ACK hand-offs pass through the breaker alone, because they are bounded by inbound
admissions; relay forwards and retransmissions bypass both. Each refused
hand-off is stated as an `rtc-handoff-refusal` outbound diagnostic naming its
reason, `rate-limited` or `circuit-open`, and its message count, and each new
high of the bytes a data channel held queued when a submission read it as an
`rtc-queued-bytes-high-water` diagnostic. The black-box harness counts them per
connection beside the congestion counters, as `rateLimited`, `circuitOpen` and
`queuedBytesHighWater`; no facade method reads them.

**Limit:** a backpressured RTC room send is refused or held as a whole: the
carrier does not route around one backpressured peer, reduce a relay's fanout
or apply `replace-latest` or a bounded queue on the reliable lane, an RTC
unicast reads no congestion, and the WS server applies no backpressure of its
own.

`messages.room<T>(definition)` creates a room channel directly;
`roomSession.message(...)` delegates to it. A typed channel exposes `send`,
`sendRtc`, `sendWs`, `onRtc` and `onWs`. A `RallarMessageHandle` exposes
`msgId`, `typeId`, `traceId`, `corrId`, `replyToMsgId`, `lifecycle()`,
`onEvent(listener)`, `wait(options?)`, `awaitReply(options)` and `cancel()`.
A `msgId` is a random part and the sender it belongs to, `<uuid>.<senderId>`; compare it whole
([D1475](decisions/alm/d1475.md#d1475)).

Selectors can be a `typeId` string or `{ topicId, typeId }`.

```ts
rallar.messages.ws.onMessage('chat.message.v1', (message) => {
    console.log(message.payload);
});

await rallar.messages.ws.send({
    topicId: 'room.chat',
    typeId: 'chat.message.v1',
    payload: { text: 'hello' },
    scope: 'room',
    roomRef: room.roomRef
});
```

Register listeners before `rallar.connect()`. A WS message that arrives while the page connects waits for them: it is
handed over when the connect is done, and confirmed no sooner (D1512). A room event is confirmed at once, because the room's
state takes it, and is handed over later too. So a listener can get a message a little after it arrived. A `fast`
message does not wait, and one that arrives during the connect is lost.

Typed channels reduce boilerplate when one payload type has one topic/type pair:

```ts
interface ChatMessage {
    readonly text: string;
}

const chat = rallar.messages.channel<ChatMessage>({
    topicId: 'room.chat',
    typeId: 'chat.message.v1',
    purpose: 'notification',
    access: 'members'
});

chat.onWs((payload) => console.log(payload.text));
await chat.sendWs({ text: 'hello' }, { scope: 'room', roomRef: room.roomRef });
```

`purpose` is required: `command` asks the addressed receiver, `notification`
the room's frozen audience; both are at-least-once, receipted, volatile and
30 s by default, and every send option overrides its default. `live` carries
replaceable values, each the newest of its stream, paced before admission.
`durability: 'local-outbox'` or `'local-inbox'` opts the channel into browser
storage. When storage cannot hold a durable send, the handle reads `failed`
with `failure: { kind: 'storage-unavailable', cause }`; a channel defined with
`onStorageUnavailable: 'volatile'` sends the same message once without storage
instead, and its evidence names `durabilityDowngrade: { requested, cause }`
beside `admittedDurable: false`. A downgraded `local-inbox` send also loses the
receiver's inbox persistence, and a fallback carrier receives the downgraded
message. On an ordered room conversation whose page already fixed it as
stored, the option does not apply: a send that storage would downgrade there
ends `rejected` with `{ kind: 'refused', reason: 'unsupported' }`, its detail
naming the unavailable storage, before any carrier and with no sequence taken
(ruled 2026-12-19, "Refuse that send"); when storage failed after the send's
first offer, that offer charged the track's ordered rate, and the charge stands; the app sends it again once storage
returns. It still applies to unordered sends, to a conversation fixed as
unstored and to a conversation's first send. A lane send names no channel, so it always refuses. A `world` send
and a `best-effort` send ask for no receipt unless the send states `ack`; a
`world` broadcast that states `receiver` or `all-logical-recipients` is refused
`unsupported`, since `world` names no logical audience (see Message Audiences
below). A `world` send to one `peerId` has its addressee as its audience: over
WS the server answers it with a receipt that expects that peer alone, at snapshot
version 0. Over `rtc` and `rtc-with-ws-fallback` the page refuses such a send at
the call (`$.scope`, `unsupported`), so it has no RTC leg to hand to WS. `recovery` names the channel's owner of
resynchronization (see Ordering, Repair And Resynchronization below).

`access` is required too: `members` lets every active member of the room publish
and reaches the room's audience; `granted` restricts the channel's topic to the
room's publication grants (see Group Policy And State Routes above), and the
topic must be granted on the server. A topic is granted when its id starts with
`room.granted.`, so an app can create one at run time with no server
configuration ([D1515](decisions/alm/d1515.md#d1515)), or when the server
declares it `participation: 'granted'`. API-v1 defines no app topics: it
installs its granted topics, with `scope: 'room'`, from the `grantedWsTopics`
configuration or `RALLAR_GRANTED_WS_TOPICS_JSON`, each entry
exactly `{ topicId, typeId?, fanout, serverProducerIds }`, and its room-scoped
`members` topics from `roomScopedWsTopics` or `RALLAR_ROOM_SCOPED_WS_TOPICS_JSON`,
each entry exactly `{ topicId, typeId?, fanout, allowsFast? }` (see
`docs/environment-variables.md`). The topic's id and the server's declaration
alone decide whether a topic is granted, on every carrier: the page reads the
declarations at each connect (see Topic Policy below), so a send on a granted
topic needs `publish` whether it leaves a granted channel, a `members` channel
or a raw lane, and a grant on a topic that is not granted restricts nothing. A
send on a channel declared `granted` whose topic is not granted ends `rejected`
at the origin, `refused` `unsupported`, with no attempt. A
`room.message<T>('name')` binding fills `members`. Any other value is refused
`$.access` `invalid-access`, and a granted channel without a `topicId`
`$.topicId` `missing-topic-id`. A granted channel's room multicast, listed or
principal send and peer send ride RTC, receipted or not, under `rtc` or
`rtc-with-ws-fallback`: the sending page freezes the publication to the room's
live sessions whose principal holds effective `subscribe` in its cached
snapshot, narrowed to the listed sessions, the principal's sessions or the one
peer, so the signed targets and a receipt's expected recipients are that
audience; a peer send rides as a frozen multicast of one, relayed through the
room's tree. A named session without `subscribe` is left out silently. A
receipted peer send to such a session, to a holder of `subscribe` whose session
or member row the cached room's authority does not admit (one in another scope),
or to the sending session itself, is
refused `unauthorized` by the sending page under `rtc`, as WS refuses it, and
under `rtc-with-ws-fallback` moves to WS at admission, where the server decides
from its live audience; an `ack: 'none'` one falls back on `no-route`, and
under `rtc` alone it ends `failed` with `unroutable`/`no-route`.
The page signs each frame with the
publication key its session registered on its room presence (see Group Policy
And State Routes above). Every relay and receiver verifies that signature
against its own cached room snapshot before it forwards or delivers the frame. A
frame that names no room, reaches a hop without a current snapshot of it,
carries no proof or an invalid signature, or comes from a publisher the snapshot
grants no `publish` is dropped there, `unauthorized` and with no NACK; one
signed with a key the snapshot does not name yet, or stamped with a newer
authority than it, is refused `not-yet-in-sync`, and the hop refreshes its
snapshot once and judges the frame again when its room is there (see
[Membership Fencing](#membership-fencing)). A frame is delivered only to a
session holding `subscribe` and an `active` subscription; a relay needs only membership to forward it. The proof
authenticates the publisher, never the payload's confidentiality: relays read the
payload bytes. A granted frame carries a signed `granted` mark, so a hop whose
snapshot does not yet grant its topic still holds it `not-yet-in-sync` and
refreshes once, and refuses it `no-publish-grant` once its snapshot is as new
as the frame. Every ordinary room send over RTC, whatever receipt it asks, is
signed and verified the same way and needs no grant: the sending page freezes it
to the room's authorized sessions (less its exclusions, for a room broadcast
that names only those), signs it once, and a relay or recipient neither
forwards, delivers nor acknowledges one whose signature does not verify. It is
judged by its sender's key in the hop's snapshot alone, so a hop whose snapshot
is older than the frame still delivers it. A page that cannot sign yet (no
WebCrypto, or its key not yet in its snapshot) has the send refused
`unsupported` over RTC, so `rtc-with-ws-fallback` sends it over WS and `rtc`
alone ends `rejected`; a page without WebCrypto verifies nothing either, so no
RTC room send reaches it. Over RTC a copy that is not a room send, a peer send included, must come from
its sender's own channel; any other is dropped `unauthorized`. Every other granted RTC send (an exclusions-only, `world` or
exclusive send, a `group-leader` send whose director holds no `subscribe` on the
topic, one whose frozen audience passes the RTC room limit of 256 sessions, or
one from a page whose key is absent or not yet in its snapshot) is refused
`unsupported` before admission: `strategy: 'rtc'`
and `sendRtc` end `rejected` with
`failure: { kind: 'refused', reason: 'unsupported' }`, and
`rtc-with-ws-fallback` sends it over WS. A `group-leader` send in a room with no
director, or one the sender directs, keeps `no-leader`. `ws-then-rtc` sends every
granted message over WS. A lane `messages.rtc.send` on a topic the cached
snapshot grants follows the same rules. `onRtc` throws the `unsupported` issue
at `$.access`; `subscribe(listener)` hears both carriers. A granted send names
its room; one that names none is refused `unsupported`. Before any carrier, the
send reads the room's cached snapshot: when it grants this principal no
effective `publish` (none for a spectator or a member that is not active), the
send ends `rejected` with
`failure: { kind: 'refused', reason: 'no-publish-grant' }`. With no snapshot
cached, the server decides. The server refuses a publication without effective
`publish` at socket admission or at `route` with the NACK reason
`no-publish-grant`, terminal whatever the receipt: the handle ends `rejected`
with `failure: { kind: 'relay-rejected', rejection }`, `rejection.reason`
`no-publish-grant`. An inbox dispatch that refuses it sends no NACK, and a
receipted handle's receipt settles at its deadline; a pending replay that
refuses it answers the NACK and starts no receipt, and the handle reads
`rejected`. The
cached check is advisory: a cache older than a grant refuses the send until the
grant's delta lands.

**Limits:** the sending page judges a receipted peer send by the receipt it
states and by grants, never by subscriptions, and from its cached room. Over RTC
a peer send that states no receipt and takes `receiver` from a carrier's QoS
provider default is not judged: one to an addressee the check would refuse is
frozen to nobody and reads `acknowledged` with zero recipients. The facade
installs no provider and every facade send states its `ack`, so only a carrier
composed from the package entry can send one. Over RTC, on either strategy, a
peer that holds `subscribe` but no active subscription is sent the frame,
delivers nothing and answers `not-subscribed`, so the receipt records it outside
and runs out (`receipt-exhausted`): under `rtc` the handle ends `failed` there,
and under `rtc-with-ws-fallback` the send then moves to WS. WS refuses such a
send `unauthorized` at once. Under `rtc` alone a cache older than the
addressee's grant refuses a send the server would deliver, until the grant's
delta or the next snapshot reaches the page; under `rtc-with-ws-fallback` the
server decides. A receipted list on any room topic has the same two limits: a
provider's default receipt is not judged, and under `rtc` alone an old cached
room refuses a list whose session the server already knows (D1433).

A granted channel reaches only sessions that subscribed: `subscribe(listener)`
registers the listener and returns a `RallarTopicSubscription` token whose
`status()` is `pending` until the server first answers, `active` while the
subscription holds, `refused` when the server denies it (no `subscribe` grant,
not an active member, no such room), and `lapsed` once it ended otherwise
(unsubscribed, the session ended or its tab was replaced, or no renewal
succeeded within the lease); `wait()` settles when the status first leaves
`pending`, and `unsubscribe()` ends the token `lapsed`. `refused` and `lapsed`
are final: the token's listener is detached from both carriers, whatever ended
it, so a page refused before its grant subscribes again after it and hears each
message once. An `active` token keeps its listener while its socket reconnects.
A members channel, or one without a `roomRef`, throws the `unsupported` issue; a room session's
`message(...)` binds its `roomRef`. One owner per tab counts
tokens per room and topic: the first token subscribes, each later token asks
the server again (tokens taken while a request waits share it), and the last one
unsubscribes. When the right to read is taken back and given again before the
page's next renewal, the token still reads `active` and recovers by itself at
that renewal, at most 20 s later: keep it, or `unsubscribe()` it before you
subscribe again to resume at once. Each live token receives its own copy, so an
app that subscribes again beside an `active` token hears every message twice.
The held subscriptions renew on the owner's own timer at the 20 s session
heartbeat cadence and
re-subscribe under the new connection generation whenever the socket reopens, a
tab whose socket was replaced sends nothing, and session end releases them. On
the same reopen the page restores the session's presence in every room it
entered and has not left, whichever call entered it (create, join, quick join,
move or `acceptInvite`), each under a fresh presence generation and the new
connection generation, so the reopened session is in the audience again.
Presence commits before its summary, so the restore adopts the room only once a
snapshot read floored at the write reply's revision lists the written
generation, as entering a room does; a failure that may pass is retried on the
same socket with a bounded backoff, and a room change waits for the restores
in flight of the rooms it may leave or enter, not for any other room's. Each room
is restored on its own, so one that fails holds up no other, and
`rooms.onPresenceRestore(listener)` tells the app how each ended. The page does not
return to a room it left, switched away from, was removed from or moved out of, nor
to one that only another page, or an earlier load of this page, entered. The rooms
outlast a connection that a network outage or a too slow socket ended: the next connection, which the
application or its next operation opens, restores them and makes the selected room
current again. They do not outlast `rallar.disconnect()`, another page taking the
session over, or this page being hidden, frozen or left. While the session holds a live
socket, a presence connect that names a connection generation none of its live
sockets holds is refused `403 stale-generation`, which ends that socket's
restore; the next reopen starts a new one. Otherwise, a presence connect
naming the generation of the session's recorded socket close (the newest-started
socket of the session in that application and workspace whose close is
recorded) writes no presence, whatever instant it carries, and answers `200`
with the room's current snapshot.
REST errors become statuses and never throw.

```ts
const roomFeed = rallar.rooms.session().message<FeedItem>({
    topicId: 'room.feed',
    typeId: 'feed.item.v1',
    purpose: 'notification',
    access: 'granted'
});
const subscription = roomFeed.subscribe((item) => showHeadline(item.headline));
if ((await subscription.wait()) === 'refused') {
    showSubscribeNotGranted();
}
// later
await subscription.unsubscribe();
```

On the server, the audience of a granted publication is the live sessions of
active members holding effective `subscribe` whose subscription their current
connection generation asserted and whose lease holds, narrowed by the send's
targeting and leader. A dispatch step drops a recipient whose connection
generation changed since admission, and an empty audience is admitted with no
recipients; only a receipted list its sender stated is refused `unauthorized`
(D1433). A session a dispatch step drops, when it is connected to the
server instance that sends, is recorded in the receipt's
`outsideAudienceRecipientPeerIds` of a session's publication rather than left
unconfirmed; a session connected to another instance stays expected, and the
server records a session it drops from its own publication the same way, in its
own receipt. A send asking `ack: 'group-leader'` whose leader has not
subscribed is NACKed `no-leader`, and a room unicast to an unsubscribed session
`unauthorized`.

`qos.dedup` drops a repeat of one message by its id: `msg-id`, the default, or
`msg-id+sender`. Two calls of `send` are two messages, and Rallar has no filter
by a key of your own (D1388). For something a player must handle once, such as
one order sent twice, put an id of your own into the payload, keep it when you
send again, and let the listener ignore an id it has handled.

Over WS the server answers for a receipted send it admitted, and until it first
does the sending page holds the send's first hop: a send with a logical receipt
that is not addressed to the server and has at least one retry is written again
after each receipt timeout (2 s by default) the server has not answered, up to
its retries (3 by default), and then reads `failed` with `failure.kind:
'receipt-exhausted'`. A frame the page's carrier has not taken yet charges no
retry. Any receipt from the server ends that wait, and so does its
`not-yet-in-sync` answer for a send it retains, which states nothing; the
server answers that send again when it admits it, with its `admitted` receipt,
or when it refuses it, with the refusal's NACK when the refusal sends one.
The server answers a
duplicate of a message it admitted from the receipt record every server
instance shares, to that sender alone: with its `admitted` receipt while the
receipt is open, and with its terminal receipt once it has ended, on any
instance, whichever one admitted the send. A memory-only server
keeps no record across a restart.

Over RTC the sender sees grants but not subscriptions, so a receipted granted
send (`ack: 'receiver'`, `'all-logical-recipients'` or `'group-leader'`) expects
every session it froze: the room's, the frozen list or the one peer. A frozen session whose own snapshot gives its principal
no `subscribe`, or whose token is not `active` (a `pending` token included),
forwards the frame, delivers nothing and answers `not-subscribed` for itself,
which each relay carries on toward the origin for that one recipient. The receipt
records such a session in `lifecycle.evidence.outsideAudienceRecipientPeerIds`,
neither confirmed nor unconfirmed, while `expectedRecipientPeerIds` keeps the
frozen set, so it is the confirmed, unconfirmed, refused and outside lists
together (`refusedRecipientPeerIds` lists the sessions that refused the send in
their own word; it is always empty on `ws`). The handle reads `acknowledged` once
every expected session is confirmed or outside, at least one is confirmed and
none refused; the answer itself ends nothing and hands nothing
to WS, and a receipt whose every recipient answered `not-subscribed` stays open
until it is exhausted (`failed`, `failure.kind: 'receipt-exhausted'`). When
`rtc-with-ws-fallback` hands an admitted RTC leg to WS, the WS server keeps the
recipients its copy names as the receipt's expected set and sends only to its own audience, so
the carriers can disagree: a frozen session that never subscribes is recorded
outside at the WS dequeue when the room holds it connected, as RTC's
`not-subscribed` answer records it, and one the room does not hold connected
stays expected and unconfirmed on WS until the deadline, while one whose RTC copy already
answered `not-subscribed` and that then receives the WS copy is recorded outside
on WS too, since that copy answers with an ACK that confirms nobody. Under
`receiver` and `leader` a confirmation on `rtc` carries its recipient's
signature, which the origin verifies against the key it froze for that
recipient when it froze the audience, whichever peer forwarded it; a control
whose proof is missing or fails is refused and counts nobody. A leg the origin
could never verify (a counted recipient that registered no publication key, a
page without WebCrypto, or a receipted unicast that names no room) is refused
`unsupported` before admission, so `rtc-with-ws-fallback` hands it to WS. `hop`
and `subtree` receipts rest on the channel, and on `ws` the server attests every
confirmation.

A stored granted publication is resent only while the origin's cached snapshot
still grants it `publish`: once that snapshot shows the revoke, its next repair,
re-plan or dequeue ends the handle `rejected` with
`failure: { kind: 'refused', reason: 'no-publish-grant' }` and nothing is resent
or handed to WS. A peer serves a repair copy to a recipient only when the origin
froze it and its principal still holds `subscribe` in the peer's own snapshot. A
repair resends the stored signed frame, never re-signs it, and sends nothing
past the frame's deadline.

```ts
interface FeedItem {
    readonly headline: string;
}

const feed = rallar.messages.room<FeedItem>({
    topicId: 'room.feed',
    typeId: 'feed.item.v1',
    purpose: 'notification',
    access: 'granted'
});

const handle = await feed.send({ headline: 'goal' });
const outcome = await handle.wait({ until: ['acknowledged'], timeoutMs: 30_000 });
const failure = outcome.lifecycle.evidence.failure;
const notGranted = (failure?.kind === 'refused' && failure.reason === 'no-publish-grant') ||
    (failure?.kind === 'relay-rejected' && failure.rejection.reason === 'no-publish-grant');
if (notGranted) {
    showPublishNotGranted();
}
```

A `live` channel declares a required `publication` policy,
`{ cadenceMs, retainNewest, drain: { messages, bytes } }`: every field is a
positive safe integer within `AL_PUBLICATION_POLICY_LIMITS` (a cadence of at
most 60 000 ms, `retainNewest` and `drain.messages` at most 64, `drain.bytes`
from 512, below which no live message fits, to 4 MiB), and no field has a default. `publication` on a `command` or
`notification` channel is refused `$.publication` `unsupported`, a live channel
without it `missing-publication`, and a live channel with a durability other
than `volatile` `$.durability` `invalid-durability`. A live send is
best-effort, asks no receipt, is volatile and lives 1 s
(`AL_LIVE_CHANNEL_TTL_MS`), which `ttlMs` overrides. It names the `resourceId`
of the stream it publishes, and a send without one is refused `$.resourceId`
`missing-resource-id`. A live send that asks `reliability: 'at-least-once'` or `'fast'`, or
an at-least-once `qos.delivery`, an `ack` or `qos.ack` other than `none`, `seq`,
`orderingKey`, `ownership: 'exclusive'`, a `qos.supersedence` or a durability
other than `volatile` is refused `unsupported` at that path, thrown before a
handle opens. The channel stamps `latest-wins` supersedence keyed by the send's
stream: its sender, audience, room, topic, context, type and `resourceId`.

A live send is staged, not sent: its handle reads `staged`, and the session
paces each live channel by its policy. A stream keeps its newest `retainNewest`
staged values; a newer one displaces the oldest, which ends `superseded` with
the newest value's `replacementMsgId`. A staged value whose deadline passes
ends `expired` with no attempt, and a value whose envelope is heavier than
`drain.bytes` ends `rejected` with
`failure: { kind: 'refused', reason: 'oversized' }`. A value staged on an idle
channel, or once the channel's `cadenceMs` boundary has passed, is admitted at
once. A value staged before the boundary is admitted at the session's first
engine pass after it, or when a later value is
staged after the boundary, unless that value displaces it; on a page whose
main thread is busy that pass can take seconds, so the last value of a stream
can end `expired` there (D1248). Each boundary admits at most `drain.messages`
values and `drain.bytes` bytes, each stream oldest first, and the rest wait for
the next boundary. The streams take turns: a stream joins at the end when it is first
staged and goes back to the end once its turn is used, so one busy stream
never starves its siblings. A stream whose value expired or was cancelled
before its turn, or was refused by a limit of the session such as
`rate-limited`, keeps its turn. Over `ws` the server refuses what is over its
send rate and the page does not learn it in time, so each boundary hands over
starting at another stream; the shares are then uneven, and a stream can wait minutes
(see the [limits page](./rallar-alm-limits.md#capacity)). Two live
channels never share a budget. A late pass admits once, never a catch-up
burst. An admitted value continues as any send on its
channel's carrier and fallback. Values of one stream share the latest-wins key,
so two values admitted at one opportunity may still be conflated at carrier
admission or on receipt under backpressure: the drain budget bounds the work
per opportunity, it does not promise delivered history. When the connect
closes or the session ends, each staged value ends `failed` with
`failure: { kind: 'skipped', reason: 'disposed' }`.

**A `live` listener can be called again before its earlier call has ended.** A
page hands each live value to the listeners as it arrives, over `ws` and `rtc`
alike, and waits for none of them (D1527): no slow listener of any message holds
a live value up. Listeners are still given each value once, and never one older
than a value of its stream they were given before. A value that waited for a
listener is given once the turn that registered the listener ends, so listeners
registered together all get it. A listener that only stores or shows the value needs no change.
One that waits for something checks afterwards that it still has the newest value:

```ts
const newest = new Map<string, unknown>();

poses.onRtc(async (pose, message) => {
    const stream = `${message.senderId}/${message.resourceId}`;
    newest.set(stream, pose);
    const model = await loadModel(pose);
    if (newest.get(stream) === pose) {
        show(stream, model);
    }
});
```

With `ordering: 'edge'` the page still gives each stream's values to the listeners
one at a time.

**A `live` value can arrive before an ordinary message that was sent earlier.** The
sending page, and a page that passes the value on, send it at once, before the
messages that wait there (D1532). So a pose of round 2 can be heard before the
`command` that starts round 2. Put the round or epoch in the value, and drop a value
of another round. While a neighbour cannot take values, only the newest of each
stream waits for it; an older one ends `superseded`.

**Choosing `ttlMs` for `live` values, and hearing that nobody keeps them.**
Set `ttlMs`, on each send, to the greatest age at which a value is still worth
showing. A receiver refuses an older one, so a lifetime shorter than the way to
a player leaves that player with nothing: with 350 ms between players, 250 ms
delivered no value over `ws` and the default of 1,000 ms delivered all. Leave the
default unless an older value is worse than none.

The handle of a live value goes from `submitted` or `staged` straight to
`transport-accepted` when its channel takes the value at once. It reads `queued`
only while no channel has taken it yet, so wait for `AL_DELIVERY_ADMITTED_STATES`
and not for `queued`. Its admission is then stated after its end and counts in
`lateSettlementCount`.

A live value asks for no receipt, so its handle reads `transport-accepted` also
when a far player refused every copy. An app that sets a short lifetime declares
`onNoneKept`, which ALM 1.0 supports, to hear of that:

```ts
interface Pose {
    readonly x: number;
    readonly y: number;
}

const FIRST_TTL_MS = 250;
/** Nothing older is worth showing in this app. */
const MOST_TTL_MS = 1_000;
const MARGIN_MS = 50;

let ttlMs = FIRST_TTL_MS;
let ttlBeforeChangeMs = FIRST_TTL_MS;
let changedAtMs = 0;

const poses = rallar.messages.room<Pose>({
    topicId: 'room.live',
    typeId: 'pose',
    purpose: 'live',
    access: 'members',
    publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
    onNoneKept: ({ lateByMs }) => {
        // Reports that follow a change within a second still speak of the lifetime before it: they must not add up.
        if (Date.now() - changedAtMs > 1_000) {
            ttlBeforeChangeMs = ttlMs;
        }
        const neededMs = Math.min(ttlBeforeChangeMs + lateByMs + MARGIN_MS, MOST_TTL_MS);
        if (neededMs > ttlMs) {
            ttlMs = neededMs;
            changedAtMs = Date.now();
        }
    }
});

poses.onWs((pose, message) => showPlayer(message.senderId, pose));
poses.onRtc((pose, message) => showPlayer(message.senderId, pose));
setInterval(() => void poses.send(readOwnPose(), { resourceId: 'avatar', ttlMs }), 100);
```

The page of a player that kept nothing of the channel for 3 s, and refused at
least three values as expired, tells the sender. `peerId` is that player and
`lateByMs` is how far past its deadline the newest refused value came. While the
loss lasts the player tells again after 30 to 60 s. A kept value ends the loss, so
a player that keeps one now and then can tell again after 3 s.

- **Over `rtc`, and on the RTC leg of `rtc-with-ws-fallback`, silence says
  nothing.** A player behind a relay that drops the expired copy sees nothing and
  reports nothing: 60 of 100 lost pairs at 350 ms with a lifetime of 250 ms. A
  longer lifetime may not help there either.
- **There is no word of a recovery,** on any carrier, and a report can be lost or
  dropped by a limit. So do not mark a player as too far and wait for the mark to
  clear.
- **Keep a limit of your own.** One far player, or one that states a false
  figure about its own copies, makes older values visible to everybody. The
  example never shortens the lifetime again.
- **If `lateByMs` is large or grows, send less.** The values then wait in a
  queue, and a longer lifetime only shows older ones. Reports that need more than
  a second to come back can also lengthen the example's lifetime further than
  needed, up to its limit.
- **A player reports once a second at most,** one channel at a time, with up to
  256 senders. A second channel is told about a second later. A sender is told of
  ten players at once and of ten a second after that; the others report again
  after 30 to 60 s.
- The report goes over `ws`, only between two sessions of the values' room that
  the topic lets read them, and only to a sender connected to the same API
  process. Values sent without a room are not reported.
- The latest callback declared for a topic and type stands, for every room, and
  is not told which room a loss is about. A declaration without one changes
  nothing, and what the callback throws is logged. `onNoneKept` on another purpose
  is refused as `$.onNoneKept` `unsupported`, and one that is no function as
  `invalid-none-kept-handler`. Rallar Game's live channel (`livePublication`)
  cannot declare it today.

The other holes are on the [limits page](./rallar-alm-limits.md#carriers).

The session holds at most 64 streams, 1 000 staged values and 4 MiB of staged
envelopes across its live channels (`AL_PUBLICATION_STAGE_LIMITS`), counted
after the value's own stream drops what it displaces, so a value that displaces
the oldest of its stream frees that value's share first. A value that would still
pass one ends `rejected` with
`failure: { kind: 'refused', reason: 'capacity', limit }`, `limit` naming the
bound it would pass: `streams`, `staged-values` or `staged-bytes`, beside the
volatile bound's `admissions`, `bytes`, `age` and `tracks`. A channel may
publish more than 64 streams, up to 1,024 in use or recently used, ids used once
included: a stream refused for `streams`
keeps its turn, and once that comes before the turn of a stream that holds a
place, it takes that place. A value already `staged` can therefore still end
`rejected` with limit `streams`. `cancel()` on a
staged value removes it before its boundary: the handle ends `cancelled` with
no attempt, and the value never reaches a carrier. A value its boundary already
admitted is cancelled on its carrier, as any send is. A cancel that lands
while the carrier is admitting the value does not stop that admission; the
handle reads `cancelled` and the carrier still sends. A live send whose
`publication` differs from the channel's current one reconfigures that channel
at once: each stream keeps its newest values up to the new `retainNewest`, the
displaced ending `superseded`; a staged value heavier than the new
`drain.bytes` ends `rejected` `oversized`; and the next boundary moves to the
earlier of the scheduled one and one new cadence after the last, never a
second admission at once. No staged value's deadline is renewed.

Over `ws`, and on the WS leg of `rtc-with-ws-fallback`, the server passes a live
value on at once and stores it nowhere, on every topic and with no entry in the
topic policy (D1521). A value is stored first, as other messages are, only where
the server has something to do before it may go on: the topic has a `validate` or
an `authorize`, a proxy rule, publication grants or no fanout, the value is
addressed to the server or names no room, or the send asks for more than the
newest value, such as a fanout limit or a retry. Who is in the room is up to 1 second old,
as for a fast message, and a value the room refuses is dropped without an answer.

A volatile, best-effort, latest-wins publication, which every live send is, is
refused on a topic whose effective fanout is `outbox` (the topic's own, or a
matching proxy rule's). The page refuses it at the origin, on `ws`, `rtc` and
`rtc-with-ws-fallback` alike: the handle ends `rejected` with a `refused`
failure, reason `unsupported`, no attempt and no hand-over (see Topic Policy
below). The WS server refuses the same send at ingress, for a page that holds
an older policy: the rejection code is `unsupported`, the NACK reason is
`unsupported`, the refusal is terminal and the server enqueues nothing. A live
handle asks no receipt, so on that path it keeps `transport-accepted` and the
refusal is evidence only: `evidence.relayRejection` reads
`{ relay: 'trusted-server', reason: 'unsupported' }`, and nothing is handed to
a fallback carrier. No product topic a client sends on has an `outbox` fanout.

`rallar.messages.readUsage().publication` reads the session's stage: `lanes`
(its live channels), `streams`, `staged` and `stagedBytes` held now, `limits`
(`maxStreams`, `maxStagedValues`, `maxStagedBytes`) and `counters`, cumulative
over the connect: `staged`, `superseded`, `expired`, `refused`, `cancelled`,
`admitted` (values its boundaries handed to a carrier) and `deferred` (values a
boundary left for a later one, counted at each boundary that left them). A
connect that staged no live value reads zeros under the same limits.

`rallar.messages.readUsage().congestionEpisodes` reads how long the connect's
carriers held messages back for backpressure: `durationMs`, a bounded
histogram of each episode from a message's first deferral to the settlement of
the attempt that was not deferred again, `openEpisodes`, the deferred messages
not yet settled, and `unrecordedSamples`, the episodes it could not measure.
It is cumulative over the connect and counts every message a carrier deferred,
a relayed copy included.

**Diagnostic, outside the 1.0 surface.**
`rallar.messages.readLinkEstimateDiagnostics()` reads the connect's link
estimates (`ALOutboundLinkEstimates.Figures`): what this tab measured from the
sends it dispatched. It is not part of the ALM 1.0 public surface, and its name
and shape may change without notice until an adaptive mechanism has passed its
benefit gate (D1314). No policy reads it: no timeout, attempt count, carrier choice or
admission depends on it, nothing of it is in `readUsage()`, and the page sends
none of it to the server. Like `readUsage()` it is synchronous and throws while
the session is not connected.

- **Key.** A receipt latency estimate is kept per receipt mode (`hop`,
  `subtree`, `receiver`, `leader`) and path. Over WS the path is the
  connection, whichever room the message had: `ws.receiptLatency[mode]`. Over
  RTC the path is the peer that confirmed: one `rtc.receiptLatency` entry per
  `mode` and `peerId`. `ws.firstAnswerLatency` is one more WS estimate, for the
  connection in every mode: the time to the server's first answer to a
  message, whatever that answer confirms. `loss` and `backpressure` are per
  carrier and name no peer.
- **Sample.** The time, on the page's monotonic clock, from a message's first
  send to a receipt that confirms a peer no earlier receipt of it confirmed.
  Only a receipt of the first send counts; a message that was resent gives no
  more samples, and over RTC neither does one whose copies did not all leave
  at its first run. An estimate states `meanMs`, `variationMs`, `sampleCount`
  and `lastSampleAgeMs`.
- **Shares.** `loss.retransmittedShare` and `backpressure.deferredShare` are
  smoothed shares of messages; each states `mean` (0 to 1), `sampleCount` and
  `lastSampleAgeMs`, and each message gives a share at most one sample. A
  message gives `retransmittedShare` a 1 when a receipt wait first resends it
  (`loss.retransmittedMessages`), or a 0 when its receipt completes with no
  resend before it (`loss.firstAttemptCompletions`); one that got part of its
  receipt and was then resent gives the 1 alone, and one whose receipt never
  completes and is never resent, as a WS `receiver` send the server ends
  `timed-out`, gives none. `loss.receiptExhaustedMessages` counts the
  messages whose receipt budget was spent. The counts are cumulative over the
  connect.
- **No sample.** An absent estimate, never a figure: `undefined` for a WS
  mode, for `ws.firstAnswerLatency` and for a share, no entry for an RTC mode
  and peer. A best-effort send asks no receipt and gives none, a new connect
  starts with none, and a latency estimate or a share with no sample for 60 s
  reads as none again while the counts stay.
- **Limits.** A latency above the receipt timeout in force is never sampled,
  because the resend ends the message's sampling: on a path that slows past it
  the estimate goes stale and then idle while the retransmitted share rises,
  so read `lastSampleAgeMs` and the share together. The loss counts state
  resends, which a late receipt causes as well as a lost frame; over WS a
  `receiver` or `leader` send is resent only until the server first answers.
  A session that relays over RTC resends the copies it forwarded for other
  origins through the same carrier, so its `rtc.loss` includes their forwards
  and not its own sends alone.
  A sample ends after the sender's own store committed the receipt, so it
  includes local store time. The figures are this tab's: a durable send
  another tab dispatched gives no sample here. `openMessages` counts the
  dispatched messages no settlement has ended within 60 s; when
  `evictedOpenMessages` is above 0 the estimator let messages go at its cap of
  1 024, and the loss counts are a lower bound. `unrecordedSamples` counts
  latency samples refused as negative or not finite, not acknowledgements:
  one WS acknowledgement can refuse two (its mode's and the first answer),
  one RTC acknowledgement one per newly confirmed peer.
  `packages/shared/alm/outbound/README.md` states each rule.

`durability: 'local-checkpoint'` sits between `volatile` and `local-outbox`. The
send is admitted and dispatched from memory and spends no storage operation on
its way to the carrier; the tab that owns the session's work checkpoints what
changed into the browser database, in one IndexedDB transaction, at most once
per interval target (1 s) and when the page hides (`visibilitychange` to
hidden, `pagehide` or `freeze`), and writes nothing while nothing changed. The
next connect that owns the session's work, after a reload or in another tab,
restores the checkpoint before its first work batch: a message it reserved
retries under the lease rule, one whose deadline passed settles `expired`, and
a restored message has no handle. Receivers keep it in memory, as they keep
`local-outbox`. The limits are stated:

- **The loss window.** What was admitted after the last completed checkpoint is
  lost with the page: up to one interval target, and more when the page closes
  before its hide flush completes, since the flush is started and not awaited.
  An interrupted checkpoint leaves the previous one intact.
- **One tab checkpoints.** Only the tab that owns the session's work writes and
  restores the checkpoint. A waiting tab's `local-checkpoint` sends dispatch from
  that tab's memory, are lost with it, and read `admittedDurable: false`.
- **No positions.** A send that states a `seq` is refused `unsupported`, since a
  restored copy could reuse a position the receiver already saw, and so is a
  room send that names its ordering key alone, which would ask the session's
  outbound for a position from a head the checkpoint lane does not keep; the
  ordering key alone outside a room and latest-wins sends are admitted.
- **Lag follows `onStorageUnavailable`.** A checkpoint store's `health` reads
  `delayed` once a checkpoint write failed or its oldest unsaved change is two
  interval targets old (a throttled timer); beyond the recovery-lag bound (10 s)
  it reads `failing` with cause `checkpoint-lag`. While a checkpoint store reads
  `failing`, for that lag or any other cause, new `local-checkpoint` sends
  follow the channel's `onStorageUnavailable` (`failed` with
  `storage-unavailable`, or one volatile send with a `durabilityDowngrade`)
  until a checkpoint completes. A browser without IndexedDB refuses them with
  cause `missing`, as it refuses durable sends.

The browser composition sets the interval target and the recovery-lag bound on
the store factory's input (`checkpointIntervalMs`, `checkpointLagBoundMs`),
1,000 ms and 10,000 ms by default
(`AL_CHECKPOINT_DEFAULT_SETTINGS`); no app-facing option exposes them yet.

Two tabs of one session share its durable stores, and one of them drains them:
where the browser has the Locks API, the tab holding the session's
durable-owner lock sends the session's durable messages, and when its connect
ends the next tab takes over and sends what it left; a message the earlier tab
was still sending is retried once its lease ends, at most 16.6 s after.
The server keeps one WebSocket per session, so only one tab of a session is
connected at a time: the tab whose WebSocket ticket was issued last. When two
tabs connect at the same moment, the older ticket's connect is refused and that
tab is told only a failed socket; see
[the limits page](rallar-alm-limits.md#delivery-and-repeats). Otherwise, when a
second tab connects, the server closes the first tab's socket with code 1000 and
reason `connection-replaced`, and that close
ends the first tab's connect: `rallar.ws.onLifecycle` delivers the `close` and
then `disconnected` with reason `connection-replaced` (only the `disconnected`
when the socket was replaced before the connect completed, which then
rejects), the tab releases the lock, and a send from it is refused at the call
until it calls
`rallar.connect()` again, which replaces the other tab in turn. The tab that
replaced it sends what the replaced tab had admitted, and a handle the replaced
tab holds for a send that had not ended reads `unobservable` at once, since
that tab can no longer hear how the send ends. The same hand-over
follows a disconnect, a close and a reload; a tab waits for the lock only from
its own connect until the earlier tab's connect has ended. Over
`BroadcastChannel` a waiting tab's durable send reaches the owner
at once, and its handle reads the settlements stated for it: the owner relays
its own, and any tab that admits the acknowledgement relays that. A handle's
`cancel()` and the RTC→WS fallback hand-over reach only the tab that issued
them: the owner's live RTC attempt is not aborted, and the receiver
deduplicates by msgId. Without `BroadcastChannel` the owner finds the waiting
tab's message on its idle cadence. Two tabs whose builds differ in the
channel's envelope version, as a build from before the receipt's refused lists
and one from after do, ignore each other's channel messages: they behave as
tabs without `BroadcastChannel` do, and a waiting tab's handle reads no relayed
settlement; see [Upgrade skew](rallar-alm-limits.md#upgrade-skew). Without the
Locks API every tab sends its own, as before.

The server closes the first tab's socket as `connection-replaced` also when the
two tabs are connected to two API processes of a cluster on PostgreSQL:
normally within milliseconds, and within about 15 s where the notice between
the processes is lost;
[the handover between API processes](../packages/shared-server/docs/persistence-and-replay.md#handover-between-api-processes)
states the cases that take longer. Where the second tab's connection is not
open when the first tab's socket is closed, because its connect failed after
it was stored or its socket closed again, the close has code 1012 and reason
`replacement-not-open` instead. That close does not end the first tab's
connect: the tab reconnects by itself, as after a restart of the server, so
that the session is not left without a connected tab. One case is left: where
no notice arrived, the first tab's process goes by the database, which counts
a connection as open from the moment its connect is stored. The first tab is
then told `connection-replaced` although the second tab's socket never opened;
[the limits page](rallar-alm-limits.md#delivery-and-repeats) states it ("a
session can be left with no connected tab").

A browser without IndexedDB has no durable storage and no memory stand-in:
each connect decides that once, and its durable sends follow the same rule
without reaching the carrier. Any other storage failure is tried again by the
next durable send. The first durable or `local-checkpoint` admission of a
connect asks for persistent storage: it reads `navigator.storage.persisted()` and, unless the
origin already persists, calls `navigator.storage.persist()`; the send awaits
neither, and the outcome arrives as a `persist` event on the storage
diagnostics port. A denial is asked again by the next connect.

The browser keeps one ALM database per scope, named
`rallar-al-runtime:<applicationId>:<workspaceId>` with each part URI-encoded;
the database of earlier releases is left for the browser to evict. The
`storage` diagnostics port (`setDefaults({ diagnosticsPorts: { storage } })`,
`RallarDiagnosticsPortsInput.storage`) replaces `onStorageReset` and receives
every `ALStorageEvent`.

The canonical ALM opener creates a genuinely absent database. At this document's
first open of a database of another schema (a store/index mismatch, or a missing,
different or undecodable schema identity, older or newer), it empties the database
and recreates the current stores and identity in one IndexedDB upgrade, in place,
and reports a `reset` with reason `schema-mismatch`. Every record of every store is
deleted, for every session of that scope. A document that opened the database before
refuses another schema with `ALStorageSchemaMismatchError` and keeps it: a tab of the
other build must reload. That refusal is the storage failure `superseded`: a durable send
answers it as any storage failure (`failed` with `storage-unavailable`, or one volatile send
where the channel asks for it), the store states it on `health`, and `pageReload` signals
`storage-reclaimed`. An identity or store schema that cannot be read is a storage
failure (`ALStorageUnavailableError` with its original Error cause) and keeps the
database; so does an upgrade that a connection not yet closed on `versionchange` blocks,
an upgrade that fails, and a reclaim that another build's open made first (`open-failed`,
which the store's readiness tries again). Acquired handles close on failure. See the
[upgrade rule](./rallar-alm-upgrade-rule.md#reclaiming-an-unreadable-browser-store).

- `reset`: the database was emptied and recreated (`ALStorageResetEvent`), with
  the database name and the current schema id. Reason `other-context`: the opener
  observed another context's recreation after this document recorded
  `versionchange`. Reason `schema-mismatch`: this document's first open reclaimed a
  database of another schema; the event adds `foundSchemaId` (the schema id it
  held, `null` when none decoded) and `deletedRecords` (every record of every store,
  the old identity row included). A database-wide cleanup's reset names the
  database instead of a store; a cleanup reclaims a database of another schema as
  any first open does;
- `recovery`: what a durable store found when its lane started, once per store
  and connect (`ALStorageRecoveryOutcome`: `restored`, `expired-at-recovery`,
  `storage-created` or `storage-reset`). The session's inbound store is shared
  by the WS and RTC lanes and reports once per lane, as `<store id>/ws` and
  `<store id>/rtc`. A creation or reset of the database is reported by each
  store of the connect that found it; a later connect reads the database as it is,
  except after a cleanup's reclaim, which each store of the next connect to open
  the database reports;
- `health`: a store's `ALStorageHealthState` on each change of status
  (`ALStorageHealthStatus`) or of the failure's cause only, `failing` at the
  first storage failure and at the first later failure of each other cause, and
  `healthy` at the first commit after it, with the failure as `lastFailure`; a
  cause already stated while failing is not stated again until that commit; a
  database evicted under the document reads `failing` with cause `evicted`, and one
  another build reclaimed under a document that opened it before reads `failing` with
  cause `superseded`. A
  checkpoint store (`browser-ws-client-checkpoint:<sessionId>`,
  `browser-rtc-overlay-checkpoint:<sessionId>`) also reads `delayed` once a
  checkpoint write failed or its oldest unsaved change is two interval targets
  old, with that age as `oldestUnsavedAgeMs`, and `failing` with cause
  `checkpoint-lag` beyond the recovery-lag bound;
- `persist`: the outcome of the connect's one persistence request
  (`ALStoragePersistOutcome`);
- `recovery-owner-invoked`: the `ALInboundResyncCursor` the browser handed a
  typed channel's recovery owner (below), once per ordering track while it goes
  on resynchronizing, stated even when the owner throws. It names no store;
- `ordering-tracks`: the number of ordering snapshots (`tracks`) an inbound
  store holds after the eviction a newly opened track runs (D191), from the
  session's IndexedDB store under its store id and from its memory pair as
  `<store id>/volatile`. A failed eviction states nothing;
- `delivered-markers`: the number of delivered markers (`markers`) an inbound
  store holds after the eviction a newly written marker runs, at most 256, under
  the same store ids as `ordering-tracks`;
- `conversations-listed`: a session inbound lane's first list of its
  conversations ended, so the reads of its start-up are over though it may have
  run no work; once per lane and connect, as `<store id>/ws` and
  `<store id>/rtc`.

Room channels add room defaults and default `send(...)` to the existing
`rtc-with-ws-fallback` strategy. This scopes sends; `onWs(...)` and
`onRtc(...)` still subscribe by topic/type. Their callbacks receive the full
`RallarMessage<T>`, and room sends that use a `roomRef` carry the target
`GroupRef` in `message.raw.targets`. A message is dispatched only to the
listeners of the carrier it arrived on, so register the listener on both
carriers. Validate the target reference with `isSameGroupRef` before accepting
an inbound payload:

```ts
import type { RallarMessage } from '@shared-web/browser/rallar.ts';
import {
    AL_DELIVERY_ADMITTED_STATES,
    isALDeliveryAdmitted
} from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

interface RoomChatMessage {
    readonly text: string;
}

const roomSession = await rallar.rooms.enter('lobby');
const roomChat = roomSession.message<RoomChatMessage>('chat');

const acceptRoomChat = (
    payload: RoomChatMessage,
    message: RallarMessage<RoomChatMessage>
): void => {
    const targets = message.raw.targets;
    const targetRoomRef = targets?.mode === 'multicast'
        ? targets.groupRef
        : targets?.mode === 'broadcast' && targets.scope === 'room'
        ? targets.groupRef
        : undefined;
    if (targetRoomRef && isSameGroupRef(targetRoomRef, roomSession.roomRef)) {
        console.info(payload.text);
    }
};

roomChat.onRtc(acceptRoomChat);
roomChat.onWs(acceptRoomChat);

const handle = await roomChat.send({ text: 'hello' });
const outcome = await handle.wait({ until: AL_DELIVERY_ADMITTED_STATES, timeoutMs: 5_000 });
if (!isALDeliveryAdmitted(outcome.lifecycle)) {
    console.warn(
        'Chat delivery degraded',
        outcome.lifecycle.state,
        outcome.lifecycle.evidence.reason
    );
}
```

`send(...)` returns a `RallarMessageHandle` immediately, with a stable
`msgId`, before admission resolves. `handle.wait(options?)` resolves once the
lifecycle reaches one of `options.until` or any terminal state (or times out
or aborts per `options.timeoutMs`/`options.signal`). `AL_DELIVERY_ADMITTED_STATES`
is every state past `submitted`, so a `wait(...)` using it resolves as soon as
the lifecycle leaves `submitted`, at `staged` for a live send. A `pending`
verdict, and an unroutable or refused first leg that the strategy hands to its
fallback carrier, leave the handle `submitted`; the wait resolves on the next
settlement.
`isALDeliveryAdmitted(outcome.lifecycle)`
then reports whether the resolved state is `accepted`, `queued`,
`transport-accepted`, or `acknowledged`. It is false for a healthy `staged`
live send, which is pending, not degraded: a live caller waits for its own
terminal state instead. Surface every other outcome to the product as degraded
or failed delivery.

`failed` with `failure.kind: 'receipt-exhausted'` means that the send was not
confirmed in time, not that it did not arrive: some or all of its recipients can
have it. The library shows a repeated copy of one message once, but an app that
sends the same content again sends a new message, and a recipient that has the
first gets both. Give the content an id of your own where that would do harm.

### Topic Policy

A topic's fanout and participation are declared on the WS server
(`ws.defineTopic`, the router's `defaultFanout`, `allowImplicitUserTopics` and
`maxPayloadBytes`, and proxy rules; see Server Application). The server states
those declarations as `wsTopicPolicy` in the `/api/config` response:
`defaultFanout`, `allowImplicitUserTopics`, `maxPayloadBytes` (the router's own
payload limit, required), `topics` (each `topicId`, `typeId` where the
declaration names one, `participation`, `scope` where the declaration names
one, its resolved `fanout`, `maxPayloadBytes` where the declaration names one,
and `allowsFast` where it names it) and `proxyRoutes` (each a selector `from`, its own `fanout` where it names
one, and `suppressDefaultFanout`). No callback or producer list is stated. The
page reads the response at every connect and refuses a response without a valid
`wsTopicPolicy`; a policy without `maxPayloadBytes` is not valid.

Before each carrier leg the page asks that policy the questions the server's
ingress asks, with the same functions (`packages/shared/api/ws-topic-policy/`),
so `ws`, `rtc` and `rtc-with-ws-fallback` give one answer. A refusal settles
the handle `rejected` with a `refused` failure and no attempt, and is not
handed to the other carrier:

- a send whose payload is over the `maxPayloadBytes` its topic's declaration
  states: `oversized`, on every carrier. The page counts what the server's
  ingress counts, the UTF-8 bytes of the payload resource, with the same
  function. A declaration that names a type binds that type only;
- a send on a topic the server carries that no declaration limits (an implicit
  topic, or a declared one that states no limit), with a payload over the
  policy's own `maxPayloadBytes`: `oversized`, on every carrier. A topic the
  server does not carry is a peer-only topic, which that limit does not bind.
  The page's own payload limit, 64 KiB by default, answers first with the same
  reason, so this is felt only on a server that sets its limit lower;
- a live publication on a topic whose effective fanout is `outbox`:
  `unsupported`, on every carrier;
- a send with `reliability: 'fast'` on a topic that does not allow it, one that
  names no room or addresses the server, one that asks for a receipt, an order, a
  claim, storage, a retry, a repair or a replacement, and one whose strategy is `rtc`: `unsupported`, and the reason names the setting.
  A declared topic allows it when its declaration says `allowsFast`. A topic with
  no declaration allows it when its id starts with `room.fast.` or `app.fast.`,
  the server carries it, `defaultFanout` is `live-only` and no rule in
  `proxyRoutes` meets the message ([D1522](decisions/alm/d1522.md#d1522));
- a send on a granted topic (its id starts with `room.granted.`, or the policy
  declares it `granted`) without `publish` in the
  page's cached room: `no-publish-grant`, on every carrier, whatever the channel
  or lane declared; one that names no room: `unsupported`;
- a send on a channel declared `granted` whose topic is not granted:
  `unsupported`, on every carrier;
- a send on a topic the policy declares `scope: 'room'` that is not granted,
  whose targets carry no room `GroupRef`: `unauthorized`, on every carrier. A
  world send names no room, nor does a unicast that states no `GroupRef`; a
  bare room id is not a room identity. The router refuses the same send
  `unauthorized` before its room authorizer. Two roomless sends never reach
  this check: the page refuses at the call a world send on a `room.` topic
  (`$.topicId`, `world-on-room-topic`) and a room or principal send that
  resolves no room (`missing-room`, `missing-room-ref`). A client that sends
  either anyway meets the WS service before the router: a world send on a
  `room.` topic, or a principal send that names no room, gets `malformed` (NACK
  `no-route`); a room broadcast that names no `GroupRef` does not decode, and
  the service drops it with no answer;
- a WS leg on a topic the server does not carry (implicit topics off and no
  declaration, or a type a granted topic's declarations do not name):
  `unsupported`. An RTC leg carries such a topic: it is a peer-only topic, and
  no fanout rule binds it, since the server holds no copy of it. Under
  `rtc-with-ws-fallback` the send rides RTC, and a hand-over to WS ends it
  `rejected` at the origin; under `ws-then-rtc` the refused WS leg is handed to
  RTC, the one refusal here that is.

A fast send that passes is written to the open WebSocket in the caller's turn, once. It enters no outbox, and
its handle ends there: `transport-accepted`, `failed` with `no-route` on a closed socket, or `rejected` with
`congested` when the socket holds 128 KiB unsent, where the outbox stops writing too. What the server refuses or drops after that does not
change the state. See
[Sending fast](./rallar-alm-guide.md#sending-fast).

Two differences stay by design. A fanout says what the WS server does with its
own copy, so a send on a topic whose fanout is `none` still reaches the room's
peers over RTC. And the page does not know a topic's `validate` or `authorize`
callback: the server answers those after the send, as before.

A declared limit binds a peer-to-peer send that no server would have carried.
The CRDT topics declare one (16 KiB for an update, 64 KiB for a sync frame), so
a CRDT update over 16 KiB, which peers used to receive over RTC while the
server refused it, is now refused at the origin on both carriers. CRDT refuses
such an edit before it is applied: the mutation method answers `Left`, and the
edit is not applied. An update applied before the page knew the limit stays
pending and is listed failed (see [A refused update](#a-refused-update)).

**Limits:** the policy is the one the page read at its last connect.
Declarations change only when the server is deployed; a page that stays
connected across a deploy keeps the old policy until it connects again, and
until then the server's refusal answers after the send. Over RTC no server
answers: between two pages that hold different policies, a frame on a topic one
reads as granted and the other does not is judged by the grants of the
receiver's snapshot, whether its origin marked it granted or the receiver reads
its topic as granted. It is delivered only from a sender that holds `publish`
there to a subscribed session, and is otherwise dropped or only forwarded, with
no answer (`no-publish-grant`). A page that only receives on
a channel declared `granted` whose topic is not granted gets no signal: it
receives the topic as a `members` topic, on both carriers. A page
from this build cannot connect to a server that predates `wsTopicPolicy` or its
`maxPayloadBytes`: it refuses the `/api/config` response, so deploy the API
before or with the web app. A page from an older build ignores the policy's
`maxPayloadBytes` and a topic's `scope`. Over WS the server answers
its send over the router's limit (`oversized`, NACK `overloaded`) and its
room-scoped send that names no room (`unauthorized`) after the send; over RTC
nothing checks either.

### Replies

An acknowledgement is protocol acceptance, not an application answer. A request
gets its answer as a separate reply message, correlated by id.

- **`corrId`.** Every message has one. A send that passes no `corrId` correlates as
  its own `msgId`, and the wire carries `actions.corrId` only when a send passes
  `corrId` to re-ask under an earlier request's correlation (a non-empty string of
  at most 128 UTF-8 bytes; anything else is refused with the issue `$.corrId`).
  `handle.corrId` states it. `handle.replyToMsgId` is the request a reply answers,
  absent on any other message; no send input sets it.
- **`handle.awaitReply<T>({ timeoutMs, signal? })`.** The timeout is required, and
  the call never throws. It resolves with the request's `lifecycle` and a `status`:
  `replied` (with `reply`, a `RallarMessage<T>` whose payload is unvalidated: the
  caller validates it), `timeout`, `aborted`, `undelivered` or `unanswerable` (with
  `issues`). `T` has no default, so the call names it.
- **Three clocks.** The ACK timeout ends one receipt attempt, the message deadline
  (`ttlMs`) ends the request's lifetime, and `timeoutMs` ends only this wait. A
  `timeout` leaves the request alive and claims no failure; the first `timeout`
  ends every wait of that request, and later waits read `timeout` at once.
  `aborted` ends only its own wait.
- **`undelivered`.** The request is terminal in a state other than `acknowledged`
  (`rejected`, `failed`, `expired`, `superseded`, `cancelled`, `unobservable`), so
  no reply can arrive through this observation; `transport-accepted` counts as
  delivered when the send awaits no receipt. A request deadline that lapses during
  the wait also ends it `undelivered`. A reply that arrives after the deadline is
  still matched and kept, so a later `awaitReply` resolves `replied`. `lifecycle`
  says why, unless the registry released the request (eviction, session end),
  which ends the waits `undelivered` whatever its lifecycle.
- **One reply.** The first accepted reply resolves every open wait and is kept for
  a later `awaitReply`. A unicast request accepts a reply only from its addressee;
  an audience request accepts one from any sender. A second reply, a reply after
  the first wait timed out, a reply from another sender, and a reply to a request
  this page no longer retains are dropped, each with a payload-free inbound
  diagnostic: `reply-late` (cause `replied`, `timed-out` or `unobserved`) or
  `reply-wrong-responder`. The reply slot lives in the delivery registry's entry,
  so the registry's retention bounds it: terminal entries for 60 s and 512 entries,
  with an entry whose reply wait is open outliving the age rule. A request that
  resumes after a reload has no handle and no slot.
- **`message.reply(payload, { typeId?, ttlMs? })`.** A received `RallarMessage`
  replies to its sender's session: a WS unicast on the request's topic, in the
  request's room when it named one, under the request's correlation, with the
  `command` purpose's defaults (at-least-once, receipted, 30 s). Without `typeId`
  the reply takes the request's type. It resolves to an ordinary
  `RallarMessageHandle`. A room reply is sent in the room's id even when the request
  used another `contextId`, and a request on a topic that WS cannot carry rejects
  with the issue `$.topicId`. Room and people state events
  (`RallarStateEventMessage<T>`, the message without `reply`) cannot be replied to.
- **WS only.** A reply travels over WS whatever carrier the request used. A reply
  that arrives over RTC is not matched: when the page subscribes to its type over RTC
  it is dropped with `reply-late` (cause `unobserved`), even while the request is
  awaited. A reply never reaches an
  `onMessage` subscriber of its type.
- **`unanswerable`.** A reply is a WS unicast on the request's topic, and WS carries
  only a topic that starts with `app.` or `room.` and is not reserved. A request on
  any other topic has no reply, so its `awaitReply` resolves `unanswerable` at the
  call, whatever the request's lifecycle: no timer is armed and `timeoutMs` is not
  waited. `issues` holds the `$.topicId` issue the responder's `reply()` rejects
  with, `invalid-ws-user-topic` or `reserved-ws-topic`. Only a send that stays on
  RTC can be such a request: `messages.rtc.send`, a channel's `sendRtc`, or a send
  under `strategy: 'rtc'`, each of which takes its `typeId` as the topic when it
  names no `topicId`. Any send that may travel WS is itself refused such a topic at
  the call, with the same issue. A request over RTC on an `app.` or `room.` topic
  is answered over WS like any other.

```ts
const asks = rallar.messages.room<AskPayload>({
    topicId: 'room.assist',
    typeId: 'assist.ask.v1',
    purpose: 'command',
    access: 'members',
    roomId
});
const handle = await asks.sendWs({ question: 'where next?' }, { peerId: serverPeerId });
const outcome = await handle.awaitReply<AnswerPayload>({ timeoutMs: 5_000 });
if (outcome.status === 'replied') {
    const answer = decodeAnswer(outcome.reply.payload);
}

rallar.messages.ws.onMessage('assist.ask.v1', async (message) => {
    await message.reply({ answer: 'north' });
});
```

The server answers with `newALReplyMessage(request, { senderId, typeId, payload })`;
the RallarAI WebSocket topic does so for each request (see `docs/rallar-ai-recipes.md`).

### Trace

Every message carries a trace, `id.traceId`: 1 to 128 characters of `[A-Za-z0-9_-]`.

- **The send input.** A send takes an optional `traceId` to link it to an earlier
  operation's trace. A trace outside the grammar is refused with the issue
  `$.traceId` before anything is queued. A send without one starts a trace of its
  own, the random part of its message id. A send without a `resourceId` names that
  same random part as its resource.
- **The handle and the message.** `handle.traceId` and `RallarMessage.traceId` read
  the envelope's trace. Retries, the RTC-to-WS fallback, repair and checkpoint
  restore keep it.
- **Replies.** `message.reply(...)` and `newALReplyMessage` copy the request's
  trace, as they copy its correlation.
- **Server messages.** A message the server sends for a command carries that
  command's trace, which is the HTTP request's `x-request-id` or the WS command's
  envelope trace. A control (ACK, NACK, receipt) carries its subject message's
  trace.

### Message Audiences

A send addresses one audience. `room`, `principal` and a fixed list are room
audiences: each names its room (`roomId` or `roomRef`) and resolves to that
room's live sessions at the sender's room snapshot, minus `exceptPeerIds`, on
both carriers. On a granted topic, RTC alone refuses as `unsupported` a send that
names only `exceptPeerIds` and asks a `receiver` or `all-logical-recipients`
receipt, since its origin never freezes that audience there; under
`rtc-with-ws-fallback` WS carries it instead. On a members topic RTC freezes and
sends it. `world` and `all` name no room (D156).

| Audience   | Who receives it                                                               | Send input                                                       | RTC                                                                 | WS                                                               | Receipts                                                                                                                              |
| ---------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| room       | The room's live sessions                                                      | the room; `scope: 'room'`, the default for a send that names one | multicast, its audience frozen at the origin                        | `broadcast/room`                                                 | `receiver` and `all-logical-recipients` over the frozen audience; `group-leader` from the room's director (see Acknowledgement Modes) |
| principal  | The principal's live sessions in the room                                     | the room and `principalId`, with `scope: 'principal'`            | multicast, its frozen audience narrowed to the principal's sessions | `broadcast/principal` naming the room's `groupRef`               | as `room`, over the narrowed audience                                                                                                 |
| fixed list | The listed sessions that are live in the room                                 | the room and `recipientPeerIds`, with room scope                 | multicast, its frozen audience narrowed to the list                 | `broadcast/room` with `recipientPeerIds`                         | as `room`, over the narrowed audience                                                                                                 |
| world      | Every authenticated live connection in the sender's application and workspace | `scope: 'world'`                                                 | refused `unsupported`                                               | `broadcast/world`, bound to the connection's authenticated scope | none                                                                                                                                  |
| all        | Every authenticated connection the server holds, across scopes                | none: the server's `toAll` and its own publications              | refused `unsupported`                                               | a client's `all` is refused `unauthorized`                       | none                                                                                                                                  |

`messages.rtc.send`, `messages.ws.send` and a room channel's options take
`principalId` and `recipientPeerIds`; a send's `scope` is `'room'`, `'world'` or
`'principal'`. A WS send that names a room, or resolves the default room, takes
room scope unless it states another, and one that names neither reaches the
sender's `world`. The input validator returns every issue at once:
`scope: 'principal'` needs the room and `principalId`, and a `principalId` needs
`scope: 'principal'`; `recipientPeerIds` needs room scope and holds 1 to 256
unique session ids; a send names `principalId` or `recipientPeerIds`, never
both; a send that states room or principal scope and resolves no room is refused
like a room send without one (`missing-room`), while a `recipientPeerIds` send
that names no room and has no default room resolves to `world` and is refused
`fixed-audience-requires-room-scope`; and a `world` send on a `room.` topic is
refused `world-on-room-topic` before either carrier admits it. A WS scope other
than the three is refused with "WS scope must be room, world, or principal.".

A principal or list audience is narrowed, never widened: a `principalId` with no
live session in the room leaves an empty audience, which settles as an empty
room audience does, and a listed session that is not in the room is dropped
silently while another listed one is there.

A list can leave nobody who is in the room: it names only your own session,
sessions that are not there, or those and sessions in `exceptPeerIds`. Such a
list is refused when it asks a `receiver` or `all-logical-recipients` receipt
(D1433), and the handle ends `rejected`:

- **`ws`.** The server decides from the room as it is now. `failure.kind` is
  `relay-rejected`, reason `unauthorized`. The server refuses the list before it
  does anything, so its own handlers do not get it. A list that names the server
  is taken by the server.
- **`rtc`.** The page decides from the room as it sees it, with
  `failure: { kind: 'refused', reason: 'unauthorized' }`, and sends nothing. An
  old room view refuses a list the server would deliver.
- **`rtc-with-ws-fallback`.** The list goes to WS, where the server decides as
  above.

On a granted topic a listed player who is in the room without `subscribe` counts
as not there. With `ack: 'none'` nothing tells you.

Principal and list sends are both room sends: they carry the room's
`minSnapshotVersion` and `rosterVersion` and are fenced as any room send (see
Membership Fencing below), the RTC origin freezes the narrowed audience at its
`snapshotVersion`, and the WS server admits the narrowed audience as the room
audience its receipt expects and its repair serves (D159).
Receivers enforce the audience on both carriers: an RTC peer delivers a narrowed
multicast only when the frozen audience names it, and the shared planner
delivers a room broadcast that carries `recipientPeerIds` only at a listed
session and relays it only to listed children. On RTC a principal or list
multicast still travels the room's overlay, so room peers that are not
recipients relay its bytes; only the audience delivers it. A WS client trusts
the server's resolution. Relic Hunters sends its AI suggestions to the asking
hunter's principal over WS, and its server publishes each hunter's recorded
action and refused-command text to that hunter's principal in the room, where
only the session that sent the command uses it (D168).

The strategy picks the carrier per audience (D157):

| Audience                    | `ws` | `rtc`                                              | `rtc-with-ws-fallback`                                   | `ws-then-rtc`                                                       |
| --------------------------- | ---- | -------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------- |
| room, principal, fixed list | WS   | RTC                                                | RTC, then WS on a fallback trigger                       | WS, then RTC on an admission fallback trigger                       |
| world                       | WS   | admitted on RTC, refused `unsupported`, `rejected` | WS at once: no RTC leg and no `carrierFallback` evidence | WS at once, as on the left                                          |
| one peer (`peerId`)         | WS   | RTC                                                | RTC, then WS on a fallback trigger                       | refused at the call on a members channel: `$.peerId`, `unsupported` |
| the server's peer id        | WS   | refused at the call: `$.peerId`, `unsupported`     | WS at once: no RTC leg and no `carrierFallback` evidence | refused at the call, as for one peer                                |

"Carrier-unsupported" is the existing refusal `unsupported` on the carrier that
cannot carry the audience: no new state or value. The server is no RTC peer, and
only the connect names its peer id (`webSocketQueueBox.serverPeerId`), so a send
to it is told apart there: `rtc-with-ws-fallback` sends it over WS, the one
carrier the server has, and `rtc` refuses it at the call. Under
`rtc-with-ws-fallback` a send to the server takes exactly the checks `ws`
applies, in its room or out of one and whatever its scope (`world` or
`principal` too), and every peer send waits for the connect to learn whether its
addressee is the server before it is checked; its payload is still fixed, and on
an edge-ordered channel its position in the peer's stream taken, at the call, so
a later `ws` or `rtc` send to that peer comes after it. A send to any other peer then takes the RTC peer checks (ruled 2026-12-09). Either route addresses the room, and the room's reference, that the page gave at the call, even if the page's rooms changed during the connect: a send to another peer called in no room is refused `missing-room`, and one whose room had no reference at the call is refused `missing-room-ref`. A `world` send on `rtc` is
admitted on RTC, refused there, and its handle ends `rejected` with refusal
`unsupported`. An RTC leg handed to WS never reaches beyond its audience (D80): once
the RTC origin has frozen it, WS carries the frozen multicast, whole or less the
recipients that have confirmed (D1440, A hand-over to WS, above); handed over
before its freeze, it goes as the principal broadcast naming its room or the
listed room broadcast it was sent as.

The WS server binds what it resolves to the sender's scope (D100, D158): a
client's `world` broadcast reaches only connections authenticated in the
sender's application and workspace, on every instance, since the cluster notice
of a live `world` send carries that scope, and the topic's fanout alone
delivers it, once to each such connection, so a topic with fanout `none` relays
no client `world` broadcast; a client's `principal` broadcast must
name its room's `groupRef` in the sender's scope; and a client envelope whose
broadcast scope is `all` is refused `unauthorized` at ingress, before routing,
and reaches no one; a client's principal broadcast that names no room, and a
`world` broadcast on a `room.` topic, are refused `malformed`. No client room,
principal, list or `world` send returns to the session that sent it. `all` is not a browser send input; the
server router's `toAll` and its own publications keep it.

```ts
interface PartyNote {
    readonly text: string;
}

const notes = rallar.messages.room<PartyNote>({
    topicId: 'room.party.note',
    typeId: 'party.note.v1',
    purpose: 'notification',
    access: 'members'
});

await notes.send({ text: 'for my other devices' }, {
    scope: 'principal',
    principalId: myPrincipalId
});
await notes.send({ text: 'for two hunters' }, { recipientPeerIds: [aliceSessionId, bobSessionId] });
await rallar.messages.ws.send({
    topicId: 'app.news',
    typeId: 'news.v1',
    payload: { text: 'server maintenance at noon' },
    scope: 'world'
});
```

`ai.broadcastJson(...)` (see [RallarAI recipes](rallar-ai-recipes.md)) takes
`scope: 'room' | 'principal'`, `'room'` by default, and `principalId`, which
`scope: 'principal'` requires: the generated result then reaches the
principal's sessions in the room instead of the whole room.

### Acknowledgement Modes

A send's `ack` (or `qos.ack`) names who confirms it. A confirmation is the ALM
ACK a session sends when its ALM admits the message, never the application's
handling of it; an application's answer is a message of its own.

| Mode                     | Who confirms                                                                                             | Audiences                                                                | Default for                                          |
| ------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------------------- |
| `none`                   | nobody: `transport-accepted` is terminal                                                                 | every audience                                                           | a lane send, a `best-effort` send and a `world` send |
| `receiver`               | the addressee of a unicast; every session of the frozen audience of a room, principal or fixed-list send | a unicast (over WS one that names its room), room, principal, fixed list | a `command` channel                                  |
| `all-logical-recipients` | as `receiver`: one algorithm                                                                             | as `receiver`                                                            | a `notification` channel                             |
| `group-leader`           | the room's director session alone                                                                        | room, principal, fixed list                                              | nothing                                              |

`group-leader` addresses the room's leader: the session the room's group
metadata appoints as director (`director.appoint`, see Director above) when
that session is among the room's active sessions at admission (D164). The
carrier that admits the send resolves it from the room snapshot it holds -- the
RTC origin from its own room snapshot, the WS server from the snapshot its room
authorizer reads -- and freezes the send's audience to that one session at the
snapshot version it read; the send stays a room send and is fenced as one (see
Membership Fencing below). Only the director delivers it, and the director's
ordinary ACK is the one confirmation its receipt expects, so the handle reads
`acknowledged` when that ACK arrives; its `receiptAlgo` reads `leader`. Over RTC
the message still travels the room's overlay, so room peers that are not the
director may relay its bytes. A succession after admission does not move the
frozen leader: the receipt keeps expecting the session it froze and ends
unconfirmed if that session never answers, and a resend is admitted against the
current appointment; an RTC leg the fallback hands to WS after a succession is
refused `no-leader` by the server, since the session it froze is no longer the
director. No leader epoch rides the wire, and the carriers judge presence only:
the heartbeat freshness `director.status(...)` reports as `isFresh` stays the
application's check.

The send is refused `no-leader` when the room has no director at admission (no
appointment, or an appointed session that is not among the room's active
sessions), when the sender is the director, since a sender is never in its own
audience, and when the director is outside the audience the send names after
its exclusions: a fixed list, or a principal other than the director's, that
leaves the director's session out, or `exceptPeerIds` that name it (D165). The
RTC origin refuses it at its own admission, before any attempt; the WS server
refuses it at ingress with a `no-leader` NACK after the frame left. The handle
ends `rejected`: on RTC with `failure: { kind: 'refused', reason: 'no-leader' }`,
on WS with `failure: { kind: 'relay-rejected', rejection }` and
`evidence.relayRejection` reading `{ relay: 'trusted-server', reason: 'no-leader' }`.
`no-leader` is no fallback trigger: the other carrier reads the same
appointment, so `rtc-with-ws-fallback` and `ws-then-rtc` end `rejected` without
a second leg.

`group-leader` needs a room (D166): a carrier refuses it `unsupported` on a
unicast, a `world` send or the server's `all`, and the browser validator
refuses a `group-leader` send that names a `peerId` or `scope: 'world'` before
either carrier admits it. A send that asks for the `leader` receipt through
`qos.ack` alone, without `ack: 'group-leader'`, is refused `unsupported` on
both carriers: only the `group-leader` ack narrows its audience to the director.

```ts
interface MoveIntent {
    readonly dx: number;
}

const intents = rallar.messages.room<MoveIntent>({
    topicId: 'room.match.intent',
    typeId: 'match.intent.v1',
    purpose: 'command',
    access: 'members'
});

const handle = await intents.send({ dx: 1 }, { ack: 'group-leader' });
const outcome = await handle.wait({ until: ['acknowledged'], timeoutMs: 30_000 });
const failure = outcome.lifecycle.evidence.failure;
const noLeader = (failure?.kind === 'refused' && failure.reason === 'no-leader') ||
    (failure?.kind === 'relay-rejected' && failure.rejection.reason === 'no-leader');
if (noLeader) {
    console.warn('The room has no director to confirm the intent.');
}
```

### Exclusive Ownership

A send's `ownership` is `'shared'`, the default, or `'exclusive'`. A `shared`
send reaches its audience and takes nothing. An `exclusive` send claims its
resource key for the sending session (D171): the key is the room's `GroupRef`
scope (application, workspace and group, since the same group id can exist in
another scope) with the send's `topicId`, `contextId` and `resourceId`. The
exclusive claim is decided where the WS server admits the send, and it has three
outcomes, none of them a new handle state (D175):

- **Claimed.** The first exclusive send on a free key is admitted and delivered
  exactly as the same `shared` send would be: its admission is the claim, and
  no separate claim event exists. The holder's own later exclusive send on the
  key is admitted too and moves the claim's expiry to its own.
- **Held by another.** An exclusive send from another session on a key whose
  claim is live is dropped at the server's admission and NACKed
  `held-by-other`; it reaches no one. A dropped claim starts no receipt, and
  neither does a claim retained on a conflict and dropped at its replay: the
  `held-by-other` NACK is its only answer. The handle reads it as a
  trusted-server relay rejection whatever receipt it already holds (unlike
  `no-leader`, which counts only before a receipt): with a receipt-bearing `ack`
  it ends `rejected` with `failure: { kind: 'relay-rejected', rejection }` and
  `evidence.relayRejection` reading
  `{ relay: 'trusted-server', reason: 'held-by-other' }`; with `ack: 'none'` it
  keeps `transport-accepted` and the rejection is evidence only.
  `held-by-other` is no fallback trigger: a claim another session holds is a
  decision, not a carrier failure.
- **Expired.** The claim's lease is the message's lifetime (D172): its
  `constraints.expiresAtMs`, which the send's `ttlMs` or the channel default
  sets. There is no renewal call and no release call: a holder renews by
  sending again, and once the claim has expired the key is free, so the next
  exclusive send on it is admitted and delivered. A volatile claim's lease is
  at most 5 minutes, the session's volatile age limit (see WS And RTC
  Messages): a claiming send whose `ttlMs` is longer is refused before any
  attempt with `failure: { kind: 'refused', reason: 'capacity', limit: 'age' }`.
  Hold a key longer by sending again within the lease, or claim it with a
  durable send (`qos: { durability: { algo: 'local-outbox' } }`). A claimed
  send that expires without its receipt ends `expired`, as any send does. A
  send with no expiry of its own holds the key for the WS server's retention
  default; every browser send carries a `ttlMs`. A claim outlives the
  receiver's verdict until then: a receiver that refuses the claiming message,
  or a sender that leaves, frees nothing, so a claiming send names the lifetime
  its decision needs, not a long default.

The holder is the sending session: the authenticated session the WS connection
signed in with. Two tabs that share one auth session are one holder, a second
sign-in on another tab or device is another session and competes, and a WS
reconnect of the holder's session keeps its claim. First means first admitted
at the WS server: an exclusive send the server holds `not-yet-in-sync` is
judged when it is replayed, so a later claimant already in sync can win.

An exclusive send with `ack: 'none'` learns a loss only by reading
`lifecycle.evidence.relayRejection` later: no wait condition or state change
reports it, and with no receipt it cannot learn that it holds the claim either.
A sender that acts on the outcome sends its claim with a receipted `ack`.

A `shared` send neither reads nor takes an exclusive claim, so a shared send on a
claimed key is delivered: ownership is decided between exclusive senders. The claim
lives in the WS server's admission store, beside the message's dedup key, and
every API process shares it, so it holds across the cluster (D173). Server
publications claim nothing, and neither does a non-browser WS client's
exclusive send that names no room: the server admits it with no claim and no
signal, a shape the browser validator refuses. A receiver's local callback
selection is unchanged: an exclusive message reaches its typed callback or,
failing that, the wildcard, never both.

Exclusive is WS-only (D174). No server stands on the RTC path, so nothing there
can arbitrate two claimants: an exclusive send takes WS under every strategy
but `rtc`, with no RTC leg and no `carrierFallback` evidence, as a `world` send
does; on `rtc` the RTC origin refuses it before any attempt, and the handle
ends `rejected` with `failure: { kind: 'refused', reason: 'unsupported' }`.
Every room audience the WS server admits may be exclusive: a room, principal
or fixed-list send, a `group-leader` send and a room unicast. The browser
validator refuses two shapes before either carrier admits them:
`exclusive-requires-resource` when the send names no `resourceId`, since a
send that names none takes a fresh one and so claims nothing, and
`exclusive-requires-room-audience` for `scope: 'world'`, which has no room to
hold the claim. A principal send that names no room is refused as roomless, as
any principal send is.

```ts
interface PickupIntent {
    readonly pickupId: string;
}

const pickups = rallar.messages.room<PickupIntent>({
    topicId: 'room.match.pickup',
    typeId: 'match.pickup.v1',
    purpose: 'command',
    access: 'members'
});

const handle = await pickups.send({ pickupId }, { ownership: 'exclusive', resourceId: pickupId });
const outcome = await handle.wait({ until: ['acknowledged'], timeoutMs: 30_000 });
const failure = outcome.lifecycle.evidence.failure;
if (failure?.kind === 'relay-rejected' && failure.rejection.reason === 'held-by-other') {
    console.warn('Another session claimed this pickup first.');
}
```

### Edge Order

A room channel can ask for edge order. The sending page numbers each send when
the application calls `send`. The number, the stamp, travels wrapped with the
payload and is removed before a listener sees it. Each receiving page puts one
sender's messages back in that order before its listeners see them. The
messages travel as ordinary unordered messages over WS, RTC and any relay: no
server and no relay orders them, and both ends do the work in memory.

Ask for it with `order: 'edge'` on `rallar.messages.room(...)`. Both ends
declare the same channel.

```ts
interface Move {
    readonly from: string;
    readonly to: string;
}

const moves = rallar.messages.room<Move>({
    roomRef: room.roomRef,
    topicId: 'room.match.move',
    typeId: 'match.move.v1',
    purpose: 'command',
    access: 'members',
    order: 'edge',
    onOrderGap: (gap) => console.warn('Skipped moves', gap.fromPosition, gap.toPosition, gap.reason)
});

moves.onRtc(applyMove);
moves.onWs(applyMove);
await moves.send({ from: 'e2', to: 'e4' }); // the position is taken here
```

**Streams.** The messages are sorted per stream. A stream is one sender page,
one channel (topic and type) and one room. A send that narrows its room
(`recipientPeerIds`, `principalId`, `exceptPeerIds`, `peerId`) is on the
stream of that audience, so it is ordered among the sends to the same audience
only. An application that gives every message its own recipient list gets one
stream per message and no order between them.

Register the listener with both `onRtc` and `onWs`. The page sorts what both
carriers bring as one stream, then hands each message to the listeners of the
carrier it came over. A lane listener (`messages.rtc.onMessage`,
`messages.ws.onMessage`) of the same topic and type is given the sorted
messages too. On a granted channel, register with `subscribe(listener)`
instead: it gets each publisher's publications in that publisher's send order,
over either carrier. The listener's `payload` is the application's own.

**What it promises.** For each stream:

- Listeners see the messages in the order the sender called `send`, whichever
  carrier each came over.
- A message is never handed over after a later one. A copy that arrives after a
  later message was handed over is dropped as late.
- A message that can no longer arrive is skipped and reported to `onOrderGap`.
  The stream does not wait for it for good.
- Messages are handed over one at a time: an async listener finishes before any
  listener is given the stream's next message. Another stream's turn does not
  wait for it. A listener that never settles stops its own stream and, like a
  listener of any channel that is not `live`, the deliveries of the carrier its
  message came over. On a `live` channel it stops its own stream only.

**What it does not promise.**

- No order between senders, and no single room-wide order.
- No order across a sender's reload, and none between two tabs of one login.
  Each page starts a new stream, and nothing orders two streams against each
  other.
- No order at the server. The WS server and relays see unordered messages.
- No history for a page that joins late. It starts at the first message it
  gets, after its entry window (below).
- Nothing survives a crash. The numbers and the waiting messages live in memory
  only.

**`message.order`.** A message of a channel this page declared edge-ordered
carries `order: { stream, position }`. `stream` is an id the sender's page
minted in memory; a reload or another tab is a new one. Positions count from 1.
`message.raw` is the envelope as it travelled, with the wrapped payload.

**Gaps.** `onOrderGap(gap)` is called once for each run of positions the page
gave up, in the stream's turn: after the listeners of the message before the gap
and before those of the message after it. The `gap` is a
`RallarMessageOrderGap`: `topicId`, `typeId`, `senderId`, `roomRef`, `stream`,
`fromPosition` and `toPosition` (both included), and `reason`. What the
callback throws or rejects with is logged and does not stop the stream. Without
`onOrderGap`, a gap is stated in the inbound diagnostics and counted in
`readUsage()` only. The latest `onOrderGap` declared for a topic and type
stands for every room on the page, so the gap names the room, sender and
stream whose messages were lost: `roomRef`, `senderId` and `stream`. A stream
is per channel, sender and room, so one stream id that reaches the page in two
rooms is two streams. A stamped arrival whose envelope names no room belongs
to no stream and is dropped as `unwrapped`.

| Reason                  | What happened                                                                                                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ended-at-sender`       | The sender said the send is over: refused, cancelled, past its deadline or acknowledged by the recipients it had, or nothing retries it and a later message came first      |
| `cannot-arrive`         | The time the sender gave the message to arrive has passed                                                                                                                   |
| `held-message-deadline` | A later message could wait no longer without passing its own deadline                                                                                                       |
| `channel-wait-cap`      | A later message was held for the channel's `orderGapWaitMs`                                                                                                                 |
| `held-message-cap`      | The stream held more than 256 messages waiting                                                                                                                              |
| `held-byte-cap`         | The stream held more than 1 MiB of messages waiting                                                                                                                         |
| `stream-cap`            | The page followed 256 streams and a new one pushed this one out while it held messages                                                                                      |
| `held-message-expired`  | The message arrived past its own deadline, or its deadline passed while it waited for its turn: behind its stream's listeners, gap handlers and page work, not a late timer |

After any reason but `held-message-expired`, a skipped message that still
arrives is dropped as late.

**A release timer that runs late.** The page decides each release for the
instant it planned it, not for when its timer ran, and never for an instant
before the message arrived. A timer that runs late, as on a visible page busy
with long tasks or a slow listener, or that has not run when the stream's next
message arrives or the connect ends while its clock can be read, gives the
application what an on-time one would have, only later: a message or gap it
releases is given to the listeners and gap handler in its place in the stream
when its turn runs. Each turn of a stream's listeners and gap handler is placed
on that planned timeline. It starts at the instant it was decided for, or where
the stream's turn before it ended if that is later, plus the time the page took
to start it once it was queued and the turn before had ended; it lasts as long
as the listener or handler ran. Both times are measured on the page's own
monotonic clock (`performance.now()`), so page work between two turns counts as
a listener's own run does. The turn before is placed no later than the
connect's clock read when the turn was queued, carried on the page's clock to
the instant the turn was ready: a refresh that steps that clock back while the
stream is idle does not leave the stream's next turn on the old clock's
timeline, and a step back after the turn was queued is not read, so it moves no
turn earlier. The sorter's decision never depends on when the timer ran; a
turn's judgement forgives the timer's lateness and counts the rest of its wait,
so a message whose deadline passes behind a slow listener is still
`held-message-expired`. A turn that starts once the connect's clock is gone is
judged on the same timeline, as neither its start nor its run time needs that
clock. The application can so be handed a message past its deadline by at most
the time the stream's release timers ran late, plus the page's own sorting work
at the decision, as long as the connect's clock keeps pace with the page's own
from the turn's decision on. A refresh that steps the connect's clock forward
meanwhile adds that step; a step back never does. An application that must not
act on a message past its deadline calls
`rallar.compareDeadline(message.raw.constraints.expiresAtMs)` in its listener and
acts only on `before`. The deadline is a time on the server's clock, so
`Date.now()` gives a wrong answer on a device whose clock is wrong (D1166);
`unavailable` means the page holds no server time to compare with.

What remains. Run time and waits are measured on the page's own clock, so page
work that runs while a stream's listener is awaiting, or between two of its
turns, counts against that stream: another stream's listener, or the backlog
left by the long task that made the timer late. A message an on-time timer
would have handed over can then be `held-message-expired`. A step back of the
connect's clock after a turn was queued is not read either, so that turn's
message can be `held-message-expired` although the stepped clock says its
deadline has not passed. A page that is hidden, frozen or starved past the
clock's validity loses its connect's clock: the connect ends and what the page
held is dropped (`edge-order-held-dropped`) without its due timers settled. A
disconnect the application calls, or a socket another page of the session
takes, settles each due timer first. The page keeps the planned timeline of the
512 streams whose turns ended most recently, whatever streams it follows or
keeps a record of; a stream past that starts a new timeline. How late a real
browser runs these timers is not measured.

**The gap wait.** `orderGapWaitMs` is the longest the page holds a message for
an earlier one that is missing, counted from when the message was first held.
Past it the page skips the missing positions with a `channel-wait-cap` gap.
Absent, the channel sets no cap: the page waits as long as the sender says the
missing message can still arrive, and never past the held message's own
deadline.

**The entry window.** `orderEntryWindowMs` is how long the page waits for
earlier messages of a stream whose first message here is past position 1, such
as on a late join. Absent, it is 500 ms. The page does not wait at all when the
sender says nothing earlier can still arrive. When the window ends, the page
starts at the lowest message it holds, with no gap report. An earlier message
that comes after that is dropped as late.

Both waits take whole milliseconds, 0 or more, and 0 means no wait. Both are
receive-side: they set this page's waits, and the sender's page is not told.
Like `onOrderGap` they are kept per topic and type on a page. The latest
declaration that names one stands for every room, and a declaration that
leaves one out changes nothing about it. A stream takes the waits that stand
when its next message arrives.

**Sends nothing retries: newest wins.** A receiver waits only for a send that
is retried: `at-least-once` with a receipt, once the channel's defaults are
applied. A `best-effort` send, or one with `ack: 'none'`, is never waited for.
When a later message arrives first, it is handed over at once, unless an
earlier retried message is still missing. The skipped position is reported as
`ended-at-sender`, and the earlier message is dropped as late if it still
arrives. A stream none of whose sends is retried never makes a receiver wait,
which suits positions and other live values. A `live` channel works this way,
with one stream per `resourceId`. A latest-wins send with a `supersedenceKey`
tells receivers not to wait for the earlier sends of its key that it replaces.
On a `live` channel and under a `supersedenceKey`, ALM's own latest-wins drops
an older copy of the same stream or key before the sorter sees it. The sender
settles an older send that has not left `superseded`. The receiver's inbound
admission drops an older copy that arrives after a newer one, with the code
`superseded`. Such a copy is not reported as a `late` arrival and is not
counted in `lateDrops`, which counts only the copies that reach the sorter.

**A supersedence key is its sender's.** Latest-wins compares a message only
with earlier messages of the same sender under the same `supersedenceKey`: two
senders naming one key keep two streams, neither supersedes the other, and a
`replacesMsgId` reaches only the sender's own messages. Every store keys the
stream by the message's sender id. The WS server proves that id for a client's
send; a browser takes it from the server over WS; over RTC the publisher proof
every room send carries proves it, and any other RTC copy must arrive over its
sender's own channel (see [ALM limits](rallar-alm-limits.md#carriers)).

**An acknowledged message can still be skipped.** This is a narrow case. Once
every recipient has acknowledged a send, from its next send on, the sender says
for 500 ms more that it can still arrive, then calls it over. A copy whose
delivery is held up past that, after every recipient acknowledged it, is
skipped and dropped as late when it comes.

**Usage.** `rallar.messages.readUsage().edgeOrder` is a
`RallarEdgeOrderUsage`. It gives what the page keeps at the read: `streams`
(the senders' streams it follows), `heldMessages` (messages waiting for their
turn), `evictedStreams` (streams pushed out at the 256-stream cap whose
position it still remembers), `sendStreams` (its own send streams) and
`openSends` (its own sends that can still arrive). It also gives what the page
gave up since it loaded: `lateDrops`, `gaps`, and `heldDropped` (held messages
dropped when the connection went away). An idle page holds no message and has
no open send.

**Refused `unsupported`.** At the definition, which throws the issue:

- `order` on `rallar.messages.channel(...)`: only a room channel is
  edge-ordered. A `room(...)` definition that names no room is taken: each of
  its sends goes to the room it names, or else to the page's default or current
  room.
- A `durability` other than `volatile`: the order lives in memory only.
- `onOrderGap`, `orderGapWaitMs` or `orderEntryWindowMs` on a channel that
  declares no order.

An `order` other than `'edge'` is refused `invalid-order`, and a malformed
option `invalid-order-gap-handler`, `invalid-order-gap-wait` or
`invalid-order-entry-window`. At the send, before it takes a position, which
rejects with the issue:

- `ack: 'group-leader'`, or a `qos.ack` other than `receiver` or `none`: a
  hop's or a leader's receipt does not say the recipients have the message.
- `scope: 'world'`, which names no room.
- `orderingKey` or `seq`, which ask for hop order, the per-track order of the
  next section.
- A `qos.supersedence` that is not latest-wins with a `supersedenceKey` and no
  `replacesMsgId`.
- A `qos.durability` other than `volatile`.
- The `ws-then-rtc` strategy. `ws`, `rtc` and `rtc-with-ws-fallback` are taken.

A send whose `peerId` is the server's is refused `unsupported` too, once the
connection names the server's peer id. That send has taken a position, but it
leaves no gap anyone waits for.

**Both ends declare the channel.** A page that did not declare it gets the
wrapped payload, `{ "edgeOrder": <stamp>, "payload": <the payload> }`, in no
promised order. A page that did drops a message of that topic and type that
carries no stamp. Declare an edge-ordered channel only when every page that
sends or receives on it has the declaration.

**Edge order, hop order or neither.** An unordered message has no promised
place: messages that wait while a handler runs, or that are sent at the same
moment, can reach the app in another order than they arrived or were sent
([limits page](./rallar-alm-limits.md), D1253). An app that needs an order asks
for one with `order: 'edge'` or `orderingKey`. Hop order is `orderingKey` (see
Ordering, Repair And Resynchronization below). The sender numbers the track
and keeps its head in IndexedDB, the authority that fixes a copy's audience
(the RTC origin, the WS server) records what it sent each recipient, and each
receiver delivers the track in sequence and asks for repair. A pure RTC relay
forwards without ordering.

|                         | Unordered (the default) | Edge order (`order: 'edge'`)                                    | Hop order (`orderingKey`)                                         |
| ----------------------- | ----------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------- |
| Who orders              | nobody                  | the sender's and each receiver's page, in memory                | the sender, the RTC origin or the WS server, and each receiver    |
| Order the app sees      | none promised           | the sender's send order, per sender page                        | the order the sender's session admitted the sends (see below)     |
| Across a sender reload  | not applicable          | a new stream starts                                             | the track continues                                               |
| A missing message       | not noticed             | waited for while it can still arrive, then skipped and reported | NACK and repair; then `resync-required`, and the track ends       |
| Late joiner             | gets what arrives       | starts at the first message it gets                             | enters at a recorded position                                     |
| Server work per message | the unordered path      | the unordered path, unchanged                                   | plus a per-track record of what the WS server sent each recipient |
| Sender storage          | memory                  | memory                                                          | IndexedDB, forced                                                 |
| Rate of one track       | not rated per track     | not rated per track                                             | 2 sends a second, burst 2; a faster send is refused at the call   |

At the WS server, a hop-ordered track does not end on a missing message whose
position the track passed and of which no copy is stored: it is skipped,
unannounced ([limits page](./rallar-alm-limits.md#delivery-and-repeats)).

**A lost message can stop a hop-ordered track at the WS server.** A send without
a receipt that never reaches the server holds every later send of its track
there for as long as the sender keeps sending. Each held message is lost when
its own lifetime ends (30 s by default), and neither app is told. In one run 145
messages were sent over 85 s and 2 arrived. With `ack: 'receiver'` the sender is
told about 8 s after the lost send and the track moves at its next send; held
messages can still expire first, and the receiving app is not told. Edge order
has no such hold. A stated limit for 1.0
([D1173](decisions/alm/d962-onwards.md#d1173)).

After a connection loss, such a track can also lose almost everything the page
sent meanwhile without a receipt, and what it sends afterwards: the server admits 2 sends a second on it and refuses most of the
waiting batch ([limits page](./rallar-alm-limits.md#delivery-and-repeats)). Do
not use hop order over WS for what must survive an outage (D1220).

Values that replace each other (`qos.supersedence`) leave their sequences behind
on any hop-ordered track: the receiving app is told `gave-up` for replaced
values it was never sent, and the newest value can wait about 7 s for them, or be
lost when its lifetime ends first. Send such values without an `orderingKey`. An `orderingKey` of their own only keeps
other messages from waiting with them.

Use edge order for a stream where "what this sender did, in order" matters and
the receivers are pages: chat, one player's moves and commands, collaborative
events, and with sends nothing retries, live values. Use hop order for a stream
the server authors and sequences, an order that must continue across a sender's
reload, and a granted topic that needs a recorded entry position. Use neither
for latest-value state the application already compares by its own rule.

**Worked example: the game director's events.** In a Rallar Game match one host
page, the director, sends the match's events to its room through the director
relay: match started, hits, pickups, match ended. The relay declares its output
type edge-ordered on the relay's topic. Its definition names no room; each
output send names the director's room. How the relay sends outputs is in
Director above, and what the match does with them is in Optional Match Support.
In the code, `TOutput` is the application's output type, `topicId` and
`outputTypeId` are the relay config's, and `notifyRelays(gap)` passes the gap
to the `onOutputGap` of each of the page's relays of the gap's room whose
director sent the lost outputs.

```ts
const outputs = rallar.messages.room<RallarDirectorRelayEnvelope<TOutput>>({
    topicId,
    typeId: outputTypeId,
    purpose: 'notification',
    access: 'members',
    order: 'edge',
    orderGapWaitMs: 3_000,
    onOrderGap: async (gap) => await notifyRelays(gap)
});
```

What it shows:

- Receipted and unreceipted events share one stream, so a receiving page hands
  them over in the director's send order, whichever carrier each came over.
- A receipted event is retried after its 2 s ACK timeout, so 3 s covers the
  first retry and its delivery: a later event waits at most 3 s for a missing
  one before the page skips it.
- An unreceipted event is never waited for: a later one that overtakes it
  wins, and the lost one is reported `ended-at-sender`.
- On any other gap the match asks the director for a sync.

Deployment note: a page on a bundle from before the relay's output type was
edge-ordered and a page on a later one do not receive each other's director
events; see Director above.

### Ordering, Repair And Resynchronization

A send's position on its track is its `seq`, and the receiver keeps one ordering
track per ordering key, sender and epoch; a new epoch is a new track. No browser
send sets the epoch: a browser sender's track ends by its TTL or by the
receiver's resynchronization. A server publication's sequence is minted by the
server (below).

A browser room send -- an RTC multicast, or a WS room or principal broadcast
that names its room -- that names `orderingKey` without `seq` asks its own
outbound for the next sequence (`RallarRtcSendInput`, `RallarWsSendInput`). The
session keeps one head per track, shared by its RTC and WS carriers, so a
fallback send's two legs never take one sequence twice; each head write checks
the head its admission read, and a moved head retries the admission. Such a
send is admitted on the session's IndexedDB lane whatever its durability, so the
head outlives the page and a reload continues the track where it stood; it is
never downgraded to memory, and a `local-checkpoint` room send that names its
key alone is refused `unsupported`, since the checkpoint lane keeps no head. A
send that states `seq` keeps it while it lies above the head, which moves to
it; one at or below the head would reuse a position the track already sent, so
it is refused before any carrier with
`failure: { kind: 'refused', reason: 'unsupported' }`. The page also fixes
whether a track is stored at its receivers: a receiver keeps `local-inbox`
copies and every other durability's apart, so the page's first room send on a
track decides as its copy goes out, and a later room send of the page on the
track whose `local-inbox` setting differs is refused the same way, before any
carrier, with no sequence taken: before the track's rate is charged when the
send's first offer sees the mix, and at the copy, the offer's charge standing,
when it arises after the offer (storage that changed, or two first sends
offered together). The page holds this in memory for its whole life, since a
receiver keeps its record of a track an hour past its last copy; past 256
tracks the setting of the track sent on least recently is forgotten. A send
counts as its copy is sent: a first send that missing storage downgrades to
memory fixes its track as unstored, one whose storage returned after its offer
fixes it as stored, and a send that storage would downgrade on a
track fixed as stored is refused (see `onStorageUnavailable`). A
reload or another tab of the session starts without the page's settings. Two room
channels of one room that differ in it share the room's default key when an
RTC send states `seq` alone: give one its own `orderingKey`. An application
that numbers a send outside a room is not checked; its receivers hear a mix out of
order (see the ALM limits page, Ordering). A room send's stated
`seq` starts at 1: `0` is refused at the call (`invalid-track-seq`). A copy
handed over to WS after its RTC admission keeps the sequence that admission
fixed. An RTC room send that states `seq` without a key orders on the room's
default key; a WS send states its key beside a `seq` (`missing-ordering-key`),
and a WS send outside a room, which no outbound sequences, states both or
neither (`missing-seq`).

**The order of two sends.** A track is numbered in the order its sends are
admitted, which is not always the order of the calls. A send whose storage
commit loses to other work three times is set aside and admitted later, and the
next send on the track can be admitted before it. Its receivers then deliver the
two in reverse, and with a `supersedenceKey` the newer value can lose to the
older one. Awaiting `send(...)` does not prevent it, since the handle returns
before admission. When order matters, wait for each send's admission before you
call the next one on its track:

```ts
const first = await channel.sendRtc(one, { orderingKey: 'moves' });
const outcome = await first.wait({ until: AL_DELIVERY_ADMITTED_STATES, timeoutMs: 10_000 });
if (isALDeliveryAdmitted(outcome.lifecycle)) {
    await channel.sendRtc(two, { orderingKey: 'moves' });
}
```

A wait that times out leaves the first send still to be admitted, so a send
called then can overtake it (see the ALM limits page, Ordering).

**Rate of one track.** A browser session admits a hop-ordered track at 2
sends a second, with a burst of 2 (`AL_ORDERED_TRACK_RATE_LIMITS`). A track
is the sending session, the room the send names (none for a world broadcast)
and its `orderingKey`; an RTC room send that states `seq` alone is on the
room's default key. A session's own data send that names a key is charged to
its track at its first admission, on every carrier: `ws`, `rtc`,
`rtc-with-ws-fallback` and `ws-then-rtc`. A send the track cannot take ends
`rejected` with `evidence.failure`
`{ kind: 'refused', reason: 'capacity', limit: 'ordered-track-rate' }`, and
`evidence.reason` states the figures and the wait until the next send. No
carrier is attempted and no fallback is tried, because both carriers share
the session's ledger. The refused send took no sequence: the track's next
admitted send takes the one it would have. The refusal is retryable: offer
the same send again once the track has refilled. A send that named no `seq`
takes the next sequence then; a send that stated `seq` is sent again with the
same `seq`. **Over WS, do not go on with a higher `seq` first**: the WS server
waits for the skipped one, and without a receipt nothing sent after it on the
track arrives and neither app is told
([ALM Limits, Ordering](./rallar-alm-limits.md#ordering), D1241). A send that
names only its `orderingKey` cannot leave such a hole. A send is charged once
per message id, so a copy handed over to WS
after its RTC admission, and the WS leg that follows an RTC leg refused at
admission, spend nothing. Unordered sends, edge-ordered sends and controls are
never charged. `readUsage().orderedTrackRate` states the figures. The figures
are configuration, not a connect option. For a faster ordered stream, use edge
order (`order: 'edge'`). The ceiling the figures rest on is in
[ALM Limits, Ordering](./rallar-alm-limits.md#ordering).

The receiver delivers a track's messages in sequence from the last contiguous
one and buffers what arrives early. Three limits bound the buffer
(`AL_MESSAGE_RESOURCE_LIMITS`): a sequence more than `repairWindow` (256) past
the expected one, or a track already holding `bufferedMessages` (256) or
`bufferedBytes` (1 MiB), is refused `resync-required`. It is not buffered, and
the sender is NACKed.

**Entry and omissions.** The authority that fixes a room copy's audience -- the
RTC origin for its frozen multicast, the WS server for each copy it sends a
session -- records, per track and recipient, the last sequence it sent, and
states it on the copy as `ordering.priorSeqByRecipient`: recipient session to
prior sequence, listing only the recipients whose prior is below `seq - 1`, `0`
for one never sent, so a track's first frame carries `{}`. The RTC origin
records and signs it in the admission that mints or guards the sequence, the
signature covering it; the WS server records at the first dequeue of a row its
outbound admitted (a relayed browser-origin row or its own publication), for
the audience the dequeue re-check narrowed, and sends each recipient a copy that
carries only that recipient's entry. No WS copy carries a `proof`: a server copy
is the server's own word, and a copy of a row no dequeue recorded (a live-only
hand-over) carries no record either. Under `rtc-with-ws-fallback` the two
records meet. The RTC origin's record also counts the sequences its session's
WS leg sent the room, whose audience the server decides: the WS leg asks the
server for an ordering report, which the server sends live once the row's
dequeue published it, naming the audience the route captured and the sessions
it sent nothing, and the origin records each audience member the report does
not name at that sequence. An RTC send on a track with a report still pending
waits for it up to 1 s (`AL_ORDERING_REPORT_WAIT_MS`), and past that counts the
pending sequence for every recipient. A recipient waiting for that WS copy
therefore asks a gap the copy closes rather than reading an omission, and one a
landed report left out reads its own prior. The WS leg's copy states the
origin's record of its RTC-carried sends and the highest lower WS sequence the
server may still be waiting for; the server reads both and forwards neither,
records each recipient at the higher of its own prior and the origin's, and
holds the copy behind that WS sequence. A recipient
reads its prior from the record, or `seq - 1` when the record lists it not:

- **No position yet, on a recorded copy**: where the record owes it the start
  -- the copy's frozen audience names the recipient, the copy's plan repairs
  gaps, it is not latest-wins, its store has not evicted the track, and the
  prior `p` is above `0` and below the sequence, within the repair window (256
  or fewer) -- it opens the track at `0`, buffers the copy and asks the gap `1`
  to `p` through the ordinary gap NACK. Otherwise it enters the track at that
  copy (`entered`) and asks for nothing below it: a late joiner (prior `0`), a
  recipient the copy's frozen audience does not name (the WS server, ordering
  hop of every track, at a copy handed over after an RTC admission; a copy of
  a WS send or a unicast copy, which carries no frozen audience), a copy whose plan repairs
  no gap, a track its store evicted at the 256-track cap, a latest-wins copy
  and a prior past the window. The application's own state read supplies the
  past of an entered track.
- **Bounded hold**: a track opened at `0` that has delivered nothing waits for
  its start only until its gap renewals end. When the last renewal timer comes
  due with the start still missing, 7 to 10.5 s after the gap was revealed
  (the renewal intervals of 1 s, 2 s and 4 s, stretched by 1 to 1.5), it asks
  no fourth time and enters at its lowest buffered copy still live, releasing
  that copy and its contiguous live successors; with every held copy expired
  it passes them all and its next copy follows in order. The start range's
  renewal outlives a shorter message lifetime for this, so the bound holds
  whatever the copies' lifetime, without retaining the message it names. The
  entry is stated as an `entered` position event, as an admission's is. A
  message of the start that arrives later answers nothing (below). At the WS server a track that
  delivered anything keeps waiting as before. A browser session ends every gap
  at the same bound, above its position too: it gives the range up, tells
  `rallar.messages.onOrderingTrackBreak` (`gave-up`, or `started-here` from 1
  on a conversation that delivered nothing yet, below) and delivers the held
  copies after it in order; it keeps the gap's times in the conversation's
  record, with no timer row.
- **Prior equal to its position**: the sequences between were never meant for
  it, so the copy delivers in order (`omitted`), and a buffered copy whose own
  prior meets the position is released the same way.
- **Prior ahead of its position**: a gap that ends at the prior.
- **Prior behind its position, `0` on a track it holds, or no record**: the
  rule from its own position, a gap from the next sequence it expects.

A frozen recipient that may not deliver -- a granted session without an active
token -- witnesses the copy: its position moves, nothing is buffered and no gap
is asked, so on activation it neither delivers nor asks for what it witnessed.
A peer outside the frozen audience and a pure relay observe nothing and forward
whatever the track. A recipient that receives a copy below its position gave
the message up, passed it over while unsubscribed, or ran it before a reload. It
cannot tell these apart, so it answers nothing and asks no repair, and a
`receiver` or `leader` receipt over RTC ends `failed` with it unconfirmed,
unless the message's deadline comes first (`expired`)
([limits](./rallar-alm-limits.md#delivery-and-repeats)). A page of an older build
still answers `before-entry`: relays carry that toward the origin as they carry
`not-subscribed`, and the receipt records the recipient in
`outsideAudienceRecipientPeerIds`.

Copies of a WS send carry no frozen audience (the server keeps the audience
it freezes at ingress beside the message), so over plain `ws` the server
answers for the recipient instead: it sends nothing to a recipient whose
recorded position is past the copy's sequence (a later row of the track
already reached it), records it outside on a relayed browser-origin row with a
logical receipt, and on its own rows (its publications and the rows a producer
writes straight to the outbox) in its own receipt, and resends a copy to one at
that sequence. An RTC leg handed over to WS after its freeze keeps its frozen
multicast verbatim (above), so a WS client that audience names takes the entry
rule on the server's copy, with the server's own record for it. A
row a server producer writes straight to the outbox (Relic's round
transitions, client-state events) is indexed on its track in the producer's
own transaction and records positions at its first dequeue, as a row the server
admitted does. A tracked row that has not recorded waits at dequeue for every
lower sequence of its track still to record: it follows those its dequeue batch
claimed, whose rows of one track commit and are sent in sequence order, and is
held on the nearest one outside the batch, re-reading that one's index row and
stored row alone. A row whose dequeue ends without recording deletes its index
row, which releases the rows waiting on it. The
inbound diagnostics state every `entered`, `omitted` and `witnessed` as an
`ordering-position` event.

A reconnect is an exit and a re-entry: positions are kept per track and
session, not per connection generation, and the reopened socket restores the
session's presence in the rooms it entered (Subscriptions above), so a session that
missed sequences while its socket was down reads its next copy as `omitted`,
never as loss. A recipient behind an RTC relay reports a gap to the relay, which
forwards the recipient's own NACK toward the origin; the origin applies
the entry rule to the recipient and sends the repair copy through the relay,
which forwards it down the tree. A recipient sends no confirmation of a
message while it holds it buffered behind a gap, on whichever carrier a copy
arrives, so its renewed requests keep crossing the relay as a directly linked
recipient's do, and an ended receipt keeps its row for them. Under persistent
loss the handle of the message that revealed the gap therefore reads `failed`
(`failure.kind: 'receipt-exhausted'`), never `acknowledged` for a delivery that
did not happen.

**Limits:** a live-only send records no positions; in a cluster the dequeue
records every captured session with a live connection generation anywhere, and a
session whose socket closed before its close committed, or whose lease lapsed
before the 60 s sweep, is judged at the receipt retry; a fresh receiver
whose copy's prior exceeds 256 enters past the lost frames, and a lost frame
that arrives later gets no answer; a start the
origin cannot serve (its retention ended, it left, or the path repairs nothing)
holds the later copies until the bounded hold ends and is then lost; under
`rtc-with-ws-fallback` an RTC send whose track still has a report pending after
its 1 s wait raises the prior of a recipient never sent the track to that
sequence, so a genuine late joiner can then ask a range the RTC origin cannot
serve and enters only when its bounded hold ends; a
recipient that forgot a track it delivered (one pushed off the evicted list by
256 later evictions, a storage reset or a new connect that keeps the peer id)
asks for its start again, receives once more the frames the origin still
retains (at least once) and ends the hold on older ones; a live-only hand-over copy carries no record and is dropped silently
(`ordering-rejected`, no NACK), and over plain `ws` it is dropped `stale` with
no NACK and stays unconfirmed, repaired by nothing; under `rtc-with-ws-fallback`
a recipient the WS server left out of a WS-leg send still reads a gap the RTC
origin cannot serve, and holds until its bounded hold ends or resync, where no
report reaches the origin in time: a report still pending past the RTC send's
1 s wait, whether the origin's WS socket is down or the report is only slow with
the socket up (one hosted run recorded a report about 2.8 s after its WS send;
an observation, not a bound, D1099); a report
lost to a socket that closed before it landed, whose sequence stays pending
until its message expires; an audience, its origin left out, of more than 256
sessions, which gets no report; in a cluster, a recipient an instance other
than the dequeuing one drops between ingress and its send; and a recipient
the dequeue drops from a send handed over from RTC, which the RTC admission
already recorded as sent, when the report of that send misses the next RTC
send's 1 s wait (T1 slice 5b, D1119, corrects it when the report lands in
time: the report notes the dropped recipient and that send states it at the
last sequence it was really sent); after a hand-over, every own RTC send of the
track waits up to 1 s for the report, and past the wait every recipient, a late
joiner outside the handed-over send's audience included, reads at least the
handed-over sequence; an `ack: 'none'`
ordered track behind a relay is repaired whichever link lost its sequence,
since the relay passes the origin's repair copy down again, and two recipients
reporting one gap through one relay are two repair requests at the origin; a
predecessor whose dequeue keeps answering deferred or pending keeps its index
row, so if it never returns the rows after it on its track wait for its
deadline, as they do when the write that clears an ended predecessor's index
row fails; a recipient that completes a buffered message without delivering it
answers a retried copy that arrives after the copy that closed the gap was
admitted and before the release completes nothing, and records it, as while the
gap stands, and the release confirms it only if it delivers; one recorded after
the release committed is answered only at its next retry, and its record before
the completion's write does not hold back the completion. Once the completion
has run, a later copy on either carrier, of such a message or of a held one a
later message of its `supersedenceKey` replaced, is answered
`subtree-complete-not-subscribed` by a frozen recipient or the unicast
addressee, and a retried copy that arrives after the message's deadline is
answered nothing: its admission finds it expired before it writes; a copy a
relay handed over while
it was an authorized neighbour is delivered after that relay left the room or
was removed or expelled, carrying its origin's proof.

The missing sequence releases the buffered ones in order. Each release runs
once its predecessor is delivered, and a batch that delivers one runs the
track's next release in the same batch, read by its key, up to 16 claims a
batch (`AL_INBOUND_WORK_PAGE_SIZE`, D190): 64 buffered messages are delivered in
5 batches (measured in memory: 0.4 s, where one release per engine round took
7.5 s), 255 in 17. Only a delivered release runs its successor, never two of
one track at once and never another track's. A successor claim that throws is
reported as the batch's failure and promotes nothing; the rotation claims that
release later. Each of the browser's inbound stores keeps at most 256 ordering
snapshots (the WS server's are not capped): right after the message that opens
a 257th track is admitted, the snapshot that ends first is evicted (a
session's record ends no sooner than the last message it owes can be
delivered), in
a second write, so the store holds 257 snapshots between the two writes. The
eviction is best-effort: if it fails, the next new track evicts. A later
message on an evicted track is read as it would be on a new track: a recorded
copy enters it again at that copy, an unrecorded one reads a gap from sequence
1, and a buffered release on that track reads `resync-required`.

An in-window gap is repaired by the sender. The hop that keeps a browser
sender's ordering track -- the receiver over RTC, the WS server over WS -- NACKs
the missing sequences as inclusive ranges (`ALSeqRange { from, to }`, at most
`repairRanges` = 128 per payload), and the sender retransmits them along the
hop that asked, `repairPageMessages` (32) sequences per round until the ranges
are served. A gap that stands is asked for again: the hop renews its request
for the sequences still missing about 1 s, 3 s and 7 s after they went missing,
each interval stretched by a random factor between 1 and 1.5 drawn per
receiver, and numbers each request, so the sender answers a renewal with a new
retransmission while the reports later arrivals make of the same gap draw
nothing more. A frame that is only late, by well under a second, draws no
renewal. Renewal holds on direct links and through RTC relays alike, on a
receipted track and on an `ack: 'none'` one: a renewal asks the peer the gap was
first reported to while that peer still forwards to the receiver, and the
receiver's current upstream peer once it does not (the sender itself once the
two are linked directly), and every relay passes a gap NACK on toward the
sender, one relay hop lower each time within the hops the receiver granted it
(one fewer than its room's live sessions, at most 255). The gap NACK carries the
repair, so a repair request needs no forward. Over RTC a relayed gap NACK for
an `ack: 'none'` send must carry the receiver's signature, checked against the
key its room registers for it now. Each receiver
that misses a sequence has a budget of `maxRepairs` requests for it (4 by default:
its first report and three renewals; `qos: { repair: { algo: 'retransmit',
opts: { maxRepairs } } }` sets it); on a receipted WS send whose wait for its
server ran out (about 8 s at the defaults), a later renewal finds the message
ended and is served nothing; a request past one receiver's budget
settles the message `skipped` with reason `repair-exhausted`, once, so its
handle reads `failed` with `failure: { kind: 'skipped', reason:
'repair-exhausted' }`, and ends the message for every receiver: nothing is
sent for it afterwards, so its other receivers also lose its remaining receipt
retries. A request is charged once however many hops report it, so the
defaults cover a receiver's first report and three renewals on any number of
routes: a receiver's requests numbered 1 to `maxRepairs` are served, once
per route that reports them, and a higher number finds the budget spent. A
repair request that carries no number counts one each against the same
budget. At the WS server the
receiver's later
sequences stay buffered behind the missing one until the
track expires or the sender's next epoch opens a new track. A browser session
gives the missing sequences up at its last renewal time, 7 to 10.5 s after they
went missing, tells `onOrderingTrackBreak` and delivers the later ones; a resend
that arrives after that is below its position and is not delivered (limits
page, "A browser session ends every gap"). Repair never serves
below a recipient's entry: a responder serves only the audience the message was
frozen or admitted to, and a requester asks only above its own position. A WS
session's gap NACK on a browser-origin track the server relayed is served by
the server to a requester inside the audience it admitted that row to, and
refused for one outside it.

A typed channel may declare the application's owner of resynchronization:

```ts
interface RoundState {
    readonly round: number;
}

const rounds = rallar.messages.channel<RoundState>({
    topicId: 'match.rounds',
    typeId: 'match.round.v1',
    purpose: 'notification',
    access: 'members',
    recovery: {
        onResyncRequired: (cursor) => {
            void refreshMatchSnapshot(cursor.orderingKey);
        }
    }
});
```

`RallarChannelRecovery.onResyncRequired(cursor)` is invoked once per ordering
track (ordering key, sender, epoch) while it goes on resynchronizing (a track
that resynchronizes again after 5 minutes without one invokes it again), after
the receiver refused a message of that track `resync-required` -- at admission,
or at an ordered release it can no longer complete -- and after its NACK to the
sender committed. The cursor (`ALInboundResyncCursor`, exported with
`RallarChannelRecovery` from `rallar.ts`, `rallar-core.ts` and
`rallar-messages.ts`) is where the track stands: `orderingKey`, `senderId`,
`epoch`, `lastContiguousSeq` (`0` before any delivery), `expectedSeq`
(`lastContiguousSeq + 1`), `observedSeq` (the sequence that arrived) and
`carrier` (`ws` or `rtc`). What the owner does with it -- fetching a snapshot,
asking the sender for a new epoch -- is the application's: ALM resets no track
on its own, and the sender's new epoch re-arms the owner. A throwing owner is
logged and changes nothing. Every invocation is also stated as
`recovery-owner-invoked` on the `storage` diagnostics port. Without a
`recovery` owner the refused message is dropped as before, and the inbound
diagnostics state the refusal. The WS server declares no owner and keeps
NACKing `resync-required` to the sender. The once-mark lives in memory, so a
reload invokes the owner once more for the same track. A browser session does
not resynchronize a gap it gives up or a sequence its delivery passes: it tells
that range to `onOrderingTrackBreak` (below) and delivers on; the owner is
still invoked for a copy it refuses `resync-required` at admission, past the
repair window or the buffer caps.

`rallar.messages.onOrderingTrackBreak(listener)` hears each range of an ordered
conversation this tab moved past and will never hand its app, on every carrier
(`ws`, `rtc`, `rtc-with-ws-fallback`) and in both the stored and the volatile
lane, in its place among the deliveries around it: an app hears
`['1', 'gave-up 2-2', '3']`, never 3 before the notice of 2. It returns the
function that stops listening. The skip (`ALInboundOrderingSkip`, exported with
`ALInboundOrderingSkipReason` from `rallar.ts`, `rallar-core.ts` and
`rallar-messages.ts`) names the conversation as the app knows it:
`orderingKey`, `senderId`, `epoch`, the range `fromSeq` to `throughSeq`, the
`reason` and the `carrier` that caused it. It names no room: the page keeps a
conversation by sender, key and epoch, not by room, so a key shared by two
rooms is one conversation. Listeners belong to the tab and outlive its
connects; one that throws is logged and changes nothing. Without a listener a
skip is not heard, and a listener added after a skip was told never hears it:
the tab keeps no told skip to replay, and a `local-inbox` reload does not tell
again a skip told while no listener was subscribed. Subscribe before
connecting (ruled by the maintainer on 2026-12-20, D1120; pinned by
[`al-session-late-track-break-listener.test.ts`](../packages/tests/shared/alm/inbound/session-conversation/al-session-late-track-break-listener.test.ts)).
The tab tells each skip once while its storage accepts the tab's writes. A tab
whose every write on the skip is refused for 5 s, the length of its claim on
it, loses the claim, and another tab may then tell the skip again; each tab
tells a skip at most once (ruled by the maintainer on 2026-12-20, D1120; see
[the limits page](rallar-alm-limits.md)). A skip whose stored record could not
be removed after it was told is told again by the lane of the next connect,
once the first lane's claim on it ends, as after a reload.

What an app does depends on the reason (`ALInboundOrderingSkipReason`,
[`al-inbound-ordering-skip.ts`](../packages/shared/alm/inbound/session-conversation/al-inbound-ordering-skip.ts)).
ALM delivers at-least-once, so a re-read of authoritative state must be safe
to run beside a message the app already handled:

| Reason                  | When the tab tells it                                                                                                                                                                                                                                                            | What the app does                                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `gave-up`               | The session asked for the range and nothing arrived by its give-up, 7 to 10.5 s after the gap opened.                                                                                                                                                                            | The app did not get these messages here. Re-read authoritative state if it needs them.                                  |
| `started-here`          | The page has no record of the conversation before this message: a first contact after a volatile page's reload or a late join, a start that never arrived by the give-up, or a record the store evicted at its 256-track cap, which tells from 1 in place of what it still owed. | Nothing for a first contact; ALM keeps no history for this page. Read the app's own state if it needs what came before. |
| `held-message-expired`  | A message held for its turn reached the end of its lifetime before the page could hand it over. Also told by another tab, a reload or a new login for a message an earlier tab may have handed (limits page).                                                                    | Re-read authoritative state if it needs the message.                                                                    |
| `held-message-lost`     | The page's own retention of a held message ended before its lifetime, as for a message that names no lifetime.                                                                                                                                                                   | As for `held-message-expired`.                                                                                          |
| `held-message-replaced` | A newer message of the same `supersedenceKey` replaced the one held.                                                                                                                                                                                                             | Nothing: the newer value arrives in its place.                                                                          |
| `held-message-refused`  | The page refused a held message at its delivery, for any drop reason other than `superseded` or `expired` (`toALInboundDroppedSkipReason`).                                                                                                                                      | The message is not for this page; re-read state if the app needs it.                                                    |
| `delivery-unfinished`   | The tab handed the message to the app, or may have, and could not record its delivery: its handler failed for good or ran past its claim, or the tab holding it died. The app can hear the message and then this notice for it.                                                  | Treat it as maybe delivered: check with an idempotent step whether it was processed.                                    |
| `conversation-broken`   | The page found its record of the conversation unreadable, damaged or written by a later version, and dropped it with the messages held under it. The range can include messages the app already received.                                                                        | Re-read authoritative state; the app may lack any of the range.                                                         |

A server publication names its track and leaves the sequence to the server: the
server application builds the message with an `ordering` option that states
`orderingKey` and `epoch` and no `seq`, and publishes it with `ws.publish` at
`fanout: 'outbox'`. The WS server's outbound admission assigns the sequence, and
the publish result's message carries it. A keyed publication without `seq` at
`fanout: 'live-only'` or `'none'` is refused: only the outbox admission mints.
The track is the ordering key, the server peer id as sender, and the epoch (`0`
when absent); its first message gets `seq` 1 and each later one the next number,
assigned in the same commit that admits the message, so the sequence stays
contiguous whichever server instance publishes and continues after a server
restart. Publishing the same `msgId` again keeps the sequence it was first
given, and a server publication that states its own `seq` keeps it. Like a
relayed browser row, an `outbox` publication records each recipient's position
at its first dequeue, and its copies carry their recipient's entry; a recipient
skipped below its position, or dropped by the dequeue re-check, is recorded
outside the server's own pending receipt (S5-i, D545).

The server repairs its own publications from its sent copies. A WS client admits
every server frame as the trusted server's, orders a server track like any other
with the server peer id as its sender, and NACKs a gap in an at-least-once
publication to the server. The server serves a requester inside the audience
the message was admitted to (a session its receipt expects, or one of the
audience it captured at admission), so a session that joined after a message
was published is never sent it. The server retransmits the missing sequences to that requester alone,
`repairPageMessages` (32) per round, until the message's deadline. The repair
budget counts per requester: each receiver missing a sequence may draw
`maxRepairs` retransmits of it (4 by default), and a receiver whose gap stands
asks again. A request past one receiver's budget settles the publication
`skipped` with reason `repair-exhausted`, once, and ends it for every
receiver: nothing is sent for it afterwards. Sequences follow commit order, so under contention a
publication fenced out by the server's sender version takes the next sequence
when its replay commits and two publications of one track can commit out of
publish order. A track silent for over an hour restarts at `seq` 1. The sender
forgets its number 60 minutes after its last send (the repository TTL), and a
receiver forgets its position 60 minutes after that message arrived, so a send
that falls between the two is refused as old (see the ALM limits page,
Ordering). A
`resync-required` NACK from a receiver settles the publication `relay-rejected`
(`{ relay: 'peer', peerId, reason: 'resync-required' }`) and removes its whole
pending receipt, so no recipient is retried after it. The receiver invokes the
recovery owner of the typed channel whose topic and type the publication names;
the cursor's `senderId` is the server peer id. The epoch is the server
application's to choose: a new epoch is a new track at every receiver and
re-arms the owner.

Relic Hunters orders its round transitions on such a server track, but states
each sequence itself and writes the publication to the WS outbox inside the
game mutation's own transaction rather than through `ws.publish`. Each
`relic.event.v1` on `room.relic.event` is a receipted room notification whose
ordering key names the game's incarnation (its id and creation time, since a
reset keeps the id) and whose epoch is the round the transition enters, the
finish entering the round past the last, so every round is a new track and no
track spans a review; a round's start is `seq` 1 and its resolution `seq` 2:

```ts
const ordering = {
    orderingKey: `${gameId}:${createdAtEpochMs}`,
    epoch: transition.transition === 'finished' ? transition.round + 1 : transition.round,
    seq: transition.transition === 'round-resolved' ? 2 : 1
};
```

The round service writes these rows straight to the outbox with their track
index row, so each records its recipients' positions at its first dequeue: a
receiver that joins mid-round enters at its first transition, `round-resolved`
at `seq 2`, with prior 0. The browser reads the stream through
`messages.room<T>(...)` on that topic and type with purpose `notification` and
a `recovery` owner that re-reads the game over REST
(`GET /api/relic/games/:gameId`). A browser that joins during a round reads that
round's state from the snapshot and its first ordered transition at the next
round.

### Membership Fencing

Every room send -- an RTC multicast, a WS room or principal broadcast that names
its room, and the broadcast a fallback send becomes -- carries two stamps read
from the sender's cached room snapshot: `targets.minSnapshotVersion`, the
snapshot version (or a higher floor the send states), and
`targets.rosterVersion`, the group's roster version. No caller sets the roster.
Both are absent when the sender holds no snapshot of the room, unless the send
states a floor, which then travels alone; a receiver applies only the floors a
send carries.

A receiver judges a room send against the room snapshot it holds:

- **Behind either stamp** it refuses the send `not-yet-in-sync` and the send
  catches up on the existing bounded path: an RTC receiver NACKs its hop,
  refreshes the room once and judges the copy again when that read ends, and
  whenever the room's snapshot or accepted layout changes and the page then
  holds both, until the message expires, and the sender retries. A message that
  states no expiry does not wait, and neither does a copy past the bounds: 64
  copies and 1 MiB from one neighbour, 128 and 2 MiB in one room, 256 and 4 MiB
  in a page, shared fairly between neighbours. The WS server retains the send as a
  pending admission, answers an advisory NACK once that pending admission is saved (a send it fails to save
  is answered nothing, so the sender of a receipted send retries), and
  re-authorizes it after ever longer waits (a fiftieth of the time it has waited, at least 50 ms)
  until its room meets the floor or the message's deadline passes. A sender session has at most 4 sends
  waiting this way on a server; a further one is refused `overloaded`, and each holds its place until its
  deadline. Over WS
  that NACK ends the sender's wait for its server to answer, so the sender
  writes the send no more and states nothing. A send the server retains this
  way starts its receipt when its room catches up and the server admits it, so
  a `receiver` receipt completes for it as for any send; one its room then
  refuses for another reason is answered with that refusal's NACK, when the
  refusal sends one; one still retained at the message's deadline is answered
  nothing, and its handle reads `expired`. A send the server kept after losing a
  commit race, whose captured recipients have all left the room by the time it
  is admitted, still expects them: its `admitted` names them, none of them is
  sent the message, an ACK from any of them is refused as one from a recipient
  the server never sent it, and its handle reads `expired` at its deadline,
  never `acknowledged`.
- **At or beyond the stamps, with the sender's member absent or not `active`,**
  it refuses the send `membership-fenced` and NACKs its hop. From the WS
  server, before the sender holds a receipt row, the handle settles `rejected`
  with `failure: { kind: 'relay-rejected', rejection }` and
  `evidence.relayRejection` reading `{ relay: 'trusted-server', reason:
  'membership-fenced' }`; an RTC peer's refusal reads `{ relay: 'peer', peerId,
  reason: 'membership-fenced' }` the same way only when that peer is the
  unicast addressee or a composition hop. An RTC room send names no hop, so its
  sender hears a peer's fence only through a tracked receipt: the receipt ends
  and the handle reads `failed` with `failure: { kind: 'receipt-exhausted',
  cause: 'hop-refused', refusals: [{ peerId, reason: 'membership-fenced' }] }`,
  as any receipted send does when a hop refuses it; a room send with
  `ack: 'none'` never hears it. With several recipients the fence ends only the
  fencing recipient's part: the others keep their retries and their
  confirmations count. Only a recipient's own NACK refuses it; one sent for
  another recipient refuses nobody. The receipt keeps each refusal: the
  acknowledgement lists the refusing recipients in `refusedRecipientPeerIds`,
  neither confirmed nor unconfirmed. Over RTC the sender sends a refusing
  recipient no retry and routes none through it, so its retry reaches no
  recipient reachable only through it; a copy another recipient forwards under
  the unchanged frozen audience can still reach the refusing one. A later
  confirmation or `not-subscribed` answer of a refusing recipient outranks its
  refusal, as does its hop-end that confirms nobody, which stands for that
  answer; after it the recipient is outside the audience and the receipt can
  complete. The receipt ends `receipt-exhausted` with
  `cause: 'hop-refused'` at the commit that leaves it owing nobody but
  recipients that refused, whichever answer that is (a refusal, a
  confirmation or an outside-audience answer), and `refusals` names every
  refusal in the order admitted, each `{ peerId, reason }`. A terminal NACK
  that refuses nobody ends a receipt only when it owes nobody: one whose every
  recipient is outside the audience, naming its own sender, or one a re-plan
  left owing nobody but recipients that refused, naming every refusal it
  holds. The server's own terminal NACK ends the whole send and names the
  server alone.
- After a dropped WebSocket reconnects, a room send over WS waits until the
  room shows the page's presence on the new connection, and then goes out in
  its own time to live (D1176). A page sends nothing in a room it is not
  restored to: its sends there wait and end `expired` until the app enters the
  room again. That includes a page whose own server clock ran out during the
  outage (`disconnected`, its reason starting with `server-clock-ended:`), and
  a member removed while it was offline, who cannot enter again.
- On RTC a sender whose session is absent while its member is present waits as
  `not-yet-in-sync` at its own roster (presence is not the roster) and is fenced
  in a roster beyond its stamp; the WS server, whose presence is its own
  authority, fences a sender with no live session at once.
- The fence applies where a copy arrives from a hop. An RTC origin judges its
  own room send by its own member row instead: once the room snapshot it holds
  reads its own member `left`, `removed` or `banned`, it refuses the send at
  its first admission, receipted or not, multicast or room unicast, and with
  or without a routed layout: the handle reads `rejected` with
  `failure: { kind: 'refused', reason: 'unauthorized' }` and no attempt, and
  `rtc-with-ws-fallback` hands it to no carrier (D1104). A page reads its own
  departure from the answer of its own `rooms.leave`; a send made while that
  request is in flight still goes out, and a page that departed by another
  path does not read it, still sends, and is fenced by its receivers as above.
  The refusal reaches only sends admitted after the answer: a send held in a
  carrier gap before it is never sent but ends `expired`, a send admitted
  before it but submitted after it ends `failed` with `attempt-failed`
  `no-targets`, a send frozen before it but signed after it is refused
  `unsupported` (`key-not-registered`), a receipted send already sent stays
  `transport-accepted` until its receipt runs out (`failed` after about 8 s
  under `rtc`, `expired` at its deadline under `rtc-with-ws-fallback`), and a
  send the fallback strategy handed to WS before it is carried by WS, whose
  server fences it. An exclusive send,
  a `local-checkpoint` send that asks for a sequence and a send on a granted
  topic are refused `unsupported` first, which hands them to WS under the
  fallback strategy. A fenced NACK carries no ordering hints, asks for no
  repair and triggers no refresh.

The WS server judges WS room sends at admission and again at dispatch; the
receiving WS client trusts it, and a room publication the server originates
carries no fence. The envelope version is `AL_MESSAGE_ENVELOPE_VERSION` (4), which
requires `id.traceId`; an envelope of any other version is refused `unsupported`.

#### The Text Of A Message On The Wire

On both carriers a message is one text frame. Every page and server writes it in this slim form, which leaves out what the receiver
can restore (RW30, RW31). A receiver also reads the envelope as JSON.

```text
al5{"id":{"random":"<uuid>","ts":1700000000000,"senderId":"session-a"},"route":{"topicId":"room.notes"},"targets":{"mode":"multicast","groupRef":{"applicationId":"app","workspaceId":"main","groupId":"room-1"}},"constraints":{"expiresAtMs":1700000030000},"qos":{}}
{"text":"hi"}
```

It is the marker `al5`, one line of JSON, and after that line's break the text of `payload.resource`, unchanged. The marker
names the form of the text; the version of the envelope stays 4. A sender writes the line with `JSON.stringify`, and a reader
refuses one of another length. It is the envelope, and a field it leaves out has this value:

| Left out                              | Value                                                                                                                                  |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `id.v`                                | `4`                                                                                                                                    |
| `id.msgId`, when `id.random` is there | `<random>.<senderId>`                                                                                                                  |
| `id.traceId`, `route.resourceId`      | the random part of the message id (its first 36 characters)                                                                            |
| `route.contextId`                     | `targets.groupRef.groupId`                                                                                                             |
| `payload.typeId`                      | `route.topicId`                                                                                                                        |
| `payload.contentType`                 | `application/json`                                                                                                                     |
| `payload.resource`                    | the text after the line                                                                                                                |
| `audit`                               | the sender and time of `id`                                                                                                            |
| `delivery`                            | `shared`, `best-effort`, ack `none`                                                                                                    |
| `qos.durability`, when `qos` is there | `volatile`                                                                                                                             |
| `qos.expiry`, when `qos` is there     | `expires-at` with `constraints.expiresAtMs` and the usual `maxStalenessMs` (5,000 for a type that ends with `.typing.v1`, else 60,000) |

`null` for one of these says that the message has no such field. That differs from its usual value: a publication's
signature covers most of them. Any other field the line leaves out is absent, and `null` for one is refused.

A slim text names its message id and its payload once: `id.random` excludes `id.msgId`, and `payload.resource` in the line
excludes a text after it. A payload with a lone surrogate, which no text frame carries unescaped, is written in
`payload.resource`, and nothing follows the line's break.

The receiver restores the envelope and then decodes it as it decodes the JSON form, so the payload and envelope limits bind
the restored message, and a text it cannot read is treated as text that is no JSON. What a frame itself may measure, and what
a socket or data channel holds unsent, counts the text that was sent. The reader is
[`parseALWireText`](../packages/shared/al-contracts/wire-form/parse-al-wire-text.ts), the writer
[`toALWireText`](../packages/shared/al-contracts/wire-form/to-al-wire-text.ts).

Only messages have a slim form. Clock requests, heartbeats, route needs and application JSON (`rallar.realtime`) go out as
they are. Stored rows and the links between servers hold a message as JSON.

### RTC Status And Readiness

`rtc.status(options?)` returns a snapshot of peer/lane readiness.

`rtc.onStatus(listener, options?)` subscribes to RTC status snapshots.

`rtc.onLifecycle(listener, options?)` subscribes to RTC lifecycle events such as `peer-created`, `peer-established`, `lane-open`, `lane-close`, `peer-timeout`, and `signaling-failed`. `peer-established` fires once per peer setup, when the connection or its first lane reports open; later lane opens on the same peer emit only `lane-open`. `signaling-failed` carries `signaling` with the peer id, the signal kind (`offer`, `answer` or `candidate`), the transport's admission verdict, and the reason — a handshake signal that never left this browser and is not sent later. A signal that meets a closed WebSocket is kept and sent when it opens, which is no failure; it becomes one if it is refused then, or if more than 64 wait for one peer and it is the oldest. One whose connection ends first is never sent; the event is then the connection's own, `peer-timeout` or `peer-deleted`.

`rtc.waitForLane(peerId, laneId, options?)` waits for a specific peer/lane.

`rtc.waitForOpen(peerId, options?)` waits for the default or configured lane.

`rtc.waitForRoomLane(room, laneId, options?)` waits for room peers on one RTC
lane and returns separate `ready` and `notReady` lists. The same readiness
expectation shape used by `rooms.waitForPresence(...)` can be passed as
`options.expect`; the result also includes `readyPeerIds`, `notReadyPeerIds`,
`missingPeerIds`, `extraPeerIds`, `observedCount`, and `expectedCount`.

`rtc.roomStatus(room, options?)` returns a `RallarRoomTransportStatus`: WS
status plus the room's RTC state and its desired, known, active, ready and
failed peer IDs. `rtc.openRoom(room, options?)` and
`rtc.waitForRoom(room, options?)` resolve to the same status.

A wait that connects goes on within its own `timeoutMs` when a peer's
connection ends and is replaced; its reason names a timeout only when that time
is used up. This holds for `waitForRoom`, `waitForRoomLane`, `waitForLane` and
`waitForOpen` with `connect: true`, and for a realtime send that waits for its
lane. A `waitForLane`, `waitForOpen` or `waitForRoomLane` ends early when the
app disconnects the peer, or when the connection ends and no room wants the
peer any more or its connection attempts are used up. `waitForRoom` with
`minReadyPeers` goes on for the room's other and later peers, and ends early
only when this page leaves the room, the room's transport is halted, Rallar
disconnects or the caller aborts. A page has also left a room that is archived or
deleted, or that the player was removed from. A page that returns after a dropped
connection has not left its room, however long that takes: the wait then ends with
the server's answer, or with its own time. Without `connect`, `waitForLane` and `waitForOpen` watch
the one connection they found and report `closed` when it goes.

`rtc.diagnostics(options?)` resolves `RallarRtcDiagnostics`.
`rtc.restartIce(peerId)` and `rtc.reconnectPeer(peerId, options?)` resolve a
`RallarRtcRecoveryResult`.

`await rtc.refreshIceConfig({ timeoutMs?, signal? })` invalidates this browser's
completed ICE configuration and reloads it through the authenticated ICE endpoint.
It works while disconnected and does not connect, restart ICE, or change existing
peers or transports. Subsequent transport initialization uses the refreshed value.
Concurrent acquisitions share one request. Failures reject without restoring the
invalidated value; a later refresh or connection can fetch again. Server caching
and rate limits still apply, so refresh may return the same server-cached value.

`rtc.peer(peerId, options?)`, `knownPeerIds()`, `activePeerIds()`, `peerIdsWithNoReconnectableLanes()`, and `readyPeerIds(laneId?)` expose peer subsets.

```ts
const readiness = await rallar.rtc.waitForRoomLane('lobby', 'realtime', {
    connect: true,
    timeoutMs: 1000,
    expect: { min: 1, max: 10 }
});

if (readiness.status === 'open' || readiness.status === 'partial') {
    console.log(
        'Ready peers',
        readiness.readyPeerIds
    );
}
```

Browser RTC enables a bounded initial-establishment budget by default: six
attempts, 180 seconds total, and a 30 second cooldown after exhaustion. After 30
seconds without an attempt, the next one starts a new budget. The
shared service exposes `WebRtcConnectionService.PeerLaneOpenStatus: 'exhausted'` and
`WebRtcConnectionService.PeerConnectionLeft.kind: 'connect-exhausted'`; the browser facade keeps
`RallarWaitForOpenStatus` compatible by returning `status: 'failed'` with reason
`rtc-connect-attempt-budget-exhausted`.

### WebSocket Status And Readiness

`ws.status()` returns websocket status.

`ws.onStatus(listener, options?)` subscribes to status snapshots.

`ws.onLifecycle(listener, options?)` subscribes to events such as `open`, `close`, `error`, `connected`, and `disconnected`. A `disconnected` event's `reason` names why the connection ended: `rallar-disconnect` for the session's own disconnect, `server-clock-ended: <cause>` when its server clock's lifetime ended it outside any command (the page was hidden, frozen or left, the clock could no longer be calibrated, or the open socket gave no good clock answer for too long), `connection-replaced` when another page of the session took the connection, or `reconnect-exhausted` when the page gave up reconnecting its socket. `isLostConnectionEnd(event)`, from `@shared-web/browser/session/is-lost-connection-end.ts`, answers whether the event ended a connection that the page may take up again by itself: it does for a server-clock end and for `reconnect-exhausted` only. A new connection needs a first reading that knows the server's time to within 875 ms, so `connect()` rejects when every answer takes longer than about 0.87 s. The clock renews every 15 s and ends once it no longer knows the server's time to within 1 s, or sooner when an open socket gives no good answer (below); each failed renewal attempt reaches the `serverClockDiagnostics` diagnostics port (`RallarDiagnosticsPortsInput.serverClockDiagnostics`) with its failure `code`, the measured `roundTripMs` when a sample answered, and the `remainingAgeMs` the observation had left.

A network path can die without a close, and the socket then still reads open. The page closes such a socket itself once four of its clock requests in a row went unanswered and no frame of any kind arrived since the first of them, which is 11.5 to 26.5 s after the path died. App listeners hear a `close` with code 1006 and reason `silent-socket`, and the page reconnects as after any dropped connection. A late answer or any other frame keeps the socket.

A socket can also live and be too slow to use, or bring frames but take none. The page then holds a good reading of the server's time that drift alone would leave valid for up to about 8 minutes, while its short-lived messages are already lost. So the connection ends once the clock requests over its open socket have gone on failing for 50 s, counted from the first one that failed after a good answer. A request fails when its answer is missing, takes over 2 s, or leaves the server's time uncertain by more than 1 s. The page decides it when a request fails, so 50 to 54 s after the first failure, and up to about 71 s after the last good answer. The reason is `server-clock-ended: No good clock answer over the open socket in time.` One good answer ends the count. A page that stood still for a while does not lose its connection to one late answer. Time without an open socket does not count, and a new socket starts its own count.

After a dropped connection the page reconnects by itself. It tries at once. While its ticket requests get no answer, it tries again after about 0.5, 1 and 2 s and then about every 2.5 s, each wait changed at random by up to half so that pages that lost the same server do not return together (D1186). After a try that the server answered, or that hung until its 10 s timeout, the waits double from 0.5 s up to 20 s. The page stops after 55 tries, which is about two minutes without any answer, or after about four minutes. The connection then ends with the reason `reconnect-exhausted`, so the next operation or `connect()` opens a new one, unless its server clock ended it first. A ticket request the server refuses with 429 holds the next one until its `retry-after`, and three answers of 500 or above within 10 s hold them for 10 s.

`ws.waitForOpen(options?)` waits until the websocket is open or returns a non-open status.

```ts
const result = await rallar.ws.waitForOpen({ timeoutMs: 1000 });
if (result.status !== 'open') {
    throw new Error(`WS not ready: ${result.status}`);
}
```

### Realtime Data Channels

The `realtime` facade sends directly over RTC data channels. It is for
low-latency peer traffic after room membership and RTC readiness exist. For
room-scoped app/game traffic, prefer `realtime.room<T>(defaults)`: it checks
room transport status, waits for readiness by default, sends only to ready room
peers, and returns diagnostics. Its `on(...)` callback still delegates to the
global lane listener, and `RallarRealtimeMessage<T>` has no room identity. Put
the full `roomRef` in the typed payload and validate it, or use a room-unique
lane. Use lower-level `sendJson`/`json` when the caller intentionally owns peer
selection and readiness handling.

`realtime.sendJson(input)` sends JSON to selected peer IDs, a room, or the default/current room.

`realtime.sendBinary(input)` sends binary data.

`realtime.onJson(laneId, listener)` subscribes to JSON messages on a lane.

`realtime.onBinary(laneId, listener)` subscribes to binary messages.

`realtime.json(defaults?)` creates a typed JSON lane.

`realtime.room(defaults?)` creates a typed room JSON channel with `send`, `on`,
`status`, and `wait`.

`realtime.health(options?)` returns RTC data channel health records.

RTC data-channel lanes are fixed when the facade connects. Without
configuration every peer has the `reliable` lane and the `realtime` lane
(`DEFAULT_REALTIME_DATA_CHANNEL_LANE`). Declare any other `laneId` in
`rtc.dataChannelLanes` (defaults or `setup`) before connecting, so that every
connection has it. The `dataChannelLanes` option of `start` and `connect`
reaches only a connection that this call opens itself: when another operation
connected first, the call joins that connection and its lanes are ignored
without an error. `setDefaults(...)` replaces the earlier defaults, so a later
call must name `rtc` again. On an undeclared lane a room
send reports `not-ready` and `on(...)`/`onJson(...)` never fires. Declaring
lanes replaces the default list, so include `DEFAULT_REALTIME_DATA_CHANNEL_LANE`
to keep `realtime`:

```ts
import { DEFAULT_REALTIME_DATA_CHANNEL_LANE, rallar } from '@shared-web/browser/rallar.ts';

await rallar.setup({
    apiBaseUrl: 'http://localhost:8080',
    applicationId: 'game',
    workspaceId: 'default',
    rtc: {
        dataChannelLanes: [
            DEFAULT_REALTIME_DATA_CHANNEL_LANE,
            { id: 'motion', label: 'rtc-motion', init: { ordered: false, maxRetransmits: 0 } }
        ]
    }
});
```

The samples below use that `motion` lane.

```ts
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

interface MotionUpdate {
    readonly roomRef: GroupRef;
    readonly x: number;
    readonly y: number;
}

const room = await rallar.rooms.enter('lobby');
const lane = room.realtime<MotionUpdate>({
    laneId: 'motion',
    waitTimeoutMs: 1000
});

lane.on((message) => {
    if (isSameGroupRef(message.data.roomRef, room.roomRef)) {
        console.info('remote motion', message.peerId, message.data);
    }
});

const sendResult = await lane.send({ roomRef: room.roomRef, x: 10, y: 5 });
if (sendResult.status !== 'sent') {
    console.warn(
        'Realtime delivery degraded',
        sendResult.status,
        sendResult.reason,
        sendResult.transportStatus
    );
}
```

Room realtime send statuses are `sent`, `partial`, `halted`, `not-ready`,
`no-targets`, and `failed`. `halted` means the room's RTC transport is halted.
`sent` means every desired peer's lane accepted the payload (data-channel
result `sent`, `queued` or `replaced`); it is not a delivery receipt. Surface
every other status as degraded.

A realtime send waits for its lane to open, for at most `openTimeoutMs`. A room
send without a ready peer first waits for the room's peers, for at most
`waitTimeoutMs`, unless `waitForReady` is false. When its wait ends, a value
follows the lane's own rules, for each peer:

- On a lane whose `overflow` is `replace-by-key`, a value gives way to a newer
  one of its `key` that was sent, or still waits, and resolves with the
  data-channel result `dropped`. Every value with another `key`, without a
  `key`, or on a lane with another `overflow` is handed to the lane.
- `maxAgeMs` counts from the call. A value older than that is not sent and
  resolves `expired`; a value the open lane then queues has only what is left of
  its age.

Neither result counts as accepted, so a room send that ends this way for every
ready peer is `failed`, and for some of them `partial`.

A room send that waits is sent when the wait for all of the room's peers ends,
so one slow peer can make it follow a later send, or expire. Use one kind of
send per `key`: a direct send gives way to a newer room send of its `key` even
if that one then expires.

`sendRoomRealtimeWithWsTopUp(channels, input)` from `browser/rallar-realtime.ts`
gets a short-lived payload to the named room sessions (`recipientPeerIds`). It
sends the payload once on a room realtime channel (`channels.realtime`); that
channel cannot target peers, so the RTC copy goes to every ready room peer,
named or not. It then sends one best-effort, unreceipted WS copy, scoped to the
room, on a room message channel (`channels.messages`) to the named recipients
whose RTC lane did not accept it. A named session whose lane accepted gets no
WS copy, and a session not named never gets one. A message channel's `rtc-with-ws-fallback` hands a whole message to WS or
none of it. A send with `ack: 'none'` goes to WS only when RTC refuses it at its
admission (because no neighbour's link is open, or as `circuit-open`,
`rate-limited`, `unsupported` or `congested`), or when it was stored and a reload
resumed it; otherwise a recipient RTC misses gets nothing, except that a neighbour whose link opens
before the send expires gets it then. The RTC copy waits for no readiness and no
lane (`waitForReady: false`, `openTimeoutMs: 0`) under the caller's `rtcKey` and
`rtcMaxAgeMs`; the WS copy lives `wsTtlMs`, from 1. Each recipient is listed once, no
recipient means no send, a failed RTC send leaves every recipient to WS, a
`signal` that aborts starts no further copy, and a WS send that throws rejects
the call. The result names `rtcPeerIds`, the recipients whose lane accepted the
payload (a local send result, not a receipt), `wsPeerIds`, and the WS copy's
handle `ws`. A receiver registers on both carriers and deduplicates.

`sendRoomRealtimeAndWs(channels, input)` takes the same input and sends both
copies at once: the RTC copy as above, and the WS copy to every named recipient,
whatever its RTC lane answers. Neither waits for the other. An RTC lane accepts
what a dead link never delivers, so use this for what a recipient must get, and
the top-up for a stream whose next value makes up for a lost one. The server
carries as many messages as without RTC. It resolves with the WS copy's handle,
or `undefined` when no recipient is named or the `signal` is aborted; a failed
RTC send is no failure, and a WS send that throws rejects the call.

### Rallar Motion

Rallar Motion is an engine-agnostic toolkit for smoothing remote entity motion
carried over `rallar.realtime`. Import named helpers from
`@shared/rallar-motion/mod.ts` or `@shared/mod.ts`, or use the additive
`RallarMotion` facade for discoverability.

`createRallarMotionBuffer(options?)` stores receiver-observed pose samples per
entity. Sampling uses `nowEpochMs - interpolationDelayMs`, interpolates between
bracketing samples, briefly dead reckons from optional velocity, then holds the
latest observed pose after `maxExtrapolationMs`. `readInterpolationDelayMs` can
provide a dynamic jitter-buffer delay without recreating the buffer. Set
`interpolationMode: 'hermite'` to use velocity-aware Hermite interpolation, or
leave it unset for linear interpolation.

Samples use `observedAtEpochMs` as the local receiver clock. Sender
`sentAtEpochMs` values can be stored in metadata for diagnostics, but they
should not drive interpolation unless the app has explicit clock sync.

Metadata is copied from the newest contributing sample. Rallar Motion does not
merge, validate, or synthesize metadata. Rotation support is tuple-based Euler
interpolation/integration in caller-defined units; there is no quaternion
interpolation. Angle wrapping is opt-in through
`rotationWrap: { period }`, for example `Math.PI * 2` for radians or `360` for
degrees.

Every estimate includes `confidence`: interpolated poses are `1`,
extrapolated poses decay linearly to `0` across `maxExtrapolationMs`, expired
held poses are `0`, and pre-first-sample holds are `1`. Optional discontinuity
handling detects teleports/snaps from distance, rotation, or speed thresholds
and holds the source pose until the target timestamp instead of interpolating
through space.

The toolkit also exports pure helpers for adaptive interpolation delay,
correction blending, kinematics estimation, sender-side cadence/threshold
gating, sequence diagnostics, vector rounding, and quantization. Quantization
ranges are always caller-owned (`min` and `max` are required). Precision
defaults to 65,535 steps when neither `bits` nor `steps` is stated, and
`roundRallarMotionVec3` defaults to three decimals. Rallar Motion does not
assume a world scale.

```ts
import { createRallarMotionAdaptiveDelay, RallarMotion } from '@shared/rallar-motion/mod.ts';

interface MotionSample {
    readonly position: [number, number, number];
    readonly seq: number;
}

const adaptiveDelay = createRallarMotionAdaptiveDelay();

const motion = RallarMotion.createBuffer({
    readInterpolationDelayMs: adaptiveDelay.currentDelayMs,
    maxExtrapolationMs: 150,
    interpolationMode: 'hermite',
    discontinuity: { enabled: true, maxPositionDelta: 8 }
});

rallar.realtime.onJson<MotionSample>(
    'motion',
    (message) => {
        motion.push({
            entityId: message.peerId,
            observedAtEpochMs: message.receivedAtEpochMs,
            position: message.data.position,
            seq: message.data.seq
        });
        adaptiveDelay.pushObservedAt(message.receivedAtEpochMs);
    }
);

const estimate = motion.sample('peer-1', Date.now());
```

### Media

`media.setLocalStream(stream)` attaches local media to RTC peer connections.

`media.setAudioEnabled(enabled)` toggles audio tracks.

`media.setVideoEnabled(enabled)` toggles video tracks.

`media.stopLocal(kind)` stops `audio`, `video`, or `all` local tracks.

`media.setPolicy(policy)` updates the RTC media policy.

`media.onRemoteStream(handler)` subscribes to remote streams.

`media.microphone`, `media.camera` and `media.screen` are source controllers
with `start(options?)`, `status()` and `stop()`. `start` resolves a
`RallarMediaSourceHandle` with `stream`, `status()`, `attach()`,
`setEnabled(enabled)` and `stop()`.

```ts
const stream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: true
});

await rallar.media.setLocalStream(stream);
rallar.media.onRemoteStream(({ peerId, stream }) => attachVideo(peerId, stream));
```

## Rallar CRDT

`rallar.crdt` opens explicit collaborative CRDT documents. It does not change
`rallar.data` latest-value semantics.

```ts
import { toCanonicalGroupRef } from '@shared/api/group-types.ts';

const roomSession = await rallar.rooms.enter('lobby');
const roomRef = toCanonicalGroupRef(roomSession.roomRef);

const doc = await rallar.crdt.open('room-checklist', {
    documentType: 'checklist',
    documentId: roomRef.groupId,
    scope: { kind: 'room', roomRef },
    transport: 'ws'
});

await doc.applyLocal({
    kind: 'batch',
    operations: [
        {
            kind: 'map.set',
            path: [],
            key: 'title',
            value: 'North entrance'
        }
    ]
});
```

`scope.roomRef` is copied into every update envelope unchanged, and the server
accepts only the three `GroupRef` fields. Pass a canonical ref, never a
snapshot's `group`.

### Document API

- `read()` returns the merged value.
- `subscribe(listener)` receives merged snapshots.
- `applyLocal(batch)` applies and persists a local operation batch. It and the
  ten mutation methods below answer
  `Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>>`
  (`Either` from `@shared/resilience/Either.ts`): `Right` is the update
  envelope of an applied edit, `Left` is [a refused update](#a-refused-update),
  whose edit was not applied.
- `pendingUpdates()` returns locally produced updates not yet durably accepted.
- `failedPendingUpdates()` returns recorded failures, each with
  `failedAtEpochMs`, `retryable` and `reason`: a local persist or send failure
  in `applyLocal` (recorded `retryable: true`, and the update stays pending), a
  rejected durable append (`true` for `authorization-denied`, `rate-limited`
  and `storage-failed`, and that update stays pending), or an applied update
  whose send the page refused as oversized (`retryable: false`, and the update
  stays pending).
  An entry leaves when the server accepts its update. Otherwise nothing removes
  one, and no later failure of the same update replaces
  an entry listed `retryable: false`.
- `dependencyBlockedUpdates()` returns updates waiting for missing parents or
  observed IDs.
- `sequenceInsert(input, options?)`, `sequenceMove(input, options?)`, and
  `sequenceDelete(input, options?)` mutate ordered-list paths with stable
  element and position IDs.
- `counterAdd(input, options?)`, `counterIncrement(path, options?)`, and
  `counterDecrement(path, options?)` mutate CRDT counter paths.
- `numberMin(input, options?)` and `numberMax(input, options?)` merge finite
  numeric values with deterministic min/max semantics.
- `operationGroupUpdateIds(operationGroupId)` returns the IDs of the updates
  this replica has applied, local or remote, that carry that
  `operationGroupId`.
- `undoOperationGroup(input)` and `redoOperationGroup(input)` apply the
  caller-supplied compensating `operations` as a new batch carrying undo/redo
  metadata; they throw when the target group is unknown to this replica. The
  browser does not check that the caller authored the target group.
- `snapshot()` exports a compact snapshot envelope.
- `flush()` persists the current snapshot.
- `sync(options?)` retries pending live sends and requests catch-up.
- `health()` reports pending counts, live transport counters, last server append
  sequence, last durable ACK time, and corrupt local artifact count.
- `ref` is the document's `RallarCrdtDocumentRef`.
- `close()` flushes, stops tab and live sync, and releases the document. An
  edit not yet applied when `close()` starts rejects and is not applied.
- `destroy()` removes the document's local persistence and releases it.

### A refused update

The eleven mutation methods (`applyLocal`, `sequenceInsert`, `sequenceMove`,
`sequenceDelete`, `counterAdd`, `counterIncrement`, `counterDecrement`,
`numberMin`, `numberMax`, `undoOperationGroup`, `redoOperationGroup`) answer
an `Either`.

```ts
const result = await doc.applyLocal(batch);
result.fold(
    (refusal) => showTooLarge(refusal.payloadBytes, refusal.maxPayloadBytes),
    (update) => trackPending(update.updateId)
);
```

- `Right` is the update envelope. The edit is applied and the update is
  pending. This is also the answer when the send was deferred or a carrier
  failed it for a reason that can pass (no carrier, a timeout, a carrier's
  outbox that could not store it): a later `sync()` sends the update again.
- `Left` is `RallarCrdtUpdateRefusal`:
  `{ kind: 'refused', reason: 'oversized', payloadBytes, maxPayloadBytes }`.
  The edit was not applied.
- The call rejects when the edit cannot be built, encrypted or applied (an
  invalid payload, an encryption failure, a closed document); nothing of the
  edit is kept. It also rejects when the document's own local store, the
  broadcast to other tabs, or a `metrics` sink fails after the edit was
  applied. The edit is then applied: the update is pending and is listed in
  `failedPendingUpdates()` with `retryable: true` and the failure's text,
  unless a refused send already listed it with `retryable: false`, and a later
  `sync()` sends it. Do not make the edit again; that applies it a second time
  as a new update.

Before an edit enters the document, the page builds its update without
applying it and measures it as its message dispatch counts a send: the UTF-8
bytes of the serialized update envelope, after encryption where the document
is encrypted. `maxPayloadBytes` is the smaller of two limits. One is the
update topic's limit in the topic policy the page read at its last connect: its
declared `maxPayloadBytes` (16 KiB by default), else the router's advertised
`maxPayloadBytes` when the server carries the topic. The page keeps that policy through a disconnect and a logout
until its next connect reads the policy again. The other is the page's own
message payload limit (`messages.maxPayloadBytes`, 64 KiB by default).
`payloadBytes` is over it.
Two mutations started without awaiting each other are built, measured and
applied in call order, so the second names the first as a parent when both
are applied.

After a `Left`, the document is as it was before the call:

- `read()` and the snapshot listeners do not show the edit, and no other tab
  receives it.
- Nothing is pending, listed in `failedPendingUpdates()`, or written to the
  local store, and `health()` is unchanged.
- Nothing is sent to a carrier, so no peer and no server sees it.
- `operationGroupUpdateIds()` does not list it, and the next edit does not name
  it as a parent.

What the application can do is keep each edit under the limit, for example by
splitting a large value across several edits.

Before the page has read any topic policy, it knows only its own limit, so it
measures an edit against that limit alone. An edit within it
is applied and answers `Right`, even when it is over the update topic's
limit. The same holds when that limit falls at a reconnect.
The page refuses such an update when it sends it, and CRDT states that
refusal as follows:

- The update stays in `pendingUpdates()`, in memory and in the local store, and
  is listed in `failedPendingUpdates()` with `retryable: false`, the time, and
  the refusal's text as `reason`. `health().failedPendingUpdateCount` counts
  it, and `pendingUpdateCount` and `updateLogLag` keep counting it. It is still
  pending and still listed after the document is closed and opened again.
  Nothing removes it from either list; there is no discard method.
- The server never stores it: no carrier took it, so no append response names
  it.
- A peer receives it only inside a sync response that it asked this page for.
  A sync frame carries up to 64 KiB, where an update frame carries 16 KiB. A
  peer sends a sync request when it opens the document and when its
  application calls `sync()`, and this page must be up to answer it.
- Later updates from this page name it as a parent. A peer that has not
  received it holds each of them as dependency-blocked and applies none until
  it has.
- `sync()` sends it again and the page refuses it again. The listed entry is
  left as it is. A `sync()` that sent nothing else ends `deferred`, and its
  `reason` is the first reason a carrier gave during that sync, taking the
  updates in `pendingUpdates()` order and each update's carriers in strategy
  order. When the refused update is the only one pending and its first carrier
  refused it, that is the refusal's text.
- `health()` reads `lastLiveSendStatus: 'failed'` until the next send replaces
  it, and the refusal's text in `lastSyncError`. A later `applyLocal` that a
  carrier admits does not clear `lastSyncError`; a `sync()` that does not end
  `failed`, or an HTTP catch-up, does.

The application learns of such a refusal from `failedPendingUpdates()` and
`health()`: the mutation answered `Right`, and `RallarCrdtSyncResult` has no
field for it.

Not covered: a refusal for another reason (`unsupported`, `no-publish-grant`)
leaves the update pending, stated only by `health()`; and a refusal the server
sends after the send, which only a page holding an older topic policy than its
server meets, is not seen by CRDT, which stops waiting once a carrier admits
the send.

### Hardening Options

`open(..., { policies, metrics, encryption, validation })` can attach CRDT production
controls:

- `policies`: `RallarCrdtDocumentTypePolicy[]` rollout and feature policies.
  The browser consults them before a WS send, an RTC send and a durable
  catch-up request; a `disabled` rollout or a `readOnly`, `networkSend`, `ws`,
  `rtc`, `durableAppend` or scope flag denies the send, with
  `killSwitchReason` as the reason. `applyLocal` is not gated by policy in the
  browser. Durable append and peer catch-up decisions are made by the server.
- `metrics`: a `RallarCrdtMetricsSink`. The browser document records
  `crdt.local.apply.ms`, `crdt.merge.replay.ms`, `crdt.pending.age.ms`,
  `crdt.pending.failed.count`, `crdt.dependency.blocked.count` and
  `crdt.sync.bytes`; it emits no append or rejection metric.
- `encryption`: a `RallarCrdtEncryptionKeyring`. When present, browser
  persistence, live transport, and durable append carry AES-GCM encrypted update
  payloads and snapshot bodies; authorized clients decrypt before merge.
- `validation`: optional CRDT validation options, including strict path
  ownership schemas for production documents. Strict path kinds include
  `register`, `map`, `orset`, `sequence`, `counter`, and `number`.

### Transport

Room documents support `local-only`, `ws`, `rtc`, `ws-then-rtc`, and
`rtc-with-ws-fallback`. App and principal documents use the `app.crdt` WS topic;
RTC remains room-scoped. Custom-scoped documents have no live transport: live
sends, peer sync and WS catch-up are deferred.

`open()` defaults to `transport: 'local-only'`, which sends nothing and
requests no catch-up; state a strategy to sync. WS is the safest choice. RTC can
accelerate active peers but does not replace the durable server append log. An
update leaves `pendingUpdates()` only when a durable append response names it:
`accepted` or `duplicate` clears it; `rejected` moves it to
`failedPendingUpdates()` with the server's `reason`, except
`authorization-denied`, `rate-limited` and `storage-failed`: that update is
listed there as retryable and stays pending, so the next `sync()` sends it again.
An applied update whose send the page refused as oversized
([a refused update](#a-refused-update)) stays pending: the server never sees
it, so no append response names it. `sync()` requests durable WS catch-up
when the selected strategy includes WS, page by page from the last stored update
the page has read without a gap, then keeps peer catch-up as a
development/live-repair fallback. The shared `rallar` facade configures no HTTP
catch-up. Pass `durableCatchUp` per document, or build a facade with
`createRallarCrdtFacade({ ..., readDurableCatchUp })`, using
`crdtCatchUpHttpApi.catchUpDocument(request, options?)` from
`@shared-web/browser/crdt/crdt-catch-up-http-api.ts`.

### Server

API-v1 installs the `room.crdt` and `app.crdt` topics through the Rallar server
user-topic router, with app and principal documents enabled. The server validates envelopes, authorizes room messages, appends
accepted updates to `crdt_updates`, sends append responses, and fans out
accepted updates.

Principal documents fan out live to the principal's live sessions. The AppInbox
append writes the fan-out as a `WS_OUTBOX` principal broadcast that leaves out the
sending session. Its audience is fixed by the append, and only sessions signed in
as that principal receive it. The principal's other open pages apply it live.
The durable append log remains the source of truth.

Authenticated durable catch-up is available over HTTP:

- `POST /api/crdt/catch-up`

The request returns an optional compact snapshot plus an append-log page.

The PostgreSQL log repository (`PSqlCrdtLogRepository`) is read-only: update
pages, snapshots, document metadata, document listing, debug and backup bundle
export, and integrity verification. Projection rebuild, compaction, lifecycle
changes (archive, destroy, quarantine) and erase are AppInbox CRDT mutation
commands, reached through the admin routes below. Backup restore exists only on
the in-memory `RallarCrdtAdminLogRepository`.

Shared hardening helpers include
`evaluateRallarCrdtDestructiveCompactionSafety(...)` for explicit
destructive-GC gates and encryption keyring helpers for descriptor, rotate, and
revoke workflows. These helpers do not make RTC a durability boundary and do
not replace deployment-specific key custody.

API-v1 admin routes:

- `POST /api/crdt/admin/documents/list`
- `POST /api/crdt/admin/documents/integrity`
- `POST /api/crdt/admin/documents/debug-export`
- `POST /api/crdt/admin/documents/backup-export`
- `POST /api/crdt/admin/documents/rebuild-projection/requests/{requestId}`
- `POST /api/crdt/admin/documents/compact/requests/{requestId}`
- `POST /api/crdt/admin/documents/lifecycle/requests/{requestId}`
- `POST /api/crdt/admin/documents/erase/requests/{requestId}`

See [Rallar CRDT Guide](./rallar-crdt-guide.md) for the full product boundary.

## Rallar Data

Rallar Data is a browser IndexedDB-backed key-value facade with observable in-memory repositories.

Import through `rallar.data`, or directly:

```ts
import { createRallarDataFacade, defineRallarDataStore } from '@shared-web/browser/rallar-data.ts';
```

`createRallarDataFacade(input)` takes `{ manager, resolveScopeKey }`.

### Facade API

`define(name, options?)` returns a store definition.

`open(input, options?)` opens or creates a store. If `hydrate` is `eager`, it hydrates before returning.

`lookup(input, options?)` returns an already-open store, or `undefined`.

`close(input, options?)` flushes and disposes an open store.

`closeScope(scope)` closes active stores in a scope.

`clearScope(scope)` clears active stores in a scope without closing them.

`destroy(input, options?)` clears persisted data and closes/disposes the store.

`destroyScope(scope)` clears and closes active stores in a scope.

`estimateUsage()` returns browser storage usage/quota when available.

```ts
interface Settings {
    readonly volume: number;
}

const settingsDef = rallar.data.define<Settings>('settings', {
    scope: 'principal',
    durability: 'write-through'
});

const settings = await rallar.data.open(settingsDef);
await settings.set('audio', { volume: 0.8 });
```

### Store Options

- `scope`: logical grouping, defaults to `'app'`. `'principal'` and `'session'`
  resolve against the current auth session and throw without one.
- `dbName`: IndexedDB database name, defaults to `rallar-custom-data`.
- `storeName`: IndexedDB object store name, defaults to `entries`.
- `keyPrefix`: key namespace; normally leave unset.
- `ttlMs`: time-to-live for entries.
- `durability`: `'write-through'` (default) persists on mutation; `'write-behind'` persists asynchronously.
- `hydrate`: `'eager'` (default) or `'lazy'`.
- `sync`: enables `BroadcastChannel` cross-tab sync when available, defaults to `true`.
- `isValid`: rejects invalid values during repository operations.
- `equals`: custom equality function.
- `expireAtFor`: per-value expiry timestamp.
- `onPersistenceError`: write-behind persistence error handler.

Persisted entries use one envelope (`kind: 'rallar.custom-data'`). There is no
schema version or migration hook; a persisted row that does not match the
envelope fails to decode.

### Store API

Read methods:

- `read(key)` reads memory only.
- `get(key)` reads persistence when needed.
- `readEntries()`, `readAllValues()`, `keys()` read memory.
- `getEntries()`, `getAll()`, `listKeys()`, `exportData()` include persistence.

Write methods:

- `set(key, value)`
- `update(key, updater)`
- `updateOrCreate(key, updater)`
- `setIfAbsent(key, creator)`
- `compareAndSet(key, expect, update)`
- `getAndSet(key, update)`
- `delete(key)`
- `deleteExpired()`
- `clear()` / `clearAll()`

Lifecycle methods:

- `hydrate()`
- `whenHydrated()`
- `isHydrated()`
- `whenIdle()`
- `flush()`
- `close()`
- `destroy()`
- `estimateUsage()`
- `onChange(listener)`

```ts
interface Draft {
    readonly body: string;
}

const drafts = await rallar.data.open<Draft>('drafts', {
    scope: 'session',
    durability: 'write-behind',
    hydrate: 'lazy',
    ttlMs: 24 * 60 * 60 * 1000
});

drafts.onChange((event) => {
    console.log(event.key, event.value);
});

await drafts.updateOrCreate('room:lobby', (current) => ({
    body: current?.body ?? ''
}));

await drafts.whenIdle();
```

## Rallar Middleware

`createRallarMiddleware(options)` builds the complete server-side runtime used by
the Rallar server application. Import it from
`@shared-server/rallar-system/middleware/create-rallar-middleware.ts`.

### Runtime

The returned `RallarMiddlewareRuntime` contains:

- `qboxEngine`: `InboxOutboxEngine` with WS, app-inbox, and app-outbox tasks installed.
- `wsQBoxServerService`: websocket queuebox service.
- `inboxQueueReader`: app-inbox queue reader.
- `outboxQueueReader`: app-outbox queue reader.
- `appInboxResilience`: app-inbox resilience settings.
- `appOutboxResilience`: independent app-outbox resilience settings.
- `groupStateInboxService`: durable group mutation inbox.
- `topologyInboxService`: durable topology mutation inbox.
- `rtcRttInboxService`: durable RTC-RTT mutation inbox.
- `appClientInboxService`: durable client mutation inbox.
- Optional configured auth, admin, and CRDT inbox services.
- `clientsRepository`: client snapshot repository.
- `groupsRepository`: group snapshot repository.
- `clientStateService`, `groupStateService`: state services owned by the
  client and group inbox services.
- Optional `rtcTopologyPublicationRepository`,
  `rtcTopologyExecutionRepository`, `rtcTopologyDelivery`, and
  `rtcTopologyReplay`, passed through from options.
- `readiness`: resolves when `options.readiness` and the queue pub/sub bridge
  subscription are ready. Await it before starting queue workers.
- Optional `healthFailure`: passed through from options.

### Options

Required:

- `inbox`: queuebox repository for inbound app/WS work.
- `createGroupStateInboxService(input)`: factory for the group-state inbox service.
- `createTopologyInboxService(input)`: factory for the topology inbox service.
- `createRtcRttInboxService(input)`: factory for the RTC-RTT inbox service.
- `createAppClientInboxService(input)`: factory for the client app inbox service.
- `resilience.inbox`: resilience policy for inbox work.
- `resilience.appOutbox`: independent resilience policy for app-outbox work.
- `clientsRepository`: client snapshot repository.
- `groupsRepository`: group snapshot repository.
- `grantedTopics`: the `WsGrantedTopicSet` the router's granted topic
  definitions fill, shared with the target resolver.

Optional:

- `outbox`: queuebox repository for outbound work; defaults to `inbox`.
- `webSocketServer`: defaults to a new `JsonWebSocketServer`.
- `wsRuntimeName`: defaults to `default-qbox-server`.
- `targetResolver`: custom WS target resolver.
- `findGroupSnapshotByRef`, `findClientSnapshotByRef`, `now`: used by the default target resolver.
- `inboundStores`, `outboundStores`: AL runtime stores.
- `resilience.outbox`: defaults to `resilience.inbox`.
- `resilience.appInbox`: defaults to `resilience.inbox`.
- `createAppAuthInboxService`, `createAppAdminInboxService`, and
  `createAppCrdtInboxService`: configured feature inbox factories.
- `appInboxDequeueOptions`.
- `wsDeliveryDiagnostics`, `wsOutboundDiagnostics`.
- `rtcTopologyPublicationRepository`, `rtcTopologyExecutionRepository`,
  `rtcTopologyDelivery`, `rtcTopologyReplay`.
- `queuePubSubBridge`, `readiness`, `healthFailure`.
- `capturedRecipientEligibilityFilters: { durable; local }`: the asynchronous
  re-checks of a captured outbox audience. `durable` keeps the sessions with a
  live connection generation anywhere and judges each dequeue and receipt
  retry; `local` keeps the sessions whose socket on this instance is open and
  judges each send on this instance: the WS server's awaited-connection send and
  the cluster bridge's send. Without them a granted topic's row reaches nobody.

### Construction And Queue Ownership

Construction is synchronous and ordered:

1. `create-rallar-middleware-infrastructure.ts` receives the queue engine and
   creates the QueueBox/WebSocket infrastructure. The WebSocket QueueBox
   service registers its own WS inbox, WS outbox, and receipt tasks on the
   engine. The phase returns only a queue wake capability.
2. `create-rallar-middleware-inbox-services.ts` constructs and validates every
   required and configured inbox service.
3. `rallar-middleware-queue-registration.ts` registers the exact application
   inbox and application outbox task definitions. Callers cannot supply task
   identities or definitions.
4. `assemble-rallar-middleware-runtime.ts` consumes the owner-bound,
   single-use registration handle and is the only phase that returns the queue
   engine to the caller.

Applications start only the final `runtime.qboxEngine`. The package entry point
exports no include-inbox/include-outbox helpers, and partial construction
products expose neither `start` nor `stop`.

### Feature Topic Installation

There is no aggregate system-topic initializer. The application composition
installs the durable topology AppOutbox owner, then signalling, RTC-RTT, CRDT,
and the router explicitly before worker start. API-v1 owns that sequence
in `apps/api-v1/src/composition/create-api-v1-system-installers.ts`; there is no
state-sync or topology WebSocket topic installer.

Client and group cache observation occurs only in the typed post-commit result
paths owned by `ClientStateInboxHandler` and `GroupStateInboxService`. Their
mutations commit final `WS_OUTBOX` rows with the authoritative state. QueueBox
workers and queue pub/sub deliver those rows through the current WebSocket
target resolver. Durable topology publication materializes fixed
`recipientPeerIds`; live worker delivery and `RtcTopologyReplayEntryStepService`
both resolve those recorded peers to current sessions before calling
`WsQueueBoxServerService.sendToTargetsWithResult`.

Accepted RTC RTT measurements are capped by the topology service
`rttReportingDegreeLimit`, which falls back to the effective topology
`degreeLimit`. API-v1 reads this from
`RALLAR_RTC_RTT_REPORTING_DEGREE_LIMIT`.

### Scoped Graph And Topology REST

API-v1 exposes graph diagnostics and RTC topology management under the same
state scope used by clients and groups:

- `GET /api/state/apps/:applicationId/workspaces/:workspaceId/graphs/global`
  reads app/workspace-scoped global graph diagnostics.
- `GET /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/graphs/latest`
  reads the latest diagnostic graph for one scoped group.
- `GET /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/topology`
  reads the effective topology view, including the current overlay snapshot
  when one exists. `kindFallback` is `{ "reason": "star-exceeds-degree-limit", "plannedKind" }`
  when the configuration asks for a star and the room has too many sessions for
  one, and null otherwise. It explains the stored configuration, not the options
  of a single reconfigure.
- `GET /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/topology/config`
  reads durable group topology config.
  `PUT|DELETE .../topology/config/requests/:requestId` writes or deletes it.
  Mutations commit with optimistic CAS, persist a first-writer idempotency
  record keyed by the path `requestId`, and always persist the queued `rtc-topology-recompute` intent for an effectful
  write in the same transaction. A retained per-target generation record keeps
  accepted versions monotonic across DELETE, recreation, and override TTL
  expiry. A separate retained group invariant generation serializes config and
  override decisions, forcing cross-target conflicts through a full reread and
  revalidation. Topology config, override, mutation, generation, and invariant
  records use the canonical group-state key codec, whose URI-encoded parts keep
  encoded delimiter and lookalike values distinct; `workspaceId` is mandatory.
  The repository treats physical expiry as part of the stored
  contract: durable config and retained mutation/generation rows must be
  non-expiring, while an override row must expire exactly at its stored
  `expiresAtEpochMs`. It validates JSON, scope, child identity, and this expiry
  metadata before lazy expiry can delete a row. Effective reads take durable
  config, override, and the invariant generation in one batch read. If that
  batch observes a concurrent change, the read falls back to separate config
  and override reads.
  Every response includes a compact receipt. Its accepted config, version, and
  mandatory nullable replay timestamps let the service reconstruct a PUT replay
  from the idempotency ledger alone. Its mandatory nullable
  `acceptedCausalRevision` is non-null exactly for an applied write. It carries
  the group causal revision and the four scalar snapshot versions; the causal
  revision derives the fixed `rtc-topology-recompute` outbox identity. Replays
  recompute that identity and reject a receipt whose `outboxIds` entry was
  altered. Before any topology or
  idempotency row is written, the transaction also advances an expected-revision
  authority fence on the exact raw group row observed with the authorization
  snapshot. The fence changes only the group row's storage revision: it
  preserves the raw domain JSON, and with it the causal revision, and the
  physical expiry byte-for-byte.
  A conflict rolls the whole transaction back and restarts snapshot reading,
  lifecycle/actor authorization, policy, and invariant checks. Effectful
  outboxes carry the causal group revision read with the fence; no-op receipts
  carry `acceptedCausalRevision: null` and do not enqueue an effect. A
  request-id-bearing no-op still fences before claiming its ledger row. Since
  that touch changes no group domain field, an existing cache remains valid.
  PUT receipts are always
  `applied`; only DELETE may record either an applied deletion or a legitimate
  no-op. The route returns without waiting for recompute or publish. The
  mutation identity is the `:requestId` path segment only: 20 to 128 letters,
  digits, underscores, or hyphens. A request that also sends an
  `Idempotency-Key` header or a `requestId` body field is rejected with HTTP 400
  `api-mutation-request-invalid`. Browser callers pass `options.requestId`.
- `GET /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/topology/override`
  reads the temporary override.
  `PUT|DELETE .../topology/override/requests/:requestId` manages temporary topology overrides with the same convergent receipt/outbox
  transaction and asynchronous return contract.
- `POST /api/state/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/topology/reconfigure/requests/:requestId`
  commits a topology recompute request through AppInbox and returns the
  mandatory queued receipt (`status`, `groupRef`, `requestId`, and `outboxId`).
  Resource-inbox outbox work performs recompute and optional publication
  asynchronously; callers observe completion through the normal topology read
  path.

Topology config resolves as server defaults, durable config, temporary override,
then request-time reconfigure options. Writes require an active, unexpired group
and an authenticated group owner/admin or a platform admin client ID from the
profile's `authentication.adminClientIds`, which `AUTH_ADMIN_CLIENT_IDS`
overrides; platform administration bypasses membership/role, not
group lifecycle. On a CAS retry, lifecycle policy receives a fresh attempt time,
while stored write timestamps and relative override TTL stay anchored to the
first non-replay attempt. If that stable override expiry has elapsed before a
retry, the request fails with `override-expiry-not-in-future` rather than
extending or committing the expired override. Strict read auth
(`RALLAR_STATE_STRICT_READ_AUTH`) also protects group graph and topology reads.

### Admin Operations REST

API-v1 exposes platform-admin operational statistics and bounded maintenance
operations under `/api/admin/operations/*`. Every route requires a normal bearer
auth session, a matching `x-client-id` header, and a client id in the profile's
`authentication.adminClientIds`, which `AUTH_ADMIN_CLIENT_IDS` overrides.

Read routes:

- `GET /api/admin/operations/overview` returns a compact dashboard summary for
  server health, websocket counts, queue pressure, state, CRDT metadata, and
  storage pressure.
- `GET /api/admin/operations/queues` returns QueueBox and app-inbox result row
  counts by type/status plus expiry pressure.
- `GET /api/admin/operations/realtime` returns process-local WebSocket status,
  RTC topology metrics, group-formation metrics, the ALM receipt diagnostics (`almReceipts`), and the sizes
  of the process's two version-probed read-through caches: `caches.groupAudienceSnapshots`, the groups whose
  current snapshot the group current-snapshot cache keeps, and `caches.groupAudienceMemberships`, the groups
  whose group and member rows the group membership cache keeps for client audience reads. Responses include a
  warning because these metrics are process-local in multi-server deployments. Each `almReceipts.diagnostics.messages`
  entry carries a required `traceId`, the trace of the message's latest receipt fact. `alm.deliveredMarkers` counts
  the unexpired delivered markers in the shared Postgres store; when that read fails, the whole response fails.
  `rtcSignals.counts` is what became of the RTC signals (offers, answers, ICE candidates) this process took since it
  started: `accepted` from its own clients, `received` over a link, `written` to a socket here, `forwarded`, one for
  each link a signal was sent over, `notHere`, the received ones whose recipient is not connected here, and `dropped`
  by reason. A dropped signal is not tried again: `expired` (its deadline passed, on the way or while it
  waited for a read of its room), `not-members` (sender and recipient are not both current members of the room it names), `lease-not-valid` (this process may not serve the
  recipient's connection), `not-written` (the recipient's connection is here and did not get it: its socket is closing or over its byte
  bound, its login expired, or it belongs to another scope), `recipient-not-here` (and
  this process has no link), `link-down`, `link-full` (the peer has not answered for 8 MiB, or for 6 MiB of the same sender) and `too-large`, each one
  for each link, `pair-full` (512 of one sender to one recipient waited), `process-full` (the signals that wait
  in this process hold 64 MiB), `invalid` and `failed`. `waiting` is what waits in this process at the moment of the read,
  for a read of its room or behind another signal of its pair: how many `messages`, and the memory they take in `bytes`.
  `lateRoomReads` counts the room reads whose answer came a second or more after they were sent to the database, so that
  it let no message pass; fast messages share those reads.
  `fastMessages.counts` is the same for the messages applications sent as fast (`reliability: 'fast'`) and for live values over `ws` (D1521): one message goes to
  many recipients, so `written`, `notHere`, `lease-not-valid`, `not-written` and `recipient-not-here` count recipients, and
  `accepted`, `received`, `not-members`, `process-full`, `invalid` and `failed` count messages. `expired` counts a message that waited
  for a read of its room until its own deadline, or for a second, or a recipient here when the deadline passed on a link. `link-full` starts at half of what signals have. There is no
  `pair-full` for them, and no line behind another message: `waiting` is for a read of the room alone.
  `replicaLinks` is this process's links to the other API processes, which carry those signals, the fast messages and the notices that a session moved: `mode` is
  `disabled` when the deployment gave none of the `RALLAR_REPLICA_LINK_*` settings, which `RALLAR_DB_PUBSUB=postgres`
  requires, otherwise `mutual-tls`;
  `links` has one entry per other process with a valid delivery stream lease and a link address, for each address
  the newest (`peerStreamId`, `status` `up` or `down`, `forMs`, and `reason` while down or `roundTripMs` while up);
  `refusals` counts the inbound connections the process closed without making them a link, by cause (`busy`,
  `silent`, `hello-refused`, `unknown-peer`, `proof-refused`, `verifier-refused`, `out-of-turn`,
  `frame-too-large`), since it started; `proofRefusals` splits the `proof-refused` count by what was wrong
  (`not-a-certificate`, `wrong-authority`, `not-yet-valid`, `expired`, `bad-signature`), and the process logs
  one line per refused proof (`api-v1.replica-link-proof-refused`, with the stream id claimed and the cause).
  A connection that TLS itself refused is not counted. `notices` counts the notices this process sent the others about
  sessions that move, one for each link: how many were `sent`, and how many `dropped` by the reasons `link-down`
  and `link-full`. A claim also goes as a PostgreSQL NOTIFY; a release goes only back the way its claim came. A claim
  that nobody answers is repeated, which makes good a dropped claim or release. A process that
  stopped stays listed, `down`, until its lease expires or a new process registers with its address.
- `GET /api/admin/operations/state` and
  `GET /api/admin/operations/state/apps/:applicationId/workspaces/:workspaceId`
  return client, group, and state-event aggregates.
- `GET /api/admin/operations/crdt` and
  `GET /api/admin/operations/crdt/apps/:applicationId/workspaces/:workspaceId`
  return CRDT document metadata and storage counters only.
- `GET /api/admin/operations/system` returns runtime-state, app-data,
  state-event, and safe SQL/pubsub mode summaries.

Room inspection routes also require current API admin authority and return `Cache-Control: private, no-store`:

- `GET /api/admin/operations/rooms/apps/:applicationId/workspaces/:workspaceId` accepts `limit`
  (default 50, maximum 100) and optional `afterGroupId`. It returns scope, observation time,
  `complete`/`partial` completeness, bounded valid or redacted invalid entries, and a nullable next cursor.
  Deleted/expired records are absent. Private, unlisted, scheduled and archived rooms remain eligible.
- `GET /api/admin/operations/rooms/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/topology-plans`
  returns the live retained topology publications of one room with the plan record each was computed from
  (`plan`, null for a removal): `limit` (maximum 100) and `afterPublicationId`, pages in storage-key order, not time
  order. It carries no member identities and no routing edges. `reshapeGate` is the room's stored reshape gate (null
  when it stores none): its back-off state, the reasons wanted, the wait in force (`intervalMs`) and when it opens
  (`opensAtEpochMs`, null before the room's first reshape).
- `GET /api/admin/operations/rooms/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/topology-work/:outboxId`
  observes the exact receipt's retained queue work. Its mandatory fields are `roomRef`, `outboxId`,
  `observedAtEpochMs`, `status`, `attempts` and `settledAtEpochMs`. Status is `unknown`, `pending`,
  `completed` or `failed`; missing/expired evidence has null attempts and settlement time. Completion
  proves queue work settlement, not client delivery or gameplay recovery. Read room evidence afterward.

Write routes are intentionally narrow:

- `POST /api/admin/operations/metrics/reset` resets the resettable in-memory
  metric categories `rtc-topology` and `group-formation`, both when
  `categories` is omitted.
- `POST /api/admin/operations/topology/recompute/requests/:requestId` delegates to the same scoped
  topology recompute path used by group topology management.
- `POST /api/admin/operations/accounts/block/requests/:requestId` and
  `/api/admin/operations/accounts/unblock/requests/:requestId` take an account's username or client id. A block ends all
  its sessions and refuses its sign-in; an administrator's account is refused with 409.
- `POST /api/admin/operations/accounts/password-reset/requests/:requestId` takes an account's username or client id and
  returns a one-time code for a new password, valid for one hour. An administrator's account is refused with 409. See
  [Passwords](#passwords).
- `POST /api/admin/operations/accounts/remove/requests/:requestId` takes `username` and the same name again as
  `confirmUsername`. It removes the account and what is stored about the person, and cannot be undone. The answer names
  the account id, until when history events name it (`historyKeptUntilEpochMs`), and the rooms it could not leave
  (`keptRooms`). Repeat the same request after an interruption: it continues, or gives the first answer.
  An account has one removal at a time: a new request takes it over, and the older one gets a 409 that asks to send the
  removal again. That needs a new `requestId`.
- `POST /api/admin/operations/rooms/apps/:applicationId/workspaces/:workspaceId/groups/:groupId/close/requests/:requestId`
  archives this room only, temporary or lasting: everyone leaves it and nobody can join it again.
- `POST /api/admin/operations/maintenance/prune-expired/requests/:requestId`
  requires a caller request ID and defaults to dry-run.
  Real execution deletes only expired rows for supported categories. App-data
  pruning requires an explicit namespace and optional store name.
- `POST /api/admin/operations/crdt/integrity` and
  `/api/admin/operations/crdt/debug-export` read through the CRDT admin
  repository. `POST /api/admin/operations/crdt/compact/requests/:requestId`,
  `/api/admin/operations/crdt/lifecycle/requests/:requestId`, and
  `/api/admin/operations/crdt/erase/requests/:requestId` commit through
  AppInbox. Debug exports keep payloads redacted by default unless an admin
  explicitly disables redaction.

Statistics read routes, `metrics/reset`, and `maintenance/prune-expired` responses include
`generatedAtEpochMs`, `serverId` when known, and `warnings` for partial or
process-local sources. `topology/recompute` returns the queued topology receipt
(`status`, `groupRef`, `requestId`, `outboxId`). The CRDT routes return the
integrity report, debug bundle, compaction result, document metadata, or erase
result directly. Admin operation responses do not expose bearer
tokens, websocket tickets, passwords, raw queue payloads, or CRDT
update/snapshot payloads outside the explicit debug-export workflow.
`metrics/reset`, `crdt/integrity`, and `crdt/debug-export` emit `rallar.timing`
events with component `admin-operations`: operation name, status, duration,
admin client id, session id, and bounded target metadata. `metrics/reset` and
`crdt/debug-export` also record `reason`. The AppInbox-backed mutation routes
emit the generic `app-inbox*` events, and prune adds `admin-prune-inbox` phase
events. No timing event includes bearer tokens or raw operation payloads. `RALLAR_TIMING_LOGS` controls the
default console sink.

### Admin prune queue work

Prune pages are persisted application queue work. Their canonical AL target is
`{ mode: "broadcast", scope: "all" }`, with topic
`rallar.admin.prune-expired` and a normalized job ID as the route context.
`APP_OUTBOX` reservation and the `ADMIN_PRUNE_EXPIRED` callback dispatch them to
one page worker; these targets do not publish the page to browser sockets or RTC
peers. The worker still checks the current admin session, expiry, page bounds,
aggregate identity, and reservation before committing deletion.

### Admin Support REST

API-v1 exposes targeted platform-admin diagnostics under
`/api/admin/support/explain/*`. Every route requires a normal bearer auth
session, a matching `x-client-id` header, and a client id in the profile's
`authentication.adminClientIds`, which `AUTH_ADMIN_CLIENT_IDS` overrides.

Explain routes:

- `POST /api/admin/support/explain/client` accepts `scope`, `principalId`,
  optional `clientInstanceId`, optional `sessionId`, and optional
  `limitRecentEvents`. It returns a diagnostic narrative with client snapshot
  facts, presence facts, bounded recent client events, and a process-local
  WebSocket connection match when the current API worker can see one.
- `POST /api/admin/support/explain/group` accepts `groupRef`, optional
  `principalId`, optional `sessionId`, and optional `limitRecentEvents`. It
  returns group snapshot facts, bounded recent group events, focused session or
  member facts, and a summarized
  `GroupTopologyConfigQueryService.readTopologyView` result.
- `POST /api/admin/support/explain/request` accepts optional `requestId`,
  `idempotencyKey`, `queueKey`, and `target`. Phase 1 supports explicit
  QueueBox-key delegation. Request-id-only global search is intentionally not
  indexed and returns a warning instead of scanning tables.
- `POST /api/admin/support/explain/crdt-document` accepts `document` plus
  optional `includeIntegrity` and `includeRedactedDebugBundle`. Debug bundle
  summaries are always requested with payload redaction; this support route does
  not expose a raw-payload opt-out.
- `POST /api/admin/support/explain/queue-item` accepts `queueKey` and optional
  `includeExpired`. It reads `resource_inbox` and `resource_inbox_results` by
  explicit QueueBox key and returns status, attempts, retry/expiry timeline, and
  redacted payload metadata such as byte length and JSON shape.

Support responses use a diagnostic narrative DTO:
`target`, `generatedAtEpochMs`, `serverId`, `facts`, `timeline`, `warnings`,
`likelyCauses`, `suggestedActions`, and `rawRefs`. Queue and CRDT payload bodies
are not returned. Recent state events are bounded by `limitRecentEvents` with a
server-side cap. Live WebSocket facts are labeled process-local because the
WebSocket status reader only reflects the current API worker.

Support explanation generation emits `rallar.timing` events with component
`admin-support`; timing details include bounded target metadata and exclude
bearer tokens and raw payloads.

### Target Resolver

`createWsServerTargetResolver(webSocketServer, options)` creates the default target resolver.

It supports:

- Direct peer routing by open websocket connection ID.
- Group routing through scoped group snapshots and active group presence sessions.
- Broadcast routing to the room, narrowed to the principal's sessions for a principal broadcast that names its room and to the listed sessions for a room broadcast with `recipientPeerIds`; to state-sync recipients; or to all open sockets, from which a client's `world` broadcast reaches only the sender's authenticated scope.
- A principal broadcast that names no room, through the live sessions of the principal's client snapshot; to nobody when `findClientSnapshotByRef` returns none.
- Overlay topology broadcasts to the open sockets of their recorded `recipientPeerIds`.

A topic in `options.grantedTopics` resolves no recipients on any branch:
`requiresFrozenAudience(message)` is true for it, and only the audience frozen
at admission is sent to.

Group and room-scoped messages must carry `groupRef` in their targets. The
default resolver returns no recipients for a group target without a
`groupRef`; there is no `groupId`-only fallback.

## Server Application

Applications use `createRallarServerApplication(...)` around the middleware runtime.

```ts
const grantedTopics = new WsGrantedTopicSet();
const runtime = createRallarMiddleware({ ...middlewareOptions, grantedTopics });

const rallarServer = createRallarServerApplication({
    runtime,
    repositories,
    appDataRepository,
    nowEpochMs: Date.now,
    ws: { grantedTopics },
    systemInstallers,
    routeInstallers: {
        webSocket: (app) => installWsRoutes(app),
        rest: [installAuthRoutes, installStateRoutes]
    }
});

rallarServer.installSystemTopics();
rallarServer.installWebSocketLifecycle();
rallarServer.mountWebSocket(app);
rallarServer.mountRest(app);
await runtime.readiness;
rallarServer.start();
```

The router's `ws.grantedTopics` and the middleware's `grantedTopics` are one
`WsGrantedTopicSet`
(`packages/shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts`),
built before both: the router's granted topic definitions fill it, and the
target resolver and the dispatch re-check read it. A composition with no
granted topic still passes a new set.

The router's `maxPayloadBytes` option is its own payload limit, 64 KiB when
absent. It binds a topic the router carries that no declaration limits, and
`/api/config` states it as `wsTopicPolicy.maxPayloadBytes`. It must be a finite
number of bytes at or above 0, which has a JSON form: the router throws when
built with any other value.

The server application exposes:

- `installSystemTopics()`
- `installWebSocketLifecycle()`
- the real WebSocket router as `ws`
- the real app-data owner as `appData`
- `ws.install()`
- `ws.defineTopic(definition)`; `participation` is required: `'members'` reaches
  every live session of the room's active members, as an implicit topic does unless
  its id starts with `room.granted.`, and `'granted'`, which requires
  `scope: 'room'` and `serverProducerIds`, admits only principals holding
  effective `publish`, and the server producers it lists,
  and reaches only the live sessions of principals holding `subscribe` that
  subscribed to the topic, and `'server'`, which requires a reserved topic id
  (such as `rallar.server.room-snapshot`), `scope: 'room'` and
  `fanout: 'live-only'`, admits only the server producers its
  `serverProducerIds` lists, refuses every session publisher with
  `topic-not-granted`, and reaches the live sessions of the room's active
  members, each only on the connection generation its room presence records
  while that generation is still an active client connection. `allowsFast: true` lets
  a page send with `reliability: 'fast'` on the topic ([Sending fast](./rallar-alm-guide.md#sending-fast)): the server writes such a message to its
  recipients first and keeps it nowhere. Declaring it throws on a topic that is not a
  `'members'` topic with `scope: 'room'`, has a `validate` or an `authorize`, has
  another fan-out than `live-only`, or is met by a proxy rule, whichever of the two is
  declared first. A topic whose id starts with `room.fast.` or `app.fast.` allows fast
  messages without a definition; once it is defined, `allowsFast` alone decides.
  A `ws.on` listener hears a fast message after that write, outside AppInbox, and
  nobody waits for it: hand work that must last to AppInbox. It hears one id twice
  when it arrives twice. The same holds for a `live` value on a topic without a
  `validate` or an `authorize` (D1521), and its runs can overlap. A selector with a `typeId` alone also meets fast messages
  on topics an app named `room.fast.` or `app.fast.`; name the `topicId` to leave them out. Defining
  one `topicId` with two participations, an id that starts with `room.granted.` and
  another participation than `'granted'`, a granted topic without a room scope,
  a server topic that is not a reserved live room topic, or a `maxPayloadBytes`
  that is not a finite number of bytes at or above 0, throws. Declare
  topics while the server is composed: `/api/config` states the declarations in
  force when it answers, and a page reads them only when it connects (see Topic
  Policy under WS And RTC Messages).
- `ws.getTopicPolicy()`: the declarations and defaults in force at the call,
  as the plain `wsTopicPolicy` value `/api/config` serves; a server that serves
  its own `/api/config` states it there.
- `ws.removeTopic(selector)`
- `ws.on(selector, handler)`
- `ws.proxy(rule)`; a message a rule or a publish sends on under another sender is built as a new message, since the id
  it came with, kept beside another sender, is refused as `malformed`; an id the application states itself must not be
  a UUID, a dot and something other than its sender ([D1475](decisions/alm/d1475.md#d1475))
- `ws.publish({ message, scope?, fanout?, producerId? })`; on a granted or server topic a room publish whose `producerId` the topic does not list returns `status: 'refused'` with `refusal: 'topic-not-granted'` when the router has a `readServerPublishAudience` (API-v1 wires it; a `none` fanout sends nothing anyway), one that names no room `refusal: 'unsupported'`, and a refused publish writes nothing; `scope` is only for a unicast that names no group, and a message that names a group takes its scope from `targets.groupRef`; a message whose `ordering` states `orderingKey` (and `epoch`) without `seq` is sequenced by the server at `outbox` admission and refused at `live-only` and `none` (see "Ordering, Repair And Resynchronization"); an `outbox` publish result's message is the admitted one and carries the minted `seq`, while a `live-only` or `none` publish returns the caller's message
- `ws.status()`
- `appData.define/open/lookup/close(...)`
- the repository manager as `repositories`
- `runtime`, `mountWebSocket(app)`, `mountRest(app)`, and `start()`
