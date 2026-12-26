import {
    assert,
    describe,
    expect,
    it
} from 'vitest';

import { GroupMembershipRepository } from '@shared-server/rallar-system/group-state/persistence/membership/group-membership-repository.ts';
import { validatePersistedGroupMember } from '@shared-server/rallar-system/group-state/persistence/validate-persisted-group.ts';
import { createTestGroupStateRepository } from '@shared-test/shared-server/create-test-state-repositories.ts';
import { validateAuthoritativeGroupSnapshot } from '@shared/api/authoritative-state-validation.ts';
import { validateGroupStateDeltaEnvelope } from '@shared/api/group-state-delta.ts';

import { FakeRuntimeStateRepository } from '../../../runtime-state/test-support/fake-runtime-state-repository.ts';
import { createTestGroupStateService } from '../group-state-test-runtime.ts';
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

    it('preserves sides through changes of status, re-invitation, rejoin and ownership transfer', async () => {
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
