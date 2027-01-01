import type { ALMessage } from '@shared/al-contracts/al-contract.ts';
import type { ClientInfo } from '@shared/api/api-config.ts';
import { toClientCoMemberView, type ClientCoMemberView, type ClientSnapshot } from '@shared/api/client-types.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { isStateSnapshotTopic } from '@shared/api/state-snapshot-page.ts';
import { AsyncNotifications } from '@shared/cache/async-notifications.ts';
import { StateSnapshotAssembly } from '@shared/services/state-snapshot-assembly.ts';
// dprint-ignore
import {
    DEFAULT_STATE_APPLICATION_ID,
    DEFAULT_STATE_WORKSPACE_ID,
    type StateScope
} from '@shared/api/state-types.ts';
import { ObservableValueEventType } from '@shared/cache/RepositoryInterfaces.ts';
import * as clientStateSnapshotsRepository from '@shared/repository/client-state-snapshots-repository.ts';
import type { GroupStateSnapshotChangeSink } from '@shared/repository/group-state-snapshot-change-sink.ts';
import * as groupStateSnapshotsRepository from '@shared/repository/group-state-snapshots-repository.ts';
import type { BootstrapOverlayPolicy } from '@shared/repository/overlay-bootstrap.ts';
import {
    acceptGroupSnapshotRemoval,
    acceptGroupSnapshotUpdate,
    isSameBootstrapOverlayPolicy,
    resolveBootstrapOverlayPolicy,
    type BootstrapOverlayPolicyInput,
    type GroupSnapshotRtcSyncPort
} from '@shared/services/group-snapshot-rtc-sync.ts';
import type { SelectiveInboxMessageCallback } from '@shared/services/queue-message-callbacks.ts';
import type { WebRtcGroupManager } from '@shared/services/web-rtc-group-manager.ts';
import * as clientCoMemberViewsRepository from './client-co-member-views-repository.ts';
import { DeferredOverlayTopologies } from './deferred-overlay-topologies.ts';
import { isGroupHeartbeatSnapshotRenewal } from './group-heartbeat-snapshot-adoption.ts';
import { isStateCacheMessage } from './is-state-cache-message.ts';
import { adoptDeferredOverlayTopology, dispatchOverlayTopologyMessage } from './overlay-topology-message-dispatch.ts';
import {
    acceptClientStateSnapshots,
    acceptGroupStateSnapshotsOrRecompute,
    isSameStateScope
} from './state-cache-snapshot-adoption.ts';
import { dispatchStateEventMessage } from './state-event-message-dispatch.ts';
import { dispatchStateSnapshotMessage } from './state-snapshot-message-dispatch.ts';

/** Both lists are empty when only the page's own room lease was renewed: the room is the same, its presence is newer. */
export interface StateCacheChange {
    /** The changed people: the caller's own snapshot as its view, or another principal's co-member view. */
    readonly clients: readonly ClientCoMemberView[];
    readonly groups: readonly GroupSnapshot[];
}

export type StateCacheChangeListener = (
    change: StateCacheChange
) => void | Promise<void>;

export interface StateCacheScopeOptions {
    readonly scope?: StateScope;
    readonly rereadGroupSnapshots?: (
        scope: StateScope
    ) => Promise<readonly GroupSnapshot[]>;
    readonly groupFormation?: BootstrapOverlayPolicyInput;
}

export interface StateCacheInboxSource {
    onAllInboxMessagesDo(
        callback: SelectiveInboxMessageCallback,
        forceUpdate?: boolean
    ): void;
}

export interface BrowserStateCacheLifecyclePort {
    cancelSnapshotAssemblies(): void;
    onChange(listener: StateCacheChangeListener): () => void;
    initialise(input: BrowserStateCacheLifecycle.InitialiseInput): void;
    hydrate(input: BrowserStateCacheLifecycle.HydrateInput): Promise<void>;
}

type ClientChangeRtcPort = Pick<BrowserStateCacheLifecycle.RtcGroupPort, 'ensureAllGroupsConnected'>;

export namespace BrowserStateCacheLifecycle {
    export interface RtcGroupPort
        extends GroupSnapshotRtcSyncPort, Pick<WebRtcGroupManager, 'notifyOverlayTopologyChanged'> {}

    export interface InitialiseInput {
        readonly inbox: StateCacheInboxSource;
        readonly webRtcGroupManager: RtcGroupPort;
        readonly clientData: ClientInfo;
        readonly options?: StateCacheScopeOptions;
        readonly groupStateDiagnostics: GroupStateSnapshotChangeSink;
    }

    export interface HydrateInput {
        readonly webRtcGroupManager: RtcGroupPort;
        readonly clientData: ClientInfo;
        readonly clientSnapshots: readonly ClientSnapshot[];
        readonly groupSnapshots: readonly GroupSnapshot[];
        readonly options?: StateCacheScopeOptions;
        readonly groupStateDiagnostics: GroupStateSnapshotChangeSink;
    }

    export interface ObserverContext {
        readonly webRtcGroupManager: RtcGroupPort;
        readonly sessionId: string;
        readonly scope: StateScope;
        readonly bootstrapOverlayPolicy: BootstrapOverlayPolicy;
        readonly rereadGroupSnapshots?: (
            scope: StateScope
        ) => Promise<readonly GroupSnapshot[]>;
        readonly groupStateDiagnostics: GroupStateSnapshotChangeSink;
    }
}

export class BrowserStateCacheLifecycle implements BrowserStateCacheLifecyclePort {
    readonly #snapshotAssembly = new StateSnapshotAssembly();
    readonly #deferredOverlayTopologies = new DeferredOverlayTopologies();

    cancelSnapshotAssemblies(): void {
        this.#snapshotAssembly.clear();
    }
    readonly #changeNotifications = new AsyncNotifications<StateCacheChange>();
    readonly #observerTasks = new Set<Promise<void>>();
    #observersUnsubscribe: (() => void) | undefined;
    #observerContext: BrowserStateCacheLifecycle.ObserverContext | undefined;

    onChange(listener: StateCacheChangeListener): () => void {
        return this.#changeNotifications.subscribe(listener).unsubscribe;
    }

    initialise(input: BrowserStateCacheLifecycle.InitialiseInput): void {
        this.cancelSnapshotAssemblies();
        const {
            clientData: myOwnClientData,
            inbox: webSocketQueueBox,
            webRtcGroupManager
        } = input;
        const options = input.options ?? {};
        const initialScope = resolveStateCacheScope(options);
        this.installStateRepositoryObservers({
            webRtcGroupManager,
            sessionId: myOwnClientData.sessionId,
            scope: initialScope,
            bootstrapOverlayPolicy: resolveBootstrapOverlayPolicy(options.groupFormation, myOwnClientData.sessionId),
            rereadGroupSnapshots: options.rereadGroupSnapshots,
            groupStateDiagnostics: input.groupStateDiagnostics
        });

        webSocketQueueBox.onAllInboxMessagesDo({
            takes: isStateCacheMessage,
            onMessage: async (message: ALMessage) => {
                const scope = this.readActiveStateCacheScope(initialScope);
                const lifecycleDispatch = {
                    scope,
                    ownPrincipalId: myOwnClientData.clientId,
                    rereadGroupSnapshots: this.#observerContext?.rereadGroupSnapshots,
                    waitForLifecycleObservers: async () => await this.waitForStateRepositoryObserverTasks()
                };
                if (!isStateSnapshotTopic(message.payload.typeId)) {
                    await dispatchStateEventMessage({ ...lifecycleDispatch, message });
                    return;
                }
                const result = this.#snapshotAssembly.accept({ message, scope, nowMs: Date.now() });
                if (result.left) {
                    throw new TypeError(result.left.message);
                }
                if (result.right!.kind !== 'complete') {
                    return;
                }
                const snapshot = result.right!.snapshot;
                if (await dispatchStateSnapshotMessage({ ...lifecycleDispatch, snapshot })) {
                    return;
                }
                await dispatchOverlayTopologyMessage({
                    snapshot,
                    scope,
                    sessionId: myOwnClientData.sessionId,
                    webRtcGroupManager,
                    deferredTopologies: this.#deferredOverlayTopologies
                });
            }
        });
    }

    async hydrate(input: BrowserStateCacheLifecycle.HydrateInput): Promise<void> {
        const {
            clientData,
            clientSnapshots,
            groupSnapshots,
            webRtcGroupManager
        } = input;
        const options = input.options ?? {};
        const scope = resolveStateCacheScope(options);
        this.installStateRepositoryObservers({
            webRtcGroupManager,
            sessionId: clientData.sessionId,
            scope,
            bootstrapOverlayPolicy: resolveBootstrapOverlayPolicy(options.groupFormation, clientData.sessionId),
            rereadGroupSnapshots: options.rereadGroupSnapshots,
            groupStateDiagnostics: input.groupStateDiagnostics
        });
        acceptClientStateSnapshots(clientSnapshots, scope, clientData.clientId);
        await acceptGroupStateSnapshotsOrRecompute(
            groupSnapshots,
            scope,
            { rereadGroupSnapshots: options.rereadGroupSnapshots }
        );
        await Promise.all([
            clientStateSnapshotsRepository.waitForClientStateSnapshotChangesIdle(),
            clientCoMemberViewsRepository.waitForClientCoMemberViewChangesIdle(),
            groupStateSnapshotsRepository.waitForGroupStateSnapshotChangesIdle()
        ]);
        await this.waitForStateRepositoryObserverTasks();
    }

    private installStateRepositoryObservers(
        next: BrowserStateCacheLifecycle.ObserverContext
    ): void {
        const { webRtcGroupManager } = next;
        if (this.hasMatchingObserverContext(next)) {
            return;
        }

        // Transfers in flight and held layouts belong to the connection, not to the observer options a room refresh may change.
        if (this.#observerContext === undefined || !isSameObserverConnection(this.#observerContext, next)) {
            this.cancelSnapshotAssemblies();
            this.#deferredOverlayTopologies.clear();
        }
        this.#observersUnsubscribe?.();
        this.#observerContext = next;

        const unsubscribeClient = this.observeClientStateChanges(webRtcGroupManager);
        const unsubscribeCoMembers = this.observeClientCoMemberViewChanges(webRtcGroupManager);
        const unsubscribeGroup = this.observeGroupStateChanges(next);

        this.#observersUnsubscribe = () => {
            unsubscribeClient();
            unsubscribeCoMembers();
            unsubscribeGroup();
            if (this.#observerContext !== undefined && isSameObserverConnection(this.#observerContext, next)) {
                this.#observerContext = undefined;
            }
        };
    }

    private hasMatchingObserverContext(
        next: BrowserStateCacheLifecycle.ObserverContext
    ): boolean {
        const context = this.#observerContext;
        return context !== undefined &&
            isSameObserverConnection(context, next) &&
            isSameBootstrapOverlayPolicy(
                context.bootstrapOverlayPolicy,
                next.bootstrapOverlayPolicy
            ) &&
            context.rereadGroupSnapshots === next.rereadGroupSnapshots &&
            context.groupStateDiagnostics === next.groupStateDiagnostics;
    }

    private observeClientStateChanges(webRtcGroupManager: ClientChangeRtcPort): () => void {
        return clientStateSnapshotsRepository.onClientStateSnapshotChange((change) => {
            const snapshot = change.snapshot;
            if (
                change.kind === ObservableValueEventType.Refreshed ||
                change.manager !== undefined ||
                !snapshot
            ) {
                return;
            }

            return this.trackClientChange(webRtcGroupManager, toClientCoMemberView(snapshot));
        });
    }

    private observeClientCoMemberViewChanges(webRtcGroupManager: ClientChangeRtcPort): () => void {
        return clientCoMemberViewsRepository.onClientCoMemberViewChange((change) => {
            if (change.kind === ObservableValueEventType.Refreshed || change.manager !== undefined || !change.view) {
                return;
            }
            return this.trackClientChange(webRtcGroupManager, change.view);
        });
    }

    /** Any client change, the caller's own heartbeat included, is the RTC manager's periodic reconcile wake. */
    private trackClientChange(webRtcGroupManager: ClientChangeRtcPort, view: ClientCoMemberView): Promise<void> {
        return this.trackStateRepositoryObserverTask((async () => {
            await webRtcGroupManager.ensureAllGroupsConnected();
            await this.notifyStateCacheChange({ clients: [view], groups: [] });
        })());
    }

    private observeGroupStateChanges(context: BrowserStateCacheLifecycle.ObserverContext): () => void {
        const { webRtcGroupManager, sessionId, bootstrapOverlayPolicy, groupStateDiagnostics } = context;
        return groupStateSnapshotsRepository.onGroupStateSnapshotChange((change) => {
            publishGroupStateSnapshotChange(change, groupStateDiagnostics);
            const snapshot = change.snapshot ?? change.previous;
            if (
                change.kind === ObservableValueEventType.Refreshed ||
                change.manager !== undefined ||
                !snapshot
            ) {
                return;
            }
            // Only the page's own renewal wakes, once per room and heartbeat: other members do not multiply the wakes.
            if (isLeaseRenewalOnly(change)) {
                return hasRenewedOwnLease(change, sessionId)
                    ? this.trackStateRepositoryObserverTask(this.notifyStateCacheChange({ clients: [], groups: [] }))
                    : undefined;
            }

            return this.trackStateRepositoryObserverTask((async () => {
                if (change.kind === ObservableValueEventType.Deleted) {
                    this.#deferredOverlayTopologies.discard(snapshot.group);
                    await acceptGroupSnapshotRemoval(snapshot, webRtcGroupManager);
                }
                else {
                    await acceptGroupSnapshotUpdate(
                        snapshot,
                        webRtcGroupManager,
                        bootstrapOverlayPolicy
                    );
                    await adoptDeferredOverlayTopology({
                        groupRef: snapshot.group,
                        sessionId,
                        webRtcGroupManager,
                        deferredTopologies: this.#deferredOverlayTopologies
                    });
                }
                await this.notifyStateCacheChange({ clients: [], groups: [snapshot] });
            })());
        });
    }

    private trackStateRepositoryObserverTask(task: Promise<void>): Promise<void> {
        const tracked = task.finally(() => {
            this.#observerTasks.delete(tracked);
        });
        this.#observerTasks.add(tracked);
        return tracked;
    }

    private async waitForStateRepositoryObserverTasks(): Promise<void> {
        await Promise.all([...this.#observerTasks]);
    }

    private async notifyStateCacheChange(change: StateCacheChange): Promise<void> {
        await this.#changeNotifications.publishConcurrent(change, (error) => {
            console.error('Error notifying state cache listener', error);
        });
    }

    private readActiveStateCacheScope(initialScope: StateScope): StateScope {
        return this.#observerContext?.scope ?? initialScope;
    }
}

function isSameObserverConnection(
    left: BrowserStateCacheLifecycle.ObserverContext,
    right: BrowserStateCacheLifecycle.ObserverContext
): boolean {
    return left.webRtcGroupManager === right.webRtcGroupManager &&
        left.sessionId === right.sessionId &&
        isSameStateScope(left.scope, right.scope);
}

function isLeaseRenewalOnly(
    { previous, snapshot }: groupStateSnapshotsRepository.GroupStateSnapshotChange
): boolean {
    return previous !== undefined &&
        snapshot !== undefined &&
        previous.activeSessions.length === snapshot.activeSessions.length &&
        isGroupHeartbeatSnapshotRenewal(previous, snapshot);
}

function hasRenewedOwnLease(
    { previous, snapshot }: groupStateSnapshotsRepository.GroupStateSnapshotChange,
    sessionId: string
): boolean {
    return getLeaseEnd(snapshot, sessionId) > getLeaseEnd(previous, sessionId);
}

function getLeaseEnd(snapshot: GroupSnapshot | undefined, sessionId: string): number {
    return snapshot?.activeSessions.find((session) => session.sessionId === sessionId)?.expiresAtEpochMs ?? 0;
}

/** The cache already holds the change; a failing diagnostic must not reach the adoption. */
function publishGroupStateSnapshotChange(
    change: groupStateSnapshotsRepository.GroupStateSnapshotChange,
    sink: GroupStateSnapshotChangeSink
): void {
    try {
        sink(change);
    }
    catch (error) {
        console.error('Error publishing a group state change', error);
    }
}

function resolveStateCacheScope(options: StateCacheScopeOptions): StateScope {
    return options.scope ?? {
        applicationId: DEFAULT_STATE_APPLICATION_ID,
        workspaceId: DEFAULT_STATE_WORKSPACE_ID
    };
}

export const browserStateCacheLifecycle: BrowserStateCacheLifecyclePort = new BrowserStateCacheLifecycle();
