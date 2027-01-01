import { expect, it } from 'vitest';

import { RoomOwnedAppData } from '@shared-server/app-data/room-owned-app-data.ts';
import type { GameReadDependencies } from '@shared-server/game/read-game.ts';
import { TemporaryGameService } from '@shared-server/game/temporary-game.ts';
import { RequestAuthFailure } from '@shared-server/http/request-auth-service.ts';
import { groupStateGroupStorageKey } from '@shared-server/rallar-system/group-state/persistence/aggregate/group-aggregate-storage-keys.ts';
import { groupStatePresenceSessionStorageKey } from '@shared-server/rallar-system/group-state/persistence/presence/group-presence-storage-keys.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import { GROUP_RETENTION_METADATA_KEY } from '@shared/api/group-retention.ts';
import type { GroupSnapshot } from '@shared/api/group-types.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';
import { InMemoryQueueBox } from '@shared/queuebox/in-memory-queue-box.ts';
import { Either } from '@shared/resilience/Either.ts';
import { OutboxQueueReader } from '@shared/services/outbox-queue-reader.ts';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';
import { createTestServerAppInbox } from '../rallar-server/create-test-server-app-inbox.ts';

const now = 100;
const roomRef = { applicationId: 'cards', workspaceId: 'default', groupId: 'hand' };
const fixture = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['host', 'bob'] });
const room: GroupSnapshot = {
    ...fixture,
    group: {
        ...fixture.group,
        temporaryPlayerRoom: true,
        expiresAtEpochMs: 9000,
        metadata: { [GROUP_RETENTION_METADATA_KEY]: { mode: 'temporary', reconnectGraceMs: 8000, emptyPresenceFingerprint: null } }
    },
    members: fixture.members.map((member) => ({ ...member, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 9000 } })),
    activeSessions: fixture.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: 9000 }))
};
const bob = { roomRef, clientId: 'bob', sessionId: 'bob' };

/** The stored room changes once, after the game read has already observed it. */
function createGameOvertakenBy(changed: GroupSnapshot) {
    let stored = { snapshot: room, revision: 1 };
    const groups: GameReadDependencies['groups'] = {
        readSnapshotWithAuthorityGuard: async () => ({
            snapshot: stored.snapshot,
            authorityGuard: {
                groupRef: roomRef,
                causalGroupRevision: 1,
                entry: {
                    key: groupStateGroupStorageKey(roomRef),
                    value: JSON.stringify(stored.snapshot.group),
                    revision: stored.revision,
                    expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP,
                    updatedTimestamp: new Date(1).toISOString()
                }
            }
        }),
        readPresenceEntry: async ({ sessionId }) => {
            const value = stored.snapshot.activeSessions.find((session) => session.sessionId === sessionId)!;
            const entry = {
                key: groupStatePresenceSessionStorageKey(value),
                value: JSON.stringify(value),
                revision: 1,
                expireAtTimestamp: 9000,
                updatedTimestamp: new Date(1).toISOString()
            };
            return { value: { entry, value }, expiredEntry: undefined };
        },
        readTemporaryGroupDeadline: async () => 9000,
        readCourtDestinationAccess: async () => null
    };
    const binding = { applicationId: 'cards', workspaceId: 'default', namespace: 'cards', storeName: 'hearts' };
    const data = new RoomOwnedAppData({
        async findEntry() {
            stored = { snapshot: changed, revision: 2 };
            return undefined;
        }
    }, [binding]);
    return new TemporaryGameService<object>({
        binding,
        decode: () => ({}),
        materialize: () => null,
        compute: () => Either.ofLeft('No turns'),
        view: () => ({ hand: 'private' })
    }, { appInbox: createTestServerAppInbox(), outbox: new OutboxQueueReader(new InMemoryQueueBox()), groups, data, now: () => now });
}

it('asks a seated player to read again when another arrival overtakes the read', async () => {
    const joined = createGroupSnapshotFixture({ ...roomRef, sessionIds: ['host', 'bob', 'carol'] });
    const game = createGameOvertakenBy({ ...room, members: [...room.members, joined.members[2]] });
    await expect(game.readView(bob)).rejects.toThrow(RuntimeStateWriteConflictError);
    expect(await game.readView(bob)).toEqual({ revision: 0, view: { hand: 'private' } });
});

it('ends access when the seat ends during the read', async () => {
    const members = room.members.map((member) =>
        member.principalId === 'bob' ? { ...member, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 50 } } : member
    );
    const game = createGameOvertakenBy({ ...room, members });
    await expect(game.readView(bob)).rejects.toThrow(RequestAuthFailure);
});
