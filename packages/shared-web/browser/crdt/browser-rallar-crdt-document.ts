import type { RoomDocumentWriteOptions } from '@shared/crdt/room-guest-document.ts';
import { BrowserCrdtDocumentPersistence } from '@shared-web/browser/crdt/browser-crdt-document-persistence.ts';
import { BrowserCrdtLiveSync } from '@shared-web/browser/crdt/browser-crdt-live-sync.ts';
import { BrowserCrdtOperationAuthor } from '@shared-web/browser/crdt/browser-crdt-operation-author.ts';
import { sortBrowserCrdtUpdates } from '@shared-web/browser/crdt/browser-crdt-runtime-values.ts';
import { createRallarCrdtTabSync, type RallarCrdtTabSync } from '@shared-web/browser/crdt/browser-crdt-tab-sync.ts';
import type { RallarCrdtMessageTransport } from '@shared-web/browser/crdt/browser-crdt-transport.ts';
import { computeRallarCrdtUpdateRefusal } from '@shared-web/browser/crdt/compute-rallar-crdt-update-refusal.ts';
import type {
    RallarCrdtCounterAddInput,
    RallarCrdtDocument,
    RallarCrdtHttpCatchUpClient,
    RallarCrdtNumberMergeInput,
    RallarCrdtNumericMutationOptions,
    RallarCrdtSequenceDeleteInput,
    RallarCrdtSequenceInsertInput,
    RallarCrdtSequenceMoveInput,
    RallarCrdtSequenceMutationOptions,
    RallarCrdtSnapshotListener,
    RallarCrdtUndoRedoGroupInput,
    RallarCrdtUpdateRefusal
} from '@shared-web/browser/crdt/rallar-crdt-contracts.ts';
import type { RallarDataFacade, RallarUnsubscribe } from '@shared-web/browser/rallar-data.ts';
import type { RallarServerWsTopicPolicy } from '@shared/api/ws-topic-policy/rallar-server-ws-topic-policy.ts';
import { SynchronousNotifications } from '@shared/cache/synchronous-notifications.ts';
import type * as RallarCrdt from '@shared/crdt/mod.ts';
import {
    createRallarCrdtDocument,
    type RallarCrdtDependencyBlockedUpdate,
    type RallarCrdtDocumentHealth,
    type RallarCrdtDocumentRef,
    type RallarCrdtDocumentTypePolicy,
    type RallarCrdtEncryptionKeyring,
    type RallarCrdtFailedPendingUpdate,
    type RallarCrdtMetricsSink,
    type RallarCrdtOperationBatch,
    type RallarCrdtPath,
    type RallarCrdtSnapshotEnvelope,
    type RallarCrdtSyncOptions,
    type RallarCrdtSyncResult,
    type RallarCrdtTransportStrategy,
    type RallarCrdtUpdateEnvelope,
    type RallarCrdtValidationOptions
} from '@shared/crdt/mod.ts';
import { Either } from '@shared/resilience/Either.ts';
import { KeyedSerialRuns } from '@shared/resilience/keyed-serial-runs.ts';
import { toError } from '@shared/resilience/to-error.ts';

export namespace BrowserRallarCrdtDocument {
    /** Observes original ownership once before initial live resources are registered. */
    export interface InitialLiveAdmission {
        readFailure(): Error | undefined;
    }

    export interface Options<TValue, TPayload extends RallarCrdtOperationBatch> {
        readonly ref: RallarCrdtDocumentRef;
        readonly documentKey: string;
        readonly replicaId: string;
        readonly actorId?: string;
        readonly sessionId?: string;
        readonly schemaVersion: number;
        readonly initialValue?: TValue;
        readonly persist: boolean;
        readonly tabSync: boolean;
        readonly transport: RallarCrdtTransportStrategy;
        readonly policies: readonly RallarCrdtDocumentTypePolicy[];
        readonly metrics?: RallarCrdtMetricsSink;
        readonly encryption?: RallarCrdtEncryptionKeyring;
        readonly validation?: RallarCrdtValidationOptions;
        readonly durableCatchUp?: RallarCrdtHttpCatchUpClient<TPayload>;
        readonly data: RallarDataFacade;
        readonly dbName: string;
        readonly readTransport?: () => RallarCrdtMessageTransport | undefined;
        /** The topic policy the page read at its last connect; none before one. */
        readonly readWsTopicPolicy: () => RallarServerWsTopicPolicy | undefined;
        readonly readMessageMaxPayloadBytes: () => number;
        readonly now: () => number;
    }
}

export class BrowserRallarCrdtDocument<TValue, TPayload extends RallarCrdtOperationBatch>
    implements RallarCrdtDocument<TValue, TPayload> {
    public readonly ref: RallarCrdtDocumentRef;

    private readonly engine: RallarCrdt.RallarCrdtDocument<TValue, TPayload>;
    private readonly snapshotNotifications = new SynchronousNotifications<RallarCrdtSnapshotEnvelope<TValue>>(
        (error) => {
            console.error('Error notifying CRDT snapshot listener', error);
        }
    );
    private readonly pending = new Map<string, RallarCrdtUpdateEnvelope<TPayload>>();
    private readonly failed = new Map<string, RallarCrdtFailedPendingUpdate<TPayload>>();
    private readonly dependencyBlocked = new Map<string, RallarCrdtDependencyBlockedUpdate<TPayload>>();
    private readonly closeListeners = new Set<() => void>();
    private readonly now: () => number;
    private readonly operations: BrowserCrdtOperationAuthor<TPayload>;
    private readonly persistence: BrowserCrdtDocumentPersistence<TValue, TPayload>;
    private readonly liveSync: BrowserCrdtLiveSync<TValue, TPayload>;
    private readonly transport: RallarCrdtTransportStrategy;
    private readonly tabSyncEnabled: boolean;
    private readonly documentKey: string;
    private readonly readWsTopicPolicy: () => RallarServerWsTopicPolicy | undefined;
    private readonly readMessageMaxPayloadBytes: () => number;
    /** Local edits are built, measured and applied one at a time, so each one names the edit before it as a parent. */
    private readonly localEdits = new KeyedSerialRuns<string>();
    private tabSync: RallarCrdtTabSync<TPayload> | undefined;
    /** Set when `close()` or `destroy()` starts: from then on no edit that is not applied yet is applied. */
    private closing = false;
    private closed = false;

    public constructor(options: BrowserRallarCrdtDocument.Options<TValue, TPayload>) {
        this.ref = options.ref;
        this.documentKey = options.documentKey;
        this.now = options.now;
        this.transport = options.transport;
        this.tabSyncEnabled = options.tabSync;
        this.readWsTopicPolicy = options.readWsTopicPolicy;
        this.readMessageMaxPayloadBytes = options.readMessageMaxPayloadBytes;
        this.engine = createRallarCrdtDocument<TValue, TPayload>({
            ref: options.ref,
            replicaId: options.replicaId,
            actorId: options.actorId,
            sessionId: options.sessionId,
            schemaVersion: options.schemaVersion,
            initialValue: options.initialValue,
            now: options.now,
            validation: options.validation
        });
        this.operations = new BrowserCrdtOperationAuthor<TPayload>({
            actorId: options.actorId,
            replicaId: this.engine.replicaId
        });
        this.persistence = new BrowserCrdtDocumentPersistence({
            ref: this.ref,
            documentKey: this.documentKey,
            engine: this.engine,
            operations: this.operations,
            pending: this.pending,
            failed: this.failed,
            dependencyBlocked: this.dependencyBlocked,
            enabled: options.persist,
            encryption: options.encryption,
            data: options.data,
            dbName: options.dbName,
            now: this.now
        });
        this.liveSync = new BrowserCrdtLiveSync({
            ref: this.ref,
            documentKey: this.documentKey,
            engine: this.engine,
            operations: this.operations,
            persistence: this.persistence,
            pending: this.pending,
            failed: this.failed,
            dependencyBlocked: this.dependencyBlocked,
            transport: this.transport,
            policies: options.policies,
            metrics: options.metrics,
            durableCatchUp: options.durableCatchUp,
            readTransport: options.readTransport,
            now: this.now,
            onSnapshotChanged: () => {
                this.emitSnapshot();
            }
        });
    }

    public async hydrate(
        initialLiveAdmission?: BrowserRallarCrdtDocument.InitialLiveAdmission
    ): Promise<void> {
        await this.persistence.hydrate();
        const persistenceHealth = this.persistence.health();
        this.liveSync.recordMetric(
            'crdt.merge.replay.ms',
            persistenceHealth.replayDurationMs
        );
        this.liveSync.recordMetric('crdt.pending.failed.count', this.failed.size);
        this.liveSync.recordMetric(
            'crdt.dependency.blocked.count',
            this.dependencyBlocked.size
        );
        const admissionFailure = initialLiveAdmission?.readFailure();
        if (admissionFailure) {
            throw admissionFailure;
        }
        if (this.tabSyncEnabled) {
            this.tabSync = createRallarCrdtTabSync<TPayload>({
                documentKey: this.documentKey,
                instanceId: this.engine.replicaId,
                onUpdate: async (update) => {
                    await this.liveSync.applyRemoteUpdate(update);
                }
            });
        }
        await this.liveSync.start();
    }

    public onClosed(listener: () => void): void {
        this.closeListeners.add(listener);
    }

    public read(): TValue {
        return this.engine.read();
    }

    public subscribe(
        listener: RallarCrdtSnapshotListener<TValue>
    ): RallarUnsubscribe {
        const subscription = this.snapshotNotifications.subscribeAndNotify(listener, this.snapshot());
        return () => subscription.unsubscribe();
    }

    public async applyLocal(
        payload: TPayload, { expectedDirectorEpoch }: RoomDocumentWriteOptions = {}
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload> & RoomDocumentWriteOptions>> {
        this.assertOpenForEdits();
        const startedAt = this.now();
        const admitted = await this.localEdits.run(this.documentKey, async () => await this.admitLocalEdit(payload, expectedDirectorEpoch));
        await admitted.foldRight(async (update) => await this.settleAppliedLocalEdit(update, startedAt));
        return admitted;
    }

    public async sequenceInsert(
        input: RallarCrdtSequenceInsertInput,
        options: RallarCrdtSequenceMutationOptions = {}
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        return await this.applyLocal(this.operations.sequenceInsert(input, options));
    }

    public async sequenceMove(
        input: RallarCrdtSequenceMoveInput,
        options: RallarCrdtSequenceMutationOptions = {}
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        return await this.applyLocal(this.operations.sequenceMove(input, options));
    }

    public async sequenceDelete(
        input: RallarCrdtSequenceDeleteInput,
        options: RallarCrdtSequenceMutationOptions = {}
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        return await this.applyLocal(this.operations.sequenceDelete(input, options));
    }

    public async counterAdd(
        input: RallarCrdtCounterAddInput,
        options: RallarCrdtNumericMutationOptions = {}
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        return await this.applyLocal(this.operations.counterAdd(input, options));
    }

    public async counterIncrement(
        path: RallarCrdtPath,
        options: RallarCrdtNumericMutationOptions = {}
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        return await this.applyLocal(this.operations.counterIncrement(path, options));
    }

    public async counterDecrement(
        path: RallarCrdtPath,
        options: RallarCrdtNumericMutationOptions = {}
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        return await this.applyLocal(this.operations.counterDecrement(path, options));
    }

    public async numberMin(
        input: RallarCrdtNumberMergeInput,
        options: RallarCrdtNumericMutationOptions = {}
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        return await this.applyLocal(this.operations.numberMin(input, options));
    }

    public async numberMax(
        input: RallarCrdtNumberMergeInput,
        options: RallarCrdtNumericMutationOptions = {}
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        return await this.applyLocal(this.operations.numberMax(input, options));
    }

    public operationGroupUpdateIds(
        operationGroupId: string
    ): readonly string[] {
        return this.operations.operationGroupUpdateIds(operationGroupId);
    }

    public async undoOperationGroup(
        input: RallarCrdtUndoRedoGroupInput
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        return await this.applyLocal(this.operations.undoOperationGroup(input));
    }

    public async redoOperationGroup(
        input: RallarCrdtUndoRedoGroupInput
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        return await this.applyLocal(this.operations.redoOperationGroup(input));
    }

    public pendingUpdates(): readonly RallarCrdtUpdateEnvelope<TPayload>[] {
        return sortBrowserCrdtUpdates(Array.from(this.pending.values()));
    }

    public failedPendingUpdates(): readonly RallarCrdtFailedPendingUpdate<TPayload>[] {
        return Array.from(this.failed.values()).sort((left, right) =>
            left.update.updateId.localeCompare(right.update.updateId)
        );
    }

    public dependencyBlockedUpdates(): readonly RallarCrdtDependencyBlockedUpdate<TPayload>[] {
        return Array.from(this.dependencyBlocked.values()).sort((left, right) =>
            left.update.updateId.localeCompare(right.update.updateId)
        );
    }

    public snapshot(): RallarCrdtSnapshotEnvelope<TValue> {
        return this.engine.snapshot();
    }

    public async flush(): Promise<void> {
        this.assertOpen();
        await this.persistence.flush();
    }

    public async sync(
        options: RallarCrdtSyncOptions = {}
    ): Promise<RallarCrdtSyncResult> {
        return await this.liveSync.sync(options);
    }

    public async close(): Promise<void> {
        if (this.closed) {
            return;
        }

        this.closing = true;
        await this.persistence.flush();
        this.tabSync?.close();
        this.tabSync = undefined;
        this.liveSync.close();
        await this.persistence.close();
        this.closed = true;
        for (const listener of this.closeListeners) {
            listener();
        }
        this.closeListeners.clear();
        this.snapshotNotifications.clear();
    }

    public async destroy(): Promise<void> {
        this.closing = true;
        if (!this.closed) {
            this.tabSync?.close();
            this.tabSync = undefined;
            this.liveSync.close();
        }
        await this.persistence.destroy();
        this.closed = true;
        for (const listener of this.closeListeners) {
            listener();
        }
        this.closeListeners.clear();
        this.snapshotNotifications.clear();
    }

    public health(): RallarCrdtDocumentHealth {
        const persistenceHealth = this.persistence.health();
        const liveHealth = this.liveSync.health();
        return {
            replicaId: this.engine.replicaId,
            pendingUpdateCount: this.pending.size,
            failedPendingUpdateCount: this.failed.size,
            dependencyBlockedUpdateCount: this.dependencyBlocked.size,
            seenUpdateCount: this.engine.seenUpdateIds().size,
            lastServerAppendSequence: liveHealth.lastServerAppendSequence,
            lastServerAckAtEpochMs: liveHealth.lastServerAckAtEpochMs,
            lastSyncError: liveHealth.lastSyncError,
            snapshotAgeMs: persistenceHealth.lastSnapshotAtEpochMs === undefined
                ? undefined
                : Math.max(
                    0,
                    this.now() - persistenceHealth.lastSnapshotAtEpochMs
                ),
            updateLogLag: this.pending.size,
            replayDurationMs: persistenceHealth.replayDurationMs,
            corruptLocalArtifactCount: persistenceHealth.corruptLocalArtifactCount,
            transportStrategy: this.transport,
            lastLiveTransport: liveHealth.lastLiveTransport,
            lastLiveSendStatus: liveHealth.lastLiveSendStatus,
            liveSentUpdateCount: liveHealth.liveSentUpdateCount,
            liveReceivedUpdateCount: liveHealth.liveReceivedUpdateCount,
            liveDuplicateUpdateCount: liveHealth.liveDuplicateUpdateCount,
            liveRejectedUpdateCount: liveHealth.liveRejectedUpdateCount,
            liveDependencyBlockedUpdateCount: liveHealth.liveDependencyBlockedUpdateCount,
            liveRetriedUpdateCount: liveHealth.liveRetriedUpdateCount,
            liveSyncRequestCount: liveHealth.liveSyncRequestCount,
            liveSyncResponseCount: liveHealth.liveSyncResponseCount
        };
    }

    /**
     * Builds the edit's update without applying it and measures it as the page would send it, protected: within the
     * limit it is applied and pending, over it nothing of it enters the document.
     */
    private async admitLocalEdit(
        payload: TPayload, expectedDirectorEpoch?: number
    ): Promise<Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<TPayload>>> {
        const engineUpdate = this.engine.createLocalUpdate(payload, { expectedDirectorEpoch });
        // A remote, tab or catch-up update applied during this await makes the edit its concurrent sibling, as intended.
        const update = (await this.persistence.protectUpdate(
            engineUpdate
        )) as RallarCrdtUpdateEnvelope<TPayload>;
        // A close that started during the await, or while this edit was queued, leaves nothing to apply to.
        this.assertOpenForEdits();
        const refusal = computeRallarCrdtUpdateRefusal({
            update,
            wsTopicPolicy: this.readWsTopicPolicy(),
            maxMessagePayloadBytes: this.readMessageMaxPayloadBytes()
        });
        if (refusal) {
            return Either.ofLeft(refusal);
        }
        this.engine.applyLocalUpdate(engineUpdate);
        this.operations.remember(engineUpdate);
        this.pending.set(update.updateId, update);
        return Either.ofRight(update);
    }

    /**
     * Stores and sends an applied edit. A failure here rejects the call while the edit stays applied and pending,
     * listed failed as retryable.
     */
    private async settleAppliedLocalEdit(
        update: RallarCrdtUpdateEnvelope<TPayload>,
        startedAt: number
    ): Promise<void> {
        try {
            await this.storeAndSendLocalUpdate(update);
            this.liveSync.recordMetric(
                'crdt.local.apply.ms',
                Math.max(0, this.now() - startedAt)
            );
            this.liveSync.recordMetric('crdt.pending.age.ms', 0, {
                updateId: update.updateId
            });
        }
        catch (error) {
            const failure = toError(error);
            await this.persistence.rememberFailedUpdate({
                update,
                retryable: true,
                reason: failure.message
            });
            this.liveSync.recordMetric(
                'crdt.pending.failed.count',
                this.failed.size
            );
            throw failure;
        }
    }

    /** The edit is applied already, so the snapshot is emitted whether the send was admitted, deferred or refused. */
    private async storeAndSendLocalUpdate(
        update: RallarCrdtUpdateEnvelope<TPayload>
    ): Promise<void> {
        await this.persistence.appendLocalUpdate(update);
        this.tabSync?.broadcast(update);
        await this.liveSync.sendUpdate(update);
        this.emitSnapshot();
    }

    private emitSnapshot(): void {
        this.snapshotNotifications.publishLatest(this.snapshot());
    }

    private assertOpen(): void {
        if (this.closed) {
            throw new Error('CRDT document is closed.');
        }
    }

    private assertOpenForEdits(): void {
        if (this.closing) {
            throw new Error('CRDT document is closed.');
        }
    }
}
