import { Temporal } from '@js-temporal/polyfill';
import {
    afterEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi,
    type MockInstance
} from 'vitest';

import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALRoute,
    type ALAckMode,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { parseALControlMessage } from '@shared/al-contracts/al-control.ts';
import type { ALDurabilityAlgo } from '@shared/al-contracts/al-policy.ts';
import { toALOrderingTrackKey } from '@shared/al-contracts/al-runtime.ts';
import { InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from '@shared/alm/al-admission-work-backend.ts';
import { createDefaultInMemoryALOutboundRuntimeStores } from '@shared/alm/al-runtime-stores.ts';
import { computeALOrderingObservation } from '@shared/alm/compute-al-ordering-observation.ts';
import { IndexedDbAdmissionBackend } from '@shared/alm/indexed-db-admission-backend.ts';
import { AL_ADMISSION_SCHEMA_ID } from '@shared/alm/open-indexed-db-admission-database.ts';
import { toALOutboundSentMessageKey } from '@shared/alm/outbound/admission/al-outbound-admission-keys.ts';
import type { ALOutboundCommitBundle } from '@shared/alm/outbound/admission/al-outbound-admission-store.ts';
import {
    AL_ORDERING_REPORT_WAIT_MS,
    AL_OUTBOUND_MAX_PENDING_REPORT_SEQS
} from '@shared/alm/outbound/admission/sequencing/al-outbound-room-sent-floor.ts';
import { AL_OUTBOUND_RECORDED_SET_BACK_WALK_LIMIT } from '@shared/alm/outbound/admission/sequencing/resolve-al-outbound-recorded-set-back-seq.ts';
import type {
    ALOutboundMessageRuntime,
    ALOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { toALOutboundWorkKey } from '@shared/alm/outbound/al-outbound-work-entry.ts';
import { createInMemoryALAdmissionState } from '@shared/mod.ts';
import { createPassThroughIndexedDbOperationObserver } from '@shared/persistence/indexed-db-operation-observer.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { toKeyAsString } from '@shared/queuebox/ResourceEntry.ts';
import { RateLimiter } from '@shared/resilience/rate-limiter.ts';
import { InboxOutboxEngine } from '@shared/services/inbox-outbox-engine.ts';
import { decodeWsQueueBoxServerPreparedMessage } from '@shared/services/ws-queue-box-server/decode-ws-queue-box-server-prepared-message.ts';
import type { WsCapturedRecipientEligibilityFilter } from '@shared/services/ws-queue-box-server/ws-queue-box-server-contracts.ts';
import { createDefaultWsQueueBoxServerService } from '@shared/services/ws-queue-box-server/ws-queue-box-server-service.ts';
import { ConnectionContext, JsonWebSocketServer } from '@shared/websocket/json-web-socket-server.ts';

import '../../../setup-browser-indexeddb.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    type RtcOriginOverlayFixture
} from '../../multicast/rtc-origin-overlay-fixture.ts';
import { attachTestWebSocket } from '../../websocket/attach-test-web-socket.ts';
import { TestWebSocket } from '../../websocket/test-web-socket.ts';
import {
    createFirstServerReceipt,
    createOutboundTestRuntimeFor,
    createServerOrderingReport,
    createServerReceipt,
    createSharedHeadCarrierStores,
    createWsClientMintingPlanner,
    readOutboundTestAdmission,
    type SharedHeadCarrierStores
} from '../outbound-runtime-test-fixture.ts';

/** The browser session both carriers send for. */
const SESSION_ID = 'a';

/** Both carrier runtimes plan as the WS client does, so each mints the session's keyed room sends. */
const WS_CLIENT_PLANNER = createWsClientMintingPlanner(SESSION_ID);

describe('one ordering head per session track, whichever carrier mints on it', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('takes 1 on one carrier, 2 on the other and 3 on the first', async () => {
        const stores = createSessionCarrierStores();
        const ws = createCarrierRuntime(stores.ws);
        const rtc = createCarrierRuntime(stores.rtc);

        const seqs = [
            await enqueueMintedSeq(ws, createRoomBroadcast('first')),
            await enqueueMintedSeq(rtc, createRoomBroadcast('second')),
            await enqueueMintedSeq(ws, createRoomBroadcast('third'))
        ];

        expect(seqs).toEqual([1, 2, 3]);
    });

    it.each(['memory', 'indexeddb'] as const)(
        'never mints one sequence twice when both carriers read the head at once over %s: the later commit conflicts',
        async (kind) => {
            const stores = createSessionCarrierStores(kind === 'memory' ? createMemoryBackend() : createIndexedDbBackend());
            const wsSend = createRoomBroadcast('ws-read-first');
            const overlaySend = createRoomBroadcast('overlay-read-second');
            const wsRead = await readMintingAdmission(stores.ws, wsSend);
            const overlayRead = await readMintingAdmission(stores.rtc, overlaySend);

            expect(await stores.rtc.admissionStore.commitBundle(overlayRead)).toBe('committed');
            expect(await stores.ws.admissionStore.commitBundle(wsRead)).toBe('conflict');

            const retried = await readMintingAdmission(stores.ws, wsSend);
            expect(await stores.ws.admissionStore.commitBundle(retried)).toBe('committed');
            expect([await readSentSeq(stores.rtc, overlaySend), await readSentSeq(stores.ws, wsSend)]).toEqual([1, 2]);
        }
    );

    it('continues on RTC at k + 1 after a fallback send\'s WS leg minted 1 to k in the start-up gap', async () => {
        const stores = createSessionCarrierStores();
        const ws = createCarrierRuntime(stores.ws);
        const origin = createRtcOriginOverlayFixture({
            snapshot: createOriginSnapshot(['a', 'b'], 1),
            nextHopPeerIds: ['b'],
            stores: stores.rtc
        });
        await enqueueMintedSeq(ws, createRoomBroadcast('gap-1'));
        await enqueueMintedSeq(ws, createRoomBroadcast('gap-2'));

        const admitted = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('overlay-ready'), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(1));

        expect(admitted.verdict, admitted.reason).toMatchObject({ kind: 'admitted' });
        expect(admitted.message.ordering?.seq).toBe(3);
        expect(origin.channels.b!.sent.map((sent) => sent.ordering?.seq)).toEqual([3]);
    });

    it('never declares an omission of a sequence the WS leg sent the room: the RTC record states it as sent', async () => {
        const stores = createSessionCarrierStores();
        const ws = createCarrierRuntime(stores.ws);
        const origin = createRtcOriginOverlayFixture({
            snapshot: createOriginSnapshot(['a', 'b'], 1),
            nextHopPeerIds: ['b'],
            stores: stores.rtc
        });
        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-1'), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(1));
        // A keyed room send refused on RTC before its admission is minted on WS from the shared head.
        expect(await enqueueMintedSeq(ws, createRoomBroadcast('fallback-2'))).toBe(2);

        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-3'), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(2));
        const third = origin.channels.b!.sent[1]!;

        expect([third.ordering?.seq, third.ordering?.priorSeqByRecipient]).toEqual([3, {}]);
        // b holds 1 while the WS copy of 2 is in flight: it asks for 2 rather than reading an omission.
        expect(observeAtRecipient(third, 'b', 1).status).toBe('gap');
    });

    it('states the WS leg\'s room send as sent to a recipient the RTC leg never sent the track', async () => {
        const stores = createSessionCarrierStores();
        const ws = createCarrierRuntime(stores.ws);
        const origin = createRtcOriginOverlayFixture({
            snapshot: createOriginSnapshot(['a', 'b'], 1),
            nextHopPeerIds: ['b'],
            stores: stores.rtc
        });
        await enqueueMintedSeq(ws, createRoomBroadcast('fallback-1'));
        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2'), 'hand-over');
        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-3'), 'hand-over');
        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-4'), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(3));

        expect(origin.channels.b!.sent.map((sent) => [sent.ordering?.seq, sent.ordering?.priorSeqByRecipient]))
            .toEqual([[2, {}], [3, {}], [4, {}]]);
    });

    it('reads the recipients the WS leg\'s ordering report named at its sequence and one it left out at its own position', async () => {
        const stores = createSessionCarrierStores();
        const ws = createCarrierRuntime(stores.ws);
        const origin = createRtcOriginOverlayFixture({
            snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 1),
            nextHopPeerIds: ['b'],
            stores: stores.rtc
        });
        const fallback = await enqueueMinted(ws, createRoomBroadcast('fallback-1'));
        expect(fallback.ordering?.seq).toBe(1);
        // The server sent the WS leg to b and c only: d was outside the room audience it routed.
        expect(await ws.acceptServerControl(createServerOrderingReport(fallback, ['b', 'c']))).toEqual({ kind: 'committed' });

        const second = await sendOnRtc(origin, 'rtc-2', 1);

        // b and c read 1 (seq - 1, left out of the record); d reads its own position, none.
        expect([second.ordering?.seq, second.ordering?.priorSeqByRecipient]).toEqual([2, { d: 0 }]);
    });

    it('does not stall a recipient the WS leg\'s dequeue dropped on the sequence it never sent it (W1)', async () => {
        const { ws, origin } = createFallbackSession();
        await sendOnRtc(origin, 'rtc-1', 1);
        const fallback = await enqueueMinted(ws, createRoomBroadcast('fallback-2', 'all-logical-recipients'));
        expect(fallback.ordering?.seq).toBe(2);
        await ws.acceptServerControl(createServerOrderingReport(fallback, ['b', 'c', 'd'], ['d']));

        const third = await sendOnRtc(origin, 'rtc-3', 2);

        expect([third.ordering?.seq, third.ordering?.priorSeqByRecipient]).toEqual([3, { d: 1 }]);
        // d holds 1 and was never sent 2: it reads the omission and delivers 3 rather than asking for 2.
        expect(observeAtRecipient(third, 'd', 1).status).toBe('omitted');
        expect(observeAtRecipient(third, 'b', 1).status).toBe('gap');
    });

    it('does not stall a recipient the dequeue dropped from a handed-over send on the track\'s next RTC send (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin } = createFallbackSession(handedOver);
        await sendOnRtc(origin, 'rtc-1', 1);
        const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2'), 'hand-over');
        expect(rtc.verdict.kind, rtc.reason).toBe('admitted');
        await origin.manager.handOver(rtc.message.id.msgId);
        handedOver.add(rtc.message.id.msgId);
        const copy = await enqueueMinted(ws, rtc.message);
        expect([copy.ordering?.seq, copy.ordering?.reportAudience]).toEqual([2, true]);
        expect(await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        const third = await sendOnRtcSeq(origin, 'rtc-3', 3);

        expect([third.ordering?.seq, third.ordering?.priorSeqByRecipient]).toEqual([3, { d: 1 }]);
        // d holds 1 and was never sent 2: it reads the omission and delivers 3 rather than asking for 2.
        expect(observeAtRecipient(third, 'd', 1).status).toBe('omitted');
        expect(observeAtRecipient(third, 'b', 1).status).toBe('gap');
    });

    it.each<[string, ALAckMode | undefined]>([
        ['after its send completed', undefined],
        ['while it waited for its receipt', 'all-logical-recipients']
    ])('keeps a recipient an RTC send reached at its sequence when the dequeue drops it from the handed-over copy, %s (D1108)', async (_, ack) => {
        const handedOver = new Set<string>();
        const { ws, origin } = createFallbackSession(handedOver);
        await sendOnRtc(origin, 'rtc-1', 1);
        const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2', { ack }), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(2));
        const sentTowardD = origin.channels.b!.sent[1]!;
        await origin.manager.handOver(rtc.message.id.msgId);
        handedOver.add(rtc.message.id.msgId);
        const copy = await enqueueMinted(ws, rtc.message);
        expect(await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        const third = await sendOnRtcSeq(origin, 'rtc-3', 3);

        expect([third.ordering?.seq, third.ordering?.priorSeqByRecipient]).toEqual([3, {}]);
        // RTC's 2 may still be on its way to d when 3 overtakes it: d waits for it, then takes it in order.
        expect(observeAtRecipient(third, 'd', 1).status).toBe('gap');
        expect(observeAtRecipient(sentTowardD, 'd', 1).status).toBe('in-order');
    });

    it('keeps a recipient the dequeue dropped at a sequence whose RTC send still waits, when the RTC pair never ended the message (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin, stores } = createFallbackSession(handedOver);
        await sendOnRtc(origin, 'rtc-1', 1);
        const health = origin.channels.b!.channel.readHealth();
        vi.mocked(origin.channels.b!.channel.readHealth).mockReturnValue({ ...health, readyState: 'connecting' });
        const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2'), 'hand-over');
        // The fallback admits on WS although the RTC pair's hand-over did not land: the RTC send still waits.
        handedOver.add(rtc.message.id.msgId);
        const copy = await enqueueMinted(ws, rtc.message);
        expect((await stores.rtc.admissionStore.readStoredMessage(rtc.message.id.msgId))?.ended).toBe(false);
        expect(await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        vi.mocked(origin.channels.b!.channel.readHealth).mockReturnValue({ ...health, readyState: 'open' });
        await vi.waitFor(() => expect(origin.channels.b!.sent.map((sent) => sent.ordering?.seq)).toContain(2));
        const sentTowardD = origin.channels.b!.sent.find((sent) => sent.ordering?.seq === 2)!;
        const third = await sendOnRtcSeq(origin, 'rtc-3', 3);

        // RTC sent 2 toward d after the report: 3 must not tell d that 2 is not owed, or d drops 2 as stale.
        expect([third.ordering?.seq, third.ordering?.priorSeqByRecipient]).toEqual([3, {}]);
        expect(observeAtRecipient(third, 'd', 1).status).toBe('gap');
        expect(observeAtRecipient(sentTowardD, 'd', 1).status).toBe('in-order');
    });

    it('keeps every recipient the WS report named reached at a latest-wins sequence handed over before RTC submitted it, when an RTC send supersedes it (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin } = createFallbackSession(handedOver);
        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('pose-1', { supersedenceKey: 'pose' }), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(1));
        const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('pose-2', { supersedenceKey: 'pose' }), 'hand-over');
        await origin.manager.handOver(rtc.message.id.msgId);
        handedOver.add(rtc.message.id.msgId);
        const copy = await enqueueMinted(ws, rtc.message);
        expect(await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('pose-3', { supersedenceKey: 'pose' }), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent.map((sent) => sent.ordering?.seq)).toContain(3));
        const third = origin.channels.b!.sent.find((sent) => sent.ordering?.seq === 3)!;

        // The server sent b and c the WS copy of 2, so 3 leaves them there: one still at 1 waits for that copy. RTC
        // submitted 2 to nobody and the server dropped d, so d alone is owed nothing of 2.
        expect(origin.channels.b!.sent.map((sent) => sent.ordering?.seq)).toEqual([1, 3]);
        expect(third.ordering?.priorSeqByRecipient).toEqual({ d: 1 });
        expect(observeAtRecipient(third, 'b', 1).status).toBe('gap');
        expect(observeAtRecipient(third, 'd', 1).status).toBe('omitted');
    });

    it('names every recipient past a latest-wins sequence handed over before RTC submitted it while no report says the WS leg sent it (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin } = createFallbackSession(handedOver);
        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('pose-1', { supersedenceKey: 'pose' }), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(1));
        const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('pose-2', { supersedenceKey: 'pose' }), 'hand-over');
        await origin.manager.handOver(rtc.message.id.msgId);
        handedOver.add(rtc.message.id.msgId);
        await enqueueMinted(ws, rtc.message);

        // No report lands: the WS leg's copy of 2 was itself superseded before the server sent it.
        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('pose-3', { supersedenceKey: 'pose' }), 'hand-over');
        await vi.waitFor(
            () => expect(origin.channels.b!.sent.map((sent) => sent.ordering?.seq)).toContain(3),
            { timeout: AL_ORDERING_REPORT_WAIT_MS + 1_000 }
        );
        const third = origin.channels.b!.sent.find((sent) => sent.ordering?.seq === 3)!;

        // Nobody carried 2 to anyone as far as the origin knows: 3 tells every recipient it is not owed.
        expect(third.ordering?.priorSeqByRecipient).toEqual({ b: 1, c: 1, d: 1 });
        expect(observeAtRecipient(third, 'b', 1).status).toBe('omitted');
    });

    it('reads the RTC pair\'s row and sends of the handed-over message and of the sequence its dropped recipient stood at, which a WS-minted sequence\'s report does not (D1108)', async () => {
        const handedOver = new Set<string>();
        const backend = createReadLoggingBackend(createMemoryBackend());
        const { ws, origin, stores } = createFallbackSession(handedOver, backend);
        const first = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-1'), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(1));
        const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2'), 'hand-over');
        await origin.manager.handOver(rtc.message.id.msgId);
        handedOver.add(rtc.message.id.msgId);
        const copy = await enqueueMinted(ws, rtc.message);
        const minted = await enqueueMinted(ws, createRoomBroadcast('ws-3'));
        const namespace = stores.rtc.admissionStore.namespace;
        const positions = `L ${namespace}:sent-position:["chat:a:0",`;
        const pairWork = toALOutboundWorkKey(namespace, '');
        const isPairRead = (key: string) => key.includes(namespace) || key.startsWith(`W ${pairWork.topicId}/${pairWork.resourceId}/`);
        const toRowReads = async (msgId: string) => [
            `R ${toALOutboundSentMessageKey(namespace, msgId)}`,
            ...(await stores.rtc.admissionStore.readStoredMessage(msgId))!.sendEffectIds
                .map((effectId) => `W ${toKeyAsString(toALOutboundWorkKey(namespace, effectId))}`)
        ];

        const handedOverReads = await readReportKeys(stores, backend, copy);
        const mintedReads = await readReportKeys(stores, backend, minted);

        // Every report lists the pair's positions. One that drops a recipient the pair recorded also reads the pair's
        // sent row and each send of the message and its index of the track, then those of sequence 1, where that
        // recipient stood: RTC sent it.
        expect(handedOverReads.filter(isPairRead).sort()).toEqual([
            positions,
            ...await toRowReads(rtc.message.id.msgId),
            `L ${namespace}:ordering-message:["chat:a:0",`,
            ...await toRowReads(first.message.id.msgId)
        ].sort());
        expect(mintedReads.filter(isPairRead)).toEqual([positions]);
    });

    it('reads no row of the RTC pair\'s message when the report names every recipient the pair recorded reached (D1108)', async () => {
        const handedOver = new Set<string>();
        const backend = createReadLoggingBackend(createMemoryBackend());
        const { ws, origin, stores } = createFallbackSession(handedOver, backend);
        await sendOnRtc(origin, 'rtc-1', 1);
        const copy = await handOverUnsubmitted({ ws, origin, handedOver }, 'rtc-2');
        const namespace = stores.rtc.admissionStore.namespace;

        const reads = await readReportKeys(stores, backend, copy, []);

        expect(reads.filter((key) => key.includes(namespace)))
            .toEqual([`L ${namespace}:sent-position:["chat:a:0",`]);
    });

    it('does not stall a recipient the dequeue dropped from a handed-over send once that send has expired (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin } = createFallbackSession(handedOver);
        await sendOnRtc(origin, 'rtc-1', 1);
        const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2', { ttlMs: 1_500 }), 'hand-over');
        await origin.manager.handOver(rtc.message.id.msgId);
        handedOver.add(rtc.message.id.msgId);
        const copy = await enqueueMinted(ws, rtc.message);
        expect(await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });
        await new Promise((resolve) => setTimeout(resolve, 1_800));

        const third = await sendOnRtcSeq(origin, 'rtc-3', 3);

        // The message and its ordering row are gone; d's position on the track is not.
        expect([third.ordering?.seq, third.ordering?.priorSeqByRecipient]).toEqual([3, { d: 1 }]);
        expect(observeAtRecipient(third, 'd', 1).status).toBe('omitted');
    });

    it.each(['memory', 'indexeddb'] as const)(
        'leaves a recipient the dequeue dropped from the first send RTC recorded for it with no position on the track (D1108, %s)',
        async (kind) => {
            const handedOver = new Set<string>();
            const backend = kind === 'memory' ? createMemoryBackend() : createIndexedDbBackend();
            const { ws, origin } = createFallbackSession(handedOver, backend);
            const copy = await handOverUnsubmitted({ ws, origin, handedOver }, 'rtc-1');
            expect(await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d'])))
                .toEqual({ kind: 'committed' });

            const second = await sendOnRtcSeq(origin, 'rtc-2', 2);

            // No carrier sent d the track: its row is gone, not a position below the first sequence.
            expect([second.ordering?.seq, second.ordering?.priorSeqByRecipient]).toEqual([2, { d: 0 }]);
            expect(observeAtRecipient(second, 'd', undefined).status).toBe('entered');
        }
    );

    it('leaves a recipient the dequeue dropped at the sequence RTC carried it, though that send has expired and a live one lies below it (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin } = createFallbackSession(handedOver);
        await sendOnRtc(origin, 'rtc-1', 1);
        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2', { ttlMs: 1_000 }), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(2));
        await new Promise((resolve) => setTimeout(resolve, 1_400));
        const copy = await handOverUnsubmitted({ ws, origin, handedOver }, 'rtc-3');
        expect(copy.ordering?.originPriorSeqByRecipient, 'the WS copy no longer knows which carrier sent 2').toEqual({});
        expect(await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        const fourth = await sendOnRtcSeq(origin, 'rtc-4', 4);

        // Neither pair holds a row of 2 any more, so nothing rules it out: d, which RTC sent 2, is not set back to 1.
        expect([fourth.ordering?.seq, fourth.ordering?.priorSeqByRecipient]).toEqual([4, { d: 2 }]);
        expect(observeAtRecipient(fourth, 'd', 2).status).toBe('omitted');
    });

    it('never sets a recipient back past a handed-over sequence RTC carried it, when the dequeue drops it from that send and the next (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin } = createFallbackSession(handedOver);
        await sendOnRtc(origin, 'rtc-1', 1);
        // RTC submits 2 toward d, then 2 is handed over (its receipt ran out, or `takeTrack` took it) and the server drops d.
        const second = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2'), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(2));
        const sentTowardD = origin.channels.b!.sent[1]!;
        await origin.manager.handOver(second.message.id.msgId);
        handedOver.add(second.message.id.msgId);
        const secondCopy = await enqueueMinted(ws, second.message);
        expect(await ws.acceptServerControl(createServerOrderingReport(secondCopy, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });
        // 3 is handed over before RTC submits it, and the server drops d again.
        const thirdCopy = await handOverUnsubmitted({ ws, origin, handedOver }, 'rtc-3');
        expect(await ws.acceptServerControl(createServerOrderingReport(thirdCopy, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        const fourth = await sendOnRtcSeq(origin, 'rtc-4', 4);

        // RTC carried 2 toward d and nobody sent it 3: 4 names d at 2, so d waits for RTC's 2 and then reads 3 omitted.
        expect([fourth.ordering?.seq, fourth.ordering?.priorSeqByRecipient]).toEqual([4, { d: 2 }]);
        expect(observeAtRecipient(fourth, 'd', 1).status).toBe('gap');
        expect(observeAtRecipient(sentTowardD, 'd', 1).status).toBe('in-order');
        expect(observeAtRecipient(fourth, 'd', 2).status).toBe('omitted');
    });

    it('sets a recipient back past every handed-over sequence no carrier sent it, when their reports land after the last was admitted (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin } = createFallbackSession(handedOver);
        await sendOnRtc(origin, 'rtc-1', 1);
        // `takeTrack` hands the track's waiting sends over together: RTC submitted neither 2 nor 3.
        const secondCopy = await handOverUnsubmitted({ ws, origin, handedOver }, 'rtc-2');
        const thirdCopy = await handOverUnsubmitted({ ws, origin, handedOver }, 'rtc-3');
        expect([secondCopy.ordering?.seq, thirdCopy.ordering?.seq]).toEqual([2, 3]);
        for (const copy of [secondCopy, thirdCopy]) {
            expect(await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d'])))
                .toEqual({ kind: 'committed' });
        }

        const fourth = await sendOnRtcSeq(origin, 'rtc-4', 4);

        expect([fourth.ordering?.seq, fourth.ordering?.priorSeqByRecipient]).toEqual([4, { d: 1 }]);
        expect(observeAtRecipient(fourth, 'd', 1).status).toBe('omitted');
    });

    it('sets a recipient back past a sequence the WS leg minted, which the RTC recording read from the pending floor, when the dequeue dropped it from both (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin } = createFallbackSession(handedOver);
        await sendOnRtc(origin, 'rtc-1', 1);
        const fallback = await enqueueMinted(ws, createRoomBroadcast('fallback-2'));
        // 2's report is pending, so 3's recording waits its bound out and reads every recipient at the floor: 2.
        const thirdCopy = await handOverUnsubmitted({ ws, origin, handedOver }, 'rtc-3');
        for (const copy of [fallback, thirdCopy]) {
            expect(await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d'])))
                .toEqual({ kind: 'committed' });
        }

        const fourth = await sendOnRtcSeq(origin, 'rtc-4', 4);

        // RTC never carried 2, and the server sent d neither 2 nor 3: d stands where RTC's 1 left it.
        expect([fourth.ordering?.seq, fourth.ordering?.priorSeqByRecipient]).toEqual([4, { d: 1 }]);
        expect(observeAtRecipient(fourth, 'd', 1).status).toBe('omitted');
    });

    it('stops a set-back at the last sequence its walk may read: the recipient keeps a place it could not rule out (D1108)', async () => {
        const handedOver = new Set<string>();
        const burst = RateLimiter.init(1_000, AL_OUTBOUND_RECORDED_SET_BACK_WALK_LIMIT + 8);
        const { ws, origin } = createFallbackSession(handedOver, createMemoryBackend(), burst);
        await sendOnRtc(origin, 'rtc-1', 1);
        // RTC ends each send unsubmitted and no WS leg admits it, so no report is pending and none sets d back.
        for (let seq = 2; seq <= AL_OUTBOUND_RECORDED_SET_BACK_WALK_LIMIT + 2; seq += 1) {
            await endUnsubmitted(origin, `rtc-${seq}`);
        }
        const last = AL_OUTBOUND_RECORDED_SET_BACK_WALK_LIMIT + 3;
        const copy = await handOverUnsubmitted({ ws, origin, handedOver }, `rtc-${last}`);
        expect(copy.ordering?.seq).toBe(last);
        expect(await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d'])))
            .toEqual({ kind: 'committed' });

        const next = await sendOnRtcSeq(origin, 'rtc-next', last + 1);

        // The walk read the reported sequence and the limit less one below it: d stands at the first it did not read.
        expect(next.ordering?.priorSeqByRecipient).toEqual({ d: last - AL_OUTBOUND_RECORDED_SET_BACK_WALK_LIMIT });
    });

    it('holds the track\'s next RTC send behind a handed-over send\'s pending report, then stamps the exact record (P2)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin, stores } = createFallbackSession(handedOver);
        await sendOnRtc(origin, 'rtc-1', 1);
        const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2'), 'hand-over');
        await origin.manager.handOver(rtc.message.id.msgId);
        handedOver.add(rtc.message.id.msgId);
        const copy = await enqueueMinted(ws, rtc.message);
        const pendingReads = vi.spyOn(stores.rtc.admissionStore, 'readPendingReportSeqs');

        const third = sendOnRtcSeq(origin, 'rtc-3', 3);
        await waitUntilReadPendingTwice(pendingReads, 2);
        expect(origin.channels.b!.sent.map((sent) => sent.ordering?.seq), 'the RTC send waits for the report of 2')
            .not.toContain(3);
        await ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d']));

        // b's WS copy of 2 may still be in flight while the report is pending: only the landed report lets d pass it.
        expect((await third).ordering?.priorSeqByRecipient).toEqual({ d: 1 });
    });

    it('sets back no position the pair\'s own later send moved while the report was in flight (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin, stores } = createFallbackSession(handedOver);
        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-1', { seq: 1 }), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(1));
        const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2', { seq: 2 }), 'hand-over');
        await origin.manager.handOver(rtc.message.id.msgId);
        handedOver.add(rtc.message.id.msgId);
        const copy = await enqueueMinted(ws, rtc.message);
        const commits = holdReportCommitUntil(stores.ws, copy);
        const report = ws.acceptServerControl(createServerOrderingReport(copy, ['b', 'c', 'd'], ['d']));
        await vi.waitFor(() => expect(commits.held).toBe(true));

        // The report read d at 2; the pair's send of 3 waits its report out and records d at 3 before it commits.
        const third = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-3', { seq: 3 }), 'hand-over');
        expect(third.verdict.kind, third.reason).toBe('admitted');
        commits.release();
        expect(await report).toEqual({ kind: 'committed' });
        const fourth = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-4', { seq: 4 }), 'hand-over');

        expect(commits.statuses[0], 'd\'s row moved since the report read it').toBe('conflict');
        expect([fourth.message.ordering?.seq, fourth.message.ordering?.priorSeqByRecipient]).toEqual([4, {}]);
    });

    it('does not stall a recipient the real WS dequeue dropped from a handed-over send on the next RTC send (D1108)', async () => {
        const handedOver = new Set<string>();
        const { ws, origin } = createFallbackSession(handedOver);
        await sendOnRtc(origin, 'rtc-1', 1);
        // A durable send, so the server queues its WS copy and the dequeue re-checks the audience it captured.
        const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-2', { durability: 'local-outbox' }), 'hand-over');
        await origin.manager.handOver(rtc.message.id.msgId);
        handedOver.add(rtc.message.id.msgId);
        const copy = await enqueueMinted(ws, rtc.message);
        // d has no live connection by the dequeue's re-check.
        const server = createWsServer(['a', 'b', 'c']);
        await server.service.enqueueOutboxIfAbsent(copy, {
            admittedAudience: ['a', 'b', 'c', 'd'],
            admittedConnectionGenerationIds: undefined,
            recipientScope: undefined
        });

        await server.engine.runOnce();
        const report = await vi.waitFor(() => {
            const report = server.sockets.a!.sent
                .map((text) => JSON.parse(text) as ALMessage)
                .find((sent) => parseALControlMessage(sent)?.type === 'ordering-report');
            expect(report).toBeDefined();
            return report!;
        });
        expect(parseALControlMessage(report)?.payload).toMatchObject({ seq: 2, droppedPeerIds: ['d'] });
        expect(await ws.acceptServerControl(report)).toEqual({ kind: 'committed' });
        const third = await sendOnRtcSeq(origin, 'rtc-3', 3);

        expect(observeAtRecipient(third, 'd', 1).status).toBe('omitted');
        expect(observeAtRecipient(third, 'b', 1).status).toBe('gap');
    });

    it('stops waiting on a WS send that asked for no receipt once its report names whom it reached (W2)', async () => {
        const { ws, origin } = createFallbackSession();
        await sendOnRtc(origin, 'rtc-1', 1);
        const unreceipted = await enqueueMinted(ws, createRoomBroadcast('unreceipted-2', 'none'));
        expect(unreceipted.ordering?.seq).toBe(2);
        await ws.acceptServerControl(createServerOrderingReport(unreceipted, ['b', 'c']));

        const third = await sendOnRtc(origin, 'rtc-3', 2);

        // d was never sent 2: it reads 3 as an omission past it, not a gap nobody can serve.
        expect([third.ordering?.seq, third.ordering?.priorSeqByRecipient]).toEqual([3, { d: 1 }]);
        expect(observeAtRecipient(third, 'd', 1).status).toBe('omitted');
    });

    it('holds an RTC send behind a pending report until it lands, then stamps the exact record (P2)', async () => {
        const { ws, origin } = createFallbackSession();
        await sendOnRtc(origin, 'rtc-1', 1);
        const pending = await enqueueMinted(ws, createRoomBroadcast('unreceipted-2', 'none'));

        const third = sendOnRtc(origin, 'rtc-3', 2, 3_000);
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(origin.channels.b!.sent, 'the RTC send waits for the pending report').toHaveLength(1);
        await ws.acceptServerControl(createServerOrderingReport(pending, ['b', 'c']));

        expect((await third).ordering?.priorSeqByRecipient).toEqual({ d: 1 });
    });

    it('holds an RTC send that states its sequence behind a pending report as well (P2)', async () => {
        const { ws, origin } = createFallbackSession();
        await origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-1', { seq: 1 }), 'hand-over');
        await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(1));
        const pending = await enqueueMinted(ws, createRoomBroadcast('unreceipted-2', 'none', 2));
        expect(pending.ordering?.seq).toBe(2);

        const third = origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-3', { seq: 3 }), 'hand-over');
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(origin.channels.b!.sent, 'the RTC send waits for the pending report').toHaveLength(1);
        await ws.acceptServerControl(createServerOrderingReport(pending, ['b', 'c']));
        const admitted = await third;

        expect(admitted.verdict.kind, admitted.reason).toBe('admitted');
        expect([admitted.message.ordering?.seq, admitted.message.ordering?.priorSeqByRecipient]).toEqual([3, { d: 1 }]);
        expect(observeAtRecipient(admitted.message, 'd', 1).status).toBe('omitted');
    });

    it('stamps the floor once the wait for a report that never lands reaches its bound (P2, limit 2)', async () => {
        const { ws, origin } = createFallbackSession();
        await sendOnRtc(origin, 'rtc-1', 1);
        await enqueueMinted(ws, createRoomBroadcast('unreceipted-2', 'none'));
        const startedAtMs = Date.now();

        const third = await sendOnRtc(origin, 'rtc-3', 2, 3_000);

        expect(Date.now() - startedAtMs).toBeGreaterThanOrEqual(AL_ORDERING_REPORT_WAIT_MS - 50);
        // 2 may still be in flight to d: the record reads everybody at 2, and d asks for it rather than reading an omission.
        expect(third.ordering?.priorSeqByRecipient).toEqual({});
        expect(observeAtRecipient(third, 'd', 1).status).toBe('gap');
    });

    it('keeps the call order of two RTC sends when the first waits for a report and the second finds none pending', async () => {
        const { ws, origin } = createFallbackSession();
        const pending = await enqueueMinted(ws, createRoomBroadcast('unreceipted-1', 'none'));

        const first = origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-a'), 'hand-over');
        await new Promise((resolve) => setTimeout(resolve, 40));
        await ws.acceptServerControl(createServerOrderingReport(pending, ['b', 'c']));
        const second = origin.manager.enqueueLegIfAbsent(createRoomMulticast('rtc-b'), 'hand-over');

        const [a, b] = await Promise.all([first, second]);
        expect([a.message.ordering?.seq, b.message.ordering?.seq]).toEqual([2, 3]);
    });

    it('waits out a report that never lands once: the track\'s next RTC send stamps the floor at once (limit 3)', async () => {
        const { ws, origin } = createFallbackSession();
        await sendOnRtc(origin, 'rtc-1', 1);
        await enqueueMinted(ws, createRoomBroadcast('unreceipted-2', 'none'));
        await sendOnRtc(origin, 'rtc-3', 2, 3_000);
        const startedAtMs = Date.now();

        const fourth = await sendOnRtc(origin, 'rtc-4', 3);

        expect(Date.now() - startedAtMs, 'sequence 2 was waited out once').toBeLessThan(AL_ORDERING_REPORT_WAIT_MS / 2);
        expect(fourth.ordering?.priorSeqByRecipient).toEqual({});
    });

    it('waits again for a later pending report after one was waited out', async () => {
        const { ws, origin } = createFallbackSession();
        await sendOnRtc(origin, 'rtc-1', 1);
        await enqueueMinted(ws, createRoomBroadcast('unreceipted-2', 'none'));
        await sendOnRtc(origin, 'rtc-3', 2, 3_000);
        const pending = await enqueueMinted(ws, createRoomBroadcast('unreceipted-4', 'none'));

        const fifth = sendOnRtc(origin, 'rtc-5', 3, 3_000);
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(origin.channels.b!.sent, 'the RTC send waits for the report of 4').toHaveLength(2);
        await ws.acceptServerControl(createServerOrderingReport(pending, ['b', 'c']));

        // 2 was waited out and still stamps the floor for everybody; 4 is reported, so d reads it as an omission.
        expect((await fifth).ordering?.seq).toBe(5);
    });

    it('waits for a sequence minted late in an earlier send\'s wait: only what that wait first found was waited out', async () => {
        const { ws, origin } = createFallbackSession();
        await enqueueMinted(ws, createRoomBroadcast('unreceipted-1', 'none'));
        const first = sendOnRtc(origin, 'rtc-a', 1, 3_000);
        await new Promise((resolve) => setTimeout(resolve, AL_ORDERING_REPORT_WAIT_MS - 100));
        const late = await enqueueMinted(ws, createRoomBroadcast('unreceipted-2', 'none'));
        await first;

        const second = sendOnRtc(origin, 'rtc-b', 2, 3_000);
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(origin.channels.b!.sent, 'the RTC send waits for the report of 2').toHaveLength(1);
        await ws.acceptServerControl(createServerOrderingReport(late, ['b', 'c']));

        expect((await second).ordering?.seq).toBe(4);
    });

    it('does not hold an RTC send behind a WS send that skipped sequences and so asked for no report (D976)', async () => {
        const { ws, origin } = createFallbackSession();
        await sendOnRtc(origin, 'rtc-1', 1);
        const jump = await enqueueMinted(ws, createRoomBroadcast('jump-300', 'none', 300));
        expect([jump.ordering?.seq, jump.ordering?.reportAudience]).toEqual([300, undefined]);
        const startedAtMs = Date.now();

        const next = await sendOnRtc(origin, 'rtc-301', 2);

        expect(next.ordering?.seq).toBe(301);
        expect(Date.now() - startedAtMs, 'no report is pending for 300').toBeLessThan(AL_ORDERING_REPORT_WAIT_MS / 2);
        // 300 is the server's to refuse or pass: d, which holds 1, reads 301 past it rather than waiting for it.
        expect(observeAtRecipient(next, 'd', 1).status).toBe('omitted');
    });

    it('takes the report of a send a terminal receipt already ended (W3)', async () => {
        const { ws, origin } = createFallbackSession();
        await sendOnRtc(origin, 'rtc-1', 1);
        const receipted = await enqueueMinted(ws, createRoomBroadcast('receipted-2', 'all-logical-recipients'));
        expect(
            await ws.acceptServerControl(createServerReceipt({
                message: receipted,
                phase: 'complete',
                expectedRecipientPeerIds: ['b', 'c'],
                answer: { controlMsgId: 'receipt-complete-receipted-2', confirmedRecipientPeerIds: ['b', 'c'] }
            }))
        ).toEqual({ kind: 'committed' });
        expect(await ws.acceptServerControl(createServerOrderingReport(receipted, ['b', 'c']))).toEqual({ kind: 'committed' });

        const third = await sendOnRtc(origin, 'rtc-3', 2);

        expect(third.ordering?.priorSeqByRecipient).toEqual({ d: 1 });
    });

    it('settles a second copy of a report already taken as a duplicate, and refuses one naming another sequence', async () => {
        const { ws } = createFallbackSession();
        const fallback = await enqueueMinted(ws, createRoomBroadcast('fallback-1'));
        const report = createServerOrderingReport(fallback, ['b']);
        expect(await ws.acceptServerControl(report)).toEqual({ kind: 'committed' });

        expect(await ws.acceptServerControl(report)).toEqual({
            kind: 'duplicate',
            reason: 'AL ordering report moves no position of its track'
        });
        expect(
            await ws.acceptServerControl(createServerOrderingReport({
                ...fallback,
                ordering: { ...fallback.ordering, seq: 7 }
            }, ['b']))
        ).toMatchObject({ kind: 'rejected' });
    });

    it('moves nobody past a position a later report already gave it', async () => {
        const { ws, origin } = createFallbackSession();
        const second = await enqueueMinted(ws, createRoomBroadcast('fallback-1'));
        const third = await enqueueMinted(ws, createRoomBroadcast('fallback-2'));
        await ws.acceptServerControl(createServerOrderingReport(third, ['b', 'c', 'd']));
        await ws.acceptServerControl(createServerOrderingReport(second, ['b', 'c', 'd']));

        const next = await sendOnRtc(origin, 'rtc-3', 1);

        expect([next.ordering?.seq, next.ordering?.priorSeqByRecipient]).toEqual([3, {}]);
    });

    it('moves nobody back when the report of a sequence the floor dropped commits over a later report\'s', async () => {
        const stores = createSessionCarrierStores();
        const ws = createCarrierRuntime(stores.ws);
        const sent: ALMessage[] = [];
        for (let index = 0; index <= AL_OUTBOUND_MAX_PENDING_REPORT_SEQS; index += 1) {
            sent.push(await enqueueMinted(ws, createRoomBroadcast(`fallback-${index}`, 'none')));
        }
        const [dropped, kept] = [sent[0]!, sent.at(-1)!];
        expect(await stores.ws.admissionStore.readPendingReportSeqs(toALOrderingTrackKey(dropped)!)).not.toContain(1);
        const commits = holdReportCommitUntil(stores.ws, dropped);

        const droppedReport = ws.acceptServerControl(createServerOrderingReport(dropped, ['b', 'c']));
        await vi.waitFor(() => expect(commits.held).toBe(true));
        // The later report is admitted by another runtime of the store: this runtime's own arrivals take turns.
        expect(await createCarrierRuntime(stores.ws).acceptServerControl(createServerOrderingReport(kept, ['b', 'c'])))
            .toEqual({ kind: 'committed' });
        commits.release();
        await droppedReport;

        expect(commits.statuses[0], 'the dropped sequence\'s report read before the later one committed').toBe('conflict');
        expect(await readReportedPositions(stores.ws, sent[1]!, ['b', 'c'])).toEqual({ b: kept.ordering?.seq, c: kept.ordering?.seq });
    });

    it('moves nobody back when two reports of sequences the floor dropped commit over one read', async () => {
        const stores = createSessionCarrierStores();
        const ws = createCarrierRuntime(stores.ws);
        const sent: ALMessage[] = [];
        for (let index = 0; index <= AL_OUTBOUND_MAX_PENDING_REPORT_SEQS + 1; index += 1) {
            sent.push(await enqueueMinted(ws, createRoomBroadcast(`fallback-${index}`, 'none')));
        }
        const [first, second] = [sent[0]!, sent[1]!];
        expect(await stores.ws.admissionStore.readPendingReportSeqs(toALOrderingTrackKey(first)!)).not.toContain(2);
        const commits = holdReportCommitUntil(stores.ws, first);

        const firstReport = ws.acceptServerControl(createServerOrderingReport(first, ['b', 'c']));
        await vi.waitFor(() => expect(commits.held).toBe(true));
        // The later report is admitted by another runtime of the store: this runtime's own arrivals take turns.
        expect(await createCarrierRuntime(stores.ws).acceptServerControl(createServerOrderingReport(second, ['b', 'c'])))
            .toEqual({ kind: 'committed' });
        commits.release();
        await firstReport;

        expect(commits.statuses[0]).toBe('conflict');
        expect(await readReportedPositions(stores.ws, sent[2]!, ['b', 'c'])).toEqual({ b: 2, c: 2 });
    });
});

/**
 * The WS carrier runtime and the RTC origin of one session over their stores, minting on one head per track, sending
 * to b, c and d.
 */
function createFallbackSession(
    handedOver: ReadonlySet<string> = new Set(),
    backend = createMemoryBackend(),
    rateLimiter?: RateLimiter
) {
    const stores = createSessionCarrierStores(backend);
    const origin = createRtcOriginOverlayFixture({
        snapshot: createOriginSnapshot(['a', 'b', 'c', 'd'], 1),
        nextHopPeerIds: ['b'],
        stores: stores.rtc,
        rateLimiter
    });
    return { ws: createCarrierRuntime(stores.ws, createWsClientMintingPlanner(SESSION_ID, handedOver)), origin, stores };
}

/** An RTC room send of the session the page's hand-over ended before RTC submitted it, whose channel was not open. */
async function endUnsubmitted(origin: RtcOriginOverlayFixture, name: string): Promise<ALMessage> {
    const { channel } = origin.channels.b!;
    const health = channel.readHealth();
    vi.mocked(channel.readHealth).mockReturnValue({ ...health, readyState: 'connecting' });
    const rtc = await origin.manager.enqueueLegIfAbsent(createRoomMulticast(name), 'hand-over');
    expect(rtc.verdict.kind, rtc.reason).toBe('admitted');
    await origin.manager.handOver(rtc.message.id.msgId);
    vi.mocked(channel.readHealth).mockReturnValue({ ...health, readyState: 'open' });
    return rtc.message;
}

/** An RTC room send of the session handed to its WS leg before RTC submitted it: the WS leg's copy. */
async function handOverUnsubmitted(
    session: Pick<ReturnType<typeof createFallbackSession>, 'ws' | 'origin'> & { readonly handedOver: Set<string>; },
    name: string
): Promise<ALMessage> {
    const message = await endUnsubmitted(session.origin, name);
    session.handedOver.add(message.id.msgId);
    return await enqueueMinted(session.ws, message);
}

/** Resolves once the RTC origin's wait read `seq` pending a second time: a send it holds is waiting, not admitted. */
async function waitUntilReadPendingTwice(
    pendingReads: MockInstance<(trackKey: string) => Promise<readonly number[]>>,
    seq: number
): Promise<void> {
    await vi.waitFor(async () => {
        const reads = await Promise.all(pendingReads.mock.results.map((result) => result.value));
        expect(reads.filter((pending) => pending.includes(seq)).length).toBeGreaterThanOrEqual(2);
    });
}

/** The WS server the session's WS leg reaches, with a socket and a live connection for each of `connectedPeerIds`. */
function createWsServer(connectedPeerIds: readonly string[]) {
    const stores = createDefaultInMemoryALOutboundRuntimeStores({ decodePrepared: decodeWsQueueBoxServerPreparedMessage });
    const socket = new JsonWebSocketServer();
    const sockets: Record<string, TestWebSocket> = {};
    for (const peerId of connectedPeerIds) {
        sockets[peerId] = new TestWebSocket(`ws://${peerId}`);
        sockets[peerId].open();
        attachTestWebSocket(socket, new ConnectionContext({ id: peerId, socket: sockets[peerId] }));
    }
    const live: WsCapturedRecipientEligibilityFilter = async (input) => input.candidateSessionIds.filter((sessionId) => connectedPeerIds.includes(sessionId));
    const toRecipients = (peerIds: readonly string[]) => peerIds.map((peerId) => ({ peerId, connectionId: peerId }));
    const engine = new InboxOutboxEngine();
    const service = createDefaultWsQueueBoxServerService({
        name: 'server',
        inboundVolatileStores: undefined,
        socket,
        outbox: stores.workQueue,
        outboundStores: stores,
        queueEngine: engine,
        targetResolver: {
            requiresFrozenAudience: (message) => message.route.topicId === 'room.chat',
            resolveBroadcastRecipients: () => toRecipients(connectedPeerIds)
        },
        readAuthenticatedConnectionScope: () => ({
            scope: { applicationId: ORIGIN_ROOM.applicationId, workspaceId: ORIGIN_ROOM.workspaceId },
            expiresAtEpochMs: Date.now() + 30_000
        }),
        capturedRecipientEligibilityFilters: { durable: live, local: live, socket: live, roomAudience: live }
    });
    onTestFinished(async () => {
        await Promise.allSettled([service.dispose(), engine.stop()]);
    });
    return { service, engine, sockets };
}

/** The RTC origin's room multicast as its next hop b captured it, at the sequence `seq`. */
async function sendOnRtcSeq(origin: RtcOriginOverlayFixture, name: string, seq: number): Promise<ALMessage> {
    await origin.manager.enqueueLegIfAbsent(createRoomMulticast(name), 'hand-over');
    await vi.waitFor(() => expect(origin.channels.b!.sent.map((sent) => sent.ordering?.seq)).toContain(seq));
    return origin.channels.b!.sent.find((sent) => sent.ordering?.seq === seq)!;
}

/** The RTC origin's room multicast, as the `count`th copy its next hop b captured. */
async function sendOnRtc(
    origin: RtcOriginOverlayFixture,
    name: string,
    count: number,
    timeoutMs = 1_000
): Promise<ALMessage> {
    await origin.manager.enqueueLegIfAbsent(createRoomMulticast(name), 'hand-over');
    await vi.waitFor(() => expect(origin.channels.b!.sent).toHaveLength(count), { timeout: timeoutMs });
    return origin.channels.b!.sent[count - 1]!;
}

/** The keys the WS pair's admission read of `message`'s ordering report reads, dropping d unless told otherwise. */
async function readReportKeys(
    stores: SharedHeadCarrierStores,
    backend: ReturnType<typeof createReadLoggingBackend>,
    message: ALMessage,
    droppedPeerIds: readonly string[] = ['d']
): Promise<readonly string[]> {
    const report = parseALControlMessage(createServerOrderingReport(message, ['b', 'c', 'd'], droppedPeerIds));
    if (report?.type !== 'ordering-report') {
        throw new TypeError('Expected an ordering report');
    }
    return await backend.logReads(() => stores.ws.admissionStore.readOrderingReportAdmission(report.payload));
}

/** A backend that names each key its read sessions read while `logReads` runs: `R` a row, `L` a prefix, `W` a work row. */
function createReadLoggingBackend(inner: ALAdmissionWorkBackend) {
    let logged: string[] | undefined;
    const log = (entry: string) => logged?.push(entry);
    const backend: ALAdmissionWorkBackend = Object.create(inner);
    backend.readWithin = (read) =>
        inner.readWithin((session) =>
            read({
                read: (key, decode) => (log(`R ${key}`), session.read(key, decode)),
                list: (prefix, decode) => (log(`L ${prefix}`), session.list(prefix, decode)),
                readWork: (key) => (log(`W ${toKeyAsString(key)}`), session.readWork(key))
            })
        );
    return Object.assign(backend, {
        async logReads<TResult>(run: () => Promise<TResult>): Promise<readonly string[]> {
            logged = [];
            await run();
            const keys = logged;
            logged = undefined;
            return keys;
        }
    });
}

/** Holds the commit of `message`'s ordering report until released, and records the status of each of its commits. */
function holdReportCommitUntil(
    stores: ALOutboundRuntimeStores<ALOutboundTransportMessage>,
    message: ALMessage
): { readonly held: boolean; readonly statuses: readonly string[]; release(): void; } {
    const commit = stores.admissionStore.commitBundle.bind(stores.admissionStore);
    const released = Promise.withResolvers<void>();
    const state = { held: false, statuses: [] as string[], release: () => released.resolve() };
    vi.spyOn(stores.admissionStore, 'commitBundle').mockImplementation(async (bundle, observation) => {
        if (bundle.message.msgId !== message.id.msgId) {
            return await commit(bundle, observation);
        }
        if (state.statuses.length === 0) {
            state.held = true;
            await released.promise;
        }
        const status = await commit(bundle, observation);
        state.statuses.push(status);
        return status;
    });
    return state;
}

/** Each recipient's position on the track of `message`, as the shared head holds it for a report naming them. */
async function readReportedPositions(
    stores: ALOutboundRuntimeStores<ALOutboundTransportMessage>,
    message: ALMessage,
    recipientPeerIds: readonly string[]
): Promise<Readonly<Record<string, number>> | undefined> {
    const surface = await stores.admissionStore.readOrderingReportAdmission({
        msgId: message.id.msgId,
        originPeerId: message.id.senderId,
        orderingKey: message.ordering!.orderingKey!,
        seq: message.ordering!.seq!,
        audiencePeerIds: recipientPeerIds,
        droppedPeerIds: [],
        observedAtEpochMs: Date.now()
    });
    return surface.trackPositions?.positions.priorSeqByRecipient;
}

/** Both carriers' durable pairs of the session over one backend, minting on one head per track. */
function createSessionCarrierStores(backend: ALAdmissionWorkBackend = createMemoryBackend()): SharedHeadCarrierStores {
    return createSharedHeadCarrierStores(SESSION_ID, backend);
}

function createMemoryBackend(): ALAdmissionWorkBackend {
    return new InMemoryAdmissionBackend(createInMemoryALAdmissionState(new InMemoryQueueBox(new Map())), Date.now);
}

/** The session's one IndexedDB store, as the browser opens it for both carriers' pairs. */
function createIndexedDbBackend(): ALAdmissionWorkBackend {
    return new IndexedDbAdmissionBackend({
        schemaId: AL_ADMISSION_SCHEMA_ID,
        onStorageReset: () => {},
        dbName: `shared-ordering-head-${crypto.randomUUID()}`,
        storeName: 'entries',
        nowMs: Date.now,
        workNowMs: Date.now,
        newWriteToken: crypto.randomUUID.bind(crypto),
        observer: createPassThroughIndexedDbOperationObserver()
    });
}

function createCarrierRuntime(
    stores: ALOutboundRuntimeStores<ALOutboundTransportMessage>,
    planner = WS_CLIENT_PLANNER
): ALOutboundMessageRuntime<ALOutboundTransportMessage> {
    return createOutboundTestRuntimeFor({
        stores,
        decodePreparedMessage: decodeALOutboundTransportMessage,
        planOutgoingMessage: planner,
        sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
    });
}

/**
 * One carrier's admission read up to its commit, as its planner asks: the store-level phases a runtime runs under
 * the session's commit lock, here driven apart so two carriers read one head before either commits.
 */
async function readMintingAdmission(
    stores: ALOutboundRuntimeStores<ALOutboundTransportMessage>,
    message: ALMessage
): Promise<ALOutboundCommitBundle<ALOutboundTransportMessage>> {
    return await readOutboundTestAdmission({
        store: stores.admissionStore,
        message,
        creationNow: () => Temporal.Now.instant(),
        clock: { nowMs: () => Date.now() },
        planner: WS_CLIENT_PLANNER
    });
}

async function readSentSeq(
    stores: ALOutboundRuntimeStores<ALOutboundTransportMessage>,
    message: ALMessage
): Promise<number | undefined> {
    return (await stores.admissionStore.readSentMessage(message.id.msgId))?.msg.ordering?.seq;
}

async function enqueueMinted(
    runtime: Pick<ALOutboundMessageRuntime<ALOutboundTransportMessage>, 'enqueueIfAbsent'>,
    message: ALMessage
): Promise<ALMessage> {
    const result = await runtime.enqueueIfAbsent(message);
    expect(result.verdict.kind, result.reason).toBe('admitted');
    return result.message;
}

async function enqueueMintedSeq(
    runtime: Pick<ALOutboundMessageRuntime<ALOutboundTransportMessage>, 'enqueueIfAbsent'>,
    message: ALMessage
): Promise<number | undefined> {
    const result = await runtime.enqueueIfAbsent(message);
    expect(result.verdict.kind, result.reason).toBe('admitted');
    return result.message.ordering?.seq;
}

/** What a recipient holding `lastContiguousSeq` on the track, or no position on it, reads from a delivered copy. */
function observeAtRecipient(message: ALMessage, selfPeerId: string, lastContiguousSeq: number | undefined) {
    const nowMs = Date.now();
    return computeALOrderingObservation({
        snapshot: lastContiguousSeq === undefined ? undefined : { lastContiguousSeq, bufferedSeqs: [], updatedAtMs: nowMs },
        msg: message,
        nowMs,
        trackTtlMs: 60_000,
        apply: true,
        role: 'recipient',
        observer: 'addressed',
        selfPeerId,
        bufferedPriorSeqs: {},
        evictedTrack: false,
        latestWins: false,
        repairsGaps: true
    }).observation;
}

/** A WS room broadcast of the session on the ordering key `chat`, asking its outbound for the sequence unless it states one. */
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

/** What a test multicast states beyond its name: absent, it asks for its sequence and no receipt, takes the default durability and lives 30 s. */
interface RoomMulticastOptions {
    readonly seq?: number;
    readonly ack?: ALAckMode;
    readonly durability?: ALDurabilityAlgo;
    readonly ttlMs?: number;
    /** Stated, the send is latest-wins under this key. */
    readonly supersedenceKey?: string;
}

/** The RTC room multicast of the session on the same track. */
function createRoomMulticast(
    name: string,
    { seq, ack, durability, ttlMs = 30_000, supersedenceKey }: RoomMulticastOptions = {}
): ALMessage {
    return newALMulticastMessage(
        {
            createdAtEpochMs: Date.now(),
            senderId: SESSION_ID,
            route: newALRoute('room.chat', ORIGIN_ROOM.groupId, name),
            groupRef: ORIGIN_ROOM,
            typeId: 'chat.message.v1',
            resource: { name },
            options: {
                ttlMs,
                orderingKey: 'chat',
                seq,
                ack,
                qos: {
                    ...(durability === undefined ? {} : { durability: { algo: durability } }),
                    ...(supersedenceKey === undefined
                        ? {}
                        : { supersedence: { algo: 'latest-wins' as const, opts: { supersedenceKey } } })
                }
            }
        }
    );
}
