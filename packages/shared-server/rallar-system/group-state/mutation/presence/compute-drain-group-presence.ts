import type { GroupPresenceSession } from '@shared/api/group-types.ts';

import { assertActive, isExactlyAdmitted } from '../aggregate/group-aggregate-mutation-policy.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationFacts,
    GroupMutationRead
} from '../group-mutation-contracts.ts';
import { GroupMutationRejectedError } from '../group-mutation-contracts.ts';
import { noOp, requireGroup } from '../group-mutation-result.ts';
import { computeGroupPresenceWrite } from './compute-group-presence-write.ts';
import { validateGroupPresenceMutationAuthority } from './validate-group-presence-mutation-authority.ts';

/**
 * Marks the caller's own live session draining, once: the session stays an active member that relays and delivers
 * while the room re-plans without it. A repeat keeps the first instant; a session no longer live writes nothing.
 */
export function computeDrainGroupPresence(
    command: Extract<GroupMutationCommand, { operation: 'drainPresence'; }>,
    read: GroupMutationRead,
    facts: GroupMutationFacts
): GroupMutationComputed {
    const group = requireGroup(read, command.aggregateRef);
    assertActive(group.value, facts.attemptAtEpochMs);
    const existing = read.targetPresence;
    if (!existing) {
        throw new GroupMutationRejectedError(`Group presence session not found: ${command.sessionId}`);
    }
    validateGroupPresenceMutationAuthority(command, existing.value.principalId, facts);
    if (
        existing.value.generationId !== command.input.generationId ||
        existing.value.disconnectedAtEpochMs !== null ||
        existing.value.drainingAtEpochMs !== null ||
        !isExactlyAdmitted(read.targetAdmission?.value, existing.value) ||
        read.targetMember?.status !== 'active'
    ) {
        return noOp(command, read, facts);
    }
    const session: GroupPresenceSession = { ...existing.value, drainingAtEpochMs: facts.nowEpochMs };
    return computeGroupPresenceWrite({
        command,
        read,
        facts,
        session,
        operation: 'update',
        eventType: 'session-draining',
        presenceSummaryWork: 'enqueue'
    });
}
