import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import type { ClientAuthorisedWsSessionConnectAppInboxPayload } from '@shared-server/rallar-system/client-state/inbox/app-client-inbox-contracts.ts';
import {
    createCachedClientStateService,
    type CachedClientStateService
} from '@shared-server/rallar-system/client-state/snapshot/cached-client-state-service.ts';
import { ClientStateSnapshotReadThroughCache } from '@shared-server/rallar-system/client-state/snapshot/client-state-snapshot-read-through-cache.ts';
import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import { createRtcSignalingQueueTiming } from '@shared-server/rallar-system/observability/create-rtc-signaling-queue-timing.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import { installLiveWsNoticeSubscriber } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice-subscriber.ts';
import type { LiveWsNotice, LiveWsNoticeTransport } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import { newALEventRoute, newALUnicastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { AppTopics } from '@shared/api/api-config.ts';
import type { ClientSession, ClientSnapshot } from '@shared/api/client-types.ts';
import { RepositoryManager } from '@shared/cache/RepositoryManager.ts';
import { configureClientStateSnapshotRepository } from '@shared/repository/client-state-snapshots-repository.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { createApiV1WsReceiptObserver } from '../../../../../apps/api-v1/src/composition/create-api-v1-ws-receipt-observer.ts';
import {
    createCurrentAuthorisedWsConnectionReader,
    rememberAuthorisedWsConnection
} from '../../../../../apps/api-v1/src/runtime/rtc-topology/authorised-ws-connection-registry.ts';
import { toSafeApiTimingRecord } from '../../../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts';

import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import {
    createServerIngressFixture,
    type ServerIngressFixture
} from '../../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import { createClientStateServiceFixture } from '../client-state/create-client-state-service-fixture.ts';

const scope = { applicationId: 'app', workspaceId: 'workspace' };
const CHANNEL = 'ws-channel';

describe('the RTC signaling relay', () => {
    it('sends a signal to a recipient connected here without awaiting or publishing a notice', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectReceiver(fixture);
        const notices: LiveWsNotice[] = [];
        let release: () => void = () => undefined;
        const unreleased = new Promise<void>((resolve) => {
            release = resolve;
        });
        // A notice that never settles until released: a local send queued behind it would never happen.
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: {
                transport: {
                    publish: async (notice) => {
                        notices.push(notice);
                        await unreleased;
                    },
                    subscribe: async () => {}
                },
                channel: CHANNEL,
                publisherId: 'publisher-a'
            },
            readConnectionCurrentness: async () => true,
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = signalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => receiver.sent, { timeout: 2_000 }).toEqual([JSON.stringify(message)]);
        expect(notices).toEqual([]);
        release();
    });

    it('publishes a signal no socket here takes, and its recipient on another server receives it once', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createServerIngressFixture(undefined, 'sender');
        const serverB = await createServerIngressFixture(undefined, 'peer-b');
        const receiver = await connectReceiver(serverB);
        await installSubscriber(serverA, bus, 'publisher-a');
        await installSubscriber(serverB, bus, 'publisher-b');
        installRtcSignalingWsTopic({
            service: serverA.service,
            publication: { transport: bus, channel: CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => true,
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = signalingMessage('offer-1');

        expect((await serverA.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => bus.published.length).toBe(1);
        expect(bus.published[0]).toMatchObject({
            delivery: 'inline',
            scope,
            audience: { mode: 'peer', recipientSessionIds: ['receiver'] },
            message: { id: message.id, targets: message.targets, payload: message.payload }
        });
        expect(receiver.sent).toEqual([JSON.stringify(message)]);
    });

    it('publishes a signal a stale socket here took, and the live socket on another server receives it', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createServerIngressFixture(undefined, 'sender');
        const serverB = await createServerIngressFixture(undefined, 'peer-b');
        // The recipient reconnected to server B; its old socket here is not yet reaped.
        const staleReceiver = await connectReceiver(serverA);
        const liveReceiver = await connectReceiver(serverB);
        await installSubscriber(serverA, bus, 'publisher-a');
        await installSubscriber(serverB, bus, 'publisher-b');
        installRtcSignalingWsTopic({
            service: serverA.service,
            publication: { transport: bus, channel: CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => false,
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = signalingMessage('offer-1');

        expect((await serverA.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => liveReceiver.sent, { timeout: 2_000 }).toEqual([JSON.stringify(message)]);
        expect(staleReceiver.sent).toEqual([JSON.stringify(message)]);
        expect(bus.published).toHaveLength(1);
    });

    it('publishes a signal a socket here took after its session reconnected on another server, read uncached', async () => {
        const durable = createSharedClientSnapshotRow(snapshotNaming('generation-old'));
        const clientStatesA = createProcessClientStates(durable);
        const bus = createLiveWsNoticeBus();
        const serverA = await createServerIngressFixture(undefined, 'sender');
        const serverB = await createServerIngressFixture(undefined, 'peer-b');
        const staleReceiver = await connectAuthorisedReceiver(serverA, 'generation-old');
        // Server A's cache holds the old generation as current, as an earlier signal or REST read leaves it.
        expect(await clientStatesA.readSnapshot(snapshotNaming('generation-old').principal)).toEqual(
            snapshotNaming('generation-old')
        );
        // The session reconnects to server B, whose connect commits the new generation; nothing tells server A.
        durable.row = snapshotNaming('generation-new');
        const liveReceiver = await connectAuthorisedReceiver(serverB, 'generation-new');
        await installSubscriber(serverA, bus, 'publisher-a');
        await installSubscriber(serverB, bus, 'publisher-b');
        installRtcSignalingWsTopic({
            service: serverA.service,
            publication: { transport: bus, channel: CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: createCurrentAuthorisedWsConnectionReader(clientStatesA),
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = signalingMessage('offer-1');

        expect((await serverA.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => liveReceiver.socket.sent, { timeout: 2_000 }).toEqual([JSON.stringify(message)]);
        expect(staleReceiver.socket.sent).toEqual([JSON.stringify(message)]);
        expect(bus.published).toHaveLength(1);
    });

    it('publishes a signal whose local recipient is not current for its scope', async () => {
        const fixture = await createServerIngressFixture(
            undefined,
            'sender',
            {
                readAuthenticatedConnectionScope: (connection) => ({
                    scope: connection.id === 'receiver' ? { applicationId: 'other', workspaceId: 'workspace' } : scope,
                    expiresAtEpochMs: Date.now() + 60_000
                })
            }
        );
        const receiver = await connectReceiver(fixture);
        const bus = createLiveWsNoticeBus();
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => true,
            nowEpochMs: Date.now,
            timing: undefined
        });

        expect((await fixture.service.acceptIncomingMessage(signalingMessage('offer-1'), 'sender')).right?.kind)
            .toBe('admitted');

        await expect.poll(() => bus.published.length).toBe(1);
        expect(receiver.sent).toEqual([]);
    });

    it('names the shared admission of a signal too large to travel inline', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const bus = createLiveWsNoticeBus();
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => true,
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = signalingMessage('offer-1', { sdp: 'v=0\r\n'.repeat(2_000) });

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => bus.published.length).toBe(1);
        expect(bus.published[0]).toMatchObject({
            delivery: 'inbound-key',
            inbound: {
                namespace: fixture.service.getInboundNamespace(),
                reference: { senderId: 'sender', msgId: message.id.msgId }
            }
        });
    });

    it.each([
        { outcome: 'current', operation: 'local-send', status: 'ok', durationMs: 10, phases: { socketSendMs: 3, currentnessMs: 7 } },
        { outcome: 'stale', operation: 'cluster-notice', status: 'ok', durationMs: 21, phases: { socketSendMs: 3, currentnessMs: 7, publicationMs: 11 } },
        { outcome: 'send failure', operation: 'undelivered', status: 'error', durationMs: 3, phases: { socketSendMs: 3 } },
        { outcome: 'read failure', operation: 'local-send', status: 'error', durationMs: 10, phases: { socketSendMs: 3, currentnessMs: 7 } },
        {
            outcome: 'publish failure',
            operation: 'cluster-notice',
            status: 'error',
            durationMs: 21,
            phases: { socketSendMs: 3, currentnessMs: 7, publicationMs: 11 }
        }
    ])('attributes only the relay stages attempted through $outcome', async ({ outcome, operation, status, durationMs, phases }) => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        await connectReceiver(fixture);
        const timing: RallarTimingEvent[] = [];
        const query = { queryCount: 1, queryPreSendMs: 2, queryResponseMs: 3, queryCompletionMs: 1 };
        let scoped = false;
        let now = Date.now();
        const send = fixture.service.sendToTargetsWithResult.bind(fixture.service);
        vi.spyOn(fixture.service, 'sendToTargetsWithResult').mockImplementation((input) => {
            now += 3;
            if (outcome === 'send failure') {
                throw new Error(outcome);
            }
            return send(input);
        });
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: {
                transport: {
                    publish: async () => {
                        now += 11;
                        if (outcome === 'publish failure') {
                            throw new Error(outcome);
                        }
                    },
                    subscribe: async () => {}
                },
                channel: CHANNEL,
                publisherId: 'publisher-a'
            },
            readConnectionCurrentness: async () => {
                now += 7;
                if (outcome === 'read failure') {
                    throw new Error(outcome);
                }
                return outcome === 'current';
            },
            nowEpochMs: () => now,
            queryTiming: {
                run: async (action) => {
                    scoped = true;
                    try {
                        return await action();
                    }
                    finally {
                        scoped = false;
                    }
                },
                getDetails: () => scoped && outcome !== 'send failure' ? query : undefined
            },
            timing: (event) => timing.push(event)
        });
        const message = signalingMessage('timed');
        await fixture.service.acceptIncomingMessage(message, 'sender');
        await expect.poll(() => timing.length).toBeGreaterThan(0);
        expect(timing[0]).toMatchObject({ component: 'rtc-signaling-relay', operation, status, durationMs });
        const count = outcome === 'send failure' ? 0 : 1;
        expect(timing[0].details).toStrictEqual({
            msgId: message.id.msgId,
            senderId: 'sender',
            recipientCount: count,
            sentCount: count,
            ...phases,
            ...(outcome === 'send failure' ? {} : query)
        });
        if (outcome === 'publish failure') {
            expect(timing[0].error?.message).toBe(outcome);
        }
    });

    it('records a successful local relay even if the query observer cannot report its measurements', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectReceiver(fixture);
        const timing: RallarTimingEvent[] = [];
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: undefined,
            readConnectionCurrentness: async () => true,
            nowEpochMs: () => 0,
            timing: (event) => timing.push(event),
            queryTiming: {
                run: (action) => action(),
                getDetails: () => {
                    throw new Error('observer unavailable');
                }
            }
        });
        const message = signalingMessage('observer-failure');
        await fixture.service.acceptIncomingMessage(message, 'sender');
        await expect.poll(() => timing.length).toBe(1);
        expect(timing[0]).toMatchObject({ operation: 'local-send', status: 'ok', durationMs: 0 });
        expect(timing[0].details).toStrictEqual({
            msgId: message.id.msgId,
            senderId: 'sender',
            recipientCount: 1,
            sentCount: 1,
            socketSendMs: 0
        });
        expect(receiver.sent).toEqual([JSON.stringify(message)]);
    });

    it('correlates safe API socket decisions with local sends and cluster publications', async () => {
        const timing: RallarTimingEvent[] = [];
        const record = (event: RallarTimingEvent) => timing.push(event);
        const receiptObserver = createApiV1WsReceiptObserver({
            enabled: true,
            timing: record,
            publisherId: 'publisher-a',
            serviceId: 'api-a'
        });
        const stores = createVolatileALInboundRuntimeStores({ namespace: 'rtc-drain', nowMs: Date.now }, undefined);
        const fixture = await createServerIngressFixture(undefined, 'sender', {
            receiptObserver,
            inboundVolatileStores: stores,
            inboundDiagnostics: createRtcSignalingQueueTiming({ sink: record, publisherId: 'publisher-a', stores, nowMs: Date.now })
        });
        await connectReceiver(fixture);
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => true,
            nowEpochMs: Date.now,
            timing: record
        });
        const local = signalingMessage('offer-1');
        const remote = signalingMessage('offer-2', { toId: 'remote' });

        await fixture.service.acceptIncomingMessage(local, 'sender');
        await fixture.service.acceptIncomingMessage(remote, 'sender');

        await expect.poll(() => timing.filter((event) => event.component === 'rtc-signaling-relay').length).toBe(2);
        await expect.poll(() =>
            timing
                .filter((event) => event.component === 'ws-volatile-worker')
                .map((event) => toSafeApiTimingRecord(JSON.stringify(event)))
                .reduce((count, row) => {
                    const details = row?.details;
                    return count + (details && typeof details === 'object' && 'signalDispatches' in details
                        ? Number(details.signalDispatches)
                        : 0);
                }, 0)
        ).toBe(2);
        for (const message of [local, remote]) {
            const queue = timing.filter((event) => event.component === 'rtc-signaling-queue' && event.traceId === message.id.traceId);
            expect(queue.map((event) => event.operation).sort()).toEqual(['dequeued', 'queued']);
            expect(queue).toMatchObject(
                ['queued', 'dequeued'].map(() => ({
                    details: {
                        senderId: 'sender',
                        msgId: message.id.msgId,
                        publisherId: 'publisher-a',
                        queueAgeMs: expect.any(Number),
                        expiresAtMs: message.constraints?.expiresAtMs
                    }
                }))
            );
        }
        const captured = timing.map((event) => toSafeApiTimingRecord(JSON.stringify(event)));
        expect(captured).toEqual(expect.arrayContaining([
            ...[local, remote].map((message) =>
                expect.objectContaining({
                    component: 'ws-receipt',
                    operation: 'business-socket-decision',
                    traceId: message.id.traceId,
                    wsReceipt: expect.objectContaining({
                        msgId: message.id.msgId,
                        senderId: 'sender',
                        topicId: 'rtc-signaling',
                        typeId: 'rtc-signaling',
                        outcome: 'admitted'
                    })
                })
            ),
            expect.objectContaining({
                component: 'rtc-signaling-relay',
                operation: 'local-send',
                status: 'ok',
                sessionId: 'receiver',
                traceId: 'trace-offer-1',
                details: {
                    msgId: local.id.msgId,
                    senderId: 'sender',
                    recipientCount: 1,
                    sentCount: 1,
                    socketSendMs: expect.any(Number),
                    currentnessMs: expect.any(Number)
                }
            }),
            expect.objectContaining({
                component: 'rtc-signaling-relay',
                operation: 'cluster-notice',
                status: 'ok',
                sessionId: 'remote',
                traceId: 'trace-offer-2',
                details: {
                    msgId: remote.id.msgId,
                    senderId: 'sender',
                    recipientCount: 0,
                    sentCount: 0,
                    socketSendMs: expect.any(Number),
                    publicationMs: expect.any(Number)
                }
            })
        ]));
    });

    it('records a signal removed by the volatile sweep before a worker takes it', async () => {
        const timing: RallarTimingEvent[] = [];
        let now = Date.now();
        const stores = createVolatileALInboundRuntimeStores({ namespace: 'rtc-expiry', nowMs: () => now }, undefined);
        const fixture = await createServerIngressFixture(undefined, 'sender', {
            inboundVolatileStores: stores,
            inboundDiagnostics: createRtcSignalingQueueTiming({ sink: (event) => timing.push(event), publisherId: 'publisher-a', stores, nowMs: () => now })
        });
        await fixture.engine.stop();
        const local = signalingMessage('unclaimed');
        expect((await fixture.service.acceptIncomingMessage(local, 'sender')).right?.kind).toBe('admitted');
        stores.evictExpired();
        expect(timing.map((event) => event.operation)).toEqual(['queued']);
        now += 35000;
        stores.evictExpired();
        stores.evictExpired();
        expect(timing.map((event) => event.operation)).toEqual(['queued', 'expired-unclaimed']);
        expect(timing[1]).toMatchObject({ traceId: local.id.traceId, details: { msgId: local.id.msgId, publisherId: 'publisher-a' } });
    });

    it('reports the expired relay without publishing or delivering it', async () => {
        const timing: RallarTimingEvent[] = [];
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectReceiver(fixture);
        const bus = createLiveWsNoticeBus();
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => true,
            nowEpochMs: () => Number.MAX_SAFE_INTEGER,
            timing: (event) => timing.push(event)
        });
        const local = signalingMessage('expired');
        expect((await fixture.service.acceptIncomingMessage(local, 'sender')).right?.kind).toBe('admitted');
        await expect.poll(() => timing).toMatchObject([{
            component: 'rtc-signaling-relay',
            operation: 'expired-before-dispatch',
            traceId: local.id.traceId,
            details: { msgId: local.id.msgId, senderId: 'sender', sentCount: 0, recipientCount: 0 }
        }]);
        expect(receiver.sent).toEqual([]);
        expect(bus.published).toEqual([]);
    });

    it('keeps non-RTC unicast on the ordinary forwarding path', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectReceiver(fixture);
        const bus = createLiveWsNoticeBus();
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => true,
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = newALUnicastMessage(
            {
                createdAtEpochMs: Date.now(),
                senderId: 'sender',
                route: newALEventRoute('topic', 'receiver', 'ordinary'),
                toPeerId: 'receiver',
                typeId: 'message.v1',
                resource: { value: 'ordinary' }
            }
        );

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');
        await expect.poll(() => receiver.sent.length).toBe(1);
        expect(receiver.sent).toEqual([JSON.stringify(message)]);
        expect(bus.published).toEqual([]);
        expect(fixture.delivered).toEqual([]);
    });
});

interface LiveWsNoticeBus extends LiveWsNoticeTransport {
    readonly published: LiveWsNotice[];
}

/** Every subscriber receives every notice, its own publisher's included, as PostgreSQL LISTEN does. */
function createLiveWsNoticeBus(): LiveWsNoticeBus {
    const subscribers: ((notice: LiveWsNotice) => Promise<void> | void)[] = [];
    const published: LiveWsNotice[] = [];
    return {
        published,
        publish: async (notice) => {
            published.push(notice);
            for (const subscriber of subscribers) {
                await subscriber(notice);
            }
        },
        subscribe: async (_channel, onNotice) => {
            subscribers.push(onNotice);
        }
    };
}

async function installSubscriber(
    fixture: ServerIngressFixture,
    bus: LiveWsNoticeBus,
    publisherId: string
): Promise<void> {
    await installLiveWsNoticeSubscriber({
        transport: bus,
        channel: CHANNEL,
        publisherId,
        nowMs: Date.now,
        inboundStores: [fixture.admissionStore],
        resolveBroadRecipientSessionIds: () => [],
        filterEligibleRecipientSessionIds: (ids) => ids,
        sendToTargetsWithResult: ({ message, recipientSessionIds, notice }) => {
            fixture.service.sendToTargetsWithResult({
                message,
                sentPositions: null,
                expiresAtMs: notice.expiresAtMs,
                recipientSessionIds,
                inboundScope: notice.scope,
                recipientScope: notice.scope,
                requireAuthenticatedRecipient: true
            });
        }
    });
}

async function connectReceiver(fixture: ServerIngressFixture): Promise<SimulatedWebSocket> {
    const receiver = new SimulatedWebSocket('ws://receiver');
    await receiver.open();
    attachTestWebSocket(fixture.server, new ConnectionContext({ id: 'receiver', socket: receiver }));
    return receiver;
}

interface SharedClientSnapshotRow {
    row: ClientSnapshot;
}

/** The one durable client row every server reads, as PostgreSQL is. */
function createSharedClientSnapshotRow(row: ClientSnapshot): SharedClientSnapshotRow {
    return { row };
}

/** One server's client states: the durable row behind that server's own read-through cache. */
function createProcessClientStates(durable: SharedClientSnapshotRow): CachedClientStateService {
    const manager = new RepositoryManager();
    configureClientStateSnapshotRepository({ ttlMs: 120_000 }, manager);
    const readSnapshot = async (): Promise<ClientSnapshot> => durable.row;
    return createCachedClientStateService({
        durable: { ...createClientStateServiceFixture(), readSnapshot },
        cache: new ClientStateSnapshotReadThroughCache({ clientsRepository: { readSnapshot }, manager })
    });
}

interface AuthorisedReceiver {
    readonly socket: SimulatedWebSocket;
    readonly connection: ConnectionContext;
}

async function connectAuthorisedReceiver(
    fixture: ServerIngressFixture,
    generationId: string
): Promise<AuthorisedReceiver> {
    const socket = new SimulatedWebSocket('ws://receiver');
    await socket.open();
    rememberAuthorisedWsConnection('receiver', generationId, { connection: authorisedConnectFacts(generationId), generationVersion: 1 });
    const connection = new ConnectionContext({ id: 'receiver', socket, generationId, generationStartedAtEpochMs: 100 });
    attachTestWebSocket(fixture.server, connection);
    return { socket, connection };
}

function authorisedConnectFacts(generationId: string): ClientAuthorisedWsSessionConnectAppInboxPayload {
    return {
        authSession: {
            clientId: 'client',
            username: 'alice',
            sessionId: 'receiver',
            issuedAtEpochMs: 1,
            expiresAtEpochMs: 1_800_000_000_000
        },
        generationId,
        generationStartedAtEpochMs: 100,
        scope,
        principalId: 'alice',
        clientInstanceId: 'instance-1',
        displayName: 'Alice',
        userAgent: null,
        platform: 'web',
        capabilities: [],
        expiresAtEpochMs: 1_800_000_000_000
    };
}

function snapshotNaming(generationId: string): ClientSnapshot {
    const audit = { atEpochMs: 1, actor: { kind: 'service', serviceId: 'test' }, reason: null, traceId: null, requestId: null } as const;
    return {
        stateRevision: generationId === 'generation-old' ? 1 : 2,
        principal: {
            ...scope,
            principalId: 'alice',
            username: 'alice',
            displayName: 'Alice',
            avatarUrl: null,
            authProvider: null,
            externalSubjectId: null,
            status: 'active',
            disabled: null,
            deleted: null,
            roles: [],
            metadata: {},
            snapshotVersion: 1,
            profileVersion: 1,
            presenceVersion: 1,
            created: audit,
            updated: audit,
            lastSeenAtEpochMs: null
        },
        instances: [],
        activeSessions: [receiverSession(generationId)],
        isOnline: true,
        activeSessionCount: 1,
        lastSeenAtEpochMs: null
    };
}

function receiverSession(generationId: string): ClientSession {
    return {
        ...scope,
        principalId: 'alice',
        clientInstanceId: 'instance-1',
        sessionId: 'receiver',
        generationId,
        generationVersion: 1,
        presenceState: 'online',
        transport: 'ws',
        connectionId: null,
        authenticatedAtEpochMs: 1,
        connectedAtEpochMs: 1,
        lastHeartbeatAtEpochMs: 1,
        expiresAtEpochMs: 1_800_000_000_000,
        status: 'active',
        disconnectedAtEpochMs: null,
        disconnectReason: null
    };
}

function signalingMessage(
    offerId: string,
    { sdp = 'sdp', toId = 'receiver', traceId = `trace-${offerId}` } = {}
): ALMessage {
    return newALUnicastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'sender',
            route: newALEventRoute(AppTopics.rtcSignaling, toId, 'offer'),
            toPeerId: toId,
            typeId: AppTopics.rtcSignaling,
            resource: {
                channel: 'RtcSignal',
                type: 'Signal',
                fromId: 'sender',
                toId,
                sessionId: 'sender',
                token: 'fixture-ticket',
                signalType: 'Offer',
                offerId,
                connectionGeneration: 1,
                payload: { description: { type: 'offer', sdp }, candidate: null }
            },
            options: { traceId, ttlMs: 30000 }
        }
    );
}
