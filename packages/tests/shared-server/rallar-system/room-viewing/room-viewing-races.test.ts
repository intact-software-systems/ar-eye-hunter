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
    changeAfterRead(() => room.agree('ben'));
    expect(await room.agree('ada')).toEqual({ status: 'agreed' });
    expect(await room.readRecord()).toMatchObject({ agreed: ['ben', 'ada'] });
});

it('keeps both agreements when two players join a standing one at the same time', async () => {
    await room.agree('cy');
    changeAfterRead(() => room.agree('ben'));
    await room.agree('ada');
    expect(await room.readRecord()).toMatchObject({ viewingId: 'viewing-1', agreed: ['cy', 'ben', 'ada'] });
});

it('never restores the id or the agreement that a concurrent withdrawal ended', async () => {
    await room.agree('cy');
    await room.agree('ben');
    changeAfterRead(() => room.withdraw('cy'));
    await room.agree('ada');
    const record = (await room.readRecord())!;
    expect(record.agreed).toEqual(['ben', 'ada']);
    expect(record.viewingId).not.toBe('viewing-1');
});

it('takes a record that was deleted and made anew for another one, though its revision is the same', async () => {
    await room.agree('ben');
    const { revision } = (await room.viewings.find(PLAYERS_ROOM))!.entry;
    changeAfterRead(async () => {
        await room.withdraw('ben');
        await room.agree('cy');
        expect((await room.viewings.find(PLAYERS_ROOM))!.entry.revision).toBe(revision);
    });
    await room.agree('ada');
    const record = (await room.readRecord())!;
    expect(record.agreed).toEqual(['cy', 'ada']);
    expect(record.viewingId).not.toBe('viewing-1');
});

it('does not delete an agreement that came after the one it withdraws', async () => {
    await room.agree('ada');
    changeAfterRead(async () => {
        await room.withdraw('ada');
        await room.agree('ben');
    });
    await room.withdraw('ada');
    expect(await room.readRecord()).toMatchObject({ agreed: ['ben'] });
});

it.each(['leaves', 'disconnects'] as const)('refuses the agreement of a player who %s before the write', async (departure) => {
    changeAfterRead(() => departure === 'leaves' ? room.leave('ben') : room.setPresent('ben', false));
    expect(await room.agree('ben')).toEqual({ status: 'refused', code: 'not-present-player' });
    expect(await room.readRecord()).toBeNull();
});

it('refuses an agreement to a subject that was replaced before the write', async () => {
    await room.agree('ada');
    changeAfterRead(() => room.agree('ben', { subjectId: 'match-2' }));
    expect(await room.agree('cy', { subjectId: 'match-1', replaces: 'match-1' })).toEqual({ status: 'refused', code: 'stale-subject' });
    expect(await room.readRecord()).toMatchObject({ subjectId: 'match-2', agreed: ['ben'] });
});

it('rebases the withdrawal of an absent player on a membership that changed before the write', async () => {
    await room.agree('ben');
    await room.setPresent('ben', false);
    changeAfterRead(() => room.leave('ben'));
    expect(await room.withdraw('ben')).toEqual({ status: 'refused', code: 'not-member' });
});

it('deletes the record with the room', async () => {
    await room.agree('ada');
    await room.deleteRoom();
    expect(await room.groups.findGroup(PLAYERS_ROOM)).toBeUndefined();
    expect(await room.runtime.findAllEntries(ROOM_VIEWINGS_NAMESPACE)).toEqual([]);
});

it.each(['the first agreement', 'a further agreement'])('leaves no record behind for %s in a room deleted before the write', async (agreement) => {
    if (agreement === 'a further agreement') {
        await room.agree('ben');
    }
    changeAfterRead(() => room.deleteRoom());
    expect(await room.agree('ada')).toEqual({ status: 'refused', code: 'not-present-player' });
    expect(await room.runtime.findAllEntries(ROOM_VIEWINGS_NAMESPACE)).toEqual([]);
});
