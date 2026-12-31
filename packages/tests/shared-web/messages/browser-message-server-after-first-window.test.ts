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
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { newALServerControlMessage, type ALReceiptPayload } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { decodeALOutboundTransportMessage } from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';

import { advanceSettlingWebCrypto } from '../../shared/advance-until.ts';
import {
    acknowledgeAtOrigin,
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    readCopies,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

const leg = vi.hoisted(() => ({ maxResends: undefined as number | undefined }));

vi.mock('@shared/alm/outbound/fallback-carrier/fallback-leg-max-receipt-resends.ts', () => ({
    get FALLBACK_LEG_MAX_RECEIPT_RESENDS() {
        return leg.maxResends;
    }
}));

/** What a timer and the work it starts may take on top of the receipt windows. */
const WORK_MS = 500;
const RECIPIENTS = ['b', 'c', 'd'];

type SendKind = 'plain' | 'stored' | 'hop-ordered';

interface ServerCopy {
    readonly afterMs: number;
    readonly recipientPeerIds: readonly string[] | undefined;
}

interface Origin {
    readonly rtc: RtcOriginOverlayFixture;
    readonly message: ALMessage;
    readonly handle: RallarMessageHandle;
    /** Every copy of the message that reached the page's WebSocket. */
    readonly serverCopies: () => readonly ServerCopy[];
    readonly confirmOverRtc: (peerId: string) => Promise<void>;
    readonly receiveServerReceipt: (phase: ALReceiptPayload['phase'], confirmed: readonly string[]) => Promise<void>;
}

describe('a send over RTC with the server behind it, whose RTC leg may not resend', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.stubGlobal('WebSocket', TestWebSocket);
        leg.maxResends = 0;
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        TestWebSocket.instances.length = 0;
    });

    it.each([
        { maxResends: undefined, rtcCopies: 4, handedOverAfterMs: 8_000 },
        { maxResends: 0, rtcCopies: 1, handedOverAfterMs: 2_000 }
    ])(
        'hands the message over after $handedOverAfterMs ms with $maxResends resends, for the missing players alone',
        async ({ maxResends, rtcCopies, handedOverAfterMs }) => {
            leg.maxResends = maxResends;
            const origin = await sendFromOrigin('plain');
            await origin.confirmOverRtc('b');
            await advanceSettlingWebCrypto(handedOverAfterMs - 200);
            expect(origin.serverCopies()).toEqual([]);

            await advanceSettlingWebCrypto(WORK_MS);

            expect(origin.serverCopies()).toEqual([{ afterMs: expect.any(Number), recipientPeerIds: ['c', 'd'] }]);
            expect(origin.serverCopies()[0]!.afterMs).toBeGreaterThanOrEqual(handedOverAfterMs);
            expect(readCopies(origin.rtc.channels.c!.sent, origin.message)).toBe(rtcCopies);
        }
    );

    it('resends over the WebSocket three times to a server that says nothing, and never again over RTC', async () => {
        const origin = await sendFromOrigin('plain');
        await origin.confirmOverRtc('b');

        await advanceSettlingWebCrypto(14_000);

        const afterMs = origin.serverCopies().map((copy) => copy.afterMs);
        expect(afterMs).toHaveLength(4);
        afterMs.forEach((ms, copy) => {
            expect(ms).toBeGreaterThanOrEqual(2_000 * (copy + 1));
            expect(ms).toBeLessThan(2_000 * (copy + 1) + WORK_MS);
        });
        expect(readCopies(origin.rtc.channels.c!.sent, origin.message)).toBe(1);
    });

    it('gives the server a first copy that RTC refuses at once', async () => {
        const origin = await sendFromOrigin('plain', (rtc) => {
            rtc.groups.delete('room');
        });

        expect(origin.serverCopies()).toEqual([{ afterMs: expect.any(Number), recipientPeerIds: undefined }]);
        expect(origin.serverCopies()[0]!.afterMs).toBeLessThan(WORK_MS);
        expect(RECIPIENTS.map((peerId) => readCopies(origin.rtc.channels[peerId]!.sent, origin.message))).toEqual([0, 0, 0]);
    });

    it('ends acknowledged for everybody by what the server confirms after the hand-over, whatever comes late over RTC', async () => {
        const origin = await sendFromOrigin('plain');
        await origin.confirmOverRtc('b');
        await advanceSettlingWebCrypto(2_000 + WORK_MS);
        await origin.receiveServerReceipt('admitted', []);

        await origin.confirmOverRtc('c');
        expect(origin.handle.lifecycle()).toMatchObject({
            state: 'transport-accepted',
            evidence: { confirmedRecipientPeerIds: ['b'], unconfirmedRecipientPeerIds: ['c', 'd'] }
        });
        await origin.receiveServerReceipt('complete', ['c', 'd']);

        expect(origin.handle.lifecycle()).toMatchObject({
            state: 'acknowledged',
            evidence: { confirmedRecipientPeerIds: ['b', 'c', 'd'], unconfirmedRecipientPeerIds: [] }
        });
    });

    it('ends acknowledged with no copy for the server when everybody confirms inside the window', async () => {
        const origin = await sendFromOrigin('plain');
        await advanceSettlingWebCrypto(1_000);
        for (const peerId of RECIPIENTS) {
            await origin.confirmOverRtc(peerId);
        }
        await advanceSettlingWebCrypto(10_000);

        expect(origin.handle.lifecycle().state).toBe('acknowledged');
        expect(origin.serverCopies()).toEqual([]);
    });

    it.each(['stored', 'hop-ordered'] as const)('hands a %s message over after the same window, for the whole room as today', async (kind) => {
        const origin = await sendFromOrigin(kind);
        await origin.confirmOverRtc('b');

        await advanceSettlingWebCrypto(2_000 + WORK_MS);

        expect(origin.serverCopies()).toEqual([{ afterMs: expect.any(Number), recipientPeerIds: RECIPIENTS }]);
    });
});

/** The page's own dispatch and delivery registry over its real RTC and WebSocket queues; the others are played by the test. */
async function sendFromOrigin(
    kind: SendKind,
    prepare: (rtc: RtcOriginOverlayFixture) => void = () => {}
): Promise<Origin> {
    const registry = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        ...BROWSER_DELIVERY_RETENTION,
        cancel: () => {}
    });
    const settle = (settlement: ALDeliverySettlement) => registry.record(settlement);
    const ws = await openWebSocketQueue(settle);
    const rtc = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', ...RECIPIENTS], 4),
        nextHopPeerIds: RECIPIENTS,
        onSettlement: settle
    });
    prepare(rtc);
    const message = createRoomSend(kind);
    const sentAtMs = Date.now();
    const copies: ServerCopy[] = [];
    const socket = TestWebSocket.instances.at(-1)!;
    const send = socket.send.bind(socket);
    vi.spyOn(socket, 'send').mockImplementation((data) => {
        const frame = decodePersistedALMessage(String(data));
        if (frame.id.msgId === message.id.msgId) {
            const recipientPeerIds = frame.targets?.mode === 'multicast' ? frame.targets.recipientPeerIds : undefined;
            copies.push({ afterMs: Date.now() - sentAtMs, recipientPeerIds });
        }
        return send(data);
    });
    const handle = dispatchFromOrigin({ registry, ws, rtc, message });
    await advanceSettlingWebCrypto(100);
    return {
        rtc,
        message,
        handle,
        serverCopies: () => copies,
        confirmOverRtc: async (peerId) =>
            await acknowledgeAtOrigin(rtc.manager, {
                msgId: message.id.msgId,
                fromPeerId: peerId,
                logicalRecipientPeerId: peerId,
                status: 'delivered',
                key: ROOM_PUBLICATION_CRYPTO
            }),
        receiveServerReceipt: async (phase, confirmed) => {
            await ws.acceptIncomingMessage(createServerReceipt(message.id.msgId, phase, confirmed));
            await advanceSettlingWebCrypto(0);
        }
    };
}

async function openWebSocketQueue(settle: (settlement: ALDeliverySettlement) => void): Promise<WsQueueBoxClientService> {
    const socket = new JsonWebSocketClient('ws://server', createPassThroughTransportFaultPort());
    const connected = socket.connect();
    await Promise.resolve();
    TestWebSocket.instances.at(-1)!.open();
    await connected;
    const service = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        outbox: new InMemoryQueueBox(),
        socket,
        sessionId: 'a',
        serverPeerId: 'server',
        outboundStores: createDefaultInMemoryALOutboundRuntimeStores({ nowMs: Date.now, decodePrepared: decodeALOutboundTransportMessage }),
        outboundSettlements: settle
    });
    onTestFinished(() => service.close());
    return service;
}

function dispatchFromOrigin(
    { registry, ws, rtc, message }: {
        readonly registry: BrowserRallarDeliveryRegistry;
        readonly ws: WsQueueBoxClientService;
        readonly rtc: RtcOriginOverlayFixture;
        readonly message: ALMessage;
    }
): RallarMessageHandle {
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: 'a' },
        middleware: {
            wsTopicPolicy: { defaultFanout: 'live-only' },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: (sent) => ws.enqueueOutboxIfAbsent(sent),
                enqueueHandedOverIfAbsent: (sent) => ws.enqueueHandedOverIfAbsent(sent)
            },
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: (sent, gap) => rtc.manager.enqueueLegIfAbsent(sent, gap ?? 'hold'),
                handOverOutbox: (msgId) => rtc.manager.handOver(msgId)
            }
        }
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(registry, {
        deliverySettlements: feed,
        readMiddleware: () => context,
        readRtcCaptureReceipt: () => undefined
    }, () => context.session);
    sessionDeliveries.beginSession(context.session);
    feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const { activeSessions } = createOriginSnapshot(['a', ...RECIPIENTS], 4);
    // After the session began, which releases every delivery opened before it.
    const handle = registry.open({ message, carrier: 'rtc', readDeadlineEpochMs: Date.now });
    new BrowserRallarMessageDispatch({
        deliveries: registry,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readRoomSessions: () => activeSessions,
        readPublicationPermissions: () => undefined
    }).send({
        requestedConfiguration: undefined,
        rtcCapture: { status: 'unavailable', reason: 'absent' },
        context,
        carrier: 'rtc',
        message,
        canFallback: true,
        admittedCopy: false,
        payloadIssues: [],
        access: 'members',
        onStorageUnavailable: 'refuse',
        publication: undefined
    });
    return handle;
}

function createRoomSend(kind: SendKind): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'room.chat', resourceId: kind, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.message.v1',
        resource: { text: kind },
        options: {
            ack: 'all-logical-recipients',
            reliability: 'at-least-once',
            ttlMs: 30_000,
            qos: { durability: { algo: kind === 'stored' ? 'local-outbox' : 'volatile' } },
            ...(kind === 'hop-ordered' ? { orderingKey: 'chat', seq: 1 } : {})
        }
    });
}

function createServerReceipt(msgId: string, phase: ALReceiptPayload['phase'], confirmed: readonly string[]): ALMessage {
    const id = { v: 4 as const, msgId: `receipt-${phase}`, senderId: 'server', ts: Date.now(), traceId: `receipt-${phase}` };
    return newALServerControlMessage(id, {
        type: 'receipt',
        payload: {
            msgId,
            originPeerId: 'a',
            expectedRecipientPeerIds: ['c', 'd'],
            confirmedRecipientPeerIds: confirmed,
            outsideAudienceRecipientPeerIds: [],
            snapshotVersion: 4,
            phase,
            observedAtEpochMs: Date.now()
        }
    });
}
