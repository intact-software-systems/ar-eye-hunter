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
import { SERVER_PATH_MS } from '@shared-web/browser/messages/browser-server-path.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import { toBrowserPublicationDelivery } from '@shared-web/browser/messages/publication/to-browser-publication-delivery.ts';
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
import { SOCKET_CLOCK_REQUEST_PREFIX } from '@shared/websocket/socket-clock.ts';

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
type Purpose = 'live' | 'notification' | 'command';

/** Origin `a` with its real dispatch and both real carriers: open links to `b` and `c`, and a test socket. */
interface ServerPathFixture {
    readonly socket: TestWebSocket;
    send(purpose: Purpose, strategy?: Strategy, orderingKey?: string): Promise<RallarMessageHandle>;
    /** What was handed to the link has been unsent for so long. */
    letWait(peerId: 'b' | 'c', waitMs: number): void;
    /** The link to this peer is replaced by a new one, on which nothing waits. */
    replaceLink(peerId: 'b' | 'c'): void;
    /** The page has open links to these peers only. */
    linkTo(...peerIds: readonly ('b' | 'c')[]): void;
    /** The server answers every clock request from now on, or none. */
    answerClock(answers: boolean): void;
    readClockRequests(): number;
    /** Sends so many at one moment and says how many of them went over the server. */
    sendMany(purpose: Purpose, count: number): Promise<number>;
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

const LIVE_CHANNEL = {
    purpose: 'live',
    access: 'members',
    durability: undefined,
    onStorageUnavailable: 'refuse',
    publication: { cadenceMs: 100, retainNewest: 1, drain: { messages: 8, bytes: 65_536 } },
    order: undefined
} as const;

function createMessage(sequence: number, purpose: Purpose, orderingKey: string | undefined): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'room.chat', resourceId: `sent-${sequence}`, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.message.v1',
        resource: { sequence },
        options: {
            reliability: purpose === 'live' ? 'best-effort' : 'at-least-once',
            ack: 'none',
            ttlMs: 30_000,
            traceId: `trace-${sequence}`,
            orderingKey
        }
    });
}

async function openServerPathFixture(topics: 'carried' | 'unknown-to-the-server' = 'carried'): Promise<ServerPathFixture> {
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
    let linkedPeerIds: readonly string[] = ['b', 'c'];
    const links = new Map(['b', 'c'].map((peerId) => [peerId, rtc.channels[peerId]!.channel]));
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: 'a' },
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: async (message, carrierGap) => await rtc.manager.enqueueLegIfAbsent(message, carrierGap)
            },
            webRtcConnectionService: {
                readyPeerIdsForLane: () => linkedPeerIds,
                readPeerChannel: (peerId) => links.get(peerId)
            },
            webSocketQueueBox: {
                socket: ws.socket,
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
    const publicationStages = new BrowserPublicationStages();
    // The pace of live values is not the subject here: each takes its turn at once.
    vi.spyOn(publicationStages, 'stage').mockImplementation(({ writeLeg }) => void writeLeg());
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries,
        sessionDeliveries,
        publicationStages,
        readPublicationPermissions: () => undefined,
        readRoomSessions: () => undefined
    });
    let answersClock = true;
    const isClockRequest = (frame: string) => frame.startsWith(SOCKET_CLOCK_REQUEST_PREFIX);
    const nativeSend = native.send.bind(native);
    vi.spyOn(native, 'send').mockImplementation((frame) => {
        if (answersClock && isClockRequest(String(frame))) {
            queueMicrotask(() => native.receive('an answer'));
        }
        return nativeSend(frame);
    });
    let sequence = 0;
    const fixture: ServerPathFixture = {
        socket: native,
        send: async (purpose, strategy = 'rtc-with-ws-fallback', orderingKey = undefined) => {
            const { message, publication } = toBrowserPublicationDelivery(
                createMessage(++sequence, purpose, orderingKey),
                purpose === 'live' ? LIVE_CHANNEL : undefined
            );
            const handle = deliveries.open({ message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
            dispatch.send({
                context,
                carrier: 'rtc',
                message,
                requestedConfiguration: undefined,
                rtcCapture: { status: 'unavailable', reason: 'absent' },
                canFallback: strategy === 'rtc-with-ws-fallback',
                purpose,
                admittedCopy: false,
                payloadIssues: [],
                access: 'members',
                onStorageUnavailable: 'refuse',
                publication: publication && { ...publication, stampAtOpportunity: undefined }
            });
            await drainUntil(() => handle.lifecycle().evidence.attempts.some(({ outcome }) => outcome === 'sent'));
            return handle;
        },
        sendMany: async (purpose, count) => {
            let overServer = 0;
            for (let sent = 0; sent < count; sent++) {
                overServer += fixture.readCarried(await fixture.send(purpose)).ws;
            }
            return overServer;
        },
        letWait: (peerId, waitMs) => {
            vi.spyOn(links.get(peerId)!, 'readUnsentWaitMs').mockReturnValue(waitMs);
        },
        replaceLink: (peerId) => {
            links.set(peerId, Object.create(links.get(peerId)!, { readUnsentWaitMs: { value: () => 0 } }));
        },
        linkTo: (...peerIds) => {
            linkedPeerIds = peerIds;
        },
        answerClock: (answers) => {
            answersClock = answers;
        },
        readClockRequests: () => native.sent.filter(isClockRequest).length,
        readCarried: ({ msgId }) => ({
            ws: native.sent.filter((frame) => !isClockRequest(frame) && JSON.parse(frame).id.msgId === msgId).length,
            rtc: ['b', 'c'].map((peerId) => rtc.channels[peerId]!.sent.filter(({ id }) => id.msgId === msgId).length)
        })
    };
    return fixture;
}

const OVER_SERVER = { ws: 1, rtc: [0, 0] };
const OVER_LINKS = { ws: 0, rtc: [1, 1] };
/** One second, what a live value lives. */
const STANDING_MS = 1_000;

describe('live values and notifications go over the server while a peer link stands still', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it('stays on the links while nothing on them has waited a second', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS - 1);

        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_LINKS);
        expect(fixture.readClockRequests()).toBe(0);
    });

    it('goes over the server once one of two links has held something for a second', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);

        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_SERVER);
    });

    it('moves a notification too, and looks at the links for it', async () => {
        const fixture = await openServerPathFixture();
        expect(fixture.readCarried(await fixture.send('notification'))).toEqual(OVER_LINKS);
        fixture.letWait('b', STANDING_MS);

        expect(fixture.readCarried(await fixture.send('notification'))).toEqual(OVER_SERVER);
        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_SERVER);
    });

    it('leaves a command and a value over rtc alone where they were', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);
        await fixture.send('live');

        expect(fixture.readCarried(await fixture.send('command'))).toEqual(OVER_LINKS);
        expect(fixture.readCarried(await fixture.send('live', 'rtc'))).toEqual(OVER_LINKS);
        expect(fixture.readCarried(await fixture.send('notification', 'rtc'))).toEqual(OVER_LINKS);
    });

    it('leaves an ordered notification on its track, which commands may share', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);

        expect(fixture.readCarried(await fixture.send('notification', undefined, 'track'))).toEqual(OVER_LINKS);
        expect(fixture.readCarried(await fixture.send('notification'))).toEqual(OVER_SERVER);
    });

    it('moves 15 messages a second at most, and what is over goes over the links', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);

        expect(await fixture.sendMany('notification', 17)).toBe(15);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(await fixture.sendMany('notification', 1)).toBe(1);
    });

    it('moves 10 live values a second at most, so five notifications always have room', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);

        expect(await fixture.sendMany('live', 12)).toBe(10);
        expect(await fixture.sendMany('notification', 7)).toBe(5);
    });

    it('stays on the server for its whole time though the link moves again, then returns to the links', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);
        await fixture.send('live');
        fixture.letWait('b', 0);

        await vi.advanceTimersByTimeAsync(SERVER_PATH_MS - 1);
        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_SERVER);
        await vi.advanceTimersByTimeAsync(1);
        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_LINKS);
    });

    it('returns to the links at once when the link that stood still is gone', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);
        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_SERVER);
        fixture.linkTo('c');

        expect(fixture.readCarried(await fixture.send('live')).ws).toBe(0);
    });

    it('returns to the links when a new link to the same player took the place of the one that stood still', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);
        await fixture.send('live');
        fixture.replaceLink('b');

        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_LINKS);
    });

    it('stays on the server when that link is gone and another one stands still', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);
        await fixture.send('live');
        fixture.letWait('c', STANDING_MS);
        fixture.linkTo('c');

        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_SERVER);
    });

    it('goes back to the links when the server does not answer within two seconds, and over it once it is heard', async () => {
        const fixture = await openServerPathFixture();
        fixture.answerClock(false);
        fixture.letWait('b', STANDING_MS);

        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_SERVER);
        await vi.advanceTimersByTimeAsync(1_999);
        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_SERVER);
        await vi.advanceTimersByTimeAsync(1);
        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_LINKS);
        expect(fixture.readClockRequests()).toBe(1);

        fixture.socket.receive('anything');
        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_SERVER);
    });

    it('moves notifications for four seconds at most once the server fell silent', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);
        await fixture.send('notification');
        fixture.answerClock(false);

        const paths: number[] = [];
        for (let second = 1; second <= 5; second++) {
            await vi.advanceTimersByTimeAsync(1_000);
            paths.push(fixture.readCarried(await fixture.send('notification')).ws);
        }
        expect(paths).toEqual([1, 1, 1, 0, 0]);
    });

    it('asks the server again only when it has been silent for two seconds', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);
        await fixture.send('live');
        await vi.advanceTimersByTimeAsync(1_999);
        await fixture.send('live');
        expect(fixture.readClockRequests()).toBe(1);

        await vi.advanceTimersByTimeAsync(1);
        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_SERVER);
        expect(fixture.readClockRequests()).toBe(2);
    });

    it('stays on the links while the page has no open WebSocket', async () => {
        const fixture = await openServerPathFixture();
        fixture.letWait('b', STANDING_MS);
        fixture.socket.close();

        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_LINKS);
    });

    it('stays on the links when the server does not carry the topic', async () => {
        const fixture = await openServerPathFixture('unknown-to-the-server');
        fixture.letWait('b', STANDING_MS);

        expect(fixture.readCarried(await fixture.send('live'))).toEqual(OVER_LINKS);
    });
});
