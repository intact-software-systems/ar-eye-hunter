import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import { isLayoutRelay } from '@shared/api/overlay-topology.ts';

import { canMutateActiveGroup } from '../../policy/group-lifecycle-policy.ts';
import { isExactlyAdmitted } from '../aggregate/group-aggregate-mutation-policy.ts';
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
 * while the room re-plans without it. Only a relay may drain (ruling 8 of 2026-12-02): a session the room's accepted
 * layout gives fewer than two neighbours writes nothing, so its drain never re-plans the room or passes a commanded
 * room's hold. A repeat keeps the first instant; a session no longer live, or a group no longer active (an expired
 * temporary or event room), writes nothing, so the leaver has nothing to wait for and leaves at once.
 */
export function computeDrainGroupPresence(
    command: Extract<GroupMutationCommand, { operation: 'drainPresence'; }>,
    read: GroupMutationRead,
    facts: GroupMutationFacts
): GroupMutationComputed {
    const group = requireGroup(read, command.aggregateRef);
    const existing = read.targetPresence;
    if (!existing) {
        throw new GroupMutationRejectedError(`Group presence session not found: ${command.sessionId}`);
    }
    validateGroupPresenceMutationAuthority(command, existing.value.principalId, facts);
    if (
        !canMutateActiveGroup({ group: group.value, nowEpochMs: facts.attemptAtEpochMs }).allowed ||
        existing.value.generationId !== command.input.generationId ||
        existing.value.disconnectedAtEpochMs !== null ||
        existing.value.drainingAtEpochMs !== null ||
        !isExactlyAdmitted(read.targetAdmission?.value, existing.value) ||
        read.targetMember?.status !== 'active' ||
        !isAcceptedLayoutRelay(read, command.sessionId)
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

function isAcceptedLayoutRelay(read: GroupMutationRead, sessionId: string): boolean {
    const accepted = read.acceptedLayoutRow?.snapshot;
    return accepted?.state === 'active' && isLayoutRelay(accepted.nextHopsBySessionId[sessionId] ?? []);
}
