import type { Temporal } from '@js-temporal/polyfill';

import { waitForIndexedDbTransaction } from '../persistence/indexed-db-request.ts';
import { toError } from '../resilience/to-error.ts';
import { computeResourceInboxRenewal } from './compute-resource-inbox-renewal.ts';
import {
    decodeStoredResourceEntry,
    decodeStoredResourceEntryValue,
    encodeStoredResourceEntry,
    type StoredResourceEntry
} from './indexed-db-queue-box-entry-codec.ts';
import { toKeyAsString, type Key, type ResourceEntry } from './ResourceEntry.ts';

export interface WriteIndexedDbQueueRenewalsInput {
    readonly db: IDBDatabase;
    readonly storeName: string;
    readonly observed: readonly ResourceEntry[];
    readonly renewedAt: Temporal.Instant;
}

interface IndexedDbQueueRenewal {
    readonly entry: ResourceEntry;
    readonly value: StoredResourceEntry;
}

/**
 * Every renewal in one readwrite transaction: each row is read and, still reserved as observed, written in the same
 * transaction, so no other writer lands between the comparison and the write and a lost row loses alone.
 */
export async function writeIndexedDbQueueRenewals(
    input: WriteIndexedDbQueueRenewalsInput
): Promise<Map<Key, ResourceEntry>> {
    const transaction = input.db.transaction(input.storeName, 'readwrite');
    const completed = waitForIndexedDbTransaction(transaction);
    const store = transaction.objectStore(input.storeName);
    const renewed = new Map<Key, ResourceEntry>();
    let storedValueError: Error | undefined;
    for (const observed of input.observed) {
        const request = store.get(toKeyAsString(observed.key));
        request.onsuccess = () => {
            try {
                const stored = request.result === undefined
                    ? undefined
                    : decodeStoredResourceEntryValue(request.result);
                const renewal = computeIndexedDbQueueRenewal(stored, observed, input.renewedAt);
                if (renewal !== undefined) {
                    store.put(renewal.value);
                    renewed.set(renewal.entry.key, renewal.entry);
                }
            }
            catch (error) {
                storedValueError = toError(error);
                transaction.abort();
            }
        };
    }
    try {
        await completed;
    }
    catch (error) {
        throw storedValueError ?? toError(error);
    }
    return renewed;
}

/** The stored row renewed at its next revision, or undefined where the claim is lost; a row of another key throws. */
function computeIndexedDbQueueRenewal(
    stored: StoredResourceEntry | undefined,
    observed: ResourceEntry,
    renewedAt: Temporal.Instant
): IndexedDbQueueRenewal | undefined {
    if (stored === undefined) {
        return undefined;
    }
    if (stored.keyString !== toKeyAsString(observed.key)) {
        throw new TypeError('IndexedDB queue lookup returned a row for another key');
    }
    const entry = computeResourceInboxRenewal(decodeStoredResourceEntry(stored), observed, renewedAt);
    return entry === undefined ? undefined : { entry, value: encodeStoredResourceEntry(entry, stored.revision + 1) };
}
