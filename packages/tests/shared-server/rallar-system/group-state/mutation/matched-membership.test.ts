import {
    assert,
    describe,
    expect,
    it
} from 'vitest';

import { computeGroupCohortAdmission } from '@shared-server/rallar-system/group-state/mutation/membership/compute-group-cohort-admission.ts';
import { computeGroupMutation } from '@shared-server/rallar-system/group-state/mutation/orchestration/compute-group-mutation.ts';
import { GroupMembershipRepository } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-repository.ts';
import { validatePersistedGroupMember } from '@shared-server/rallar-system/group-state/persistence/validate-persisted-group.ts';
import { computeGroupQuickJoin } from '@shared-server/rallar-system/group-state/quick-join/compute-group-quick-join.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import { validateGroupStateDeltaEnvelope } from '@shared/api/group-state-delta.ts';

import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { createTestGroupStateService } from '../group-state-test-runtime.ts';
import { createGroupMoveTestDatabase, DESTINATION } from '../move/group-move-test-database.ts';
import { createDeltaEnvelopeFixture, createDeltaEnvelopeFixtureGroupSnapshot } from '../presence/group-state-delta-envelope-fixtures.ts';
import { groupRef, SCOPE } from './group-mutation-test-runtime.ts';

describe('match assignments belong to the admitted room member', () => {
    it('reads both sides and rejects unknown sides in storage, snapshots and deltas', () => {
        const snapshot = createDeltaEnvelopeFixtureGroupSnapshot();
        const delta = createDeltaEnvelopeFixture({ audienceSessionIds: [] });
        const [alice, bob] = snapshot.members;
        const members = [{ ...alice, matchSide: 'a' }, { ...bob, matchSide: 'b' }];
        validateAuthoritativeGroupSnapshot({ ...snapshot, members });
        validateGroupStateDeltaEnvelope({ ...delta, members });
        for (const member of members) {
            validatePersistedGroupMember(member, snapshot.group);
        }
        for (const matchSide of [null, undefined, 'c', 0, '']) {
            const invalid = { ...bob, matchSide };
            expect(() => validatePersistedGroupMember(invalid, snapshot.group)).toThrow(/side/i);
            expect(() => validateAuthoritativeGroupSnapshot({ ...snapshot, members: [alice, invalid] })).toThrow(/side/i);
            expect(() => validateGroupStateDeltaEnvelope({ ...delta, members: [invalid] })).toThrow(/side/i);
        }
        for (const corruption of [{ partyId: 'private' }, { groupId: 'other-room' }, { joined: null }, { updated: {} }]) {
            const invalid = { ...bob, matchSide: 'b', ...corruption };
            expect(() => validatePersistedGroupMember(invalid, snapshot.group)).toThrow();
            expect(() => validateAuthoritativeGroupSnapshot({ ...snapshot, members: [alice, invalid] })).toThrow();
            expect(() => validateGroupStateDeltaEnvelope({ ...delta, members: [invalid] })).toThrow();
        }
    });

    it('denies a direct join and a move, and skips an assigned destination in Quick Join', async () => {
        const fixture = await createGroupMoveTestDatabase();
        try {
            const destination = await fixture.repository.readSnapshot(DESTINATION);
            assert(destination);
            const [owner] = destination.members;
            await new GroupMembershipRepository(fixture.runtime).putMember({ ...owner, matchSide: 'a' });
            const join = await fixture.join('outsider');
            expect(computeGroupMutation(join)).toMatchObject({
                outcome: 'rejected',
                rejectionCode: 'group-policy-denied'
            });
            expect(computeGroupCohortAdmission({ participants: [join] })).toMatchObject({
                status: 'denied',
                code: 'group-policy-denied',
                principalId: 'outsider'
            });
            const currentSnapshot = await fixture.repository.readSnapshot(DESTINATION);
            const actorSessionId = join.command.input.actorSessionId;
            assert(actorSessionId);
            const quickJoin = computeGroupQuickJoin({
                command: {
                    scope: DESTINATION,
                    requestId: 'quick-join',
                    actorPrincipalId: 'outsider',
                    actorSessionId,
                    kind: 'room',
                    q: null,
                    includeEmpty: true
                },
                facts: join.facts,
                candidates: [{ command: join.command, read: join.read, currentSnapshot }]
            });
            expect(quickJoin.result.status).toBe('unavailable');
        }
        finally {
            await fixture.storage.close();
        }
    });

    it('keeps spectators outside the original roster even with spare spectator capacity', async () => {
        const { room, service } = await createMatchedRoom();
        await expect(service.joinGroup(SCOPE, room, {
            actorPrincipalId: 'outsider',
            participation: 'spectator',
            requestId: 'watch'
        })).rejects.toThrow(/original players/);
    });

    it('prevents the owner inviting a replacement', async () => {
        const { room, service } = await createMatchedRoom();
        await expect(service.createGroupInvite(SCOPE, room, 'outsider', {
            actorPrincipalId: 'alice',
            requestId: 'invite'
        })).rejects.toThrow(/original players/);
    });

    it('prevents the owner adding a replacement directly after a player leaves', async () => {
        const { room, service } = await createMatchedRoom();
        await service.upsertMember(SCOPE, room, 'bob', { status: 'left', actorPrincipalId: 'bob', requestId: 'leave' });
        await expect(service.upsertMember(SCOPE, room, 'outsider', {
            actorPrincipalId: 'alice',
            status: 'active',
            requestId: 'replace'
        })).rejects.toThrow(/original players/);
    });

    it('keeps outsiders off the wait list for an assigned seat', async () => {
        const { room, service } = await createMatchedRoom();
        await expect(service.updateGroup(SCOPE, room, {
            actorPrincipalId: 'outsider',
            roomLobby: { operation: 'wait' },
            requestId: 'wait'
        })).rejects.toThrow(/original players/);
    });

    it('preserves sides through changes of status, re-invitation, rejoin and ownership transfer', async () => {
        const { room, service, read } = await createMatchedRoom();
        await service.upsertMember(SCOPE, room, 'bob', { status: 'left', actorPrincipalId: 'bob', requestId: 'leave' });
        expect((await read())?.members.find((member) => member.principalId === 'bob')).toMatchObject({ status: 'left', matchSide: 'b' });
        await service.createGroupInvite(SCOPE, room, 'bob', { actorPrincipalId: 'alice', requestId: 'reinvite' });
        expect((await read())?.members.find((member) => member.principalId === 'bob')).toMatchObject({ status: 'invited', matchSide: 'b' });
        await service.acceptGroupInvite(SCOPE, room, { actorPrincipalId: 'bob', requestId: 'return' });
        await service.transferGroupOwnership(SCOPE, room, { actorPrincipalId: 'alice', newOwnerPrincipalId: 'bob', requestId: 'transfer' });
        expect((await read())?.members).toMatchObject([
            { principalId: 'alice', role: 'admin', matchSide: 'a' },
            { principalId: 'bob', role: 'owner', matchSide: 'b' }
        ]);
    });
});

async function createMatchedRoom() {
    const runtime = new FakeRuntimeStateRepository();
    let id = 0;
    const service = createTestGroupStateService({
        runtimeRepository: runtime,
        now: () => 2000,
        randomId: () => `id-${++id}`,
        serviceId: 'group-service'
    });
    const room = 'opposing-parties';
    await service.createGroup(SCOPE, {
        groupId: room,
        displayName: room,
        kind: 'room',
        joinMode: 'open',
        maxMembers: 2,
        maxSpectators: 1,
        roomLobby: { returnWindowMs: 10000, claimWindowMs: 5000 },
        createdByPrincipalId: 'alice',
        requestId: 'seed-room'
    });
    await service.joinGroup(SCOPE, room, { actorPrincipalId: 'bob', requestId: 'join' });
    const repository = createTestGroupStateRepository(runtime);
    const read = () => repository.readSnapshot(groupRef(room));
    const snapshot = await read();
    assert(snapshot);
    expect(snapshot.members).toHaveLength(2);
    const stored = new GroupMembershipRepository(runtime);
    for (const member of snapshot.members) {
        expect(member).not.toHaveProperty('matchSide');
        await stored.putMember({ ...member, matchSide: member.principalId === 'alice' ? 'a' : 'b' });
    }
    return { room, service, read };
}
