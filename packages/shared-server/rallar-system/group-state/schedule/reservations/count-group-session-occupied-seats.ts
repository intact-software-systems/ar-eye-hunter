import { toGroupSessionTiming, type GroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { liveStandbyAdmission } from './live-standby-allocation.ts';
import type { RoomLobby } from '@shared/api/room-lobbies/room-lobby.ts';
import { requireCurrentReservations } from './decode-group-session-reservations.ts';
import type { GroupSessionReservations } from './group-session-reservations.ts';

export interface GroupSessionSeatCountInput {
    readonly maxPlayers?: number;
    readonly lobbyPolicy?: RoomLobby.Policy;
    readonly schedule: GroupSessionSchedule;
    readonly reservations: GroupSessionReservations;
    readonly activePlayerPrincipalIds: readonly string[];
    readonly nowEpochMs: number;
}

export function countGroupSessionOccupiedSeats(reservation: GroupSessionSeatCountInput): number {
    const reservations = requireCurrentReservations(reservation);
    const standby = liveStandbyAdmission({...reservation, maxPlayers:reservation.maxPlayers ?? 64}, '');
    if (standby) return standby.occupied;
    const phase = toGroupSessionTiming(reservation.schedule, reservation.nowEpochMs).phase;
    const activePlayers = new Set(reservation.activePlayerPrincipalIds);
    if (phase !== 'cancelled' && phase !== 'reservations-expired') {
        const queued = new Set<string>();
        for (const row of reservations.waitlist ?? []) {
            if (
                (row.state === 'waiting' && (row.eligibleUntilEpochMs ?? Infinity) > reservation.nowEpochMs) ||
                (row.state === 'reconfirm-waiter' && row.expiresAtEpochMs > reservation.nowEpochMs)
            ) {
                queued.add(row.principalId);
            }
            if (
                (row.state === 'offered' || row.state === 'reconfirm-holder') &&
                row.expiresAtEpochMs > reservation.nowEpochMs
            ) {
                activePlayers.add(row.principalId);
            }
        }
        for (const principalId of reservations.principalIds) {
            activePlayers.add(principalId);
        }
        // A delayed wake cannot make a reserved vacancy available to a lobby walk-in.
        if (reservation.maxPlayers !== undefined) {
            for (const id of queued) {
                if (activePlayers.size >= reservation.maxPlayers) {
                    break;
                }
                activePlayers.add(id);
            }
        }
    }
    return activePlayers.size;
}
