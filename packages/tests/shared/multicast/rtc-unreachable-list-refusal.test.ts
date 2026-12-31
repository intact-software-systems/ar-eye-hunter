import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi
} from 'vitest';

import { newALBroadcastMessage, type ALAckMode, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ALOutboundEnqueueResult } from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import type { RtcCarrierGapAdmission } from '@shared/multicast/compute-rtc-outbound-carrier-availability.ts';

import { advanceUntil } from '../advance-until.ts';
import {
    createOriginSnapshot,
    createRtcOriginOverlayFixture,
    ORIGIN_ROOM,
    readSentTargets,
    toOriginFrozenTargets,
    toOriginSnapshotAfterLeave,
    type RtcOriginOverlayFixture
} from './rtc-origin-overlay-fixture.ts';

const ROOM = createOriginSnapshot(['a', 'b', 'c'], 4);
const NOBODY_THERE = 'unauthorized: the list names no session in the room as this page sees it (snapshot version 4)';

describe('the RTC leg of a receipted send whose stated list leaves nobody who is in the room (D1433)', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    it.each<{ carrierGap: RtcCarrierGapAdmission; verdict: Partial<ALOutboundEnqueueResult['verdict']>; }>([
        { carrierGap: 'hold', verdict: { kind: 'refused', reason: 'unauthorized', detail: NOBODY_THERE } },
        { carrierGap: 'hand-over', verdict: { kind: 'unroutable', reason: 'no-route', detail: NOBODY_THERE } }
    ])('is answered $verdict.kind before anything is stored or signed ($carrierGap), naming the list its sender stated', async ({ carrierGap, verdict }) => {
        const fixture = createFixture();
        const message = createListSend({ recipientPeerIds: ['a', 'x'] });

        const answered = await enqueueAndDrain(fixture, message, carrierGap);

        expect(answered.verdict).toEqual(verdict);
        expect(answered.message.targets).toEqual(message.targets);
        expect(answered.message.proof).toBeUndefined();
        await expectNothingKept(fixture, message);
    });

    it('is refused in a room without an accepted layout, where its rtc leg waits for nobody', async () => {
        const fixture = createFixture();
        fixture.groups.accept('room', { ...ROOM, group: { ...ROOM.group, acceptedLayoutIdentity: null } });
        const message = createListSend({ recipientPeerIds: ['x'], durability: 'local-outbox' });

        const answered = await enqueueAndDrain(fixture, message, 'hold');

        expect(answered.verdict).toMatchObject({ kind: 'refused', reason: 'unauthorized' });
        await expectNothingKept(fixture, message);
    });

    it('held without a room snapshot, settles refused at the dequeue that first reads the room, and sends nothing', async () => {
        const fixture = createFixture();
        fixture.groups.delete('room');
        const message = createListSend({ recipientPeerIds: ['x'], durability: 'local-outbox' });
        const held = await enqueueAndDrain(fixture, message, 'hold');

        fixture.groups.accept('room', ROOM);
        await vi.advanceTimersByTimeAsync(5_000);

        expect(held.verdict).toEqual({ kind: 'admitted', durable: true, queuedAttempts: 0 });
        expect(fixture.settlements.filter(({ kind }) => kind === 'admission')).toEqual([
            expect.objectContaining({ kind: 'admission', verdict: { kind: 'refused', reason: 'unauthorized', detail: NOBODY_THERE } })
        ]);
        expect(Object.values(fixture.channels).flatMap(({ sent }) => sent)).toEqual([]);
        expect((await fixture.resources.admissionStore.readStoredMessage(message.id.msgId))?.ended).toBe(true);
    });

    it('without a room snapshot, is handed over with its list, as the room alone can judge it', async () => {
        const fixture = createFixture();
        fixture.groups.delete('room');
        const message = createListSend({ recipientPeerIds: ['x'] });

        const answered = await enqueueAndDrain(fixture, message, 'hand-over');

        expect(answered.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(answered.message.targets).toEqual(message.targets);
    });

    it('keeps a list frozen while its session was there after that session left, through the re-plan of its retry', async () => {
        const fixture = createFixture();
        const message = createListSend({ recipientPeerIds: ['b'], durability: 'local-outbox' });
        const admitted = await enqueueAndDrain(fixture, message, 'hold');
        await advanceUntil(() => fixture.channels.b!.sent.length > 0);

        fixture.groups.accept('room', toOriginSnapshotAfterLeave(ROOM, 'b'));
        await vi.advanceTimersByTimeAsync(3_000);

        expect(admitted.verdict.kind).toBe('admitted');
        expect(fixture.settlements.filter(({ kind }) => kind === 'admission')).toEqual([]);
        expect(readSentTargets(fixture.channels.b!)[0]).toEqual(toOriginFrozenTargets(['b'], 4));
        expect(await fixture.resources.admissionStore.readPendingAck({ originPeerId: 'a', msgId: message.id.msgId }))
            .toMatchObject({ expectedPeerIds: ['b'], attempts: 1 });
    });

    it.each(['hold', 'hand-over'] as const)('is not judged when it asks no receipt (%s): it has no route', async (carrierGap) => {
        const fixture = createFixture();

        const answered = await enqueueAndDrain(fixture, createListSend({ recipientPeerIds: ['x'], ack: 'none' }), carrierGap);

        expect(answered.verdict).toMatchObject({ kind: 'unroutable', reason: 'no-route' });
        expect(answered.verdict).not.toMatchObject({ detail: NOBODY_THERE });
    });
});

interface ListSend {
    readonly recipientPeerIds: readonly string[];
    readonly durability?: 'volatile' | 'local-outbox';
    readonly ack?: ALAckMode;
}

function createFixture(): RtcOriginOverlayFixture {
    return createRtcOriginOverlayFixture({ snapshot: createOriginSnapshot(['a', 'b', 'c'], 4), nextHopPeerIds: ['b', 'c'] });
}

function createListSend({ recipientPeerIds, durability = 'volatile', ack = 'receiver' }: ListSend): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: Date.now(),
        senderId: 'a',
        route: { topicId: 'chat', resourceId: 'unreachable-list', contextId: ORIGIN_ROOM.groupId },
        scope: 'room',
        typeId: 'chat.message.v1',
        resource: {},
        options: {
            ack,
            reliability: 'at-least-once',
            ttlMs: 30_000,
            qos: { durability: { algo: durability } },
            groupRef: ORIGIN_ROOM,
            recipientPeerIds
        }
    });
}

async function enqueueAndDrain(
    fixture: RtcOriginOverlayFixture,
    message: ALMessage,
    carrierGap: RtcCarrierGapAdmission
): Promise<ALOutboundEnqueueResult> {
    const result = await fixture.manager.enqueueLegIfAbsent(message, carrierGap);
    await vi.advanceTimersByTimeAsync(0);
    return result;
}

async function expectNothingKept(fixture: RtcOriginOverlayFixture, message: ALMessage): Promise<void> {
    expect(await fixture.resources.workQueue.getAllKeys()).toEqual([]);
    expect(await fixture.resources.admissionStore.readStoredMessage(message.id.msgId)).toBeUndefined();
    expect(Object.values(fixture.channels).flatMap(({ sent }) => sent)).toEqual([]);
}
