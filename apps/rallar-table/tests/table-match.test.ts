import { expect, it } from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

import { applyTurn, createPosition, type Position } from '../src/checkers/checkers.ts';
import { createMatch, playTurn, resign, type TableRules, type TurnState } from '../src/table-match.ts';

interface Placement extends TurnState {
    readonly marks: readonly number[];
}
const game: TableRules<Placement, number> = {
    id: 'place',
    version: 1,
    initial: () => ({ side: 0, marks: [] }),
    describe: String,
    apply: (position, cell) =>
        position.marks.includes(cell) ? Either.ofLeft('occupied') : Either.ofRight({ side: position.side === 0 ? 1 : 0, marks: [...position.marks, cell] })
};
it('handles placement, rejects stale replies and isolates a rematch', () => {
    const start = createMatch(game, 'one');
    const turn = { id: 'one', revision: 0, seat: 0 as const, action: 7 };
    const played = playTurn(game, start, turn);
    expect(played.position.marks).toEqual([7]);
    expect(played.history).toEqual(['7']);
    expect(playTurn(game, played, turn)).toBe(played);
    expect(playTurn(game, played, { ...turn, revision: 1, seat: 1 })).toBe(played);
    const finished = resign(played, 1);
    expect(finished.result?.winner).toBe(0);
    const next = createMatch(game, 'two');
    expect(playTurn(game, next, turn)).toBe(next);
});

it('starts with the rules outcome when the initial position is terminal', () => {
    const terminalGame: TableRules<Placement, number> = {
        ...game,
        initial: () => ({ side: 0, marks: [], result: { winner: 1, reason: 'No legal moves.' } })
    };
    const match = createMatch(terminalGame, 'terminal');
    expect(match.result).toEqual({ winner: 1, reason: 'No legal moves.' });
    expect(playTurn(terminalGame, match, { id: 'terminal', revision: 0, seat: 0, action: 7 })).toBe(match);
});

it('commits a complete checkers jump once even when the turn is replayed', () => {
    const jumpGame: TableRules<Position, readonly string[]> = {
        id: 'checkers',
        version: 1,
        initial: () => createPosition({ c3: 'red', d4: 'ivory', f6: 'ivory' }),
        apply: applyTurn,
        describe: (path) => path.join('–')
    };
    const match = createMatch(jumpGame, 'jump');
    const turn = { id: 'jump', revision: 0, seat: 0 as const, action: ['c3', 'e5', 'g7'] };
    const partial = playTurn(jumpGame, match, { ...turn, action: ['c3', 'e5'] });
    expect(partial).toBe(match);
    const played = playTurn(jumpGame, match, turn);
    expect(played.history).toEqual(['c3–e5–g7']);
    expect(played.revision).toBe(1);
    expect(played.position.board.g7).toBe('red');
    expect(played.position.board.d4).toBeUndefined();
    expect(played.position.board.f6).toBeUndefined();
    expect(playTurn(jumpGame, played, turn)).toBe(played);
});
