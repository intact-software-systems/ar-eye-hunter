import { requirePositiveInteger } from '@shared/api/exact-object-decoding.ts';
import { toGroupSessionTiming } from '@shared/api/group-sessions/group-session-schedule.ts';
import { DEFAULT_ROOM_LOBBY_POLICY } from '@shared/api/room-lobbies/room-lobby-policy.ts';
import { makeSeatWindow } from '@shared/api/room-lobbies/room-lobby-windows.ts';
import type { GroupSessionReservations } from './group-session-reservations.ts';
import { replaceSessionWaitlist, type SessionAllocation, type SessionWaiter } from './group-session-waitlist.ts';

export function allocateLiveStandby(
    input: SessionAllocation
): { reservations: GroupSessionReservations; occupied: number; } {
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
    const settled = replaceSessionWaitlist({
        ...reservations,
        principalIds,
        ...(priorityUntil !== undefined && { standbyPriorityUntilEpochMs: priorityUntil })
    }, waitlist);
    return { reservations: settled, occupied: occupied.size };
}

/** Settle overdue offers before preview and admission. Only committed offers can be accepted. */
export function liveStandbyAdmission(input: SessionAllocation, principalId: string) {
    const { schedule, nowEpochMs } = input;
    const timing = toGroupSessionTiming(schedule, nowEpochMs);
    if (!schedule.liveStandby || timing.phase === 'upcoming' || timing.phase === 'cancelled') {
        return null;
    }
    const { reservations: settled, occupied } = allocateLiveStandby({
        ...input,
        allocationRevision: input.allocationRevision ?? 1
    });
    const mine = settled.waitlist?.find((row) => row.principalId === principalId);
    const accepted = mine?.state === 'standby-accepted';
    const protectedSeat = accepted || settled.principalIds.includes(principalId);
    const walkIn = schedule.startedAtEpochMs === undefined &&
        nowEpochMs >= (settled.standbyPriorityUntilEpochMs ?? 0) &&
        occupied < input.maxPlayers && (!mine || mine.state === 'standby-invited');
    return {
        occupied,
        accepted,
        canEnter: protectedSeat || input.activePlayerPrincipalIds.includes(principalId) || walkIn
    };
}
