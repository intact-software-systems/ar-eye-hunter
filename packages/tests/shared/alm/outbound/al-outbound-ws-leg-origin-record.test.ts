import { describe, expect, it, vi } from 'vitest';

import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALRoute,
    type ALAckMode,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { newALNackControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import { resolveALOrderingPriorSeq, type ALOrderingTrackSnapshot } from '@shared/al-contracts/al-runtime.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { computeALOrderingObservation, type ALOrderingAcceptance } from '@shared/alm/compute-al-ordering-observation.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import type { ALOutboundMessageRuntime } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toWsQueueBoxServerRecipientCopy } from '@shared/services/ws-queue-box-server/scope/to-ws-queue-box-server-recipient-copy.ts';

import { toTestALNackPayload } from '../../../al-control-test-payloads.ts';
import '../../../setup-browser-indexeddb.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    signRoomNackPayload,
    type RtcOriginOverlayFixture
} from '../../multicast/rtc-origin-overlay-fixture.ts';
import {
    createFirstServerReceipt,
    createOutboundTestRuntimeFor,
    createServerOrderingReport,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner,
    holdOutboundClaims,
    type SharedHeadCarrierStores
} from '../outbound-runtime-test-fixture.ts';

/** The browser session both carriers send for. */
const SESSION_ID = 'a';

describe('the WS leg of a session whose carriers share a track: the origin\'s record and carrier prior', () => {
    it('states, on a fresh WS-leg send, every recipient\'s last RTC sequence and the last sequence WS sent before', async () => {
        const { ws, origin } = createFallbackSession();
        await sendOnRtc(origin, 'rtc-1', 1);

        const second = await sendOnWs(ws, createRoomBroadcast('fallback-2'));
        const third = await sendOnWs(ws, createRoomBroadcast('fallback-3'));
        await sendOnRtc(origin, 'rtc-4', 2);
        const fifth = await sendOnWs(ws, createRoomBroadcast('fallback-5'));

        expect(second.ordering).toMatchObject({
            seq: 2,
            originPriorSeqByRecipient: { b: 1, c: 1, d: 1 },
            carrierPriorSeq: 0
        });
        expect(third.ordering).toMatchObject({
            seq: 3,
            originPriorSeqByRecipient: { b: 1, c: 1, d: 1 },
            carrierPriorSeq: 2
        });
        expect(fifth.ordering).toMatchObject({
            seq: 5,
            originPriorSeqByRecipient: { b: 4, c: 4, d: 4 },
            carrierPriorSeq: 3
        });
    });

    it('states an empty record on a WS-leg send of a track RTC never sent', async () => {
        const { ws } = createFallbackSession();

        const first = await sendOnWs(ws, createRoomBroadcast('fallback-1'));

        expect(first.ordering).toMatchObject({ seq: 1, originPriorSeqByRecipient: {}, carrierPriorSeq: 0 });
    });

    it('states, on a handed-over RTC envelope, each frozen recipient\'s last RTC sequence before the envelope\'s own', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);

        const copy = await handOver(session, 'rtc-2');

        // The RTC-minted sequence and record stay; 1 may still be in flight to every recipient over RTC.
        expect(copy.ordering).toMatchObject({
            seq: 2,
            originPriorSeqByRecipient: { b: 1, c: 1, d: 1 },
            carrierPriorSeq: 0
        });
        // The server never sent d anything, yet d waits for the RTC frame.
        expect(toServerCopyPriorSeq(copy, 'd', { b: 0, c: 0, d: 0 })).toBe(1);
    });

    it('states nothing, on a handed-over RTC envelope, for a sequence the receipt named over WS', async () => {
        const session = createFallbackSession();
        const fallback = createRoomBroadcast('fallback-1', 'all-logical-recipients');
        await sendOnWs(session.ws, fallback);
        // The server routed the WS leg to b and c only: d was never sent 1.
        await session.ws.acceptServerControl(createFirstServerReceipt({ message: fallback, phase: 'admitted', expectedRecipientPeerIds: ['b', 'c'] }));

        const copy = await handOver(session, 'rtc-2');

        // The server's receipt confirmed it holds 1, so the copy names no WS send before it.
        expect(copy.ordering).toMatchObject({ seq: 2, carrierPriorSeq: 0 });
        expect(copy.ordering?.originPriorSeqByRecipient).toEqual({});
        expect(toServerCopyPriorSeq(copy, 'd', { b: 1, c: 1, d: 0 })).toBe(0);
    });

    it('states nothing, on a handed-over RTC envelope, for a WS send no receipt named: d left out of 1 never waits for it', async () => {
        const session = createFallbackSession();
        await sendOnWs(session.ws, createRoomBroadcast('fallback-1', 'none'));

        const copy = await handOver(session, 'rtc-2');

        expect(copy.ordering).toMatchObject({ seq: 2, carrierPriorSeq: 1 });
        expect(copy.ordering?.originPriorSeqByRecipient).toEqual({});
        expect(toServerCopyPriorSeq(copy, 'd', { b: 1, c: 1, d: 0 })).toBe(0);
    });

    it('states nothing, on a fresh WS-leg send, for a handed-over sequence, and counts it as the carrier prior', async () => {
        const session = createFallbackSession();
        await handOver(session, 'rtc-1');

        const second = await sendOnWs(session.ws, createRoomBroadcast('fallback-2'));

        expect(second.ordering).toMatchObject({ seq: 2, carrierPriorSeq: 1 });
        expect(second.ordering?.originPriorSeqByRecipient).toEqual({});
        // The server's dequeue of 1 dropped d: d never waits for it.
        expect(toServerCopyPriorSeq(second, 'd', { b: 1, c: 1, d: 0 })).toBe(0);
    });

    it('states, on a fresh WS-leg send, the last RTC sequence below a handed-over one', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);
        await handOver(session, 'rtc-2');

        const third = await sendOnWs(session.ws, createRoomBroadcast('fallback-3'));

        expect(third.ordering).toMatchObject({
            seq: 3,
            originPriorSeqByRecipient: { b: 1, c: 1, d: 1 },
            carrierPriorSeq: 2
        });
    });

    it('counts a hand-over that commits between a fresh WS-leg send\'s read and its commit in that send\'s carrier prior', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);
        const { message: rtc } = await session.origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2'), 'hand-over');
        session.handedOver.add(rtc.id.msgId);
        const freshCommit = holdNextWrite(session.backend);

        const fresh = sendOnWs(session.ws, createRoomBroadcast('fallback-3'));
        await freshCommit.held;
        await sendOnWs(session.ws, rtc);
        freshCommit.release();

        // The hand-over moved the sender version the fresh send read, so its commit conflicts and it reads again.
        expect((await fresh).ordering).toMatchObject({
            seq: 3,
            originPriorSeqByRecipient: { b: 1, c: 1, d: 1 },
            carrierPriorSeq: 2
        });
    });

    it('admits a volatile handed-over envelope on the durable lane, and counts it as the next WS send\'s carrier prior', async () => {
        const session = createFallbackSession();
        const { message: rtc } = await session.origin.manager.enqueueLegIfAbsent(
            createRoomMulticast('rtc-1', 'volatile'),
            'hand-over'
        );
        session.handedOver.add(rtc.id.msgId);

        const handedOver = await session.ws.enqueueIfAbsent(rtc);
        const second = await sendOnWs(session.ws, createRoomBroadcast('fallback-2'));

        expect(handedOver.verdict).toMatchObject({ kind: 'admitted', durable: true });
        expect(handedOver.message.ordering?.seq).toBe(1);
        expect(second.ordering).toMatchObject({ seq: 2, carrierPriorSeq: 1 });
    });

    it('states no word on a fresh WS-leg send whose sequence skips sequences no carrier admitted', async () => {
        const { ws } = createFallbackSession();
        await sendOnWs(ws, createRoomBroadcast('fallback-1', undefined, 1));

        const jump = await sendOnWs(ws, createRoomBroadcast('fallback-300', undefined, 300));

        expect(jump.ordering?.seq).toBe(300);
        expect(jump.ordering?.originPriorSeqByRecipient).toBeUndefined();
        expect(jump.ordering?.carrierPriorSeq).toBeUndefined();
        // The server holding 1 keeps its own gap rule: 2 to 299 are a gap past the repair window, not an omission.
        const atServer = observeAtServer(jump, { lastContiguousSeq: 1, bufferedSeqs: [], updatedAtMs: Date.now() });
        expect(atServer.observation.status).toBe('resync-required');
    });

    it('states the word on a fresh WS-leg send that names the sequence after the head', async () => {
        const { ws } = createFallbackSession();
        await sendOnWs(ws, createRoomBroadcast('fallback-1', undefined, 1));

        const next = await sendOnWs(ws, createRoomBroadcast('fallback-2', undefined, 2));

        expect(next.ordering).toMatchObject({ seq: 2, originPriorSeqByRecipient: {}, carrierPriorSeq: 1 });
    });

    it('states nothing on the RTC leg\'s own envelope', async () => {
        const { origin } = createFallbackSession();

        const rtc = await sendOnRtc(origin, 'rtc-1', 1);

        expect(rtc.ordering?.originPriorSeqByRecipient).toBeUndefined();
        expect(rtc.ordering?.carrierPriorSeq).toBeUndefined();
    });
});

describe('a handed-over send whose WS dequeue dropped a recipient (T1 slice 5b, ruling 17)', () => {
    it('states the dropped recipient, on the track\'s next RTC send, at the last sequence it was really sent', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);
        // The RTC owner admits 2 and hands it over before its carrier sends it: only the WS leg carries 2.
        const handedOver = await handOverReceipted(session, 'rtc-2');
        expect(handedOver.ordering).toMatchObject({ seq: 2, reportAudience: true });
        // The server's dequeue of 2 dropped d: it sent 2 to b and c only.
        expect(await session.ws.acceptServerControl(createServerOrderingReport(handedOver, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        const third = await sendOnRtc(session.origin, 'rtc-3', 2);

        expect(third.ordering?.seq).toBe(3);
        // d holds 1 and was never sent 2: the record names it at 1, so it reads 2 as omitted, not as a gap.
        expect(third.ordering?.priorSeqByRecipient).toEqual({ d: 1 });
        expect(resolveALOrderingPriorSeq(third, 'd')).toBe(1);
        expect(resolveALOrderingPriorSeq(third, 'b')).toBe(2);
    });
});

describe('the WS leg\'s carrier prior: only a lower WS send the server may still be waiting for', () => {
    it('names no lower WS send whose receipt the server opened: the server holds it', async () => {
        const { ws } = createFallbackSession();
        const first = await sendOnWs(ws, createRoomBroadcast('fallback-1', 'all-logical-recipients'));
        await ws.acceptServerControl(createFirstServerReceipt({ message: first, phase: 'admitted', expectedRecipientPeerIds: ['b', 'c'] }));

        const second = await sendOnWs(ws, createRoomBroadcast('fallback-2'));

        expect(second.ordering).toMatchObject({ seq: 2, carrierPriorSeq: 0 });
    });

    it('names a lower WS send the server has not answered for yet', async () => {
        const { ws } = createFallbackSession();
        await sendOnWs(ws, createRoomBroadcast('fallback-1', 'all-logical-recipients'));

        const second = await sendOnWs(ws, createRoomBroadcast('fallback-2'));

        expect(second.ordering).toMatchObject({ seq: 2, carrierPriorSeq: 1 });
    });

    it('names the highest lower WS send the server has not answered for, below one it has', async () => {
        const { ws } = createFallbackSession();
        await sendOnWs(ws, createRoomBroadcast('fallback-1'));
        const second = await sendOnWs(ws, createRoomBroadcast('fallback-2', 'all-logical-recipients'));
        await ws.acceptServerControl(createFirstServerReceipt({ message: second, phase: 'admitted', expectedRecipientPeerIds: ['b', 'c'] }));

        const third = await sendOnWs(ws, createRoomBroadcast('fallback-3'));

        expect(third.ordering).toMatchObject({ seq: 3, carrierPriorSeq: 1 });
    });

    it('names no lower WS send that ended unanswered: the WS pair can no longer write it again', async () => {
        const { ws } = createFallbackSession();
        const first = await sendOnWs(ws, createRoomBroadcast('fallback-1'));
        expect(await ws.acceptControlMessage(toServerRefusal(first), 'trusted-server')).toEqual({ kind: 'committed' });

        const second = await sendOnWs(ws, createRoomBroadcast('fallback-2'));

        expect(second.ordering).toMatchObject({ seq: 2, carrierPriorSeq: 0 });
    });

    it('names no lower WS send a newer message superseded while it waited: the WS pair can no longer write it again', async () => {
        const attempts: (readonly [string, number | undefined])[] = [];
        const { ws } = createFallbackSession(async (_prepared, _phase, lifecycle) => {
            const { id, ordering } = lifecycle.canonicalMessage;
            attempts.push([id.msgId, ordering?.carrierPriorSeq]);
            return id.msgId === 'pose-1'
                ? { status: 'not-ready', submissionAttempted: false, retryAfterMs: 60_000 }
                : { status: 'sent', submissionAttempted: true };
        });
        await sendOnWs(ws, createLatestWinsRoomBroadcast('pose-1'));
        await vi.waitFor(() => expect(attempts).toHaveLength(1));

        await sendOnWs(ws, createLatestWinsRoomBroadcast('pose-2'));

        await vi.waitFor(() => expect(attempts).toEqual([['pose-1', 0], ['pose-2', 0]]));
    });

    it('lets a WS server that lost the track enter it at a copy whose lower WS sends it confirmed', async () => {
        const { ws } = createFallbackSession();
        const first = await sendOnWs(ws, createRoomBroadcast('fallback-1', 'all-logical-recipients'));
        await ws.acceptServerControl(createFirstServerReceipt({ message: first, phase: 'admitted', expectedRecipientPeerIds: ['b', 'c'] }));

        const second = await sendOnWs(ws, createRoomBroadcast('fallback-2'));

        expect(observeAtServerWithoutTrack(second).observation).toMatchObject({ status: 'entered', lastContiguousSeq: 2 });
    });

    it('holds, at a WS server that lost the track, a copy behind a lower WS send it never answered for', async () => {
        const { ws } = createFallbackSession();
        await sendOnWs(ws, createRoomBroadcast('fallback-1'));

        const second = await sendOnWs(ws, createRoomBroadcast('fallback-2'));

        expect(observeAtServerWithoutTrack(second).observation).toMatchObject({
            status: 'gap',
            lastContiguousSeq: 0,
            missingRanges: [{ from: 1, to: 1 }]
        });
    });
});

describe('the WS leg\'s carrier-prior walk: at most 32 lower WS sends, from the highest down', () => {
    it('reads every confirmed lower WS send up to 32, and names none', async () => {
        const session = createFallbackSession();
        await sendConfirmedOnWs(session.ws, 32);

        const next = await sendOnWs(session.ws, createRoomBroadcast('fallback-33'));

        expect(next.ordering).toMatchObject({ seq: 33, carrierPriorSeq: 0 });
    });

    it('stops after 32 confirmed lower WS sends and names the highest it read, which the server holds or can be sent', async () => {
        const session = createFallbackSession();
        await sendConfirmedOnWs(session.ws, 40);

        const next = await sendOnWs(session.ws, createRoomBroadcast('fallback-41'));

        expect(next.ordering).toMatchObject({ seq: 41, carrierPriorSeq: 40 });
    });

    it('costs a first admission the same reads behind 33 confirmed lower WS sends as behind 40', async () => {
        const reads = [];
        for (const confirmed of [33, 40]) {
            let sent = 0;
            const session = createFallbackSession(async () => {
                sent += 1;
                return { status: 'sent', submissionAttempted: true };
            });
            await sendConfirmedOnWs(session.ws, confirmed);
            await vi.waitFor(() => expect(sent).toBe(confirmed));
            // No send runs while the admission is counted: a send's own reads are not the admission's.
            const claims = holdOutboundClaims(session.wsStores);
            const before = session.wsStores.admissionStore.getReadOperationCount();
            await sendOnWs(session.ws, createRoomBroadcast(`fallback-${confirmed + 1}`));
            reads.push(session.wsStores.admissionStore.getReadOperationCount() - before);
            await claims.release(session.ws);
        }

        expect(reads[1]).toBe(reads[0]);
    });
});

describe('a WS-leg copy states its carrier prior again at each send, from reads alone', () => {
    it('sends a copy whose named lower WS send the server confirmed since its admission naming none', async () => {
        const second = await resendSecondAfterFirstSettles({ firstAck: 'all-logical-recipients', confirmFirst: true });

        expect(second.sentCarrierPriorSeqs).toEqual([1, 0]);
        // The stored copy keeps the value of its admission: the send states the current one without a write.
        expect(second.storedCarrierPriorSeq).toBe(1);
    });

    it('keeps naming a lower WS send the server has not answered for', async () => {
        const second = await resendSecondAfterFirstSettles({ firstAck: 'all-logical-recipients', confirmFirst: false });

        expect(second.sentCarrierPriorSeqs).toEqual([1, 1]);
    });

    it('keeps naming an unreceipted lower WS send while the pair can still write it', async () => {
        const second = await resendSecondAfterFirstSettles({ firstAck: 'none', confirmFirst: false });

        expect(second.sentCarrierPriorSeqs).toEqual([1, 1]);
    });
});

describe('the origin\'s word to the WS server never leaves over RTC', () => {
    it('sends the RTC copy of a canonical row that states the word without it', async () => {
        // The durable pairs share their canonical rows: a WS leg's hand-over writes the word on one the RTC pair, its
        // own hand-over failed and its owner alive, may still send from.
        const stores = createSharedHeadCarrierStores(
            SESSION_ID,
            new InMemoryAdmissionBackend(
                createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())),
                Date.now
            )
        );
        const stated: ALMessage = {
            ...createRoomBroadcast('stated-3'),
            ordering: { orderingKey: 'chat', seq: 3, originPriorSeqByRecipient: { b: 2 }, carrierPriorSeq: 1 }
        };
        const sent: ALMessage[] = [];
        const rtc = createOutboundTestRuntimeFor({
            stores: stores.rtc,
            carrier: 'rtc',
            decodePreparedMessage: decodeALOutboundTransportMessage,
            planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID, new Set([stated.id.msgId])),
            sendPreparedMessage: async (_prepared, _phase, lifecycle) => {
                sent.push(lifecycle.canonicalMessage);
                return { status: 'sent', submissionAttempted: true };
            }
        });

        await sendOnWs(rtc, stated);
        await vi.waitFor(() => expect(sent).toHaveLength(1));

        expect(sent[0]!.ordering).toEqual({ orderingKey: 'chat', seq: 3 });
    });
});

describe('a terminal NACK on a handed-over send\'s WS-leg copy (R10 rule 2)', () => {
    it('ends that send alone: not the lower leg handed over with it, nor a later send of the track', async () => {
        const settlements: ALDeliverySettlement[] = [];
        const session = createFallbackSession(undefined, (settlement) => settlements.push(settlement));
        const first = await handOverReceipted(session, 'rtc-1');
        const second = await handOverReceipted(session, 'rtc-2');
        const third = await sendOnWs(session.ws, createRoomBroadcast('fallback-3', 'all-logical-recipients'));
        for (const sent of [first, second, third]) {
            expect(
                await session.ws.acceptServerControl(createFirstServerReceipt({ message: sent, phase: 'admitted', expectedRecipientPeerIds: ['b', 'c', 'd'] }))
            )
                .toEqual({ kind: 'committed' });
        }
        const settledBefore = settlements.length;

        expect(await session.ws.acceptControlMessage(toServerResyncRequired(second), 'trusted-server')).toEqual({ kind: 'committed' });

        const settledNow = settlements.slice(settledBefore);
        expect(settledNow.length).toBeGreaterThan(0);
        expect(new Set(settledNow.map(({ msgId }) => msgId))).toEqual(new Set([second.id.msgId]));
        const store = session.wsStores.admissionStore;
        expect((await store.readStoredMessage(second.id.msgId))?.ended).toBe(true);
        for (const open of [first, third]) {
            expect((await store.readStoredMessage(open.id.msgId))?.ended).toBe(false);
            expect(await store.readPendingAck({ originPeerId: SESSION_ID, msgId: open.id.msgId })).toBeDefined();
        }
    });

    it('lets a recipient\'s late RTC refusal of a handed-over send end nothing of its WS leg', async () => {
        const session = createFallbackSession();
        const first = await handOverReceipted(session, 'rtc-1');
        expect(await session.ws.acceptServerControl(createFirstServerReceipt({ message: first, phase: 'admitted', expectedRecipientPeerIds: ['b', 'c', 'd'] })))
            .toEqual({ kind: 'committed' });
        const settledBefore = session.origin.settlements.length;

        const late = await session.origin.manager.acceptControlMessage(await toRecipientExpired(first, 'b'));

        // The RTC pair ended the message at its hand-over, so the refusal names nothing it still holds.
        expect(late).toMatchObject({ kind: 'rejected', reason: expect.stringContaining('names a message that has ended') });
        expect(session.origin.settlements.slice(settledBefore)).toEqual([]);
        expect((await session.wsStores.admissionStore.readStoredMessage(first.id.msgId))?.ended).toBe(false);
        expect(await session.wsStores.admissionStore.readPendingAck({ originPeerId: SESSION_ID, msgId: first.id.msgId }))
            .toBeDefined();
    });
});

interface ResentSecondInput {
    readonly firstAck: ALAckMode;
    /** Whether the server's `admitted` receipt for the first send lands between the second's two attempts. */
    readonly confirmFirst: boolean;
}

interface ResentSecond {
    /** The carrier prior each attempt of the second send put on the wire. */
    readonly sentCarrierPriorSeqs: readonly (number | undefined)[];
    readonly storedCarrierPriorSeq: number | undefined;
}

/** Two WS sends of a track; the second's first attempt fails, and its retry goes after the first send's receipt. */
async function resendSecondAfterFirstSettles(input: ResentSecondInput): Promise<ResentSecond> {
    const sentCarrierPriorSeqs: (number | undefined)[] = [];
    const firstAttempt = Promise.withResolvers<void>();
    const session = createFallbackSession(async (_prepared, _phase, lifecycle) => {
        if (lifecycle.canonicalMessage.ordering?.seq !== 2) {
            return { status: 'sent', submissionAttempted: true };
        }
        sentCarrierPriorSeqs.push(lifecycle.canonicalMessage.ordering.carrierPriorSeq);
        if (sentCarrierPriorSeqs.length > 1) {
            return { status: 'sent', submissionAttempted: true };
        }
        await firstAttempt.promise;
        return { status: 'failed', submissionAttempted: true, reason: 'The socket closed.', retryAfterMs: 1 };
    });
    const first = await sendOnWs(session.ws, createRoomBroadcast('fallback-1', input.firstAck));
    const second = await sendOnWs(session.ws, createRoomBroadcast('fallback-2'));
    await vi.waitFor(() => expect(sentCarrierPriorSeqs).toHaveLength(1));
    if (input.confirmFirst) {
        expect(await session.ws.acceptServerControl(createFirstServerReceipt({ message: first, phase: 'admitted', expectedRecipientPeerIds: ['b', 'c'] })))
            .toEqual({ kind: 'committed' });
    }
    firstAttempt.resolve();
    await vi.waitFor(() => expect(sentCarrierPriorSeqs).toHaveLength(2));
    const stored = await session.wsStores.admissionStore.readSentMessage(second.id.msgId);
    return { sentCarrierPriorSeqs, storedCarrierPriorSeq: stored?.msg.ordering?.carrierPriorSeq };
}

/** Sends `count` receipted WS room sends, each confirmed by the server's `admitted` receipt before the next. */
async function sendConfirmedOnWs(
    ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>,
    count: number
): Promise<void> {
    for (let index = 1; index <= count; index += 1) {
        const sent = await sendOnWs(ws, createRoomBroadcast(`fallback-${index}`, 'all-logical-recipients'));
        expect(await ws.acceptServerControl(createFirstServerReceipt({ message: sent, phase: 'admitted', expectedRecipientPeerIds: ['b', 'c'] }))).toEqual({
            kind: 'committed'
        });
    }
}

/** The WS server's gate on the origin's track, as an instance that holds no position on it (a restart, another one). */
function observeAtServerWithoutTrack(copy: ALMessage): ALOrderingAcceptance {
    return observeAtServer(copy, undefined);
}

/** The WS server's gate on the origin's track, holding `snapshot` on it. */
function observeAtServer(copy: ALMessage, snapshot: ALOrderingTrackSnapshot | undefined): ALOrderingAcceptance {
    return computeALOrderingObservation({
        msg: copy,
        snapshot,
        nowMs: Date.now(),
        trackTtlMs: 60_000,
        apply: true,
        role: 'recipient',
        observer: 'every-track',
        selfPeerId: 'server',
        bufferedPriorSeqs: {},
        evictedTrack: false,
        latestWins: false,
        repairsGaps: true
    });
}

/** The WS server's terminal refusal of a WS send: it holds nothing of it. */
function toServerRefusal(refused: ALMessage): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `refusal-${refused.id.msgId}`, ts: 1, senderId: 'server', traceId: 'trace-ws-leg-origin-record' },
        toTestALNackPayload({ msgId: refused.id.msgId, fromPeerId: 'server', toPeerId: SESSION_ID, reason: 'unauthorized' })
    );
}

/** The trusted server's terminal refusal of a WS-leg copy it cannot order: it ends the whole send. */
function toServerResyncRequired(refused: ALMessage): ALMessage {
    return newALNackControlMessage(
        { v: 4, msgId: `resync-${refused.id.msgId}`, ts: 1, senderId: 'server', traceId: 'trace-ws-leg-origin-record' },
        toTestALNackPayload({ msgId: refused.id.msgId, fromPeerId: 'server', toPeerId: SESSION_ID, reason: 'resync-required' })
    );
}

/** A recipient's own signed terminal refusal of its RTC copy: the copy reached it past its deadline. */
async function toRecipientExpired(refused: ALMessage, recipientPeerId: string): Promise<ALMessage> {
    return newALNackControlMessage(
        {
            v: 4,
            msgId: `expired-${recipientPeerId}-${refused.id.msgId}`,
            ts: 1,
            senderId: recipientPeerId,
            traceId: 'trace-ws-leg-origin-record'
        },
        await signRoomNackPayload(
            toTestALNackPayload({ msgId: refused.id.msgId, fromPeerId: recipientPeerId, toPeerId: SESSION_ID, reason: 'expired' })
        )
    );
}

/** A receipted room multicast the RTC owner admitted and then handed over, re-admitted on WS with its sequence. */
async function handOverReceipted(session: FallbackSession, name: string): Promise<ALMessage> {
    const admitted = await session.origin.manager.enqueueLegIfAbsent(
        createRoomMulticast(name, undefined, 'all-logical-recipients'),
        'hand-over'
    );
    expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
    await session.origin.manager.handOver(admitted.message.id.msgId);
    session.handedOver.add(admitted.message.id.msgId);
    return await sendOnWs(session.ws, admitted.message);
}

/** The RTC origin's room multicast as its RTC admission fixed it, re-admitted on WS as the fallback watch hands it over. */
async function handOver(session: FallbackSession, name: string): Promise<ALMessage> {
    const { message: rtc } = await session.origin.manager.enqueueLegIfAbsent(createRoomMulticast(name), 'hand-over');
    session.handedOver.add(rtc.id.msgId);
    return await sendOnWs(session.ws, rtc);
}

/** The prior the WS server's copy of `message` names for `recipientPeerId`, given the server's own positions. */
function toServerCopyPriorSeq(
    message: ALMessage,
    recipientPeerId: string,
    sentPositions: Readonly<Record<string, number>>
): number | undefined {
    const copy = toWsQueueBoxServerRecipientCopy({ message, recipientPeerId, sentPositions });
    return copy.right === undefined ? undefined : resolveALOrderingPriorSeq(copy.right, recipientPeerId);
}

/** Holds the backend's next write until released: the commit of the admission whose read just ended. */
function holdNextWrite(backend: InMemoryAdmissionBackend): { readonly held: Promise<void>; readonly release: () => void; } {
    const write = backend.write.bind(backend);
    const { promise: held, resolve: markHeld } = Promise.withResolvers<void>();
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    vi.spyOn(backend, 'write').mockImplementationOnce(async (fn, executionExpiresAtMs) => {
        markHeld();
        await released;
        return await write(fn, executionExpiresAtMs);
    });
    return { held, release };
}

interface FallbackSession {
    readonly backend: InMemoryAdmissionBackend;
    readonly ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    /** The WS leg's durable pair, whose reads the admissions count. */
    readonly wsStores: SharedHeadCarrierStores['ws'];
    readonly origin: RtcOriginOverlayFixture;
    /** The msgIds the WS leg plans at stage `hand-over`, as `enqueueHandedOverIfAbsent` marks them. */
    readonly handedOver: Set<string>;
}

/** The WS carrier runtime and the RTC origin of one session, minting on one head per track, sending to b, c and d. */
function createFallbackSession(
    sendPreparedMessage: ALOutboundMessageRuntime.Dependencies<ALOutboundTransportMessage>['sendPreparedMessage'] = async () => ({
        status: 'sent',
        submissionAttempted: true
    }),
    settlements?: (settlement: ALDeliverySettlement) => void
): FallbackSession {
    const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
    const stores = createSharedHeadCarrierStores(SESSION_ID, backend);
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 1),
        nextHopPeerIds: ['b'],
        stores: stores.rtc
    });
    const handedOver = new Set<string>();
    const ws = createOutboundTestRuntimeFor({
        stores: stores.ws,
        volatileStores: createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeALOutboundTransportMessage },
            createVolatileALOutboundMemory({}, undefined)
        ),
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID, handedOver),
        sendPreparedMessage,
        settlements
    });
    return { backend, ws, wsStores: stores.ws, origin, handedOver };
}

/** The RTC origin's room multicast, as the `count`th copy its next hop b captured. */
async function sendOnRtc(origin: RtcOriginOverlayFixture, name: string, count: number): Promise<ALMessage> {
    await origin.manager.enqueueLegIfAbsent(createRoomMulticast(name), 'hand-over');
    await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(count));
    return origin.channels.b!.sent[count - 1]!;
}

/** The message as the WS leg admitted it. */
async function sendOnWs(
    ws: Pick<ALOutboundMessageRuntime<ALOutboundTransportMessage>, 'enqueueIfAbsent'>,
    message: ALMessage
): Promise<ALMessage> {
    const result = await ws.enqueueIfAbsent(message);
    expect(result.verdict.kind, result.reason).toBe('admitted');
    return result.message;
}

/** A WS room broadcast of the session on the ordering key `chat`, asking its outbound for the sequence unless it names one. */
function createRoomBroadcast(name: string, ack?: ALAckMode, seq?: number): ALMessage {
    return newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: SESSION_ID,
            route: newALRoute('room.chat', ORIGIN_ROOM.groupId, name),
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: { name },
            options: { groupRef: ORIGIN_ROOM, ttlMs: 30_000, ack, ordering: { orderingKey: 'chat', seq } }
        }
    );
}

/** An unreceipted latest-wins WS room broadcast of the session on the ordering key `chat`: each replaces the one before. */
function createLatestWinsRoomBroadcast(msgId: string): ALMessage {
    const message = newALBroadcastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: SESSION_ID,
            route: newALRoute('room.chat', ORIGIN_ROOM.groupId, 'pose'),
            scope: 'room',
            typeId: 'chat.message.v1',
            resource: { msgId },
            options: {
                groupRef: ORIGIN_ROOM,
                ttlMs: 30_000,
                ack: 'none',
                ordering: { orderingKey: 'chat' },
                qos: { supersedence: { algo: 'latest-wins' } }
            }
        }
    );
    return { ...message, id: { ...message.id, msgId } };
}

/** The RTC room multicast of the session on the same track; absent a durability, the default one. */
function createRoomMulticast(name: string, durability?: ALDurabilityAlgo, ack?: ALAckMode): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: SESSION_ID,
            route: newALRoute('room.chat', ORIGIN_ROOM.groupId, name),
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: { name },
            options: {
                ttlMs: 30_000,
                orderingKey: 'chat',
                ack,
                ...(durability === undefined ? {} : { qos: { durability: { algo: durability } } })
            }
        }
    );
}
