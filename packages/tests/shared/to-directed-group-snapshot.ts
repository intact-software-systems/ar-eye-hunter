import { createRallarGroupDirectorAppointment, mergeRallarGroupDirectorMetadata } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { storeRoomDirectorSuccession, type RoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';

/** The snapshot with its first session appointed director, epoch 1, and the given succession fields. */
export function toDirectedGroupSnapshot(
    snapshot: GroupSnapshot,
    succession: Partial<RoomDirectorSuccession>
): GroupSnapshot {
    const [director] = snapshot.activeSessions;
    const metadata = mergeRallarGroupDirectorMetadata(
        snapshot.group.metadata,
        createRallarGroupDirectorAppointment({
            session: { clientId: director.principalId, sessionId: director.sessionId },
            now: 1
        })
    );
    const stored: RoomDirectorSuccession = {
        revision: 1,
        reconnectWindowMs: 10,
        deputyWindowMs: 0,
        deputyPrincipalId: null,
        spectatorDirectorEpoch: null,
        loss: null,
        directorLeaseExpiresAtEpochMs: null,
        ...succession
    };
    return { ...snapshot, group: { ...snapshot.group, metadata: storeRoomDirectorSuccession(metadata, stored, true) } };
}
