import type { RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';

/**
 * Grumpy Town configures this before a town's first host appointment. A half-second reconnect window keeps three
 * seconds of the silent host-loss budget for observing the appointment and resuming play; a town has no deputy.
 */
export const townHostPolicy: RoomDirectorSuccession.Policy = {
    reconnectWindowMs: 500,
    deputyWindowMs: 0,
    deputyPrincipalId: null
};
