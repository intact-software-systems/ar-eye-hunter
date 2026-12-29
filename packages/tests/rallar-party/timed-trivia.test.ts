import { expect, it } from 'vitest';

import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';

import { triviaGame } from '../../../apps/rallar-party/server/trivia-game.ts';
import { closeQuestion, decodeTriviaState } from '../../../apps/rallar-party/server/trivia-state.ts';
import { triviaScope } from '../../../apps/rallar-party/trivia.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const room = createGroupSnapshotFixture({ ...triviaScope, groupId: 'friends', sessionIds: ['host', 'bob', 'c', 'd', 'e', 'f'] });
const snapshot = { ...room, activeSessions: room.activeSessions.map((session) => ({ ...session, expiresAtEpochMs: 200000 })) };
const lobby = { snapshot, sessionId: 'host', state: null, now: 100, revision: 0 };

it('accepts once in the half-open window and returns only the current player’s choice', () => {
    expect(triviaGame.compute({ ...lobby, sessionId: 'bob' }, { kind: 'start' }, 'match').left).toBeDefined();
    const state = triviaGame.compute(lobby, { kind: 'start' }, 'match').right!;
    const turn = { ...lobby, state };
    const answer = { kind: 'answer', matchId: 'match', position: 1, letter: 'B' };
    for (const now of [99, 20100, 20101]) {
        expect(triviaGame.compute({ ...turn, now }, answer, null).left).toBeDefined();
    }
    for (const invalid of [{ letter: 'E' }, { position: 2 }, { matchId: 'old' }, { now: 99 }]) {
        expect(triviaGame.compute(turn, encodeJsonWireValue({ ...answer, ...invalid }), null).left).toBeDefined();
    }
    const accepted = triviaGame.compute(turn, answer, null).right!;
    const recovered = { ...turn, state: decodeTriviaState(encodeJsonWireValue(accepted), snapshot.group) };
    expect(triviaGame.compute(recovered, { ...answer, letter: 'A' }, null).left).toBeDefined();
    expect(triviaGame.view(recovered)).toMatchObject({ round: { answer: 'B', closes: 20100, reveal: null } });
    expect(triviaGame.view({ ...recovered, sessionId: 'bob' })).toMatchObject({ round: { answer: null, standings: [], reveal: null } });
    expect(JSON.stringify(triviaGame.view(recovered))).not.toContain('Mercury');
});

it('scores committed answers exactly once after recovery and requires every new rematch consent', () => {
    let state = triviaGame.compute(lobby, { kind: 'start' }, 'match').right!;
    for (const position of [1, 2, 3, 4, 5]) {
        const occurrence = { matchId: 'match', position };
        const turn = { ...lobby, state, now: state.closes - 1 };
        for (const sessionId of ['host', 'bob']) {
            state = triviaGame.compute({ ...turn, state, sessionId }, { ...occurrence, kind: 'answer', letter: 'B' }, null).right!;
        }
        const closed = closeQuestion(state);
        state = decodeTriviaState(encodeJsonWireValue(closed), snapshot.group);
        expect(state).toEqual(closed);
        if (position !== 5) {
            const advance = { ...occurrence, kind: 'advance' };
            expect(triviaGame.compute({ ...turn, state, sessionId: 'bob' }, advance, null).left).toBeDefined();
            state = triviaGame.compute({ ...turn, state, now: state.closes }, advance, null).right!;
        }
    }
    expect(state.result).toMatchObject({ trust: 'server-validated', finishedAtEpochMs: 100100 });
    expect(state.standings.map((row) => row.points)).toEqual([2, 2, 0, 0, 0, 0]);
    for (const session of snapshot.activeSessions) {
        const turn = { ...lobby, state, now: 100101 };
        expect(triviaGame.view(turn)).toMatchObject({ round: { canRematch: false } });
        expect(triviaGame.compute(turn, { kind: 'start' }, 'next').left).toBeDefined();
        state = triviaGame.compute({ ...turn, sessionId: session.sessionId }, { kind: 'ready', matchId: 'match', position: 5 }, null).right!;
    }
    expect(triviaGame.view({ ...lobby, state, now: 100102 })).toMatchObject({ round: { canRematch: true } });
    expect(triviaGame.compute({ ...lobby, state, now: 100102 }, { kind: 'start' }, 'next').right).toMatchObject({
        matchId: 'next',
        position: 1,
        rematch: null,
        result: null
    });
});

it('rejects a stored quiz under another room and before accepting a tampered alias', () => {
    const state = triviaGame.compute(lobby, { kind: 'start' }, 'match').right!;
    const roomRef = { ...triviaScope, groupId: 'friends' };
    expect(() => triviaGame.decode(encodeJsonWireValue(state), { ...roomRef, groupId: 'foreign' })).toThrow();
    const players = state.players.map((player, index) => index === 0 ? { ...player, alias: 'raw-id' } : player);
    expect(() => triviaGame.decode(encodeJsonWireValue({ ...state, players }), roomRef)).toThrow();
});

it('binds answers to admitted seats and host advances to one live occurrence', () => {
    const state = triviaGame.compute(lobby, { kind: 'start' }, 'match').right!;
    const occurrence = { matchId: state.matchId, position: 1 };
    const answer = { ...occurrence, kind: 'answer', letter: 'B' };
    const advance = { ...occurrence, kind: 'advance' };
    const sessions = snapshot.activeSessions;
    const replacement = { ...sessions[1], sessionId: 'new' };
    const absent = { ...snapshot, activeSessions: [replacement, ...sessions.slice(2)] };
    for (const sessionId of ['new', 'bob', 'host']) {
        expect(triviaGame.compute({ ...lobby, state, snapshot: absent, sessionId }, answer, null).left).toBeDefined();
    }
    const observer = {
        ...snapshot,
        members: snapshot.members.map((row) => row.principalId === sessions[1].principalId ? { ...row, role: 'spectator' as const } : row)
    };
    expect(triviaGame.compute({ ...lobby, state, snapshot: observer, sessionId: 'bob' }, answer, null).left).toBeDefined();
    const turn = { ...lobby, state: closeQuestion(state), now: state.closes };
    const expired = { ...snapshot, group: { ...snapshot.group, expiresAtEpochMs: turn.now } };
    for (const snapshot of [absent, expired]) {
        expect(triviaGame.compute({ ...turn, snapshot }, advance, null).left).toBeDefined();
    }
    const next = triviaGame.compute(turn, advance, null).right!;
    expect(next.position).toBe(2);
    expect(triviaGame.compute({ ...turn, state: next }, advance, null).left).toBeDefined();
});
