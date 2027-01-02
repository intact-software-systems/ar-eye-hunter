import { LatestRepository } from '@shared/cache/LatestRepository.ts';

import { GroupStateRepositoryInvariantCorruptionError } from '../persistence/group-state-persistence-contracts.ts';

const OMITTED_GROUP_LOG_INTERVAL_MS = 60_000;
/** Past this many unreadable groups the oldest may log again before its interval ends. */
const OMITTED_GROUP_LOG_MAX_GROUPS = 1_000;

/**
 * Reads one group's part of a list. A list leaves out a group whose stored rows do not decode or contradict each other,
 * and says so with one warning per stored key and interval. A read of that group alone still fails.
 */
export class ListedGroupReader {
    private readonly writtenAtByStorageKey = new LatestRepository<string, number>({
        ttlMs: OMITTED_GROUP_LOG_INTERVAL_MS,
        maxEntries: OMITTED_GROUP_LOG_MAX_GROUPS
    });

    async read<T>(readGroup: () => T | Promise<T>): Promise<T | undefined> {
        try {
            return await readGroup();
        }
        catch (error) {
            if (!(error instanceof GroupStateRepositoryInvariantCorruptionError)) {
                throw error;
            }
            this.writeOmittedGroup(error);
            return undefined;
        }
    }

    private writeOmittedGroup(error: GroupStateRepositoryInvariantCorruptionError): void {
        const nowMs = Date.now();
        if (this.writtenAtByStorageKey.readAt(error.storageKey, nowMs) !== undefined) {
            return;
        }
        this.writtenAtByStorageKey.acceptAt({ key: error.storageKey, value: nowMs, nowEpochMs: nowMs });
        console.warn(`A room list went on without a room it cannot read. ${error.message}`);
    }
}
