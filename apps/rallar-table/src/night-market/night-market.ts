import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import { resolveLeader } from '../party/resolve-leader.ts';
import { nextOrder } from '../party/round-order.ts';
import { coloursForSeats, seatColours } from '../party/seat-colours.ts';
import type { TableRules, TurnState } from '../table-match.ts';

export type Action = number;
export interface Position<S extends number = number> extends TurnState<S> {
    readonly day: number;
    readonly scores: readonly number[];
    readonly stock: readonly number[];
    readonly investors: readonly (readonly number[])[];
    readonly sellers: readonly number[];
}

export const stalls = ['Tea', 'Silk', 'Spice'];
export const forecast = [
    [3, 2, 1],
    [1, 4, 2],
    [2, 2, 3],
    [2, 2, 1],
    [4, 2, 2],
    [4, 2, 3]
];
export const orders = [
    'Restock',
    ...stalls.map((name) => 'Sell ' + name),
    ...stalls.map((name) => 'Invest in ' + name)
];
export const nightMarket: PartyGame<Position, Action, Position> = {
    ...serverGames.nightMarket,
    colours: coloursForSeats,
    rules: (count) => createNightMarket(Array.from({ length: count }, (_, seat) => seat)),
    view: (position) => position,
    isAction(value): value is Action {
        return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < orders.length;
    }
};

export function createNightMarket<S extends number>(seats: readonly S[]): TableRules<Position<S>, Action> {
    return {
        ...serverGames.nightMarket,
        initial: () => ({
            side: seats[0],
            day: 1,
            scores: seats.map(() => 0),
            stock: seats.map(() => 2),
            investors: stalls.map(() => []),
            sellers: stalls.map(() => -1)
        }),
        apply(position, action) {
            if (!legalOrders(position).includes(action)) {
                return Either.ofLeft('Choose a free stall with stock, a new investment or Restock.');
            }
            return Either.ofRight(trade(position, action, seats));
        },
        describe(action, before) {
            return seatColours[before.side] + ' · ' + orders[action];
        }
    };
}

export function toMarketAction(move: string): Action | undefined {
    const action = orders.indexOf(move.split(' · ')[1]);
    return action >= 0 ? action : undefined;
}

export function legalOrders({ result, side, stock, sellers, investors }: Position) {
    if (result) {
        return [];
    }
    const actions = [0];
    for (let stall = 0; stall < stalls.length; stall++) {
        if (stock[side] > 0 && sellers[stall] === -1) {
            actions.push(1 + stall);
        }
        if (!investors[stall].includes(side)) {
            actions.push(1 + stalls.length + stall);
        }
    }
    return actions;
}

export function salePrice({ investors, day }: Position, stall: number, seat: number) {
    return forecast[day - 1][stall] + (investors[stall].includes(seat) ? 3 : 0);
}

function trade<S extends number>(position: Position<S>, action: Action, seats: readonly S[]): Position<S> {
    const { side, day } = position;
    let { stock, scores, investors, sellers } = position;
    if (action === 0) {
        stock = stock.with(side, stock[side] + 3);
    }
    else if (action <= stalls.length) {
        const stall = action - 1;
        scores = scores.with(side, scores[side] + salePrice(position, stall, side));
        stock = stock.with(side, stock[side] - 1);
        sellers = sellers.with(stall, side);
    }
    else {
        const stall = action - 1 - stalls.length;
        investors = investors.with(stall, [...investors[stall], side]);
    }

    const next = nextOrder(seats, side, day);
    if (next.round > forecast.length) {
        const winner = resolveLeader(seats, scores);
        const high = Math.max(...scores);
        const reason = (winner === 'draw' ? 'Tie' : seatColours[winner] + ' wins') + ' with ' + high +
            (high === 1 ? ' coin' : ' coins');
        return { day, side, scores, stock, investors, sellers, result: { winner, reason } };
    }
    if (next.round !== day) {
        sellers = stalls.map(() => -1);
    }
    return { day: next.round, side: next.side, scores, stock, investors, sellers };
}
