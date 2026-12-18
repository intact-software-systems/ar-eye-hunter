import { createBrowserDeliveryCancel } from '@shared-web/browser/composition/browser-delivery-composition.ts';
import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import type { ApiMiddleware } from '@shared-web/browser/rallar-connection-facade.ts';
import { newALMulticastMessage, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALDeliveryCarrier } from '@shared/al-contracts/al-control-value-codec.ts';
import { ALOutboundStoreLane } from '@shared/alm/outbound/lane/al-outbound-store-lane.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { TestWebSocket } from '../../shared/websocket/test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

/** The dispatch, the registry with the composition's cancel route, and both real carriers of one connect. */
interface CancelDuringAdmissionFixture {
    readonly origin: RtcOriginOverlayFixture;
    readonly socket: TestWebSocket;
    send(message: ALMessage, carrier: ALDeliveryCarrier, canFallback: boolean): RallarMessageHandle;
}

/** A gate one store-lane commit waits at before it runs: the carrier's admission is in flight until it opens. */
interface HeldCommit {
    readonly reached: Promise<void>;
    release(): void;
}

const SESSION_ID = 'a';

describe('a cancel that lands while a carrier admits the send (queue item 40)', () => {
    it('writes a WS send to the socket when nothing cancels it, the control for the case below', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const message = createRoomCommand('ws-control');

        fixture.send(message, 'ws', false);

        await vi.waitFor(() => expect(readSocketMsgIds(fixture)).toContain(message.id.msgId));
    });

    it('writes no frame of a WS send cancelled while its WS admission commit was in flight', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const held = holdNextLaneCommit();
        const message = createRoomCommand('ws-cancel');
        const handle = fixture.send(message, 'ws', false);
        await held.reached;

        handle.cancel();
        expect(handle.lifecycle().state).toBe('cancelled');
        held.release();
        await drainCarrierWork();

        expect(readSocketMsgIds(fixture)).not.toContain(message.id.msgId);
        expect(handle.lifecycle().state).toBe('cancelled');
    });

    it('writes an RTC send to its next hops when nothing cancels it, the control for the case below', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const message = createRoomCommand('rtc-control');

        fixture.send(message, 'rtc', false);

        await vi.waitFor(() => expect(readNextHopMsgIds(fixture)).toContain(message.id.msgId));
    });

    it('writes no frame of an RTC send cancelled while its RTC admission commit was in flight', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const held = holdNextLaneCommit();
        const message = createRoomCommand('rtc-cancel');
        const handle = fixture.send(message, 'rtc', false);
        await held.reached;

        handle.cancel();
        expect(handle.lifecycle().state).toBe('cancelled');
        held.release();
        await drainCarrierWork();

        expect(readNextHopMsgIds(fixture)).not.toContain(message.id.msgId);
        expect(handle.lifecycle().state).toBe('cancelled');
    });

    it('writes no frame of an ordered WS send cancelled while it waited for its track behind an earlier admission', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const held = holdNextLaneCommit();
        const first = createRoomCommand('ws-track-first', 'chat');
        const second = createRoomCommand('ws-track-second', 'chat');
        fixture.send(first, 'ws', false);
        await held.reached;
        // The second leg is queued on the same track, so it reaches no carrier until the first leg's turn ends.
        const handle = fixture.send(second, 'ws', false);

        handle.cancel();
        held.release();
        await vi.waitFor(() => expect(readSocketMsgIds(fixture)).toContain(first.id.msgId));
        await drainCarrierWork();

        expect(readSocketMsgIds(fixture)).not.toContain(second.id.msgId);
        expect(handle.lifecycle().state).toBe('cancelled');
    });

    it('writes an rtc-with-ws-fallback send to the socket when its RTC gap hands it to WS and nothing cancels it, the control for the case below', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        fixture.origin.groups.delete('room');
        const message = createRoomCommand('fallback-control');

        fixture.send(message, 'rtc', true);

        await vi.waitFor(() => expect(readSocketMsgIds(fixture)).toContain(message.id.msgId));
    });

    it('writes no frame of an rtc-with-ws-fallback send cancelled while the WS admission its RTC gap handed it to was in flight', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        // No room snapshot is an RTC carrier gap: the leg answers no-route at once and the dispatch admits it on WS.
        fixture.origin.groups.delete('room');
        const held = holdNextLaneCommit();
        const message = createRoomCommand('fallback-cancel');
        const handle = fixture.send(message, 'rtc', true);
        await held.reached;

        handle.cancel();
        expect(handle.lifecycle().state).toBe('cancelled');
        held.release();
        await drainCarrierWork();

        expect(readSocketMsgIds(fixture)).not.toContain(message.id.msgId);
        expect(readNextHopMsgIds(fixture)).not.toContain(message.id.msgId);
        expect(handle.lifecycle().state).toBe('cancelled');
    });
});

async function openCancelDuringAdmissionFixture(): Promise<CancelDuringAdmissionFixture> {
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot([SESSION_ID, 'b', 'c'], 4),
        nextHopPeerIds: ['b', 'c']
    });
    const { ws, socket } = await openWsClient();
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: SESSION_ID, clientId: SESSION_ID },
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: (message, carrierGap) => origin.manager.enqueueLegIfAbsent(message, carrierGap),
                cancelOutbox: (msgId, traceId) => origin.manager.cancel(msgId, traceId)
            },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: (message) => ws.enqueueOutboxIfAbsent(message),
                enqueueHandedOverIfAbsent: (message) => ws.enqueueHandedOverIfAbsent(message),
                cancelOutbox: (msgId, traceId) => ws.cancelOutbox(msgId, traceId)
            }
        }
    });
    const publicationStages = new BrowserPublicationStages();
    const deliveries = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        retainTerminalMs: 60_000,
        maxEntries: 512,
        cancel: createBrowserDeliveryCancel({ publicationStages, readMiddleware: () => context })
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
        publicationStages,
        readPublicationPermissions: () => undefined
    });
    return {
        origin,
        socket,
        send: (message, carrier, canFallback) => {
            const handle = deliveries.open({ message, carrier, readDeadlineEpochMs: Date.now });
            dispatch.send(toDelivery(context, message, carrier, canFallback));
            return handle;
        }
    };
}

function toDelivery(
    context: ApiMiddleware,
    message: ALMessage,
    carrier: ALDeliveryCarrier,
    canFallback: boolean
): BrowserRallarMessageDispatch.Delivery {
    return {
        requestedConfiguration: undefined,
        rtcCapture: { status: 'unavailable', reason: 'absent' },
        context,
        carrier,
        message,
        canFallback,
        admittedCopy: false,
        payloadIssues: [],
        access: 'members',
        onStorageUnavailable: 'refuse',
        publication: undefined
    };
}

/** The session's WS client on an open test socket, as a connect builds it. */
async function openWsClient() {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const socket = new JsonWebSocketClient(() => 'ws://cancel-during-admission-test', createPassThroughTransportFaultPort());
    const ws = createDefaultWsQueueBoxClientService({
        qosProvider: {},
        socket,
        sessionId: SESSION_ID,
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
    return { ws, socket: native };
}

/** Holds the next store-lane commit of either carrier until released; later commits run as they are. */
function holdNextLaneCommit(): HeldCommit {
    let reach: () => void = () => undefined;
    let release: () => void = () => undefined;
    const reached = new Promise<void>((resolve) => {
        reach = resolve;
    });
    const released = new Promise<void>((resolve) => {
        release = resolve;
    });
    const commitAll = ALOutboundStoreLane.prototype.commitAll;
    const spy = vi.spyOn(ALOutboundStoreLane.prototype, 'commitAll').mockImplementationOnce(async function (
        this: ALOutboundStoreLane<unknown>,
        dispatches
    ) {
        reach();
        await released;
        return await commitAll.call(this, dispatches);
    });
    onTestFinished(() => spy.mockRestore());
    return { reached, release };
}

/** Lets the carriers' work loops claim and run whatever the released admission committed. */
async function drainCarrierWork(): Promise<void> {
    for (let turn = 0; turn < 20; turn += 1) {
        await new Promise((resolve) => setTimeout(resolve, 5));
    }
}

function readSocketMsgIds(fixture: CancelDuringAdmissionFixture): readonly string[] {
    return fixture.socket.sent.flatMap((frame) => {
        const parsed = JSON.parse(frame) as { id?: { msgId?: string; }; resource?: string; };
        const msgId = parsed.id?.msgId ?? readResourceMsgId(parsed.resource);
        return msgId === undefined ? [] : [msgId];
    });
}

function readResourceMsgId(resource: string | undefined): string | undefined {
    return resource === undefined ? undefined : (JSON.parse(resource) as { id?: { msgId?: string; }; }).id?.msgId;
}

function readNextHopMsgIds(fixture: CancelDuringAdmissionFixture): readonly string[] {
    return ['b', 'c'].flatMap((peerId) => fixture.origin.channels[peerId]?.sent.map((sent) => sent.id.msgId) ?? []);
}

/** A volatile room command: a durable send cancelled in flight is pinned at the runtime (`al-outbound-cancel-stored-end`). */
function createRoomCommand(resourceId: string, orderingKey?: string): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: SESSION_ID,
        route: { topicId: 'room.command', resourceId, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'room.command.v1',
        resource: { action: 'ready' },
        options: {
            reliability: 'at-least-once',
            ack: 'receiver',
            ttlMs: 30_000,
            orderingKey,
            qos: { durability: { algo: 'volatile' } }
        }
    });
}
