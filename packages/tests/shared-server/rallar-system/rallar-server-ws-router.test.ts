import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';
import { signPublication } from '../../shared/multicast/rtc-publication-proof-fixtures.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';

import { decodeJsonWireValue, type JsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { createGroupRoomWsAuthorizer } from '@shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts';
import { newALMulticastMessage, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_RECEIPT_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import type { ALReceiptPayload } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALDeliveryAdmissionVerdict } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type {
    AuditStamp,
    GroupMember,
    GroupPresenceSession,
    GroupRef,
    GroupSnapshot
} from '@shared/api/group-types.ts';
import {
    AL_CONTROL_NACK_TYPE_ID,
    ALMessage,
    ConnectionContext,
    createDefaultInMemoryALInboundRuntimeStores,
    createDefaultWsQueueBoxServerService,
    InMemoryQueueBox,
    JsonWebSocketServer,
    newALBroadcastMessage,
    newALRoute,
    parseALControlMessage,
    type ALInboundRuntimeStores,
    type ALQosInputProvider,
    type WsServerTargetResolver
} from '@shared/mod.ts';
import type { QueueBoxResourceEntryRepository } from '@shared/queuebox/queue-box-types.ts';
import { NonRetryableException } from '@shared/queuebox/resource-inbox/create-default-resource-inbox-dequeuer.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import type { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';

import { createTestGroup } from '../../create-test-group.ts';
import { waitForSettledALInboundWork } from '../../shared/wait-for-al-inbound-work.ts';
import { attachTestWebSocket } from '../../shared/websocket/attach-test-web-socket.ts';

describe('RallarServerWsRouter', () => {
    it.each([-1, 0, 1])('retains the admitted policy deadline between handlers at deadline %+i ms', async (offsetMs) => {
        let nowMs = 10_000;
        vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        const expiresAtMs = nowMs + 1_000;
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const fixture = createIngressRouter({ defaultFanout: 'none' }, stores, {
            defaultsForMessage: () => ({ expiry: { algo: 'fresh-until', opts: { maxStalenessMs: 1_000 } } })
        });
        const delivered: string[] = [];
        const observedDeadlines: (number | undefined)[] = [];
        fixture.router.on({ topicId: 'app.deadline' }, async (message) => {
            observedDeadlines.push(message.raw.constraints?.expiresAtMs);
            await Promise.resolve();
            nowMs = expiresAtMs + offsetMs;
        });
        fixture.router.on({ topicId: 'app.deadline' }, async (message) => {
            delivered.push(message.raw.id.msgId);
        });
        fixture.router.install();
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: newALRoute('app.deadline', 'message', 'world'),
            scope: 'world',
            typeId: 'app.deadline.v1',
            resource: {}
        });

        await fixture.socket.receive(message);
        const keys = await stores.workQueue.getAllKeys();
        expect(keys).toHaveLength(1);
        if (offsetMs < 0) {
            await expect.poll(() => stores.workQueue.getItem(keys[0])).toMatchObject({
                status: 'COMPLETED',
                dequeueAudit: { attempts: 1 }
            });
        }
        else {
            await expect.poll(() => stores.workQueue.getItem(keys[0])).toBeUndefined();
        }

        expect(observedDeadlines).toEqual([expiresAtMs]);
        expect(delivered).toEqual(offsetMs < 0 ? [message.id.msgId] : []);
        expect(message.constraints?.expiresAtMs).toBeUndefined();
    });

    it.each(['handler', 'proxy'] as const)('retries a failing public %s through the existing admission owner', async (consumer) => {
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const fixture = createIngressRouter({ defaultFanout: 'none' }, stores);
        fixture.router.install();
        let available = false;
        const attempts: string[] = [];
        if (consumer === 'handler') {
            fixture.router.on({ topicId: 'app.retry' }, async (message) => {
                attempts.push(message.raw.id.msgId);
                if (!available) {
                    throw new Error('Application unavailable');
                }
            });
        }
        else {
            fixture.router.proxy({
                from: { topicId: 'app.retry' },
                transform: async (message) => {
                    attempts.push(message.raw.id.msgId);
                    if (!available) {
                        throw new Error('Proxy dependency unavailable');
                    }
                    return message.raw;
                }
            });
        }
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: newALRoute('app.retry', 'message', 'world'),
            scope: 'world',
            typeId: 'app.retry.v1',
            resource: {}
        });

        await fixture.socket.receive(message);

        const keys = await stores.workQueue.getAllKeys();
        expect(keys).toHaveLength(1);
        await expect.poll(() => stores.workQueue.getItem(keys[0])).toMatchObject({ status: 'RETRY', dequeueAudit: { attempts: 1 } });
        const retry = await stores.workQueue.getItem(keys[0]);
        if (retry?.dequeueAudit.nextTs === undefined) {
            throw new Error('Expected the failed public consumer to retain a scheduled retry');
        }
        available = true;
        await vi.advanceTimersByTimeAsync(Math.max(0, retry.dequeueAudit.nextTs.epochMilliseconds - Date.now()));
        await expect.poll(() => stores.workQueue.getItem(keys[0])).toMatchObject({ status: 'COMPLETED', dequeueAudit: { attempts: 2 } });
        expect(attempts).toEqual([message.id.msgId, message.id.msgId]);
    });

    it.each([-1, 0, 1])('checks expiry after asynchronous topic authorization at deadline %+i ms', async (offsetMs) => {
        let nowMs = 10_000;
        vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
        onTestFinished(() => {
            vi.restoreAllMocks();
        });
        const expiresAtMs = nowMs + 1_000;
        const fixture = createIngressRouter({ defaultFanout: 'none', nowEpochMs: () => nowMs });
        fixture.router.defineTopic({
            participation: 'members',
            topicId: 'app.deadline',
            authorize: async () => {
                await Promise.resolve();
                nowMs = expiresAtMs + offsetMs;
                return true;
            }
        });
        const delivered: string[] = [];
        fixture.router.on({ topicId: 'app.deadline' }, async (message) => {
            delivered.push(message.raw.id.msgId);
        });
        const message = newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: newALRoute('app.deadline', 'message', 'all'),
            scope: 'all',
            typeId: 'app.deadline.v1',
            resource: {},
            options: { ttlMs: 1_000 }
        });

        if (offsetMs < 0) {
            await expect(fixture.router.route(message)).resolves.toBeUndefined();
        }
        else {
            await expect(fixture.router.route(message)).rejects.toBeInstanceOf(NonRetryableException);
        }

        expect(delivered).toEqual(offsetMs < 0 ? [message.id.msgId] : []);
    });

    it.each([-1, 0])(
        'judges a fresh-until message that names no staleness at the default staleness after authorization at deadline %+i ms',
        async (offsetMs) => {
            let nowMs = 10_000;
            vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
            onTestFinished(() => {
                vi.restoreAllMocks();
            });
            const defaultDeadlineAtMs = nowMs + 60_000;
            const fixture = createIngressRouter({ defaultFanout: 'none', nowEpochMs: () => nowMs });
            fixture.router.defineTopic({
                participation: 'members',
                topicId: 'app.deadline',
                authorize: async () => {
                    await Promise.resolve();
                    nowMs = defaultDeadlineAtMs + offsetMs;
                    return true;
                }
            });
            const delivered: string[] = [];
            fixture.router.on({ topicId: 'app.deadline' }, async (message) => {
                delivered.push(message.raw.id.msgId);
            });
            const message = newALBroadcastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.deadline', 'message', 'all'),
                scope: 'all',
                typeId: 'app.deadline.v1',
                resource: {},
                options: { qos: { expiry: { algo: 'fresh-until' } } }
            });

            if (offsetMs < 0) {
                await expect(fixture.router.route(message)).resolves.toBeUndefined();
            }
            else {
                await expect(fixture.router.route(message)).rejects.toBeInstanceOf(NonRetryableException);
            }

            expect(delivered).toEqual(offsetMs < 0 ? [message.id.msgId] : []);
        }
    );

    it('does not route a recognized state-sync payload on a user topic', async () => {
        const { router, socket, outbox } = createRouter();
        let handlerRan = false;
        let proxyTransformRan = false;
        router.on({ topicId: 'app.todo' }, () => {
            handlerRan = true;
        });
        router.proxy({
            from: { topicId: 'app.todo' },
            transform: (routedMessage) => {
                proxyTransformRan = true;
                return routedMessage.raw;
            },
            fanout: 'outbox'
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.todo', 'all', 'forged-state-sync'),
                scope: 'all',
                typeId: AppTopics.groupStateSnapshot,
                resource: { forged: true }
            }
        );

        await router.route(message);

        expect(handlerRan).toBe(false);
        expect(proxyTransformRan).toBe(false);
        expect(await outbox.getAllKeys()).toEqual([]);
        expect(socket.sent).toHaveLength(0);
    });

    it('rejects repeated router installation before callback replacement', () => {
        const { router } = createRouter();

        router.install();

        expect(() => router.install()).toThrow(/already installed/i);
    });

    it('fans out implicit app topics to their declared targets', async () => {
        const { router, socket } = createRouter();
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.cursor', 'all', 'cursor-1'),
                scope: 'all',
                typeId: 'cursor.position.v1',
                resource: { x: 1, y: 2 },
                options: {
                    exceptPeerIds: ['peer-1']
                }
            }
        );

        await router.route(message);

        expect(socket.sent.map((entry) => entry.connectionId).sort()).toEqual([
            'conn-2',
            'conn-3'
        ]);
        expect(
            socket.sent.every((entry) => entry.data.id.msgId === message.id.msgId)
        ).toBe(true);
    });

    it('reserves rallar topics for system middleware and sends a NACK under the rejected message\'s trace', async () => {
        const { router, socket } = createRouter();
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('rallar.internal', 'all', 'secret-1'),
                scope: 'all',
                typeId: 'internal.message.v1',
                resource: { ok: false },
                options: { traceId: 'trace-reserved-topic-message' }
            }
        );

        await router.route(message);

        expect(socket.sent).toHaveLength(1);
        expect(socket.sent[0].connectionId).toBe('conn-1');
        expect(socket.sent[0].data.payload.typeId).toBe(AL_CONTROL_NACK_TYPE_ID);
        expect(socket.sent[0].data.id.traceId).toBe('trace-reserved-topic-message');
    });

    it('uses lightweight validators for registered topics', async () => {
        const { router, socket } = createRouter();
        router.defineTopic({
            participation: 'members',
            topicId: 'app.todo',
            typeId: 'todo.item.updated.v1',
            validate: (value) => typeof value === 'object' && value !== null && 'title' in value
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.todo', 'all', 'todo-1'),
                scope: 'all',
                typeId: 'todo.item.updated.v1',
                resource: { done: true }
            }
        );

        await router.route(message);

        expect(socket.sent).toHaveLength(1);
        expect(socket.sent[0].connectionId).toBe('conn-1');
        expect(socket.sent[0].data.payload.typeId).toBe(AL_CONTROL_NACK_TYPE_ID);
    });

    it('notifies registered listeners and allows default fanout to be disabled', async () => {
        const { router, socket } = createRouter();
        const handledPayloads: JsonWireValue[] = [];
        router.defineTopic({
            participation: 'members',
            topicId: 'app.todo',
            typeId: 'todo.item.updated.v1',
            fanout: 'none',
            validate: () => true
        });
        router.on(
            { topicId: 'app.todo', typeId: 'todo.item.updated.v1' },
            async (handledMessage) => {
                handledPayloads.push(decodeJsonWireValue(handledMessage.payload));
            }
        );
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.todo', 'all', 'todo-1'),
                scope: 'all',
                typeId: 'todo.item.updated.v1',
                resource: { title: 'Ship router', done: false }
            }
        );

        await router.route(message);

        expect(handledPayloads).toEqual([{
            title: 'Ship router',
            done: false
        }]);
        expect(socket.sent).toHaveLength(0);
    });

    it('can route registered topics through the QueueBox outbox', async () => {
        let outboxWakeRequested = false;
        const { router, outboundStores } = createRouter({
            wakeOutbox: () => {
                outboxWakeRequested = true;
            }
        });
        router.defineTopic({
            participation: 'members',
            topicId: 'app.todo',
            typeId: 'todo.item.updated.v1',
            fanout: 'outbox'
        });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.todo', 'all', 'todo-1'),
                scope: 'all',
                typeId: 'todo.item.updated.v1',
                resource: { title: 'Durable fanout', done: false },
                options: {
                    reliability: 'at-least-once',
                    ack: 'none'
                }
            }
        );

        await router.route(message);

        expect((await outboundStores.admissionStore.readSentMessage(message.id.msgId))?.msg).toMatchObject({
            id: message.id,
            route: message.route,
            targets: { mode: 'broadcast', scope: 'all' },
            payload: message.payload,
            delivery: { reliability: 'at-least-once', ack: 'none' },
            constraints: { expiresAtMs: message.id.ts + 30_000 }
        });
        expect(message.constraints).toBeUndefined();
        expect(outboxWakeRequested).toBe(true);
    });

    it('publishes no default fanout for a unicast addressed to the server itself (R-S3c-i-5)', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        onTestFinished(() => warn.mockRestore());
        const { router, socket, outboundStores } = createRouter();
        router.defineTopic({ participation: 'members', topicId: 'app.durable', typeId: 'app.command.v1', fanout: 'outbox' });
        const handled: string[] = [];
        router.on({ topicId: 'app.command' }, async (message) => {
            handled.push(message.raw.id.msgId);
        });
        const liveOnly = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.command', 'all', 'command-1'),
                toPeerId: router.serverPeerId,
                typeId: 'app.command.v1',
                resource: { go: true }
            }
        );
        const durable = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.durable', 'all', 'command-2'),
                toPeerId: router.serverPeerId,
                typeId: 'app.command.v1',
                resource: { go: true },
                options: { reliability: 'at-least-once', ack: 'none' }
            }
        );

        await router.route(liveOnly);
        await router.route(durable);

        expect(handled).toEqual([liveOnly.id.msgId]);
        expect(socket.sent).toHaveLength(0);
        expect(warn).not.toHaveBeenCalledWith('Rallar server WS topic had no recipients: app.command');
        expect(await outboundStores.admissionStore.readSentMessage(durable.id.msgId)).toBeUndefined();
    });

    it('keeps the default fanout for a unicast addressed to another peer, in a room or on an outbox topic (R-S3c-i-5)', async () => {
        const { router, socket, outboundStores } = createRouter({ authorizeRoomMessage: () => true });
        router.defineTopic({ participation: 'members', topicId: 'app.durable', typeId: 'app.command.v1', fanout: 'outbox' });
        const handled: string[] = [];
        router.on({ topicId: 'room.command' }, async (message) => {
            handled.push(message.raw.id.msgId);
        });
        const roomUnicast = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('room.command', 'room-1', 'command-1'),
                toPeerId: 'peer-2',
                typeId: 'app.command.v1',
                resource: { go: true },
                options: { groupRef: createGroupSnapshot('room-1', ['peer-1', 'peer-2'], 1).group }
            }
        );
        const durable = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.durable', 'all', 'command-2'),
                toPeerId: 'peer-2',
                typeId: 'app.command.v1',
                resource: { go: true },
                options: { reliability: 'at-least-once', ack: 'none' }
            }
        );

        const source = { kind: 'ws-client' as const, peerId: 'peer-1', authenticatedScope: AUDIENCE_SCOPE };
        await router.route(roomUnicast, source);
        await router.route(durable, source);

        expect(handled).toEqual([roomUnicast.id.msgId]);
        expect(socket.sent.map((entry) => [entry.connectionId, entry.data.id.msgId])).toEqual([
            ['conn-2', roomUnicast.id.msgId]
        ]);
        expect((await outboundStores.admissionStore.readSentMessage(durable.id.msgId))?.msg).toMatchObject({
            id: durable.id,
            targets: { mode: 'unicast', toPeerId: 'peer-2' }
        });
    });

    it('refuses a member\'s room unicast whose route names another room than the one it is addressed in (R-S3c-i-33)', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        onTestFinished(() => warn.mockRestore());
        const fixture = createAudienceRouter({
            admittedSessionIds: ['peer-1', 'peer-2'],
            currentSessionIds: ['peer-1', 'peer-2'],
            disconnectedSessionIds: [],
            fanout: 'live-only'
        });
        const misattributed = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('room.chat', 'room-2', 'unicast-naming-room-2'),
                toPeerId: 'peer-2',
                typeId: 'chat.message.v1',
                resource: { text: 'for room 2?' },
                options: { groupRef: AUDIENCE_ROOM }
            }
        );

        await fixture.sockets['peer-1']!.receive(misattributed);

        expect(readChatRecipients(fixture)).toEqual([]);
        expect(fixture.sockets['peer-1']!.sent.map((sent) => parseALControlMessage(sent))).toMatchObject([{
            type: 'nack',
            payload: { msgId: misattributed.id.msgId, reason: 'unauthorized' }
        }]);
    });

    it('publishes a proxy room message with its full scoped identity', async () => {
        const { router, outboundStores } = createRouter({ authorizeRoomMessage: () => true });
        const roomRef: GroupRef = {
            applicationId: 'proxy-application',
            workspaceId: 'proxy-workspace',
            groupId: 'proxy-room'
        };
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('app.proxy', 'original-context', 'proxy-message'),
                scope: 'all',
                typeId: 'proxy.message.v1',
                resource: { text: 'scoped delivery' },
                options: { reliability: 'at-least-once', ack: 'receiver' }
            }
        );
        router.defineTopic({ participation: 'members', topicId: 'app.proxy', fanout: 'none' });
        router.on({ topicId: 'app.proxy' }, async (_message, context) => {
            await context.proxy.toRoom(roomRef, message, {
                fanout: 'outbox',
                exceptPeerIds: ['peer-2']
            });
        });

        await router.route(message);

        const retained = await outboundStores.admissionStore.readSentMessage(message.id.msgId);
        if (!retained) {
            throw new Error('Expected a persisted scoped proxy message');
        }
        const published = retained.msg;
        expect(published.targets).toEqual({
            mode: 'broadcast',
            scope: 'room',
            groupRef: roomRef,
            exceptPeerIds: ['peer-2']
        });
        expect(published.route).toEqual({ ...message.route, contextId: roomRef.groupId });
        expect(published.id).toEqual(message.id);
        expect(message.targets).toEqual({ mode: 'broadcast', scope: 'all' });
    });

    it('can require explicit topic definitions while still rejecting custom prefixes', async () => {
        const { router } = createRouter({ allowImplicitUserTopics: false });

        router.defineTopic({
            participation: 'members',
            topicId: 'app.todo',
            typeId: 'todo.item.updated.v1'
        });

        expect(() =>
            router.defineTopic({
                participation: 'members',
                topicId: 'custom.todo',
                typeId: 'todo.item.updated.v1'
            })
        ).toThrow('Rallar user WS topic must start with app. or room.');
    });

    it.each(['multicast', 'broadcast'] as const)(
        'passes the %s target groupRef and both floors into room authorization context',
        async (mode) => {
            const authorizeRoomMessage = vi.fn(() => true);
            const { router } = createRouter({
                authorizeRoomMessage
            });
            const group = createGroupSnapshot('room-1', ['peer-1'], 4).group;
            const route = newALRoute('room.chat', 'room-1', 'msg-1');
            const floors = { minSnapshotVersion: 4, rosterVersion: 2 };
            const message = mode === 'multicast'
                ? newALMulticastMessage({
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route,
                    groupRef: group,
                    typeId: 'chat.message.v1',
                    resource: { text: 'after join' },
                    options: floors
                })
                : newALBroadcastMessage({
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route,
                    scope: 'room',
                    typeId: 'chat.message.v1',
                    resource: { text: 'after join' },
                    options: {
                        groupRef: group,
                        ...floors
                    }
                });

            await router.route(message);

            expect(authorizeRoomMessage).toHaveBeenCalledWith(
                expect.objectContaining({
                    roomId: 'room-1',
                    roomRef: {
                        applicationId: 'app-1',
                        workspaceId: 'workspace-1',
                        groupId: 'room-1'
                    },
                    minSnapshotVersion: 4,
                    rosterVersion: 2
                })
            );
        }
    );

    it('requires explicit proof verification from a host room authorizer for signed ingress', async () => {
        const { router, socket } = createRouter({ authorizeRoomMessage: () => true });
        const signed = await signPublication(
            ROOM_PUBLICATION_CRYPTO,
            newALBroadcastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('room.chat', 'room-1', 'signed'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: {},
                options: { groupRef: createGroupSnapshot('room-1', ['peer-1'], 1).group, ttlMs: 1_000 }
            })
        );
        await router.route(signed);
        expect(socket.sent.map(({ data }) => parseALControlMessage(data)?.type)).toEqual(['nack']);
    });

    it('rejects room messages as not-yet-in-sync when local cache is older than minSnapshotVersion', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const snapshot = createGroupSnapshot('room-1', ['peer-1'], 3);
            const { router, socket } = createRouter({
                authorizeRoomMessage: createGroupRoomWsAuthorizer({
                    readPublicationAuthority: () => Promise.reject(new Error('A members topic reads no publication authority.')),
                    readGroupSnapshot: () => snapshot,
                    readPreActivationAppData: () => 'allowed',
                    nowEpochMs: Date.now
                })
            });
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: newALRoute('room.chat', 'room-1', 'msg-1'),
                    scope: 'room',
                    typeId: 'chat.message.v1',
                    resource: { text: 'after join' },
                    options: {
                        groupRef: snapshot.group,
                        minSnapshotVersion: 4
                    }
                }
            );

            await router.route(message);

            expect(socket.sent).toHaveLength(1);
            expect(socket.sent[0].connectionId).toBe('conn-1');
            expect(socket.sent[0].data.payload.typeId).toBe(AL_CONTROL_NACK_TYPE_ID);
            const control = parseALControlMessage(socket.sent[0].data);
            if (control?.type !== 'nack') {
                throw new Error('Expected a decoded NACK control');
            }
            const nack = control.payload;
            // The NACK names the refused message's sender as its origin, which the client checks against its own owner row.
            expect(nack).toMatchObject({
                msgId: message.id.msgId,
                originPeerId: message.id.senderId,
                reason: 'not-yet-in-sync',
                serverSnapshotVersion: 3
            });
            expect(nack).not.toHaveProperty('groupId');
            expect(nack).not.toHaveProperty('minSnapshotVersion');
            expect(nack).not.toHaveProperty('retryAfterMs');
        }
        finally {
            warn.mockRestore();
        }
    });

    it('rejects a stale room snapshot before AL admission without acknowledging the message', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const snapshot = createGroupSnapshot('room-1', ['peer-1'], 3);
            const { router, socket } = createIngressRouter({
                authorizeRoomMessage: createGroupRoomWsAuthorizer({
                    readPublicationAuthority: () => Promise.reject(new Error('A members topic reads no publication authority.')),
                    readGroupSnapshot: () => snapshot,
                    readPreActivationAppData: () => 'allowed',
                    nowEpochMs: Date.now
                })
            });
            router.install();
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: newALRoute('room.chat', 'room-1', 'msg-pre-admission'),
                    scope: 'room',
                    typeId: 'chat.message.v1',
                    resource: { text: 'too new' },
                    options: {
                        groupRef: snapshot.group,
                        minSnapshotVersion: 4,
                        reliability: 'at-least-once',
                        ack: 'receiver'
                    }
                }
            );

            await socket.receive(message);

            expect(socket.sent).toHaveLength(1);
            expect(parseALControlMessage(socket.sent[0])).toMatchObject({
                type: 'nack',
                payload: {
                    msgId: message.id.msgId,
                    reason: 'not-yet-in-sync',
                    serverSnapshotVersion: 3
                }
            });
        }
        finally {
            warn.mockRestore();
        }
    });

    it('does not apply the user-topic room authorizer to reserved middleware messages', async () => {
        const { router, socket } = createIngressRouter({
            authorizeRoomMessage: () => false
        });
        router.install();
        const group = createGroupSnapshot('room-1', ['peer-1'], 1).group;
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute(AppTopics.groupStateSnapshot, 'room-1', 'reserved-room-message'),
                scope: 'room',
                typeId: AppTopics.groupStateSnapshot,
                resource: { snapshot: 'system-owned' },
                options: { groupRef: group }
            }
        );

        await socket.receive(message);

        expect(socket.sent).toEqual([]);
    });

    it('keeps pre-admission room audiences bound to the first pending decision for each envelope', async () => {
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const firstAdmissionRead = Promise.withResolvers<void>();
        const releaseFirstAdmission = Promise.withResolvers<void>();
        const allAuthorizationsCompleted = Promise.withResolvers<void>();
        const readIncomingMessage = stores.admissionStore.readIncomingMessage.bind(stores.admissionStore);
        let firstAdmissionBlocked = false;
        vi.spyOn(stores.admissionStore, 'readIncomingMessage').mockImplementation(async (input) => {
            if (!firstAdmissionBlocked) {
                firstAdmissionBlocked = true;
                firstAdmissionRead.resolve();
                await releaseFirstAdmission.promise;
            }
            return await readIncomingMessage(input);
        });
        const publishedAudiences: { readonly msgId: string; readonly sessionIds: readonly string[]; }[] = [];
        let authorizationCount = 0;
        const group = createGroupSnapshot('room-1', ['peer-1'], 1).group;
        const { router, service, socket } = createIngressRouter({
            nowEpochMs: () => 1,
            authorizeRoomMessage: ({ message }) => {
                if (!message.targets) {
                    return false;
                }
                authorizationCount += 1;
                if (authorizationCount === 3) {
                    allAuthorizationsCompleted.resolve();
                }
                return {
                    authorized: true,
                    audience: {
                        targets: message.targets,
                        sessions: Array.from({ length: authorizationCount }, (_, index) => createGroupPresenceRecord('room-1', `session-${index + 1}`, 1)),
                        snapshotVersion: 1,
                        recipientConnectionGenerationIds: {}
                    }
                };
            }
        }, stores);
        const sendToTargetsWithResult = service.sendToTargetsWithResult.bind(service);
        vi.spyOn(service, 'sendToTargetsWithResult').mockImplementation((input) => {
            publishedAudiences.push({ msgId: input.message.id.msgId, sessionIds: [...input.recipientSessionIds ?? []] });
            return sendToTargetsWithResult(input);
        });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            router.install();
            const first = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: newALRoute('room.chat', 'room-1', 'shared-id'),
                    scope: 'room',
                    typeId: 'chat.message.v1',
                    resource: { text: 'first' },
                    options: { groupRef: group }
                }
            );
            const second = {
                ...newALBroadcastMessage(
                    {
                        createdAtEpochMs: Date.now(),
                        senderId: 'peer-1',
                        route: newALRoute('room.chat', 'room-1', 'second-id'),
                        scope: 'room',
                        typeId: 'chat.message.v1',
                        resource: { text: 'second' },
                        options: { groupRef: group }
                    }
                ),
                id: first.id
            };

            const firstIngress = socket.receive(first);
            await firstAdmissionRead.promise;
            const duplicateIngress = socket.receive(first);
            const alteredIngress = socket.receive(second);
            await allAuthorizationsCompleted.promise;
            releaseFirstAdmission.resolve();
            await Promise.all([firstIngress, duplicateIngress, alteredIngress]);
            const keys = await stores.workQueue.getAllKeys();
            expect(keys.length).toBeGreaterThan(0);
            await waitForSettledALInboundWork(stores.workQueue);

            expect(publishedAudiences).toEqual([{
                msgId: first.id.msgId,
                sessionIds: ['session-1']
            }]);
        }
        finally {
            error.mockRestore();
            warn.mockRestore();
        }
    });

    it('stamps the admission-time audience with the snapshot version it was read at', async () => {
        const group = createGroupSnapshot('room-1', ['peer-1'], 1).group;
        const { router, socket } = createIngressRouter({
            nowEpochMs: () => 1,
            authorizeRoomMessage: ({ message }) =>
                message.targets === undefined ? false : {
                    authorized: true,
                    audience: {
                        targets: message.targets,
                        sessions: [createGroupPresenceRecord('room-1', 'peer-2', 1)],
                        snapshotVersion: 9,
                        recipientConnectionGenerationIds: {}
                    }
                }
        });
        router.install();
        const message: ALMessage = {
            ...newALBroadcastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('room.chat', 'room-1', 'stamp-1'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: {},
                options: {
                    groupRef: group
                }
            }),
            delivery: { reliability: 'at-least-once', ack: 'receiver' }
        };

        await socket.receive(message);

        await expect.poll(() =>
            socket.sent
                .filter((sent) => sent.payload.typeId === AL_CONTROL_RECEIPT_TYPE_ID)
                .map((sent) => JSON.parse(sent.payload.resource))
        ).toEqual([
            expect.objectContaining({ phase: 'admitted', expectedRecipientPeerIds: ['peer-2'], snapshotVersion: 9 })
        ]);
    });

    it('keeps a session that leaves the room after admission in the live-only audience it was admitted to (D43)', async () => {
        const fixture = createAudienceRouter({
            admittedSessionIds: ['peer-1', 'peer-2', 'peer-3'],
            currentSessionIds: ['peer-1', 'peer-2'],
            disconnectedSessionIds: [],
            fanout: 'live-only'
        });
        const message = createReceiverRoomBroadcast('left-after-admission');

        await fixture.sockets['peer-1']!.receive(message);

        // A client's room broadcast reaches its admitted audience but never its own origin session.
        await expect.poll(() => readChatRecipients(fixture)).toEqual(['peer-2', 'peer-3']);
    });

    it('sends only to the connected part of the admitted audience and keeps the disconnected one expected', async () => {
        const fixture = createAudienceRouter({
            admittedSessionIds: ['peer-1', 'peer-2', 'peer-3'],
            currentSessionIds: ['peer-1', 'peer-2', 'peer-3'],
            disconnectedSessionIds: ['peer-3'],
            fanout: 'live-only'
        });
        const message = createReceiverRoomBroadcast('disconnected-after-admission');

        await fixture.sockets['peer-1']!.receive(message);

        // A client's room broadcast reaches its admitted audience but never its own origin session.
        await expect.poll(() => readChatRecipients(fixture)).toEqual(['peer-2']);
        await expect.poll(() => readReceipts(fixture.sockets['peer-1']!)).toEqual([
            expect.objectContaining({ phase: 'admitted', expectedRecipientPeerIds: ['peer-2', 'peer-3'] })
        ]);
    });

    it('does not deliver an inbound unicast to a same-ID recipient reconnected in another scope', async () => {
        const matching = createAudienceRouter({
            admittedSessionIds: ['peer-2'],
            currentSessionIds: ['peer-2'],
            disconnectedSessionIds: [],
            fanout: 'live-only'
        });
        const fixture = createAudienceRouter({
            admittedSessionIds: ['peer-2'],
            currentSessionIds: ['peer-2'],
            disconnectedSessionIds: [],
            fanout: 'live-only',
            scopeBySessionId: { 'peer-2': { applicationId: 'other', workspaceId: 'workspace-1' } }
        });
        const message: ALMessage = {
            ...createReceiverRoomBroadcast('wrong-scope-unicast'),
            targets: { mode: 'unicast', toPeerId: 'peer-2' }
        };

        await matching.sockets['peer-1']!.receive(message);
        await expect.poll(() => readChatRecipients(matching)).toEqual(['peer-2']);
        await fixture.sockets['peer-1']!.receive(message);
        await expect.poll(() => readReceipts(fixture.sockets['peer-1']!)).toHaveLength(1);

        expect(readChatRecipients(fixture)).toEqual([]);
    });

    it('carries authenticated inbound scope into public unicast outbox admission', async () => {
        const fixture = createAudienceRouter({
            admittedSessionIds: ['peer-2'],
            currentSessionIds: ['peer-2'],
            disconnectedSessionIds: [],
            fanout: 'outbox'
        });
        const message: ALMessage = {
            ...createReceiverRoomBroadcast('client-unicast-outbox'),
            targets: { mode: 'unicast', toPeerId: 'peer-2' },
            delivery: undefined,
            qos: { ack: { algo: 'hop' }, durability: { algo: 'local-outbox' } }
        };
        await fixture.router.route(message, { kind: 'ws-client', peerId: 'peer-1', authenticatedScope: AUDIENCE_SCOPE });

        await expect.poll(() => readChatRecipients(fixture)).toEqual(['peer-2']);
    });

    // The receipt keeps a frozen audience verbatim, so a frozen non-member is expected, never delivered to, and reads
    // unconfirmed (Q12, C11, R-S3c-i-11); delivery stays the authorized sessions.
    it.each([
        {
            frozen: ['peer-2'],
            delivered: ['peer-2'],
            expected: ['peer-2'],
            label: 'honours a frozen audience narrower than the room'
        },
        {
            frozen: ['peer-2', 'stranger'],
            delivered: ['peer-2'],
            expected: ['peer-2', 'stranger'],
            label: 'delivers a frozen audience naming a non-member to members only and expects all of it'
        }
    ])('$label on an RTC-frozen multicast that fell back to WS', async ({ frozen, delivered, expected }) => {
        const fixture = createAudienceRouter({
            admittedSessionIds: ['peer-1', 'peer-2', 'peer-3'],
            currentSessionIds: ['peer-1', 'peer-2', 'peer-3'],
            disconnectedSessionIds: [],
            fanout: 'live-only'
        });
        const message: ALMessage = {
            ...createReceiverRoomBroadcast('fell-back'),
            targets: { mode: 'multicast', groupRef: AUDIENCE_ROOM, recipientPeerIds: frozen, snapshotVersion: 3 }
        };

        await fixture.sockets['peer-1']!.receive(message);

        await expect.poll(() => readReceipts(fixture.sockets['peer-1']!)).toEqual([
            expect.objectContaining({ phase: 'admitted', expectedRecipientPeerIds: expected })
        ]);
        await expect.poll(() => readChatRecipients(fixture)).toEqual(delivered);
    });

    it('sends an outbox-fanned room broadcast to its admission audience and expects exactly it, never a later local session', async () => {
        const fixture = createAudienceRouter({
            admittedSessionIds: ['peer-1', 'peer-2'],
            currentSessionIds: ['peer-1', 'peer-2', 'peer-4'],
            disconnectedSessionIds: [],
            fanout: 'outbox'
        });
        const message = createReceiverRoomBroadcast('outbox-admitted-audience');

        await fixture.sockets['peer-1']!.receive(message);

        // A client's room broadcast reaches its admitted audience but never its own origin session.
        await expect.poll(() => readChatRecipients(fixture)).toEqual(['peer-2']);
        expect(await fixture.outboundStores.admissionStore.readReceiptState({ originPeerId: 'peer-1', msgId: message.id.msgId }))
            .toMatchObject({ mode: 'receiver', expectedPeerIds: ['peer-2'], ackedPeerIds: [] });
        expect(fixture.sockets['peer-4']!.sent.filter((sent) => sent.payload.typeId === 'chat.message.v1')).toEqual([]);
    });

    it.each(
        [
            { ack: 'best-effort', delivery: { reliability: 'best-effort', ack: 'none' }, qos: undefined },
            { ack: 'hop', delivery: undefined, qos: { ack: { algo: 'hop' }, durability: { algo: 'local-outbox' } } },
            { ack: 'receiver', delivery: { reliability: 'at-least-once', ack: 'receiver' }, qos: undefined }
        ] as const
    )('admits and delivers an outbox-fanned $ack room broadcast to a room larger than the wire collection limit', async ({ delivery, qos }) => {
        const sessionIds = Array.from({ length: 300 }, (_, index) => `session-${String(index).padStart(3, '0')}`);
        const fixture = createLargeOutboxRoom(sessionIds);
        const message: ALMessage = {
            ...createReceiverRoomBroadcast('large-room'),
            id: { v: 4, msgId: 'large-room-1', ts: Date.now(), senderId: sessionIds[0]!, traceId: 'trace-rallar-server-ws-router' },
            delivery,
            qos
        };

        await fixture.router.route(message, {
            kind: 'ws-client',
            peerId: sessionIds[0]!,
            authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
            groupRecipientPeerIds: sessionIds
        });

        // Every admitted session but the sender's own origin session receives it.
        await expect.poll(() => Object.values(fixture.sockets).filter((socket) => socket.sent.some((sent) => sent.id.msgId === 'large-room-1')).length).toBe(
            sessionIds.length - 1
        );
        const delivered = Object.values(fixture.sockets).flatMap((socket) => socket.sent.filter((sent) => sent.id.msgId === 'large-room-1'));
        expect(delivered.every((sent) => sent.targets?.mode === 'broadcast' && sent.targets.recipientPeerIds === undefined)).toBe(true);
    });

    it('intersects a retained audience with current resolver recipients when authorization delegates audience resolution', async () => {
        const { router, socket } = createRouter({ authorizeRoomMessage: () => true });
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: newALRoute('room.chat', 'room-1', 'retained-audience'),
                scope: 'room',
                typeId: 'chat.message.v1',
                resource: { text: 'original audience only' },
                options: { groupRef: createGroupSnapshot('room-1', ['peer-1'], 1).group }
            }
        );

        await router.route(message, {
            kind: 'ws-client',
            peerId: 'peer-1',
            authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
            groupRecipientPeerIds: ['peer-2', 'departed-peer']
        });

        expect(socket.sent.map((entry) => entry.connectionId)).toEqual(['conn-2']);
    });
});

describe('RallarServer.ws.publish current behavior', () => {
    it('returns the live-only send count and sends to resolved targets', async () => {
        const { server, socket } = createPublicRouterFixture();
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: newALRoute('app.cursor', 'all', 'cursor-1'),
                scope: 'all',
                typeId: 'cursor.position.v1',
                resource: { x: 1, y: 2 },
                options: {
                    exceptPeerIds: ['peer-1']
                }
            }
        );

        const result = await server.ws.publish({ message, scope: AUDIENCE_SCOPE, fanout: 'live-only' });

        expect(result).toMatchObject({
            fanout: 'live-only',
            status: 'sent-live',
            sentCount: 2,
            recipientCount: 2,
            failedCount: 0,
            entries: []
        });
        expect(socket.sent.map((entry) => entry.connectionId).sort()).toEqual([
            'conn-2',
            'conn-3'
        ]);
        expect(
            socket.sent.every((entry) => entry.data.id.msgId === message.id.msgId)
        ).toBe(true);
    });

    it('returns 0 for live-only fanout with zero recipients', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        try {
            const { server, socket } = createPublicRouterFixture({
                targetResolver: {
                    ...createTargetResolver(),
                    resolveBroadcastRecipients: () => []
                }
            });
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'server-1',
                    route: newALRoute('app.cursor', 'all', 'cursor-1'),
                    scope: 'all',
                    typeId: 'cursor.position.v1',
                    resource: { x: 1, y: 2 }
                }
            );

            const result = await server.ws.publish({ message, scope: AUDIENCE_SCOPE, fanout: 'live-only' });

            expect(result).toMatchObject({
                fanout: 'live-only',
                status: 'no-recipients',
                sentCount: 0,
                recipientCount: 0,
                failedCount: 0,
                entries: []
            });
            expect(socket.sent).toHaveLength(0);
            expect(warn).toHaveBeenCalledWith(
                'Rallar server WS topic had no recipients: app.cursor'
            );
        }
        finally {
            warn.mockRestore();
        }
    });

    it('returns partial-failure metadata for live-only send failures', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            const { server, socket } = createPublicRouterFixture({
                failingConnectionIds: ['conn-2']
            });
            const message = newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'server-1',
                    route: newALRoute('app.cursor', 'all', 'cursor-1'),
                    scope: 'all',
                    typeId: 'cursor.position.v1',
                    resource: { x: 1, y: 2 }
                }
            );

            const result = await server.ws.publish({ message, scope: AUDIENCE_SCOPE, fanout: 'live-only' });

            expect(result).toMatchObject({
                fanout: 'live-only',
                status: 'partial-failure',
                sentCount: 2,
                recipientCount: 3,
                failedCount: 1,
                entries: [],
                failures: [
                    {
                        peerId: 'peer-2',
                        connectionId: 'conn-2',
                        reason: 'send failed'
                    }
                ]
            });
            expect(socket.sent.map((entry) => entry.connectionId).sort()).toEqual([
                'conn-1',
                'conn-3'
            ]);
        }
        finally {
            error.mockRestore();
        }
    });

    it('returns queued-outbox metadata for durable outbox fanout', async () => {
        const { server, socket, outboundStores, qboxEngine } = createPublicRouterFixture();
        const groupRef: GroupRef = {
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            groupId: 'room-1'
        };
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: newALRoute('app.todo', 'room-1', 'todo-1'),
                scope: 'room',
                typeId: 'todo.item.updated.v1',
                resource: { title: 'Durable fanout', done: false },
                options: {
                    groupRef,
                    reliability: 'at-least-once',
                    ack: 'receiver'
                }
            }
        );

        const result = await server.ws.publish({ message, fanout: 'outbox' });

        expect(result).toMatchObject({
            fanout: 'outbox',
            status: 'queued-outbox',
            verdict: { kind: 'admitted', durable: true, queuedAttempts: 0 }
        });
        expect(result.entries).toHaveLength(1);
        expect((await outboundStores.admissionStore.readSentMessage(message.id.msgId))?.msg).toMatchObject({
            id: message.id,
            route: message.route,
            targets: { mode: 'broadcast', scope: 'room', groupRef },
            payload: message.payload,
            delivery: { reliability: 'at-least-once', ack: 'receiver' },
            constraints: { expiresAtMs: message.id.ts + 30_000 }
        });
        expect(message.constraints).toBeUndefined();
        expect(socket.sent).toHaveLength(0);
        expect(qboxEngine.wakeRequested).toBe(true);
    });

    it('maps a deferred admission verdict to skipped status', async () => {
        const { server, socket, service, qboxEngine } = createPublicRouterFixture();
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: newALRoute('app.todo', 'room-1', 'todo-deferred'),
                scope: 'room',
                typeId: 'todo.item.updated.v1',
                resource: { title: 'Deferred fanout', done: false },
                options: {
                    groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' },
                    reliability: 'at-least-once',
                    ack: 'receiver'
                }
            }
        );
        const verdict: ALDeliveryAdmissionVerdict = {
            kind: 'deferred',
            reason: 'not-yet-in-sync',
            detail: 'Group snapshot not yet applied'
        };
        vi.spyOn(service, 'enqueueOutboxIfAbsent').mockResolvedValue({
            verdict,
            message,
            entries: [],
            reason: verdict.detail,
            trackedReceiptAlgo: 'none'
        });

        const result = await server.ws.publish({ message, fanout: 'outbox' });

        expect(result).toMatchObject({ fanout: 'outbox', status: 'skipped', verdict });
        expect(socket.sent).toHaveLength(0);
        expect(qboxEngine.wakeRequested).toBe(false);
    });

    it.each([
        { reason: 'unauthorized' as const, expectedStatus: 'skipped' as const },
        { reason: 'malformed' as const, expectedStatus: 'failed' as const }
    ])('maps a refused admission verdict with reason $reason to status $expectedStatus', async ({ reason, expectedStatus }) => {
        const { server, socket, service, qboxEngine } = createPublicRouterFixture();
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: newALRoute('app.todo', 'room-1', `todo-refused-${reason}`),
                scope: 'room',
                typeId: 'todo.item.updated.v1',
                resource: { title: 'Refused fanout', done: false },
                options: {
                    groupRef: { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' },
                    reliability: 'at-least-once',
                    ack: 'receiver'
                }
            }
        );
        const verdict: ALDeliveryAdmissionVerdict = {
            kind: 'refused',
            reason,
            detail: `Outbound candidate refused: ${reason}`
        };
        vi.spyOn(service, 'enqueueOutboxIfAbsent').mockResolvedValue({
            verdict,
            message,
            entries: [],
            reason: verdict.detail,
            trackedReceiptAlgo: 'none'
        });

        const result = await server.ws.publish({ message, fanout: 'outbox' });

        expect(result).toMatchObject({ fanout: 'outbox', status: expectedStatus, verdict });
        expect(socket.sent).toHaveLength(0);
        expect(qboxEngine.wakeRequested).toBe(false);
    });

    it('rejects a durable room broadcast before the router can queue an unscoped envelope', async () => {
        const { server, socket, outbox, qboxEngine } = createPublicRouterFixture();
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: newALRoute('app.todo', 'room-1', 'todo-invalid-room'),
                scope: 'room',
                typeId: 'todo.item.updated.v1',
                resource: { title: 'Invalid durable fanout', done: false },
                options: {
                    reliability: 'at-least-once',
                    ack: 'receiver'
                }
            }
        );

        await expect(server.ws.publish({ message, scope: AUDIENCE_SCOPE, fanout: 'outbox' })).rejects.toThrow(
            /room broadcast group ref/i
        );

        expect(await outbox.getAllKeys()).toEqual([]);
        expect(socket.sent).toHaveLength(0);
        expect(qboxEngine.wakeRequested).toBe(false);
    });

    it('returns none metadata without sending or enqueueing', async () => {
        const { server, socket, outbox } = createPublicRouterFixture();
        const message = newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'server-1',
                route: newALRoute('app.todo', 'room-1', 'todo-1'),
                scope: 'room',
                typeId: 'todo.item.updated.v1',
                resource: { title: 'No fanout', done: false }
            }
        );

        const result = await server.ws.publish({ message, scope: AUDIENCE_SCOPE, fanout: 'none' });

        expect(result).toMatchObject({
            fanout: 'none',
            status: 'none',
            sentCount: 0,
            entries: []
        });
        expect(socket.sent).toHaveLength(0);
        expect(await outbox.getAllKeys()).toEqual([]);
    });

    it('reports minimal server websocket status from current connections', () => {
        const { server, socket } = createPublicRouterFixture();
        socket.connections.delete('conn-3');
        const closed = socket.connections.get('conn-2');
        if (!closed || !(closed.socket instanceof RouterIngressWebSocket)) {
            throw new Error('Expected the fixture native WebSocket');
        }
        closed.socket.readyState = WebSocket.CLOSED;

        expect(server.ws.status()).toEqual({
            transport: 'ws-server',
            connectionCount: 2,
            openConnectionCount: 1,
            connectionIds: ['conn-1', 'conn-2'],
            openConnectionIds: ['conn-1'],
            connections: [
                {
                    connectionId: 'conn-1',
                    isOpen: true
                },
                {
                    connectionId: 'conn-2',
                    isOpen: false
                }
            ]
        });
    });
});

interface RouterFixture {
    readonly router: RallarServerWsRouter;
    readonly service: WsQueueBoxServerService;
    readonly socket: RecordingWsServer;
    readonly outbox: QueueBoxResourceEntryRepository;
    readonly outboundStores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
}

const AUDIENCE_ROOM: GroupRef = { applicationId: 'app-1', workspaceId: 'workspace-1', groupId: 'room-1' };
const AUDIENCE_SCOPE = { applicationId: 'app-1', workspaceId: 'workspace-1' };

function createRouter(
    options?: Omit<ConstructorParameters<typeof RallarServerWsRouter>[1], 'grantedTopics' | 'fastMessages'>
): RouterFixture {
    const socket = createRecordingWsServer();
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({
        decodePrepared: decodeWsQueueBoxServerPreparedMessage
    });
    const outbox = outboundStores.workQueue;
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox,
        outboundStores,
        socket,
        name: 'server-1',
        readAuthenticatedConnectionScope: (connection) =>
            socket.connections.get(connection.id) === connection
                ? { scope: AUDIENCE_SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined,
        targetResolver: createTargetResolver()
    });
    const router = new RallarServerWsRouter(service, { grantedTopics: new WsGrantedTopicSet(), fastMessages: NO_FAST_MESSAGES, ...options });
    onTestFinished(() => service.dispose());

    return {
        router,
        service,
        socket,
        outbox,
        outboundStores
    };
}

interface IngressRouterFixture {
    readonly router: RallarServerWsRouter;
    readonly service: WsQueueBoxServerService;
    readonly socket: RouterIngressWebSocket;
}

function createIngressRouter(
    options: Omit<ConstructorParameters<typeof RallarServerWsRouter>[1], 'grantedTopics' | 'fastMessages'>,
    inboundStores?: ALInboundRuntimeStores,
    qosProvider?: ALQosInputProvider
): IngressRouterFixture {
    const server = new JsonWebSocketServer();
    const socket = new RouterIngressWebSocket();
    attachTestWebSocket(server, new ConnectionContext({ id: 'conn-1', socket }));
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(new Map()),
        socket: server,
        name: 'server-1',
        readAuthenticatedConnectionScope: (connection) =>
            server.connections.get(connection.id) === connection
                ? { scope: AUDIENCE_SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined,
        inboundStores,
        qosProvider,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerIdForConnection: () => 'peer-1',
            resolvePeerRecipients: (peerId) =>
                peerId === 'peer-1'
                    ? [{ peerId, connectionId: 'conn-1' }]
                    : [],
            resolveBroadcastRecipients: () => []
        }
    });
    onTestFinished(() => service.dispose());
    return {
        router: new RallarServerWsRouter(service, { grantedTopics: new WsGrantedTopicSet(), fastMessages: NO_FAST_MESSAGES, ...options }),
        service,
        socket
    };
}

interface AudienceRouterFixture {
    readonly router: RallarServerWsRouter;
    readonly service: WsQueueBoxServerService;
    readonly sockets: Readonly<Record<string, RouterIngressWebSocket>>;
    readonly outboundStores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
}

interface AudienceRouterInput {
    readonly admittedSessionIds: readonly string[];
    readonly currentSessionIds: readonly string[];
    readonly disconnectedSessionIds: readonly string[];
    /** `outbox`: the room topic leaves through the server's own outbound owner, to every session connected here. */
    readonly fanout: 'live-only' | 'outbox';
    readonly scopeBySessionId?: Readonly<Record<string, { applicationId: string; workspaceId: string; }>>;
}

/**
 * One connection per session, named by its session id. Admission authorizes `admittedSessionIds`; every
 * later authorization, which the route makes at dispatch, sees `currentSessionIds`, and by then the
 * sockets of `disconnectedSessionIds` have closed.
 */
function createAudienceRouter(input: AudienceRouterInput): AudienceRouterFixture {
    const { admittedSessionIds, currentSessionIds, disconnectedSessionIds } = input;
    const server = new JsonWebSocketServer();
    const sockets = Object.fromEntries(
        ['peer-1', 'peer-2', 'peer-3', 'peer-4'].map((sessionId) => [sessionId, new RouterIngressWebSocket()])
    );
    for (const [sessionId, socket] of Object.entries(sockets)) {
        attachTestWebSocket(server, new ConnectionContext({ id: sessionId, socket }));
    }
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: outboundStores.workQueue,
        outboundStores,
        socket: server,
        name: 'server-1',
        readAuthenticatedConnectionScope: (connection) =>
            server.connections.get(connection.id) === connection
                ? {
                    scope: input.scopeBySessionId?.[connection.id] ?? AUDIENCE_SCOPE,
                    expiresAtEpochMs: Number.MAX_SAFE_INTEGER
                }
                : undefined,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerIdForConnection: (connectionId) => connectionId,
            resolvePeerRecipients: (peerId) => [{ peerId, connectionId: peerId }],
            resolveBroadcastRecipients: () => input.fanout === 'outbox' ? Object.keys(sockets).map((peerId) => ({ peerId, connectionId: peerId })) : []
        }
    });
    onTestFinished(() => service.dispose());
    let authorizations = 0;
    const router = new RallarServerWsRouter(service, {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        nowEpochMs: () => 1,
        authorizeRoomMessage: ({ message }) => {
            authorizations += 1;
            if (authorizations === 2) {
                for (const sessionId of disconnectedSessionIds) {
                    sockets[sessionId]!.readyState = WebSocket.CLOSED;
                }
            }
            const sessionIds = authorizations === 1 ? admittedSessionIds : currentSessionIds;
            return message.targets === undefined ? false : {
                authorized: true,
                audience: {
                    targets: message.targets,
                    sessions: sessionIds.map((sessionId) => createGroupPresenceRecord('room-1', sessionId, 3)),
                    snapshotVersion: 3,
                    recipientConnectionGenerationIds: {}
                }
            };
        }
    });
    router.install().defineTopic({ participation: 'members', topicId: 'room.chat', fanout: input.fanout });
    return { router, service, sockets, outboundStores };
}

/** A room of `sessionIds`, each connected here, whose room topic fans out through the server outbox. */
function createLargeOutboxRoom(sessionIds: readonly string[]): Omit<AudienceRouterFixture, 'outboundStores'> {
    const server = new JsonWebSocketServer();
    const sockets = Object.fromEntries(sessionIds.map((sessionId) => [sessionId, new RouterIngressWebSocket()]));
    for (const [sessionId, socket] of Object.entries(sockets)) {
        attachTestWebSocket(server, new ConnectionContext({ id: sessionId, socket }));
    }
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: outboundStores.workQueue,
        outboundStores,
        socket: server,
        name: 'server-1',
        readAuthenticatedConnectionScope: (connection) =>
            server.connections.get(connection.id) === connection
                ? { scope: AUDIENCE_SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined,
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerIdForConnection: (connectionId) => connectionId,
            resolvePeerRecipients: (peerId) => [{ peerId, connectionId: peerId }],
            resolveBroadcastRecipients: () => sessionIds.map((peerId) => ({ peerId, connectionId: peerId }))
        }
    });
    onTestFinished(() => service.dispose());
    const router = new RallarServerWsRouter(service, {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        nowEpochMs: () => 1,
        authorizeRoomMessage: ({ message }) =>
            message.targets === undefined ? false : {
                authorized: true,
                audience: {
                    targets: message.targets,
                    sessions: sessionIds.map((sessionId) => createGroupPresenceRecord('room-1', sessionId, 3)),
                    snapshotVersion: 3,
                    recipientConnectionGenerationIds: {}
                }
            }
    });
    router.install().defineTopic({ participation: 'members', topicId: 'room.chat', fanout: 'outbox' });
    return { router, service, sockets };
}

function createReceiverRoomBroadcast(resourceId: string): ALMessage {
    return {
        ...newALBroadcastMessage({
            createdAtEpochMs: Date.now(),
            senderId: 'peer-1',
            route: newALRoute('room.chat', 'room-1', resourceId),
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: {},
            options: {
                groupRef: AUDIENCE_ROOM
            }
        }),
        delivery: { reliability: 'at-least-once', ack: 'receiver' }
    };
}

function readChatRecipients(fixture: AudienceRouterFixture): readonly string[] {
    return Object.entries(fixture.sockets)
        .filter(([, socket]) => socket.sent.some((sent) => sent.payload.typeId === 'chat.message.v1'))
        .map(([sessionId]) => sessionId);
}

function readReceipts(socket: RouterIngressWebSocket): readonly ALReceiptPayload[] {
    return socket.sent.flatMap((sent) => {
        const control = parseALControlMessage(sent);
        return control?.type === 'receipt' ? [control.payload] : [];
    });
}

class RouterIngressWebSocket extends EventTarget implements WebSocket {
    readonly CONNECTING = WebSocket.CONNECTING;
    readonly OPEN = WebSocket.OPEN;
    readonly CLOSING = WebSocket.CLOSING;
    readonly CLOSED = WebSocket.CLOSED;
    readonly binaryType: BinaryType = 'blob';
    readonly bufferedAmount = 0;
    readonly extensions = '';
    readonly protocol = '';
    readyState: WebSocket['readyState'] = WebSocket.OPEN;
    readonly url = 'ws://router-ingress-test';
    onclose = null;
    onerror = null;
    onmessage = null;
    onopen = null;
    readonly sent: ALMessage[] = [];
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
        if (typeof data !== 'string') {
            throw new TypeError('Router ingress test expects JSON text');
        }
        this.sent.push(decodePersistedALMessage(data));
        return data.length;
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

interface PublicRouterFixtureInput {
    readonly targetResolver?: WsServerTargetResolver;
    readonly failingConnectionIds?: readonly string[];
}

interface PublicRouterTestServer {
    readonly ws: RallarServerWsRouter;
}

interface RouterQueueWakeRecorder {
    wakeRequested: boolean;
    wake(): void;
}

interface PublicRouterFixture {
    readonly server: PublicRouterTestServer;
    readonly service: WsQueueBoxServerService;
    readonly socket: RecordingWsServer;
    readonly outbox: QueueBoxResourceEntryRepository;
    readonly outboundStores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly qboxEngine: RouterQueueWakeRecorder;
}

function createPublicRouterFixture(options: PublicRouterFixtureInput = {}): PublicRouterFixture {
    const socket = createRecordingWsServer({
        failingConnectionIds: options.failingConnectionIds
    });
    const outboundStores = createDefaultInMemoryALOutboundRuntimeStores({
        decodePrepared: decodeWsQueueBoxServerPreparedMessage
    });
    const outbox = outboundStores.workQueue;
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        readAuthenticatedConnectionScope: () => undefined,
        outbox,
        outboundStores,
        socket,
        name: 'server-1',
        targetResolver: options.targetResolver ?? createTargetResolver()
    });
    const qboxEngine = {
        wakeRequested: false,
        wake() {
            this.wakeRequested = true;
        }
    };
    onTestFinished(() => service.dispose());
    const server = {
        ws: new RallarServerWsRouter(service, {
            grantedTopics: new WsGrantedTopicSet(),
            fastMessages: NO_FAST_MESSAGES,
            wakeOutbox: () => qboxEngine.wake()
        })
    };

    return {
        server,
        service,
        socket,
        outbox,
        outboundStores,
        qboxEngine
    };
}

interface RecordingWsServerInput {
    readonly failingConnectionIds?: readonly string[];
}

interface RecordedWsSend {
    readonly connectionId: string;
    readonly data: ALMessage;
}

interface RecordingWsServer extends JsonWebSocketServer {
    readonly sent: RecordedWsSend[];
}

function createRecordingWsServer(options: RecordingWsServerInput = {}): RecordingWsServer {
    const sent: RecordedWsSend[] = [];
    const server = new JsonWebSocketServer();
    const failingConnectionIds = new Set(options.failingConnectionIds ?? []);
    for (const connectionId of ['conn-1', 'conn-2', 'conn-3']) {
        const socket = new RouterIngressWebSocket();
        socket.send = (data) => {
            if (failingConnectionIds.has(connectionId)) {
                throw new Error('send failed');
            }
            if (typeof data !== 'string') {
                throw new TypeError('Router fixture expects a serialized AL frame');
            }
            sent.push({ connectionId, data: decodePersistedALMessage(data) });
            return data.length;
        };
        attachTestWebSocket(server, new ConnectionContext({ id: connectionId, socket }));
    }
    return Object.assign(server, { sent });
}

function createTargetResolver(): WsServerTargetResolver {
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
                ? [
                    {
                        peerId,
                        connectionId
                    }
                ]
                : [];
        },
        resolveBroadcastRecipients: () =>
            Object.entries(connectionIdByPeerId).map(([peerId, connectionId]) => ({
                peerId,
                connectionId
            }))
    };
}

function createGroupSnapshot(
    groupId: string,
    sessionIds: readonly string[],
    snapshotVersion: number
): GroupSnapshot {
    const ownerPrincipalId = requireGroupOwner(sessionIds);
    const members = sessionIds.map((sessionId) => createGroupMemberRecord({ groupId, ownerPrincipalId, sessionId, snapshotVersion }));
    const activeSessions = sessionIds.map((sessionId) => createGroupPresenceRecord(groupId, sessionId, snapshotVersion));
    return {
        causalRevision: {
            groupRevision: snapshotVersion,
            presenceRevision: snapshotVersion
        },
        group: createTestGroup({
            applicationId: 'app-1',
            workspaceId: 'workspace-1',
            groupId,
            slug: groupId,
            displayName: groupId,
            activeMemberCount: sessionIds.length,
            ownerPrincipalId,
            snapshotVersion,
            metadataVersion: 1,
            rosterVersion: 1,
            presenceVersion: snapshotVersion,
            created: createAuditStamp(1, ownerPrincipalId),
            updated: createAuditStamp(snapshotVersion, ownerPrincipalId)
        }),
        members,
        activeSessions,
        memberCount: members.length,
        onlineMemberCount: activeSessions.length,
        publicationGrants: []
    };
}

function requireGroupOwner(sessionIds: readonly string[]): string {
    const ownerPrincipalId = sessionIds[0];
    if (ownerPrincipalId === undefined) {
        throw new Error('Group fixture requires an owner session');
    }
    return ownerPrincipalId;
}

interface CreateGroupMemberRecordInput {
    readonly groupId: string;
    readonly ownerPrincipalId: string;
    readonly sessionId: string;
    readonly snapshotVersion: number;
}

function createGroupMemberRecord(input: CreateGroupMemberRecordInput): GroupMember {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId: input.groupId,
        principalId: input.sessionId,
        role: input.sessionId === input.ownerPrincipalId ? 'owner' : 'member',
        status: 'active',
        joined: createAuditStamp(1, input.ownerPrincipalId),
        updated: createAuditStamp(input.snapshotVersion, input.ownerPrincipalId),
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        left: null,
        removed: null,
        banned: null
    };
}

function createGroupPresenceRecord(
    groupId: string,
    sessionId: string,
    snapshotVersion: number
): GroupPresenceSession {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId,
        sessionId,
        principalId: sessionId,
        generationId: `generation-${sessionId}`,
        connectionGenerationId: `ws-generation-${sessionId}`,
        publicationKey: null,
        drainingAtEpochMs: null,
        generationVersion: snapshotVersion,
        status: 'active',
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: snapshotVersion,
        expiresAtEpochMs: 60_000,
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
}

function createAuditStamp(atEpochMs: number, principalId: string): AuditStamp {
    return {
        atEpochMs,
        actor: { kind: 'principal', principalId },
        reason: null,
        traceId: null,
        requestId: null
    };
}
