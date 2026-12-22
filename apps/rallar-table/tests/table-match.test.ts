import { expect, it } from 'vitest';

import { Either } from '@shared/resilience/Either.ts';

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
