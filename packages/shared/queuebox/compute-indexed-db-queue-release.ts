import { Temporal } from '@js-temporal/polyfill';
import { Either } from '../resilience/Either.ts';
import { computeResourceInboxRelease } from './compute-resource-inbox-release.ts';
import {
    decodeStoredResourceEntry,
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
    computeResourceInboxRenewals,
    type ResourceInboxRenewalTerms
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

interface ComputedIndexedDbQueueWrite {
    readonly mutations: readonly ComputedIndexedDbQueueMutation[];
    readonly result: Map<Key, ResourceEntry>;
}

export function computeIndexedDbQueueRelease(
    input: ComputeIndexedDbQueueReleaseInput
): Either<ResourceInboxLostReservationError, ComputedIndexedDbQueueWrite> {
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

interface ComputeIndexedDbQueueRenewalsInput {
    readonly observed: readonly ResourceEntry[];
    readonly renewal: ResourceInboxRenewalTerms;
    readonly storedEntries: ReadonlyMap<string, StoredResourceEntry>;
}

/** Each observed row the read found still reserved as observed, renewed at its next revision; any other row is lost. */
export function computeIndexedDbQueueRenewals(
    input: ComputeIndexedDbQueueRenewalsInput
): ComputedIndexedDbQueueWrite {
    const { storedEntries } = input;
    const renewed = computeResourceInboxRenewals(input.observed, (key) => {
        const stored = storedEntries.get(key);
        return stored === undefined ? undefined : decodeStoredResourceEntry(stored);
    }, input.renewal);
    return {
        mutations: renewed.map((entry) => computeIndexedDbQueuePut(storedEntries.get(toKeyAsString(entry.key)), entry)),
        result: new Map(renewed.map((entry) => [entry.key, entry]))
    };
}
