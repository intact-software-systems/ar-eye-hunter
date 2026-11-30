import { decodeGroupSessionReservations } from '@shared-server/rallar-system/group-state/schedule/reservations/decode-group-session-reservations.ts';
import { rescheduleReservations, sessionOfferDeadline } from '@shared-server/rallar-system/group-state/schedule/reservations/group-session-waitlist.ts';
import { describe, expect, it } from 'vitest';

import { computeGroupSessionReservation } from '@shared-server/rallar-system/group-state/schedule/reservations/group-session-reservations.ts';
import { countGroupSessionOccupiedSeats } from '@shared-server/rallar-system/group-state/schedule/reservations/count-group-session-occupied-seats.ts';

const schedule = { revision: 2, startsAtEpochMs: 3_600_000, cancelledAtEpochMs: null };
const reservations = { scheduleRevision: 2, principalIds: ['alice'] };

const reservationRequest = {
    schedule,
    reservations,
    action: 'reserve' as const,
    principalId: 'bob',
    expectedScheduleRevision: 2,
    activePlayerPrincipalIds: ['host'],
    maxPlayers: 3,
    nowEpochMs: 2_000_000
};

describe('scheduled player reservations', () => {
    it('counts active players and reserved accounts once, without counting expired reservations', () => {
        expect(countGroupSessionOccupiedSeats({
            schedule,
            reservations,
            activePlayerPrincipalIds: ['host', 'alice'],
            nowEpochMs: 4_199_999
        })).toBe(2);
        expect(countGroupSessionOccupiedSeats({
            schedule,
            reservations,
            activePlayerPrincipalIds: ['host'],
            nowEpochMs: 4_199_999
        })).toBe(2);
        expect(countGroupSessionOccupiedSeats({
            schedule,
            reservations,
            activePlayerPrincipalIds: ['host'],
            nowEpochMs: 4_200_000
        })).toBe(1);
    });

    it('reserves the last seat and refuses another account against the accepted state', () => {
        const accepted = computeGroupSessionReservation(reservationRequest);
        expect(accepted).toEqual({
            outcome: 'accepted',
            reservations: { scheduleRevision: 2, principalIds: ['alice', 'bob'] }
        });
        if (accepted.outcome !== 'accepted') {
            throw new Error('Expected the last player seat to be available');
        }
        expect(computeGroupSessionReservation({
            ...reservationRequest,
            reservations: accepted.reservations,
            principalId: 'charlie'
        })).toEqual({ outcome: 'denied', reason: 'full' });
        expect(reservations.principalIds).toEqual(['alice']);
    });

    it.each(['alice', 'host'])('does not charge an account twice when %s reserves from another tab', (principalId) => {
        expect(computeGroupSessionReservation({ ...reservationRequest, principalId, maxPlayers: 2 }))
            .toEqual({ outcome: 'accepted', reservations });
    });

    it('withdraws only the caller reservation and permits another account to use the seat', () => {
        const withdrawn = computeGroupSessionReservation({
            ...reservationRequest,
            action: 'withdraw',
            principalId: 'alice'
        });
        expect(withdrawn).toEqual({
            outcome: 'accepted',
            reservations: { scheduleRevision: 2, principalIds: [] }
        });
        if (withdrawn.outcome !== 'accepted') {
            throw new Error('Expected reservation withdrawal');
        }
        expect(computeGroupSessionReservation({
            ...reservationRequest,
            reservations: withdrawn.reservations,
            maxPlayers: 2
        })).toEqual({ outcome: 'accepted', reservations: { scheduleRevision: 2, principalIds: ['bob'] } });
    });

    it('rejects an old reserve or withdraw action after a schedule change', () => {
        for (const action of ['reserve', 'withdraw'] as const) {
            expect(computeGroupSessionReservation({ ...reservationRequest, action, expectedScheduleRevision: 1 }))
                .toEqual({ outcome: 'denied', reason: 'schedule-changed' });
        }
    });

    it('refuses reservations after cancellation or the exact no-show deadline', () => {
        expect(computeGroupSessionReservation({
            ...reservationRequest,
            schedule: { ...schedule, cancelledAtEpochMs: 1_900_000 }
        })).toEqual({ outcome: 'denied', reason: 'cancelled' });
        expect(computeGroupSessionReservation({ ...reservationRequest, nowEpochMs: 4_200_000 }))
            .toEqual({ outcome: 'denied', reason: 'reservations-expired' });
    });

    it('fails closed when stored reservations belong to a different schedule revision', () => {
        expect(() =>
            computeGroupSessionReservation({
                ...reservationRequest,
                reservations: { scheduleRevision: 1, principalIds: ['alice'] }
            })
        ).toThrow(TypeError);
    });

    it.each([
        null,
        { scheduleRevision: 2 },
        { scheduleRevision: 0, principalIds: [] },
        { scheduleRevision: 2, principalIds: ['alice', 'alice'] },
        { scheduleRevision: 2, principalIds: [''] },
        { scheduleRevision: 2, principalIds: Array.from({ length: 65 }, (_, index) => `player-${index}`) }
    ])('rejects malformed, duplicate or unbounded reservation storage %j', (value) => {
        expect(() => decodeGroupSessionReservations(value)).toThrow(TypeError);
    });
});

describe('exclusive scheduled waitlist seats', () => {
    const base = { ...reservationRequest, maxPlayers: 2, allocationRevision: 9, offerWindows: { nearMs: 60, farMs: 120 } };
    it('holds the last seat for the oldest waiter and fences late claims, even before the expiry wake', () => {
        const apply = (
            state: Parameters<typeof computeGroupSessionReservation>[0]['reservations'],
            action: 'wait' | 'withdraw' | 'reserve' | 'accept-offer',
            id: string,
            now = base.nowEpochMs,
            offerRevision?: number
        ) => computeGroupSessionReservation({ ...base, reservations: state, action, principalId: id, nowEpochMs: now, offerRevision });
        const first = apply(reservations, 'wait', 'bob');
        expect(first.outcome).toBe('accepted');
        if (first.outcome !== 'accepted') {
            throw new Error('Waiting refused');
        }
        const next = apply(first.reservations, 'wait', 'carol');
        if (next.outcome !== 'accepted') {
            throw new Error('Second waiter refused');
        }
        const released = apply(next.reservations, 'withdraw', 'alice');
        if (released.outcome !== 'accepted') {
            throw new Error('Withdrawal refused');
        }
        expect(released.reservations.waitlist).toEqual([
            { principalId: 'bob', state: 'offered', revision: 9, expiresAtEpochMs: base.nowEpochMs + 60 },
            { principalId: 'carol', state: 'waiting' }
        ]);
        expect(apply(released.reservations, 'reserve', 'outsider')).toMatchObject({ outcome: 'denied' });
        expect(apply(released.reservations, 'accept-offer', 'bob', base.nowEpochMs, 8)).toMatchObject({ outcome: 'denied' });
        expect(apply(released.reservations, 'accept-offer', 'bob', base.nowEpochMs + 60, 9)).toMatchObject({ outcome: 'denied' });
        const accepted = apply(released.reservations, 'accept-offer', 'bob', base.nowEpochMs + 59, 9);
        expect(accepted).toMatchObject({
            outcome: 'accepted',
            reservations: { principalIds: ['bob'], waitlist: [{ principalId: 'carol', state: 'waiting' }] }
        });
    });
});

it('reconfirms booked players first and keeps returning queue order across overlapping reschedules', () => {
    const windows = { farMs: 12 * 3_600_000, nearMs: 600_000 };
    const initial = {
        scheduleRevision: 1,
        principalIds: ['holder'],
        offerWindows: windows,
        waitlist: [
            { principalId: 'first', state: 'offered' as const, revision: 7, expiresAtEpochMs: 2_600_000 },
            { principalId: 'next', state: 'waiting' as const }
        ]
    };
    const revised = rescheduleReservations({ previous: initial, schedule, now: 2_000_000 });
    const later = { ...schedule, revision: 3 };
    const replayed = rescheduleReservations({ previous: revised, schedule: later, now: 2_100_000 });
    const decision = (
        state: typeof revised,
        principalId: string,
        action: 'reconfirm' | 'wait' | 'accept-offer',
        nowEpochMs = 2_100_001,
        offerRevision?: number
    ) => computeGroupSessionReservation({
        schedule: later,
        reservations: state,
        activePlayerPrincipalIds: [],
        maxPlayers: 2,
        nowEpochMs,
        allocationRevision: 8,
        principalId,
        action,
        offerRevision,
        expectedScheduleRevision: 3
    });
    const accepted = (result: ReturnType<typeof decision>) => {
        if (result.outcome !== 'accepted') {
            throw new Error(result.reason);
        }
        return result.reservations;
    };
    expect(decision(replayed, 'first', 'accept-offer', 2_100_001, 7).outcome).toBe('denied');
    const newest = accepted(decision(replayed, 'new', 'wait'));
    const second = accepted(decision(newest, 'next', 'reconfirm'));
    expect(second.waitlist?.find((row) => row.principalId === 'next')?.state).toBe('waiting');
    const holder = accepted(decision(second, 'holder', 'reconfirm'));
    const first = accepted(decision(holder, 'first', 'reconfirm'));
    expect(first.waitlist?.map((row) => [row.principalId, row.state])).toEqual([['first', 'offered'], ['next', 'waiting'], ['new', 'waiting']]);
    expect(first.principalIds).toEqual(['holder']);
    expect(sessionOfferDeadline({ ...schedule, startsAtEpochMs: 100_000_000 }, 1, windows)).toBe(1 + windows.farMs);
    expect(sessionOfferDeadline(schedule, 4_199_999, windows)).toBe(4_200_000);
});

it('skips a waiter whose invitation has expired and clamps a valid offer to their eligibility and registration cutoff', () => {
    const state = {
        ...reservations,
        waitlist: [
            { principalId: 'expired', state: 'waiting' as const, eligibleUntilEpochMs: 100 },
            { principalId: 'next', state: 'waiting' as const, eligibleUntilEpochMs: 180 }
        ],
        offerWindows: { nearMs: 120, farMs: 120 }
    };
    const released = computeGroupSessionReservation({
        ...reservationRequest,
        reservations: state,
        action: 'withdraw',
        principalId: 'alice',
        allocationRevision: 9,
        nowEpochMs: 100,
        maxPlayers: 2,
        cutoffEpochMs: 160
    });
    expect(released).toMatchObject({
        outcome: 'accepted',
        reservations: {
            waitlist: [
                { principalId: 'next', state: 'offered', expiresAtEpochMs: 160 }
            ]
        }
    });
});

it('bounds stored scheduled places, recycles expired history and decodes every transferable position', async () => {
    const { decodePendingTransfers } = await import('@shared-server/rallar-system/group-state/schedule/reservations/guest-booking-transfer.ts');
    const booked = Array.from({length: 64}, (_, i) => 'booked-' + i);
    const queue = Array.from({length: 64}, (_, i) => ({principalId: 'waiting-' + i, state: 'waiting' as const}));
    const full = {scheduleRevision: 2, principalIds: booked, waitlist: queue, offerWindows: {farMs: 100, nearMs: 10}};
    const input = {...reservationRequest, action: 'wait' as const, maxPlayers: 64, reservations: full};
    expect(computeGroupSessionReservation(input)).toEqual({outcome: 'denied', reason:'full'});
    expect(() => decodeGroupSessionReservations({...full, waitlist: [...queue, {principalId:'excess',state:'expired'}]})).toThrow();
    const recyclable = {...full, waitlist: [...queue.slice(1), {principalId:'previous', state:'expired' as const}]};
    const admitted = computeGroupSessionReservation({...input, reservations: recyclable});
    expect(admitted.outcome).toBe('accepted');
    if (admitted.outcome !== 'accepted') throw new Error('Expected an expired position to admit a new waiter');
    expect(decodeGroupSessionReservations(admitted.reservations).waitlist?.map(row => row.principalId)).toEqual([...queue.slice(1).map(row => row.principalId), 'bob']);
    const owners = [...booked, ...queue.map(row => row.principalId)];
    expect(decodePendingTransfers(owners.map((principalId,i) => ({principalId, digest: i.toString(16).padStart(64,'0'), expiresAtEpochMs: 100, intentRevision: 0})), owners)).toHaveLength(128);
});
