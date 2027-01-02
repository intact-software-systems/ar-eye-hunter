# Rallar Quickstart And Recipes

This document gives short, copyable patterns for common Rallar usage.

## Browser Quickstart

```ts
import { rallar } from '@shared-web/browser/rallar.ts';

const setup = {
    apiBaseUrl: 'http://localhost:8080',
    applicationId: 'game',
    workspaceId: 'default',
    realtime: { laneId: 'realtime', openTimeoutMs: 1000 },
    rtc: { maxPeerConnections: 10 },
    messages: { maxPayloadBytes: 64 * 1024 },
    start: { refreshPeople: true }
} as const;

let started = await rallar.setup(setup);
if (!started.session) {
    await rallar.auth.login({ username: 'alice', password: 'secret' });
    started = await rallar.start(setup.start);
}

const room = await rallar.rooms.enter('lobby');
```

## Subscription Scope

```ts
const subscriptions = rallar.subscriptions();

subscriptions.add(
    rallar.rooms.onChange((state) => {
        renderRooms(state.rooms);
    })
);

subscriptions.add(
    rallar.people.onChange((state) => {
        renderPeople(state.people);
    })
);

subscriptions.add(
    rallar.ws.onLifecycle((event) => {
        renderWsStatus(event.status);
    })
);

// Component cleanup.
subscriptions.unsubscribe();
```

## Create And Switch To A Room

```ts
const created = await rallar.rooms.createAndSwitch({
    displayName: 'Lobby'
});

const room = rallar.rooms.session(created.group);

const current = rallar.rooms.current();
```

Use `rooms.create(...)` instead when the browser should remain a member of the
previous current room too.

## Discover Rooms With A Peer Latency Preference

```ts
const page = await rallar.rooms.directory({
    kind: 'room',
    order: 'peer-rtt',
    limit: 20
});

for (const room of page.entries) {
    const latency = room.peerRttMs === null
        ? 'Unknown peer latency'
        : `${room.peerRttMs} ms peer RTT`;
    renderDiscoverableRoom(room, latency);
}
```

Occupancy remains the first ordering criterion. Among equally occupied rooms,
known RTT sorts ascending, followed by unknown RTT, then group ID. Omitting `order`
keeps occupancy and group-ID ordering, returns null RTT, and performs no RTT lookup.

`peerRttMs` is the slowest existing direct RTT from the authenticated session to
every live session in a room. All samples must be less than 60 seconds old and not
future-dated. Missing or partial coverage, expired observations, a new session,
or no live peers yields null. Existing authorized peer contact is required; this
read starts no probes. The reporting degree bound can leave larger rooms unknown.
Peer RTT describes peer traffic, not game command completion time.

Keep unknown rooms available for joining. Discovery does not grant admission:
`rooms.join(room.groupRef)` checks current policy and capacity. To fetch another
page, pass `page.nextCursor` as `cursor` with the same order and filters; start
again without a cursor when changing order. Deduplicate by scoped group identity
because occupancy and measurements can change between pages.

## Invite-Only Room

```ts
const created = await rallar.rooms.createAndSwitch({
    groupId: 'private-lobby',
    displayName: 'Private Lobby',
    joinMode: 'invite-only',
    maxMembers: 8
});

await rallar.rooms.invite(created.group, bobPrincipalId, {
    invitationExpiresAtEpochMs: Date.now() + 10 * 60 * 1000
});
```

`bobPrincipalId` is the invitee's `AuthSession.clientId`, not its username. The
invited browser should use the safe accept workflow instead of writing its own
membership record:

```ts
await rallar.rooms.acceptInvite('private-lobby');
```

## Code-Protected Room

Join-code rotation is currently a lower-level workflow helper. The returned
plaintext code is the value to share; the group snapshot stores only verifier
metadata.

```ts
import { rotateStateGroupJoinCode } from '@shared-web/browser/rooms/room-membership-group-state-workflows.ts';

const scope = { applicationId: 'game', workspaceId: 'default' };
const session = rallar.session();
if (!session) {
    throw new Error('Login required');
}

const created = await rallar.rooms.createAndSwitch({
    displayName: 'Code Lobby',
    joinMode: 'code',
    scope
});

const rotated = await rotateStateGroupJoinCode({
    groupId: created.group.groupId,
    request: { expiresAtEpochMs: Date.now() + 30 * 60 * 1000 },
    actorPrincipalId: session.clientId,
    sessionId: session.sessionId,
    scope
});

await rallar.rooms.join(created.group, { joinCode: rotated.joinCode });
```

The final `join` runs on the joining browser; the creator is already a member.
Codes are reusable until expiry. Rotate again to invalidate the previous code.

## Room Switch Recovery

`rooms.join(...)`, `rooms.enter(...)`, and `rooms.createAndSwitch(...)` first
join or create the new room, then best-effort leave the old room. If the leave step fails, the new room
is already current and the error is named
`RallarRoomSwitchPartialFailureError`.

```ts
import type { RallarRoomSwitchPartialFailureError } from '@shared-web/browser/rallar.ts';

try {
    await rallar.rooms.join('arena-2');
}
catch (error) {
    if (isRoomSwitchPartialFailure(error)) {
        await rallar.rooms.leave({ roomRef: error.previousRoomRef });
    }
    else {
        throw error;
    }
}

function isRoomSwitchPartialFailure(
    error: unknown
): error is RallarRoomSwitchPartialFailureError {
    return error instanceof Error &&
        error.name === 'RallarRoomSwitchPartialFailureError';
}
```

## Wait For Room Presence

```ts
const presence = await rallar.rooms.waitForPresence('lobby', {
    expect: { min: 2, max: 8 },
    timeoutMs: 2000
});

if (presence.status === 'ready') {
    renderReadyPlayers(presence.activeSessionIds);
}
else {
    renderWaitingState(presence.status, presence.observedCount, presence.expectedCount);
}
```

## Held-Layout Match Room

A `match` preset admits players only while the room is forming, hands every boundary to the
application (`plan()`, `connect()`, a commanded replan with a `hold` landing), activates itself once
every planned edge reports, and blocks application data until the room is active. Its manager is
elected per formation epoch, so a client checks the view before each manager command.

```ts
import { toRoomFormationDenial } from '@shared-web/browser/rallar.ts';

const created = await rallar.rooms.createAndSwitch({
    displayName: 'Ranked match',
    lifecyclePolicy: { preset: 'match' }
});
const room = rallar.rooms.session(created.group);
const formation = room.formation;
const stopRendering = formation.onChange((status) => renderFormation(status));

// Closed admission: everyone must be in before the plan. A plan covers the players in
// `activeSessions`, so wait for their presence, not for the member list.
const players = await rallar.rooms.waitForPresence(created.group, {
    expect: { min: 2 },
    timeoutMs: 60_000
});
if (players.status !== 'ready') {
    throw new Error(`Not enough players to plan: ${players.status}`);
}

async function isManager(): Promise<boolean> {
    const principalId = rallar.session()?.clientId;
    const view = await formation.readView();
    return principalId !== undefined && view.managerPrincipalIds.includes(principalId);
}

if (await isManager()) {
    await formation.plan();
}
const planned = await formation.waitForLayout({ timeoutMs: 10_000 });
if (planned.layout === undefined) {
    throw new Error(`No layout was published: ${planned.status}`);
}

if (await isManager()) {
    try {
        await formation.connect({ layout: planned.layout.identity });
    }
    catch (error) {
        if (toRoomFormationDenial(error)?.kind !== 'layout') {
            throw error;
        }
        // The plan was replaced, or the cached epoch fell behind, while we waited; the facade has
        // forgotten the refused layout or read the room through. A server-driven replacement has
        // no receipt to fence on, so wait for whatever the slot holds now and connect exactly that.
        const current = await formation.waitForLayout({ timeoutMs: 10_000 });
        if (current.layout === undefined) {
            throw new Error(`The current layout never arrived: ${current.status}`);
        }
        await formation.connect({ layout: current.layout.identity });
    }
}

// The preset activates at full coverage or fails the attempt at its 20 s deadline. A failed
// attempt returns the room to `forming` (plan again); a spent budget parks it in `dormant`.
const outcome = await formation.waitForStage('active', { timeoutMs: 60_000 });
if (outcome.status !== 'ready') {
    throw new Error(`The match did not activate: ${outcome.formation?.stage ?? outcome.status}`);
}
const transport = await rallar.rtc.waitForRoom(created.group, { timeoutMs: 10_000 });
if (transport.rtc.state !== 'open') {
    throw new Error(`Peers are not ready: ${transport.rtc.state}`);
}
stopRendering();
```

The plan covers the players the room's `activeSessions` lists when its layout is computed, which is
why the example waits for presence rather than members. `connect` dials the layout it names: a player
whose presence arrives after that layout was planned has no connection in it, and under `match` the
room activates without them and stays that way. `formation.readView()` then shows
`layoutStale: true` and `remediation: 'awaiting-application'`. The manager repairs it with the
`reconfigure` and `connect` steps below, checking the view before each, because a `reconfigure`
elects the manager again.

`pause()` and `resume()` halt and restore application data without dropping a connection.
`reconfigure({ landing: 'hold' })` publishes a new layout beside the live one; wait for it with
`waitForLayout({ after: receipt.causalRevision })`, `connect({ layout })` it, and the preset
activates it once its coverage reports. `reset()` returns the room to `dormant` and `start()` begins
a new series.

## Room Event Replay

Use replay when the browser may have missed state-sync events while offline or disconnected.

```ts
const result = await rallar.rooms.replayEvents(
    {
        roomId: 'lobby',
        eventTypes: [
            'member-joined',
            'session-connected',
            'session-disconnected'
        ],
        limit: 100,
        maxPages: 3
    },
    (event) => {
        applyRoomEvent(event);
    }
);

console.log(result.replayedCount, result.duplicateCount);
```

## WS Chat

Room handles scope outgoing messages. Their receive callbacks remain topic/type
listeners, so check the full incoming room target before using a message.

```ts
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';

interface ChatMessage {
    readonly text: string;
    readonly sentAt: number;
}

const room = await rallar.rooms.enter('lobby');
const chat = room.message<ChatMessage>('chat');

const unsubscribe = chat.onWs((payload, message) => {
    const target = readALTargetGroupRef(message.raw);
    if (target && isSameGroupRef(target, room.roomRef)) {
        appendChatMessage(message.senderId, payload.text);
    }
});

await chat.sendWs({ text: 'hello', sentAt: Date.now() });
```

## Realtime Player Updates

```ts
import { readALTargetGroupRef } from '@shared/al-contracts/al-contract.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';

interface PlayerUpdate {
    readonly roomRef: GroupRef;
    readonly x: number;
    readonly y: number;
    readonly heading: number;
}

const room = await rallar.rooms.enter('lobby');
const playerUpdates = room.realtime<PlayerUpdate>({
    laneId: 'realtime',
    waitTimeoutMs: 1000
});
const playerFallback = room.message<PlayerUpdate>('player');

playerUpdates.on((message) => {
    if (isSameGroupRef(message.data.roomRef, room.roomRef)) {
        updateRemotePlayer(message.peerId, message.data);
    }
});
playerFallback.onWs((payload, message) => {
    const target = readALTargetGroupRef(message.raw);
    if (
        target && isSameGroupRef(target, room.roomRef) &&
        isSameGroupRef(payload.roomRef, room.roomRef)
    ) {
        updateRemotePlayer(message.senderId, payload);
    }
});

const update: PlayerUpdate = { roomRef: room.roomRef, x: 10, y: 20, heading: 90 };
const result = await playerUpdates.send(update);

if (result.status === 'not-ready' || result.status === 'no-targets') {
    await playerFallback.sendWs(update);
}
```

A lane other than `reliable` or `realtime` must be declared in
`rtc.dataChannelLanes` before the first connection; the Motion setup below
shows how. Use `rallar.rtc.waitForRoomLane(...)` and `rallar.realtime.sendJson(...)`
directly only when you need custom peer selection or low-level readiness
diagnostics.

```ts
const readiness = await rallar.rtc.waitForRoomLane('lobby', 'realtime', {
    connect: true,
    timeoutMs: 1000,
    expect: { min: 1, max: 10 }
});

if (readiness.readyPeerIds.length > 0) {
    await rallar.realtime.sendJson({
        laneId: 'realtime',
        peerIds: readiness.readyPeerIds,
        data: { roomRef: room.roomRef, x: 10, y: 20, heading: 90 }
    });
}
```

## Rallar Motion Smoothing

This is a standalone initial setup for Motion. Run it instead of the browser
quickstart above, not after another recipe has connected. The setup declares
the dedicated lane in `rtc.dataChannelLanes`, so every connection this facade
opens carries it; list `DEFAULT_REALTIME_DATA_CHANNEL_LANE` too, because a
declared list replaces the default. The shared start options are reused by
post-login `start(...)`.

```ts
import { DEFAULT_REALTIME_DATA_CHANNEL_LANE } from '@shared-web/browser/rallar-realtime.ts';
import { rallar, type RallarStartOptions } from '@shared-web/browser/rallar.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { createRallarMotionBuffer } from '@shared/rallar-motion/mod.ts';
import type { RtcDataChannelLaneConfig } from '@shared/services/web-rtc-connection-service.ts';

interface PoseUpdate {
    readonly roomRef: GroupRef;
    readonly position: readonly [number, number, number];
    readonly velocity?: readonly [number, number, number];
    readonly seq: number;
}

const motionLaneConfig = {
    id: 'motion',
    label: 'rtc-motion',
    init: { ordered: false, maxRetransmits: 0 },
    flowControl: {
        overflow: 'replace-by-key',
        maxQueueItems: 8
    }
} satisfies RtcDataChannelLaneConfig;

const motionStartOptions = {
    connect: true,
    refreshRooms: true
} satisfies RallarStartOptions;

const motionSetup = {
    apiBaseUrl: 'http://localhost:8080',
    applicationId: 'game',
    workspaceId: 'default',
    rtc: {
        dataChannelLanes: [DEFAULT_REALTIME_DATA_CHANNEL_LANE, motionLaneConfig]
    },
    start: motionStartOptions
} as const;

let started = await rallar.setup(motionSetup);
if (!started.session) {
    await rallar.auth.login({ username: 'alice', password: 'secret' });
    started = await rallar.start(motionStartOptions);
}
if (!started.session) {
    throw new Error('Login required before entering a room');
}
const sessionId = started.session.sessionId;

const motion = createRallarMotionBuffer({
    interpolationDelayMs: 100,
    maxExtrapolationMs: 150
});

const room = await rallar.rooms.enter('lobby');
const motionUpdates = room.realtime<PoseUpdate>({
    laneId: 'motion',
    waitTimeoutMs: 1000,
    key: `pose:${sessionId}`
});

motionUpdates.on((message) => {
    if (!isSameGroupRef(message.data.roomRef, room.roomRef)) {
        return;
    }
    motion.push({
        entityId: message.peerId,
        observedAtEpochMs: message.receivedAtEpochMs,
        position: message.data.position,
        velocity: message.data.velocity,
        seq: message.data.seq,
        metadata: message.data
    });
});

const estimates = motion.sampleAll(Date.now());
for (const [peerId, estimate] of estimates) {
    renderRemotePeer(peerId, estimate.position);
}
```

### Adaptive Delay

Use adaptive delay when packet spacing jitters. Keep the timestamps
receiver-local. One tracker measures one arrival stream, so feed it from a
single remote peer's updates rather than from every peer.

```ts
import {
    createRallarMotionAdaptiveDelay,
    createRallarMotionBuffer
} from '@shared/rallar-motion/mod.ts';

const delay = createRallarMotionAdaptiveDelay({
    minDelayMs: 60,
    maxDelayMs: 220
});

const motion = createRallarMotionBuffer({
    readInterpolationDelayMs: delay.currentDelayMs,
    maxExtrapolationMs: 150
});

rallar.realtime.onJson<PoseUpdate>('motion', (message) => {
    if (!isSameGroupRef(message.data.roomRef, room.roomRef)) {
        return;
    }
    delay.pushObservedAt(message.receivedAtEpochMs);
    motion.push({
        entityId: message.peerId,
        observedAtEpochMs: message.receivedAtEpochMs,
        position: message.data.position,
        velocity: message.data.velocity,
        seq: message.data.seq
    });
});
```

### Thresholded Pose Sending

Use the send gate when pose traffic should be capped by cadence and by
meaningful movement.

```ts
import { toCanonicalGroupRef } from '@shared/api/group-types.ts';
import { createRallarMotionSendGate } from '@shared/rallar-motion/mod.ts';

const poseGate = createRallarMotionSendGate({
    cadenceMs: 50,
    idleCadenceMs: 500,
    forceSendAfterMs: 2_000,
    minPositionDelta: 0.02,
    minRotationDelta: 0.01
});

const nextPose: PoseUpdate = {
    roomRef: room.roomRef,
    position: [1, 0, 0],
    velocity: [0.5, 0, 0],
    seq: 1
};

const decision = poseGate.check(nextPose, Date.now());
if (decision.shouldSend) {
    poseGate.recordSent(nextPose, Date.now());
    const motionSendResult = await motionUpdates.send(nextPose);
    if (motionSendResult.status !== 'sent') {
        console.warn(
            'Motion delivery degraded',
            motionSendResult.status,
            motionSendResult.reason
        );
    }
}
```

### Correction Blending

Use correction blending in a render loop when a remote estimate moves a small
distance away from the rendered object. Large jumps should snap.

```ts
import { createRallarMotionCorrectionBlender } from '@shared/rallar-motion/mod.ts';

const corrections = createRallarMotionCorrectionBlender({
    blendDurationMs: 100,
    snapPositionDelta: 4,
    rotationWrap: { period: Math.PI * 2 }
});

corrections.correct({
    current: renderedPose,
    target: estimate,
    nowEpochMs: performance.now()
});

const blended = corrections.sample(performance.now());
if (blended) {
    renderRemotePeer(peerId, blended.position, blended.rotation);
}
```

### Teleport-Safe Interpolation

Enable discontinuity handling for games with respawns, portals, dashes, or
anchor relocalization.

```ts
const motion = createRallarMotionBuffer({
    interpolationDelayMs: 100,
    discontinuity: {
        enabled: true,
        maxPositionDelta: 8,
        maxSpeed: 40
    }
});
```

## Wait For WebSocket

```ts
const ws = await rallar.ws.waitForOpen({ timeoutMs: 1000 });

if (ws.status !== 'open') {
    showOfflineBanner(ws.status);
}
```

## Browser Local Settings

```ts
interface Settings {
    readonly volume: number;
    readonly showHints: boolean;
}

const settings = await rallar.data.open<Settings>('settings', {
    scope: 'principal',
    durability: 'write-through'
});

await settings.set('ui', {
    volume: 0.8,
    showHints: true
});

const current = await settings.get('ui');
```

## Browser Drafts With Write-Behind

```ts
interface Draft {
    readonly body: string;
    readonly updatedAt: number;
}

const drafts = await rallar.data.open<Draft>('drafts', {
    scope: 'principal',
    durability: 'write-behind',
    hydrate: 'lazy',
    sync: true,
    ttlMs: 7 * 24 * 60 * 60 * 1000
});

await drafts.updateOrCreate('room:lobby', (current) => ({
    body: current?.body ?? '',
    updatedAt: Date.now()
}));

await drafts.whenIdle();
```

## Room CRDT Document

```ts
import { toCanonicalGroupRef } from '@shared/api/group-types.ts';

const room = await rallar.rooms.enter('lobby');
const doc = await rallar.crdt.open('room-checklist', {
    documentType: 'checklist',
    documentId: room.roomId,
    scope: {
        kind: 'room',
        roomRef: toCanonicalGroupRef(room.roomRef)
    },
    transport: 'ws-then-rtc'
});

doc.subscribe((snapshot) => {
    renderChecklist(snapshot.value);
});

const applied = await doc.applyLocal({
    kind: 'batch',
    operations: [
        {
            kind: 'orset.add',
            path: ['items'],
            elementId: crypto.randomUUID(),
            value: {
                text: 'Inspect north entrance',
                done: false
            }
        }
    ]
});
applied.foldLeft((refusal) => {
    showTooLarge(refusal.payloadBytes, refusal.maxPayloadBytes);
});

const health = doc.health();
console.log(
    health.pendingUpdateCount,
    health.failedPendingUpdateCount,
    health.lastServerAppendSequence
);
```

`applyLocal` and the ten other mutation methods answer
`Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope>`. `Right` is the
update envelope of an applied edit, also when the send was deferred or failed
for a reason that can pass. `Left` is
`{ kind: 'refused', reason: 'oversized', payloadBytes, maxPayloadBytes }`: the
page measured the edit's update, counted after encryption, before applying it,
and it is over the update topic's limit (its declared limit, 16 KiB by
default, else the router's advertised limit when the server carries the topic)
or the page's own payload limit. The edit was not applied, and nothing of it is
stored or sent. Keep each edit under the limit. Before the page has read any
topic policy it knows only its own limit, so an edit then is applied and answers
`Right`; when its send is later refused, it stays pending and the application
learns of it from `failedPendingUpdates()` and `health()`. See
[A refused update](rallar-crdt-guide.md#a-refused-update).

## Media Calls

```ts
const stream = await navigator.mediaDevices.getUserMedia({
    audio: true,
    video: true
});

await rallar.media.setLocalStream(stream);

rallar.media.onRemoteStream(({ peerId, stream }) => {
    attachRemoteVideo(peerId, stream);
});

await rallar.media.setAudioEnabled(false);
await rallar.media.stopLocal('all');
```

## Server Quickstart

```ts
const grantedTopics = new WsGrantedTopicSet();

const runtime = createRallarMiddleware({
    inbox: queueBox,
    outbox: queueBox,
    webSocketServer,
    wsRuntimeName: 'api-v1',
    findGroupSnapshotByRef: (ref) => groupSnapshotCache.findByRef(ref),
    inboundStores,
    outboundStores,
    createGroupStateInboxService,
    createTopologyInboxService,
    createRtcRttInboxService,
    createAppClientInboxService,
    createAppAuthInboxService,
    createAppAdminInboxService,
    createAppCrdtInboxService,
    resilience: {
        inbox: resilienceInbox,
        outbox: resilienceOutbox,
        appInbox: resilienceAppInbox,
        appOutbox: resilienceAppOutbox
    },
    clientsRepository,
    groupsRepository,
    grantedTopics
});

const server = createRallarServerApplication({
    runtime,
    repositories,
    appDataRepository,
    nowEpochMs: Date.now,
    ws: { grantedTopics },
    systemInstallers,
    routeInstallers: {
        webSocket: installWsRoutes,
        rest: [installAuthRoutes, installStateRoutes]
    }
});

server.installSystemTopics();
server.installWebSocketLifecycle();
server.mountWebSocket(app);
server.mountRest(app);
server.start();
```

One `WsGrantedTopicSet` goes to both the middleware and the router (`ws`): the
router's granted topic definitions fill it, and the target resolver and the
dispatch re-check read it.

## Server Topic

```ts
server.ws.defineTopic<{ text: string; }>({
    topicId: 'room.chat',
    typeId: 'room.chat.v1',
    scope: 'room',
    participation: 'members',
    validate: (payload) =>
        typeof payload === 'object' &&
        payload !== null &&
        typeof (payload as { text?: unknown; }).text === 'string',
    fanout: 'outbox'
});
```

`participation: 'members'` lets every active member publish and reaches every
live member session. A room topic that only some members may publish on, or
receive, is a granted topic. It is granted when its id starts with
`room.granted.`, which needs no definition, or when it is declared
`participation: 'granted'` with the server producers that may publish on it.

On either kind, owners and admins grant members `publish` and `subscribe` on
that exact topic through the publication-grant routes, and the browser channel
on it declares `access: 'granted'`. A server publish of a room message on
a granted topic needs the declaration and names its `producerId`:

```ts
server.ws.defineTopic<{ headline: string; }>({
    topicId: 'room.feed',
    typeId: 'feed.item.v1',
    scope: 'room',
    participation: 'granted',
    serverProducerIds: ['feed-service'],
    fanout: 'outbox'
});

await server.ws.publish({ message: feedMessage, producerId: 'feed-service' });
```

A member without a `publish` grant is refused `no-publish-grant`. A granted room
multicast also rides RTC, signed by its sender's session and verified at every
hop; a frozen session that has not subscribed answers `not-subscribed`, and the
receipt records it outside the audience. A browser session receives a granted
topic only after it subscribes, holding `subscribe`, on a granted channel bound
to its room:

```ts
const room = rallar.rooms.session();
const feed = room.message<{ headline: string; }>({
    topicId: 'room.feed',
    typeId: 'feed.item.v1',
    purpose: 'notification',
    access: 'granted'
});
const subscription = feed.subscribe((item) => showHeadline(item.headline));
await subscription.wait(); // 'active', or 'refused' without a subscribe grant
```

Owners and admins grant with
`rooms.grantTopic({ room, principalId }, 'room.feed', { publish: false, subscribe: true })`
(see `docs/rallar-api-reference.md`, Group Policy And State Routes and WS And
RTC Messages).
