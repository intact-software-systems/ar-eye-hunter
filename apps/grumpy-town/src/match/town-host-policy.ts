import type { RallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';

/**
 * Grumpy Town configures this before a town's first host appointment. A half-second reconnect window keeps three
 * seconds of the silent host-loss budget for observing the appointment and resuming play. A town has no deputy, so
 * its deputy window never runs; it stays at the server's 30 s default, the value a room without a configured window
 * stores.
 */
export const townHostPolicy: RoomDirectorSuccession.Policy = {
    reconnectWindowMs: 500,
    deputyWindowMs: 30_000,
    deputyPrincipalId: null
};

/**
 * Null is a town that never had a host, which only an organizer opens (D1164). Undefined is a member whose place in
 * the town is not confirmed yet.
 */
export function toTownHostWaitReason(appointment: RallarGroupDirectorAppointment | null | undefined): string {
    return appointment === null
        ? 'An organizer must start the first match.'
        : 'Waiting for the host or the next eligible player.';
}
