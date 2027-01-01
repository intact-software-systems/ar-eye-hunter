import { ROOM_VIEWINGS_NAMESPACE } from '@shared-server/rallar-system/room-viewing/room-viewing-storage.ts';
import type { RoomViewingChange } from '@shared/api/room-viewing/room-viewing-change.ts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import { createRoomViewingFixture, type RoomViewingFixture } from './room-viewing-fixture.ts';

let room: RoomViewingFixture;
beforeEach(async () => {
    room = await createRoomViewingFixture({ ada: 'owner', ben: 'member', cy: 'member' });
});
afterEach(async () => await room.storage.close());

/** Runs `change` between the next command's last read and its write, once. */
function changeAfterRead(change: () => Promise<RoomViewingChange.Outcome | void>): void {
    const find = room.viewings.find.bind(room.viewings);
    vi.spyOn(room.viewings, 'find').mockImplementationOnce(async (roomRef) => {
        const viewing = await find(roomRef);
        await change();
        return viewing;
    });
}

it('keeps both agreements when two players agree first at the same time', async () => {
    changeAfterRead(() => room.change('ben', 'agree'));
    expect(await room.change('ada', 'agree')).toEqual({ status: 'agreed' });
    expect(await room.readRecord()).toMatchObject({ agreedPrincipalIds: ['ben', 'ada'] });
});

it('keeps both agreements when two players join a standing one at the same time', async () => {
    await room.change('cy', 'agree');
    changeAfterRead(() => room.change('ben', 'agree'));
    await room.change('ada', 'agree');
    expect(await room.readRecord()).toMatchObject({ viewingId: 'viewing-1', agreedPrincipalIds: ['cy', 'ben', 'ada'] });
});

it('never restores the id or the agreement that a concurrent withdrawal ended', async () => {
    await room.change('cy', 'agree');
    await room.change('ben', 'agree');
    changeAfterRead(() => room.change('cy', 'withdraw'));
    await room.change('ada', 'agree');
    const record = (await room.readRecord())!;
    expect(record.agreedPrincipalIds).toEqual(['ben', 'ada']);
    expect(record.viewingId).not.toBe('viewing-1');
});

it('takes a record that was deleted and made anew for another one, though its revision is the same', async () => {
    await room.change('ben', 'agree');
    const { revision } = (await room.viewings.find(PLAYERS_ROOM))!.entry;
    changeAfterRead(async () => {
        await room.change('ben', 'withdraw');
        await room.change('cy', 'agree');
        expect((await room.viewings.find(PLAYERS_ROOM))!.entry.revision).toBe(revision);
    });
    await room.change('ada', 'agree');
    const record = (await room.readRecord())!;
    expect(record.agreedPrincipalIds).toEqual(['cy', 'ada']);
    expect(record.viewingId).not.toBe('viewing-1');
});

it('does not delete an agreement that came after the one it withdraws', async () => {
    await room.change('ada', 'agree');
    changeAfterRead(async () => {
        await room.change('ada', 'withdraw');
        await room.change('ben', 'agree');
    });
    await room.change('ada', 'withdraw');
    expect(await room.readRecord()).toMatchObject({ agreedPrincipalIds: ['ben'] });
});

it.each(['leaves', 'disconnects'] as const)('refuses the agreement of a player who %s before the write', async (departure) => {
    changeAfterRead(() => departure === 'leaves' ? room.leave('ben') : room.setPresent('ben', false));
    expect(await room.change('ben', 'agree')).toEqual({ status: 'refused', code: 'not-present-player' });
    expect(await room.readRecord()).toBeNull();
});

it('deletes the record with the room', async () => {
    await room.change('ada', 'agree');
    await room.deleteRoom();
    expect(await room.groups.findGroup(PLAYERS_ROOM)).toBeUndefined();
    expect(await room.runtime.findAllEntries(ROOM_VIEWINGS_NAMESPACE)).toEqual([]);
});

it.each(['the first agreement', 'a further agreement'])('leaves no record behind for %s in a room deleted before the write', async (agreement) => {
    if (agreement === 'a further agreement') {
        await room.change('ben', 'agree');
    }
    changeAfterRead(() => room.deleteRoom());
    expect(await room.change('ada', 'agree')).toEqual({ status: 'refused', code: 'not-present-player' });
    expect(await room.runtime.findAllEntries(ROOM_VIEWINGS_NAMESPACE)).toEqual([]);
});
