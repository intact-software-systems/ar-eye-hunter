import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import type { TableRules, TurnState } from '../table-match.ts';
import {
    labels,
    placements,
    shapes,
    type Placement
} from './placements.ts';

export interface Position<S extends number = number> extends TurnState<S> {
    readonly board: readonly number[];
    readonly ports: readonly boolean[];
    readonly scores: readonly number[];
    readonly remaining: readonly (readonly string[])[];
    readonly last: readonly number[];
    readonly passed: readonly number[];
}
export const colours = ['Red', 'Blue', 'Green', 'Amber'];
export const docks = [0, 48, 6, 42];
const byAction = new Map(placements.map((move) => [move.action, move]));
export const harborTiles: PartyGame<Position, string, Position> = {
    ...serverGames.harborTiles,
    colours: (count) => colours.slice(0, count),
    rules: (count) => createHarborTiles(Array.from({ length: count }, (_, seat) => seat)),
    view: (position) => position,
    isAction(value): value is string {
        return typeof value === 'string' && byAction.has(value);
    }
};

export function createHarborTiles<S extends number>(seats: readonly S[]): TableRules<Position<S>, string> {
    return {
        ...serverGames.harborTiles,
        initial() {
            const board = labels.map((_, cell) => docks.slice(0, seats.length).indexOf(cell));
            return {
                board,
                ports: board.map((owner) => owner >= 0),
                side: seats[0],
                scores: seats.length === 2 ? [0, 6] : seats.map(() => 0),
                remaining: seats.map(() => shapes.map((shape) => shape.name)),
                last: [],
                passed: []
            };
        },
        apply(position, action) {
            const move = byAction.get(action);
            if (position.result || !move || !canPlace(position, position.side, move)) {
                return Either.ofLeft('Use an unused shape on open water. Join a marked end to one of your ports.');
            }
            const next = placeTile(position, move);
            const passed: S[] = [];
            for (let step = 1; step <= seats.length; step++) {
                const side = seats[(position.side + step) % seats.length];
                if (placements.some((move) => canPlace(next, side, move))) {
                    return Either.ofRight({ ...next, side, passed });
                }
                passed.push(side);
            }
            const high = Math.max(...next.scores);
            const leaders = seats.filter((seat) => next.scores[seat] === high);
            const winner = leaders.length === 1 ? leaders[0] : 'draw';
            const reason = 'No shapes fit. ' + leaders.map((seat) => colours[seat]).join(' and ') +
                (winner === 'draw' ? ' tie at ' : ' wins with ') + high + ' points.';
            return Either.ofRight<string, Position<S>>({ ...next, passed, result: { winner, reason } });
        },
        describe(action, before, after) {
            const passed = after?.passed.map((seat) => colours[seat]).join(', ');
            return colours[before.side] + ' · ' + action + (passed && !after?.result ? ' · Passed: ' + passed : '');
        }
    };
}

export function canPlace({ board, ports, remaining }: Position, side: number, move: Placement) {
    return remaining[side].includes(move.shape) && move.links.some((cell) => ports[cell] && board[cell] === side) &&
        move.cells.every((cell) => board[cell] === -1);
}

export function placeTile<S extends number>(position: Position<S>, move: Placement): Position<S> {
    const { side, scores, remaining } = position;
    const board = [...position.board];
    const ports = [...position.ports];
    for (const cell of move.cells) {
        board[cell] = side;
        ports[cell] = move.ends.includes(cell);
    }
    return {
        ...position,
        board,
        ports,
        last: move.cells,
        scores: scores.with(side, scores[side] + move.points),
        remaining: remaining.with(side, remaining[side].filter((shape) => shape !== move.shape))
    };
}
