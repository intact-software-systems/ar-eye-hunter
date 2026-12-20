import { decodeALControlMessage, type ALNackPayload } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { toALPublicationProofSigningInput } from '@shared/al-contracts/publication-proof/al-publication-proof.ts';
import {
    createDefaultInMemoryALInboundRuntimeStores,
    createVolatileALOutboundMemory,
    createVolatileALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import type { ALInboundResyncRequired } from '@shared/alm/inbound/al-inbound-resync-required.ts';
import type { ALInboundRuntimeDiagnosticsSink } from '@shared/alm/inbound/al-inbound-runtime-diagnostics.ts';
import { ALInboundAcknowledgementEvidence } from '@shared/alm/inbound/control/al-inbound-acknowledgement-evidence.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import * as shared from '@shared/mod.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import type { OnWebSocketMessageCallback } from '@shared/websocket/json-web-socket-client.ts';
import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';
import { createOutboundRuntimeWithWorkTask, runOutboundWorkTask } from './alm/outbound-runtime-test-fixture.ts';
import { ALWorkBatchTestObserver } from './alm/work/al-work-batch-test-observer.ts';
import { signPublication } from './multicast/rtc-publication-proof-fixtures.ts';
import { ROOM_PUBLICATION_CRYPTO } from './signature/publication-crypto-fixtures.ts';

beforeEach(() =>
    onTestFinished(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    })
);

describe('WsQueueBoxClientService QoS runtime', () => {
    it('sends volatile outbound messages immediately when the socket is open', async () => {
        const socket = createFakeWsSocket();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: outbox,
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());

        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-1',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'hello'
                }
            }
        );

        const result = await enqueueOutboxAndDrain(service, msg);

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(result.entries).toMatchObject([{ status: shared.EntityStatus.COMPLETED }]);
        expect(socket.sentJsonStrings).toHaveLength(1);
        expect(decodePersistedALMessage(socket.sentJsonStrings[0]).id.msgId).toBe(msg.id.msgId);
        expect((await readQueueEntries(outbox)).filter((entry) => entry.status !== shared.EntityStatus.COMPLETED)).toEqual([]);
    });

    it('returns duplicate and does not resend the same volatile outbound message twice', async () => {
        const socket = createFakeWsSocket();
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());
        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-duplicate',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'hello once'
                }
            }
        );

        const first = await enqueueOutboxAndDrain(service, msg);
        const second = await enqueueOutboxAndDrain(service, msg);

        expect(first.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(second.verdict).toEqual({ kind: 'duplicate' });
        expect(second.entry?.key).toEqual(first.entry?.key);
        expect(socket.sentJsonStrings).toHaveLength(1);
    });

    it('applies topic defaults from the qos provider on outbound sends', async () => {
        const socket = createFakeWsSocket();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                outbox: outbox,
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server',
                qosProvider: {
                    defaultsForMessage: (msg) =>
                        msg.payload.typeId === 'chat.private-text.v1'
                            ? {
                                durability: {
                                    algo: 'local-outbox',
                                    opts: {}
                                }
                            }
                            : undefined
                },
                reconnect: shared.DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());

        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-defaulted',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'persist me'
                }
            }
        );

        const result = await enqueueOutboxAndDrain(service, msg);

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(result.entries).toHaveLength(1);
        expect(socket.sentJsonStrings).toHaveLength(1);
        expect((await outbox.getAllKeys()).filter((key) => key.topicId === 'AL_OUTBOUND_MESSAGE')).toHaveLength(1);
    });

    it('refuses a receiver ack on world targets as unsupported and keeps it on a room send', async () => {
        const socket = createFakeWsSocket();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: outbox,
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());
        const route = { topicId: 'chat', resourceId: 'msg-world', contextId: 'world' };
        const delivery = { reliability: 'at-least-once', ack: 'receiver' } as const;

        const world = await enqueueOutboxAndDrain(
            service,
            shared.newALBroadcastMessage({
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route,
                scope: 'world',
                typeId: 'chat.message.v1',
                resource: { text: 'everyone' },
                options: delivery
            })
        );

        expect(world.verdict).toEqual({
            kind: 'refused',
            reason: 'unsupported',
            detail: 'ack receiver is unsupported for ws world targets'
        });
        expect(socket.sentJsonStrings).toEqual([]);
        expect(await outbox.getAllKeys()).toEqual([]);

        const roomSend = await enqueueOutboxAndDrain(
            service,
            shared.newALBroadcastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'self',
                    route: { ...route, resourceId: 'msg-room', contextId: 'room-1' },
                    scope: 'room',
                    typeId: 'chat.message.v1',
                    resource: { text: 'room' },
                    options: { ...delivery, groupRef: groupRef('room-1') }
                }
            )
        );

        expect(roomSend.verdict).toMatchObject({ kind: 'admitted' });
        expect(socket.sentJsonStrings).toHaveLength(1);
    });

    it('retries outbound messages when receiver acknowledgements time out', async () => {
        vi.useFakeTimers();

        const socket = createFakeWsSocket();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: outbox,
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());
        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-timeout',
                    contextId: 'conversation-1'
                },
                toPeerId: 'peer-1',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'retry me'
                },
                options: {
                    qos: {
                        delivery: {
                            algo: 'at-least-once'
                        },
                        ack: {
                            algo: 'hop',
                            opts: {
                                timeoutMs: 100
                            }
                        },
                        retry: {
                            algo: 'exp-backoff',
                            opts: {
                                maxAttempts: 1
                            }
                        }
                    }
                }
            }
        );
        await enqueueOutboxAndDrain(service, msg);
        expect(socket.sentJsonStrings).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(100);
        await expect.poll(async () => {
            await vi.advanceTimersByTimeAsync(100);
            return socket.sentJsonStrings.length;
        }).toBe(2);
        expect(socket.sentJsonStrings).toHaveLength(2);
        expect(decodePersistedALMessage(socket.sentJsonStrings[1]).id.msgId).toBe(msg.id.msgId);
    });

    it('retransmits missing ordered messages after repair controls arrive', async () => {
        const socket = createFakeWsSocket();
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());

        const seq1 = {
            ...shared.newALUnicastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'self',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-seq-1',
                        contextId: 'conversation-1'
                    },
                    toPeerId: 'peer-1',
                    typeId: 'chat.private-text.v1',
                    resource: {
                        text: 'one'
                    },
                    options: {
                        qos: { repair: { algo: 'retransmit', opts: { maxRepairs: 1 } } }
                    }
                }
            ),
            ordering: {
                orderingKey: 'conversation-1',
                epoch: 0,
                seq: 1
            }
        };
        const seq2 = {
            ...shared.newALUnicastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'self',
                    route: {
                        topicId: 'chat',
                        resourceId: 'msg-seq-2',
                        contextId: 'conversation-1'
                    },
                    toPeerId: 'peer-1',
                    typeId: 'chat.private-text.v1',
                    resource: {
                        text: 'two'
                    },
                    options: {
                        qos: { repair: { algo: 'retransmit', opts: { maxRepairs: 1 } } }
                    }
                }
            ),
            ordering: {
                orderingKey: 'conversation-1',
                epoch: 0,
                seq: 2
            }
        };

        await enqueueOutboxAndDrain(service, seq1);
        await enqueueOutboxAndDrain(service, seq2);

        const repair = shared.newALRepairControlMessage(
            { v: 4, msgId: 'control-repair', ts: 0, senderId: 'peer-1', traceId: 'trace-ws-qos-policy' },
            {
                msgId: seq2.id.msgId,
                fromPeerId: 'peer-1',
                toPeerId: 'self',
                reason: 'missing-seq',
                observedAtEpochMs: 0,
                orderingKey: shared.toALOrderingTrackKey(seq1),
                expectedSeq: 1,
                missingRanges: [{ from: 1, to: 1 }],
                gapRequestNumber: 1
            }
        );

        await socket.receive(service, repair);

        await expect.poll(() => socket.sentJsonStrings.length).toBe(3);
        expect(decodePersistedALMessage(socket.sentJsonStrings[2]).id.msgId).toBe(seq1.id.msgId);
    });

    it('retains immutable superseded payloads while dispatching only the latest waiting action', async () => {
        const socket = createFakeWsSocket();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: outbox,
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());

        const first = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'presence',
                    resourceId: 'presence-1',
                    contextId: 'room-1'
                },
                toPeerId: 'peer-1',
                typeId: 'presence.state.v1',
                resource: {
                    text: 'older'
                },
                options: {
                    qos: {
                        durability: {
                            algo: 'local-outbox'
                        },
                        supersedence: {
                            algo: 'latest-wins',
                            opts: {
                                supersedenceKey: 'presence:peer-1'
                            }
                        }
                    }
                }
            }
        );
        const second = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: {
                    topicId: 'presence',
                    resourceId: 'presence-2',
                    contextId: 'room-1'
                },
                toPeerId: 'peer-1',
                typeId: 'presence.state.v1',
                resource: {
                    text: 'newer'
                },
                options: {
                    qos: {
                        durability: {
                            algo: 'local-outbox'
                        },
                        supersedence: {
                            algo: 'latest-wins',
                            opts: {
                                supersedenceKey: 'presence:peer-1'
                            }
                        }
                    }
                }
            }
        );

        socket.native.readyState = 3;
        const firstResult = await enqueueOutboxAndDrain(service, first);
        const secondResult = await enqueueOutboxAndDrain(service, second);

        expect(firstResult.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(secondResult.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect((await outbox.getAllKeys()).filter((key) => key.topicId === 'AL_OUTBOUND_MESSAGE')).toHaveLength(2);

        expect(socket.sentJsonStrings).toEqual([]);
        socket.native.readyState = 1;

        // The owner's engine retries on its own schedule once the socket is open again; poll for it.
        await expect.poll(() => socket.sentJsonStrings.length).toBe(1);
        expect(decodePersistedALMessage(socket.sentJsonStrings[0]).id.msgId).toBe(second.id.msgId);
    });

    it('delivers exclusive inbound messages to the matching local consumer', async () => {
        const socket = createFakeWsSocket();
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());

        const receivedByFirst: string[] = [];
        const receivedBySecond: string[] = [];
        service.onInboxMessageDo(
            'tasks.job.v1',
            {
                onMessage: async (message) => {
                    receivedByFirst.push(message.id.msgId);
                }
            }
        );
        service.onAllInboxMessagesDo(
            {
                onMessage: async (message) => {
                    receivedBySecond.push(message.id.msgId);
                }
            }
        );

        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'tasks',
                    resourceId: 'job-1',
                    contextId: 'queue-1'
                },
                toPeerId: 'self',
                typeId: 'tasks.job.v1',
                resource: {
                    text: 'claim me'
                },
                options: {
                    qos: {
                        ownership: {
                            algo: 'exclusive'
                        }
                    }
                }
            }
        );

        await socket.receive(service, msg);

        await expect.poll(() => receivedByFirst).toEqual([msg.id.msgId]);
        expect(receivedBySecond).toEqual([]);
    });

    it('suppresses superseded inbound state updates', async () => {
        const socket = createFakeWsSocket();
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());

        const deliveredTexts: string[] = [];
        service.onInboxMessageDo(
            'presence.state.v1',
            {
                onMessage: async (message) => {
                    deliveredTexts.push(message.payload.resource);
                }
            }
        );

        const newer = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'presence',
                    resourceId: 'state-2',
                    contextId: 'room-1'
                },
                toPeerId: 'self',
                typeId: 'presence.state.v1',
                resource: {
                    text: 'newer'
                },
                options: {
                    qos: {
                        supersedence: {
                            algo: 'latest-wins',
                            opts: {
                                supersedenceKey: 'presence:peer-1'
                            }
                        }
                    }
                }
            }
        );
        const older = {
            ...shared.newALUnicastMessage(
                {
                    createdAtEpochMs: Date.now(),
                    senderId: 'peer-1',
                    route: {
                        topicId: 'presence',
                        resourceId: 'state-1',
                        contextId: 'room-1'
                    },
                    toPeerId: 'self',
                    typeId: 'presence.state.v1',
                    resource: {
                        text: 'older'
                    },
                    options: {
                        qos: {
                            supersedence: {
                                algo: 'latest-wins',
                                opts: {
                                    supersedenceKey: 'presence:peer-1'
                                }
                            }
                        }
                    }
                }
            ),
            id: {
                ...newer.id,
                msgId: crypto.randomUUID(),
                ts: newer.id.ts - 1_000
            },
            audit: {
                ...newer.audit,
                createdTs: (newer.audit?.createdTs ?? newer.id.ts) - 1_000
            }
        };

        await socket.receive(service, newer);
        await socket.receive(service, older);

        await expect.poll(() => deliveredTexts).toEqual([newer.payload.resource]);
    });

    // Ruled 2026-11-30, "Own streams only (Recommended)": a latest-wins row is keyed by the proven sender and the key,
    // so peer-2 naming peer-1's key starts a stream of its own and never supersedes peer-1's.
    it('keeps each sender\'s latest-wins stream to itself at the receiver', async () => {
        const delivered = await receiveCrossSenderStreamValues();

        expect(delivered).toEqual(['a-1', 'b-1', 'a-2', 'a-3']);
    });

    it('keeps deferred delivery unclaimed until overload clears', async () => {
        const socket = createFakeWsSocket();
        const stores = createDefaultInMemoryALInboundRuntimeStores();
        const engine = new shared.InboxOutboxEngine();
        let overloaded = true;
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server',
                inboundStores: stores,
                queueEngine: engine,
                qosProvider: {
                    liveForMessage: () => ({
                        overloaded
                    })
                },
                reconnect: shared.DEFAULT_WS_QUEUE_BOX_CLIENT_RECONNECT_OPTIONS
            }).enableDefaultCallbacks()
        );
        onTestFinished(async () => {
            const outcomes = await Promise.allSettled([service.close(), engine.stop()]);
            const failed = outcomes.find((outcome) => outcome.status === 'rejected');
            if (failed?.status === 'rejected') {
                throw failed.reason;
            }
        });

        let callbackCount = 0;
        service.onInboxMessageDo(
            'chat.private-text.v1',
            {
                onMessage: async () => {
                    callbackCount += 1;
                }
            }
        );

        const msg = shared.newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'defer-1',
                    contextId: 'conversation-1'
                },
                toPeerId: 'self',
                typeId: 'chat.private-text.v1',
                resource: {
                    text: 'defer me'
                },
                options: {
                    qos: {
                        congestion: {
                            algo: 'defer',
                            opts: {
                                priority: 2
                            }
                        }
                    }
                }
            }
        );

        await socket.receive(service, msg);

        expect(callbackCount).toBe(0);
        const keys = await stores.workQueue.getAllKeys();
        expect(keys).toHaveLength(1);
        await engine.runOnce();
        expect(await stores.workQueue.getItem(keys[0])).toMatchObject({
            status: shared.EntityStatus.NEW,
            dequeueAudit: { attempts: 0 }
        });
        expect(callbackCount).toBe(0);

        overloaded = false;
        await expect.poll(async () => {
            await engine.runOnce();
            return callbackCount;
        }).toBe(1);

        expect(callbackCount).toBe(1);
    });

    it('buffers ordered gaps and sends volatile negative controls on the ws receive path', async () => {
        const socket = createFakeWsSocket();
        const outbox = new shared.InMemoryQueueBox(new Map());
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: outbox,
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());

        const deliveredTexts: string[] = [];
        service.onInboxMessageDo(
            'chat.message.v1',
            {
                onMessage: async (message) => {
                    deliveredTexts.push(message.payload.resource);
                }
            }
        );

        const seq2 = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-2',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'two'
                },
                options: {
                    seq: 2,
                    reliability: 'at-least-once'
                }
            }
        );

        const seq1 = shared.newALMulticastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'peer-1',
                route: {
                    topicId: 'chat',
                    resourceId: 'msg-3',
                    contextId: 'group-1'
                },
                groupRef: groupRef('group-1'),
                typeId: 'chat.message.v1',
                resource: {
                    text: 'one'
                },
                options: {
                    seq: 1,
                    reliability: 'at-least-once'
                }
            }
        );

        await socket.receive(service, seq2);

        expect(deliveredTexts).toEqual([]);
        expect((await readQueueEntries(outbox)).filter((entry) => entry.status !== shared.EntityStatus.COMPLETED)).toEqual([]);

        await expect.poll(() => socket.sentJsonStrings.length).toBe(2);
        const sentTypeIds = socket.sentJsonStrings
            .map((serialized) => decodePersistedALMessage(serialized).payload.typeId)
            .sort();

        expect(sentTypeIds).toEqual([
            shared.AL_CONTROL_NACK_TYPE_ID,
            shared.AL_CONTROL_REPAIR_TYPE_ID
        ].sort());

        await socket.receive(service, seq1);

        await expect.poll(() => deliveredTexts).toEqual([seq1.payload.resource, seq2.payload.resource]);
    });

    it('buffers a gap on a server track, NACKs the server for it and delivers the track in order', async () => {
        const socket = createFakeWsSocket();
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());
        const deliveredSeqs: (number | undefined)[] = [];
        service.onInboxMessageDo('round.event.v1', {
            onMessage: async (message) => {
                deliveredSeqs.push(message.ordering?.seq);
            }
        });

        await socket.receive(service, serverRoundEvent(2));

        await expect.poll(() => readSentNacks(socket.sentJsonStrings)).toEqual([expect.objectContaining({
            msgId: 'round-event-2',
            fromPeerId: 'self',
            toPeerId: 'server',
            reason: 'gap',
            orderingKey: 'game-1:server:1',
            missingRanges: [{ from: 1, to: 1 }]
        })]);
        expect(deliveredSeqs).toEqual([]);

        await socket.receive(service, serverRoundEvent(1));

        await expect.poll(() => deliveredSeqs).toEqual([1, 2]);
    });

    it('hands a server track that needs resynchronization to the recovery owner with the server as its sender', async () => {
        const socket = createFakeWsSocket();
        const resyncs: ALInboundResyncRequired[] = [];
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server',
                onResyncRequired: (resync) => resyncs.push(resync)
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());

        await socket.receive(service, serverRoundEvent(258));

        await expect.poll(() => resyncs.map((resync) => resync.cursor)).toEqual([{
            orderingKey: 'game-1',
            senderId: 'server',
            epoch: 1,
            lastContiguousSeq: 0,
            expectedSeq: 1,
            observedSeq: 258,
            carrier: 'ws'
        }]);
        await expect.poll(() => readSentNacks(socket.sentJsonStrings)).toEqual([
            expect.objectContaining({ msgId: 'round-event-258', toPeerId: 'server', reason: 'resync-required' })
        ]);
    });

    it('admits an at-least-once send that requests no durability as volatile, even while the socket is closed', async () => {
        const socket = createFakeWsSocket();
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());
        const msg = shared.newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: { topicId: 'chat', resourceId: 'msg-volatile-closed', contextId: 'all' },
                scope: 'all',
                typeId: 'chat.message.v1',
                resource: { text: 'later' },
                options: { reliability: 'at-least-once', ttlMs: 30_000 }
            }
        );

        socket.native.readyState = 3;
        const result = await enqueueOutboxAndDrain(service, msg);

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(socket.sentJsonStrings).toEqual([]);
    });

    it('sends a best-effort volatile message made on a closed socket from its memory lane once the socket opens', async () => {
        const socket = createFakeWsSocket();
        const volatileStores = createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeALOutboundTransportMessage },
            createVolatileALOutboundMemory({}, undefined)
        );
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server',
                outboundVolatileStores: volatileStores
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());
        const msg = shared.newALBroadcastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'self',
                route: { topicId: 'chat', resourceId: 'msg-best-effort-closed', contextId: 'all' },
                scope: 'all',
                typeId: 'chat.message.v1',
                resource: { text: 'when open' }
            }
        );

        socket.native.readyState = 3;
        const result = await enqueueOutboxAndDrain(service, msg);

        expect(result.verdict).toMatchObject({ kind: 'admitted', durable: false });
        expect(await volatileStores.admissionStore.hasSentMessageAdmission(msg.id.msgId)).toBe(true);
        expect(socket.sentJsonStrings).toEqual([]);

        // No durable wake reaches the owner: its memory lane reschedules the not-ready attempt itself.
        socket.native.readyState = 1;
        await expect.poll(() => socket.sentJsonStrings.length).toBe(1);
        expect(decodePersistedALMessage(socket.sentJsonStrings[0]).id.msgId).toBe(msg.id.msgId);
    });

    it('sends a room send that names its ordering key alone with the track\'s next sequence, from its durable lane', async () => {
        const socket = createFakeWsSocket();
        const volatileStores = createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeALOutboundTransportMessage },
            createVolatileALOutboundMemory({}, undefined)
        );
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server',
                outboundVolatileStores: volatileStores
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());

        const first = await enqueueOutboxAndDrain(service, createKeyedRoomSend('keyed-1', {}));
        const second = await enqueueOutboxAndDrain(service, createKeyedRoomSend('keyed-2', {}));

        expect(first.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(second.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(socket.sentJsonStrings.map((sent) => decodePersistedALMessage(sent).ordering?.seq)).toEqual([1, 2]);
    });

    it('admits a handed-over copy below the head: the sequence another carrier\'s admission fixed is never guarded', async () => {
        const socket = createFakeWsSocket();
        const service = createOutboundRuntimeWithWorkTask(() =>
            shared.createDefaultWsQueueBoxClientService({
                onOrderingSkip: () => {},
                qosProvider: {},
                outbox: new shared.InMemoryQueueBox(new Map()),
                socket: socket.client,
                inboundDiagnostics: socket.inboundDiagnostics,
                sessionId: 'self',
                serverPeerId: 'server'
            }).enableDefaultCallbacks()
        );
        onTestFinished(() => service.close());

        const later = await enqueueOutboxAndDrain(service, createKeyedRoomSend('keyed-2', { seq: 2 }));
        const signed = await signPublication(ROOM_PUBLICATION_CRYPTO, createKeyedRoomSend('keyed-1', { seq: 1 }));
        const handedOver = await service.enqueueHandedOverIfAbsent(signed);
        await runOutboundWorkTask(service);

        expect(later.verdict).toMatchObject({ kind: 'admitted' });
        expect(handedOver.verdict).toMatchObject({ kind: 'admitted' });
        const delivered = socket.sentJsonStrings.map((sent) => decodePersistedALMessage(sent));
        expect(delivered.map((frame) => frame.ordering?.seq)).toEqual([2, 1]);
        expect(delivered[1]!.proof).toEqual(signed.proof);
        expect(toALPublicationProofSigningInput(delivered[1]!)).toBe(toALPublicationProofSigningInput(signed));
    });
});

/**
 * The server relays to `self` peer-1's a-1, then peer-2's b-1 naming peer-1's key, then peer-1's a-2 and a-3. b-1 is
 * stamped a minute ahead (a fast clock or a chosen stamp), so it compares newer than a-2 and older than a-3; a-3 arriving
 * last shows a-2 was judged before it. Answers what the application received.
 */
async function receiveCrossSenderStreamValues(): Promise<readonly string[]> {
    const socket = createFakeWsSocket();
    const service = createOutboundRuntimeWithWorkTask(() =>
        shared.createDefaultWsQueueBoxClientService({
            onOrderingSkip: () => {},
            qosProvider: {},
            outbox: new shared.InMemoryQueueBox(new Map()),
            socket: socket.client,
            inboundDiagnostics: socket.inboundDiagnostics,
            sessionId: 'self',
            serverPeerId: 'server'
        }).enableDefaultCallbacks()
    );
    onTestFinished(() => service.close());
    const delivered: string[] = [];
    service.onInboxMessageDo('pose.state.v1', {
        onMessage: async (message) => {
            delivered.push(message.route.resourceId);
        }
    });
    const nowMs = Date.now();

    await socket.receive(service, createPeerOneStreamValue('peer-1', 'a-1', nowMs));
    await expect.poll(() => delivered).toEqual(['a-1']);
    await socket.receive(service, createPeerOneStreamValue('peer-2', 'b-1', nowMs + 60_000));
    await expect.poll(() => delivered).toEqual(['a-1', 'b-1']);
    await socket.receive(service, createPeerOneStreamValue('peer-1', 'a-2', nowMs + 1_000));
    await socket.receive(service, createPeerOneStreamValue('peer-1', 'a-3', nowMs + 120_000));
    await expect.poll(() => delivered.at(-1)).toBe('a-3');
    return delivered;
}

/** A latest-wins value addressed to `self` on peer-1's stream key, whoever sends it. */
function createPeerOneStreamValue(senderId: string, resourceId: string, createdAtEpochMs: number): shared.ALMessage {
    return shared.newALUnicastMessage({
        createdAtEpochMs,
        senderId,
        route: { topicId: 'pose', resourceId, contextId: 'room-1' },
        toPeerId: 'self',
        typeId: 'pose.state.v1',
        resource: { resourceId },
        options: { qos: { supersedence: { algo: 'latest-wins', opts: { supersedenceKey: 'pose:peer-1' } } } }
    });
}

/** A room broadcast of `self` on the ordering key `chat`, with the sequence it states, if any. */
function createKeyedRoomSend(resourceId: string, ordering: Readonly<{ seq?: number; }>): shared.ALMessage {
    return shared.newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'self',
            route: { topicId: 'room.chat', resourceId, contextId: 'room-1' },
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: { resourceId },
            options: { groupRef: groupRef('room-1'), ttlMs: 30_000, ordering: { orderingKey: 'chat', ...ordering } }
        }
    );
}

interface WsQosSocketFixture {
    readonly client: shared.JsonWebSocketClient;
    readonly native: RecordingWebSocket;
    readonly sentJsonStrings: readonly string[];
    readonly inboundDiagnostics: ALInboundRuntimeDiagnosticsSink;
    receive(service: shared.WsQueueBoxClientService, message: shared.ALMessage): Promise<void>;
}

function createFakeWsSocket(): WsQosSocketFixture {
    const native = new RecordingWebSocket();
    const client = new shared.JsonWebSocketClient('ws://client-qos-policy-test', createPassThroughTransportFaultPort());
    client.ws = native;
    const callbacks: OnWebSocketMessageCallback[] = [];
    const batches = new ALWorkBatchTestObserver();
    const inboundDiagnostics: ALInboundRuntimeDiagnosticsSink = Object.assign(() => {}, {
        acknowledgementCapture: { evidence: ALInboundAcknowledgementEvidence, batchObservations: batches.batchObservations }
    });
    vi.spyOn(client, 'onWebSocketMessageDo').mockImplementation((_id, callback) => {
        callbacks.push(callback);
        return client;
    });
    return {
        client,
        native,
        sentJsonStrings: native.sent,
        inboundDiagnostics,
        async receive(service: shared.WsQueueBoxClientService, message: shared.ALMessage): Promise<void> {
            if (callbacks.length === 0) {
                throw new Error('The service must register its websocket receive callback');
            }
            for (const callback of callbacks) {
                await callback.onMessage(message, new MessageEvent('message', { data: JSON.stringify(message) }));
            }
            await batches.waitForPublishedBatches();
            await runOutboundWorkTask(service);
        }
    };
}

class RecordingWebSocket extends EventTarget implements WebSocket {
    readonly CONNECTING = 0;
    readonly OPEN = 1;
    readonly CLOSING = 2;
    readonly CLOSED = 3;
    binaryType: BinaryType = 'blob';
    readonly bufferedAmount = 0;
    readonly extensions = '';
    readonly protocol = '';
    readyState: WebSocket['readyState'] = 1;
    readonly url = 'ws://client-qos-policy-test';
    onclose = null;
    onerror = null;
    onmessage = null;
    onopen = null;
    readonly sent: string[] = [];

    close(): void {}
    send(data: string | ArrayBufferLike | Blob | ArrayBufferView): number {
        if (typeof data !== 'string') {
            throw new TypeError('The JSON transport must send text');
        }
        this.sent.push(data);
        return data.length;
    }
}

async function readQueueEntries(queue: shared.InMemoryQueueBox): Promise<shared.ResourceEntry[]> {
    const entries: shared.ResourceEntry[] = [];
    for (const key of await queue.getAllKeys()) {
        const entry = await queue.getItem(key);
        if (entry) {
            entries.push(entry);
        }
    }
    return entries;
}

/** A round event the server published on its own track: key `game-1`, epoch 1, the server's sequence. */
function serverRoundEvent(seq: number): shared.ALMessage {
    const message = shared.newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'server',
            route: { topicId: 'room.round.event', resourceId: `round-event-${seq}`, contextId: 'group-1' },
            scope: 'room',
            typeId: 'round.event.v1',
            resource: { seq },
            options: {
                groupRef: groupRef('group-1'),
                reliability: 'at-least-once',
                ack: 'receiver',
                ttlMs: 60_000,
                ordering: { orderingKey: 'game-1', epoch: 1, seq }
            }
        }
    );
    return { ...message, id: { ...message.id, msgId: `round-event-${seq}` } };
}

function readSentNacks(sentJsonStrings: readonly string[]): readonly ALNackPayload[] {
    return sentJsonStrings.flatMap((serialized) => {
        const control = decodeALControlMessage(decodePersistedALMessage(serialized)).right;
        return control?.type === 'nack' ? [control.payload] : [];
    });
}

function groupRef(groupId: string): GroupRef {
    return {
        applicationId: 'app-1',
        workspaceId: 'workspace-1',
        groupId
    };
}

/** Admits a message and waits for the one owner batch the admission committed, the way the worker does. */
async function enqueueOutboxAndDrain(
    service: shared.WsQueueBoxClientService,
    msg: shared.ALMessage
): Promise<shared.ALOutboundEnqueueResult> {
    const result = await service.enqueueOutboxIfAbsent(msg);
    await runOutboundWorkTask(service);
    return result;
}
