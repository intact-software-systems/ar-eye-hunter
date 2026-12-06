import type { GroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import type { RuntimeStateGuardedBatchEffect } from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import type {
    GroupMutationCommand,
    GroupMutationComputed,
    GroupMutationFacts,
    GroupMutationRead
} from '../mutation/group-mutation-contracts.ts';
import { auditStamp, computeGroupMutationWriteResult } from '../mutation/group-mutation-result.ts';
import { GROUP_SESSION_INTENTS_NAMESPACE, groupSessionIntentKey } from './group-session-intent-storage.ts';
import { withScheduledDeviceConsents } from './reservations/group-session-reservation-storage.ts';

export interface GroupSessionMutation {
    readonly command: Extract<GroupMutationCommand, { operation: 'changeGroupSession'; }>;
    readonly read: GroupMutationRead;
    readonly facts: GroupMutationFacts;
    readonly stored: NonNullable<GroupMutationRead['group']>;
    readonly schedule: GroupSessionSchedule;
    readonly reservations: NonNullable<GroupMutationRead['sessionReservations']>;
    readonly activeMembers: NonNullable<GroupMutationRead['activeMembers']>;
    readonly principalId: string;
}

interface GroupSessionChanges {
    readonly schedule: GroupSessionSchedule;
    readonly reservations: NonNullable<GroupMutationRead['sessionReservations']>['value'];
    readonly intentEffects: readonly RuntimeStateGuardedBatchEffect[];
    readonly editsSchedule: boolean;
}

export function computeSessionInterestEffect(mutation: GroupSessionMutation): RuntimeStateGuardedBatchEffect | null {
    const { command, read, principalId, schedule } = mutation;
    const intent = read.sessionIntent;
    const key = groupSessionIntentKey(command.aggregateRef, principalId);
    if (command.input.action === 'withdraw' && intent !== null && read.actorMember?.status !== 'active') {
        return {
            effectId: 'session-interest',
            operation: 'delete',
            namespace: GROUP_SESSION_INTENTS_NAMESPACE,
            key,
            expectedRevision: intent.entry.revision
        };
    }
    if (
        !['reserve', 'wait', 'accept-offer', 'accept-standby', 'confirm-standby', 'reconfirm', 'redeem-transfer'].includes(command.input.action) ||
        (intent?.value.reviewedScheduleRevision === schedule.revision && !intent.value.transferred)
    ) {
        return null;
    }
    const common = {
        effectId: 'session-interest',
        namespace: GROUP_SESSION_INTENTS_NAMESPACE,
        key,
        value: JSON.stringify({ ...command.aggregateRef, principalId, reviewedScheduleRevision: schedule.revision }),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
    return intent === null
        ? { ...common, operation: 'insert' }
        : { ...common, operation: 'update', expectedRevision: intent.entry.revision };
}

export function computeSessionWrite(
    mutation: Pick<GroupSessionMutation, 'command' | 'read' | 'facts' | 'stored' | 'reservations'>,
    changes: GroupSessionChanges
): GroupMutationComputed {
    const { command, read, facts, stored } = mutation;
    const consentChanged = command.input.action === 'enable-seat-alerts' ||
        command.input.action === 'disable-seat-alerts' || command.input.action === 'redeem-transfer';
    const devices = (consentChanged ? changes.reservations.alerts : mutation.reservations.value.alerts) ?? [];
    return computeGroupMutationWriteResult({
        command,
        read,
        facts,
        guard: {
            kind: 'group',
            operation: 'update',
            expectedRevision: stored.entry.revision,
            value: {
                ...stored.value,
                metadata: { ...stored.value.metadata, rallarSessionSchedule: { ...changes.schedule } },
                snapshotVersion: stored.value.snapshotVersion + 1,
                metadataVersion: stored.value.metadataVersion + (changes.editsSchedule ? 1 : 0),
                updated: changes.editsSchedule
                    ? auditStamp(command, facts, command.input.actorPrincipalId ?? undefined)
                    : stored.value.updated
            }
        },
        sessionIntentEffects: changes.intentEffects,
        sessionReservationWrite: {
            value: withScheduledDeviceConsents(changes.reservations, devices),
            expectedRevision: mutation.reservations.entry.revision
        },
        members: [],
        initialPresenceSummary: null,
        eventType: 'group-updated',
        lifecyclePolicy: null,
        publicationGrantEffects: [],
        subscriptionEffects: [],
        subscriptionOutcome: null,
        presenceSummaryWork: 'enqueue'
    });
}
