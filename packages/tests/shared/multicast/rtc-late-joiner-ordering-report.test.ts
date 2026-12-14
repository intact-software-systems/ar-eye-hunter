import {
    describe,
    expect,
    it,
    vi
} from 'vitest';

import {
    newALBroadcastMessage,
    newALMulticastMessage,
    newALRoute,
    type ALMessage
} from '@shared/al-contracts/al-contract.ts';
import { createInMemoryALAdmissionState, InMemoryAdmissionBackend } from '@shared/alm/al-admission-backend.ts';

import { advanceUntil, drainUntil } from '../advance-until.ts';
import {
    createServerOrderingReport,
    createSharedHeadCarrierStores,
    createWsClientSender
} from '../alm/outbound-runtime-test-fixture.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    useFakeClock
} from './rtc-origin-overlay-fixture.ts';
import {
    findGapNack,
    readGapNack,
    readGapRequestNumber,
    readOwnAcks
} from './rtc-relay-gap-nack-fixture.ts';
import { createRtcRelayOverlayFixture } from './rtc-relay-overlay-fixture.ts';

describe('RTC delivery to a fresh track after two WS broadcasts excluded the joiner', () => {
    useFakeClock();

    it.each([
        { reportDelayMs: 500, held: false },
        { reportDelayMs: 1_637, held: true }
    ])('dispatches 3 once with a report after $reportDelayMs ms (held: $held)', async ({ reportDelayMs, held }) => {
        const backend = new InMemoryAdmissionBackend(createInMemoryALAdmissionState(), Date.now);
        const stores = createSharedHeadCarrierStores('a', backend);
        const ws = createWsClientSender({
            stores: { ...stores.ws, backend, sessionId: 'a' },
            sendPreparedMessage: async () => ({ status: 'sent', submissionAttempted: true })
        });
        const snapshot = createOriginSnapshot(['a', 'b', 'c'], 1);
        const origin = createRtcOriginOverlayFixture({ snapshot, nextHopPeerIds: ['b', 'c'], stores: stores.rtc });
        const joiner = createRtcRelayOverlayFixture({ snapshot, selfPeerId: 'c', neighbourPeerIds: ['a'] });

        const first = await ws.enqueueIfAbsent(createBroadcastExcludingJoiner('first'));
        const second = await ws.enqueueIfAbsent(createBroadcastExcludingJoiner('second'));
        expect([first.message.ordering?.seq, second.message.ordering?.seq]).toEqual([1, 2]);
        expect(await ws.acceptServerControl(createServerOrderingReport(first.message, ['b']))).toEqual({ kind: 'committed' });
        const report = createServerOrderingReport(second.message, ['b']);

        const floor = stores.rtc.admissionStore;
        const readPending = floor.readPendingReportSeqs.bind(floor);
        const pending = Promise.withResolvers<readonly number[]>();
        vi.spyOn(floor, 'readPendingReportSeqs').mockImplementationOnce((trackKey) => {
            const sequences = readPending(trackKey);
            pending.resolve(sequences);
            return sequences;
        });
        const message = createMulticastToRoom();
        const third = origin.manager.enqueueLegIfAbsent(message, 'hand-over');
        expect(await pending.promise).toEqual([2]);

        // Start the relative clock at the first pending read, independent of command or WS send time.
        const waitStartedAt = Date.now();
        const delay = new Promise<void>((resolve) => setTimeout(resolve, reportDelayMs));
        const reportCommit = delay.then(async () => {
            const outcome = await ws.acceptServerControl(report);
            return { outcome, elapsedMs: Date.now() - waitStartedAt };
        });

        // Let real WebCrypto complete at the expected admission checkpoint without advancing fake time.
        const admitted = async () => (await floor.readSentMessage(message.id.msgId)) !== undefined;
        await vi.advanceTimersByTimeAsync(999);
        if (!held) {
            await drainUntil(admitted);
        }
        const beforeDeadline = await floor.readSentMessage(message.id.msgId);
        expect(beforeDeadline?.msg.ordering?.seq).toBe(held ? undefined : 3);

        // D1099 bounds the wait at one second. Admission and dispatch then run on their own turns.
        await vi.advanceTimersByTimeAsync(101);
        if (held) {
            await drainUntil(admitted);
        }
        expect((await floor.readSentMessage(message.id.msgId))?.msg.ordering?.seq).toBe(3);
        await vi.advanceTimersByTimeAsync(1_637 - (Date.now() - waitStartedAt));
        expect(await reportCommit).toEqual({ outcome: { kind: 'committed' }, elapsedMs: reportDelayMs });
        expect((await third).verdict.kind).toBe('admitted');

        const copies = origin.channels.c!.sent;
        await drainUntil(() => copies.length > 0);
        const [copy] = copies;
        expect(copy.ordering?.seq).toBe(3);
        expect(copy.ordering?.priorSeqByRecipient).toEqual(held ? {} : { c: 0 });
        const receivedAt = Date.now();
        await joiner.receive(copy, 'a');
        expect(joiner.diagnostics).toContainEqual(expect.objectContaining({
            kind: 'admission-outcome',
            msgId: copy.id.msgId,
            carrier: 'rtc',
            outcome: 'committed'
        }));
        if (held) {
            await drainUntil(async () => findGapNack(await joiner.readSent('a')) !== undefined);
            expect(readGapNack(await joiner.readSent('a')).payload).toMatchObject({
                msgId: copy.id.msgId,
                expectedSeq: 1,
                missingRanges: [{ from: 1, to: 2 }]
            });
            expect(readOwnAcks(await joiner.readSentControls('a'), copy)).toEqual([]);
            // Drain each real signature at D713's maximum stretch (1.5x) before advancing to the next renewal.
            for (const [request, dueBy] of [[2, 1_500], [3, 4_500]] as const) {
                await vi.advanceTimersByTimeAsync(dueBy - (Date.now() - receivedAt));
                await drainUntil(async () => {
                    const controls = await joiner.readSent('a');
                    return controls.some((control) => readGapRequestNumber(control, 'c') === request);
                });
            }
            // D713's 7–10.5 s hold starts at the gap. Reading controls can itself advance the fake clock.
            await vi.advanceTimersByTimeAsync(6_999 - (Date.now() - receivedAt));
            expect(joiner.delivered).toEqual([]);

            // Observe the held delivery before allowing any additional turns for its ACK.
            await vi.advanceTimersByTimeAsync(10_999 - (Date.now() - receivedAt));
            await drainUntil(() => joiner.delivered.length > 0);
            expect(joiner.delivered.length).toBeGreaterThan(0);
        }

        // A signature completing on the last fake timer queues the ACK on the following tick.
        await advanceUntil(async () => readOwnAcks(await joiner.readSentControls('a'), copy).length > 0, 1, 10);
        expect(readOwnAcks(await joiner.readSentControls('a'), copy)).toEqual(['delivered']);
        const requests = (await joiner.readSent('a')).map((control) => readGapRequestNumber(control, 'c'));
        expect(requests.filter((number) => number !== undefined)).toEqual(held ? [1, 2, 3] : []);
        expect(joiner.delivered.map((message) => message.ordering?.seq)).toEqual([3]);
    });
});

function createBroadcastExcludingJoiner(name: string): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: newALRoute('chat', ORIGIN_ROOM.groupId, name),
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: { name },
        options: {
            groupRef: ORIGIN_ROOM,
            exceptPeerIds: ['c'],
            ttlMs: 30_000,
            ack: 'none',
            reliability: 'best-effort',
            ordering: { orderingKey: 'chat' },
            qos: { durability: { algo: 'local-outbox' } }
        }
    });
}

function createMulticastToRoom(): ALMessage {
    return newALMulticastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: newALRoute('chat', ORIGIN_ROOM.groupId, 'third'),
        groupRef: ORIGIN_ROOM,
        typeId: 'chat.message.v1',
        resource: { name: 'third' },
        options: {
            ttlMs: 30_000,
            ack: 'receiver',
            reliability: 'at-least-once',
            orderingKey: 'chat',
            qos: { durability: { algo: 'local-outbox' } }
        }
    });
}
