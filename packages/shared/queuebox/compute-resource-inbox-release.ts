import { Temporal } from '@js-temporal/polyfill';

import { Either } from '../resilience/Either.ts';
import {
    ResourceInboxInvalidReleaseDispositionError,
    type ResourceInboxRelease,
    type ResourceInboxReleaseDisposition
} from './queue-box-types.ts';
import { EntityStatus, type ResourceEntry } from './ResourceEntry.ts';

/**
 * What a release sets on its row apart from the clock it reads: a queue whose claims compare due times with another
 * clock than its own process's (PostgreSQL's `now()`) applies the schedule on that clock.
 */
export interface ResourceInboxReleaseSchedule {
    readonly status: EntityStatus;
    readonly attempts: number;
    /** A retry is due this long after its release; a final release is never due. */
    readonly retryDelayMs: number | null;
    /** A not-ready retry is never due after its row expires, so its refunded attempt cannot outlive the row. */
    readonly dueCappedAtExpiry: boolean;
}

export function computeResourceInboxReleaseSchedule(
    reserved: ResourceEntry,
    disposition: ResourceInboxReleaseDisposition
): ResourceInboxReleaseSchedule {
    const notReady = disposition.status === EntityStatus.RETRY && disposition.reason === 'not-ready';
    return {
        status: disposition.status,
        attempts: notReady ? reserved.dequeueAudit.attempts - 1 : reserved.dequeueAudit.attempts,
        retryDelayMs: disposition.delayMs,
        dueCappedAtExpiry: notReady
    };
}

/** The due time a schedule gives a release at `releasedAt`, on whichever clock read it. */
export function computeResourceInboxReleaseDueTs(
    schedule: ResourceInboxReleaseSchedule,
    expiryTs: Temporal.Instant,
    releasedAt: Temporal.Instant
): Temporal.Instant | undefined {
    if (schedule.retryDelayMs === null) {
        return undefined;
    }
    const retryAt = releasedAt.add({ milliseconds: schedule.retryDelayMs });
    return schedule.dueCappedAtExpiry && Temporal.Instant.compare(retryAt, expiryTs) > 0 ? expiryTs : retryAt;
}

export function computeResourceInboxRelease(
    reserved: ResourceEntry,
    disposition: ResourceInboxReleaseDisposition,
    releasedAt: Temporal.Instant
): ResourceEntry {
    const schedule = computeResourceInboxReleaseSchedule(reserved, disposition);
    return {
        ...reserved,
        status: schedule.status,
        dequeueAudit: {
            startTs: reserved.dequeueAudit.startTs,
            endTs: releasedAt,
            nextTs: computeResourceInboxReleaseDueTs(schedule, reserved.audit.expiryTs, releasedAt),
            attempts: schedule.attempts
        }
    };
}

export function validateResourceInboxReleaseDisposition(
    input: ResourceInboxReleaseDisposition
): Either<ResourceInboxInvalidReleaseDispositionError, ResourceInboxReleaseDisposition> {
    if (typeof input !== 'object' || input === null) {
        return Either.ofLeft(new ResourceInboxInvalidReleaseDispositionError());
    }
    const status = 'status' in input ? input.status : undefined;
    const delayMs = 'delayMs' in input ? input.delayMs : undefined;
    const reason = 'reason' in input ? input.reason : undefined;
    if (
        status === EntityStatus.RETRY &&
        typeof delayMs === 'number' &&
        Number.isSafeInteger(delayMs) &&
        delayMs >= 1 &&
        (reason === undefined || reason === 'not-ready')
    ) {
        return Either.ofRight(reason === 'not-ready' ? { status, delayMs, reason } : { status, delayMs });
    }

    if (delayMs === null && reason === undefined) {
        switch (status) {
            case EntityStatus.COMPLETED:
            case EntityStatus.FAILED:
            case EntityStatus.ABORTED:
            case EntityStatus.NON_RETRYABLE:
            case EntityStatus.PARTITIONED:
            case EntityStatus.MERGED:
                return Either.ofRight({ status, delayMs });
        }
    }

    return Either.ofLeft(new ResourceInboxInvalidReleaseDispositionError());
}

/**
 * Every release of a batch with its own disposition normalized. A malformed disposition is a
 * programmer error rather than a release outcome, so the three queues share this one throwing
 * boundary and reject the whole batch through it before any row is read.
 */
export function toValidatedResourceInboxReleases(
    releases: readonly ResourceInboxRelease[]
): readonly ResourceInboxRelease[] {
    return releases.map((release) => ({
        entry: release.entry,
        disposition: validateResourceInboxReleaseDisposition(release.disposition).fold(
            (error) => {
                throw error;
            },
            (value) => value
        )
    }));
}
