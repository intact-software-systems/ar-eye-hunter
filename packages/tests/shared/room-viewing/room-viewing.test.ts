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

function agreedBy(...agreedPrincipalIds: string[]) {
    return { roomRef, viewingId: 'viewing-1', agreedPrincipalIds };
}

describe('whether a room viewing is open', () => {
    it.each(
        [
            ['nobody agreed', createRoom(['ada', 'ben']), null, 0, 2, false],
            ['one of two agreed', createRoom(['ada', 'ben']), agreedBy('ada'), 1, 2, false],
            ['both agreed', createRoom(['ada', 'ben']), agreedBy('ada', 'ben'), 2, 2, true],
            ['a newcomer has not agreed', createRoom(['ada', 'ben', 'cy']), agreedBy('ada', 'ben'), 2, 3, false],
            ['the one who has not agreed is away', createRoom(['ada'], { away: ['ben'] }), agreedBy('ada'), 1, 1, true],
            ['only a spectator has not agreed', createRoom(['ada'], { spectators: ['eve'] }), agreedBy('ada'), 1, 1, true],
            ['everybody who agreed is away', createRoom([], { away: ['ada'] }), agreedBy('ada'), 0, 0, false]
        ] as const
    )('when %s', (_name, snapshot, record, agreedCount, playerCount, open) => {
        expect(computeRoomViewing({ snapshot, record, nowEpochMs })).toEqual({ agreedCount, playerCount, open });
    });
});

describe('what a member may know', () => {
    const read = (snapshot: GroupSnapshot, principalId: string, record = agreedBy('ada', 'ben')) =>
        computeMemberRoomViewing({ snapshot, record, nowEpochMs }, { roomRef, principalId, sessionId: principalId });

    it('gives the id to a present player while the viewing is open, and to nobody else', () => {
        const room = createRoom(['ada', 'ben'], { away: ['cy'], spectators: ['eve'] });
        expect(read(room, 'ada')).toEqual({ agreed: true, agreedCount: 2, playerCount: 2, open: true, viewingId: 'viewing-1' });
        expect(read(room, 'eve')).toEqual({ agreed: false, agreedCount: 2, playerCount: 2, open: true, viewingId: null });
        expect(read(room, 'cy').viewingId).toBeNull();
        expect(read(room, 'ada', agreedBy('ada'))).toEqual({ agreed: true, agreedCount: 1, playerCount: 2, open: false, viewingId: null });
    });

    it('does not give the id to a player through the session of somebody else', () => {
        const player = { roomRef, principalId: 'ada', sessionId: 'ben' };
        expect(computeMemberRoomViewing({ snapshot: createRoom(['ada', 'ben']), record: agreedBy('ada', 'ben'), nowEpochMs }, player).viewingId).toBeNull();
    });
});

describe('room viewing wire contracts', () => {
    const view = { agreed: true, agreedCount: 2, playerCount: 2, open: true, viewingId: 'viewing-1' };

    it('accepts an open and a stopped viewing', () => {
        const stopped = { agreed: false, agreedCount: 1, playerCount: 2, open: false, viewingId: null };
        expect(decodeMemberRoomViewing(view)).toEqual(view);
        expect(decodeMemberRoomViewing(stopped)).toEqual(stopped);
    });

    it.each([
        { ...view, agreedCount: 1 },
        { ...view, open: false },
        { ...view, agreedCount: 3, playerCount: 2, open: false, viewingId: null },
        { ...view, agreedCount: 0, playerCount: 0, viewingId: null },
        { ...view, viewingId: '' },
        { ...view, agreed: 'yes' },
        { ...view, players: ['ada', 'ben'] }
    ])('refuses the view %j', (value) => {
        expect(() => decodeMemberRoomViewing(value)).toThrow(TypeError);
    });

    it('accepts only the two changes, and no player named by the caller', () => {
        expect(decodeRoomViewingChange({ action: 'agree' })).toEqual({ action: 'agree' });
        expect(() => decodeRoomViewingChange({ action: 'open' })).toThrow();
        expect(() => decodeRoomViewingChange({ action: 'agree', principalId: 'ben' })).toThrow();
    });

    it('accepts an outcome without content, or a refusal with its code', () => {
        expect(decodeRoomViewingOutcome({ status: 'withdrawn' })).toEqual({ status: 'withdrawn' });
        expect(decodeRoomViewingOutcome({ status: 'refused', code: 'not-present-player' })).toEqual({ status: 'refused', code: 'not-present-player' });
        expect(() => decodeRoomViewingOutcome({ status: 'agreed', viewingId: 'viewing-1' })).toThrow();
        expect(() => decodeRoomViewingOutcome({ status: 'refused', code: 'other' })).toThrow();
    });
});
