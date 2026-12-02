import { sessionAttendance } from '@shared-server/rallar-system/group-state/schedule/session-attendance.ts';
import { describe, expect, it } from 'vitest';

describe('live standby attendance', () => {
    const waitlist = [
        { principalId: 'sam', state: 'standby-waiting', scheduled: true },
        { principalId: 'pat', state: 'standby-offered', revision: 4, expiresAtEpochMs: 300 },
        { principalId: 'kim', state: 'standby-accepted', expiresAtEpochMs: 500 },
        { principalId: 'jo', state: 'standby-invited' }
    ] as const;

    it('exposes only attendance totals and the earliest outstanding deadline to the current host', () => {
        const state = { liveStandby: true, hostId: 'deputy', checkedIn: 2, reservedAwaitingEntry: 0, reservationsExpireAt: 1_000, waitlist, now: 100 };
        expect(sessionAttendance(state, 'deputy')).toEqual({
            checkedIn: 2,
            awaitingEntry: 1,
            offered: 1,
            waiting: 1,
            nextDeadlineEpochMs: 300
        });
        expect(sessionAttendance(state, 'former-host')).toBeUndefined();
        expect(sessionAttendance({ ...state, liveStandby: false }, 'deputy')).toBeUndefined();
    });

    it('includes reserved seats that have not yet checked in and their no-show deadline', () => {
        const state = { liveStandby: true, hostId: 'host', checkedIn: 1, waitlist: [], now: 200, reservedAwaitingEntry: 2, reservationsExpireAt: 250 };
        expect(sessionAttendance(state, 'host')).toMatchObject({ awaitingEntry: 2, nextDeadlineEpochMs: 250 });
        expect(sessionAttendance({ ...state, now: 250 }, 'host')).toMatchObject({ awaitingEntry: 0, nextDeadlineEpochMs: null });
    });

    it('stops counting expired holds at the deadline even before worker cleanup', () => {
        const state = { liveStandby: true, hostId: 'host', checkedIn: 1, reservedAwaitingEntry: 0, reservationsExpireAt: 1_000, waitlist, now: 300 };
        expect(sessionAttendance(state, 'host')).toMatchObject({ offered: 0, awaitingEntry: 1, nextDeadlineEpochMs: 500 });
        expect(sessionAttendance({ ...state, now: 500 }, 'host')).toMatchObject({ awaitingEntry: 0, nextDeadlineEpochMs: null });
    });
});
