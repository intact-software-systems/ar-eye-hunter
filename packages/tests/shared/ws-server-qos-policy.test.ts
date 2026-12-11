import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { decodePersistedALRecord } from '@shared/al-contracts/al-message-persistence/persisted-al-value-validation.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import * as shared from '@shared/mod.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type {
    WsServerInboundConnectionScopeReader,
    WsServerTargetResolver
} from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import {
    ConnectionContext,
    JsonWebSocketServer
} from '@shared/websocket/json-web-socket-server.ts';
import { drainEngine } from './alm/outbound-runtime-test-fixture.ts';
import { waitForALInboundWork } from './wait-for-al-inbound-work.ts';
import { waitForSettledOutboundWork } from './wait-for-al-outbound-work.ts';
import { attachTestWebSocket } from './websocket/attach-test-web-socket.ts';

/** A window shorter than a gap's first renewal, which comes 1 s after its report at the earliest. */
const QUIET_AFTER_REPORT_MS = 250;

describe('WsQueueBoxServerService QoS runtime', () => {
    it.each([
        { boundary: 'before-send', offsetMs: -1 },
        { boundary: 'before-send', offsetMs: 0 },
        { boundary: 'before-send', offsetMs: 1 },
        { boundary: 'encoding', offsetMs: -1 },
        { boundary: 'encoding', offsetMs: 0 },
        { boundary: 'encoding', offsetMs: 1 }
    ])('enforces live expiry at $boundary at deadline $offsetMs ms', ({ boundary, offsetMs }) => {
        let nowMs = 10_000;
        vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        const socket = createRecordingWsServer();
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            name: 'server-1',
            socket,
            outbox: new shared.InMemoryQueueBox(),
            readAuthenticatedConnectionScope: readTestAuthenticatedScope(socket),
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());
        const expiresAtMs = nowMs + 1_000;
        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'expiring',
                    contextId: 'room-1'
                },
                toPeerId: 'peer-2',
                typeId: 'chat.message.v1',
                resource: {},
                options: { ttlMs: 1_000 }
            }
        );
        if (boundary === 'encoding') {
            const encode = socket.encode.bind(socket);
            vi.spyOn(socket, 'encode').mockImplementation((message) => {
                const encoded = encode(message);
                nowMs = expiresAtMs + offsetMs;
                return encoded;
            });
        }
        else {
            nowMs = expiresAtMs + offsetMs;
        }

        const result = service.sendToTargetsWithResult({
            message: msg,
            sentPositions: null,
            inboundScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        expect(result.status).toBe(offsetMs < 0 ? 'sent-live' : 'expired');
        expect(result.sentCount).toBe(offsetMs < 0 ? 1 : 0);
        expect(socket.sent).toHaveLength(offsetMs < 0 ? 1 : 0);
    });

    it('sends volatile targeted unicast messages directly from the server outbox', async () => {
        const socket = createRecordingWsServer();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const outboundStores = createObservedOutboundStores(outbox);
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox,
            outboundStores,
            socket: socket,
            name: 'server-1',
            readAuthenticatedConnectionScope: readTestAuthenticatedScope(socket),
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());

        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-0',
                    contextId: 'room-1'
                },
                toPeerId: 'peer-2',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'direct'
                }
            }
        );

        const result = await service.enqueueOutboxIfAbsent(msg, {
            admittedAudience: undefined,
            admittedConnectionGenerationIds: undefined,
            recipientScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });
        await expect.poll(() => socket.sentConnectionIds(msg.id.msgId)).toEqual(['conn-2']);
        await waitForSettledOutboundWork(outboundStores.workQueue, outboundStores.admissionStore.namespace);

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(result.entries).toMatchObject([{ status: shared.EntityStatus.COMPLETED }]);
        expect(socket.sent).toHaveLength(1);
        expect(socket.sent[0].connectionId).toBe('conn-2');
        expect(socket.sent[0].data.id.msgId).toBe(msg.id.msgId);
        expect((await outbox.getAllKeys()).filter((key) => key.topicId === 'AL_OUTBOUND_MESSAGE')).toHaveLength(1);
    });

    it('broadcasts volatile targeted broadcast messages directly from the server outbox', async () => {
        const socket = createRecordingWsServer();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const outboundStores = createObservedOutboundStores(outbox);
        let providerEvaluationCount = 0;
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox,
            outboundStores,
            socket: socket,
            name: 'server-1',
            qosProvider: {
                defaultsForMessage: () => {
                    providerEvaluationCount += 1;
                    return {
                        durability: {
                            algo: providerEvaluationCount === 1
                                ? 'volatile'
                                : 'local-outbox',
                            opts: {}
                        }
                    };
                }
            },
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());

        const msg = shared.newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-broadcast',
                    contextId: 'room-1'
                },
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: {
                    text: 'broadcast'
                },
                options: {
                    groupRef: groupRef('room-1'),
                    exceptPeerIds: ['peer-2']
                }
            }
        );

        const result = await service.enqueueOutboxIfAbsent(msg);
        await expect.poll(() => socket.sentConnectionIds(msg.id.msgId)).toEqual(['conn-1', 'conn-3']);
        await waitForSettledOutboundWork(outboundStores.workQueue, outboundStores.admissionStore.namespace);

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(result.entries).toMatchObject([{ status: shared.EntityStatus.COMPLETED }]);
        expect(socket.sent).toHaveLength(2);
        expect(socket.sent.map((entry) => entry.connectionId).sort()).toEqual(['conn-1', 'conn-3']);
        expect(socket.sent.every((entry) => entry.data.id.msgId === msg.id.msgId)).toBe(true);
        expect((await outbox.getAllKeys()).filter((key) => key.topicId === 'AL_OUTBOUND_MESSAGE')).toHaveLength(1);
        expect(providerEvaluationCount).toBe(1);
    });

    it('refuses a server receiver ack on world targets as unsupported and keeps it on a room broadcast', async () => {
        const socket = createRecordingWsServer();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const outboundStores = createObservedOutboundStores(outbox);
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox,
            outboundStores,
            socket: socket,
            name: 'server-1',
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());
        const route = { topicId: 'chat', resourceId: 'msg-world-receiver', contextId: 'world' };
        const delivery = { reliability: 'at-least-once', ack: 'receiver' } as const;

        const world = await service.enqueueOutboxIfAbsent(
            shared.newALBroadcastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route,
                scope: 'world',
                typeId: 'chat.message.v1',
                resource: { text: 'everyone' },
                options: delivery
            }),
            { admittedAudience: undefined, admittedConnectionGenerationIds: undefined, recipientScope: { applicationId: 'app-1', workspaceId: 'workspace-1' } }
        );

        expect(world.verdict).toEqual({
            kind: 'refused',
            reason: 'unsupported',
            detail: 'ack receiver is unsupported for ws world targets'
        });
        expect(socket.sent).toEqual([]);
        expect(await outbox.getAllKeys()).toEqual([]);

        const roomBroadcast = shared.newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: { ...route, resourceId: 'msg-room-receiver', contextId: 'room-1' },
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'room' },
                options: { ...delivery, groupRef: groupRef('room-1') }
            }
        );
        const room = await service.enqueueOutboxIfAbsent(roomBroadcast);

        expect(room.verdict).toMatchObject({ kind: 'admitted' });
    });

    it('reports partial live-send failures with recipient and failure counts', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            const socket = createRecordingWsServer({
                failingConnectionIds: ['conn-2']
            });
            const service = shared.createDefaultWsQueueBoxServerService({
                inboundVolatileStores: undefined,
                readAuthenticatedConnectionScope: () => undefined,
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket,
                name: 'server-1',
                targetResolver: createTargetResolver()
            });
            onTestFinished(() => service.dispose());
            const msg = shared.newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'server-1',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-partial-failure',
                        contextId: 'room-1'
                    },
                    scope: 'room',
                    typeId: 'chat.message.v1',
                    resource: {
                        text: 'partial'
                    },
                    options: { groupRef: groupRef('room-1') }
                }
            );

            const result = service.sendToTargetsWithResult({ message: msg, sentPositions: null });

            expect(result.status).toBe('partial-failure');
            expect(result.recipientCount).toBe(3);
            expect(result.sentCount).toBe(2);
            expect(result.failedCount).toBe(1);
            expect(result.failures).toEqual([
                {
                    peerId: 'peer-2',
                    connectionId: 'conn-2',
                    reason: 'send failed'
                }
            ]);
            expect(socket.sent.map((entry) => entry.connectionId).sort()).toEqual([
                'conn-1',
                'conn-3'
            ]);
        }
        finally {
            error.mockRestore();
        }
    });

    it('counts a frame the Bun socket dropped as a failed live send, not a delivery', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const socket = createRecordingWsServer({ droppingConnectionIds: ['conn-3'] });
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new shared.InMemoryQueueBox(new Map()),
            socket: socket,
            name: 'server-1',
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());
        const msg = shared.newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: { topicId: 'chat', resourceId: 'msg-dropped-frame', contextId: 'room-1' },
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'dropped' },
                options: { groupRef: groupRef('room-1') }
            }
        );

        const result = service.sendToTargetsWithResult({ message: msg, sentPositions: null });

        expect({
            status: result.status,
            sentCount: result.sentCount,
            failedPeers: result.failures.map((failure) => failure.peerId)
        }).toEqual({ status: 'partial-failure', sentCount: 2, failedPeers: ['peer-3'] });
    });

    it('skips a policy-filtered recipient before attempting native delivery', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const socket = createRecordingWsServer();
        socket.connections.get('conn-3')!.socket.acceptsOutbound = () => false;
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: new shared.InMemoryQueueBox(new Map()),
            socket: socket,
            name: 'server-1',
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());
        const msg = shared.newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: { topicId: 'chat', resourceId: 'msg-dropped-frame', contextId: 'room-1' },
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'dropped' },
                options: { groupRef: groupRef('room-1') }
            }
        );

        const result = service.sendToTargetsWithResult({ message: msg, sentPositions: null });

        expect({
            status: result.status,
            sentCount: result.sentCount,
            failedPeers: result.failures.map((failure) => failure.peerId)
        }).toEqual({ status: 'sent-live', sentCount: 2, failedPeers: [] });
    });

    it('treats targeted broadcast messages with no recipients as a successful no-op', async () => {
        const socket = createRecordingWsServer();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: outbox,
            socket: socket,
            name: 'server-1',
            targetResolver: {
                ...createTargetResolver(),
                resolveBroadcastRecipients: () => []
            }
        });
        onTestFinished(() => service.dispose());

        const msg = shared.newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-empty-broadcast',
                    contextId: 'room-1'
                },
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: {
                    text: 'nobody hears this'
                },
                options: { groupRef: groupRef('room-1') }
            }
        );

        const result = await service.enqueueOutboxIfAbsent(msg);

        expect(result.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(result.entries).toEqual([]);
        expect(result.reason).toContain('Cannot resolve WS server recipients');
        expect(socket.sent).toHaveLength(0);
        expect(await outbox.getAllKeys()).toEqual([]);
    });

    it('routes targeted multicast messages to resolved group recipients', async () => {
        const socket = createRecordingWsServer();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const outboundStores = createObservedOutboundStores(outbox);
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox,
            outboundStores,
            socket: socket,
            name: 'server-1',
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());

        const msg = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-multi',
                    contextId: 'room-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'multicast'
                },
                options: {
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );

        await service.enqueueOutboxIfAbsent(msg);
        await expect.poll(() => socket.sentConnectionIds(msg.id.msgId)).toEqual(['conn-1', 'conn-2']);
        await waitForSettledOutboundWork(outboundStores.workQueue, outboundStores.admissionStore.namespace);

        expect(socket.sent.map((entry) => entry.connectionId).sort()).toEqual(['conn-1', 'conn-2']);
        expect((await outbox.getAllKeys()).filter((key) => key.topicId === 'AL_OUTBOUND_MESSAGE')).toHaveLength(1);
    });

    it('persists server outbox entries with the message expiry timestamp', async () => {
        const socket = createRecordingWsServer();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: outbox,
            socket: socket,
            name: 'server-1',
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());
        const expiresAtMs = Date.UTC(2027, 0, 1, 0, 5, 0);
        const msg = {
            ...shared.newALUnicastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'server-1',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-persisted',
                        contextId: 'room-1'
                    },
                    toPeerId: 'peer-2',
                    typeId: 'chat.private-text.v1',
                    resource: {
                        text: 'persisted'
                    }
                }
            ),
            delivery: {
                reliability: 'at-least-once' as const,
                ack: 'receiver' as const
            },
            // A WS unicast refuses `receiver` (D42): the addressee's ACK counts as the hop's.
            qos: { ack: { algo: 'hop' as const } },
            constraints: {
                expiresAtMs
            }
        };

        await service.enqueueOutboxIfAbsent(msg, {
            admittedAudience: undefined,
            admittedConnectionGenerationIds: undefined,
            recipientScope: { applicationId: 'app-1', workspaceId: 'workspace-1' }
        });

        const [storedKey] = await outbox.getAllKeys();
        const stored = storedKey ? await outbox.getItem(storedKey) : undefined;

        expect(stored?.audit.expiryTs.epochMilliseconds).toBe(expiresAtMs);
        expect(socket.sent).toHaveLength(0);

        const keysBeforeInvalidMessage = await outbox.getAllKeys();
        const invalidRoomMessage = shared.newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: {
                    topicId: 'room.chat',
                    resourceId: 'msg-invalid-persisted-room',
                    contextId: 'room-1'
                },
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'must not persist' },
                options: {
                    reliability: 'at-least-once',
                    ack: 'receiver'
                }
            }
        );

        await expect(service.enqueueOutboxIfAbsent(invalidRoomMessage))
            .rejects.toThrow(/room broadcast group ref/i);
        expect(await outbox.getAllKeys()).toEqual(keysBeforeInvalidMessage);
        expect(await outbox.getItem(invalidRoomMessage.route)).toBeUndefined();
        expect(socket.sent).toHaveLength(0);
    });

    it('returns no-route for untargeted outbound messages', async () => {
        const socket = createRecordingWsServer();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: outbox,
            socket: socket,
            name: 'server-1',
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());

        const msg = shared.newALUntargetedMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-untargeted',
                    contextId: 'room-1'
                },
                typeId: 'chat.message.v1',
                resource: {
                    text: 'no target'
                }
            }
        );

        const result = await service.enqueueOutboxIfAbsent(msg);

        expect(result.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(result.reason).toContain('without explicit targets');
        expect(socket.sent).toHaveLength(0);
        expect(await outbox.getAllKeys()).toEqual([]);
    });

    it('drops unresolved queued outbound messages', async () => {
        const socket = createRecordingWsServer();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const engine = new shared.InboxOutboxEngine();
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox: outbox,
            socket: socket,
            name: 'server-1',
            targetResolver: createTargetResolver(),
            queueEngine: engine
        });
        onTestFinished(() => service.dispose());

        const msg = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-unresolved',
                    contextId: 'room-1'
                },
                groupRef: groupRef('missing-group'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'unknown group'
                },
                options: {
                    reliability: 'at-least-once',
                    ack: 'all-logical-recipients'
                }
            }
        );

        await outbox.enqueue(
            shared.toResourceEntryWithKey(
                msg.route,
                shared.WsQueueBoxServerService.OUTBOX_ENQUEUE_TYPE,
                {
                    id: msg.id.senderId,
                    data: msg
                }
            )
        );

        await drainEngine(engine);

        expect(socket.sent).toHaveLength(0);
    });

    it('targets server repair retransmits to the requesting recipient', async () => {
        const socket = createRecordingWsServer();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox,
            socket: socket,
            name: 'server-1',
            readAuthenticatedConnectionScope: readTestAuthenticatedScope(socket),
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());

        const msg = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-repair',
                    contextId: 'room-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'multicast'
                },
                options: {
                    reliability: 'at-least-once',
                    ack: 'all-logical-recipients',
                    qos: {
                        durability: {
                            algo: 'volatile'
                        }
                    }
                }
            }
        );

        await service.enqueueOutboxIfAbsent(msg);
        await expect.poll(() => socket.sentConnectionIds(msg.id.msgId)).toEqual(['conn-1', 'conn-2']);
        await socket.receive(
            shared.newALRepairControlMessage(
                { v: 4, msgId: 'repair-control', ts: 1, senderId: 'peer-2', traceId: 'trace-ws-server-qos-policy' },
                {
                    msgId: msg.id.msgId,
                    fromPeerId: 'peer-2',
                    toPeerId: 'server-1',
                    reason: 'retransmit',
                    observedAtEpochMs: 1
                }
            ),
            'conn-2'
        );

        await expect.poll(() => socket.sentConnectionIds(msg.id.msgId)).toEqual(['conn-1', 'conn-2', 'conn-2']);
        expect(socket.sent[2].connectionId).toBe('conn-2');
        expect(socket.sent[2].data.id.msgId).toBe(msg.id.msgId);
    });

    it('forwards inbound client unicast messages to the targeted peer', async () => {
        const socket = createRecordingWsServer();
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new shared.InMemoryQueueBox(new Map()),
            socket: socket,
            name: 'server-1',
            readAuthenticatedConnectionScope: readTestAuthenticatedScope(socket),
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());

        let localDeliveries = 0;
        service.onInboxMessageDo(
            'rtc',
            {
                onMessage: async () => {
                    localDeliveries += 1;
                }
            }
        );

        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'rtc',
                    resourceId: 'signal-1',
                    contextId: 'peer-2'
                },
                toPeerId: 'peer-2',
                typeId: 'rtc',
                resource: {
                    signalType: 'Offer'
                }
            }
        );

        await socket.receive(msg, 'conn-1');

        expect(localDeliveries).toBe(0);
        await expect.poll(() => socket.sent).toHaveLength(1);
        expect(socket.sent[0].connectionId).toBe('conn-2');
        expect(socket.sent[0].data.id.msgId).toBe(msg.id.msgId);
    });

    it('forwards inbound room broadcasts to resolved group recipients', async () => {
        const socket = createRecordingWsServer();
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new shared.InMemoryQueueBox(new Map()),
            socket: socket,
            name: 'server-1',
            readAuthenticatedConnectionScope: readTestAuthenticatedScope(socket),
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());
        service.authorizeInboundMessagesWith({
            sendNacks: true,
            authorize: async () => ({ authorized: true })
        });
        const msg = shared.newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'room.manual.message',
                    resourceId: 'room-broadcast-1',
                    contextId: 'group-1'
                },
                scope: 'room',
                typeId: 'room.manual.message',
                resource: { text: 'hello room' },
                options: { groupRef: groupRef('group-1') }
            }
        );

        await socket.receive(msg, 'conn-1');

        await expect.poll(() => socket.sent).toHaveLength(2);
        expect(socket.sent.map((entry) => entry.connectionId).sort()).toEqual([
            'conn-2',
            'conn-3'
        ]);
        expect(socket.sent.every((entry) => entry.data.id.msgId === msg.id.msgId))
            .toBe(true);
    });

    // A composition that installs the topic router owns room-scoped fanout
    // behind its room authorizer, so it opts the ALM relay out — forwarding
    // here would deliver messages the authorizer rejects.
    it('does not forward room application data when the production relay disowns room fanout', async () => {
        const socket = createRecordingWsServer();
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new shared.InMemoryQueueBox(new Map()),
            socket: socket,
            name: 'server-1',
            readAuthenticatedConnectionScope: readTestAuthenticatedScope(socket),
            targetResolver: createTargetResolver(),
            forwardsRoomScopedMessages: false
        });
        onTestFinished(() => service.dispose());
        const msg = shared.newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'room.manual.message',
                    resourceId: 'room-broadcast-2',
                    contextId: 'group-1'
                },
                scope: 'room',
                typeId: 'room.manual.message',
                resource: { text: 'hello room' },
                options: { groupRef: groupRef('group-1') }
            }
        );

        await socket.receive(msg, 'conn-1');

        expect(socket.sent).toHaveLength(0);
    });

    it('suppresses duplicate inbound delivery on the server wrapper', async () => {
        const socket = createRecordingWsServer();
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new shared.InMemoryQueueBox(new Map()),
            socket: socket,
            name: 'server-1',
            readAuthenticatedConnectionScope: readTestAuthenticatedScope(socket),
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());

        const received: string[] = [];
        service.onInboxMessageDo(
            'chat.message.v1',
            {
                onMessage: async (value: ALMessage) => {
                    received.push(value.id.msgId);
                }
            }
        );

        const msg = shared.newALUntargetedMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-1',
                    contextId: 'room-1'
                },
                typeId: 'chat.message.v1',
                resource: {
                    text: 'hello'
                }
            }
        );

        await socket.receive(msg, 'conn-1');
        await socket.receive(msg, 'conn-1');

        await expect.poll(() => received).toEqual([msg.id.msgId]);
    });

    it('emits one gap NACK for an ordered gap on inbound server messages', async () => {
        const socket = createRecordingWsServer();
        const service = shared.createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox: new shared.InMemoryQueueBox(new Map()),
            socket: socket,
            name: 'server-1',
            readAuthenticatedConnectionScope: readTestAuthenticatedScope(socket),
            targetResolver: createTargetResolver()
        });
        onTestFinished(() => service.dispose());

        const deliveredTexts: string[] = [];
        service.onInboxMessageDo(
            'chat.message.v1',
            {
                onMessage: async (value: ALMessage) => {
                    deliveredTexts.push(readTextPayload(value.payload.resource));
                }
            }
        );

        const seq2 = {
            ...shared.newALUntargetedMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-2',
                        contextId: 'room-1'
                    },
                    typeId: 'chat.message.v1',
                    resource: {
                        text: 'two'
                    }
                }
            ),
            ordering: {
                orderingKey: 'room-1',
                epoch: 0,
                seq: 2
            },
            delivery: {
                reliability: 'at-least-once' as const,
                ack: 'receiver' as const
            }
        };

        const seq1 = {
            ...shared.newALUntargetedMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-3',
                        contextId: 'room-1'
                    },
                    typeId: 'chat.message.v1',
                    resource: {
                        text: 'one'
                    }
                }
            ),
            ordering: {
                orderingKey: 'room-1',
                epoch: 0,
                seq: 1
            },
            delivery: {
                reliability: 'at-least-once' as const,
                ack: 'receiver' as const
            }
        };

        await socket.receive(seq2, 'conn-1');

        expect(deliveredTexts).toEqual([]);
        await expect.poll(() => socket.sent).toHaveLength(1);
        // The gap NACK is the gap's one report (D1101): nothing follows it before its first renewal is due at 1 s.
        await new Promise((resolve) => setTimeout(resolve, QUIET_AFTER_REPORT_MS));
        expect(socket.sent.map((entry) => entry.data.payload.typeId)).toEqual([shared.AL_CONTROL_NACK_TYPE_ID]);
        expect(socket.sent.every((entry) => entry.connectionId === 'conn-1')).toBe(true);

        await socket.receive(seq1, 'conn-1');

        await expect.poll(() => deliveredTexts).toEqual(['one', 'two']);
    });
});

interface RecordingWsServerInput {
    readonly failingConnectionIds?: readonly string[];
    readonly droppingConnectionIds?: readonly string[];
}

function createRecordingWsServer(options: RecordingWsServerInput = {}): RecordingJsonWebSocketServer {
    return new RecordingJsonWebSocketServer(options.failingConnectionIds ?? [], options.droppingConnectionIds ?? []);
}

function readTestAuthenticatedScope(
    server: RecordingJsonWebSocketServer
): WsServerInboundConnectionScopeReader['readAuthenticatedConnectionScope'] {
    return (connection) =>
        server.connections.get(connection.id) === connection
            ? {
                scope: { applicationId: 'app-1', workspaceId: 'workspace-1' },
                expiresAtEpochMs: Number.MAX_SAFE_INTEGER
            }
            : undefined;
}

namespace RecordingJsonWebSocketServer {
    export interface RecordedSend {
        readonly connectionId: string;
        readonly data: ALMessage;
    }
}

class RecordingJsonWebSocketServer extends JsonWebSocketServer {
    readonly sent: RecordingJsonWebSocketServer.RecordedSend[] = [];
    private readonly sockets = new Map<string, ReceivingWebSocket>();

    constructor(failingConnectionIds: readonly string[], droppingConnectionIds: readonly string[]) {
        super();
        const failing = new Set(failingConnectionIds);
        const dropping = new Set(droppingConnectionIds);
        for (const connectionId of ['conn-1', 'conn-2', 'conn-3']) {
            const socket = new ReceivingWebSocket();
            socket.send = (data) => {
                if (failing.has(connectionId)) {
                    throw new Error('send failed');
                }
                if (typeof data !== 'string') {
                    throw new TypeError('Expected serialized AL message');
                }
                if (dropping.has(connectionId)) {
                    return 0;
                }
                this.sent.push({ connectionId, data: decodePersistedALMessage(data) });
                return data.length;
            };
            this.sockets.set(connectionId, socket);
            attachTestWebSocket(this, new ConnectionContext({ id: connectionId, socket }));
        }
    }

    sentConnectionIds(msgId: string): string[] {
        return this.sent.filter((entry) => entry.data.id.msgId === msgId)
            .map((entry) => entry.connectionId).sort();
    }

    async receive(message: ALMessage, connectionId: string): Promise<void> {
        const socket = this.sockets.get(connectionId);
        if (!socket) {
            throw new TypeError(`Unknown test connection: ${connectionId}`);
        }
        await socket.receive(message);
        await waitForALInboundWork();
    }
}

class ReceivingWebSocket extends EventTarget implements WebSocket {
    readonly CONNECTING = WebSocket.CONNECTING;
    readonly OPEN = WebSocket.OPEN;
    readonly CLOSING = WebSocket.CLOSING;
    readonly CLOSED = WebSocket.CLOSED;
    readonly binaryType: BinaryType = 'blob';
    readonly bufferedAmount = 0;
    readonly extensions = '';
    readonly protocol = '';
    readonly readyState = WebSocket.OPEN;
    readonly url = 'ws://server-qos-policy-test';
    onclose = null;
    onerror = null;
    onmessage = null;
    onopen = null;
    private readonly messageListeners: EventListenerOrEventListenerObject[] = [];

    override addEventListener(
        type: string,
        callback: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions
    ): void {
        super.addEventListener(type, callback, options);
        if (type === 'message' && callback !== null) {
            this.messageListeners.push(callback);
        }
    }

    close(): void {}

    send(data: string | ArrayBufferLike | Blob | ArrayBufferView): number {
        return typeof data === 'string' ? data.length : 0;
    }

    async receive(message: ALMessage): Promise<void> {
        const event = new MessageEvent('message', { data: JSON.stringify(message) });
        for (const listener of this.messageListeners) {
            if (typeof listener === 'function') {
                await listener.call(this, event);
            }
            else {
                await listener.handleEvent(event);
            }
        }
    }
}

function readTextPayload(serialized: string): string {
    const value = decodePersistedALRecord(serialized, 'test text payload');
    if (typeof value.text !== 'string') {
        throw new TypeError('Expected text payload');
    }
    return value.text;
}

function createTargetResolver(): WsServerTargetResolver {
    const peerByConnectionId: Record<string, string> = {
        'conn-1': 'peer-1',
        'conn-2': 'peer-2',
        'conn-3': 'peer-3'
    };
    const connectionIdByPeerId: Record<string, string> = {
        'peer-1': 'conn-1',
        'peer-2': 'conn-2',
        'peer-3': 'conn-3'
    };

    return {
        requiresFrozenAudience: () => false,
        resolvePeerRecipients: (peerId: string) => {
            const connectionId = connectionIdByPeerId[peerId];
            return connectionId
                ? [{
                    peerId,
                    connectionId
                }]
                : [];
        },
        resolveGroupRecipients: (groupId: string) => {
            if (groupId !== 'group-1') {
                return [];
            }

            return ['peer-1', 'peer-2'].map((peerId) => ({
                peerId,
                connectionId: connectionIdByPeerId[peerId]
            }));
        },
        resolveBroadcastRecipients: () =>
            Object.entries(connectionIdByPeerId).map(([peerId, connectionId]) => ({
                peerId,
                connectionId
            })),
        resolvePeerIdForConnection: (connectionId: string) => peerByConnectionId[connectionId]
    };
}

function groupRef(groupId: string) {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId
    };
}

function createObservedOutboundStores(outbox: shared.InMemoryQueueBox) {
    return createDefaultInMemoryALOutboundRuntimeStores({
        namespace: 'ws-server-qos-test',
        decodePrepared: decodeWsQueueBoxServerPreparedMessage,
        outboundBackend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(outbox), Date.now)
    });
}
