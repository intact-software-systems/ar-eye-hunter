import type { SessionAttendance } from '@shared/api/group-sessions/session-attendance.ts';
import type { SessionWaiter } from './reservations/group-session-waitlist.ts';

interface AttendanceInput {
    readonly liveStandby: boolean;
    readonly hostId: string | null;
    readonly checkedIn: number;
    readonly reservedAwaitingEntry: number;
    readonly reservationsExpireAt: number;
    readonly waitlist: readonly SessionWaiter[];
    readonly now: number;
}

export function sessionAttendance(state: AttendanceInput, viewerId: string): SessionAttendance | undefined {
    if (!state.liveStandby || state.hostId !== viewerId) {
        return undefined;
    }
    let awaitingEntry = state.now < state.reservationsExpireAt ? state.reservedAwaitingEntry : 0;
    let offered = 0;
    let waiting = 0;
    let nextDeadlineEpochMs: number | null = awaitingEntry > 0 ? state.reservationsExpireAt : null;
    for (const row of state.waitlist) {
        if ((row.eligibleUntilEpochMs ?? Infinity) <= state.now) {
            continue;
        }
        if (row.state === 'standby-waiting') {
            waiting++;
        }
        if (row.state !== 'standby-accepted' && row.state !== 'standby-offered') {
            continue;
        }
        if (row.expiresAtEpochMs <= state.now) {
            continue;
        }
        if (row.state === 'standby-accepted') {
            awaitingEntry++;
        }
        else {
            offered++;
        }
        nextDeadlineEpochMs = Math.min(nextDeadlineEpochMs ?? Infinity, row.expiresAtEpochMs);
    }
    return { checkedIn: state.checkedIn, awaitingEntry, offered, waiting, nextDeadlineEpochMs };
}
