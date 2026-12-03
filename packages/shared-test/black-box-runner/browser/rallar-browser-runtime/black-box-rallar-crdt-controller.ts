import {
    resolveRequiredRtcCaptureFailure,
    toBrowserRtcCaptureIntent
} from '@shared-web/browser/connection/browser-rtc-capture-intent.ts';
import { RallarRtcCaptureUnverifiedError } from '@shared-web/browser/connection/rallar-rtc-capture-unverified-error.ts';
import type { BrowserRallarCrdtDocument } from '@shared-web/browser/crdt/browser-rallar-crdt-document.ts';
import { crdtCatchUpHttpApi } from '@shared-web/browser/crdt/crdt-catch-up-http-api.ts';
import type {
    RallarCrdtDocument,
    RallarCrdtOpenOptions,
    RallarCrdtUpdateRefusal
} from '@shared-web/browser/rallar.ts';
import type { GroupRef } from '@shared/api/group-types.ts';
import type {
    RallarCrdtDocumentHealth,
    RallarCrdtJsonValue,
    RallarCrdtOperationBatch,
    RallarCrdtSyncOptions,
    RallarCrdtSyncResult,
    RallarCrdtTransportStrategy,
    RallarCrdtUpdateEnvelope
} from '@shared/crdt/mod.ts';
import { Either } from '@shared/resilience/Either.ts';
import { toError } from '@shared/resilience/to-error.ts';

import { BlackBoxRallarCrdtResourceController } from './black-box-rallar-crdt-resource-controller.ts';
import type { BlackBoxRallarRuntimeDiagnostics } from './black-box-rallar-diagnostics.ts';
import type {
    BlackBoxRallarConnectionConfig,
    BlackBoxRallarCrdtCommandDiagnostics,
    BlackBoxRallarCrdtOpenInput,
    BlackBoxRallarCrdtRuntime,
    BlackBoxRallarCrdtRuntimeSummary,
    BlackBoxRallarCrdtWaitCondition,
    BlackBoxRallarCrdtWaitInput,
    BlackBoxRallarEvent
} from './black-box-rallar-operation-contracts.ts';
import type { BlackBoxRallarScopeDiagnostics } from './black-box-rallar-operation-policy.ts';
import type { BlackBoxBrowserRallarRuntimeDependency } from './browser-rallar-runtime-composition.ts';
import {
    decodeBlackBoxRallarCrdtApplyInput,
    decodeBlackBoxRallarCrdtHandle,
    decodeBlackBoxRallarCrdtOpenInput,
    decodeBlackBoxRallarCrdtSyncInput,
    decodeBlackBoxRallarCrdtUndoRedoInput,
    decodeBlackBoxRallarCrdtWaitInput
} from './decode-black-box-rallar-crdt-input.ts';
import { matchesBlackBoxRallarCrdtWaitCondition } from './matches-black-box-rallar-crdt-wait-condition.ts';
import type { BlackBoxRallarGenerationPort } from './ports.ts';

const DEFAULT_WORKSPACE_ID = 'default';

/** A recipe step asked for an edit its peers receive, so an update the page refused fails the command. */
function requireCrdtUpdate(
    result: Either<RallarCrdtUpdateRefusal, RallarCrdtUpdateEnvelope<RallarCrdtOperationBatch>>
): RallarCrdtUpdateEnvelope<RallarCrdtOperationBatch> {
    return result.fold(
        (refusal) => {
            throw new Error(
                `CRDT update ${refusal.update.updateId} was refused as ${refusal.reason}: ` +
                    'it is in the local document and is listed failed.'
            );
        },
        (update) => update
    );
}

function raceCrdtOperationWithClose<TResult>(
    operation: Promise<TResult>,
    signal: AbortSignal
): Promise<TResult> {
    const closedError = () => new Error('CRDT operation completed after the runtime closed.');
    if (signal.aborted) {
        return Promise.reject(closedError());
    }

    return new Promise<TResult>((resolve, reject) => {
        let settled = false;
        const settle = (effect: () => void): void => {
            if (settled) {
                return;
            }
            settled = true;
            signal.removeEventListener('abort', onAbort);
            effect();
        };
        const onAbort = (): void => settle(() => reject(closedError()));
        signal.addEventListener('abort', onAbort, { once: true });
        void operation.then(
            (result) => settle(() => resolve(result)),
            (caught) => settle(() => reject(toError(caught)))
        );
    });
}

export namespace BlackBoxRallarCrdtController {
    export interface Input extends BlackBoxRallarGenerationPort {
        operationSignal(): AbortSignal;
        readonly facade: Pick<
            BlackBoxBrowserRallarRuntimeDependency,
            'crdt' | 'isConnected' | 'connect' | 'rtcCapture'
        >;
        now(): number;
        delay(ms: number): Promise<void>;
        currentConnectionConfig(): BlackBoxRallarConnectionConfig | undefined;
        ensureLiveConnection(
            config: BlackBoxRallarConnectionConfig,
            transport: RallarCrdtTransportStrategy
        ): Promise<void>;
        scopeDiagnostics(config: BlackBoxRallarConnectionConfig): BlackBoxRallarScopeDiagnostics;
        emit(event: Omit<BlackBoxRallarEvent, 'atEpochMs'>): void;
        readonly emitError: BlackBoxRallarRuntimeDiagnostics['emitError'];
    }

    export type DocumentOperation<TResult> = (
        document: RallarCrdtDocument<RallarCrdtJsonValue>,
        assertCurrent: () => void
    ) => Promise<TResult>;

    export interface WaitProgress {
        readonly startEpochMs: number;
        attempts: number;
        stableSinceEpochMs?: number;
        lastSyncResult?: RallarCrdtSyncResult;
        lastValue?: RallarCrdtJsonValue;
        lastHealth?: RallarCrdtDocumentHealth;
    }

    export interface WaitRequest {
        readonly input: BlackBoxRallarCrdtWaitInput;
        readonly document: RallarCrdtDocument<RallarCrdtJsonValue>;
        readonly assertCurrent: () => void;
        readonly signal: AbortSignal;
        readonly progress: WaitProgress;
    }

    export interface ConnectionAdmission {
        readonly config: BlackBoxRallarConnectionConfig | undefined;
        readonly initialLiveAdmission: BrowserRallarCrdtDocument.InitialLiveAdmission | undefined;
    }

    export interface ScopeResolution {
        readonly scope: RallarCrdtOpenOptions['scope'];
    }

    export interface DiagnosticsInput {
        readonly status: BlackBoxRallarCrdtCommandDiagnostics['status'];
        readonly handle: string;
        readonly document: RallarCrdtDocument<RallarCrdtJsonValue>;
        readonly update?: RallarCrdtUpdateEnvelope<RallarCrdtOperationBatch>;
        readonly result?: BlackBoxRallarCrdtCommandDiagnostics['result'];
        readonly value?: RallarCrdtJsonValue;
        readonly transportStrategy?: RallarCrdtTransportStrategy;
        readonly attempts?: number;
        readonly waitedMs?: number;
        readonly stableForMs?: number;
        readonly conditions?: readonly BlackBoxRallarCrdtWaitCondition[];
        readonly lastSyncResult?: RallarCrdtSyncResult;
    }

    export interface DiagnosticPublicationInput {
        readonly topic: string;
        readonly handle: string;
        readonly data: BlackBoxRallarEvent['data'];
        readonly config?: BlackBoxRallarConnectionConfig;
    }
}

export class BlackBoxRallarCrdtController implements BlackBoxRallarCrdtRuntime {
    readonly #input: BlackBoxRallarCrdtController.Input;

    readonly #resources: BlackBoxRallarCrdtResourceController<RallarCrdtDocument<RallarCrdtJsonValue>>;

    public constructor(input: BlackBoxRallarCrdtController.Input) {
        this.#input = input;
        this.#resources = new BlackBoxRallarCrdtResourceController(input);
    }

    public async open(
        rawInput: unknown
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const input = decodeBlackBoxRallarCrdtOpenInput(rawInput);
        const handle = input.handle ?? input.name;
        const scope = this.#toCrdtOpenScope(input).fold(
            (error) => {
                throw error;
            },
            (resolved) => resolved.scope
        );
        const openOptions = this.#toCrdtOpenOptions(input, scope);
        const generation = this.#input.generation();
        let config: BlackBoxRallarConnectionConfig | undefined;
        try {
            if (!this.#input.isCurrent(generation)) {
                throw new Error('CRDT document open was cancelled because the Rallar runtime closed.');
            }
            const document = await this.#resources.open(handle, async () => {
                const admission = await this.#ensureCrdtLiveConnection(input);
                config = admission.config;
                const opened = await this.#input.facade.crdt.open<RallarCrdtJsonValue>(
                    input.name,
                    { ...openOptions, initialLiveAdmission: admission.initialLiveAdmission }
                );
                if (!this.#input.isCurrent(generation)) {
                    await opened.close();
                    throw new Error('CRDT document open was cancelled because the Rallar runtime closed.');
                }
                return opened;
            });
            const diagnostics = this.#toCrdtDiagnostics({
                status: 'opened',
                handle,
                document,
                transportStrategy: input.transport
            });
            this.#emitCrdtDiagnostic({ topic: 'rallar.browser.crdt.opened', handle, data: diagnostics, config });
            return diagnostics;
        }
        catch (caught) {
            const error = toError(caught);
            this.#input.emitError({
                config,
                topic: 'rallar.browser.crdt.open_failed',
                error,
                data: {
                    handle,
                    transportStrategy: input.transport
                }
            });
            throw error;
        }
    }

    public async apply(
        input: unknown
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const { handle, batch } = decodeBlackBoxRallarCrdtApplyInput(input);

        return await this.#runCrdtOperation(handle, async (document, assertCurrent) => {
            try {
                const update = requireCrdtUpdate(await document.applyLocal(batch));
                assertCurrent();
                const diagnostics = this.#toCrdtDiagnostics({
                    status: 'applied',
                    handle,
                    document,
                    update
                });
                this.#emitCrdtDiagnostic({ topic: 'rallar.browser.crdt.applied', handle, data: diagnostics });
                return diagnostics;
            }
            catch (caught) {
                const error = toError(caught);
                this.#input.emitError({
                    config: undefined,
                    topic: 'rallar.browser.crdt.apply_failed',
                    error,
                    data: { handle }
                });
                throw error;
            }
        });
    }

    public async read(
        input: unknown
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const handle = decodeBlackBoxRallarCrdtHandle(input);
        const document = this.#resources.require(handle);
        const diagnostics = this.#toCrdtDiagnostics({
            status: 'read',
            handle,
            document,
            value: document.read()
        });
        this.#emitCrdtDiagnostic({ topic: 'rallar.browser.crdt.read', handle, data: diagnostics });
        return diagnostics;
    }

    public async sync(
        input: unknown
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const { handle, reason, transport } = decodeBlackBoxRallarCrdtSyncInput(input);
        const options: RallarCrdtSyncOptions = { reason, transport };

        return await this.#runCrdtOperation(handle, async (document, assertCurrent) => {
            try {
                const result = await document.sync(options);
                assertCurrent();
                const diagnostics = this.#toCrdtDiagnostics({
                    status: 'synced',
                    handle,
                    document,
                    result,
                    transportStrategy: transport
                });
                this.#emitCrdtDiagnostic({ topic: 'rallar.browser.crdt.synced', handle, data: diagnostics });
                return diagnostics;
            }
            catch (caught) {
                const error = toError(caught);
                this.#input.emitError({
                    config: undefined,
                    topic: 'rallar.browser.crdt.sync_failed',
                    error,
                    data: { handle }
                });
                throw error;
            }
        });
    }

    public async health(
        input: unknown
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const handle = decodeBlackBoxRallarCrdtHandle(input);
        const document = this.#resources.require(handle);
        const diagnostics = this.#toCrdtDiagnostics({ status: 'health', handle, document });
        this.#emitCrdtDiagnostic({ topic: 'rallar.browser.crdt.health', handle, data: diagnostics });
        return diagnostics;
    }

    public async wait(
        rawInput: unknown
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const input = decodeBlackBoxRallarCrdtWaitInput(rawInput);
        return await this.#runCrdtOperation(
            input.handle,
            (document, assertCurrent) =>
                this.#crdtWaitEffect({
                    input,
                    document,
                    assertCurrent,
                    signal: this.#input.operationSignal(),
                    progress: { attempts: 0, startEpochMs: this.#input.now() }
                })
        );
    }

    public async undo(
        input: unknown
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const { handle, targetOperationGroupId, operations, operationGroupId } = decodeBlackBoxRallarCrdtUndoRedoInput(
            input
        );

        return await this.#runCrdtOperation(handle, async (document, assertCurrent) => {
            try {
                const update = requireCrdtUpdate(
                    await document.undoOperationGroup({
                        targetOperationGroupId,
                        operations,
                        ...(operationGroupId ? { operationGroupId } : {})
                    })
                );
                assertCurrent();
                const diagnostics = this.#toCrdtDiagnostics({
                    status: 'undone',
                    handle,
                    document,
                    update
                });
                this.#emitCrdtDiagnostic({ topic: 'rallar.browser.crdt.undone', handle, data: diagnostics });
                return diagnostics;
            }
            catch (caught) {
                const error = toError(caught);
                this.#input.emitError({
                    config: undefined,
                    topic: 'rallar.browser.crdt.undo_failed',
                    error,
                    data: { handle }
                });
                throw error;
            }
        });
    }

    public async redo(
        input: unknown
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const { handle, targetOperationGroupId, operations, operationGroupId } = decodeBlackBoxRallarCrdtUndoRedoInput(
            input
        );

        return await this.#runCrdtOperation(handle, async (document, assertCurrent) => {
            try {
                const update = requireCrdtUpdate(
                    await document.redoOperationGroup({
                        targetOperationGroupId,
                        operations,
                        ...(operationGroupId ? { operationGroupId } : {})
                    })
                );
                assertCurrent();
                const diagnostics = this.#toCrdtDiagnostics({
                    status: 'redone',
                    handle,
                    document,
                    update
                });
                this.#emitCrdtDiagnostic({ topic: 'rallar.browser.crdt.redone', handle, data: diagnostics });
                return diagnostics;
            }
            catch (caught) {
                const error = toError(caught);
                this.#input.emitError({
                    config: undefined,
                    topic: 'rallar.browser.crdt.redo_failed',
                    error,
                    data: { handle }
                });
                throw error;
            }
        });
    }

    public async close(
        input: unknown
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const handle = decodeBlackBoxRallarCrdtHandle(input);
        const lease = this.#resources.lease();
        this.#resources.assertCurrent(lease, 'CRDT operation completed after the runtime closed.');
        const diagnostics = await this.#resources.release(handle, async (document) => {
            const diagnostics = this.#toCrdtDiagnostics({ status: 'closed', handle, document });
            await document.close();
            return diagnostics;
        });
        this.#resources.assertCurrent(lease, 'CRDT operation completed after the runtime closed.');
        this.#emitCrdtDiagnostic({ topic: 'rallar.browser.crdt.closed', handle, data: diagnostics });
        return diagnostics;
    }

    public async destroy(
        input: unknown
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const handle = decodeBlackBoxRallarCrdtHandle(input);
        const lease = this.#resources.lease();
        this.#resources.assertCurrent(lease, 'CRDT operation completed after the runtime closed.');
        const diagnostics = await this.#resources.release(handle, async (document) => {
            const diagnostics = this.#toCrdtDiagnostics({ status: 'destroyed', handle, document });
            await document.destroy();
            return diagnostics;
        });
        this.#resources.assertCurrent(lease, 'CRDT operation completed after the runtime closed.');
        this.#emitCrdtDiagnostic({ topic: 'rallar.browser.crdt.destroyed', handle, data: diagnostics });
        return diagnostics;
    }

    public summary(): BlackBoxRallarCrdtRuntimeSummary {
        return {
            handles: this.#resources.handles(),
            documents: this.#resources.entries().map(([handle, document]) => ({
                handle,
                ref: document.ref,
                health: document.health()
            }))
        };
    }

    public pending(): readonly Promise<void>[] {
        return this.#resources.pending();
    }

    public async closeAll(
        config?: BlackBoxRallarConnectionConfig
    ): Promise<readonly Error[]> {
        const errors: Error[] = [];
        for (const [handle, document] of this.#resources.entries()) {
            try {
                await document.close();
                this.#resources.delete(handle);
                this.#emitCrdtDiagnostic({
                    topic: 'rallar.browser.crdt.closed',
                    handle,
                    data: {
                        status: 'closed',
                        handle,
                        ref: document.ref,
                        reason: 'runtime-close'
                    },
                    config
                });
            }
            catch (caught) {
                const error = toError(caught);
                errors.push(error);
                this.#input.emitError({
                    config,
                    topic: 'rallar.browser.crdt.close_failed',
                    error,
                    data: {
                        handle,
                        reason: 'runtime-close'
                    }
                });
            }
        }
        return errors;
    }

    #crdtRoomRef(input: BlackBoxRallarCrdtOpenInput): GroupRef | undefined {
        const explicit = input.roomRef;
        if (explicit?.applicationId && explicit.groupId) {
            return {
                applicationId: explicit.applicationId,
                workspaceId: explicit.workspaceId ?? DEFAULT_WORKSPACE_ID,
                groupId: explicit.groupId
            };
        }

        const roomId = input.roomId;
        const applicationId = input.applicationId ?? input.scope?.applicationId;
        if (!roomId || !applicationId) {
            return undefined;
        }

        const workspaceId = input.workspaceId ?? input.scope?.workspaceId;

        return {
            applicationId,
            workspaceId: workspaceId ?? DEFAULT_WORKSPACE_ID,
            groupId: roomId
        };
    }

    #toCrdtOpenScope(
        input: BlackBoxRallarCrdtOpenInput
    ): Either<Error, BlackBoxRallarCrdtController.ScopeResolution> {
        const scope = input.scope;
        const kind = scope?.kind;
        const roomRef = this.#crdtRoomRef(input);
        if (kind === 'app') {
            return Either.ofRight({ scope: { kind: 'app' } });
        }
        if (kind === 'principal') {
            const principalId = scope?.principalId ?? input.principalId;
            if (!principalId) {
                return Either.ofLeft(new Error('CRDT principal scope requires principalId.'));
            }
            return Either.ofRight({ scope: { kind: 'principal', principalId } });
        }
        if (kind === 'custom') {
            const customScope = scope?.customScope ?? input.customScope;
            if (!customScope) {
                return Either.ofLeft(new Error('CRDT custom scope requires customScope.'));
            }
            return Either.ofRight({ scope: { kind: 'custom', customScope } });
        }
        if (kind === 'room') {
            if (!roomRef) {
                return Either.ofLeft(new Error('CRDT room scope requires a scoped room reference.'));
            }
            return Either.ofRight({ scope: { kind: 'room', roomRef } });
        }
        if (input.principalId) {
            return Either.ofRight({ scope: { kind: 'principal', principalId: input.principalId } });
        }
        if (input.customScope) {
            return Either.ofRight({ scope: { kind: 'custom', customScope: input.customScope } });
        }
        if (roomRef) {
            return Either.ofRight({ scope: { kind: 'room', roomRef } });
        }

        return Either.ofRight({ scope: undefined });
    }

    #toCrdtConnectionConfig(input: BlackBoxRallarCrdtOpenInput): BlackBoxRallarConnectionConfig {
        const roomRef = this.#crdtRoomRef(input);
        const applicationId = input.applicationId ?? roomRef?.applicationId;
        const workspaceId = input.workspaceId ?? roomRef?.workspaceId ??
            DEFAULT_WORKSPACE_ID;
        const scope = applicationId
            ? {
                applicationId,
                workspaceId
            }
            : undefined;

        return {
            connection: input.handle ?? input.name,
            actor: input.actor,
            roomId: input.roomId ?? roomRef?.groupId,
            ...(roomRef ? { roomRef } : {}),
            rallar: {
                ...input.rallar,
                expectedSessionId: input.sessionId ?? input.rallar?.expectedSessionId,
                apiBaseUrl: input.apiBaseUrl ?? '',
                ...(input.username ? { username: input.username } : {}),
                ...(input.password ? { password: input.password } : {}),
                ...(input.displayName ? { displayName: input.displayName } : {}),
                ...(input.register !== undefined ? { register: input.register } : {}),
                ...(applicationId ? { applicationId } : {}),
                ...(workspaceId ? { workspaceId } : {}),
                ...(scope ? { scope } : {}),
                ...(roomRef ? { roomRef } : {}),
                ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
                transport: 'realtime'
            }
        };
    }

    #toCrdtOpenOptions(
        input: BlackBoxRallarCrdtOpenInput,
        scope: RallarCrdtOpenOptions['scope']
    ): RallarCrdtOpenOptions<RallarCrdtJsonValue> {
        return {
            ...(input.applicationId ? { applicationId: input.applicationId } : {}),
            ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
            ...(input.documentId ? { documentId: input.documentId } : {}),
            ...(input.documentType ? { documentType: input.documentType } : {}),
            ...(scope ? { scope } : {}),
            ...(input.transport ? { transport: input.transport } : {}),
            ...(input.persist !== undefined ? { persist: input.persist } : {}),
            ...(input.tabSync !== undefined ? { tabSync: input.tabSync } : {}),
            ...(input.initialValue !== undefined ? { initialValue: input.initialValue } : {}),
            ...(input.policies ? { policies: input.policies } : {}),
            ...(input.validation ? { validation: input.validation } : {}),
            ...(input.encryption ? { encryption: input.encryption } : {}),
            ...(input.actor ? { actorId: input.actor } : {}),
            ...(input.sessionId ? { sessionId: input.sessionId } : {}),
            ...(input.durableCatchUp === 'http'
                ? { durableCatchUp: crdtCatchUpHttpApi.catchUpDocument }
                : {})
        };
    }

    async #ensureCrdtLiveConnection(
        input: BlackBoxRallarCrdtOpenInput
    ): Promise<BlackBoxRallarCrdtController.ConnectionAdmission> {
        if ((input.transport ?? 'local-only') === 'local-only') {
            return { config: undefined, initialLiveAdmission: undefined };
        }
        if (!input.apiBaseUrl) {
            if (!this.#input.facade.isConnected()) {
                throw new Error('crdt.open requires apiBaseUrl or an existing Rallar connection for live transports.');
            }
            return await this.#acquireExistingCrdtConnection(input);
        }

        const config = this.#toCrdtConnectionConfig(input);
        await this.#input.ensureLiveConnection(config, input.transport ?? 'ws');
        return { config, initialLiveAdmission: undefined };
    }

    /** Attachment preserves existing ports; only an explicit ALM choice asks the configuration owner to verify them. */
    async #acquireExistingCrdtConnection(
        input: BlackBoxRallarCrdtOpenInput
    ): Promise<BlackBoxRallarCrdtController.ConnectionAdmission> {
        if (input.rallar?.almDiagnostics !== undefined) {
            const current = this.#input.currentConnectionConfig();
            if (!current) {
                throw new Error(
                    'ALM recording policy is unverified for the active SDK connection; close and reinitialize before configuring.'
                );
            }
            await this.#input.ensureLiveConnection({
                ...current,
                rallar: { ...current.rallar, almDiagnostics: input.rallar?.almDiagnostics }
            }, input.transport ?? 'ws');
        }
        const captured = toBrowserRtcCaptureIntent(input.rallar ?? {});
        const completion = await this.#input.facade.connect(captured.options);
        if (captured.requestedConfiguration) {
            const reason = resolveRequiredRtcCaptureFailure(
                captured.requestedConfiguration,
                completion.rtcCapture
            );
            if (reason) {
                throw new RallarRtcCaptureUnverifiedError({
                    requestedConfiguration: captured.requestedConfiguration,
                    rtcCapture: completion.rtcCapture,
                    reason
                });
            }
        }
        const requestedConfiguration = captured.requestedConfiguration;
        return {
            config: this.#input.currentConnectionConfig(),
            initialLiveAdmission: requestedConfiguration
                ? {
                    readFailure: () => {
                        const reason = completion.captureOwnershipFailure();
                        return reason
                            ? new RallarRtcCaptureUnverifiedError({
                                requestedConfiguration,
                                rtcCapture: completion.rtcCapture,
                                reason
                            })
                            : undefined;
                    }
                }
                : undefined
        };
    }

    #toCrdtDiagnostics(
        input: BlackBoxRallarCrdtController.DiagnosticsInput
    ): BlackBoxRallarCrdtCommandDiagnostics {
        const { status, handle, document } = input;
        const health = document.health();
        let value = input.value;
        if (value === undefined && status !== 'closed' && status !== 'destroyed') {
            value = document.read();
        }

        const receipt = health.transportStrategy === 'local-only' ? undefined : this.#input.facade.rtcCapture();
        return {
            rtcCapture: health.transportStrategy === 'local-only'
                ? { status: 'unavailable', reason: 'not-applicable' }
                : receipt
                ? { status: 'observed', value: receipt }
                : { status: 'unavailable', reason: 'absent' },
            status,
            handle,
            ref: document.ref,
            ...(input.transportStrategy ? { transportStrategy: input.transportStrategy } : {}),
            ...(input.update ? { updateId: input.update.updateId } : {}),
            ...(value !== undefined ? { value } : {}),
            ...(input.result !== undefined ? { result: input.result } : {}),
            health,
            pendingUpdateCount: document.pendingUpdates().length,
            failedPendingUpdateCount: document.failedPendingUpdates().length,
            dependencyBlockedUpdateCount: document.dependencyBlockedUpdates().length,
            ...(input.attempts !== undefined ? { attempts: input.attempts } : {}),
            ...(input.waitedMs !== undefined ? { waitedMs: input.waitedMs } : {}),
            ...(input.stableForMs !== undefined ? { stableForMs: input.stableForMs } : {}),
            ...(input.conditions ? { conditions: input.conditions } : {}),
            ...(input.lastSyncResult !== undefined ? { lastSyncResult: input.lastSyncResult } : {})
        };
    }

    #emitCrdtDiagnostic(
        input: BlackBoxRallarCrdtController.DiagnosticPublicationInput
    ): void {
        const { topic, handle, data, config } = input;
        this.#input.emit({
            kind: 'diagnostic',
            topic,
            connection: config?.connection ?? handle,
            actor: config?.actor,
            roomId: config?.roomId,
            ...(config ? this.#input.scopeDiagnostics(config) : {}),
            data
        });
    }

    async #runCrdtOperation<TResult>(
        handle: string,
        effect: BlackBoxRallarCrdtController.DocumentOperation<TResult>
    ): Promise<TResult> {
        const lease = this.#resources.lease();
        this.#resources.assertCurrent(lease, 'CRDT operation completed after the runtime closed.');
        return await this.#resources.run(handle, async (document) => {
            const assertCurrent = () =>
                this.#resources.assertCurrent(lease, 'CRDT operation completed after the runtime closed.');
            assertCurrent();
            const result = await effect(document, assertCurrent);
            assertCurrent();
            return result;
        });
    }

    async #pollCrdtWait(
        request: BlackBoxRallarCrdtController.WaitRequest
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const { input, document, progress } = request;
        const deadlineEpochMs = progress.startEpochMs + (input.timeoutMs ?? 10_000);
        const stableForMs = input.stableForMs ?? 0;
        while (true) {
            progress.attempts += 1;
            if (input.sync) {
                progress.lastSyncResult = await raceCrdtOperationWithClose(
                    this.#resources.track(document.sync(input.sync)),
                    request.signal
                );
                request.assertCurrent();
            }
            const value = document.read();
            const health = document.health();
            progress.lastValue = value;
            progress.lastHealth = health;
            const currentEpochMs = this.#input.now();
            const matched = input.conditions.every((condition) =>
                matchesBlackBoxRallarCrdtWaitCondition(condition, value, health)
            );
            if (matched) {
                progress.stableSinceEpochMs ??= currentEpochMs;
                if (currentEpochMs - progress.stableSinceEpochMs >= stableForMs) {
                    request.assertCurrent();
                    return this.#toCrdtDiagnostics({
                        status: 'wait_matched',
                        handle: input.handle,
                        document,
                        value,
                        result: { matched: true, matchedAtEpochMs: currentEpochMs },
                        attempts: progress.attempts,
                        waitedMs: currentEpochMs - progress.startEpochMs,
                        stableForMs,
                        conditions: input.conditions,
                        lastSyncResult: progress.lastSyncResult
                    });
                }
            }
            else {
                progress.stableSinceEpochMs = undefined;
            }
            if (currentEpochMs >= deadlineEpochMs) {
                throw new Error('Timed out waiting for CRDT conditions on handle: ' + input.handle);
            }
            await raceCrdtOperationWithClose(
                this.#input.delay(Math.min(input.intervalMs ?? 250, Math.max(0, deadlineEpochMs - currentEpochMs))),
                request.signal
            );
            request.assertCurrent();
        }
    }

    async #crdtWaitEffect(
        request: BlackBoxRallarCrdtController.WaitRequest
    ): Promise<BlackBoxRallarCrdtCommandDiagnostics> {
        const { input, document, progress } = request;
        this.#emitCrdtDiagnostic({
            topic: 'rallar.browser.crdt.waiting',
            handle: input.handle,
            data: {
                status: 'waiting',
                handle: input.handle,
                ref: document.ref,
                timeoutMs: input.timeoutMs ?? 10_000,
                intervalMs: input.intervalMs ?? 250,
                stableForMs: input.stableForMs ?? 0,
                conditions: input.conditions,
                sync: input.sync
            }
        });
        try {
            const diagnostics = await this.#pollCrdtWait(request);
            this.#emitCrdtDiagnostic({
                topic: 'rallar.browser.crdt.wait_matched',
                handle: input.handle,
                data: diagnostics
            });
            return diagnostics;
        }
        catch (caught) {
            const error = toError(caught);
            this.#input.emitError({
                config: undefined,
                topic: 'rallar.browser.crdt.wait_failed',
                error,
                data: {
                    handle: input.handle,
                    attempts: progress.attempts,
                    waitedMs: this.#input.now() - progress.startEpochMs,
                    stableForMs: input.stableForMs ?? 0,
                    conditions: input.conditions,
                    lastValue: progress.lastValue,
                    lastHealth: progress.lastHealth,
                    lastSyncResult: progress.lastSyncResult
                }
            });
            throw error;
        }
    }
}
