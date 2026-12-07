import type { ActorId, PrincipalId } from '../api/group-types.ts';
import { toRallarCrdtDocumentKey } from './crdt-document-key.ts';
import type {
    RallarCrdtAppendRejectionCode,
    RallarCrdtDocumentLifecycleState,
    RallarCrdtDocumentMetadata,
    RallarCrdtListUpdatesInput,
    RallarCrdtQuotaPolicy,
    RallarCrdtRetentionPolicy,
    RallarCrdtUpdateLogRepository,
    RallarCrdtUpdatePage
} from './crdt-durable-log.ts';
import type {
    RallarCrdtDocumentHealth,
    RallarCrdtDocumentScope,
    RallarCrdtDocumentRef,
    RallarCrdtOperationBatch,
    RallarCrdtSnapshotEnvelope,
    RallarCrdtValidationIssue,
    RallarCrdtValidationResult
} from './crdt-types.ts';
import type { RallarCrdtRolloutLabel } from './crdt-feature-policy.ts';
import type {
    RallarCrdtDebugBundle,
    RallarCrdtIntegrityReport,
    RallarCrdtBackupBundle,
    RallarCrdtRestoreResult,
    RallarCrdtDebugBundleExportOptions,
    RallarCrdtBackupBundleExportOptions,
    RallarCrdtRestoreBackupBundleOptions
} from './crdt-log-bundles.ts';

export * from './crdt-feature-policy.ts';
export * from './crdt-log-bundles.ts';
export * from './crdt-compaction.ts';
export * from './crdt-metrics.ts';

export type RallarCrdtConsistencyPhase = 'local-only' | 'topic-bridge' | 'durable-log' | 'production';

export type RallarCrdtHardeningErrorCategory =
    | 'retryable.transport'
    | 'retryable.server'
    | 'permanent.authorization'
    | 'permanent.schema'
    | 'permanent.validation'
    | 'permanent.quota'
    | 'blocked.dependency'
    | 'corrupt.local-state'
    | 'corrupt.server-state';

export interface RallarCrdtAdminDocumentStatus {
    readonly document: RallarCrdtDocumentRef;
    readonly documentKey: string;
    readonly lifecycle: RallarCrdtDocumentLifecycleState;
    readonly rollout: RallarCrdtRolloutLabel;
    readonly updateCount: number;
    readonly snapshotCount: number;
    readonly lastAppendSequence: number;
    readonly updatedAtEpochMs: number;
    readonly health?: RallarCrdtDocumentHealth;
    readonly retention?: RallarCrdtRetentionPolicy;
    readonly quota?: RallarCrdtQuotaPolicy;
    readonly quarantineReason?: string;
}

export interface RallarCrdtListDocumentsInput {
    readonly applicationId?: string;
    readonly workspaceId?: string;
    readonly scope?: RallarCrdtDocumentScope;
    readonly documentType?: string;
    readonly lifecycle?: RallarCrdtDocumentLifecycleState;
    readonly limit?: number;
    readonly cursor?: string;
}

export interface RallarCrdtDocumentAdminPage {
    readonly documents: readonly RallarCrdtAdminDocumentStatus[];
    readonly nextCursor?: string;
    readonly hasMore: boolean;
}

export type RallarCrdtAuditEventKind =
    | 'append'
    | 'reject'
    | 'export'
    | 'backup'
    | 'restore'
    | 'archive'
    | 'quarantine'
    | 'destroy'
    | 'erase'
    | 'redact'
    | 'rebuild'
    | 'compact';

export interface RallarCrdtAuditEvent {
    readonly kind: RallarCrdtAuditEventKind;
    readonly atEpochMs: number;
    readonly documentKey?: string;
    readonly actorId?: ActorId;
    readonly principalId?: PrincipalId;
    readonly reason?: string;
    readonly metadata?: Readonly<Record<string, string | number | boolean>>;
}

export interface RallarCrdtAuditSink {
    readonly record: (event: RallarCrdtAuditEvent) => void | Promise<void>;
}

export class InMemoryRallarCrdtAuditSink implements RallarCrdtAuditSink {
    private readonly recorded: RallarCrdtAuditEvent[] = [];

    public record(event: RallarCrdtAuditEvent): void {
        this.recorded.push(event);
    }

    public events(): readonly RallarCrdtAuditEvent[] {
        return [...this.recorded];
    }

    public count(kind: RallarCrdtAuditEventKind): number {
        return this.recorded.filter((event) => event.kind === kind).length;
    }
}

export interface RallarCrdtAdminReadRepository<
    TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch,
    TValue = RallarCrdtSnapshotEnvelope['value'],
> {
    listAfter(input: RallarCrdtListUpdatesInput): Promise<RallarCrdtUpdatePage<TPayload>>;
    readSnapshot(
        document: RallarCrdtDocumentRef
    ): Promise<RallarCrdtSnapshotEnvelope<TValue> | undefined>;
    readDocumentMetadata(
        document: RallarCrdtDocumentRef
    ): Promise<RallarCrdtDocumentMetadata | undefined>;
    listDocuments(input?: RallarCrdtListDocumentsInput): Promise<RallarCrdtDocumentAdminPage>;
    exportDebugBundle(
        document: RallarCrdtDocumentRef,
        options?: RallarCrdtDebugBundleExportOptions
    ): Promise<RallarCrdtDebugBundle<TPayload>>;
    exportBackupBundle(
        document: RallarCrdtDocumentRef,
        options?: RallarCrdtBackupBundleExportOptions
    ): Promise<RallarCrdtBackupBundle<TPayload> | undefined>;
    verifyIntegrity(document: RallarCrdtDocumentRef): Promise<RallarCrdtIntegrityReport>;
}

export interface RallarCrdtAdminLogRepository<
    TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch,
    TValue = RallarCrdtSnapshotEnvelope['value'],
> extends RallarCrdtUpdateLogRepository<TPayload, TValue> {
    listDocuments(input?: RallarCrdtListDocumentsInput): Promise<RallarCrdtDocumentAdminPage>;
    exportDebugBundle(
        document: RallarCrdtDocumentRef,
        options?: RallarCrdtDebugBundleExportOptions
    ): Promise<RallarCrdtDebugBundle<TPayload>>;
    exportBackupBundle(
        document: RallarCrdtDocumentRef,
        options?: RallarCrdtBackupBundleExportOptions
    ): Promise<RallarCrdtBackupBundle<TPayload> | undefined>;
    restoreBackupBundle(
        bundle: RallarCrdtBackupBundle<TPayload>,
        options?: RallarCrdtRestoreBackupBundleOptions
    ): Promise<RallarCrdtRestoreResult>;
    verifyIntegrity(document: RallarCrdtDocumentRef): Promise<RallarCrdtIntegrityReport>;
    rebuildProjection(
        document: RallarCrdtDocumentRef,
        projectionId?: string
    ): Promise<RallarCrdtIntegrityReport>;
}

export interface RallarCrdtSpatialMetadata {
    readonly coordinateFrameId: string;
    readonly coordinateFrameVersion: string;
    readonly anchorRef?: string;
    readonly calibrationVersion?: string;
    readonly source?: string;
    readonly transformProvenance?: string;
    readonly confidence?: number;
    readonly accuracyMeters?: number;
}

export interface RallarCrdtDomainFollowUpPlan {
    readonly kind: 'sequence-text' | 'document-encryption' | 'ar-spatial';
    readonly required: boolean;
    readonly reason: string;
    readonly candidateDocumentTypes?: readonly string[];
    readonly blockedBy?: readonly string[];
}

export interface RallarCrdtRetentionStatus {
    readonly state: 'ok' | 'retention-due' | 'expired';
    readonly dueAtEpochMs?: number;
    readonly reason?: string;
}

export interface RallarCrdtErasureRequest {
    readonly document: RallarCrdtDocumentRef;
    readonly requestedAtEpochMs: number;
    readonly requestedBy: PrincipalId;
    readonly reason: string;
    readonly mode: 'destroy-document' | 'redact-payloads';
}

export interface RallarCrdtEncryptionMetadata {
    readonly enabled: boolean;
    readonly algorithm?: string;
    readonly keyId?: string;
    readonly payloadEncrypted?: boolean;
    readonly snapshotEncrypted?: boolean;
    readonly visibleMetadataFields?: readonly string[];
}

export interface RallarCrdtScheduledHealthStatus {
    readonly documentKey: string;
    readonly lifecycle: RallarCrdtDocumentLifecycleState;
    readonly updateCount: number;
    readonly snapshotCount: number;
    readonly retention: RallarCrdtRetentionStatus;
    readonly staleSnapshot: boolean;
    readonly alert: 'clean' | 'warn' | 'critical';
}

export interface RallarCrdtScheduledHealthSummary {
    readonly checkedAtEpochMs: number;
    readonly total: number;
    readonly unhealthy: number;
    readonly quarantined: number;
    readonly retentionDue: number;
    readonly expired: number;
    readonly staleSnapshots: number;
    readonly documents: readonly RallarCrdtScheduledHealthStatus[];
}

export interface CreateRallarCrdtAdminDocumentStatusInput {
    readonly metadata: RallarCrdtDocumentMetadata;
    readonly rollout?: RallarCrdtRolloutLabel;
    readonly health?: RallarCrdtDocumentHealth;
    readonly quarantineReason?: string;
}

export function createRallarCrdtAdminDocumentStatus(
    input: CreateRallarCrdtAdminDocumentStatusInput
): RallarCrdtAdminDocumentStatus {
    return {
        document: input.metadata.document,
        documentKey: input.metadata.documentKey,
        lifecycle: input.metadata.lifecycle,
        rollout: input.rollout ?? 'production',
        updateCount: input.metadata.updateCount,
        snapshotCount: input.metadata.snapshotCount,
        lastAppendSequence: input.metadata.lastAppendSequence,
        updatedAtEpochMs: input.metadata.updatedAtEpochMs,
        health: input.health,
        ...(input.metadata.retention === null ? {} : { retention: input.metadata.retention }),
        ...(input.metadata.quota === null ? {} : { quota: input.metadata.quota }),
        quarantineReason: input.quarantineReason
    };
}

export function evaluateRallarCrdtRetentionStatus(
    metadata: RallarCrdtDocumentMetadata,
    nowEpochMs: number
): RallarCrdtRetentionStatus {
    const policy = metadata.retention;
    if (!policy || policy.mode === 'retain' || policy.ttlMs === undefined) {
        return {
            state: 'ok'
        };
    }

    const dueAtEpochMs = metadata.updatedAtEpochMs + policy.ttlMs;
    if (nowEpochMs < dueAtEpochMs) {
        return {
            state: 'ok',
            dueAtEpochMs,
            reason: policy.reason
        };
    }

    return {
        state: policy.mode === 'delete-after' ? 'expired' : 'retention-due',
        dueAtEpochMs,
        reason: policy.reason
    };
}

export function createRallarCrdtErasureAuditEvent(
    request: RallarCrdtErasureRequest
): RallarCrdtAuditEvent {
    return {
        kind: request.mode === 'destroy-document' ? 'erase' : 'redact',
        atEpochMs: request.requestedAtEpochMs,
        documentKey: toRallarCrdtDocumentKey(request.document),
        principalId: request.requestedBy,
        reason: request.reason,
        metadata: {
            mode: request.mode
        }
    };
}

export interface SummarizeRallarCrdtScheduledHealthInput {
    readonly documents: readonly RallarCrdtDocumentMetadata[];
    readonly nowEpochMs: number;
    readonly staleSnapshotAfterMs?: number;
}

export function summarizeRallarCrdtScheduledHealth(
    input: SummarizeRallarCrdtScheduledHealthInput
): RallarCrdtScheduledHealthSummary {
    const staleSnapshotAfterMs = input.staleSnapshotAfterMs ?? 24 * 60 * 60 * 1_000;
    const documents = input.documents.map((metadata) => {
        const retention = evaluateRallarCrdtRetentionStatus(metadata, input.nowEpochMs);
        const staleSnapshot = metadata.updateCount > 0 &&
            metadata.snapshotCount === 0 &&
            input.nowEpochMs - metadata.updatedAtEpochMs >= staleSnapshotAfterMs;
        const alert: RallarCrdtScheduledHealthStatus['alert'] = metadata.lifecycle === 'quarantined' ||
                metadata.lifecycle === 'destroyed' ||
                retention.state === 'expired'
            ? 'critical'
            : staleSnapshot || retention.state === 'retention-due'
            ? 'warn'
            : 'clean';

        return {
            documentKey: metadata.documentKey,
            lifecycle: metadata.lifecycle,
            updateCount: metadata.updateCount,
            snapshotCount: metadata.snapshotCount,
            retention,
            staleSnapshot,
            alert
        };
    });

    return {
        checkedAtEpochMs: input.nowEpochMs,
        total: documents.length,
        unhealthy: documents.filter((document) => document.alert !== 'clean').length,
        quarantined: documents.filter((document) => document.lifecycle === 'quarantined').length,
        retentionDue: documents.filter((document) => document.retention.state === 'retention-due')
            .length,
        expired: documents.filter((document) => document.retention.state === 'expired').length,
        staleSnapshots: documents.filter((document) => document.staleSnapshot).length,
        documents
    };
}

export function validateRallarCrdtEncryptionMetadata(
    metadata: RallarCrdtEncryptionMetadata,
    path = '$'
): RallarCrdtValidationResult {
    const issues: RallarCrdtValidationIssue[] = [];
    if (!metadata.enabled) {
        return {
            valid: true,
            issues
        };
    }

    requireNonEmpty(metadata.algorithm, `${path}.algorithm`, issues);
    requireNonEmpty(metadata.keyId, `${path}.keyId`, issues);
    if (!metadata.payloadEncrypted && !metadata.snapshotEncrypted) {
        issues.push({
            path,
            code: 'missing-encrypted-surface',
            message: 'Encrypted CRDT metadata must mark payloads, snapshots, or both as encrypted.'
        });
    }

    return {
        valid: issues.length === 0,
        issues
    };
}

export function validateRallarCrdtSpatialMetadata(
    metadata: Partial<RallarCrdtSpatialMetadata>,
    path = '$'
): RallarCrdtValidationResult {
    const issues: RallarCrdtValidationIssue[] = [];
    requireNonEmpty(metadata.coordinateFrameId, `${path}.coordinateFrameId`, issues);
    requireNonEmpty(metadata.coordinateFrameVersion, `${path}.coordinateFrameVersion`, issues);

    if (
        metadata.confidence !== undefined &&
        (!Number.isFinite(metadata.confidence) || metadata.confidence < 0 || metadata.confidence > 1)
    ) {
        issues.push({
            path: `${path}.confidence`,
            code: 'invalid-confidence',
            message: 'Spatial CRDT confidence must be between 0 and 1.'
        });
    }
    if (
        metadata.accuracyMeters !== undefined &&
        (!Number.isFinite(metadata.accuracyMeters) || metadata.accuracyMeters < 0)
    ) {
        issues.push({
            path: `${path}.accuracyMeters`,
            code: 'invalid-accuracy',
            message: 'Spatial CRDT accuracy must be a non-negative number.'
        });
    }

    return {
        valid: issues.length === 0,
        issues
    };
}

export function toRallarCrdtAppendRejectionCategory(
    code: RallarCrdtAppendRejectionCode
): RallarCrdtHardeningErrorCategory {
    switch (code) {
        case 'storage-failed':
        case 'rate-limited':
            return 'retryable.server';
        case 'authorization-denied':
            return 'permanent.authorization';
        case 'quota-exceeded':
        case 'update-too-large':
            return 'permanent.quota';
        case 'invalid-update':
        case 'schema-version-not-allowed':
        case 'duplicate-hash-mismatch':
            return 'permanent.validation';
        case 'document-archived':
        case 'document-destroyed':
        case 'document-quarantined':
        case 'feature-disabled':
            return 'permanent.authorization';
    }
}

export function toRallarCrdtDocumentKeyCursor(documentKey: string): string {
    return `key:${encodeURIComponent(documentKey)}`;
}

export function fromRallarCrdtDocumentKeyCursor(cursor: string | undefined): string | undefined {
    return cursor?.startsWith('key:') ? decodeURIComponent(cursor.slice(4)) : undefined;
}

function requireNonEmpty(
    value: string | undefined,
    path: string,
    issues: RallarCrdtValidationIssue[]
): void {
    if (typeof value !== 'string' || value.trim().length === 0) {
        issues.push({
            path,
            code: 'invalid-non-empty-string',
            message: 'Spatial CRDT metadata field must be a non-empty string.'
        });
    }
}
