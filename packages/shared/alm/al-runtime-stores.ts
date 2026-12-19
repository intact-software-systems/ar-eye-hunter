import { Temporal } from '@js-temporal/polyfill';
import {
    createPassThroughIndexedDbOperationObserver,
    type IndexedDbOperationObserver
} from '../persistence/indexed-db-operation-observer.ts';
import { IndexedDbStringPersistenceProvider } from '../persistence/indexed-db-string-persistence-provider.ts';
import type { IndexedDbTransactionTimings } from '../persistence/indexed-db-transaction-timings.ts';
import { InMemoryQueueBox } from '../queuebox/in-memory-queue-box.ts';
import type { Timers } from '../resilience/timers.ts';
import {
    createInMemoryALAdmissionState,
    InMemoryAdmissionBackend
} from './al-admission-backend.ts';
import type { ALAdmissionWorkBackend } from './al-admission-work-backend.ts';
import type { ALRuntimeStoreRetentionConfig } from './ALStoreRetention.ts';
import { DEFAULT_AL_REPOSITORY_TTL_MS, normalizeALRuntimeStoreRetention } from './ALStoreRetention.ts';
import type { ALCheckpointWriter } from './checkpoint/al-checkpoint-writer.ts';
import { ALCheckpoint, type ALCheckpointStorage } from './checkpoint/al-checkpoint.ts';
import type { ALInboundDeliveredMarkersReport } from './inbound/admission/evict-al-inbound-delivered-markers-past-cap.ts';
import type { ALInboundOrderingTracksReport } from './inbound/admission/evict-al-inbound-ordering-tracks-past-cap.ts';
import { evictTerminalVolatileInboundMessages } from './inbound/admission/evict-terminal-volatile-inbound-messages.ts';
import {
    createALInboundAdmissionStore,
    createVolatileALInboundAdmissionStore,
    type CreateALInboundAdmissionStoreInput
} from './inbound/al-inbound-admission-store.ts';
import type {
    ALInboundRuntimeStores,
    ALVolatileInboundRuntimeStores
} from './inbound/al-inbound-message-runtime.ts';
import { IndexedDbAdmissionBackend } from './indexed-db-admission-backend.ts';
import {
    AL_ADMISSION_SCHEMA_ID,
    ALStorageResetListeners,
    createPassThroughALStorageResetSink,
    type ALStorageResetEvent
} from './open-indexed-db-admission-database.ts';

import { toALOutboundAdmissionNamespace } from './outbound/admission/al-outbound-admission-keys.ts';
import {
    createALOutboundAdmissionStore,
    createVolatileALOutboundAdmissionStore,
    type ALOutboundPreparedMessageDecoder,
    type CreateALOutboundAdmissionStoreInput
} from './outbound/admission/al-outbound-admission-store.ts';
import type {
    ALCheckpointOutboundRuntimeStores,
    ALOutboundRuntimeStores,
    ALVolatileOutboundRuntimeStores
} from './outbound/al-outbound-message-runtime.ts';
import type { ALRuntimeStorage } from './storage/al-runtime-storage.ts';
import type { ALStorageConnectOpenings } from './storage/al-storage-connect-openings.ts';
import { createPassThroughALStorageEventSink } from './storage/al-storage-event.ts';
import { ALStorageHealth } from './storage/al-storage-health.ts';
import {
    createALStorageRecoveryReporter,
    type ALStorageRecoveryLane,
    type ALStorageRecoveryReporter
} from './storage/al-storage-recovery-reporter.ts';
import type { ALVolatileSessionBudget } from './volatile-budget/al-volatile-session-budget.ts';
import type { ALDurableWorkOwnership } from './work/al-durable-work-ownership.ts';

export interface CreateInMemoryALRuntimeStoresInput {
    /** Present when a middleware owns the databases its store factories create. */
    readonly runtimeStorage?: ALRuntimeStorage;
    readonly nowMs: () => number;
    readonly workNowMs: () => number;
    readonly namespace: string;
    readonly canonicalScope?: string;
    /** The ordering-head namespace the session's carrier pairs share over one store; absent, the pair's own. */
    readonly orderingHeadNamespace?: string;
    /** The supersedence namespace pairs that share no head share over one store; absent, beside the heads. */
    readonly supersedenceNamespace?: string;
    /**
     * The store namespace of the session's carrier pair that records sent positions, read by its WS leg; absent, none.
     */
    readonly recordingCarrierNamespace?: string;
    /** Absent, each inbound resolve builds its own backend; present, every resolve shares it. */
    readonly inboundBackend?: ALAdmissionWorkBackend;
    readonly outboundBackend?: ALAdmissionWorkBackend;
    readonly orderingTrackTtlMs: number;
    readonly supersedenceTrackTtlMs: number;
    readonly retention: ALRuntimeStoreRetentionConfig | undefined;
    /** The most ordering snapshots an inbound pair keeps (D191); `undefined` keeps every track until its TTL. */
    readonly maxOrderingTracks: number | undefined;
    /** Where an inbound pair states its ordering snapshots (D191); absent where nothing reads the count. */
    readonly reportOrderingTracks?: ALInboundOrderingTracksReport;
    /** The most delivered markers an inbound pair keeps; `undefined` keeps every marker until its expiry. */
    readonly maxDeliveredMarkers: number | undefined;
    /** Where an inbound pair states its delivered markers; absent where nothing reads the count. */
    readonly reportDeliveredMarkers?: ALInboundDeliveredMarkersReport;
}

export interface CreateInMemoryALOutboundRuntimeStoresInput<TPrepared> extends CreateInMemoryALRuntimeStoresInput {
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
}

export interface CreateIndexedDbALRuntimeStoresInput extends CreateInMemoryALRuntimeStoresInput {
    readonly dbName: string | undefined;
    readonly observer: IndexedDbOperationObserver;
    readonly schemaId: string;
    readonly onStorageReset: (event: ALStorageResetEvent) => void;
    /** The health the pair's lanes record into; `undefined` when no one reads it. */
    readonly storageHealth: ALStorageHealth | undefined;
    /** The openings of the connect whose stores share the database; `undefined` for a pair of no connect. */
    readonly connectOpenings: ALStorageConnectOpenings | undefined;
    /** The page's recorder of the database's transactions; `undefined` when the page's diagnostics are off. */
    readonly transactionTimings: IndexedDbTransactionTimings | undefined;
}

export interface CreateIndexedDbALOutboundRuntimeStoresInput<TPrepared> extends CreateIndexedDbALRuntimeStoresInput {
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
}

export interface CreateDefaultALOutboundRuntimeStoresInput<TPrepared> extends CreateDefaultALRuntimeStoresInput {
    readonly decodePrepared: ALOutboundPreparedMessageDecoder<TPrepared>;
}

export interface CreateDefaultALRuntimeStoresInput {
    readonly runtimeStorage?: ALRuntimeStorage;
    readonly nowMs?: () => number;
    readonly workNowMs?: () => number;
    readonly namespace?: string;
    readonly canonicalScope?: string;
    /** The ordering-head namespace the session's carrier pairs share over one store; absent, the pair's own. */
    readonly orderingHeadNamespace?: string;
    /** The supersedence namespace pairs that share no head share over one store; absent, beside the heads. */
    readonly supersedenceNamespace?: string;
    /**
     * The store namespace of the session's carrier pair that records sent positions, read by its WS leg; absent, none.
     */
    readonly recordingCarrierNamespace?: string;
    /** Absent, each inbound resolve builds its own backend; present, every resolve shares it. */
    readonly inboundBackend?: ALAdmissionWorkBackend;
    readonly outboundBackend?: ALAdmissionWorkBackend;
    readonly dbName?: string;
    readonly orderingTrackTtlMs?: number;
    readonly supersedenceTrackTtlMs?: number;
    readonly retention?: ALRuntimeStoreRetentionConfig;
    readonly observer?: IndexedDbOperationObserver;
    readonly schemaId?: string;
    readonly onStorageReset?: (event: ALStorageResetEvent) => void;
    readonly storageHealth?: ALStorageHealth;
    readonly connectOpenings?: ALStorageConnectOpenings;
    /** Absent, nothing records the transactions of the pair's database: the page's diagnostics are off. */
    readonly transactionTimings?: IndexedDbTransactionTimings;
    /** Absent, an inbound pair keeps every track until its TTL; only the browser's pairs pass a cap (D191). */
    readonly maxOrderingTracks?: number;
    readonly reportOrderingTracks?: ALInboundOrderingTracksReport;
    /** Absent, an inbound pair keeps every marker until its expiry; only the browser's pairs pass a cap. */
    readonly maxDeliveredMarkers?: number;
    readonly reportDeliveredMarkers?: ALInboundDeliveredMarkersReport;
}

const DEFAULT_NAMESPACE = 'al-runtime';
const DEFAULT_INDEXED_DB_NAME = 'rallar-al-runtime';

function createInMemoryALInboundRuntimeStores(
    input: CreateInMemoryALRuntimeStoresInput
): ALInboundRuntimeStores {
    const backend = input.inboundBackend ??
        createInMemoryALAdmissionBackend(input.nowMs, input.workNowMs);
    return {
        admissionStore: createALInboundAdmissionStore(toInMemoryALInboundAdmissionStoreInput(input, backend)),
        workQueue: backend.workQueue
    };
}

function createInMemoryALOutboundRuntimeStores<TPrepared>(
    input: CreateInMemoryALOutboundRuntimeStoresInput<TPrepared>
): ALOutboundRuntimeStores<TPrepared> {
    const backend = input.outboundBackend ??
        createInMemoryALAdmissionBackend(input.nowMs, input.workNowMs);
    return {
        admissionStore: createALOutboundAdmissionStore(toInMemoryALOutboundAdmissionStoreInput(input, backend)),
        workQueue: backend.workQueue
    };
}

function createIndexedDbALInboundRuntimeStores(
    input: CreateIndexedDbALRuntimeStoresInput
): ALInboundRuntimeStores {
    if (input.inboundBackend !== undefined) {
        return toIndexedDbALInboundRuntimeStores(input, input.inboundBackend, undefined);
    }
    const backend = createIndexedDbAdmissionBackend(input, 'inbound', input.onStorageReset);
    const storageHealth = input.storageHealth;
    const createStorageRecovery = storageHealth === undefined
        ? undefined
        : (lane: ALStorageRecoveryLane) =>
            createALStorageRecoveryReporter({
                getStorageOpening: () => backend.getStorageOpening(),
                getReservationExpiredDeleteCount: () =>
                    backend.workQueue.getReservationExpiredDeleteCount(lane.workTypeId),
                storageHealth,
                lane: lane.name
            });
    return toIndexedDbALInboundRuntimeStores(input, backend, createStorageRecovery);
}

function createIndexedDbALOutboundRuntimeStores<TPrepared>(
    input: CreateIndexedDbALOutboundRuntimeStoresInput<TPrepared>
): ALOutboundRuntimeStores<TPrepared> {
    // Only a backend this factory opens reports its resets and its recovery here; a supplied one reports to its opener.
    if (input.outboundBackend !== undefined) {
        return toIndexedDbALOutboundRuntimeStores(input, input.outboundBackend, {
            storageResets: undefined,
            storageRecovery: undefined,
            transactionTimings: undefined
        });
    }
    const storageResets = new ALStorageResetListeners();
    const backend = createIndexedDbAdmissionBackend(input, 'outbound', (event) => {
        storageResets.notify(event);
        input.onStorageReset(event);
    });
    const storageHealth = input.storageHealth;
    const storageRecovery = storageHealth === undefined ? undefined : createALStorageRecoveryReporter({
        getStorageOpening: () => backend.getStorageOpening(),
        getReservationExpiredDeleteCount: () => backend.workQueue.getReservationExpiredDeleteCount(undefined),
        storageHealth,
        lane: undefined
    });
    return toIndexedDbALOutboundRuntimeStores(input, backend, {
        storageResets,
        storageRecovery,
        transactionTimings: input.transactionTimings
    });
}

/** Which store of the namespace a backend serves: its store namespace's suffix, and the owner its transactions name. */
type IndexedDbALRuntimePair = 'inbound' | 'outbound' | 'checkpoint';

function createIndexedDbAdmissionBackend(
    input: CreateIndexedDbALRuntimeStoresInput,
    pair: IndexedDbALRuntimePair,
    onStorageReset: (event: ALStorageResetEvent) => void
): IndexedDbAdmissionBackend {
    const { transactionTimings } = input;
    const backend = new IndexedDbAdmissionBackend({
        dbName: input.dbName ?? DEFAULT_INDEXED_DB_NAME,
        storeName: IndexedDbStringPersistenceProvider.DEFAULT_STORE_NAME,
        nowMs: input.nowMs,
        workNowMs: input.workNowMs,
        newWriteToken: crypto.randomUUID.bind(crypto),
        observer: input.observer,
        transactionTimings: transactionTimings === undefined ? undefined : { timings: transactionTimings, owner: pair },
        schemaId: input.schemaId,
        onStorageReset,
        connectOpening: input.connectOpenings === undefined
            ? undefined
            : { openings: input.connectOpenings, storeNamespace: `${input.namespace}:${pair}` }
    });
    input.runtimeStorage?.ownBackend(backend);
    return backend;
}

function toIndexedDbALInboundRuntimeStores(
    input: CreateIndexedDbALRuntimeStoresInput,
    backend: ALAdmissionWorkBackend,
    createStorageRecovery: ((lane: ALStorageRecoveryLane) => ALStorageRecoveryReporter) | undefined
): ALInboundRuntimeStores {
    return {
        storageHealth: input.storageHealth,
        createStorageRecovery,
        admissionStore: createALInboundAdmissionStore({
            nowMs: input.nowMs,
            namespace: `${input.namespace}:inbound:admission`,
            backend,
            orderingTrackTtlMs: input.orderingTrackTtlMs,
            supersedenceTrackTtlMs: input.supersedenceTrackTtlMs,
            retention: normalizeALRuntimeStoreRetention(input.retention),
            maxOrderingTracks: input.maxOrderingTracks,
            reportOrderingTracks: input.reportOrderingTracks,
            maxDeliveredMarkers: input.maxDeliveredMarkers,
            reportDeliveredMarkers: input.reportDeliveredMarkers
        }),
        workQueue: backend.workQueue
    };
}

/** The relays a factory-opened pair carries; all absent for a backend its caller opened. */
interface IndexedDbALOutboundRelays {
    readonly storageResets: ALStorageResetListeners | undefined;
    readonly storageRecovery: ALStorageRecoveryReporter | undefined;
    /** The recorder the pair's own backend was opened with, which observes no backend its caller opened. */
    readonly transactionTimings: IndexedDbTransactionTimings | undefined;
}

function toIndexedDbALOutboundRuntimeStores<TPrepared>(
    input: CreateIndexedDbALOutboundRuntimeStoresInput<TPrepared>,
    backend: ALAdmissionWorkBackend,
    relays: IndexedDbALOutboundRelays
): ALOutboundRuntimeStores<TPrepared> {
    return {
        ...relays,
        storageHealth: input.storageHealth,
        admissionStore: createALOutboundAdmissionStore({
            nowMs: input.nowMs,
            namespace: toALOutboundAdmissionNamespace(input.namespace),
            canonicalScope: input.canonicalScope ?? input.namespace,
            orderingHeadNamespace: input.orderingHeadNamespace,
            supersedenceNamespace: input.supersedenceNamespace,
            recordingCarrierNamespace: toALOutboundRecordingCarrierNamespace(input),
            backend,
            supersedenceTrackTtlMs: input.supersedenceTrackTtlMs,
            retention: normalizeALRuntimeStoreRetention(input.retention),
            decodePrepared: input.decodePrepared
        }),
        workQueue: backend.workQueue
    };
}

export function createDefaultInMemoryALInboundRuntimeStores(
    options: CreateDefaultALRuntimeStoresInput = {}
): ALInboundRuntimeStores {
    return createInMemoryALInboundRuntimeStores(toDefaultInMemoryInput(options));
}

export function createDefaultInMemoryALOutboundRuntimeStores<TPrepared>(
    options: CreateDefaultALOutboundRuntimeStoresInput<TPrepared>
): ALOutboundRuntimeStores<TPrepared> {
    return createInMemoryALOutboundRuntimeStores({
        ...toDefaultInMemoryInput(options),
        decodePrepared: options.decodePrepared
    });
}

/**
 * The memory a session's volatile outbound pairs are built over (ruling 10), one per session. One backend, so a
 * supersedence key's latest row under the pairs' shared `supersedenceNamespace` is one row for every carrier, as the
 * durable pairs' one database makes it; every other row stays in its pair's own namespace, heads included, since the
 * volatile lane mints no sequence (a sequenced room send runs on the durable lane). One sweep, the backend's,
 * which any pair's lane may run: a row's expiry is its own, and `read` and `list` already drop an expired row whichever
 * pair meets it. One budget, the session's. Nothing disposes it: a lane's disposal leaves the backend to the other
 * pairs, and it is garbage with the last of them.
 */
export interface ALVolatileOutboundMemory {
    readonly backend: InMemoryAdmissionBackend;
    readonly budget: ALVolatileSessionBudget | undefined;
}

export function createVolatileALOutboundMemory(
    clocks: Pick<CreateDefaultALRuntimeStoresInput, 'nowMs' | 'workNowMs'>,
    budget: ALVolatileSessionBudget | undefined
): ALVolatileOutboundMemory {
    const { nowMs, workNowMs } = toDefaultInMemoryInput(clocks);
    return { backend: createInMemoryALAdmissionBackend(nowMs, workNowMs), budget };
}

/** A memory pair a carrier routes volatile admissions to, over its session's memory; it persists nothing. */
export function createVolatileALOutboundRuntimeStores<TPrepared>(
    options: CreateDefaultALOutboundRuntimeStoresInput<TPrepared>,
    memory: ALVolatileOutboundMemory
): ALVolatileOutboundRuntimeStores<TPrepared> {
    const input = { ...toDefaultInMemoryInput(options), decodePrepared: options.decodePrepared };
    const { backend } = memory;
    return {
        admissionStore: createVolatileALOutboundAdmissionStore(
            toInMemoryALOutboundAdmissionStoreInput(input, backend),
            'volatile'
        ),
        workQueue: backend.workQueue,
        evictExpired: () => backend.evictExpired(),
        budget: memory.budget
    };
}

export interface CreateCheckpointALOutboundRuntimeStoresInput<TPrepared>
    extends CreateDefaultALOutboundRuntimeStoresInput<TPrepared>, ALCheckpointWriter.Settings {
    /** The connect's claim: only the runtime that owns the session's durable work saves and restores. */
    readonly ownership: ALDurableWorkOwnership;
    readonly timers: Pick<Timers, 'schedule'>;
}

/**
 * The memory pair a browser carrier routes checkpointed admissions to, and its checkpoint: the rows a
 * durable pair writes, saved under this pair's own namespace, which is also its canonical scope (two
 * memory pairs never save one row), in the session's database. Built once per connect, under its claim.
 */
export function createCheckpointALOutboundRuntimeStores<TPrepared>(
    options: CreateCheckpointALOutboundRuntimeStoresInput<TPrepared>
): ALCheckpointOutboundRuntimeStores<TPrepared> {
    const defaults = toDefaultInMemoryInput(options);
    const input = { ...defaults, canonicalScope: defaults.namespace, decodePrepared: options.decodePrepared };
    const memory = createInMemoryALAdmissionBackend(input.nowMs, input.workNowMs);
    const admissionStore = createVolatileALOutboundAdmissionStore(
        toInMemoryALOutboundAdmissionStoreInput(input, memory),
        'checkpoint'
    );
    const checkpoint = new ALCheckpoint({
        storage: toALCheckpointStorage(options, memory, admissionStore.namespace),
        ownership: options.ownership,
        nowMs: input.nowMs,
        workNowMs: input.workNowMs
    });
    options.runtimeStorage?.ownCheckpoint(checkpoint);
    return {
        admissionStore,
        workQueue: memory.workQueue,
        storageRecovery: checkpoint,
        evictExpired: () => memory.evictExpired(),
        checkpoint
    };
}

function toALCheckpointStorage<TPrepared>(
    options: CreateCheckpointALOutboundRuntimeStoresInput<TPrepared>,
    memory: InMemoryAdmissionBackend,
    workNamespace: string
): ALCheckpointStorage {
    const indexedDb = toDefaultIndexedDbInput(options);
    const { namespace } = indexedDb;
    return {
        memory,
        saved: createIndexedDbAdmissionBackend(indexedDb, 'checkpoint', indexedDb.onStorageReset),
        selection: {
            keyPrefix: `${namespace}:`,
            workRanges: { namespacePrefixes: [workNamespace], canonicalScopes: [namespace] }
        },
        health: options.storageHealth ??
            new ALStorageHealth({ storeId: namespace, storage: createPassThroughALStorageEventSink() }),
        settings: { intervalMs: options.intervalMs, lagBoundMs: options.lagBoundMs },
        newWriteToken: crypto.randomUUID.bind(crypto),
        timers: options.timers
    };
}

/** The session's inbound memory pair, shared by both carriers' volatile lanes; it persists nothing. */
export function createVolatileALInboundRuntimeStores(
    options: CreateDefaultALRuntimeStoresInput,
    budget: ALVolatileSessionBudget | undefined
): ALVolatileInboundRuntimeStores {
    const input = toDefaultInMemoryInput(options);
    const backend = createInMemoryALAdmissionBackend(input.nowMs, input.workNowMs);
    const admissionStore = createVolatileALInboundAdmissionStore(
        toInMemoryALInboundAdmissionStoreInput(input, backend)
    );
    return {
        admissionStore,
        workQueue: backend.workQueue,
        evictExpired: () => {
            backend.evictExpired();
            evictTerminalVolatileInboundMessages(backend, admissionStore.namespace);
        },
        budget
    };
}

function createInMemoryALAdmissionBackend(nowMs: () => number, workNowMs: () => number): InMemoryAdmissionBackend {
    return new InMemoryAdmissionBackend(
        createInMemoryALAdmissionState(
            new InMemoryQueueBox(undefined, () => Temporal.Instant.fromEpochMilliseconds(workNowMs()))
        ),
        nowMs
    );
}

/** The admission namespace the recording carrier pair keeps its rows in, as that pair's own store input derives it. */
function toALOutboundRecordingCarrierNamespace(input: CreateInMemoryALRuntimeStoresInput): string | undefined {
    return input.recordingCarrierNamespace === undefined
        ? undefined
        : toALOutboundAdmissionNamespace(input.recordingCarrierNamespace);
}

function toInMemoryALOutboundAdmissionStoreInput<TPrepared>(
    input: CreateInMemoryALOutboundRuntimeStoresInput<TPrepared>,
    backend: ALAdmissionWorkBackend
): CreateALOutboundAdmissionStoreInput<TPrepared> {
    return {
        nowMs: input.nowMs,
        namespace: toALOutboundAdmissionNamespace(input.namespace),
        canonicalScope: input.canonicalScope ?? input.namespace,
        orderingHeadNamespace: input.orderingHeadNamespace,
        supersedenceNamespace: input.supersedenceNamespace,
        recordingCarrierNamespace: toALOutboundRecordingCarrierNamespace(input),
        backend,
        supersedenceTrackTtlMs: input.supersedenceTrackTtlMs,
        retention: normalizeALRuntimeStoreRetention(input.retention),
        decodePrepared: input.decodePrepared
    };
}

function toInMemoryALInboundAdmissionStoreInput(
    input: CreateInMemoryALRuntimeStoresInput,
    backend: ALAdmissionWorkBackend
): CreateALInboundAdmissionStoreInput {
    return {
        nowMs: input.nowMs,
        namespace: `${input.namespace}:inbound:admission`,
        backend,
        orderingTrackTtlMs: input.orderingTrackTtlMs,
        supersedenceTrackTtlMs: input.supersedenceTrackTtlMs,
        retention: normalizeALRuntimeStoreRetention(input.retention),
        maxOrderingTracks: input.maxOrderingTracks,
        reportOrderingTracks: input.reportOrderingTracks,
        maxDeliveredMarkers: input.maxDeliveredMarkers,
        reportDeliveredMarkers: input.reportDeliveredMarkers
    };
}

export function createDefaultIndexedDbALInboundRuntimeStores(
    options: CreateDefaultALRuntimeStoresInput = {}
): ALInboundRuntimeStores {
    return createIndexedDbALInboundRuntimeStores(toDefaultIndexedDbInput(options));
}

export function createDefaultIndexedDbALOutboundRuntimeStores<TPrepared>(
    options: CreateDefaultALOutboundRuntimeStoresInput<TPrepared>
): ALOutboundRuntimeStores<TPrepared> {
    return createIndexedDbALOutboundRuntimeStores({
        ...toDefaultIndexedDbInput(options),
        decodePrepared: options.decodePrepared
    });
}

function toDefaultInMemoryInput(
    options: CreateDefaultALRuntimeStoresInput
): CreateInMemoryALRuntimeStoresInput {
    return {
        runtimeStorage: options.runtimeStorage,
        nowMs: options.nowMs ?? Date.now,
        workNowMs: options.workNowMs ?? options.nowMs ?? Date.now,
        namespace: options.namespace ?? DEFAULT_NAMESPACE,
        canonicalScope: options.canonicalScope,
        orderingHeadNamespace: options.orderingHeadNamespace,
        supersedenceNamespace: options.supersedenceNamespace,
        recordingCarrierNamespace: options.recordingCarrierNamespace,
        inboundBackend: options.inboundBackend,
        outboundBackend: options.outboundBackend,
        // A receiver remembers a track at least as long as its sender keeps the head, or a silence past it reads as
        // a gap the sender can no longer repair.
        orderingTrackTtlMs: options.orderingTrackTtlMs ?? DEFAULT_AL_REPOSITORY_TTL_MS,
        supersedenceTrackTtlMs: options.supersedenceTrackTtlMs ?? 5 * 60_000,
        retention: options.retention,
        maxOrderingTracks: options.maxOrderingTracks,
        reportOrderingTracks: options.reportOrderingTracks,
        maxDeliveredMarkers: options.maxDeliveredMarkers,
        reportDeliveredMarkers: options.reportDeliveredMarkers
    };
}

function toDefaultIndexedDbInput(
    options: CreateDefaultALRuntimeStoresInput
): CreateIndexedDbALRuntimeStoresInput {
    return {
        ...toDefaultInMemoryInput(options),
        dbName: options.dbName,
        observer: options.observer ?? createPassThroughIndexedDbOperationObserver(),
        schemaId: options.schemaId ?? AL_ADMISSION_SCHEMA_ID,
        onStorageReset: options.onStorageReset ?? createPassThroughALStorageResetSink(),
        storageHealth: options.storageHealth,
        connectOpenings: options.connectOpenings,
        transactionTimings: options.transactionTimings
    };
}
