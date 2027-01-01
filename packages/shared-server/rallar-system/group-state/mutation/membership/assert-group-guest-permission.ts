import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import { readRallarGroupDirectorAppointment } from '@shared/api/group-director.ts';
import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { closesGuestPlayOccurrence, roomGuestAccessMode } from '@shared/api/room-guests/access.ts';

import type { PersistedAuthSession } from '../../../auth/persistence/persisted-auth-session.ts';
import { GroupMutationAuthorizationError } from '../../group-mutation-authority.ts';
import { resolveGroupDirectorUpdate } from '../aggregate/group-director-update.ts';
import type { GroupMutationCommand, GroupMutationRead } from '../group-mutation-contracts.ts';

interface GuestPermissionInput {
    readonly command: GroupMutationCommand;
    readonly read: GroupMutationRead;
    readonly session: PersistedAuthSession | undefined;
    readonly now: number;
}

export function assertGroupGuestPermission({ command, read, session, now }: GuestPermissionInput): void {
    if (!session?.guestRoom) {
        return;
    }

    if (!isSameGroupRef(command.aggregateRef, session.guestRoom)) {
        throw new GroupMutationAuthorizationError('Guest credentials are limited to the admitted room.');
    }
    const member = read.actorMember?.principalId === session.clientId ? read.actorMember : read.targetMember;
    const mode = member?.principalId === session.clientId && read.group
        ? roomGuestAccessMode(read.group.value, member, now)
        : 'expired';
    if (mode === 'expired') {
        throw new GroupMutationAuthorizationError('Guest room admission ended.');
    }
    const temporaryManager = mode === 'room' && read.group?.value.temporaryPlayerRoom === true &&
        read.group.value.ownerPrincipalId === member?.principalId && member?.guestLease?.temporaryManager === true;
    switch (command.operation) {
        case 'transferGroupOwnership':
            // A completed transfer may be replayed by its original actor after giving up management.
            if (temporaryManager || (mode === 'room' && read.group?.value.temporaryPlayerRoom && read.idempotency)) return;
            break;
        case 'removeGroupMember':
            if (temporaryManager) return;
            break;
        case 'connectPresence':
        case 'heartbeatPresence':
        case 'drainPresence':
        case 'disconnectPresence':
        case 'subscribeGroupTopic':
        case 'unsubscribeGroupTopic':
            if (command.sessionId === session.sessionId) {
                return;
            }
            break;
        case 'upsertMember':
            // Leaving frees the guest's own seat; readmission needs a fresh identity and invitation.
            if (command.targetPrincipalId === session.clientId && command.input.status === 'left') {
                return;
            }
            break;
        case 'appointDirector':
            if (mode === 'room' && allowsGuestDirectorChange({ command, read, session, member, temporaryManager })) return;
            break;
        case 'updateGroup':
            if (temporaryManager && command.input.guestInvitationVerifier !== undefined) return;
            if (
                mode === 'finish-round' && closesGuestPlayOccurrence(command.input.roomClock) &&
                command.input.roomDeadline === undefined
            ) {
                return;
            }
            // The director fence independently checks the current appointment, epoch and absence of unrelated edits.
            if (
                mode === 'room' &&
                resolveGroupDirectorUpdate(command.input) !== null
            ) {
                return;
            }
            break;
    }
    throw new GroupMutationAuthorizationError('Guest room operation is unavailable.');
}

interface GuestDirectorChangeInput {
    readonly command: Extract<GroupMutationCommand, { operation: 'appointDirector'; }>;
    readonly read: GroupMutationRead;
    readonly session: PersistedAuthSession;
    readonly member: GroupMutationRead['actorMember'];
    readonly temporaryManager: boolean;
}

function allowsGuestDirectorChange(
    { command, read, session, member, temporaryManager }: GuestDirectorChangeInput
): boolean {
    const metadata = read.group?.value.metadata;
    switch (command.input.succession?.operation) {
        case undefined:
            return member?.guestLease?.courtSessionId === session.sessionId ||
                (!!member && readGroupSessionSchedule(metadata ?? {})?.seriesHostId === member.principalId);
        case 'configure':
            return temporaryManager;
        case 'appoint': {
            // A guest that directs the room hands its own appointment over; the succession rule checks the epoch.
            const director = readRallarGroupDirectorAppointment(metadata);
            return temporaryManager ||
                (director?.principalId === session.clientId && director.sessionId === session.sessionId);
        }
        case 'claim-player':
        case 'claim-deputy':
            return true;
        case 'decline-deputy':
            return false;
    }
}
