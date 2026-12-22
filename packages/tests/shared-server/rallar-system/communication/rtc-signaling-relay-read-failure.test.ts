import {
    describe,
    expect,
    it
} from 'vitest';

import { installRtcSignalingWsTopic } from '@shared-server/rallar-system/communication/install-rtc-signaling-ws-topic.ts';
import type { LiveWsNoticeTransport } from '@shared-server/rallar-system/queue-pubsub/live-ws-notice.ts';
import { ConnectionContext } from '@shared/websocket/json-web-socket-server.ts';

import { SimulatedWebSocket } from '../../../shared/native-websocket-fixture.ts';
import { createServerIngressFixture } from '../../../shared/services/ws-queue-box-server-ingress-fixture.ts';
import { attachTestWebSocket } from '../../../shared/websocket/attach-test-web-socket.ts';
import {
    CHANNEL,
    connectReceiver,
    createLiveWsNoticeBus,
    installSubscriber,
    signalingMessage
} from './rtc-signaling-relay-fixture.ts';

/** How many times the lane hands a failed copy within its first five retry delays, 31 ms in all. */
const HAND_OVERS = 5;

describe('the RTC signaling relay whose read or publication fails after its local send', () => {
    it('writes a signal once to a socket here while the database is lost: every read and publication throws', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectReceiver(fixture);
        let reads = 0;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: unreachableTransport(), channel: CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: async () => {
                reads += 1;
                throw new Error('database unreachable');
            },
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = signalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => reads, { timeout: 5_000 }).toBeGreaterThanOrEqual(HAND_OVERS);
        expect(receiver.sent).toEqual([JSON.stringify(message)]);
    });

    it('writes a signal once when the read fails and then finds the socket current, and publishes nothing', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectReceiver(fixture);
        const bus = createLiveWsNoticeBus();
        let reads = 0;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: bus, channel: CHANNEL, publisherId: 'publisher-a' },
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
        const message = signalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => reads, { timeout: 5_000 }).toBe(2);
        await expect.poll(() => fixture.delivered).toEqual([message]);
        expect(receiver.sent).toEqual([JSON.stringify(message)]);
        expect(bus.published).toEqual([]);
    });

    it('still publishes a signal a stale socket here took once the failed read answers, and writes that socket once', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createServerIngressFixture(undefined, 'sender');
        const serverB = await createServerIngressFixture(undefined, 'peer-b');
        const staleReceiver = await connectReceiver(serverA);
        const liveReceiver = await connectReceiver(serverB);
        await installSubscriber(serverA, bus, 'publisher-a');
        await installSubscriber(serverB, bus, 'publisher-b');
        let reads = 0;
        installRtcSignalingWsTopic({
            service: serverA.service,
            publication: { transport: bus, channel: CHANNEL, publisherId: 'publisher-a' },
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
        const message = signalingMessage('offer-1');

        expect((await serverA.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => liveReceiver.sent, { timeout: 5_000 }).toEqual([JSON.stringify(message)]);
        expect(staleReceiver.sent).toEqual([JSON.stringify(message)]);
        expect(bus.published).toHaveLength(1);
    });

    it('writes a stale socket here once while its notice fails to publish, and publishes when the transport returns', async () => {
        const bus = createLiveWsNoticeBus();
        const serverA = await createServerIngressFixture(undefined, 'sender');
        const serverB = await createServerIngressFixture(undefined, 'peer-b');
        const staleReceiver = await connectReceiver(serverA);
        const liveReceiver = await connectReceiver(serverB);
        await installSubscriber(serverA, bus, 'publisher-a');
        await installSubscriber(serverB, bus, 'publisher-b');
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
                channel: CHANNEL,
                publisherId: 'publisher-a'
            },
            readConnectionCurrentness: async () => false,
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = signalingMessage('offer-1');

        expect((await serverA.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => liveReceiver.sent, { timeout: 5_000 }).toEqual([JSON.stringify(message)]);
        expect(staleReceiver.sent).toEqual([JSON.stringify(message)]);
        expect(publications).toBe(3);
    });

    it('writes the copy handed again to the socket its session opened here since the failed read', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const first = await connectReceiver(fixture);
        const second = new SimulatedWebSocket('ws://receiver');
        await second.open();
        let reads = 0;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: CHANNEL, publisherId: 'publisher-a' },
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
        const message = signalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => second.sent, { timeout: 5_000 }).toEqual([JSON.stringify(message)]);
        expect(first.sent).toEqual([JSON.stringify(message)]);
    });

    it('holds one hand-over, and writes one frame, while the read after the send never answers', async () => {
        const fixture = await createServerIngressFixture(undefined, 'sender');
        const receiver = await connectReceiver(fixture);
        let reads = 0;
        let answer: (current: boolean) => void = () => undefined;
        installRtcSignalingWsTopic({
            service: fixture.service,
            publication: { transport: createLiveWsNoticeBus(), channel: CHANNEL, publisherId: 'publisher-a' },
            readConnectionCurrentness: () => {
                reads += 1;
                return new Promise<boolean>((resolve) => {
                    answer = resolve;
                });
            },
            nowEpochMs: Date.now,
            timing: undefined
        });
        const message = signalingMessage('offer-1');

        expect((await fixture.service.acceptIncomingMessage(message, 'sender')).right?.kind).toBe('admitted');

        await expect.poll(() => reads).toBe(1);
        // Past the lane's five fast retry delays: a failed read would have been handed five times by now.
        await new Promise((resolve) => setTimeout(resolve, 250));
        expect(reads).toBe(1);
        expect(receiver.sent).toEqual([JSON.stringify(message)]);
        answer(true);
    });
});

/** A notice transport whose database is gone, as PostgreSQL NOTIFY is beside the currentness read. */
function unreachableTransport(): LiveWsNoticeTransport {
    return {
        publish: async () => {
            throw new Error('database unreachable');
        },
        subscribe: async () => {}
    };
}
