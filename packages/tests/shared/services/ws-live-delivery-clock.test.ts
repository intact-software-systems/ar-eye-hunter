import { Temporal } from '@js-temporal/polyfill';
import {
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { AL_WS_SERVER_CAPABILITIES, toALCarrierQosInputProvider } from '@shared/al-contracts/al-carrier-capabilities.ts';
import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import { ALInboundParkLosses } from '@shared/alm/inbound/lane/al-inbound-park-losses.ts';
import {
    createDefaultALOutboundDequeueResilience,
    createDefaultALOutboundRuntimeResources
} from '@shared/alm/outbound/create-default-al-outbound-runtime-resources.ts';
import { createInMemoryALReceiptRecordStores } from '@shared/alm/receipt-record/al-receipt-record-stores.ts';
import { EnqueuedType } from '@shared/api/api-config.ts';
import { Either } from '@shared/resilience/Either.ts';
import { createDefaultBackgroundTimers } from '@shared/resilience/timers.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { createDefaultWsQueueBoxServerCapacityCounts } from '@shared/services/ws-queue-box-server/capacity/ws-queue-box-server-capacity-counts.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import { WsQueueBoxServerDeliveryReporting } from '@shared/services/ws-queue-box-server/ws-queue-box-server-delivery-reporting.ts';
import { WsQueueBoxServerLiveDelivery } from '@shared/services/ws-queue-box-server/ws-queue-box-server-live-delivery.ts';
import { WsQueueBoxServerReceiptLosses } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-losses.ts';
import { WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { WsQueueBoxServerTargetResolution } from '@shared/services/ws-queue-box-server/ws-queue-box-server-target-resolution.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { attachTestWebSocket } from '../websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../websocket/test-web-socket.ts';

const SCOPE = { applicationId: 'app', workspaceId: 'workspace' };

interface LiveClockFixture {
    readonly socket: JsonWebSocketServer;
    readonly first: TestWebSocket;
    readonly second: TestWebSocket;
    readonly clock: LiveTestClock;
}

it('uses the service clock for live admission and rechecks message expiry before each recipient', () => {
    const fixture = createClockFixture();
    const service = createClockService(fixture);
    const send = fixture.first.send.bind(fixture.first);
    vi.spyOn(fixture.first, 'send').mockImplementation((data) => {
        const written = send(data);
        fixture.clock.epochMs = 2000;
        return written;
    });
    onTestFinished(() => {
        vi.restoreAllMocks();
    });

    const result = service.sendToTargetsWithResult({ message: createMessage(2000), sentPositions: null, inboundScope: SCOPE });

    expect(result).toMatchObject({ status: 'expired', sentCount: 1, failedCount: 0 });
    expect(fixture.first.sent).toHaveLength(1);
    expect(fixture.second.sent).toEqual([]);
});

it('uses a fresh service-clock observation for authenticated lease expiry after encoding', () => {
    const fixture = createClockFixture();
    const service = createClockService(fixture);
    const encode = fixture.socket.encode.bind(fixture.socket);
    vi.spyOn(fixture.socket, 'encode').mockImplementation((message) => {
        const encoded = encode(message);
        fixture.clock.epochMs = 2000;
        return encoded;
    });
    onTestFinished(() => {
        vi.restoreAllMocks();
    });

    const result = service.sendToTargetsWithResult({ message: createMessage(3000), sentPositions: null, inboundScope: SCOPE });

    expect(result).toMatchObject({ status: 'no-recipients', sentCount: 0, failedCount: 0 });
    expect(fixture.first.sent).toEqual([]);
    expect(fixture.second.sent).toEqual([]);
});

it('uses the injected clock for resolved-peer delivery and rejects the exact expiry boundary', () => {
    const fixture = createClockFixture();
    const live = new WsQueueBoxServerLiveDelivery({
        socket: fixture.socket,
        clock: fixture.clock,
        targetResolution: new WsQueueBoxServerTargetResolution({ socket: fixture.socket, targetResolver: { requiresFrozenAudience: () => false } }),
        deliveryReporting: new WsQueueBoxServerDeliveryReporting({}),
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: 2000 })
    });
    const input = { peerId: 'first', message: createMessage(2000), inboundScope: SCOPE };

    expect(live.sendToResolvedPeer(input)).toBe(1);
    fixture.clock.epochMs = 2000;
    expect(live.sendToResolvedPeer(input)).toBe(0);
    expect(fixture.first.sent).toHaveLength(1);
});

it.each([
    { nowMs: 60_999, sentCount: 1, status: 'sent-live' },
    { nowMs: 61_000, sentCount: 0, status: 'expired' }
])('judges a fresh-until live send that names no staleness at the default staleness at $nowMs', ({ nowMs, sentCount, status }) => {
    const fixture = createClockFixture();
    const live = createLeasedLiveDelivery(fixture);
    fixture.clock.epochMs = nowMs;

    expect(live.sendToTargetsWithResult({ message: createFreshUntilMessage(), sentPositions: null, inboundScope: SCOPE }))
        .toMatchObject({ status, sentCount });
});

it.each([
    { nowMs: 60_999, sentCount: 1 },
    { nowMs: 61_000, sentCount: 0 }
])('judges a fresh-until resolved-peer send that names no staleness at the default staleness at $nowMs', ({ nowMs, sentCount }) => {
    const fixture = createClockFixture();
    const live = createLeasedLiveDelivery(fixture);
    fixture.clock.epochMs = nowMs;

    expect(live.sendToResolvedPeer({ peerId: 'first', message: createFreshUntilMessage(), inboundScope: SCOPE })).toBe(sentCount);
    expect(fixture.first.sent).toHaveLength(sentCount);
});

// Pins a live send that can say neither which connection it wrote nor what the native call did.
it('answers each connection a live send wrote, with the native call it returned', () => {
    const fixture = createClockFixture();
    const live = new WsQueueBoxServerLiveDelivery({
        socket: fixture.socket,
        clock: fixture.clock,
        targetResolution: new WsQueueBoxServerTargetResolution({
            socket: fixture.socket,
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolvePeerRecipients: () => [{ peerId: 'first', connectionId: 'first' }, { peerId: 'first', connectionId: 'second' }]
            }
        }),
        deliveryReporting: new WsQueueBoxServerDeliveryReporting({}),
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: 2000 })
    });
    vi.spyOn(fixture.second, 'send').mockImplementation(() => {
        throw new Error('socket closing');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => {
        vi.restoreAllMocks();
    });

    expect(live.sendToResolvedPeerWithEvidence({ peerId: 'first', message: createMessage(2000), inboundScope: SCOPE })).toEqual({
        sentCount: 1,
        writes: [
            { connectionId: 'first', nativeCall: 'returned', written: true },
            { connectionId: 'second', nativeCall: 'invoked', written: false }
        ]
    });
    expect(fixture.first.sent).toHaveLength(1);
});

class LiveTestClock {
    epochMs = 1000;

    nowMs(): number {
        return this.epochMs;
    }
}

function createClockFixture(): LiveClockFixture {
    const socket = new JsonWebSocketServer();
    const first = new TestWebSocket('ws://first');
    const second = new TestWebSocket('ws://second');
    first.open();
    second.open();
    attachTestWebSocket(socket, new ConnectionContext({ id: 'first', socket: first }));
    attachTestWebSocket(socket, new ConnectionContext({ id: 'second', socket: second }));
    return { socket, first, second, clock: new LiveTestClock() };
}

function createClockService(fixture: LiveClockFixture): WsQueueBoxServerService {
    const service = new WsQueueBoxServerService({
        creationNow: Temporal.Now.instant,
        keepsVolatileMessageInMemory: undefined,
        receiptObserver: undefined,
        dequeueTiming: undefined,
        socket: fixture.socket,
        name: 'server',
        qosProvider: toALCarrierQosInputProvider(AL_WS_SERVER_CAPABILITIES, undefined),
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerRecipients: () => [
                { peerId: 'first', connectionId: 'first' },
                { peerId: 'first', connectionId: 'second' }
            ]
        },
        readProducerProvenance: undefined,
        capturedRecipientEligibilityFilters: undefined,
        clusterPublisher: undefined,
        timers: createDefaultBackgroundTimers(),
        inboundRuntime: createDefaultALInboundRuntimeResources({
            selfPeerId: 'server',
            nowMs: () => fixture.clock.nowMs(),
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, EnqueuedType.WS_INBOX, Temporal.Now.instant())
        }),
        outboundRuntime: createDefaultALOutboundRuntimeResources({
            decodePrepared: decodeWsQueueBoxServerPreparedMessage,
            nowMs: () => fixture.clock.nowMs()
        }),
        receiptRecordStores: createInMemoryALReceiptRecordStores('server', () => fixture.clock.nowMs()),
        receiptLosses: new WsQueueBoxServerReceiptLosses(),
        capacityCounts: createDefaultWsQueueBoxServerCapacityCounts(),
        isExemptSignal: () => false,
        parkLosses: new ALInboundParkLosses(),
        dequeueResilience: createDefaultALOutboundDequeueResilience(),
        outboundDiagnostics: undefined,
        outboundSettlements: undefined,
        inboundDiagnostics: undefined,
        outboundDeliveryOutcome: undefined,
        deliveryDiagnostics: undefined,
        authorizeInboundMessage: Either.ofRight,
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: 2000 }),
        forwardsRoomScopedMessages: false
    });
    onTestFinished(() => service.dispose());
    return service;
}

function createLeasedLiveDelivery(fixture: LiveClockFixture): WsQueueBoxServerLiveDelivery {
    return new WsQueueBoxServerLiveDelivery({
        socket: fixture.socket,
        clock: fixture.clock,
        targetResolution: new WsQueueBoxServerTargetResolution({
            socket: fixture.socket,
            targetResolver: {
                requiresFrozenAudience: () => false,
                resolvePeerRecipients: () => [{ peerId: 'first', connectionId: 'first' }]
            }
        }),
        deliveryReporting: new WsQueueBoxServerDeliveryReporting({}),
        readAuthenticatedConnectionScope: () => ({ scope: SCOPE, expiresAtEpochMs: Number.MAX_SAFE_INTEGER })
    });
}

/** Created at 1000 with no deadline of its own: the default 60 s staleness ends it at 61000. */
function createFreshUntilMessage(): ALMessage {
    const { constraints: _constraints, ...message } = createMessage(0);
    return { ...message, qos: { expiry: { algo: 'fresh-until' } } };
}

function createMessage(expiresAtMs: number): ALMessage {
    return {
        id: { v: 4, msgId: 'clock-message', senderId: 'server', ts: 1000, traceId: 'trace-ws-live-delivery-clock' },
        route: { topicId: 'app.message', contextId: 'direct', resourceId: 'clock' },
        payload: { typeId: 'message.v1', contentType: 'application/json', resource: '{}' },
        targets: { mode: 'unicast', toPeerId: 'first' },
        constraints: { expiresAtMs }
    };
}
