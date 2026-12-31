import { Temporal } from '@js-temporal/polyfill';
import { WsGrantedTopicSet } from '@shared-server/rallar-system/websocket/room-publication/ws-granted-topic-set.ts';
import {
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi
} from 'vitest';

import { RallarServerWsRouter } from '@shared-server/rallar-system/websocket/router/rallar-server-ws-router.ts';
import { createGroupRoomWsAuthorizer } from '@shared-server/rallar-system/websocket/ws-topic-room-authorizer.ts';
import { BROWSER_DELIVERY_RETENTION } from '@shared-web/browser/composition/browser-delivery-composition.ts';
import { BrowserDeliverySettlements } from '@shared-web/browser/connection/browser-delivery-settlements.ts';
import { BrowserRallarDeliveryRegistry } from '@shared-web/browser/messages/browser-rallar-delivery-registry.ts';
import { BrowserRallarMessageDispatch } from '@shared-web/browser/messages/browser-rallar-message-dispatch.ts';
import { BrowserSessionDeliveries } from '@shared-web/browser/messages/browser-session-deliveries.ts';
import { BrowserPublicationStages } from '@shared-web/browser/messages/publication/browser-publication-stages.ts';
import type { RallarMessageHandle } from '@shared-web/browser/messages/rallar-message-contracts.ts';
import {
    newALMulticastMessage,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { AL_CONTROL_ACK_TYPE_ID, AL_CONTROL_RECEIPT_TYPE_ID } from '@shared/al-contracts/al-control-type-ids.ts';
import { decodeALAckPayload, decodeALReceiptPayload } from '@shared/al-contracts/al-control-value-codec.ts';
import type { ALReceiptPayload } from '@shared/al-contracts/al-control.ts';
import { decodePersistedALMessage } from '@shared/al-contracts/al-message-persistence-validation.ts';
import { planALMessageHandling } from '@shared/al-contracts/al-policy.ts';
import { toALOriginUnstatedMessage } from '@shared/al-contracts/al-runtime.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores, createVolatileALInboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { normalizeALRuntimeStoreRetention } from '@shared/alm/ALStoreRetention.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { createALInboundAdmissionStore } from '@shared/alm/inbound/al-inbound-admission-store.ts';
import { ALInboundMessageRuntime, type ALInboundRuntimeStores } from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import { createDefaultALInboundRuntimeResources } from '@shared/alm/inbound/create-default-al-inbound-runtime-resources.ts';
import type { ALInboundReceiptProofs } from '@shared/alm/inbound/receipt-proof/sign-al-inbound-receipt-controls.ts';
import type { ALOutboundRuntimeStores } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { RtcPublicationProofVerifier } from '@shared/multicast/publication/rtc-publication-proof-verifier.ts';
import { RtcReceiptProofSigner } from '@shared/multicast/receipt-proof/rtc-receipt-proof-signer.ts';
import { computeRtcRoomSnapshotAdmission, toRtcRoomSnapshotHandlingPlan } from '@shared/multicast/room-authority/rtc-room-snapshot-admission.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { createDefaultTimers } from '@shared/resilience/timers.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { QueueBoxUtilities } from '@shared/services/queue-box-utilities.ts';
import { createDefaultWsQueueBoxClientService, type WsQueueBoxClientService } from '@shared/services/ws-queue-box-client-service.ts';
import type { WsQueueBoxServerReceiptObservation } from '@shared/services/ws-queue-box-server/ws-queue-box-server-receipt-observation.ts';
import { createDefaultWsQueueBoxServerService, type WsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { toPublicationVerificationCrypto } from '@shared/signature/publication-crypto.ts';
import { createPassThroughTransportFaultPort } from '@shared/transport-faults/transport-fault-port.ts';
import { JsonWebSocketClient } from '@shared/websocket/json-web-socket-client.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import { NO_FAST_MESSAGES } from '@shared-test/shared-server/no-fast-messages.ts';
import { AL_GAP_NACK_RELAY_HOP_LIMIT } from '@shared/al-contracts/al-message-resource-limits.ts';
import { AL_SESSION_NO_APP_HAND_OVERS } from '@shared/alm/inbound/session-conversation/al-session-app-hand-overs.ts';
import { advanceSettlingWebCrypto, advanceUntil } from '../../shared/advance-until.ts';
import {
    toSlowlySignedReceiptProofs
} from '../../shared/alm/inbound-runtime-test-fixture.ts';
import { createSharedHeadCarrierStores } from '../../shared/alm/outbound-runtime-test-fixture.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    toOriginDirectedSnapshot,
    type RtcOriginOverlayFixture
} from '../../shared/multicast/rtc-origin-overlay-fixture.ts';
import { openConnectingWebSocket, SimulatedWebSocket } from '../../shared/native-websocket-fixture.ts';
import { createLeavingSessions } from '../../shared/services/ws-queue-box-server-receipt-fixture.ts';
import { ROOM_PUBLICATION_CRYPTO } from '../../shared/signature/publication-crypto-fixtures.ts';
import { attachTestWebSocket } from '../../shared/websocket/attach-test-web-socket.ts';
import { createDefaultApiMiddlewareTestDouble } from '../api-middleware-test-double.ts';

interface ReceiptLoopPeer {
    readonly ws: WsQueueBoxClientService;
    readonly socket: SimulatedWebSocket;
    readonly engine: InboxOutboxEngine;
    readonly inboundStores: ALInboundRuntimeStores;
    readonly outboundStores: ALOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly settlements: readonly ALDeliverySettlement[];
    readonly firstSubmission: Promise<void>;
    /** Each ordering skip a lane told, as `<lane> <told|dropped> <reason> <from>-<through>`: a lane with no app port drops it. */
    readonly skips: string[];
}

interface ReceiptLoopReceiver extends ReceiptLoopPeer {
    readonly rtc: ALInboundMessageRuntime;
    readonly rtcControls: readonly ALMessage[];
    readonly delivered: readonly string[];
    readonly businessDelivery: Promise<void>;
}

interface ReceiptLoopExpectation {
    readonly mode: 'receiver' | 'leader';
    readonly expectedRecipientPeerIds: readonly ('b' | 'c')[];
    readonly initialConfirmedPeerIds: readonly ('b' | 'c')[];
    /** Whom the WS copy names: the expected recipients that had not confirmed to the origin when its RTC leg ended. */
    readonly handedOverPeerIds: readonly ('b' | 'c')[];
    readonly delivered: Readonly<Record<'b' | 'c', readonly string[]>>;
    /** What the server does with a room topic's copy; absent, it sends it live. */
    readonly fanout?: 'outbox';
    /** The fan-out of the policy the page read when it connected; absent, the server's own. */
    readonly readFanout?: 'live-only';
    /** A page that closes once it has admitted and confirmed the message, before its application is handed it. */
    readonly closesBeforeDelivery?: 'b';
    /** The sequence the message takes on the origin's ordered track; absent, the message is unordered. */
    readonly orderedSeq?: number;
    /** The origin's carriers share the session's ordering heads, as in a browser; absent, each keeps its own. */
    readonly sharesOrderingHeads?: true;
    /** Who is in the room when the loop starts; absent, everybody. */
    readonly startsWith?: readonly string[];
}

const RECEIVER_EXPECTATION: ReceiptLoopExpectation = {
    mode: 'receiver',
    expectedRecipientPeerIds: ['b', 'c'],
    initialConfirmedPeerIds: ['b'],
    handedOverPeerIds: ['c'],
    delivered: { b: ['{"start":true}'], c: ['{"start":true}'] }
};

const LEADER_EXPECTATION: ReceiptLoopExpectation = {
    mode: 'leader',
    expectedRecipientPeerIds: ['c'],
    initialConfirmedPeerIds: [],
    handedOverPeerIds: ['c'],
    delivered: { b: [], c: ['{"start":true}'] }
};

const ORDERED_TRACK_KEY = 'director-track';

/** The leader receipt of a message at seq 3 on the origin's ordered track, whose seq 2 the receiver has not seen. */
const LEADER_BUFFERED_EXPECTATION: ReceiptLoopExpectation = {
    ...LEADER_EXPECTATION,
    delivered: { b: [], c: ['{"beforeStart":1}'] },
    orderedSeq: 3
};

const LEADER_GIVEN_UP_EXPECTATION: ReceiptLoopExpectation = {
    ...LEADER_BUFFERED_EXPECTATION,
    delivered: { b: [], c: ['{"beforeStart":1}', '{"start":true}'] }
};

/** An ordered message b confirms over RTC and c gets only from the server, whose copy names the whole audience. */
const BELOW_POSITION_EXPECTATION: ReceiptLoopExpectation = {
    ...RECEIVER_EXPECTATION,
    handedOverPeerIds: ['b', 'c'],
    fanout: 'outbox',
    sharesOrderingHeads: true
};

interface ReceiptLoopServer {
    readonly engine: InboxOutboxEngine;
    readonly sockets: Readonly<Record<'a' | 'b' | 'c', SimulatedWebSocket>>;
    readonly receiptObservations: readonly WsQueueBoxServerReceiptObservation[];
    /** The room as the server holds it from now on. */
    readonly setRoom: (snapshot: GroupSnapshot) => void;
    /** A session the server finds without a connection when it sends from its outbox, from now on. */
    readonly disconnect: (peerId: string) => void;
}

interface ReceiptLoopOrigin {
    readonly ws: ReceiptLoopPeer;
    readonly rtc: RtcOriginOverlayFixture;
    readonly registry: BrowserRallarDeliveryRegistry;
    readonly dispatch: BrowserRallarMessageDispatch;
    readonly delivery: BrowserRallarMessageDispatch.Delivery;
    readonly handle: RallarMessageHandle;
    readonly rtcAdmissions: readonly ALMessage[];
    /** Whom the origin sees in the room, under which stay. */
    readonly roomView: { activeSessions: GroupSnapshot['activeSessions']; };
}

interface ReceiptLoop {
    readonly clock: ReceiptLoopClock;
    readonly expectation: ReceiptLoopExpectation;
    readonly server: ReceiptLoopServer;
    readonly origin: ReceiptLoopOrigin;
    /** Each receiver's page as it is now: a page loaded again takes the place of the one before it. */
    readonly receivers: Record<'b' | 'c', ReceiptLoopReceiver>;
    readonly submission: {
        holdFinalAck: boolean;
        readonly heldFinalAcks: ALMessage[];
    };
}

class ReceiptLoopClock {
    private advance: Promise<void> | undefined;
    private closed = false;

    /**
     * Moves the clock on by `milliseconds` in bounded steps, and after each waits for every WebCrypto operation then pending:
     * the control a receiver's signature is for, with the release a buffered message's answer commits, is written after it.
     */
    async advanceBy(milliseconds: number): Promise<void> {
        await this.advanceWith(async () => {
            await advanceSettlingWebCrypto(milliseconds);
        });
    }

    /** Moves the clock on until `condition` holds, for work that waits on real WebCrypto, which fake time alone does not run. */
    async advanceUntil(condition: () => boolean): Promise<void> {
        await this.advanceWith(() => advanceUntil(condition));
    }

    cancel(): void {
        this.closed = true;
    }

    async close(): Promise<void> {
        this.cancel();
        await this.advance;
    }

    private async advanceWith(start: () => Promise<void>): Promise<void> {
        if (this.closed || this.advance !== undefined) {
            throw new Error('Receipt loop clock cannot advance concurrently or after closing');
        }
        const advance = start();
        this.advance = advance;
        try {
            await advance;
            if (this.closed) {
                throw new Error('Receipt loop clock closed during its advance');
            }
        }
        finally {
            this.advance = undefined;
        }
    }
}

describe('cross-carrier receipts', () => {
    beforeEach(() => {
        registerReceiptLoopCleanup([
            () => {
                vi.useRealTimers();
            },
            () => {
                vi.restoreAllMocks();
            },
            () => {
                vi.unstubAllGlobals();
            },
            () => {
                SimulatedWebSocket.instances.length = 0;
            }
        ]);
    });

    it.each([RECEIVER_EXPECTATION, LEADER_EXPECTATION])(
        'acknowledges the origin only after the final real WS duplicate ACK reaches the server ($mode)',
        async (expectation) => {
            const loop = await createReceiptLoop(expectation);
            const completed = loop.origin.handle.wait({ until: ['acknowledged'] });
            await deliverRtcThenWs(loop);
            await Promise.all(expectation.expectedRecipientPeerIds.map((peerId) => loop.receivers[peerId].businessDelivery));

            expect(loop.receivers.b.socket.sent).toEqual([]);
            const finalAck = readSubmittedAck(loop.receivers.c, 'c');
            expect(decodeALAckPayload(JSON.parse(finalAck.payload.resource)).ackedMsgId).toBe(loop.origin.handle.msgId);
            expect(readServerReceipts(loop.server).map((receipt) => receipt.phase)).toEqual(['admitted']);
            expect(loop.origin.handle.lifecycle().state).toBe('transport-accepted');
            const receiptRef = { originPeerId: 'a', msgId: loop.origin.handle.msgId };
            const currentWsReceipt = await loop.origin.ws.outboundStores.admissionStore.readPendingAck(receiptRef);
            expect(currentWsReceipt).toMatchObject({
                mode: expectation.mode,
                expectedPeerIds: expectation.handedOverPeerIds,
                ackedPeerIds: [],
                timeoutMs: 2_000,
                maxAttempts: 3
            });

            const lateRtcAck = loop.receivers.c.rtcControls.find((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID)!;
            expect(lateRtcAck).toBeDefined();
            expect(decodeALAckPayload(JSON.parse(lateRtcAck.payload.resource))).toMatchObject({
                ackedMsgId: loop.origin.handle.msgId,
                fromPeerId: 'c',
                toPeerId: 'a',
                originPeerId: 'a',
                logicalRecipientPeerId: 'c',
                carrier: 'rtc',
                status: 'delivered'
            });
            const lifecycleBeforeLateRtcAck = structuredClone(loop.origin.handle.lifecycle());
            const lateRtcAdmission = await loop.origin.rtc.manager.acceptControlMessage(lateRtcAck);
            expect(loop.origin.handle.lifecycle()).toEqual(lifecycleBeforeLateRtcAck);
            expect(await loop.origin.rtc.resources.admissionStore.readPendingAck(receiptRef)).toBeUndefined();
            expect(await loop.origin.ws.outboundStores.admissionStore.readPendingAck(receiptRef)).toEqual(currentWsReceipt);
            expect(loop.origin.handle.lifecycle()).toMatchObject({
                state: 'transport-accepted',
                evidence: {
                    receiptMode: expectation.mode,
                    expectedRecipientPeerIds: expectation.expectedRecipientPeerIds,
                    confirmedRecipientPeerIds: expectation.initialConfirmedPeerIds,
                    unconfirmedRecipientPeerIds: expectation.handedOverPeerIds
                }
            });

            await returnAckToServer(loop, 'c', finalAck);
            await loop.clock.advanceBy(100);
            expect(loop.server.receiptObservations).toContainEqual(expect.objectContaining({
                kind: 'ack-count',
                controlMsgId: finalAck.id.msgId,
                ack: expect.objectContaining({
                    ackedMsgId: loop.origin.handle.msgId,
                    originPeerId: 'a',
                    fromPeerId: 'c',
                    toPeerId: 'a',
                    logicalRecipientPeerId: 'c',
                    carrier: 'ws',
                    status: 'delivered'
                }),
                after: expect.objectContaining({
                    expectedRecipientPeerIds: expectation.handedOverPeerIds,
                    confirmedRecipientPeerIds: expectation.handedOverPeerIds
                }),
                outcome: 'complete'
            }));
            await returnReceiptToOrigin(loop, 'complete');

            expect(await completed).toMatchObject({
                status: 'settled',
                lifecycle: {
                    state: 'acknowledged',
                    receiptAlgo: expectation.mode,
                    evidence: {
                        receiptMode: expectation.mode,
                        expectedRecipientPeerIds: expectation.expectedRecipientPeerIds,
                        confirmedRecipientPeerIds: expectation.expectedRecipientPeerIds,
                        unconfirmedRecipientPeerIds: []
                    }
                }
            });
            expect(Date.now()).toBeLessThan(loop.origin.delivery.message.constraints!.expiresAtMs!);
            console.info(
                'Cross-carrier receipt ownership',
                JSON.stringify({
                    mode: expectation.mode,
                    expectedRecipientPeerIds: expectation.expectedRecipientPeerIds,
                    businessDeliveries: { b: loop.receivers.b.delivered.length, c: loop.receivers.c.delivered.length },
                    lateRtcAdmission: lateRtcAdmission.kind,
                    serverReceiptPhases: readServerReceipts(loop.server).map((receipt) => receipt.phase),
                    finalState: loop.origin.handle.lifecycle().state,
                    remainingOriginalTtlMs: loop.origin.delivery.message.constraints!.expiresAtMs! - Date.now()
                })
            );
        }
    );

    // A copy of a message the receiver holds buffered draws no answer on any carrier; its release answers every carrier
    // that brought a copy, so the WS receipt the hand-over left live is confirmed once the message is delivered.
    it('completes the WS receipt of a handed-over message the receiver held buffered, with its release (leader)', async () => {
        const loop = await createReceiptLoop(LEADER_BUFFERED_EXPECTATION);
        const c = loop.receivers.c;
        const completed = loop.origin.handle.wait({ until: ['acknowledged'] });
        const entry = await sendOrderedPredecessorToC(loop, 1);
        expect((await c.rtc.admitIncomingMessage(entry, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
        await loop.clock.advanceBy(100);
        const missing = await sendOrderedPredecessorToC(loop, 2);
        loop.origin.dispatch.send(loop.origin.delivery);
        // The origin signs this receipted send with real WebCrypto (D758), which fake time alone does not wait for.
        const isBufferedCopy = (frame: ALMessage) => frame.id.msgId === loop.origin.handle.msgId;
        await loop.clock.advanceUntil(() => loop.origin.rtc.channels.c!.sent.some(isBufferedCopy));
        const bufferedCopy = loop.origin.rtc.channels.c!.sent.find(isBufferedCopy)!;
        expect((await c.rtc.admitIncomingMessage(bufferedCopy, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
        await loop.clock.advanceBy(100);
        expect(c.delivered).toEqual(LEADER_BUFFERED_EXPECTATION.delivered.c);

        await exhaustRtcAndAdmitWsFallback(loop);
        await deliverWsDuplicates(loop);
        expect(readSubmittedAcks(c)).toEqual([]);

        expect((await c.rtc.admitIncomingMessage(missing, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
        // The release's ACK is signed with real WebCrypto after the delivery.
        await loop.clock.advanceUntil(() => c.delivered.length === 3 && readSubmittedAcks(c).length > 0);
        expect(c.delivered).toEqual(['{"beforeStart":1}', '{"beforeStart":2}', '{"start":true}']);
        const releaseAck = readSubmittedAck(c, 'c');
        expect(readSubmittedAcks(c)).toHaveLength(1);
        await returnAckToServer(loop, 'c', releaseAck);
        await loop.clock.advanceBy(100);

        expect(readServerReceipts(loop.server)).toEqual([
            expect.objectContaining({ phase: 'admitted', confirmedRecipientPeerIds: [] }),
            expect.objectContaining({ phase: 'complete', expectedRecipientPeerIds: ['c'], confirmedRecipientPeerIds: ['c'] })
        ]);
        await returnReceiptToOrigin(loop, 'complete');
        expect(await completed).toMatchObject({
            status: 'settled',
            lifecycle: { state: 'acknowledged', evidence: { confirmedRecipientPeerIds: ['c'], unconfirmedRecipientPeerIds: [] } }
        });
    });

    // With a low draw, c gives up gap 2 seven seconds after it opened, during the WS fallback, and releases the held
    // message. Its WS lane tells the skip and, with no app port, drops it. The WS copy after the release is a duplicate,
    // which draws the WS answer the release owes; the late copy of 2 is refused as stale, and c answers nothing for it.
    // The release commits c's signed RTC answer before it dispatches the message, so a slow signature delays the release.
    it.each([
        { signing: 'at once', receiptProofs: RECEIVER_RECEIPT_PROOFS },
        { signing: 'slowly', receiptProofs: toSlowlySignedReceiptProofs(ROOM_PUBLICATION_CRYPTO) }
    ])(
        'gives up the gap below a handed-over message it held after 7 s with a low draw, and still completes the WS receipt (leader, signed $signing)',
        async ({ receiptProofs }) => {
            const loop = await createReceiptLoop(LEADER_GIVEN_UP_EXPECTATION, 0, receiptProofs);
            const c = loop.receivers.c;
            const completed = loop.origin.handle.wait({ until: ['acknowledged'] });
            const entry = await sendOrderedPredecessorToC(loop, 1);
            expect((await c.rtc.admitIncomingMessage(entry, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
            await loop.clock.advanceBy(100);
            const missing = await sendOrderedPredecessorToC(loop, 2);
            loop.origin.dispatch.send(loop.origin.delivery);
            const isBufferedCopy = (frame: ALMessage) => frame.id.msgId === loop.origin.handle.msgId;
            await loop.clock.advanceUntil(() => loop.origin.rtc.channels.c!.sent.some(isBufferedCopy));
            const bufferedCopy = loop.origin.rtc.channels.c!.sent.find(isBufferedCopy)!;
            expect((await c.rtc.admitIncomingMessage(bufferedCopy, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
            await loop.clock.advanceBy(100);
            expect(c.delivered).toEqual(['{"beforeStart":1}']);

            await exhaustRtcAndAdmitWsFallback(loop);
            expect(c.skips).toEqual(['ws told gave-up 2-2']);
            await deliverWsDuplicates(loop);
            const releaseAck = readSubmittedAck(c, 'c');
            expect(readSubmittedAcks(c)).toHaveLength(1);

            const controlsBefore = c.rtcControls.length;
            expect((await c.rtc.admitIncomingMessage(missing, { kind: 'rtc-peer', peerId: 'a' })).right).toMatchObject({
                kind: 'not-admitted',
                dropReasonCode: 'ordering-rejected'
            });
            await loop.clock.advanceBy(100);
            expect(c.delivered).toEqual(LEADER_GIVEN_UP_EXPECTATION.delivered.c);
            expect(
                c.rtcControls.slice(controlsBefore).map((message) => [message.payload.typeId, JSON.parse(message.payload.resource).reason])
            ).toEqual([]);
            expect(c.skips).toEqual(['ws told gave-up 2-2']);

            await returnAckToServer(loop, 'c', releaseAck);
            await loop.clock.advanceBy(100);
            expect(readServerReceipts(loop.server)).toEqual([
                expect.objectContaining({ phase: 'admitted', confirmedRecipientPeerIds: [] }),
                expect.objectContaining({ phase: 'complete', expectedRecipientPeerIds: ['c'], confirmedRecipientPeerIds: ['c'] })
            ]);
            await returnReceiptToOrigin(loop, 'complete');
            expect(await completed).toMatchObject({
                status: 'settled',
                lifecycle: { state: 'acknowledged', evidence: { confirmedRecipientPeerIds: ['c'], unconfirmedRecipientPeerIds: [] } }
            });
        }
    );

    it('ends expired naming c unconfirmed when c gave the ordered message up before the server handed it over', async () => {
        const loop = await createReceiptLoop({ ...BELOW_POSITION_EXPECTATION, orderedSeq: 2 }, 0);
        const { b, c } = loop.receivers;
        const entry = await sendOrderedPredecessorToC(loop, 1);
        const entryOfB = loop.origin.rtc.channels.b!.sent.find((message) => message.id.msgId === entry.id.msgId)!;
        expect((await b.rtc.admitIncomingMessage(entryOfB, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
        expect((await c.rtc.admitIncomingMessage(entry, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
        await confirmAtBAndLoseAtC(loop);
        const next = await sendOrderedPredecessorToC(loop, 3);
        expect((await c.rtc.admitIncomingMessage(next, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
        await handOverToServer(loop);

        expect(await readAnswersToServerCopy(loop, 'b')).toEqual(['delivered']);
        expect(await readAnswersToServerCopy(loop, 'c')).toEqual([]);
        await returnReceiptToOrigin(loop, 'admitted');
        await loop.clock.advanceBy(loop.origin.delivery.message.constraints!.expiresAtMs! - Date.now());
        await loop.clock.advanceBy(100);

        expect(c.skips.filter((skip) => skip.includes(' told '))).toEqual([expect.stringMatching(/ told gave-up 2-2$/)]);
        expect(c.delivered).toEqual(['{"beforeStart":1}', '{"beforeStart":3}']);
        await returnReceiptToOrigin(loop, 'timed-out');
        expect(loop.origin.handle.lifecycle()).toMatchObject({
            state: 'expired',
            evidence: { confirmedRecipientPeerIds: ['b'], unconfirmedRecipientPeerIds: ['c'], outsideAudienceRecipientPeerIds: [] }
        });
    });

    it('answers before-entry to the server copy of an ordered message below where c joined the conversation', async () => {
        const loop = await createReceiptLoop({ ...BELOW_POSITION_EXPECTATION, orderedSeq: 1 });
        const { c } = loop.receivers;
        await confirmAtBAndLoseAtC(loop);
        // c's record of the conversation begins at 5, a message its sender says nothing went to it before.
        const fifth = await sendOrderedPredecessorToC(loop, 5);
        const entry = { ...fifth, ordering: { ...fifth.ordering!, priorSeqByRecipient: { c: 0 } } };
        expect((await c.rtc.admitIncomingMessage(entry, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
        await handOverToServer(loop);

        expect(await readAnswersToServerCopy(loop, 'b')).toEqual(['delivered']);
        expect(await readAnswersToServerCopy(loop, 'c')).toEqual(['before-entry']);
        expect(c.delivered).toEqual(['{"beforeStart":5}']);
    });

    // What the sender sent the room without c is not c's to wait for: neither its first message ever nor its first after an
    // absence is held or refused.
    it.each(
        (['ws', 'rtc-with-ws-fallback'] as const).flatMap((route) => [
            { route, arrival: 'joined late', heardBefore: [], missed: 1 },
            { route, arrival: 'left and came back', heardBefore: [1], missed: 2 }
        ])
    )('ends acknowledged by c, which $arrival, for the first message the server hands it after that ($route)', async ({ route, heardBefore, missed }) => {
        const loop = await createReceiptLoop({
            ...BELOW_POSITION_EXPECTATION,
            orderedSeq: missed + 1,
            startsWith: heardBefore.length === 0 ? ['a', 'b'] : ['a', 'b', 'c']
        });
        for (const seq of heardBefore) {
            await deliverOrdered(loop, route, seq, ['b', 'c']);
        }
        acceptRoom(loop, ['a', 'b']);
        await deliverOrdered(loop, route, missed, ['b']);
        acceptRoom(loop, ['a', 'b', 'c']);
        await sendLoopMessage(loop, route);
        if (route === 'rtc-with-ws-fallback') {
            await handOverToServer(loop);
        }

        expect(await readAnswersToServerCopy(loop, 'b')).toEqual(['delivered']);
        expect(await readAnswersToServerCopy(loop, 'c')).toEqual(['delivered']);
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'complete');

        expect(loop.receivers.c.delivered).toEqual([...heardBefore.map((seq) => `{"beforeStart":${seq}}`), '{"start":true}']);
        expect(loop.origin.handle.lifecycle()).toMatchObject({
            state: 'acknowledged',
            evidence: { confirmedRecipientPeerIds: ['b', 'c'], unconfirmedRecipientPeerIds: [], outsideAudienceRecipientPeerIds: [] }
        });
    });

    // The message lies below c's position, but it names whom the room held when it was sent, so nobody asks c for it.
    it.each(['ws', 'rtc-with-ws-fallback'] as const)(
        'ends acknowledged by b alone for a message sent before c joined that reaches b only after c is past it (%s)',
        async (route) => {
            const loop = await createReceiptLoop({
                ...BELOW_POSITION_EXPECTATION,
                expectedRecipientPeerIds: ['b'],
                handedOverPeerIds: ['b'],
                orderedSeq: 1,
                startsWith: ['a', 'b']
            });
            await sendLoopMessage(loop, route);
            await loop.clock.advanceBy(100);
            acceptRoom(loop, ['a', 'b', 'c']);
            await deliverOrdered(loop, route, 2, ['c']);
            if (route === 'rtc-with-ws-fallback') {
                await handOverToServer(loop);
            }

            expect(await readAnswersToServerCopy(loop, 'b')).toEqual(['delivered']);
            await loop.clock.advanceBy(100);
            await returnReceiptToOrigin(loop, 'complete');

            expect(loop.receivers.c.delivered).toEqual(['{"beforeStart":2}']);
            expect(loop.server.sockets.c.sent.some((frame) => decodePersistedALMessage(frame).id.msgId === loop.origin.handle.msgId)).toBe(false);
            expect(loop.origin.handle.lifecycle()).toMatchObject({
                state: 'acknowledged',
                evidence: { expectedRecipientPeerIds: ['b'], confirmedRecipientPeerIds: ['b'], outsideAudienceRecipientPeerIds: [] }
            });
        }
    );

    it('times out naming c, and keeps b that confirmed over RTC, when the ACK of c never reaches server ingress', async () => {
        const loop = await createReceiptLoop(RECEIVER_EXPECTATION);
        const ended = loop.origin.handle.wait({ until: ['acknowledged'] });
        await deliverRtcThenWs(loop);
        readSubmittedAck(loop.receivers.c, 'c');

        expect(readServerReceipts(loop.server).map((receipt) => receipt.phase)).toEqual(['admitted']);
        expect(loop.origin.handle.lifecycle().state).toBe('transport-accepted');
        await loop.clock.advanceBy(loop.origin.delivery.message.constraints!.expiresAtMs! - Date.now());
        await loop.clock.advanceBy(100);

        expect(readServerReceipts(loop.server)).toEqual([
            expect.objectContaining({ phase: 'admitted', expectedRecipientPeerIds: ['c'], confirmedRecipientPeerIds: [] }),
            expect.objectContaining({ phase: 'timed-out', expectedRecipientPeerIds: ['c'], confirmedRecipientPeerIds: [] })
        ]);
        await returnReceiptToOrigin(loop, 'timed-out');
        expect(await ended).toMatchObject({ status: 'settled', lifecycle: { state: 'expired' } });
        expect(loop.origin.handle.lifecycle()).toMatchObject({
            state: 'expired',
            evidence: { expectedRecipientPeerIds: ['b', 'c'], confirmedRecipientPeerIds: ['b'], unconfirmedRecipientPeerIds: ['c'] }
        });
    });

    // A page that leaves between the send and the hand-over is the only one missing, so the copy names nobody the server
    // still holds: it forwards nothing, and the message ends at its deadline as a whole-room copy would end it.
    it('names the leaver unconfirmed, and keeps b confirmed, when the only missing recipient left the room', async () => {
        const loop = await createReceiptLoop(RECEIVER_EXPECTATION);
        const ended = loop.origin.handle.wait({ until: ['acknowledged'] });
        await deliverOriginalRtcMessage(loop);
        loop.server.setRoom(createOriginSnapshot(['a', 'b'], 4));
        await handOverToServer(loop);
        await loop.clock.advanceUntil(() => readServerReceipts(loop.server).length > 0);
        await returnReceiptToOrigin(loop, 'admitted');
        await loop.clock.advanceBy(loop.origin.delivery.message.constraints!.expiresAtMs! - Date.now());
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'timed-out');

        expect(loop.server.sockets.b.sent).toEqual([]);
        expect(loop.server.sockets.c.sent).toEqual([]);
        expect(readServerReceipts(loop.server).map((receipt) => receipt.phase)).toEqual(['admitted', 'timed-out']);
        expect(await ended).toMatchObject({
            status: 'settled',
            lifecycle: {
                state: 'expired',
                evidence: { confirmedRecipientPeerIds: ['b'], unconfirmedRecipientPeerIds: ['c'] }
            }
        });
    });

    // b confirms when it admits the message, before its application has it. Its confirmation stands after b is gone, as it
    // does for a message that RTC alone completes.
    it('ends acknowledged for a page that confirmed over RTC and closed before its application had the message', async () => {
        const loop = await createReceiptLoop({ ...RECEIVER_EXPECTATION, closesBeforeDelivery: 'b', delivered: { b: [], c: ['{"start":true}'] } });
        const ended = loop.origin.handle.wait({ until: ['acknowledged'] });
        await deliverOriginalRtcMessage(loop);
        loop.server.setRoom(createOriginSnapshot(['a', 'c'], 4));
        await exhaustRtcAndAdmitWsFallback(loop);
        await deliverWsDuplicates(loop);
        await returnAckToServer(loop, 'c', readSubmittedAck(loop.receivers.c, 'c'));
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'complete');

        expect(await ended).toMatchObject({
            status: 'settled',
            lifecycle: { state: 'acknowledged', evidence: { confirmedRecipientPeerIds: ['b', 'c'], unconfirmedRecipientPeerIds: [] } }
        });
        expect(loop.receivers.b.delivered).toEqual([]);
        expect(loop.server.sockets.b.sent).toEqual([]);
    });

    // The page that confirmed is gone, and what it had in memory with it: only the server's copy reaches the page after it.
    it('delivers to a page loaded again after it confirmed over RTC, by asking the server for it too', async () => {
        const loop = await createReceiptLoop({ ...RECEIVER_EXPECTATION, handedOverPeerIds: ['b', 'c'] });
        const ended = loop.origin.handle.wait({ until: ['acknowledged'] });
        await deliverOriginalRtcMessage(loop);
        await reloadReceiver(loop, 'b');
        await handOverToServer(loop);
        const isCopy = (frame: string) => decodePersistedALMessage(frame).id.msgId === loop.origin.handle.msgId;
        for (const peerId of ['b', 'c'] as const) {
            const receiver = loop.receivers[peerId];
            await loop.clock.advanceUntil(() => loop.server.sockets[peerId].sent.some(isCopy));
            await receiver.ws.acceptIncomingMessage(decodePersistedALMessage(loop.server.sockets[peerId].sent.find(isCopy)!));
            await loop.clock.advanceUntil(() => readSubmittedAcks(receiver).length > 0);
            await returnAckToServer(loop, peerId, readSubmittedAck(receiver, peerId));
        }
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'complete');

        expect(loop.receivers.b.delivered).toEqual(['{"start":true}']);
        expect(await ended).toMatchObject({
            status: 'settled',
            lifecycle: { state: 'acknowledged', evidence: { confirmedRecipientPeerIds: ['b', 'c'], unconfirmedRecipientPeerIds: [] } }
        });
    });

    // A connection that was lost and came back gives the page a new stay, and its memory is still there.
    it('hands the message on once to a page that only joined again, which confirms the repeat', async () => {
        const loop = await createReceiptLoop({ ...RECEIVER_EXPECTATION, handedOverPeerIds: ['b', 'c'] });
        const ended = loop.origin.handle.wait({ until: ['acknowledged'] });
        await deliverOriginalRtcMessage(loop);
        setNewStay(loop, 'b');
        await exhaustRtcAndAdmitWsFallback(loop);
        expect(loop.origin.handle.lifecycle().evidence.confirmedRecipientPeerIds).toEqual([]);
        await deliverWsDuplicates(loop);
        for (const peerId of ['b', 'c'] as const) {
            await returnAckToServer(loop, peerId, readSubmittedAck(loop.receivers[peerId], peerId));
        }
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'complete');

        expect(loop.receivers.b.delivered).toEqual(['{"start":true}']);
        expect((await ended).lifecycle).toMatchObject({ state: 'acknowledged', evidence: { unconfirmedRecipientPeerIds: [] } });
    });

    it('names a recipient that was asked again and did not answer, though it had confirmed over RTC', async () => {
        const loop = await createReceiptLoop({ ...RECEIVER_EXPECTATION, handedOverPeerIds: ['b', 'c'] });
        const ended = loop.origin.handle.wait({ until: ['acknowledged'] });
        await deliverOriginalRtcMessage(loop);
        setNewStay(loop, 'b');
        const submitted = await handOverToServer(loop);
        const isCopy = (frame: string) => decodePersistedALMessage(frame).id.msgId === submitted.id.msgId;
        await loop.clock.advanceUntil(() => loop.server.sockets.c.sent.some(isCopy));
        await returnReceiptToOrigin(loop, 'admitted');
        await loop.receivers.c.ws.acceptIncomingMessage(decodePersistedALMessage(loop.server.sockets.c.sent.find(isCopy)!));
        await loop.clock.advanceUntil(() => readSubmittedAcks(loop.receivers.c).length > 0);
        await returnAckToServer(loop, 'c', readSubmittedAck(loop.receivers.c, 'c'));
        await loop.clock.advanceBy(loop.origin.delivery.message.constraints!.expiresAtMs! - Date.now());
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'timed-out');

        expect(await ended).toMatchObject({ status: 'settled' });
        expect(loop.origin.handle.lifecycle()).toMatchObject({
            state: 'expired',
            evidence: { confirmedRecipientPeerIds: ['c'], unconfirmedRecipientPeerIds: ['b'] }
        });
    });

    // The server stores this topic's copies, and may then record c outside: only a copy that names b too can complete.
    it('hands the whole room over on a topic the server keeps in its outbox, and ends acknowledged when c is outside', async () => {
        const loop = await createReceiptLoop({ ...RECEIVER_EXPECTATION, fanout: 'outbox', handedOverPeerIds: ['b', 'c'] });
        const completed = loop.origin.handle.wait({ until: ['acknowledged'] });
        await deliverOriginalRtcMessage(loop);
        loop.server.disconnect('c');
        const submitted = await handOverToServer(loop);
        const isCopy = (frame: string) => decodePersistedALMessage(frame).id.msgId === submitted.id.msgId;
        await loop.clock.advanceUntil(() => loop.server.sockets.b.sent.some(isCopy));
        await loop.receivers.b.ws.acceptIncomingMessage(decodePersistedALMessage(loop.server.sockets.b.sent.find(isCopy)!));
        await loop.clock.advanceBy(100);
        await returnAckToServer(loop, 'b', readSubmittedAck(loop.receivers.b, 'b'));
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'complete');

        expect(submitted.proof).toBeDefined();
        expect(await completed).toMatchObject({
            status: 'settled',
            lifecycle: {
                state: 'acknowledged',
                evidence: { confirmedRecipientPeerIds: ['b'], unconfirmedRecipientPeerIds: [], outsideAudienceRecipientPeerIds: ['c'] }
            }
        });
    });

    // A page keeps the policy it read when it connected, so one that read the topic as live before the server stored it
    // still narrows. The receipt that names c outside comes only after the message has ended for its sender. A second copy asks the server
    // for the same before the deadline, and its answer, an `admitted` receipt, already names c outside.
    it('hears of the only missing recipient outside the audience at the deadline, too late, or sooner when it asks again', async () => {
        const loop = await createReceiptLoop({ ...RECEIVER_EXPECTATION, fanout: 'outbox', readFanout: 'live-only' });
        const ended = loop.origin.handle.wait({ until: ['acknowledged'] });
        await deliverOriginalRtcMessage(loop);
        loop.server.disconnect('c');
        await handOverToServer(loop);
        await loop.clock.advanceUntil(() => readServerReceipts(loop.server).length > 0);
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'admitted');
        expect(readServerReceipts(loop.server)).toEqual([
            expect.objectContaining({ phase: 'admitted', outsideAudienceRecipientPeerIds: [] })
        ]);

        await loop.server.sockets.a.receive(loop.origin.ws.socket.sent.at(-1)!);
        await loop.clock.advanceBy(100);
        expect(readServerReceipts(loop.server).at(-1)).toMatchObject({
            phase: 'admitted',
            confirmedRecipientPeerIds: [],
            outsideAudienceRecipientPeerIds: ['c']
        });

        await loop.clock.advanceBy(loop.origin.delivery.message.constraints!.expiresAtMs! - Date.now());
        expect((await ended).lifecycle.state).toBe('expired');
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'timed-out');
        await loop.clock.advanceBy(100);

        expect(readServerReceipts(loop.server).at(-1)).toMatchObject({ phase: 'timed-out', outsideAudienceRecipientPeerIds: ['c'] });
        expect(loop.origin.handle.lifecycle()).toMatchObject({
            state: 'expired',
            evidence: {
                confirmedRecipientPeerIds: ['b'],
                unconfirmedRecipientPeerIds: [],
                outsideAudienceRecipientPeerIds: ['c']
            }
        });
        expect(loop.server.sockets.c.sent).toEqual([]);
    });

    // A receiver behind on the room holds the RTC copy, which names every recipient, until its room arrives.
    it('delivers once, and confirms over WS, when the copy for the missing recipient meets a held RTC copy', async () => {
        const loop = await createReceiptLoop(RECEIVER_EXPECTATION);
        const completed = loop.origin.handle.wait({ until: ['acknowledged'] });
        const c = loop.receivers.c;
        loop.origin.dispatch.send(loop.origin.delivery);
        await loop.clock.advanceUntil(() => (['b', 'c'] as const).every((peerId) => loop.origin.rtc.channels[peerId]!.sent.length > 0));
        const [copyOfB, copyOfC] = (['b', 'c'] as const).map((peerId) => loop.origin.rtc.channels[peerId]!.sent[0]!);
        await loop.receivers.b.rtc.admitIncomingMessage(copyOfB!, { kind: 'rtc-peer', peerId: 'a' });
        const held = await c.rtc.retainIncomingMessage(copyOfC!, { kind: 'rtc-peer', peerId: 'a' });
        expect(held.kind).toBe('pending-admission');
        await loop.clock.advanceUntil(() => loop.receivers.b.rtcControls.length > 0);
        await loop.origin.rtc.manager.acceptControlMessage(loop.receivers.b.rtcControls[0]!);
        await exhaustRtcAndAdmitWsFallback(loop);
        const frame = loop.server.sockets.c.sent.find((sent) => decodePersistedALMessage(sent).id.msgId === loop.origin.handle.msgId)!;
        expect((await c.ws.acceptIncomingMessage(decodePersistedALMessage(frame))).left).toBeUndefined();
        await loop.clock.advanceBy(1_000);

        expect(c.delivered).toEqual(['{"start":true}']);
        await returnAckToServer(loop, 'c', readSubmittedAck(c, 'c'));
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'complete');
        expect(await completed).toMatchObject({
            status: 'settled',
            lifecycle: { state: 'acknowledged', evidence: { confirmedRecipientPeerIds: ['b', 'c'], unconfirmedRecipientPeerIds: [] } }
        });
    });

    it('keeps an admitted ACK pending while submission is held and completes after releasing that work', async () => {
        const loop = await createReceiptLoop(RECEIVER_EXPECTATION);
        const completed = loop.origin.handle.wait({ until: ['acknowledged'] });
        loop.submission.holdFinalAck = true;
        await deliverRtcThenWs(loop);

        const held = loop.submission.heldFinalAcks[0]!;
        expect(held).toBeDefined();
        expect(decodeALAckPayload(JSON.parse(held.payload.resource))).toMatchObject({
            ackedMsgId: loop.origin.handle.msgId,
            fromPeerId: 'c',
            toPeerId: 'a',
            originPeerId: 'a',
            logicalRecipientPeerId: 'c',
            carrier: 'ws',
            status: 'delivered'
        });
        expect(loop.receivers.c.settlements).toContainEqual(expect.objectContaining({
            kind: 'attempt-settled',
            msgId: held.id.msgId,
            carrier: 'ws',
            outcome: 'not-ready',
            submissionAttempted: false,
            detail: 'Final ACK submission held'
        }));
        expect(loop.receivers.c.socket.sent).toEqual([]);
        expect(readServerReceipts(loop.server).map((receipt) => receipt.phase)).toEqual(['admitted']);
        expect(loop.origin.handle.lifecycle().state).toBe('transport-accepted');

        loop.submission.holdFinalAck = false;
        await loop.clock.advanceBy(100);
        const released = readSubmittedAck(loop.receivers.c, 'c');
        expect(released.id.msgId).toBe(held.id.msgId);
        await returnAckToServer(loop, 'c', released);
        await loop.clock.advanceBy(100);
        await returnReceiptToOrigin(loop, 'complete');

        expect(await completed).toMatchObject({ status: 'settled', lifecycle: { state: 'acknowledged' } });
        expect(Date.now()).toBeLessThan(loop.origin.delivery.message.constraints!.expiresAtMs!);
    });
});

/**
 * The receivers' draw of each gap's stretch (`computeALGapRenewalStretch`): the highest, so a gap a receiver opens
 * is given up 10.5 s after it opened, past every check a loop makes; with a low one it is given up after 7 s.
 */
const LATE_GIVE_UP_DRAW = 0.999;

/** The room key every fixture session registers, so the origin verifies what a recipient signs. */
const RECEIVER_RECEIPT_PROOFS: ALInboundReceiptProofs = {
    kind: 'signed',
    signer: new RtcReceiptProofSigner({ crypto: ROOM_PUBLICATION_CRYPTO })
};

async function createReceiptLoop(
    expectation: ReceiptLoopExpectation,
    gapDraw: number = LATE_GIVE_UP_DRAW,
    receiptProofs: ALInboundReceiptProofs = RECEIVER_RECEIPT_PROOFS
): Promise<ReceiptLoop> {
    vi.useFakeTimers();
    const clock = new ReceiptLoopClock();
    registerReceiptLoopCleanup([() => clock.close()]);
    vi.stubGlobal('WebSocket', SimulatedWebSocket);
    vi.spyOn(Temporal.Now, 'instant').mockImplementation(() => Temporal.Instant.fromEpochMilliseconds(Date.now()));
    const submission: ReceiptLoop['submission'] = { holdFinalAck: false, heldFinalAcks: [] };
    const room = createOriginSnapshot(['a', 'b', 'c'], 4);
    const snapshot = expectation.mode === 'leader' ? toOriginDirectedSnapshot(room, 'c', Date.now()) : room;
    const start = expectation.startsWith === undefined ? snapshot : createOriginSnapshot(expectation.startsWith, 4);
    const server = await createReceiptLoopServer(start, expectation.fanout ?? 'live-only');
    const registry = new BrowserRallarDeliveryRegistry({
        timers: createDefaultTimers(),
        nowMs: Date.now,
        ...BROWSER_DELIVERY_RETENTION,
        cancel: () => {}
    });
    registerReceiptLoopCleanup([() => registry.releaseAll()]);
    const sharedStores = expectation.sharesOrderingHeads === true
        ? createSharedHeadCarrierStores('a', new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now))
        : undefined;
    const ws = await createReceiptLoopPeer('a', (settlement) => registry.record(settlement), () => undefined, sharedStores?.ws);
    const rtc = createRtcOriginOverlayFixture({
        stores: sharedStores?.rtc,
        snapshot: start,
        nextHopPeerIds: ['b', 'c'],
        onSettlement: (settlement) => registry.record(settlement)
    });
    const origin = createReceiptLoopOrigin({ ws, rtc, registry }, expectation);
    const b = await createReceiptLoopReceiver({
        peerId: 'b',
        snapshot,
        gapDraw,
        receiptProofs,
        closesBeforeDelivery: expectation.closesBeforeDelivery === 'b',
        readSubmissionIneligibility: () => undefined
    });
    const c = await createReceiptLoopReceiver({
        peerId: 'c',
        snapshot,
        gapDraw,
        receiptProofs,
        closesBeforeDelivery: false,
        readSubmissionIneligibility: (message) => {
            if (!submission.holdFinalAck || message.payload.typeId !== AL_CONTROL_ACK_TYPE_ID) {
                return undefined;
            }
            submission.heldFinalAcks.push(message);
            return 'Final ACK submission held';
        }
    });
    onTestFinished(() => clock.cancel());
    return { clock, expectation, server, origin, receivers: { b, c }, submission };
}

async function createReceiptLoopServer(snapshot: GroupSnapshot, fanout: 'live-only' | 'outbox'): Promise<ReceiptLoopServer> {
    let room = snapshot;
    const { left, filters } = createLeavingSessions();
    const socket = new JsonWebSocketServer();
    const sockets = { a: new SimulatedWebSocket('ws://server/a'), b: new SimulatedWebSocket('ws://server/b'), c: new SimulatedWebSocket('ws://server/c') };
    for (const [peerId, native] of Object.entries(sockets)) {
        await native.open();
        attachTestWebSocket(socket, new ConnectionContext({ id: peerId, socket: native }));
    }
    const engine = new InboxOutboxEngine();
    registerReceiptLoopCleanup([() => engine.stop()]);
    const receiptObservations: WsQueueBoxServerReceiptObservation[] = [];
    const service = createDefaultWsQueueBoxServerService({
        inboundVolatileStores: undefined,
        outbox: new InMemoryQueueBox(),
        socket,
        name: 'server',
        queueEngine: engine,
        inboundStores: createReceiptLoopInboundStores('server'),
        forwardsRoomScopedMessages: false,
        capturedRecipientEligibilityFilters: fanout === 'outbox' ? filters : undefined,
        receiptObserver: (observation) => receiptObservations.push(observation),
        targetResolver: {
            requiresFrozenAudience: () => false,
            resolvePeerIdForConnection: (connectionId) => connectionId,
            resolvePeerRecipients: (peerId) => [{ peerId, connectionId: peerId }],
            resolveGroupRecipients: () => ['a', 'b', 'c'].map((peerId) => ({ peerId, connectionId: peerId }))
        },
        readAuthenticatedConnectionScope: (connection) =>
            socket.connections.get(connection.id) === connection
                ? { scope: { applicationId: 'app', workspaceId: 'workspace' }, expiresAtEpochMs: Number.MAX_SAFE_INTEGER }
                : undefined
    });
    registerReceiptLoopCleanup([() => service.dispose()]);
    installReceiptLoopRouter(service, fanout, () => room);
    engine.start();
    return {
        engine,
        sockets,
        receiptObservations,
        setRoom: (next) => {
            room = next;
        },
        disconnect: (peerId) => {
            left.add(peerId);
        }
    };
}

function installReceiptLoopRouter(service: WsQueueBoxServerService, fanout: 'live-only' | 'outbox', getRoom: () => GroupSnapshot): void {
    new RallarServerWsRouter(service, {
        grantedTopics: new WsGrantedTopicSet(),
        fastMessages: NO_FAST_MESSAGES,
        defaultFanout: fanout,
        authorizeRoomMessage: createGroupRoomWsAuthorizer({
            readPublicationAuthority: () => Promise.reject(new Error('A members topic reads no publication authority.')),
            readGroupSnapshot: (ref) => {
                expect(ref).toEqual(ORIGIN_ROOM);
                return getRoom();
            },
            readPreActivationAppData: () => 'allowed',
            nowEpochMs: Date.now
        }),
        nowEpochMs: Date.now
    }).install();
}

async function createReceiptLoopPeer(
    peerId: string,
    settle: (settlement: ALDeliverySettlement) => void,
    readSubmissionIneligibility: WsQueueBoxClientService.Dependencies['readSubmissionIneligibility'],
    sharedOutboundStores?: ALOutboundRuntimeStores<ALOutboundTransportMessage>
): Promise<ReceiptLoopPeer> {
    const socket = new JsonWebSocketClient(`ws://client/${peerId}`, createPassThroughTransportFaultPort());
    registerReceiptLoopCleanup([() => socket.close()]);
    const native = await openConnectingWebSocket(socket, socket.connect());
    const engine = new InboxOutboxEngine();
    registerReceiptLoopCleanup([() => engine.stop()]);
    const inboundStores = createReceiptLoopInboundStores(peerId);
    const outboundStores = sharedOutboundStores ?? createDefaultInMemoryALOutboundRuntimeStores({
        namespace: `receipt-loop/${peerId}/ws-outbound`,
        nowMs: Date.now,
        decodePrepared: decodeALOutboundTransportMessage
    });
    const settlements: ALDeliverySettlement[] = [];
    const skips: string[] = [];
    const firstSubmission = Promise.withResolvers<void>();
    const ws = createDefaultWsQueueBoxClientService({
        qosProvider: {},
        outbox: new InMemoryQueueBox(),
        socket,
        sessionId: peerId,
        serverPeerId: 'server',
        inboundStores,
        outboundStores,
        queueEngine: engine,
        readSubmissionIneligibility,
        onOrderingSkip: (skip) => {
            skips.push(`ws told ${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
        },
        outboundSettlements: (settlement) => {
            settlements.push(settlement);
            settle(settlement);
            if (settlement.kind === 'attempt-settled' && settlement.outcome === 'sent') {
                firstSubmission.resolve();
            }
        }
    });
    registerReceiptLoopCleanup([() => ws.close()]);
    ws.enableDefaultCallbacks();
    engine.start();
    return { ws, socket: native, engine, inboundStores, outboundStores, settlements, firstSubmission: firstSubmission.promise, skips };
}

interface ReceiptLoopReceiverInput {
    readonly peerId: 'b' | 'c';
    readonly snapshot: GroupSnapshot;
    /** What the receiver's RTC lane draws for its gaps' stretch. */
    readonly gapDraw: number;
    readonly receiptProofs: ALInboundReceiptProofs;
    /** It keeps volatile messages in a memory pair, as a browser does, whose lane confirms a message before it hands it on. */
    readonly closesBeforeDelivery: boolean;
    readonly readSubmissionIneligibility: WsQueueBoxClientService.Dependencies['readSubmissionIneligibility'];
}

/** Plans a copy as the browser's RTC carrier does, under the one room the loop runs in. */
function createReceiptLoopReceiverPlanner(
    peerId: string,
    snapshot: GroupSnapshot
): ALInboundMessageRuntime.Dependencies['planIncomingMessage'] {
    return (message, source, observations) => {
        const fromPeerId = source.kind === 'trusted-server' ? undefined : source.peerId;
        return toRtcRoomSnapshotHandlingPlan(
            planALMessageHandling(message, { ...observations, selfPeerId: peerId, fromPeerId }),
            computeRtcRoomSnapshotAdmission({
                message,
                snapshot,
                selfPeerId: peerId,
                fromPeerId,
                recipientPeerId: undefined,
                ingressHopVerdict: 'judged',
                layoutChanges: { transitions: [], replacedLayoutOverlapMs: 15_000, planned: null },
                overlay: undefined,
                nowMs: observations.nowMs
            }),
            fromPeerId
        );
    };
}

async function createReceiptLoopReceiver(input: ReceiptLoopReceiverInput): Promise<ReceiptLoopReceiver> {
    const { peerId, snapshot, readSubmissionIneligibility } = input;
    const peer = await createReceiptLoopPeer(peerId, () => {}, readSubmissionIneligibility);
    const delivered: string[] = [];
    const businessDelivery = Promise.withResolvers<void>();
    const closed = Promise.withResolvers<void>();
    const rtcControls: ALMessage[] = [];
    peer.ws.onAnyInboxMessageDo('application', {
        onMessage: async (message) => {
            delivered.push(message.payload.resource);
            businessDelivery.resolve();
        }
    });
    const verifier = new RtcPublicationProofVerifier({
        crypto: toPublicationVerificationCrypto(ROOM_PUBLICATION_CRYPTO.subtle),
        findGroupSnapshot: () => snapshot
    });
    const rtc = new ALInboundMessageRuntime({
        appHandOvers: AL_SESSION_NO_APP_HAND_OVERS,
        readUpstreamPeerId: () => undefined,
        readGapNackRelayHops: () => AL_GAP_NACK_RELAY_HOP_LIMIT,
        isRoutedPeerReady: () => false,
        isLayoutChildPeer: () => false,
        receiptProofs: input.receiptProofs,
        orderingObserver: 'addressed',
        onOrderingSkip: (skip) => {
            peer.skips.push(`rtc told ${skip.reason} ${skip.fromSeq}-${skip.throughSeq}`);
        },
        ...createDefaultALInboundRuntimeResources({
            selfPeerId: peerId,
            stores: peer.inboundStores,
            volatileStores: input.closesBeforeDelivery
                ? createVolatileALInboundRuntimeStores({ nowMs: Date.now, workNowMs: Date.now, namespace: `receipt-loop/${peerId}/volatile` }, undefined)
                : undefined,
            random: () => input.gapDraw,
            queueEngine: peer.engine,
            toInboxEntry: (message) => QueueBoxUtilities.toResourceEntryFromMsg(message, 'rtc-inbox', Temporal.Now.instant())
        }),
        carrier: 'rtc',
        // As the browser's RTC carrier does, it verifies the origin's publisher proof of a receipted room send (D756).
        verifyPublicationProof: async (message) => await verifier.verifyPublicationProof(message, { nowMs: Date.now }),
        planIncomingMessage: createReceiptLoopReceiverPlanner(peerId, snapshot),
        dispatchInboxEntry: async (entry) => {
            if (input.closesBeforeDelivery) {
                await closed.promise;
                return;
            }
            delivered.push(decodePersistedALMessage(entry.resource).payload.resource);
            businessDelivery.resolve();
        },
        sendControlMessages: async (messages) => {
            rtcControls.push(...messages);
        },
        diagnostics: undefined
    });
    registerReceiptLoopCleanup([() => rtc.dispose(), () => closed.resolve()]);
    return { ...peer, rtc, delivered, rtcControls, businessDelivery: businessDelivery.promise };
}

function createReceiptLoopOrigin(
    owners: Pick<ReceiptLoopOrigin, 'ws' | 'rtc' | 'registry'>,
    expectation: ReceiptLoopExpectation
): ReceiptLoopOrigin {
    const rtcAdmissions: ALMessage[] = [];
    const roomView: ReceiptLoopOrigin['roomView'] = { activeSessions: createOriginSnapshot(['a', 'b', 'c'], 4).activeSessions };
    const middleware = createDefaultApiMiddlewareTestDouble({
        session: { sessionId: 'a' },
        middleware: {
            wsTopicPolicy: { defaultFanout: expectation.readFanout ?? expectation.fanout ?? 'live-only' },
            qboxEngine: { wake: () => owners.ws.engine.wake() },
            webSocketQueueBox: {
                enqueueOutboxIfAbsent: (message) => owners.ws.ws.enqueueOutboxIfAbsent(message),
                enqueueHandedOverIfAbsent: (message) => owners.ws.ws.enqueueHandedOverIfAbsent(message)
            },
            rtcRxStreamer: {
                enqueueOutboxIfAbsent: async (message, gap) => {
                    const admission = await owners.rtc.manager.enqueueLegIfAbsent(message, gap ?? 'hold');
                    rtcAdmissions.push(admission.message);
                    return admission;
                },
                handOverOutbox: (msgId) => owners.rtc.manager.handOver(msgId)
            }
        }
    });
    const feed = new BrowserDeliverySettlements();
    const sessionDeliveries = new BrowserSessionDeliveries(owners.registry, {
        deliverySettlements: feed,
        readMiddleware: () => middleware,
        readRtcCaptureReceipt: () => undefined
    }, () => middleware.session);
    sessionDeliveries.beginSession(middleware.session);
    feed.open(sessionDeliveries.observers, { relaySettlement: () => {} });
    const dispatch = new BrowserRallarMessageDispatch({
        deliveries: owners.registry,
        sessionDeliveries,
        publicationStages: new BrowserPublicationStages(),
        readRoomSessions: () => roomView.activeSessions,
        readPublicationPermissions: () => undefined
    });
    const message = createReceiptLoopMessage(expectation);
    const delivery: BrowserRallarMessageDispatch.Delivery = {
        requestedConfiguration: undefined,
        rtcCapture: { status: 'unavailable', reason: 'absent' },
        context: middleware,
        carrier: 'rtc',
        message,
        canFallback: true,
        admittedCopy: false,
        payloadIssues: [],
        access: 'members',
        onStorageUnavailable: 'refuse',
        publication: undefined
    };
    return {
        ...owners,
        dispatch,
        delivery,
        handle: owners.registry.open({ message: delivery.message, carrier: 'rtc', readDeadlineEpochMs: Date.now }),
        rtcAdmissions,
        roomView
    };
}

function createReceiptLoopMessage(expectation: ReceiptLoopExpectation): ALMessage {
    const message = newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: 'a',
            route: { topicId: 'room.ar-eye-hunter.director', resourceId: 'start', contextId: 'room' },
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: { start: true },
            options: {
                ack: expectation.mode === 'leader' ? 'group-leader' : 'all-logical-recipients',
                reliability: 'at-least-once',
                ttlMs: 30_000,
                qos: { durability: { algo: 'volatile' } },
                ...(expectation.orderedSeq === undefined ? {} : { orderingKey: ORDERED_TRACK_KEY, seq: expectation.orderedSeq })
            }
        }
    );
    expect(message.constraints?.expiresAtMs).toBe(Date.now() + 30_000);
    return message;
}

function createReceiptLoopInboundStores(peerId: string): ALInboundRuntimeStores {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
    return {
        admissionStore: createALInboundAdmissionStore({
            namespace: `receipt-loop/${peerId}`,
            nowMs: Date.now,
            backend,
            orderingTrackTtlMs: 60_000,
            supersedenceTrackTtlMs: 60_000,
            retention: normalizeALRuntimeStoreRetention(),
            maxOrderingTracks: undefined,
            maxDeliveredMarkers: undefined
        }),
        workQueue: backend.workQueue
    };
}

/** The origin sees `peerId` in the room under another stay from now on. */
function setNewStay({ origin: { roomView } }: ReceiptLoop, peerId: 'b' | 'c'): void {
    roomView.activeSessions = roomView.activeSessions.map((session) =>
        session.sessionId === peerId ? { ...session, generationId: crypto.randomUUID(), generationVersion: session.generationVersion + 1 } : session
    );
}

/** The page of `peerId` loads again: the same session with empty stores, under a new stay. */
async function reloadReceiver(loop: ReceiptLoop, peerId: 'b' | 'c'): Promise<void> {
    setNewStay(loop, peerId);
    loop.receivers[peerId] = await createReceiptLoopReceiver({
        peerId,
        snapshot: createOriginSnapshot(['a', 'b', 'c'], 4),
        gapDraw: LATE_GIVE_UP_DRAW,
        receiptProofs: RECEIVER_RECEIPT_PROOFS,
        closesBeforeDelivery: false,
        readSubmissionIneligibility: () => undefined
    });
}

async function deliverRtcThenWs(loop: ReceiptLoop): Promise<void> {
    await deliverOriginalRtcMessage(loop);
    await exhaustRtcAndAdmitWsFallback(loop);
    await deliverWsDuplicates(loop);
}

async function deliverOriginalRtcMessage(loop: ReceiptLoop): Promise<void> {
    loop.origin.dispatch.send(loop.origin.delivery);
    // The origin's first admission signs this receipted send with real WebCrypto (D758).
    await loop.clock.advanceUntil(() => (['b', 'c'] as const).every((peerId) => loop.origin.rtc.channels[peerId]!.sent.length > 0));
    for (const peerId of ['b', 'c'] as const) {
        const message = loop.origin.rtc.channels[peerId]!.sent[0]!;
        expect(message).toBeDefined();
        expect(message.targets).toEqual({
            mode: 'multicast',
            groupRef: { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' },
            recipientPeerIds: loop.expectation.expectedRecipientPeerIds,
            snapshotVersion: 4
        });
        expect((await loop.receivers[peerId].rtc.admitIncomingMessage(message, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
    }
    await loop.clock.advanceUntil(() =>
        (['b', 'c'] as const).every((peerId) => loop.receivers[peerId].delivered.length >= loop.expectation.delivered[peerId].length)
    );
    expect(loop.receivers.b.delivered).toEqual(loop.expectation.delivered.b);
    expect(loop.receivers.c.delivered).toEqual(loop.expectation.delivered.c);
    if (loop.expectation.mode === 'receiver') {
        await loop.clock.advanceUntil(() => loop.receivers.b.rtcControls.length > 0);
        const firstRtcAck = loop.receivers.b.rtcControls.find((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID)!;
        expect(firstRtcAck).toBeDefined();
        await loop.origin.rtc.manager.acceptControlMessage(firstRtcAck);
    }
    expect(loop.origin.handle.lifecycle().state).toBe('transport-accepted');
    expect(await loop.origin.rtc.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: loop.origin.handle.msgId })).toMatchObject({
        mode: loop.expectation.mode,
        expectedPeerIds: loop.expectation.expectedRecipientPeerIds,
        ackedPeerIds: loop.expectation.initialConfirmedPeerIds,
        timeoutMs: 2_000,
        maxAttempts: 3
    });
}

type OrderedRoute = 'ws' | 'rtc-with-ws-fallback';

/** The origin's seq on the ordered track, which each of `recipients` is handed; the server records whom it sent it. */
async function deliverOrdered(loop: ReceiptLoop, route: OrderedRoute, seq: number, recipients: readonly ('b' | 'c')[]): Promise<void> {
    if (route === 'rtc-with-ws-fallback') {
        await loop.origin.rtc.manager.enqueueLegIfAbsent(createOrderedPredecessor(seq, 'at-least-once'), 'hold');
        await loop.clock.advanceBy(100);
    }
    else {
        await loop.origin.ws.ws.enqueueOutboxIfAbsent(createOrderedPredecessor(seq, 'at-least-once'));
        await submitToServer(loop, seq);
    }
    for (const peerId of recipients) {
        const readCopy = () =>
            (route === 'ws' ? loop.server.sockets[peerId].sent.map(decodePersistedALMessage) : loop.origin.rtc.channels[peerId]!.sent)
                .find((message) => message.ordering?.seq === seq);
        await loop.clock.advanceUntil(() => readCopy() !== undefined);
        const { rtc, ws } = loop.receivers[peerId];
        const admitted = route === 'ws'
            ? await ws.acceptIncomingMessage(readCopy()!)
            : await rtc.admitIncomingMessage(readCopy()!, { kind: 'rtc-peer', peerId: 'a' });
        expect(admitted.right?.kind).toBe('admitted');
    }
    await loop.clock.advanceBy(100);
}

/** The server receives the origin's frame of the ordered track's `seq`. */
async function submitToServer(loop: ReceiptLoop, seq: number): Promise<void> {
    const readFrame = () => loop.origin.ws.socket.sent.find((frame) => decodePersistedALMessage(frame).ordering?.seq === seq);
    await loop.clock.advanceUntil(() => readFrame() !== undefined);
    await loop.server.sockets.a.receive(readFrame()!);
}

/** The origin sends the loop's message: `ws` to the server, the fallback over RTC, where every copy is lost. */
async function sendLoopMessage(loop: ReceiptLoop, route: OrderedRoute): Promise<void> {
    if (route === 'ws') {
        loop.origin.dispatch.send({ ...loop.origin.delivery, carrier: 'ws', canFallback: false });
        await submitToServer(loop, loop.expectation.orderedSeq!);
        return;
    }
    loop.origin.dispatch.send(loop.origin.delivery);
    await loop.clock.advanceUntil(() => loop.origin.rtc.channels.b!.sent.some((message) => message.id.msgId === loop.origin.handle.msgId));
}

/** The server and the origin see `peerIds` in the room from now on; each receiver's page sees the whole room throughout. */
function acceptRoom(loop: ReceiptLoop, peerIds: readonly string[]): void {
    const snapshot = createOriginSnapshot(peerIds, 4);
    loop.server.setRoom(snapshot);
    loop.origin.rtc.groups.accept('room', snapshot);
    loop.origin.roomView.activeSessions = snapshot.activeSessions;
}

/** The loop's ordered message reaches b, whose answer the origin records, and is lost on its way to c. */
async function confirmAtBAndLoseAtC(loop: ReceiptLoop): Promise<void> {
    const { b } = loop.receivers;
    const isLoopMessage = (message: ALMessage) => message.id.msgId === loop.origin.handle.msgId;
    loop.origin.dispatch.send(loop.origin.delivery);
    await loop.clock.advanceUntil(() => (['b', 'c'] as const).every((peerId) => loop.origin.rtc.channels[peerId]!.sent.some(isLoopMessage)));
    const copy = loop.origin.rtc.channels.b!.sent.find(isLoopMessage)!;
    expect((await b.rtc.admitIncomingMessage(copy, { kind: 'rtc-peer', peerId: 'a' })).right?.kind).toBe('admitted');
    await loop.clock.advanceUntil(() => b.rtcControls.length > 0);
    await loop.origin.rtc.manager.acceptControlMessage(b.rtcControls[0]!);
}

/** What `peerId` answers the server's copy of the loop's message, each a status or a reason; the server hears it. */
async function readAnswersToServerCopy(loop: ReceiptLoop, peerId: 'b' | 'c'): Promise<readonly string[]> {
    const receiver = loop.receivers[peerId];
    const readCopy = () => loop.server.sockets[peerId].sent.map(decodePersistedALMessage).find((message) => message.id.msgId === loop.origin.handle.msgId);
    await loop.clock.advanceUntil(() => readCopy() !== undefined);
    await receiver.ws.acceptIncomingMessage(readCopy()!);
    await loop.clock.advanceBy(100);
    for (const frame of receiver.socket.sent) {
        await loop.server.sockets[peerId].receive(frame);
    }
    return receiver.socket.sent.map((frame) => JSON.parse(decodePersistedALMessage(frame).payload.resource)).map(({ status, reason }) => status ?? reason);
}

function createOrderedPredecessor(seq: number, reliability: 'best-effort' | 'at-least-once'): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'room.ar-eye-hunter.director', resourceId: `before-start-${seq}`, contextId: 'room' },
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.message.v1',
        resource: { beforeStart: seq },
        options: { ack: 'none', reliability, ttlMs: 30_000, orderingKey: ORDERED_TRACK_KEY, seq }
    });
}

/** The origin's seq on the ordered track, sent before the receipt loop's message and lost on the way to c. */
async function sendOrderedPredecessorToC(loop: ReceiptLoop, seq: number): Promise<ALMessage> {
    const sentBefore = loop.origin.rtc.channels.c!.sent.length;
    await loop.origin.rtc.manager.enqueueLegIfAbsent(
        createOrderedPredecessor(seq, 'best-effort'),
        'hold'
    );
    await loop.clock.advanceBy(100);
    const predecessor = loop.origin.rtc.channels.c!.sent[sentBefore];
    expect(predecessor?.ordering?.seq).toBe(seq);
    return predecessor!;
}

async function exhaustRtcReceipt(loop: ReceiptLoop): Promise<void> {
    const { admissionStore, queueEngine } = loop.origin.rtc.resources;
    const receiptRef = { originPeerId: 'a', msgId: loop.origin.handle.msgId };
    await queueEngine.stop();
    // The exhaustion keeps the receipt row as its final snapshot: the stored message's marker says it ended.
    const isEnded = async () => (await admissionStore.readStoredMessage(receiptRef.msgId))?.ended === true;
    let pending = await admissionStore.readPendingAck(receiptRef);
    while (pending !== undefined && !(await isEnded())) {
        expect(pending.deadlineAtMs).toBeGreaterThan(Date.now());
        await loop.clock.advanceBy(pending.deadlineAtMs - Date.now());
        let created: boolean;
        do {
            created = await queueEngine.runOnce();
            // The pass schedules work; stopping its automatic scheduler joins the actual tasks it started.
            await queueEngine.stop();
        }
        while (created);
        pending = await admissionStore.readPendingAck(receiptRef);
    }
}

async function exhaustRtcAndAdmitWsFallback(loop: ReceiptLoop): Promise<void> {
    await expectServerForwards(loop, await handOverToServer(loop));
}

/** The RTC leg ends its receipt unconfirmed, and the server receives the one copy the origin hands over. */
async function handOverToServer(loop: ReceiptLoop): Promise<ALMessage> {
    const pollingEngines = [loop.server.engine, loop.origin.ws.engine, loop.receivers.b.engine, loop.receivers.c.engine];
    await Promise.all(pollingEngines.map((engine) => engine.stop()));
    await exhaustRtcReceipt(loop);
    await loop.origin.ws.firstSubmission;
    for (const engine of pollingEngines) {
        engine.start();
    }
    expect(loop.origin.rtc.settlements).toContainEqual(expect.objectContaining({
        kind: 'receipt-exhausted',
        msgId: loop.origin.handle.msgId
    }));
    const submittedFrames = loop.origin.ws.socket.sent
        .filter((frame) => decodePersistedALMessage(frame).id.msgId === loop.origin.handle.msgId);
    expect(submittedFrames).toHaveLength(1);
    const submittedFrame = submittedFrames[0]!;
    const submitted = decodePersistedALMessage(submittedFrame);
    expect(toALOriginUnstatedMessage(submitted)).toEqual(toHandedOverCopy(loop));
    expect(submitted.constraints?.expiresAtMs).toBe(loop.origin.delivery.message.constraints?.expiresAtMs);
    expect(await loop.origin.rtc.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: submitted.id.msgId })).toBeUndefined();
    await loop.server.sockets.a.receive(submittedFrame);
    return submitted;
}

/** The server forwards the copy to whom it names and to nobody else, and the origin joins its receipt. */
async function expectServerForwards(loop: ReceiptLoop, submitted: ALMessage): Promise<void> {
    const forwardedTo = (peerId: 'b' | 'c') =>
        loop.server.sockets[peerId].sent.some((frame) => decodePersistedALMessage(frame).id.msgId === submitted.id.msgId);
    // The server admits the signed WS copy after a real WebCrypto verify, which fake time alone does not wait for.
    await loop.clock.advanceUntil(() => loop.expectation.handedOverPeerIds.every(forwardedTo));
    expect(
        loop.server.sockets.a.sent.map(decodePersistedALMessage)
            .filter((message) => message.id.msgId === submitted.id.msgId)
    ).toEqual([]);
    for (const peerId of ['b', 'c'] as const) {
        const businessIds = loop.server.sockets[peerId].sent.map(decodePersistedALMessage)
            .filter((message) => message.id.msgId === submitted.id.msgId).map((message) => message.id.msgId);
        expect(businessIds).toEqual(loop.expectation.handedOverPeerIds.includes(peerId) ? [submitted.id.msgId] : []);
    }
    await returnReceiptToOrigin(loop, 'admitted');
    expect(loop.origin.handle.lifecycle()).toMatchObject({
        state: 'transport-accepted',
        evidence: {
            carrierFallback: { from: 'rtc', to: 'ws', reason: 'receipt-exhausted' },
            receiptMode: loop.expectation.mode,
            expectedRecipientPeerIds: loop.expectation.expectedRecipientPeerIds,
            confirmedRecipientPeerIds: loop.expectation.initialConfirmedPeerIds.filter((peerId) => !loop.expectation.handedOverPeerIds.includes(peerId)),
            unconfirmedRecipientPeerIds: loop.expectation.handedOverPeerIds
        }
    });
}

/**
 * The copy the origin hands to WS: a message with confirmed recipients names the rest and carries no publisher proof,
 * which signed the whole audience; one that names the whole room goes as RTC admitted it.
 */
function toHandedOverCopy(loop: ReceiptLoop): ALMessage {
    const admitted = decodePersistedALMessage(JSON.stringify(loop.origin.rtcAdmissions[0]));
    if (loop.expectation.handedOverPeerIds.length === loop.expectation.expectedRecipientPeerIds.length) {
        return admitted;
    }
    const { proof, ...unsigned } = admitted;
    expect(proof).toBeDefined();
    return { ...unsigned, targets: { ...admitted.targets!, recipientPeerIds: loop.expectation.handedOverPeerIds } } as ALMessage;
}

async function deliverWsDuplicates(loop: ReceiptLoop): Promise<void> {
    for (const peerId of loop.expectation.handedOverPeerIds) {
        const frame = loop.server.sockets[peerId].sent.find((frame) => decodePersistedALMessage(frame).id.msgId === loop.origin.handle.msgId)!;
        expect(frame).toBeDefined();
        const accepted = await loop.receivers[peerId].ws.acceptIncomingMessage(decodePersistedALMessage(frame));
        expect(accepted.left).toBeUndefined();
        expect(accepted.right?.kind).toBe('duplicate');
    }
    await loop.clock.advanceBy(100);
    expect(loop.receivers.b.delivered).toEqual(loop.expectation.delivered.b);
    expect(loop.receivers.c.delivered).toEqual(loop.expectation.delivered.c);
}

/** Every ACK the receiver submitted to the server. */
function readSubmittedAcks(receiver: ReceiptLoopReceiver): readonly ALMessage[] {
    return receiver.socket.sent.map(decodePersistedALMessage).filter((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID);
}

function readSubmittedAck(receiver: ReceiptLoopReceiver, peerId: 'b' | 'c'): ALMessage {
    const message = receiver.socket.sent.map(decodePersistedALMessage).find((message) => message.payload.typeId === AL_CONTROL_ACK_TYPE_ID)!;
    expect(message).toBeDefined();
    expect(message.id.senderId).toBe(peerId);
    expect(decodeALAckPayload(JSON.parse(message.payload.resource))).toMatchObject({
        fromPeerId: peerId,
        toPeerId: 'a',
        originPeerId: 'a',
        logicalRecipientPeerId: peerId,
        carrier: 'ws',
        status: 'delivered'
    });
    return message;
}

async function returnAckToServer(loop: ReceiptLoop, peerId: 'b' | 'c', ack: ALMessage): Promise<void> {
    const frame = loop.receivers[peerId].socket.sent
        .find((frame) => decodePersistedALMessage(frame).id.msgId === ack.id.msgId)!;
    expect(frame).toBeDefined();
    await loop.server.sockets[peerId].receive(frame);
    expect(loop.server.receiptObservations).toContainEqual(expect.objectContaining({
        kind: 'socket-decision',
        controlMsgId: ack.id.msgId,
        connectionId: peerId,
        fromPeerId: peerId,
        authenticatedScope: { applicationId: 'app', workspaceId: 'workspace' },
        scopeDisposition: 'authorized',
        outcome: 'control'
    }));
}

function readServerReceipts(server: ReceiptLoopServer): readonly ALReceiptPayload[] {
    return server.sockets.a.sent.map(decodePersistedALMessage)
        .filter((message) => message.payload.typeId === AL_CONTROL_RECEIPT_TYPE_ID)
        .map((message) => decodeALReceiptPayload(JSON.parse(message.payload.resource)));
}

async function returnReceiptToOrigin(loop: ReceiptLoop, phase: ALReceiptPayload['phase']): Promise<void> {
    const frame = loop.server.sockets.a.sent.find((frame) => {
        const message = decodePersistedALMessage(frame);
        return message.payload.typeId === AL_CONTROL_RECEIPT_TYPE_ID && decodeALReceiptPayload(JSON.parse(message.payload.resource)).phase === phase;
    })!;
    const message = decodePersistedALMessage(frame);
    expect(decodeALReceiptPayload(JSON.parse(message.payload.resource))).toMatchObject({
        msgId: loop.origin.handle.msgId,
        originPeerId: 'a',
        expectedRecipientPeerIds: loop.expectation.handedOverPeerIds,
        snapshotVersion: 4,
        phase
    });
    await loop.origin.ws.socket.receive(frame);
}

function registerReceiptLoopCleanup(disposals: readonly (() => void | Promise<void>)[]): void {
    onTestFinished(async (context) => {
        const primaryFailed = context.task.result?.state === 'fail';
        const outcomes = await Promise.allSettled(disposals.map((dispose) => Promise.resolve().then(dispose)));
        const failures: Error[] = [];
        for (const outcome of outcomes) {
            if (outcome.status === 'rejected') {
                failures.push(toError(outcome.reason));
            }
        }
        console.info('Cross-carrier receipt cleanup joined', JSON.stringify({ owners: disposals.length, failures: failures.length, primaryFailed }));
        if (failures[0] !== undefined && !primaryFailed) {
            throw failures[0];
        }
    });
}
