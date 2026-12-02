import type { GroupRef } from '@shared/api/group-types.ts';
import {
    computeVersionProbedValidUntil,
    VersionProbedReadThroughCache,
    type VersionProbedReads
} from '@shared/cache/store-backed/version-probed-read-through-cache.ts';

import type { RuntimeStateReadBatchVersionReader } from '../../../runtime-state/read-batch/runtime-state-read-batch.ts';
import { groupStateGroupStorageKey } from '../persistence/aggregate/group-aggregate-storage-keys.ts';
import type { GroupStateMembership } from '../persistence/membership/group-state-membership.ts';
import {
    readGroupStateMembershipVersions,
    readVersionedGroupStateMembership
} from '../persistence/membership/read-group-state-memberships.ts';

export interface GroupStateMembershipCacheDependencies {
    readonly versionReader: RuntimeStateReadBatchVersionReader;
    /** The one clock: a membership is read at this instant and kept only until its group or a row it shows expires. */
    readonly nowEpochMs: () => number;
    readonly maxEntries: number;
}

/**
 * The current group and member rows of each group, as durable as a full read. Groups with a kept membership cost one
 * version probe together while their group and member rows are unchanged; presence writes that leave the group row
 * move neither. Any other read is one statement per group that returns the rows with their version.
 */
export class GroupStateMembershipCache {
    /** Null keeps a group without a live row, under the version of the rows it leaves, until a write moves them. */
    private readonly cache: VersionProbedReadThroughCache<GroupRef, GroupStateMembership | null>;

    public constructor(dependencies: GroupStateMembershipCacheDependencies) {
        const { versionReader, nowEpochMs } = dependencies;
        this.cache = new VersionProbedReadThroughCache({
            readVersions: async (refs) => await readGroupStateMembershipVersions(versionReader, refs),
            readValue: async (ref) => {
                const observedAtEpochMs = nowEpochMs();
                const read = await readVersionedGroupStateMembership(versionReader, ref, observedAtEpochMs);
                const groupExpiry = read.membership?.group.expiresAtEpochMs ?? null;
                return {
                    value: read.membership ?? null,
                    version: read.version?.version ?? null,
                    validUntilEpochMs: computeVersionProbedValidUntil(
                        [...(read.version?.expireAtEpochMs ?? []), ...(groupExpiry === null ? [] : [groupExpiry])],
                        observedAtEpochMs
                    )
                };
            },
            toCacheKey: groupStateGroupStorageKey,
            nowEpochMs,
            maxEntries: dependencies.maxEntries
        });
    }

    /** The groups kept, each absent group's null among them. */
    public size(): number {
        return this.cache.size();
    }

    /** The memberships in ref order, every kept group probed by one statement. */
    public async readMemberships(refs: readonly GroupRef[]): Promise<VersionProbedReads<GroupStateMembership>> {
        const read = await this.cache.readMany(refs);
        return { ...read, values: read.values.map((membership) => membership ?? undefined) };
    }
}
