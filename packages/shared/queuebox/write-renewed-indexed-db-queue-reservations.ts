import { toError } from '../resilience/to-error.ts';
import { computeIndexedDbQueueRenewals } from './compute-indexed-db-queue-release.ts';
import { readStoredQueueEntries } from './indexed-db-queue-box-store.ts';
import type { ResourceInboxRenewalTerms } from './resource-inbox/compute-resource-inbox-renewal.ts';
import { toKeyAsString, type Key, type ResourceEntry } from './ResourceEntry.ts';
import { writeComputedIndexedDbQueueMutations } from './write-computed-indexed-db-queue-mutations.ts';

export interface WriteRenewedIndexedDbQueueReservationsInput {
    readonly db: IDBDatabase;
    readonly storeName: string;
    readonly observed: readonly ResourceEntry[];
    readonly renewal: ResourceInboxRenewalTerms;
}

/**
 * Reads the rows, computes their renewals and writes them revision-guarded, as a release does. A row another writer
 * changed after the read conflicts the whole write, so each row is then read again and renewed on its own: the row
 * that writer changed is lost alone. Those rows commit one by one, so a row that then fails is lost alone too: the
 * failure is raised only when no row was renewed, since a caller that retries its old observations would otherwise
 * lose the rows already renewed. Where another row was renewed the failure itself is dropped: the row is left out of
 * the result, so the caller counts its claim lost, and the queue has no channel for an error it does not raise (its
 * operation observer is told of operations before they run, not of their failures).
 */
export async function writeRenewedIndexedDbQueueReservations(
    input: WriteRenewedIndexedDbQueueReservationsInput
): Promise<Map<Key, ResourceEntry>> {
    const renewed = await writeGuardedIndexedDbQueueRenewals(input, input.observed);
    if (renewed !== undefined) {
        return renewed;
    }
    const renewedEach = new Map<Key, ResourceEntry>();
    let failure: Error | undefined;
    for (const observed of input.observed) {
        try {
            for (const [key, entry] of await writeGuardedIndexedDbQueueRenewals(input, [observed]) ?? []) {
                renewedEach.set(key, entry);
            }
        }
        catch (error) {
            failure ??= toError(error);
        }
    }
    if (failure !== undefined && renewedEach.size === 0) {
        throw failure;
    }
    return renewedEach;
}

/** The rows renewed, or undefined where a row changed after the read and the guarded write conflicted. */
async function writeGuardedIndexedDbQueueRenewals(
    input: WriteRenewedIndexedDbQueueReservationsInput,
    observed: readonly ResourceEntry[]
): Promise<Map<Key, ResourceEntry> | undefined> {
    const keyStrings = observed.map((entry) => toKeyAsString(entry.key));
    const storedEntries = await readStoredQueueEntries(input.db, input.storeName, keyStrings);
    const computed = computeIndexedDbQueueRenewals({ observed, renewal: input.renewal, storedEntries });
    const written = await writeComputedIndexedDbQueueMutations({
        db: input.db,
        storeName: input.storeName,
        mutations: computed.mutations
    });
    return written ? computed.result : undefined;
}
