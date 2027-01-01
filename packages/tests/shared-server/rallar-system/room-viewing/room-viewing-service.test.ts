import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import { createRoomViewingFixture, type RoomViewingFixture } from './room-viewing-fixture.ts';

let room: RoomViewingFixture;
beforeEach(async () => {
    room = await createRoomViewingFixture({ ada: 'owner', ben: 'member', eve: 'spectator' });
});
afterEach(async () => await room.storage.close());

const REFUSED = { status: 'refused', code: 'not-present-player' };

describe('agreeing that a room may be viewed', () => {
    it('opens the viewing once every present player agreed, under the id of the first agreement', async () => {
        expect(await room.readAs('ada')).toEqual({ agreed: false, agreedCount: 0, playerCount: 2, open: false, viewingId: null });
        expect(await room.change('ada', 'agree')).toEqual({ status: 'agreed' });
        expect(await room.readAs('ada')).toEqual({ agreed: true, agreedCount: 1, playerCount: 2, open: false, viewingId: null });
        expect(await room.change('ben', 'agree')).toEqual({ status: 'agreed' });
        expect(await room.readAs('ben')).toEqual({ agreed: true, agreedCount: 2, playerCount: 2, open: true, viewingId: 'viewing-1' });
    });

    it('changes and tells nothing when the player had agreed, or retries the same request', async () => {
        await room.change('ada', 'agree', { requestId: 'agree-request-number-1' });
        const record = await room.readRecord();
        const { length } = await room.readNotices();
        expect(await room.change('ada', 'agree')).toEqual({ status: 'agreed' });
        expect(await room.change('ada', 'agree', { requestId: 'agree-request-number-1', sessionId: 'ada-after-login' })).toEqual({ status: 'agreed' });
        expect(await room.readRecord()).toEqual(record);
        expect(await room.readNotices()).toHaveLength(length);
    });

    it('refuses a spectator, a stranger, an absent player and a borrowed session, for both changes', async () => {
        await room.setPresent('ben', false);
        for (const action of ['agree', 'withdraw'] as const) {
            expect(await room.change('eve', action)).toEqual(REFUSED);
            expect(await room.change('mallory', action)).toEqual(REFUSED);
            expect(await room.change('ben', action)).toEqual(REFUSED);
            expect(await room.change('ben', action, { sessionId: 'ada' })).toEqual(REFUSED);
        }
        expect(await room.readRecord()).toBeNull();
        expect(await room.readNotices()).toEqual([]);
    });

    it('stops for a present player who has not agreed, and opens again under the same id when that player leaves or agrees', async () => {
        await room.setPresent('ben', false);
        await room.change('ada', 'agree');
        const open = { open: true, viewingId: 'viewing-1' };
        expect(await room.readAs('ada')).toMatchObject(open);
        await room.setPresent('ben', true);
        expect(await room.readAs('ada')).toMatchObject({ open: false, viewingId: null, agreedCount: 1, playerCount: 2 });
        await room.setPresent('ben', false);
        expect(await room.readAs('ada')).toMatchObject(open);
        await room.setPresent('ben', true);
        await room.change('ben', 'agree');
        expect(await room.readAs('ada')).toMatchObject(open);
    });

    it('forgets the agreement of a player who left, and starts a new viewing when nobody who agreed is left', async () => {
        await room.change('ben', 'agree');
        await room.leave('ben');
        await room.change('ada', 'agree');
        expect(await room.readRecord()).toEqual({ roomRef: PLAYERS_ROOM, viewingId: 'viewing-2', agreedPrincipalIds: ['ada'] });
    });
});

describe('withdrawing the agreement', () => {
    beforeEach(async () => {
        await room.change('ada', 'agree');
        await room.change('ben', 'agree');
    });

    it('stops the viewing and never brings an earlier id back, whoever agrees again', async () => {
        expect(await room.change('ada', 'withdraw')).toEqual({ status: 'withdrawn' });
        expect(await room.readAs('ben')).toEqual({ agreed: true, agreedCount: 1, playerCount: 2, open: false, viewingId: null });
        await room.change('ada', 'agree');
        expect(await room.readAs('ada')).toMatchObject({ open: true, viewingId: 'viewing-3' });
    });

    it('deletes the record with the last agreement, so the next one starts under a new id', async () => {
        await room.change('ada', 'withdraw');
        await room.change('ben', 'withdraw');
        expect(await room.readRecord()).toBeNull();
        await room.change('ben', 'agree');
        expect(await room.readRecord()).toMatchObject({ viewingId: 'viewing-5', agreedPrincipalIds: ['ben'] });
    });

    it('changes and tells nothing for a player who has not agreed', async () => {
        await room.change('ada', 'withdraw');
        const record = await room.readRecord();
        const { length } = await room.readNotices();
        expect(await room.change('ada', 'withdraw')).toEqual({ status: 'withdrawn' });
        expect(await room.readRecord()).toEqual(record);
        expect(await room.readNotices()).toHaveLength(length);
    });
});

describe('reading the viewing', () => {
    it('answers every active member, a spectator without the id, and neither a stranger nor a former member', async () => {
        await room.change('ada', 'agree');
        await room.change('ben', 'agree');
        expect(await room.readAs('eve')).toEqual({ agreed: false, agreedCount: 2, playerCount: 2, open: true, viewingId: null });
        expect(await room.readAs('mallory')).toBeNull();
        await room.leave('ben');
        expect(await room.readAs('ben')).toBeNull();
    });
});

it('tells every active member, spectators included, once for each change and without its content', async () => {
    await room.change('ada', 'agree');
    await room.change('ada', 'withdraw');
    const notices = await room.readNotices();
    expect(notices.map(({ principalId }) => principalId).sort()).toEqual(['ada', 'ada', 'ben', 'ben', 'eve', 'eve']);
    expect(new Set(notices.map(({ changeId }) => changeId)).size).toBe(2);
    expect(notices[0]).toMatchObject({ resource: 'room-viewing', groupId: 'room' });
    expect(JSON.stringify(notices)).not.toMatch(/viewing-\d/);
});
