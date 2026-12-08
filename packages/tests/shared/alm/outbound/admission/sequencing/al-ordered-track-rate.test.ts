import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    ALOrderedTrackRate,
    toALOrderedTrackRateTrackId
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';

const T0 = 1_700_000_000_000;
const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const OTHER_ROOM = { ...ROOM, groupId: 'room-2' };

function createLedger(): ALOrderedTrackRate {
    return new ALOrderedTrackRate(AL_ORDERED_TRACK_RATE_LIMITS);
}

describe('the ordered track rate', () => {
    it('is two sends a second with a burst of two, frozen', () => {
        expect(AL_ORDERED_TRACK_RATE_LIMITS).toEqual({ sendsPerSecond: 2, burst: 2 });
        expect(Object.isFrozen(AL_ORDERED_TRACK_RATE_LIMITS)).toBe(true);
    });

    it.each([
        { sendsPerSecond: 0, burst: 2 },
        { sendsPerSecond: -1, burst: 2 },
        { sendsPerSecond: 1.5, burst: 2 },
        { sendsPerSecond: Number.NaN, burst: 2 },
        { sendsPerSecond: 2, burst: 0 },
        { sendsPerSecond: 2, burst: 2.5 },
        { sendsPerSecond: 2, burst: Number.POSITIVE_INFINITY }
    ])('fails at construction on figures that are not positive integers: %o', (limits) => {
        expect(() => new ALOrderedTrackRate(limits)).toThrow(TypeError);
    });

    it('admits a burst of two and refuses the third with the figures and the wait until the next token', () => {
        const ledger = createLedger();

        expect(ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0 }).right).toBe('spent');
        expect(ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: T0 }).right).toBe('spent');
        const refused = ledger.charge({ msgId: 'm-3', trackKey: 'chat', nowMs: T0 + 290 });

        expect(refused.left).toEqual({
            limit: 'ordered-track-rate',
            limits: AL_ORDERED_TRACK_RATE_LIMITS,
            waitMs: 210
        });
    });

    it('refills at two sends a second', () => {
        const ledger = createLedger();
        ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0 });
        ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: T0 });

        expect(ledger.charge({ msgId: 'm-3', trackKey: 'chat', nowMs: T0 + 499 }).left?.waitMs).toBe(1);
        expect(ledger.charge({ msgId: 'm-3', trackKey: 'chat', nowMs: T0 + 500 }).right).toBe('spent');
        expect(ledger.charge({ msgId: 'm-4', trackKey: 'chat', nowMs: T0 + 500 }).left?.waitMs).toBe(500);
        expect(ledger.charge({ msgId: 'm-4', trackKey: 'chat', nowMs: T0 + 1_000 }).right).toBe('spent');
    });

    it('keeps the offered send charged through a delayed fallback only on its own track', () => {
        const ledger = createLedger();
        const send = { msgId: 'slow', trackKey: 'chat', nowMs: T0 };
        expect(ledger.beginOffer(send)).toBeUndefined();

        const later = { ...send, nowMs: T0 + 2_000 };
        expect(ledger.charge(later).right).toBe('already-charged');
        expect(ledger.charge({ ...later, trackKey: 'other' }).right).toBe('spent');
        expect(ledger.charge({ ...later, msgId: 'next' }).right).toBe('spent');
        expect(ledger.charge({ ...later, msgId: 'last' }).right).toBe('spent');

        ledger.endOffer(send.msgId);
        expect(ledger.charge({ ...send, nowMs: T0 + 4_000 }).right).toBe('spent');
    });

    it('rates each track apart', () => {
        const ledger = createLedger();
        ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0 });
        ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: T0 });

        expect(ledger.charge({ msgId: 'm-3', trackKey: 'moves', nowMs: T0 }).right).toBe('spent');
        expect(ledger.charge({ msgId: 'm-4', trackKey: 'chat', nowMs: T0 }).left?.limit).toBe('ordered-track-rate');
    });

    it('drops a refilled track, which starts full and has forgotten the msgIds it charged', () => {
        const ledger = createLedger();
        ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0 });
        ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: T0 });

        // A repeat of m-1 is charged again: the bucket that remembered it is gone.
        expect(ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0 + 1_000 }).right).toBe('spent');
        expect(ledger.charge({ msgId: 'm-3', trackKey: 'chat', nowMs: T0 + 1_000 }).right).toBe('spent');
        expect(ledger.charge({ msgId: 'm-4', trackKey: 'chat', nowMs: T0 + 1_000 }).left?.waitMs).toBe(500);
    });

    it('charges one msgId once while its track is held', () => {
        const ledger = createLedger();
        ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0 });

        expect(ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0 + 10 }).right).toBe('already-charged');
        expect(ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: T0 + 10 }).right).toBe('spent');
        expect(ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0 + 20 }).right).toBe('already-charged');
    });

    it('remembers the newest twice-burst msgIds of a track that never refills', () => {
        const ledger = createLedger();
        // A steady two a second never lets the bucket refill, so only the count bound forgets.
        const charges = ['m-0', 'm-1', 'm-2', 'm-3', 'm-4', 'm-5'].map((msgId, index) => ({
            msgId,
            nowMs: index < 2 ? T0 : T0 + (index - 1) * 500
        }));
        for (const charge of charges) {
            expect(ledger.charge({ ...charge, trackKey: 'chat' }).right).toBe('spent');
        }
        const emptyAtMs = T0 + 2_000;

        expect(ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: emptyAtMs }).right).toBe('already-charged');
        expect(ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: emptyAtMs }).left?.limit)
            .toBe('ordered-track-rate');
    });

    it('never remembers a refused msgId, so the same send is charged when offered again', () => {
        const ledger = createLedger();
        ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0 });
        ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: T0 });
        expect(ledger.charge({ msgId: 'm-3', trackKey: 'chat', nowMs: T0 }).left).toBeDefined();

        expect(ledger.charge({ msgId: 'm-3', trackKey: 'chat', nowMs: T0 + 500 }).right).toBe('spent');
    });
});

describe('the track an ordered send is charged to', () => {
    it('is the sender, the room and the ordering key', () => {
        const chat = toALOrderedTrackRateTrackId(createRoomSend({ name: 'a', orderingKey: 'chat' }));

        expect(chat).toBeDefined();
        expect(toALOrderedTrackRateTrackId(createRoomSend({ name: 'b', orderingKey: 'chat', seq: 4 }))).toBe(chat);
        expect(toALOrderedTrackRateTrackId(createRoomSend({ name: 'c', orderingKey: 'moves' }))).not.toBe(chat);
        expect(toALOrderedTrackRateTrackId(createRoomSend({ name: 'd', orderingKey: 'chat', groupRef: OTHER_ROOM })))
            .not.toBe(chat);
        expect(toALOrderedTrackRateTrackId(createRoomSend({ name: 'e', orderingKey: 'chat', senderId: 'session-b' })))
            .not.toBe(chat);
    });

    it('is the sender and the key alone for a world broadcast', () => {
        const world = toALOrderedTrackRateTrackId(createWorldBroadcast('chat'));

        expect(world).toBeDefined();
        expect(world).not.toBe(toALOrderedTrackRateTrackId(createRoomSend({ name: 'a', orderingKey: 'chat' })));
    });

    it('is none for a send that names no ordering key', () => {
        expect(toALOrderedTrackRateTrackId(createRoomSend({ name: 'unordered' }))).toBeUndefined();
    });
});

interface RoomSendInput {
    readonly name: string;
    readonly orderingKey?: string;
    readonly seq?: number;
    readonly groupRef?: typeof ROOM;
    readonly senderId?: string;
}

function createRoomSend(input: RoomSendInput): ALMessage {
    const groupRef = input.groupRef ?? ROOM;
    return newALMulticastMessage({
        createdAtEpochMs: T0,
        senderId: input.senderId ?? 'session-a',
        route: newALRoute('room.chat', groupRef.groupId, input.name),
        groupRef,
        typeId: 'room.chat.v1',
        resource: {},
        options: input.orderingKey === undefined ? {} : { orderingKey: input.orderingKey, seq: input.seq }
    });
}

function createWorldBroadcast(orderingKey: string): ALMessage {
    return newALBroadcastMessage({
        createdAtEpochMs: T0,
        senderId: 'session-a',
        route: newALRoute('app.chat', 'world', 'world-keyed'),
        scope: 'world',
        typeId: 'app.chat.v1',
        resource: {},
        options: { ordering: { orderingKey, seq: 1 } }
    });
}
