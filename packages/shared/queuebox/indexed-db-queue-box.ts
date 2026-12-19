import { Temporal } from '@js-temporal/polyfill';
import { readIndexedDbDueEntries, readIndexedDbFairnessEntries } from './read-indexed-db-due-entries.ts';
import { isResourceInboxTopicSelected } from './resource-inbox/is-resource-inbox-topic-selected.ts';

import { EnqueuedType } from '../api/api-config.ts';
import { LatestRepository } from '../cache/LatestRepository.ts';
import type { IndexedDbOperationObserver } from '../persistence/indexed-db-operation-observer.ts';
import { readIndexedDbRequest, readIndexedDbTransaction } from '../persistence/indexed-db-request.ts';
import { IndexedDbConnection, openIndexedDbWithStores } from '../persistence/open-indexed-db.ts';
import type { PersistenceSetItemOptions } from '../persistence/PersistenceProvider.ts';
import { RateLimiter } from '../resilience/rate-limiter.ts';
import { computeIndexedDbFairnessReservation } from './compute-indexed-db-fairness-reservation.ts';
import { computeIndexedDbQueueRelease } from './compute-indexed-db-queue-release.ts';
import { toValidatedResourceInboxReleases } from './compute-resource-inbox-release.ts';
import { hasAdvertisedDequeueWork, type DequeueController } from './dequeue/dequeue-controller.ts';
import {
    decodeStoredResourceEntry,
    decodeStoredResourceEntryValue,
    type StoredResourceEntry
} from './indexed-db-queue-box-entry-codec.ts';
import {
    ComputedIndexedDbQueueMutation,
    computeIndexedDbQueueDelete,
    computeIndexedDbQueuePut,
    computeIndexedDbQueueUnconditionalDelete,
    computeReservedQueueEntry,
    isStoredQueueEntryExpired,
    isStoredQueueEntryReservable,
    isStoredQueueEntryTimedOut
} from './indexed-db-queue-box-entry.ts';
import {
    readDeletableCompletedStoredQueueEntries,
    readExpiredStoredQueueEntries,
    readStoredQueueEntries,
    readStoredQueueEntriesByTypesAndStatuses,
    readStoredQueueEntry,
    readStoredQueueLeaseSweepEntries,
    readStoredQueueWorkPages,
    toIndexedDbQueueStoreDefinition,
    type StoredQueueWorkPage
} from './indexed-db-queue-box-store.ts';
import { IndexedDbQueueWriteConflictError } from './indexed-db-queue-write-conflict-error.ts';
import { matchesQueueBoxCompletedRetention, type QueueBoxCompletedRetention } from './queue-box-completed-retention.ts';
import {
    QueueBoxResourceEntryRepository,
    ResourceInboxFairnessReservationInput,
    ResourceInboxFairnessSelection,
    ResourceInboxFinalizationReservationOptions,
    ResourceInboxFinalizationSelection,
    ResourceInboxRelease,
    ResourceInboxWorkAdvertisementOptions,
    ResourceInboxWorkPage,
    toResourceInboxFairnessReservationOptions,
    toResourceInboxFinalizationReservationOptions,
    toResourceInboxReservationOptions,
    toResourceInboxWorkAdvertisementOptions,
    type QueueBoxWrittenIfAbsent,
    type ResourceInboxReservationObservationRequest,
    type ResourceInboxReservationObservationResult,
    type ResourceInboxReservationRequest,
    type ResourceInboxTimeoutReservationRequest
} from './queue-box-types.ts';
import type { ResourceInboxContextClaim } from './queue-box-types.ts';
import {
    captureResourceEntryObservations,
    hasSameResourceEntryValue,
    resolveResourceEntryObservation,
    resolveResourceInboxWorkPageRequest
} from './resource-entry-observations.ts';
import { toValidatedResourceInboxRenewals } from './resource-inbox/compute-resource-inbox-renewal.ts';
import {
    resolveResourceInboxClaimOrder,
    toCreationOrderedEntries
} from './resource-inbox/resource-inbox-claim-order.ts';
import { ResourceInboxClaimedContexts } from './resource-inbox/resource-inbox-claimed-contexts.ts';
import { toUnavailableReservationObservation } from './resource-inbox/resource-inbox-reservation-observation.ts';
import { ResourceInboxResilience } from './resource-inbox/resource-inbox-resilience.ts';
import {
    COMPLETED_STATUSES,
    EntityStatus,
    Key,
    ResourceEntry,
    toKeyAsString,
    type ResourceEntryKeyString
} from './ResourceEntry.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY } from './ResourceInboxRetryPolicy.ts';
import { writeComputedIndexedDbQueueMutations } from './write-computed-indexed-db-queue-mutations.ts';
import { writeRenewedIndexedDbQueueReservations } from './write-renewed-indexed-db-queue-reservations.ts';

export { IndexedDbQueueWriteConflictError } from './indexed-db-queue-write-conflict-error.ts';

interface IndexedDbReservationCandidateRead {
    readonly allowedTopicIds?: ReadonlySet<string>;
    readonly db: IDBDatabase;
    readonly observations: ReadonlyMap<string, ResourceEntry> | undefined;
    readonly typeIds: Iterable<string>;
    readonly statusIds: Iterable<EntityStatus>;
    readonly maxToReadPerCombination: number;
}

interface IndexedDbClaimCandidateRead extends IndexedDbReservationCandidateRead {
    readonly statusIds: ReadonlySet<EntityStatus>;
    readonly maxAttempts: number;
}

export interface IndexedDbQueueCleanupResult {
    readonly deleted: number;
    /** The pass deleted a whole per-reason budget, so more rows of that kind may remain. */
    readonly saturated: boolean;
}

/** Per-run cap on rows an opportunistic cleanupAsync() pass deletes for each reason. */
export const INDEXED_DB_QUEUE_CLEANUP_MAX_EXPIRED_TO_DELETE = 256;
const INDEXED_DB_QUEUE_CLEANUP_MAX_COMPLETED_TO_DELETE = 256;
/** Retained rows spend pages without spending deletions, so one run also gets a page budget. */
const INDEXED_DB_QUEUE_CLEANUP_MAX_COMPLETED_PAGES = 8;
/** Per-type row budget for advertisement probes, and the least a lease sweep reads per page. */
const INDEXED_DB_QUEUE_PROBE_MAX_TO_READ = 64;

interface IndexedDbQueueComputedWrite<Result> {
    readonly mutations: readonly ComputedIndexedDbQueueMutation[];
    readonly result: Result;
}

export type IndexedDbQueueBoxOptions =
    | Readonly<{
        dbName: string;
        storeName?: string;
        connection?: never;
        completedRetention?: QueueBoxCompletedRetention;
        now?: () => Temporal.Instant;
        observer: IndexedDbOperationObserver;
    }>
    | Readonly<{
        connection: IndexedDbConnection;
        storeName: string;
        dbName?: never;
        completedRetention?: QueueBoxCompletedRetention;
        now?: () => Temporal.Instant;
        observer: IndexedDbOperationObserver;
    }>;

export class IndexedDbQueueBox implements QueueBoxResourceEntryRepository {
    static readonly DEFAULT_STORE_NAME = 'entries';

    readonly #connection: IndexedDbConnection;
    readonly #now: () => Temporal.Instant;
    readonly #storeName: string;
    readonly #completedRetention: QueueBoxCompletedRetention;
    readonly #observer: IndexedDbOperationObserver;
    #reservationExpiredDeleteCount = 0;
    readonly #reservationExpiredDeleteCountByType = new LatestRepository<string, number>();

    readonly #cleanupRateLimiter: RateLimiter = RateLimiter.init(
        ResourceInboxResilience.RATE_LIMITER_RESERVED_TIMEOUT_SLIDING_WINDOW_DURATION_MS,
        ResourceInboxResilience.MAX_NUM_CLEANUP_IN_WINDOW
    );

    constructor(options: IndexedDbQueueBoxOptions) {
        this.#observer = options.observer;
        this.#now = options.now ?? Temporal.Now.instant;
        this.#completedRetention = {
            typeIds: [...options.completedRetention?.typeIds ?? []],
            topicIds: [...options.completedRetention?.topicIds ?? []]
        };
        this.#storeName = options.storeName ?? IndexedDbQueueBox.DEFAULT_STORE_NAME;
        if (options.connection !== undefined) {
            this.#connection = options.connection;
            return;
        }
        const dbName = options.dbName;
        if (typeof dbName !== 'string' || dbName.length === 0) {
            throw new TypeError('IndexedDbQueueBox requires an explicit database name or connection');
        }
        this.#connection = new IndexedDbConnection(async () => {
            if (!IndexedDbQueueBox.isSupported()) {
                throw new Error('IndexedDB is not available in this runtime');
            }
            return await openIndexedDbWithStores(dbName, [toIndexedDbQueueStoreDefinition(this.#storeName)]);
        });
    }

    static isSupported(): boolean {
        return typeof indexedDB !== 'undefined';
    }

    async readWorkPage(input: ResourceInboxWorkPage.Request): Promise<ResourceInboxWorkPage> {
        const [page] = await this.readWorkPages([input]);
        return page;
    }

    /** One transaction serves every request, so a readiness scan is one operation, not one per page. */
    async readWorkPages(inputs: readonly ResourceInboxWorkPage.Request[]): Promise<readonly ResourceInboxWorkPage[]> {
        const operation = this.#connection.beginOperation();
        try {
            if (inputs.length === 0) {
                return [];
            }
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-page' });
            if (decision instanceof Promise) {
                await decision;
            }
            const requests = inputs.map((input) => toValidatedWorkPageRequest(input));
            const db = await operation.open();
            const pages = await readStoredQueueWorkPages({
                db,
                storeName: this.#storeName,
                requests,
                now: this.#now()
            });
            return pages.map((page, index) => toResourceInboxWorkPage(page, requests[index]));
        }
        finally {
            operation.release();
        }
    }

    /** The opportunistic sweep hot paths trigger: rate limited, so it runs at most once per window. */
    cleanup(): void {
        if (this.#connection.isClosed || !this.#cleanupRateLimiter.allow()) {
            return;
        }
        void this.cleanupAsync().catch((e) => {
            console.error('Failed to cleanup IndexedDB queue entries', e);
        });
    }

    /**
     * One bounded pass. A pass that deletes a whole per-reason budget reports `saturated`, so a
     * caller that owns a bound of its own can run the next pass instead of leaving the remainder
     * until some later trigger.
     */
    async cleanupAsync(): Promise<IndexedDbQueueCleanupResult> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-cleanup' });
            if (decision instanceof Promise) {
                await decision;
            }
            const db = await operation.open();
            const now = this.#now();
            const expired = await this.#readExpiredEntries(db, now);
            const completed = await readDeletableCompletedStoredQueueEntries({
                db,
                storeName: this.#storeName,
                statusIds: COMPLETED_STATUSES,
                endAtOrBeforeEpochMs: Number(now.epochMilliseconds),
                maxToDelete: INDEXED_DB_QUEUE_CLEANUP_MAX_COMPLETED_TO_DELETE,
                maxPages: INDEXED_DB_QUEUE_CLEANUP_MAX_COMPLETED_PAGES,
                isDeletable: (stored) => !matchesQueueBoxCompletedRetention(stored, this.#completedRetention)
            });
            // A row can be expired and terminal at once; a duplicate key rejects the whole write.
            const toDelete = new Map<ResourceEntryKeyString, StoredResourceEntry>(
                [...expired, ...completed].map((stored) => [stored.keyString, stored])
            );
            const deleted = await this.#write(db, {
                mutations: [...toDelete.values()].map(computeIndexedDbQueueDelete),
                result: toDelete.size
            });
            return {
                deleted,
                saturated: expired.length >= INDEXED_DB_QUEUE_CLEANUP_MAX_EXPIRED_TO_DELETE ||
                    completed.length >= INDEXED_DB_QUEUE_CLEANUP_MAX_COMPLETED_TO_DELETE
            };
        }
        finally {
            operation.release();
        }
    }

    async enqueue(resourceEntry: ResourceEntry): Promise<ResourceEntry | undefined> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-write' });
            if (decision instanceof Promise) {
                await decision;
            }
            const db = await operation.open();
            const keyString = toKeyAsString(resourceEntry.key);
            const stored = await readStoredQueueEntry(db, this.#storeName, keyString);
            return await this.#write(db, {
                mutations: [computeIndexedDbQueuePut(stored, resourceEntry)],
                result: stored ? decodeStoredResourceEntry(stored) : undefined
            });
        }
        finally {
            operation.release();
        }
    }

    async enqueueIfAbsent(resourceEntry: ResourceEntry): Promise<ResourceEntry> {
        return (await this.writeIfAbsent(resourceEntry)).entry;
    }

    async writeIfAbsent(resourceEntry: ResourceEntry): Promise<QueueBoxWrittenIfAbsent> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-write' });
            if (decision instanceof Promise) {
                await decision;
            }
            const db = await operation.open();
            const stored = await readStoredQueueEntry(
                db,
                this.#storeName,
                toKeyAsString(resourceEntry.key)
            );
            if (stored && !isStoredQueueEntryExpired(stored, this.#now())) {
                return { entry: decodeStoredResourceEntry(stored), created: false };
            }
            return await this.#writeAbsent(db, stored, resourceEntry);
        }
        finally {
            operation.release();
        }
    }

    async replaceIfObserved(
        expected: ResourceEntry,
        replacement: ResourceEntry
    ): Promise<ResourceEntry | null> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-write' });
            if (decision instanceof Promise) {
                await decision;
            }
            if (toKeyAsString(expected.key) !== toKeyAsString(replacement.key)) {
                throw new TypeError('Queue replacement key differs from its observation');
            }
            const db = await operation.open();
            const keyString = toKeyAsString(expected.key);
            const stored = await readStoredQueueEntry(db, this.#storeName, keyString);
            if (
                !stored ||
                isStoredQueueEntryExpired(stored, this.#now()) ||
                !hasSameResourceEntryValue(decodeStoredResourceEntry(stored), expected)
            ) {
                return null;
            }

            const computed = {
                mutations: [computeIndexedDbQueuePut(stored, replacement)],
                result: replacement
            };
            try {
                return await this.#write(db, computed);
            }
            catch (error) {
                if (error instanceof IndexedDbQueueWriteConflictError) {
                    return null;
                }
                throw error;
            }
        }
        finally {
            operation.release();
        }
    }

    async releaseEntries(releases: readonly ResourceInboxRelease[]): Promise<Map<Key, ResourceEntry>> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-release' });
            if (decision instanceof Promise) {
                await decision;
            }
            const validated = toValidatedResourceInboxReleases(releases);
            if (validated.length === 0) {
                return new Map<Key, ResourceEntry>();
            }

            const db = await operation.open();
            const releasedAt = this.#now();
            const keyStrings = validated.map((release) => toKeyAsString(release.entry.key));
            const storedEntries = await readStoredQueueEntries(db, this.#storeName, keyStrings);
            const currentEntries = new Map(
                [...storedEntries].map(([key, stored]) => [key, decodeStoredResourceEntry(stored)])
            );
            const computed = computeIndexedDbQueueRelease({
                currentEntries,
                releasedAt,
                releases: validated,
                storedEntries
            });
            if (computed.right === undefined) {
                throw computed.left;
            }
            return await this.#write(db, computed.right);
        }
        finally {
            operation.release();
        }
    }

    async renewReservations(
        observed: readonly ResourceEntry[],
        outliveTs: Temporal.Duration
    ): Promise<Map<Key, ResourceEntry>> {
        const validated = toValidatedResourceInboxRenewals(observed);
        if (validated.length === 0) {
            return new Map<Key, ResourceEntry>();
        }
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-write' });
            if (decision instanceof Promise) {
                await decision;
            }
            const db = await operation.open();
            return await writeRenewedIndexedDbQueueReservations({
                db,
                storeName: this.#storeName,
                observed: validated,
                renewal: { renewedAt: this.#now(), outliveTs }
            });
        }
        finally {
            operation.release();
        }
    }

    /** An observed claim reads exactly the rows it observed; an unobserved one reads type/status pages. */
    async #readReservationCandidates(
        input: IndexedDbReservationCandidateRead
    ): Promise<readonly StoredResourceEntry[]> {
        return input.observations === undefined
            ? await readStoredQueueEntriesByTypesAndStatuses({
                db: input.db,
                storeName: this.#storeName,
                typeIds: input.typeIds,
                statusIds: input.statusIds,
                allowedTopicIds: input.allowedTopicIds,
                maxToReadPerCombination: input.maxToReadPerCombination
            })
            : await this.#readObservedCandidates(input.db, input.observations, input.allowedTopicIds);
    }

    /** The rows a claim observed, as the store holds them now, less those of a topic the claim may not take. */
    async #readObservedCandidates(
        db: IDBDatabase,
        observations: ReadonlyMap<string, ResourceEntry>,
        allowedTopicIds: ReadonlySet<string> | undefined
    ): Promise<readonly StoredResourceEntry[]> {
        const observed = await readStoredQueueEntries(
            db,
            this.#storeName,
            [...observations.values()].map((entry) => toKeyAsString(entry.key))
        );
        return [...observed.values()].filter((entry) =>
            isResourceInboxTopicSelected(entry.key.topicId, allowedTopicIds)
        );
    }

    /**
     * A claim's candidates in its claim order: an observed claim's rows as observed; a due claim's due rows only,
     * earliest first; a creation claim's key pages, ordered by creation.
     */
    async #readClaimCandidates(
        input: IndexedDbClaimCandidateRead,
        now: Temporal.Instant
    ): Promise<readonly StoredResourceEntry[]> {
        if (input.observations !== undefined) {
            return await this.#readReservationCandidates(input);
        }
        if (resolveResourceInboxClaimOrder(input.statusIds) === 'creation') {
            const read = await this.#readReservationCandidates(input);
            return toCreationOrderedEntries(read, (stored) => Temporal.PlainDateTime.from(stored.audit.createdTs));
        }
        return await readIndexedDbDueEntries({
            db: input.db,
            typeIds: input.typeIds,
            statusIds: input.statusIds,
            maxToReadPerCombination: input.maxToReadPerCombination,
            storeName: this.#storeName,
            now,
            maxAttempts: input.maxAttempts,
            allowedTopicIds: input.allowedTopicIds
        });
    }

    async reserveTimeoutEntries(
        { typeIds, reservationInput, timeSinceStartTs, observedEntries, excludedContextIds }:
            ResourceInboxTimeoutReservationRequest
    ): Promise<Map<Key, ResourceEntry>> {
        const operation = this.#connection.beginOperation();
        try {
            const { maxToReserve, maxAttempts, allowedTopicIds } = toResourceInboxReservationOptions(
                reservationInput,
                DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts
            );
            const observations = captureResourceEntryObservations(observedEntries);
            if (observations?.size === 0 || maxToReserve === 0) {
                return new Map();
            }
            const db = await operation.open();
            const now = this.#now();
            const isReservable = (stored: StoredResourceEntry) =>
                isResourceInboxTopicSelected(stored.key.topicId, allowedTopicIds) &&
                stored.dequeueAudit.attempts < maxAttempts &&
                isStoredQueueEntryTimedOut({ stored, typeIds, duration: timeSinceStartTs, now }) &&
                excludedContextIds?.has(stored.key.contextId) !== true;
            const candidates = observations === undefined
                ? await readStoredQueueLeaseSweepEntries({
                    db,
                    storeName: this.#storeName,
                    typeIds,
                    allowedTopicIds,
                    maxToCountPerType: maxToReserve,
                    maxToReadFirst: Math.max(maxToReserve, INDEXED_DB_QUEUE_PROBE_MAX_TO_READ),
                    isCounted: isReservable
                })
                : await this.#readObservedCandidates(db, observations, allowedTopicIds);
            const selection = computeIndexedDbReservation({
                candidates,
                observations,
                maxToReserve,
                now,
                isReservable
            });
            const decision = this.#observeReservation(selection.mutations);
            if (decision instanceof Promise) {
                await decision;
            }
            return await this.#write(db, { mutations: selection.mutations, result: selection.reserved });
        }
        finally {
            operation.release();
        }
    }

    reserveEntries(
        request: ResourceInboxReservationObservationRequest
    ): Promise<ResourceInboxReservationObservationResult>;
    reserveEntries(request: ResourceInboxReservationRequest): Promise<Map<Key, ResourceEntry>>;
    async reserveEntries(
        request: ResourceInboxReservationRequest | ResourceInboxReservationObservationRequest
    ): Promise<Map<Key, ResourceEntry> | ResourceInboxReservationObservationResult> {
        const { typeIds, statusIds, reservationInput, observedEntries, contextClaim } = request;
        const operation = this.#connection.beginOperation();
        try {
            const { maxToReserve, maxAttempts, allowedTopicIds } = toResourceInboxReservationOptions(
                reservationInput,
                DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts
            );
            const observations = captureResourceEntryObservations(observedEntries);
            if (observations?.size === 0 || maxToReserve === 0) {
                return 'reservationObservation' in request ? { entries: new Map(), observations: [] } : new Map();
            }
            const db = await operation.open();
            const now = this.#now();
            const candidates = await this.#readClaimCandidates({
                db,
                observations,
                allowedTopicIds,
                typeIds,
                statusIds,
                maxAttempts,
                maxToReadPerCombination: contextClaim === undefined ? maxToReserve : Number.MAX_SAFE_INTEGER
            }, now);
            const selection = computeIndexedDbReservation({
                candidates,
                contextClaim,
                observations,
                maxToReserve,
                now,
                isReservable: (stored) =>
                    isResourceInboxTopicSelected(stored.key.topicId, allowedTopicIds) &&
                    isStoredQueueEntryReservable({ stored, typeIds, statusIds, now, maxAttempts })
            });
            // An unreservable row that is also expired is swept by the write this claim already owes.
            const expired = selection.ineligible.filter((stored) => isStoredQueueEntryExpired(stored, now));
            const mutations = [...selection.mutations, ...expired.map(computeIndexedDbQueueDelete)];
            const decision = this.#observeReservation(mutations);
            if (decision instanceof Promise) {
                await decision;
            }
            const reserved = await this.#write(db, { mutations, result: selection.reserved });
            this.#addReservationExpiredDeletes(expired);
            return 'reservationObservation' in request
                ? {
                    entries: reserved,
                    observations: [...reserved.values()].map((entry) =>
                        toUnavailableReservationObservation(entry, 'unsupported-backend')
                    )
                }
                : reserved;
        }
        finally {
            operation.release();
        }
    }

    /** Cumulative since this queue was constructed: of one work type, or of every type when none is named. */
    getReservationExpiredDeleteCount(typeId: string | undefined): number {
        return typeId === undefined
            ? this.#reservationExpiredDeleteCount
            : this.#reservationExpiredDeleteCountByType.getOrElse(typeId, 0);
    }

    #addReservationExpiredDeletes(expired: readonly StoredResourceEntry[]): void {
        this.#reservationExpiredDeleteCount += expired.length;
        for (const stored of expired) {
            const count = this.#reservationExpiredDeleteCountByType.getOrElse(stored.typeId, 0);
            this.#reservationExpiredDeleteCountByType.set(stored.typeId, count + 1);
        }
    }

    async reserveOverdueRetryEntries(
        typeIds: Set<string>,
        staleDueThresholdMs: number,
        reservationInput: ResourceInboxFairnessReservationInput
    ): Promise<Map<Key, ResourceInboxFairnessSelection>> {
        const operation = this.#connection.beginOperation();
        try {
            const options = toResourceInboxFairnessReservationOptions(
                reservationInput,
                DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts
            );
            const { maxToReserve, maxAttempts } = options;
            const maxToScan = typeof reservationInput === 'number'
                ? Math.max(options.maxToScan, typeIds.size)
                : options.maxToScan;
            if (typeIds.size === 0 || maxToReserve <= 0) {
                return new Map();
            }
            if (maxToScan < typeIds.size) {
                throw new Error('maxToScan must be at least the number of requested types');
            }
            const db = await operation.open();
            const now = this.#now();
            const requestedTypes = [...typeIds];
            const entriesByType = await readIndexedDbFairnessEntries({
                db,
                storeName: this.#storeName,
                typeIds: requestedTypes,
                overdueBeforeEpochMs: Number(now.subtract({ milliseconds: staleDueThresholdMs }).epochMilliseconds),
                maxToScan,
                allowedTopicIds: options.allowedTopicIds,
                excludedContextIds: options.excludedContextIds
            });
            const computed = computeIndexedDbFairnessReservation({
                entriesByType,
                maxAttempts,
                maxToReserve,
                maxToScan,
                now,
                requestedTypes,
                excludedContextIds: options.excludedContextIds
            });
            const decision = this.#observeReservation(computed.mutations);
            if (decision instanceof Promise) {
                await decision;
            }
            return await this.#write(db, computed);
        }
        finally {
            operation.release();
        }
    }

    async reserveRetryExhaustionFinalizations(
        typeIds: Set<string>,
        input: ResourceInboxFinalizationReservationOptions
    ): Promise<Map<Key, ResourceInboxFinalizationSelection>> {
        const operation = this.#connection.beginOperation();
        try {
            const options = toResourceInboxFinalizationReservationOptions(input);
            if (typeIds.size === 0 || options.maxToReserve === 0) {
                return new Map();
            }
            const db = await operation.open();
            const now = this.#now();
            const staleBefore = now.subtract({ milliseconds: options.staleAfterMs });
            const sweep = { typeIds, options, now, staleBefore };
            const candidates = await readStoredQueueLeaseSweepEntries({
                db,
                storeName: this.#storeName,
                typeIds,
                allowedTopicIds: options.allowedTopicIds,
                maxToCountPerType: options.maxToReserve,
                maxToReadFirst: Math.max(options.maxToReserve, INDEXED_DB_QUEUE_PROBE_MAX_TO_READ),
                isCounted: (stored) => resolveIndexedDbFinalizationDueTimestamp(stored, sweep) !== undefined
            });
            const computed = computeIndexedDbFinalizationReservation({ ...sweep, candidates });
            const decision = this.#observeReservation(computed.mutations);
            if (decision instanceof Promise) {
                await decision;
            }
            return await this.#write(db, computed);
        }
        finally {
            operation.release();
        }
    }

    async readWorkAdvertisement(
        typeIds: Set<string>,
        workInput: ResourceInboxWorkAdvertisementOptions
    ): Promise<DequeueController.WorkAdvertisement> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-probe' });
            if (decision instanceof Promise) {
                await decision;
            }
            const options = toResourceInboxWorkAdvertisementOptions(workInput);
            const db = await operation.open();
            const now = this.#now();
            const advertisement = computeIndexedDbWorkAdvertisement({
                newCandidates: await this.#readNewProbeEntries(db, {
                    typeIds,
                    allowedTopicIds: options.allowedTopicIds
                }),
                dueRetryCandidates: await this.#readDueRetryProbeEntries(db, {
                    typeIds,
                    allowedTopicIds: options.allowedTopicIds
                }, now),
                reservedCandidates: await this.#readReservedProbeEntries(db, {
                    typeIds,
                    allowedTopicIds: options.allowedTopicIds
                }),
                options,
                typeIds,
                now
            });

            this.cleanup();

            return advertisement;
        }
        finally {
            operation.release();
        }
    }

    async isAnyEntryToLock(
        typeIds: Set<string>,
        workInput: ResourceInboxWorkAdvertisementOptions
    ): Promise<boolean> {
        return hasAdvertisedDequeueWork(await this.readWorkAdvertisement(typeIds, workInput));
    }

    async #readNewProbeEntries(
        db: IDBDatabase,
        selection: { readonly typeIds: ReadonlySet<string>; readonly allowedTopicIds: ReadonlySet<string> | undefined; }
    ): Promise<readonly StoredResourceEntry[]> {
        return await readStoredQueueEntriesByTypesAndStatuses({
            db,
            storeName: this.#storeName,
            ...selection,
            statusIds: [EntityStatus.NEW],
            maxToReadPerCombination: 1
        });
    }

    async #readDueRetryProbeEntries(
        db: IDBDatabase,
        selection: {
            readonly typeIds: ReadonlySet<string>;
            readonly allowedTopicIds: ReadonlySet<string> | undefined;
        },
        now: Temporal.Instant
    ): Promise<readonly StoredResourceEntry[]> {
        // maxToScan = typeIds.size reads exactly the earliest due RETRY row per type, with no
        // cursor continuation: the fairness range's upper bound is the probe's due check.
        const dueByType = await readIndexedDbFairnessEntries({
            db,
            storeName: this.#storeName,
            typeIds: [...selection.typeIds],
            allowedTopicIds: selection.allowedTopicIds,
            overdueBeforeEpochMs: Number(now.epochMilliseconds),
            maxToScan: selection.typeIds.size,
            excludedContextIds: undefined
        });
        return [...dueByType.values()].flat();
    }

    async #readReservedProbeEntries(
        db: IDBDatabase,
        selection: { readonly typeIds: ReadonlySet<string>; readonly allowedTopicIds: ReadonlySet<string> | undefined; }
    ): Promise<readonly StoredResourceEntry[]> {
        return await readStoredQueueEntriesByTypesAndStatuses({
            db,
            storeName: this.#storeName,
            ...selection,
            statusIds: [EntityStatus.RESERVED],
            maxToReadPerCombination: INDEXED_DB_QUEUE_PROBE_MAX_TO_READ
        });
    }

    /** The millisecond-truncated expiry index can front-run the precise instant by up to 1 ms. */
    async #readExpiredEntries(
        db: IDBDatabase,
        now: Temporal.Instant
    ): Promise<readonly StoredResourceEntry[]> {
        const candidates = await readExpiredStoredQueueEntries({
            db,
            storeName: this.#storeName,
            nowEpochMs: Number(now.epochMilliseconds),
            maxToRead: INDEXED_DB_QUEUE_CLEANUP_MAX_EXPIRED_TO_DELETE
        });
        return candidates.filter((stored) => isStoredQueueEntryExpired(stored, now));
    }

    /** A reservation read that changed nothing is the owner's idle inspection; one that writes is a reservation. */
    #observeReservation(mutations: readonly ComputedIndexedDbQueueMutation[]): Promise<void> | void {
        return this.#observer.observe({
            owner: 'al-work',
            kind: mutations.length === 0 ? 'work-probe' : 'work-reserve'
        });
    }

    /** A conflicting writer that landed first keeps its entry. */
    async #writeAbsent(
        db: IDBDatabase,
        stored: StoredResourceEntry | undefined,
        resourceEntry: ResourceEntry
    ): Promise<QueueBoxWrittenIfAbsent> {
        const computed = { mutations: [computeIndexedDbQueuePut(stored, resourceEntry)], result: resourceEntry };
        try {
            return { entry: await this.#write(db, computed), created: true };
        }
        catch (error) {
            if (!(error instanceof IndexedDbQueueWriteConflictError)) {
                throw error;
            }
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-read' });
            if (decision instanceof Promise) {
                await decision;
            }
            const winner = await this.#readItem(db, resourceEntry.key);
            if (winner) {
                return { entry: winner, created: false };
            }
            throw error;
        }
    }

    async #write<Result>(
        db: IDBDatabase,
        computed: IndexedDbQueueComputedWrite<Result>
    ): Promise<Result> {
        if (computed.mutations.length === 0) {
            return computed.result;
        }
        if (
            !await writeComputedIndexedDbQueueMutations({
                db: db,
                storeName: this.#storeName,
                mutations: computed.mutations
            })
        ) {
            throw new IndexedDbQueueWriteConflictError('IndexedDB queue write conflicted');
        }
        return computed.result;
    }

    async getItem(key: Key): Promise<ResourceEntry | undefined> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-read' });
            if (decision instanceof Promise) {
                await decision;
            }
            const db = await operation.open();
            return await this.#readItem(db, key);
        }
        finally {
            operation.release();
        }
    }

    /** The conflict winner is read inside the same accepted operation, even during retirement. */
    async #readItem(db: IDBDatabase, key: Key): Promise<ResourceEntry | undefined> {
        const keyString = toKeyAsString(key);
        const stored = await readStoredQueueEntry(db, this.#storeName, keyString);
        if (!stored) {
            return undefined;
        }
        const computed: IndexedDbQueueComputedWrite<ResourceEntry | undefined> =
            isStoredQueueEntryExpired(stored, this.#now())
                ? { mutations: [computeIndexedDbQueueDelete(stored)], result: undefined }
                : { mutations: [], result: decodeStoredResourceEntry(stored) };
        return await this.#write(db, computed);
    }

    async setItem(
        key: Key,
        value: ResourceEntry,
        _options: PersistenceSetItemOptions
    ): Promise<void> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-write' });
            if (decision instanceof Promise) {
                await decision;
            }
            const db = await operation.open();
            const entry: ResourceEntry = {
                ...value,
                key
            };
            const keyString = toKeyAsString(key);
            const stored = await readStoredQueueEntry(db, this.#storeName, keyString);
            await this.#write(db, {
                mutations: [computeIndexedDbQueuePut(stored, entry)],
                result: undefined
            });
        }
        finally {
            operation.release();
        }
    }

    async removeItem(key: Key): Promise<void> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-write' });
            if (decision instanceof Promise) {
                await decision;
            }
            const db = await operation.open();
            await writeComputedIndexedDbQueueMutations({
                db: db,
                storeName: this.#storeName,
                mutations: [
                    computeIndexedDbQueueUnconditionalDelete(toKeyAsString(key))
                ]
            });
        }
        finally {
            operation.release();
        }
    }

    async getAllKeys(): Promise<Key[]> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-read' });
            if (decision instanceof Promise) {
                await decision;
            }
            const db = await operation.open();
            // Unscoped by type or status: every other read narrows by an index, this one cannot, so
            // it reads the store directly instead of a single-caller store-module export for it.
            const transaction = db.transaction(this.#storeName, 'readonly');
            const rawValues = await readIndexedDbTransaction(
                transaction,
                async () => await readIndexedDbRequest(transaction.objectStore(this.#storeName).getAll())
            );
            const entries = rawValues.map(decodeStoredResourceEntryValue);
            const now = this.#now();
            const keys: Key[] = [];
            const mutations: ComputedIndexedDbQueueMutation[] = [];
            for (const stored of entries) {
                if (isStoredQueueEntryExpired(stored, now)) {
                    mutations.push(computeIndexedDbQueueDelete(stored));
                }
                else {
                    keys.push({ ...stored.key });
                }
            }
            return await this.#write(db, { mutations, result: keys });
        }
        finally {
            operation.release();
        }
    }

    /**
     * One bounded page per call: a returned count that reaches the per-run budget is the caller's
     * signal that more expired rows remain, so the bound belongs to the caller and not to a loop here.
     */
    async deleteExpired(): Promise<number> {
        const operation = this.#connection.beginOperation();
        try {
            const decision = this.#observer.observe({ owner: 'al-work', kind: 'work-cleanup' });
            if (decision instanceof Promise) {
                await decision;
            }
            const db = await operation.open();
            const expired = await this.#readExpiredEntries(db, this.#now());
            return await this.#write(db, {
                mutations: expired.map(computeIndexedDbQueueDelete),
                result: expired.length
            });
        }
        finally {
            operation.release();
        }
    }

    async readExpiryReached(expiryTs: Temporal.Instant): Promise<boolean> {
        return Temporal.Instant.compare(this.#now(), expiryTs) >= 0;
    }
}

interface IndexedDbReservationSelection {
    readonly reserved: Map<Key, ResourceEntry>;
    readonly mutations: readonly ComputedIndexedDbQueueMutation[];
    /** Rows the predicate refused, in observation order; the caller decides what they still owe. */
    readonly ineligible: readonly StoredResourceEntry[];
}

interface ComputeIndexedDbReservationInput {
    readonly contextClaim?: ResourceInboxContextClaim;
    readonly candidates: readonly StoredResourceEntry[];
    readonly observations: ReadonlyMap<string, ResourceEntry> | undefined;
    readonly maxToReserve: number;
    readonly now: Temporal.Instant;
    readonly isReservable: (stored: StoredResourceEntry) => boolean;
}

/** Turns one page of candidates into the rows a claim reserves and the rows its predicate refused. */
function computeIndexedDbReservation(input: ComputeIndexedDbReservationInput): IndexedDbReservationSelection {
    const reserved = new Map<Key, ResourceEntry>();
    const mutations: ComputedIndexedDbQueueMutation[] = [];
    const ineligible: StoredResourceEntry[] = [];
    const contexts = input.contextClaim === undefined
        ? undefined
        : new ResourceInboxClaimedContexts(input.contextClaim);
    for (const stored of input.candidates) {
        if (reserved.size >= input.maxToReserve) {
            break;
        }
        if (
            input.observations !== undefined &&
            resolveResourceEntryObservation(decodeStoredResourceEntry(stored), input.observations).left
        ) {
            continue;
        }
        if (!input.isReservable(stored)) {
            ineligible.push(stored);
            continue;
        }
        if (contexts?.admits(stored.key) === false) {
            continue;
        }
        contexts?.record(stored.key);
        const updated = computeReservedQueueEntry(decodeStoredResourceEntry(stored), input.now);
        reserved.set(updated.key, updated);
        mutations.push(computeIndexedDbQueuePut(stored, updated));
    }
    return { reserved, mutations, ineligible };
}

interface IndexedDbWorkAdvertisementInput {
    readonly newCandidates: readonly StoredResourceEntry[];
    readonly dueRetryCandidates: readonly StoredResourceEntry[];
    readonly reservedCandidates: readonly StoredResourceEntry[];
    readonly options: ResourceInboxWorkAdvertisementOptions;
    readonly typeIds: ReadonlySet<string>;
    readonly now: Temporal.Instant;
}

function computeIndexedDbWorkAdvertisement(
    input: IndexedDbWorkAdvertisementInput
): DequeueController.WorkAdvertisement {
    const { newCandidates, dueRetryCandidates, reservedCandidates, options, typeIds, now } = input;
    const { maxAttempts, finalizationStaleAfterMs, reservationLeaseMs, staleDueThresholdMs } = options;
    const isReservable = (stored: StoredResourceEntry, status: EntityStatus) =>
        isStoredQueueEntryReservable({ stored, typeIds, statusIds: new Set([status]), now, maxAttempts });
    const dueRetries = dueRetryCandidates.filter((stored) => isReservable(stored, EntityStatus.RETRY));
    const overdueBefore = now.subtract({ milliseconds: staleDueThresholdMs });
    return {
        FINALIZATION: hasIndexedDbFinalizationWork({
            entries: reservedCandidates,
            typeIds,
            now,
            maxAttempts,
            finalizationStaleAfterMs
        }),
        NEW: newCandidates.some((stored) => isReservable(stored, EntityStatus.NEW)),
        RETRY: dueRetries.length > 0,
        FAIRNESS: dueRetries.some((stored) =>
            stored.dequeueAudit.nextTs !== undefined &&
            Temporal.Instant.compare(Temporal.Instant.from(stored.dequeueAudit.nextTs), overdueBefore) <= 0
        ),
        TIMEOUT: reservedCandidates.some((stored) =>
            stored.dequeueAudit.attempts < maxAttempts &&
            isStoredQueueEntryTimedOut({
                stored,
                typeIds,
                duration: Temporal.Duration.from({ milliseconds: reservationLeaseMs }),
                now
            })
        )
    };
}

function toValidatedWorkPageRequest(input: ResourceInboxWorkPage.Request): ResourceInboxWorkPage.Request {
    const request = { ...input, cursor: input.cursor === null ? null : { ...input.cursor } };
    const validated = resolveResourceInboxWorkPageRequest(request);
    if (validated.left) {
        throw validated.left;
    }
    return request;
}

function toResourceInboxWorkPage(
    { entries: stored, expiredBoundDueTs }: StoredQueueWorkPage,
    request: ResourceInboxWorkPage.Request
): ResourceInboxWorkPage {
    return {
        entries: stored.map(decodeStoredResourceEntry),
        nextCursor: request.order === 'key' && stored.length === request.maxToRead
            ? { typeId: request.typeId, status: request.status, position: stored[stored.length - 1].keyString }
            : null,
        expiredBoundDueTs
    };
}
interface IndexedDbFinalizationSweep {
    readonly typeIds: ReadonlySet<string>;
    readonly options: ResourceInboxFinalizationReservationOptions;
    readonly now: Temporal.Instant;
    /** `now` less the options' stale age: a reservation taken after it is not yet the sweep's to finalize. */
    readonly staleBefore: Temporal.Instant;
}
interface IndexedDbFinalizationReservationInput extends IndexedDbFinalizationSweep {
    readonly candidates: readonly StoredResourceEntry[];
}
interface IndexedDbFinalizationReservation {
    readonly mutations: readonly ComputedIndexedDbQueueMutation[];
    readonly result: Map<Key, ResourceInboxFinalizationSelection>;
}
function computeIndexedDbFinalizationReservation(
    input: IndexedDbFinalizationReservationInput
): IndexedDbFinalizationReservation {
    const reserved = new Map<Key, ResourceInboxFinalizationSelection>();
    const mutations: ComputedIndexedDbQueueMutation[] = [];
    for (const stored of input.candidates) {
        if (reserved.size >= input.options.maxToReserve) {
            break;
        }
        if (input.options.allowedTopicIds !== undefined && !input.options.allowedTopicIds.has(stored.key.topicId)) {
            continue;
        }
        const selectedDueTs = resolveIndexedDbFinalizationDueTimestamp(stored, input);
        if (!selectedDueTs) {
            continue;
        }
        const entry = decodeStoredResourceEntry(stored);
        const updated: ResourceEntry = {
            ...entry,
            dequeueAudit: {
                attempts: entry.dequeueAudit.attempts + 1,
                startTs: input.now,
                endTs: undefined,
                nextTs: undefined
            }
        };
        reserved.set(updated.key, { entry: updated, selectedDueTs });
        mutations.push(computeIndexedDbQueuePut(stored, updated));
    }
    return { mutations, result: reserved };
}
/** When the reservation the sweep can finalize was taken; undefined for a row it cannot. */
function resolveIndexedDbFinalizationDueTimestamp(
    stored: StoredResourceEntry,
    sweep: IndexedDbFinalizationSweep
): Temporal.Instant | undefined {
    return resolveRetryExhaustionDueTimestamp({
        typeIds: sweep.typeIds,
        stored,
        maxAttempts: sweep.options.maxAttempts,
        now: sweep.now,
        staleBefore: sweep.staleBefore
    });
}
interface RetryExhaustionSelectionInput {
    readonly typeIds: ReadonlySet<string>;
    readonly stored: StoredResourceEntry;
    readonly maxAttempts: number;
    readonly now: Temporal.Instant;
    readonly staleBefore: Temporal.Instant;
}
function resolveRetryExhaustionDueTimestamp(
    input: RetryExhaustionSelectionInput
): Temporal.Instant | undefined {
    const startTs = input.stored.dequeueAudit.startTs
        ? Temporal.Instant.from(input.stored.dequeueAudit.startTs)
        : undefined;
    if (
        !input.typeIds.has(input.stored.typeId) ||
        input.stored.status !== EntityStatus.RESERVED ||
        isStoredQueueEntryExpired(input.stored, input.now) ||
        input.stored.dequeueAudit.attempts < input.maxAttempts ||
        input.stored.dequeueAudit.attempts >= Number.MAX_SAFE_INTEGER ||
        startTs === undefined ||
        Temporal.Instant.compare(startTs, input.staleBefore) > 0
    ) {
        return undefined;
    }
    return startTs;
}
interface IndexedDbFinalizationWorkInput {
    readonly entries: readonly StoredResourceEntry[];
    readonly typeIds: ReadonlySet<string>;
    readonly now: Temporal.Instant;
    readonly maxAttempts: number;
    readonly finalizationStaleAfterMs: number;
}
function hasIndexedDbFinalizationWork(input: IndexedDbFinalizationWorkInput): boolean {
    if (!input.typeIds.has(EnqueuedType.APP_INBOX)) {
        return false;
    }
    const staleBefore = input.now.subtract({ milliseconds: input.finalizationStaleAfterMs });
    return input.entries.some((stored) =>
        resolveRetryExhaustionDueTimestamp({
            typeIds: new Set([EnqueuedType.APP_INBOX]),
            stored,
            maxAttempts: input.maxAttempts,
            now: input.now,
            staleBefore
        }) !== undefined
    );
}
