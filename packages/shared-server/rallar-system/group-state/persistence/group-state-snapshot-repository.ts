import type {
    Group,
    GroupRef,
    GroupScope,
    GroupSnapshot
} from '@shared/api/group-types.ts';

import type {
    RuntimeStateReadBatchVersion,
    RuntimeStateReadBatchVersionReader
} from '../../../runtime-state/read-batch/runtime-state-read-batch.ts';
import { RuntimeStateJsonStore, type RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateEntry, RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import type { GroupSnapshotPage, GroupSnapshotPageOptions } from '../group-state-service-contracts.ts';
import type { GroupStateCurrentSnapshotCache } from '../snapshot/group-state-current-snapshot-cache.ts';
import { ListedGroupReader } from '../snapshot/listed-group-reader.ts';
import { canonicalStoredGroup, toGroupStateAuthorityGuard } from './aggregate/group-aggregate-repository.ts';
import {
    decodeGroupStateGroupStorageKey,
    groupStateGroupStorageKey,
    groupStateScopeStorageKey
} from './aggregate/group-aggregate-storage-keys.ts';
import {
    assembleGroupStateSnapshot,
    type GroupStateSnapshotAssemblyInput
} from './assemble-group-state-snapshot.ts';
import {
    assertDecodedGroupScope,
    decodeStoredGroupStateKey,
    GroupStateRepositoryInvariantCorruptionError,
    toLiveGroupStateEntryValue,
    type GroupStateAuthoritativeSnapshot
} from './group-state-persistence-contracts.ts';
import { GROUPS_NAMESPACE } from './group-state-runtime-namespaces.ts';
import { canonicalStoredMember } from './membership/group-membership-repository.ts';
import { canonicalStoredSession, canonicalStoredSummary } from './presence/group-presence-repository.ts';
import {
    readGroupStateAuthorityBatch,
    readGroupStateScopeRows,
    readGroupStateSnapshotBatch,
    readVersionedGroupStateSnapshotBatch,
    toGroupStateAuthorityBatchRead,
    toGroupStateAuthoritySelectors,
    type GroupStateAuthorityBatchRead,
    type GroupStateScopeRows
} from './read-group-state-authority.ts';
import {
    readGroupStateSnapshotsForPrincipal,
    type GroupStatePrincipalSnapshotList
} from './read-group-state-for-principal.ts';

/**
 * A snapshot, or undefined for a group without a live row, and the version of exactly the stored rows the read selected;
 * null when no row was selected. An absent group is versioned by the rows it leaves, such as its member rows.
 */
export interface VersionedGroupSnapshot {
    readonly snapshot: GroupSnapshot | undefined;
    readonly version: RuntimeStateReadBatchVersion | null;
}

interface GroupStateSnapshotPageScan {
    readonly groups: readonly Group[];
    readonly hasMore: boolean;
}

export abstract class GroupStateSnapshotRepository extends RuntimeStateJsonStore {
    protected readonly listedGroups = new ListedGroupReader();

    async listSnapshots(scope: GroupScope): Promise<readonly GroupSnapshot[]> {
        const observedAtEpochMs = Date.now();
        const scopeRows = await readGroupStateScopeRows(this.repository, scope, observedAtEpochMs);
        const snapshots = await Promise.all(
            scopeRows.map(async (rows) =>
                await this.listedGroups.read(() => this.toScopeSnapshot(scope, rows, observedAtEpochMs))
            )
        );
        return snapshots.filter((snapshot): snapshot is GroupSnapshot => snapshot !== undefined);
    }

    private toScopeSnapshot(
        scope: GroupScope,
        rows: GroupStateScopeRows,
        observedAtEpochMs: number
    ): GroupSnapshot | undefined {
        const ref = decodeStoredGroupStateKey(rows.groupKey, decodeGroupStateGroupStorageKey);
        assertDecodedGroupScope(ref, scope, rows.groupKey);
        const batch = toGroupStateAuthorityBatchRead({
            ref,
            selectors: toGroupStateAuthoritySelectors(ref),
            selections: rows.selections,
            observedAtEpochMs
        });
        return this.toStableAuthoritativeSnapshot(ref, batch, observedAtEpochMs)?.snapshot;
    }

    /** The principal's groups with the statements the read issued. */
    async readSnapshotListForPrincipal(
        scope: GroupScope,
        principalId: string,
        currentSnapshots: Pick<GroupStateCurrentSnapshotCache, 'readSnapshots'>
    ): Promise<GroupStatePrincipalSnapshotList> {
        return await readGroupStateSnapshotsForPrincipal({
            repository: this.repository,
            scope,
            principalId,
            observedAtEpochMs: Date.now(),
            listedGroups: this.listedGroups,
            readSnapshot: async (ref) => await this.readSnapshot(ref),
            currentSnapshots
        });
    }

    async listSnapshotsPage(
        scope: GroupScope,
        options: GroupSnapshotPageOptions
    ): Promise<GroupSnapshotPage> {
        const page = await this.readSnapshotPageGroups(scope, options);
        const snapshots = await Promise.all(
            page.groups.map(async (group) => await this.listedGroups.read(() => this.readPageSnapshot(group)))
        );
        const last = page.groups.at(-1);
        return {
            snapshots: snapshots.filter((snapshot): snapshot is GroupSnapshot => snapshot !== undefined),
            scannedGroupCount: page.groups.length,
            hasMore: page.hasMore,
            nextGroupKey: last === undefined ? undefined : groupStateGroupStorageKey(last)
        };
    }

    private async readPageSnapshot(ref: GroupRef): Promise<GroupSnapshot | undefined> {
        const observedAtEpochMs = Date.now();
        const batch = await readGroupStateSnapshotBatch(this.repository, ref, observedAtEpochMs);
        return this.toStableAuthoritativeSnapshot(ref, batch, observedAtEpochMs)?.snapshot;
    }

    private async readSnapshotPageGroups(
        scope: GroupScope,
        options: GroupSnapshotPageOptions
    ): Promise<GroupStateSnapshotPageScan> {
        const limit = Math.max(1, Math.floor(options.limit));
        const rawPageLimit = limit + 1;
        const groups: Group[] = [];
        let afterKey = options.afterKey;
        while (true) {
            const entries = await this.listEntriesPage(
                GROUPS_NAMESPACE,
                `${groupStateScopeStorageKey(scope)}:`,
                { afterKey, limit: rawPageLimit }
            );
            for (const entry of entries) {
                afterKey = entry.key;
                const group = await this.listedGroups.read(() => this.toLiveGroup(entry, scope));
                if (group === undefined) {
                    continue;
                }
                if (groups.length === limit) {
                    return { groups, hasMore: true };
                }
                groups.push(group);
            }
            if (entries.length < rawPageLimit) {
                return { groups, hasMore: false };
            }
        }
    }

    private async toLiveGroup(entry: RuntimeStateEntry, scope: GroupScope): Promise<Group | undefined> {
        const stored = await this.toLiveJsonEntryValue(GROUPS_NAMESPACE, entry);
        return stored === undefined ? undefined : canonicalStoredGroup(stored, scope)?.value;
    }

    async readSnapshot(ref: GroupRef): Promise<GroupSnapshot | undefined> {
        return (await this.readSnapshotWithAuthorityGuard(ref))?.snapshot;
    }

    async readSnapshotWithAuthorityGuard(
        ref: GroupRef
    ): Promise<GroupStateAuthoritativeSnapshot | undefined> {
        const observedAtEpochMs = Date.now();
        const batch = await readGroupStateAuthorityBatch(
            this.repository,
            ref,
            observedAtEpochMs
        );
        return this.toStableAuthoritativeSnapshot(ref, batch, observedAtEpochMs);
    }

    /**
     * The snapshot as of the caller's instant with the version of exactly the rows it was assembled from, read in
     * one statement; a read selecting no row carries no version.
     */
    async readVersionedSnapshot(
        reader: RuntimeStateReadBatchVersionReader,
        ref: GroupRef,
        observedAtEpochMs: number
    ): Promise<VersionedGroupSnapshot> {
        const batch = await readVersionedGroupStateSnapshotBatch({
            reader,
            ref,
            observedAtEpochMs
        });
        const stable = this.toStableAuthoritativeSnapshot(ref, batch.read, observedAtEpochMs);
        return { snapshot: stable?.snapshot, version: batch.version ?? null };
    }

    protected toStableAuthoritativeSnapshot(
        ref: GroupRef,
        batch: GroupStateAuthorityBatchRead,
        observedAtEpochMs: number
    ): GroupStateAuthoritativeSnapshot | undefined {
        if (batch.group === undefined) {
            return undefined;
        }
        const stored = canonicalStoredGroup(batch.group, ref);
        if (stored === undefined) {
            return undefined;
        }
        return {
            snapshot: this.toSnapshot({
                group: stored.value,
                members: batch.members.map((entry) => canonicalStoredMember(entry, ref).value),
                summary: batch.summary === undefined
                    ? undefined
                    : canonicalStoredSummary(batch.summary, ref).value,
                authoritativeSessions: batch.sessions.map(
                    (entry) => canonicalStoredSession(entry, ref).value
                ),
                publicationGrants: batch.publicationGrants.map((entry) => entry.value),
                groupRevision: stored.value.snapshotVersion,
                observedAtEpochMs,
                sessionLeaseFields: 'authoritative'
            }),
            authorityGuard: toGroupStateAuthorityGuard(ref, stored)
        };
    }

    protected override async toLiveJsonEntryValue(
        namespace: string,
        entry: RuntimeStateEntry
    ): Promise<RuntimeStateEntryValue<JsonWireValue> | undefined> {
        const observedAtEpochMs = Date.now();
        return toLiveGroupStateEntryValue(namespace, entry, observedAtEpochMs);
    }

    private toSnapshot(input: GroupStateSnapshotAssemblyInput): GroupSnapshot {
        return assembleGroupStateSnapshot(
            input,
            (storageKey, message) => new GroupStateRepositoryInvariantCorruptionError(storageKey, message)
        );
    }
}
