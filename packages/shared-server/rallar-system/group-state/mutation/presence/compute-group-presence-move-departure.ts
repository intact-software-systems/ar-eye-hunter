import { isSameGroupRef } from '@shared/api/api-type-utils.ts';
import type { GroupPresenceSession, GroupRef } from '@shared/api/group-types.ts';
import type { ResourceEntry } from '@shared/queuebox/ResourceEntry.ts';

import { computeGroupMoveDepartureSignal } from '../../move/group-move-outbox.ts';
import type { GroupMutationFacts, GroupMutationRead } from '../group-mutation-contracts.ts';

interface ComputeGroupPresenceMoveDepartureInput {
    readonly ref: GroupRef;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly session: GroupPresenceSession;
    readonly operation: 'insert' | 'update' | 'delete';
}

/**
 * The departure signal a presence write commits when it ends the live generation of an account that holds a pending
 * move from this room. The claim is per account, so the signal also names sessions the move never pinned; the move
 * command writes nothing for those.
 */
export function computeGroupPresenceMoveDeparture(
    { ref, read, facts, session, operation }: ComputeGroupPresenceMoveDepartureInput
): readonly ResourceEntry[] {
    const claim = read.targetMoveClaim;
    const ended = read.targetPresence?.value;
    if (
        claim === null || ended === undefined || ended.disconnectedAtEpochMs !== null ||
        !isSameGroupRef(claim.source, ref)
    ) {
        return [];
    }
    const continues = operation !== 'delete' && session.disconnectedAtEpochMs === null &&
        session.generationId === ended.generationId && session.generationVersion === ended.generationVersion;
    if (continues) {
        return [];
    }
    const signal = computeGroupMoveDepartureSignal({
        source: claim.source,
        moveId: claim.moveId,
        sessionId: ended.sessionId,
        generationId: ended.generationId,
        generationVersion: ended.generationVersion,
        departedAtEpochMs: facts.attemptAtEpochMs,
        serviceId: facts.serviceId,
        traceId: facts.traceId
    });
    return signal === null ? [] : [signal.entry];
}
