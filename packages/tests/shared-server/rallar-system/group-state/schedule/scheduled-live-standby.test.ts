import { privateSessionParticipation } from '@shared-server/rallar-system/group-state/schedule/private-session-participation.ts';
import {
    computeGroupSessionReservation,
    type GroupSessionReservationInput,
    type GroupSessionReservations
} from '@shared-server/rallar-system/group-state/schedule/reservations/group-session-reservations.ts';
import { liveStandbyAdmission } from '@shared-server/rallar-system/group-state/schedule/reservations/live-standby-allocation.ts';
import { describe, expect, it } from 'vitest';

const open = 1_000_000;
const request = {
    schedule: { liveStandby: true as const, revision: 1, startsAtEpochMs: open + 600_000, cancelledAtEpochMs: null },
    expectedScheduleRevision: 1,
    maxPlayers: 3,
    activePlayerPrincipalIds: ['host'],
    allocationRevision: 7,
    lobbyPolicy: { claimWindowMs: 10_000, returnWindowMs: 20_000 }
};
const queued: GroupSessionReservations = {
    scheduleRevision: 1,
    principalIds: ['holder1', 'holder2'],
    waitlist: [{ state: 'waiting', principalId: 'first' }, { state: 'waiting', principalId: 'second' }],
    offerWindows: { nearMs: 60_000, farMs: 60_000 }
};
function change(seats: GroupSessionReservations, action: GroupSessionReservationInput['action'], actor: string, now = open, offerRevision?: number) {
    const result = computeGroupSessionReservation({ ...request, action, principalId: actor, reservations: seats, nowEpochMs: now, offerRevision });
    if (result.outcome !== 'accepted') {
        throw new Error(result.reason);
    }
    return result.reservations;
}

describe('live standby admission', () => {
    it('retains scheduled order across reversed confirmations and promotes one waiter per vacancy', () => {
        const newcomer = change(queued, 'confirm-standby', 'new');
        const second = change(newcomer, 'confirm-standby', 'second');
        const first = change(second, 'confirm-standby', 'first');
        const one = change(first, 'withdraw', 'holder1');
        expect(one.waitlist?.find((row) => row.principalId === 'first')).toMatchObject({ state: 'standby-offered', expiresAtEpochMs: open + 10_000 });
        expect(one.waitlist?.find((row) => row.principalId === 'second')?.state).toBe('standby-waiting');
        const two = change(one, 'withdraw', 'holder2');
        expect(two.waitlist?.filter((row) => row.state === 'standby-offered').map((row) => row.principalId)).toEqual(['first', 'second']);
        const accepted = change(two, 'accept-standby', 'first', open + 500, 7);
        expect(accepted.waitlist?.find((row) => row.principalId === 'first')).toMatchObject({ state: 'standby-accepted', expiresAtEpochMs: open + 20_500 });
        expect(() => change(two, 'accept-standby', 'second', open + 10_000, 7)).toThrow('offer-unavailable');
    });

    it('only accepts an offer that the server already published to this waiter', () => {
        const full = change(queued, 'confirm-standby', 'first');
        const delayedSettlement = { ...full, principalIds: ['holder1'] };
        expect(() => change(delayedSettlement, 'accept-standby', 'first', open, 7)).toThrow('offer-unavailable');
    });

    it('decides direct entry against settled seats and protects accepted players after start', () => {
        const check = (reservations: GroupSessionReservations, principalId: string, nowEpochMs: number, started = false) =>
            liveStandbyAdmission(
                { ...request, schedule: { ...request.schedule, ...(started && { startedAtEpochMs: nowEpochMs }) }, reservations, nowEpochMs },
                principalId
            )?.canEnter;
        const vacancy = { ...queued, principalIds: [] };
        expect(check(vacancy, 'stranger', open)).toBe(false);
        expect(check(vacancy, 'stranger', open + 10_000)).toBe(true);
        const start = request.schedule.startsAtEpochMs;
        const offered = change(vacancy, 'confirm-standby', 'first', start);
        expect(check(offered, 'first', start)).toBe(false);
        const claimed = change(offered, 'accept-standby', 'first', start, 7);
        expect(check(claimed, 'first', start + 19_999, true)).toBe(true);
        expect(check(claimed, 'first', start + 20_000, true)).toBe(false);
        expect(check(claimed, 'stranger', start + 19_999, true)).toBe(false);
    });

    it('protects the opening window and preserves issued offers when higher-priority waiters confirm later', () => {
        const seats = change({ ...queued, principalIds: [] }, 'confirm-standby', 'new');
        expect(seats.waitlist?.find((row) => row.principalId === 'new')?.state).toBe('standby-waiting');
        const afterWindow = change(seats, 'confirm-standby', 'second', open + 10_000);
        expect(afterWindow.waitlist?.filter((row) => row.state === 'standby-offered').map((row) => row.principalId)).toEqual(['second', 'new']);
        const late = change(afterWindow, 'confirm-standby', 'first', open + 10_001);
        expect(late.waitlist?.find((row) => row.principalId === 'first')?.state).toBe('standby-waiting');
    });
});

it.each(['standby-invited', 'standby-waiting'] as const)('hides an ineligible %s place before its worker runs', (state) => {
    const row = { principalId: 'player', state, scheduled: true, eligibleUntilEpochMs: open };
    const input = {
        principalId: 'player',
        reservations: { scheduleRevision: 1, principalIds: [], waitlist: [row] },
        admitted: false,
        reserved: false,
        transferred: false,
        expired: false
    };
    expect(privateSessionParticipation({ ...input, nowEpochMs: open - 1 }).participation)
        .toBe(state === 'standby-invited' ? 'waiting' : 'standby-waiting');
    expect(privateSessionParticipation({ ...input, nowEpochMs: open }).participation).toBe('none');
});
