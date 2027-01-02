import { Either } from '../../../../packages/shared/resilience/Either.ts';

import { serverGames } from '../../public-description.ts';
import type { PartyGame } from '../party/party-game.ts';
import { rollDie } from '../roll-die.ts';
import type { TableRules, TurnState } from '../table-match.ts';

export interface Position<S extends number = number> extends TurnState<S> {
    readonly stops: readonly number[];
    readonly resting: readonly boolean[];
    readonly die: number;
    readonly choosing: boolean;
    readonly last: number | undefined;
}

export type Route = 'river' | 'ridge';
export type Action = 'roll' | Route;
export const colours = ['Red', 'Blue', 'Green', 'Amber'];
export const summit = 24;
export const inns = [5, 6, 7, 12, 13, 14, 20, 21, 22];
export const detours = [4, 11, 19];
export const gates = [8, 16];

export const sugoroku: PartyGame<Position, Action, Position> = {
    ...serverGames.sugoroku,
    colours: (count) => colours.slice(0, count),
    rules: (count) => createSugoroku(Array.from({ length: count }, (_, seat) => seat), rollDie),
    view: (position) => position,
    isAction(value): value is Action {
        return value === 'roll' || value === 'river' || value === 'ridge';
    }
};

interface Arrival {
    readonly landing: number;
    readonly stop: number;
    readonly rest: boolean;
    readonly label: string;
}

export function createSugoroku<S extends number>(
    seats: readonly S[],
    rollDie: () => number
): TableRules<Position<S>, Action> {
    return {
        ...serverGames.sugoroku,
        initial() {
            return {
                side: seats[0],
                stops: seats.map(() => 0),
                resting: seats.map(() => false),
                die: 0,
                choosing: false,
                last: undefined
            };
        },
        apply(position, action) {
            if (position.result) {
                return Either.ofLeft('The journey has ended.');
            }
            if (!position.choosing) {
                return action === 'roll'
                    ? Either.ofRight({ ...position, die: rollDie(), choosing: true })
                    : Either.ofLeft('Roll first.');
            }
            if (action === 'roll') {
                return Either.ofLeft('Choose River or Ridge.');
            }
            return Either.ofRight(travel(position, action, seats));
        },
        describe(action, before, after) {
            const { side, stops, die } = before;
            if (action === 'roll') {
                return after ? colours[side] + ' rolled ' + after.die : 'Roll die';
            }
            const { label } = computeArrival(stops[side], die, action);
            const skipped = before.resting.flatMap((rest, seat) =>
                rest && !after?.resting[seat] ? [colours[seat]] : []
            );
            return colours[side] + ' took ' + label + (skipped.length ? ' · Rested: ' + skipped.join(', ') : '');
        }
    };
}

export function computeArrival(start: number, die: number, route: Route): Arrival {
    const ridge = route === 'ridge';
    const limit = ridge ? gates.find((gate) => gate > start) ?? summit : summit;
    const landing = Math.min(start + die + (ridge ? 2 : 0), limit);
    const stop = ridge && detours.includes(landing) ? landing - 3 : landing;
    const rest = ridge && inns.includes(stop);
    const effect = rest
        ? ' · miss a turn'
        : stop !== landing
        ? ' · detour to ' + stop
        : ridge && landing === limit && limit !== summit
        ? ' · gate'
        : '';
    return { landing, stop, rest, label: (ridge ? 'Ridge' : 'River') + ' → ' + landing + effect };
}

function travel<S extends number>(position: Position<S>, route: Route, seats: readonly S[]): Position<S> {
    const { side, stops, die } = position;
    const { stop, rest } = computeArrival(stops[side], die, route);
    const moved = { ...position, stops: stops.with(side, stop), last: stop, choosing: false };
    if (stop === summit) {
        return { ...moved, result: { winner: side, reason: colours[side] + ' reached the Summit.' } };
    }
    const resting = position.resting.with(side, rest);
    let next = seats[(side + 1) % seats.length];
    while (resting[next]) {
        resting[next] = false;
        next = seats[(next + 1) % seats.length];
    }
    return { ...moved, resting, side: next };
}
