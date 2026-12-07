import { isRallarGroupDirectorSessionActive, readRallarGroupDirectorFromSnapshot } from '@shared/api/group-director.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import type { RoomDocumentAdvance } from '@shared/api/room-directors/room-document-advance.ts';
import { readRoomDirectorSuccession } from '@shared/api/room-directors/room-director-succession-record.ts';
import type { GroupMutationCommand } from '../group-mutation-contracts.ts';

interface DocumentAdvanceInput {
    readonly advance: RoomDocumentAdvance;
    readonly update: Extract<GroupMutationCommand, { operation: 'updateGroup' }>['input'];
    readonly snapshot: GroupSnapshot;
    readonly now: number;
}

interface AdvanceRefusal {
    readonly rejectionCode: 'group-mutation-rejected' | 'room-director-changed';
    readonly message: string;
}

/** The first advance enrolls the room. Successors inherit only the enrolled document capability. */
export function refuseGroupDocumentAdvance({ advance, update, snapshot, now }: DocumentAdvanceInput): AdvanceRefusal | null {
    const { group } = snapshot;
    if (!group.temporaryPlayerRoom || group.kind !== 'room' || group.status !== 'active' ||
        (group.expiresAtEpochMs !== null && group.expiresAtEpochMs <= now) || !readRoomDirectorSuccession(group.metadata)) {
        return { rejectionCode: 'group-mutation-rejected', message: 'Document succession requires an active temporary room with managed succession.' };
    }
    const director = readRallarGroupDirectorFromSnapshot(snapshot);
    if (director?.epoch !== advance.expectedDirectorEpoch || director.sessionId !== update.actorSessionId ||
        director.principalId !== update.actorPrincipalId || !isRallarGroupDirectorSessionActive(snapshot, director, now) ||
        snapshot.members.some(member => member.principalId === director.principalId && member.role === 'spectator')) {
        return { rejectionCode: 'room-director-changed', message: 'The session has no active player director appointment for this epoch.' };
    }
    if (!Object.hasOwn(group.metadata, 'roomDocumentCheckpoint') && director.principalId !== group.ownerPrincipalId) {
        return { rejectionCode: 'group-mutation-rejected', message: 'Only the room owner can enroll its document generations.' };
    }
    const allowed = ['actorPrincipalId', 'actorSessionId', 'roomDocumentAdvance'];
    if (Object.entries(update).some(([key, value]) => value != null && !allowed.includes(key))) {
        return { rejectionCode: 'group-mutation-rejected', message: 'A document advance cannot change other room settings.' };
    }
    if ((group.metadata.roomDocumentGeneration ?? 0) !== advance.expectedGeneration) {
        return { rejectionCode: 'group-mutation-rejected', message: 'The room document generation has changed.' };
    }
    return null;
}
