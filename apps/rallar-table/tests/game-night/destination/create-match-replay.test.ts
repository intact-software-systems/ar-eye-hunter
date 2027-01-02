import { expect, it } from 'vitest';

import type { ApiJsonValue } from '@shared/api/api-json-value.ts';
import type { RoomMoveList } from '@shared/api/room-move-lists/room-move-list.ts';

import { checkers } from '../../../src/checkers/checkers.ts';
import { isPath } from '../../../src/checkers/is-position.ts';
import { computeMatchRanks, createMatchReplay } from '../../../src/game-night/destination/create-match-replay.ts';

const won =
    'a3-b4 h6-g5 b4-c5 b6-d4 e3-c5 d6-b4 c3-a5 a7-b6 b2-c3 f6-e5 c3-b4 b8-a7 c1-b2 b6-c5 b4-d6-b8 g7-f6 g3-h4 d8-c7 b8-d6-f4-h6 a7-b6 a5-c7 f6-g5 h4-f6-d8 f8-e7 d8-f6 h8-g7 h6-f8';
const drawn =
    'g3-f4 d6-e5 f4-d6 e7-c5 e3-f4 f6-g5 d2-e3 c7-d6 e1-d2 g5-h4 a3-b4 c5-a3 f4-g5 h6-f4 e3-g5 b8-c7 c3-b4 d6-c5 b4-d6-b8 d8-c7 b8-d6 g7-h6 d6-c5 b6-d4 d2-e3 h6-f4-d2 c1-e3-c5 a3-c1 a1-b2 c1-a3 f2-e3 f8-g7 c5-d6 g7-h6 e3-f4 a3-b4 f4-e5 h4-g3 h2-f4 b4-a3 f4-g5 h6-f4 g1-h2 f4-g3 h2-f4 h8-g7 d6-e7 g7-f6 e5-g7 a3-b2 e7-f8 b2-a1 f4-g5 a7-b6 f8-e7 a1-b2 g5-h6 b2-a1 e7-f8 a1-b2 f8-e7 b2-a3 e7-f8 a3-b2 f8-e7';

const toMoves = (values: readonly (readonly [seat: number, value: ApiJsonValue])[]): RoomMoveList.Move[] =>
    values.map(([seat, value], index) => ({ number: index + 1, seat, acceptedAtEpochMs: 1, value }));
const replay = (moves: readonly RoomMoveList.Move[]) => createMatchReplay({ rules: checkers, isAction: isPath, turnKey: 'path' })(moves);
const toTurns = (game: string) => game.split(' ').map((move, index) => [index % 2 + 1, { path: move.split('-') }] as const);

it('plays a whole game to a win and ranks the winner first', () => {
    const moves = toMoves(toTurns(won));
    expect(computeMatchRanks(replay(moves.slice(0, -1)))).toBeNull();
    expect(replay(moves)).toMatchObject({ revision: 27, result: { winner: 0 } });
    expect(computeMatchRanks(replay(moves))).toEqual([1, 2]);
});

it('ranks both first when a position came three times', () => {
    expect(computeMatchRanks(replay(toMoves(toTurns(drawn))))).toEqual([1, 1]);
});

it('takes a resignation at any time, and nothing after the end', () => {
    const red = { path: ['a3', 'b4'] };
    expect(computeMatchRanks(replay(toMoves([[2, { resign: true }], [1, { resign: true }]])))).toEqual([1, 2]);
    const resigned = replay(toMoves([[1, red], [1, { resign: true }], [2, { path: ['h6', 'g5'] }]]));
    expect(resigned).toMatchObject({ revision: 2, result: { winner: 1, reason: 'Resignation' } });
});

it.each<readonly [string, number, ApiJsonValue]>([
    ['a move out of turn', 2, { path: ['h6', 'g5'] }],
    ['a move of the opponent’s piece', 1, { path: ['h6', 'g5'] }],
    ['a move the rules refuse', 1, { path: ['a3', 'a4'] }],
    ['a claimed result', 1, { path: ['a3', 'b4'], winner: 0 }],
    ['a resignation with more in it', 1, { resign: true, seat: 1 }],
    ['a resignation that is none', 1, { resign: false }],
    ['a value that is no object', 1, 'resign'],
    ['nothing', 1, null]
])('skips %s', (_name, seat, value) => {
    const turn = [1, { path: ['a3', 'b4'] }] as const;
    const reply = [2, { path: ['h6', 'g5'] }] as const;
    expect(replay(toMoves([[seat, value], turn, reply]))).toEqual(replay(toMoves([turn, reply])));
});

it('continues from the list before, and starts again for a list that is not longer or differs', () => {
    const moves = toMoves(toTurns(won));
    const other = toMoves(toTurns(drawn));
    const continued = createMatchReplay({ rules: checkers, isAction: isPath, turnKey: 'path' });
    for (const list of [moves.slice(0, 3), moves, moves, moves.slice(0, 5), other, [], moves]) {
        expect(continued(list)).toEqual(replay(list));
    }
});
