import type { RoomDocumentWriteOptions } from '@shared/crdt/room-guest-document.ts';
import type { RallarCrdtMessageTransport } from '@shared-web/browser/crdt/browser-crdt-transport.ts';
import type { RallarDataFacade, RallarUnsubscribe } from '@shared-web/browser/rallar-data.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import type {
    RallarCrdtCatchUpRequestEnvelope,
    RallarCrdtCatchUpResponseEnvelope,
    RallarCrdtDependencyBlockedUpdate,
    RallarCrdtDocumentHealth,
    RallarCrdtDocumentRef,
    RallarCrdtDocumentTypePolicy,
    RallarCrdtEncryptionKeyring,
    RallarCrdtFailedPendingUpdate,
    RallarCrdtJsonValue,
    RallarCrdtMetricsSink,
    RallarCrdtOperation,
    RallarCrdtOperationBatch,
    RallarCrdtPath,
    RallarCrdtSnapshotEnvelope,
    RallarCrdtSyncOptions,
    RallarCrdtSyncResult,
    RallarCrdtTransportStrategy,
    RallarCrdtUpdateEnvelope,
    RallarCrdtValidationOptions
} from '@shared/crdt/mod.ts';
import type { Either } from '@shared/resilience/Either.ts';

export type RallarCrdtSnapshotListener<TValue> = (
    snapshot: RallarCrdtSnapshotEnvelope<TValue>
) => void | Promise<void>;

export type RallarCrdtOpenScope =
    | Readonly<{ kind: 'app'; }>
    | Readonly<{ kind: 'principal'; principalId: string; }>
    | Readonly<{ kind: 'room'; roomRef: GroupRef; }>
    | Readonly<{ kind: 'custom'; customScope: string; }>;

export type RallarCrdtOpenOptions<
    TValue = RallarCrdtJsonValue,
    TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch,
> = Readonly<{
    applicationId?: string;
    workspaceId?: string;
    documentId?: string;
    documentType?: string;
    scope?: RallarCrdtOpenScope;
    transport?: RallarCrdtTransportStrategy;
    persist?: boolean;
    tabSync?: boolean;
    dbName?: string;
    replicaId?: string;
    actorId?: string;
    sessionId?: string;
    schemaVersion?: number;
    initialValue?: TValue;
    policies?: readonly RallarCrdtDocumentTypePolicy[];
    metrics?: RallarCrdtMetricsSink;
    encryption?: RallarCrdtEncryptionKeyring;
    validation?: RallarCrdtValidationOptions;
    durableCatchUp?: RallarCrdtHttpCatchUpClient<TPayload>;
}>;

export type RallarCrdtFacadeDefaults = Readonly<{
    applicationId?: string;
    workspaceId?: string;
    room?: Readonly<{
        roomRef?: GroupRef;
        roomId?: string;
    }>;
}>;

export type RallarCrdtFacadeOptions = Readonly<{
    data: RallarDataFacade;
    readDefaults?: () => RallarCrdtFacadeDefaults | undefined;
    readTransport?: () => RallarCrdtMessageTransport | undefined;
    /**
     * The topic policy the page read at its last connect, kept through a disconnect and a logout, whose update topic may
     * declare a payload limit; none before the page has read one.
     */
    readWsTopicPolicy: () => RallarServerWsTopicPolicy | undefined;
    /** The page's own message payload limit, which binds every send. */
    readMessageMaxPayloadBytes: () => number;
    readDurableCatchUp?: () => RallarCrdtHttpCatchUpClient | undefined;
    now?: () => number;
    createReplicaId?: () => string;
}>;

export type RallarCrdtHttpCatchUpClient<TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch> = (
    request: RallarCrdtCatchUpRequestEnvelope
) => Promise<RallarCrdtCatchUpResponseEnvelope>;

/**
 * The page refused one local edit before applying it: its update envelope, after encryption, is over the smaller of
 * the update topic's payload limit (its declared limit, else the WS server's advertised limit when the server carries
 * the topic) and the page's own message payload limit, both counted in UTF-8 bytes of the payload the page would
 * send. The edit never entered the document: nothing is pending, listed failed, stored, or sent.
 */
export interface RallarCrdtUpdateRefusal {
    readonly kind: 'refused';
    readonly reason: 'oversized';
    readonly payloadBytes: number;
    readonly maxPayloadBytes: number;
}

/**
 * Each mutation method answers `Right` with the update envelope when the edit was applied, also when its send was
 * deferred, failed on a carrier for a reason that can pass, or was refused later; such an update is pending and is
 * listed in `failedPendingUpdates()` once a send fails for good. `Left` means the edit was not applied. The call
 * rejects when the edit cannot be built, protected or applied, and nothing of it is kept; it also rejects when the
 * document's own local store, the tab broadcast or a metrics sink fails after the edit was applied, and then the edit
 * is applied, pending and listed failed as retryable, so the caller must not make it again.
 */
export type RallarCrdtDocument<TValue, TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch> = Readonly<
    {
        ref: RallarCrdtDocumentRef;
        read(): TValue;
        subscribe(listener: RallarCrdtSnapshotListener<TValue>): RallarUnsubscribe;
        applyLocal(
            payload: TPayload, options?: RoomDocumentWriteOptions
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload> & RoomDocumentWriteOptions>>;
        sequenceInsert(
            input: RallarCrdtSequenceInsertInput,
            options?: RallarCrdtSequenceMutationOptions
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>>;
        sequenceMove(
            input: RallarCrdtSequenceMoveInput,
            options?: RallarCrdtSequenceMutationOptions
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>>;
        sequenceDelete(
            input: RallarCrdtSequenceDeleteInput,
            options?: RallarCrdtSequenceMutationOptions
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>>;
        counterAdd(
            input: RallarCrdtCounterAddInput,
            options?: RallarCrdtNumericMutationOptions
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>>;
        counterIncrement(
            path: RallarCrdtPath,
            options?: RallarCrdtNumericMutationOptions
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>>;
        counterDecrement(
            path: RallarCrdtPath,
            options?: RallarCrdtNumericMutationOptions
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>>;
        numberMin(
            input: RallarCrdtNumberMergeInput,
            options?: RallarCrdtNumericMutationOptions
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>>;
        numberMax(
            input: RallarCrdtNumberMergeInput,
            options?: RallarCrdtNumericMutationOptions
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>>;
        operationGroupUpdateIds(operationGroupId: string): readonly string[];
        undoOperationGroup(
            input: RallarCrdtUndoRedoGroupInput
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>>;
        redoOperationGroup(
            input: RallarCrdtUndoRedoGroupInput
        ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>>;
        pendingUpdates(): readonly RallarCrdtUpdateEnvelope<TPayload>[];
        failedPendingUpdates(): readonly RallarCrdtFailedPendingUpdate<TPayload>[];
        dependencyBlockedUpdates(): readonly RallarCrdtDependencyBlockedUpdate<TPayload>[];
        snapshot(): RallarCrdtSnapshotEnvelope<TValue>;
        flush(): Promise<void>;
        sync(options?: RallarCrdtSyncOptions): Promise<RallarCrdtSyncResult>;
        close(): Promise<void>;
        destroy(): Promise<void>;
        health(): RallarCrdtDocumentHealth;
    }
>;

export type RallarCrdtSequenceMutationOptions = Readonly<{
    operationGroupId?: string;
}>;

export type RallarCrdtSequenceInsertInput = Readonly<{
    path: RallarCrdtPath;
    elementId: string;
    positionId: string;
    value: RallarCrdtJsonValue;
}>;

export type RallarCrdtSequenceMoveInput = Readonly<{
    path: RallarCrdtPath;
    elementId: string;
    positionId: string;
    observedUpdateIds: readonly string[];
}>;

export type RallarCrdtSequenceDeleteInput = Readonly<{
    path: RallarCrdtPath;
    elementId: string;
    observedUpdateIds: readonly string[];
}>;

export type RallarCrdtNumericMutationOptions = Readonly<{
    operationGroupId?: string;
}>;

export type RallarCrdtCounterAddInput = Readonly<{
    path: RallarCrdtPath;
    delta: number;
}>;

export type RallarCrdtNumberMergeInput = Readonly<{
    path: RallarCrdtPath;
    value: number;
}>;

export type RallarCrdtUndoRedoGroupInput = Readonly<{
    targetOperationGroupId: string;
    operations: readonly RallarCrdtOperation[];
    operationGroupId?: string;
}>;

export type RallarCrdtFacade = Readonly<{
    open<TValue = RallarCrdtJsonValue, TPayload extends RallarCrdtOperationBatch = RallarCrdtOperationBatch>(
        name: string,
        options?: RallarCrdtOpenOptions<TValue, TPayload>
    ): Promise<RallarCrdtDocument<TValue, TPayload>>;
}>;
