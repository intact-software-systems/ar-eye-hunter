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
import type { ALOutboundRuntimeDiagnosticsEvent } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import { ALOutboundStoreLane } from '@shared/alm/outbound/lane/al-outbound-store-lane.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { createDefaultWsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { decodeSentALMessage } from '../../shared/al-contracts/wire-form/decode-sent-al-message.ts';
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
    /** Holds the first store-lane commit that carries the message; every other commit of either carrier runs as it is. */
    hold(message: ALMessage): HeldCommit;
}

/** The one store-lane commit of a message, held before it runs: the carrier's admission is in flight until it opens. */
interface HeldCommit {
    /** Resolves when the commit reaches the hold, with the carriers then admitting the message. */
    readonly reached: Promise<readonly ALDeliveryCarrier[]>;
    release(): void;
    /** Resolves once a work batch of the admitting carrier, reported after the commit landed, has settled a send of the message. */
    drained(): Promise<void>;
}

/** What the commit holds read: the carriers admitting a message now, and each carrier's outbound diagnostics. */
interface CommitHoldsInput {
    readonly admissions: CarrierAdmissions;
    readOutboundDiagnostics(carrier: ALDeliveryCarrier): readonly ALOutboundRuntimeDiagnosticsEvent[];
}

/** Where the admitting carrier's diagnostics stood when the held commit returned. */
interface CommitLanding {
    readonly diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[];
    readonly landedAt: number;
}

/** The carriers whose admission of each message has started and not yet answered. */
class CarrierAdmissions {
    private readonly admitting = new Map<string, readonly ALDeliveryCarrier[]>();

    async track<T>(carrier: ALDeliveryCarrier, message: ALMessage, admit: () => Promise<T>): Promise<T> {
        const msgId = message.id.msgId;
        this.admitting.set(msgId, [...this.read(msgId), carrier]);
        try {
            return await admit();
        }
        finally {
            this.admitting.set(msgId, this.read(msgId).filter((each) => each !== carrier));
        }
    }

    read(msgId: string): readonly ALDeliveryCarrier[] {
        return this.admitting.get(msgId) ?? [];
    }
}

const SESSION_ID = 'a';

/*
 * Queue item 40 asked whether a cancel that lands while a send is still inside a carrier's admission, or still
 * waits for its ordered track, can let a frame leave. The runtime pin (`al-outbound-cancel-stored-end.test.ts`,
 * "ends a message whose admission was still in flight when the cancel landed") covers a durable runtime driven
 * directly, and the publication pin (`publication/browser-live-cancel.test.ts`, "cancels a value its opportunity
 * selected at the carriers only") covers a stubbed carrier. This file adds the real browser dispatch over both
 * real carriers, a volatile send, the wire frames themselves, an ordered track, and the RTC-to-WS fallback.
 *
 * Each case holds exactly the commit of its own message, and asserts which carrier's admission it held. A
 * negative assertion runs once a work batch of that carrier, reported after the commit landed, has settled a send
 * row of that same message: each control holds and releases the same commit without a cancel and finds its frame
 * on the wire by then.
 */
describe('a cancel that lands while a send is admitted to its carrier or waits for its track (queue item 40)', () => {
    it('writes a WS send to the socket by the time its admission has drained when nothing cancels it, the control for the case below', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const message = createRoomCommand('ws-control');
        const held = fixture.hold(message);

        fixture.send(message, 'ws', false);
        expect(await held.reached).toEqual(['ws']);
        held.release();
        await held.drained();

        expect(readSocketMsgIds(fixture)).toContain(message.id.msgId);
    });

    it('writes no frame of a WS send cancelled while its WS admission commit was in flight', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const message = createRoomCommand('ws-cancel');
        const held = fixture.hold(message);
        const handle = fixture.send(message, 'ws', false);
        expect(await held.reached).toEqual(['ws']);

        handle.cancel();
        expect(handle.lifecycle().state).toBe('cancelled');
        held.release();
        await held.drained();

        expect(readSocketMsgIds(fixture)).not.toContain(message.id.msgId);
        expect(handle.lifecycle().state).toBe('cancelled');
    });

    it('writes an RTC send to its next hops by the time its admission has drained when nothing cancels it, the control for the case below', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const message = createRoomCommand('rtc-control');
        const held = fixture.hold(message);

        fixture.send(message, 'rtc', false);
        expect(await held.reached).toEqual(['rtc']);
        held.release();
        await held.drained();

        expect(readNextHopMsgIds(fixture)).toContain(message.id.msgId);
    });

    it('writes no frame of an RTC send cancelled while its RTC admission commit was in flight', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const message = createRoomCommand('rtc-cancel');
        const held = fixture.hold(message);
        const handle = fixture.send(message, 'rtc', false);
        expect(await held.reached).toEqual(['rtc']);

        handle.cancel();
        expect(handle.lifecycle().state).toBe('cancelled');
        held.release();
        await held.drained();

        expect(readNextHopMsgIds(fixture)).not.toContain(message.id.msgId);
        expect(handle.lifecycle().state).toBe('cancelled');
    });

    it('writes both ordered WS sends of one track by the time the later admission has drained when nothing cancels it, the control for the case below', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const first = createRoomCommand('ws-track-first', 'chat');
        const second = createRoomCommand('ws-track-second', 'chat');
        const heldFirst = fixture.hold(first);
        const heldSecond = fixture.hold(second);
        fixture.send(first, 'ws', false);
        expect(await heldFirst.reached).toEqual(['ws']);
        fixture.send(second, 'ws', false);

        heldFirst.release();
        expect(await heldSecond.reached).toEqual(['ws']);
        heldSecond.release();
        await heldSecond.drained();

        expect(readSocketMsgIds(fixture)).toEqual(expect.arrayContaining([first.id.msgId, second.id.msgId]));
    });

    it('writes no frame of an ordered WS send cancelled while it waited for its track turn behind an earlier admission', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        const first = createRoomCommand('ws-track-first', 'chat');
        const second = createRoomCommand('ws-track-second', 'chat');
        const heldFirst = fixture.hold(first);
        const heldSecond = fixture.hold(second);
        fixture.send(first, 'ws', false);
        expect(await heldFirst.reached).toEqual(['ws']);
        // The second leg is queued on the same track: it reaches its WS admission only once the first leg's turn ends.
        const handle = fixture.send(second, 'ws', false);

        handle.cancel();
        heldFirst.release();
        expect(await heldSecond.reached).toEqual(['ws']);
        heldSecond.release();
        await heldSecond.drained();

        expect(readSocketMsgIds(fixture)).toContain(first.id.msgId);
        expect(readSocketMsgIds(fixture)).not.toContain(second.id.msgId);
        expect(handle.lifecycle().state).toBe('cancelled');
    });

    it('writes an rtc-with-ws-fallback send to the socket by the time its WS admission has drained when its RTC gap hands it to WS and nothing cancels it, the control for the case below', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        fixture.origin.groups.delete('room');
        const message = createRoomCommand('fallback-control');
        const held = fixture.hold(message);

        fixture.send(message, 'rtc', true);
        expect(await held.reached).toEqual(['ws']);
        held.release();
        await held.drained();

        expect(readSocketMsgIds(fixture)).toContain(message.id.msgId);
    });

    it('writes no frame of an rtc-with-ws-fallback send cancelled while the WS admission its RTC gap handed it to was in flight', async () => {
        const fixture = await openCancelDuringAdmissionFixture();
        // No room snapshot is an RTC carrier gap: the leg answers no-route without a commit and the dispatch admits it on WS.
        fixture.origin.groups.delete('room');
        const message = createRoomCommand('fallback-cancel');
        const held = fixture.hold(message);
        const handle = fixture.send(message, 'rtc', true);
        expect(await held.reached).toEqual(['ws']);

        handle.cancel();
        expect(handle.lifecycle().state).toBe('cancelled');
        held.release();
        await held.drained();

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
    const wsDiagnostics: ALOutboundRuntimeDiagnosticsEvent[] = [];
    const { ws, socket } = await openWsClient(wsDiagnostics);
    const admissions = new CarrierAdmissions();
    const context = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: SESSION_ID, clientId: SESSION_ID },
        middleware: {
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: (message, carrierGap) => admissions.track('rtc', message, () => origin.manager.enqueueLegIfAbsent(message, carrierGap)),
                cancelOutbox: (msgId, traceId) => origin.manager.cancel(msgId, traceId)
            },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: (message) => admissions.track('ws', message, () => ws.enqueueOutboxIfAbsent(message)),
                enqueueHandedOverIfAbsent: (message) => admissions.track('ws', message, () => ws.enqueueHandedOverIfAbsent(message)),
                cancelOutbox: (msgId, traceId) => ws.cancelOutbox(msgId, traceId)
            }
        }
    });
    const { deliveries, dispatch } = createBrowserDispatch(context);
    return {
        origin,
        socket,
        send: (message, carrier, canFallback) => {
            const handle = deliveries.open({ message, carrier, readDeadlineEpochMs: Date.now });
            dispatch.send(toDelivery(context, message, carrier, canFallback));
            return handle;
        },
        hold: createCommitHolds({
            admissions,
            readOutboundDiagnostics: (carrier) => carrier === 'ws' ? wsDiagnostics : origin.diagnostics
        })
    };
}

/** The registry with the composition's cancel route and the dispatch over it, on one begun session. */
function createBrowserDispatch(context: ApiMiddleware) {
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
        readRoomSessions: () => [],
        readPublicationPermissions: () => undefined
    });
    return { deliveries, dispatch };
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
async function openWsClient(outboundDiagnostics: ALOutboundRuntimeDiagnosticsEvent[]) {
    vi.stubGlobal('WebSocket', TestWebSocket);
    const socket = new JsonWebSocketClient(() => 'ws://cancel-during-admission-test', createPassThroughTransportFaultPort());
    const ws = createDefaultWsQueueBoxClientService({
        onOrderingSkip: () => {},
        qosProvider: {},
        socket,
        sessionId: SESSION_ID,
        serverPeerId: 'server',
        outbox: new InMemoryQueueBox(),
        outboundDiagnostics: (event) => outboundDiagnostics.push(event)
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

/**
 * One spy over every store-lane commit of both carriers: a commit that carries a held message waits for that
 * hold's release, once; every other commit runs as it is.
 */
function createCommitHolds(input: CommitHoldsInput): (message: ALMessage) => HeldCommit {
    const pending = new Map<string, (runCommit: () => Promise<void>) => Promise<void>>();
    const commitAll = ALOutboundStoreLane.prototype.commitAll;
    const spy = vi.spyOn(ALOutboundStoreLane.prototype, 'commitAll').mockImplementation(async function (
        this: typeof ALOutboundStoreLane.prototype,
        dispatches
    ) {
        const heldMsgId = dispatches.map((dispatch) => dispatch.msg.id.msgId).find((msgId) => pending.has(msgId));
        const runHeld = heldMsgId === undefined ? undefined : pending.get(heldMsgId);
        if (heldMsgId === undefined || runHeld === undefined) {
            return await commitAll.call(this, dispatches);
        }
        pending.delete(heldMsgId);
        let computed: Awaited<ReturnType<typeof commitAll>> = [];
        await runHeld(async () => {
            computed = await commitAll.call(this, dispatches);
        });
        return computed;
    });
    onTestFinished(() => spy.mockRestore());
    return (message) => {
        const hold = createHeldCommit(input, message.id.msgId);
        pending.set(message.id.msgId, hold.run);
        return hold.held;
    };
}

function createHeldCommit(input: CommitHoldsInput, msgId: string) {
    const reached = Promise.withResolvers<readonly ALDeliveryCarrier[]>();
    const released = Promise.withResolvers<void>();
    const landed = Promise.withResolvers<CommitLanding>();
    const run = async (runCommit: () => Promise<void>): Promise<void> => {
        const carriers = input.admissions.read(msgId);
        reached.resolve(carriers);
        await released.promise;
        try {
            await runCommit();
        }
        finally {
            const diagnostics = input.readOutboundDiagnostics(carriers[0]!);
            landed.resolve({ diagnostics, landedAt: diagnostics.length });
        }
    };
    const drained = async (): Promise<void> => {
        const { diagnostics, landedAt } = await landed.promise;
        await vi.waitFor(() => expect(hasSettledSendSince(diagnostics, landedAt, msgId)).toBe(true));
    };
    const held: HeldCommit = { reached: reached.promise, release: () => released.resolve(), drained };
    return { held, run };
}

/**
 * Whether a work batch reported after `from` settled a send of the message: a send's effect id begins with its
 * msgId (`toALOutboundAttemptSends`), so another message's batch on the same carrier, such as the earlier one of an
 * ordered track, does not count. A cancelled send's row is still claimed, and settles as ended.
 */
function hasSettledSendSince(
    diagnostics: readonly ALOutboundRuntimeDiagnosticsEvent[],
    from: number,
    msgId: string
): boolean {
    const sendPrefix = `send:${encodeURIComponent(msgId)}:`;
    return diagnostics.slice(from).some((event) =>
        event.kind === 'effect-drain' &&
        event.claims.some((claim) => claim.payloadKind === 'send-prepared' && claim.effectId.startsWith(sendPrefix))
    );
}

function readSocketMsgIds(fixture: CancelDuringAdmissionFixture): readonly string[] {
    return fixture.socket.sent.flatMap((frame) => {
        const parsed = decodeSentALMessage(frame) as { id?: { msgId?: string; }; resource?: string; };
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
