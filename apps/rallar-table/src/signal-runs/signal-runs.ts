import { computeShuffledOrder } from '../../../../packages/shared/random/compute-shuffled-order.ts';
import { drawForDeal } from '../../../../packages/shared/random/draw-for-deal.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import type {
    Outcome,
    TableRules,
    TurnState
} from '../table-match.ts';
import {
    computeBuild,
    goals,
    routes,
    tiles
} from './routes.ts';

export type Action = 'draw' | 'pass' | readonly string[];
interface PublicBoard<S extends number = number> extends TurnState<S> {
    readonly routes: readonly string[];
    readonly scores: readonly number[];
    readonly goals: readonly number[];
    readonly passes: number;
}
export interface Position<S extends number = number> extends PublicBoard<S> {
    readonly deal: readonly string[];
    readonly racks: readonly (readonly string[])[];
    readonly stock: readonly string[];
}
export interface View<S extends number = number> extends PublicBoard<S> {
    readonly rack: readonly string[];
    readonly counts: readonly number[];
    readonly stockCount: number;
}
export const colours = ['Red', 'Blue', 'Green', 'Amber'];
export const signalRuns: PartyGame<Position, Action, View> = {
    ...serverGames.signalRuns,
    colours: (count) => colours.slice(0, count),
    rules: (count) => createSignalRuns(Array.from({ length: count }, (_, seat) => seat), shuffle),
    view: toView,
    isAction(value): value is Action {
        return value === 'draw' || value === 'pass' ||
            (Array.isArray(value) && value.length > 0 && value.length <= 9 &&
                value.every((route) => typeof route === 'string' && routes.has(route)));
    }
};

function shuffle() {
    return computeShuffledOrder(tiles, drawForDeal);
}

export function createSignalRuns<S extends number>(
    seats: readonly S[],
    dealTiles: () => readonly string[] = shuffle
): TableRules<Position<S>, Action> {
    return {
        ...serverGames.signalRuns,
        initial() {
            const deal = dealTiles();
            return {
                deal,
                racks: seats.map((seat) => deal.slice(seat * 5, seat * 5 + 5)),
                stock: deal.slice(seats.length * 5),
                side: seats[0],
                routes: [],
                scores: seats.map(() => 0),
                goals: goals.map(() => -1),
                passes: 0
            };
        },
        apply: (position, action) => applyTurn(position, action, seats),
        describe(action, { side }) {
            const name = colours[side];
            if (action === 'draw') {
                return name + ' drew a tile';
            }
            if (action === 'pass') {
                return name + ' passed';
            }
            return name + ' built · ' + action.join(' / ');
        }
    };
}

function applyTurn<S extends number>(
    position: Position<S>,
    action: Action,
    seats: readonly S[]
): Either<string, Position<S>> {
    const { side, stock, racks, scores } = position;
    const next = seats[(side + 1) % seats.length];
    if (position.result) {
        return Either.ofLeft('The round is over.');
    }
    if (action === 'draw') {
        if (!stock.length) {
            return Either.ofLeft('Supply empty. Build or pass.');
        }
        return Either.ofRight({
            ...position,
            racks: racks.with(side, [...racks[side], stock[0]]),
            stock: stock.slice(1),
            side: next,
            passes: 0
        });
    }
    if (action === 'pass') {
        if (stock.length) {
            return Either.ofLeft('Draw or build while tiles remain.');
        }
        const passes = position.passes + 1;
        const result = passes === seats.length ? score(seats, scores, 'All passed') : undefined;
        return Either.ofRight({ ...position, passes, side: next, result });
    }
    const build = computeBuild(toView(position, side), action, side);
    if (!build) {
        return Either.ofLeft('Keep all public tiles and add at least one of yours in valid routes.');
    }
    const updated = scores.with(side, scores[side] + build.points);
    const result = build.remaining.length
        ? undefined
        : score(seats, updated, colours[side] + ' emptied their rack');
    return Either.ofRight({
        ...position,
        racks: racks.with(side, build.remaining),
        side: next,
        scores: updated,
        goals: build.owners,
        routes: action,
        passes: 0,
        result
    });
}

export function toView<S extends number>(
    { side, routes, racks, stock, passes, scores, goals, result }: Position<S>,
    seat: number | null
): View<S> {
    return {
        side,
        routes,
        passes,
        scores,
        goals,
        result,
        rack: seat === null || result ? [] : racks[seat],
        counts: racks.map((rack) => rack.length),
        stockCount: stock.length
    };
}

function score<S extends number>(seats: readonly S[], scores: readonly number[], cause: string): Outcome<S> {
    const high = Math.max(...scores);
    const leaders = seats.filter((seat) => scores[seat] === high);
    const winner = leaders.length === 1 ? leaders[0] : 'draw' as const;
    const reason = cause + ' · ' + (winner === 'draw' ? 'Tie' : colours[winner] + ' wins') + ' at ' + high + ' points';
    return { winner, reason };
}
