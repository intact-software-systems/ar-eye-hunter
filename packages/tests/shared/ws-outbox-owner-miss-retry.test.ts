import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import {
    createQueueBoxPubSubOutboxPublisher,
    installQueueBoxPubSubBridge,
    type CreateQueueBoxPubSubOutboxPublisherOptions,
    type QueueBoxPubSubOutboxPublisher
} from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-bridge.ts';
import type { QueueBoxPubSubBridge, QueueBoxPubSubMessage } from '@shared-server/rallar-system/queue-pubsub/queue-box-pub-sub-contracts.ts';
import { requeueRemoteWsOutboxDeliveryFailure } from '@shared-server/rallar-system/queue-pubsub/requeue-remote-ws-outbox-delivery-failure.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { ALAdmissionBackendConflictError } from '@shared/alm/ALAdmissionBackendConflictError.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import { createALOutboundAdmissionStore } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { ResourceInboxResilience } from '@shared/queuebox/resource-inbox/resource-inbox-resilience.ts';
import { EntityStatus, type ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';
import { CircuitBreakerPolicy } from '@shared/resilience/circuit-breaker.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsOutboxDeliveryOutcome, WsServerResolvedRecipient } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import type { WsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/ws-queue-box-server-outbound-planning.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import {
    ConnectionContext,
    JsonWebSocketServer
} from '@shared/websocket/json-web-socket-server.ts';

import { decodeSentALMessage } from './al-contracts/wire-form/decode-sent-al-message.ts';
import { drainEngine } from './alm/outbound-runtime-test-fixture.ts';
import { attachTestWebSocket } from './websocket/attach-test-web-socket.ts';
import { TestWebSocket } from './websocket/test-web-socket.ts';

const RAW_ENTRY_KEY = { topicId: 'app.crdt', resourceId: 'reply-1', contextId: 'rallar-server' };
const RECIPIENT_SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

interface WsOutboxTestSocket {
    readonly socket: JsonWebSocketServer;
    readonly connections: ReadonlyMap<string, TestWebSocket>;
}

interface CreateWsOutboxServiceInput {
    readonly outbox: InMemoryQueueBox;
    readonly outboundStores: ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage>;
    readonly socket: WsOutboxTestSocket;
    readonly name: string;
    readonly resolveRecipients: () => readonly WsServerResolvedRecipient[];
    readonly cluster: Pick<CreateQueueBoxPubSubOutboxPublisherOptions, 'bridge' | 'publisherId' | 'timing'>;
}

interface WsOutboxServiceFixture {
    readonly service: WsQueueBoxServerService;
    readonly engine: InboxOutboxEngine;
    readonly publisher: QueueBoxPubSubOutboxPublisher;
}

describe('durable WS outbox owner misses', () => {
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        TestWebSocket.instances.length = 0;
    });

    it('retries a non-owner miss so the process with the target socket can deliver', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const outbox = new InMemoryQueueBox();
        const outboundStores = createSharedOutboundStores(outbox);
        const ownerSocket = createSocket();
        const misses: WsOutboxDeliveryOutcome[] = [];
        const nonOwnerSocket = createSocket();
        const nonOwnerEngine = new InboxOutboxEngine();
        const nonOwner = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            readAuthenticatedConnectionScope: () => undefined,
            outbox,
            outboundStores,
            socket: nonOwnerSocket.socket,
            name: 'server-without-target',
            targetResolver: { requiresFrozenAudience: () => false, resolvePeerRecipients: () => [] },
            outboundDeliveryOutcome: (outcome) => misses.push(outcome),
            queueEngine: nonOwnerEngine
        });
        onTestFinished(() => nonOwner.dispose());
        const ownerEngine = new InboxOutboxEngine();
        const owner = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox,
            outboundStores,
            socket: ownerSocket.socket,
            name: 'server-with-target',
            readAuthenticatedConnectionScope: () => ({ scope: RECIPIENT_SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }),
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolvePeerRecipients: () => [{ peerId: 'writer-session', connectionId: 'writer-session' }]
            },
            queueEngine: ownerEngine
        });
        onTestFinished(() => owner.dispose());
        const entry = await enqueueDurableOutboxEntry(nonOwner, createUnicastMessage());

        // One trigger, then a passive wait for that one attempt to settle: a poll that redrives
        // finds isWork() false while the prior attempt is still in flight (its own batch guard), so
        // it can spin past the real-time poll timeout without ever giving that attempt a turn.
        await drainEngine(nonOwnerEngine);
        await expect.poll(async () => (await readEntry(outbox, entry.key)).status).not.toBe(EntityStatus.RESERVED);
        expect((await readEntry(outbox, entry.key)).status).toBe(EntityStatus.RETRY);
        expect(misses.length).toBeGreaterThanOrEqual(1);
        expect(misses.every((outcome) =>
            JSON.stringify(outcome) === JSON.stringify({
                status: 'no-current-recipient',
                messageId: 'durable-reply-1'
            })
        )).toBe(true);

        expect([...nonOwnerSocket.connections.values()].flatMap((connection) => connection.sent)).toEqual([]);
        expect([...ownerSocket.connections.values()].flatMap((connection) => connection.sent)).toEqual([]);

        vi.advanceTimersByTime(1);
        await drainEngine(ownerEngine);
        await expect.poll(async () => (await readEntry(outbox, entry.key)).status).not.toBe(EntityStatus.RESERVED);
        expect((await readEntry(outbox, entry.key)).status).toBe(EntityStatus.COMPLETED);
        expectNativeUnicast(ownerSocket, 'durable-reply-1');
    });

    it('keeps delivering after a burst of owner misses, since a typed retry does not open the dequeue breaker', async () => {
        const outbox = new InMemoryQueueBox();
        const socket = createSocket();
        const engine = new InboxOutboxEngine();
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox,
            outboundStores: createSharedOutboundStores(outbox),
            socket: socket.socket,
            name: 'server',
            readAuthenticatedConnectionScope: () => ({ scope: RECIPIENT_SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }),
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolvePeerRecipients: (peerId) => peerId === 'writer-session' ? [{ peerId, connectionId: peerId }] : []
            },
            dequeueResilience: createResilience(),
            queueEngine: engine
        });
        onTestFinished(() => service.dispose());
        const misses: ResourceEntry[] = [];
        for (let index = 0; index < 12; index += 1) {
            misses.push(
                await enqueueDurableOutboxEntry(service, {
                    ...createUnicastMessage(`miss-${index}`, `miss-${index}`),
                    targets: { mode: 'unicast', toPeerId: 'absent-session' }
                })
            );
        }

        await drainEngine(engine);
        await expect.poll(async () =>
            (await Promise.all(misses.map(async (miss) => (await readEntry(outbox, miss.key)).status)))
                .every((status) => status === EntityStatus.RETRY || status === EntityStatus.FAILED)
        ).toBe(true);
        const deliverable = await enqueueDurableOutboxEntry(service, createUnicastMessage());
        await drainEngine(engine);

        await expect.poll(async () => (await readEntry(outbox, deliverable.key)).status).toBe(EntityStatus.COMPLETED);
        expectNativeUnicast(socket, 'durable-reply-1');
    });

    it('counts no other failure of a message as one of the server', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const outbox = new InMemoryQueueBox();
        const socket = createSocket();
        const engine = new InboxOutboxEngine();
        const service = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox,
            outboundStores: createSharedOutboundStores(outbox),
            socket: socket.socket,
            name: 'server',
            readAuthenticatedConnectionScope: () => ({ scope: RECIPIENT_SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }),
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolvePeerRecipients: (peerId) => {
                    if (peerId !== 'writer-session') {
                        throw new Error('Row refused');
                    }
                    return [{ peerId, connectionId: peerId }];
                }
            },
            dequeueResilience: createResilience((error) => error.message !== 'Row refused'),
            queueEngine: engine
        });
        onTestFinished(() => service.dispose());
        const failing: ResourceEntry[] = [];
        for (let index = 0; index < 12; index += 1) {
            failing.push(
                await enqueueDurableOutboxEntry(service, {
                    ...createUnicastMessage(`refused-${index}`, `refused-${index}`),
                    targets: { mode: 'unicast', toPeerId: 'refused-session' }
                })
            );
        }

        await drainEngine(engine);
        await expect.poll(async () =>
            (await Promise.all(failing.map(async (row) => (await readEntry(outbox, row.key)).status)))
                .every((status) => status === EntityStatus.RETRY || status === EntityStatus.FAILED)
        ).toBe(true);
        const deliverable = await enqueueDurableOutboxEntry(service, createUnicastMessage());
        await drainEngine(engine);

        await expect.poll(async () => (await readEntry(outbox, deliverable.key)).status).toBe(EntityStatus.COMPLETED);
        expectNativeUnicast(socket, 'durable-reply-1');
    });

    it('redrives a durable send after a shared admission claim conflict', async () => {
        const outbox = new InMemoryQueueBox();
        const ownerSocket = createSocket();
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(outbox), Date.now);
        const admissionStore = createALOutboundAdmissionStore({
            nowMs: Date.now,
            canonicalScope: 'ws-owner-claim-conflict',
            decodePrepared: decodeWsQueueBoxServerPreparedMessage,
            namespace: 'ws-owner-claim-conflict',
            supersedenceTrackTtlMs: 60_000,
            backend,
            retention: normalizeALRuntimeStoreRetention()
        });
        let claimCalls = 0;
        const reserveEntries = backend.workQueue.reserveEntries.bind(backend.workQueue);
        vi.spyOn(backend.workQueue, 'reserveEntries').mockImplementation(async (input) => {
            claimCalls += 1;
            if (claimCalls === 2) {
                throw new ALAdmissionBackendConflictError('simulated shared claim race');
            }
            return await reserveEntries(input);
        });
        // Started explicitly so the runtime's own retry keeps ticking after the initial drain below,
        // the way an owned engine would while the claim conflict resolves.
        const engine = new InboxOutboxEngine();
        engine.start();
        onTestFinished(() => engine.stop());
        const owner = createDefaultWsQueueBoxServerService({
            inboundVolatileStores: undefined,
            outbox,
            socket: ownerSocket.socket,
            name: 'server-with-target',
            readAuthenticatedConnectionScope: () => ({ scope: RECIPIENT_SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }),
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolvePeerRecipients: () => [{ peerId: 'writer-session', connectionId: 'writer-session' }]
            },
            outboundStores: { admissionStore, workQueue: backend.workQueue },
            queueEngine: engine
        });
        onTestFinished(() => owner.dispose());
        const entry = await enqueueDurableOutboxEntry(owner, createUnicastMessage());

        await drainEngine(engine);
        await expect.poll(async () => (await readEntry(outbox, entry.key)).status).toBe(EntityStatus.COMPLETED);
        expect(claimCalls).toBeGreaterThanOrEqual(3);
        expectNativeUnicast(ownerSocket, 'durable-reply-1');
    });

    it('publishes a wrong-claimant outbox key so the socket owner delivers it', async () => {
        const outbox = new InMemoryQueueBox();
        const outboundStores = createSharedOutboundStores(outbox);
        const bus = createBridgeBus();
        const ownerSocket = createSocket();
        const { service: nonOwner, engine: nonOwnerEngine, publisher: nonOwnerPublisher } = createService({
            cluster: { bridge: bus, publisherId: 'non-owner' },
            outbox,
            outboundStores,
            socket: createSocket(),
            name: 'non-owner',
            resolveRecipients: () => []
        });
        const { service: owner, publisher: ownerPublisher } = createService({
            cluster: { bridge: bus, publisherId: 'owner' },
            outbox,
            outboundStores,
            socket: ownerSocket,
            name: 'owner',
            resolveRecipients: () => [
                { peerId: 'writer-session', connectionId: 'writer-session' }
            ]
        });
        await installQueueBoxPubSubBridge({
            publisher: nonOwnerPublisher,
            wsQBoxServerService: nonOwner
        });
        await installQueueBoxPubSubBridge({
            publisher: ownerPublisher,
            wsQBoxServerService: owner
        });
        const admittedEntry = await enqueueDurableOutboxEntry(nonOwner, createUnicastMessage());

        await drainEngine(nonOwnerEngine);
        await expect.poll(async () => (await readEntry(outbox, admittedEntry.key)).status).not.toBe(EntityStatus.RESERVED);
        expect((await readEntry(outbox, admittedEntry.key)).status).toBe(EntityStatus.COMPLETED);
        expectNativeUnicast(ownerSocket, 'durable-reply-1');
    });

    it('delivers a distributed broadcast on the claimant and every remote process', async () => {
        const outbox = new InMemoryQueueBox();
        const outboundStores = createSharedOutboundStores(outbox);
        const broadcast = { ...createUnicastMessage(), targets: { mode: 'broadcast' as const, scope: 'all' as const } };
        const bus = createBridgeBus();
        const timing: RallarTimingEvent[] = [];
        const claimantSocket = createSocket();
        const remoteSocket = createSocket();
        const { service: claimant, engine: claimantEngine, publisher: claimantPublisher } = createService({
            cluster: { bridge: bus, publisherId: 'claimant', timing: (event) => timing.push(event) },
            outbox,
            outboundStores,
            socket: claimantSocket,
            name: 'claimant',
            resolveRecipients: () => [
                { peerId: 'local-session', connectionId: 'local-session' }
            ]
        });
        const { service: remote, publisher: remotePublisher } = createService({
            cluster: { bridge: bus, publisherId: 'remote', timing: (event) => timing.push(event) },
            outbox,
            outboundStores,
            socket: remoteSocket,
            name: 'remote',
            resolveRecipients: () => [
                { peerId: 'remote-session', connectionId: 'remote-session' }
            ]
        });
        await installQueueBoxPubSubBridge({
            publisher: claimantPublisher,
            wsQBoxServerService: claimant
        });
        await installQueueBoxPubSubBridge({
            publisher: remotePublisher,
            wsQBoxServerService: remote
        });

        const admittedEntry = await enqueueDurableOutboxEntry(claimant, broadcast);

        await drainEngine(claimantEngine);
        await expect.poll(async () => (await readEntry(outbox, admittedEntry.key)).status).not.toBe(EntityStatus.RESERVED);

        expect(claimantSocket.connections.get('local-session')?.sent).toHaveLength(1);
        expect(remoteSocket.connections.get('remote-session')?.sent).toHaveLength(1);
        expect(timing).toEqual(expect.arrayContaining([
            expect.objectContaining({ operation: 'outbox-cluster-publish' }),
            expect.objectContaining({ operation: 'outbox-key-loaded' }),
            expect.objectContaining({
                operation: 'outbox-direct-send',
                details: expect.objectContaining({ recipientCount: 1, sentCount: 1, failedCount: 0 })
            })
        ]));
    });

    it('gates the first remote publication on the actual listener readiness', async () => {
        const outbox = new InMemoryQueueBox();
        const outboundStores = createSharedOutboundStores(outbox);
        const bus = createDelayedSecondSubscriberBridgeBus();
        const { service: claimant, engine: claimantEngine, publisher: claimantPublisher } = createService({
            cluster: { bridge: bus, publisherId: 'claimant' },
            outbox,
            outboundStores,
            socket: createSocket(),
            name: 'claimant',
            resolveRecipients: () => []
        });
        const remoteSocket = createSocket();
        const { service: remote, publisher: remotePublisher } = createService({
            cluster: { bridge: bus, publisherId: 'remote' },
            outbox,
            outboundStores,
            socket: remoteSocket,
            name: 'remote',
            resolveRecipients: () => [
                { peerId: 'writer-session', connectionId: 'writer-session' }
            ]
        });
        const claimantReadiness = installQueueBoxPubSubBridge({
            publisher: claimantPublisher,
            wsQBoxServerService: claimant
        });
        await claimantReadiness;
        const remoteReadiness = installQueueBoxPubSubBridge({
            publisher: remotePublisher,
            wsQBoxServerService: remote
        });
        onTestFinished(async () => {
            bus.releaseSecondSubscription();
            await remoteReadiness;
        });
        const beforeReadinessKey = (await enqueueDurableOutboxEntry(
            claimant,
            createUnicastMessage('published-before-readiness', 'reply-before-readiness')
        )).key;

        // One trigger, then a passive wait for the claimant's own attempt to settle, before the
        // remote subscriber ever joins: a redriving poll risks racing this row past readiness into
        // the second (post-readiness) drain below, defeating the gate this test observes.
        await drainEngine(claimantEngine);
        await expect.poll(async () => (await outbox.getItem(beforeReadinessKey))?.status)
            .not.toBe(EntityStatus.RESERVED);

        expect([...remoteSocket.connections.values()].flatMap((connection) => connection.sent)).toEqual([]);

        bus.releaseSecondSubscription();
        await remoteReadiness;
        const afterReadinessKey = (await enqueueDurableOutboxEntry(
            claimant,
            createUnicastMessage('published-after-readiness', 'reply-after-readiness')
        )).key;

        await drainEngine(claimantEngine);
        await expect.poll(async () => (await outbox.getItem(afterReadinessKey))?.status)
            .not.toBe(EntityStatus.RESERVED);

        expectNativeUnicast(remoteSocket, 'published-after-readiness', 'reply-after-readiness');
    });

    it('rejects an unproven direct row before retryable recipient routing', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const outbox = new InMemoryQueueBox();
        const invalid = { ...createUnicastMessage(), targets: undefined };
        await outbox.enqueue(QueueBoxUtilities.toResourceEntryFromMsg(invalid, EnqueuedType.WS_OUTBOX, Temporal.Now.instant()));
        const { service, engine, publisher } = createService({
            cluster: { bridge: createBridgeBus(), publisherId: 'claimant' },
            outbox,
            outboundStores: createSharedOutboundStores(outbox),
            socket: createSocket(),
            name: 'claimant',
            resolveRecipients: () => []
        });
        await installQueueBoxPubSubBridge({
            publisher,
            wsQBoxServerService: service
        });

        // A malformed direct producer row is not an admitted message with a temporary owner miss.
        await drainEngine(engine);
        await expect.poll(async () => (await readEntry(outbox, RAW_ENTRY_KEY)).status).not.toBe(EntityStatus.RESERVED);

        expect(await readEntry(outbox, RAW_ENTRY_KEY)).toMatchObject({
            status: EntityStatus.NON_RETRYABLE,
            dequeueAudit: { attempts: 1 }
        });
    });

    it('retries the durable row when cluster publication fails', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(1_000);
        const outbox = new InMemoryQueueBox();
        const bus = {
            ...createBridgeBus(),
            publish: async () => {
                throw new Error('simulated pub/sub outage');
            }
        };
        const { service, engine, publisher } = createService({
            cluster: { bridge: bus, publisherId: 'claimant' },
            outbox,
            outboundStores: createSharedOutboundStores(outbox),
            socket: createSocket(),
            name: 'claimant',
            resolveRecipients: () => []
        });
        await installQueueBoxPubSubBridge({
            publisher,
            wsQBoxServerService: service
        });
        const entry = await enqueueDurableOutboxEntry(service, createUnicastMessage());

        await drainEngine(engine);
        await expect.poll(async () => (await readEntry(outbox, entry.key)).status).not.toBe(EntityStatus.RESERVED);
        expect((await readEntry(outbox, entry.key)).status).toBe(EntityStatus.RETRY);
    });

    it.each(['before', 'after'] as const)(
        'durably retries a remote owner send failure %s claimant completion',
        async (race) => {
            vi.useFakeTimers({ toFake: ['Date'] });
            const outbox = new InMemoryQueueBox();
            const outboundStores = createSharedOutboundStores(outbox);
            const bus: DrainableBridgeBus = race === 'before'
                ? createBridgeBus()
                : createFireAndForgetBridgeBus();
            const { service: claimant, engine: claimantEngine, publisher: claimantPublisher } = createService({
                cluster: { bridge: bus, publisherId: 'claimant' },
                outbox,
                outboundStores,
                socket: createSocket(),
                name: 'claimant',
                resolveRecipients: () => []
            });
            const remoteSocket = createSocket();
            vi.spyOn(remoteSocket.connections.get('writer-session')!, 'send').mockImplementationOnce(() => {
                throw new Error('simulated remote socket failure');
            });
            const { service: remote, publisher: remotePublisher } = createService({
                cluster: { bridge: bus, publisherId: 'remote' },
                outbox,
                outboundStores,
                socket: remoteSocket,
                name: 'remote',
                resolveRecipients: () => [
                    { peerId: 'writer-session', connectionId: 'writer-session' }
                ]
            });
            const remoteRetryPolicy = {
                ...createResilience().retryPolicy,
                delaysAfterAttemptMs: [50, 50],
                maxDelayMs: 50
            };
            await installQueueBoxPubSubBridge({
                publisher: claimantPublisher,
                wsQBoxServerService: claimant
            });
            await installQueueBoxPubSubBridge({
                publisher: remotePublisher,
                wsQBoxServerService: remote,
                retryPolicy: remoteRetryPolicy,
                jitterUnit: () => 0
            });

            const original = await enqueueDurableOutboxEntry(claimant, createUnicastMessage());

            // One trigger, then a passive wait for that one attempt to reach the bus before draining
            // it: a poll that redrives would race the row past the RETRY state this assertion
            // observes and on toward completion, and draining the bus before the publish reaches it
            // (the fire-and-forget race) would find nothing queued yet.
            await drainEngine(claimantEngine);
            await expect.poll(async () => (await readEntry(outbox, original.key)).status).not.toBe(EntityStatus.RESERVED);
            await bus.drain?.();

            const retry = await readEntry(outbox, original.key);
            expect(retry.status).toBe(EntityStatus.RETRY);
            expect(retry.resource).toBe(original.resource);
            expect(decodePersistedALMessage(retry.resource).id.msgId).toBe('durable-reply-1');
            await expect(requeueRemoteWsOutboxDeliveryFailure(outbox, retry, {
                retryPolicy: remoteRetryPolicy,
                jitterUnit: () => 0
            })).resolves.toBeUndefined();
            await expect(requeueRemoteWsOutboxDeliveryFailure(
                outbox,
                { ...retry, resource: `${retry.resource} ` },
                { retryPolicy: remoteRetryPolicy, jitterUnit: () => 0 }
            )).resolves.toBeUndefined();

            vi.advanceTimersByTime(55);
            await drainEngine(claimantEngine);
            await expect.poll(async () => (await readEntry(outbox, original.key)).status).not.toBe(EntityStatus.RESERVED);
            await bus.drain?.();

            expect(await readEntry(outbox, original.key)).toMatchObject({
                status: EntityStatus.COMPLETED,
                resource: original.resource,
                dequeueAudit: { attempts: 2 }
            });
            expectNativeUnicast(remoteSocket, 'durable-reply-1');
        }
    );
});

function createUnicastMessage(
    msgId = 'durable-reply-1',
    resourceId = 'reply-1'
): ALMessage {
    return {
        id: { v: 4, msgId, ts: Date.now(), senderId: 'server-worker', traceId: 'trace-ws-outbox-owner-miss-retry' },
        route: { ...RAW_ENTRY_KEY, resourceId },
        targets: { mode: 'unicast', toPeerId: 'writer-session' },
        constraints: { expiresAtMs: Date.now() + 60_000 },
        qos: { durability: { algo: 'local-outbox' } },
        payload: { typeId: 'rallar.crdt.append-response.v1', contentType: 'application/json', resource: '{}' },
        audit: { createdBy: 'server-worker', createdTs: Date.now() }
    };
}

function createSocket(): WsOutboxTestSocket {
    const socket = new JsonWebSocketServer();
    const connections = new Map<string, TestWebSocket>();
    for (const id of ['writer-session', 'local-session', 'remote-session']) {
        const connection = new TestWebSocket(`ws://${id}.invalid`);
        connection.open();
        attachTestWebSocket(socket, new ConnectionContext({ id, socket: connection }));
        connections.set(id, connection);
    }
    return { socket, connections };
}

function expectNativeUnicast(socket: WsOutboxTestSocket, msgId: string, resourceId = 'reply-1'): void {
    expect(socket.connections.get('writer-session')?.sent.map((text) => decodeSentALMessage(text))).toEqual([
        expect.objectContaining({
            id: expect.objectContaining({ v: 4, msgId, senderId: 'server-worker', traceId: 'trace-ws-outbox-owner-miss-retry' }),
            route: { topicId: 'app.crdt', resourceId, contextId: 'rallar-server' },
            targets: { mode: 'unicast', toPeerId: 'writer-session' },
            payload: { typeId: 'rallar.crdt.append-response.v1', contentType: 'application/json', resource: '{}' }
        })
    ]);
    expect(socket.connections.get('local-session')?.sent).toEqual([]);
    expect(socket.connections.get('remote-session')?.sent).toEqual([]);
}

function createService(input: CreateWsOutboxServiceInput): WsOutboxServiceFixture {
    const engine = new InboxOutboxEngine();
    const publisher = createQueueBoxPubSubOutboxPublisher({ ...input.cluster, channel: 'ws' });
    const service = createDefaultWsQueueBoxServerService({
        clusterPublisher: publisher.publish,
        inboundVolatileStores: undefined,
        outbox: input.outbox,
        outboundStores: input.outboundStores,
        socket: input.socket.socket,
        name: input.name,
        readAuthenticatedConnectionScope: () => ({ scope: RECIPIENT_SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }),
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerRecipients: input.resolveRecipients,
            resolveBroadcastRecipients: input.resolveRecipients
        },
        queueEngine: engine
    });
    onTestFinished(() => service.dispose());
    return { service, engine, publisher };
}

function createSharedOutboundStores(outbox: InMemoryQueueBox): ALOutboundRuntimeStores<WsQueueBoxServerPreparedMessage> {
    return createDefaultInMemoryALOutboundRuntimeStores({
        nowMs: Date.now,
        decodePrepared: decodeWsQueueBoxServerPreparedMessage,
        outboundBackend: new InMemoryAdmissionBackend(createInMemoryALAdmissionState(outbox), Date.now)
    });
}

async function enqueueDurableOutboxEntry(service: WsQueueBoxServerService, message: ALMessage): Promise<ResourceEntry> {
    const admission = await service.enqueueOutboxIfAbsent(message, {
        admittedAudience: undefined,
        admittedConnectionGenerationIds: undefined,
        recipientScope: RECIPIENT_SCOPE
    });
    expect(admission.verdict.kind).toBe('admitted');
    expect(admission.entries).toHaveLength(1);
    expect(admission.entries[0]).toMatchObject({ typeId: EnqueuedType.WS_OUTBOX });
    return admission.entries[0]!;
}

function createBridgeBus(): QueueBoxPubSubBridge {
    const subscribers: ((message: QueueBoxPubSubMessage) => Promise<void> | void)[] = [];
    return {
        subscribe: async (_channel, subscriber) => {
            subscribers.push(subscriber);
        },
        publish: async (_channel, message) => {
            await Promise.all(subscribers.map(async (subscriber) => await subscriber(message)));
        }
    };
}

interface DrainableBridgeBus extends QueueBoxPubSubBridge {
    drain?(): Promise<void>;
}

function createFireAndForgetBridgeBus(): DrainableBridgeBus {
    const subscribers: ((message: QueueBoxPubSubMessage) => Promise<void> | void)[] = [];
    let published: QueueBoxPubSubMessage[] = [];
    return {
        subscribe: async (_channel, subscriber) => {
            subscribers.push(subscriber);
        },
        publish: async (_channel, message) => {
            published.push(message);
        },
        drain: async () => {
            const current = published;
            published = [];
            await Promise.allSettled(current.flatMap((message) => subscribers.map(async (subscriber) => await subscriber(message))));
        }
    };
}

interface DelayedBridgeBus extends QueueBoxPubSubBridge {
    releaseSecondSubscription(): void;
}

function createDelayedSecondSubscriberBridgeBus(): DelayedBridgeBus {
    const subscribers: ((message: QueueBoxPubSubMessage) => Promise<void> | void)[] = [];
    let subscriptionCount = 0;
    const secondSubscription = Promise.withResolvers<void>();

    return {
        subscribe: async (_channel, subscriber) => {
            subscriptionCount += 1;
            if (subscriptionCount === 2) {
                await secondSubscription.promise;
            }
            subscribers.push(subscriber);
        },
        publish: async (_channel, message) => {
            await Promise.all(
                subscribers.map(async (subscriber) => await subscriber(message))
            );
        },
        releaseSecondSubscription: () => secondSubscription.resolve()
    };
}

function createResilience(isServerFailure: (error: Error) => boolean = () => true): ResourceInboxResilience {
    const duration = Temporal.Duration.from({ seconds: 10 });
    return ResourceInboxResilience.create({
        circuitBreakerPolicy: new CircuitBreakerPolicy(10, duration, duration, duration),
        retryPolicy: { maxAttempts: 3, delaysAfterAttemptMs: [1, 1], maxDelayMs: 1, jitterRatio: 0, staleDueThresholdMs: 1 },
        reservationLeaseMs: ResourceInboxResilience.DEFAULT_RESERVATION_LEASE_MS,
        isServerFailure
    });
}

async function readEntry(queue: InMemoryQueueBox, key: ResourceEntry['key']): Promise<ResourceEntry> {
    const entry = await queue.getItem(key);
    if (!entry) {
        throw new Error('Expected queued entry');
    }
    return entry;
}
