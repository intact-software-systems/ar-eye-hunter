import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { test } from 'bun:test';
import assert from 'node:assert/strict';

import type { GroupLifecyclePolicyRead } from '@shared-server/rallar-system/group-state/persistence/group-lifecycle-policy-repository.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { createWsServerTargetResolver } from '@shared-server/rallar-system/websocket/targets/create-ws-server-target-resolver.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALBroadcastMessage, newALMulticastMessage, toALGroupTargetKey } from '@shared/al-contracts/al-contract.ts';
import { newALEventRoute } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_RECEIPT_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALNackPayload, decodeALReceiptPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import { newALAckControlMessage, type ALReceiptPayload } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALWireText } from '@shared/al-contracts/wire-form/to-al-wire-text.ts';
import type { ALOutboundCapturedPolicy } from '@shared/alm/outbound/admission/al-outbound-admission-validation.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import { resolveGroupLifecyclePolicyPreset } from '@shared/api/group-lifecycle/group-lifecycle-policy-presets.ts';
import type { GroupMember, GroupPresenceSession } from '@shared/api/group-types.ts';
import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toError } from '@shared/resilience/to-error.ts';
import type {
    WsQueueBoxServerReceiptObservation,
    WsQueueBoxServerReceiptObserver
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-observation.ts';
import {
    createDefaultWsQueueBoxServerService,
    type WsQueueBoxServerService
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { createTestGroup } from '../../../../packages/tests/create-test-group.ts';
import { createOpenTestWebSocket } from '../../../../packages/tests/shared-server/rallar-system/websocket/test-support/open-test-websocket.ts';
import { decodeSentALMessage } from '../../../../packages/tests/shared/al-contracts/wire-form/decode-sent-al-message.ts';
import { attachTestWebSocket } from '../../../../packages/tests/shared/websocket/attach-test-web-socket.ts';
import { createApiV1RoomWsAuthorizer } from '../../src/services/ws-topic-room-authorizer.ts';
import { waitUntil } from '../wait-for.ts';

interface RoomDeliveryState {
    current: GroupSnapshot | undefined;
    cached: GroupSnapshot | undefined;
    policy: GroupLifecyclePolicyRead;
    authorityReads: number;
}

interface RoomDeliveryHarness {
    readonly state: RoomDeliveryState;
    readonly connectionScopes: Map<string, StateScope>;
    readonly server: JsonWebSocketServer;
    readonly service: WsQueueBoxServerService;
    readonly router: RallarServerWsRouter;
    readonly outbox: InMemoryQueueBox;
}

const ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const ROOM_SCOPE: StateScope = { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId };

for (const cacheState of ['absent', 'before-presence', 'wrong-scope'] as const) {
    test(`room live delivery uses current authority with ${cacheState} local cache`, async () => {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            const snapshot = createRoomSnapshot();
            harness.state.cached = cacheState === 'absent' ? undefined : {
                ...snapshot,
                group: { ...snapshot.group, workspaceId: cacheState === 'wrong-scope' ? 'other-workspace' : ROOM.workspaceId },
                causalRevision: { groupRevision: 2, presenceRevision: 0 },
                activeSessions: [],
                onlineMemberCount: 0
            };
            const cachedBefore = harness.state.cached;
            const senderFrames = addRecordingConnection(harness.server, 'alice');
            const recipientFrames = addRecordingConnection(harness.server, 'bob');
            const outsiderFrames = addRecordingConnection(harness.server, 'outsider');
            const message = roomMessage();

            await harness.router.route(message);

            assert.deepEqual(senderFrames, []);
            assert.deepEqual(recipientFrames, [toALWireText(message)]);
            assert.deepEqual(outsiderFrames, []);
            assert.equal(harness.state.authorityReads, 1);
            assert.equal(harness.state.cached, cachedBefore);
            assert.deepEqual(await harness.outbox.getAllKeys(), []);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    });
}

test('room delivery excludes revoked or expired recipients even when cache and sockets retain them', async () => {
    for (const revocation of ['member', 'session', 'expiry'] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            const snapshot = createRoomSnapshot(['alice', 'bob', 'carol']);
            harness.state.current = {
                ...snapshot,
                members: snapshot.members.map((member): GroupMember =>
                    member.principalId === 'bob' && revocation === 'member'
                        ? { ...member, status: 'removed', removed: snapshot.group.updated, left: null, banned: null }
                        : member
                ),
                activeSessions: snapshot.activeSessions.filter((session) => revocation !== 'session' || session.sessionId !== 'bob')
                    .map((session): GroupPresenceSession =>
                        session.sessionId === 'bob' && revocation === 'expiry'
                            ? { ...session, expiresAtEpochMs: 1 }
                            : session
                    )
            };
            const senderFrames = addRecordingConnection(harness.server, 'alice');
            const revokedFrames = addRecordingConnection(harness.server, 'bob');
            const remainingFrames = addRecordingConnection(harness.server, 'carol');
            const message = roomMessage();

            await harness.router.route(message);

            assert.deepEqual(senderFrames, []);
            assert.deepEqual(revokedFrames, []);
            assert.deepEqual(remainingFrames, [toALWireText(message)]);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('current room denial emits its typed NACK without using a permissive recipient cache', async () => {
    for (
        const { denial, reason } of [
            { denial: 'missing', reason: 'unauthorized' },
            { denial: 'scope', reason: 'unauthorized' },
            { denial: 'group', reason: 'unauthorized' },
            { denial: 'member', reason: 'membership-fenced' },
            { denial: 'session', reason: 'membership-fenced' },
            { denial: 'version', reason: 'not-yet-in-sync' },
            { denial: 'roster', reason: 'not-yet-in-sync' },
            { denial: 'policy', reason: 'unauthorized' },
            { denial: 'halted', reason: 'unauthorized' }
        ] as const
    ) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            const snapshot = createRoomSnapshot();
            harness.state.current = denial === 'missing' ? undefined : {
                ...snapshot,
                group: {
                    ...snapshot.group,
                    workspaceId: denial === 'scope' ? 'wrong-workspace' : ROOM.workspaceId,
                    groupId: denial === 'group' ? 'wrong-room' : ROOM.groupId,
                    lifecycleState: denial === 'policy' ? 'forming' : 'active',
                    transportState: denial === 'halted' ? 'halted' : 'flowing'
                },
                members: snapshot.members.map((member): GroupMember =>
                    member.principalId === 'alice' && denial === 'member'
                        ? { ...member, status: 'banned', banned: snapshot.group.updated, left: null, removed: null }
                        : member
                ),
                activeSessions: denial === 'session' ? snapshot.activeSessions.filter((session) => session.sessionId !== 'alice') : snapshot.activeSessions
            };
            harness.state.policy = { status: 'present', policy: resolveGroupLifecyclePolicyPreset('match') };
            const senderFrames = addRecordingConnection(harness.server, 'alice');
            const recipientFrames = addRecordingConnection(harness.server, 'bob');
            const message = roomMessage({
                minSnapshotVersion: denial === 'version' ? 3 : undefined,
                rosterVersion: denial === 'roster' ? 2 : undefined
            });

            await harness.router.route(message);

            assert.equal(senderFrames.length, 1);
            const nack = decodeSentALMessage(senderFrames[0]!);
            assert.notEqual(nack.route.topicId, 'room.chat');
            assert.equal(decodeALNackPayload(JSON.parse(nack.payload.resource)).reason, reason, denial);
            assert.deepEqual(recipientFrames, []);
            assert.deepEqual(await harness.outbox.getAllKeys(), []);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('a room send behind the server snapshot is retained at ingress with its advisory NACK and delivered once the snapshot advances', async () => {
    for (const floor of ['version', 'roster'] as const) {
        const observations: WsQueueBoxServerReceiptObservation[] = [];
        const harness = createRoomDeliveryHarness(undefined, (event) => observations.push(event));
        let bodyFailed = false;
        try {
            harness.router.install();
            const senderFrames = addRecordingConnection(harness.server, 'alice');
            const recipientFrames = addRecordingConnection(harness.server, 'bob');
            const message = roomMessage(floor === 'version' ? { minSnapshotVersion: 3 } : { rosterVersion: 2 });

            const accepted = await harness.service.acceptIncomingMessage(message, 'alice');

            assert.deepEqual(accepted.right, { kind: 'pending-admission' }, floor);
            assert.equal(senderFrames.length, 1, floor);
            const nack = decodeSentALMessage(senderFrames[0]!);
            assert.equal(decodeALNackPayload(JSON.parse(nack.payload.resource)).reason, 'not-yet-in-sync', floor);
            await new Promise((resolve) => setTimeout(resolve, 120));
            assert.deepEqual(recipientFrames, [], floor);
            const expected = {
                kind: 'business-socket-decision',
                serverPeerId: 'room-authority-delivery',
                msgId: message.id.msgId,
                senderId: 'alice',
                typeId: 'chat.message.v1',
                topicId: 'room.chat',
                traceId: 'trace-ws-room-authority-delivery',
                connectionId: 'alice',
                fromPeerId: 'alice',
                authenticatedScope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
                scopeDisposition: 'authorized',
                outcome: 'pending-admission',
                rejectionCode: undefined,
                notAdmittedReason: undefined
            };
            console.log(
                'Pending business socket effects:',
                JSON.stringify({ floor, acceptance: accepted.right?.kind, advisoryNack: 'not-yet-in-sync', recipientFrames })
            );
            assert.deepEqual(observations, [expected], floor);

            const snapshot = createRoomSnapshot();
            harness.state.current = { ...snapshot, group: { ...snapshot.group, snapshotVersion: 3, rosterVersion: 2 } };
            await waitForRoomFrames(() => recipientFrames.length > 0);

            assert.deepEqual(recipientFrames.map((frame) => decodeSentALMessage(frame).id), [message.id], floor);
            assert.equal(senderFrames.length, 1, floor);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('room broadcast exclusions preserve an empty authoritative audience without cache fallback', async () => {
    const harness = createRoomDeliveryHarness();
    let bodyFailed = false;
    try {
        const snapshot = createRoomSnapshot();
        harness.state.current = { ...snapshot, activeSessions: snapshot.activeSessions.filter((session) => session.sessionId === 'alice') };
        const senderFrames = addRecordingConnection(harness.server, 'alice');
        const staleFrames = addRecordingConnection(harness.server, 'bob');
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'alice',
            route: newALEventRoute('room.chat', ROOM.groupId, 'excluded'),
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: { text: 'hello' },
            options: {
                groupRef: ROOM,
                exceptPeerIds: ['alice']
            }
        });

        await harness.router.route(message);

        assert.deepEqual(senderFrames, []);
        assert.deepEqual(staleFrames, []);
        assert.deepEqual(await harness.outbox.getAllKeys(), []);
    }
    catch (caught) {
        bodyFailed = true;
        throw toError(caught);
    }
    finally {
        await disposeRoomDeliveryHarness(harness, bodyFailed);
    }
});

test('room reconnect delivers to the current open socket and ignores delayed old-generation close', async () => {
    const harness = createRoomDeliveryHarness();
    let bodyFailed = false;
    try {
        harness.state.cached = undefined;
        const oldSocket = createOpenTestWebSocket();
        const oldFrames: string[] = [];
        oldSocket.send = (frame) => oldFrames.push(String(frame));
        attachTestWebSocket(harness.server, new ConnectionContext({ id: 'bob', socket: oldSocket }));
        const currentFrames = addRecordingConnection(harness.server, 'bob');
        oldSocket.dispatchEvent(new CloseEvent('close'));
        const message = roomMessage();

        await harness.router.route(message);

        assert.deepEqual(oldFrames, []);
        assert.deepEqual(currentFrames, [toALWireText(message)]);
        harness.server.connections.delete('bob');
        await harness.router.route(message);
        assert.deepEqual(currentFrames, [toALWireText(message)]);
    }
    catch (caught) {
        bodyFailed = true;
        throw toError(caught);
    }
    finally {
        await disposeRoomDeliveryHarness(harness, bodyFailed);
    }
});

test('transformed proxy targets never inherit the source room authoritative audience', async () => {
    const harness = createRoomDeliveryHarness();
    let bodyFailed = false;
    try {
        harness.state.cached = undefined;
        const sourceFrames = addRecordingConnection(harness.server, 'alice');
        const proxyFrames = addRecordingConnection(harness.server, 'outsider');
        harness.router.proxy({
            from: { topicId: 'room.chat' },
            targets: () => ({ mode: 'unicast', toPeerId: 'outsider' }),
            suppressDefaultFanout: true
        });
        const message = roomMessage();

        await harness.router.route(message, {
            kind: 'ws-client',
            peerId: 'alice',
            authenticatedScope: { applicationId: ROOM.applicationId, workspaceId: ROOM.workspaceId }
        });

        assert.deepEqual(sourceFrames, []);
        assert.deepEqual(proxyFrames, [toALWireText({ ...message, targets: { mode: 'unicast', toPeerId: 'outsider' } })]);
    }
    catch (caught) {
        bodyFailed = true;
        throw toError(caught);
    }
    finally {
        await disposeRoomDeliveryHarness(harness, bodyFailed);
    }
});

test('generic custom authorization retains its explicit resolver-owned audience', async () => {
    for (const decision of [true, { authorized: true }] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            const frames = addRecordingConnection(harness.server, 'bob');
            const router = new RallarServerWsRouter(harness.service, {
                grantedTopics: new WsGrantedTopicSet(),
                fastMessages: NO_FAST_MESSAGES,
                authorizeRoomMessage: () => decision
            });
            const message = roomMessage();

            await router.route(message);

            assert.deepEqual(frames, [toALWireText(message)]);
            assert.equal(harness.state.authorityReads, 0);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('room delivery rechecks session expiry and open sockets after awaited handlers', async () => {
    let nowEpochMs = Date.now();
    const harness = createRoomDeliveryHarness(() => nowEpochMs);
    let bodyFailed = false;
    try {
        const senderFrames = addRecordingConnection(harness.server, 'alice');
        const recipientFrames = addRecordingConnection(harness.server, 'bob');
        harness.router.on({ topicId: 'room.chat' }, async () => {
            await Promise.resolve();
            nowEpochMs = 4_000_000_000_001;
            harness.server.connections.delete('bob');
        });

        await harness.router.route(roomMessage());

        assert.deepEqual(senderFrames, []);
        assert.deepEqual(recipientFrames, []);
        assert.equal(harness.state.authorityReads, 1);
    }
    catch (caught) {
        bodyFailed = true;
        throw toError(caught);
    }
    finally {
        await disposeRoomDeliveryHarness(harness, bodyFailed);
    }
});

test('a handler cannot reuse room authority after changing the target scope or exclusions', async () => {
    for (const mutation of ['scope', 'exclusions'] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            const frames = addRecordingConnection(harness.server, 'bob');
            harness.router.on({ topicId: 'room.chat' }, async (message) => {
                await Promise.resolve();
                assert.equal(message.raw.targets?.mode, 'broadcast');
                Object.assign(
                    message.raw.targets!,
                    mutation === 'scope'
                        ? { groupRef: { ...ROOM, workspaceId: 'other-workspace' } }
                        : { exceptPeerIds: [] }
                );
            });
            const message = newALBroadcastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'alice',
                route: newALEventRoute('room.chat', ROOM.groupId, 'changed-target'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: {
                    text: 'hello'
                },
                options: {
                    groupRef: ROOM,
                    exceptPeerIds: ['bob']
                }
            });

            await harness.router.route(message);

            assert.deepEqual(frames, []);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('a socket closed during an awaited handler receives no authoritative live frame', async () => {
    const harness = createRoomDeliveryHarness();
    let bodyFailed = false;
    try {
        const socket = createOpenTestWebSocket();
        let readyState: number = WebSocket.OPEN;
        Object.defineProperty(socket, 'readyState', { get: () => readyState });
        const frames: string[] = [];
        socket.send = (frame) => frames.push(String(frame));
        attachTestWebSocket(harness.server, new ConnectionContext({ id: 'bob', socket }));
        harness.router.on({ topicId: 'room.chat' }, async () => {
            await Promise.resolve();
            readyState = WebSocket.CLOSED;
        });

        await harness.router.route(roomMessage());

        assert.deepEqual(frames, []);
        assert.equal(harness.state.authorityReads, 1);
    }
    catch (caught) {
        bodyFailed = true;
        throw toError(caught);
    }
    finally {
        await disposeRoomDeliveryHarness(harness, bodyFailed);
    }
});

test('a WS-carried receiver room multicast queues durable delivery to the other admitted members, never its origin, and answers it with receipts', async () => {
    const harness = createRoomDeliveryHarness();
    let bodyFailed = false;
    try {
        const snapshot = createRoomSnapshot(['alice', 'bob', 'carol']);
        harness.state.current = snapshot;
        harness.state.cached = snapshot;
        harness.router.defineTopic({ participation: 'members', topicId: 'room.chat', fanout: 'outbox' });
        harness.router.install();
        const senderFrames = addRecordingConnection(harness.server, 'alice');
        const bobFrames = addRecordingConnection(harness.server, 'bob');
        const carolFrames = addRecordingConnection(harness.server, 'carol');
        const message = newALMulticastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'alice',
            route: newALEventRoute('room.chat', ROOM.groupId, 'fallback-durable'),
            groupRef: ROOM,
            typeId: 'chat.message.v1',
            resource: {
                text: 'over the fallback carrier'
            },
            options: {
                ttlMs: 30_000,
                orderingKey: toALGroupTargetKey(ROOM),
                reliability: 'at-least-once',
                ack: 'receiver',
                ownership: 'shared',
                overlayId: toScopedOverlayId(ROOM)
            }
        });

        const accepted = await harness.service.acceptIncomingMessage(message, 'alice');
        assert.deepEqual(accepted.right, { kind: 'admitted' });
        const roomFrames = (frames: readonly string[]) => frames.filter((frame) => decodeSentALMessage(frame).route.topicId === 'room.chat');
        await waitForRoomFrames(() => roomFrames(bobFrames).length + roomFrames(carolFrames).length >= 2);

        // The room message is a row; the origin's admitted receipt went to its socket on this instance and is none.
        assert.deepEqual(readReceipts(senderFrames).map((receipt) => receipt.phase), ['admitted']);
        assert.equal((await harness.outbox.getAllKeys()).filter((key) => key.topicId === 'AL_OUTBOUND_MESSAGE').length, 1);
        assert.deepEqual(roomFrames(bobFrames).map((frame) => decodeSentALMessage(frame).id), [message.id]);
        assert.deepEqual(roomFrames(carolFrames).map((frame) => decodeSentALMessage(frame).id), [message.id]);
        assert.deepEqual(roomFrames(senderFrames), []);

        for (const recipient of ['bob', 'carol']) {
            await harness.service.acceptIncomingMessage(receiverAck(message, recipient), recipient);
        }
        await waitForRoomFrames(() => readReceipts(senderFrames).length >= 2);
        assert.deepEqual(readReceipts(senderFrames).map((receipt) => [receipt.phase, receipt.confirmedRecipientPeerIds]), [
            ['admitted', []],
            ['complete', ['bob', 'carol']]
        ]);
        assert.deepEqual(readReceipts(senderFrames)[0]?.expectedRecipientPeerIds, ['bob', 'carol']);
        assert.equal(readReceipts(senderFrames)[0]?.snapshotVersion, 2);
    }
    catch (caught) {
        bodyFailed = true;
        throw toError(caught);
    }
    finally {
        await disposeRoomDeliveryHarness(harness, bodyFailed);
    }
});

test('a server publication that names an ordering key is published with the sequence its outbound minted, and delivered with it', async () => {
    const harness = createRoomDeliveryHarness();
    let bodyFailed = false;
    try {
        const aliceFrames = addRecordingConnection(harness.server, 'alice');
        const bobFrames = addRecordingConnection(harness.server, 'bob');

        const published = [
            await harness.router.publish({ message: serverTrackNotice(harness.router.serverPeerId, 'notice-1'), fanout: 'outbox' }),
            await harness.router.publish({ message: serverTrackNotice(harness.router.serverPeerId, 'notice-2'), fanout: 'outbox' })
        ];
        await waitForRoomFrames(() => readNoticeOrderings(aliceFrames).length + readNoticeOrderings(bobFrames).length >= 4);

        const minted = [1, 2].map((seq) => ({ orderingKey: 'notice-track', epoch: 1, seq }));
        assert.deepEqual(published.map((result) => [result.status, result.message.ordering]), [
            ['queued-outbox', minted[0]],
            ['queued-outbox', minted[1]]
        ]);
        assert.deepEqual(readNoticeOrderings(aliceFrames), minted);
        assert.deepEqual(readNoticeOrderings(bobFrames), minted);
    }
    catch (caught) {
        bodyFailed = true;
        throw toError(caught);
    }
    finally {
        await disposeRoomDeliveryHarness(harness, bodyFailed);
    }
});

test('a principal broadcast in a room reaches the live sessions of that principal in the room alone, and its receipt and outbox row expect them', async () => {
    for (const fanout of ['live-only', 'outbox'] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            harness.state.current = createSecondSessionSnapshot();
            harness.state.cached = createSecondSessionSnapshot();
            harness.router.defineTopic({ participation: 'members', topicId: 'room.chat', fanout });
            harness.router.install();
            const frames = Object.fromEntries(
                ['alice', 'alice-2', 'alice-elsewhere', 'bob', 'carol'].map((sessionId) => [sessionId, addRecordingConnection(harness.server, sessionId)])
            );
            const message = audienceMessage('bob', {
                mode: 'broadcast',
                scope: 'principal',
                groupRef: ROOM,
                principalRef: { ...ROOM_SCOPE, principalId: 'alice' }
            });

            const accepted = await harness.service.acceptIncomingMessage(message, 'bob');
            assert.deepEqual(accepted.right, { kind: 'admitted' }, fanout);
            await waitForRoomFrames(() => readChatIds(frames['alice']!).length + readChatIds(frames['alice-2']!).length >= 2);

            assert.deepEqual(readChatIds(frames['alice']!), [message.id.msgId], fanout);
            assert.deepEqual(readChatIds(frames['alice-2']!), [message.id.msgId], fanout);
            for (const outside of ['alice-elsewhere', 'bob', 'carol']) {
                assert.deepEqual(readChatIds(frames[outside]!), [], `${fanout} ${outside}`);
            }
            assert.deepEqual(readReceipts(frames['bob']!)[0]?.expectedRecipientPeerIds, ['alice', 'alice-2'], fanout);
            if (fanout === 'outbox') {
                assert.deepEqual((await readCapturedOutboxPolicy(harness, message))?.admittedAudience, ['alice', 'alice-2']);
            }
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('a principal broadcast to the sender\'s own principal reaches that principal\'s other session in the room alone, and its receipt expects it', async () => {
    for (const fanout of ['live-only', 'outbox'] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            harness.state.current = createSecondSessionSnapshot();
            harness.state.cached = createSecondSessionSnapshot();
            harness.router.defineTopic({ participation: 'members', topicId: 'room.chat', fanout });
            harness.router.install();
            const frames = Object.fromEntries(
                ['alice', 'alice-2', 'bob', 'carol'].map((sessionId) => [sessionId, addRecordingConnection(harness.server, sessionId)])
            );
            const message = audienceMessage('alice', {
                mode: 'broadcast',
                scope: 'principal',
                groupRef: ROOM,
                principalRef: { ...ROOM_SCOPE, principalId: 'alice' }
            });

            const accepted = await harness.service.acceptIncomingMessage(message, 'alice');
            assert.deepEqual(accepted.right, { kind: 'admitted' }, fanout);
            await waitForRoomFrames(() => readChatIds(frames['alice-2']!).length >= 1);
            await letRoomFramesArrive();

            assert.deepEqual(readChatIds(frames['alice-2']!), [message.id.msgId], fanout);
            for (const outside of ['alice', 'bob', 'carol']) {
                assert.deepEqual(readChatIds(frames[outside]!), [], `${fanout} ${outside}`);
            }
            assert.deepEqual(readReceipts(frames['alice']!)[0]?.expectedRecipientPeerIds, ['alice-2'], fanout);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('a principal broadcast whose principal has no live session in the room reaches no one and is answered with one empty admitted receipt', async () => {
    for (const fanout of ['live-only', 'outbox'] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            const snapshot = createRoomSnapshot(['alice', 'bob', 'carol']);
            harness.state.current = { ...snapshot, activeSessions: snapshot.activeSessions.filter((session) => session.principalId !== 'carol') };
            harness.router.defineTopic({ participation: 'members', topicId: 'room.chat', fanout });
            harness.router.install();
            const frames = Object.fromEntries(['alice', 'bob', 'carol'].map((sessionId) => [sessionId, addRecordingConnection(harness.server, sessionId)]));
            const message = audienceMessage('bob', {
                mode: 'broadcast',
                scope: 'principal',
                groupRef: ROOM,
                principalRef: { ...ROOM_SCOPE, principalId: 'carol' }
            });

            const accepted = await harness.service.acceptIncomingMessage(message, 'bob');
            await letRoomFramesArrive();

            assert.deepEqual(accepted.right, { kind: 'admitted' }, fanout);
            for (const sessionId of ['alice', 'bob', 'carol']) {
                assert.deepEqual(readChatIds(frames[sessionId]!), [], `${fanout} ${sessionId}`);
            }
            assert.deepEqual(readReceipts(frames['bob']!).map((receipt) => [receipt.phase, receipt.expectedRecipientPeerIds]), [['admitted', []]], fanout);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('a principal broadcast stamped beyond the server roster is retained at ingress and delivered to that principal once the roster advances', async () => {
    for (const fanout of ['live-only', 'outbox'] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            harness.state.current = createSecondSessionSnapshot();
            harness.state.cached = createSecondSessionSnapshot();
            harness.router.defineTopic({ participation: 'members', topicId: 'room.chat', fanout });
            harness.router.install();
            const frames = Object.fromEntries(
                ['alice', 'alice-2', 'bob', 'carol'].map((sessionId) => [sessionId, addRecordingConnection(harness.server, sessionId)])
            );
            const message = audienceMessage('bob', {
                mode: 'broadcast',
                scope: 'principal',
                groupRef: ROOM,
                principalRef: { ...ROOM_SCOPE, principalId: 'alice' },
                rosterVersion: 2
            });

            const accepted = await harness.service.acceptIncomingMessage(message, 'bob');

            assert.deepEqual(accepted.right, { kind: 'pending-admission' }, fanout);
            assert.equal(decodeALNackPayload(JSON.parse(decodeSentALMessage(frames['bob']![0]!).payload.resource)).reason, 'not-yet-in-sync');
            const current = createSecondSessionSnapshot();
            harness.state.current = { ...current, group: { ...current.group, rosterVersion: 2 } };
            await waitForRoomFrames(() => readChatIds(frames['alice']!).length + readChatIds(frames['alice-2']!).length >= 2);

            assert.deepEqual(readChatIds(frames['alice']!), [message.id.msgId], fanout);
            assert.deepEqual(readChatIds(frames['alice-2']!), [message.id.msgId], fanout);
            assert.deepEqual(readChatIds(frames['carol']!), [], fanout);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('a room broadcast from a client reaches the other live sessions in the room and never its sender', async () => {
    for (const fanout of ['live-only', 'outbox'] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            harness.state.current = createRoomSnapshot(['alice', 'bob', 'carol']);
            harness.state.cached = createRoomSnapshot(['alice', 'bob', 'carol']);
            harness.router.defineTopic({ participation: 'members', topicId: 'room.chat', fanout });
            harness.router.install();
            const frames = Object.fromEntries(['alice', 'bob', 'carol'].map((sessionId) => [sessionId, addRecordingConnection(harness.server, sessionId)]));
            const message = audienceMessage('alice', { mode: 'broadcast', scope: 'room', groupRef: ROOM });

            const accepted = await harness.service.acceptIncomingMessage(message, 'alice');
            assert.deepEqual(accepted.right, { kind: 'admitted' }, fanout);
            await waitForRoomFrames(() => readChatIds(frames['bob']!).length + readChatIds(frames['carol']!).length >= 2);

            assert.deepEqual(readChatIds(frames['bob']!), [message.id.msgId], fanout);
            assert.deepEqual(readChatIds(frames['carol']!), [message.id.msgId], fanout);
            assert.deepEqual(readChatIds(frames['alice']!), [], fanout);
            assert.deepEqual(readReceipts(frames['alice']!)[0]?.expectedRecipientPeerIds, ['bob', 'carol'], fanout);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('a room broadcast with a fixed list reaches the listed sessions in the room alone, and its receipt expects them', async () => {
    for (const fanout of ['live-only', 'outbox'] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            harness.state.current = createRoomSnapshot(['alice', 'bob', 'carol']);
            harness.state.cached = createRoomSnapshot(['alice', 'bob', 'carol']);
            harness.router.defineTopic({ participation: 'members', topicId: 'room.chat', fanout });
            harness.router.install();
            const frames = Object.fromEntries(
                ['alice', 'bob', 'carol', 'outsider'].map((sessionId) => [sessionId, addRecordingConnection(harness.server, sessionId)])
            );
            const message = audienceMessage('alice', { mode: 'broadcast', scope: 'room', groupRef: ROOM, recipientPeerIds: ['carol', 'outsider'] });

            const accepted = await harness.service.acceptIncomingMessage(message, 'alice');
            assert.deepEqual(accepted.right, { kind: 'admitted' }, fanout);
            await waitForRoomFrames(() => readChatIds(frames['carol']!).length >= 1);

            assert.deepEqual(readChatIds(frames['carol']!), [message.id.msgId], fanout);
            for (const outside of ['alice', 'bob', 'outsider']) {
                assert.deepEqual(readChatIds(frames[outside]!), [], `${fanout} ${outside}`);
            }
            assert.deepEqual(readReceipts(frames['alice']!).map((receipt) => receipt.expectedRecipientPeerIds), [['carol']], fanout);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('a world broadcast reaches each live connection of the authenticated scope of its sender once, and no one else', async () => {
    for (const fanout of ['live-only', 'outbox'] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            harness.router.defineTopic({ participation: 'members', topicId: 'app.news', fanout });
            harness.router.install();
            harness.connectionScopes.set('foreign', { applicationId: 'app-2', workspaceId: ROOM.workspaceId });
            const frames = Object.fromEntries(
                ['alice', 'bob', 'foreign'].map((sessionId) => [sessionId, addRecordingConnection(harness.server, sessionId)])
            );
            const message = newALBroadcastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'alice',
                route: newALEventRoute('app.news', 'world', 'world-news'),
                scope: 'world',
                typeId: 'news.v1',
                resource: { text: 'hello' },
                options: {
                    reliability: 'at-least-once',
                    ack: 'none'
                }
            });

            const accepted = await harness.service.acceptIncomingMessage(message, 'alice');
            assert.deepEqual(accepted.right, { kind: 'admitted' }, fanout);
            await waitForRoomFrames(() => readTopicIds(frames['bob']!, 'app.news').length >= 1);
            // Settles every path that could still deliver, so a second copy or a stray one would have arrived.
            await letRoomFramesArrive();

            assert.deepEqual(readTopicIds(frames['bob']!, 'app.news'), [message.id.msgId], fanout);
            assert.deepEqual(readTopicIds(frames['foreign']!, 'app.news'), [], fanout);
            assert.deepEqual(readTopicIds(frames['alice']!, 'app.news'), [], fanout);
            if (fanout === 'outbox') {
                assert.deepEqual((await readCapturedOutboxPolicy(harness, message))?.recipientScope, ROOM_SCOPE);
            }
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

test('an all broadcast from a client is refused unauthorized and reaches no one', async () => {
    const harness = createRoomDeliveryHarness();
    let bodyFailed = false;
    try {
        harness.router.install();
        const senderFrames = addRecordingConnection(harness.server, 'alice');
        const bobFrames = addRecordingConnection(harness.server, 'bob');
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'alice',
            route: newALEventRoute('app.news', 'all', 'all-news'),
            scope: 'all',
            typeId: 'news.v1',
            resource: { text: 'hello' }
        });

        const accepted = await harness.service.acceptIncomingMessage(message, 'alice');
        await letRoomFramesArrive();

        assert.equal(accepted.left?.code, 'unauthorized');
        assert.deepEqual(senderFrames.map((frame) => decodeALNackPayload(JSON.parse(decodeSentALMessage(frame).payload.resource)).reason), [
            'unauthorized'
        ]);
        assert.deepEqual(bobFrames, []);
    }
    catch (caught) {
        bodyFailed = true;
        throw toError(caught);
    }
    finally {
        await disposeRoomDeliveryHarness(harness, bodyFailed);
    }
});

test('a group-leader room send reaches the appointed director alone, and its receipt expects the director and completes on its ACK', async () => {
    for (const fanout of ['live-only', 'outbox'] as const) {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            harness.state.current = withDirector(createRoomSnapshot(['alice', 'bob', 'carol']), 'carol');
            // The local cache predates the appointment: the audience admitted from current authority decides delivery.
            harness.state.cached = createRoomSnapshot(['alice', 'bob', 'carol']);
            harness.router.defineTopic({ participation: 'members', topicId: 'room.chat', fanout });
            harness.router.install();
            const frames = Object.fromEntries(['alice', 'bob', 'carol'].map((sessionId) => [sessionId, addRecordingConnection(harness.server, sessionId)]));
            const message = leaderMessage('alice', { mode: 'broadcast', scope: 'room', groupRef: ROOM });

            const accepted = await harness.service.acceptIncomingMessage(message, 'alice');
            assert.deepEqual(accepted.right, { kind: 'admitted' }, fanout);
            await waitForRoomFrames(() => readChatIds(frames['carol']!).length >= 1);
            await harness.service.acceptIncomingMessage(receiverAck(message, 'carol'), 'carol');
            await waitForRoomFrames(() => readReceipts(frames['alice']!).length >= 2);

            assert.deepEqual(readChatIds(frames['carol']!), [message.id.msgId], fanout);
            assert.deepEqual(readChatIds(frames['bob']!), [], fanout);
            assert.deepEqual(readChatIds(frames['alice']!), [], fanout);
            assert.deepEqual(
                readReceipts(frames['alice']!).map((receipt) => [receipt.phase, receipt.expectedRecipientPeerIds, receipt.confirmedRecipientPeerIds]),
                [
                    ['admitted', ['carol'], []],
                    ['complete', ['carol'], ['carol']]
                ],
                fanout
            );
            if (fanout === 'outbox') {
                assert.deepEqual((await readCapturedOutboxPolicy(harness, message))?.admittedAudience, ['carol']);
            }
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    }
});

for (
    const { situation, director, sender, targets } of [
        { situation: 'no director is appointed', director: undefined, sender: 'alice', targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM } },
        { situation: 'the director sent it', director: 'carol', sender: 'carol', targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM } },
        {
            situation: 'its fixed list omits the director',
            director: 'carol',
            sender: 'alice',
            targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM, recipientPeerIds: ['bob'] }
        },
        {
            situation: 'it excepts the director',
            director: 'carol',
            sender: 'alice',
            targets: { mode: 'broadcast', scope: 'room', groupRef: ROOM, exceptPeerIds: ['carol'] }
        },
        {
            situation: 'the principal it names is not the director\'s',
            director: 'carol',
            sender: 'alice',
            targets: { mode: 'broadcast', scope: 'principal', groupRef: ROOM, principalRef: { ...ROOM_SCOPE, principalId: 'bob' } }
        }
    ] as const
) {
    test(`a group-leader room send is refused no-leader with its typed NACK and reaches no one when ${situation}`, async () => {
        const harness = createRoomDeliveryHarness();
        let bodyFailed = false;
        try {
            const snapshot = createRoomSnapshot(['alice', 'bob', 'carol']);
            harness.state.current = director === undefined ? snapshot : withDirector(snapshot, director);
            harness.router.install();
            const frames = Object.fromEntries(['alice', 'bob', 'carol'].map((sessionId) => [sessionId, addRecordingConnection(harness.server, sessionId)]));
            const message = leaderMessage(sender, targets);

            const accepted = await harness.service.acceptIncomingMessage(message, sender);
            await letRoomFramesArrive();

            assert.equal(accepted.left?.code, 'unauthorized');
            assert.deepEqual(
                frames[sender]!.map((frame) => decodeALNackPayload(JSON.parse(decodeSentALMessage(frame).payload.resource)).reason),
                ['no-leader']
            );
            for (const sessionId of ['alice', 'bob', 'carol']) {
                assert.deepEqual(readChatIds(frames[sessionId]!), [], sessionId);
                assert.deepEqual(readReceipts(frames[sessionId]!), [], sessionId);
            }
            assert.deepEqual(await harness.outbox.getAllKeys(), []);
        }
        catch (caught) {
            bodyFailed = true;
            throw toError(caught);
        }
        finally {
            await disposeRoomDeliveryHarness(harness, bodyFailed);
        }
    });
}

/** Joins the service's owned cleanup; cleanup diagnostics cannot replace an earlier test failure. */
async function disposeRoomDeliveryHarness(harness: RoomDeliveryHarness, bodyFailed: boolean): Promise<void> {
    try {
        await harness.service.dispose();
    }
    catch (caught) {
        const error = toError(caught);
        if (!bodyFailed) {
            throw error;
        }
        try {
            console.error('Room delivery cleanup failed after body failure:', error);
        }
        catch { /* Keep the primary test failure even if its cleanup diagnostic fails. */ }
    }
}

function createRoomDeliveryHarness(nowEpochMs?: () => number, receiptObserver?: WsQueueBoxServerReceiptObserver): RoomDeliveryHarness {
    const state: RoomDeliveryState = {
        current: createRoomSnapshot(),
        cached: createRoomSnapshot(),
        policy: { status: 'absent' },
        authorityReads: 0
    };
    const server = new JsonWebSocketServer();
    const outbox = new InMemoryQueueBox();
    const connectionScopes = new Map<string, StateScope>();
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox,
        socket: server,
        readAuthenticatedConnectionScope: (connection) =>
            server.connections.get(connection.id) === connection
                ? { scope: connectionScopes.get(connection.id) ?? ROOM_SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined,
        name: 'room-authority-delivery',
        receiptObserver,
        forwardsRoomScopedMessages: false,
        targetResolver: createWsServerTargetResolver(server, { grantedTopics: new WsGrantedTopicSet(), findGroupSnapshotByRef: () => state.cached })
    });
    const authorizeRoomMessage = createApiV1RoomWsAuthorizer({
        // The room's topics are members topics, which never read a publication authority.
        readCurrentPublicationAuthority: () => Promise.reject(new Error('A members topic reads no publication authority.')),
        readCurrentSnapshot: (ref) => {
            assert.deepEqual(ref, ROOM);
            state.authorityReads += 1;
            return Promise.resolve(state.current);
        }
    }, { readLifecyclePolicy: () => Promise.resolve(state.policy) });
    const router = new RallarServerWsRouter(service, {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        authorizeRoomMessage,
        nowEpochMs
    });
    return { state, connectionScopes, server, service, router, outbox };
}

function receiverAck(message: ALMessage, recipient: string): ALMessage {
    return newALAckControlMessage({ v: 4, msgId: `ack-${recipient}`, senderId: recipient, ts: Date.now(), traceId: 'trace-ws-room-authority-delivery' }, {
        ackedMsgId: message.id.msgId,
        fromPeerId: recipient,
        toPeerId: message.id.senderId,
        originPeerId: message.id.senderId,
        logicalRecipientPeerId: recipient,
        carrier: 'ws',
        status: 'delivered',
        observedAtEpochMs: Date.now(),
        proof: null
    });
}

function readReceipts(frames: readonly string[]): readonly ALReceiptPayload[] {
    return frames
        .map((frame) => decodeSentALMessage(frame))
        .filter((frame) => frame.payload.typeId === AL_CONTROL_RECEIPT_TYPE_ID)
        .map((frame) => decodeALReceiptPayload(JSON.parse(frame.payload.resource)));
}

/** A notice the server publishes itself on epoch 1 of one track, naming no sequence. */
function serverTrackNotice(serverPeerId: string, noticeId: string): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: serverPeerId,
        route: newALEventRoute('room.notice', ROOM.groupId, noticeId),
        scope: 'room',
        typeId: 'notice.v1',
        resource: {
            noticeId
        },
        options: {
            groupRef: ROOM,
            reliability: 'at-least-once',
            ack: 'receiver',
            ttlMs: 60_000,
            ordering: { orderingKey: 'notice-track', epoch: 1 }
        }
    });
}

function readNoticeOrderings(frames: readonly string[]): readonly (ALMessage['ordering'])[] {
    return frames
        .map((frame) => decodeSentALMessage(frame))
        .filter((frame) => frame.route.topicId === 'room.notice')
        .map((frame) => frame.ordering);
}

/** A receiver-acknowledged chat message in the room from `senderId`, addressed by `targets`. */
function audienceMessage(senderId: string, targets: NonNullable<ALMessage['targets']>): ALMessage {
    const message = newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId,
        route: newALEventRoute('room.chat', ROOM.groupId, 'audience'),
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { text: 'hello' },
        options: {
            groupRef: ROOM,
            reliability: 'at-least-once',
            ack: 'receiver',
            ttlMs: 30_000
        }
    });
    return { ...message, targets };
}

/** A director-acknowledged command in the room from `senderId`, addressed by `targets`. */
function leaderMessage(senderId: string, targets: NonNullable<ALMessage['targets']>): ALMessage {
    return { ...audienceMessage(senderId, targets), delivery: { reliability: 'at-least-once', ack: 'group-leader' } };
}

/** The room with `sessionId`, of the principal of the same name, appointed its director. */
function withDirector(snapshot: GroupSnapshot, sessionId: string): GroupSnapshot {
    const appointment = createRallarGroupDirectorAppointment({ session: { clientId: sessionId, sessionId }, now: 1 });
    return { ...snapshot, group: { ...snapshot.group, metadata: mergeRallarGroupDirectorMetadata(snapshot.group.metadata, appointment) } };
}

/** The policy the outbox captured for the row that relays `message`. */
async function readCapturedOutboxPolicy(harness: RoomDeliveryHarness, message: ALMessage): Promise<ALOutboundCapturedPolicy | undefined> {
    for (const key of (await harness.outbox.getAllKeys()).filter((key) => key.topicId === 'AL_OUTBOUND_MESSAGE')) {
        const entry = await harness.outbox.getItem(key);
        const relayed = entry === undefined ? undefined : decodePersistedALMessage(entry.resource);
        if (entry !== undefined && relayed?.id.msgId === message.id.msgId) {
            return await harness.service.readCapturedPolicy(relayed, entry, undefined);
        }
    }
    return undefined;
}

function readChatIds(frames: readonly string[]): readonly string[] {
    return readTopicIds(frames, 'room.chat');
}

function readTopicIds(frames: readonly string[], topicId: string): readonly string[] {
    return frames
        .map((frame) => decodeSentALMessage(frame))
        .filter((frame) => frame.route.topicId === topicId)
        .map((frame) => frame.id.msgId);
}

/** Alice, Bob and Carol in the room, Alice with a second live session `alice-2`. */
function createSecondSessionSnapshot(): GroupSnapshot {
    const snapshot = createRoomSnapshot(['alice', 'bob', 'carol']);
    const alice = snapshot.activeSessions[0]!;
    return {
        ...snapshot,
        activeSessions: [...snapshot.activeSessions, { ...alice, sessionId: 'alice-2', generationId: 'generation-alice-2' }]
    };
}

function addRecordingConnection(server: JsonWebSocketServer, sessionId: string): string[] {
    const frames: string[] = [];
    const socket = createOpenTestWebSocket();
    socket.send = (frame) => {
        assert.equal(typeof frame, 'string');
        frames.push(String(frame));
        return frame.length;
    };
    attachTestWebSocket(server, new ConnectionContext({ id: sessionId, socket }));
    return frames;
}

/** Admission returns before the inbound worker delivers, and the outbox worker sends on a later batch still. */
async function waitForRoomFrames(isSettled: () => boolean): Promise<void> {
    await waitUntil('the room frames', isSettled);
    await new Promise((resolve) => setTimeout(resolve, 1));
}

/** Gives a frame that must not arrive the turns in which it would have. */
async function letRoomFramesArrive(): Promise<void> {
    for (let turn = 0; turn <= 200; turn += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1));
    }
}

function roomMessage(floors: Readonly<{ minSnapshotVersion?: number; rosterVersion?: number; }> = {}): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'alice',
        route: newALEventRoute('room.chat', ROOM.groupId, 'room-delivery'),
        groupRef: ROOM,
        typeId: 'chat.message.v1',
        resource: { text: 'hello' },
        options: {
            ...floors,
            reliability: 'best-effort',
            ack: 'none',
            traceId: 'trace-ws-room-authority-delivery'
        }
    });
}

function createRoomSnapshot(principalIds: readonly string[] = ['alice', 'bob']): GroupSnapshot {
    const group = createTestGroup({ ...ROOM, snapshotVersion: 2, presenceVersion: 1, activeMemberCount: principalIds.length });
    return {
        causalRevision: { groupRevision: 2, presenceRevision: 1 },
        group,
        members: principalIds.map((principalId): GroupMember => ({
            ...ROOM,
            principalId,
            role: principalId === 'alice' ? 'owner' : 'member',
            status: 'active',
            joined: group.created,
            updated: group.updated,
            left: null,
            removed: null,
            banned: null,
            invitedByPrincipalId: null,
            invitationExpiresAtEpochMs: null
        })),
        activeSessions: principalIds.map((sessionId): GroupPresenceSession => ({
            ...ROOM,
            principalId: sessionId,
            sessionId,
            generationId: `generation-${sessionId}`,
            connectionGenerationId: `ws-generation-${sessionId}`,
            publicationKey: null,
            drainingAtEpochMs: null,
            generationVersion: 1,
            status: 'active',
            connectedAtEpochMs: 1,
            lastHeartbeatAtEpochMs: 2,
            expiresAtEpochMs: 4_000_000_000_000,
            disconnectedAtEpochMs: null,
            disconnectReason: null
        })),
        memberCount: principalIds.length,
        onlineMemberCount: principalIds.length,
        publicationGrants: []
    };
}

test('expired room presence records the typed room denial even while the account socket scope is authorized', async () => {
    const events: WsQueueBoxServerReceiptObservation[] = [];
    const harness = createRoomDeliveryHarness(undefined, (event) => events.push(event));
    let bodyFailed = false;
    try {
        harness.router.install();
        addRecordingConnection(harness.server, 'alice');
        const snapshot = createRoomSnapshot();
        harness.state.current = {
            ...snapshot,
            activeSessions: snapshot.activeSessions.map((session) => session.sessionId === 'alice' ? { ...session, expiresAtEpochMs: 1 } : session)
        };
        const accepted = await harness.service.acceptIncomingMessage(roomMessage({}), 'alice');
        assert.equal(accepted.left?.code, 'unauthorized');
        const decision = events.find((event) => event.kind === 'business-socket-decision');
        assert.equal(decision?.scopeDisposition, 'authorized');
        assert.equal(decision?.roomNackReason, 'membership-fenced');
    }
    catch (error) {
        bodyFailed = true;
        throw error;
    }
    finally {
        await disposeRoomDeliveryHarness(harness, bodyFailed);
    }
});
