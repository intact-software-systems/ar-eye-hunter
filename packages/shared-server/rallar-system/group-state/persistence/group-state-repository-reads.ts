import type { GroupDirectoryEntry } from '@shared/api/group-directory/group-directory-types.ts';
import type { GroupPublicationGrant } from '@shared/api/group-publication/group-publication-grants.ts';
import type {
    Group,
    GroupMember,
    GroupPresenceAdmission,
    GroupPresenceSession,
    GroupPresenceSummary,
    GroupRef,
    GroupScope,
    GroupSnapshot,
    GroupStateCausalRevision
} from '@shared/api/group-types.ts';
import { toError } from '@shared/resilience/to-error.ts';
import { projectGroupLobbyOccupancy } from '../directory/compute-group-directory-page.ts';
import {
    decodeStoredCommitment,
    decodeStoredLobby,
    GROUP_LOBBIES_NAMESPACE,
    GROUP_LOBBY_COMMITMENTS_NAMESPACE,
    lobbyCommitmentKey
} from '../lobby/group-lobby-storage.ts';
import {
    canonicalStoredGroupSessionIntent,
    decodeGroupSessionIntentKey,
    GROUP_SESSION_INTENTS_NAMESPACE,
    groupSessionIntentKey,
    groupSessionIntentPrincipalPrefix,
    type StoredGroupSessionIntent
} from '../schedule/group-session-intent-storage.ts';
import { decodeStandbyCommitment, STANDBY_COMMITMENTS_NAMESPACE } from '../schedule/standby/standby-commitments.ts';

import type { RuntimeStateEntryRead, RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type {
    RuntimeStateEntry,
    RuntimeStateEntryPageOptions
} from '../../../runtime-state/runtime-state-repository.ts';
import { decodeAuthSessionBySessionIdEntry } from '../../auth/persistence/auth-session-persistence.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import type { GroupMutationIdempotencyRecord } from '../mutation/group-mutation-contracts.ts';
import { assertGroupMutationIdempotencyRecord } from '../mutation/state-validation/assert-group-mutation-result.ts';
import {
    canonicalStoredGroupSessionReservations,
    GROUP_SESSION_RESERVATIONS_NAMESPACE,
    type StoredGroupSessionReservations
} from '../schedule/reservations/group-session-reservation-storage.ts';
import {
    assertStoredIdempotency,
    canonicalStoredGroup,
    canonicalStoredGroupRecord
} from './aggregate/group-aggregate-repository.ts';
import {
    decodeGroupStateGroupStorageKey,
    groupStateGroupStorageKey,
    groupStateScopeStorageKey
} from './aggregate/group-aggregate-storage-keys.ts';
import { isRetiredGroupIdentity, type RetiredGroupIdentity } from './aggregate/retired-group-identity.ts';
import {
    canonicalStoredGroupCheckpoint,
    GROUP_CHECKPOINTS_NAMESPACE,
    type StoredGroupCheckpoint
} from './group-checkpoint-storage.ts';
import { toGroupLifecyclePolicyRead } from './group-lifecycle-policy-repository.ts';
import {
    decodeStoredGroupStateKey,
    decodeStoredGroupStateValue,
    GroupStateRepositoryInvariantCorruptionError,
    toGroupStateEntryValue,
    toGroupStateReadBatchLiveSelections
} from './group-state-persistence-contracts.ts';
import {
    GROUPS_NAMESPACE,
    IDEMPOTENT_NAMESPACE,
    MEMBERS_NAMESPACE,
    PRESENCE_ADMISSIONS_NAMESPACE,
    PRESENCE_SUMMARIES_NAMESPACE,
    PUBLICATION_GRANTS_NAMESPACE,
    SESSIONS_NAMESPACE
} from './group-state-runtime-namespaces.ts';
import { GroupStateSnapshotRepository } from './group-state-snapshot-repository.ts';
import { groupStateIdempotencyStorageKey } from './idempotency/group-idempotency-storage-key.ts';
import { canonicalStoredMember } from './membership/group-membership-repository.ts';
import { groupStateMemberStorageKey } from './membership/group-membership-storage-key.ts';
import {
    canonicalStoredAdmission,
    canonicalStoredSession,
    canonicalStoredSummary
} from './presence/group-presence-repository.ts';
import {
    groupStatePresenceAdmissionStorageKey,
    groupStatePresenceSessionStorageKey,
    groupStatePresenceSessionStorageKeySuffix
} from './presence/group-presence-storage-keys.ts';
import {
    canonicalStoredPublicationGrant,
    canonicalStoredPublicationGrants
} from './publication/group-publication-grant-codec.ts';
import { groupStatePublicationGrantStorageKey } from './publication/group-publication-grant-storage-key.ts';
import {
    readGroupStateMutationExactEntries,
    type GroupStateMutationExactEntries,
    type GroupStateMutationExactReadInput
} from './read-exact-group-state-mutation.ts';
import { readGroupRetirementEntries, type GroupRetirementEntry } from './read-group-retirement-entries.ts';
import { toGroupPresenceSummarySelectors } from './read-group-state-authority.ts';

/** A presence summary's stored rows, read as one consistent snapshot. */
export interface GroupPresenceSummaryStoredRead {
    readonly group: RuntimeStateEntryValue<Group> | undefined;
    readonly members: readonly RuntimeStateEntryValue<GroupMember>[];
    readonly admissions: readonly RuntimeStateEntryValue<GroupPresenceAdmission>[];
    readonly presenceSessions: readonly RuntimeStateEntryValue<GroupPresenceSession>[];
    readonly current: RuntimeStateEntryValue<GroupPresenceSummary> | undefined;
    readonly publicationGrants: readonly RuntimeStateEntryValue<GroupPublicationGrant>[];
}

export namespace GroupStateRepositoryReads {
    export interface GroupRead extends RuntimeStateEntryRead<Group> {
        readonly retiredGroup: RetiredGroupIdentity | null;
    }

    export interface GroupPage {
        readonly groups: readonly Group[];
        readonly nextKey: string | null;
    }
}

export class GroupStateRepositoryReads extends GroupStateSnapshotRepository {
    async readMutationExactEntries(
        input: GroupStateMutationExactReadInput
    ): Promise<GroupStateMutationExactEntries> {
        const observedAtEpochMs = Date.now();
        return await readGroupStateMutationExactEntries(
            {
                repository: this.repository,
                input: input,
                observedAtEpochMs,
                decoders: {
                    group: (entry) => canonicalStoredGroupRecord(entry, input.aggregateRef),
                    presenceSummary: (entry) => canonicalStoredSummary(entry, input.aggregateRef),
                    idempotency: (requestId, entry) =>
                        canonicalStoredIdempotency(entry, {
                            ...input.aggregateRef,
                            requestId
                        }),
                    member: (principalId, entry) =>
                        canonicalStoredMember(entry, {
                            ...input.aggregateRef,
                            principalId
                        }),
                    presenceSession: (sessionId, entry) =>
                        canonicalStoredSession(entry, {
                            ...input.aggregateRef,
                            sessionId
                        }),
                    admission: (principalId, entry) =>
                        canonicalStoredAdmission(entry, {
                            ...input.aggregateRef,
                            principalId
                        }),
                    lifecyclePolicy: (value) => toGroupLifecyclePolicyRead(value, input.aggregateRef),
                    authSession: decodeAuthSessionBySessionIdEntry,
                    groupSnapshot: (rows) =>
                        this.toStableAuthoritativeSnapshot(input.aggregateRef, rows, observedAtEpochMs)?.snapshot
                }
            }
        );
    }

    async findIdempotentGroupMutationReceipt(
        ref: GroupRef,
        requestId: string
    ): Promise<GroupMutationIdempotencyRecord | undefined> {
        return (await this.findIdempotentGroupMutationReceiptEntry(ref, requestId))?.value;
    }

    async findIdempotentGroupMutationReceiptEntry(
        ref: GroupRef,
        requestId: string
    ): Promise<RuntimeStateEntryValue<GroupMutationIdempotencyRecord> | undefined> {
        const stored = await this.getJsonEntryValue(
            IDEMPOTENT_NAMESPACE,
            groupStateIdempotencyStorageKey(ref, requestId)
        );
        return stored
            ? canonicalStoredIdempotency(stored, { ...ref, requestId })
            : undefined;
    }

    async findGroupEntry(ref: GroupRef): Promise<RuntimeStateEntryValue<Group> | undefined> {
        return (await this.readGroupEntry(ref)).value;
    }

    async readGroupEntry(ref: GroupRef): Promise<GroupStateRepositoryReads.GroupRead> {
        const stored = await this.getJsonEntryRead(
            GROUPS_NAMESPACE,
            groupStateGroupStorageKey(ref)
        );
        const record = stored.value ? canonicalStoredGroupRecord(stored.value, ref) : undefined;
        const retiredGroup = record && isRetiredGroupIdentity(record.value) ? record.value : null;
        return {
            value: record && !isRetiredGroupIdentity(record.value)
                ? { entry: record.entry, value: record.value }
                : undefined,
            expiredEntry: stored.expiredEntry,
            retiredGroup
        };
    }

    async findGroup(ref: GroupRef): Promise<Group | undefined> {
        return (await this.findGroupEntry(ref))?.value;
    }

    async readCausalRevision(
        ref: GroupRef
    ): Promise<GroupStateCausalRevision | undefined> {
        const [stored, summary] = await Promise.all([
            this.findGroupEntry(ref),
            this.findPresenceSummaryEntry(ref)
        ]);
        return stored
            ? {
                groupRevision: stored.value.snapshotVersion,
                presenceRevision: summary?.value.causalRevision.presenceRevision ?? 0
            }
            : undefined;
    }

    /**
     * A page of the cross-scope maintenance scan, which advances by physical key. A room past its purge time is in it:
     * its row has expired and waits for the retirement. A row that cannot be read is passed over with a warning.
     */
    async listGroupsPage(options: RuntimeStateEntryPageOptions): Promise<GroupStateRepositoryReads.GroupPage> {
        if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 500) {
            throw new TypeError('Group maintenance page limit must be an integer from 1 through 500');
        }
        const entries = await this.repository.findEntriesByPrefixPage(GROUPS_NAMESPACE, '', options);
        const groups = await this.readMaintenanceGroups(entries);
        return { groups, nextKey: entries.length === options.limit ? entries[entries.length - 1].key : null };
    }

    /**
     * Rooms past their purge time, found by the expiry of their own row. A retired name never expires, so however many
     * there are, they do not delay these.
     */
    async listPurgeDueGroups(atEpochMs: number, limit: number): Promise<readonly Group[]> {
        const keys = await this.repository.findExpiredKeys(GROUPS_NAMESPACE, atEpochMs);
        const groups: Group[] = [];
        for (let start = 0; start < keys.length && groups.length < limit; start += limit) {
            const rows = await this.repository.readRuntimeStateBatch(
                keys.slice(start, start + limit).map((key, index) => ({
                    selectorId: `group:${index}`,
                    kind: 'key',
                    namespace: GROUPS_NAMESPACE,
                    key
                }))
            );
            groups.push(...await this.readMaintenanceGroups(rows.flatMap(({ entries }) => entries)));
        }
        return groups.slice(0, limit);
    }

    private async readMaintenanceGroups(entries: readonly RuntimeStateEntry[]): Promise<readonly Group[]> {
        const groups = await Promise.all(entries.map(async (entry) =>
            await this.listedGroups.read(() => {
                const ref = decodeStoredGroupStateKey(entry.key, decodeGroupStateGroupStorageKey);
                return canonicalStoredGroup(toGroupStateEntryValue(GROUPS_NAMESPACE, entry), ref)?.value;
            })
        ));
        return groups.filter((group): group is Group => group !== undefined);
    }

    async listGroups(scope: GroupScope): Promise<readonly Group[]> {
        const stored = await this.listJsonEntryValues(
            GROUPS_NAMESPACE,
            `${groupStateScopeStorageKey(scope)}:`
        );
        return stored.flatMap((entry) => {
            const group = canonicalStoredGroup(entry, scope);
            return group === undefined ? [] : [group.value];
        });
    }

    async readRetirementEntries(ref: GroupRef): Promise<readonly GroupRetirementEntry[]> {
        return await readGroupRetirementEntries(this.repository, ref);
    }

    async findGroupBySlug(scope: GroupScope, slug: string): Promise<Group | undefined> {
        return (await this.listGroups(scope)).find((group) => group.slug === slug);
    }

    async findMember(
        ref: GroupRef & Readonly<{ principalId: string; }>
    ): Promise<GroupMember | undefined> {
        return (await this.findMemberEntry(ref))?.value;
    }

    async findMemberEntry(
        ref: GroupRef & Readonly<{ principalId: string; }>
    ): Promise<RuntimeStateEntryValue<GroupMember> | undefined> {
        const stored = await this.getJsonEntryValue(
            MEMBERS_NAMESPACE,
            groupStateMemberStorageKey(ref)
        );
        return stored ? canonicalStoredMember(stored, ref) : undefined;
    }

    async listMembers(ref: GroupRef): Promise<readonly GroupMember[]> {
        return (await this.listMemberEntries(ref)).map(({ value }) => value);
    }

    async listMemberEntries(ref: GroupRef): Promise<readonly RuntimeStateEntryValue<GroupMember>[]> {
        const stored = await this.listJsonEntryValues(
            MEMBERS_NAMESPACE,
            `${groupStateGroupStorageKey(ref)}:`
        );
        return stored.map((entry) => canonicalStoredMember(entry, ref));
    }

    async findPresenceEntry(
        ref: GroupRef & Readonly<{ sessionId: string; }>
    ): Promise<RuntimeStateEntryValue<GroupPresenceSession> | undefined> {
        return (await this.readPresenceEntry(ref)).value;
    }

    async readPresenceEntry(
        ref: GroupRef & Readonly<{ sessionId: string; }>
    ): Promise<RuntimeStateEntryRead<GroupPresenceSession>> {
        const stored = await this.getJsonEntryRead(
            SESSIONS_NAMESPACE,
            groupStatePresenceSessionStorageKey(ref)
        );
        return {
            value: stored.value ? canonicalStoredSession(stored.value, ref) : undefined,
            expiredEntry: stored.expiredEntry
        };
    }

    async findPresenceSession(
        ref: GroupRef & Readonly<{ sessionId: string; }>
    ): Promise<GroupPresenceSession | undefined> {
        return (await this.findPresenceEntry(ref))?.value;
    }

    async listPresenceSessions(ref: GroupRef): Promise<readonly GroupPresenceSession[]> {
        return (await this.listPresenceSessionEntries(ref)).map(({ value }) => value);
    }

    async listPresenceSessionEntries(
        ref: GroupRef
    ): Promise<readonly RuntimeStateEntryValue<GroupPresenceSession>[]> {
        const stored = await this.listJsonEntryValues(
            SESSIONS_NAMESPACE,
            `${groupStateGroupStorageKey(ref)}:`
        );
        return stored.map((entry) => canonicalStoredSession(entry, ref));
    }

    async findPresenceAdmissionEntry(
        ref: GroupRef & Readonly<{ principalId: string; }>
    ): Promise<RuntimeStateEntryValue<GroupPresenceAdmission> | undefined> {
        const stored = await this.getJsonEntryValue(
            PRESENCE_ADMISSIONS_NAMESPACE,
            groupStatePresenceAdmissionStorageKey(ref)
        );
        return stored ? canonicalStoredAdmission(stored, ref) : undefined;
    }

    async findPublicationGrantEntry(
        ref: GroupRef & Readonly<{ principalId: string; }>
    ): Promise<RuntimeStateEntryValue<GroupPublicationGrant> | undefined> {
        const stored = await this.getJsonEntryValue(
            PUBLICATION_GRANTS_NAMESPACE,
            groupStatePublicationGrantStorageKey(ref, ref.principalId)
        );
        return stored ? canonicalStoredPublicationGrant(stored, ref) : undefined;
    }

    async listSessionIntentsPage(scope: GroupScope, principalId: string, afterKey: string | null): Promise<{
        readonly intents: readonly StoredGroupSessionIntent[];
        readonly nextKey: string | null;
    }> {
        const prefix = groupSessionIntentPrincipalPrefix(scope, principalId);
        if (afterKey !== null && !afterKey.startsWith(prefix)) {
            throw new TypeError('Session cursor belongs to a different account or scope');
        }
        const entries = await this.repository.findEntriesByPrefixPage(GROUP_SESSION_INTENTS_NAMESPACE, prefix, {
            limit: 32,
            ...(afterKey === null ? {} : { afterKey })
        });
        const intents: StoredGroupSessionIntent[] = [];
        for (const entry of entries) {
            const stored = await this.toLiveJsonEntryValue(GROUP_SESSION_INTENTS_NAMESPACE, entry);
            if (stored === undefined) {
                continue;
            }
            const identity = decodeStoredGroupStateKey(stored.entry.key, decodeGroupSessionIntentKey);
            intents.push(canonicalStoredGroupSessionIntent(stored, identity).value);
        }
        return { intents, nextKey: entries.length === 32 ? entries[entries.length - 1].key : null };
    }

    async findSessionIntentEntry(
        ref: GroupRef,
        principalId: string
    ): Promise<RuntimeStateEntryValue<StoredGroupSessionIntent> | undefined> {
        const stored = await this.getJsonEntryValue(
            GROUP_SESSION_INTENTS_NAMESPACE,
            groupSessionIntentKey(ref, principalId)
        );
        return stored ? canonicalStoredGroupSessionIntent(stored, ref) : undefined;
    }

    /**
     * Project only counts for the directory. Held seats can outlive presence or be released while membership remains.
     * A lobby that cannot be read has no counts here, and the directory counts the room's members.
     */
    async readLobbyOccupancy(snapshots: readonly GroupSnapshot[], nowEpochMs: number) {
        const byKey = new Map(snapshots.map((snapshot) => [groupStateGroupStorageKey(snapshot.group), snapshot]));
        const rows = await this.listJsonEntryValuesByKeys(GROUP_LOBBIES_NAMESPACE, [...byKey.keys()]);
        const counts = new Map<string, Pick<GroupDirectoryEntry, 'playerCount' | 'onlinePlayerCount'>>();
        for (const row of rows) {
            const snapshot = byKey.get(row.entry.key);
            if (!snapshot) {
                throw new TypeError('Unexpected snapshot in lobby occupancy read');
            }
            const lobby = await this.listedGroups.read(() => toListedLobby(row, snapshot.group));
            if (lobby !== undefined) {
                counts.set(snapshot.group.groupId, projectGroupLobbyOccupancy(snapshot, lobby.value, nowEpochMs));
            }
        }
        return counts;
    }

    async findGroupLobbyEntry(ref: GroupRef) {
        const stored = await this.getJsonEntryValue(GROUP_LOBBIES_NAMESPACE, groupStateGroupStorageKey(ref));
        return stored ? decodeStoredLobby(stored, ref) : undefined;
    }

    async readStandbySlots(scope: GroupScope, principals: readonly string[]) {
        const players = [...new Set(principals)];
        const rows = await this.listJsonEntryValuesByKeys(
            STANDBY_COMMITMENTS_NAMESPACE,
            players.map((id) => lobbyCommitmentKey(scope, id))
        );
        const byId = new Map(rows.map((row) => {
            const stored = decodeStandbyCommitment(row, scope);
            return [stored.value.principalId, stored] as const;
        }));
        return players.map((principalId) => ({ principalId, stored: byId.get(principalId) ?? null }));
    }

    async findLobbyCommitmentEntry(scope: GroupScope, principalId: string) {
        const stored = await this.getJsonEntryValue(
            GROUP_LOBBY_COMMITMENTS_NAMESPACE,
            lobbyCommitmentKey(scope, principalId)
        );
        return stored ? decodeStoredCommitment(stored, scope, principalId) : undefined;
    }

    async findSessionReservationsEntry(
        ref: GroupRef
    ): Promise<RuntimeStateEntryValue<StoredGroupSessionReservations> | undefined> {
        const stored = await this.getJsonEntryValue(
            GROUP_SESSION_RESERVATIONS_NAMESPACE,
            groupStateGroupStorageKey(ref)
        );
        return stored ? canonicalStoredGroupSessionReservations(stored, ref) : undefined;
    }

    /** An exact, uncached read of the room's checkpoint row. */
    async findGroupCheckpointEntry(ref: GroupRef): Promise<RuntimeStateEntryValue<StoredGroupCheckpoint> | undefined> {
        const stored = await this.getJsonEntryValue(GROUP_CHECKPOINTS_NAMESPACE, groupStateGroupStorageKey(ref));
        return stored ? canonicalStoredGroupCheckpoint(stored, ref) : undefined;
    }

    async listPresenceAdmissions(ref: GroupRef): Promise<readonly GroupPresenceAdmission[]> {
        return (await this.listPresenceAdmissionEntries(ref)).map(({ value }) => value);
    }

    async listPresenceAdmissionEntries(
        ref: GroupRef
    ): Promise<readonly RuntimeStateEntryValue<GroupPresenceAdmission>[]> {
        const stored = await this.listJsonEntryValues(
            PRESENCE_ADMISSIONS_NAMESPACE,
            `${groupStateGroupStorageKey(ref)}:`
        );
        return stored.map((entry) => canonicalStoredAdmission(entry, ref));
    }

    async listPresenceSessionsForSessionIds(
        sessionIds: readonly string[]
    ): Promise<readonly GroupPresenceSession[]> {
        if (sessionIds.length === 0) {
            return [];
        }
        const selections = await this.repository.readRuntimeStateBatch(
            [...new Set(sessionIds)].map((sessionId, index) => ({
                selectorId: `session:${index}`,
                kind: 'suffix',
                namespace: SESSIONS_NAMESPACE,
                keySuffix: groupStatePresenceSessionStorageKeySuffix(sessionId)
            }))
        );
        const sessions: GroupPresenceSession[] = [];
        for (const entry of selections.flatMap((selection) => selection.entries)) {
            const stored = await this.toLiveJsonEntryValue(SESSIONS_NAMESPACE, entry);
            if (stored !== undefined) {
                sessions.push(canonicalStoredSession(stored).value);
            }
        }
        return sessions;
    }

    async listAllPresenceSessions(): Promise<readonly GroupPresenceSession[]> {
        const stored = await this.listJsonEntryValues(SESSIONS_NAMESPACE);
        return stored.map((entry) => canonicalStoredSession(entry).value);
    }

    /**
     * The group, its members, admissions, sessions and current summary in one batch read, so the
     * rows come from one database snapshot rather than one statement each (D295).
     */
    async readPresenceSummaryEntries(ref: GroupRef): Promise<GroupPresenceSummaryStoredRead> {
        return await this.readPresenceSummaryRows(ref, 'live-group');
    }

    /** The same rows for the retirement, which still finds the room's own row after its purge time. */
    async readRetirementAuthority(ref: GroupRef): Promise<GroupPresenceSummaryStoredRead> {
        return await this.readPresenceSummaryRows(ref, 'group-past-its-purge-time-too');
    }

    private async readPresenceSummaryRows(
        ref: GroupRef,
        selection: 'live-group' | 'group-past-its-purge-time-too'
    ): Promise<GroupPresenceSummaryStoredRead> {
        const observedAtEpochMs = Date.now();
        const selectors = toGroupPresenceSummarySelectors(ref);
        const [group, members, summary, sessions, publicationGrants, admissions] = toGroupStateReadBatchLiveSelections(
            selectors,
            await this.repository.readRuntimeStateBatch(selectors),
            observedAtEpochMs
        );
        const expiredGroup = selection === 'live-group' ? undefined : group.expiredEntries[0];
        const storedGroup = group.entries[0] ??
            (expiredGroup === undefined ? undefined : toGroupStateEntryValue(GROUPS_NAMESPACE, expiredGroup));
        const storedSummary = summary.entries[0];
        return {
            group: storedGroup === undefined ? undefined : canonicalStoredGroup(storedGroup, ref),
            members: members.entries.map((entry) => canonicalStoredMember(entry, ref)),
            admissions: admissions.entries.map((entry) => canonicalStoredAdmission(entry, ref)),
            presenceSessions: sessions.entries.map((entry) => canonicalStoredSession(entry, ref)),
            current: storedSummary === undefined ? undefined : canonicalStoredSummary(storedSummary, ref),
            publicationGrants: canonicalStoredPublicationGrants(publicationGrants.entries, ref)
        };
    }

    async findPresenceSummaryEntry(
        ref: GroupRef
    ): Promise<RuntimeStateEntryValue<GroupPresenceSummary> | undefined> {
        const stored = await this.getJsonEntryValue(
            PRESENCE_SUMMARIES_NAMESPACE,
            groupStateGroupStorageKey(ref)
        );
        return stored ? canonicalStoredSummary(stored, ref) : undefined;
    }
}

function toListedLobby(stored: RuntimeStateEntryValue<JsonWireValue>, ref: GroupRef) {
    try {
        return decodeStoredLobby(stored, ref);
    }
    catch (error) {
        throw new GroupStateRepositoryInvariantCorruptionError(stored.entry.key, toError(error).message);
    }
}

function canonicalStoredIdempotency(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    expected: GroupRef & Readonly<{ requestId: string; }>
): RuntimeStateEntryValue<GroupMutationIdempotencyRecord> {
    const value = decodeStoredGroupStateValue(
        {
            value: stored.value,
            ref: expected,
            storageKey: stored.entry.key,
            decode: decodeGroupMutationIdempotencyRecord,
            invalidValueMessage: 'Stored group idempotency value is invalid'
        }
    );
    const decoded = { entry: stored.entry, value };
    assertStoredIdempotency(decoded, expected);
    return decoded;
}

function decodeGroupMutationIdempotencyRecord(
    value: JsonWireValue,
    expected: GroupRef
): GroupMutationIdempotencyRecord {
    assertGroupMutationIdempotencyRecord(value, expected);
    return value;
}
