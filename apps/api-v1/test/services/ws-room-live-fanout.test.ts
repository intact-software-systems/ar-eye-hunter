import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { test } from 'bun:test';
import assert from 'node:assert/strict';

import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import {
    newALBroadcastMessage,
    newALEventRoute,
    newALMulticastMessage,
    toALGroupTargetKey,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toScopedOverlayId } from '@shared/api/api-type-utils.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { findGroupStateSnapshotByRef } from '@shared/repository/group-state-snapshots-repository.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { createGroupSnapshot } from '../../../../packages/tests/shared-server/rallar-system/group-state/snapshot/group-state-snapshot-test-fixtures.ts';
import { createOpenTestWebSocket } from '../../../../packages/tests/shared-server/rallar-system/websocket/test-support/open-test-websocket.ts';
import { attachTestWebSocket } from '../../../../packages/tests/shared/websocket/attach-test-web-socket.ts';
import {
    createLiveRoomRuntime,
    readOriginReceipts,
    receiverAck,
    waitForRoomSends
} from './ws-room-live-runtime.ts';
import { putRoomSnapshot } from './ws-room-test-runtime.ts';

for (const cacheState of ['cold', 'older-empty', 'same-tuple-expired'] as const) {
    test(`API authorized room fanout survives ${cacheState} cache`, async () => {
        const snapshot = createGroupSnapshot(2, ['session-1', 'session-2']);
        const runtime = createLiveRoomRuntime(Date.now());
        try {
            await putRoomSnapshot(runtime.repository, snapshot);
            const cached = cacheState === 'cold' ? undefined : cacheState === 'older-empty'
                ? createGroupSnapshot(1, [])
                : {
                    ...snapshot,
                    activeSessions: snapshot.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: 1 }))
                };
            if (cached) {
                assert.equal(runtime.cache.observe(cached), 'inserted');
                if (cacheState === 'same-tuple-expired') {
                    assert.equal(runtime.cache.observe(snapshot), 'duplicate');
                }
            }
            const message = roomMessage(snapshot);

            await runtime.router.route(message);
            assert.deepEqual(runtime.sent.map((send) => send.sessionId), ['session-2']);
            assert.ok(runtime.sent.every((send) => send.encoded === JSON.stringify(message)));
            assert.equal(runtime.reads.snapshots, 1);
            assert.equal(runtime.reads.revisions, 0);
            assert.deepEqual(findGroupStateSnapshotByRef(snapshot.group, runtime.manager), snapshot);
        }
        finally {
            runtime.service.dispose();
            await runtime.manager.clear();
        }
    });
}

test('API authorized broadcast keeps exclusions and closed connections out of the live audience', async () => {
    const snapshot = createGroupSnapshot(2, ['closed-session', 'session-1', 'session-2']);
    const runtime = createLiveRoomRuntime(Date.now());
    try {
        await putRoomSnapshot(runtime.repository, snapshot);
        const closedSocket = createOpenTestWebSocket();
        Object.defineProperty(closedSocket, 'readyState', { value: WebSocket.CLOSED });
        attachTestWebSocket(runtime.socket, new ConnectionContext({ id: 'closed-session', socket: closedSocket }));
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-1',
                route: newALEventRoute('room.chat', 'group-1', 'broadcast-1'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'hello' },
                options: { groupRef: snapshot.group, exceptPeerIds: ['session-1'] }
            }
        );

        await runtime.router.route(message);
        assert.deepEqual(runtime.sent, [{ sessionId: 'session-2', encoded: JSON.stringify(message) }]);
    }
    finally {
        runtime.service.dispose();
        await runtime.manager.clear();
    }
});

test('authorized room authority requires the exact application, workspace, and room identity', async () => {
    const snapshot = createGroupSnapshot(2, ['session-1', 'session-2']);
    const runtime = createLiveRoomRuntime(Date.now());
    try {
        await putRoomSnapshot(runtime.repository, snapshot);

        for (
            const groupRef of [
                { ...snapshot.group, applicationId: 'other-app' },
                { ...snapshot.group, workspaceId: 'other-workspace' },
                { ...snapshot.group, groupId: 'other-room' }
            ]
        ) {
            const message = { ...roomMessage(snapshot), targets: { mode: 'multicast' as const, groupRef } };
            await runtime.router.route(message);
        }
        assert.deepEqual(
            runtime.sent.filter((send) => decodePersistedALMessage(send.encoded).route.topicId === 'room.chat'),
            []
        );
    }
    finally {
        runtime.service.dispose();
        await runtime.manager.clear();
    }
});

test('room authority checks leases again after asynchronous topic handlers', async () => {
    const snapshot = createGroupSnapshot(2, ['session-1', 'session-2']);
    const runtime = createLiveRoomRuntime(Date.now());
    try {
        await putRoomSnapshot(runtime.repository, snapshot);
        runtime.router.on({ topicId: 'room.chat' }, async () => {
            await Promise.resolve();
            runtime.deliveryClock.atEpochMs = 4_000_000_000_000;
        });

        await runtime.router.route(roomMessage(snapshot));
        assert.deepEqual(runtime.sent, []);
        assert.equal(runtime.reads.snapshots, 1);
    }
    finally {
        runtime.service.dispose();
        await runtime.manager.clear();
    }
});

test('same-tuple authoritative disconnect removes a recipient despite the cached summary', async () => {
    const snapshot = createGroupSnapshot(2, ['session-1', 'session-2', 'session-3']);
    const runtime = createLiveRoomRuntime(Date.now());
    try {
        await putRoomSnapshot(runtime.repository, snapshot);
        runtime.cache.observe(snapshot);
        const presence = await runtime.repository.findPresenceEntry({ ...snapshot.group, sessionId: 'session-2' });
        assert.ok(presence);
        assert.equal(
            (await runtime.repository.updatePresence({
                ...presence.value,
                status: 'disconnected',
                disconnectedAtEpochMs: runtime.deliveryClock.atEpochMs,
                disconnectReason: 'client-disconnect'
            }, presence.entry.revision)).status,
            'applied'
        );

        await runtime.router.route(roomMessage(snapshot));
        assert.deepEqual(runtime.sent.map((send) => send.sessionId), ['session-3']);
        assert.deepEqual(
            findGroupStateSnapshotByRef(snapshot.group, runtime.manager)?.activeSessions.map((session) => session.sessionId),
            ['session-1', 'session-3']
        );
        assert.equal(runtime.reads.snapshots, 1);
    }
    finally {
        runtime.service.dispose();
        await runtime.manager.clear();
    }
});

test('a transformed proxy target inherits no room authority, and a public publish without a room list reaches nobody', async () => {
    const snapshot = createGroupSnapshot(2, ['session-1', 'session-2']);
    const runtime = createLiveRoomRuntime(Date.now());
    try {
        await putRoomSnapshot(runtime.repository, snapshot);
        runtime.router.proxy({
            from: { topicId: 'room.chat' },
            targets: () => ({ mode: 'unicast', toPeerId: 'outsider' })
        });
        const message = roomMessage(snapshot);

        await runtime.router.route(message, {
            kind: 'ws-client',
            peerId: 'session-1',
            authenticatedScope: { applicationId: snapshot.group.applicationId, workspaceId: snapshot.group.workspaceId }
        });
        assert.deepEqual(runtime.sent.map((send) => send.sessionId), ['outsider', 'session-2']);
        assert.equal(
            runtime.sent[0]?.encoded,
            JSON.stringify({
                ...message,
                targets: { mode: 'unicast', toPeerId: 'outsider' }
            })
        );
        runtime.sent.length = 0;
        const roomList = findGroupStateSnapshotByRef(snapshot.group, runtime.manager);
        assert.ok(roomList);
        assert.equal(runtime.cache.evictIfUnchanged(snapshot.group, roomList), true);
        assert.equal(
            (await runtime.router.publish({ message })).status,
            'no-recipients'
        );
        assert.deepEqual(runtime.sent, []);
    }
    finally {
        runtime.service.dispose();
        await runtime.manager.clear();
    }
});

test('outbox fanout keeps the original message and uses its existing queue path', async () => {
    const snapshot = createGroupSnapshot(2, ['session-1', 'session-2']);
    const runtime = createLiveRoomRuntime(Date.now());
    try {
        await putRoomSnapshot(runtime.repository, snapshot);
        runtime.router.defineTopic({ participation: 'members', topicId: 'room.chat', fanout: 'outbox' });
        const enqueued: ALMessage[] = [];
        const enqueue = runtime.service.enqueueOutboxIfAbsent.bind(runtime.service);
        runtime.service.enqueueOutboxIfAbsent = (message) => {
            enqueued.push(message);
            return enqueue(message);
        };
        const message: ALMessage = {
            ...roomMessage(snapshot),
            constraints: { expiresAtMs: runtime.deliveryClock.atEpochMs + 30_000 },
            delivery: { reliability: 'at-least-once', ack: 'receiver' }
        };
        const encodedOriginal = JSON.stringify(message);

        await runtime.router.route(message);
        assert.deepEqual(enqueued, [message]);
        const retained = await runtime.outboundStores.admissionStore.readSentMessage(message.id.msgId);
        assert.ok(retained);
        assert.deepEqual(retained.msg.id, message.id);
        assert.deepEqual(retained.msg.route, message.route);
        assert.deepEqual(retained.msg.targets, decodePersistedALMessage(encodedOriginal).targets);
        assert.deepEqual(retained.msg.payload, message.payload);
        assert.deepEqual(retained.msg.audit, message.audit);
        assert.deepEqual(retained.msg.constraints, message.constraints);
        assert.deepEqual(retained.msg.delivery, message.delivery);
        assert.equal(JSON.stringify(message), encodedOriginal);
        assert.deepEqual(runtime.sent, []);
        assert.equal(runtime.reads.snapshots, 1);
    }
    finally {
        runtime.service.dispose();
        await runtime.manager.clear();
    }
});

test('a WS-carried room multicast reaches the other admitted members live and never echoes to its origin', async () => {
    const snapshot = createGroupSnapshot(2, ['session-1', 'session-2', 'session-3']);
    const runtime = createLiveRoomRuntime(Date.now());
    try {
        await putRoomSnapshot(runtime.repository, snapshot);
        runtime.cache.observe(snapshot);
        runtime.router.install();
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-1',
                route: newALEventRoute('room.chat', snapshot.group.groupId, 'fallback-1'),
                groupRef: snapshot.group,
                typeId: 'chat.message.v1',
                resource: { text: 'over the fallback carrier' },
                options: {
                    ttlMs: 30_000,
                    orderingKey: toALGroupTargetKey(snapshot.group),
                    reliability: 'at-least-once',
                    ack: 'none',
                    ownership: 'shared',
                    overlayId: toScopedOverlayId(snapshot.group)
                }
            }
        );

        const accepted = await runtime.service.acceptIncomingMessage(message, 'session-1');
        assert.deepEqual(accepted.right, { kind: 'admitted' });
        const roomSends = () => runtime.sent.filter((send) => decodePersistedALMessage(send.encoded).route.topicId === 'room.chat');
        await waitForRoomSends(() => roomSends().length >= 2);

        assert.deepEqual(roomSends(), [
            { sessionId: 'session-2', encoded: JSON.stringify(message) },
            { sessionId: 'session-3', encoded: JSON.stringify(message) }
        ]);
    }
    finally {
        runtime.service.dispose();
        await runtime.manager.clear();
    }
});

test('a live-only receiver room multicast answers its origin with the admitted audience and the complete receipt', async () => {
    const snapshot = createGroupSnapshot(2, ['session-1', 'session-2', 'session-3']);
    const runtime = createLiveRoomRuntime(Date.now());
    try {
        await putRoomSnapshot(runtime.repository, snapshot);
        runtime.cache.observe(snapshot);
        runtime.router.install();
        const message = newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'session-1',
                route: newALEventRoute('room.chat', snapshot.group.groupId, 'receiver-1'),
                groupRef: snapshot.group,
                typeId: 'chat.message.v1',
                resource: { text: 'confirm me' },
                options: { ttlMs: 30_000, reliability: 'at-least-once', ack: 'receiver' }
            }
        );

        assert.deepEqual((await runtime.service.acceptIncomingMessage(message, 'session-1')).right, { kind: 'admitted' });
        const roomSends = () => runtime.sent.filter((send) => decodePersistedALMessage(send.encoded).route.topicId === 'room.chat');
        await waitForRoomSends(() => roomSends().length >= 2);
        for (const recipient of ['session-2', 'session-3']) {
            await runtime.service.acceptIncomingMessage(receiverAck(message, recipient), recipient);
        }
        await waitForRoomSends(() => readOriginReceipts(runtime.sent).length >= 2);

        assert.deepEqual(readOriginReceipts(runtime.sent).map((receipt) => [receipt.phase, receipt.confirmedRecipientPeerIds]), [
            ['admitted', []],
            ['complete', ['session-2', 'session-3']]
        ]);
        assert.deepEqual(readOriginReceipts(runtime.sent)[0]?.expectedRecipientPeerIds, ['session-2', 'session-3']);
    }
    finally {
        runtime.service.dispose();
        await runtime.manager.clear();
    }
});

test('generic custom authorization retains its configured resolver without group storage', async () => {
    const runtime = createLiveRoomRuntime(Date.now());
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        name: 'custom-policy-test',
        outbox: new InMemoryQueueBox(),
        socket: runtime.socket,
        readAuthenticatedConnectionScope: () => undefined,
        targetResolver: { requiresFrozenAudience: () => false, resolveGroupRecipients: () => [{ peerId: 'outsider', connectionId: 'outsider' }] }
    });
    const router = new RallarServerWsRouter(
        service,
        { grantedTopics: new WsGrantedTopicSet(), authorizeRoomMessage: () => true }
    );
    try {
        await router.route(roomMessage(createGroupSnapshot(2, ['session-1'])));
        assert.deepEqual(runtime.sent.map((send) => send.sessionId), ['outsider']);
        assert.equal(runtime.reads.snapshots, 0);
    }
    finally {
        service.dispose();
        runtime.service.dispose();
        await runtime.manager.clear();
    }
});

function roomMessage(snapshot: GroupSnapshot): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'session-1',
            route: newALEventRoute('room.chat', snapshot.group.groupId, 'message-1'),
            groupRef: snapshot.group,
            typeId: 'chat.message.v1',
            resource: { text: 'hello' }
        }
    );
}
