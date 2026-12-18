import { Temporal } from '@js-temporal/polyfill';
import { Either } from '../resilience/Either.ts';
import { toError } from '../resilience/to-error.ts';
import { computeResourceInboxRelease } from './compute-resource-inbox-release.ts';
import {
    decodeStoredResourceEntry,
    decodeStoredResourceEntryValue,
    encodeStoredResourceEntry,
    type StoredResourceEntry
} from './indexed-db-queue-box-entry-codec.ts';
import {
    computeIndexedDbQueuePut,
    isStoredQueueEntryExpired,
    type ComputedIndexedDbQueueMutation
} from './indexed-db-queue-box-entry.ts';
import {
    isIdempotentHandlerFinalizedRelease,
    ResourceInboxLostReservationError,
    type ResourceInboxRelease
} from './queue-box-types.ts';
import { hasSameResourceEntryValue } from './resource-entry-observations.ts';
import {
    computeResourceInboxRenewal,
    type ResourceInboxRenewalLease
} from './resource-inbox/compute-resource-inbox-renewal.ts';
import {
    EntityStatus,
    toKeyAsString,
    type Key,
    type ResourceEntry
} from './ResourceEntry.ts';

interface ComputeIndexedDbQueueReleaseInput {
    readonly currentEntries: ReadonlyMap<string, ResourceEntry>;
    readonly releasedAt: Temporal.Instant;
    readonly releases: readonly ResourceInboxRelease[];
    readonly storedEntries: ReadonlyMap<string, StoredResourceEntry>;
}

interface ComputedIndexedDbQueueRelease {
    readonly mutations: readonly ComputedIndexedDbQueueMutation[];
    readonly result: Map<Key, ResourceEntry>;
}

export function computeIndexedDbQueueRelease(
    input: ComputeIndexedDbQueueReleaseInput
): Either<ResourceInboxLostReservationError, ComputedIndexedDbQueueRelease> {
    const result = new Map<Key, ResourceEntry>();
    const mutations: ComputedIndexedDbQueueMutation[] = [];
    for (const release of input.releases) {
        const resource = release.entry;
        const stored = input.storedEntries.get(toKeyAsString(resource.key));
        const current = input.currentEntries.get(toKeyAsString(resource.key));
        if (
            !stored ||
            !current ||
            (
                (
                    isStoredQueueEntryExpired(stored, input.releasedAt) ||
                    stored.status !== EntityStatus.RESERVED ||
                    !hasSameResourceEntryValue(current, resource)
                ) &&
                !isIdempotentHandlerFinalizedRelease({
                    current,
                    reserved: resource,
                    disposition: release.disposition,
                    observedAt: input.releasedAt
                })
            )
        ) {
            return Either.ofLeft(
                new ResourceInboxLostReservationError(
                    resource.key,
                    resource.dequeueAudit.attempts
                )
            );
        }
        if (current.status !== EntityStatus.RESERVED) {
            result.set(current.key, current);
            continue;
        }
        const updated = computeResourceInboxRelease(current, release.disposition, input.releasedAt);
        result.set(updated.key, updated);
        mutations.push(computeIndexedDbQueuePut(stored, updated));
    }
    return Either.ofRight({ mutations, result });
}

interface ComputedIndexedDbQueueRenewal {
    readonly entry: ResourceEntry;
    readonly value: StoredResourceEntry;
}

/**
 * The stored row renewed at its next revision, or null where the claim is lost: the row is gone, expired or no
 * longer reserved as observed. A row that does not decode, or decodes under another key, is an error.
 */
export function computeIndexedDbQueueRenewal(
    value: IDBRequest['result'],
    observed: ResourceEntry,
    renewal: ResourceInboxRenewalLease
): Either<Error, ComputedIndexedDbQueueRenewal | null> {
    if (value === undefined) {
        return Either.ofRight(null);
    }
    try {
        const stored = decodeStoredResourceEntryValue(value);
        if (stored.keyString !== toKeyAsString(observed.key)) {
            return Either.ofLeft(new TypeError('IndexedDB queue lookup returned a row for another key'));
        }
        const entry = computeResourceInboxRenewal(decodeStoredResourceEntry(stored), observed, renewal);
        return Either.ofRight(
            entry === undefined ? null : { entry, value: encodeStoredResourceEntry(entry, stored.revision + 1) }
        );
    }
    catch (error) {
        return Either.ofLeft(toError(error));
    }
}
