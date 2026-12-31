import { computeShuffledOrder } from '../../../../packages/shared/random/compute-shuffled-order.ts';
import { Either } from '../../../../packages/shared/resilience/Either.ts';

import type { PartyGame } from '../party/party-game.ts';
import { resolveLeader } from '../party/resolve-leader.ts';
import type { TableRules, TurnState } from '../table-match.ts';
import { waypointsMetadata } from './waypoints-metadata.ts';

export type Action = number;
export interface Traveler {
    readonly time: number;
    readonly skills: readonly number[];
}
interface Journey<S extends number> extends TurnState<S> {
    readonly round: number;
    readonly travelers: readonly Traveler[];
    readonly projects: readonly number[];
    readonly scores: readonly number[];
}
export interface Position<S extends number = number> extends Journey<S> {
    readonly deal: readonly number[];
}
export interface View<S extends number = number> extends Journey<S> {
    readonly goal: number | undefined;
    readonly goals: readonly number[];
}
export const colours = ['Red', 'Blue', 'Green', 'Amber'];
export const skills = ['Timber', 'Stone', 'Sail'];
export const routes = ['Rest at inn', 'Forest', 'Quarry', 'Coast', 'Bridge', 'Beacon', 'Pier'];
export const goals = [[0, 1], [0, 2], [1, 2], [1, 0], [2, 0], [2, 1]] as const;
const cards = goals.map((_, index) => index);
export const waypoints: PartyGame<Position, Action, View> = {
    ...waypointsMetadata,
    colours: (count) => colours.slice(0, count),
    rules: (count) => createWaypoints(Array.from({ length: count }, (_, seat) => seat)),
    view: toView,
    isAction(value): value is Action {
        return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < routes.length;
    }
};

export function createWaypoints<S extends number>(
    seats: readonly S[],
    dealGoals: () => readonly number[] = shuffle
): TableRules<Position<S>, Action> {
    return {
        ...waypointsMetadata,
        initial: () => ({
            side: seats[0],
            round: 1,
            deal: dealGoals(),
            travelers: seats.map(() => ({ time: 5, skills: [0, 0, 0] })),
            projects: [0, 0, 0],
            scores: seats.map(() => 0)
        }),
        apply(position, action) {
            if (position.result || !canVisit(position.travelers[position.side], action)) {
                return Either.ofLeft('Choose an available stop.');
            }
            return Either.ofRight(advance(position, action, seats));
        },
        describe: (action, before) => colours[before.side] + ' · ' + routes[action]
    };
}

function shuffle() {
    return computeShuffledOrder(cards, () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296);
}

export function isDeal(value: unknown): value is readonly number[] {
    return Array.isArray(value) && value.length === cards.length && cards.every((card) => value.includes(card));
}

export function toWaypointAction(move: string) {
    const index = routes.indexOf(move.split(' · ')[1]);
    return index < 0 ? undefined : index;
}

export function toView<S extends number>({ deal, ...publicState }: Position<S>, seat: number | null): View<S> {
    return {
        ...publicState,
        goal: seat === null ? undefined : deal[seat],
        goals: publicState.result ? deal.slice(0, publicState.travelers.length) : []
    };
}

export function canVisit({ time, skills }: Traveler, action: Action) {
    if (!waypoints.isAction(action)) {
        return false;
    }
    if (action < 4) {
        return action === 0 || time > 0;
    }
    const project = action - 4;
    return time >= 2 && skills[project] > 0 && skills[(project + 1) % 3] > 0;
}

export function travel({ time, skills }: Traveler, action: Action): Traveler {
    if (action === 0) {
        return { time: time + 3, skills };
    }
    if (action < 4) {
        return { time: time - 1, skills: skills.with(action - 1, skills[action - 1] + 1) };
    }
    return { time: time - 2, skills };
}

export function points(projects: readonly number[], action: Action) {
    if (action < 4) {
        return action === 0 ? 0 : 1;
    }
    return projects[action - 4] === 0 ? 5 : 3;
}

export function bonus(traveler: Traveler, goal: number) {
    const [major, minor] = goals[goal];
    return traveler.skills[major] >= 3 && traveler.skills[minor] >= 2 ? 6 : 0;
}

function advance<S extends number>(position: Position<S>, action: Action, seats: readonly S[]): Position<S> {
    const { side, projects, scores, round, deal } = position;
    const travelers = position.travelers.with(side, travel(position.travelers[side], action));
    const earned = scores.with(side, scores[side] + points(projects, action));
    const built = action < 4 ? projects : projects.with(action - 4, projects[action - 4] + 1);
    const next = seats[(side + 1) % seats.length];
    const finished = round === 8 && next === 0;
    const totals = finished ? earned.map((score, index) => score + bonus(travelers[index], deal[index])) : earned;
    const winner = resolveLeader(seats, totals);
    return {
        side: next,
        deal,
        travelers,
        projects: built,
        scores: totals,
        round: next === 0 && !finished ? round + 1 : round,
        result: finished
            ? { winner, reason: 'At the summit · ' + Math.max(...totals) + ' points including personal goals' }
            : undefined
    };
}
