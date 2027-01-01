import { expect, it } from 'vitest';

import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';

import { triviaGame } from '../../../apps/rallar-party/server/trivia-game.ts';
import { decodeTriviaView, receivedTriviaAction, triviaScope } from '../../../apps/rallar-party/trivia.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const room = { ...triviaScope, groupId: 'quiz' };
const destination = {
    room,
    lobby: { applicationId: 'game-night', workspaceId: 'default', groupId: 'evening' },
    activity: 'trivia',
    courtId: 'six',
    occurrence: 2,
    matchId: 'assigned',
    returnUrl: 'https://night.example/'
};
const eventRoom = {
    lobbyGroupId: 'evening',
    organizerPlaying: false,
    guestHosted: true as const,
    emptyReturnWindowMs: 30000,
    destination
};
const fixture = createGroupSnapshotFixture({ ...room, sessionIds: ['organizer', 'a', 'b', 'c', 'd', 'e', 'f'] });
const snapshot = {
    ...fixture,
    group: { ...fixture.group, expiresAtEpochMs: 200000, eventRoom },
    activeSessions: fixture.activeSessions.slice(1).map((session) => ({
        ...session,
        sessionId: 'seat-' + session.principalId,
        expiresAtEpochMs: 200000
    }))
};
const court = { snapshot, sessionId: 'seat-b', state: null, revision: 0, now: 35000 };
const start = { kind: 'start' };
const answer = { kind: 'answer', matchId: 'assigned', position: 1, letter: 'B' };

function playToEnd(turn: typeof court) {
    let state = triviaGame.compute(turn, start, 'random').right!;
    for (const position of [1, 2, 3, 4, 5]) {
        state = triviaGame.decode(encodeJsonWireValue(triviaGame.clock!.close(state, snapshot)), room);
        if (position < 5) {
            const advance = { kind: 'advance', matchId: 'assigned', position };
            state = triviaGame.compute({ ...turn, state, now: state.closes }, advance, null).right!;
        }
    }
    return state;
}

it.each([2, 3, 6])('lets any of %i arrived players start the quiz, and only they are in its result', (count) => {
    const arrived = { ...snapshot, activeSessions: snapshot.activeSessions.slice(0, count) };
    const state = playToEnd({ ...court, snapshot: arrived });
    expect(state.result!.standings.map((row) => row.principalId)).toEqual(['a', 'b', 'c', 'd', 'e', 'f'].slice(0, count));
});

it('waits for a second player before the quiz can start', () => {
    const alone = { ...court, snapshot: { ...snapshot, activeSessions: snapshot.activeSessions.slice(1, 2) } };
    expect(triviaGame.compute(alone, start, 'random').left).toMatch(/at least 2 players/i);
});

it('tells a latecomer that the quiz started and keeps them out of its answers, turns and result', () => {
    const arrived = { ...snapshot, activeSessions: snapshot.activeSessions.slice(0, 2) };
    const state = triviaGame.compute({ ...court, snapshot: arrived }, start, 'random').right!;
    const late = { ...court, state, sessionId: 'seat-c' };
    const view = decodeTriviaView(encodeJsonWireValue(triviaGame.view(late)));
    expect(view).toMatchObject({ waiting: true, missed: true, round: null });
    expect(receivedTriviaAction(view, start)).toBe(true);
    for (const action of [start, answer, { kind: 'advance', matchId: 'assigned', position: 1 }]) {
        expect(triviaGame.compute(late, action, 'random').left).toBeDefined();
    }
    const disconnected = { ...court, state, snapshot: { ...snapshot, activeSessions: snapshot.activeSessions.slice(0, 1) } };
    expect(triviaGame.view(disconnected)).not.toHaveProperty('missed');
    const played = triviaGame.compute({ ...court, state }, answer, null).right!;
    expect(triviaGame.clock!.close(played, snapshot)).toMatchObject({ closed: true, players: [{ principalId: 'a' }, { principalId: 'b' }] });
});

it('recovers the same private answer and question deadline', () => {
    const game = triviaGame.compute(court, start, 'random').right!;
    expect(game).toMatchObject({ matchId: 'assigned', started: 35000, closes: 55000 });
    const answered = triviaGame.compute({ ...court, state: game }, answer, null).right!;
    const state = triviaGame.decode(encodeJsonWireValue(answered), room);
    const recovered = { ...court, state, now: 54999 };
    expect(triviaGame.clock!.deadline(state)).toMatchObject({ due: 55000 });
    expect(triviaGame.view(recovered)).toMatchObject({ round: { answer: 'B', closes: 55000, reveal: null } });
    expect(triviaGame.compute(recovered, answer, null).left).toBeDefined();
    expect(triviaGame.publication!(recovered)).toBeNull();
    const other = triviaGame.view({ ...recovered, sessionId: 'seat-a' });
    expect(other).toMatchObject({ round: { answer: null } });
    expect(JSON.stringify(other)).not.toMatch(/sessionId|seat-b|correct|principalId|Mercury/);
});

it('rejects stale or foreign court authority before showing or accepting answers', () => {
    const state = triviaGame.compute(court, start, 'random').right!;
    for (const change of [{ occurrence: 3 }, { activity: 'hearts' }, { matchId: 'other' }, { room: { ...room, groupId: 'other' } }]) {
        const group = { ...snapshot.group, eventRoom: { ...eventRoom, destination: { ...destination, ...change } } };
        const stale = { ...court, snapshot: { ...snapshot, group }, state };
        expect(() => triviaGame.view(stale)).toThrow();
        expect(() => triviaGame.compute(stale, answer, null)).toThrow();
        expect(triviaGame.clock!.close(state, stale.snapshot)).toBeNull();
    }
    const expired = { ...court, state, now: 200000 };
    expect(triviaGame.compute(expired, answer, null).left).toBeDefined();
    expect(triviaGame.view(expired)).toMatchObject({ round: null });
});

it('commits one native standing per assigned seat, keeps ties, and ends without a rematch', () => {
    const game = triviaGame.compute(court, start, 'random').right!;
    let state = triviaGame.compute({ ...court, state: game }, answer, null).right!;
    for (const position of [1, 2, 3, 4, 5]) {
        state = triviaGame.decode(encodeJsonWireValue(triviaGame.clock!.close(state, snapshot)), room);
        if (position < 5) {
            const advance = { kind: 'advance', matchId: 'assigned', position };
            state = triviaGame.compute({ ...court, state, now: state.closes, sessionId: 'seat-c' }, advance, null).right!;
        }
    }
    expect(state.result).toMatchObject({
        roomRef: room,
        matchId: 'assigned',
        protocol: 'trivia',
        authority: { id: 'trivia', kind: 'server', epoch: 1 },
        trust: 'server-validated',
        finishedAtEpochMs: 135000
    });
    expect(state.result!.standings).toEqual(['b', 'a', 'c', 'd', 'e', 'f'].map((principalId) => ({
        principalId,
        participantId: 'seat-' + principalId,
        sessionIds: ['seat-' + principalId],
        rank: principalId === 'b' ? 1 : 2,
        tieGroup: principalId === 'b' ? 1 : 2,
        metrics: { points: Number(principalId === 'b') }
    })));
    expect(state.rematch).toBeNull();
    const turn = { ...court, state, now: state.closes };
    const view = decodeTriviaView(encodeJsonWireValue(triviaGame.view(turn)));
    expect(view.round).toMatchObject({ final: true, canRematch: false });
    expect(JSON.stringify(view)).not.toMatch(/principalId|sessionId|seat-/);
    expect(triviaGame.compute(turn, { kind: 'ready', matchId: 'assigned', position: 5 }, null).left).toBeDefined();
    expect(triviaGame.compute(turn, start, 'new').left).toBeDefined();
});

it('keeps a replaced player out and fails closed on a damaged court save', () => {
    const state = triviaGame.compute(court, start, 'random').right!;
    const activeSessions = snapshot.activeSessions.map((session) => session.sessionId === 'seat-b' ? { ...session, principalId: 'stranger' } : session);
    const members = snapshot.members.map((member) => member.principalId === 'b' ? { ...member, principalId: 'stranger' } : member);
    const replaced = { ...court, snapshot: { ...snapshot, members, activeSessions }, state };
    expect(triviaGame.view(replaced)).toMatchObject({ round: null });
    expect(triviaGame.compute(replaced, answer, null).left).toBeDefined();
    const players = state.players.map((player) => ({ ...player, principalId: 'duplicate' }));
    for (const change of [{ players }, { players: state.players.slice(1) }, { courtOccurrence: 0 }]) {
        expect(() => triviaGame.decode(encodeJsonWireValue({ ...state, ...change }), room)).toThrow();
    }
});
