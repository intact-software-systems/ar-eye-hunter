import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { backgammonGame } from '../games.ts';
import { rollDie } from '../roll-die.ts';
import type {
    Outcome,
    Seat,
    TableRules
} from '../table-match.ts';
import {
    bar,
    legalTurns,
    off,
    playStep,
    sameStep,
    type Action,
    type Position
} from './legal-turns.ts';

export const colours = ['Ivory', 'Onyx'] as const;

export const backgammon = createBackgammon(rollDie);

export function createBackgammon(roll: () => number): TableRules<Position, Action> {
    return {
        ...backgammonGame,
        initial() {
            let first = roll();
            let second = roll();
            while (first === second) {
                first = roll();
                second = roll();
            }
            return opening([first, second]);
        },
        apply(position, action) {
            const accepted = legalTurns(position).find((turn) =>
                turn.length === action.length && turn.every((step, index) => sameStep(step, action[index]))
            );
            if (!accepted) {
                return Either.ofLeft('Play a complete legal turn.');
            }
            const next = finishTurn(position, accepted);
            if (next.result) {
                return Either.ofRight(next);
            }
            return Either.ofRight({ ...next, dice: [roll(), roll()] });
        },
        describe(action, before) {
            const moves = action.map(({ from, to }) =>
                `${from === bar ? 'bar' : from + 1}/${to === off ? 'off' : to + 1}`
            );
            return `${before.dice.join('-')} ${moves.join(' ') || 'Pass'}`;
        }
    };
}

export function opening(dice: Position['dice']): Position {
    return {
        points: [-2, 0, 0, 0, 0, 5, 0, 3, 0, 0, 0, -5, 5, 0, 0, 0, -3, 0, -5, 0, 0, 0, 0, 2],
        bar: [0, 0],
        off: [0, 0],
        side: dice[0] > dice[1] ? 0 : 1,
        dice
    };
}

export function finishTurn(position: Position, action: Action): Position {
    const next = action.reduce(playStep, position);
    const side: Seat = position.side === 0 ? 1 : 0;
    if (next.off[position.side] !== 15) {
        return { ...next, side };
    }
    return { ...next, side, result: score(next, side) };
}

function score({ side, bar, points, off }: Position, loser: Seat): Outcome {
    if (off[loser]) {
        return { winner: side, reason: 'Single · 1 point' };
    }
    const trapped = side === 0
        ? points.slice(0, 6).some((stack) => stack < 0)
        : points.slice(18).some((stack) => stack > 0);
    return { winner: side, reason: bar[loser] || trapped ? 'Backgammon · 3 points' : 'Gammon · 2 points' };
}
