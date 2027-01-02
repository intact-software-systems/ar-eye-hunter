import type { GroupRef, GroupSnapshot } from '@shared/api/group-types.ts';
import {
    computeVersionProbedValidUntil,
    VersionProbedReadThroughCache,
    type VersionProbedStoreReads
} from '@shared/cache/store-backed/version-probed-read-through-cache.ts';

import type { RuntimeStateReadBatchVersionReader } from '../../../runtime-state/read-batch/runtime-state-read-batch.ts';
import { groupStateGroupStorageKey } from '../persistence/aggregate/group-aggregate-storage-keys.ts';
import { GroupStateRepositoryInvariantCorruptionError } from '../persistence/group-state-persistence-contracts.ts';
import type { GroupStateSnapshotRepository } from '../persistence/group-state-snapshot-repository.ts';
import { readGroupStateSnapshotVersions } from '../persistence/read-group-state-authority.ts';

export interface GroupStateCurrentSnapshotCacheDependencies {
    readonly repository: Pick<GroupStateSnapshotRepository, 'readVersionedSnapshot'>;
    readonly versionReader: RuntimeStateReadBatchVersionReader;
    /** The one clock: the snapshot is assembled at this instant and kept only until a lease or row it shows expires. */
    readonly nowEpochMs: () => number;
    readonly maxEntries: number;
}

/** The snapshots in ref order, with the statements the read issued: a full read that fell back to several counts once. */
export interface GroupStateCurrentSnapshotReads {
    readonly snapshots: readonly (GroupSnapshot | undefined)[];
    readonly probes: number;
    readonly reads: number;
}

/** Null for a group without a live row, and the error for one whose rows cannot be read. */
type ReadGroupSnapshot = GroupSnapshot | GroupStateRepositoryInvariantCorruptionError | null;

/**
 * The current group snapshot, as durable as a full read. Groups with a kept snapshot cost one revision probe together
 * while unchanged; any other read is one statement per group that returns the rows with their version. A kept snapshot
 * is served only while the probe reports exactly the row versions it was assembled from, and only until a lease or row
 * it shows expires.
 */
export class GroupStateCurrentSnapshotCache {
    /** Null keeps a group without a live row, under the version of the rows it leaves, until a write moves them. */
    private readonly cache: VersionProbedReadThroughCache<GroupRef, ReadGroupSnapshot>;
    private readonly dependencies: GroupStateCurrentSnapshotCacheDependencies;

    public constructor(dependencies: GroupStateCurrentSnapshotCacheDependencies) {
        this.dependencies = dependencies;
        this.cache = new VersionProbedReadThroughCache({
            ...this.toStoreReads(dependencies.versionReader),
            toCacheKey: groupStateGroupStorageKey,
            nowEpochMs: dependencies.nowEpochMs,
            maxEntries: dependencies.maxEntries
        });
    }

    /** The groups kept, each absent group's null among them. */
    public size(): number {
        return this.cache.size();
    }

    /** `versionReader` reads the store for this call, in place of the reader the cache was given. */
    public async readSnapshot(
        ref: GroupRef,
        versionReader = this.dependencies.versionReader
    ): Promise<GroupSnapshot | undefined> {
        const read = await this.cache.readMany([ref], this.toStoreReads(versionReader));
        const [snapshot] = read.values;
        if (snapshot instanceof GroupStateRepositoryInvariantCorruptionError) {
            throw snapshot;
        }
        return snapshot ?? undefined;
    }

    /**
     * The snapshots in ref order, every kept group probed by one statement. A group whose rows cannot be read is
     * undefined and does not fail the others; its own read says why.
     */
    public async readSnapshots(refs: readonly GroupRef[]): Promise<GroupStateCurrentSnapshotReads> {
        const read = await this.cache.readMany(refs);
        return {
            snapshots: read.values.map((snapshot) =>
                snapshot === null || snapshot instanceof GroupStateRepositoryInvariantCorruptionError
                    ? undefined
                    : snapshot
            ),
            probes: read.probes,
            reads: read.reads
        };
    }

    private toStoreReads(
        versionReader: RuntimeStateReadBatchVersionReader
    ): VersionProbedStoreReads<GroupRef, ReadGroupSnapshot> {
        const { repository, nowEpochMs } = this.dependencies;
        return {
            readVersions: async (refs) => await readGroupStateSnapshotVersions(versionReader, refs, nowEpochMs()),
            readValue: async (ref) => {
                const observedAtEpochMs = nowEpochMs();
                try {
                    const read = await repository.readVersionedSnapshot(versionReader, ref, observedAtEpochMs);
                    return {
                        value: read.snapshot ?? null,
                        version: read.version?.version ?? null,
                        validUntilEpochMs: computeVersionProbedValidUntil(
                            [
                                ...(read.version?.expireAtEpochMs ?? []),
                                ...(read.snapshot === undefined ? [] : toSnapshotExpiries(read.snapshot))
                            ],
                            observedAtEpochMs
                        )
                    };
                }
                catch (error) {
                    if (error instanceof GroupStateRepositoryInvariantCorruptionError) {
                        // Without a version it answers this read and is never kept.
                        return { value: error, version: null, validUntilEpochMs: null };
                    }
                    throw error;
                }
            }
        };
    }
}

/** The snapshot's live presence ends with the group's expiry and with each shown session's lease. */
function toSnapshotExpiries(snapshot: GroupSnapshot): readonly number[] {
    return [
        ...(snapshot.group.expiresAtEpochMs === null ? [] : [snapshot.group.expiresAtEpochMs]),
        ...snapshot.activeSessions.map((session) => session.expiresAtEpochMs)
    ];
}
