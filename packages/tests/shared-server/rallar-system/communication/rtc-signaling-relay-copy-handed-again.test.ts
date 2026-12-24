import {
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import type { RallarTimingEvent } from '@shared-server/rallar-system/observability/timing.ts';
import { createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { toSafeApiTimingRecord } from '../../../../../apps/rallar-black-box/scripts/to-safe-api-timing-record.ts';

import { deliverToOpenSocket } from '@shared-test/shared-server/deliver-to-open-socket.ts';
import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import {
    connectRtcSignalingReceiver,
    createLiveWsNoticeBus,
    createRtcSignalingMessage,
    createRtcSignalingServer,
    installLiveWsNoticeBusSubscriber,
    readRtcSignalingRoom,
    RTC_SIGNALING_NOTICE_CHANNEL
} from './rtc-signaling-relay-fixture.ts';

/**
 * How many times the lane hands a failing copy before its first one-second retry delay: once, then once after each of
 * its five fast delays of 1, 2, 4, 8 and 16 ms, each within 20 %.
 */
const FAST_HAND_OVERS = 6;

/** Ample for a free worker to take an admitted signal: the engine's longest idle delay is 3 s. */
const WORKER_TURN_MS = 5_000;

describe('the RTC signaling relay whose publication fails', () => {
    it('writes a socket here that is not the session\'s connection nothing while its notice fails to publish, and publishes when the transport returns', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createRtcSignalingServer('sender');
        const serverB = await createRtcSignalingServer('peer-b');
        const staleReceiver = await connectRtcSignalingReceiver(serverA);
        const liveReceiver = await connectRtcSignalingReceiver(serverB);
        await installLiveWsNoticeBusSubscriber(serverA, bus, 'publisher-a', () => 'not-here');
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
            decideDelivery: () => 'not-here',
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: undefined
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await serverA.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => liveReceiver.sent, { timeout: 5_000 }).toEqual([JSON.stringify(message)]);
        expect(staleReceiver.sent).toEqual([]);
        expect(publications).toBe(3);
    });

    it('writes the copy handed again to the socket its session opened here since the notice failed to publish', async () => {
        const fixture = await createRtcSignalingServer('sender');
        const opened = new SimulatedWebSocket('ws://receiver');
        await opened.open();
        const timing: RallarTimingEvent[] = [];
        let publications = 0;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: {
                transport: {
                    publish: async () => {
                        publications += 1;
                        // The session connects here while the notice is failing: the copy handed again finds its socket.
                        attachTestWebSocket(fixture.server, new ConnectionContext({ id: 'receiver', socket: opened }));
                        throw new Error('database unreachable');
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
            timing: (event) => timing.push(event)
        });
        const message = createRtcSignalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => opened.sent, { timeout: 5_000 }).toEqual([JSON.stringify(message)]);
        expect(publications).toBe(1);
        expect(timing.map((event) => [event.operation, event.status, event.details?.recipientCount, event.details?.sentCount]))
            .toEqual([['cluster-notice', 'error', 0, 0], ['local-send', 'ok', 1, 1]]);
        // The artifact capture keeps a relay row only when its counts agree with its operation and its stages.
        expect(timing.map((event) => toSafeApiTimingRecord(JSON.stringify(event)))).toEqual([
            expect.objectContaining({ component: 'rtc-signaling-relay', operation: 'cluster-notice', status: 'error' }),
            expect.objectContaining({ component: 'rtc-signaling-relay', operation: 'local-send', status: 'ok' })
        ]);
    });

    it('hands a signal for a session with no connection anywhere again while every notice fails, and writes nothing', async () => {
        const fixture = await createRtcSignalingServer('sender');
        const stale = await connectRtcSignalingReceiver(fixture);
        let publications = 0;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: {
                transport: {
                    publish: async () => {
                        publications += 1;
                        throw new Error('database unreachable');
                    },
                    subscribe: async () => {}
                },
                channel: RTC_SIGNALING_NOTICE_CHANNEL,
                publisherId: 'publisher-a'
            },
            decideDelivery: () => 'not-here',
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: undefined
        });

        expect((await fixture.service.acceptIncomingMessage(createRtcSignalingMessage('offer-1'), 'sender')).right?.kind)
            .toBe('admitted');

        await expect.poll(() => publications, { timeout: 5_000 }).toBeGreaterThanOrEqual(FAST_HAND_OVERS);
        expect(stale.sent).toEqual([]);
    });
});

// These signals are offers, which keep today's queued path through slice 2 of the live delivery plan. Slice 3,
// which replaces the notice to another process, changes or deletes this baseline.
describe('the RTC signaling relay behind a notice that is not yet published', () => {
    it.each([
        { outcome: 'is written once the notice is published within its lifetime', waitMs: 20_000, written: true, noticesInAll: 2 },
        { outcome: 'is never written when the notice is published after its lifetime', waitMs: 35_000, written: false, noticesInAll: 1 }
    ])('baseline of the worker path: behind an unanswered notice for a session not here, a signal for a recipient here $outcome', async (
        { waitMs, written, noticesInAll }
    ) => {
        // The clocks and the timers of the server advance together, so the wait is counted on the signal's own clock.
        vi.useFakeTimers();
        onTestFinished(() => {
            vi.useRealTimers();
        });
        const fixture = await createRtcSignalingServer('sender', {
            inboundVolatileStores: createVolatileALInboundRuntimeStores({ namespace: 'rtc-serial-wait' }, undefined)
        });
        const receiver = await connectRtcSignalingReceiver(fixture);
        const published = Promise.withResolvers<void>();
        let publications = 0;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: {
                transport: {
                    publish: async () => {
                        publications += 1;
                        if (publications === 1) {
                            await published.promise;
                        }
                    },
                    subscribe: async () => {}
                },
                channel: RTC_SIGNALING_NOTICE_CHANNEL,
                publisherId: 'publisher-a'
            },
            readRoom: readRtcSignalingRoom,
            decideDelivery: deliverToOpenSocket,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: undefined
        });
        // Each signal lives 30 s from its creation, as the fixture stamps it.
        const away = createRtcSignalingMessage('offer-1', { toId: 'session-not-here' });
        const here = createRtcSignalingMessage('offer-2');
        expect((await fixture.service.acceptIncomingMessage(away, 'sender')).right?.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(WORKER_TURN_MS);
        expect(publications).toBe(1);

        expect((await fixture.service.acceptIncomingMessage(here, 'sender')).right?.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(waitMs);

        expect(receiver.sent).toEqual([]);
        published.resolve();
        await vi.advanceTimersByTimeAsync(WORKER_TURN_MS);
        expect(receiver.sent).toEqual(written ? [JSON.stringify(here)] : []);
        // The worker is free again: a signal admitted now is written, so one still unwritten was dropped, not held. The
        // work queue drops it at its end: the relay is never handed it.
        const later = createRtcSignalingMessage('offer-3');
        expect((await fixture.service.acceptIncomingMessage(later, 'sender')).right?.kind).toBe('admitted');
        await vi.advanceTimersByTimeAsync(WORKER_TURN_MS);
        expect(receiver.sent).toEqual([...(written ? [here] : []), later].map((signal) => JSON.stringify(signal)));
        // A relay still running within 15 s of its signal's end loses its claim and runs again once it returns: the
        // stated at-least-once limit (the ALM limits page, "Delivery and repeats"). Here that is a second notice.
        expect(publications).toBe(noticesInAll);
    });
});

describe('the RTC signaling relay handed a copy again after its relay succeeded', () => {
    it('writes a signal once when an observer after the relay fails once', async () => {
        const fixture = await createRtcSignalingServer('sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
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

    it('records the copy handed again as with the one socket here that took it, and still writes that socket a second signal', async () => {
        const fixture = await createRtcSignalingServer('sender');
        const receiver = await connectRtcSignalingReceiver(fixture);
        const timing: RallarTimingEvent[] = [];
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: RTC_SIGNALING_NOTICE_CHANNEL, publisherId: 'publisher-a' },
            decideDelivery: deliverToOpenSocket,
            readRoom: readRtcSignalingRoom,
            nowEpochMs: Date.now,
            timers: createDefaultTimers(),
            timing: (event) => timing.push(event)
        });
        let observations = 0;
        fixture.service.onAnyInboxMessageDo('observer-failing-once', {
            onMessage: async () => {
                observations += 1;
                if (observations === 1) {
                    throw new Error('observer unavailable');
                }
            }
        });
        const first = createRtcSignalingMessage('offer-1');
        const second = createRtcSignalingMessage('offer-2');

        expect((await fixture.service.acceptIncomingMessage(first, 'sender')).right?.kind).toBe('admitted');
        await expect.poll(() => observations, { timeout: 5_000 }).toBe(2);
        expect((await fixture.service.acceptIncomingMessage(second, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => observations).toBe(3);
        expect(receiver.sent).toEqual([JSON.stringify(first), JSON.stringify(second)]);
        // The analysis reads a signal as sent to a socket from an `ok` local-send row of one sent copy.
        expect(timing.map((event) => [event.operation, event.status, event.details?.recipientCount, event.details?.sentCount]))
            .toEqual([['local-send', 'ok', 1, 1], ['local-send', 'ok', 1, 1], ['local-send', 'ok', 1, 1]]);
        expect(timing.map((event) => toSafeApiTimingRecord(JSON.stringify(event)))).toEqual(
            Array.from({ length: 3 }, () => expect.objectContaining({ operation: 'local-send', status: 'ok' }))
        );
    });
});
