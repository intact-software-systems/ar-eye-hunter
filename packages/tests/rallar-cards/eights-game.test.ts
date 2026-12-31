import { expect, it } from 'vitest';

import { encodeJsonWireValue } from '@shared-server/rallar-system/protocol/json-wire-identity.ts';
import { requireRecord } from '@shared/api/exact-object-decoding.ts';

import { eightsGame } from '../../../apps/rallar-cards/server/eights-game.ts';
import { computeEightsTurn } from '../../../apps/rallar-cards/src/eights/eights-rules.ts';
import { decodeEightsView } from '../../../apps/rallar-cards/src/eights/eights-view.ts';
import { createGroupSnapshotFixture } from '../shared-web/authoritative-group-fixtures.ts';

const sessionIds = ['anna', 'ben', 'cal', 'don'];
const scope = { applicationId: 'rallar-cards-eights', workspaceId: 'default', groupId: 'table' };
const snapshot = createGroupSnapshotFixture({ ...scope, sessionIds });
const start = { snapshot, sessionId: 'anna', revision: 0, state: null, now: 1000 };
const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const order = ranks.flatMap((rank) => ['♣', '♦', '♠', '♥'].map((suit) => suit + rank));
const facts = { id: 'match', order };
const deal = { kind: 'deal' };

it('deals privately, withholds the stock and fences membership changes and other rooms', () => {
    expect(eightsGame.compute({ ...start, sessionId: 'ben' }, deal, facts).left).toBeDefined();
    const state = eightsGame.compute(start, deal, facts).right!;
    const turn = { ...start, state };
    const view = decodeEightsView(eightsGame.view(turn));
    expect(view).toMatchObject({ seat: 0, hand: ['♣2', '♣3', '♣4', '♣5', '♣6'], table: { top: '♣7', stock: 31, turn: 0 } });
    expect(JSON.stringify(view)).not.toMatch(/♦|♠|♥|♣8|anna/);
    expect(() => eightsGame.decode(encodeJsonWireValue(state), { ...scope, applicationId: 'rallar-cards' })).toThrow();
    expect(eightsGame.compute(turn, deal, facts).left).toBeDefined();
    for (const change of [{ role: 'spectator' as const }, { updated: { ...snapshot.members[0].updated, requestId: 'other' } }]) {
        const changed = { ...turn, snapshot: { ...snapshot, members: [{ ...snapshot.members[0], ...change }, ...snapshot.members.slice(1)] } };
        expect(eightsGame.view(changed)).toMatchObject({ seat: null, hand: null, online: 3 });
        expect(eightsGame.compute(changed, { kind: 'play', card: '♣2' }, null).left).toBeDefined();
    }
});

it('allows only a matching owned card on turn, commits the native penalties once and hides result identities', () => {
    const turn = { ...start, state: eightsGame.compute(start, deal, facts).right! };
    expect(eightsGame.compute({ ...turn, sessionId: 'ben' }, { kind: 'play', card: '♦2' }, null).left).toBeDefined();
    expect(eightsGame.compute(turn, { kind: 'play', card: '♦7' }, null).left).toBeDefined();
    expect(eightsGame.compute(turn, { kind: 'draw' }, null).left).toBeDefined();
    const state = finishGame();
    expect(state.results).toMatchObject([{
        trust: 'server-validated',
        matchId: 'match',
        finishedAtEpochMs: 2016,
        standings: [
            { participantId: 'anna', principalId: 'anna', sessionIds: ['anna'], rank: 1, metrics: { points: 0 } },
            { rank: 2, metrics: { points: 6 } },
            { rank: 2, metrics: { points: 6 } },
            { rank: 2, metrics: { points: 6 } }
        ]
    }]);
    expect(eightsGame.compute({ ...turn, state }, { kind: 'draw' }, null).left).toBeDefined();
    const watcher = eightsGame.view({ ...turn, state, sessionId: 'watcher' });
    expect(watcher).toMatchObject({ hand: null, seat: null, table: { scores: [0, 6, 6, 6] } });
    expect(JSON.stringify(watcher)).not.toMatch(/anna|ben|cal|don|match|♦6/);
});

it('rejects a partial result, wrong standings or an outcome inconsistent with replay', () => {
    const state = finishGame();
    const result = requireRecord(state.results[0], 'Saved result');
    const { trust, protocol, matchId, roomRef } = result;
    const standings = Array.isArray(result.standings) ? result.standings : [];
    const winner = requireRecord(standings[0], 'Winner');
    for (
        const corrupted of [
            { trust, protocol, matchId, roomRef },
            { ...result, authority: { kind: 'server', id: 'rallar-cards', epoch: 1 } },
            { ...result, idempotencyKey: 'unrelated' },
            { ...result, finishedAtEpochMs: 999 },
            { ...result, summary: { hands: 2 } },
            ...[{ principalId: 'other' }, { sessionIds: ['other'] }, { rank: 2 }, { metrics: { points: 5 } }]
                .map((change) => ({ ...result, standings: [{ ...winner, ...change }, ...standings.slice(1)] }))
        ]
    ) {
        const saved = { ...state, results: [encodeJsonWireValue(corrupted)] };
        expect(() => eightsGame.decode(encodeJsonWireValue(saved), scope)).toThrow(TypeError);
        expect(() => eightsGame.view({ ...start, state: saved })).toThrow(TypeError);
    }
    const swappedSeats = [state.roster[1], state.roster[0], ...state.roster.slice(2)];
    for (const change of [{ roster: swappedSeats }, { results: [] }, { interruptAtEpochMs: 3000 }, { moves: state.moves.slice(0, -1) }]) {
        expect(() => eightsGame.decode(encodeJsonWireValue({ ...state, ...change }), scope)).toThrow(TypeError);
    }
});

it('requires a suit on eights, forces a draw when blocked and scores a stalemate after four passes', () => {
    const hand = { hands: [['♣8', '♣2'], ['♠2'], ['♥K'], ['♠A']], top: '♦9', suit: '♦', stock: ['♦3'], turn: 0, passes: 0, scores: null } as const;
    expect(computeEightsTurn(hand, { kind: 'play', card: '♣8' }).left).toBeDefined();
    expect(computeEightsTurn(hand, { kind: 'play', card: '♣2' }).left).toBeDefined();
    const wild = computeEightsTurn(hand, { kind: 'play', card: '♣8', suit: '♦' }).right!;
    expect(wild.suit).toBe('♦');
    expect(computeEightsTurn(wild, { kind: 'pass' }).left).toBeDefined();
    const drawn = computeEightsTurn(wild, { kind: 'draw' }).right!;
    expect(drawn.hands[1]).toEqual(['♠2', '♦3']);
    expect(computeEightsTurn(drawn, { kind: 'draw' }).left).toBeDefined();
    let blocked: typeof drawn = { ...drawn, hands: [['♣2'], ['♠2'], ['♥K'], ['♠A']] };
    for (let i = 0; i < 4; i++) {
        blocked = computeEightsTurn(blocked, { kind: 'pass' }).right!;
    }
    expect(blocked.scores).toEqual([2, 2, 10, 1]);
});

function finishGame() {
    const sequence = ['♣2', '♦2', '♠2', '♥2', '♥3', '♦3', '♠3', '♣3', '♣4', '♦4', '♠4', '♥4', '♥5', '♦5', '♠5', '♣5', '♣6'];
    const fixed = [...sequence, '♦6', '♠6', '♥6', '♣7', ...order.slice(21)];
    let state = eightsGame.compute(start, deal, { id: 'match', order: fixed }).right!;
    for (const [index, card] of sequence.entries()) {
        const actor = { ...start, state, sessionId: sessionIds[index % 4], now: 2000 + index };
        const result = eightsGame.compute(actor, { kind: 'play', card }, null);
        expect(result.left).toBeUndefined();
        state = eightsGame.decode(encodeJsonWireValue(result.right), scope);
    }
    return state;
}
