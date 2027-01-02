import { computeShuffledOrder } from '../../../../packages/shared/random/compute-shuffled-order.ts';
import { drawForDeal } from '../../../../packages/shared/random/draw-for-deal.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import { resolveLeader } from '../party/resolve-leader.ts';
import { coloursForSeats, seatColours } from '../party/seat-colours.ts';
import type { TableRules, TurnState } from '../table-match.ts';
import {
    cargo,
    delivery,
    ports,
    vocabulary
} from './ports.ts';

export type Action = string;
interface Voyage<S extends number> extends TurnState<S> {
    readonly crossing: number;
    readonly scores: readonly number[];
    readonly deliveries: readonly string[];
}
export interface Position<S extends number = number> extends Voyage<S> {
    readonly deal: readonly string[];
}
export interface View<S extends number = number> extends Voyage<S> {
    readonly rack: string;
}

export const wordFerries: PartyGame<Position, Action, View> = {
    ...serverGames.wordFerries,
    colours: coloursForSeats,
    rules: (count) => createWordFerries(Array.from({ length: count }, (_, seat) => seat)),
    view: toView,
    isAction(value): value is Action {
        return typeof value === 'string' && (value === 'pass' || vocabulary.includes(value));
    }
};

export function createWordFerries<S extends number>(
    seats: readonly S[],
    dealCargo: () => readonly string[] = shuffle
): TableRules<Position<S>, Action> {
    return {
        ...serverGames.wordFerries,
        initial: () => ({ side: seats[0], deal: dealCargo(), scores: seats.map(() => 0), crossing: 1, deliveries: [] }),
        apply(position, action) {
            const rack = currentRack(position);
            const points = delivery(rack, position.crossing, action);
            if (position.result || (!points && action !== 'pass')) {
                return Either.ofLeft('Choose an available word for this port or pass.');
            }
            return Either.ofRight(cross(position, { action, points }, seats));
        },
        describe: (action, before) => seatColours[before.side] + ' · ' + action
    };
}

function shuffle() {
    return ports.flatMap((_, index) => {
        const choices = computeShuffledOrder<string>(cargo[index % cargo.length], drawForDeal);
        return choices.slice(0, 4).map((letters) => computeShuffledOrder([...letters], drawForDeal).join(''));
    });
}

function canonicalCargo(rack: string) {
    return [...rack].sort().join('');
}
const accepted = cargo.map((group) => new Set(group.map(canonicalCargo)));

export function isDeal(value: unknown): value is readonly string[] {
    if (!Array.isArray(value) || value.length !== ports.length * 4) {
        return false;
    }
    for (let index = 0; index < ports.length; index++) {
        const racks = value.slice(index * 4, index * 4 + 4);
        if (!racks.every((rack) => typeof rack === 'string' && rack.length === 8)) {
            return false;
        }
        const hands = racks.map(canonicalCargo);
        if (new Set(hands).size !== 4 || !hands.every((hand) => accepted[index % cargo.length].has(hand))) {
            return false;
        }
    }
    return true;
}

export function toFerryAction(move: string): Action | undefined {
    const action = move.split(' · ')[1];
    return wordFerries.isAction(action) ? action : undefined;
}

function currentRack({ deal, crossing, side }: Position) {
    return deal[4 * (crossing - 1) + side];
}

export function toView<S extends number>(position: Position<S>, seat: number | null): View<S> {
    const { crossing, scores, deliveries, side, result } = position;
    const rack = !result && seat === side ? currentRack(position) : '';
    return { side, crossing, scores, deliveries, result, rack };
}

interface Shipment {
    readonly action: Action;
    readonly points: number;
}

function cross<S extends number>(
    position: Position<S>,
    { action, points }: Shipment,
    seats: readonly S[]
): Position<S> {
    const { side, crossing } = position;
    const scores = position.scores.with(side, position.scores[side] + points);
    const deliveries = [...position.deliveries, action];
    const next = seats[(side + 1) % seats.length];
    if (next === 0 && crossing === ports.length) {
        const winner = resolveLeader(seats, scores);
        const reason = 'Six crossings · ' + Math.max(...scores) + ' points';
        return { ...position, deliveries, scores, result: { winner, reason } };
    }
    return { ...position, deliveries, scores, crossing: next === 0 ? crossing + 1 : crossing, side: next };
}
