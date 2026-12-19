import type { RallarDiagnosticsPorts } from '@shared-web/browser/connection/rallar-diagnostics-ports.ts';
import type { CreateDefaultALRuntimeStoresInput } from '@shared/alm/al-runtime-stores.ts';
import {
    createDefaultIndexedDbALInboundRuntimeStores,
    createDefaultIndexedDbALOutboundRuntimeStores,
    createVolatileALInboundRuntimeStores,
    createVolatileALOutboundMemory,
    createVolatileALOutboundRuntimeStores
} from '@shared/alm/al-runtime-stores.ts';
import {
    configureALRuntimeStoreScopes,
    resolveALInboundRuntimeStores,
    resolveALOutboundRuntimeStores,
    type ALRuntimeStoreId,
    type ALRuntimeStoreScope
} from '@shared/alm/ALRuntimeStoreRegistry.ts';
import { AL_INBOUND_MAX_DELIVERED_MARKERS } from '@shared/alm/inbound/admission/evict-al-inbound-delivered-markers-past-cap.ts';
import { AL_INBOUND_MAX_ORDERING_TRACKS } from '@shared/alm/inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts';
import type {
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from '@shared/alm/inbound/al-inbound-message-runtime.ts';
import type {
    ALOutboundRuntimeStores,
    ALVolatileOutboundRuntimeStores
} from '@shared/alm/outbound/al-outbound-message-runtime.ts';
import {
    decodeALOutboundTransportMessage,
    type ALOutboundTransportMessage
} from '@shared/alm/outbound/al-outbound-transport-message.ts';
import { ALStorageConnectOpenings } from '@shared/alm/storage/al-storage-connect-openings.ts';
import {
    toALDeliveredMarkersReport,
    toALOrderingTracksReport,
    toALStorageResetSink,
    type ALStorageEventSink
} from '@shared/alm/storage/al-storage-event.ts';
import { ALStorageHealth } from '@shared/alm/storage/al-storage-health.ts';
import type { ALVolatileSessionBudget } from '@shared/alm/volatile-budget/al-volatile-session-budget.ts';
import type { StateScope } from '@shared/api/state-types.ts';
import { IndexedDbStringPersistenceProvider } from '@shared/persistence/indexed-db-string-persistence-provider.ts';

import {
    toBrowserRtcOverlayALCheckpointRuntimeStoreId,
    toBrowserWsClientALCheckpointRuntimeStoreId
} from './browser-al-checkpoint-store-ids.ts';
import {
    createBrowserALCheckpointOutboundRuntimeStores,
    resolveBrowserALCheckpointSettings,
    type BrowserALCheckpointSettings,
    type BrowserALCheckpointSettingsInput
} from './browser-al-checkpoint-stores.ts';
import {
    toBrowserALRuntimeDbName,
    toBrowserRtcOverlayALRuntimeStoreId,
    toBrowserSessionALInboundRuntimeStoreId,
    toBrowserSessionALOrderingHeadNamespace,
    toBrowserWsClientALRuntimeStoreId
} from './browser-al-runtime-identity.ts';
import {
    BrowserALStorageAvailability,
    toBrowserStoragePersistRequest,
    toInitialALStorageAvailability
} from './browser-al-storage-availability.ts';

interface BrowserALRuntimeOptions extends Omit<CreateDefaultALRuntimeStoresInput, 'dbName' | 'namespace'> {
    readonly dbName: string;
}

export interface ConfigureBrowserALRuntimeStoresInput extends
    Omit<
        BrowserALRuntimeOptions,
        | 'dbName'
        | 'observer'
        | 'onStorageReset'
        | 'storageHealth'
        | 'connectOpenings'
        | 'maxOrderingTracks'
        | 'maxDeliveredMarkers'
        | 'transactionTimings'
    >,
    BrowserALCheckpointSettingsInput {
    readonly scope: StateScope;
    readonly diagnosticsPorts: RallarDiagnosticsPorts;
}

/** Where one connect's stores report, and how its checkpoint lanes run. */
interface BrowserRuntimeStoreReporting {
    readonly storage: ALStorageEventSink;
    /** A checkpoint store's events also reach the connect's availability, which skips its lane on a lag. */
    readonly checkpointStorage: ALStorageEventSink;
    readonly checkpoint: BrowserALCheckpointSettings;
}

function toBrowserRuntimeStoreScopes(
    sessionId: string,
    options: BrowserALRuntimeOptions,
    reporting: BrowserRuntimeStoreReporting
): readonly ALRuntimeStoreScope<ALOutboundTransportMessage>[] {
    const sessionInboundId = toBrowserSessionALInboundRuntimeStoreId(sessionId);
    const inboundOptions: BrowserALRuntimeOptions = {
        ...createBrowserStoreOptions(sessionInboundId, options, reporting.storage),
        maxOrderingTracks: AL_INBOUND_MAX_ORDERING_TRACKS,
        reportOrderingTracks: toALOrderingTracksReport(reporting.storage, sessionInboundId),
        maxDeliveredMarkers: AL_INBOUND_MAX_DELIVERED_MARKERS,
        reportDeliveredMarkers: toALDeliveredMarkersReport(reporting.storage, sessionInboundId)
    };

    return [
        {
            id: sessionInboundId,
            factories: {
                createInboundStores: () => createBrowserALInboundRuntimeStores(sessionInboundId, inboundOptions)
            }
        },
        toBrowserOutboundStoreScope(
            {
                id: toBrowserWsClientALRuntimeStoreId(sessionId),
                checkpointId: toBrowserWsClientALCheckpointRuntimeStoreId(sessionId),
                orderingHeadNamespace: toBrowserSessionALOrderingHeadNamespace(sessionId),
                recordingCarrierNamespace: toBrowserALStoreNamespace(
                    toBrowserRtcOverlayALRuntimeStoreId(sessionId)
                )
            },
            options,
            reporting
        ),
        toBrowserOutboundStoreScope(
            {
                id: toBrowserRtcOverlayALRuntimeStoreId(sessionId),
                checkpointId: toBrowserRtcOverlayALCheckpointRuntimeStoreId(sessionId),
                orderingHeadNamespace: toBrowserSessionALOrderingHeadNamespace(sessionId),
                recordingCarrierNamespace: undefined
            },
            options,
            reporting
        )
    ];
}

interface BrowserOutboundStoreIds {
    readonly id: ALRuntimeStoreId<ALOutboundTransportMessage>;
    readonly checkpointId: ALRuntimeStoreId<ALOutboundTransportMessage>;
    /** The session's ordering heads, which both carriers' durable pairs share; the checkpoint pairs mint nothing. */
    readonly orderingHeadNamespace: string;
    /** The RTC pair's store namespace, whose sent positions the WS pair states to the server; none for the RTC pair. */
    readonly recordingCarrierNamespace: string | undefined;
}

/** An outbound carrier's durable pair and its checkpoint pair, each under its own store id and health. */
function toBrowserOutboundStoreScope(
    ids: BrowserOutboundStoreIds,
    options: BrowserALRuntimeOptions,
    reporting: BrowserRuntimeStoreReporting
): ALRuntimeStoreScope<ALOutboundTransportMessage> {
    const outboundOptions = {
        ...createBrowserStoreOptions(ids.id, options, reporting.storage),
        orderingHeadNamespace: ids.orderingHeadNamespace,
        recordingCarrierNamespace: ids.recordingCarrierNamespace
    };
    const checkpointOptions = createBrowserStoreOptions(ids.checkpointId, options, reporting.checkpointStorage);
    return {
        id: ids.id,
        factories: {
            createOutboundStores: () => createBrowserALOutboundRuntimeStores(ids.id, outboundOptions),
            createCheckpointStores: (ownership) =>
                createBrowserALCheckpointOutboundRuntimeStores(ids.checkpointId, {
                    options: checkpointOptions,
                    settings: reporting.checkpoint,
                    ownership
                })
        }
    };
}

/** One health per store and connect, shared by every resolve of it; its events and resets name the store. */
function createBrowserStoreOptions(
    storeId: string,
    options: BrowserALRuntimeOptions,
    storage: ALStorageEventSink
): BrowserALRuntimeOptions {
    return {
        ...options,
        onStorageReset: toALStorageResetSink(storage, storeId),
        storageHealth: new ALStorageHealth({ storeId, storage })
    };
}

/** Always IndexedDB: without it the pair fails at open, and the connect's availability reads `missing`. */
export function createBrowserALInboundRuntimeStores(
    name: string,
    options: BrowserALRuntimeOptions
): ALInboundRuntimeStores {
    return createDefaultIndexedDbALInboundRuntimeStores({ ...options, namespace: toBrowserALStoreNamespace(name) });
}

/** The store namespace of a browser inbound or outbound pair named `name`. */
function toBrowserALStoreNamespace(name: string): string {
    return `browser:${name}`;
}

/** Always IndexedDB: without it the pair fails at open, and the connect's availability reads `missing`. */
export function createBrowserALOutboundRuntimeStores(
    name: string,
    options: BrowserALRuntimeOptions
): ALOutboundRuntimeStores<ALOutboundTransportMessage> {
    return createDefaultIndexedDbALOutboundRuntimeStores({
        ...options,
        namespace: toBrowserALStoreNamespace(name),
        decodePrepared: decodeALOutboundTransportMessage
    });
}

/** One connect's volatile outbound pairs, one per carrier, over the session's one memory backend. */
export interface BrowserALVolatileOutboundStores {
    readonly wsClient: ALVolatileOutboundRuntimeStores<ALOutboundTransportMessage>;
    readonly rtcOverlay: ALVolatileOutboundRuntimeStores<ALOutboundTransportMessage>;
}

/**
 * Always memory, whatever the browser supports: the pairs the carriers route volatile admissions to. Built once per
 * connect, at its composition root, over one memory backend (ruling 10): a supersedence key's latest row lives under the
 * session's ordering-head namespace and is one row for both carriers, as it is in the durable pairs' database, so a
 * send handed over to WS reads superseded there when a later one on its key stayed on RTC. They share no head: the
 * volatile lane mints no sequence, so no pair reads a floor or a shared position the other would write.
 */
export function createBrowserALVolatileOutboundStores(
    sessionId: string,
    budget: ALVolatileSessionBudget,
    clocks: BrowserVolatileStoreClocks
): BrowserALVolatileOutboundStores {
    const memory = createVolatileALOutboundMemory(clocks, budget);
    const supersedenceNamespace = toBrowserSessionALOrderingHeadNamespace(sessionId);
    const createCarrierStores = (storeId: string) =>
        createVolatileALOutboundRuntimeStores({
            ...clocks,
            namespace: `${toBrowserALStoreNamespace(storeId)}:volatile`,
            supersedenceNamespace,
            decodePrepared: decodeALOutboundTransportMessage
        }, memory);
    return {
        wsClient: createCarrierStores(toBrowserWsClientALRuntimeStoreId(sessionId)),
        rtcOverlay: createCarrierStores(toBrowserRtcOverlayALRuntimeStoreId(sessionId))
    };
}

export interface BrowserVolatileStoreClocks {
    readonly nowMs: () => number;
    readonly workNowMs: () => number;
}

export interface BrowserVolatileInboundDependencies extends BrowserVolatileStoreClocks {
    readonly storage: ALStorageEventSink;
}

/**
 * Always memory: the session's inbound pair for volatile messages, created once per middleware and
 * shared by both carriers (D20). Session cleanup and a storage reset never reach it; it dies with the
 * middleware. It states its ordering snapshots and delivered markers as the lane of the session's store,
 * `<store id>/volatile`.
 */
export function createBrowserALVolatileInboundRuntimeStores(
    name: string,
    budget: ALVolatileSessionBudget,
    dependencies: BrowserVolatileInboundDependencies
): ALVolatileInboundRuntimeStores {
    const { storage, nowMs, workNowMs } = dependencies;
    return createVolatileALInboundRuntimeStores({
        nowMs,
        workNowMs,
        namespace: `browser:${name}:volatile`,
        maxOrderingTracks: AL_INBOUND_MAX_ORDERING_TRACKS,
        reportOrderingTracks: toALOrderingTracksReport(storage, `${name}/volatile`),
        maxDeliveredMarkers: AL_INBOUND_MAX_DELIVERED_MARKERS,
        reportDeliveredMarkers: toALDeliveredMarkersReport(storage, `${name}/volatile`)
    }, budget);
}

export function configureBrowserALRuntimeStores(
    sessionId: string,
    input: ConfigureBrowserALRuntimeStoresInput
): BrowserALStorageAvailability {
    const { diagnosticsPorts, scope, checkpointIntervalMs, checkpointLagBoundMs, ...options } = input;
    const scoped: BrowserALRuntimeOptions = {
        ...options,
        dbName: toBrowserALRuntimeDbName(scope),
        observer: diagnosticsPorts.indexedDbOperationObserver,
        transactionTimings: diagnosticsPorts.transactionTimings,
        canonicalScope: `browser-session:${sessionId}`,
        connectOpenings: new ALStorageConnectOpenings()
    };
    const { storage } = diagnosticsPorts;
    const availability = new BrowserALStorageAvailability({
        initial: toInitialALStorageAvailability(IndexedDbStringPersistenceProvider.isSupported()),
        requestPersist: toBrowserStoragePersistRequest(globalThis.navigator?.storage),
        storage
    });
    configureALRuntimeStoreScopes(toBrowserRuntimeStoreScopes(sessionId, scoped, {
        storage,
        checkpointStorage: (event) => {
            availability.recordCheckpointHealth(event);
            storage(event);
        },
        checkpoint: resolveBrowserALCheckpointSettings({ checkpointIntervalMs, checkpointLagBoundMs })
    }));
    return availability;
}

export function resolveBrowserSessionALInboundRuntimeStores(
    sessionId: string
): ALInboundRuntimeStores {
    return resolveALInboundRuntimeStores(toBrowserSessionALInboundRuntimeStoreId(sessionId));
}

export function resolveBrowserWsClientALOutboundRuntimeStores(
    sessionId: string
): ALOutboundRuntimeStores<ALOutboundTransportMessage> {
    return resolveALOutboundRuntimeStores(toBrowserWsClientALRuntimeStoreId(sessionId));
}

export function resolveBrowserRtcOverlayALOutboundRuntimeStores(
    sessionId: string
): ALOutboundRuntimeStores<ALOutboundTransportMessage> {
    return resolveALOutboundRuntimeStores(toBrowserRtcOverlayALRuntimeStoreId(sessionId));
}
