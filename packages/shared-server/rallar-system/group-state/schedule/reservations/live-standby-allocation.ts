import { requirePositiveInteger } from '@shared/api/exact-object-decoding.ts';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import { DEFAULT_ROOM_LOBBY_POLICY } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import { makeSeatWindow } from '@shared/api/room-lobbies/room-lobby-windows.ts';
import { MAX_SCHEDULED_PLACES } from './decode-group-session-reservations.ts';
import type {
    GroupSessionReservationInput,
    GroupSessionReservationResult,
    GroupSessionReservations
} from './group-session-reservations.ts';
import { replaceSessionWaitlist, type SessionAllocation, type SessionWaiter } from './group-session-waitlist.ts';

export function allocateLiveStandby(input: SessionAllocation): GroupSessionReservations {
    const { reservations, nowEpochMs, schedule } = input;
    const { lobbyOpensAtEpochMs, reservationsExpireAtEpochMs } = toGroupSessionTiming(schedule, nowEpochMs);
    const policy = input.lobbyPolicy ?? DEFAULT_ROOM_LOBBY_POLICY;
    const principalIds = nowEpochMs < reservationsExpireAtEpochMs ? reservations.principalIds : [];
    const occupied = new Set([...input.activePlayerPrincipalIds, ...principalIds]);
    const priorityUntil = reservations.standbyPriorityUntilEpochMs ??
        (reservations.waitlist?.some((row) =>
                row.state === 'waiting' && (row.eligibleUntilEpochMs ?? Infinity) > lobbyOpensAtEpochMs
            )
            ? makeSeatWindow(0, lobbyOpensAtEpochMs, policy.claimWindowMs).dueAtEpochMs
            : undefined);
    const rows: SessionWaiter[] = [];
    for (const row of reservations.waitlist ?? []) {
        if (occupied.has(row.principalId) || (row.eligibleUntilEpochMs ?? Infinity) <= nowEpochMs) {
            continue;
        }
        if ('expiresAtEpochMs' in row && row.expiresAtEpochMs <= nowEpochMs) {
            rows.push({ principalId: row.principalId, state: 'expired' });
            continue;
        }
        if (schedule.startedAtEpochMs !== undefined && row.state !== 'standby-accepted') {
            continue;
        }
        if (
            row.state === 'offered' || row.state === 'reconfirm-holder' || row.state === 'standby-offered' ||
            row.state === 'standby-accepted'
        ) {
            occupied.add(row.principalId);
        }
        rows.push(row.state === 'waiting' ? { ...row, state: 'standby-invited' } : row);
    }
    const waitlist = rows.map((row): SessionWaiter => {
        if (
            row.state !== 'standby-waiting' || occupied.size >= input.maxPlayers ||
            (!row.scheduled && priorityUntil !== undefined && nowEpochMs < priorityUntil)
        ) {
            return row;
        }
        requirePositiveInteger(input.allocationRevision, 'Standby offer revision');
        const revision = Number(input.allocationRevision);
        occupied.add(row.principalId);
        const window = makeSeatWindow(revision, nowEpochMs, policy.claimWindowMs);
        return {
            principalId: row.principalId,
            state: 'standby-offered',
            revision,
            expiresAtEpochMs: Math.min(window.dueAtEpochMs, row.eligibleUntilEpochMs ?? Infinity),
            ...(row.eligibleUntilEpochMs !== undefined && { eligibleUntilEpochMs: row.eligibleUntilEpochMs })
        };
    });
    return replaceSessionWaitlist({
        ...reservations,
        principalIds,
        ...(priorityUntil !== undefined && { standbyPriorityUntilEpochMs: priorityUntil })
    }, waitlist);
}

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
        reservations: allocateLiveStandby({ ...input, reservations: replaceSessionWaitlist(reservations, waitlist) })
    };
}

/** Settle overdue offers before preview and admission. Only committed offers can be accepted. */
export function liveStandbyAdmission(input: SessionAllocation, principalId: string) {
    const { schedule, nowEpochMs } = input;
    const timing = toGroupSessionTiming(schedule, nowEpochMs);
    if (!schedule.liveStandby || timing.phase === 'upcoming' || timing.phase === 'cancelled') {
        return null;
    }
    const settled = allocateLiveStandby({ ...input, allocationRevision: input.allocationRevision ?? 1 });
    const occupied = new Set([...input.activePlayerPrincipalIds, ...settled.principalIds]);
    for (const row of settled.waitlist ?? []) {
        if (
            row.state === 'standby-accepted' || row.state === 'standby-offered' || row.state === 'offered' ||
            row.state === 'reconfirm-holder'
        ) {
            occupied.add(row.principalId);
        }
    }
    const mine = settled.waitlist?.find((row) => row.principalId === principalId);
    const accepted = mine?.state === 'standby-accepted';
    const protectedSeat = accepted || settled.principalIds.includes(principalId);
    const walkIn = schedule.startedAtEpochMs === undefined &&
        nowEpochMs >= (settled.standbyPriorityUntilEpochMs ?? 0) &&
        occupied.size < input.maxPlayers && (!mine || mine.state === 'standby-invited');
    return {
        occupied: occupied.size,
        accepted,
        canEnter: protectedSeat || input.activePlayerPrincipalIds.includes(principalId) || walkIn
    };
}
