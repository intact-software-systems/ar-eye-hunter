import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';

import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';

import { heartsGame } from '../../../apps/rallar-cards/server/hearts-game.ts';
import { renderPublicHearts } from '../../../apps/rallar-cards/src/hearts-room.tsx';
import { scope } from '../../../apps/rallar-cards/src/hearts/hearts-view.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const sessionIds = ['anna', 'ben', 'cal', 'don'];
const snapshot = createGroupSnapshotFixture({ ...scope, groupId: 'room', sessionIds });
const start = { snapshot, sessionId: 'anna', revision: 0, state: null, now: 1000 };
const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const order = ranks.flatMap((rank) => ['♣', '♦', '♠', '♥'].map((suit) => suit + rank));
const deal = { kind: 'deal', match: '', number: 0 };

it('withholds passes and hands on replacement, stale scope and spectator reads', () => {
    const state = heartsGame.compute(start, deal, { id: 'game', order }).right!;
    const action = { kind: 'pass', match: 'game', number: 1, cards: ['♣2', '♣3', '♣4'] };
    const first = heartsGame.compute({ ...start, state }, action, null).right!;
    const saved = heartsGame.decode(encodeJsonWireValue(first), snapshot.group);
    expect(() => heartsGame.decode(encodeJsonWireValue(first), { ...snapshot.group, groupId: 'other' })).toThrow();
    const turn = { ...start, state: saved };
    expect(heartsGame.view(turn)).toMatchObject({ hand: { pass: action.cards } });
    expect(JSON.stringify(heartsGame.view({ ...turn, sessionId: 'ben' }))).not.toMatch(/♣/);
    expect(heartsGame.compute(turn, action, null).left).toBeDefined();
    for (const change of [{ role: 'spectator' as const }, { updated: { ...snapshot.members[0].updated, requestId: 'replaced' } }]) {
        const modified = { ...snapshot, members: [{ ...snapshot.members[0], ...change }, ...snapshot.members.slice(1)] };
        expect(heartsGame.view({ ...turn, snapshot: modified })).toMatchObject({ hand: null, seat: null, match: '', online: 3 });
        expect(heartsGame.compute({ ...turn, snapshot: modified }, action, null).left).toBeDefined();
    }
    const anotherRoom = { ...snapshot, members: snapshot.members.map((member) => ({ ...member, groupId: 'another-room' })) };
    expect(heartsGame.view({ ...turn, snapshot: anotherRoom })).toMatchObject({ hand: null, seat: null });
});

it('commits one moon result, preserves the finish on rematch and requires four matching consents', () => {
    let state = finishMoon(snapshot, 'game');
    expect(state.results).toHaveLength(1);
    expect(state.results[0]).toMatchObject({
        trust: 'server-validated',
        finishedAtEpochMs: 2051,
        standings: [
            { rank: 1, metrics: { points: 0 } },
            { rank: 2, metrics: { points: 101 } },
            { rank: 3, metrics: { points: 102 } },
            { rank: 4, metrics: { points: 103 } }
        ]
    });
    const result = state.results[0];
    const turn = { ...start, state, now: 3000 };
    expect(heartsGame.publication!(turn)).toBeNull();
    const next = { kind: 'deal', match: 'game', number: 4 };
    expect(heartsGame.compute(turn, next, { id: 'another', order }).left).toBeDefined();
    for (const sessionId of sessionIds) {
        state = heartsGame.compute({ ...turn, state, sessionId }, { kind: 'vote', match: 'game', number: 4 }, null).right!;
    }
    expect(heartsGame.compute({ ...turn, state }, next, { id: 'another', order }).right).toMatchObject({
        id: 'another',
        number: 1,
        results: [result],
        scores: [0, 0, 0, 0],
        moves: [],
        rematch: null
    });
});

it('records a no-winner interruption for the first required guest lease to end', () => {
    const room = {
        ...snapshot,
        group: { ...snapshot.group, expiresAtEpochMs: 5000 },
        members: snapshot.members.map((member, index) => ({ ...member, guestLease: { admittedAtEpochMs: 0, expiresAtEpochMs: 4000 + index } }))
    };
    const state = heartsGame.compute({ ...start, snapshot: room }, deal, { id: 'game', order }).right!;
    expect(state).toMatchObject({ interruptAtEpochMs: 4000, results: [] });
    const expired = { ...start, state, snapshot: room, now: 4000 };
    expect(heartsGame.publication!(expired)).toBeNull();
    expect(heartsGame.view(expired)).toMatchObject({ hand: null, winner: null, interrupted: true });
    expect(heartsGame.compute(expired, { kind: 'pass', match: 'game', number: 1, cards: ['♣2', '♣3', '♣4'] }, null).left).toBeDefined();
});

it('uses the assigned match, permits a player to deal and requires a new allocation after completion', () => {
    const destination = {
        lobby: { applicationId: 'rallar-table', workspaceId: 'default', groupId: 'night' },
        room: { ...scope, groupId: 'room' },
        courtId: 'table',
        occurrence: 3,
        matchId: 'assigned',
        activity: 'hearts',
        returnUrl: 'http://127.0.0.1:5281/'
    };
    const eventRoom = { lobbyGroupId: 'night', organizerPlaying: false, emptyReturnWindowMs: 900000, destination };
    const court = { ...snapshot, group: { ...snapshot.group, eventRoom } };
    const turn = { ...start, snapshot: court, sessionId: 'ben' };
    const first = heartsGame.compute(turn, deal, { id: 'ignored', order }).right!;
    expect(first).toMatchObject({ id: 'assigned' });
    expect(heartsGame.publication!({ ...turn, state: first })).toBeNull();
    expect(heartsGame.view({ ...turn, state: first })).toMatchObject({ event: true, hand: { cards: expect.any(Array) } });
    const state = finishMoon(court, 'assigned');
    const saved = heartsGame.decode(encodeJsonWireValue(state), court.group);
    expect(saved.results).toMatchObject([{ matchId: 'assigned', roomRef: destination.room, finishedAtEpochMs: 2051 }]);
    expect(saved.rematch).toBeNull();
    for (const kind of ['vote', 'deal']) {
        expect(heartsGame.compute({ ...turn, state: saved }, { kind, match: 'assigned', number: 4 }, { id: 'new', order }).left).toBeDefined();
    }
    const rotated = { ...court, group: { ...court.group, eventRoom: { ...eventRoom, destination: { ...destination, matchId: 'rotated' } } } };
    expect(() => heartsGame.view({ ...turn, snapshot: rotated, state: first })).toThrow();
});

function finishMoon(room: typeof snapshot, match: string) {
    const initial = heartsGame.compute({ ...start, snapshot: room }, deal, { id: 'game', order }).right!;
    let state = { ...initial, number: 4, scores: [0, 75, 76, 77] as readonly number[] };
    for (const [index, card] of order.entries()) {
        const actor = { ...start, snapshot: room, state, sessionId: sessionIds[index % 4], now: 2000 + index };
        const next = heartsGame.compute(actor, { kind: 'play', match, number: 4, cards: [card] }, null);
        expect(next.left).toBeUndefined();
        state = heartsGame.decode(encodeJsonWireValue(next.right), room.group);
    }
    return state;
}

it('separates private roster and match identity from anonymous public tricks and scores', () => {
    const publicRead = { ...start, sessionId: '' };
    expect(heartsGame.publication!(publicRead)).toBeNull();
    const dealt = heartsGame.compute(start, deal, { id: 'private-match', order }).right!;
    const pass = { kind: 'pass', match: dealt.id, number: 1, cards: ['♣2', '♣3', '♣4'] };
    const state = heartsGame.compute({ ...start, state: dealt }, pass, null).right!;
    const expected = {
        matchId: 'private-match',
        started: 1000,
        sessionIds,
        view: { trick: [], penalties: [0, 0, 0, 0], scores: [0, 0, 0, 0] }
    };
    expect(heartsGame.publication!({ ...publicRead, state })).toStrictEqual(expected);
    const play = { kind: 'play', match: dealt.id, number: 4, cards: ['♣2'] };
    const played = heartsGame.compute({ ...start, state: { ...dealt, number: 4 } }, play, null).right!;
    expect(heartsGame.publication!({ ...start, state: played })?.view).toStrictEqual({
        ...expected.view,
        trick: [{ seat: 0, card: '♣2' }]
    });
});

it('renders anonymous scores and card faces without offering a player action', () => {
    const view = { trick: [{ seat: 0, card: '♣2' }], penalties: [1, 0, 0, 0], scores: [17, 3, 0, 1] };
    const table = renderToStaticMarkup(renderPublicHearts(view));
    expect(table).toContain('South played 2 of clubs');
    expect(table).toContain('1 / 17');
    expect(table).not.toContain('<button');
    expect(renderToStaticMarkup(renderPublicHearts({ ...view, hand: [] }))).toContain('unavailable');
});
