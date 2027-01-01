import { AuthSessionRepository } from '@shared-server/rallar-system/auth/persistence/auth-session-repository.ts';
import { mutationDescriptor } from '@shared-server/rallar-system/group-state/group-mutation-authority.ts';
import { toGroupGuestSeatExpiryCommand } from '@shared-server/rallar-system/group-state/schedule/group-guest-seat-deadline.ts';
import { RoomTurnAlertRepository } from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-repository.ts';
import {
    ROOM_TURN_ALERTS_NAMESPACE,
    roomTurnAlertsStorageKey
} from '@shared-server/rallar-system/room-move-lists/turn-alerts/room-turn-alert-storage.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAuditStampFixture } from '../../../../shared-web/authoritative-group-fixtures.ts';
import { createTestAuthSession } from '../../group-state/group-state-test-runtime.ts';
import {
    commitMutation,
    commitRetention,
    createRetentionDatabaseFixture,
    prepareMutation,
    prepareRetention,
    requireMutationWrite,
    RETENTION_REF,
    retryMutation,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from '../../group-state/retention/group-retention-database-fixture.ts';
import { toDevice } from './room-turn-alert-fixture.ts';

const scope = { scope: RETENTION_REF, groupId: RETENTION_REF.groupId };
let room: RetentionDatabaseFixture;

beforeEach(async () => {
    room = await createRetentionDatabaseFixture();
    await seedRetentionRoom(room);
    await joinRoom('ben');
    await storeConsent('owner');
    await storeConsent('ben');
});
afterEach(async () => await room.storage.close());

async function joinRoom(principalId: string, guestLease?: GroupMember['guestLease']): Promise<void> {
    const owner = (await room.repository.findMember({ ...RETENTION_REF, principalId: 'owner' }))!;
    const group = (await room.repository.findGroup(RETENTION_REF))!;
    await room.repository.putMember({ ...owner, principalId, role: 'member', ...(guestLease && { guestLease }) } as GroupMember);
    await room.repository.putGroup({ ...group, activeMemberCount: group.activeMemberCount + 1, rosterVersion: group.rosterVersion + 1 });
}

async function storeConsent(principalId: string): Promise<void> {
    await room.runtime.upsert({
        namespace: ROOM_TURN_ALERTS_NAMESPACE,
        key: roomTurnAlertsStorageKey(RETENTION_REF, principalId),
        value: JSON.stringify({
            roomRef: RETENTION_REF,
            principalId,
            devices: [{ principalId, revision: 1, subscription: toDevice(principalId) }]
        }),
        expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
    });
}

async function readPlayers(): Promise<readonly string[]> {
    const stored = await new RoomTurnAlertRepository(room.runtime).readRoom(RETENTION_REF);
    return stored.map(({ value }) => value.principalId).sort();
}

describe('the devices of a player', () => {
    it('go when the player leaves, which is also how an account removal leaves a room', async () => {
        const ben = createTestAuthSession('ben');
        await new AuthSessionRepository(room.runtime).putSession(ben);
        const left = await prepareMutation(
            { ...room, owner: ben },
            mutationDescriptor({
                ...scope,
                operation: 'upsertMember',
                targetPrincipalId: 'ben',
                request: { requestId: 'leave', actorPrincipalId: 'ben', status: 'left' }
            })
        );
        await commitMutation(room, requireMutationWrite(left.computed));
        expect(await readPlayers()).toEqual(['owner']);
    });

    it.each(['removeGroupMember', 'banGroupMember'] as const)('go with %s', async (operation) => {
        const removed = await prepareMutation(
            room,
            mutationDescriptor({
                ...scope,
                operation,
                targetPrincipalId: 'ben',
                request: { requestId: 'remove', actorPrincipalId: 'owner' }
            })
        );
        await commitMutation(room, requireMutationWrite(removed.computed));
        expect(await readPlayers()).toEqual(['owner']);
    });

    it('go when a guest\'s time in the room is over', async () => {
        const guest = `guest-${'a'.repeat(64)}`;
        const dueAtEpochMs = room.nowEpochMs + ROOM_GUEST_LIFETIME_MS;
        await joinRoom(guest, { admittedAtEpochMs: room.nowEpochMs, expiresAtEpochMs: dueAtEpochMs });
        await storeConsent(guest);
        room.nowEpochMs = dueAtEpochMs;
        const expiry = toGroupGuestSeatExpiryCommand({ roomRef: RETENTION_REF, principalId: guest, dueAtEpochMs, groupRevision: 1 });
        const ingress = await room.mutations.captureGuestMembershipMutationIngress(expiry, room.nowEpochMs);
        await commitMutation(room, requireMutationWrite(await retryMutation(room, ingress)));
        expect(await readPlayers()).toEqual(['ben', 'owner']);
    });

    it('stay when the player only gets another role', async () => {
        const promoted = await prepareMutation(
            room,
            mutationDescriptor({
                ...scope,
                operation: 'setGroupMemberRole',
                targetPrincipalId: 'ben',
                request: { requestId: 'promote', actorPrincipalId: 'owner', role: 'admin' }
            })
        );
        await commitMutation(room, requireMutationWrite(promoted.computed));
        expect(await readPlayers()).toEqual(['ben', 'owner']);
    });

    it('go with the room', async () => {
        const group = (await room.repository.findGroup(RETENTION_REF))!;
        await room.repository.putGroup({ ...group, status: 'archived', archived: createAuditStampFixture(1, 'owner'), deleted: null });
        const { computed } = await prepareRetention(room, 'delete');
        expect(computed.outcome).toBe('write');
        await commitRetention(room, computed);
        expect(await room.repository.findGroup(RETENTION_REF)).toBeUndefined();
        expect(await readPlayers()).toEqual([]);
    });
});
