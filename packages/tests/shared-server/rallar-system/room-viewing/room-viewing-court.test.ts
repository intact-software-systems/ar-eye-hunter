import type { GroupMember } from '@shared/api/group-types.ts';
import { ROOM_GUEST_LIFETIME_MS } from '@shared/api/room-guests/invitation.ts';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import { createRoomViewingFixture, type RoomViewingFixture } from './room-viewing-fixture.ts';

let room: RoomViewingFixture;

/** The court room of an event. Its two players are guests, and its owner has no seat and never connects. */
beforeEach(async () => {
    room = await createRoomViewingFixture({ ada: 'owner', ben: 'member' });
    await room.seedCourt();
    const admittedAtEpochMs = Date.now() - 1_000;
    for (const principalId of ['ada', 'ben']) {
        await room.groups.putMember({
            ...await readMember(principalId),
            guestLease: { admittedAtEpochMs, expiresAtEpochMs: admittedAtEpochMs + ROOM_GUEST_LIFETIME_MS }
        } as GroupMember);
    }
});
afterEach(async () => await room.storage.close());

async function readMember(principalId: string): Promise<GroupMember> {
    return (await room.groups.findMember({ ...PLAYERS_ROOM, principalId }))!;
}

it('opens once both guests agreed, and asks nothing of the owner, who cannot agree', async () => {
    await room.agree('ada');
    expect(await room.readAs('ada')).toMatchObject({ agreedCount: 1, playerCount: 2, open: false });
    expect(await room.agree('court-owner')).toEqual({ status: 'refused', code: 'not-present-player' });
    await room.agree('ben');
    expect(await room.readAs('ben')).toMatchObject({ agreedCount: 2, playerCount: 2, open: true, viewingId: 'viewing-1' });
});

it('stays open for the player who keeps a seat when the other one takes a seat elsewhere, and ends with the event', async () => {
    await room.agree('ada');
    await room.agree('ben');
    const ben = await readMember('ben');
    const group = (await room.groups.findGroup(PLAYERS_ROOM))!;
    await room.groups.putMember({ ...ben, status: 'left', left: ben.updated } as GroupMember);
    await room.groups.putGroup({ ...group, activeMemberCount: group.activeMemberCount - 1 });
    expect(await room.readAs('ada')).toMatchObject({ agreedCount: 1, playerCount: 1, open: true });

    await room.groups.putGroup({ ...group, activeMemberCount: group.activeMemberCount - 1, status: 'archived', archived: group.updated, deleted: null });
    expect(await room.readAs('ada')).toBeNull();
});
