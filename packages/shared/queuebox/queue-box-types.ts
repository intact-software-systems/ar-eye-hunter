import { Temporal } from '@js-temporal/polyfill';

import { EnqueuedType } from '../api/api-config.ts';
import type { PersistenceProvider } from '../persistence/PersistenceProvider.ts';
import {
    COALESCED_APP_OUTBOX_WORK_FIELD,
    tryReadCoalescedAppOutboxWorkEnvelope
} from './coalesced-app-outbox-work-envelope.ts';
import type { DequeueController } from './dequeue/dequeue-controller.ts';
import {
    hasSameGroupPresenceSummaryImmutableEntry,
    isCanonicalGroupPresenceSummaryEntry
} from './GroupPresenceSummaryEntryContract.ts';
import type { ResourceInboxReservationObservation } from './resource-inbox/resource-inbox-reservation-observation.ts';
import * as Resource from './ResourceEntry.ts';
import { ResourceEntry, type Key } from './ResourceEntry.ts';
import { isCanonicalRtcTopologyWorkEntry } from './rtc-topology-work-entry-contract.ts';

export type { PersistenceProvider } from '../persistence/PersistenceProvider.ts';

export namespace ResourceInboxWorkPage {
    export interface Cursor {
        readonly typeId: string;
        readonly status: Resource.EntityStatus;
        /** Opaque position owned by the repository that returned this cursor. */
        readonly position: string;
    }

    /**
     * `key` pages a type and status in the store's own order. `due` pages the type and status's live rows in due
     * order, due yet or not, as far as its bound of expired rows (`expiredBoundDueTs`). Either is resumed by the cursor
     * its last page returned. Rows that tie in due order fall to the store's own order (`resource-inbox-claim-order.ts`),
     * which a cursor follows. A `due` cursor names a place in due order, not a row: a row whose due time moves behind
     * the cursor, or that is written due before it, is not read until a read restarts with null. Where a row without a
     * next time falls among dated rows is the store's own: IndexedDB places a pending one at its creation instant
     * (`compareResourceEntriesByDue`). RESERVED reads by reservation start, the order its leases end in for an owner
     * whose leases are one length. Any other status, whose rows carry no next time, reads in the store's own order.
     */
    export type Order = 'key' | 'due';

    export interface Request {
        readonly typeId: string;
        readonly status: Resource.EntityStatus;
        readonly maxToRead: number;
        readonly order: Order;
        /**
         * Restart with null to discover work inserted or moved behind the previous cursor. A cursor is read only in
         * the order, and by the store, that returned it.
         */
        readonly cursor: Cursor | null;
    }
}

export interface ResourceInboxWorkPage {
    /**
     * Observations in the requested order, expired entries included on a `key` page and read past on a `due` page;
     * reading never claims, releases or removes work.
     */
    readonly entries: readonly ResourceEntry[];
    /**
     * Where the next page reads on from: set on a full page, which may require one final empty read to discover the
     * end, and on a `due` page that stopped at its bound of expired rows, which reads on past them.
     */
    readonly nextCursor: ResourceInboxWorkPage.Cursor | null;
    /**
     * Set when a `due` page of NEW or RETRY rows stopped at its bound of expired rows
     * (`resource-inbox-claim-order.ts`) before it was full: the due instant of the row it stopped at. The page shows
     * no row behind it, none of which is due earlier, and a claim removes the expired rows in the way once they are
     * due, so a reader that reads only the head takes the instant as the earliest time the type and status may hold
     * work the page did not show, and reads again then; a reader that pages reads on from `nextCursor`. Null when
     * the page did not stop there: always on a `key` page, on a page of another status and on PostgreSQL.
     */
    readonly expiredBoundDueTs: Temporal.Instant | null;
}

export interface ResourceInboxReservationOptions {
    /** Absent permits every topic; an empty set permits none. */
    readonly allowedTopicIds?: ReadonlySet<string>;
    readonly maxToReserve: number;
    readonly maxAttempts: number;
}

export type ResourceInboxReservationInput = number | ResourceInboxReservationOptions;

export type ResourceInboxFairnessReservationOptions =
    & ResourceInboxReservationOptions
    & Readonly<{
        maxToScan: number;
        /** Overdue rows of these contexts are not claimed; absent, an overdue row of any context is. */
        excludedContextIds?: ReadonlySet<string>;
    }>;

export type ResourceInboxFairnessReservationInput =
    | number
    | ResourceInboxFairnessReservationOptions;

export interface ResourceInboxFinalizationReservationOptions {
    /** Absent permits every topic; an empty set permits none. */
    readonly allowedTopicIds?: ReadonlySet<string>;
    readonly maxAttempts: number;
    readonly maxToReserve: number;
    readonly staleAfterMs: number;
}

// Exhaustion recovery deliberately excludes expired rows. Queue cleanup owns
// their terminal deletion; recovery never revives an expired command.

export interface ResourceInboxWorkAdvertisementOptions {
    /** Absent permits every topic; an empty set permits none. */
    readonly allowedTopicIds?: ReadonlySet<string>;
    readonly maxAttempts: number;
    readonly finalizationStaleAfterMs: number;
    readonly reservationLeaseMs: number;
    /** A due retry older than this is overdue: the FAIRNESS lane's row, not the RETRY lane's. */
    readonly staleDueThresholdMs: number;
}

export type ResourceInboxTerminalReleaseStatus =
    | typeof Resource.EntityStatus.COMPLETED
    | typeof Resource.EntityStatus.FAILED
    | typeof Resource.EntityStatus.ABORTED
    | typeof Resource.EntityStatus.NON_RETRYABLE
    | typeof Resource.EntityStatus.PARTITIONED
    | typeof Resource.EntityStatus.MERGED;

export type ResourceInboxReleaseDisposition =
    | Readonly<{
        status: typeof Resource.EntityStatus.RETRY;
        /**
         * How long after its release the row is due, at least 1 ms after a processing attempt. A `not-ready` release
         * names the delay to the instant its claim said it would be ready, which is zero or less once that instant has
         * passed: the row keeps its place in due order instead of falling in behind work that came due later.
         */
        delayMs: number;
        /** Omission means a processing attempt occurred; readiness only refunds this reservation. */
        reason?: 'not-ready';
    }>
    | Readonly<{
        status: ResourceInboxTerminalReleaseStatus;
        delayMs: null;
    }>;

/** One reservation and the disposition that releases it; a batch commits every pair together. */
export interface ResourceInboxRelease {
    readonly entry: Resource.ResourceEntry;
    readonly disposition: ResourceInboxReleaseDisposition;
}

export interface ResourceInboxFairnessSelection {
    readonly entry: ResourceEntry;
    readonly selectedDueTs: Temporal.Instant;
}

export interface ResourceInboxFinalizationSelection {
    readonly entry: ResourceEntry;
    readonly selectedDueTs: Temporal.Instant;
}

export class ResourceInboxLostReservationError extends Error {
    readonly code = 'resource-inbox-lost-reservation';

    readonly key: Key;
    readonly expectedAttempts: number;

    constructor(
        key: Key,
        expectedAttempts: number
    ) {
        super(
            `Resource inbox reservation was lost before release: ${JSON.stringify(key)}`
        );
        this.key = key;
        this.expectedAttempts = expectedAttempts;
        this.name = 'ResourceInboxLostReservationError';
    }
}

export class ResourceInboxInvalidReleaseDispositionError extends Error {
    readonly code = 'resource-inbox-invalid-release-disposition';

    constructor() {
        super('Resource inbox release disposition is invalid');
        this.name = 'ResourceInboxInvalidReleaseDispositionError';
    }
}

export interface HandlerFinalizedReleaseObservation {
    readonly current: ResourceEntry;
    readonly reserved: ResourceEntry;
    readonly disposition: ResourceInboxReleaseDisposition;
    readonly observedAt: Temporal.Instant;
}

export function isIdempotentHandlerFinalizedRelease(input: HandlerFinalizedReleaseObservation): boolean {
    const { current, reserved, disposition, observedAt } = input;
    try {
        if (isCoalescedRevivalAfterHandlerFinalization(current, reserved, disposition)) {
            return true;
        }
        const remoteDeliveryRequeue = disposition.status === Resource.EntityStatus.COMPLETED &&
            disposition.delayMs === null &&
            reserved.typeId === EnqueuedType.WS_OUTBOX &&
            reserved.status === Resource.EntityStatus.RESERVED &&
            current.status === Resource.EntityStatus.RETRY &&
            current.typeId === reserved.typeId &&
            current.resource === reserved.resource &&
            Resource.isKeysEqual(current.key, reserved.key) &&
            current.dequeueAudit.attempts === reserved.dequeueAudit.attempts &&
            !Resource.isExpiredResourceEntry(current, observedAt);
        if (remoteDeliveryRequeue) {
            return true;
        }
        const commonFinalization = disposition.status === Resource.EntityStatus.COMPLETED &&
            disposition.delayMs === null &&
            reserved.status === Resource.EntityStatus.RESERVED &&
            current.typeId === reserved.typeId &&
            current.status === Resource.EntityStatus.COMPLETED &&
            Resource.isKeysEqual(current.key, reserved.key) &&
            current.dequeueAudit.attempts === reserved.dequeueAudit.attempts &&
            !Resource.isExpiredResourceEntry(current, observedAt);
        if (!commonFinalization) {
            return false;
        }

        if (
            reserved.typeId !== EnqueuedType.APP_OUTBOX ||
            current.resource !== reserved.resource
        ) {
            return false;
        }

        if (
            isCanonicalGroupPresenceSummaryEntry(reserved) &&
            isCanonicalGroupPresenceSummaryEntry(current)
        ) {
            return hasSameGroupPresenceSummaryImmutableEntry(current, reserved);
        }

        return isCanonicalRtcTopologyWorkEntry(reserved) &&
            isCanonicalRtcTopologyWorkEntry(current);
    }
    catch {
        return false;
    }
}

/**
 * A coalesced APP_OUTBOX row may be revived in place after a handler finalized
 * the reserved work: the revival compare-and-set matches only terminal
 * statuses, so a same-key row whose coalesced generation advanced past the
 * reserved entry's with a reset dequeue lifecycle proves the reservation was
 * finalized first and then legitimately superseded. Releasing that
 * reservation as completed is idempotent, not a lost reservation.
 */
function isCoalescedRevivalAfterHandlerFinalization(
    current: ResourceEntry,
    reserved: ResourceEntry,
    disposition: ResourceInboxReleaseDisposition
): boolean {
    if (
        disposition.status !== Resource.EntityStatus.COMPLETED ||
        disposition.delayMs !== null ||
        reserved.status !== Resource.EntityStatus.RESERVED ||
        reserved.typeId !== EnqueuedType.APP_OUTBOX ||
        current.typeId !== EnqueuedType.APP_OUTBOX ||
        !Resource.isKeysEqual(current.key, reserved.key) ||
        (current.status !== Resource.EntityStatus.NEW &&
            current.status !== Resource.EntityStatus.RETRY) ||
        current.dequeueAudit.attempts !== 0
    ) {
        return false;
    }
    const reservedWork = tryReadCoalescedAppOutboxWorkEnvelope(reserved);
    const currentWork = tryReadCoalescedAppOutboxWorkEnvelope(current);
    return reservedWork !== undefined &&
        currentWork !== undefined &&
        currentWork.data[COALESCED_APP_OUTBOX_WORK_FIELD].generation >
            reservedWork.data[COALESCED_APP_OUTBOX_WORK_FIELD].generation;
}

export function toResourceInboxReservationOptions(
    input: ResourceInboxReservationInput,
    defaultMaxAttempts: number
): ResourceInboxReservationOptions {
    const options = typeof input === 'number'
        ? { maxToReserve: input, maxAttempts: defaultMaxAttempts }
        : input;

    if (!Number.isSafeInteger(options.maxToReserve) || options.maxToReserve < 0) {
        throw new Error('maxToReserve must be a non-negative safe integer');
    }
    if (!Number.isSafeInteger(options.maxAttempts) || options.maxAttempts < 1) {
        throw new Error('maxAttempts must be a positive safe integer');
    }
    return options;
}

export function toResourceInboxFairnessReservationOptions(
    input: ResourceInboxFairnessReservationInput,
    defaultMaxAttempts: number
): ResourceInboxFairnessReservationOptions {
    const reservation = toResourceInboxReservationOptions(input, defaultMaxAttempts);
    const maxToScan = typeof input === 'number'
        ? toSaturatedResourceInboxFairnessScanBudget(reservation.maxToReserve)
        : input.maxToScan;

    if (!Number.isSafeInteger(maxToScan) || maxToScan < 0) {
        throw new Error('maxToScan must be a non-negative safe integer');
    }

    return {
        ...reservation,
        maxToScan,
        excludedContextIds: typeof input === 'number' ? undefined : input.excludedContextIds
    };
}

export function toSaturatedResourceInboxFairnessScanBudget(
    maxToReserve: number
): number {
    if (!Number.isSafeInteger(maxToReserve) || maxToReserve < 0) {
        throw new Error('maxToReserve must be a non-negative safe integer');
    }

    return maxToReserve > Math.floor(Number.MAX_SAFE_INTEGER / 8)
        ? Number.MAX_SAFE_INTEGER
        : maxToReserve * 8;
}

export function toResourceInboxFinalizationReservationOptions(
    input: ResourceInboxFinalizationReservationOptions
): ResourceInboxFinalizationReservationOptions {
    if (!Number.isSafeInteger(input.maxAttempts) || input.maxAttempts < 1) {
        throw new Error('maxAttempts must be a positive safe integer');
    }
    if (!Number.isSafeInteger(input.maxToReserve) || input.maxToReserve < 0) {
        throw new Error('maxToReserve must be a non-negative safe integer');
    }
    if (!Number.isSafeInteger(input.staleAfterMs) || input.staleAfterMs < 0) {
        throw new Error('staleAfterMs must be a non-negative safe integer');
    }
    return input;
}

export function toResourceInboxWorkAdvertisementOptions(
    input: ResourceInboxWorkAdvertisementOptions
): ResourceInboxWorkAdvertisementOptions {
    if (!Number.isSafeInteger(input.maxAttempts) || input.maxAttempts < 1) {
        throw new Error('maxAttempts must be a positive safe integer');
    }
    if (!Number.isSafeInteger(input.finalizationStaleAfterMs) || input.finalizationStaleAfterMs < 0) {
        throw new Error('finalizationStaleAfterMs must be a non-negative safe integer');
    }
    if (!Number.isSafeInteger(input.reservationLeaseMs) || input.reservationLeaseMs < 0) {
        throw new Error('reservationLeaseMs must be a non-negative safe integer');
    }
    if (!Number.isSafeInteger(input.staleDueThresholdMs) || input.staleDueThresholdMs < 0) {
        throw new Error('staleDueThresholdMs must be a non-negative safe integer');
    }
    return {
        allowedTopicIds: input.allowedTopicIds,
        maxAttempts: input.maxAttempts,
        finalizationStaleAfterMs: input.finalizationStaleAfterMs,
        reservationLeaseMs: input.reservationLeaseMs,
        staleDueThresholdMs: input.staleDueThresholdMs
    };
}

export interface DequeueResourceEntryRepository {
    isAnyEntryToLock(
        typeIds: Set<string>,
        workOptions: ResourceInboxWorkAdvertisementOptions
    ): Promise<boolean>;

    reserveEntries(
        request: ResourceInboxReservationObservationRequest
    ): Promise<ResourceInboxReservationObservationResult>;

    /** If supplied, claim only unchanged observations; [] claims nothing. Skipped work consumes no attempts. */
    reserveEntries(
        request: ResourceInboxReservationRequest
    ): Promise<Map<Resource.Key, Resource.ResourceEntry>>;

    reserveTimeoutEntries(
        request: ResourceInboxTimeoutReservationRequest
    ): Promise<Map<Resource.Key, Resource.ResourceEntry>>;

    /** Claims RETRY rows due at least `staleDueThresholdMs` before the store's own clock. */
    reserveOverdueRetryEntries(
        typeIds: Set<string>,
        staleDueThresholdMs: number,
        options: ResourceInboxFairnessReservationInput
    ): Promise<Map<Resource.Key, ResourceInboxFairnessSelection>>;

    reserveRetryExhaustionFinalizations(
        typeIds: Set<string>,
        options: ResourceInboxFinalizationReservationOptions
    ): Promise<Map<Resource.Key, ResourceInboxFinalizationSelection>>;

    releaseEntries(
        releases: readonly ResourceInboxRelease[]
    ): Promise<Map<Resource.Key, Resource.ResourceEntry>>;
}

/**
 * `queue` claims eligible rows in the queue's own order across contexts; `oldest-per-context` claims at most one
 * row per context, each context's first eligible row in that order, so one context's backlog cannot hold back
 * another context's work while each context keeps its own order.
 */
export type ResourceInboxClaimOrder = 'queue' | 'oldest-per-context';

/** A claim of context heads: each context's first eligible row, none of a context the caller already served. */
export interface ResourceInboxContextClaim {
    readonly excludedContextIds: ReadonlySet<string>;
}

export interface ResourceInboxReservationRequest {
    readonly typeIds: Set<string>;
    readonly statusIds: Set<Resource.EntityStatus>;
    readonly reservationInput: ResourceInboxReservationInput;
    readonly observedEntries?: readonly ResourceEntry[];
    /** Absent claims in queue order; an observed claim names its rows and never claims context heads. */
    readonly contextClaim?: ResourceInboxContextClaim;
}

/** Capture is optional; only ordinary PostgreSQL RETRY supports this observation boundary. */
export interface ResourceInboxReservationObservationRequest extends ResourceInboxReservationRequest {
    readonly reservationObservation: 'postgres-ordinary-retry-v1';
}

export interface ResourceInboxReservationObservationResult {
    readonly entries: Map<Resource.Key, Resource.ResourceEntry>;
    readonly observations: readonly ResourceInboxReservationObservation[];
}

export interface ResourceInboxTimeoutReservationRequest {
    readonly typeIds: Set<string>;
    readonly reservationInput: ResourceInboxReservationInput;
    readonly timeSinceStartTs: Temporal.Duration;
    readonly observedEntries?: readonly ResourceEntry[];
    /** Lapsed reservations of these contexts are not reclaimed; absent, one of any context is. */
    readonly excludedContextIds?: ReadonlySet<string>;
}

/** The entry its key keeps, and whether this write created it. */
export interface QueueBoxWrittenIfAbsent {
    readonly entry: ResourceEntry;
    readonly created: boolean;
}

export interface EnqueueResourceEntryController {
    enqueueIfAbsent(resourceEntry: ResourceEntry): Promise<ResourceEntry>;

    /** A live entry already stored under the key is kept and answered as not created. */
    writeIfAbsent(resourceEntry: ResourceEntry): Promise<QueueBoxWrittenIfAbsent>;

    replaceIfObserved(
        expected: ResourceEntry,
        replacement: ResourceEntry
    ): Promise<ResourceEntry | null>;

    enqueue(resourceEntry: ResourceEntry): Promise<ResourceEntry | undefined>;

    cleanup(): void;
}

export interface EnqueueBoxResourceEntryRepository extends EnqueueResourceEntryController {
    findByKey(key: Key): Promise<ResourceEntry | undefined>;
}

export interface QueueBoxResourceEntryRepository
    extends
        DequeueResourceEntryRepository,
        EnqueueResourceEntryController,
        PersistenceProvider<Resource.Key, Resource.ResourceEntry> {
    readWorkPage(request: ResourceInboxWorkPage.Request): Promise<ResourceInboxWorkPage>;

    /**
     * Sets the reservation start of every observed row still RESERVED exactly as observed, and live past `outliveTs`
     * from the renewal's start, to the store's own clock, the one its reservations stamp and its lease sweep compares
     * against; nothing else in the row moves. The caller names that span: its new lease and any margin it keeps before
     * the row's end. A row whose expiry is at or before that bound is left out, so a renewal never carries a lease to its
     * row's end. Answers the renewed rows: a row left out is a claim lost to a sweep, a release, its removal, or its
     * expiry by the bound.
     */
    renewReservations(
        observed: readonly ResourceEntry[],
        outliveTs: Temporal.Duration
    ): Promise<Map<Key, ResourceEntry>>;

    /**
     * One storage read per queue naming the lanes a reservation could claim from now: NEW rows, due
     * RETRY rows, overdue RETRY rows (FAIRNESS), reservations past their lease and stale exhausted
     * reservations, the last two advertised at most once per their check's window.
     * `isAnyEntryToLock` is its any-lane fold.
     */
    readWorkAdvertisement(
        typeIds: Set<string>,
        workOptions: ResourceInboxWorkAdvertisementOptions
    ): Promise<DequeueController.WorkAdvertisement>;

    /**
     * Answers every request exactly as `readWorkPage` would. A store that can read them together does
     * so from one snapshot, so a scan across statuses and work types costs one round trip. A store
     * that cannot -- SQL owns no snapshot across statements -- pays statuses x types statements at
     * full page size, where the status-by-status walk it replaced could stop at the first full page:
     * the answer is the same, the batching win is the snapshot store's, and the extra statements are
     * the price of one contract.
     */
    readWorkPages(requests: readonly ResourceInboxWorkPage.Request[]): Promise<readonly ResourceInboxWorkPage[]>;

    /**
     * Whether the clock this queue's own expiry removes rows on has reached `expiryTs`, so a row expiring then may be
     * gone while the caller's clock still reads it live. SQL answers from the database's clock, the one its expiry
     * sweep deletes on, in one autocommit statement; the other stores answer from the clock they evict on.
     */
    readExpiryReached(expiryTs: Temporal.Instant): Promise<boolean>;
}
