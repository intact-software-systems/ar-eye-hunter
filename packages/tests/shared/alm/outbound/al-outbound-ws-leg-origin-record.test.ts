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
import {
    resolveALOrderingPriorSeq,
    toALOrderingTrackKey,
    type ALOrderingTrackSnapshot
} from '@shared/al-contracts/al-runtime.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import { createVolatileALOutboundMemory, createVolatileALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { computeALOrderingObservation, type ALOrderingAcceptance } from '@shared/alm/compute-al-ordering-observation.ts';
import type { ALDeliverySettlement } from '@shared/alm/delivery/al-delivery-lifecycle.ts';
import { toALOutboundDroppedPositionKey } from '@shared/alm/outbound/admission/al-outbound-ordering-track-keys.ts';
import { decodeALOutboundDroppedPositionRow } from '@shared/alm/outbound/admission/sequencing/al-outbound-dropped-positions.ts';
import { AL_ORDERING_REPORT_WAIT_MS } from '@shared/alm/outbound/admission/sequencing/al-outbound-room-sent-floor.ts';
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
    type CapturedChannel,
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

    it.each(['in sequence order', 'in reverse order'] as const)(
        'states d at 1 after two hand-overs, 2 and 3, both dropped it, their reports landing %s',
        async (order) => {
            const session = createFallbackSession();
            await sendOnRtc(session.origin, 'rtc-1', 1);
            const [two, three] = await handOverTwo(session);
            const reports = [
                createServerOrderingReport(two, ['b', 'c', 'd'], ['d']),
                createServerOrderingReport(three, ['b', 'c', 'd'], ['d'])
            ];
            for (const report of order === 'in sequence order' ? reports : reports.toReversed()) {
                expect(await session.ws.acceptServerControl(report)).toEqual({ kind: 'committed' });
            }

            const fourth = await sendNamedOnRtc(session, 'rtc-4');

            expect(fourth.ordering).toMatchObject({ seq: 4, priorSeqByRecipient: { d: 1 } });
        }
    );

    it('states d at 0 when the track\'s first send was handed over and dropped it: d was never sent the track', async () => {
        const session = createFallbackSession();
        const handedOver = await handOverReceipted(session, 'rtc-1');
        expect(await session.ws.acceptServerControl(createServerOrderingReport(handedOver, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        const second = await sendOnRtc(session.origin, 'rtc-2', 1);

        expect(second.ordering).toMatchObject({ seq: 2, priorSeqByRecipient: { d: 0 } });
    });

    it('states d at 2 when only the second of two hand-overs dropped it', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);
        const [two, three] = await handOverTwo(session);
        expect(await session.ws.acceptServerControl(createServerOrderingReport(two, ['b', 'c', 'd'])))
            .toEqual({ kind: 'committed' });
        expect(await session.ws.acceptServerControl(createServerOrderingReport(three, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        const fourth = await sendNamedOnRtc(session, 'rtc-4');

        expect(fourth.ordering).toMatchObject({ seq: 4, priorSeqByRecipient: { d: 2 } });
    });

    it('settles a replayed report as a duplicate, which changes nothing the next RTC send states', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);
        const handedOver = await handOverReceipted(session, 'rtc-2');
        const report = createServerOrderingReport(handedOver, ['b', 'c', 'd'], ['d']);
        expect(await session.ws.acceptServerControl(report)).toEqual({ kind: 'committed' });

        expect((await session.ws.acceptServerControl(report)).kind).toBe('duplicate');

        const third = await sendOnRtc(session.origin, 'rtc-3', 2);
        expect(third.ordering?.priorSeqByRecipient).toEqual({ d: 1 });
        expect((await session.ws.acceptServerControl(report)).kind).toBe('duplicate');
    });

    it('lets one of two pages of the session commit a report both take at once, the other settling it as a duplicate', async () => {
        const session = createFallbackSession();
        const secondPage = createWsLeg(session.wsStores, session.handedOver);
        await sendOnRtc(session.origin, 'rtc-1', 1);
        const handedOver = await handOverReceipted(session, 'rtc-2');
        const report = createServerOrderingReport(handedOver, ['b', 'c', 'd'], ['d']);

        const results = await Promise.all([session.ws.acceptServerControl(report), secondPage.acceptServerControl(report)]);

        expect(results.map((result) => result.kind).toSorted()).toEqual(['committed', 'duplicate']);
        const third = await sendOnRtc(session.origin, 'rtc-3', 2);
        expect(third.ordering?.priorSeqByRecipient).toEqual({ d: 1 });
    });

    it('holds the next RTC send for the hand-over\'s pending report, and states d at 1 once it lands', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);
        const handedOver = await handOverReceipted(session, 'rtc-2');
        const startedAtMs = Date.now();

        const third = sendOnRtc(session.origin, 'rtc-3', 2);
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(session.origin.channels.b!.sent).toHaveLength(1);
        expect(await session.ws.acceptServerControl(createServerOrderingReport(handedOver, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        expect((await third).ordering?.priorSeqByRecipient).toEqual({ d: 1 });
        expect(Date.now() - startedAtMs).toBeLessThan(AL_ORDERING_REPORT_WAIT_MS);
    });

    it('holds an RTC send admitted after the hand-over but before its WS leg is admitted, and states d at 1', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);
        const admitted = await session.origin.manager.enqueueLegIfAbsent(
            createRoomMulticast('rtc-2', undefined, 'all-logical-recipients'),
            'hand-over'
        );
        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        await session.origin.manager.handOver(admitted.message.id.msgId);
        session.handedOver.add(admitted.message.id.msgId);
        // The RTC end's commit put 2 on the floor; the WS leg's admission later finds it there and adds nothing.
        const trackKey = toALOrderingTrackKey(admitted.message)!;
        expect(await session.wsStores.admissionStore.readPendingReportSeqs(trackKey)).toEqual([2]);

        const third = sendNamedOnRtc(session, 'rtc-3');
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(session.origin.channels.b!.sent).toHaveLength(1);
        const handedOver = await sendOnWs(session.ws, admitted.message);
        expect(await session.wsStores.admissionStore.readPendingReportSeqs(trackKey)).toEqual([2]);
        expect(await session.ws.acceptServerControl(createServerOrderingReport(handedOver, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        expect((await third).ordering).toMatchObject({ seq: 3, priorSeqByRecipient: { d: 1 } });
    });

    it('stops holding the next RTC send after the wait bound when no report lands, and states d at 2 as before 5b', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);
        const handedOver = await handOverReceipted(session, 'rtc-2');
        const startedAtMs = Date.now();

        const third = await sendOnRtc(session.origin, 'rtc-3', 2);

        // The stated limit: d is read at the pending sequence 2, so it holds 3 behind a gap at 2 until its hold ends.
        expect(Date.now() - startedAtMs).toBeGreaterThanOrEqual(AL_ORDERING_REPORT_WAIT_MS - 100);
        expect(third.ordering?.priorSeqByRecipient).toEqual({});
        // The late report's note names a sequence d's row has moved past, so nothing reads it.
        expect(await session.ws.acceptServerControl(createServerOrderingReport(handedOver, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });
        expect((await sendNamedOnRtc(session, 'rtc-4')).ordering?.priorSeqByRecipient).toEqual({});
    }, 10_000);

    it('states d at its last RTC sequence in the WS leg\'s word after two hand-overs dropped it, as each copy\'s word chains', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);
        const [two, three] = await handOverTwo(session);
        for (const handedOver of [two, three]) {
            expect(await session.ws.acceptServerControl(createServerOrderingReport(handedOver, ['b', 'c', 'd'], ['d'])))
                .toEqual({ kind: 'committed' });
        }

        const fresh = await sendOnWs(session.ws, createRoomBroadcast('fallback-4'));

        // The word names the last RTC sequence: 2 and 3 went over WS, where the server's own position is the truth.
        expect(fresh.ordering).toMatchObject({ seq: 4, originPriorSeqByRecipient: { b: 1, c: 1, d: 1 } });
        expect(toServerCopyPriorSeq(fresh, 'd', { b: 3, c: 3, d: 1 })).toBe(1);
        expect(toServerCopyPriorSeq(fresh, 'b', { b: 3, c: 3, d: 1 })).toBe(3);
    });

    it('states d at 2, as before 5b, once the store\'s expiry has removed the report\'s note', async () => {
        const session = createFallbackSession();
        await sendOnRtc(session.origin, 'rtc-1', 1);
        const handedOver = await handOverReceipted(session, 'rtc-2');
        expect(await session.ws.acceptServerControl(createServerOrderingReport(handedOver, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });
        const note = toALOutboundDroppedPositionKey(session.headNamespace, {
            trackKey: toALOrderingTrackKey(handedOver)!,
            recipientPeerId: 'd',
            seq: 2
        });
        expect(await session.backend.read(note, decodeALOutboundDroppedPositionRow)).toEqual({ priorSeq: 1 });

        await session.backend.write(async (transaction) => await transaction.remove(note));

        expect((await sendOnRtc(session.origin, 'rtc-3', 2)).ordering?.priorSeqByRecipient).toEqual({});
    });

    it('never commits two reports of one track over one read of the floor (ruling 15): the later one retries', async () => {
        const session = createFallbackSession();
        const secondPage = createWsLeg(session.wsStores, session.handedOver);
        await sendOnRtc(session.origin, 'rtc-1', 1);
        const [two, three] = await handOverTwo(session);
        const trackKey = toALOrderingTrackKey(two)!;
        expect(await session.wsStores.admissionStore.readPendingReportSeqs(trackKey)).toEqual([2, 3]);
        const held = holdFirstCommit(session.wsStores.admissionStore);

        const first = session.ws.acceptServerControl(createServerOrderingReport(two, ['b', 'c', 'd'], ['d']));
        await held.held;
        expect(await secondPage.acceptServerControl(createServerOrderingReport(three, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });
        held.release();

        expect(await first).toEqual({ kind: 'committed' });
        expect(held.outcomes).toEqual(['committed', 'conflict', 'committed']);
        expect(await session.wsStores.admissionStore.readPendingReportSeqs(trackKey)).toEqual([]);
        const startedAtMs = Date.now();
        expect((await sendNamedOnRtc(session, 'rtc-4')).ordering?.priorSeqByRecipient).toEqual({ d: 1 });
        expect(Date.now() - startedAtMs).toBeLessThan(AL_ORDERING_REPORT_WAIT_MS);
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

describe('the WS leg\'s carrier-prior walk: down to the first lower WS send the server may still await', () => {
    it('names none when the server confirmed every lower WS send', async () => {
        const session = createFallbackSession();
        await sendConfirmedOnWs(session.ws, 40);

        const next = await sendOnWs(session.ws, createRoomBroadcast('fallback-41'));

        expect(next.ordering).toMatchObject({ seq: 41, carrierPriorSeq: 0 });
    });

    it('names an unanswered send below 40 confirmed ones', async () => {
        const session = createFallbackSession();
        await sendOnWs(session.ws, createRoomBroadcast('awaited-1'));
        await sendConfirmedOnWs(session.ws, 40);

        const next = await sendOnWs(session.ws, createRoomBroadcast('fallback-42'));

        expect(next.ordering).toMatchObject({ seq: 42, carrierPriorSeq: 1 });
    });

    it('sends a value naming an unanswered send below the 40 values it and its forerunners replaced', async () => {
        const sentCarrierPriorSeqs = new Map<string, number | undefined>();
        const session = createFallbackSession(async (_prepared, _phase, lifecycle) => {
            const { id, ordering } = lifecycle.canonicalMessage;
            sentCarrierPriorSeqs.set(id.msgId, ordering?.carrierPriorSeq);
            return { status: 'sent', submissionAttempted: true };
        });
        await sendOnWs(session.ws, createRoomBroadcast('awaited-1'));
        await sendValuesOfOneKeyOnWs(session.ws, 41);

        await vi.waitFor(() => expect(sentCarrierPriorSeqs.get('pose-41')).toBe(1));
    });

    it('costs a first admission one read for each further replaced value of one key', async () => {
        const reads = [];
        for (const values of [40, 50]) {
            const sent: string[] = [];
            const session = createFallbackSession(async (_prepared, _phase, lifecycle) => {
                sent.push(lifecycle.canonicalMessage.id.msgId);
                return { status: 'sent', submissionAttempted: true };
            });
            await sendValuesOfOneKeyOnWs(session.ws, values);
            // The newest value is confirmed, so the walk goes on below it.
            const newest = await sendOnWs(session.ws, createLatestWinsRoomBroadcast('pose-newest', 'all-logical-recipients'));
            await vi.waitFor(() => expect(sent).toContain('pose-newest'));
            await confirmOnWs(session.ws, newest);
            // No send runs while the admission is counted: a send's own reads are not the admission's.
            const claims = holdOutboundClaims(session.wsStores);
            const before = session.wsStores.admissionStore.getReadOperationCount();
            const next = await sendOnWs(session.ws, createRoomBroadcast('next'));
            reads.push(session.wsStores.admissionStore.getReadOperationCount() - before);
            await claims.release(session.ws);
            expect(next.ordering?.carrierPriorSeq).toBe(0);
        }

        expect(reads[1]! - reads[0]!).toBe(10);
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
        await confirmOnWs(ws, await sendOnWs(ws, createRoomBroadcast(`fallback-${index}`, 'all-logical-recipients')));
    }
}

async function confirmOnWs(ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>, message: ALMessage): Promise<void> {
    expect(await ws.acceptServerControl(createFirstServerReceipt({ message, phase: 'admitted', expectedRecipientPeerIds: ['b', 'c'] })))
        .toEqual({ kind: 'committed' });
}

/** Sends `count` unreceipted latest-wins WS room sends, each replacing the one before. */
async function sendValuesOfOneKeyOnWs(
    ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>,
    count: number
): Promise<void> {
    for (let index = 1; index <= count; index += 1) {
        await sendOnWs(ws, createLatestWinsRoomBroadcast(`pose-${index}`));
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
        liveHeldWaitedSeqs: {},
        sessionCopy: { completedThrough: 0, broken: null, stored: false, expiresAtMs: Number.MAX_SAFE_INTEGER, carrier: 'ws' },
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

/**
 * Holds the store's first commit until released, and records every commit's outcome: the first report's commit, decided
 * over the read it made before another report commits.
 */
function holdFirstCommit(store: SharedHeadCarrierStores['ws']['admissionStore']): {
    readonly held: Promise<void>;
    readonly release: () => void;
    readonly outcomes: readonly string[];
} {
    const commit = store.commitBundle.bind(store);
    const outcomes: string[] = [];
    const { promise: held, resolve: markHeld } = Promise.withResolvers<void>();
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    let isHeld = false;
    vi.spyOn(store, 'commitBundle').mockImplementation(async (bundle, observation) => {
        if (!bundle.mutations.some((mutation) => mutation.kind === 'set-room-sent-floor')) {
            return await commit(bundle, observation);
        }
        if (!isHeld) {
            isHeld = true;
            markHeld();
            await released;
        }
        const outcome = await commit(bundle, observation);
        outcomes.push(outcome);
        return outcome;
    });
    return { held, release, outcomes };
}

/**
 * The RTC origin admits 2 and 3 while its channel to b is not open, so its carrier sends neither, and hands each to the
 * WS leg; the channel is open again for the track's next RTC send.
 */
async function handOverTwo(session: FallbackSession): Promise<readonly [ALMessage, ALMessage]> {
    const reopen = closeChannel(session.origin.channels.b!);
    const admitted = [
        await session.origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2', undefined, 'all-logical-recipients'), 'hand-over'),
        await session.origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-3', undefined, 'all-logical-recipients'), 'hand-over')
    ];
    const handed: ALMessage[] = [];
    for (const { verdict, reason, message } of admitted) {
        expect(verdict.kind, reason).toBe('admitted');
        await session.origin.manager.handOver(message.id.msgId);
        session.handedOver.add(message.id.msgId);
        handed.push(await sendOnWs(session.ws, message));
    }
    reopen();
    return [handed[0]!, handed[1]!];
}

/** The channel answers every send as one not open, as a link the fallback watch hands over from does, until reopened. */
function closeChannel({ channel }: CapturedChannel): () => void {
    const send = vi.mocked(channel.sendMessage);
    const open = send.getMockImplementation()!;
    send.mockImplementation(() => ({ status: 'closed', reason: 'Data channel not open', bufferedAmount: 0 }));
    return () => send.mockImplementation(open);
}

/** The RTC origin's room multicast, as its next hop b captured it, whatever b captured before. */
async function sendNamedOnRtc(session: FallbackSession, name: string): Promise<ALMessage> {
    const { message } = await session.origin.manager.enqueueLegIfAbsent(createRoomMulticast(name), 'hand-over');
    const toCopy = () => session.origin.channels.b!.sent.find((sent) => sent.id.msgId === message.id.msgId);
    await vi.waitFor(() => expect(toCopy()).toBeDefined(), { timeout: 4_000 });
    return toCopy()!;
}

interface FallbackSession {
    readonly backend: InMemoryAdmissionBackend;
    readonly ws: ALOutboundMessageRuntime<ALOutboundTransportMessage>;
    /** The WS leg's durable pair, whose reads the admissions count. */
    readonly wsStores: SharedHeadCarrierStores['ws'];
    /** The namespace both carrier pairs share: the track heads, the floor and the report's rows. */
    readonly headNamespace: string;
    readonly origin: RtcOriginOverlayFixture;
    /** The msgIds the WS leg plans at stage `hand-over`, as `enqueueHandedOverIfAbsent` marks them. */
    readonly handedOver: Set<string>;
}

/** The WS carrier runtime and the RTC origin of one session, minting on one head per track, sending to b, c and d. */
function createFallbackSession(
    sendPreparedMessage?: ALOutboundMessageRuntime.Dependencies<ALOutboundTransportMessage>['sendPreparedMessage'],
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
    const ws = createWsLeg(stores.ws, handedOver, sendPreparedMessage, settlements);
    return { backend, ws, wsStores: stores.ws, headNamespace: stores.headNamespace, origin, handedOver };
}

/** One page's WS carrier runtime over the session's WS pair; a second call is a second page of the session. */
function createWsLeg(
    stores: SharedHeadCarrierStores['ws'],
    handedOver: ReadonlySet<string>,
    sendPreparedMessage: ALOutboundMessageRuntime.Dependencies<ALOutboundTransportMessage>['sendPreparedMessage'] = async () => ({
        status: 'sent',
        submissionAttempted: true
    }),
    settlements?: (settlement: ALDeliverySettlement) => void
): ALOutboundMessageRuntime<ALOutboundTransportMessage> {
    return createOutboundTestRuntimeFor({
        stores,
        volatileStores: createVolatileALOutboundRuntimeStores(
            { decodePrepared: decodeALOutboundTransportMessage },
            createVolatileALOutboundMemory({}, undefined)
        ),
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: createWsClientMintingPlanner(SESSION_ID, handedOver),
        sendPreparedMessage,
        settlements
    });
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

/** A latest-wins WS room broadcast, unreceipted by default, of the session on the ordering key `chat`: each replaces the one before. */
function createLatestWinsRoomBroadcast(msgId: string, ack: ALAckMode = 'none'): ALMessage {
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
                ack,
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
