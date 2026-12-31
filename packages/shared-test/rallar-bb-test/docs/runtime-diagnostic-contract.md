# Runtime Diagnostic Contract

`packages/shared-test/rallar-bb-test/diagnostics.ts` defines the normalized
diagnostic payload used by browser-agent runtime evidence.

Diagnostics remain ordinary `RallarBlackBoxTestEvent` objects with
`kind: "diagnostic"`. The normalized contract lives in `event.payload`, so
existing `wait` and `assert` commands can match it through normal event fields
and payload paths.

## Payload Shape

Normalized diagnostic payloads include:

- `diagnosticSchemaVersion`: currently `1`
- `diagnosticTypeId`: stable diagnostic type, normally the event topic
- `topic`: same topic as the event
- `severity`: `debug`, `info`, `warning`, or `error`
- `message`: human-readable summary
- `transport`: `realtime`, `messages.rtc`, `ws`, or `http` when known
- `commandId`, `connection`, `actor`, `roomId`, `groupId`, `laneId`
- `peerId`, `remotePeerId`, `senderId`
- `typeId`, `topicId`, `contextId`, `resourceId`
- `data`: structured diagnostic details
- `error`: structured error details when available
- `source`: producer such as `browser-adapter` or `browser-rallar-runtime`

Producers may keep additional top-level fields for compatibility, but UI and
automation should prefer the normalized fields above.

RTC send diagnostics may include a `sendObservation` field when the adapter can
measure it. The observation can contain send duration, queued/enqueued status,
backpressure status, dropped/replaced payload counts, and an error code. Loop
load summaries aggregate these observations into `loop.value.sends`.

## Matching

Use ordinary `wait` commands:

```json
{
  "kind": "wait",
  "commandId": "wait-ws-warning",
  "match": {
    "kind": "diagnostic",
    "topic": "rallar.browser.ws.unhandled_message",
    "transport": "ws",
    "severity": "warning",
    "payloadPath": "diagnosticTypeId",
    "equals": "rallar.browser.ws.unhandled_message"
  }
}
```

Use ordinary `assert` commands against `recentDiagnostics`, `diagnostics`, or
`events`:

```json
{
  "kind": "assert",
  "commandId": "assert-ws-warning-pattern",
  "source": "recentDiagnostics.0.payload.data.pattern",
  "operator": "equals",
  "expected": "unhandled-ws-message"
}
```

## Producers

The browser adapter normalizes:

- browser Rallar runtime diagnostic bridge events
- RTC connect and send diagnostics
- RTC send failure diagnostics such as `no-peers`, `no-route`, or closed data
  channels
- WebSocket header warnings and socket errors

The browser Rallar runtime also bridges known live console warnings into
diagnostics while the runtime is active. It matches the string arguments of a
`console.warn` call against fixed literals; the first literal any of them
contains selects the diagnostic:

| Literal                                                 | `data.pattern`               | Topic                                     |
| ------------------------------------------------------- | ---------------------------- | ----------------------------------------- |
| `Unhandled WS message`                                  | `unhandled-ws-message`       | `rallar.browser.ws.unhandled_message`     |
| `No callback for typeId`                                | `no-callback-for-type-id`    | `rallar.browser.ws.unhandled_message`     |
| `Received data channel for different data channel name` | `data-channel-name-mismatch` | `rallar.browser.rtc.data_channel_warning` |
| `does not match peerId`                                 | `peer-id-mismatch`           | `rallar.browser.rtc.data_channel_warning` |
| `No channel for peer`                                   | `no-channel-for-peer`        | `rallar.browser.rtc.data_channel_warning` |
| `Ignoring self-connection attempt`                      | `self-connection-attempt`    | `rallar.browser.rtc.data_channel_warning` |

The bridge sends a fixed pattern token and `source: 'console.warn'`
(`data: { pattern, source }`); it never serializes a console argument, so an
application payload passed to `console.warn` cannot enter a diagnostic. The
normalized `message` of a bridged diagnostic is its topic. This bridge is
intentionally scoped to known WS/RTC warning patterns so the runtime does not
turn arbitrary console output into test evidence.

## WS Lifecycle Diagnostics

`rallar.browser.ws.lifecycle` carries one public WS lifecycle event per emission. A `disconnected` event's `reason`
says why the connection ended: `rallar-disconnect` for the session's own disconnect, `connection-replaced` when another
page of the session took the connection, `reconnect-exhausted` when the page gave up reconnecting its socket, and
`server-clock-ended: <cause>` when the connection's server clock ended it outside any command, with the clock's own
reason (`Browser page suspension invalidated its server clock.`, `Remote clock observation has expired.`,
`No good clock answer over the open socket in time.` and the like). A page that leaves its room with no command and no
auth end therefore names its cause.

## Page Reload Diagnostics

`rallar.browser.page_reload.signal` carries each reload signal of the agent page's own Rallar runtime, as a `warning`;
the event's `data` is the signal itself (`rallar.pageReload`,
[API reference, Page Reload](../../../../docs/rallar-api-reference.md#page-reload)):

- `reason`: `server-build-newer`, with `pageBuild` and `serverBuild`, each `{ id, committedAtEpochMs }`; or
  `storage-reclaimed`, with `pageBuild`, `null` for a page built without one

An agent page and a headless agent never reload on it (D1116 Q6): they hold the run's progress in memory, so a reload
would lose or duplicate evidence. They stay on their build until the run ends; the event says the run met a server
build newer than its agents, or a page of another build reclaimed an agent's ALM storage. The runtime records from its
construction for the page's life: once for a page already stale then (`rallar.pageReload.state()`), since the
black-box page installs the runtime only when a run first needs it, after its own facade may have connected and been
signalled, and then once per signal. `state()` names one reason: a runtime constructed after the page met both
records only `storage-reclaimed`, which `state()` names first, and records a later newer server build when it is
signalled. The page signals each reason on its own rule, remembered in the tab, so an agent page records at most one
signalled event per newer server build and one for reclaimed storage; a tab whose `sessionStorage` cannot remember a
signal is not signalled, so only a page stale at the runtime's construction records there. The record from `state()`
is per page life: an agent page reloaded onto the same stale bundle, which the tab does not signal again, records
once more when its runtime is constructed after that page life met the newer server build or the reclaim, and
nothing for that page life when its runtime was constructed before.

## Server Clock Renewal Diagnostics

The connection's server clock renews its observation every 15 s and retries a failed renewal on a 500 ms, 1 s,
then 2 s backoff until the observation expires: once the round trip, the drift since and any time the device slept leave
the server's time uncertain by more than 1 s. A renewal less certain than the held observation confirms it. The browser's
`RallarDiagnosticsPorts.serverClockDiagnostics` port receives one record per failed renewal attempt, after the session
has decided whether the clock's observation still holds (and, when it has expired, ended the connection), and the
harness's bridge publishes it as a `warning` on `rallar.browser.server_clock.renewal_failed`. The event's `data` is the
record:

- `code`: the clock's failure code, such as `timeout`, `network`, `http`, `invalid-observation` (a sample whose
  round trip alone passes the 1 s limit) or `discontinuity` (the observation expired or no longer overlaps)
- `roundTripMs`: the measured round trip, present only when the sample answered with an observation the clock then
  refused; a timeout, a network or HTTP failure and a closed clock measure none
- `remainingAgeMs`: how long drift alone would have left the held observation valid when the attempt failed; zero once the clock holds no
  valid observation (expired, or dropped by a fault); the disconnect's reason names which

The renewals that failed before a `server-clock-ended: Remote clock observation has expired.` disconnect are recorded
before it; the attempt that found the expiry is recorded right after it. The same holds for
`server-clock-ended: No good clock answer over the open socket in time.`, whose last record still has a `remainingAgeMs`
above zero. An expiry with no record means no renewal attempt completed: the renewal timer never ran, or its last
attempt was still in flight when another read found the expiry. A throwing sink cannot keep an expired clock from ending the connection.

## RTC Lifecycle Diagnostics

`rallar.browser.rtc.lifecycle` carries one RTC lifecycle event per emission. Its
`kind` is `snapshot`, `connected`, `disconnected`, `peer-created`,
`peer-established`, `peer-deleted`, `peer-timeout`, `lane-open`, `lane-close`,
`lane-error`, or `signaling-failed`.

`signaling-failed` is the only kind that carries `signaling`, the handshake
signal this browser could not send. One that is kept until the WebSocket opens is
no failure (D1427):

- `peerId` and `signalKind` (`offer`, `answer` or `candidate`) name the hop
- `admission` is the transport's verdict: `{ "outcome": "rejected", "verdict",
  "messageId" }` for a signal admission refused, or
  `{ "outcome": "never-admitted" }` when the hop failed before admission saw it
- `reason` is the failure text the hop carried

For an offer it names the first send alone. The connection sends an open offer
again until it is answered, and a copy that fails is a console warning.

## Formation Diagnostics

A connection that resolves a room ref installs the room formation stream beside
the RTC lifecycle stream, and tears it down with it. A connection that names a
bare room id resolves no ref and installs nothing.

- `rallar.browser.formation.changed` carries the room formation summary on
  every change the shipped handle publishes; its `activeSessionCount` is the
  held snapshot's, so a recipe waits on it for the room's audience instead of
  reading the group over REST
- `rallar.browser.formation.layout` carries `kind`, `role` and `identity` for
  each planned, accepted or removed layout event
- `rallar.browser.formation.room-status` carries the room transport block and
  the group revision it was read at, on every RTC status change, and when a
  layout that gives this member at least one peer is accepted while the observer
  is installed; the state it reads then need not be `open`
- `rallar.browser.formation.ready` carries the readiness diagnostic: its
  summary is captured in the tick `formation.readiness` resolved, before the
  formation view read, and the diagnostic is emitted after that read, with its
  `heldReshape`

The summary is a projection, not a pass-through. It drops the peers array, the
lane id, the reason and the read-time clock the room status carries, so a pin
never asserts on a value that changes with every read.

## Group State Diagnostics

The browser's `RallarDiagnosticsPorts.groupStateDiagnostics` port receives the
raw `GroupStateSnapshotChange` (`packages/shared/repository/group-state-snapshots-repository.ts`)
each time the connect's group cache changes what it holds: the cache the RTC
admission reads when it compares a frame's room floor. The product builds no fact
from it. The harness's bridge
(`packages/shared-test/black-box-runner/browser/rallar-browser-runtime/black-box-rallar-diagnostics.ts`)
projects each change with `toGroupStateAppliedRevision`
(`packages/shared/repository/group-state-applied-revision.ts`) into a
`GroupStateAppliedRevision` and publishes it on
`rallar.browser.group_state.applied` when the projection returns one; the
event's `data` is the fact itself:

- `groupRef`: the `GroupRef` (`applicationId`, `workspaceId`, `groupId`)
- `groupRevision` and `presenceRevision`: the held snapshot's causal revision;
  `groupRevision` is the `snapshotVersion` a room send's floor names
- `rosterVersion`: the held group's roster version
- `activeSessionCount`: the held snapshot's active sessions
- `change`: `held` when the cache now holds this revision, `removed` when it
  dropped the group (the fields are then the removed snapshot's)

Every adoption path states through the one cache change stream: a delta, a
snapshot page, a point read, a heartbeat adoption, a reopen resync.

- A `held` event is stated when the change moves `(groupRevision,
  presenceRevision)` or `activeSessionCount`. A heartbeat that drops or restores
  a session at an equal causal revision is therefore stated, with the new count.
- A lease-only replacement or a lease refresh states nothing. `rosterVersion`
  is carried but never decides: a consistent server does not change it at an
  equal causal revision. A point read that replaces content at an equal revision
  states nothing for a roster-only change.
- A `removed` event is stated for the explicit removals only: a collection
  reconciliation that drops the group, and a point read that finds the room missing.
- A cache entry that lapses by its TTL states nothing; the RTC admission no
  longer reads it, and a write that restores it at the same revision and
  session count states nothing either.
- A disconnect or logout leaves the cache as it is and states nothing; the next
  connect replaces the whole cache and states nothing for the groups it held.

So the last `held` event does not prove the group is still readable.

The topic is published only on a connection whose configuration yields
connection defaults (an application scope or an RTC capture mode): the ports
reach the SDK through them, so any other connection states nothing.

The event is emitted after the cache write, so it never precedes the state it
names. It may arrive after later writes: delivery of a change waits for the
previous change's adoption. An event is a floor ("the cache holds at least this
revision, until a removal, a lapse or the next connect"), not the current state. A sink that throws is
logged and changes no adoption.

The topic carries about one event per applied change per page; it grows with
the room's writes, not with the messages a cell sends. The bridged event carries
no connection, actor or lane context, so a consumer keys it by page; a reloaded
page starts with an empty cache and states `held` afresh.

## Lane Cell Settle

The applied-revision event is the witness of the ALM conformance lane's cell settle. A cell starts
its body from a settled room: the server holds no queued replan and describes one layout, and every
page has applied the room's head. The settle exists only when recipe creation is given
`cellSettle: { kind: 'barriered', rtcReplacedLayoutOverlapMs }` (`AlmCellBarrieredSettle` in
`conformance/alm/alm-conformance-scenario-definition.ts`). The lane spec passes it; the overlap is
required there, so a barriered settle cannot be described without it. The hosted
combiner and every other caller leave it absent, so their recipes carry no settle barrier, poll or
head read.

A settle role is every role of the cell except the same-context `successor`, which connects as a
step of the cell, after the lease of the owner page lapsed, and carries no barrier. The `receiver`
creates the room and owns it. A settled role runs this, in order:

1. Its prologue: ensure the room, join, connect.
2. The `connected` barrier. Every settle role has connected, so every settle role is a member.
3. The `receiver` only: the cell's start state (below), then the formation poll.
4. The `formation-settled` barrier.
5. Every settle role: its own head read and the wait for its page to have applied that head. In a
   cell that reshapes its room (below), then its poll until its page's accepted layout is the one
   that head read names or one that replaced it, then its wait for the replaced layout's forwarding
   window.
6. Its arming run: the leading run of its body that is `fault.inject` commands and cue
   subscriptions. A role arms its faults here, so no role's first send meets an unarmed recipient.
   The `sender` is the exception for faults: its storage baseline follows its leading cue
   subscriptions, so its leading `fault.inject` commands run after `armed`, before its first send.
7. The `armed` barrier, then the rest of the body.

The three barriers are the ordinary `barrier` command. A barrier id is
`<cellPrefix>-<phase>` and a role's command id `<cellPrefix>-<role>-<phase>`, with
`cellPrefix` = `alm-<carrier>-<scenarioKey>`. The barrier names the settle roles as participants. Its
timeout is the longest sum of the other roles' command timeouts since the barrier before it, plus `RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS`. The lane registers the
participants as one distributed run per family, started with `startMode: 'manual'` and one trivial `health` root per
role and its own barrier disabled. A same-context family registers one per cell, naming the cell's
current owner page as `sender`. Because the roots are trivial, a barrier reports `participant-failed`
only from a root's own result: a role whose recipe fails before a barrier leaves the others to the
barrier's `timed-out`.

**The formation poll** (`formation-poll`, the `receiver` only) starts attempts for
`CONNECT_READINESS_TIMEOUT_MS` (30 s), 250 ms after each failed one, and its deadline adds one
attempt's two reads (10 s), so the last attempt started inside the 30 s completes. Each attempt reads
`GET …/groups/{groupId}/formation` and then `GET …/groups/{groupId}` under the `receiver`'s session,
and the first attempt in which every fact holds ends the poll:

- `pending` of the formation read equals `null`;
- `layoutStale` of the formation read equals `false`;
- `causalRevision.groupRevision` and `causalRevision.presenceRevision` of the formation read equal
  the same fields of the group read's `causalRevision`;
- `group.activationStatus.formationEpoch` equals `group.formationEpoch`;
- for each of `groupRevision`, `presenceRevision`, `version` and `state`,
  `group.activationStatus.coverageBasisLayoutIdentity.<key>` equals
  `group.acceptedLayoutIdentity.<key>`.

An equality fact passes only when both paths exist. A room with no activation status or no accepted
layout therefore never settles: the poll starts attempts for 30 s and ends without success. The view's
`condition` is not read: it falls back to a derived band when the stored status is not current. The poll compares each identity key on its own, so key order cannot matter.

**The head read and the applied-revision floor.** The barrier carries no data, so each settle role
reads the room's head itself after `formation-settled`: `GET …/groups/{groupId}` under its own
session, whose `causalRevision` is at or past the `receiver`'s accepted read. It then waits for the
`rallar.browser.group_state.applied` event of its own page with `data.change` `held`, the cell's
`groupRef`, and `data.groupRevision` and `data.presenceRevision` at or above the read's two
revisions. The wait reads the page's whole history (`metadata.historyFrom: 'page'`, below), for
30 s. In a room no earlier cell used (a room per cell, a cell's own room or a fresh shared room) no
earlier cell left a `held` event of the room. In a room the family shares, a connect writes the page's presence session, but `presenceRevision` advances only when the
room's presence-summary work runs, so the floor can equal the revisions of an earlier cell's last
`held` event, which then matches even when the page's cache dropped the room since; D647 lists that
window. A `removed` event never matches.

**The start state.** A cell that grants its topic declares `startGrants` for every principal of its
roles. For each principal the `receiver` writes a revoke of `subscribe` together with every
permission the principal must not hold (the revoke also deletes the principal's subscription rows),
then, when the principal holds any permission, a grant of what it holds. A write that changes
nothing costs no revision. In a settled cell each write is one `POST
…/publication-grants/{principal}/{revoke|grant}/requests/{requestId}`, sent after `connected`, when
every grantee is a member. It accepts only status 200 and is not retried: a failed start write fails the receiver's recipe at once. In an unsettled cell, and for a grant that is a step of a cell's body, the write
is polled instead: it repeats every 250 ms for up to 90 s (`SUBSCRIPTION_PHASE_MS`) until one
attempt answers 200, because a grantee that has not joined yet is refused `member-not-active`.

**The reshape.** A cell whose definition declares `roomTopology: 'reshaped'` ends its start state
with the `receiver`'s `PUT …/topology/config/requests/{requestId}` of `{ topologyKind: 'tree',
degreeLimit: 2, meshParamK: 1 }` (`topology-tree`), after any start grants. The formation poll then
runs on the reshaped room, so it ends only once the server accepted the tree and holds the room
settled on it, and every settle role's head read follows. After its applied-revision wait each settle
role runs `reshape-in-force`: it reads its page's `health` every 250 ms for up to 90 s
(`SUBSCRIPTION_PHASE_MS`) until `groupRevision`, `presenceRevision` and `version` of
`rallar.formation.accepted.identity` are each at or after (`gte` with a `comparisonSource`), and its
`state` equals, the same key of the `acceptedLayoutIdentity` its own head read returned. That read
follows `formation-settled`, so it names the layout the server settled on after this cell's reshape,
which matches the path's config and so is its tree. A re-plan after the head read, an RTT re-plan or
a presence change, replaces that layout with one whose revisions and `version` are each at or after
its own, so the page passes on it too; a tree an earlier reshaped cell of the family room left
accepted on a page is not at or after on every ordered key (it has a lower `groupRevision` or
`version`) and does not pass. One fact per key keeps an attempt to five
commands, so 360 attempts stay inside the runtime's 2 000-command loop limit. So every page holds
this reshape's layout, or one that replaced it, before `armed`. A sender still forwards over the layout a promotion
replaced for the first half of the overlap the server states (`rtcReplacedLayoutOverlapMs` in
`/api/config`, 15 000 ms by default; `computeReplacedLayoutForwardingMs`), and no page states when
that window ends. So each settle role then runs `replaced-layout-forwarding`, an absence wait as
long as that half (7 500 ms by default, 0 when the server states 0). The lane reads the overlap from
`/api/config` with the browser's own decoder before it creates its cells and passes it as the
settle's `rtcReplacedLayoutOverlapMs`. So no role's
body sends on a layout the reshape replaced, unless a page of the room still lacked a connection of the new one 4 s after
it and asked for the old one (D1439); the lane does not wait for that. The cell's own body resets the config at its end. In an unsettled cell the reshape leads
the `receiver`'s body after its cue subscription, as the start grants do, and no page polls its
overlay or waits out the forwarding window: nothing orders its first send after every page accepted
the reshaped layout, so its relay and ordering claims hold only by timing. No runner runs one: the
hosted manifests withhold `receipted-relay-path` and create no granted relay cell, and the lane
plans from unsettled cells but runs barriered ones.

**The mid-cell re-settle.** The start settle orders a cell's first sends; a body that changes the
room itself needs the same order at that point. A group write (an appointment, a grant), a
reconnect, product-socket reopen or reload, or a page's departure lands on one page first, and that
page's next send names its own held `groupRevision` as the frame's floor. Over RTC a page whose snapshot
is behind that floor refuses the frame `not-yet-in-sync` and admits it only after its refresh
(maintainer decision 8, 2026-11-27): no cell's claim may rest on that refresh. A definition
therefore declares `resettles` (`AlmCellResettle` in `alm-conformance-scenario-definition.ts`),
each a `name`, a `change` and, per role, the step its arrival follows: the change itself, or the
poll that proves it, for the role that makes it, and the step the change waits for for another
role; a role it names nothing for arrives right after its previous barrier. A `change` is
`replan` when it changes an input of the room's RTC plan (its input fingerprint: the active
sessions, which a reconnect, reopen, reload or departure changes, and the leader, which an
appointment changes) and `write` otherwise (a grant). A re-settle may name one `departed` role:
the page that left the room with the change, such as a sibling whose product socket closed, which
applies nothing the room moves on to. It meets at none of the re-settle's barriers and runs none
of its commands, and the barriers' participants and timeouts are the other settle roles' alone; recipe creation throws when the departed role is not a settle role of the cell, is
the `receiver`, or names an arrival step. In a barriered cell (`toAlmCellResettledRest`) every
settle role then meets at `<name>-changed`; after a `replan` the `receiver` runs the formation poll
(`<name>-formation-poll`, as above) and every role meets at `<name>-settled`; every page reads the
room's head (`<name>-head-read`) and waits until it applied it (`<name>-head-applied`, the floor
wait above). A page that kept its document reads its own cell's history there: its prologue opened the
mark before the change, and its page still holds earlier cells' events. A page the cell reloaded reads
its whole history (`metadata.historyFrom: 'page'`), which holds nothing older than the reload: it can
apply the head before its reconnect's first event, which opens the mark. Every role then meets at
`<name>-applied` and only then runs its next step.

The changing role arrives only once the server's snapshot holds its change, so the formation poll
judges the room the change left and every head read after it is at or past the change, never the
head the start settle's wait already matched. A write's command returns once its AppInbox entry
committed, and an appointment or a grant advances the group's revision in that commit. A lane
connect, a reload's restored reconnect included, joins the cell's room and returns only once the
room's snapshot lists the page's new presence (`readConfirmedRoomArrival`): a presence commits
before its summary, which is what advances `presenceRevision` and mints the re-plan. A product
socket's reopen re-asserts the presence only after it returned, so its role first polls until the
room's snapshot names the new socket's generation. A departure re-settle's remaining producers
arrive once a poll of the room's snapshot no longer names the departed page's session, read from
the sender of that page's leaving cue, which every page acknowledged before the socket closed. A
subscription writes its row and no revision of the room.

Each barrier's timeout is the longest sum of the other roles' command timeouts since the barrier
before it, plus `RALLAR_BLACK_BOX_BARRIER_RESOLUTION_GRACE_MS`, as for the start settle. Every
command the re-settle adds carries `metadata.cellSettle: 'lane'`, so a role's authored commands and
the hosted combined recipe, which is created without a settle, leave all of it out. Names are the
cell's own: recipe creation throws when a re-settle's barrier or command id is one the role's
recipe already holds, its start settle's (`formation` makes `formation-settled`), its body's (a
`reentered` re-settle would make `subscription-ordered-reconnect`'s `reentered-head-read`) or
another re-settle's. `computeAlmCellResettleBudgetMs` is the longest
a re-settle holds the role that arrives last at `<name>-changed`. Recipe creation adds it, once per
re-settle, to the run budget of every role recipe of a barriered cell
(`computeAlmCellResettlesBudgetMs`), a departed role's included: its recipe can go on after its
departure, as a sibling whose socket reopens does, and then waits through the re-settle too. A cell whose timing must outlast the re-settle adds it too:
`edge-order-reload` lengthens its held send's lifetime by it, and with it every role's run budget,
whether or not the cell re-settles; and `subscription-revoke-disconnected` its sibling's `rows-revoked` phase by
the `left` re-settle's budget and the leave's proof.

**The two wait selectors.** Both are fields of a wait's `match`:

- `sinceCommandIdPrefix` is the cell's history mark. Every wait of a cell's body or continuation
  that names no start of its own carries the role's own command prefix, so it reads only events of
  its own cell. The mark opens at the first event on the page whose `commandId` starts with that
  prefix; that event can come before the command's result. If no event of the prefix exists yet, it opens at the next event recorded. A wait that names its own start must name
  a command of its own cell, or recipe creation throws. A wait for a fact of something that outlives
  a cell carries `metadata.historyFrom: 'page'` and keeps the page's whole history: the head wait
  above, the same wait of a re-settle on a page its cell reloaded, a store's recovery that a fresh
  document reports during its first connect, and
  `server-ordered-entry`'s `entered` with `priorSeq` 0 on the sender principal's track. A page states
  `entered` when a connect opens a new connection, at its first recorded copy on the track, since that
  connection's volatile inbound lane holds no position (`createBrowserALVolatileInboundRuntimeStores`;
  a lane connect that re-uses the open connection states none), but its prior is the WS server's last-sent
  sequence to the session (`ordering.priorSeqByRecipient`, keyed by session id). A `close` command
  does not log out, and the next connect restores the same session, so only the session's first
  entry carries prior 0. So with a room per family, a room of its own or closed connections alike,
  an earlier cell's entry satisfies the wait, and it does not show that the cell's own connects
  produced one. Once the runtime evicted any
  event, a wait with a prefix ends `RALLAR_BLACK_BOX_HISTORY_UNAVAILABLE`, since the first event of
  the command is no longer provable.
- `payloadMinimums` maps payload paths to floors. A floor is a finite number or exactly one
  `{resultCache.<commandId>.<path>}` reference to a number an earlier command returned. The event
  matches only when every path holds a number at or above its floor. A text that is not exactly one
  reference, or a reference that names no number, ends the wait `invalid`.

**The assert comparison.** `assert` with `operator: 'equals'` names exactly one of `expected` and
`comparisonSource`; control validation rejects both and neither. With
`comparisonSource` it passes only when both paths exist and hold the same JSON value, compared as
JSON text, so object key order matters. `assert` with `operator: 'gte'` and a `comparisonSource`
passes only when both paths hold numbers and the source's is at or after the compared one.
[schema-and-capabilities.md](./schema-and-capabilities.md) owns the operator list.

## State Read Diagnostics

The browser's `BrowserStateReadDiagnosticEvent`
(`packages/shared-web/browser/state-read/diagnostics.ts`) reaches the harness
through the process-wide `setBrowserStateReadDiagnosticsSink`. The harness
installs its sink when it configures an idle connection and clears it when the
runtime closes, and publishes each event on `rallar.browser.state-read`; the
event's `data` is the event itself:

- `name`: always `rallar.browser.state-read`
- `feature`: `client` or `group`
- `operation`: `point`, `heartbeat`, `collection`, `topology-read-through`,
  `reopen-resync` or `delta-apply`
- `result`: `found`, `not-found`, `error`, `removed`, `preserved`, `adopted`,
  `applied`, `no-op`, `gap-pull`, `no-overlay`, `revision-conflict`,
  `read-failed`, `resynced` or `stale-generation`
- `source`: the read's `StateSnapshotReadSource`, when the operation has one
- `durationMs`: how long the read or application took

The type is the authority for the members; the harness adds nothing to the
event. The bridged event carries no connection, actor or lane context, so a
consumer keys it by page. A page that never closes its runtime leaves its sink
installed; a second runtime in the same process replaces it, and the first
runtime's close then clears the sink the second installed (the close clears it
unconditionally, `black-box-rallar-close-operation.ts`), so in a realm with two
runtimes the survivor records no state reads. No production realm holds two:
one runtime per window or page.

## Outbound Admission Diagnostics

`rallar.browser.alm.outbound_diagnostics` carries one AL outbound runtime
diagnostics event per emission, recorded the moment the outbound runtime calls
the sink — independent of any connection, so it observes admission work for
every session the page opens. The event's `data` is the event itself:

- `kind`: `commit-phases`, `effect-drain-started`, `effect-drain`, `readiness-probe`, `control-admission`,
  `relay-forward-not-enqueued`, `late-child-left-out`, `receipt-confirmation`, `congestion`, `rtc-ack-submission`,
  `rtc-handoff-refusal`, `rtc-queued-bytes-high-water`, `track-index-end`, `message-end-stored`,
  `held-send-expired`, `resumed-send-outcome`, `resumed-send-refused`, `publication-staging` or `publication-opportunity` (the last two are described under
  **Publication stage diagnostics** below). `track-index-end` is the WS server's: the
  index end of a tracked row that ended unrecorded answered other than `deleted`. It
  carries `msgId`, `trackKey`, `seq` and `outcome` — `absent`, `other-message`,
  `conflict` (reported once, not retried) or `failed` (the end threw) — and no payload;
  the row keeps the outcome it had. `message-end-stored` is a cancel's or a hand-over's
  end of one message, stated once it is stored in the durable lane. It carries `msgId`,
  `endedReason` (`cancelled` or `handed-over`) and `landing` — `committed` (its own
  commit marked the stored row ended, completed the retained admission, or, for a
  hand-over of a row an earlier end already marked, deleted that row's receipt) or
  `retained` (the `end-message` row it retained is pending, due before every other row,
  so any later batch ends the message before it claims a copy; an earlier row a run
  already settled is not written again and states nothing) — and no payload. An end that found
  nothing to end states nothing: every carrier's owner of the page ends a cancelled
  message, whether it held it or not, so only the holder states it. A memory pair's
  end (the volatile or checkpoint lane) does not outlive the page and states nothing.
  A retained end's later run states `committed` once it lands, and nothing when it finds
  the row already ended or gone with no admission to complete (as when a replay that
  `runAdmissionUnlessEnding` skipped never stored it); a run that conflicts states
  nothing. "The durable lane" is the lane the runtime composes as durable, IndexedDB in
  the browser; a runtime composed without stores gets a memory-backed durable lane, which
  states the event for an end that does not outlive the runtime. `held-send-expired` is a
  browser lane's statement that a send it released held (`not-ready`) or for a retry reached the
  message deadline: before the lane claimed it again, so the lane stated it `expired` from memory
  (an expired row is never claimed), or during the attempt of its next claim, which stated it
  `expired` itself or its admission answered the `expired` verdict, or during an attempt whose claim
  found the row past the deadline and ended it before decoding it, after which the lane stated it
  `expired` from memory. It is written once per message, except that a copy the lane never held,
  released after the statement, writes it a second time. It carries `lane`, `msgId`, `effectKind`
  (`send-prepared`, `admit-message` or `dequeue-message`) and `deadlineAtMs`, then the trace pair,
  and no payload. A message the page cancelled or handed over states none, and the WS server's lane
  never states it. The lane knows only its own page's cancel and hand-over, so a message superseded,
  cancelled from another tab, or completed by its receipt while a copy was still held can be stated
  too. `resumed-send-outcome` is the browser's end of an `rtc-with-ws-fallback` send a reload resumed
  (P4): the page that owns the session's durable work watches each such RTC leg its store still holds,
  hands it to WS as it does a live one, and states the terminal state its delivery lifecycle reached,
  since no caller holds a handle for it. It carries `msgId`, `state` (a delivery state: `acknowledged`,
  `expired`, `failed`, `unobservable` and the other terminal ones) and `atMs`, then the trace pair, and no
  payload. A send the page already observes through its own handle states none. `resumed-send-refused` is a
  stored row that page's listing of its resumed sends refused as a corrupt record of its own message, such as a row
  another build wrote (upgrade skew): the row is skipped and every other row is still listed and handed over. It
  carries `key` (the refused row's store key), `reason` (the decoder's message) and `atMs`, and no msgId, trace
  pair or payload: a row that does not decode names no message it can be trusted for
- `durationMs`: how long that phase took, on every kind but `commit-phases`, `effect-drain-started`,
  `relay-forward-not-enqueued`, `late-child-left-out`, `receipt-confirmation`, `congestion`, the three `rtc-*` kinds, `track-index-end`, `message-end-stored`, `held-send-expired`, `resumed-send-outcome`, `resumed-send-refused` and the two
  `publication-*` kinds, which are outcomes, not phases: `commit-phases` splits its own into the two halves
  below. `control-admission` is a verdict, not a phase, and states its own `durationMs` after its trace (below). On
  `readiness-probe` it is not a phase of a commit at all but what that owner's
  storage read cost
- `origin`: which call path asked for the commit — `send` for a caller's own
  `enqueueIfAbsent`, `drain` for the work batch's pending-admission and
  dequeue commits, `repair` for retransmission. It is on `commit-phases`, so a
  slow commit is charged to the work behind it rather than guessed at from a
  duration
- `traceId` then `corrId` close every message-scoped kind: `commit-phases`,
  `control-admission` (after a receipt's `phase`, a NACK's or a repair's fields, any proof refusal, and `admission`
  with any `run`),
  `relay-forward-not-enqueued`,
  `late-child-left-out`,
  `receipt-confirmation`,
  `congestion`, `rtc-ack-submission`, `track-index-end`, `held-send-expired` and `resumed-send-outcome`. `publication-staging` is the one
  message-scoped kind without the pair: it carries the value's `traceId` before
  `atMs` and no `corrId`, and `publication-opportunity` names no message.
  `traceId` is the message's envelope
  trace (`id.traceId`) and `corrId` its correlation (`actions.corrId`, or its
  own `msgId` when it carries none): the same identity the server's rows and
  the browser's send handle name. On `control-admission`,
  `receipt-confirmation` and `rtc-ack-submission` the pair is the control's
  own, and a control travels under the trace of the message it answers. The
  batch-scoped kinds (`effect-drain-started`, `effect-drain`, `readiness-probe`,
  `rtc-handoff-refusal` and `rtc-queued-bytes-high-water`) carry neither, nor does
  `message-end-stored`, which the end states from its msgId alone.
  Because the pair is appended after every other field (only `control-admission` states its cost, and a gap NACK's missing sequences, after it), a wait
  that matches earlier fields in their emitted order still matches; match the trace itself
  with a `payloadFields` entry on `data.traceId`, not a `contains` across it:

  ```json
  {
    "kind": "commit-phases",
    "lane": "durable",
    "senderId": "peer-a",
    "msgId": "msg-1",
    "typeId": "chat.message.v1",
    "origin": "send",
    "readDurationMs": 1,
    "readOperationCount": 9,
    "commitDurationMs": 2,
    "commitOutcome": "committed",
    "commitAttemptCount": 1,
    "traceId": "trace-1",
    "corrId": "msg-1"
  }
  ```
- the phase's own identity fields: `workerId`, `claimedCount`, `completedCount`, `rescheduledCount` and `rejectedCount`
  for `effect-drain`
- `effect-drain-started` states a drain once its selection is reserved, before its first claim runs: `lane`,
  `workerId`, `startedAtMs` (the run loop's start, the same `startedAtMs` its `effect-drain` states) and
  `claimedCount` (the claims its selection reserved). Every start is followed by exactly one `effect-drain` with the
  same `workerId` and `startedAtMs`, so a start with no end is a drain still running, and the time between a start and
  its end is how long that batch held the lane. A batch that disposal stopped before its selection, or whose selection
  threw, states neither
- the outbound `effect-drain` also carries three of the inbound one's phases
  below, `claimDurationMs`, `runDurationMs` and `releaseDurationMs`, then
  `lostClaimCount`, `lapseReleasedCount`, and its `startedAtMs`. `lostClaimCount` is the claims the
  work loop's renewals found lost (taken over, ended or expired) since the drain it last stated, a claim
  retained after its batch among them: each released nothing, and its outcome is
  in none of the counts. `lapseReleasedCount` is the finished claims whose release, written by those
  renewals where they would have lapsed, the store answered since that drain (D1138): each keeps its outcome and is in
  its count too. A release the store rejected or has not answered is not in it; one it refused because the row was
  taken over is, since the store does not say so. The ALM lane's `ALM observation` line prints their sum as
  `lapseReleases`. The inbound `effect-drain` carries neither. It has no `selectionDurationMs` or `queueWaitMs`: the outbound
  owner reserves straight from the queue, so it reads no page and sees no row's
  due time. Then `claims`, one `{ payloadKind, effectId, expedited, run,
  durationMs, outcome, retryReason, thrownMessage, commitConflicts, readyAtMs }` for each run of a claim whose row's work
  decoded, in the order the runs settled, a run that threw among them. `effectId` is the claimed row's effect. `expedited` is true
  for a row `expedite()` claimed ahead of the batch's remaining claims (a parked
  control's replay), and `run` counts that claim's runs in the batch from 1: a
  replay the batch runs again appears once per run, up to three times (a bound
  on expedited rows only), with `run` 2 and 3 for its re-runs, so `claims` can be longer than `claimedCount`
  by exactly the entries whose `run` exceeds 1. A claim the batch took from its
  page states `expedited: false` and `run: 1`, then `run` 2 and on for each time its
  `not-ready` answer fell due and it ran again inside the batch (D1146), which can
  be more than three. `payloadKind` is the
  effect the row held (`admit-message`, `dequeue-message`, `admit-control`, `send-prepared`,
  `ack-timeout`, `first-hop-timeout`, `repair-hint` or `nack-retry`) and
  `durationMs` what running it cost the batch, from the moment the batch awaited
  it to its settlement. A send whose carrier queued the bytes settles there, so
  its carrier's later settlement is not in it. The dequeued rows of one selection
  start together, so each of theirs runs from the group's start. A drain that
  takes seconds therefore names the claim that took them; `claims` is not an
  identity, and an `admit-control` among them is the replay of a control a
  `control-admission` read `pending-control` for. Each entry also states
  `startedAtMs`, between `run` and `durationMs`: when the batch began awaiting
  that run, so a run's wait behind the claims before it is its `startedAtMs`
  less the drain's own
- after `durationMs` each claim entry states what the run answered and why it did not complete. `outcome` is the
  work loop's status for it: `completed`, `completed-with-succession`, `retained` (a send its carrier queued),
  `retry`, `not-ready` or `non-retryable`, and for a run that threw, the status the loop makes of the throw (`retry`,
  or `non-retryable` for a corrupt row or a refusal). `retryReason` says why a `retry` or `not-ready` run did not
  complete, and is `none` for every other outcome: `conflict` (it threw `RetryableConflictError`: a commit of it lost
  a fence), `storage-unavailable` (its store failed), `awaiting-authority` (its planner threw not-ready: authority is
  not established yet), `not-ready` (it answered `not-ready`: a send its carrier could not take, whose
  `attempt-settled` settlement under the attempt id `effectId` names the carrier's reason, or a held row: a dequeued
  row's hold, an admission an end waits for), `retry` (it answered `retry`: a send its carrier failed, or a parked
  control whose replay parked again) or `error` (it threw anything else). `thrownMessage` is the thrown error's
  message, `none` for a run that threw nothing; a `conflict` run's message names the commit that lost (`Outbound
  repair follow-up hint commit conflict`, `Outbound ack timeout commit conflict`, `Outbound first-hop wait commit
  conflict`, `Outbound message end commit conflict`, ...).
  `commitConflicts` lists the conditional writes of the lane's store that lost while the run ran, each
  `{ write, fence, count }`, and is empty when none did. `write` is `bundle` (a `commitBundle`: dispatch, repair, the
  repair-hint follow-up, the ACK window, the first-hop wait, a message end, a receipt or an ordering report),
  or `control-admission` (a peer control's admission, which retries in the call, with the not-yet-in-sync retry a NACK
  commits beside it). `fence` is the fence that decided the loss: `sender-version` (the sender's version row),
  `message-version` (the message's own version, and for a control its owner too), `pending-admission` (a retained
  admission that changed), `observed-work` (a work row the write observed that moved), `guarded-row` (a guarded or
  identity row), `canonical-fact` (a canonical message or identity fact the commit re-read inside its write had
  moved since its read), `shared-write` (two bundles of one group writing one row) or `backend`. `backend` means the
  fence is unknown, never that no sender fence lost: it is a conflict the store's own checks did not name, such as
  the IndexedDB or in-memory backend's own commit-time conflict, which on the durable lane can hide a sender version
  that moved. The counts are the store-wide delta over the run's window, not the run's own losses: any write of the
  store that lost while the run ran lands in it, so a dequeue group's sibling runs, which overlap, each count a loss in
  their shared window, and a control admitted in a turn beside the run counts in it too. Last, `readyAtMs` is when a
  `not-ready` run asked to run again (a carrier's retry, capped at the message's expiry; an open breaker's backoff; a
  deferred retained admission's or a planner's authority delay; an end's held admission), and `null` for every other
  outcome. A dequeued row the lane holds answers `retained`, not `not-ready`, so the lease or release that ends such a
  hold is not stated here. `readyAtMs` is the entry's last field
- after `claims` the outbound `effect-drain` states `expeditedCount`, the rows
  `expedite()` named that joined the batch after its selection (they count in
  `claimedCount` too), then `end`: `drained` for a batch that ran its claims
  out, `aborted` for one disposal cut short (its unstarted claims are released
  `not-ready`), or `failed` for one whose release flush, or a claim group's
  start, threw. Only a `drained` batch reports the store's first-batch recovery
  and the server's dequeue timing; the counts of the other two describe no rows
  they settled. Last, `commitConflicts` states every lost `bundle` and `control-admission` write of
  the lane's store since the store was built, in the claim entries' `{ write, fence, count }` shape and the order each
  pair first lost: the only count of losses outside any claim, such as the lost in-call attempts of a control
  admitted directly. Two conflicts are not counted: an ordering message end
  (`commitOrderingMessageEnd`), which `track-index-end` reports, and a pending-admission retention that lost, which
  reads the winning owner instead.
  Two drains of a lane differ by the losses between them. The inbound lanes relay drained batches only and state no
  start:

  ```json
  {
    "kind": "effect-drain",
    "lane": "durable",
    "workerId": "al-outbound:peer-a",
    "durationMs": 18400,
    "claimedCount": 3,
    "completedCount": 3,
    "rescheduledCount": 0,
    "rejectedCount": 0,
    "claimDurationMs": 6,
    "runDurationMs": 18200,
    "releaseDurationMs": 190,
    "lostClaimCount": 0,
    "lapseReleasedCount": 0,
    "startedAtMs": 1700000000006,
    "claims": [
      {
        "payloadKind": "send-prepared",
        "effectId": "e-1",
        "expedited": false,
        "run": 1,
        "startedAtMs": 1700000000006,
        "durationMs": 18100,
        "outcome": "completed",
        "retryReason": "none",
        "thrownMessage": "none",
        "commitConflicts": [],
        "readyAtMs": null
      },
      {
        "payloadKind": "admit-control",
        "effectId": "e-2",
        "expedited": true,
        "run": 1,
        "startedAtMs": 1700000018106,
        "durationMs": 60,
        "outcome": "retry",
        "retryReason": "retry",
        "thrownMessage": "none",
        "commitConflicts": [
          { "write": "control-admission", "fence": "message-version", "count": 3 }
        ],
        "readyAtMs": null
      },
      {
        "payloadKind": "send-prepared",
        "effectId": "e-3",
        "expedited": false,
        "run": 1,
        "startedAtMs": 1700000018166,
        "durationMs": 40,
        "outcome": "completed",
        "retryReason": "none",
        "thrownMessage": "none",
        "commitConflicts": [],
        "readyAtMs": null
      }
    ],
    "expeditedCount": 1,
    "end": "drained",
    "commitConflicts": [{ "write": "control-admission", "fence": "message-version", "count": 6 }]
  }
  ```
- `commit-phases` also carries `msgId` and `typeId`, so one message
  can be followed from the commit that admitted it to the drain that sent it, and
  a lane's commits can be counted apart from the rest. An RTC signal has none: it
  is written to the socket at once, and `rallar.browser.rtc.signaling_diagnostics`
  records it (`signal-transport`, `disposition: 'admission'`)
- `commit-phases` splits one commit in two: `readDurationMs` and
  `readOperationCount` for the admission read chain.
  `readDurationMs` covers the whole decision read (`readOutgoingMessage` plus
  the pending-admission probe and the decision; for a single send also the
  effect rows and the canonical pair its commit fences, read in the same
  session). `readOperationCount` counts only the admission reads that go
  through `ALOutboundAdmissionReads` (its private `readValue`, behind every
  named read such as `readOrderingMessageId`, and `readQueueItem`); the
  work-store rows the session reads (the effect rows and the canonical pair)
  are timed but not counted. Then come
  `commitDurationMs` and `commitOutcome` for the write transaction —
  `committed`, `conflict`, `expired`, or `not-attempted` when the admission
  settled before opening one. No queue or lock orders a sender's commits, so a
  write can lose a fence it took to another commit: its message's version, or
  its sender's, which a dispatch takes only when its decision read rows its
  sender's messages share; the commit then reads, decides and writes again, and `commitAttemptCount` counts
  the write transactions it opened: one per attempt, at most three, and one more
  when a send lost every attempt and retained its request (`commitOutcome` is
  then the retention's). The read fields and `commitDurationMs` sum over every
  attempt
- `readOperationCount` counts read **operations**, not transactions: several
  keys read from one storage transaction are several operations. It is also an
  upper bound rather than an exact per-call count, because the commit samples a
  store-level counter before and after its own chain and reports the window
  delta — a concurrent commit on the same store (another sender, or the same
  sender's drain) lands in that window and is counted too

- `congestion` carries `carrier`, `cause`, `action` (`drop`, `defer` or
  `hand-over`), `priority`, `msgId` and `atMs`, the runtime clock's reading at
  the decision: the same clock stamps the delivery settlements, so a `defer`
  and the settlement of its attempt give a congestion episode's duration
  (`stats.rallar.alm.congestionEpisodes`)

- `rtc-handoff-refusal` carries `reason` (`rate-limited` or `circuit-open`) and
  `messageCount`: one event for each hand-off of the page's own sends or
  controls that the RTC carrier's per-session rate limiter or open circuit
  breaker refused before admission. `rtc-queued-bytes-high-water` carries
  `queuedBytes`: one event each time a submission reads an RTC data channel
  holding more queued bytes than any earlier submission of that connection, so
  the peak is observable without one event per send. The harness counts both
  into `stats.rallar.congestion` whatever `almDiagnostics` says

- `commit-phases`, `effect-drain` and `readiness-probe` carry `lane`: `durable`
  when the owner runs over the IndexedDB pair, `volatile` when it runs over the
  session's memory pair (a `…/volatile` worker id). The WS server's single-lane
  runtime is always `durable`. The observation's runner regime reads the
  `durable` lane only (R-S3a-15)
- `readiness-probe` carries `workerId`, `cause`, `readyAtMs` and `durationMs`:
  one event for every storage read an owner spends deciding whether it has work,
  which is the read the page's `work-page` counter charges.
  `cause` is why the owner had no remembered answer to give -- `own-commit`,
  `batch` and `retained-release` are this owner's own progress (a commit
  another browser tab of the session announced reaches the owning tab's lane
  as that lane's own commit, so it reads `own-commit` there), `external-wake`
  is the announcement another writer made to every owner on the engine,
  `age-bound` is the memory reaching `AL_WORK_READINESS_MEMORY_MS`, and
  `no-memory` is an owner with no answer that has not probed yet, or whose last
  probe failed after taking the cause it owed; an aged answer survives a failed
  probe, so the probe after it reports `age-bound` again.
  The first of these since the last probe names the next one. A commit sets its
  owner's answer aside, and the batch the commit runs restores it when the
  commit described the rows it wrote (an undescribed commit, such as a control
  admission or an inbound one, never restores); that batch claimed fewer than a
  page, rejected nothing, completed every claim, among them a claim of every row
  the commit wrote; no external wake, retained release or further commit reached
  the owner since the commit, and no claim of the batch could write work rows of
  its own (a send attempt writes none, and a dequeue's dispatch goes through the
  owner's own commit, so a dequeue that writes nothing still restores); the
  answer was neither due nor aged out when the batch started; and every row the
  commit wrote was due by then. A plain send therefore reports no probe after
  its `effect-drain`. `readyAtMs` is the answer: an epoch-ms time work is next
  due, or `none` for no work at all. `durationMs` is what that read cost, and
  this is where it is charged: an owner whose probe answers "due now" holds the
  page for the batch that follows, which reads none of its own. A probe is not a
  batch, so it is outside the empty-batch suppression the drains carry. The
  inbound rotation reports none: its probe walks the rotation on every engine
  pass by construction, and relaying one event per pass costs more in this
  harness than the answer is worth (see **Inbound Admission Diagnostics** below). The ALM
  observation artifact reads this bullet's `age-bound` probes as the page's
  storage-queue regime (`pageRegime`, `alm-observation-artifact.md`)

- `control-admission` carries `msgId`, `typeId`, `targetMsgId`, `outcome`,
  `reason`, for a receipt `phase` (below), and for a NACK, in this order,
  `nackReason`, the NACK's own reason; `nackOrderingKey`, the track key a gap
  NACK names (absent when the NACK names none); `nackGapRequestNumber`, which
  request for its sequences a gap NACK is, 1 for the report an arrival causes
  and one more for each renewal (present exactly when the NACK carries one, a
  gap NACK's); `nackLogicalRecipientPeerId`, the recipient the NACK speaks for;
  and `nackFromPeerId`, the peer that sent it, the recipient itself or the relay
  that forwarded it (both present on every NACK, and on no other control); and
  for a repair, where a NACK's fields go, `repairGapRequestNumber`, the number
  of the gap NACK the repair travels with (present exactly when the repair
  carries one, a `missing-seq` request's), and `repairFromPeerId`, the peer
  that asked for it (present on every repair and on no other control: a repair
  names no recipient it speaks for, so its requester is the peer to join it
  on): one event for every inbound ACK, NACK,
  repair or receipt control the outbound owner decides, recorded when it decides
  it. Every carrier discards that verdict: when captured, the inbound topic's
  `admission-outcome` for the same control reads `not-handled`/`control`
  whatever the outbound owner answered, so it does not report that outbound
  verdict. `msgId` is the control's own id, the join key when both events are
  present, and `targetMsgId` is the sent message it answers. `outcome` is
  `committed`, `pending-control` (a conflict retained as `admit-control` work,
  which the outbound drain replays: a batch running when it was retained claims
  it before its next claim, so it waits behind the claim in flight and no more,
  and runs it again at once while its replay conflicts, three runs in all),
  `rejected`, `duplicate` (every issue of
  the refusal is a repeat: `AL control was already admitted`,
  `AL acknowledgement confirms a peer the receipt already counted`), or
  `not-handled` (the control's
  repair authority failed, or a NACK the origin leaves to its hop: the WS
  server's advisory `not-yet-in-sync` NACK on a room send, which the server
  retains and delivers itself once its room meets the floor). `reason` is the
  refusal's reasons for `rejected` and `duplicate`, every issue in the
  validator's order, joined by a semicolon and a space, or `none` for every
  other outcome — for an ACK whose
  receipt is gone it reads
  `AL acknowledgement sender has no pending outbound obligation`, and a
  duplicate control whose proof is also refused reads `rejected`, its proof
  refusal (`AL control proof is refused: <kind>`) after
  `AL control was already admitted`, so a wait that matches a proof refusal
  reads `proofRefusal` rather than the reason's start. Its bounded
  dimensions are `outcome`, `phase`, `nackReason` and `admission`;
  `nackOrderingKey`, `nackGapRequestNumber`, `repairGapRequestNumber`, `run`,
  `nackMissingFromSeq`, `nackMissingThroughSeq`, the peer ids, `targetMsgId` and the free-text `reason` are not. A gap NACK a relay forwarded reads `nackReason: gap` at the
  origin, like the recipient's own, since it is the recipient's own; it reads the
  relay as `nackFromPeerId`, so a gap request a relay carried is the one whose
  `nackFromPeerId` differs from its `nackLogicalRecipientPeerId`. A lane wait
  matches `"nackLogicalRecipientPeerId":"<peer>"` with `data.nackGapRequestNumber`
  as a `payloadMinimums` floor (`toGapRequestAdmissionWait`), since commits are not
  ordered across request numbers, and `"nackReason":"gap","nackOrderingKey":"<key>`
  still opens a gap NACK's fields. A `rejected` control whose receipt proof the origin
  refused also carries, straight after the NACK's fields, `proofRefusal`
  (`missing-proof`, `unknown-key`, `key-mismatch` or `invalid-signature`),
  `claimedRecipientPeerId` (the recipient the control speaks for) and
  `channelPeerId` (its `fromPeerId`, the peer it arrived from); every other
  event carries none of the three. A control the outbound drain replays reports
  the verdict its replay reaches under the same control id, so a control that
  read `pending-control` reads again, `committed`, `rejected` or `duplicate`, once per replay
  (a replay that conflicts again reads `pending-control` again); a replay past
  the control's deadline reports nothing. Every event then states how its
  admission ran, after any proof refusal and before the trace: `admission` is
  `direct` for the decision on the control's arrival, `expedited` for a replay
  of a parked control's `admit-control` row that `expedite()` claimed into the
  running batch, or `replay` for one a batch's own selection claimed; `run`,
  present exactly when `admission` is not `direct`, is which run of that claim
  the replay is, from 1, the same `run` its claim's `effect-drain` entry states.
  So a parked control's verdicts read `direct` with `pending-control`, then
  `expedited` with `run` 1, 2 and 3 while its replays in the running batch
  conflict, and `replay` with `run` 1 once a later batch claims its row. After
  the trace pair every event states what its admission cost: `durationMs`, from
  the admission's start to its verdict (the repair-authority read, every
  in-call attempt and any parking). A not-yet-in-sync NACK commits the retry
  it owes in its own admission commit, so `durationMs` includes it. Then, present exactly when `admission` is `direct`,
  `turnWaitMs`, how long the control waited from its arrival at its lane for the
  running batch's turn (`runInTurn`) before the admission started; a replay ran
  in a claim, which its `effect-drain` entry times. Last, present exactly when a
  NACK names missing sequences (a gap NACK's), `nackMissingFromSeq` and
  `nackMissingThroughSeq`, the lowest and the highest sequence it asks for; it may
  ask for several ranges, and the event does not state the sequences between
  them that it leaves out. Both are numbers, so a `payloadMinimums` floor reads
  them. A repair, which names its own ranges, states neither:
  `{"kind":"control-admission","msgId":"repair-1","typeId":"al.control.repair.v3","targetMsgId":"msg-1","outcome":"committed","reason":"none","repairGapRequestNumber":2,"repairFromPeerId":"peer-c","admission":"expedited","run":1,"traceId":"trace-1","corrId":"repair-1","durationMs":40}`. The event describes a received control
  decision and rides the page's batched diagnostics. Its presence does not
  guarantee a matching `admission-outcome`
- A WS server receipt (`al.control.receipt.v1`) is decided by the origin's
  receipt admission, not control admission, and states the same
  `control-admission` event: `msgId` is the receipt control's own id,
  `typeId` is `al.control.receipt.v1`, and `targetMsgId` is the sent message
  the receipt names. `outcome` is `committed` when the receipt moved the
  origin's receipt row, or `rejected` with its reasons — an `admitted` or
  `complete` receipt that moves nothing reads `AL receipt moves no receipt of
  its message` (a `timed-out` is committed), and one about a
  message the origin never sent reads `AL receipt names no retained outbound
  message of its origin`. It also carries the receipt's `phase` (`admitted`,
  `complete` or `timed-out`) straight after `reason`, followed only by
  `admission` (and a replay's `run`), the `traceId` and `corrId` every
  message-scoped kind carries, and the admission's cost. No other
  control has a phase, so the field is absent from every other
  `control-admission` event; it is optional only for that reason. Because the
  phase adds nothing before `reason` and follows it directly, a wait that
  matches `typeId`, `targetMsgId` and `outcome` in their emitted order still
  matches a receipt, and one that appends `"reason":"none","phase":"complete"`
  matches only the committed terminal receipt:
  `{"kind":"control-admission","msgId":"receipt-1","typeId":"al.control.receipt.v1","targetMsgId":"msg-1","outcome":"committed","reason":"none","phase":"complete","admission":"direct","traceId":"trace-1","corrId":"receipt-1","durationMs":3,"turnWaitMs":0}`. When its arrival also produces a captured inbound
  `admission-outcome`, that event carries the same `typeId`, carrier `ws` and
  `not-handled`/`control`, joined by `msgId`; a committed receipt is also
  the acknowledgement settlement on the send's handle (`messages.receipts`
  reads the logical recipients)
- `relay-forward-not-enqueued` carries `msgId`, `typeId`, `outcome` and `reason`
  (and `limit`, present exactly when a `capacity` refusal names the limit it
  passed): one event for a copy a relay forwarded, or retried to the child hops
  its row still waits on, whose enqueue the outbound runtime answered with
  anything but `admitted`, `duplicate` or `pending`. `outcome`
  is the enqueue verdict's kind (`skipped`, `unroutable`, `refused`,
  `deferred`, `superseded`, `expired`, `failed` or `storage-unavailable`) and
  `reason` its code (`planner-drop`, `no-route`, `congested`, ...; the storage
  cause for `storage-unavailable`; `none` where the verdict names none). It is
  stated by the relay's own page and never for the origin's own send, whose
  verdict is the send handle's. A browser proof counts a relay's `planner-drop`
  as events with `outcome` `skipped` and `reason` `planner-drop`. Nothing is
  retried or re-sent for it. A forward that is enqueued or already held states
  nothing, so the event is rare, not one per relayed frame. A forward that was
  retained as `pending` states it when its replay in the effect worker ends it:
  the verdict its commit reached, `refused` / `unauthorized` when the room
  authority it reads first refuses it, or `expired` / `none` when the replay
  finds its deadline passed. The worker knows the row is a relay's
  forward because its prepared copies keep the hop it arrived from. A replay
  that is deferred again states nothing, nor does a retained forward the work
  queue sweeps at its deadline before any replay reads it:
  `{"kind":"relay-forward-not-enqueued","msgId":"frame-1","typeId":"chat.message.v1","outcome":"skipped","reason":"planner-drop","traceId":"trace-1","corrId":"frame-1"}`
- `late-child-left-out` carries `msgId`, `typeId`, `childPeerId` and `limit`: a page sent its own frame, or
  forwarded another's, without that child, whose channel is closed, because it already keeps `limit` unsent copies for
  the child (128 over all streams, relayed and own; own sends can exceed it by up to 20). The page that left the child out states it. The other children get
  the frame. A relay's receipt does not wait for the child left out; the receipt of a page's own frame goes on expecting
  it, so a `hop` or `subtree` one ends `receipt-exhausted`. A
  newest-value frame is never left out, since a newer one replaces it:
  `{"kind":"late-child-left-out","msgId":"frame-1","typeId":"chat.message.v1","childPeerId":"peer-d","limit":128,"traceId":"trace-1","corrId":"frame-1"}`
- `receipt-confirmation` is a separate closed observation for each receipt
  admission attempt that reaches a validation decision or actual commit
  return, including rejected, conflicted and expired attempts. Read/commit
  exceptions remain with the existing storage-failure owner and produce no
  new confirmation observation or invented commit disposition. It leaves the
  `control-admission` event as it is, `phase` straight after `reason`. It
  carries the receipt control's `msgId`, `typeId` and
  `controlSenderId`, the decoded `targetMsgId` and `originPeerId`, exact
  `expectedRecipientPeerIds` and `confirmedRecipientPeerIds`, `snapshotVersion`,
  `phase` and `observedAtEpochMs`. The server's `snapshotVersion` is an audience
  revision, separate from `senderVersion`, the already-read local CAS version.
  `admissionAtMs` is the existing local computation clock capture; it is not
  the receipt producer's observation clock. `attempt` is one-based within the
  existing bounded three-attempt retry loop.
  `pendingBefore` is the already-read receipt snapshot, `candidateAfter` is
  the computed write snapshot, and `candidateExpiresAtMs` is its retention
  deadline. The candidate is not independently read persisted-after state.
  Both snapshots carry only `msgId`, `mode`, expected/acked peer lists,
  `timeoutMs`, `maxAttempts`, `attempts` and `deadlineAtMs`.
  `commitOutcome` is the actual `committed`, `conflict` or `expired` return,
  or `not-attempted` on validation rejection. `settlement` is an independent
  snapshot of the exact once-computed logical acknowledgement fact passed to
  the existing emitter on commit, before carrier/lane/time stamping. It
  includes the expected, confirmed and unconfirmed recipients, confirmed and
  unconfirmed hops, mode, subject `msgId` and actual `complete` flag. The
  event ends with the receipt control's `traceId` and `corrId`; the server
  stamps a receipt with the trace of the message it confirms.
  Missing pending, candidate, expiry, sender version or settlement is explicitly
  `null`, preserved in serialized recordings. A noncommitted attempt has no
  settlement; a `complete` phase may still carry incomplete logical
  confirmation. Lists and records are copied and frozen before any mutable
  settlement consumer runs; external diagnostic publication follows the
  existing settlement emission so an observational lifecycle read cannot
  preempt that acknowledgement. Rejected or noncommitted attempts have no
  settlement emission to precede publication.
  No application payload, credentials or arbitrary error prose is retained.
  The existing guarded sink tolerates absence/failure without changing the
  receipt result, store writes, retry/deadline policy or settlement effects.
  The native browser diagnostic port records these fields on the same outbound
  topic. These facts do not establish appointed-leader authority, live registry
  or epoch observation, wait notification, or native delivery acceptance.

Together they separate a page that reads storage more often because it is less
blocked from one that reads it more often because more wakes reach more owners:
the same probe count is benign under `own-commit` and a fan-out regression under
`external-wake`.

This is the evidence a `deadline-expiry` conformance run uses to attribute a
slow admission (the serialized IndexedDB chain a typed send commits through)
to a phase instead of a single opaque send latency.

### Publication stage diagnostics

A `live` channel's values wait in the connect's publication stage before admission
(D469, D470). The stage writes two payload-free kinds on this topic; neither
carries the message, its payload or its route beyond the lane key:

- `publication-staging` carries `laneKey` (`topicId/typeId`), `msgId`,
  `traceId`, `atMs` and `outcome`: one event per outcome a value meets on the
  stage (D480). `outcome` is `staged` when the stage took the value,
  `superseded` when a newer value of its stream displaced it (or the channel's
  retention shrank), `expired` when its deadline passed while it waited,
  `refused` when the stage would not hold it, and `cancelled` when its handle
  cancelled it before its opportunity. A value an opportunity selected leaves
  the stage: its carrier settles what happens next, so it writes no further
  event here. A value still staged when the stage stops (its connect's epoch
  closes or the session ends) settles `skipped`/`disposed` on its handle and
  writes no staging event, and no counter of `stats.rallar.alm.publication`
  counts it. `limit` follows `outcome` on a capacity refusal only, naming the
  stage limit it would have passed (`streams`, `staged-values` or
  `staged-bytes`); an oversized refusal, a value heavier than the channel's
  `drain.bytes`, has none. `traceId` is the value's own envelope trace, so a
  displaced value's event joins its own handle, not its replacement's.
  `{"kind":"publication-staging","laneKey":"room.pose/room.pose.v1","msgId":"msg-3","traceId":"trace-3","atMs":1760000000000,"outcome":"refused","limit":"staged-values"}`
- `publication-opportunity` carries `laneKey`, `atMs`, `selected`, `deferred`
  (the values still staged after it), `expired` and `bytes` (the envelope bytes
  of the selected values): one event per opportunity a lane ran, written after
  the selection reached its carriers

The harness records a `refused` staging event at `warning` severity and every
other one, and every opportunity, at `info`. The producer names no message, so
the distributed-run diagnostic rows read one from `data`:
`Publication <outcome> on <laneKey>. <msgId>` and
`Publication opportunity on <laneKey>: <selected> selected, <deferred> deferred, <expired> expired.`
The row's identity summary carries the event's `msgId` and `traceId`. The
counts the stage keeps behind these events are the page's
`stats.rallar.alm.publication` (`schema-and-capabilities.md`).

## Inbound Admission Diagnostics

`rallar.browser.alm.inbound_diagnostics` carries one AL inbound runtime
diagnostics event per emission, recorded the moment the inbound runtime calls
the sink — the receiving half of the outbound topic above, and, like it,
independent of any connection. The following cadences describe eligible
observations; events are captured only when optional diagnostic projection and
publication succeed. The event's `data` is the event itself:

- `kind`: `admission-outcome`, `ordering-position`, `effect-drain`,
  `claim-settled`, `receipt-sign` or `rotation-alive`, plus explicitly enabled
  `acknowledgement-association` and `acknowledgement-handoff`. There is no
  `readiness-probe` on this topic: an inbound lane that holds a row probes
  storage on every engine pass, and relaying one event per pass doubled the
  page's measured per-operation cost in the conformance lane (8.2 → 20.9 ms/op)
  and delayed RTC signaling until the cell failed, so the inbound owner does not
  relay probes and `rotation-alive` below is its liveness witness instead
- `workerId`: the inbound work owner (`al-inbound:<uuid>`) the event belongs
  to, on every kind but `receipt-sign`. One page runs a WS inbound owner and an
  RTC inbound owner, so this says which carrier an event came from
- `traceId` then `corrId` close every message-scoped kind: `admission-outcome`,
  `ordering-position`, `claim-settled`, `dispatch-decision`, `consumer-invocation`,
  `rtc-ack-ingress`, `receipt-sign`, `reply-late` and `reply-wrong-responder`,
  and the `incoming`, `control` and `generated` identities of
  `acknowledgement-association` and `acknowledgement-handoff`. They are the
  message's envelope trace and its correlation (`actions.corrId`, or its own
  `msgId` when it carries none); a reply's `corrId` is the correlation of the
  request it answers. On `rtc-ack-ingress` and the acknowledgement identities
  the pair is the ACK's own, and an ACK travels under the trace of the message
  it acknowledges. Two kinds can lack a decoded message, and carry both fields
  as `null` together, never one alone: `dispatch-decision` when the decision
  came before the stored message was read (a shutdown or an expired row), and
  `claim-settled` for `dispatch-local`, `forward-message` and
  `release-buffered`, whose effect retains only a message reference or none,
  so the pair is null exactly where `typeId` is. A release that completes its
  message without a delivery, its plan dropping it or keeping it from local
  delivery, states a `dispatch-decision` (`plan-dropped` or `local-disabled`)
  under its `release-buffered` effect id that names the message the release
  read: its `msgId`, `typeId` and pair are present. `effect-drain`,
  `rotation-alive` and `undecoded-rejection` carry neither. Like the outbound
  pair, it is appended after every other field:

  ```json
  {
    "kind": "claim-settled",
    "lane": "durable",
    "workerId": "al-inbound:worker-1",
    "effectId": "dispatch:peer-a:msg-1",
    "msgId": "msg-1",
    "typeId": null,
    "subjectMsgId": "msg-1",
    "payloadKind": "dispatch-local",
    "durationMs": 1,
    "attempts": 1,
    "outcome": "completed",
    "queueWaitMs": 0,
    "dueAtMs": 1000,
    "batchStartedAtMs": 1000,
    "startedAtMs": 1000,
    "traceId": null,
    "corrId": null
  }
  ```
- `lane`, on `effect-drain`, `claim-settled` and `rotation-alive`: `durable` for
  the owner over the IndexedDB pair, `volatile` for the one over the session's
  memory pair (worker id `…/volatile`)
- `admission-outcome` carries `msgId`, `typeId`, `carrier`, `outcome`,
  `reason` and `fromPeerId` when decodable ingress reaches the diagnostic path after the business
  call returns and guarded projection/publication succeeds. Disposed ingress, a
  value that never decodes, or a thrown business path can emit none; disabled or
  failed diagnostics can also lose this event. Its absence does not establish an
  admission outcome. At a WS client an RTC signal is a direct message: it is
  handed on in the socket's turn and never stored (D1424). It reads `committed` /
  `admitted` all the same, a copy reads `not-handled` / `duplicate`, and one past
  the bound of what may be in flight reads `rejected` / `overloaded`. It has no
  claim, so no `claim-settled` follows; its `consumer-invocation` reads
  `returned`, also when the page holds the signal for a peer it does not take
  yet, or `threw`. A retained data admission's replay states one more event
  per replay that reaches a verdict, under the same `msgId`, trace, carrier
  and runtime `workerId` (never `…/volatile`):
  - the acceptance its commit reached, mapped as an ingress's is;
  - `pending` / `pending-admission` again when every attempt's commit
    conflicts again, or when it still waits for its first delivery;
  - `rejected` / `expired` past its deadline;
  - `unauthorized` / `unauthorized` when its current authority refuses the
    message, or when that authority's source no longer covers the scope a
    stored WS client admission names. That scope is checked at dispatch, not at
    ingress: an admission that was not retained reads `committed` here and its
    refusal shows only at dispatch, while a retained one's replay reads
    `unauthorized`;
  - a rejection, by its ingress authorization or by the attempt, as an ingress
    states one: `unauthorized` for code `unauthorized`, otherwise `rejected`
    (`malformed`, for example), with the code as the reason.

  A replay whose authority asks for a retry, or that shutdown cut short, states
  nothing, even when its commit landed: a replay cut by shutdown states no
  verdict, and its row's next replay reads `duplicate`. A replay's event
  states its first retained arrival's carrier, which a second copy on the other
  carrier does not change (that copy states `pending` under its own carrier). A
  retained control's replay that reaches a verdict states one more event too,
  mapped as its ingress's is (`rejected` / `expired` past its deadline, and
  `not-handled` / `storage-unavailable: <cause>` when its outbound owner could
  not persist the hand-over), with `fromPeerId` `null`; a replay cut short by
  shutdown states nothing. Only that `null` marks an event as a replay's, and
  only a control's. A later arrival of the same
  `msgId` (a copy on the other carrier, a retried copy) states its own event
  too, so the latest event for a `msgId` is not by itself where the message
  stopped. On one carrier, only the order separates a replay's verdict from a
  re-arrival's: the first event after a `pending` / `pending-admission` that
  is not itself `pending` is that retained arrival's verdict, unless another
  arrival on the carrier was stated in between, or its replay stated nothing
- `carrier` is the carrier the message arrived on, `rtc` or `ws`, read from its
  ingress source: `rtc-peer` is `rtc`, `ws-client` and `trusted-server` are `ws`
- `outcome` is where the message stopped: `committed` (admitted, or a control
  the runtime handled), `pending` (retained for an asynchronous authority
  recheck or conditional control replay, or a data admission retained on a
  commit conflict), `unauthorized`
  (ingress authority or the plan refused it), `rejected` (decode, validation,
  expiry, or a plan drop that is not an authority refusal), or `not-handled`
  (duplicate, resync-required, disposed, an unhandled control, or a control
  its store could not persist, whose reason reads `storage-unavailable: <cause>`
  with the cause `toALStorageUnavailable` named)
- `reason` is the plan's drop reason, the rejection's code, or the acceptance
  kind that carries neither. A drop the RTC room-snapshot admission decided
  carries the drop code at the head of that reason and the denial that fired
  after it -- `not-yet-in-sync: Awaiting the required room snapshot version`,
  and likewise for the roster floor (`Awaiting the required room roster
  version`), the missing observation, the missing session, the missing member
  and the missing server relay authority -- so an RTC delivery lost at ingress
  names which of the six room-authority branches held it. A copy whose sender
  is no longer an active member at or beyond the roster it stamped reads
  `rejected` with `membership-fenced: Room sender is not an active member of
  the room roster`, or `membership-fenced: Room sender has no live session in a
  roster beyond its stamp`, and its hop NACKs it `membership-fenced`
- `fromPeerId` is the hop the message arrived from: the RTC peer of an
  `rtc-peer` source, the WS peer of a `ws-client` connection, and the sender
  itself for a `trusted-server` source. It follows `reason`, before `traceId`.
  It is `null` on a retained control's replay, whose row keeps only the carrier
  it arrived on
- a raw control a recipe submits through `messages.control` is decided by its
  addressee's ingress like any control. When this event is captured, it carries
  the recipe's authored `msgId`: a retired `al.control.ack.v2` reads
  carrier `rtc`, `rejected`/`unsupported`. An unsigned `al.control.ack.v3` on
  `rtc` (the step's `proof: null`) that speaks for a counted recipient reaches
  the origin's outbound owner, whose `control-admission` reads it `rejected`
  with `proofRefusal: missing-proof`. The `messages.control` result is the
  submitting page's own carrier verdict (`admitted` when that carrier took the
  frame), never the addressee's
- `receipt-sign` carries `msgId` (the control's own id), `typeId`,
  `targetMsgId` (the message the control is about) and `reason` (the signing
  failure's kind and message), then `traceId` and `corrId`, and no `workerId`:
  a counted recipient's ACK or NACK on `rtc` whose signature failed, so its
  commit left that control out and sent nothing unsigned in its place, its
  hop-end included; the origin's retry repairs it
- `ordering-position` carries `workerId`, `trackKey`, `seq`, `priorSeq`,
  `status` and `carrier`: a recipient's position event on an ordering track,
  stated by the inbound admission after its commit, so a replayed pending
  admission states one too. `status` is `entered` (a recorded copy admitted
  while the recipient's runtime holds no live position on the track, opening
  it at `seq`, unless the copy's record owes the recipient the track's start:
  then the track opens at `0` and the copy waits as a gap until its start
  arrives or the bounded hold ends; a new connect's volatile lane holds no
  position; the hold's end states `entered` too, after its commit, for the
  lowest live copy it enters at, with that copy's `seq`, `priorSeq` and
  carrier, and states nothing when it passes every copy because all
  expired), `omitted` (a copy whose record
  names the recipient's own position as its prior, delivered across the
  sequences never meant for it), `witnessed` (a frozen recipient that may not
  deliver, its position moved to `seq`; only a copy that moved it) or
  `before-entry` (a recorded frozen copy below the recipient's position,
  refused with that NACK). `priorSeq` is the prior the copy's record named for this
  recipient, `seq - 1` when the record lists it not, and `null` when no
  authority recorded the copy. `workerId` is the inbound lane's owner (the
  volatile lane's ends `/volatile`), which can differ from the
  `admission-outcome` of the same copy: join the two by `traceId` and
  `corrId`, never by `workerId`. A relay states none: it observes no track.
  Its bounded dimensions are `status` (four values) and `carrier` (`rtc`,
  `ws`); `workerId`, `trackKey` and the trace are identifiers, and `seq` and
  `priorSeq` are values, never metric labels. The page counts these events by
  `status` in `stats.rallar.alm.ordering`.
- `effect-drain` carries `durationMs`, `claimedCount`, `completedCount`,
  `rescheduledCount` and `rejectedCount` for each inbound work batch that
  touched work, five fields the outbound topic's drains also carry. A batch that claimed and rejected nothing reports nothing: the
  inbound rotation runs a batch only for a page its probe can claim from, or for
  a commit, so an empty one is a commit's page with nothing claimable or a port
  that reserved nothing the page cleared, and it says nothing the probe had not
  already decided
- `effect-drain` also splits that `durationMs` into where the batch spent it, so
  a drain that takes seconds names the phase that took them rather than one
  opaque number: `selectionDurationMs` (the page read and every eligibility read
  it made), `claimDurationMs` (the port's reservation of the rows that read
  cleared), `runDurationMs` (every claim's own work, summed) and
  `releaseDurationMs` (the one release flush that ended the batch, with any release a renewal wrote for a finished claim that would have lapsed and the row reads before it, which can overlap `runDurationMs`, the exhaustion
  sweep's finalizations included in it; a retained claim settles serially after the
  batch and is released outside this flush, so it adds nothing to the figure).
  `queueWaitMs` is the fifth, and it is not a phase: it is how
  long the earliest row the batch claimed had already been **due** when the batch
  started, so a backlog reads apart from a slow drain. It counts every row the
  batch took, including a reservation whose lease start was missing and which the
  page therefore recovered without the queue reserving it
- the four phases do not sum to `durationMs`. The exhaustion sweep's own read is
  outside them, and so is the page read the readiness probe paid for: a probe
  that answers "due now" holds its page for the batch that follows, which reads
  none of its own and reports a `selectionDurationMs` near zero. That page read
  is reported nowhere on this topic — it is the cost the suppressed probe event
  would have carried, and a reader must not mistake its absence for a fast round
- `effect-drain` also carries `startedAtMs`, the instant the batch's run loop
  started — after its exhaustion sweep, its selection and its reservation, before
  its first claim ran — which every claim of the batch receives as its
  `batchStartedAtMs`. It is not the start `durationMs` and `queueWaitMs` are
  measured from: those run from the batch's own earlier start. `claimedEffectIds`
  is the batch's run order: the effect id of every claim the batch ran, in the
  order it ran them, recorded by the inbound owner as it starts each claim; an id
  whose claim ran again appears once per run. An
  id can be joined to `claim-settled.effectId` when that claim returns a reportable
  outcome and guarded diagnostic projection/publication succeeds. A claim whose
  row could not be decoded has no id and appears in neither. `deferred` lists the
  due rows the batch's page saw and did not run, as `{ effectId, dueAtMs }`, oldest first — held back by their eligibility
  read, or cleared by it and left unreserved by the port. A row a live lease
  holds is not due, so a batch's own rows never read as deferred. `promoted`
  counts the deliveries the batch ran because a delivery of the same track
  completed earlier in that batch and the track's next slot named them, a
  buffered release or an in-order delivery (D190, D785): each is also counted in
  `claimedCount` and named in `claimedEffectIds`, and none is listed in
  `deferred`
- `claim-settled` carries `msgId`, `typeId`, `payloadKind`, `durationMs`,
  `attempts`, `outcome` and `queueWaitMs` for a claim that returns a reportable
  outcome, when guarded diagnostic projection/publication succeeds. When both
  events are present, a delivery can be followed from its `admission-outcome` to
  the claim that ran it; a captured claim can distinguish one slow operation from
  a batch of many. `payloadKind` is which effect the row held — `admit-message`, `admit-control`,
  `dispatch-local`, `forward-message`, `send-control`, `release-buffered` or
  `renew-gap`, a receiver's timer that asks again for a range still missing.
  `outcome` is what the claim returned: `completed`, `retry`, `not-ready` or
  `non-retryable`. `attempts` is how many processing attempts the row has spent,
  this claim included
- `claim-settled` also carries `effectId`, `subjectMsgId`, `dueAtMs`,
  `batchStartedAtMs` and `startedAtMs`. `effectId` is the claimed row's own
  effect id, the join key to the `effect-drain.claimedEffectIds` of its batch.
  A `release-buffered` row's is `release:<track key>:<seq>`, the track key
  `<ordering key>:<sender peer id>:<epoch>` URI-encoded, so it is the only
  field that names the track and the sequence the release handed over.
  `dueAtMs` is when the row became due, `batchStartedAtMs` when its batch's run
  loop started (after the batch's selection and reservation) and `startedAtMs`
  when this claim's own work began, so a delivery's wait splits into
  `batchStartedAtMs − dueAtMs` — everything from due to the run loop: waiting for
  a round to take the row, plus that batch's own selection and reservation, which
  its `effect-drain` reports as `selectionDurationMs` and `claimDurationMs` for a
  reader to subtract — and `startedAtMs − batchStartedAtMs`, the serialization
  behind earlier claims in the same run loop and nothing else. `queueWaitMs` is
  now exactly `batchStartedAtMs − dueAtMs` of the same event, floored at zero, so
  the two can never disagree; it therefore exceeds the `effect-drain`'s own
  `queueWaitMs`, which stops at the batch's earlier start, by that batch's sweep,
  selection and reservation
- `subjectMsgId` is the message the effect acts on: a control's acknowledged,
  nacked or repaired message (`ackedMsgId` or `msgId` of its payload), a retained
  or delivered message's own id, and `null` for `release-buffered`. It is the
  join key from an ACK to the delivery it acknowledges: a `send-control` claim's
  `msgId` is the control envelope's own id, and its `effectId` is suffixed with
  that envelope id, so neither names the delivery
- a `claim-settled` `queueWaitMs` is computed from the reserved entry, and a
  reservation clears the row's retry stamp: a row that had already been retried
  answers from when it was written, so its claim overstates the wait. The
  `effect-drain` beside it is exact: its own wait is read from the observed page,
  before any reservation replaced that stamp. So a backlog is measured from the
  batch, and a claim's own wait is read as an upper bound
- a `claim-settled` identity is only what its effect retains, and absence is
  `null` rather than any spelled-out name — `payloadKind` is the discriminator
  that says which effect withheld it. A retained admission (`admit-message`,
  `admit-control`) and a forwarded acknowledgement (`send-control`) keep the
  message, so both fields are its own; a delivery effect (`dispatch-local`,
  `forward-message`) keeps a reference, which carries the id and not the type, so
  `typeId` is `null`; a `release-buffered` effect names a track and a sequence
  rather than a message, so both are `null`; a `renew-gap` timer keeps no
  envelope, so both are `null` and `subjectMsgId` is the arrival its request names
- `claim-settled` reports nothing when the claim throws, or its work row could
  not be decoded at all: the generic work loop classifies those, and the
  batch still counts them in any captured `effect-drain`. Disabled or failed
  diagnostics can also omit a `claim-settled` for a returning claim. A claim run
  again in its batch (D1146) states one for each run, so a drain can have more of
  them than its `claimedCount`. Their ceiling is the length of its
  `claimedEffectIds`, one entry per run, never a guarantee of the count, and
  silence establishes no claim outcome
- `rotation-alive` carries `workerId`, `rotationCount`, `durationMs` and
  `longestRotationReadMs`, built from completed rotations, each one a walk from
  the head of NEW through RETRY and RESERVED back to it, whichever probes and
  batches read its pages. It is stated at most once per window of the idle
  ceiling less the engine's 20 % jitter, `INBOX_OUTBOX_ENGINE_MAX_IDLE_MS × (1 −
  INBOX_OUTBOX_ENGINE_SCHEDULE_JITTER_RATIO)` (2.4 s): the first rotation that
  completes at least that long after the window opened states it, and the next
  window opens there. `rotationCount` is the rotations of the window,
  `durationMs` its wall time, and `longestRotationReadMs` the slowest single
  rotation's own page reads, summed, each timed from before its read to its
  settlement, so the engine's time between reads is not in it and one crawling
  scan is not averaged away by the rest. An idle engine passes 2.4 to 3.6 s apart
  at its jittered ceiling, and each of those passes walks the rotation (a
  session's durable lane that holds no row skips only a pass within 1.2 s of its
  last walk), so a live idle owner states one on every idle pass, and silence
  well beyond 3.6 s means its rotation stopped. On such a lane `rotationCount`
  therefore no longer counts engine passes. It is the liveness witness the suppression above costs: without it a
  rotation that keeps finding nothing and a rotation that stopped running both
  report nothing at all
- `rotation-alive` also carries `deferredRotationCount`, how many of the
  window's rotations held back at least one due row, and `latestDeferred`, the
  `{ effectId, dueAtMs }` rows the latest such rotation held back, oldest first,
  at most one page (16) of them. A rotation that finds a due row it cannot run
  relays nothing of its own, so the witness rides on this event, which already
  stands for its rotations.

ACK association capture is explicitly installed by the black-box browser diagnostic
producer on the existing callable sink. Plain callbacks, including the ordinary
browser no-op, keep capture disabled. The two added events carry closed immutable
facts without application payloads, raw work keys or arbitrary exception text:

- `acknowledgement-association` carries `incoming`, `attempts`, `terminalOrigin`,
  `phase` (`ingress` or `replay`) and the actual outer `result`. It covers the two
  controls the relay admits: an ACK and a `not-subscribed` NACK. Each identity names
  its `control` (`ack` or `nack`), `controlMsgId`, `controlSenderId`, `subjectMsgId`,
  `logicalRecipientPeerId`, `fromPeerId`, `toPeerId`, actual `carrier` and the
  producer's `producerObservedAtEpochMs`; an ACK identity also names `originPeerId`
  and `status`, which a NACK does not carry. A frame of several ACKs
  (`al.control.ack.bundle.v1`, `rtc` only) gives one event for each ACK, all with the
  frame's `controlMsgId`; `acknowledgement-handoff` does the same for the frame it hands on.
  `rtc-ack-submission`, `rtc-ack-ingress`, `admission-outcome` and `claim-settled` name the
  frame once.
- Each lane attempt records the computed candidate separately from `commit`
  (`not-called`, `pending`, `committed`, `conflict`, `expired`), `retention`
  (`not-called`, `pending`, `returned`) and admission `result`. A candidate names
  the already-read owner peer/source kind/carrier, pending parent, validated
  status, exact generated identities and the existing admission `computedAtMs`.
  `pending` plus a thrown result means the mandatory call did not return; it is
  not success. A conditional commit return is not independent persisted readback.
- A terminal sender bypasses inbound relay storage and reaches its outbound
  control owner. It may legitimately have `admission-outcome: not-handled` with
  `terminalOrigin: true`, no attempts and no generated controls. Neither that
  verdict nor a subject-only match proves a missing relay or missing receipt.
- `acknowledgement-handoff` identifies the exact generated `control`, lane,
  `batchStartedAtMs`, `claimStartedAtMs`, `claimAttempt`, outer claim `result`, and
  actual `handoff` state: `not-called`, or `batch`, `single`, or `fallback` with
  `-pending`/`-returned`. Fallback means the grouped call threw and this claim
  invoked its own single-message send. A returned call proves handoff, not
  physical network receipt. `-pending` with outer `result: threw` records a call
  that did not return; `-returned` with outer `result: threw` preserves the actual
  handoff return when the enclosing callback failed afterward, including at its
  existing duration-clock read. A replay likewise keeps committed attempt facts
  even if its outer callback result is `threw`. Join generated identities to this control identity,
  including origin, logical recipient and carrier, rather than subject alone.

Snapshots copy only facts already owned by admission or the claimed send. They add
no store read, policy calculation, ID or clock read. Ingress publication follows
its mandatory admission/wake/outbound callback or the original error unwind.
Replay and handoff publication waits for the existing work loop's mandatory
release/end/failure/clear/pending-commit lifecycle. An event does not independently
assert release success. Snapshot/construction/publication loss suppresses optional
evidence; failed enabled batch allocation discards it rather than publishing early.
An unsettled handoff has no completion record yet. There is no guarantee of
pre-exception completeness. Producer, admission, claim and publication timestamps
remain in their separate clock domains.

The diagnostic stream supplies positive observations, not a proof from silence.
An `unauthorized` outcome records an ingress refusal. A committed outcome without
a later drain does not independently prove persisted work or identify an absent
consumer: work, capture, teardown and publication must be checked separately.
A missing association or handoff record cannot prove that no work was generated
or sent. Existing claim and rotation events remain useful alongside exact ACK
identity and independently retained storage/native evidence.

After a submission's `admission-outcome`, the receiver's events say where its
delivery waited:

| What the receiver's snapshot shows after the submission's `admission-outcome`                        | Meaning                                                                         |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| A `claim-settled` naming the dispatch effect, with `batchStartedAtMs` after the admission            | A round reserved it; the two wait halves are on that event                      |
| The dispatch effect id in an `effect-drain.deferred`                                                 | That batch's page held it back (eligibility), or the port left it unreserved    |
| The dispatch effect id in a `rotation-alive.latestDeferred`                                          | Rotations read it and held it back (eligibility)                                |
| `claim-settled` events of another effect with a `batchStartedAtMs` after the admission, and no drain | A batch started; no captured drain establishes how it ended                     |
| None of these, and no `rotation-alive` after the admission                                           | No later rotation is captured; alone this cannot prove a blocked or stopped one |

`commit-phases.transportSettleDurationMs` is **never emitted**. No runtime
writes that field, on this topic or the outbound one, so no reader may depend on
it and no analysis may attribute a slow admission to it. The commit's two
measured halves are `readDurationMs` and `commitDurationMs`.

## Storage Reset Diagnostics

The browser's `RallarDiagnosticsPorts.storage` port receives every
`ALStorageEvent` of the browser ALM stores. The harness publishes its `reset`
arm here and every other arm on `rallar.browser.alm.storage` (below).

`rallar.browser.alm.storage_reset` carries an `ALStorageResetEvent` recorded
when `openIndexedDbAdmissionDatabase` empties and recreates a database. Either
it finds the database created again after a `versionchange` closed this
document's connection to it (another context deleted and recreated it; every
opener of that database in this document observes the recreation independently
and emits its own event), or its own first open in this document finds a
database of another schema and reclaims it (one event, from the open that ran
the reclaim). The event's `data` is the event itself:

- `dbName`: the IndexedDB database that was reset; for the browser runtime, the
  scope's database `rallar-al-runtime:<applicationId>:<workspaceId>`
- `schemaId`: the current `AL_ADMISSION_SCHEMA_ID` the database now carries
- `reason`: `other-context` or `schema-mismatch`
- `foundSchemaId`, `schema-mismatch` only: the schema id the database held,
  `null` when none decoded
- `deletedRecords`, `schema-mismatch` only: every record of every store the
  reclaim deleted, the old identity row included

A document that opened the database before refuses another schema with
`ALStorageSchemaMismatchError` and keeps it, with no reset event: each of its stores
states `health` `failing` with cause `superseded` instead.

## Storage Diagnostics

`rallar.browser.alm.storage` carries every `ALStorageEvent` but a reset; the
event's `data` is the event itself, with `kind` and, except for `persist`, the
`storeId` of the store it describes (`browser-session-inbound:<sessionId>`,
`browser-ws-client:<sessionId>` or `browser-rtc-overlay:<sessionId>`, and the
`local-checkpoint` lanes' checkpoint stores `browser-ws-client-checkpoint:<sessionId>`
and `browser-rtc-overlay-checkpoint:<sessionId>`). The
session inbound store is shared by the WS and RTC lanes, so its `recovery`
names the lane after the store id (`browser-session-inbound:<sessionId>/ws`,
`browser-session-inbound:<sessionId>/rtc`). A checkpoint store is the tier's
saved copy of a memory lane; it is unrelated to the harness's reload
checkpoints (`AlmReloadCheckpoint`, the `almReloadCheckpoints` metadata), which
are the sync points of a paired `agent.reload`.

- `health`: `status` (`healthy`, `delayed` or `failing`), `lastFailure` (an
  `ALStorageUnavailable`: `cause` and `detail`), `lastRecoveryPointAtMs`
  (the store's last recovery point, or `undefined` before its first) and
  `oldestUnsavedAgeMs` (a checkpoint store's oldest unsaved change). A store
  starts `healthy` without an event and states only a change of status or of
  the failure's cause, never one event per send: `failing` at its first storage
  failure, `failing` again at the first later failure of each other cause,
  `healthy` at the first recovery point after it. Every emitted event carries the
  failure that made it `failing`, and the `healthy` that ends it keeps the last
  failure. A later failure of a cause already stated while the store is
  `failing` replaces `lastFailure` without an event, so a store whose sends
  alternate between two causes states each cause once until a recovery point.

  A durable lane records a storage failure of its open, of a send's commit, of a
  control, receipt or inbound admission, and of a work batch. A committed send,
  an inbound admission that wrote work and a flushed batch are recovery points;
  a committed control or receipt is none, so a failure a control recorded stays
  `failing` until a send or a batch commits.
  A send whose channel chose `onStorageUnavailable: 'volatile'` and that its
  carrier then admits without storage is no recovery point.

  A purge of an ended session's rows (logout, a login over a session, a session
  switch) that fails states `failing` once for each of that session's three
  store ids, straight on the port, since those stores are gone. Its
  `lastFailure` is absent when the purge failed for a reason other than
  storage; the browser logs that error instead.

  A checkpoint store states `delayed` once a checkpoint write failed or its
  oldest unsaved change is two checkpoint intervals old (2 s by default; a
  timer a few milliseconds late states nothing) and `failing` with
  `lastFailure.cause: 'checkpoint-lag'` once it is older than the recovery-lag
  bound (10 s by default); a completed checkpoint reads `healthy` again. While
  it is `failing`, for that lag or any other cause, a new `local-checkpoint`
  admission follows its channel's `onStorageUnavailable`. `checkpoint-lag`
  holds the `quota` storage fault on the sender's page, admits one send from
  memory, waits for its checkpoint store's `delayed` and then `failing` with
  that cause, proves the next send refused `storage-unavailable` with cause
  `checkpoint-lag`, releases the fault, waits for the store's `healthy`, and
  then proves the next send admitted and delivered.

- `recovery-owner-invoked`: the browser handed a typed channel's recovery owner
  the cursor of an ordering track it can no longer order, once per track
  (ordering key, sender, epoch) while it goes on resynchronizing (a track forgotten
  after 5 minutes without a resynchronization is invoked again), after the sender
  was NACKed `resync-required`. The event is the cursor with its `kind` first:
  `orderingKey`, `senderId`, `epoch`, `lastContiguousSeq`, `expectedSeq`,
  `observedSeq` and `carrier`, in that order. It has no `storeId`. It is stated
  even when the owner throws; without an owner nothing is stated and the
  message is dropped as before. The harness's recording owner, installed by the
  lane-only `rtc.connect.rallar.recoveryOwner: 'record'`, states the same cursor
  as a `rallar.browser.messages.recovery_owner_invoked` diagnostic. A skip the
  app is told is no storage event: a page whose connect carries the lane-only
  `rallar.trackBreakListener: 'record'` states each one its
  `rallar.messages.onOrderingTrackBreak` listener is told as a
  `rallar.browser.messages.ordering_track_break` diagnostic whose `data` is the
  skip (`orderingKey`, `senderId`, `epoch`, `fromSeq`, `throughSeq`, `reason`,
  `carrier`).

- `ordering-tracks`: `storeId` and `tracks`, the number of ordering snapshots an
  inbound store holds right after the eviction a newly opened track runs (D191):
  at most 256 unless a removal found its snapshot changed or conflicted, which leaves it to the next new track.
  Only the browser's stores are capped and state it; a pass that fails states nothing.
  The session's IndexedDB store states it under its store id, its memory pair as
  `<store id>/volatile`; a known track's next message states nothing. The harness
  keeps each store's latest count and reads their sum as `stats.rallar.alm.orderingTracks`.

- `persist`: `outcome` (`granted`, `denied` or `unsupported`), once per connect
  after its first durable admission: `granted` when the origin already
  persisted or the browser granted the request, `denied` when it refused or the
  request failed, `unsupported` without `navigator.storage.persist`. It has no
  `storeId`.

- `recovery`: one event per durable store, and per lane of the shared session
  inbound store, per connect, `outcome` being what the store found when its
  lane started. A durable store reports its outcome when its lane's first work
  batch runs, which for an outbound store without work can be long after the
  connect; a store whose lane runs no batch before the document ends reports
  nothing, and a store whose open failed never starts its work and reads as a
  `failing` `health` event instead. The three stores of a session share one
  per-scope database, and a creation, reset or eviction one of them found is a
  fact of their connect: each store of that connect reports it once, whichever
  store's open found it. A later connect, of another session or of the same
  one, reads the database as it is. `outcome` is:
  - `storage-created`: the database was created, the first time this document
    opened it
  - `storage-reset` with `reason`: the database was created again after
    another context's `versionchange` closed this document's connection
    (`other-context`), or this document's first open reclaimed a database of
    another schema (`schema-mismatch`), this connect's open or a cleanup's before
    the connect; a reset wins over the creation it caused
  - `restored` with `claimed` and `expired`: the database existed; `claimed` is
    what the lane's first batch claimed, `expired` the expired rows of the
    lane's own work type its reservations deleted up to that batch
  - `expired-at-recovery` with `expired`: the first batch claimed nothing and
    those reservations deleted expired rows

  A creation of a database this document had opened, without a `versionchange`
  first, is an eviction: the store's health records it as a failure, so it
  reads as a `health` event with `status: 'failing'` and
  `lastFailure.cause: 'evicted'` instead of a recovery. `delivery-reload` waits
  after the reload for a `restored` recovery of the session inbound store's WS
  lane, which runs on every carrier, and of the outbound store that holds the
  original: the RTC overlay store on `rtc`, the WS client store on `ws` and on
  `rtc-with-ws-fallback`, whose hold hands the original to WS before the
  reload.

  Where the browser has the Locks API, only the tab that holds the session's
  durable-owner lock runs its durable lanes' batches, so the outcomes are the
  session's and come from that tab alone; another tab of the session reports
  no `recovery` while it waits. When the owner's connect ends, the next tab's
  lock is granted, and its first batch, the takeover's, reports `restored` with
  the rows it claimed: a row the previous owner still held under its lease is
  claimed by a later batch, at its lease end plus at most 16.6 s. Without the
  Locks API every tab drains, and reports, as before. `durable-takeover` closes
  the owner page with one durable original held, waits out one lease before the
  successor page connects, then waits for the successor's `restored` recovery
  of the store that held the original (chosen as `delivery-reload` chooses it)
  and asserts its `claimed` above 0. Over `rtc-with-ws-fallback` the owner page
  closes only once its receipt records the hand-over to WS and a WS attempt (a
  `loop` until the first success over `messages.receipts`, asserting that
  `carrierFallback.to` is `ws` and that `attemptCarriers` contains `ws`): the
  hand-over is recorded before the WS row commits, and a WS attempt exists only
  once it has, so the held row is in the WS client store the successor reads.

  A checkpoint store reports `restored` when its lane's first batch runs over
  the rows the owner's restore loaded from the last checkpoint; a non-owner tab
  restores nothing. `checkpoint-recovery` reads one checkpoint write after the
  interval, reloads, waits out one lease and reads the held original's
  checkpoint store (`browser-rtc-overlay-checkpoint` over `rtc`,
  `browser-ws-client-checkpoint` otherwise) `restored` with `claimed` above 0;
  `flush-on-hide` reads the same on the successor page after the lane fired the
  owner page's `freeze` event and crashed it.

## Private API server receipt capture

The gated API timing stream carries `wsReceipt` separately from browser diagnostics.
The [WS server owner map](../../../shared/services/ws-queue-box-server/README.md#private-receipt-evidence)
names the producers and the [safe capture projection](../../../../apps/rallar-black-box/scripts/to-safe-api-ws-receipt-observation.ts)
owns the retained closed fields. Every instance counts the ACKs it receives in the
receipt record the instances share, so no record names a relay of an ACK to another
instance: the projection refuses a record of the deleted relay's kind or refusal
owner. The ACK records are these:

- `socket-decision`: the socket's admission decision for the ACK control.
- `ack-rejection`: an ACK refused by its owner, `inbound-authority` (currentness) or
  `receipt-aggregation` (the receipt hook's guards: `aggregate-absent`,
  `origin-addressee-mismatch`, `outside-frozen-audience`, `deadline-expired`,
  `never-sent`); a refusal that read a head states at most its three guards, and
  one that read no head states one guard and no deadline.
- `ack-count`: what one count read. `outcome` is `rejected`, `conflict` (the record
  refused the write, and the origin's retry recovers it), `partial` or `complete`
  (an open view whose tally is complete); `after` is the view a counted ACK returned,
  absent for a refused or conflicting count and for one counted ahead of its record.
  It states no `before` and no `source`. A repeated ACK writes nothing and is
  observed with its view's outcome, not refused.
- `receipt-outbox`: the enqueue of an issued receipt. A server publication's terminal
  receipt is enqueued nowhere and records none. An `admitted` receipt that expects
  somebody has a head behind it, which a re-sent copy is answered from, and is first
  written to the origin's sockets on the instance that answers it; one a socket there
  took is enqueued nowhere and records none, and only one no socket there took is
  enqueued and recorded here. A sender that resends nothing reads only its terminal
  receipt when that live copy is lost on the wire.

An admission whose largest terminal receipt no receipt control could carry opens no
receipt and records nothing here: it writes one `receipt-not-encodable` warning.
Three additional variants join a generated
receipt's control id, subject/origin, phase and exact audience snapshot:

- `receipt-work`: worker id, compact effect/work locators, actual effect kind,
  reservation attempts and audit/batch/lease stamps, actual callback return or
  `threw`, known stage and already-owned authority/admission/decision-clock facts.
  The effect locator also locates a send's attempt id. No raw effect/key is retained.
- `receipt-transport`: recipient or cluster-receipt selection, actual native call
  state, publisher call state and wrapper result. Native `returned` proves only
  submission. A native call may have happened before an enclosing throw; a generic
  failure settlement's `submissionAttempted: false` cannot prove otherwise. An
  `admitted` written live on the instance that answers it records one per
  connection it called: `transport: 'recipient'`, `publisherCall: 'absent'`,
  `originIsHere: true`, `outcome` `sent` for a returned write and `failed` for one
  that threw. A connection whose socket's outbound filter refuses the frame is not
  called and records nothing.
- `receipt-publication`: actual publish/direct call states, returned direct status
  (`sent-live`, `no-recipients`, `expired`, `partial-failure`, `failed`) and counts,
  plus publisher return/throw. A returned publication can coexist with wrapper
  `not-ready`; a returned direct failure can precede a publisher throw.

Every record names a trace, `traceId`. The safe projection requires it on every
kind and checks it like any identity, so a record with a missing or unsafe
trace is refused whole:

- `receipt-work`, `receipt-transport` and `receipt-publication` carry
  `ALOutboundReceiptFacts.traceId`, the receipt control's trace, which is its
  subject message's; `receipt-outbox` carries the issued receipt's, the same
  subject's
- `business-socket-decision` carries the subject message's own trace
  (`WsQueueBoxServerReceiptBusinessFacts.traceId`)
- `socket-decision` and `ack-rejection` carry the ACK control's
  own trace (`WsQueueBoxServerReceiptAckFacts.traceId`), which equals its
  subject's in production because the ACK is built with it; a refusal without
  a decoded control identity records nothing
- `ack-count` carries the trace of the receipt its view read, else the counted
  control's

Facts are frozen before mutable consumers and sink calls wait for the real work
batch's mandatory release/end logic. Callback evidence never asserts release
success or retained-claim settlement. Omitted optional facts are unavailable at
that owner. Clocks remain producer-local. Unsafe supplied new fields reject the
whole new record; arbitrary payload/error prose is excluded. The existing 64 KiB
line bound, mode 0600 files, EOF/partial/loss summaries and unverified durable
request-completion meaning remain unchanged. This capture neither proves a prior
run used it nor confirms client ingress, delivery repair or a performance gain.

## Compatibility

Adding optional fields to diagnostic payloads is compatible.

Changing `diagnosticSchemaVersion`, `diagnosticTypeId`, severity semantics, or
the known bridged warning topics is a contract change. Update this document,
the iteration plan, and the focused diagnostic tests together.
