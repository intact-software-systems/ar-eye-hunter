import { expect, it } from 'vitest';

import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';

import { checkersCourt } from '../../../apps/rallar-table/server/checkers-court.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const room = { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'board' };
const destination = {
    lobby: { applicationId: 'rallar-game-night', workspaceId: 'default', groupId: 'night' },
    room,
    courtId: 'one',
    occurrence: 1,
    matchId: 'assigned',
    activity: 'checkers',
    returnUrl: 'https://night.example/'
};
const eventRoom = { guestHosted: true as const, lobbyGroupId: 'night', organizerPlaying: false, emptyReturnWindowMs: 900000, destination };
const base = createGroupSnapshotFixture({ ...room, sessionIds: ['red', 'white'] });
const snapshot = {
    ...base,
    group: { ...base.group, eventRoom },
    members: base.members.map((member) => ({ ...member, guestLease: { admittedAtEpochMs: 1, expiresAtEpochMs: 30000, courtSessionId: member.principalId } }))
};
const start = { snapshot, sessionId: 'red', state: null, now: 100, revision: 0 };
const opening = { path: ['a3', 'b4'] };

it('plays the assigned match from legal moves, restores each save and produces one native finish', () => {
    const game =
        'a3-b4 h6-g5 b4-c5 b6-d4 e3-c5 d6-b4 c3-a5 a7-b6 b2-c3 f6-e5 c3-b4 b8-a7 c1-b2 b6-c5 b4-d6-b8 g7-f6 g3-h4 d8-c7 b8-d6-f4-h6 a7-b6 a5-c7 f6-g5 h4-f6-d8 f8-e7 d8-f6 h8-g7 h6-f8';
    let state = null;
    for (const [revision, move] of game.split(' ').entries()) {
        const sessionId = revision % 2 ? 'white' : 'red';
        const next = checkersCourt.compute({ ...start, state, revision, sessionId, now: 100 + revision }, { path: move.split('-') }, null);
        expect(next.left).toBeUndefined();
        state = checkersCourt.decode(encodeJsonWireValue(next.right), room);
    }
    expect(state?.results).toMatchObject([{
        matchId: 'assigned',
        roomRef: room,
        trust: 'server-validated',
        startedAtEpochMs: 100,
        finishedAtEpochMs: 126,
        standings: [{ rank: 1, principalId: 'red' }, { rank: 2, principalId: 'white' }]
    }]);
    expect(checkersCourt.compute({ ...start, state, revision: 27 }, { resign: true }, null).left).toBeDefined();
    expect(() => checkersCourt.decode(encodeJsonWireValue({ ...state, results: [] }), room)).toThrow();
});

it('rejects a forged result, a wrong player, a changed seat, and a rotated assignment', () => {
    expect(checkersCourt.compute(start, { ...opening, winner: 0 }, null).left).toBeDefined();
    expect(checkersCourt.compute({ ...start, sessionId: 'white' }, opening, null).left).toBeDefined();
    const state = checkersCourt.compute(start, opening, null).right!;
    expect(state.results).toEqual([]);
    const turn = { ...start, state, revision: 1, sessionId: 'white' };
    const replaced = snapshot.members.map((member) => ({ ...member, updated: { ...member.updated, requestId: 'other' } }));
    expect(checkersCourt.compute({ ...turn, snapshot: { ...snapshot, members: replaced } }, { resign: true }, null).left).toBeDefined();
    const group = { ...snapshot.group, eventRoom: { ...eventRoom, destination: { ...destination, matchId: 'other' } } };
    expect(() => checkersCourt.view({ ...turn, snapshot: { ...snapshot, group } })).toThrow();
    const ended = checkersCourt.compute(turn, { resign: true }, null).right!;
    expect(checkersCourt.view({ ...turn, state: ended, revision: 2 })).toMatchObject({ position: { result: { winner: 0, reason: 'Resignation' } } });
});

it('keeps a threefold repetition tied in the native standings', () => {
    const moves =
        'g3-f4 d6-e5 f4-d6 e7-c5 e3-f4 f6-g5 d2-e3 c7-d6 e1-d2 g5-h4 a3-b4 c5-a3 f4-g5 h6-f4 e3-g5 b8-c7 c3-b4 d6-c5 b4-d6-b8 d8-c7 b8-d6 g7-h6 d6-c5 b6-d4 d2-e3 h6-f4-d2 c1-e3-c5 a3-c1 a1-b2 c1-a3 f2-e3 f8-g7 c5-d6 g7-h6 e3-f4 a3-b4 f4-e5 h4-g3 h2-f4 b4-a3 f4-g5 h6-f4 g1-h2 f4-g3 h2-f4 h8-g7 d6-e7 g7-f6 e5-g7 a3-b2 e7-f8 b2-a1 f4-g5 a7-b6 f8-e7 a1-b2 g5-h6 b2-a1 e7-f8 a1-b2 f8-e7 b2-a3 e7-f8 a3-b2 f8-e7';
    let state = null;
    for (const [revision, move] of moves.split(' ').entries()) {
        const sessionId = revision % 2 ? 'white' : 'red';
        const next = checkersCourt.compute({ ...start, state, revision, sessionId, now: 100 + revision }, { path: move.split('-') }, null);
        expect(next.left).toBeUndefined();
        state = next.right!;
    }
    expect(state?.results).toMatchObject([{
        summary: { winner: 'draw' },
        standings: [{ rank: 1, tieGroup: 1 }, { rank: 1, tieGroup: 1 }]
    }]);
});
