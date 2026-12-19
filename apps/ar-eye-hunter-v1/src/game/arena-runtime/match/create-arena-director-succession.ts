import { rallar } from '@shared-web/browser/rallar.ts';
import { RoomDirectorSuccessionRuntime } from '@shared-web/game/director/room-director-succession-runtime.ts';
import type { AuthSession } from '@shared/api/api-config.ts';
import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { RallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';

/**
 * An arena takes these windows when its director first hands it over (D1116 Q10): a lost director's seat waits five
 * seconds for it to reconnect, then any player in the room claims it. An arena names no deputy.
 */
const ARENA_DIRECTOR_POLICY: RoomDirectorSuccession.Policy = {
    reconnectWindowMs: 5_000,
    deputyWindowMs: 2_000,
    deputyPrincipalId: null
};

/** The session's seat in the arena's director succession; `appointed` hears each newer appointment once. */
export function createArenaDirectorSuccession(
    roomRef: GroupRef,
    session: Pick<AuthSession, 'clientId' | 'sessionId'>,
    appointed: (director: RallarGroupDirectorAppointment) => void
): RoomDirectorSuccessionRuntime {
    return new RoomDirectorSuccessionRuntime({
        rooms: rallar.rooms,
        session: {
            roomRef,
            snapshot: () => {
                const room = rallar.rooms.state().currentRoom;
                return room && isSameGroupRef(room.group, roomRef) ? room : undefined;
            }
        },
        seat: { principalId: session.clientId, sessionId: session.sessionId },
        policy: ARENA_DIRECTOR_POLICY,
        compareDeadline: (deadlineEpochMs) => rallar.compareDeadline(deadlineEpochMs),
        appointed
    });
}
