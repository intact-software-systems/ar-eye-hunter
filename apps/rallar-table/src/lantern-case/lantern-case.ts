import { drawForDeal } from '../../../../packages/shared/random/draw-for-deal.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import { resolveLeader } from '../party/resolve-leader.ts';
import { coloursForSeats, seatColours } from '../party/seat-colours.ts';
import type { TableRules, TurnState } from '../table-match.ts';
import {
    computeDeal,
    isConsistentDeal,
    leads,
    seals,
    solution,
    type Deal,
    type Evidence
} from './evidence.ts';

export type Action = number;
export interface Position<S extends number = number> extends TurnState<S> {
    readonly deal: Deal;
    readonly inspections: readonly (readonly number[])[];
    readonly seals: readonly number[];
    readonly orders: readonly Action[];
}
interface Investigation {
    readonly count: number;
    readonly sealed: boolean;
}
export interface View<S extends number = number> extends TurnState<S> {
    readonly records: readonly Investigation[];
    readonly notes: readonly Evidence[];
    readonly answer: number | undefined;
    readonly correct: readonly boolean[];
}

export const lanternCase: PartyGame<Position, Action, View> = {
    ...serverGames.lanternCase,
    colours: coloursForSeats,
    rules: (count) => createLanternCase(Array.from({ length: count }, (_, seat) => seat)),
    view: toView,
    isAction(value): value is Action {
        return typeof value === 'number' && Number.isInteger(value) && value >= 0 &&
            (value < leads.length || seals.includes(value));
    }
};

function drawCase() {
    return computeDeal(drawForDeal);
}

export function isDeal(value: unknown): value is Deal {
    return isConsistentDeal(value) && solution(value).length === 1;
}

export function createLanternCase<S extends number>(
    seats: readonly S[],
    deal: () => Deal = drawCase
): TableRules<Position<S>, Action> {
    return {
        ...serverGames.lanternCase,
        initial: () => ({
            side: seats[0],
            deal: deal(),
            inspections: seats.map(() => []),
            seals: seats.map(() => -1),
            orders: []
        }),
        apply(position, action) {
            if (
                position.result || !lanternCase.isAction(action) || position.inspections[position.side].includes(action)
            ) {
                return Either.ofLeft('Inspect a new lead or seal a conclusion.');
            }
            return Either.ofRight(advance(position, action, seats));
        },
        describe(action, { side }) {
            return seatColours[side] + (action < leads.length ? ' investigated' : ' sealed a conclusion');
        }
    };
}

function advance<S extends number>(position: Position<S>, action: Action, seats: readonly S[]): Position<S> {
    const { side, inspections, seals } = position;
    const orders = [...position.orders, action];
    const next = action < leads.length
        ? { ...position, orders, inspections: inspections.with(side, [...inspections[side], action]) }
        : { ...position, orders, seals: seals.with(side, action) };
    for (let step = 1; step <= seats.length; step++) {
        const seat = seats[(side + step) % seats.length];
        if (next.seals[seat] === -1) {
            return { ...next, side: seat };
        }
    }
    const [answer] = solution(position.deal);
    const scores = next.seals.map((seal, seat) => seal === answer ? leads.length + 1 - inspections[seat].length : 0);
    const winner = resolveLeader(seats, scores);
    if (winner === 'draw') {
        const reason = scores.some(Boolean)
            ? 'Equal clues among the best correct conclusions.'
            : 'Nobody solved the case.';
        return { ...next, result: { winner, reason } };
    }
    const count = inspections[winner].length;
    const reason = seatColours[winner] + ' solved the case with ' + count + (count === 1 ? ' lead.' : ' leads.');
    return { ...next, result: { winner, reason } };
}

export function toView<S extends number>(position: Position<S>, seat: number | null): View<S> {
    const { inspections, seals, side, result, deal } = position;
    const records = inspections.map((leads, seat) => ({ count: leads.length, sealed: seals[seat] !== -1 }));
    const notes = seat !== null && !result && seals[seat] === -1
        ? inspections[seat].map((lead) => ({ lead, values: deal[lead] }))
        : [];
    const answer = result ? solution(deal)[0] : undefined;
    return { side, result, notes, records, answer, correct: result ? seals.map((seal) => seal === answer) : [] };
}
