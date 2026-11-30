import type { GroupPublicationGrant } from '@shared/api/group-publication/group-publication-grants.ts';
import type {
    Group,
    GroupMember,
    GroupPresenceSession,
    GroupPresenceSummary,
    GroupRef,
    GroupScope,
    GroupSnapshot
} from '@shared/api/group-types.ts';
import type { VersionProbedReads } from '@shared/cache/store-backed/version-probed-read-through-cache.ts';

import { resolveRuntimeStateReadBatchLiveValues } from '../../../runtime-state/read-batch/resolve-runtime-state-read-batch-live-values.ts';
import type { RuntimeStateReadBatchSelector } from '../../../runtime-state/read-batch/runtime-state-read-batch.ts';
import { toRuntimeStateReadBatchSelectedKey } from '../../../runtime-state/read-batch/to-runtime-state-read-batch-selected-key.ts';
import type { RuntimeStateEntryValue } from '../../../runtime-state/runtime-state-json-store.ts';
import type { RuntimeStateRepositoryLike } from '../../../runtime-state/runtime-state-repository.ts';
import type { JsonWireValue } from '../../protocol/json-wire-identity.ts';
import { StateSnapshotReadConflictError } from '../../state-events/state-snapshot-read.ts';
import type { GroupStateCurrentSnapshotCache } from '../snapshot/group-state-current-snapshot-cache.ts';
import type { GroupStateMembershipCache } from '../snapshot/group-state-membership-cache.ts';
import { canonicalStoredGroup } from './aggregate/group-aggregate-repository.ts';
import {
    groupStateGroupStorageKey,
    groupStateScopeStorageKey
} from './aggregate/group-aggregate-storage-keys.ts';
import { assembleGroupStateSnapshot } from './assemble-group-state-snapshot.ts';
import {
    assertDecodedGroupScope,
    decodeStoredGroupStateKey,
    GroupStateRepositoryInvariantCorruptionError,
    toLiveGroupStateEntryValue
} from './group-state-persistence-contracts.ts';
import {
    GROUPS_NAMESPACE,
    MEMBERS_NAMESPACE,
    PRESENCE_SUMMARIES_NAMESPACE,
    PUBLICATION_GRANTS_NAMESPACE,
    SESSIONS_NAMESPACE
} from './group-state-runtime-namespaces.ts';
import { canonicalStoredMember } from './membership/group-membership-repository.ts';
import {
    decodeGroupStateMemberStorageKey,
    groupStateMemberStorageKeySuffix
} from './membership/group-membership-storage-key.ts';
import type { GroupStateMembership } from './membership/group-state-membership.ts';
import { readGroupStateMemberships } from './membership/read-group-state-memberships.ts';
import {
    canonicalStoredSession,
    canonicalStoredSummary
} from './presence/group-presence-repository.ts';
import { canonicalStoredPublicationGrants } from './publication/group-publication-grant-codec.ts';

/** What a principal list selects the principal's member rows and group rows from. */
interface PrincipalGroupSelectionInput {
    readonly repository: RuntimeStateRepositoryLike;
    readonly scope: GroupScope;
    readonly principalId: string;
    readonly observedAtEpochMs: number;
}

export interface ReadGroupStateSnapshotsForPrincipalInput extends PrincipalGroupSelectionInput {
    readonly readSnapshot: (ref: GroupRef) => Promise<GroupSnapshot | undefined>;
    readonly currentSnapshots?: Pick<GroupStateCurrentSnapshotCache, 'readSnapshots'>;
}

export interface ReadGroupStateMembershipsForPrincipalInput extends PrincipalGroupSelectionInput {
    /** Undefined without a row-version reader: the groups are read directly, in one statement for all of them. */
    readonly memberships?: Pick<GroupStateMembershipCache, 'readMemberships'>;
}

interface PrincipalGroupSelection {
    readonly member: RuntimeStateEntryValue<GroupMember>;
    readonly group: RuntimeStateEntryValue<Group>;
}

interface PrincipalGroupChildren {
    readonly members: readonly GroupMember[];
    readonly summary: GroupPresenceSummary | undefined;
    readonly sessions: readonly GroupPresenceSession[];
    readonly publicationGrants: readonly GroupPublicationGrant[];
}

/** What a principal's group list cost: one statement per selection, revision probe, full read and fallback. */
export interface GroupStatePrincipalListCost {
    /** The active member rows of the first selection: the index rows read in place of every group of the scope. */
    readonly selectedMembers: number;
    /** A full read that fell back to several statements counts once. */
    readonly statements: number;
    /** The groups read again from current authority because a selected row moved between the two selections. */
    readonly fallbackReads: number;
}

export interface GroupStatePrincipalSnapshotList extends GroupStatePrincipalListCost {
    readonly snapshots: readonly GroupSnapshot[];
}

export interface GroupStatePrincipalMembershipList extends GroupStatePrincipalListCost {
    readonly memberships: readonly GroupStateMembership[];
}

/** How a list reads its groups' current values together, and one group again from current authority. */
interface PrincipalGroupValueReader<T extends GroupStateMembership> {
    readonly readCurrent: (refs: readonly GroupRef[]) => Promise<VersionProbedReads<T>>;
    readonly readAgain: (ref: GroupRef) => Promise<T | undefined>;
}

const PRINCIPAL_GROUP_CHILD_SELECTOR_COUNT = 4;

/** The statements one list issued, accumulated as it reads. */
interface PrincipalListTally {
    statements: number;
    fallbackReads: number;
}

export async function readGroupStateSnapshotsForPrincipal(
    input: ReadGroupStateSnapshotsForPrincipalInput
): Promise<GroupStatePrincipalSnapshotList> {
    const tally: PrincipalListTally = { statements: 0, fallbackReads: 0 };
    const read = input.currentSnapshots === undefined
        ? await readAssembledPrincipalSnapshots(input, tally)
        : await readCurrentPrincipalGroups(input, toCurrentSnapshotReader(input, input.currentSnapshots), tally);
    return {
        snapshots: toActivePrincipalGroups(read.values, input.principalId),
        selectedMembers: read.selectedMembers,
        ...tally
    };
}

/** The group and member rows of each group the principal is an active member of, read as the snapshots are. */
export async function readGroupStateMembershipsForPrincipal(
    input: ReadGroupStateMembershipsForPrincipalInput
): Promise<GroupStatePrincipalMembershipList> {
    const tally: PrincipalListTally = { statements: 0, fallbackReads: 0 };
    const read = await readCurrentPrincipalGroups(input, toMembershipReader(input), tally);
    return {
        memberships: toActivePrincipalGroups(read.values, input.principalId),
        selectedMembers: read.selectedMembers,
        ...tally
    };
}

function toCurrentSnapshotReader(
    input: ReadGroupStateSnapshotsForPrincipalInput,
    currentSnapshots: Pick<GroupStateCurrentSnapshotCache, 'readSnapshots'>
): PrincipalGroupValueReader<GroupSnapshot> {
    return {
        readCurrent: async (refs) => {
            const read = await currentSnapshots.readSnapshots(refs);
            return { values: read.snapshots, probes: read.probes, reads: read.reads };
        },
        readAgain: input.readSnapshot
    };
}

function toMembershipReader(
    input: ReadGroupStateMembershipsForPrincipalInput
): PrincipalGroupValueReader<GroupStateMembership> {
    const readDirect = async (refs: readonly GroupRef[]) =>
        await readGroupStateMemberships(input.repository, refs, input.observedAtEpochMs);
    const readAgain = async (ref: GroupRef) => (await readDirect([ref]))[0];
    const { memberships } = input;
    if (memberships !== undefined) {
        return { readCurrent: async (refs) => await memberships.readMemberships(refs), readAgain };
    }
    return {
        readCurrent: async (refs) => ({ values: await readDirect(refs), probes: 0, reads: refs.length === 0 ? 0 : 1 }),
        readAgain
    };
}

function toActivePrincipalGroups<T extends GroupStateMembership>(
    values: readonly (T | undefined)[],
    principalId: string
): readonly T[] {
    return values.filter((value): value is T =>
        value !== undefined &&
        value.members.some((member) => member.principalId === principalId && member.status === 'active')
    );
}

interface PrincipalGroupReads<T extends GroupStateMembership> {
    readonly values: readonly (T | undefined)[];
    readonly selectedMembers: number;
}

/** The principal's active member rows and the live group rows of the groups asked, from one read. */
interface PrincipalMembersAndGroups {
    readonly members: readonly RuntimeStateEntryValue<GroupMember>[];
    readonly groupsByKey: ReadonlyMap<string, Group>;
}

/**
 * The first selection reads member rows only: a current value is one consistent read of the group row with its
 * children. The second selection runs alongside the current read and reads the member rows again with the group row of
 * each group the first selected; a group whose member row moved, or whose group row was written past the current value,
 * is read again from current authority, and one whose group row is gone is not listed.
 */
async function readCurrentPrincipalGroups<T extends GroupStateMembership>(
    input: PrincipalGroupSelectionInput,
    reader: PrincipalGroupValueReader<T>,
    tally: PrincipalListTally
): Promise<PrincipalGroupReads<T>> {
    const membersBefore = await readActivePrincipalMembers(input, tally);
    const refs = membersBefore.map((member) => toGroupRef(member.value));
    const [current, after] = await Promise.all([
        reader.readCurrent(refs),
        readPrincipalMembersAndGroups(input, refs, tally)
    ]);
    tally.statements += current.probes + current.reads;
    const readByGroupKey = new Map(membersBefore.map((member, index) => [
        groupStateGroupStorageKey(member.value),
        { member, value: current.values[index] }
    ]));
    const values = await Promise.all(after.members.map(async (member) => {
        const groupKey = groupStateGroupStorageKey(member.value);
        const read = readByGroupKey.get(groupKey);
        if (read === undefined || read.member.entry.revision !== member.entry.revision) {
            return await readGroupAgain(reader.readAgain, toGroupRef(member.value), tally);
        }
        const group = after.groupsByKey.get(groupKey);
        if (group === undefined) {
            return undefined;
        }
        return read.value?.group.snapshotVersion === group.snapshotVersion
            ? read.value
            : await readGroupAgain(reader.readAgain, toGroupRef(member.value), tally);
    }));
    return { values, selectedMembers: membersBefore.length };
}

/** Assembles each group from its children, read between two selections of the member and group rows. */
async function readAssembledPrincipalSnapshots(
    input: ReadGroupStateSnapshotsForPrincipalInput,
    tally: PrincipalListTally
): Promise<PrincipalGroupReads<GroupSnapshot>> {
    const selectedBefore = await readPrincipalGroupSelections(input, tally);
    const children = await readPrincipalGroupChildren(input.repository, selectedBefore, tally);
    const readByGroupKey = new Map(selectedBefore.map((selection, index) => [
        selection.group.entry.key,
        { selection, children: children[index]! }
    ]));
    const selectedAfter = await readPrincipalGroupSelections(input, tally);
    const values = await Promise.all(selectedAfter.map(async (selection) => {
        const read = readByGroupKey.get(selection.group.entry.key);
        return read === undefined || !isSamePrincipalGroupSelection(read.selection, selection)
            ? await readGroupAgain(input.readSnapshot, selection.group.value, tally)
            : toPrincipalGroupSnapshot(selection.group.value, read.children, input.observedAtEpochMs);
    }));
    return { values, selectedMembers: selectedBefore.length };
}

async function readGroupAgain<T extends GroupStateMembership>(
    readAgain: (ref: GroupRef) => Promise<T | undefined>,
    ref: GroupRef,
    tally: PrincipalListTally
): Promise<T | undefined> {
    tally.statements += 1;
    tally.fallbackReads += 1;
    return await readAgain(ref);
}

async function readActivePrincipalMembers(
    input: PrincipalGroupSelectionInput,
    tally: PrincipalListTally
): Promise<readonly RuntimeStateEntryValue<GroupMember>[]> {
    const [storedMembers] = await readLiveSelections(input.repository, [toPrincipalMembersSelector(input)], tally);
    return toActivePrincipalMembers(storedMembers!, input);
}

function toPrincipalMembersSelector(input: PrincipalGroupSelectionInput): RuntimeStateReadBatchSelector {
    return {
        selectorId: 'principal-members',
        kind: 'prefix-suffix',
        namespace: MEMBERS_NAMESPACE,
        keyPrefix: `${groupStateScopeStorageKey(input.scope)}:`,
        keySuffix: groupStateMemberStorageKeySuffix(input.principalId)
    };
}

function toActivePrincipalMembers(
    storedMembers: readonly RuntimeStateEntryValue<JsonWireValue>[],
    input: PrincipalGroupSelectionInput
): readonly RuntimeStateEntryValue<GroupMember>[] {
    return storedMembers
        .map((stored) => toPrincipalMember(stored, input))
        .filter((member) => member.value.status === 'active');
}

async function readPrincipalMembersAndGroups(
    input: PrincipalGroupSelectionInput,
    refs: readonly GroupRef[],
    tally: PrincipalListTally
): Promise<PrincipalMembersAndGroups> {
    const [storedMembers, ...storedGroups] = await readLiveSelections(
        input.repository,
        [
            toPrincipalMembersSelector(input),
            ...refs.map((ref, index): RuntimeStateReadBatchSelector => ({
                selectorId: `group:${index}`,
                kind: 'key',
                namespace: GROUPS_NAMESPACE,
                key: groupStateGroupStorageKey(ref)
            }))
        ],
        tally
    );
    return {
        members: toActivePrincipalMembers(storedMembers!, input),
        groupsByKey: new Map(refs.flatMap((ref, index) => {
            const [storedGroup] = storedGroups[index]!;
            const group = storedGroup === undefined ? undefined : canonicalStoredGroup(storedGroup, ref);
            return group === undefined ? [] : [[groupStateGroupStorageKey(ref), group.value]];
        }))
    };
}

async function readPrincipalGroupSelections(
    input: ReadGroupStateSnapshotsForPrincipalInput,
    tally: PrincipalListTally
): Promise<readonly PrincipalGroupSelection[]> {
    const activeMembers = await readActivePrincipalMembers(input, tally);
    if (activeMembers.length === 0) {
        return [];
    }
    const storedGroups = await readLiveSelections(
        input.repository,
        activeMembers.map((member, index) => ({
            selectorId: `group:${index}`,
            kind: 'key',
            namespace: GROUPS_NAMESPACE,
            key: groupStateGroupStorageKey(member.value)
        })),
        tally
    );
    return activeMembers.flatMap((member, index) => {
        const [storedGroup] = storedGroups[index];
        const group = storedGroup === undefined
            ? undefined
            : canonicalStoredGroup(storedGroup, toGroupRef(member.value));
        return group === undefined ? [] : [{ member, group }];
    });
}

function toPrincipalMember(
    stored: RuntimeStateEntryValue<JsonWireValue>,
    input: PrincipalGroupSelectionInput
): RuntimeStateEntryValue<GroupMember> {
    const decoded = decodeStoredGroupStateKey(stored.entry.key, decodeGroupStateMemberStorageKey);
    assertDecodedGroupScope(decoded, input.scope, stored.entry.key);
    return canonicalStoredMember(stored, {
        ...toGroupRef(decoded),
        principalId: input.principalId
    });
}

async function readPrincipalGroupChildren(
    repository: RuntimeStateRepositoryLike,
    selections: readonly PrincipalGroupSelection[],
    tally: PrincipalListTally
): Promise<readonly PrincipalGroupChildren[]> {
    if (selections.length === 0) {
        return [];
    }
    const read = await readLiveSelections(
        repository,
        selections.flatMap(({ group }, index) => toPrincipalGroupChildSelectors(group.value, index)),
        tally
    );
    return selections.map(({ group }, index) => {
        const [members, [summary], sessions, publicationGrants] = read.slice(
            index * PRINCIPAL_GROUP_CHILD_SELECTOR_COUNT,
            (index + 1) * PRINCIPAL_GROUP_CHILD_SELECTOR_COUNT
        );
        return {
            members: members.map((entry) => canonicalStoredMember(entry, group.value).value),
            summary: summary === undefined
                ? undefined
                : canonicalStoredSummary(summary, group.value).value,
            sessions: sessions.map((entry) => canonicalStoredSession(entry, group.value).value),
            publicationGrants: canonicalStoredPublicationGrants(publicationGrants, group.value).map((entry) =>
                entry.value
            )
        };
    });
}

function toPrincipalGroupChildSelectors(ref: GroupRef, index: number): readonly RuntimeStateReadBatchSelector[] {
    const groupKey = groupStateGroupStorageKey(ref);
    return [
        { selectorId: `members:${index}`, kind: 'prefix', namespace: MEMBERS_NAMESPACE, keyPrefix: `${groupKey}:` },
        { selectorId: `summary:${index}`, kind: 'key', namespace: PRESENCE_SUMMARIES_NAMESPACE, key: groupKey },
        { selectorId: `sessions:${index}`, kind: 'prefix', namespace: SESSIONS_NAMESPACE, keyPrefix: `${groupKey}:` },
        {
            selectorId: `publication-grants:${index}`,
            kind: 'prefix',
            namespace: PUBLICATION_GRANTS_NAMESPACE,
            keyPrefix: `${groupKey}:`
        }
    ];
}

async function readLiveSelections(
    repository: RuntimeStateRepositoryLike,
    selectors: readonly RuntimeStateReadBatchSelector[],
    tally: PrincipalListTally
): Promise<readonly (readonly RuntimeStateEntryValue<JsonWireValue>[])[]> {
    tally.statements += 1;
    const observedAtEpochMs = Date.now();
    const resolved = await resolveRuntimeStateReadBatchLiveValues(
        selectors,
        await repository.readRuntimeStateBatch(selectors),
        async (namespace, entry) => toLiveGroupStateEntryValue(namespace, entry, observedAtEpochMs)
    );
    if (resolved.status === 'changed') {
        throw new StateSnapshotReadConflictError(toRuntimeStateReadBatchSelectedKey(selectors[0]));
    }
    return resolved.selections.map((selection) => selection.entries);
}

function isSamePrincipalGroupSelection(
    before: PrincipalGroupSelection,
    after: PrincipalGroupSelection
): boolean {
    return before.group.entry.revision === after.group.entry.revision &&
        before.member.entry.revision === after.member.entry.revision;
}

function toPrincipalGroupSnapshot(
    group: Group,
    children: PrincipalGroupChildren,
    observedAtEpochMs: number
): GroupSnapshot {
    return assembleGroupStateSnapshot(
        {
            group,
            members: children.members,
            summary: children.summary,
            authoritativeSessions: children.sessions,
            publicationGrants: children.publicationGrants,
            groupRevision: group.snapshotVersion,
            observedAtEpochMs,
            sessionLeaseFields: 'authoritative'
        },
        (storageKey, message) => new GroupStateRepositoryInvariantCorruptionError(storageKey, message)
    );
}

function toGroupRef(ref: GroupRef): GroupRef {
    return { applicationId: ref.applicationId, workspaceId: ref.workspaceId, groupId: ref.groupId };
}
