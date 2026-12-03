import {
    groupStateGroupStorageKey,
    groupStateScopeStorageKey
} from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import type { GroupStateRepository } from '@shared-server/rallar-system/group-state/persistence/group-state-repository.ts';
import {
    GROUPS_NAMESPACE,
    MEMBERS_NAMESPACE
} from '@shared-server/rallar-system/group-state/persistence/group-state-runtime-namespaces.ts';
import { groupStateMemberStorageKey } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-storage-key.ts';
import type { GroupStateMembership } from '@shared-server/rallar-system/group-state/persistence/membership/group-state-membership.ts';
import {
    readGroupStateMembershipsForPrincipal,
    type GroupStatePrincipalMembershipList,
    type GroupStatePrincipalSnapshotList
} from '@shared-server/rallar-system/group-state/persistence/read-group-state-for-principal.ts';
import type { GroupStateCurrentSnapshotCache } from '@shared-server/rallar-system/group-state/snapshot/group-state-current-snapshot-cache.ts';
import type {
    RuntimeStateReadBatchSelection,
    RuntimeStateReadBatchSelector
} from '@shared-server/runtime-state/read-batch/runtime-state-read-batch.ts';
import { createTestCurrentGroupSnapshots } from '@shared-test/shared-server/create-test-principal-group-list.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import type {
    AuditStamp,
    GroupMember,
    GroupRef,
    GroupRole,
    GroupScope
} from '@shared/api/group-types.ts';
import type { VersionProbedReads } from '@shared/cache/store-backed/version-probed-read-through-cache.ts';
import { describe, expect, it } from 'vitest';

import { createTestGroup } from '../../../../create-test-group.ts';
import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';

const SCOPE: GroupScope = { applicationId: 'app-1', workspaceId: 'workspace-1' };
const NEVER_EXPIRES_MS = Number.MAX_SAFE_INTEGER;

class PrincipalReadRuntime extends FakeRuntimeStateRepository {
    readonly batches: (readonly RuntimeStateReadBatchSelector[])[] = [];
    readonly scannedSuffixRangeRows: number[] = [];
    afterBatch?: (selectors: readonly RuntimeStateReadBatchSelector[]) => Promise<boolean>;

    override async readRuntimeStateBatch(
        selectors: readonly RuntimeStateReadBatchSelector[]
    ): Promise<readonly RuntimeStateReadBatchSelection[]> {
        const scopePrefix = `${groupStateScopeStorageKey(SCOPE)}:`;
        if (
            selectors.some((selector) => selector.kind === 'prefix' && selector.keyPrefix === scopePrefix)
        ) {
            throw new Error('The principal read requested every group-state row in the scope');
        }
        this.batches.push(selectors);
        for (const selector of selectors) {
            if (selector.kind === 'prefix-suffix') {
                this.scannedSuffixRangeRows.push(
                    (await this.findEntriesByPrefix(selector.namespace, selector.keyPrefix)).length
                );
            }
        }
        const selections = await super.readRuntimeStateBatch(selectors);
        if (this.afterBatch !== undefined && await this.afterBatch(selectors)) {
            this.afterBatch = undefined;
        }
        return selections;
    }
}

describe('group-state snapshots for a principal', () => {
    it('returns each active group of the principal with its full roster, selecting member rows and then member and group rows', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, {
            groupId: 'room-one',
            ownerId: 'alice',
            activeIds: ['bob'],
            leftIds: ['carol']
        });
        await seedGroup(groups, {
            groupId: 'room-two',
            ownerId: 'dave',
            activeIds: ['alice'],
            leftIds: []
        });
        await seedGroup(groups, {
            groupId: 'left-room',
            ownerId: 'mallory',
            activeIds: [],
            leftIds: ['alice']
        });
        await seedGroup(groups, {
            groupId: 'unrelated',
            ownerId: 'mallory',
            activeIds: ['erin'],
            leftIds: []
        });

        const { snapshots } = await listSnapshots(groups);

        expect(snapshots.map(toRoster)).toEqual([
            { groupId: 'room-one', members: ['alice:active', 'bob:active', 'carol:left'] },
            { groupId: 'room-two', members: ['alice:active', 'dave:active'] }
        ]);
        expect(
            runtime.batches
                .filter((batch) => batch[0]?.kind === 'prefix-suffix')
                .map((batch) => batch.map((selector) => selector.kind))
        ).toEqual([
            ['prefix-suffix'],
            ['prefix-suffix', 'key', 'key']
        ]);
    });

    it.each([0, 8, 32])(
        'a principal read beside %i unrelated groups takes two selections and one current read, scanning at most the scope\'s member rows',
        async (unrelatedGroupCount) => {
            const { runtime, groups } = createRuntime();
            await seedGroup(groups, { groupId: 'room-one', ownerId: 'alice', activeIds: ['bob'], leftIds: [] });
            for (let index = 0; index < unrelatedGroupCount; index += 1) {
                await seedGroup(groups, {
                    groupId: `unrelated-${index}`,
                    ownerId: `owner-${index}`,
                    activeIds: [`member-${index}`],
                    leftIds: []
                });
            }
            const scansBefore = runtime.scannedSuffixRangeRows.length;

            const list = await listSnapshots(groups);

            const scopeMemberRows = 2 + 2 * unrelatedGroupCount;
            const scans = runtime.scannedSuffixRangeRows.slice(scansBefore);
            expect(list.statements).toBe(3);
            expect(scans).toHaveLength(2);
            for (const scannedRows of scans) {
                expect(scannedRows).toBeLessThanOrEqual(scopeMemberRows);
            }
        }
    );

    it('omits memberships in another scope, expired member rows, and purged or expired groups', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, { groupId: 'kept', ownerId: 'alice', activeIds: [], leftIds: [] });
        await seedGroup(groups, {
            groupId: 'purged',
            ownerId: 'alice',
            activeIds: [],
            leftIds: []
        });
        await seedGroup(groups, {
            groupId: 'expired',
            ownerId: 'alice',
            activeIds: [],
            leftIds: []
        });
        await seedGroup(groups, {
            groupId: 'expired-member',
            ownerId: 'alice',
            activeIds: [],
            leftIds: []
        });
        await seedGroup(groups, {
            groupId: 'kept',
            ownerId: 'alice',
            activeIds: [],
            leftIds: [],
            workspaceId: 'workspace-2'
        });
        await groups.removeGroup({ ...SCOPE, groupId: 'purged' });
        const expiredGroupKey = groupStateGroupStorageKey({ ...SCOPE, groupId: 'expired' });
        const expiredGroup = await runtime.findEntry(GROUPS_NAMESPACE, expiredGroupKey);
        await runtime.upsert(
            { namespace: GROUPS_NAMESPACE, key: expiredGroupKey, value: requireValue(expiredGroup), expireAtTimestamp: Date.now() - 1 }
        );
        const expiredMemberKey = groupStateMemberStorageKey({
            ...SCOPE,
            groupId: 'expired-member',
            principalId: 'alice'
        });
        const expiredMember = await runtime.findEntry(MEMBERS_NAMESPACE, expiredMemberKey);
        await runtime.upsert(
            { namespace: MEMBERS_NAMESPACE, key: expiredMemberKey, value: requireValue(expiredMember), expireAtTimestamp: Date.now() - 1 }
        );

        const { snapshots } = await listSnapshots(groups);

        expect(snapshots.map((snapshot) => snapshot.group)).toEqual([
            expect.objectContaining({ ...SCOPE, groupId: 'kept' })
        ]);
    });

    it('tolerates a corrupt group and a corrupt member row the principal does not belong to', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, {
            groupId: 'room-one',
            ownerId: 'alice',
            activeIds: [],
            leftIds: []
        });
        await seedGroup(groups, {
            groupId: 'unrelated',
            ownerId: 'mallory',
            activeIds: ['erin'],
            leftIds: []
        });
        await runtime.upsert(
            { namespace: GROUPS_NAMESPACE, key: groupStateGroupStorageKey({ ...SCOPE, groupId: 'unrelated' }), value: '{', expireAtTimestamp: NEVER_EXPIRES_MS }
        );
        await runtime.upsert(
            {
                namespace: MEMBERS_NAMESPACE,
                key: groupStateMemberStorageKey({ ...SCOPE, groupId: 'unrelated', principalId: 'erin' }),
                value: '{',
                expireAtTimestamp: NEVER_EXPIRES_MS
            }
        );

        const { snapshots } = await listSnapshots(groups);

        expect(snapshots.map((snapshot) => snapshot.group.groupId)).toEqual(['room-one']);
    });

    it.each([
        [
            'member row',
            (): string => groupStateMemberStorageKey({ ...SCOPE, groupId: 'room-one', principalId: 'alice' }),
            MEMBERS_NAMESPACE
        ],
        [
            'live group row',
            (): string => groupStateGroupStorageKey({ ...SCOPE, groupId: 'room-one' }),
            GROUPS_NAMESPACE
        ],
        [
            'co-member child row',
            (): string => groupStateMemberStorageKey({ ...SCOPE, groupId: 'room-one', principalId: 'bob' }),
            MEMBERS_NAMESPACE
        ]
    ])('rejects a corrupt selected %s', async (_label, toStorageKey, namespace) => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, {
            groupId: 'room-one',
            ownerId: 'alice',
            activeIds: ['bob'],
            leftIds: []
        });
        await runtime.upsert({ namespace, key: toStorageKey(), value: '{', expireAtTimestamp: NEVER_EXPIRES_MS });

        await expect(listSnapshots(groups)).rejects.toMatchObject({
            code: 'group-state-repository-invariant-corruption',
            storageKey: toStorageKey()
        });
    });

    it('rejects a selected group row whose value names another group', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, {
            groupId: 'room-one',
            ownerId: 'alice',
            activeIds: [],
            leftIds: []
        });
        const groupKey = groupStateGroupStorageKey({ ...SCOPE, groupId: 'room-one' });
        await runtime.upsert(
            {
                namespace: GROUPS_NAMESPACE,
                key: groupKey,
                value: JSON.stringify(
                    createTestGroup({ ...SCOPE, groupId: 'room-two', ownerPrincipalId: 'alice' })
                ),
                expireAtTimestamp: NEVER_EXPIRES_MS
            }
        );

        await expect(listSnapshots(groups)).rejects.toMatchObject({
            code: 'group-state-repository-invariant-corruption',
            storageKey: groupKey
        });
    });

    it('selects principal identifiers literally, whatever characters they encode', async () => {
        const { groups } = createRuntime();
        const principalIds = ['50%_off', '50ab25Xoff', 'a:b', 'ünï😀', 'ali', 'alice'];
        for (const [index, principalId] of principalIds.entries()) {
            await seedGroup(groups, {
                groupId: `room-${index}`,
                ownerId: principalId,
                activeIds: [],
                leftIds: []
            });
        }

        const selected = await Promise.all(
            principalIds.map(async (principalId) => (await listSnapshots(groups, principalId)).snapshots.map((snapshot) => snapshot.group.groupId))
        );

        expect(selected).toEqual(principalIds.map((_principalId, index) => [`room-${index}`]));
    });

    it('adds a group the principal joins after the first selection', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, {
            groupId: 'joined-room',
            ownerId: 'mallory',
            activeIds: ['bob'],
            leftIds: []
        });
        runtime.afterBatch = async (selectors) => {
            if (selectors[0].kind !== 'prefix-suffix') {
                return false;
            }
            await groups.putMember(
                member({
                    groupId: 'joined-room',
                    principalId: 'alice',
                    role: 'member',
                    status: 'active'
                })
            );
            await bumpGroup(groups, 'joined-room', 1);
            return true;
        };

        const list = await listSnapshots(groups);

        expect(list.snapshots.map(toRoster)).toEqual([
            { groupId: 'joined-room', members: ['alice:active', 'bob:active', 'mallory:active'] }
        ]);
        expect(list.fallbackReads).toBe(1);
    });

    it('drops a group the principal leaves after its current snapshot was read', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, {
            groupId: 'left-room',
            ownerId: 'mallory',
            activeIds: ['alice'],
            leftIds: []
        });
        await seedGroup(groups, {
            groupId: 'kept-room',
            ownerId: 'alice',
            activeIds: [],
            leftIds: []
        });
        const kept = await readKeptSnapshots(runtime, groups);
        runtime.afterBatch = async (selectors) => {
            if (selectors[0]?.kind !== 'prefix-suffix') {
                return false;
            }
            await groups.putMember(
                member({
                    groupId: 'left-room',
                    principalId: 'alice',
                    role: 'member',
                    status: 'left'
                })
            );
            await bumpGroup(groups, 'left-room', -1);
            return true;
        };

        const { snapshots } = await listSnapshots(groups, 'alice', kept);

        expect(snapshots.map((snapshot) => snapshot.group.groupId)).toEqual(['kept-room']);
    });

    it('reads a kept snapshot again from current authority when the group or the member revision moved', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, {
            groupId: 'grown-room',
            ownerId: 'alice',
            activeIds: [],
            leftIds: []
        });
        await seedGroup(groups, {
            groupId: 'promoted-room',
            ownerId: 'mallory',
            activeIds: ['alice'],
            leftIds: []
        });
        const kept = await readKeptSnapshots(runtime, groups);
        runtime.afterBatch = async (selectors) => {
            if (selectors[0]?.kind !== 'prefix-suffix') {
                return false;
            }
            await groups.putMember(
                member({
                    groupId: 'grown-room',
                    principalId: 'erin',
                    role: 'member',
                    status: 'active'
                })
            );
            await bumpGroup(groups, 'grown-room', 1);
            await groups.putMember(
                member({
                    groupId: 'promoted-room',
                    principalId: 'alice',
                    role: 'admin',
                    status: 'active'
                })
            );
            return true;
        };

        const list = await listSnapshots(groups, 'alice', kept);

        expect(list.snapshots.map(toRoster)).toEqual([
            { groupId: 'grown-room', members: ['alice:active', 'erin:active'] },
            { groupId: 'promoted-room', members: ['alice:active', 'mallory:active'] }
        ]);
        expect(list.snapshots[1]?.members.find((entry) => entry.principalId === 'alice')?.role).toBe(
            'admin'
        );
        expect(list.fallbackReads).toBe(2);
    });

    it('serves the kept snapshot when neither the group nor the member revision moved', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, {
            groupId: 'room-one',
            ownerId: 'alice',
            activeIds: ['bob'],
            leftIds: []
        });
        const kept = await readKeptSnapshots(runtime, groups);
        const [keptSnapshot] = (await kept.readSnapshots([{ ...SCOPE, groupId: 'room-one' }])).snapshots;

        const list = await listSnapshots(groups, 'alice', kept);

        expect(list.snapshots).toEqual([keptSnapshot]);
        expect(list.snapshots[0]).toBe(keptSnapshot);
        expect(list.fallbackReads).toBe(0);
        // The first selection, the probe, and the second selection.
        expect(list.statements).toBe(3);
        expect(runtime.batches).toHaveLength(2);
    });
});

describe('group-state memberships for a principal', () => {
    it('lists each group the principal is an active member of, as its group row and member rows', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, { groupId: 'room-one', ownerId: 'alice', activeIds: ['bob'], leftIds: ['carol'] });
        await seedGroup(groups, { groupId: 'room-two', ownerId: 'dave', activeIds: ['alice'], leftIds: [] });
        await seedGroup(groups, { groupId: 'left-room', ownerId: 'mallory', activeIds: [], leftIds: ['alice'] });
        await seedGroup(groups, { groupId: 'unrelated', ownerId: 'mallory', activeIds: ['erin'], leftIds: [] });
        await seedGroup(groups, { groupId: 'purged', ownerId: 'alice', activeIds: [], leftIds: [] });
        await groups.removeGroup({ ...SCOPE, groupId: 'purged' });

        const list = await readMemberships(runtime);

        expect(list.memberships.map(toRoster)).toEqual([
            { groupId: 'room-one', members: ['alice:active', 'bob:active', 'carol:left'] },
            { groupId: 'room-two', members: ['alice:active', 'dave:active'] }
        ]);
        expect(list.fallbackReads).toBe(0);
    });

    it('reads only group and member rows: no presence-session, summary or publication-grant selector', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, { groupId: 'room-one', ownerId: 'alice', activeIds: ['bob'], leftIds: [] });
        await seedGroup(groups, { groupId: 'room-two', ownerId: 'dave', activeIds: ['alice'], leftIds: [] });

        const list = await readMemberships(runtime);

        expect(list.memberships).toHaveLength(2);
        expect(new Set(runtime.batches.flat().map((selector) => selector.namespace))).toEqual(
            new Set([GROUPS_NAMESPACE, MEMBERS_NAMESPACE])
        );
        // The first selection, the one direct read of both groups, and the second selection.
        expect(list.statements).toBe(3);
        expect(runtime.batches).toHaveLength(3);
    });

    it('reads a group again from current authority when the principal member row moved between the selections', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, { groupId: 'promoted-room', ownerId: 'mallory', activeIds: ['alice'], leftIds: [] });
        const stale = await readKeptMemberships(runtime);
        runtime.afterBatch = async (selectors) => {
            if (selectors[0]?.kind !== 'prefix-suffix') {
                return false;
            }
            await groups.putMember(
                member({ groupId: 'promoted-room', principalId: 'alice', role: 'admin', status: 'active' })
            );
            return true;
        };

        const list = await readMemberships(runtime, stale);

        expect(list.memberships[0]?.members.find((entry) => entry.principalId === 'alice')?.role).toBe('admin');
        expect(list.fallbackReads).toBe(1);
    });

    it('reads a group again from current authority when its group row was written past the current read', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, { groupId: 'grown-room', ownerId: 'alice', activeIds: [], leftIds: [] });
        const stale = await readKeptMemberships(runtime);
        await groups.putMember(member({ groupId: 'grown-room', principalId: 'erin', role: 'member', status: 'active' }));
        await bumpGroup(groups, 'grown-room', 1);

        const list = await readMemberships(runtime, stale);

        expect(list.memberships.map(toRoster)).toEqual([
            { groupId: 'grown-room', members: ['alice:active', 'erin:active'] }
        ]);
        expect(list.fallbackReads).toBe(1);
    });

    it('excludes a group whose membership is revoked between the selections', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, { groupId: 'revoked-room', ownerId: 'mallory', activeIds: ['alice'], leftIds: [] });
        await seedGroup(groups, { groupId: 'kept-room', ownerId: 'alice', activeIds: [], leftIds: [] });
        const stale = await readKeptMemberships(runtime);
        runtime.afterBatch = async (selectors) => {
            if (selectors[0]?.kind !== 'prefix-suffix') {
                return false;
            }
            await groups.removeMember({ ...SCOPE, groupId: 'revoked-room', principalId: 'alice' });
            await bumpGroup(groups, 'revoked-room', -1);
            return true;
        };

        const list = await readMemberships(runtime, stale);

        expect(list.memberships.map((membership) => membership.group.groupId)).toEqual(['kept-room']);
    });

    it('preserves a failed current read', async () => {
        const { runtime, groups } = createRuntime();
        await seedGroup(groups, { groupId: 'room-one', ownerId: 'alice', activeIds: [], leftIds: [] });
        const failure = new Error('version reader unavailable');

        await expect(readMemberships(runtime, () => Promise.reject(failure))).rejects.toBe(failure);
    });
});

type CurrentSnapshots = Pick<GroupStateCurrentSnapshotCache, 'readSnapshots'>;

async function listSnapshots(
    groups: GroupStateRepository,
    principalId = 'alice',
    currentSnapshots: CurrentSnapshots = createTestCurrentGroupSnapshots(groups)
): Promise<GroupStatePrincipalSnapshotList> {
    return await groups.readSnapshotListForPrincipal(SCOPE, principalId, currentSnapshots);
}

/** The principal's snapshots as read now, served later as kept snapshots whose rows may since have moved. */
async function readKeptSnapshots(runtime: PrincipalReadRuntime, groups: GroupStateRepository): Promise<CurrentSnapshots> {
    const read = await listSnapshots(groups);
    runtime.batches.length = 0;
    const byGroupId = new Map(read.snapshots.map((snapshot) => [snapshot.group.groupId, snapshot]));
    return {
        readSnapshots: async (refs) => ({ snapshots: refs.map((ref) => byGroupId.get(ref.groupId)), probes: 1, reads: 0 })
    };
}

type ReadCurrentMemberships = (refs: readonly GroupRef[]) => Promise<VersionProbedReads<GroupStateMembership>>;

async function readMemberships(
    runtime: PrincipalReadRuntime,
    readCurrent?: ReadCurrentMemberships
): Promise<GroupStatePrincipalMembershipList> {
    return await readGroupStateMembershipsForPrincipal({
        repository: runtime,
        scope: SCOPE,
        principalId: 'alice',
        observedAtEpochMs: Date.now(),
        ...(readCurrent === undefined ? {} : { memberships: { readMemberships: readCurrent } })
    });
}

/** The principal's memberships as read now, served later as a kept read whose rows have since moved. */
async function readKeptMemberships(runtime: PrincipalReadRuntime): Promise<ReadCurrentMemberships> {
    const read = await readMemberships(runtime);
    runtime.batches.length = 0;
    const byGroupId = new Map(read.memberships.map((membership) => [membership.group.groupId, membership]));
    return async (refs) => ({ values: refs.map((ref) => byGroupId.get(ref.groupId)), probes: 1, reads: 0 });
}

interface SeedGroupInput {
    readonly groupId: string;
    readonly ownerId: string;
    readonly activeIds: readonly string[];
    readonly leftIds: readonly string[];
    readonly workspaceId?: string;
}

interface MemberInput {
    readonly groupId: string;
    readonly principalId: string;
    readonly role: GroupRole;
    readonly status: 'active' | 'left';
    readonly workspaceId?: string;
}

interface PrincipalReadTestRuntime {
    readonly runtime: PrincipalReadRuntime;
    readonly groups: GroupStateRepository;
}

function createRuntime(): PrincipalReadTestRuntime {
    const runtime = new PrincipalReadRuntime();
    return { runtime, groups: createTestGroupStateRepository(runtime) };
}

async function seedGroup(
    groups: ReturnType<typeof createTestGroupStateRepository>,
    input: SeedGroupInput
): Promise<void> {
    const workspaceId = input.workspaceId ?? SCOPE.workspaceId;
    await groups.putGroup(createTestGroup({
        applicationId: SCOPE.applicationId,
        workspaceId,
        groupId: input.groupId,
        ownerPrincipalId: input.ownerId,
        activeMemberCount: input.activeIds.length + 1,
        snapshotVersion: 1,
        rosterVersion: 1
    }));
    await groups.putMember(
        member({
            groupId: input.groupId,
            principalId: input.ownerId,
            role: 'owner',
            status: 'active',
            workspaceId
        })
    );
    for (const principalId of input.activeIds) {
        await groups.putMember(
            member({
                groupId: input.groupId,
                principalId,
                role: 'member',
                status: 'active',
                workspaceId
            })
        );
    }
    for (const principalId of input.leftIds) {
        await groups.putMember(
            member({
                groupId: input.groupId,
                principalId,
                role: 'member',
                status: 'left',
                workspaceId
            })
        );
    }
}

async function bumpGroup(
    groups: ReturnType<typeof createTestGroupStateRepository>,
    groupId: string,
    activeMemberDelta: number
): Promise<void> {
    const group = await groups.findGroup({ ...SCOPE, groupId });
    if (group === undefined) {
        throw new Error(`Expected group ${groupId} before the concurrent write`);
    }
    await groups.putGroup({
        ...group,
        activeMemberCount: group.activeMemberCount + activeMemberDelta,
        snapshotVersion: group.snapshotVersion + 1,
        rosterVersion: group.rosterVersion + 1
    });
}

function member(input: MemberInput): GroupMember {
    const common = {
        applicationId: SCOPE.applicationId,
        workspaceId: input.workspaceId ?? SCOPE.workspaceId,
        groupId: input.groupId,
        principalId: input.principalId,
        role: input.role,
        invitedByPrincipalId: null,
        invitationExpiresAtEpochMs: null,
        joined: audit(),
        removed: null,
        banned: null,
        updated: audit()
    };
    return input.status === 'active'
        ? { ...common, status: 'active', left: null }
        : { ...common, status: 'left', left: audit() };
}

interface RosterProjection {
    readonly groupId: string;
    readonly members: readonly string[];
}

function toRoster(
    snapshot: GroupStateMembership
): RosterProjection {
    return {
        groupId: snapshot.group.groupId,
        members: snapshot.members.map((entry) => `${entry.principalId}:${entry.status}`).sort()
    };
}

function requireValue(entry: Readonly<{ value: string; }> | undefined): string {
    if (entry === undefined) {
        throw new Error('Expected a seeded runtime-state row');
    }
    return entry.value;
}

function audit(): AuditStamp {
    return {
        atEpochMs: 1,
        actor: { kind: 'service', serviceId: 'test' },
        reason: null,
        traceId: null,
        requestId: null
    };
}
