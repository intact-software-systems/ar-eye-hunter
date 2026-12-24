import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import { createRtcSignalingQueueTiming } from '@shared-server/rallar-system/observability/create-rtc-signaling-queue-timing.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import type { LiveWsNotice } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import { newALEventRoute, newALUnicastMessage } from '@shared/al-contracts/al-contract.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';

import { createApiV1WsReceiptObserver } from '../../../../../apps/api-v1/src/composition/create-api-v1-ws-receipt-observer.ts';
import { toSafeApiTimingRecord } from '../../../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import type { ServerIngressFixture } from '../../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { TestWebSocket } from '../../../shared/websocket/test-web-socket.ts';
import { SESSION, TestCluster, TestProcess } from '../websocket/session-route/session-route-test-cluster.ts';
import {
    connectRtcSignalingReceiver,
    createLiveWsNoticeBus,
    createRtcSignalingMessage,
    createRtcSignalingServer,
    installLiveWsNoticeBusSubscriber,
    readRtcSignalingRoom,
    RTC_SIGNALING_NOTICE_CHANNEL
} from './rtc-signaling-relay-fixture.ts';

const scope = { applicationId: 'app', workspaceId: 'workspace' };

describe('the RTC signaling relay', () => {
    it('sends a signal to a recipient connected here without awaiting or publishing a notice', async () => {
        const fixture = await createRtcSignalingServer('sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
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
                channel: RTC_SIGNALING_NOTICE_CHANNEL,
                publisherId: 'publisher-a'
            },
            decideDelivery: deliverToOpenSocket,
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => receiver.sent, { timeout: 2_000 }).toEqual([JSON.stringify(message)]);
        expect(notices).toEqual([]);
        release();
    });

    it('publishes a signal no socket here takes, and its recipient on another server receives it once', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createRtcSignalingServer('sender');
        const serverB = await createRtcSignalingServer('peer-b');
        const receiver = await connectRtcSignalingReceiver(serverB);
        await installLiveWsNoticeBusSubscriber(serverA, bus, 'publisher-a');
        await installLiveWsNoticeBusSubscriber(serverB, bus, 'publisher-b');
        installRtcSignalingWsTopic({
            service: serverA.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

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

    it('publishes a signal for a session whose socket here is not its connection, and writes that socket nothing', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createRtcSignalingServer('sender');
        const serverB = await createRtcSignalingServer('peer-b');
        // The recipient reconnected to server B; its old socket here is not yet closed.
        const staleReceiver = await connectRtcSignalingReceiver(serverA);
        const liveReceiver = await connectRtcSignalingReceiver(serverB);
        await installLiveWsNoticeBusSubscriber(serverA, bus, 'publisher-a', () => 'not-here');
        await installLiveWsNoticeBusSubscriber(serverB, bus, 'publisher-b');
        installRtcSignalingWsTopic({
            service: serverA.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: () => 'not-here',
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await serverA.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => liveReceiver.sent, { timeout: 2_000 }).toEqual([JSON.stringify(message)]);
        expect(staleReceiver.sent).toEqual([]);
        expect(bus.published).toHaveLength(1);
    });

    it('neither writes nor publishes a signal for a connection here while this process\'s lease is not valid', async () => {
        const bus = createLiveWsNoticeBus();
        const fixture = await createRtcSignalingServer('sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        const asked: (string | undefined)[] = [];
        const timing: RallarTimingEvent[] = [];
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            readRoom: readRtcSignalingRoom,
            decideDelivery: (connection) => {
                asked.push(connection?.id);
                return 'refuse';
            },
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: (event) => timing.push(event)
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => fixture.delivered).toEqual([message]);
        expect(asked).toEqual(['receiver']);
        expect(receiver.sent).toEqual([]);
        expect(bus.published).toEqual([]);
        expect(timing.map((event) => [event.operation, event.status, event.details?.sentCount])).toEqual([
            ['undelivered', 'ok', 0]
        ]);
        expect(toSafeApiTimingRecord(JSON.stringify(timing[0]))).toMatchObject({ operation: 'undelivered', status: 'ok' });
    });

    it('follows a session that reconnects on another server by each process\'s own view, and reads no route', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createRtcSignalingServer('sender');
        const serverB = await createRtcSignalingServer('sender');
        const cluster = new TestCluster();
        const a = new TestProcess(cluster, 'a', serverA.server);
        const b = new TestProcess(cluster, 'b', serverB.server);
        await installLiveWsNoticeBusSubscriber(serverA, bus, 'publisher-a', a.handover.decideDelivery);
        await installLiveWsNoticeBusSubscriber(serverB, bus, 'publisher-b', b.handover.decideDelivery);
        for (const [fixture, process, publisherId] of [[serverA, a, 'publisher-a'], [serverB, b, 'publisher-b']] as const) {
            installRtcSignalingWsTopic({
                service: fixture.service,
                publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId },
                decideDelivery: process.handover.decideDelivery,
                readRoom: readRtcSignalingRoom,
                nowEpochMs: Date.now,
                timers: createDefaultTimers(),
                timing: undefined
            });
        }
        const send = async (fixture: ServerIngressFixture, offerId: string): Promise<string> => {
            const message = createRtcSignalingMessage(offerId, { toId: SESSION });
            expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');
            await expect.poll(() => fixture.delivered.at(-1)).toEqual(message);
            return JSON.stringify(message);
        };
        const older = await a.connect(1);
        const newer = await b.connect(2);
        expect(b.route(2)).toBe('awaiting-holders');

        // The new connection takes a signal while its process still awaits the old one's answer; nothing is published.
        const whileAwaiting = await send(serverB, 'while-awaiting');
        expect([older!.sent, newer!.sent, bus.published.length]).toEqual([[], [whileAwaiting], 0]);

        // The stated limit: a sender on the process that has not heard of the reconnect reaches the old socket alone.
        const unheard = await send(serverA, 'unheard');
        expect([older!.sent, newer!.sent, bus.published.length]).toEqual([[unheard], [whileAwaiting], 0]);

        // Once it heard, it closed that socket: its signal is published and reaches the new connection, once.
        await cluster.deliverAll();
        expect(older!.readyState).toBe(TestWebSocket.CLOSED);
        const heard = await send(serverA, 'heard');
        await expect.poll(() => newer!.sent).toEqual([whileAwaiting, heard]);
        expect([older!.sent, bus.published.length]).toEqual([[unheard], 1]);
        expect([a.refusedDeliveries, b.refusedDeliveries, cluster.heldReads.length]).toEqual([0, 0, 0]);

        // The holder's lease lapses: it writes its own open socket nothing and publishes nothing, and counts the drop.
        b.isOwnLeaseValid = false;
        const refused = createRtcSignalingMessage('refused', { toId: SESSION });
        expect((await serverB.service.acceptIncomingMessage(refused, 'sender')).right?.kind).toBe('admitted');
        await expect.poll(() => serverB.delivered.at(-1)).toEqual(refused);
        expect([newer!.readyState, newer!.sent, bus.published.length]).toEqual([TestWebSocket.OPEN, [whileAwaiting, heard], 1]);
        expect([b.refusedDeliveries, cluster.heldReads.length]).toEqual([1, 0]);
    });

    it('reaches both sockets from a third process while the old holder has not heard of the reconnect, and publishes from a lapsed process that holds no socket of the addressee', async () => {
        const bus = createLiveWsNoticeBus();
        const cluster = new TestCluster();
        const fixtures = await Promise.all(['a', 'b', 'c'].map(async (holderId) => {
            const server = await createRtcSignalingServer('sender');
            const process = new TestProcess(cluster, holderId, server.server);
            const publisherId = `publisher-${holderId}`;
            await installLiveWsNoticeBusSubscriber(server, bus, publisherId, process.handover.decideDelivery);
            installRtcSignalingWsTopic({
                service: server.service,
                publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId },
                decideDelivery: process.handover.decideDelivery,
                readRoom: readRtcSignalingRoom,
                nowEpochMs: Date.now,
                timers: createDefaultTimers(),
                timing: undefined
            });
            return { server, process };
        }));
        const [a, b, c] = fixtures.map((fixture) => fixture.process);
        const sendFromThird = async (offerId: string): Promise<string> => {
            const message = createRtcSignalingMessage(offerId, { toId: SESSION });
            const { server } = fixtures[2];
            expect((await server.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');
            await expect.poll(() => server.delivered.at(-1)).toEqual(message);
            return JSON.stringify(message);
        };
        const older = await a.connect(1);
        const newer = await b.connect(2);

        // The stated limit: the third process publishes, and the old holder, which has not heard, writes its socket too.
        const unheard = await sendFromThird('unheard');
        await expect.poll(() => [older!.sent, newer!.sent]).toEqual([[unheard], [unheard]]);
        expect(bus.published).toHaveLength(1);

        // Once the old holder heard, the newest connection alone takes a signal.
        await cluster.deliverAll();
        const heard = await sendFromThird('heard');
        await expect.poll(() => newer!.sent).toEqual([unheard, heard]);
        expect([older!.sent, bus.published.length]).toEqual([[unheard], 2]);

        // A lapsed process that holds no socket of the addressee has nothing to refuse: it publishes, and counts no drop.
        c.isOwnLeaseValid = false;
        const fromLapsed = await sendFromThird('from-lapsed');
        await expect.poll(() => newer!.sent).toEqual([unheard, heard, fromLapsed]);
        expect([bus.published.length, c.refusedDeliveries, cluster.heldReads.length]).toEqual([3, 0, 0]);
    });

    it('publishes a signal whose local recipient is not current for its scope', async () => {
        const fixture = await createRtcSignalingServer('sender', {
            readAuthenticatedConnectionScope: (connection) => ({
                scope: connection.id === 'receiver' ? { applicationId: 'other', workspaceId: 'workspace' } : scope,
                expiresAtEpochMs: Date.now() + 60_000
            })
        });
        const receiver = await connectRtcSignalingReceiver(fixture);
        const bus = createLiveWsNoticeBus();
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: undefined
        });

        expect((await fixture.service.acceptIncomingMessage(createRtcSignalingMessage('offer-1'), 'sender')).right?.kind)
            .toBe('admitted');

        await expect.poll(() => bus.published.length).toBe(1);
        expect(receiver.sent).toEqual([]);
    });

    it('names the shared admission of a signal too large to travel inline', async () => {
        const fixture = await createRtcSignalingServer('sender');
        const bus = createLiveWsNoticeBus();
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1', { sdp: 'v=0\r\n'.repeat(2_000) });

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

    it.each(
        [
            { outcome: 'here', delivery: 'write', operation: 'local-send', status: 'ok', durationMs: 3, phases: { socketSendMs: 3 } },
            {
                outcome: 'not here',
                delivery: 'not-here',
                operation: 'cluster-notice',
                status: 'ok',
                durationMs: 11,
                phases: { socketSendMs: 0, publicationMs: 11 }
            },
            { outcome: 'refused', delivery: 'refuse', operation: 'undelivered', status: 'ok', durationMs: 0, phases: { socketSendMs: 0 } },
            { outcome: 'send failure', delivery: 'write', operation: 'undelivered', status: 'error', durationMs: 3, phases: { socketSendMs: 3 } },
            {
                outcome: 'publish failure',
                delivery: 'not-here',
                operation: 'cluster-notice',
                status: 'error',
                durationMs: 11,
                phases: { socketSendMs: 0, publicationMs: 11 }
            }
        ] as const
    )('attributes only the relay stages attempted through $outcome', async ({ outcome, delivery, operation, status, durationMs, phases }) => {
        const fixture = await createRtcSignalingServer('sender');
        await connectRtcSignalingReceiver(fixture);
        const timing: RallarTimingEvent[] = [];
        const query = { queryPreSendMs: 2, queryResponseMs: 3, queryCompletionMs: 1 };
        // The room read issues two queries, the notice's publication one. Each scope counts its own.
        const scopes: { queryCount: number; }[] = [];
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
                        scopes.at(-1)!.queryCount++;
                        if (outcome === 'publish failure') {
                            throw new Error(outcome);
                        }
                    },
                    subscribe: async () => {}
                },
                channel: RTC_SIGNALING_NOTICE_CHANNEL,
                publisherId: 'publisher-a'
            },
            decideDelivery: () => delivery,
            readRoom: async () => {
                scopes.at(-1)!.queryCount += 2;
                return await readRtcSignalingRoom();
            },
            nowEpochMs: () => now,
            timers: createDefaultTimers(),
            queryTiming: {
                run: async (action) => {
                    scopes.push({ queryCount: 0 });
                    try {
                        return await action();
                    }
                    finally {
                        scopes.pop();
                    }
                },
                getDetails: () => {
                    const queryCount = scopes.at(-1)?.queryCount;
                    return queryCount ? { queryCount, ...query } : undefined;
                }
            },
            timing: (event) => timing.push(event)
        });
        const message = createRtcSignalingMessage('timed');
        await fixture.service.acceptIncomingMessage(message, 'sender');
        await expect.poll(() => timing.length).toBeGreaterThan(0);
        expect(timing[0]).toMatchObject({ component: 'rtc-signaling-relay', operation, status, durationMs });
        const count = outcome === 'here' ? 1 : 0;
        expect(timing[0].details).toStrictEqual({
            msgId: message.id.msgId,
            senderId: 'sender',
            recipientCount: count,
            sentCount: count,
            ...phases,
            ...(delivery === 'not-here' ? { queryCount: 1, ...query } : {}),
            roomReadQueryCount: 2,
            roomReadMs: 6
        });
        if (outcome === 'publish failure') {
            expect(timing[0].error?.message).toBe(outcome);
        }
    });

    it('reports a signal undelivered when the addressee has no connection here and the process has no publication', async () => {
        const fixture = await createRtcSignalingServer('sender');
        const timing: RallarTimingEvent[] = [];
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: undefined,
            decideDelivery: () => 'not-here',
            readRoom: readRtcSignalingRoom,
            nowEpochMs: () => 0,
            timers: createDefaultTimers(),
            timing: (event) => timing.push(event)
        });

        await fixture.service.acceptIncomingMessage(createRtcSignalingMessage('nowhere'), 'sender');

        await expect.poll(() => timing.length).toBe(1);
        expect(timing[0]).toMatchObject({ operation: 'undelivered', status: 'ok' });
    });

    it('records a successful local relay even if the query observer cannot report its measurements', async () => {
        const fixture = await createRtcSignalingServer('sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        const timing: RallarTimingEvent[] = [];
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: undefined,
            decideDelivery: deliverToOpenSocket,
            readRoom: readRtcSignalingRoom,
            nowEpochMs: () => 0,
            timers: createDefaultTimers(),
            timing: (event) => timing.push(event),
            queryTiming: {
                run: (action) => action(),
                getDetails: () => {
                    throw new Error('observer unavailable');
                }
            }
        });
        const message = createRtcSignalingMessage('observer-failure');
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
        const fixture = await createRtcSignalingServer('sender', {
            receiptObserver,
            inboundVolatileStores: stores,
            inboundDiagnostics: createRtcSignalingQueueTiming({ sink: record, publisherId: 'publisher-a', stores, nowMs: Date.now })
        });
        await connectRtcSignalingReceiver(fixture);
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: record
        });
        const local = createRtcSignalingMessage('offer-1');
        const remote = createRtcSignalingMessage('offer-2', { toId: 'remote' });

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
                    socketSendMs: expect.any(Number)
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
        const fixture = await createRtcSignalingServer('sender', {
            inboundVolatileStores: stores,
            inboundDiagnostics: createRtcSignalingQueueTiming({ sink: (event) => timing.push(event), publisherId: 'publisher-a', stores, nowMs: () => now })
        });
        await fixture.engine.stop();
        const local = createRtcSignalingMessage('unclaimed');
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
        const fixture = await createRtcSignalingServer('sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        const bus = createLiveWsNoticeBus();
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: readRtcSignalingRoom,
            nowEpochMs: () => Number.MAX_SAFE_INTEGER,
            timers: createDefaultTimers(),
            timing: (event) => timing.push(event)
        });
        const local = createRtcSignalingMessage('expired');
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
        const fixture = await createRtcSignalingServer('sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        const bus = createLiveWsNoticeBus();
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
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
