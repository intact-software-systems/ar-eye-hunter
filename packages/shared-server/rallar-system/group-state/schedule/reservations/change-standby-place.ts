import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import { DEFAULT_ROOM_LOBBY_POLICY } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import { makeSeatWindow } from '@shared/api/room-lobbies/room-lobby-windows.ts';
import { MAX_SCHEDULED_PLACES } from './decode-group-session-reservations.ts';
import type { GroupSessionReservationInput, GroupSessionReservationResult } from './group-session-reservations.ts';
import { replaceSessionWaitlist, type SessionWaiter } from './group-session-waitlist.ts';
import { allocateLiveStandby } from './live-standby-allocation.ts';

export function changeStandbyPlace(
    input: GroupSessionReservationInput,
    mine: SessionWaiter | undefined,
    action: 'confirm-standby' | 'accept-standby'
): GroupSessionReservationResult {
    const { reservations, principalId, schedule, nowEpochMs } = input;
    const timing = toGroupSessionTiming(schedule, nowEpochMs);
    if (
        !schedule.liveStandby || timing.phase === 'upcoming' || timing.phase === 'cancelled' ||
        schedule.startedAtEpochMs !== undefined
    ) {
        return { outcome: 'denied', reason: 'standby-unavailable' };
    }
    let next: SessionWaiter;
    if (action === 'accept-standby') {
        if (
            mine?.state !== 'standby-offered' || mine.revision !== input.offerRevision ||
            mine.expiresAtEpochMs <= nowEpochMs
        ) {
            return { outcome: 'denied', reason: 'offer-unavailable' };
        }
        const policy = input.lobbyPolicy ?? DEFAULT_ROOM_LOBBY_POLICY;
        const window = makeSeatWindow(mine.revision, nowEpochMs, policy.returnWindowMs);
        next = {
            principalId,
            state: 'standby-accepted',
            expiresAtEpochMs: Math.min(window.dueAtEpochMs, mine.eligibleUntilEpochMs ?? Infinity)
        };
    }
    else {
        if (
            mine?.state === 'standby-waiting' || mine?.state === 'standby-offered' || mine?.state === 'standby-accepted'
        ) {
            return { outcome: 'accepted', reservations };
        }
        if (
            reservations.principalIds.includes(principalId) || input.activePlayerPrincipalIds.includes(principalId) ||
            (mine && mine.state !== 'expired' && mine.state !== 'standby-invited')
        ) {
            return { outcome: 'denied', reason: 'standby-unavailable' };
        }
        next = {
            principalId,
            state: 'standby-waiting',
            scheduled: mine?.state === 'standby-invited',
            ...(input.eligibleUntilEpochMs !== undefined && { eligibleUntilEpochMs: input.eligibleUntilEpochMs })
        };
    }
    const rows = reservations.waitlist ?? [];
    let waitlist = mine && mine.state !== 'expired'
        ? rows.map((row) => row === mine ? next : row)
        : [...rows.filter((row) => row !== mine), next];
    if (reservations.principalIds.length + waitlist.length > MAX_SCHEDULED_PLACES) {
        const expired = waitlist.find((row) => row.state === 'expired');
        if (!expired) {
            return { outcome: 'denied', reason: 'full' };
        }
        waitlist = waitlist.filter((row) => row !== expired);
    }
    return {
        outcome: 'accepted',
        reservations:
            allocateLiveStandby({ ...input, reservations: replaceSessionWaitlist(reservations, waitlist) }).reservations
    };
}
