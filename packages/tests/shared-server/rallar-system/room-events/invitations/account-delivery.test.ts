import { expect, it } from 'vitest';

import { AuthSessionPersistence } from '@shared-server/rallar-system/auth/persistence/auth-session-persistence.ts';
import { AuthUserRepository } from '@shared-server/rallar-system/auth/persistence/auth-user-repository.ts';
import { computeFriendsMutation, validateFriendsMutation } from '@shared-server/rallar-system/friends/compute-friends-mutation.ts';
import { FriendsAccountDirectory } from '@shared-server/rallar-system/friends/friends-account-directory.ts';
import { FRIENDS_PROFILE_NAMESPACE, friendsProfileKey } from '@shared-server/rallar-system/friends/friends-profile.ts';
import { FriendsRepository } from '@shared-server/rallar-system/friends/friends-repository.ts';
import { FriendsService } from '@shared-server/rallar-system/friends/friends-service.ts';
import { writeFriendsMutation } from '@shared-server/rallar-system/friends/write-friends-mutation.ts';
import { readAccountDelivery } from '@shared-server/rallar-system/room-events/invitations/account-delivery.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import { createSqlServerAppInbox } from '../../../rallar-server/create-test-server-app-inbox.ts';
import {
    createRetentionDatabaseFixture,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from '../../group-state/retention/group-retention-database-fixture.ts';

async function delivery(fixture: RetentionDatabaseFixture) {
    const { runtime, repository, storage } = fixture;
    const authSessions = new AuthSessionPersistence(runtime);
    const profiles = new FriendsRepository(runtime);
    const nowEpochMs = () => fixture.nowEpochMs;
    const queue = createSqlServerAppInbox({ database: storage.sql, nowEpochMs });
    const accounts = new FriendsAccountDirectory(new AuthUserRepository(runtime), [
        { principalId: 'friend', username: 'friend', displayName: 'Friend' }
    ]);
    const friends = new FriendsService({
        accounts,
        authSessions,
        profiles,
        appInbox: queue.inbox,
        groups: repository,
        timing: undefined,
        nowEpochMs
    }, { partyOffersEnabled: false, maxContacts: 10, maxInvitations: 1, invitationLifetimeMs: 5000, serviceId: 'test', finishedRetentionMs: 60_000 });
    async function consent(principalId: string, other: string, status: 'friend' | 'blocked') {
        await runtime.upsert({
            key: friendsProfileKey(principalId),
            namespace: FRIENDS_PROFILE_NAMESPACE,
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
            value: JSON.stringify({ principalId, shareOnline: false, contacts: [{ principalId: other, status }], invitations: [] })
        });
    }
    await consent('owner', 'friend', 'friend');
    await consent('friend', 'owner', 'friend');
    async function prepare(invitationId: string) {
        const read = await readAccountDelivery({ authSessions, friends }, {
            principalId: 'owner',
            sessionId: fixture.owner.sessionId,
            recipientId: 'friend',
            lobby: RETENTION_REF,
            invitationId,
            traceId: 'invite',
            nowEpochMs: nowEpochMs(),
            capturedAtEpochMs: nowEpochMs()
        });
        if (!read) {
            throw new Error('Expected a signed-in sender');
        }
        const computed = computeFriendsMutation(read);
        expect(validateFriendsMutation(computed)).toEqual([]);
        return computed;
    }
    return { profiles, prepare, block: () => consent('friend', 'owner', 'blocked') };
}

it('delivers one normal friend invitation and rolls back a stale delivery if the friend blocks the sender', async () => {
    const fixture = await createRetentionDatabaseFixture();
    try {
        await seedRetentionRoom(fixture);
        const { profiles, prepare, block } = await delivery(fixture);
        const first = await prepare('first');
        expect(first.result.status).toBe('applied');
        await fixture.storage.sql.begin((transaction) => writeFriendsMutation(transaction, first));
        const replacement = await prepare('repeat');
        await fixture.storage.sql.begin((transaction) => writeFriendsMutation(transaction, replacement));
        const { invitations } = (await profiles.readProfile('friend')).profile;
        expect(invitations).toMatchObject([{
            kind: 'room',
            roomRef: RETENTION_REF,
            senderPrincipalId: 'owner',
            expiresAtEpochMs: fixture.nowEpochMs + 5000
        }]);
        expect((await fixture.repository.readSnapshot(RETENTION_REF))?.group.activeMemberCount).toBe(1);
        const stale = await prepare('stale');
        await block();
        await expect(fixture.storage.sql.begin((transaction) => writeFriendsMutation(transaction, stale)))
            .rejects.toThrow(RuntimeStateWriteConflictError);
        expect((await prepare('blocked')).result).toMatchObject({ status: 'refused', code: 'friend-required' });
    }
    finally {
        await fixture.storage.close();
    }
});
