import { toParticipationKey } from '@shared/api/group-presence/to-participation-key.ts';
import type { GroupMember, GroupSnapshot } from '@shared/api/group-types.ts';
import { decodeRoomViewingChange, decodeRoomViewingOutcome } from '@shared/api/room-viewing/room-viewing-change.ts';
import { computeMemberRoomViewing, computeRoomViewing, decodeMemberRoomViewing } from '@shared/api/room-viewing/room-viewing.ts';
import { describe, expect, it } from 'vitest';

import { createGroupSnapshotFixture } from '../../shared-web/authoritative-group-fixtures.ts';

const roomRef = { applicationId: 'app', workspaceId: 'workspace', groupId: 'room' };
const nowEpochMs = 100;

/** Every name is an active member; the present ones have a live session of the same name. */
function createRoom(
    present: readonly string[],
    { away = [], spectators = [] }: { away?: readonly string[]; spectators?: readonly string[]; } = {}
): GroupSnapshot {
    const snapshot = createGroupSnapshotFixture({ ...roomRef, sessionIds: [...present, ...away, ...spectators] });
    return {
        ...snapshot,
        members: snapshot.members.map((member) => ({ ...member, role: spectators.includes(member.principalId) ? 'spectator' : 'member' }) as GroupMember),
        activeSessions: snapshot.activeSessions.map((session) => ({
            ...session,
            expiresAtEpochMs: away.includes(session.principalId) ? nowEpochMs : nowEpochMs + 1_000
        }))
    };
}

const ENDED_GUEST = { guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: nowEpochMs } };

function withMember(snapshot: GroupSnapshot, principalId: string, change: object): GroupSnapshot {
    return {
        ...snapshot,
        members: snapshot.members.map((member) => (member.principalId === principalId ? { ...member, ...change } : member) as GroupMember)
    };
}

/** Every one of them agreed in the stay that `createRoom` gives a player. */
function agreedBy(...principalIds: string[]) {
    const agreements = createRoom(principalIds).members.map((member) => ({
        principalId: member.principalId,
        participationKey: toParticipationKey(member)
    }));
    return { subjectId: 'match-1', viewingId: 'viewing-1', agreements };
}

describe('whether a room viewing is open', () => {
    it.each(
        [
            ['nobody agreed', createRoom(['ada', 'ben']), null, 0, 2, false],
            ['one of two agreed', createRoom(['ada', 'ben']), agreedBy('ada'), 1, 2, false],
            ['both agreed', createRoom(['ada', 'ben']), agreedBy('ada', 'ben'), 2, 2, true],
            ['a newcomer has not agreed', createRoom(['ada', 'ben', 'cy']), agreedBy('ada', 'ben'), 2, 3, false],
            ['the one who has not agreed is away', createRoom(['ada'], { away: ['ben'] }), agreedBy('ada'), 1, 2, false],
            ['one of those who agreed is away', createRoom(['ada'], { away: ['ben'] }), agreedBy('ada', 'ben'), 2, 2, true],
            ['only a spectator has not agreed', createRoom(['ada'], { spectators: ['eve'] }), agreedBy('ada'), 1, 1, true],
            ['the one who has not agreed has left', withMember(createRoom(['ada'], { away: ['ben'] }), 'ben', { status: 'left' }), agreedBy('ada'), 1, 1, true],
            [
                'the guest access of the one who has not agreed has ended',
                withMember(createRoom(['ada', 'ben']), 'ben', ENDED_GUEST),
                agreedBy('ada'),
                1,
                1,
                true
            ],
            ['everybody who agreed is away', createRoom([], { away: ['ada'] }), agreedBy('ada'), 1, 1, false]
        ] as const
    )('when %s', (_name, snapshot, viewing, agreedCount, playerCount, open) => {
        expect(computeRoomViewing({ snapshot, viewing, nowEpochMs })).toEqual({ agreedCount, playerCount, open });
    });
});

describe('what a member may know', () => {
    const read = (snapshot: GroupSnapshot, principalId: string, viewing = agreedBy('ada', 'ben', 'cy')) =>
        computeMemberRoomViewing({ snapshot, viewing, nowEpochMs }, { roomRef, principalId, sessionId: principalId }, 'token');

    it('gives the id to a present player while the viewing is open, and to nobody else', () => {
        const room = createRoom(['ada', 'ben'], { away: ['cy'], spectators: ['eve'] });
        expect(read(room, 'ada')).toEqual({
            subjectId: 'match-1',
            agreed: true,
            agreedCount: 3,
            playerCount: 3,
            open: true,
            viewingId: 'viewing-1',
            choiceToken: 'token'
        });
        expect(read(room, 'eve')).toEqual({
            subjectId: 'match-1',
            agreed: false,
            agreedCount: 3,
            playerCount: 3,
            open: true,
            viewingId: null,
            choiceToken: 'token'
        });
        expect(read(room, 'cy').viewingId).toBeNull();
        expect(read(room, 'ada', agreedBy('ada'))).toEqual({
            subjectId: 'match-1',
            agreed: true,
            agreedCount: 1,
            playerCount: 3,
            open: false,
            viewingId: null,
            choiceToken: 'token'
        });
    });

    it('does not give the id to a player through the session of somebody else', () => {
        const player = { roomRef, principalId: 'ada', sessionId: 'ben' };
        expect(computeMemberRoomViewing({ snapshot: createRoom(['ada', 'ben']), viewing: agreedBy('ada', 'ben'), nowEpochMs }, player, 'token').viewingId)
            .toBeNull();
    });
});

describe('room viewing wire contracts', () => {
    const view = { subjectId: 'match-1', agreed: true, agreedCount: 2, playerCount: 2, open: true, viewingId: 'viewing-1', choiceToken: 'token' };

    it('accepts an open viewing, a stopped one, and one whose players all agreed and are all away', () => {
        const untouched = { subjectId: null, agreed: false, agreedCount: 0, playerCount: 2, open: false, viewingId: null, choiceToken: 'token' };
        for (
            const value of [view, untouched, { ...view, agreed: false, agreedCount: 1, open: false, viewingId: null }, {
                ...view,
                open: false,
                viewingId: null
            }]
        ) {
            expect(decodeMemberRoomViewing(value)).toEqual(value);
        }
    });

    it.each([
        { ...view, agreedCount: 1 },
        { ...view, open: false },
        { ...view, agreedCount: 3, playerCount: 2, open: false, viewingId: null },
        { ...view, agreedCount: 0, playerCount: 0, viewingId: null },
        { ...view, viewingId: '' },
        { ...view, choiceToken: '' },
        { ...view, subjectId: null },
        { ...view, subjectId: 'two words' },
        { ...view, agreed: 'yes' },
        { ...view, players: ['ada', 'ben'] }
    ])('refuses the view %j', (value) => {
        expect(() => decodeMemberRoomViewing(value)).toThrow(TypeError);
    });

    it('accepts an agreement to a subject and a withdrawal, and no player named by the caller', () => {
        const agreement = { action: 'agree', subjectId: 'match-2', replaces: 'match-1', choiceToken: 'token' };
        for (const change of [agreement, { ...agreement, replaces: null }, { action: 'withdraw' }]) {
            expect(decodeRoomViewingChange(change)).toEqual(change);
        }
    });

    it.each([
        { action: 'open' },
        { action: 'agree' },
        { action: 'agree', subjectId: 'match-2' },
        { action: 'agree', subjectId: 'match-2', replaces: null },
        { action: 'agree', subjectId: 'match-2', replaces: null, choiceToken: '' },
        { action: 'agree', subjectId: 'two words', replaces: null, choiceToken: 'token' },
        { action: 'agree', subjectId: 'match-2', replaces: 'two words', choiceToken: 'token' },
        { action: 'agree', subjectId: 'match-2', replaces: null, choiceToken: 'token', principalId: 'ben' },
        { action: 'withdraw', subjectId: 'match-2' }
    ])('refuses the change %j', (change) => {
        expect(() => decodeRoomViewingChange(change)).toThrow();
    });

    it('accepts an outcome without content, or a refusal with its code', () => {
        expect(decodeRoomViewingOutcome({ status: 'withdrawn' })).toEqual({ status: 'withdrawn' });
        for (const code of ['not-present-player', 'not-member', 'stale-choice', 'stale-subject']) {
            expect(decodeRoomViewingOutcome({ status: 'refused', code })).toEqual({ status: 'refused', code });
        }
        expect(() => decodeRoomViewingOutcome({ status: 'agreed', viewingId: 'viewing-1' })).toThrow();
        expect(() => decodeRoomViewingOutcome({ status: 'refused', code: 'other' })).toThrow();
    });
});
