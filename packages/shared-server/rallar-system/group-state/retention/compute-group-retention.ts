import { GROUP_RETENTION_METADATA_KEY, readGroupRetentionState } from '@shared/api/group-retention.ts';
import type { AuditStamp, Group } from '@shared/api/group-types.ts';
import { computeRuntimeStateConditionalWrite } from '../../../runtime-state/compute-runtime-state-conditional-write.ts';
import type { RuntimeStateEntry } from '../../../runtime-state/runtime-state-repository.ts';
import { groupStateUpdateGroupDescriptor } from '../persistence/aggregate/group-aggregate-write-descriptors.ts';
import { isGroupPurgeDue } from '../policy/group-lifecycle-policy.ts';
import { computeEmptyGroupLifetime, type GroupRetentionObservation } from './compute-empty-group-lifetime.ts';
import {
    computeGroupRetentionWrite,
    toGroupRetentionReceipt,
    type GroupRetirementReason
} from './compute-group-retention-write.ts';
import { GROUP_DOCUMENT_PAGE_SIZE } from './group-document-page-size.ts';
import type { GroupRetentionService } from './group-retention-service.ts';
import { isGroupRetirementDue } from './is-group-retirement-due.ts';

const RETENTION_REASON = 'temporary-room-retention';

export function computeGroupRetention(read: GroupRetentionService.Read): GroupRetentionService.Computed {
    if (read.idempotency !== null) {
        return { outcome: 'replay', receipt: read.idempotency.receipt };
    }
    const stored = read.authority.group;
    if (stored === undefined) {
        return { outcome: 'absent', receipt: null };
    }
    const group = stored.value;
    if (isGroupRetirementDue(group, read.attemptAtEpochMs)) {
        return computeGroupRetirement(read, stored.entry, group);
    }
    const policy = readGroupRetentionState(group.metadata);
    if (policy === null || group.status !== 'active') {
        return noChange(read, group);
    }
    const lifetime = computeEmptyGroupLifetime(read.authority, policy, read.attemptAtEpochMs);
    if (lifetime !== 'expired') {
        return lifetime.atEpochMs === group.emptySinceEpochMs &&
                policy.emptyPresenceFingerprint === lifetime.fingerprint
            ? noChange(read, group)
            : computeGroupRetentionWrite(read, updateObservation(read, group, lifetime), RETENTION_REASON);
    }
    const audit = retentionAudit(read, RETENTION_REASON);
    return computeGroupRetentionWrite(read, {
        ...group,
        status: 'archived',
        archived: audit,
        deleted: null,
        snapshotVersion: group.snapshotVersion + 1,
        metadataVersion: group.metadataVersion + 1,
        updated: audit
    }, RETENTION_REASON);
}

function computeGroupRetirement(
    read: GroupRetentionService.Read,
    entry: RuntimeStateEntry,
    group: Group
): GroupRetentionService.Computed {
    if (read.documents.length > GROUP_DOCUMENT_PAGE_SIZE) {
        return {
            outcome: 'document-page',
            groupGuard: computeRuntimeStateConditionalWrite(groupStateUpdateGroupDescriptor(group, entry.revision)),
            receipt: toGroupRetentionReceipt(read, { group, outcome: 'no-op', outboxIds: [] }),
            documents: read.documents.slice(0, GROUP_DOCUMENT_PAGE_SIZE)
        };
    }
    const reason = isGroupPurgeDue({ group, nowEpochMs: read.attemptAtEpochMs }) ? 'room-purge-time' : RETENTION_REASON;
    const audit = retentionAudit(read, reason);
    return computeGroupRetentionWrite(read, {
        ...group,
        status: 'deleted',
        deleted: group.status === 'deleted' ? group.deleted : audit,
        snapshotVersion: group.snapshotVersion + 1,
        updated: audit
    }, reason);
}

function noChange(read: GroupRetentionService.Read, group: Group): GroupRetentionService.Computed {
    return { outcome: 'no-op', receipt: toGroupRetentionReceipt(read, { group, outcome: 'no-op', outboxIds: [] }) };
}

function updateObservation(
    read: GroupRetentionService.Read,
    group: Group,
    observation: GroupRetentionObservation
): Group {
    const policy = readGroupRetentionState(group.metadata);
    if (policy === null) {
        throw new TypeError('Retention observation requires temporary policy');
    }
    return {
        ...group,
        emptySinceEpochMs: observation.atEpochMs,
        metadata: {
            ...group.metadata,
            [GROUP_RETENTION_METADATA_KEY]: { ...policy, emptyPresenceFingerprint: observation.fingerprint }
        },
        snapshotVersion: group.snapshotVersion + 1,
        metadataVersion: group.metadataVersion + 1,
        updated: retentionAudit(read, RETENTION_REASON)
    };
}

function retentionAudit(read: GroupRetentionService.Read, reason: GroupRetirementReason): AuditStamp {
    return {
        atEpochMs: read.attemptAtEpochMs,
        actor: { kind: 'service', serviceId: read.ingress.serviceId },
        reason,
        traceId: read.traceId,
        requestId: read.ingress.command.requestId
    };
}
