import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import type {
    Outcome,
    Seat,
    TableRules,
    TurnState
} from '../table-match.ts';
import {
    beacons,
    cells,
    distance
} from './valley.ts';

export const colours = ['Red', 'Blue'] as const;
export const roles = ['Lark', 'Reed', 'Tide'] as const;
export const deployments = ['LRT', 'LTR', 'RLT', 'RTL', 'TLR', 'TRL'];

export type Role = typeof roles[number];
interface Marker {
    readonly seat: Seat;
    readonly role: Role | null;
    readonly revealed: boolean;
}
export interface View extends TurnState {
    readonly board: readonly (Marker | null)[];
    readonly turn: number;
}
interface Unit extends Marker {
    readonly role: Role;
}
export interface Position extends View {
    readonly board: readonly (Unit | null)[];
    readonly orders: readonly string[];
}
export interface Move {
    readonly from: number;
    readonly to: number;
    readonly scout: boolean;
    readonly action: string;
}

const rules: TableRules<Position, string> = {
    ...serverGames.mistPatrol,
    initial: () => ({ side: 0, board: cells.map(() => null), orders: [], turn: 0 }),
    apply(position, action) {
        if (position.result) {
            return Either.ofLeft('The patrol has ended.');
        }
        const { side, turn } = position;
        const next = side === 0 ? 1 : 0;
        const orders = [...position.orders, action];
        if (turn < 2) {
            const order = deployments.find((order) => action === 'deploy ' + order);
            if (!order) {
                return Either.ofLeft('Assign each patrol unit once.');
            }
            const board = position.board.slice();
            for (const [column, initial] of [...order].entries()) {
                board[side * 12 + column] = {
                    seat: side,
                    role: roles.find((role) => role.startsWith(initial))!,
                    revealed: false
                };
            }
            return Either.ofRight({ side: next, board, turn: turn + 1, orders });
        }
        const move = computeMoves(position).find((move) => move.action === action);
        if (!move) {
            return Either.ofLeft('Choose a marked destination.');
        }
        const board = computeBoard(position, move);
        const result = computeResult(board, next, turn + 1);
        return Either.ofRight({ side: next, board, turn: turn + 1, orders, result });
    },
    describe(action, { board, side, turn }, after) {
        const name = colours[side];
        if (turn < 2) {
            return name + ' deployed';
        }
        const [verb, origin, target] = action.split(' ');
        const from = cells.indexOf(origin);
        const to = cells.indexOf(target);
        const rival = board[to];
        const path = name + ' ' + origin + ' → ' + target;
        if (!rival) {
            return path;
        }
        if (verb === 'scout') {
            return name + ' scouted ' + target + ' · ' + rival.role;
        }
        const survivor = after?.board[to];
        return path + ' · ' + board[from]!.role + ' vs ' + rival.role + ' · ' +
            (survivor ? colours[survivor.seat] + ' holds' : 'Both gone');
    }
};

export const mistPatrol: PartyGame<Position, string, View> = {
    ...serverGames.mistPatrol,
    colours: () => colours,
    rules: () => rules,
    view: toView,
    isAction(value): value is string {
        return typeof value === 'string' && /^(deploy [LRT]{3}|(step|scout) [ABC][1-5] [ABC][1-5])$/.test(value);
    }
};

export function toView({ board, side, result, turn }: Position, seat: number | null): View {
    return {
        side,
        result,
        turn,
        board: board.map((unit) => {
            if (!unit || unit.revealed || (!result && seat === unit.seat)) {
                return unit;
            }
            return { ...unit, role: null };
        })
    };
}

export function computeMoves({ side, board, turn, result }: View) {
    const moves: Move[] = [];
    if (turn < 2 || result) {
        return moves;
    }
    for (const [from, unit] of board.entries()) {
        if (unit?.seat !== side) {
            continue;
        }
        for (const [to, target] of board.entries()) {
            if (target?.seat === side) {
                continue;
            }
            const range = distance(from, to);
            const path = cells[from] + ' ' + cells[to];
            if (range === 1) {
                moves.push({ from, to, scout: false, action: 'step ' + path });
            }
            if (target && !target.revealed && range <= 2) {
                moves.push({ from, to, scout: true, action: 'scout ' + path });
            }
        }
    }
    return moves;
}

export function winsContest(attacker: Role, defender: Role) {
    return roles[(roles.indexOf(attacker) + 1) % 3] === defender;
}

export function computeBoard(position: Position, { from, to, scout }: Move) {
    const board = position.board.slice();
    const unit = board[from]!;
    const target = board[to];
    if (scout) {
        board[to] = { ...target!, revealed: true };
        return board;
    }
    board[from] = null;
    if (!target) {
        board[to] = unit;
    }
    else if (winsContest(unit.role, target.role)) {
        board[to] = { ...unit, revealed: true };
    }
    else if (unit.role === target.role && !beacons.includes(to)) {
        board[to] = null;
    }
    else {
        board[to] = { ...target, revealed: true };
    }
    return board;
}

export function computeResult(board: Position['board'], next: Seat, turn: number): Outcome | undefined {
    if (beacons.every((index) => board[index]?.seat === next)) {
        return { winner: next, reason: colours[next] + ' held both beacons through a full round' };
    }
    const survivors = colours.map((_, seat) => board.filter((unit) => unit?.seat === seat).length);
    if (Math.max(...survivors) < 2) {
        return { winner: 'draw', reason: 'Neither patrol can hold both beacons' };
    }
    if (survivors.includes(0)) {
        const winner = survivors[0] ? 0 : 1;
        return { winner, reason: colours[winner === 0 ? 1 : 0] + ' has no units left' };
    }
    if (turn === 42) {
        return { winner: 'draw', reason: 'Dusk after 20 rounds' };
    }
}
