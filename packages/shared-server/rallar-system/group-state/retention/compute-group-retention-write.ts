import { readGroupSessionSchedule } from '@shared/api/group-sessions/group-session-schedule.ts';
import type {
    Group,
    GroupEvent,
    GroupPresenceAdmission,
    GroupRef
} from '@shared/api/group-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { computeGroupPresenceSummaryEntry } from '@shared/queuebox/GroupPresenceSummaryEntryContract.ts';
import {
    computeViewInvalidationPublication,
    type ViewInvalidationPublication
} from '../../websocket/outbox/compute-view-invalidation-publication.ts';
import { computeGroupLobbyPublication } from '../lobby/compute-group-lobby-publication.ts';
import { computeGroupLobbyEffects } from '../lobby/group-lobby-storage.ts';
import { computeSessionViewNotices } from '../schedule/compute-group-session-view-publication.ts';

import { computeRoomOwnedAppDataDelete } from '../../../app-data/room-owned-app-data.ts';
import { computeRuntimeStateGuardedBatchWrite } from '../../../runtime-state/guarded-batch/compute-runtime-state-guarded-batch-write.ts';
import type {
    RuntimeStateGuardedBatchEffect,
    RuntimeStateGuardedBatchUpdate
} from '../../../runtime-state/guarded-batch/runtime-state-guarded-batch.ts';
import { validateRuntimeStateGuardedBatch } from '../../../runtime-state/guarded-batch/validate-runtime-state-guarded-batch.ts';
import { computeAppOutboxInsert, type AppOutboxInsert } from '../../app-outbox/app-outbox-insert.ts';
import { ROOM_TURN_ALERTS_NAMESPACE } from '../../room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import { groupStateEventWorkspaceKey } from '../../state-events/postgres/group-state-event-workspace-key.ts';
import type { GroupMutationReceipt } from '../mutation/group-mutation-contracts.ts';
import { groupStateUpdateGroupDescriptor } from '../persistence/aggregate/group-aggregate-write-descriptors.ts';
import type { RetiredGroupIdentity } from '../persistence/aggregate/retired-group-identity.ts';
import type { GroupPresenceSummaryStoredRead } from '../persistence/group-state-repository-reads.ts';
import { GROUPS_NAMESPACE } from '../persistence/group-state-runtime-namespaces.ts';
import { groupStateInsertIdempotencyDescriptor } from '../persistence/idempotency/group-idempotency-write-descriptor.ts';
import {
    groupStateDeletePresenceDescriptor,
    groupStateInsertPresenceAdmissionDescriptor,
    groupStateUpdatePresenceAdmissionDescriptor
} from '../persistence/presence/group-presence-write-descriptors.ts';
import type { GroupRetirementEntry } from '../persistence/read-group-retirement-entries.ts';
import type { GroupRetentionService } from './group-retention-service.ts';

/** Why the service ends a room: nobody came back to it, its purge time passed, or an administrator closed it. */
export type GroupRetirementReason = 'temporary-room-retention' | 'room-purge-time' | 'administrator-close';

interface RetentionReceiptInput {
    readonly group: Group;
    readonly outcome: 'applied' | 'no-op';
    readonly outboxIds: readonly string[];
}

/** Materializes every conditional row and final outbox insert before AppInbox opens the transaction. */
export function computeGroupRetentionWrite(
    read: GroupRetentionService.Read,
    group: Group,
    reason: GroupRetirementReason
): GroupRetentionService.ComputedWrite {
    const stored = read.authority.group;
    if (stored === undefined) {
        throw new TypeError('Retention write requires its observed group');
    }
    const event = toRetentionEvent(read, group, reason);
    const publication = computeRetentionPublication(read, group);
    const outboxWrites = [...computeRetentionPresenceOutbox(read, event), ...publication.outbox];
    const receipt = toGroupRetentionReceipt(read, {
        group,
        outcome: 'applied',
        outboxIds: outboxWrites.map((write) => write.entry.key.resourceId)
    });
    return {
        outcome: 'write',
        group,
        receipt,
        outboxWrites,
        ownedAppDataWrites: group.status === 'deleted'
            ? read.ownedAppData.flatMap((row) => computeRoomOwnedAppDataDelete(row) ?? [])
            : [],
        documents: group.status === 'deleted' ? read.documents : [],
        persistence: {
            guardedBatch: computeRuntimeStateGuardedBatchWrite(validateRuntimeStateGuardedBatch({
                guard: group.status === 'deleted'
                    ? computeRetirementGuard(read, group)
                    : groupStateUpdateGroupDescriptor(group, stored.entry.revision),
                effects: [
                    ...computeRetentionRowEffects(read, group),
                    computeRetentionReceiptEffect(read, receipt),
                    ...publication.provenance
                ]
            })),
            lifecyclePolicyWrite: null,
            eventWrite: {
                event,
                workspaceKey: groupStateEventWorkspaceKey(group.workspaceId),
                eventJson: JSON.stringify(event)
            }
        }
    };
}

function computeRetentionPublication(read: GroupRetentionService.Read, group: Group): ViewInvalidationPublication {
    const publications = [
        computeRetentionViewPublication(read, group),
        computeGroupAccessPublication(read, group),
        computeGroupLobbyPublication({
            roomRef: read.ingress.command.groupRef,
            groupCreatedAtEpochMs: group.created.atEpochMs,
            before: getClosedLobby(read, group)?.lobby?.value ?? null,
            after: null,
            createdAtEpochMs: read.attemptAtEpochMs,
            serviceId: read.ingress.serviceId,
            traceId: read.traceId,
            retentionMs: read.publicationRetentionMs
        })
    ];
    return {
        outbox: publications.flatMap(({ outbox }) => outbox),
        provenance: publications.flatMap(({ provenance }) => provenance)
    };
}

function computeRetentionRowEffects(
    read: GroupRetentionService.Read,
    group: Group
): RuntimeStateGuardedBatchEffect[] {
    const roomRef = read.ingress.command.groupRef;
    const effects = group.status === 'deleted'
        ? computeRetirementDeletes([...read.retirementEntries, ...read.guestEntries])
        : group.status === 'archived'
        ? [
            ...computeArchivePresenceFences(read.authority, roomRef, read.attemptAtEpochMs),
            // An administrator also closes rooms that never retire, so push endpoints do not wait for it.
            ...computeRetirementDeletes(
                read.retirementEntries.filter(({ namespace }) => namespace === ROOM_TURN_ALERTS_NAMESPACE)
            )
        ]
        : [];
    const closedLobby = getClosedLobby(read, group);
    return closedLobby
        ? [...effects, ...computeGroupLobbyEffects({ read: closedLobby, after: null, roomRef })]
        : effects;
}

function getClosedLobby(read: GroupRetentionService.Read, group: Group): GroupRetentionService.Read['lobby'] {
    return group.status !== 'active' ? read.lobby : null;
}

function computeGroupAccessPublication(read: GroupRetentionService.Read, group: Group) {
    return group.status !== 'active' && group.status !== read.authority.group?.value.status
        ? computeViewInvalidationPublication({
            resource: 'room-access',
            groupId: group.groupId,
            scope: { applicationId: group.applicationId, workspaceId: group.workspaceId },
            principalIds: read.authority.members.filter(({ value }) => value.status === 'active')
                .map(({ value }) => value.principalId),
            changeId: read.ingress.commandHash,
            createdAtEpochMs: read.attemptAtEpochMs,
            retentionMs: read.publicationRetentionMs,
            serviceId: read.ingress.serviceId,
            traceId: read.traceId
        })
        : { outbox: [], provenance: [] };
}

export function toGroupRetentionReceipt(
    read: GroupRetentionService.Read,
    input: RetentionReceiptInput
): GroupMutationReceipt {
    const stored = read.authority.group;
    if (stored === undefined) {
        throw new TypeError('Retention receipt requires its observed group');
    }
    return {
        commandId: read.ingress.commandId,
        requestId: read.ingress.command.requestId,
        commandHash: read.ingress.commandHash,
        aggregateRef: read.ingress.command.groupRef,
        outcome: input.outcome,
        attemptCount: read.attemptCount,
        acceptedStorageRevision: stored.entry.revision + (input.outcome === 'applied' ? 1 : 0),
        snapshotVersion: input.group.snapshotVersion,
        causalRevision: {
            groupRevision: input.group.snapshotVersion,
            presenceRevision: read.authority.current?.value.causalRevision.presenceRevision ?? 0
        },
        eventId: input.outcome === 'applied' ? read.ingress.eventId : null,
        outboxIds: input.outboxIds,
        joinCode: null,
        joinCodeExpiresAtEpochMs: null,
        subscriptionOutcome: null,
        rejection: null
    };
}

function toRetentionEvent(
    read: GroupRetentionService.Read,
    group: Group,
    reason: GroupRetirementReason
): GroupEvent {
    return {
        ...read.ingress.command.groupRef,
        eventId: read.ingress.eventId,
        eventType: group.status === 'deleted'
            ? 'group-deleted'
            : group.status === 'archived'
            ? 'group-archived'
            : 'group-updated',
        snapshotVersion: group.snapshotVersion,
        causalRevision: {
            groupRevision: group.snapshotVersion,
            presenceRevision: read.authority.current?.value.causalRevision.presenceRevision ?? 0
        },
        occurredAtEpochMs: read.ingress.capturedAtEpochMs,
        actor: { kind: 'service', serviceId: read.ingress.serviceId },
        reason,
        traceId: read.traceId,
        requestId: read.ingress.command.requestId,
        payload: {}
    };
}

export function computeArchivePresenceFences(
    authority: GroupPresenceSummaryStoredRead,
    ref: GroupRef,
    now: number
): RuntimeStateGuardedBatchEffect[] {
    // Every observed presence revision and active principal admission must agree before archival can commit.
    const effects: RuntimeStateGuardedBatchEffect[] = authority.presenceSessions.map((stored) => ({
        effectId: `retention-presence:${ref.groupId}:${stored.value.sessionId}`,
        ...groupStateDeletePresenceDescriptor(stored.value, stored.entry.revision)
    }));
    const admissions = new Map(authority.admissions.map((stored) => [stored.value.principalId, stored]));
    const principals = authority.members.filter(({ value }) => value.status === 'active').map(({ value }) =>
        value.principalId
    ).toSorted();
    for (const principalId of principals) {
        const stored = admissions.get(principalId);
        const admission: GroupPresenceAdmission = {
            ...ref,
            principalId,
            admittedSessions: [],
            updatedAtEpochMs: Math.max(now, stored?.value.updatedAtEpochMs ?? 0)
        };
        effects.push({
            effectId: `retention-admission:${ref.groupId}:${principalId}`,
            ...(stored === undefined
                ? groupStateInsertPresenceAdmissionDescriptor(admission)
                : groupStateUpdatePresenceAdmissionDescriptor(admission, stored.entry.revision))
        });
    }
    return effects;
}

function computeRetirementDeletes(entries: readonly GroupRetirementEntry[]): RuntimeStateGuardedBatchEffect[] {
    return entries.map(({ namespace, entry }) => ({
        effectId: `retirement:${namespace}:${entry.key}`,
        operation: 'delete',
        namespace,
        key: entry.key,
        expectedRevision: entry.revision
    }));
}

function computeRetirementGuard(read: GroupRetentionService.Read, group: Group): RuntimeStateGuardedBatchUpdate {
    const stored = read.authority.group;
    if (stored === undefined || group.deleted === null) {
        throw new TypeError('Retirement requires observed group and deletion timestamp');
    }
    const retired: RetiredGroupIdentity = {
        ...read.ingress.command.groupRef,
        kind: 'retired-group',
        deletedAtEpochMs: group.deleted.atEpochMs,
        causalRevision: {
            groupRevision: group.snapshotVersion,
            presenceRevision: read.authority.current?.value.causalRevision.presenceRevision ?? 0
        },
        commandId: read.ingress.commandId,
        commandHash: read.ingress.commandHash
    };
    return {
        operation: 'update' as const,
        namespace: GROUPS_NAMESPACE,
        key: stored.entry.key,
        expectedRevision: stored.entry.revision,
        value: JSON.stringify(retired),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    };
}

function computeRetentionReceiptEffect(
    read: GroupRetentionService.Read,
    receipt: GroupMutationReceipt
): RuntimeStateGuardedBatchEffect {
    return {
        effectId: 'retention-receipt',
        ...groupStateInsertIdempotencyDescriptor({
            ref: read.ingress.command.groupRef,
            requestId: read.ingress.commandId,
            expireAtTimestamp: read.attemptAtEpochMs + read.publicationRetentionMs,
            record: {
                aggregateRef: read.ingress.command.groupRef,
                requestId: read.ingress.commandId,
                commandHash: read.ingress.commandHash,
                receipt
            }
        })
    };
}

function computeRetentionViewPublication(read: GroupRetentionService.Read, group: Group): ViewInvalidationPublication {
    const schedule = readGroupSessionSchedule(group.metadata);
    if (read.authority.group?.value.status === group.status || schedule === null) {
        return { outbox: [], provenance: [] };
    }
    if (read.sessionViewAudience === null) {
        throw new TypeError('Retired scheduled sessions require their captured audience');
    }
    return computeSessionViewNotices(group, Boolean(schedule.guestBooking), {
        principalIds: [
            group.ownerPrincipalId,
            ...read.sessionViewAudience.principalIds,
            ...read.authority.members.map(({ value }) => value.principalId)
        ],
        changeId: read.ingress.commandHash,
        createdAtEpochMs: read.attemptAtEpochMs,
        retentionMs: read.publicationRetentionMs,
        serviceId: read.ingress.serviceId,
        traceId: read.traceId
    });
}

function computeRetentionPresenceOutbox(
    read: GroupRetentionService.Read,
    event: GroupEvent
): readonly AppOutboxInsert[] {
    if (event.eventType === 'group-deleted') {
        return [];
    }
    const entry = computeGroupPresenceSummaryEntry(
        {
            effectKind: 'group-presence-summary',
            aggregateRef: read.ingress.command.groupRef,
            commandId: read.ingress.commandId,
            createdAtEpochMs: event.occurredAtEpochMs,
            expireAtEpochMs: read.attemptAtEpochMs + read.publicationRetentionMs,
            acceptedCausalRevision: event.causalRevision,
            event
        },
        read.ingress.serviceId,
        read.traceId
    );
    return [computeAppOutboxInsert(entry)];
}
