import { Temporal } from '@js-temporal/polyfill';
import { IndexedDbQueueWriteConflictError } from '../../queuebox/indexed-db-queue-write-conflict-error.ts';
import { ResourceInboxLostReservationError } from '../../queuebox/queue-box-types.ts';
import type {
    QueueBoxResourceEntryRepository,
    ResourceInboxRelease,
    ResourceInboxReleaseDisposition,
    ResourceInboxWorkPage
} from '../../queuebox/queue-box-types.ts';
import {
    EntityStatus,
    isKeysEqual,
    NEW_AND_RETRY_STATUSES,
    toKeyAsString,
    type Key,
    type ResourceEntry
} from '../../queuebox/ResourceEntry.ts';
import { DEFAULT_RESOURCE_INBOX_RETRY_POLICY, retryAfterAttempt } from '../../queuebox/ResourceInboxRetryPolicy.ts';
import { toError } from '../../resilience/to-error.ts';
import { isALWorkLeaseSweepOpen, spendALWorkLeaseSweep, type ALWorkLeaseRecovery } from './al-work-lease-recovery.ts';

const AL_WORK_MAX_ATTEMPTS = DEFAULT_RESOURCE_INBOX_RETRY_POLICY.maxAttempts;

/** The part of a claim the lease-timeout sweep reads for before pending work, as a divisor of the claim's rows. */
const AL_WORK_TIMEOUT_SWEEP_SHARE_DIVISOR = 4;

/**
 * The margin a renewed claim's row must outlive its new lease end by, as a divisor of the lease: half a lease (ruling
 * 10, D1117). A refused renewal then leaves another owner more than half a lease, and at most a lease, of the row to
 * recover it in.
 */
const AL_WORK_RENEWAL_RECOVERY_MARGIN_DIVISOR = 2;

export type ALWorkOutcome =
    | Readonly<{ status: 'completed'; }>
    | Readonly<{ status: 'non-retryable'; }>
    | Readonly<{ status: 'retry'; }>
    | Readonly<{ status: 'not-ready'; readyAtMs: number; }>;

/** A reserved row as the store holds it, and when that reservation's lease ends. */
export interface ALWorkLease {
    readonly entry: ResourceEntry;
    readonly leaseUntilMs: number;
    /** Reserved by the lease-timeout sweep: another claim held the row until its lease lapsed. */
    readonly recovered: boolean;
}

/** A row this owner reserved: its lease as the reservation stamped it, which a renewal never moves. */
export interface ALWorkClaim extends ALWorkLease {
    readonly attempts: number;
}

export interface ALWorkRelease {
    /** The claim, naming its row and lease end as the store last renewed them: the release's guard compares the row. */
    readonly claim: ALWorkClaim;
    readonly outcome: ALWorkOutcome;
}

export interface ALWorkPage {
    readonly entries: readonly ResourceEntry[];
    readonly nextCursor: ResourceInboxWorkPage.Cursor | null;
}

/** One page of a status in due order, each work type's rows after the cursor; null reads from the earliest row. */
export interface ReadALWorkPageInput {
    readonly status: EntityStatus;
    readonly maxToRead: number;
    readonly cursor: ResourceInboxWorkPage.Cursor | null;
}

/**
 * One status of a readiness scan, read in due order (`ResourceInboxWorkPage.Order`): each work type's earliest rows of
 * the status. A scan always starts at the beginning, so it carries no cursor.
 */
export interface ReadALWorkPageScanInput {
    readonly status: EntityStatus;
    readonly maxToRead: number;
}

export interface ALWorkPageScan {
    /** Rows of this status, each work type's in due order: at most `maxToRead` per work type. */
    readonly entries: readonly ResourceEntry[];
    /** The queue holds more rows of this status than the scan returned. */
    readonly hasMoreEntries: boolean;
    /**
     * The work types whose `due` page stopped at its bound of expired rows, each with the due instant of the row the
     * page stopped at (`ResourceInboxWorkPage.expiredBoundDueTs`): the earliest time the type may hold work of this
     * status that the scan did not show. Empty when no page stopped there.
     */
    readonly expiredBoundDueTsByType: ReadonlyMap<string, Temporal.Instant>;
}

export interface ClaimALWorkInput {
    readonly maxCount: number;
    /** Observations from a prior page read; undefined lets the queue select. */
    readonly observedEntries: readonly ResourceEntry[] | undefined;
    /**
     * Work types the owner's gate holds closed. Their pending rows and their lapsed leases stay where they are: the
     * owner could only release each as not ready.
     */
    readonly heldTypes: ReadonlySet<string>;
}

/**
 * The queue half of a work owner. `retainIfAbsent`, `claim`, `claimObserved`, `finalizeExhausted` and `releaseAll`
 * all change the rows a readiness probe reads: a work loop runs them inside `runBatch`, whose end
 * restores the answer a commit set aside only when the batch accounted for every row that commit
 * wrote. **A write this owner makes outside `runBatch` must reach `ALWorkLoop.committed()`**, and
 * a claim that may commit this owner's work rows other than through `committed()` must call
 * `ALWorkLoop.claimCommitted()` before it runs. Anyone else's write reaches the engine wake.
 */
export interface ALWorkQueuePort {
    /** The queue types of this owner's rows: an external write of any of them is a write to this owner. */
    readonly workTypes: ReadonlySet<string>;
    /** How long a reservation of this owner's rows holds them, from its start. */
    readonly leaseMs: number;
    retainIfAbsent(entry: ResourceEntry): Promise<ResourceEntry>;
    readPage(input: ReadALWorkPageInput): Promise<ALWorkPage>;
    /**
     * The readiness scan: several statuses read together, so a probe costs one round trip on a store
     * that reads them from one snapshot, and one statement per status and work type on one that
     * cannot (see `QueueBoxResourceEntryRepository.readWorkPages`).
     */
    readPages(inputs: readonly ReadALWorkPageScanInput[]): Promise<readonly ALWorkPageScan[]>;
    claim(input: ClaimALWorkInput): Promise<readonly ALWorkClaim[]>;
    /**
     * Reserves each observed row only while it is still new or retrying as observed. It never sweeps for timed-out
     * leases, so a row that moved on since it was read spends no sweep allowance.
     */
    claimObserved(observedEntries: readonly ResourceEntry[]): Promise<readonly ALWorkClaim[]>;
    finalizeExhausted(maxCount: number): Promise<readonly ALWorkClaim[]>;
    /** Releases a whole batch in one queue write; a retained claim flushes a one-entry batch. */
    releaseAll(releases: readonly ALWorkRelease[]): Promise<void>;
    /**
     * Renews, in one queue write, every lease whose row is still reserved exactly as observed and outlives the renewed
     * lease, from the store's own clock; answers each renewed lease by queue key (`toKeyAsString`). A lease left out of
     * the answer is lost. It only moves a reserved row's lease end later, so a readiness answer read before it is early,
     * never late: it owes no `ALWorkLoop.committed()`.
     */
    renewAll(leases: readonly ALWorkLease[]): Promise<ReadonlyMap<string, ALWorkLease>>;
    readEntry(key: Key): Promise<ResourceEntry | undefined>;
}

export interface CreateALWorkQueuePortInput {
    readonly queue: QueueBoxResourceEntryRepository;
    readonly workTypes: ReadonlySet<string>;
    readonly leaseMs: number;
    readonly nowMs: () => number;
    readonly random: () => number;
    readonly leaseRecovery: ALWorkLeaseRecovery;
}

/** One reservation the port asks of its queue: the work types it may take, how many rows, and what was observed. */
interface ReserveALWorkInput {
    readonly typeIds: ReadonlySet<string>;
    readonly maxCount: number;
    readonly observedEntries: ClaimALWorkInput['observedEntries'];
}

export function createALWorkQueuePort(input: CreateALWorkQueuePortInput): ALWorkQueuePort {
    const { queue, workTypes, leaseMs } = input;
    return {
        workTypes,
        leaseMs,
        retainIfAbsent: (entry) => queue.enqueueIfAbsent(entry),
        readPage: (pageInput) => readMergedALWorkPage(queue, workTypes, pageInput),
        readPages: (scanInputs) => readMergedALWorkPageScans(queue, workTypes, scanInputs),
        claim: (claimInput) => claimALWork(input, claimInput),
        claimObserved: (observedEntries) => claimObservedALWork(input, observedEntries),
        finalizeExhausted: (maxCount) => finalizeExhaustedALWork(input, maxCount),
        releaseAll: (releases) =>
            releaseALWorkClaims(
                queue,
                releases.map((release) => ({
                    entry: release.claim.entry,
                    disposition: toReleaseDisposition(release.outcome, release.claim, input)
                }))
            ),
        renewAll: (leases) => renewALWorkLeases(input, leases),
        readEntry: (key) => queue.getItem(key)
    };
}

async function renewALWorkLeases(
    input: CreateALWorkQueuePortInput,
    leases: readonly ALWorkLease[]
): Promise<ReadonlyMap<string, ALWorkLease>> {
    if (leases.length === 0) {
        return new Map();
    }
    const recoveredKeys = new Set(
        leases.filter((lease) => lease.recovered).map((lease) => toKeyAsString(lease.entry.key))
    );
    const renewed = await input.queue.renewReservations(
        leases.map((lease) => lease.entry),
        Temporal.Duration.from({ milliseconds: computeALWorkRenewalOutliveMs(input.leaseMs) })
    );
    return new Map(
        [...renewed.values()].map((entry) => {
            const key = toKeyAsString(entry.key);
            const leaseUntilMs = computeALWorkLeaseUntilMs(entry, input.leaseMs);
            return [key, { entry, leaseUntilMs, recovered: recoveredKeys.has(key) }];
        })
    );
}

/** How long past a renewal's start its row must live for the store to renew it: the lease and the recovery margin. */
export function computeALWorkRenewalOutliveMs(leaseMs: number): number {
    return leaseMs + Math.ceil(leaseMs / AL_WORK_RENEWAL_RECOVERY_MARGIN_DIVISOR);
}

async function claimALWork(
    input: CreateALWorkQueuePortInput,
    { maxCount, observedEntries, heldTypes }: ClaimALWorkInput
): Promise<readonly ALWorkClaim[]> {
    const typeIds = new Set([...input.workTypes].filter((typeId) => !heldTypes.has(typeId)));
    const share = computeALWorkTimeoutSweepShare(maxCount);
    const recoveredFirst = await reserveALWorkTimeouts(input, { typeIds, maxCount: share, observedEntries });
    const pending = await reservePendingALWork(input, {
        typeIds,
        maxCount: maxCount - recoveredFirst.size,
        observedEntries
    });
    const recoveredNext = recoveredFirst.size < share
        ? new Map<Key, ResourceEntry>()
        : await reserveALWorkTimeouts(input, {
            typeIds,
            maxCount: maxCount - recoveredFirst.size - pending.size,
            observedEntries
        });
    return [
        ...[...pending.values()].map((entry) => toALWorkClaim(entry, input.leaseMs, false)),
        ...[...recoveredFirst.values(), ...recoveredNext.values()].map((entry) =>
            toALWorkClaim(entry, input.leaseMs, true)
        )
    ];
}

/**
 * The rows of a claim the lease-timeout sweep reads for first: a quarter, and never less than one, so a backlog of
 * pending work that would fill every claim cannot keep a lapsed lease waiting.
 */
function computeALWorkTimeoutSweepShare(maxCount: number): number {
    return Math.min(maxCount, Math.max(1, Math.floor(maxCount / AL_WORK_TIMEOUT_SWEEP_SHARE_DIVISOR)));
}

async function claimObservedALWork(
    input: CreateALWorkQueuePortInput,
    observedEntries: readonly ResourceEntry[]
): Promise<readonly ALWorkClaim[]> {
    const pending = await reservePendingALWork(input, {
        typeIds: input.workTypes,
        maxCount: observedEntries.length,
        observedEntries
    });
    return [...pending.values()].map((entry) => toALWorkClaim(entry, input.leaseMs, false));
}

async function reservePendingALWork(
    input: CreateALWorkQueuePortInput,
    { typeIds, maxCount, observedEntries }: ReserveALWorkInput
): Promise<Map<Key, ResourceEntry>> {
    if (typeIds.size === 0 || maxCount <= 0) {
        return new Map();
    }
    return await input.queue.reserveEntries({
        typeIds: new Set(typeIds),
        statusIds: new Set(NEW_AND_RETRY_STATUSES),
        reservationInput: { maxToReserve: maxCount, maxAttempts: AL_WORK_MAX_ATTEMPTS },
        observedEntries
    });
}

/**
 * The lease-timeout sweep reads only while its window is open, and not for a selection that observed no reservation:
 * it could recover nothing. A sweep that comes back with fewer rows than it read for closes the window. A sweep that
 * left a held type out closes nothing: that type's lapsed lease would wait another lease once its gate opens.
 */
async function reserveALWorkTimeouts(
    input: CreateALWorkQueuePortInput,
    { typeIds, maxCount, observedEntries }: ReserveALWorkInput
): Promise<Map<Key, ResourceEntry>> {
    const nowMs = input.nowMs();
    if (
        typeIds.size === 0 || maxCount <= 0 ||
        observedEntries?.some((entry) => entry.status === EntityStatus.RESERVED) === false ||
        !isALWorkLeaseSweepOpen(input.leaseRecovery, 'timeout', nowMs)
    ) {
        return new Map();
    }
    const reserved = await input.queue.reserveTimeoutEntries({
        typeIds: new Set(typeIds),
        reservationInput: { maxToReserve: maxCount, maxAttempts: AL_WORK_MAX_ATTEMPTS },
        timeSinceStartTs: Temporal.Duration.from({ milliseconds: input.leaseMs }),
        observedEntries
    });
    if (reserved.size < maxCount && typeIds.size === input.workTypes.size) {
        spendALWorkLeaseSweep(input.leaseRecovery, 'timeout', nowMs);
    }
    return reserved;
}

async function finalizeExhaustedALWork(
    input: CreateALWorkQueuePortInput,
    maxCount: number
): Promise<readonly ALWorkClaim[]> {
    const { queue, workTypes, leaseMs } = input;
    const nowMs = input.nowMs();
    if (maxCount <= 0 || !isALWorkLeaseSweepOpen(input.leaseRecovery, 'finalization', nowMs)) {
        return [];
    }
    const reserved = await queue.reserveRetryExhaustionFinalizations(new Set(workTypes), {
        maxAttempts: AL_WORK_MAX_ATTEMPTS,
        maxToReserve: maxCount,
        staleAfterMs: leaseMs
    });
    if (reserved.size < maxCount) {
        spendALWorkLeaseSweep(input.leaseRecovery, 'finalization', nowMs);
    }
    return [...reserved.values()].map(({ entry }) => toALWorkClaim(entry, leaseMs, false));
}

/**
 * The lease belongs to the reservation, not to the caller's clock: a queue that stamps the start
 * from its own store (Postgres `now()`) would otherwise disagree with a claim measured after the
 * round trip. Readiness probes round the stored start up to the millisecond, so this does too.
 */
export function computeALWorkLeaseUntilMs(entry: ResourceEntry, leaseMs: number): number {
    const startTs = entry.dequeueAudit.startTs;
    assertReservedWorkStart(startTs);
    return Number(
        startTs.round({ smallestUnit: 'millisecond', roundingMode: 'ceil' }).epochMilliseconds
    ) + leaseMs;
}

function assertReservedWorkStart(
    startTs: Temporal.Instant | undefined
): asserts startTs is Temporal.Instant {
    if (startTs === undefined) {
        throw new TypeError('A reserved work entry carries no reservation start');
    }
}

function toALWorkClaim(entry: ResourceEntry, leaseMs: number, recovered: boolean): ALWorkClaim {
    return {
        entry,
        attempts: entry.dequeueAudit.attempts,
        leaseUntilMs: computeALWorkLeaseUntilMs(entry, leaseMs),
        recovered
    };
}

/**
 * A batch whose one reservation was recovered elsewhere must not strand the releases beside it: the
 * queue validates the whole batch before it writes, so the lost key leaves the batch and the rest is
 * written. Each pass removes at least one release, so this terminates.
 *
 * A conditional write that loses under contention is different: the queue has already rejected the
 * batch as a whole and cannot say which row lost from the error alone, so the batch degrades once to
 * the one-at-a-time path it replaced.
 */
async function releaseALWorkClaims(
    queue: QueueBoxResourceEntryRepository,
    releases: readonly ResourceInboxRelease[]
): Promise<void> {
    let remaining = releases;
    while (remaining.length > 0) {
        try {
            await queue.releaseEntries(remaining);
            return;
        }
        catch (error) {
            if (error instanceof IndexedDbQueueWriteConflictError) {
                await releaseALWorkClaimsSerially(queue, remaining);
                return;
            }
            if (!(error instanceof ResourceInboxLostReservationError)) {
                throw error;
            }
            remaining = remaining.filter((release) => !isKeysEqual(release.entry.key, error.key));
        }
    }
}

/**
 * One conflicting row must not discard the releases beside it. Every release is written on its own,
 * in order, so each one that can land lands; the first rejection the batched attempt hid is then
 * raised, exactly as a single-claim release would have raised it. One pass only -- a conflict that
 * survives it belongs to the next batch, after the lease recovery the caller already relies on.
 */
async function releaseALWorkClaimsSerially(
    queue: QueueBoxResourceEntryRepository,
    releases: readonly ResourceInboxRelease[]
): Promise<void> {
    let raised: Error | undefined;
    for (const release of releases) {
        try {
            await queue.releaseEntries([release]);
        }
        catch (error) {
            if (!(error instanceof ResourceInboxLostReservationError)) {
                raised ??= toError(error);
            }
        }
    }
    if (raised !== undefined) {
        throw raised;
    }
}

/**
 * Whether a release ends its row without completing it: a claim that answered `non-retryable`, or a `retry` on the
 * row's last attempt, which the queue writes failed. A row that expires before its next attempt is not one.
 */
export function isALWorkReleaseAbandoned({ claim, outcome }: ALWorkRelease): boolean {
    return outcome.status === 'non-retryable' ||
        (outcome.status === 'retry' &&
            retryAfterAttempt(DEFAULT_RESOURCE_INBOX_RETRY_POLICY, claim.attempts, 0).status === 'failed');
}

function toReleaseDisposition(
    outcome: ALWorkOutcome,
    claim: ALWorkClaim,
    input: CreateALWorkQueuePortInput
): ResourceInboxReleaseDisposition {
    switch (outcome.status) {
        case 'completed':
            return { status: EntityStatus.COMPLETED, delayMs: null };
        case 'non-retryable':
            return { status: EntityStatus.NON_RETRYABLE, delayMs: null };
        case 'not-ready':
            return {
                status: EntityStatus.RETRY,
                delayMs: Math.ceil(outcome.readyAtMs - input.nowMs()),
                reason: 'not-ready'
            };
        case 'retry': {
            const decision = retryAfterAttempt(
                DEFAULT_RESOURCE_INBOX_RETRY_POLICY,
                claim.attempts,
                input.random()
            );
            return decision.status === 'failed'
                ? { status: EntityStatus.FAILED, delayMs: null }
                : { status: EntityStatus.RETRY, delayMs: Math.max(1, decision.delayMs ?? 1) };
        }
    }
}

/**
 * Reads every status of a scan across every type in `workTypes` from one repository call, each type's page in due
 * order. It keeps every type's page whole: a scan may rate one type's rows later than their own next time, so a cut
 * across types would let that type's rows take another type's due rows' places. It reports whether the queue held
 * more rows than the scan returned, which a page that stopped at its bound of expired rows says it did.
 */
async function readMergedALWorkPageScans(
    queue: QueueBoxResourceEntryRepository,
    workTypes: ReadonlySet<string>,
    inputs: readonly ReadALWorkPageScanInput[]
): Promise<readonly ALWorkPageScan[]> {
    const types = [...workTypes];
    const pages = await queue.readWorkPages(
        inputs.flatMap((input) =>
            types.map((typeId) => ({
                typeId,
                status: input.status,
                maxToRead: input.maxToRead,
                order: 'due',
                cursor: null
            }))
        )
    );
    return inputs.map((input, index) => {
        const typePages = pages.slice(index * types.length, (index + 1) * types.length);
        const entries = typePages.flatMap((page) => page.entries);
        const expiredBoundDueTsByType = new Map(
            typePages.flatMap((page, typeIndex) =>
                page.expiredBoundDueTs === null ? [] : [[types[typeIndex], page.expiredBoundDueTs] as const]
            )
        );
        return {
            entries,
            hasMoreEntries: expiredBoundDueTsByType.size > 0 ||
                typePages.some((page) => page.entries.length >= input.maxToRead),
            expiredBoundDueTsByType
        };
    });
}

/**
 * Reads across every type in `workTypes`, concatenating whole per-type pages until `maxToRead`
 * is met. A type that drains exactly at the cap is not left ambiguous: the read continues into
 * the next type (reads are non-destructive, so re-reading a drained type on a later call is
 * harmless) rather than fabricating a resume position the underlying queue never issued. Each type's
 * page is read in due order (`ResourceInboxWorkPage.Order`), so the rows a page observes, and a claim of
 * them takes, are the type's earliest: work that queued up is handed on in the order it arrived (D1253).
 */
async function readMergedALWorkPage(
    queue: QueueBoxResourceEntryRepository,
    workTypes: ReadonlySet<string>,
    input: ReadALWorkPageInput
): Promise<ALWorkPage> {
    const { status, maxToRead, cursor } = input;
    const types = [...workTypes];
    const cursorIndex = cursor === null ? -1 : types.indexOf(cursor.typeId);
    const startIndex = Math.max(0, cursorIndex);
    const entries: ResourceEntry[] = [];
    let nextCursor: ResourceInboxWorkPage.Cursor | null = null;

    for (let index = startIndex; index < types.length; index += 1) {
        const page = await queue.readWorkPage({
            typeId: types[index],
            status,
            maxToRead: maxToRead - entries.length,
            order: 'due',
            cursor: index === cursorIndex ? cursor : null
        });
        entries.push(...page.entries);
        if (page.nextCursor !== null) {
            nextCursor = page.nextCursor;
            break;
        }
    }

    return { entries, nextCursor };
}
