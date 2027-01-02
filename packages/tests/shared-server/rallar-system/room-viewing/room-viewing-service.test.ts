import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PLAYERS_ROOM } from '../room-players/room-players-fixture.ts';
import { createRoomViewingFixture, type RoomViewingFixture } from './room-viewing-fixture.ts';

let room: RoomViewingFixture;
beforeEach(async () => {
    room = await createRoomViewingFixture({ ada: 'owner', ben: 'member', eve: 'spectator' });
});
afterEach(async () => await room.storage.close());

const CHOICE_TOKEN = expect.stringMatching(/^[0-9a-f]{64}$/);
const NOT_PRESENT = { status: 'refused', code: 'not-present-player' };

describe('agreeing that a room may be viewed', () => {
    it('opens the viewing once every present player agreed, under the id of the first agreement', async () => {
        expect(await room.readAs('ada')).toEqual({
            subjectId: null,
            agreed: false,
            agreedCount: 0,
            playerCount: 2,
            open: false,
            viewingId: null,
            choiceToken: CHOICE_TOKEN
        });
        expect(await room.agree('ada')).toEqual({ status: 'agreed' });
        expect(await room.readAs('ada')).toEqual({
            subjectId: 'match-1',
            agreed: true,
            agreedCount: 1,
            playerCount: 2,
            open: false,
            viewingId: null,
            choiceToken: CHOICE_TOKEN
        });
        expect(await room.agree('ben')).toEqual({ status: 'agreed' });
        expect(await room.readAs('ben')).toEqual({
            subjectId: 'match-1',
            agreed: true,
            agreedCount: 2,
            playerCount: 2,
            open: true,
            viewingId: 'viewing-1',
            choiceToken: CHOICE_TOKEN
        });
    });

    it('changes and tells nothing when the player had agreed, or retries the same request', async () => {
        await room.agree('ada', { requestId: 'agree-request-number-1', replaces: null });
        const record = await room.readStored();
        const { length } = await room.readNotices();
        expect(await room.agree('ada')).toEqual({ status: 'agreed' });
        expect(await room.agree('ada', { requestId: 'agree-request-number-1', replaces: null, sessionId: 'ada-after-login' })).toEqual({ status: 'agreed' });
        expect(await room.readStored()).toEqual(record);
        expect(await room.readNotices()).toHaveLength(length);
    });

    it('refuses a spectator, a stranger, an absent player and a borrowed session', async () => {
        await room.setPresent('ben', false);
        for (const [principalId, sessionId] of [['eve', 'eve'], ['mallory', 'mallory'], ['ben', 'ben'], ['ben', 'ada']] as const) {
            expect(await room.agree(principalId, { sessionId })).toEqual(NOT_PRESENT);
        }
        expect(await room.readStored()).toBeNull();
        expect(await room.readNotices()).toEqual([]);
    });

    it('stays closed while a player who has not agreed is only away, and opens without a player who left', async () => {
        await room.agree('ada');
        await room.setPresent('ben', false);
        expect(await room.readAs('ada')).toMatchObject({ open: false, viewingId: null, agreedCount: 1, playerCount: 2 });
        await room.leave('ben');
        expect(await room.readAs('ada')).toMatchObject({ open: true, viewingId: 'viewing-1', playerCount: 1 });
    });

    it('stays open while a player who agreed is away, and closes when no player is present', async () => {
        await room.agree('ada');
        await room.agree('ben');
        await room.setPresent('ben', false);
        expect(await room.readAs('ada')).toMatchObject({ open: true, viewingId: 'viewing-1', agreedCount: 2, playerCount: 2 });
        await room.setPresent('ada', false);
        expect(await room.readAs('ada')).toMatchObject({ open: false, viewingId: null, agreedCount: 2, playerCount: 2 });
    });

    it('forgets the agreement of a player who left, and starts a new viewing when nobody who agreed is left', async () => {
        await room.agree('ben');
        await room.leave('ben');
        await room.agree('ada');
        expect(await room.readStored()).toEqual({ subjectId: 'match-1', viewingId: 'viewing-2', agreed: ['ada'] });
    });
});

describe('the end of an agreement', () => {
    beforeEach(async () => {
        await room.agree('ada');
        await room.agree('ben');
    });

    it('comes with leaving: a player who returns has to agree again, without a write in between', async () => {
        await room.leave('ben');
        expect(await room.readAs('ada')).toMatchObject({ open: true, playerCount: 1 });
        await room.changeMember('ben', { status: 'active' });
        expect(await room.readAs('ada')).toMatchObject({ open: false, agreedCount: 1, playerCount: 2 });
        expect(await room.readAs('ben')).toMatchObject({ agreed: false });
    });

    it('comes with becoming a spectator: a player who plays again has to agree again', async () => {
        await room.changeMember('ben', { status: 'active', role: 'spectator' });
        expect(await room.readAs('ben')).toMatchObject({ agreed: false, open: true, viewingId: null });
        await room.changeMember('ben', { status: 'active', role: 'member' });
        expect(await room.readAs('ben')).toMatchObject({ agreed: false, open: false, agreedCount: 1, playerCount: 2 });
    });

    it('is written down by the next change of somebody else', async () => {
        await room.changeMember('ben', { status: 'active', role: 'spectator' });
        await room.changeMember('ben', { status: 'active', role: 'member' });
        await room.withdraw('ada');
        expect(await room.readStored()).toBeNull();
    });
});

describe('the subject that an agreement is for', () => {
    const STALE = { status: 'refused', code: 'stale-subject' };
    beforeEach(async () => {
        await room.agree('ada');
        await room.agree('ben');
    });

    it('starts a new viewing for another subject, with only the agreement of that player', async () => {
        expect(await room.agree('ada', { subjectId: 'match-2' })).toEqual({ status: 'agreed' });
        expect(await room.readStored()).toEqual({ subjectId: 'match-2', viewingId: 'viewing-3', agreed: ['ada'] });
        expect(await room.readAs('ben')).toMatchObject({ subjectId: 'match-2', agreed: false, open: false });
        await room.agree('ben', { subjectId: 'match-2' });
        expect(await room.readAs('ben')).toMatchObject({ subjectId: 'match-2', open: true, viewingId: 'viewing-3' });
    });

    it('refuses a late agreement to an earlier subject, and leaves the current one alone', async () => {
        await room.agree('ada', { subjectId: 'match-2' });
        const record = await room.readStored();
        for (const replaces of ['match-1', null]) {
            expect(await room.agree('ben', { subjectId: 'match-1', replaces })).toEqual(STALE);
        }
        expect(await room.readStored()).toEqual(record);
    });

    it('lets a player join the current subject whatever that player saw before', async () => {
        await room.agree('ada', { subjectId: 'match-2' });
        expect(await room.agree('ben', { subjectId: 'match-2', replaces: 'match-1' })).toEqual({ status: 'agreed' });
        expect(await room.readStored()).toMatchObject({ subjectId: 'match-2', agreed: ['ada', 'ben'] });
    });

    it('refuses to replace a subject that is gone', async () => {
        await room.withdraw('ada');
        await room.withdraw('ben');
        expect(await room.agree('ada', { subjectId: 'match-2', replaces: 'match-1' })).toEqual(STALE);
        expect(await room.readStored()).toBeNull();
    });
});

describe('withdrawing the agreement', () => {
    beforeEach(async () => {
        await room.agree('ada');
        await room.agree('ben');
    });

    it('stops the viewing and never brings an earlier id back, whoever agrees again', async () => {
        expect(await room.withdraw('ada')).toEqual({ status: 'withdrawn' });
        expect(await room.readAs('ben')).toEqual({
            subjectId: 'match-1',
            agreed: true,
            agreedCount: 1,
            playerCount: 2,
            open: false,
            viewingId: null,
            choiceToken: CHOICE_TOKEN
        });
        await room.agree('ada');
        expect(await room.readAs('ada')).toMatchObject({ open: true, viewingId: 'viewing-3' });
    });

    it.each(['away', 'a spectator'])('works for a member who is %s, and ends the id for the others too', async (state) => {
        await (state === 'away' ? room.setPresent('ben', false) : room.changeMember('ben', { status: 'active', role: 'spectator' }));
        expect(await room.readAs('ada')).toMatchObject({ open: true, viewingId: 'viewing-1' });
        expect(await room.withdraw('ben')).toEqual({ status: 'withdrawn' });
        const record = (await room.readStored())!;
        expect(record.agreed).toEqual(['ada']);
        expect(record.viewingId).not.toBe('viewing-1');
    });

    it('is refused for somebody who is not a member any more', async () => {
        await room.leave('ben');
        expect(await room.withdraw('ben')).toEqual({ status: 'refused', code: 'not-member' });
        expect(await room.withdraw('mallory')).toEqual({ status: 'refused', code: 'not-member' });
    });

    it('leaves no agreement and no subject after the last one, so the next one starts under a new id', async () => {
        await room.withdraw('ada');
        await room.withdraw('ben');
        expect(await room.readStored()).toBeNull();
        expect(await room.readAs('ada')).toMatchObject({ subjectId: null, agreedCount: 0, open: false });
        await room.agree('ben');
        expect(await room.readStored()).toMatchObject({ viewingId: 'viewing-5', agreed: ['ben'] });
    });

    it('keeps the link of the others when that player has not agreed, and still tells everybody', async () => {
        await room.agree('ada', { subjectId: 'match-2' });
        const stored = await room.readStored();
        const { length } = await room.readNotices();
        expect(await room.withdraw('ben')).toEqual({ status: 'withdrawn' });
        expect(await room.readStored()).toEqual(stored);
        expect(await room.readNotices()).toHaveLength(length + 3);
    });

    it.each(['somebody has', 'nobody has'])('writes and tells nothing for a spectator who has not agreed when %s', async (agreed) => {
        if (agreed === 'nobody has') {
            await room.withdraw('ada');
            await room.withdraw('ben');
        }
        const record = await room.viewings.find(PLAYERS_ROOM);
        const { length } = await room.readNotices();
        expect(await room.withdraw('eve')).toEqual({ status: 'withdrawn' });
        expect(await room.viewings.find(PLAYERS_ROOM)).toEqual(record);
        expect(await room.readNotices()).toHaveLength(length);
    });

    it('counts once for one request, and the count outlives the subject', async () => {
        await room.withdraw('ada', { requestId: 'withdraw-request-number-1' });
        await room.withdraw('ada', { requestId: 'withdraw-request-number-1' });
        await room.agree('ada', { subjectId: 'match-2' });
        expect((await room.viewings.find(PLAYERS_ROOM))?.value.withdrawalCount).toBe(1);
    });
});

describe('the token that an agreement carries', () => {
    it('differs for each member and changes with a withdrawal or another stay, and not with an agreement', async () => {
        const first = await room.readChoiceToken('ben');
        expect(await room.readChoiceToken('ada')).not.toBe(first);
        await room.agree('ada');
        await room.agree('ben');
        await room.agree('ben', { subjectId: 'match-2' });
        expect(await room.readChoiceToken('ben')).toBe(first);
        await room.withdraw('ada');
        const second = await room.readChoiceToken('ben');
        expect(second).not.toBe(first);
        await room.leaveAndReturn('ben');
        expect([first, second]).not.toContain(await room.readChoiceToken('ben'));
    });

    it('is refused from another member, and no agreement is stored', async () => {
        expect(await room.agree('ben', { choiceToken: await room.readChoiceToken('ada') })).toEqual({ status: 'refused', code: 'stale-choice' });
        expect(await room.readStored()).toBeNull();
    });
});

describe('reading the viewing', () => {
    it('answers every active member, a spectator without the id, and neither a stranger nor a former member', async () => {
        await room.agree('ada');
        await room.agree('ben');
        expect(await room.readAs('eve')).toEqual({
            subjectId: 'match-1',
            agreed: false,
            agreedCount: 2,
            playerCount: 2,
            open: true,
            viewingId: null,
            choiceToken: CHOICE_TOKEN
        });
        expect(await room.readAs('mallory')).toBeNull();
        await room.leave('ben');
        expect(await room.readAs('ben')).toBeNull();
    });
});

it('tells every active member, spectators included, once for each change and without its content', async () => {
    await room.agree('ada');
    await room.withdraw('ada');
    const notices = await room.readNotices();
    expect(notices.map(({ principalId }) => principalId).sort()).toEqual(['ada', 'ada', 'ben', 'ben', 'eve', 'eve']);
    expect(new Set(notices.map(({ changeId }) => changeId)).size).toBe(2);
    expect(notices[0]).toMatchObject({ resource: 'room-viewing', groupId: 'room' });
    expect(JSON.stringify(notices)).not.toMatch(/viewing-\d/);
});
