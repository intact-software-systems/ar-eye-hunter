import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { goGame } from '../party/games.ts';
import type { PartyGame } from '../party/party-game.ts';
import type { Seat, TableRules, TurnState } from '../table-match.ts';
import { computeArea } from './area.ts';
import { computeGroup, computePlacement, coordinate, points, toBoardKey, type Board } from './stones.ts';

export type Action = number | 'pass' | 'agree' | 'resume';

export interface Position extends TurnState {
    readonly board: Board;
    readonly history: readonly string[];
    readonly last: number | null;
    readonly passes: number;
    readonly dead: readonly number[];
    readonly agreed: boolean;
}

export const colours = ['Black', 'White'] as const;

const rules: TableRules<Position, Action> = {
    ...goGame,
    initial() {
        const board = points.map(() => null);
        return { side: 0, board, history: [toBoardKey(board)], last: null, passes: 0, dead: [], agreed: false };
    },
    apply(position, action) {
        if (position.result) {
            return Either.ofLeft('This game has finished.');
        }
        const side = position.side === 0 ? 1 : 0;
        if (position.passes === 2) {
            return reviewScore(position, action, side);
        }
        if (action === 'pass') {
            return Either.ofRight({ ...position, side, passes: position.passes + 1 });
        }
        if (typeof action !== 'number') {
            return Either.ofLeft('Place a stone or pass.');
        }
        const placement = computePlacement(position, action);
        if (!placement.right) {
            return Either.ofLeft(placement.left!);
        }
        const { board, key } = placement.right;
        return Either.ofRight({
            ...position,
            board,
            history: [...position.history, key],
            side,
            last: action,
            passes: 0
        });
    },
    describe(action, before) {
        const player = colours[before.side] + ' · ';
        if (action === 'pass') {
            return player + 'Pass';
        }
        if (action === 'agree') {
            return player + 'Agree score';
        }
        if (action === 'resume') {
            return player + 'Resume play';
        }
        const mark = before.dead.includes(action) ? 'Restore ' : 'Mark dead ';
        return player + (before.passes === 2 ? mark : '') + coordinate(action);
    }
};

export const go: PartyGame<Position, Action, Position> = {
    ...goGame,
    colours: () => colours,
    rules: () => rules,
    view: (position) => position,
    isAction(value): value is Action {
        return value === 'pass' || value === 'agree' || value === 'resume' ||
            typeof value === 'number' && points.includes(value);
    }
};

function reviewScore(position: Position, action: Action, side: Seat): Either<string, Position> {
    if (action === 'resume') {
        return Either.ofRight({ ...position, passes: 0, dead: [], agreed: false });
    }
    if (action === 'agree') {
        if (!position.agreed) {
            return Either.ofRight({ ...position, side, agreed: true });
        }
        const { black, white } = computeArea(position);
        const winner = black > white ? 0 : 1;
        const reason = 'Black ' + black + ' · White ' + white + ' · ' + colours[winner] + ' by ' +
            Math.abs(black - white);
        return Either.ofRight({ ...position, result: { winner, reason } });
    }
    if (action === 'pass' || position.board[action] == null) {
        return Either.ofLeft('Mark a group, agree or resume play.');
    }
    const { members } = computeGroup(position.board, action);
    const dead = position.dead.includes(action)
        ? position.dead.filter((point) => !members.has(point))
        : [...position.dead, ...members];
    return Either.ofRight({ ...position, side, dead, agreed: false });
}
