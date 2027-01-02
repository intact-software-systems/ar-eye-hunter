import { computeShuffledOrder } from '../../../../packages/shared/random/compute-shuffled-order.ts';
import { drawForDeal } from '../../../../packages/shared/random/draw-for-deal.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { PartyGame } from '../party/party-game.ts';
import { resolveLeader } from '../party/resolve-leader.ts';
import { coloursForSeats, seatColours } from '../party/seat-colours.ts';
import type {
    Outcome,
    TableRules,
    TurnState
} from '../table-match.ts';
import { festivalFacesMetadata } from './festival-faces-metadata.ts';

export type Mask = readonly number[];
export type Action = 'hide' | Mask;
export interface Comparison {
    readonly target: Mask;
    readonly masks: readonly Mask[];
}
interface PublicBoard<S extends number> extends TurnState<S> {
    readonly scores: readonly number[];
    readonly comparisons: readonly Comparison[];
}
export interface Position<S extends number = number> extends PublicBoard<S> {
    readonly deal: readonly Mask[];
    readonly orders: readonly Action[];
}
export interface View<S extends number = number> extends PublicBoard<S> {
    readonly preview: Mask | undefined;
    readonly placing: boolean;
}

export const squares = Array.from({ length: 25 }, (_, index) => index);
export const festivalFaces: PartyGame<Position, Action, View> = {
    ...festivalFacesMetadata,
    colours: coloursForSeats,
    rules: (count) => createFestivalFaces(Array.from({ length: count }, (_, seat) => seat)),
    view: toView,
    isAction(value): value is Action {
        return value === 'hide' || isMask(value);
    }
};

export function createFestivalFaces<S extends number>(
    seats: readonly S[],
    dealMasks: () => readonly Mask[] = shuffle
): TableRules<Position<S>, Action> {
    return {
        ...festivalFacesMetadata,
        initial: () => ({
            side: seats[0],
            deal: dealMasks(),
            orders: [],
            scores: seats.map(() => 0),
            comparisons: []
        }),
        apply: (position, action) => applyTurn(position, action, seats),
        describe(action, { side }) {
            return seatColours[side] + (action === 'hide' ? ' hid the mask' : ' submitted a mask');
        }
    };
}

function shuffle(): readonly Mask[] {
    const masks: Mask[] = [];
    while (masks.length < 3) {
        const order = computeShuffledOrder(squares, drawForDeal);
        const mask = order.slice(0, 5);
        if (!masks.some((previous) => previous.every((cell, index) => cell === mask[index]))) {
            masks.push(mask);
        }
    }
    return masks;
}

function isMask(value: unknown): value is Mask {
    return Array.isArray(value) && value.length === 5 && value.every((cell) => squares.includes(cell)) &&
        new Set(value).size === 5;
}

export function isDeal(value: unknown): value is readonly Mask[] {
    return Array.isArray(value) && value.length === 3 && value.every(isMask) &&
        new Set(value.map((mask) => mask.join(','))).size === 3;
}

function applyTurn<S extends number>(
    position: Position<S>,
    action: Action,
    seats: readonly S[]
): Either<string, Position<S>> {
    if (position.result) {
        return Either.ofLeft('The festival has ended.');
    }
    const hidden = position.orders.at(-1) === 'hide';
    const orders = [...position.orders, action];
    if (!hidden) {
        return action === 'hide' ? Either.ofRight({ ...position, orders }) : Either.ofLeft('Hide the mask first.');
    }
    if (!isMask(action)) {
        return Either.ofLeft('Place all five features on separate squares.');
    }
    if (position.side + 1 < seats.length) {
        return Either.ofRight({ ...position, orders, side: seats[position.side + 1] });
    }

    const target = position.deal[position.comparisons.length];
    const masks = orders.slice(-2 * seats.length).filter((order) => order !== 'hide');
    const comparisons = [...position.comparisons, { target, masks }];
    const scores = masks.map((mask, seat) => position.scores[seat] + computePoints(target, mask));
    const result = comparisons.length === position.deal.length ? computeResult(seats, scores) : undefined;
    return Either.ofRight({ side: seats[0], deal: position.deal, orders, scores, comparisons, result });
}

export function computePoints(target: Mask, mask: Mask) {
    return target.reduce((total, cell, index) => {
        const guess = mask[index];
        const distance = Math.abs(cell % 5 - guess % 5) + Math.abs(Math.floor(cell / 5) - Math.floor(guess / 5));
        return total + Math.max(0, 2 - distance);
    }, 0);
}

function computeResult<S extends number>(seats: readonly S[], scores: readonly number[]): Outcome<S> {
    const high = Math.max(...scores);
    const winner = resolveLeader(seats, scores);
    return {
        winner,
        reason: (winner === 'draw' ? 'Tie' : seatColours[winner] + ' wins') + ' with ' + high +
            (high === 1 ? ' point' : ' points')
    };
}

export function toView<S extends number>(
    { side, deal, orders, scores, comparisons, result }: Position<S>,
    seat: number | null
): View<S> {
    const active = !result && seat === side;
    const placing = active && orders.at(-1) === 'hide';
    const preview = active && !placing ? deal[comparisons.length] : undefined;
    return { side, scores, comparisons, result, preview, placing };
}
