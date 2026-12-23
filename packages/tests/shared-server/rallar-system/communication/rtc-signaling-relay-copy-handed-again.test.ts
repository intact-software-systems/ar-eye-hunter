import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import type { LiveWsNoticeTransport } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { toSafeApiTimingRecord } from '../../../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts';

import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { createServerIngressFixture } from '../../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import {
    connectRtcSignalingReceiver,
    createLiveWsNoticeBus,
    createRtcSignalingMessage,
    installLiveWsNoticeBusSubscriber,
    RTC_SIGNALING_NOTICE_CHANNEL
} from './rtc-signaling-relay-fixture.ts';

/**
 * How many times the lane hands a failing copy before its first one-second retry delay: once, then once after each of
 * its five fast delays of 1, 2, 4, 8 and 16 ms, each within 20 %.
 */
const FAST_HAND_OVERS = 6;

/** Ample for a free worker to take an admitted signal: the engine's longest idle delay is 3 s. */
const WORKER_TURN_MS = 5_000;

describe('the RTC signaling relay whose read or publication fails after its local send', () => {
    it('writes a signal once to a socket here while the database is lost: every read throws', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        let reads = 0;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createUnreachableLiveWsNoticeTransport(), channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => {
                reads += 1;
                throw new Error('database unreachable');
            },
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => reads, { timeout: 5_000 }).toBeGreaterThanOrEqual(FAST_HAND_OVERS);
        expect(receiver.sent).toEqual([JSON.stringify(message)]);
    });

    it('writes a signal once when the read fails and then finds the socket current, and publishes nothing', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        const bus = createLiveWsNoticeBus();
        let reads = 0;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => {
                reads += 1;
                if (reads === 1) {
                    throw new Error('database unreachable');
                }
                return true;
            },
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => reads, { timeout: 5_000 }).toBe(2);
        await expect.poll(() => fixture.delivered).toEqual([message]);
        expect(receiver.sent).toEqual([JSON.stringify(message)]);
        expect(bus.published).toEqual([]);
    });

    it.each([
        { answer: 'current', current: true, operation: 'local-send' },
        { answer: 'stale', current: false, operation: 'cluster-notice' }
    ])(
        'records the copy handed again as with the one socket here that took it, the read then answering $answer',
        async ({ current, operation }) => {
            const fixture = await createServerIngressFixture(undefined, 'sender');
            await connectRtcSignalingReceiver(fixture);
            const timing: RallarTimingEvent[] = [];
            let reads = 0;
            installRtcSignalingWsTopic({
                service: fixture.service,
                publication: { transport: createLiveWsNoticeBus(), channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
                readConnectionCurrentness: async () => {
                    reads += 1;
                    if (reads === 1) {
                        throw new Error('database unreachable');
                    }
                    return current;
                },
                nowEpochMs: Date.now,
                timing: (event) => timing.push(event)
            });
            const message = createRtcSignalingMessage('offer-1');

            expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

            await expect.poll(() => timing.length, { timeout: 5_000 }).toBe(2);
            // The analysis reads a signal as sent to a socket from an `ok` local-send row of one sent copy.
            expect(timing.map((event) => [event.operation, event.status, event.details?.recipientCount, event.details?.sentCount]))
                .toEqual([['local-send', 'error', 1, 1], [operation, 'ok', 1, 1]]);
            // The artifact capture keeps a relay row only when its counts agree with its operation and its stages.
            expect(timing.map((event) => toSafeApiTimingRecord(JSON.stringify(event)))).toEqual([
                expect.objectContaining({ component: 'rtc-signaling-relay', operation: 'local-send', status: 'error' }),
                expect.objectContaining({ component: 'rtc-signaling-relay', operation, status: 'ok' })
            ]);
        }
    );

    it('still publishes a signal a stale socket here took once the failed read answers, and writes that socket once', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createServerIngressFixture(undefined, 'sender');
        const serverB = await createServerIngressFixture(undefined, 'peer-b');
        const staleReceiver = await connectRtcSignalingReceiver(serverA);
        const liveReceiver = await connectRtcSignalingReceiver(serverB);
        await installLiveWsNoticeBusSubscriber(serverA, bus, 'publisher-a');
        await installLiveWsNoticeBusSubscriber(serverB, bus, 'publisher-b');
        let reads = 0;
        installRtcSignalingWsTopic({
            service: serverA.service,
            publication: { transport: bus, channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => {
                reads += 1;
                if (reads === 1) {
                    throw new Error('database unreachable');
                }
                return false;
            },
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await serverA.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => liveReceiver.sent, { timeout: 5_000 }).toEqual([JSON.stringify(message)]);
        expect(staleReceiver.sent).toEqual([JSON.stringify(message)]);
        expect(bus.published).toHaveLength(1);
    });

    it('writes a stale socket here once while its notice fails to publish, and publishes when the transport returns', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createServerIngressFixture(undefined, 'sender');
        const serverB = await createServerIngressFixture(undefined, 'peer-b');
        const staleReceiver = await connectRtcSignalingReceiver(serverA);
        const liveReceiver = await connectRtcSignalingReceiver(serverB);
        await installLiveWsNoticeBusSubscriber(serverA, bus, 'publisher-a');
        await installLiveWsNoticeBusSubscriber(serverB, bus, 'publisher-b');
        let publications = 0;
        installRtcSignalingWsTopic({
            service: serverA.service,
            publication: {
                transport: {
                    ...bus,
                    publish: async (notice) => {
                        publications += 1;
                        if (publications < 3) {
                            throw new Error('database unreachable');
                        }
                        await bus.publish(notice);
                    }
                },
                channel: RTC_SIGNALING_NOTICE_CHANNEL,
                publisherId: 'publisher-a'
            },
            readConnectionCurrentness: async () => false,
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await serverA.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => liveReceiver.sent, { timeout: 5_000 }).toEqual([JSON.stringify(message)]);
        expect(staleReceiver.sent).toEqual([JSON.stringify(message)]);
        expect(publications).toBe(3);
    });

    it('writes the copy handed again to the socket its session opened here since the failed read', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const first = await connectRtcSignalingReceiver(fixture);
        const second = new SimulatedWebSocket('ws://receiver');
        await second.open();
        let reads = 0;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => {
                reads += 1;
                if (reads === 1) {
                    // The session reconnects here while the read is failing: its first socket was written, this one not.
                    attachTestWebSocket(fixture.server, new ConnectionContext({ id: 'receiver', socket: second }));
                    throw new Error('database unreachable');
                }
                return true;
            },
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => second.sent, { timeout: 5_000 }).toEqual([JSON.stringify(message)]);
        expect(first.sent).toEqual([JSON.stringify(message)]);
    });

    it('holds one hand-over, and writes one frame, while the read after the send never answers', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        let reads = 0;
        let answer: (current: boolean) => void = () => undefined;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: () => {
                reads += 1;
                return new Promise<boolean>((resolve) => {
                    answer = resolve;
                });
            },
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => reads).toBe(1);
        // Past the lane's five fast retry delays: a failed read would have been handed six times by now.
        await new Promise((resolve) => setTimeout(resolve, 250));
        expect(reads).toBe(1);
        expect(receiver.sent).toEqual([JSON.stringify(message)]);
        answer(true);
        await expect.poll(() => fixture.delivered).toEqual([message]);
    });

    it.each([
        { outcome: 'is written once the read answers within its lifetime', waitMs: 20_000, written: true },
        { outcome: 'is never written when the read answers after its lifetime', waitMs: 35_000, written: false }
    ])('baseline of the worker path: behind an unanswered read, a signal for another recipient $outcome', async ({ waitMs, written }) => {
        // The clocks and the timers of the server advance together, so the wait is counted on the signal's own clock.
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const fixture = await createServerIngressFixture(undefined, 'sender', {
            inboundVolatileStores: createVolatileALInboundRuntimeStores({ namespace: 'rtc-serial-wait' }, undefined)
        });
        const earlierReceiver = await connectRtcSignalingReceiver(fixture);
        const otherReceiver = await connectRtcSignalingReceiver(fixture, 'other-receiver');
        let reads = 0;
        let answer: (current: boolean) => void = () => undefined;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: () => {
                reads += 1;
                return reads === 1
                    ? new Promise<boolean>((resolve) => {
                        answer = resolve;
                    })
                    : Promise.resolve(true);
            },
            nowEpochMs: Date.now,
            timing: undefined
        });
        const earlier = createRtcSignalingMessage('offer-1');
        // Each signal lives 30 s from its creation, as the fixture stamps it.
        const other = createRtcSignalingMessage('offer-2', { toId: 'other-receiver' });
        expect((await fixture.service.acceptIncomingMessage(earlier, 'sender')).right?.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(WORKER_TURN_MS);
        expect(earlierReceiver.sent).toEqual([JSON.stringify(earlier)]);
        expect(reads).toBe(1);

        expect((await fixture.service.acceptIncomingMessage(other, 'sender')).right?.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(waitMs);

        expect(otherReceiver.sent).toEqual([]);
        answer(true);
        await vi.advanceTimersByTimeAsync(WORKER_TURN_MS);
        expect(otherReceiver.sent).toEqual(written ? [JSON.stringify(other)] : []);
        // The worker is free again: a signal admitted now is written, so one still unwritten was dropped, not held.
        const later = createRtcSignalingMessage('offer-3', { toId: 'other-receiver' });
        expect((await fixture.service.acceptIncomingMessage(later, 'sender')).right?.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(WORKER_TURN_MS);
        expect(otherReceiver.sent).toEqual([...(written ? [other] : []), later].map((signal) => JSON.stringify(signal)));
        // The earlier signal's socket took one frame, however often its copy was handed while the read was unanswered.
        expect(earlierReceiver.sent).toEqual([JSON.stringify(earlier)]);
    });

    it('still writes a second signal to a socket that took an earlier one', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        let reads = 0;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => {
                reads += 1;
                if (reads === 1) {
                    throw new Error('database unreachable');
                }
                return true;
            },
            nowEpochMs: Date.now,
            timing: undefined
        });
        const first = createRtcSignalingMessage('offer-1');
        const second = createRtcSignalingMessage('offer-2');

        expect((await fixture.service.acceptIncomingMessage(first, 'sender')).right?.kind).toBe('admitted');
        await expect.poll(() => fixture.delivered, { timeout: 5_000 }).toEqual([first]);
        expect((await fixture.service.acceptIncomingMessage(second, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => fixture.delivered).toEqual([first, second]);
        expect(receiver.sent).toEqual([JSON.stringify(first), JSON.stringify(second)]);
    });
});

describe('the RTC signaling relay handed a copy again after its relay succeeded', () => {
    it('writes a signal once when an observer after the relay fails once', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => true,
            nowEpochMs: Date.now,
            timing: undefined
        });
        let observations = 0;
        // The lane dispatches to the relay and then to each observer: this one fails the dispatch the relay finished.
        fixture.service.onAnyInboxMessageDo('observer-failing-once', {
            onMessage: async () => {
                observations += 1;
                if (observations === 1) {
                    throw new Error('observer unavailable');
                }
            }
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => observations, { timeout: 5_000 }).toBe(2);
        expect(receiver.sent).toEqual([JSON.stringify(message)]);
    });
});

/** A notice transport whose database is gone, as PostgreSQL NOTIFY is beside the currentness read. */
function createUnreachableLiveWsNoticeTransport(): LiveWsNoticeTransport {
    return {
        publish: async () => {
            throw new Error('database unreachable');
        },
        subscribe: async () => {}
    };
}
