import type { GroupPresenceSession } from '@shared/api/group-types.ts';
import { jsonEquals } from '@shared/repository/state-utils.ts';

import {
    computeGroupPresenceExpiresAtEpochMs,
    isPresenceTimestampWithinSkew
} from '../../../presence/presence-lease.ts';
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
 * How many of the members the summary lists announce a departure. One is enough, but any of them may be about to
 * lapse too; the bound keeps the work a departure queues independent of the room's size.
 */
const MAX_LAPSE_ANNOUNCERS = 8;

/**
 * A renewal attempted this close to the end of its lease may commit after a summary that already dropped the member.
 * The share of the lease keeps the renewals of a short lease, which are on time with less than a second left, out.
 */
const LAST_INSTANT_RENEWAL_MSECS = 1_000;
const LAST_INSTANT_LEASE_SHARE = 0.1;

export function computeHeartbeatGroupPresence(
    command: Extract<GroupMutationCommand, { operation: 'heartbeatPresence'; }>,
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
        existing.value.disconnectedAtEpochMs !== null
    ) {
        return noOp(command, read, facts);
    }
    if (!isExactlyAdmitted(read.targetAdmission?.value, existing.value)) {
        return noOp(command, read, facts);
    }
    const member = read.targetMember ?? undefined;
    if (!member || member.status !== 'active') {
        return noOp(command, read, facts);
    }
    const heartbeatAt = command.input.lastHeartbeatAtEpochMs ?? facts.nowEpochMs;
    if (!isPresenceTimestampWithinSkew(heartbeatAt, facts.nowEpochMs)) {
        throw new GroupMutationRejectedError(
            'Group presence lastHeartbeatAtEpochMs is too far in the future.'
        );
    }
    if (heartbeatAt < existing.value.lastHeartbeatAtEpochMs) {
        return noOp(command, read, facts);
    }
    const expiresAt = computeGroupPresenceExpiresAtEpochMs(
        Math.max(
            existing.value.expiresAtEpochMs,
            command.input.expiresAtEpochMs ?? existing.value.expiresAtEpochMs
        ),
        facts.attemptAtEpochMs
    );
    if (expiresAt < heartbeatAt) {
        throw new GroupMutationRejectedError(
            'Presence heartbeat expiry must not predate the heartbeat.'
        );
    }
    const session: GroupPresenceSession = {
        ...existing.value,
        publicationKey: command.input.publicationKey,
        lastHeartbeatAtEpochMs: heartbeatAt,
        expiresAtEpochMs: expiresAt
    };
    if (jsonEquals(existing.value, session)) {
        return noOp(command, read, facts);
    }
    return computeGroupPresenceWrite({
        command,
        read,
        facts,
        session,
        operation: 'update',
        eventType: 'session-heartbeat',
        presenceSummaryWork: isPureLeaseRenewalHeartbeat(command, read, facts) ? 'none' : 'enqueue'
    });
}

/**
 * Skip roster expansion when a renewal leaves membership and publication unchanged.
 * A renewal among the first listed members that finds another member's lease ended expands, so that member is announced
 * gone; the work reads the leases again and decides.
 * A director lease that also changes room metadata still publishes in computeGroupPresenceWrite.
 */
export function isPureLeaseRenewalHeartbeat(
    command: Extract<GroupMutationCommand, { operation: 'heartbeatPresence'; }>,
    read: GroupMutationRead,
    facts: GroupMutationFacts
): boolean {
    const existing = read.targetPresence;
    return (
        existing !== null &&
        !isLastInstantRenewal(existing.value, facts.attemptAtEpochMs) &&
        jsonEquals(existing.value.publicationKey, command.input.publicationKey) &&
        (read.presenceSummary?.value.activeSessionIds ?? []).includes(command.sessionId) &&
        !announcesLapsedMember(command.sessionId, read)
    );
}

function isLastInstantRenewal(stored: GroupPresenceSession, attemptAtEpochMs: number): boolean {
    const leaseMs = stored.expiresAtEpochMs - stored.lastHeartbeatAtEpochMs;
    const lastInstantMs = Math.min(LAST_INSTANT_RENEWAL_MSECS, leaseMs * LAST_INSTANT_LEASE_SHARE);
    return stored.expiresAtEpochMs - attemptAtEpochMs <= lastInstantMs;
}

function announcesLapsedMember(sessionId: string, read: GroupMutationRead): boolean {
    const lapsed = read.lapsedPresenceSessionIds;
    return lapsed.length > 0 &&
        (read.presenceSummary?.value.activeSessionIds ?? [])
            .filter((listed) => !lapsed.includes(listed))
            .slice(0, MAX_LAPSE_ANNOUNCERS)
            .includes(sessionId);
}
