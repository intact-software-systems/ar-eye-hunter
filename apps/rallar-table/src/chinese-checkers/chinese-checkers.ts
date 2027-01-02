import {
    isApiJsonObject,
    type ApiJsonObject,
    type ApiJsonValue
} from '../../../../packages/shared/api/api-json-value.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import type { TableRules, TurnState } from '../table-match.ts';
import {
    goal,
    holes,
    names,
    neighbours,
    starts
} from './star.ts';

export interface Position<S extends number = number> extends TurnState<S> {
    readonly board: readonly number[];
    readonly count: number;
}

export interface Action extends ApiJsonObject {
    readonly from: number;
    readonly to: number;
}

export const chineseCheckers: PartyGame<Position, Action, Position> = {
    ...serverGames.chineseCheckers,
    colours(count) {
        return starts(count).map((camp) => names[camp]);
    },
    rules(count) {
        return createChineseCheckers(Array.from({ length: count }, (_, seat) => seat));
    },
    view(position) {
        return position;
    },
    isAction(value): value is Action {
        return isApiJsonObject(value) && isHole(value.from) && isHole(value.to);
    }
};

export function createChineseCheckers<S extends number>(seats: readonly S[]): TableRules<Position<S>, Action> {
    const count = seats.length;
    const camps = starts(count);
    return {
        ...serverGames.chineseCheckers,
        initial() {
            return { count, side: seats[0], board: holes.map((hole) => camps.indexOf(hole.camp)) };
        },
        apply(position, { from, to }) {
            if (!destinations(position, from).includes(to)) {
                return Either.ofLeft('Choose a legal destination.');
            }
            const { side } = position;
            const board = position.board.with(from, position.board[to]).with(to, side);
            const target = goal(count, side);
            if (holes.every((hole, i) => hole.camp !== target || board[i] === side)) {
                return Either.ofRight({
                    count,
                    board,
                    side,
                    result: { winner: side, reason: names[camps[side]] + ' filled the opposite camp.' }
                });
            }
            return Either.ofRight(advance({ count, board, side }, seats));
        },
        describe({ from, to }, position, after) {
            const move = names[camps[position.side]] + ' · ' + holes[from].label +
                (position.board[to] === -1 ? ' → ' : ' ⇄ ') + holes[to].label;
            if (!after || after.result) {
                return move;
            }
            const notes = [move];
            for (let seat = (position.side + 1) % count; seat !== after.side; seat = (seat + 1) % count) {
                notes.push(names[camps[seat]] + ' passes');
            }
            return notes.join(' · ');
        }
    };
}

function advance<S extends number>(position: Position<S>, seats: readonly S[]): Position<S> {
    const { count, board, side } = position;
    for (let offset = 1; offset <= count; offset++) {
        const next = { count, board, side: seats[(side + offset) % count] };
        if (board.some((player, index) => player === next.side && destinations(next, index).length > 0)) {
            return next;
        }
    }
    return { ...position, result: { winner: 'draw', reason: 'No player can move.' } };
}

function isHole(index: ApiJsonValue) {
    return typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < holes.length;
}

export function destinations({ board, count, side, result }: Position, from: number): number[] {
    if (result || board[from] !== side) {
        return [];
    }
    const target = goal(count, side);
    const home = starts(count)[side];
    const inside = holes[from].camp === target;
    const candidates = new Set(neighbours[from]);
    const hops = new Set([from]);
    // Only a jump can lead to another jump. The moving marble vacates its origin.
    for (const stop of hops) {
        for (const [direction, over] of neighbours[stop].entries()) {
            if (over < 0 || over === from || board[over] === -1) {
                continue;
            }
            const to = neighbours[over][direction];
            if (to < 0 || hops.has(to)) {
                continue;
            }
            candidates.add(to);
            if (board[to] === -1) {
                hops.add(to);
            }
        }
    }
    return [...candidates].filter((to) => {
        if (to < 0 || to === from) {
            return false;
        }
        const camp = holes[to].camp;
        if (camp === target) {
            return board[to] !== side;
        }
        return !inside && (camp === -1 || camp === home) && board[to] === -1;
    });
}
