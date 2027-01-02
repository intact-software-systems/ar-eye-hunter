import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { stigespillGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import { rollDie } from '../roll-die.ts';
import type { TableRules, TurnState } from '../table-match.ts';

export interface Position<S extends number = number> extends TurnState<S> {
    readonly pawns: readonly (readonly number[])[];
    readonly die: number;
    readonly choosing: boolean;
    readonly last: number | undefined;
}

export const roll = -1;
export const colours = ['Red', 'Blue', 'Green', 'Amber'];
export const routes: ReadonlyMap<number, number> = new Map([
    [3, 23],
    [9, 29],
    [17, 37],
    [32, 52],
    [45, 65],
    [61, 81],
    [74, 94],
    [26, 6],
    [39, 19],
    [58, 38],
    [71, 51],
    [89, 69],
    [96, 76]
]);

export const stigespillDefinitions = stigespillGames.map((game): PartyGame<Position, number, Position> => ({
    ...game,
    colours: (count) => colours.slice(0, count),
    rules: (count) => createStigespill(game, Array.from({ length: count }, (_, seat) => seat), rollDie),
    view: (position) => position,
    isAction(value): value is number {
        return value === roll || (game.pawns === 2 && (value === 0 || value === 1));
    }
}));

export function createStigespill<S extends number>(
    game: typeof stigespillGames[number],
    seats: readonly S[],
    rollDie: () => number
): TableRules<Position<S>, number> {
    return {
        ...game,
        initial() {
            return {
                side: seats[0],
                die: 0,
                choosing: false,
                pawns: seats.map(() => Array(game.pawns).fill(0)),
                last: undefined
            };
        },
        apply(position, action) {
            if (position.result) {
                return Either.ofLeft('The race has ended.');
            }
            const { side, pawns } = position;
            const next = seats[(side + 1) % seats.length];
            if (position.choosing) {
                if (!legalPawns(position).includes(action)) {
                    return Either.ofLeft('Choose a pawn that can move.');
                }
                return Either.ofRight(movePawn(position, action, next));
            }
            if (action !== roll) {
                return Either.ofLeft('Roll first.');
            }
            const rolled = { ...position, die: rollDie() };
            if (!legalPawns(rolled).length) {
                return Either.ofRight({ ...rolled, side: next, last: undefined });
            }
            if (pawns[side].length === 1) {
                return Either.ofRight(movePawn(rolled, 0, next));
            }
            return Either.ofRight({ ...rolled, choosing: true });
        },
        describe
    };
}

export function legalPawns({ side, pawns, die }: Position) {
    return pawns[side].flatMap((square, pawn) => square + die <= 100 ? [pawn] : []);
}

export function destination(landing: number) {
    return routes.get(landing) ?? landing;
}

function movePawn<S extends number>(position: Position<S>, pawn: number, next: S): Position<S> {
    const { side, pawns, die } = position;
    const last = destination(pawns[side][pawn] + die);
    const moved = pawns.with(side, pawns[side].with(pawn, last));
    const completed = { die, pawns: moved, choosing: false, last };
    if (moved[side].every((square) => square === 100)) {
        const goal = moved[side].length === 1 ? 'reached 100 exactly.' : 'brought both pawns to 100.';
        return { ...completed, side, result: { winner: side, reason: colours[side] + ' ' + goal } };
    }
    return { ...completed, side: next };
}

function describe(action: number, before: Position, after?: Position) {
    const { side, pawns } = before;
    const colour = colours[side];
    if (!after) {
        return action === roll ? 'Roll' : 'Pawn ' + (action + 1);
    }
    const label = action === roll ? colour + ' rolled ' + after.die : colour + ' pawn ' + (action + 1);
    if (after.choosing) {
        return label;
    }
    if (after.last === undefined) {
        return label + ' · Pass';
    }
    const start = pawns[side][action === roll ? 0 : action];
    const landing = start + after.die;
    const travel = after.last === landing ? '' : (after.last > landing ? ' ↑ ' : ' ↓ ') + after.last;
    return label + ' · ' + start + ' → ' + landing + travel;
}
