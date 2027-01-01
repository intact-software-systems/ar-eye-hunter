import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';

import { triviaGame } from '../../../apps/rallar-party/server/trivia-game.ts';
import { closeQuestion, decodeTriviaState } from '../../../apps/rallar-party/server/trivia-state.ts';
import { renderPublicTrivia } from '../../../apps/rallar-party/src/trivia-round.tsx';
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

function finishMatch() {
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
    return state;
}

it('accepts a late seat into the next game only with fresh consent and without exposing the previous game', () => {
    const state = finishMatch();
    const activeSessions = snapshot.activeSessions.map((row) => row.sessionId === 'f' ? { ...row, sessionId: 'late' } : row);
    const turn = { ...lobby, snapshot: { ...snapshot, activeSessions }, state, now: state.closes };
    const occurrence = { matchId: state.matchId, position: state.position };
    const invitation = { host: false, roster: [], waiting: true, round: null, invitation: { ...occurrence, ready: false, canRematch: false } };
    const late = { ...turn, sessionId: 'late' };
    expect(triviaGame.view(late)).toEqual(invitation);
    for (const { sessionId } of activeSessions.slice(0, 5)) {
        turn.state = triviaGame.compute({ ...turn, sessionId }, { kind: 'ready', ...occurrence }, null).right!;
    }
    expect(triviaGame.compute(turn, { kind: 'start' }, 'next').left).toBeDefined();
    const ready = triviaGame.compute({ ...turn, sessionId: 'late' }, { kind: 'ready', ...occurrence }, null).right!;
    turn.state = decodeTriviaState(encodeJsonWireValue(ready), snapshot.group);
    expect(triviaGame.view({ ...turn, sessionId: 'late' })).toEqual({ ...invitation, invitation: { ...occurrence, ready: true, canRematch: false } });
    const members = snapshot.members.map((row) =>
        row.principalId === activeSessions[5].principalId ? { ...row, updated: { ...row.updated, atEpochMs: turn.now } } : row
    );
    const renewed = { ...turn, snapshot: { ...turn.snapshot, members } };
    expect(triviaGame.compute(renewed, { kind: 'start' }, 'next').left).toBeDefined();
    expect(triviaGame.view({ ...renewed, sessionId: 'late' })).toEqual(invitation);
    const next = triviaGame.compute(turn, { kind: 'start' }, 'next').right!;
    expect(next.players.map((row) => row.sessionId)).toEqual(['bob', 'c', 'd', 'e', 'host', 'late']);
    expect(triviaGame.view({ ...late, state: next })).toMatchObject({ round: { matchId: 'next', answer: null } });
});

it('scores committed answers exactly once after recovery and requires every new rematch consent', () => {
    let state = finishMatch();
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

function presentOnly(...sessionIds: readonly string[]) {
    return { ...snapshot, activeSessions: snapshot.activeSessions.filter((session) => sessionIds.includes(session.sessionId)) };
}

it('lets any present player start, advance and rematch while the host is away, and only then', () => {
    const away = { ...lobby, snapshot: presentOnly('bob', 'c'), sessionId: 'bob' };
    expect(triviaGame.view({ ...lobby, sessionId: 'bob' })).toMatchObject({ host: false });
    expect(triviaGame.view(away)).toMatchObject({ host: true, round: null });
    let state = triviaGame.compute(away, { kind: 'start' }, 'match').right!;
    for (const position of [1, 2, 3, 4]) {
        state = closeQuestion(state);
        const turn = { ...away, state, sessionId: 'c', now: state.closes };
        expect(triviaGame.view(turn)).toMatchObject({ host: true, round: { position } });
        state = triviaGame.compute(turn, { kind: 'advance', matchId: 'match', position }, null).right!;
    }
    state = closeQuestion(state);
    const finished = { ...away, now: state.closes };
    for (const sessionId of ['bob', 'c']) {
        state = triviaGame.compute({ ...finished, state, sessionId }, { kind: 'ready', matchId: 'match', position: 5 }, null).right!;
    }
    expect(triviaGame.view({ ...finished, state })).toMatchObject({ host: true, round: { canRematch: true } });
    expect(triviaGame.compute({ ...finished, state }, { kind: 'start' }, 'next').right).toMatchObject({ matchId: 'next' });
});

it('returns control to a playing host, but never waits for a host who missed the start', () => {
    const played = closeQuestion(triviaGame.compute(lobby, { kind: 'start' }, 'match').right!);
    const returned = { ...lobby, state: played, sessionId: 'bob', now: played.closes };
    const advance = { kind: 'advance', matchId: 'match', position: 1 };
    expect(triviaGame.view({ ...returned, snapshot: presentOnly('bob', 'c') })).toMatchObject({ host: true });
    expect(triviaGame.view(returned)).toMatchObject({ host: false });
    expect(triviaGame.compute(returned, advance, null).left).toBeDefined();

    const away = { ...lobby, snapshot: presentOnly('bob', 'c'), sessionId: 'bob' };
    const missed = closeQuestion(triviaGame.compute(away, { kind: 'start' }, 'match').right!);
    const late = { ...returned, state: missed };
    expect(triviaGame.view({ ...late, sessionId: 'host' })).toEqual({ host: false, roster: [], waiting: true, round: null });
    expect(triviaGame.compute({ ...late, sessionId: 'host' }, advance, null).left).toBeDefined();
    expect(triviaGame.compute(late, advance, null).right).toMatchObject({ position: 2 });
});

it('gives newcomers a fresh lobby when everyone from an unfinished game has gone', () => {
    const game = triviaGame.compute({ ...lobby, snapshot: presentOnly('host', 'bob') }, { kind: 'start' }, 'old').right!;
    const newcomers = { ...lobby, snapshot: presentOnly('c', 'd'), sessionId: 'c', now: game.closes };
    expect(triviaGame.view({ ...newcomers, state: game })).toMatchObject({ waiting: true });
    const state = closeQuestion(game);
    expect(triviaGame.compute({ ...newcomers, state }, { kind: 'advance', matchId: 'old', position: 1 }, null).left).toBeDefined();
    expect(triviaGame.view({ ...newcomers, state })).toEqual({ host: true, roster: ['Atlas', 'Comet'], round: null });
    expect(triviaGame.compute({ ...newcomers, state }, { kind: 'start' }, 'new').right).toMatchObject({ matchId: 'new', position: 1 });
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

it('keeps the entire round private from late seats and removed players even during reveal', () => {
    const early = { ...snapshot, activeSessions: snapshot.activeSessions.slice(0, 2) };
    const game = triviaGame.compute({ ...lobby, snapshot: early }, { kind: 'start' }, 'early').right!;
    const late = snapshot.activeSessions[2].sessionId;
    for (const state of [game, closeQuestion(game)]) {
        for (
            const turn of [{ snapshot, sessionId: late }, { snapshot: { ...snapshot, activeSessions: snapshot.activeSessions.slice(1) }, sessionId: 'host' }]
        ) {
            const view = triviaGame.view({ ...lobby, ...turn, state });
            expect(view).toMatchObject({ round: null, waiting: true });
            expect(JSON.stringify(view)).not.toMatch(/matchId|position|reveal|answer|standings|closes|prompt|choices|correct|explanation/);
        }
    }
});

it('keeps the final standings on the watching screen after every player has left', () => {
    const final = finishMatch();
    const watching = presentOnly('f');
    const members = watching.members.map((row) => row.principalId === watching.activeSessions[0].principalId ? { ...row, role: 'spectator' as const } : row);
    const view = triviaGame.view({ ...lobby, snapshot: { ...watching, members }, state: final, sessionId: 'f', now: final.closes });
    expect(view).toMatchObject({ host: false, round: null, screen: { position: 5, standings: final.standings } });
});

it('projects only public question fields to the invited screen and denies every spectator action', () => {
    const members = snapshot.members.map((row) =>
        row.principalId === snapshot.activeSessions[5].principalId
            ? { ...row, role: 'spectator' as const }
            : row
    );
    const room = { ...snapshot, members };
    const state = triviaGame.compute({ ...lobby, snapshot: room }, { kind: 'start' }, 'private').right!;
    const tv = { ...lobby, snapshot: room, state, sessionId: 'f' };
    expect(state.players).toHaveLength(5);
    const view = triviaGame.view(tv);
    expect(view).toMatchObject({ screen: { position: 1, reveal: null, standings: [] }, round: null, host: false });
    expect(JSON.stringify(view)).not.toMatch(/matchId|answer|alias|ready|correct|explanation|sessionId/);
    const closed = closeQuestion(state);
    expect(triviaGame.view({ ...tv, state: closed })).toMatchObject({ screen: { reveal: { correct: 'B' }, standings: closed.standings } });
    for (const action of [{ kind: 'answer', letter: 'A' }, { kind: 'advance' }, { kind: 'ready' }]) {
        expect(
            triviaGame.compute(
                { ...tv, state: action.kind === 'advance' ? closed : state },
                encodeJsonWireValue({ ...action, matchId: 'private', position: 1 }),
                null
            ).left
        ).toBeDefined();
    }
});

it('publishes the current question only and releases its solution only on authoritative close', () => {
    const publicRead = { ...lobby, sessionId: '' };
    expect(triviaGame.publication!(publicRead)).toBeNull();
    const game = triviaGame.compute(lobby, { kind: 'start' }, 'private-match').right!;
    const answer = { kind: 'answer', matchId: game.matchId, position: 1, letter: 'D' };
    const state = triviaGame.compute({ ...lobby, state: game }, answer, null).right!;
    const view = {
        position: 1,
        question: {
            prompt: 'Which aquarium resident needs three hearts to keep its blood moving?',
            choices: { A: 'Seahorse', B: 'Octopus', C: 'Clownfish', D: 'Sea turtle' }
        },
        reveal: null
    };
    const turn = { ...publicRead, state, now: state.closes };
    expect(triviaGame.publication!(turn)).toStrictEqual({
        matchId: 'private-match',
        started: 100,
        sessionIds: ['bob', 'c', 'd', 'e', 'f', 'host'],
        view
    });
    expect(triviaGame.publication!({ ...turn, state: closeQuestion(state) })?.view).toStrictEqual({
        ...view,
        reveal: {
            correct: 'B',
            explanation: 'Two octopus hearts pump blood to the gills. The third sends it around the body.'
        }
    });
    expect(triviaGame.publication!({ ...turn, state: finishMatch(), now: 100100 })).toBeNull();
});

it('shows the public solution without offering answers or displaying a scoreboard', () => {
    const view = { position: 2, question: { prompt: 'Pick one', choices: { A: 'One', B: 'Two', C: 'Three', D: 'Four' } }, reveal: null };
    const open = renderToStaticMarkup(renderPublicTrivia(view));
    expect(open).toContain('Pick one');
    expect(open).not.toMatch(/<input|<button|Standings|Correct answer/);
    const closed = renderToStaticMarkup(renderPublicTrivia({ ...view, reveal: { correct: 'A', explanation: 'Only one' } }));
    expect(closed).toContain('Correct answer · A One');
    expect(closed).not.toMatch(/<input|<button|Standings/);
    expect(renderToStaticMarkup(renderPublicTrivia({ ...view, standings: [] }))).toContain('unavailable');
});
