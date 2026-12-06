import type { CrdtAppendPolicy, CrdtAppendProjectionRead, CrdtAppendProjectionWrite } from './crdt-append-policy.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import type {
    RallarCrdtAppendResult,
    RallarCrdtAuditEvent,
    RallarCrdtAuthorizationScope,
    RallarCrdtDebugBundle,
    RallarCrdtDocumentLifecycleState,
    RallarCrdtDocumentMetadata,
    RallarCrdtDocumentRef,
    RallarCrdtDurableUpdateRecord,
    RallarCrdtErasureRequest,
    RallarCrdtFeatureDecision,
    RallarCrdtIntegrityReport,
    RallarCrdtQuotaPolicy,
    RallarCrdtRetentionPolicy,
    RallarCrdtSnapshotEnvelope,
    RallarCrdtTrustedAppendMetadata,
    RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import { AppInboxType } from '../../app-inbox/app-inbox-contracts.ts';
import type { AppOutboxInsert } from '../../app-outbox/app-outbox-insert.ts';

export const CRDT_MUTATION_INBOX_TYPES = [
    AppInboxType.CRDT_UPDATE_APPEND,
    AppInboxType.CRDT_PROJECTION_REBUILD,
    AppInboxType.CRDT_SNAPSHOT_COMPACT,
    AppInboxType.CRDT_LIFECYCLE_UPDATE,
    AppInboxType.CRDT_ERASE
] as const;

export interface CrdtMutationActor {
    readonly actorId: string;
    readonly principalId: string;
    readonly sessionId: string;
    readonly serverId: string;
}

export interface CrdtMutationResponseAudience {
    readonly kind: 'room' | 'principal' | 'app' | 'admin';
    readonly senderSessionId: string;
    readonly topicId: string;
    readonly contextId: string;
}

export type CrdtCanonicalSnapshotEnvelope =
    & Omit<RallarCrdtSnapshotEnvelope, 'metadata'>
    & Readonly<{
        metadata: RallarCrdtSnapshotEnvelope['metadata'] & Readonly<{ reason: string; }>;
    }>;

interface CrdtMutationCommandBase {
    readonly version: 1;
    readonly commandId: string;
    readonly deliveryId: string;
    readonly commandHash: string;
    readonly actor: CrdtMutationActor;
    readonly capturedAtEpochMs: number;
    readonly expireAtEpochMs: number;
    readonly document: RallarCrdtDocumentRef;
    readonly documentKey: string;
    readonly responseAudience: CrdtMutationResponseAudience;
}

export interface CrdtAppendCommand extends CrdtMutationCommandBase {
    readonly operation: 'append';
    readonly update: RallarCrdtUpdateEnvelope;
    readonly authorizationScope: RallarCrdtAuthorizationScope;
}

export interface CrdtProjectionRebuildCommand extends CrdtMutationCommandBase {
    readonly operation: 'rebuild-projection';
    readonly projectionId: string;
}

export interface CrdtSnapshotCompactCommand extends CrdtMutationCommandBase {
    readonly operation: 'compact';
    readonly snapshotId: string;
    readonly snapshot: CrdtCanonicalSnapshotEnvelope | null;
    readonly reason: string;
}

export interface CrdtLifecycleCommand extends CrdtMutationCommandBase {
    readonly operation: 'lifecycle';
    readonly lifecycle: RallarCrdtDocumentLifecycleState;
    readonly retentionAction: CrdtLifecycleFieldAction<RallarCrdtRetentionPolicy>;
    readonly quotaAction: CrdtLifecycleFieldAction<RallarCrdtQuotaPolicy>;
    readonly projectionIdsAction: CrdtLifecycleFieldAction<readonly string[]>;
}

export type CrdtLifecycleFieldAction<T> =
    | Readonly<{ kind: 'preserve'; }>
    | Readonly<{ kind: 'clear'; }>
    | Readonly<{ kind: 'set'; value: T; }>;

export interface CrdtEraseCommand extends CrdtMutationCommandBase {
    readonly operation: 'erase';
    readonly mode: 'destroy-document' | 'redact-payloads';
    readonly reason: string;
}

export type CrdtMutationCommand =
    | CrdtAppendCommand
    | CrdtProjectionRebuildCommand
    | CrdtSnapshotCompactCommand
    | CrdtLifecycleCommand
    | CrdtEraseCommand;

type CreateCrdtMutationCommandVariant<T> =
    & Omit<T, 'version' | 'commandHash' | 'documentKey' | 'deliveryId'>
    & Readonly<{ deliveryId?: string; }>;

type CreateCrdtSnapshotCompactCommandInput =
    & Omit<CreateCrdtMutationCommandVariant<CrdtSnapshotCompactCommand>, 'snapshot'>
    & Readonly<{ snapshot: RallarCrdtSnapshotEnvelope | null; }>;

export type CreateCrdtMutationCommandInput =
    | CreateCrdtMutationCommandVariant<CrdtAppendCommand>
    | CreateCrdtMutationCommandVariant<CrdtProjectionRebuildCommand>
    | CreateCrdtSnapshotCompactCommandInput
    | CreateCrdtMutationCommandVariant<CrdtLifecycleCommand>
    | CreateCrdtMutationCommandVariant<CrdtEraseCommand>;

export interface CrdtAppendAuthorityGuard {
    readonly slotsJson: string;
    readonly validUntilEpochMs: number;
}

export interface CrdtMutationRead {
    readonly projection?: CrdtAppendProjectionRead;
    readonly appendGuard?: CrdtAppendAuthorityGuard;
    readonly document: RallarCrdtDocumentMetadata | null;
    readonly existingUpdate: RallarCrdtUpdateEnvelope | null;
    readonly existingAppend: RallarCrdtTrustedAppendMetadata | null;
    readonly records: readonly RallarCrdtDurableUpdateRecord[];
    readonly snapshot: RallarCrdtSnapshotEnvelope | null;
    readonly authorized: boolean;
    readonly authorizationCode: string;
    readonly publicationAuthority: CrdtMutationPublicationAuthority | null;
    readonly featureDecision: RallarCrdtFeatureDecision;
    readonly actorUpdatesInWindow: number;
    readonly storedSnapshotBytes: number;
}

export interface CrdtMutationPublicationAuthority {
    readonly recipientScope: StateScope;
    readonly admittedAudience: readonly string[];
}

export interface CrdtMutationAuthorityDecision {
    readonly appendGuard?: CrdtAppendAuthorityGuard;
    readonly allowed: boolean;
    readonly code: string;
    readonly publicationAuthority: CrdtMutationPublicationAuthority | null;
}

export interface CrdtMutationAttemptFacts {
    readonly command: CrdtMutationCommand;
    readonly read: CrdtMutationRead;
    readonly traceId: string;
}

interface CrdtDocumentWriteValues {
    readonly documentKey: string;
    readonly applicationId: string;
    readonly workspaceId: string | undefined;
    readonly scope: string;
    readonly documentType: string;
    readonly documentId: string;
    readonly documentRefJson: string;
    readonly documentRevision: number;
    readonly lifecycle: RallarCrdtDocumentLifecycleState;
    readonly createdAt: Date;
    readonly updatedAt: Date;
    readonly archivedAt: Date | null;
    readonly destroyedAt: Date | null;
    readonly lastAppendSequence: number;
    readonly updateCount: number;
    readonly snapshotCount: number;
    readonly storedUpdateBytes: number;
    readonly retentionJson: string | null;
    readonly quotaJson: string | null;
    readonly projectionIdsJson: string;
}

export type CrdtDocumentWrite =
    | CrdtDocumentWriteValues & Readonly<{ operation: 'insert'; }>
    | CrdtDocumentWriteValues
        & Readonly<{
            operation: 'update';
            expectedRevision: number;
            expectedLifecycle: RallarCrdtDocumentLifecycleState;
            expectedAppendSequence: number;
        }>;

export interface CrdtUpdateWrite {
    readonly documentKey: string;
    readonly appendSequence: number;
    readonly updateId: string;
    readonly updateEnvelopeJson: string;
    readonly acceptedUpdateHash: string;
    readonly actorId: string;
    readonly principalId: string;
    readonly sessionId: string;
    readonly serverId: string;
    readonly authorizationScope: RallarCrdtAuthorizationScope;
    readonly acceptedAt: Date;
}

export interface CrdtSnapshotWrite {
    readonly documentKey: string;
    readonly snapshotId: string;
    readonly appendSequence: number;
    readonly snapshotEnvelopeJson: string;
    readonly createdAt: Date;
    readonly reason: string;
}

interface CrdtMutationComputedBase {
    readonly command: CrdtMutationCommand;
    readonly read: CrdtMutationRead;
    readonly operation: CrdtMutationCommand['operation'];
    readonly commandId: string;
    readonly commandHash: string;
    readonly documentKey: string;
    readonly expectedDocumentRevision: number | 'absent';
    readonly expectedDocumentLifecycle: RallarCrdtDocumentLifecycleState | 'absent';
    readonly expectedAppendSequence: number | 'absent';
    readonly document: RallarCrdtDocumentMetadata | null;
    readonly update: RallarCrdtUpdateEnvelope | null;
    readonly append: RallarCrdtTrustedAppendMetadata | null;
    readonly snapshot: CrdtCanonicalSnapshotEnvelope | null;
    readonly outboxWrites: readonly AppOutboxInsert[];
    readonly result: CrdtMutationResult;
}

export interface CrdtMutationComputedWrite extends CrdtMutationComputedBase {
    readonly projectionWrite?: CrdtAppendProjectionWrite;
    readonly projectionErase?: Readonly<{ documentKey: string; claimStart: string; claimEnd: string }>;
    readonly outcome: 'write';
    readonly document: RallarCrdtDocumentMetadata;
    readonly documentWrite: CrdtDocumentWrite;
    readonly updateWrite: CrdtUpdateWrite | null;
    readonly snapshotWrite: CrdtSnapshotWrite | null;
}

export interface CrdtMutationComputedReplay extends CrdtMutationComputedBase {
    readonly outcome: 'replay';
}

export interface CrdtMutationComputedRejected extends CrdtMutationComputedBase {
    readonly outcome: 'rejected';
    readonly code: string;
}
export type CrdtMutationComputed =
    | CrdtMutationComputedWrite
    | CrdtMutationComputedReplay
    | CrdtMutationComputedRejected;

export interface ValidateCrdtMutationInput extends CrdtMutationAttemptFacts {
    readonly appendPolicy?: CrdtAppendPolicy;
    readonly serviceId: string;
    readonly computed: CrdtMutationComputed;
}

export interface CrdtMutationValidationIssue {
    readonly code: string;
    readonly message: string;
}

interface CrdtAcceptedMutationResultBase<TOperation extends CrdtMutationCommand['operation']> {
    readonly version: 1;
    readonly operation: TOperation;
    readonly status: 'accepted';
    readonly commandId: string;
    readonly documentKey: string;
    readonly documentRevision: number;
    readonly appendSequence: number;
    readonly code: null;
}

interface CrdtReplayMutationResultBase<TOperation extends CrdtMutationCommand['operation']> {
    readonly version: 1;
    readonly operation: TOperation;
    readonly status: 'replay';
    readonly commandId: string;
    readonly documentKey: string;
    readonly documentRevision: number;
    readonly appendSequence: number;
    readonly code: null;
}

interface CrdtRejectedMutationResultBase<TOperation extends CrdtMutationCommand['operation']> {
    readonly version: 1;
    readonly operation: TOperation;
    readonly status: 'rejected';
    readonly commandId: string;
    readonly documentKey: string;
    readonly documentRevision: number | null;
    readonly appendSequence: null;
    readonly code: string;
}

export type CrdtAppendMutationResult =
    | (
        & CrdtAcceptedMutationResultBase<'append'>
        & Readonly<{
            operation: 'append';
            appendResult: Extract<RallarCrdtAppendResult, { status: 'accepted'; }>;
        }>
    )
    | (
        & CrdtReplayMutationResultBase<'append'>
        & Readonly<{
            appendResult: Extract<RallarCrdtAppendResult, { status: 'duplicate'; }>;
        }>
    )
    | (
        & CrdtRejectedMutationResultBase<'append'>
        & Readonly<{
            appendResult: Extract<RallarCrdtAppendResult, { status: 'rejected'; }>;
        }>
    );

export type CrdtCompactMutationResult =
    | (
        & CrdtAcceptedMutationResultBase<'compact'>
        & Readonly<{
            snapshot: CrdtCanonicalSnapshotEnvelope;
            metadata: RallarCrdtDocumentMetadata;
        }>
    )
    | (
        & CrdtRejectedMutationResultBase<'compact'>
        & Readonly<{
            snapshot: null;
            metadata: null;
        }>
    );

export type CrdtLifecycleMutationResult =
    | (
        & CrdtAcceptedMutationResultBase<'lifecycle'>
        & Readonly<{
            metadata: RallarCrdtDocumentMetadata;
        }>
    )
    | (
        & CrdtRejectedMutationResultBase<'lifecycle'>
        & Readonly<{
            metadata: null;
        }>
    );

export type CrdtRebuildMutationResult =
    | (
        & CrdtAcceptedMutationResultBase<'rebuild-projection'>
        & Readonly<{
            integrity: RallarCrdtIntegrityReport;
            metadata: RallarCrdtDocumentMetadata;
        }>
    )
    | (
        & CrdtRejectedMutationResultBase<'rebuild-projection'>
        & Readonly<{
            integrity: null;
            metadata: null;
        }>
    );

export type CrdtEraseMutationResult =
    | (
        & CrdtAcceptedMutationResultBase<'erase'>
        & Readonly<{
            request: RallarCrdtErasureRequest;
            auditEvent: RallarCrdtAuditEvent;
            metadata: RallarCrdtDocumentMetadata;
            redactedBundle: RallarCrdtDebugBundle | null;
        }>
    )
    | (
        & CrdtRejectedMutationResultBase<'erase'>
        & Readonly<{
            request: null;
            auditEvent: null;
            metadata: null;
            redactedBundle: null;
        }>
    );

export type CrdtMutationResult =
    | CrdtAppendMutationResult
    | CrdtCompactMutationResult
    | CrdtLifecycleMutationResult
    | CrdtRebuildMutationResult
    | CrdtEraseMutationResult;

export interface CrdtAdminCompactResult {
    readonly document: RallarCrdtDocumentRef;
    readonly documentKey: string;
    readonly appendSequence: number;
    readonly snapshot: CrdtCanonicalSnapshotEnvelope;
}

export type CrdtAdminEraseResult =
    | Readonly<{
        request: RallarCrdtErasureRequest;
        auditEvent: RallarCrdtAuditEvent;
        metadata: RallarCrdtDocumentMetadata;
    }>
    | Readonly<{
        request: RallarCrdtErasureRequest;
        auditEvent: RallarCrdtAuditEvent;
        redactedBundle: RallarCrdtDebugBundle;
    }>;

export interface CrdtMutationRepository {
    readonly readMutation: (command: CrdtMutationCommand) => Promise<CrdtMutationRead>;
}

export class CrdtMutationConflictError extends Error {
    readonly code = 'crdt-mutation-write-conflict';
    readonly status = 503;

    readonly documentKey: string;

    constructor(documentKey: string) {
        super(`CRDT document predecessor changed: ${documentKey}`);
        this.documentKey = documentKey;
        this.name = 'CrdtMutationConflictError';
    }
}
