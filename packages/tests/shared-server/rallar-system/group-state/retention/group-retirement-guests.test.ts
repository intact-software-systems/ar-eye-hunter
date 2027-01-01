import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it
} from 'vitest';

import { clientStateInstanceStorageKey } from '@shared-server/rallar-system/client-state/persistence/client-state-instance-storage-key.ts';
import { clientStatePrincipalStorageKey } from '@shared-server/rallar-system/client-state/persistence/client-state-principal-storage-key.ts';
import {
    CLIENT_STATE_INSTANCES_NAMESPACE,
    CLIENT_STATE_PRINCIPALS_NAMESPACE
} from '@shared-server/rallar-system/client-state/persistence/client-state-runtime-namespaces.ts';
import { FRIENDS_PROFILE_NAMESPACE, friendsProfileKey } from '@shared-server/rallar-system/friends/friends-profile.ts';
import { RuntimeStateWriteConflictError } from '@shared-server/runtime-state/optimistic-runtime-state-write.ts';
import type { GroupMember } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS, type RoomGuestLease } from '@shared/api/room-guests/invitation.ts';
import { NEVER_EXPIRE_AT_TIMESTAMP } from '@shared/persistence/PersistenceProvider.ts';

import {
    commitRetention,
    createRetentionDatabaseFixture,
    prepareRetention,
    RETENTION_REF,
    seedRetentionRoom,
    type RetentionDatabaseFixture
} from './group-retention-database-fixture.ts';

const ARCHIVED_ROOM_LIFETIME_MS = 604_800_000;
const PRESENT_GUEST = `guest-${'a'.repeat(64)}`;
const DEPARTED_GUEST = `guest-${'b'.repeat(64)}`;
const GUEST_OF_ANOTHER_ROOM = `guest-${'c'.repeat(64)}`;
const SEAT_SESSION = `guest-session-${'d'.repeat(64)}`;

let fixture: RetentionDatabaseFixture;

beforeEach(async () => {
    fixture = await createRetentionDatabaseFixture();
    await seedRetentionRoom(fixture);
}, 30_000);

afterEach(async () => {
    await fixture.storage.close();
});

describe('the guests of a room that retires', () => {
    it('go with the room: player, devices and friends profile, and those of nobody else', async () => {
        await seedGuest(PRESENT_GUEST);
        await seedGuest(DEPARTED_GUEST, {}, 'left');
        await seedPlayerRows('owner');
        await seedPlayerRows(GUEST_OF_ANOTHER_ROOM);
        await archiveRoom();

        await retire();

        expect(await fixture.repository.findGroup(RETENTION_REF)).toBeUndefined();
        expect(await readPlayersWithRows()).toEqual({
            [CLIENT_STATE_INSTANCES_NAMESPACE]: [GUEST_OF_ANOTHER_ROOM, 'owner'],
            [CLIENT_STATE_PRINCIPALS_NAMESPACE]: [GUEST_OF_ANOTHER_ROOM, 'owner'],
            [FRIENDS_PROFILE_NAMESPACE]: [GUEST_OF_ANOTHER_ROOM, 'owner']
        });
    }, 30_000);

    it('stay for the seven days the room stays archived', async () => {
        await seedGuest(PRESENT_GUEST);
        await archiveRoom();
        fixture.nowEpochMs -= 1;

        await retire();

        expect((await readPlayersWithRows())[CLIENT_STATE_PRINCIPALS_NAMESPACE]).toEqual([PRESENT_GUEST]);
    }, 30_000);

    it.each([
        ['a booked seat', { bookingSessionId: SEAT_SESSION }],
        ['a court of an event', { courtSessionId: SEAT_SESSION }]
    ])('stay when they came by %s, which takes them to other rooms too', async (_seat, lease) => {
        await seedGuest(PRESENT_GUEST, lease);
        await archiveRoom();

        await retire();

        expect(await fixture.repository.findGroup(RETENTION_REF)).toBeUndefined();
        expect((await readPlayersWithRows())[CLIENT_STATE_PRINCIPALS_NAMESPACE]).toEqual([PRESENT_GUEST]);
    }, 30_000);

    it('stay when the room was the lobby of an event', async () => {
        await seedGuest(PRESENT_GUEST);
        const stored = await fixture.repository.findGroupEntry(RETENTION_REF);
        await fixture.repository.updateGroup({
            ...stored!.value,
            expiresAtEpochMs: fixture.nowEpochMs + 1,
            eventRoom: { lobbyGroupId: RETENTION_REF.groupId, organizerPlaying: false, emptyReturnWindowMs: 1_000 }
        }, stored!.entry.revision);
        await archiveRoom();

        await retire();

        expect(await fixture.repository.findGroup(RETENTION_REF)).toBeUndefined();
        expect((await readPlayersWithRows())[CLIENT_STATE_PRINCIPALS_NAMESPACE]).toEqual([PRESENT_GUEST]);
    }, 30_000);

    it('keep everything when one of their rows changes between the read and the write', async () => {
        await seedGuest(PRESENT_GUEST);
        await archiveRoom();
        const { computed } = await prepareRetention(fixture, 'changed-guest');
        await seedPlayerRows(PRESENT_GUEST);

        await expect(commitRetention(fixture, computed)).rejects.toBeInstanceOf(RuntimeStateWriteConflictError);

        expect((await fixture.repository.findGroup(RETENTION_REF))?.status).toBe('archived');
        expect((await readPlayersWithRows())[FRIENDS_PROFILE_NAMESPACE]).toEqual([PRESENT_GUEST]);
    }, 30_000);
});

async function retire(): Promise<void> {
    await commitRetention(fixture, (await prepareRetention(fixture, 'retire')).computed);
}

async function archiveRoom(): Promise<void> {
    const stored = await fixture.repository.findGroupEntry(RETENTION_REF);
    await fixture.repository.updateGroup({
        ...stored!.value,
        status: 'archived',
        deleted: null,
        archived: { ...stored!.value.updated, atEpochMs: fixture.nowEpochMs - ARCHIVED_ROOM_LIFETIME_MS }
    }, stored!.entry.revision);
}

async function seedGuest(
    principalId: string,
    lease: Pick<RoomGuestLease, 'bookingSessionId' | 'courtSessionId'> = {},
    status: 'active' | 'left' = 'active'
): Promise<void> {
    const owner = (await fixture.repository.listMembers(RETENTION_REF))[0]!;
    const guest = {
        ...owner,
        principalId,
        role: 'member',
        guestLease: {
            ...lease,
            admittedAtEpochMs: owner.updated.atEpochMs,
            expiresAtEpochMs: owner.updated.atEpochMs + ROOM_GUEST_LIFETIME_MS
        }
    } as const;
    await fixture.repository.putMember(
        (status === 'left' ? { ...guest, status, left: owner.updated } : guest) as GroupMember
    );
    await seedPlayerRows(principalId);
}

async function seedPlayerRows(principalId: string): Promise<void> {
    const ref = { applicationId: RETENTION_REF.applicationId, workspaceId: RETENTION_REF.workspaceId, principalId };
    const rows = [
        [CLIENT_STATE_PRINCIPALS_NAMESPACE, clientStatePrincipalStorageKey(ref)],
        [
            CLIENT_STATE_INSTANCES_NAMESPACE,
            clientStateInstanceStorageKey({ ...ref, clientInstanceId: `${principalId}-device` })
        ],
        [FRIENDS_PROFILE_NAMESPACE, friendsProfileKey(principalId)]
    ];
    for (const [namespace, key] of rows) {
        await fixture.runtime.upsert({
            namespace,
            key,
            value: JSON.stringify({ principalId }),
            expireAtTimestamp: NEVER_EXPIRE_AT_TIMESTAMP
        });
    }
}

async function readPlayersWithRows(): Promise<Readonly<Record<string, readonly string[]>>> {
    const rows = await fixture.storage.sql<{ namespace: string; players: string[]; }[]>`
        select store_namespace as namespace,
               array_agg(store_value::jsonb ->> 'principalId' order by store_value::jsonb ->> 'principalId') as players
        from runtime_state_store
        where store_namespace in (${CLIENT_STATE_PRINCIPALS_NAMESPACE}, ${CLIENT_STATE_INSTANCES_NAMESPACE},
                                  ${FRIENDS_PROFILE_NAMESPACE})
        group by store_namespace`;
    return Object.fromEntries(rows.map(({ namespace, players }) => [namespace, players]));
}
