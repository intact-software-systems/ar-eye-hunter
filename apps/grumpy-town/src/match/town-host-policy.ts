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
