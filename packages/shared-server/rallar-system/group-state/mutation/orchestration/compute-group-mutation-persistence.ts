import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { AUTH_SESSIONS_BY_SESSION_NAMESPACE, authSessionKey } from '../../../auth/persistence/auth-storage-keys.ts';
import { GROUP_SESSION_INTENTS_NAMESPACE, groupSessionIntentKey } from '../../schedule/group-session-intent-storage.ts';
import { isGuestAdmissionRequest } from '../membership/group-guest-admission.ts';
import { groupGuestTransportEffects } from '../membership/group-guest-transport-lifecycle.ts';

import { computeRuntimeStateGuardedBatchWrite } from '../../../../runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import {
    type RuntimeStateGuardedBatch,
    type RuntimeStateGuardedBatchEffect,
    type RuntimeStateGuardedBatchGuard
} from '../../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { validateRuntimeStateGuardedBatch } from '../../../../runtime-state/guarded-batch/validate-runtime-state-guarded-batch.ts';
import { encodeRuntimeStateJsonValue } from '../../../../runtime-state/runtime-state-json-store.ts';
import { decodeJsonWireValue } from '../../../protocol/json-wire-identity.ts';
import { toRoomTurnAlertsGuard } from '../../../room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import { groupStateEventWorkspaceKey } from '../../../state-events/postgres/group-state-event-workspace-key.ts';
import { groupStateGroupStorageKey } from '../../persistence/aggregate/group-aggregate-storage-keys.ts';
import {
    groupStateInsertGroupDescriptor,
    groupStateUpdateGroupDescriptor
} from '../../persistence/aggregate/group-aggregate-write-descriptors.ts';
import { decodeCurrentGroupLifecyclePolicy } from '../../persistence/decode-stored-group-lifecycle-policy.ts';
import { GROUP_CHECKPOINTS_NAMESPACE } from '../../persistence/group-checkpoint-storage.ts';
import { GROUP_LIFECYCLE_POLICIES_NAMESPACE } from '../../persistence/group-lifecycle-policy-repository.ts';
import { groupStateInsertIdempotencyDescriptor } from '../../persistence/idempotency/group-idempotency-write-descriptor.ts';
import {
    toGroupLayoutPromotionEffects,
    toGroupLayoutTombstoneEffects,
    toPlannedLayoutFenceEffect
} from '../../persistence/layout/to-group-layout-promotion-effects.ts';
import { groupStateMemberPutDescriptor } from '../../persistence/membership/group-state-member-put-descriptor.ts';
import {
    groupStateDeletePresenceDescriptor,
    groupStateInsertPresenceAdmissionDescriptor,
    groupStateInsertPresenceDescriptor,
    groupStateInsertPresenceSummaryDescriptor,
    groupStateUpdatePresenceAdmissionDescriptor,
    groupStateUpdatePresenceDescriptor,
    groupStateUpdatePresenceSummaryDescriptor
} from '../../persistence/presence/group-presence-write-descriptors.ts';
import { toPublicationGrantBatchEffect } from '../../persistence/publication/group-publication-grant-write-descriptors.ts';
import {
    groupStateDeleteTopicSubscriptionDescriptor,
    groupStateInsertTopicSubscriptionDescriptor,
    groupStateUpdateTopicSubscriptionDescriptor,
    toTopicSubscriptionDeleteBatchEffect
} from '../../persistence/subscription/group-topic-subscription-write-descriptors.ts';
import { GROUP_SESSION_RESERVATIONS_NAMESPACE } from '../../schedule/reservations/group-session-reservation-storage.ts';
import type {
    GroupCheckpointWrite,
    GroupMutationDomainWrite,
    GroupMutationFacts,
    GroupMutationPersistence,
    GroupMutationRead
} from '../group-mutation-contracts.ts';

export function computeGroupMutationPersistence(
    computed: GroupMutationDomainWrite,
    facts: Pick<GroupMutationFacts, 'expireAtEpochMs' | 'nowEpochMs'>,
    read: GroupMutationRead
): GroupMutationPersistence {
    return {
        guardedBatch: computeRuntimeStateGuardedBatchWrite(
            computeGroupMutationGuardedBatch(computed, facts, read)
        ),
        lifecyclePolicyWrite: computed.lifecyclePolicy === null
            ? null
            : {
                namespace: GROUP_LIFECYCLE_POLICIES_NAMESPACE,
                key: groupStateGroupStorageKey(computed.receipt.aggregateRef),
                value: encodeRuntimeStateJsonValue({
                    groupRef: computed.receipt.aggregateRef,
                    policy: decodeCurrentGroupLifecyclePolicy(
                        decodeJsonWireValue(computed.lifecyclePolicy, 'Group lifecycle policy')
                    )
                }),
                expireAtIsoTimestamp: new Date(NEVER_EXPIRE_AT_TIMESTAMP).toISOString(),
                updatedAtIsoTimestamp: new Date(facts.nowEpochMs).toISOString()
            },
        eventWrite: computed.event === null
            ? null
            : {
                event: computed.event,
                workspaceKey: groupStateEventWorkspaceKey(computed.event.workspaceId),
                eventJson: JSON.stringify(computed.event)
            }
    };
}

function computeGroupMutationGuardedBatch(
    computed: GroupMutationDomainWrite,
    facts: Pick<GroupMutationFacts, 'expireAtEpochMs'>,
    read: GroupMutationRead
): RuntimeStateGuardedBatch {
    const effects: RuntimeStateGuardedBatchEffect[] = [];
    effects.push(...computePresenceAndMembershipEffects(computed, read), ...groupGuestTransportEffects(computed, read));
    effects.push(...computeGuestSessionEffects(computed, read));
    effects.push(
        ...computeSessionEffects(computed),
        ...toGroupCheckpointEffects(computed.checkpointWrite),
        ...(computed.directorAuthorityFences ?? [])
    );
    if (computed.directorPresenceGroup && read.group) {
        effects.push({
            effectId: 'director-presence',
            ...groupStateUpdateGroupDescriptor(computed.directorPresenceGroup, read.group.entry.revision)
        });
    }
    effects.push(...computed.viewProvenance, ...computed.lobbyEffects);
    if (computed.acceptedLayoutPromotion) {
        effects.push(...toGroupLayoutPromotionEffects(computed.acceptedLayoutPromotion));
    }
    if (computed.layoutTombstones) {
        effects.push(...toGroupLayoutTombstoneEffects(computed.layoutTombstones));
    }
    if (computed.plannedLayoutFence) {
        effects.push(toPlannedLayoutFenceEffect(computed.plannedLayoutFence));
    }
    if (computed.connectTriggerLatchEffect) {
        effects.push(computed.connectTriggerLatchEffect);
    }
    effects.push(...computed.publicationGrantEffects.map(toPublicationGrantBatchEffect));
    if (read.targetTurnAlerts !== null) {
        // Only a departure reads the row, and whoever leaves is told about no move any more.
        effects.push({
            effectId: 'turn-alerts',
            ...toRoomTurnAlertsGuard({ ...read.targetTurnAlerts.value, devices: [] }, read.targetTurnAlerts.entry)
        });
    }
    effects.push(...computed.subscriptionEffects.map(toTopicSubscriptionDeleteBatchEffect));
    if (computed.idempotency) {
        effects.push({
            effectId: 'receipt',
            ...groupStateInsertIdempotencyDescriptor({
                ref: computed.idempotency.aggregateRef,
                requestId: computed.idempotency.requestId,
                record: computed.idempotency,
                expireAtTimestamp: facts.expireAtEpochMs
            })
        });
    }
    const guard = computeGroupMutationGuard(computed);
    return validateRuntimeStateGuardedBatch({ guard, effects });
}

function computeGuestSessionEffects(
    computed: GroupMutationDomainWrite,
    read: GroupMutationRead
): RuntimeStateGuardedBatchEffect[] {
    const guestSession = computed.guestTransportSession;
    if (!guestSession) {
        return [];
    }
    const previous = read.guestTransportRows?.find((entry) => entry.value.sessionId === guestSession.sessionId);
    return [{
        effectId: 'room-guest-transport',
        ...(previous
            ? {
                operation: 'update-exact' as const,
                expectedRevision: previous.entry.revision,
                expectedValue: previous.entry.value
            }
            : { operation: 'insert' as const }),
        namespace: AUTH_SESSIONS_BY_SESSION_NAMESPACE,
        key: authSessionKey(guestSession.sessionId),
        value: encodeRuntimeStateJsonValue(guestSession),
        expireAtTimestamp: guestSession.expiresAtEpochMs
    }];
}

/** Private scheduling rows commit atomically behind the same room guard. */
function computeSessionEffects(computed: GroupMutationDomainWrite): RuntimeStateGuardedBatchEffect[] {
    const effects: RuntimeStateGuardedBatchEffect[] = [];
    if (computed.guard.kind === 'group' && computed.guard.operation === 'insert') {
        const schedule = readGroupSessionSchedule(computed.guard.value.metadata);
        if (schedule !== null) {
            effects.push({
                effectId: 'organizer-session-interest',
                operation: 'insert',
                namespace: GROUP_SESSION_INTENTS_NAMESPACE,
                key: groupSessionIntentKey(computed.receipt.aggregateRef, computed.guard.value.ownerPrincipalId),
                value: encodeRuntimeStateJsonValue({
                    ...computed.receipt.aggregateRef,
                    principalId: computed.guard.value.ownerPrincipalId,
                    reviewedScheduleRevision: schedule.revision
                }),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            });
            effects.push({
                effectId: 'session-reservations',
                operation: 'insert',
                namespace: GROUP_SESSION_RESERVATIONS_NAMESPACE,
                key: groupStateGroupStorageKey(computed.receipt.aggregateRef),
                value: encodeRuntimeStateJsonValue({
                    ...computed.receipt.aggregateRef,
                    scheduleRevision: schedule.revision,
                    principalIds: []
                }),
                expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
            });
        }
    }
    effects.push(...computed.sessionIntentEffects);
    if (computed.sessionReservationWrite !== null) {
        effects.push({
            effectId: 'session-reservations',
            operation: 'update',
            namespace: GROUP_SESSION_RESERVATIONS_NAMESPACE,
            key: groupStateGroupStorageKey(computed.receipt.aggregateRef),
            value: encodeRuntimeStateJsonValue({ ...computed.sessionReservationWrite.value }),
            expectedRevision: computed.sessionReservationWrite.expectedRevision,
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
    }
    return effects;
}

/** The save commits behind the same group CAS that fences the director epoch, so a deposed director's save never lands. */
function toGroupCheckpointEffects(write: GroupCheckpointWrite | null): RuntimeStateGuardedBatchEffect[] {
    if (write === null) {
        return [];
    }
    const row = {
        namespace: GROUP_CHECKPOINTS_NAMESPACE,
        key: groupStateGroupStorageKey(write.value),
        value: encodeRuntimeStateJsonValue({ ...write.value }),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    return [
        write.operation === 'insert'
            ? { effectId: 'room-checkpoint', operation: 'insert', ...row }
            : { effectId: 'room-checkpoint', operation: 'update', expectedRevision: write.expectedRevision, ...row }
    ];
}

function computeGroupMutationGuard(
    computed: GroupMutationDomainWrite
): RuntimeStateGuardedBatchGuard {
    const guard = computed.guard;
    if (guard.kind === 'group') {
        return guard.operation === 'insert'
            ? groupStateInsertGroupDescriptor(guard.value)
            : groupStateUpdateGroupDescriptor(guard.value, guard.expectedRevision);
    }
    if (guard.kind === 'subscription') {
        switch (guard.operation) {
            case 'insert':
                return groupStateInsertTopicSubscriptionDescriptor(guard.ref, guard.value);
            case 'update':
                return groupStateUpdateTopicSubscriptionDescriptor(guard.ref, guard.value, guard.expectedRevision);
            case 'delete':
                return groupStateDeleteTopicSubscriptionDescriptor(guard.ref, guard.value, guard.expectedRevision);
        }
    }
    if (guard.operation === 'delete') {
        return groupStateDeletePresenceDescriptor(guard.value, guard.expectedRevision);
    }
    return guard.operation === 'insert'
        ? groupStateInsertPresenceDescriptor(guard.value)
        : groupStateUpdatePresenceDescriptor(guard.value, guard.expectedRevision);
}

function computePresenceAndMembershipEffects(
    computed: GroupMutationDomainWrite,
    read: GroupMutationRead
): RuntimeStateGuardedBatchEffect[] {
    const effects: RuntimeStateGuardedBatchEffect[] = [];
    if (computed.presenceAdmission) {
        const admission = computed.presenceAdmission;
        effects.push({
            effectId: 'presence-admission',
            ...(admission.operation === 'insert'
                ? groupStateInsertPresenceAdmissionDescriptor(admission.value)
                : groupStateUpdatePresenceAdmissionDescriptor(admission.value, admission.expectedRevision))
        });
    }
    for (const member of computed.members) {
        const transient = computed.guard.kind === 'group' && isGuestAdmissionRequest(computed.guard.value, member);
        effects.push({
            effectId: `member:${member.principalId}`,
            ...groupStateMemberPutDescriptor(member),
            ...(transient && { expireAtTimestamp: member.invitationExpiresAtEpochMs })
        });
    }
    if (computed.guard.kind === 'presence' && computed.presenceAdmission?.operation === 'insert') {
        // Retirement deletes the member too, so this exact revision fences an admission that was
        // absent before archival without making unrelated members contend on the group row.
        const member = read.targetMemberEntry;
        if (member === null) {
            throw new TypeError('Initial presence admission requires its observed member');
        }
        effects.push({
            effectId: 'presence-member-fence',
            ...groupStateMemberPutDescriptor(member.value),
            operation: 'update',
            expectedRevision: member.entry.revision
        });
    }
    if (computed.initialPresenceSummary) {
        const summary = computed.initialPresenceSummary;
        effects.push({
            effectId: 'initial-presence-summary',
            ...(summary.operation === 'insert'
                ? groupStateInsertPresenceSummaryDescriptor(summary.value)
                : groupStateUpdatePresenceSummaryDescriptor(summary.value, summary.expectedRevision))
        });
    }
    return effects;
}
