import type { GroupPolicyDenied } from '@shared/api/group-policy-types.ts';
import type { GroupMutationCommand, GroupMutationRead } from '../mutation/group-mutation-contracts.ts';

export function refuseUnauthorizedGroupUpdate(
    command: Extract<GroupMutationCommand, { operation: 'updateGroup'; }>,
    read: GroupMutationRead
): GroupPolicyDenied | null {
    const actor = read.actorMember;
    if (
        !command.input.actorPrincipalId ||
        actor?.principalId !== command.input.actorPrincipalId ||
        actor.status !== 'active' ||
        (actor.role !== 'owner' && actor.role !== 'admin')
    ) {
        return {
            allowed: false,
            code: 'forbidden-role',
            message: 'Only active group owners/admins can update groups.'
        };
    }
    const group = read.group?.value;

    if (group?.temporaryPlayerRoom && command.input.metadata != null) {
        const previous = group.metadata.roomDocumentGeneration;
        const next = command.input.metadata.roomDocumentGeneration;
        if (Object.hasOwn(group.metadata, 'roomDocumentCheckpoint')) {
            if (next !== undefined && previous !== next) {
                return { allowed: false, code: 'forbidden-role', message: 'Use a director document advance for this room.' };
            }
            return null;
        }
        if (previous !== next && (actor.principalId !== group.ownerPrincipalId ||
            !Number.isSafeInteger(next) || typeof next !== 'number' || next <= (typeof previous === 'number' ? previous : 0))) {
            return { allowed: false, code: 'forbidden-role', message: 'Only the owner can advance the room document generation.' };
        }
    }
    return null;
}
