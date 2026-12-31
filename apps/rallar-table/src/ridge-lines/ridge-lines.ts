import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { PartyGame } from '../party/party-game.ts';
import type { TableRules, TurnState } from '../table-match.ts';
import { ridgeLinesMetadata } from './ridge-lines-metadata.ts';
import { computeIncome, computeSupply, sites, trails, type Post } from './trails.ts';

export type Action = number;
export interface Position<S extends number = number> extends TurnState<S> {
    readonly board: readonly Post[];
    readonly scores: readonly number[];
    readonly round: number;
    readonly last: number;
}
export const colours = ['Red', 'Blue', 'Green', 'Amber'];
export const ridgeLines: PartyGame<Position, Action, Position> = {
    ...ridgeLinesMetadata,
    colours: (count) => colours.slice(0, count),
    rules: (count) => createRidgeLines(Array.from({ length: count }, (_, seat) => seat)),
    view: (position) => position,
    isAction(value): value is Action {
        return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < 2 * sites.length;
    }
};

const orders = [1, 2].flatMap((supply) => sites.map((name) => name + ' +' + supply));

export function toRidgeAction(move: string): Action | undefined {
    const action = orders.indexOf(move.split(' · ')[1]);
    return action >= 0 ? action : undefined;
}

export function createRidgeLines<S extends number>(seats: readonly S[]): TableRules<Position<S>, Action> {
    return {
        ...ridgeLinesMetadata,
        initial() {
            const board = sites.map((_, site) =>
                site < seats.length ? { owner: site, strength: 1 } : { owner: -1, strength: 0 }
            );
            return { board, side: seats[0], scores: seats.map(() => 0), round: 1, last: -1 };
        },
        apply(position, action) {
            if (!ridgeLines.isAction(action) || !legalSites(position).includes(action % sites.length)) {
                return Either.ofLeft('Choose your own supplied post or a neighbouring site outside a rival camp.');
            }
            return Either.ofRight(sendOrder(position, action, seats));
        },
        describe(action, before) {
            return colours[before.side] + ' · ' + orders[action];
        }
    };
}

export function legalSites({ side, board, scores, result }: Position): number[] {
    if (result) {
        return [];
    }
    const links = trails(scores.length);
    const supplied = computeSupply(board, scores.length);
    const targets = new Set<number>();
    for (const post of supplied) {
        if (board[post].owner === side) {
            targets.add(post);
            for (const adjacent of links[post]) {
                if (adjacent >= 4) {
                    targets.add(adjacent);
                }
            }
        }
    }
    return [...targets];
}

export function previewOrder(position: Position, action: Action) {
    const site = action % sites.length;
    const supply = action < sites.length ? 1 : 2;
    const { side, board } = position;
    const { owner, strength } = board[site];
    const balance = owner === side ? strength + supply : supply - strength;
    const nextOwner = balance > 0 ? side : balance === 0 ? -1 : owner;
    return board.with(site, { owner: nextOwner, strength: Math.abs(balance) });
}

function sendOrder<S extends number>(position: Position<S>, action: Action, seats: readonly S[]): Position<S> {
    const { round, side, scores } = position;
    const board = previewOrder(position, action);
    const last = action % sites.length;
    const next = (side + 1) % seats.length;
    if (next !== (round - 1) % seats.length) {
        return { board, last, scores, round, side: seats[next] };
    }
    const income = computeIncome(board, seats.length);
    const totals = scores.map((score, index) => score + income[index]);
    if (round < 8) {
        return { board, last, scores: totals, round: round + 1, side: seats[round % seats.length] };
    }
    const high = Math.max(...totals);
    const leaders = seats.filter((seat) => totals[seat] === high);
    const winner = leaders.length === 1 ? leaders[0] : 'draw';
    const reason = 'Eight rounds · ' + leaders.map((seat) => colours[seat]).join(' and ') +
        (winner === 'draw' ? ' tie at ' : ' wins with ') + high + (high === 1 ? ' point.' : ' points.');
    return { board, last, round, side, scores: totals, result: { winner, reason } };
}
