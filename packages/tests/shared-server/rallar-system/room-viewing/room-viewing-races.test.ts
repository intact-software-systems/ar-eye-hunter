import { ROOM_VIEWINGS_NAMESPACE, VIEWED_ROOMS_NAMESPACE } from '@shared-server/rallar-system/room-viewing/room-viewing-storage.ts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import { createRoomViewingFixture, type RoomViewingFixture } from './room-viewing-fixture.ts';

let room: RoomViewingFixture;
beforeEach(async () => {
    room = await createRoomViewingFixture({ ada: 'owner', ben: 'member', cy: 'member' });
});
afterEach(async () => await room.storage.close());

const STALE_CHOICE = { status: 'refused', code: 'stale-choice' };

it('keeps both agreements when two players agree first at the same time', async () => {
    room.changeBeforeWrite(() => room.agree('ben'));
    expect(await room.agree('ada')).toEqual({ status: 'agreed' });
    expect(await room.readStored()).toMatchObject({ agreed: ['ben', 'ada'] });
});

it('keeps both agreements when two players join a standing one at the same time', async () => {
    await room.agree('cy');
    room.changeBeforeWrite(() => room.agree('ben'));
    await room.agree('ada');
    expect(await room.readStored()).toMatchObject({ viewingId: 'viewing-1', agreed: ['cy', 'ben', 'ada'] });
});

describe('an agreement that is not settled when', () => {
    it.each(['ben', 'cy'])('%s withdraws is refused, though nothing was agreed before', async (withdrawing) => {
        room.changeBeforeWrite(() => room.withdraw(withdrawing));
        expect(await room.agree('ben')).toEqual(STALE_CHOICE);
        expect(await room.readStored()).toBeNull();
    });

    it('its player withdraws is refused when it is delivered later, and so is another one from the same page', async () => {
        await room.agree('ada');
        const choiceToken = await room.readChoiceToken('ben');
        const agreement = await room.agreeLater('ben');
        expect(await room.withdraw('ben')).toEqual({ status: 'withdrawn' });
        expect(await agreement.settle()).toEqual(STALE_CHOICE);
        expect(await room.agree('ben', { choiceToken })).toEqual(STALE_CHOICE);
        expect(await room.readStored()).toMatchObject({ viewingId: 'viewing-1', agreed: ['ada'] });
    }, 30_000);

    it('its player leaves is refused in the next stay', async () => {
        room.changeBeforeWrite(() => room.leaveAndReturn('ben'));
        expect(await room.agree('ben')).toEqual(STALE_CHOICE);
        expect(await room.readStored()).toBeNull();
        expect(await room.agree('ben')).toEqual({ status: 'agreed' });
    });

    it('another player who agreed withdraws is refused, and the earlier id stays ended', async () => {
        await room.agree('cy');
        await room.agree('ben');
        room.changeBeforeWrite(() => room.withdraw('cy'));
        expect(await room.agree('ada')).toEqual(STALE_CHOICE);
        await room.agree('ada');
        const stored = (await room.readStored())!;
        expect(stored.agreed).toEqual(['ben', 'ada']);
        expect(stored.viewingId).not.toBe('viewing-1');
    });
});

it('keeps both agreements when two players agree to the same new subject at the same time', async () => {
    await room.agree('cy');
    room.changeBeforeWrite(() => room.agree('ben', { subjectId: 'match-2' }));
    expect(await room.agree('ada', { subjectId: 'match-2' })).toEqual({ status: 'agreed' });
    expect(await room.readStored()).toMatchObject({ subjectId: 'match-2', agreed: ['ben', 'ada'] });
});

it('counts both withdrawals when two players withdraw at the same time', async () => {
    room.changeBeforeWrite(() => room.withdraw('ben'));
    await room.withdraw('ada');
    expect((await room.viewings.find(PLAYERS_ROOM))?.value).toEqual({ roomRef: PLAYERS_ROOM, withdrawalCount: 2, viewing: null });
});

it('does not end an agreement that came after the one it withdraws', async () => {
    await room.agree('ada');
    room.changeBeforeWrite(async () => {
        await room.withdraw('ada');
        await room.agree('ben');
    });
    await room.withdraw('ada');
    expect(await room.readStored()).toMatchObject({ agreed: ['ben'] });
});

it.each(['leaves', 'disconnects'] as const)('refuses the agreement of a player who %s before the write', async (departure) => {
    room.changeBeforeWrite(() => departure === 'leaves' ? room.leave('ben') : room.setPresent('ben', false));
    expect(await room.agree('ben')).toEqual({ status: 'refused', code: 'not-present-player' });
    expect(await room.readStored()).toBeNull();
});

it('refuses an agreement to a subject that was replaced before the write', async () => {
    await room.agree('ada');
    room.changeBeforeWrite(() => room.agree('ben', { subjectId: 'match-2' }));
    expect(await room.agree('cy', { subjectId: 'match-1', replaces: 'match-1' })).toEqual({ status: 'refused', code: 'stale-subject' });
    expect(await room.readStored()).toMatchObject({ subjectId: 'match-2', agreed: ['ben'] });
});

it('rebases the withdrawal of an absent player on a membership that changed before the write', async () => {
    await room.agree('ben');
    await room.setPresent('ben', false);
    room.changeBeforeWrite(() => room.leave('ben'));
    expect(await room.withdraw('ben')).toEqual({ status: 'refused', code: 'not-member' });
});

it('deletes the record with the room, and what finds the room by its viewing id', async () => {
    await room.agree('ada');
    expect(await room.runtime.findAllEntries(VIEWED_ROOMS_NAMESPACE)).toHaveLength(1);
    await room.deleteRoom();
    expect(await room.groups.findGroup(PLAYERS_ROOM)).toBeUndefined();
    expect(await room.runtime.findAllEntries(ROOM_VIEWINGS_NAMESPACE)).toEqual([]);
    expect(await room.runtime.findAllEntries(VIEWED_ROOMS_NAMESPACE)).toEqual([]);
});

it.each(['the first agreement', 'a further agreement', 'the first withdrawal'])(
    'leaves no record behind for %s in a room deleted before the write',
    async (change) => {
        if (change === 'a further agreement') {
            await room.agree('ben');
        }
        room.changeBeforeWrite(() => room.deleteRoom());
        expect(await (change === 'the first withdrawal' ? room.withdraw('ada') : room.agree('ada')))
            .toEqual({ status: 'refused', code: change === 'the first withdrawal' ? 'not-member' : 'not-present-player' });
        expect(await room.runtime.findAllEntries(ROOM_VIEWINGS_NAMESPACE)).toEqual([]);
        expect(await room.runtime.findAllEntries(VIEWED_ROOMS_NAMESPACE)).toEqual([]);
    }
);

it('finds the room by the current viewing id, and by no id that has ended', async () => {
    const findRoom = async (viewingId: string) => (await room.viewings.findViewedRoom(viewingId))?.value ?? null;
    await room.agree('ada');
    await room.agree('ben');
    expect(await findRoom('viewing-1')).toEqual(PLAYERS_ROOM);
    await room.withdraw('ada');
    expect(await findRoom('viewing-1')).toBeNull();
    const { viewingId } = (await room.readStored())!;
    expect(await findRoom(viewingId)).toEqual(PLAYERS_ROOM);
    await room.agree('ben', { subjectId: 'match-2' });
    expect(await findRoom(viewingId)).toBeNull();
    await room.withdraw('ben');
    expect(await room.runtime.findAllEntries(VIEWED_ROOMS_NAMESPACE)).toEqual([]);
});
