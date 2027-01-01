import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import { authSessionKey } from '../../../auth/persistence/auth-storage-keys.ts';
import { decodePersistedAuthSession } from '../../../auth/persistence/persisted-auth-session.ts';
import { encodeJsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { canonicalStoredGroupSessionIntent } from '../../schedule/group-session-intent-storage.ts';
import { groupSessionIntentPrincipal } from '../read/group-mutation-read-scope.ts';

import { jsonEquals } from '@shared/repository/state-utils.ts';
import {
    assertExactKeys,
    assertRequiredKeys,
    requireJsonSafe
} from '../../group-state-validation-primitives.ts';
import { decodeStoredGroupMoveClaim } from '../../move/group-move-codec.ts';
import { groupStateGroupStorageKey } from '../../persistence/aggregate/group-aggregate-storage-keys.ts';
import { canonicalStoredGroupCheckpoint } from '../../persistence/group-checkpoint-storage.ts';
import { assertGroupRefIdentity } from '../../persistence/group-state-persistence-contracts.ts';
import { groupStateIdempotencyStorageKey } from '../../persistence/idempotency/group-idempotency-storage-key.ts';
import {
    groupStatePresenceSessionStorageKey,
    groupStatePresenceSummaryStorageKey
} from '../../persistence/presence/group-presence-storage-keys.ts';
import { validateGroupStateRuntimeEntry } from '../../persistence/validate-group-state-runtime-entry.ts';
import {
    validatePresenceSession,
    validatePresenceSummaryValue
} from '../../persistence/validate-persisted-group-presence.ts';
import { validateStoredGroup } from '../../persistence/validate-persisted-group.ts';
import { validateGroupExpiredStateAuthority } from '../../presence/group-expired-state-authority.ts';
import { canonicalStoredGroupSessionReservations } from '../../schedule/reservations/group-session-reservation-storage.ts';
import type { GroupMutationCommand, GroupMutationRead } from '../group-mutation-contracts.ts';
import { groupMutationIdempotencyKey } from '../group-mutation-idempotency-key.ts';
import { readsTargetMoveClaim } from '../presence/compute-group-presence-move-departure.ts';
import { readsGroupCheckpoint, readsGroupSessionReservations } from '../read/group-mutation-read-scope.ts';
import { resolveGroupMutationReadIdentities } from '../read/resolve-group-mutation-read-identities.ts';
import { assertGroupMutationAuthorityReads } from './assert-group-mutation-authority-reads.ts';
import { assertGroupMutationMemberReads } from './assert-group-mutation-member-reads.ts';
import { assertGroupMutationOperationReads } from './assert-group-mutation-operation-reads.ts';
import { assertGroupMutationIdempotencyRecord } from './assert-group-mutation-result.ts';

const GROUP_MUTATION_READ_KEYS = [
    'lobbyState',
    'tournamentCompetitors',
    'sessionViewAudience',
    'sessionIntent',
    'sessionReservations',
    'checkpoint',
    'idempotency',
    'group',
    'actorMember',
    'targetMember',
    'authorityMember',
    'retiredGroup',
    'expiredGroupEntry',
    'expiredTargetPresenceEntry',
    'directorMember',
    'actorMemberEntry',
    'targetMemberEntry',
    'authorityMemberEntry',
    'directorMemberEntry',
    'targetPresence',
    'targetAdmission',
    'authorityAdmission',
    'directorAdmission',
    'authorityPresenceSessions',
    'authorityPresenceSessionEntries',
    'presenceSummary',
    'lapsedPresenceSessionIds',
    'targetPublicationGrant',
    'targetTurnAlerts',
    'targetTopicSubscription',
    'targetClientSessions',
    'targetPrincipalSubscriptions',
    'targetMoveClaim',
    'lifecyclePolicy',
    'activeMemberPrincipalIds',
    'activeMembers',
    'connectTriggerLatch',
    'plannedLayoutRow',
    'acceptedLayoutRow'
] as const;

export function assertGroupMutationRead(
    read: GroupMutationRead,
    command: GroupMutationCommand
): void {
    const ref = command.aggregateRef;
    assertReadShape(read);
    assertStoredGroupRead(read, ref);
    for (const row of read.guestTransportRows ?? []) {
        const session = decodePersistedAuthSession(row.value);
        if (!session.guestRoom || session.expiresAtEpochMs !== row.entry.expireAtTimestamp) {
            throw new TypeError('Invalid guest transport lifetime.');
        }
        assertGroupRefIdentity(session.guestRoom, ref, 'Guest transport');
        validateGroupStateRuntimeEntry(row, 'Guest transport', authSessionKey(session.sessionId));
    }
    if (read.sessionViewAudience !== null) {
        assertGroupRefIdentity(read.sessionViewAudience.ref, ref, 'Session view audience');
        if (
            read.sessionViewAudience.principalIds.some((principalId) =>
                typeof principalId !== 'string' || principalId.length === 0
            ) ||
            new Set(read.sessionViewAudience.principalIds).size !== read.sessionViewAudience.principalIds.length
        ) {
            throw new TypeError('Session view audience has invalid account identities');
        }
    }
    assertSessionReservationRead(read, command);
    assertGroupCheckpointRead(read, command);
    if (read.sessionIntent !== null) {
        if (
            read.sessionIntent.value.principalId !== groupSessionIntentPrincipal(command)
        ) {
            throw new TypeError('Session interest must belong to the exact command discovery target');
        }
        canonicalStoredGroupSessionIntent(
            { entry: read.sessionIntent.entry, value: { ...read.sessionIntent.value } },
            ref
        );
    }
    const identities = resolveGroupMutationReadIdentities(read, command);
    assertGroupMutationMemberReads(read, ref, identities);
    assertTargetPresenceRead({
        read,
        ref,
        targetSessionId: identities.targetSessionId,
        targetPrincipalId: identities.targetPrincipalId
    });
    assertTargetMoveClaimRead(read, command);
    validateGroupExpiredStateAuthority({
        ref,
        targetSessionId: identities.targetSessionId,
        group: read.group,
        expiredGroupEntry: read.expiredGroupEntry,
        targetPresence: read.targetPresence,
        expiredTargetPresenceEntry: read.expiredTargetPresenceEntry
    });
    assertGroupMutationAuthorityReads({ read, command, ref, identities });
    assertSummaryAndIdempotencyReads(read, command, ref);
    assertGroupMutationOperationReads(read, command);
}

function assertReadShape(read: GroupMutationRead): void {
    requireJsonSafe(read, 'Group mutation read');
    assertExactKeys(
        read,
        [...GROUP_MUTATION_READ_KEYS, 'standbyLobbySeats', 'standbySwitch', 'guestTransportRows'],
        'Group mutation read'
    );
    assertRequiredKeys(read, GROUP_MUTATION_READ_KEYS, 'Group mutation read');
}

function assertStoredGroupRead(read: GroupMutationRead, ref: GroupRef): void {
    if (read.retiredGroup !== null) {
        if (read.group !== null || read.expiredGroupEntry !== null) {
            throw new TypeError('Retired identity cannot have live or expired group authority');
        }
        assertGroupRefIdentity(read.retiredGroup, ref, groupStateGroupStorageKey(ref));
    }
    if (!read.group) {
        return;
    }
    validateGroupStateRuntimeEntry(
        read.group,
        'Stored group',
        groupStateGroupStorageKey(ref)
    );
    validateStoredGroup(read.group.value, ref);
}

interface AssertTargetPresenceReadInput {
    readonly read: GroupMutationRead;
    readonly ref: GroupRef;
    readonly targetSessionId: string | null;
    readonly targetPrincipalId: string | null;
}

function assertTargetPresenceRead({
    read,
    ref,
    targetSessionId,
    targetPrincipalId
}: AssertTargetPresenceReadInput): void {
    if (!read.targetPresence) {
        return;
    }
    if (targetSessionId === null || read.targetPresence.value.sessionId !== targetSessionId) {
        throw new TypeError('Stored target presence session differs from command slot identity');
    }
    if (targetPrincipalId === null || read.targetPresence.value.principalId !== targetPrincipalId) {
        throw new TypeError('Stored target presence principal differs from command slot identity');
    }
    validateGroupStateRuntimeEntry(
        read.targetPresence,
        'Stored target presence',
        groupStatePresenceSessionStorageKey({ ...ref, sessionId: targetSessionId })
    );
    validatePresenceSession(read.targetPresence.value, ref, 'Stored target presence');
}

function assertTargetMoveClaimRead(read: GroupMutationRead, command: GroupMutationCommand): void {
    const claim = read.targetMoveClaim;
    if (claim === null) {
        return;
    }
    if (!readsTargetMoveClaim(command, read)) {
        throw new TypeError('A move claim was read outside its presence scope');
    }
    const scope = command.aggregateRef;
    if (
        claim.principalId !== read.targetPresence?.value.principalId ||
        !jsonEquals(decodeStoredGroupMoveClaim(claim), claim) ||
        claim.source.applicationId !== scope.applicationId || claim.source.workspaceId !== scope.workspaceId
    ) {
        throw new TypeError('Stored move claim differs from the target presence account');
    }
}

function assertSummaryAndIdempotencyReads(
    read: GroupMutationRead,
    command: GroupMutationCommand,
    ref: GroupRef
): void {
    if (read.presenceSummary) {
        validateGroupStateRuntimeEntry(
            read.presenceSummary,
            'Stored presence summary',
            groupStatePresenceSummaryStorageKey(ref)
        );
        validatePresenceSummaryValue(read.presenceSummary.value, ref);
    }
    if (!read.idempotency) {
        return;
    }
    const idempotencyKey = groupMutationIdempotencyKey(command);
    if (idempotencyKey === null || read.idempotency.value.requestId !== idempotencyKey) {
        throw new TypeError('Stored group idempotency request differs from command identity');
    }
    validateGroupStateRuntimeEntry(
        read.idempotency,
        'Stored group idempotency',
        groupStateIdempotencyStorageKey(ref, idempotencyKey)
    );
    assertGroupMutationIdempotencyRecord(read.idempotency.value, ref);
}

function assertSessionReservationRead(read: GroupMutationRead, command: GroupMutationCommand): void {
    const needed = readsGroupSessionReservations(command.operation);
    const schedule = read.group === null ? null : readGroupSessionSchedule(read.group.value.metadata);
    const stored = read.sessionReservations;
    if (!needed || schedule === null) {
        if (stored !== null) {
            throw new TypeError('Session reservations were read outside their scheduled admission scope');
        }
        return;
    }
    if (stored === null) {
        throw new TypeError('Scheduled room reservation state is missing');
    }
    validateGroupStateRuntimeEntry(
        stored,
        'Stored session reservations',
        groupStateGroupStorageKey(command.aggregateRef)
    );
    canonicalStoredGroupSessionReservations(
        { entry: stored.entry, value: encodeJsonWireValue(stored.value) },
        command.aggregateRef
    );
    if (stored.value.scheduleRevision !== schedule.revision) {
        throw new TypeError('Session reservation state differs from the current schedule revision');
    }
}

function assertGroupCheckpointRead(read: GroupMutationRead, command: GroupMutationCommand): void {
    const stored = read.checkpoint;
    if (stored === null) {
        return;
    }
    if (!readsGroupCheckpoint(command)) {
        throw new TypeError('A room checkpoint was read outside a checkpoint save');
    }
    validateGroupStateRuntimeEntry(stored, 'Stored room checkpoint', groupStateGroupStorageKey(command.aggregateRef));
    canonicalStoredGroupCheckpoint(
        { entry: stored.entry, value: encodeJsonWireValue(stored.value) },
        command.aggregateRef
    );
}
