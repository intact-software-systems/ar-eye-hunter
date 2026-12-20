import { describe, expect, it } from 'vitest';

import { newALBroadcastMessage, newALMulticastMessage, newALRoute, type ALMessage } from '@shared/al-contracts/al-contract.ts';
import { toALSequenceTrackKey } from '@shared/al-contracts/al-runtime.ts';
import {
    AL_ORDERED_TRACK_RATE_LIMITS,
    ALOrderedTrackRate,
    toALOrderedTrackRateCharge,
    toALOrderedTrackRateTrackId,
    type ALOrderedTrackRateLimits
} from '@shared/alm/outbound/admission/sequencing/al-ordered-track-rate.ts';
import { LatestRepository } from '@shared/cache/LatestRepository.ts';

const T0 = 1_700_000_000_000;
const HOUR_MS = 60 * 60_000;
const ROOM = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room-1' };
const OTHER_ROOM = { ...ROOM, groupId: 'room-2' };
/** Mechanics at a bound of two room tracks, at a rate no case here reaches unless it names the shipped one. */
const TWO_ROOM_TRACKS: ALOrderedTrackRateLimits = { sendsPerSecond: 1_000, burst: 1_000, roomTracks: 2 };
/** A charge with no room track: the rate alone judges it. */
const RATE_ONLY = { roomTrack: undefined } as const;

function createHeldRoomTracks(): LatestRepository<string, true> {
    return new LatestRepository<string, true>({ evictsPerWindow: 0 });
}

function createLedger(limits: ALOrderedTrackRateLimits = AL_ORDERED_TRACK_RATE_LIMITS): ALOrderedTrackRate {
    return new ALOrderedTrackRate({ limits, roomTrackHoldMs: HOUR_MS, heldRoomTracks: createHeldRoomTracks() });
}

/** A charge on its own rate track and room track `key`, held to `expiresAtMs` at the latest when it states one. */
function toRoomCharge(
    msgId: string,
    key: string,
    nowMs: number,
    expiresAtMs?: number
): ALOrderedTrackRate.Charge {
    return { msgId, trackKey: `rate:${key}`, nowMs, roomTrack: { trackKey: key, expiresAtMs } };
}

describe('the ordered track rate', () => {
    it('is two sends a second with a burst of two, and 256 room tracks, frozen', () => {
        expect(AL_ORDERED_TRACK_RATE_LIMITS).toEqual({ sendsPerSecond: 2, burst: 2, roomTracks: 256 });
        expect(Object.isFrozen(AL_ORDERED_TRACK_RATE_LIMITS)).toBe(true);
    });

    it.each([
        { sendsPerSecond: 0, burst: 2, roomTracks: 256 },
        { sendsPerSecond: -1, burst: 2, roomTracks: 256 },
        { sendsPerSecond: 1.5, burst: 2, roomTracks: 256 },
        { sendsPerSecond: Number.NaN, burst: 2, roomTracks: 256 },
        { sendsPerSecond: 2, burst: 0, roomTracks: 256 },
        { sendsPerSecond: 2, burst: 2.5, roomTracks: 256 },
        { sendsPerSecond: 2, burst: Number.POSITIVE_INFINITY, roomTracks: 256 },
        { sendsPerSecond: 2, burst: 2, roomTracks: 0 },
        { sendsPerSecond: 2, burst: 2, roomTracks: 2.5 }
    ])('fails at construction on figures that are not positive integers: %o', (limits) => {
        expect(() => createLedger(limits)).toThrow(TypeError);
    });

    it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('fails at construction on a hold of %d ms', (roomTrackHoldMs) => {
        expect(() => new ALOrderedTrackRate({ limits: AL_ORDERED_TRACK_RATE_LIMITS, roomTrackHoldMs, heldRoomTracks: createHeldRoomTracks() })).toThrow(
            TypeError
        );
    });

    it('admits a burst of two and refuses the third with the figures and the wait until the next token', () => {
        const ledger = createLedger();

        expect(ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0, ...RATE_ONLY }).right).toBe('spent');
        expect(ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: T0, ...RATE_ONLY }).right).toBe('spent');
        const refused = ledger.charge({ msgId: 'm-3', trackKey: 'chat', nowMs: T0 + 290, ...RATE_ONLY });

        expect(refused.left).toEqual({
            limit: 'ordered-track-rate',
            limits: AL_ORDERED_TRACK_RATE_LIMITS,
            waitMs: 210
        });
    });

    it('refills at two sends a second', () => {
        const ledger = createLedger();
        const charge = (msgId: string, nowMs: number) => ledger.charge({ msgId, trackKey: 'chat', nowMs, ...RATE_ONLY });
        charge('m-1', T0);
        charge('m-2', T0);

        expect(waitMsOf(charge('m-3', T0 + 499).left)).toBe(1);
        expect(charge('m-3', T0 + 500).right).toBe('spent');
        expect(waitMsOf(charge('m-4', T0 + 500).left)).toBe(500);
        expect(charge('m-4', T0 + 1_000).right).toBe('spent');
    });

    it('keeps the offered send charged through a delayed fallback only on its own track', () => {
        const ledger = createLedger();
        const send = { msgId: 'slow', trackKey: 'chat', nowMs: T0, ...RATE_ONLY };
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
        ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0, ...RATE_ONLY });
        ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: T0, ...RATE_ONLY });

        expect(ledger.charge({ msgId: 'm-3', trackKey: 'moves', nowMs: T0, ...RATE_ONLY }).right).toBe('spent');
        expect(ledger.charge({ msgId: 'm-4', trackKey: 'chat', nowMs: T0, ...RATE_ONLY }).left?.limit)
            .toBe('ordered-track-rate');
    });

    it('drops a refilled track, which starts full and has forgotten the msgIds it charged', () => {
        const ledger = createLedger();
        const charge = (msgId: string, nowMs: number) => ledger.charge({ msgId, trackKey: 'chat', nowMs, ...RATE_ONLY });
        charge('m-1', T0);
        charge('m-2', T0);

        // A repeat of m-1 is charged again: the bucket that remembered it is gone.
        expect(charge('m-1', T0 + 1_000).right).toBe('spent');
        expect(charge('m-3', T0 + 1_000).right).toBe('spent');
        expect(waitMsOf(charge('m-4', T0 + 1_000).left)).toBe(500);
    });

    it('charges one msgId once while its track is held', () => {
        const ledger = createLedger();
        const charge = (msgId: string, nowMs: number) => ledger.charge({ msgId, trackKey: 'chat', nowMs, ...RATE_ONLY });
        charge('m-1', T0);

        expect(charge('m-1', T0 + 10).right).toBe('already-charged');
        expect(charge('m-2', T0 + 10).right).toBe('spent');
        expect(charge('m-1', T0 + 20).right).toBe('already-charged');
    });

    it('remembers the newest twice-burst msgIds of a track that never refills', () => {
        const ledger = createLedger();
        // A steady two a second never lets the bucket refill, so only the count bound forgets.
        const charges = ['m-0', 'm-1', 'm-2', 'm-3', 'm-4', 'm-5'].map((msgId, index) => ({
            msgId,
            nowMs: index < 2 ? T0 : T0 + (index - 1) * 500
        }));
        for (const charge of charges) {
            expect(ledger.charge({ ...charge, trackKey: 'chat', ...RATE_ONLY }).right).toBe('spent');
        }
        const emptyAtMs = T0 + 2_000;

        expect(ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: emptyAtMs, ...RATE_ONLY }).right)
            .toBe('already-charged');
        expect(ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: emptyAtMs, ...RATE_ONLY }).left?.limit)
            .toBe('ordered-track-rate');
    });

    it('never remembers a refused msgId, so the same send is charged when offered again', () => {
        const ledger = createLedger();
        ledger.charge({ msgId: 'm-1', trackKey: 'chat', nowMs: T0, ...RATE_ONLY });
        ledger.charge({ msgId: 'm-2', trackKey: 'chat', nowMs: T0, ...RATE_ONLY });
        expect(ledger.charge({ msgId: 'm-3', trackKey: 'chat', nowMs: T0, ...RATE_ONLY }).left).toBeDefined();

        expect(ledger.charge({ msgId: 'm-3', trackKey: 'chat', nowMs: T0 + 500, ...RATE_ONLY }).right).toBe('spent');
    });
});

describe('the bound on the room tracks a page holds', () => {
    it('refuses a third room track at a bound of two, naming the held count', () => {
        const ledger = createLedger(TWO_ROOM_TRACKS);
        ledger.charge(toRoomCharge('m-1', 'chat', T0));
        ledger.charge(toRoomCharge('m-2', 'moves', T0));

        const refused = ledger.charge(toRoomCharge('m-3', 'cursor', T0));

        expect(refused.left).toEqual({ limit: 'room-tracks', limits: TWO_ROOM_TRACKS, heldTracks: 2 });
        expect(ledger.readReport(T0).roomTracksHeld).toBe(2);
    });

    it('spends no rate token for a room-tracks refusal', () => {
        // At one send a burst, the refused send's rate track still holds its one token for the next send on it.
        const ledger = createLedger({ sendsPerSecond: 1, burst: 1, roomTracks: 1 });
        ledger.charge(toRoomCharge('held', 'chat', T0));

        expect(ledger.charge({ ...toRoomCharge('refused', 'cursor', T0), trackKey: 'rate:shared' }).left?.limit)
            .toBe('room-tracks');
        expect(ledger.charge({ msgId: 'world', trackKey: 'rate:shared', nowMs: T0, ...RATE_ONLY }).right).toBe('spent');
    });

    it('counts one key sent to two rooms as one room track, as the server does', () => {
        const ledger = createLedger({ ...TWO_ROOM_TRACKS, roomTracks: 1 });
        const first = toALOrderedTrackRateCharge(createRoomSend({ name: 'a', orderingKey: 'chat' }), T0);
        const second = toALOrderedTrackRateCharge(
            createRoomSend({ name: 'b', orderingKey: 'chat', groupRef: OTHER_ROOM }),
            T0
        );

        expect(ledger.charge(first!).right).toBe('spent');
        expect(ledger.charge(second!).right).toBe('spent');
        expect(ledger.readReport(T0).roomTracksHeld).toBe(1);
    });

    it('judges every ledger over one held set by one count, so a later connect\'s ledger sees the earlier one\'s tracks', () => {
        const heldRoomTracks = createHeldRoomTracks();
        const earlier = new ALOrderedTrackRate({ limits: TWO_ROOM_TRACKS, roomTrackHoldMs: HOUR_MS, heldRoomTracks });
        earlier.charge(toRoomCharge('m-1', 'chat', T0));
        const later = new ALOrderedTrackRate({
            limits: { ...TWO_ROOM_TRACKS, roomTracks: 1 },
            roomTrackHoldMs: HOUR_MS,
            heldRoomTracks
        });

        expect(later.readReport(T0).roomTracksHeld).toBe(1);
        expect(later.charge(toRoomCharge('m-2', 'moves', T0)).left).toMatchObject({ limit: 'room-tracks', heldTracks: 1 });
        expect(later.charge(toRoomCharge('m-3', 'chat', T0)).right).toBe('spent');
    });

    it('refuses the 257th room track at the shipped bound and admits every send on the 256 it holds', () => {
        const ledger = createLedger();
        for (let track = 0; track < 256; track += 1) {
            expect(ledger.charge(toRoomCharge(`open-${track}`, `track-${track}`, T0)).right).toBe('spent');
        }

        expect(ledger.charge(toRoomCharge('m-257', 'track-256', T0)).left).toEqual({
            limit: 'room-tracks',
            limits: AL_ORDERED_TRACK_RATE_LIMITS,
            heldTracks: 256
        });
        expect(ledger.charge(toRoomCharge('again-0', 'track-0', T0)).right).toBe('spent');
        expect(ledger.charge(toRoomCharge('again-255', 'track-255', T0)).right).toBe('spent');
    });

    it('frees a room track one hold after its last send, and refuses a new one just before', () => {
        const ledger = createLedger(TWO_ROOM_TRACKS);
        ledger.charge(toRoomCharge('m-1', 'chat', T0));
        ledger.charge(toRoomCharge('m-2', 'moves', T0 + 10));
        // A later send renews its track's hold.
        ledger.charge(toRoomCharge('m-3', 'chat', T0 + 20));

        expect(ledger.charge(toRoomCharge('early', 'cursor', T0 + 10 + HOUR_MS - 1)).left?.limit).toBe('room-tracks');
        expect(ledger.charge(toRoomCharge('freed', 'cursor', T0 + 10 + HOUR_MS)).right).toBe('spent');
        expect(ledger.charge(toRoomCharge('renewed', 'other', T0 + 10 + HOUR_MS)).left?.limit).toBe('room-tracks');
        expect(ledger.readReport(T0 + 20 + HOUR_MS)).toEqual({ ...TWO_ROOM_TRACKS, roomTracksHeld: 1 });
    });

    it('holds a room track whose send lives past the hold until that send\'s deadline', () => {
        const ledger = createLedger(TWO_ROOM_TRACKS);
        const deadlineAtMs = T0 + 3 * HOUR_MS;
        ledger.charge(toRoomCharge('long', 'chat', T0, deadlineAtMs));
        // A deadline inside the hold leaves the hold as it is.
        ledger.charge(toRoomCharge('short', 'moves', T0 + 2 * HOUR_MS, T0 + 2 * HOUR_MS + 1_000));

        expect(ledger.charge(toRoomCharge('held', 'cursor', deadlineAtMs - 1)).left?.limit).toBe('room-tracks');
        expect(ledger.charge(toRoomCharge('after', 'cursor', deadlineAtMs)).right).toBe('spent');
    });

    it('takes no hold for a send the rate refuses', () => {
        const ledger = createLedger({ sendsPerSecond: 1, burst: 1, roomTracks: 2 });
        ledger.charge(toRoomCharge('m-1', 'chat', T0));
        ledger.charge({ msgId: 'spend', trackKey: 'rate:moves', nowMs: T0, ...RATE_ONLY });

        expect(ledger.charge(toRoomCharge('rate-refused', 'moves', T0)).left?.limit).toBe('ordered-track-rate');
        expect(ledger.readReport(T0).roomTracksHeld).toBe(1);
        expect(ledger.charge(toRoomCharge('opens', 'cursor', T0)).right).toBe('spent');
    });

    it('never counts a charge with no room track, as a world broadcast\'s', () => {
        const ledger = createLedger(TWO_ROOM_TRACKS);
        for (const key of ['w-1', 'w-2', 'w-3']) {
            expect(ledger.charge({ msgId: key, trackKey: key, nowMs: T0, ...RATE_ONLY }).right).toBe('spent');
        }

        expect(ledger.readReport(T0).roomTracksHeld).toBe(0);
    });

    it.each(['offered', 'charged'] as const)(
        'judges a repeat of an %s msgId no more, though its track\'s hold lapsed and another took the one place',
        (first) => {
            // A 10 ms hold lapses while the rate track (one token a second) still remembers the charged msgId.
            const ledger = new ALOrderedTrackRate({
                limits: { sendsPerSecond: 1, burst: 1_000, roomTracks: 1 },
                roomTrackHoldMs: 10,
                heldRoomTracks: createHeldRoomTracks()
            });
            const send = toRoomCharge('send', 'chat', T0);
            if (first === 'offered') {
                expect(ledger.beginOffer(send)).toBeUndefined();
            }
            else {
                expect(ledger.charge(send).right).toBe('spent');
            }
            expect(ledger.charge(toRoomCharge('fills', 'moves', T0 + 10)).right).toBe('spent');

            expect(ledger.charge({ ...send, nowMs: T0 + 10 }).right).toBe('already-charged');
            expect(ledger.charge(toRoomCharge('fresh', 'chat', T0 + 10)).left?.limit).toBe('room-tracks');
        }
    );

    it('reports the figures and the room tracks held', () => {
        const ledger = createLedger();
        ledger.charge(toRoomCharge('m-1', 'chat', T0));

        expect(ledger.readReport(T0)).toEqual({ sendsPerSecond: 2, burst: 2, roomTracks: 256, roomTracksHeld: 1 });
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

describe('the charge an ordered send makes', () => {
    it('names a room send\'s sequence track and its deadline as its room track', () => {
        const send = createRoomSend({ name: 'a', orderingKey: 'chat', ttlMs: 30_000 });

        expect(toALOrderedTrackRateCharge(send, T0 + 5)).toEqual({
            msgId: send.id.msgId,
            trackKey: toALOrderedTrackRateTrackId(send),
            nowMs: T0 + 5,
            roomTrack: { trackKey: toALSequenceTrackKey(send), expiresAtMs: T0 + 30_000 }
        });
    });

    it('names a room send with no deadline as held for the hold alone', () => {
        expect(toALOrderedTrackRateCharge(createRoomSend({ name: 'a', orderingKey: 'chat' }), T0)?.roomTrack)
            .toEqual({ trackKey: 'chat:session-a:0', expiresAtMs: undefined });
    });

    it('names no room track for a world broadcast, and is none for a send that names no key', () => {
        const world = createWorldBroadcast('chat');

        expect(toALOrderedTrackRateCharge(world, T0)).toEqual({
            msgId: world.id.msgId,
            trackKey: toALOrderedTrackRateTrackId(world),
            nowMs: T0,
            roomTrack: undefined
        });
        expect(toALOrderedTrackRateCharge(createRoomSend({ name: 'unordered' }), T0)).toBeUndefined();
    });
});

function waitMsOf(refusal: ALOrderedTrackRate.Refusal | undefined): number | undefined {
    return refusal?.limit === 'ordered-track-rate' ? refusal.waitMs : undefined;
}

interface RoomSendInput {
    readonly name: string;
    readonly orderingKey?: string;
    readonly seq?: number;
    readonly groupRef?: typeof ROOM;
    readonly senderId?: string;
    readonly ttlMs?: number;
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
        options: {
            ttlMs: input.ttlMs,
            ...(input.orderingKey === undefined ? {} : { orderingKey: input.orderingKey, seq: input.seq })
        }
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
