import { closesGuestPlayOccurrence } from '@shared/api/room-guests/access.ts';
import type { Group } from '@shared/api/group-types.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';
import type { GroupMutationCommand } from '../group-mutation-contracts.ts';

interface GuestGroupUpdate {
    readonly update: Extract<GroupMutationCommand, { operation: 'updateGroup' }>['input'];
    readonly group: Group | undefined;
    readonly mode: 'room' | 'finish-round';
    readonly temporaryManager: boolean;
}

/** Admits the intent. The aggregate still verifies the director appointment and the fields a command can change. */
export function allowsGuestGroupUpdate({ update, group, mode, temporaryManager }: GuestGroupUpdate): boolean {
    if (mode === 'finish-round') return closesGuestPlayOccurrence(update.roomClock) && update.roomDeadline === undefined;
    if (update.roomDocumentAdvance !== undefined || update.roomClock?.expectedDirectorEpoch !== undefined ||
        update.roomDeadline?.expectedDirectorEpoch !== undefined) return true;
    if (!temporaryManager) return false;
    if (update.guestInvitationVerifier !== undefined) return true;
    if (!update.metadata || !Number.isSafeInteger(update.metadata.roomDocumentGeneration)) return false;
    return Object.entries(update).every(([key, value]) =>
        value == null || key === 'metadata' || key === 'actorPrincipalId' || key === 'actorSessionId') &&
        Object.entries(update.metadata).every(([key, value]) =>
            key === 'roomDocumentGeneration' || jsonEquals(value, group?.metadata[key]));
}
