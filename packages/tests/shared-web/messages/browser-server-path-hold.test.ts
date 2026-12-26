import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { BROWSER_DELIVERY_RETENTION } from '@shared-web/browser/composition/browser-delivery-composition.ts';
import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { SERVER_PATH_HOLD_MS } from '@shared-web/browser/messages/browser-server-path-hold.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import {
    createDefaultWsQueueBoxClientService,
    type WsQueueBoxClientService
} from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { drainUntil } from '../../shared/advance-until.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

type Strategy = 'rtc' | 'rtc-with-ws-fallback';

/** Origin `a` with its real dispatch and both real carriers: open links to `b` and `c`, and a test socket. */
interface HoldFixture {
    readonly rtc: RtcOriginOverlayFixture;
    readonly socket: TestWebSocket;
    send(strategy: Strategy, reliability?: 'best-effort' | 'at-least-once'): Promise<RallarMessageHandle>;
    holdUnsent(peerId: 'b' | 'c', unsent: 'nothing' | 'almost-full' | 'full'): void;
    readCarried(handle: RallarMessageHandle): Readonly<{ ws: number; rtc: readonly number[]; }>;
}

async function openSocket(): Promise<Readonly<{ ws: WsQueueBoxClientService; native: TestWebSocket; }>> {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const socket = new JsonWebSocketClient(() => 'ws://server-path-test', createPassThroughTransportFaultPort());
    const ws = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket,
        sessionId: 'a',
        serverPeerId: 'server',
        outbox: new InMemoryQueueBox()
    });
    onTestFinished(() => {
        ws.close();
        vi.unstubAllGlobals();
        TestWebSocket.instances.length = 0;
    });
    const connecting = socket.connect();
    await Promise.resolve();
    const native = TestWebSocket.instances[0]!;
    native.open();
    await connecting;
    return { ws, native };
}

function createMessage(sequence: number, reliability: 'best-effort' | 'at-least-once'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'room.chat', resourceId: `held-${sequence}`, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.message.v1',
        resource: { sequence },
        options: { reliability, ack: 'none', ttlMs: 30_000, traceId: `trace-held-${sequence}` }
    });
}

async function openHoldFixture(topics: 'carried' | 'unknown-to-the-server' = 'carried'): Promise<HoldFixture> {
    const deliveries = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        ...BROWSER_DELIVERY_RETENTION,
        cancel: () => {}
    });
    const rtc = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'c'], 4),
        nextHopPeerIds: ['b', 'c'],
        onSettlement: (settlement) => deliveries.record(settlement)
    });
    const { ws, native } = await openSocket();
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: 'a' },
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: async (message, carrierGap) => await rtc.manager.enqueueLegIfAbsent(message, carrierGap)
            },
            webRtcConnectionService: {
                readyPeerIdsForLane: () => ['b', 'c'],
                readPeerChannel: (peerId) => rtc.channels[peerId]!.channel
            },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: async (message) => await ws.enqueueOutboxIfAbsent(message),
                readHealth: () => ws.readHealth()
            },
            wsTopicPolicy: { allowImplicitUserTopics: topics === 'carried' }
        }
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(deliveries, {
        deliverySettlements: feed,
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readPublicationPermissions: () => undefined,
        nowMonotonicMs: Date.now
    });
    let sequence = 0;
    return {
        rtc,
        socket: native,
        send: async (strategy, reliability = 'best-effort') => {
            const message = createMessage(++sequence, reliability);
            const handle = deliveries.open({ message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
            dispatch.send({
                context,
                carrier: 'rtc',
                message,
                requestedConfiguration: undefined,
                rtcCapture: { status: 'unavailable', reason: 'absent' },
                canFallback: strategy === 'rtc-with-ws-fallback',
                admittedCopy: false,
                payloadIssues: [],
                access: 'members',
                onStorageUnavailable: 'refuse',
                publication: undefined
            });
            await drainUntil(() => handle.lifecycle().evidence.attempts.some(({ outcome }) => outcome === 'sent'));
            return handle;
        },
        holdUnsent: (peerId, unsent) => {
            const { channel } = rtc.channels[peerId]!;
            const health = channel.readHealth();
            const full = health.flowControl.highWatermarkBytes;
            const bufferedAmount = { nothing: 0, 'almost-full': full - 1, full }[unsent];
            vi.mocked(channel.readHealth).mockReturnValue({ ...health, bufferedAmount });
        },
        readCarried: ({ msgId }) => ({
            ws: native.sent.filter((frame) => JSON.parse(frame).id.msgId === msgId).length,
            rtc: ['b', 'c'].map((peerId) => rtc.channels[peerId]!.sent.filter(({ id }) => id.msgId === msgId).length)
        })
    };
}

const OVER_SERVER = { ws: 1, rtc: [0, 0] };
const OVER_LINKS = { ws: 0, rtc: [1, 1] };
/** What the peer links alone do while the one to `b` is full: `b` gets nothing yet. */
const OVER_LINKS_PAST_FULL_B = { ws: 0, rtc: [0, 1] };

describe('a full peer link moves what has a fallback to the server, and holds it there', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('leaves sends on the peer links while none of them is full', async () => {
        const fixture = await openHoldFixture();
        fixture.holdUnsent('b', 'almost-full');

        expect(fixture.readCarried(await fixture.send('rtc-with-ws-fallback'))).toEqual(OVER_LINKS);
    });

    it.each(['best-effort', 'at-least-once'] as const)('sends %s over the server when one of two links is full', async (reliability) => {
        const fixture = await openHoldFixture();
        fixture.holdUnsent('b', 'full');

        expect(fixture.readCarried(await fixture.send('rtc-with-ws-fallback', reliability))).toEqual(OVER_SERVER);
    });

    it('stays on the server after the link is free, and goes back to the links once the hold is over', async () => {
        const fixture = await openHoldFixture();
        fixture.holdUnsent('b', 'full');
        await fixture.send('rtc-with-ws-fallback');
        fixture.holdUnsent('b', 'nothing');

        await vi.advanceTimersByTimeAsync(SERVER_PATH_HOLD_MS - 1);
        expect(fixture.readCarried(await fixture.send('rtc-with-ws-fallback'))).toEqual(OVER_SERVER);
        await vi.advanceTimersByTimeAsync(1);
        expect(fixture.readCarried(await fixture.send('rtc-with-ws-fallback'))).toEqual(OVER_LINKS);
    });

    it('holds again when a link is still full after the hold', async () => {
        const fixture = await openHoldFixture();
        fixture.holdUnsent('c', 'full');
        await fixture.send('rtc-with-ws-fallback');

        await vi.advanceTimersByTimeAsync(SERVER_PATH_HOLD_MS);
        expect(fixture.readCarried(await fixture.send('rtc-with-ws-fallback'))).toEqual(OVER_SERVER);
        fixture.holdUnsent('c', 'nothing');
        await vi.advanceTimersByTimeAsync(SERVER_PATH_HOLD_MS - 1);
        expect(fixture.readCarried(await fixture.send('rtc-with-ws-fallback'))).toEqual(OVER_SERVER);
    });

    it('never moves a send over rtc alone, nor opens the breaker for it', async () => {
        const fixture = await openHoldFixture();
        fixture.holdUnsent('b', 'full');
        for (let count = 0; count < 15; count += 1) {
            await fixture.send('rtc-with-ws-fallback');
        }

        expect(fixture.readCarried(await fixture.send('rtc'))).toEqual(OVER_LINKS_PAST_FULL_B);
    });

    it('keeps a send on the links while the page has no open WebSocket', async () => {
        const fixture = await openHoldFixture();
        fixture.holdUnsent('b', 'full');
        fixture.socket.close();

        expect(fixture.readCarried(await fixture.send('rtc-with-ws-fallback'))).toEqual(OVER_LINKS_PAST_FULL_B);
    });

    it('keeps a send on the links when the server does not carry its topic', async () => {
        const fixture = await openHoldFixture('unknown-to-the-server');
        fixture.holdUnsent('b', 'full');

        expect(fixture.readCarried(await fixture.send('rtc-with-ws-fallback'))).toEqual(OVER_LINKS_PAST_FULL_B);
    });
});
