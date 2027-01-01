import { computeShuffledOrder } from '../../../../packages/shared/random/compute-shuffled-order.ts';

export type Deal = readonly (readonly number[])[];
export interface Evidence {
    readonly lead: number;
    readonly values: readonly number[];
}

export const categories = ['Witness', 'Place', 'Relic'];
export const choices = [['Jun', 'Ro', 'Liv'], ['Mill', 'Pier', 'Tower'], ['Bell', 'Kite', 'Shell']];
export const leads = ['roster', 'log', 'marks', 'witness', 'place', 'relic'];
export const seals = Array.from({ length: 27 }, (_, index) => index + leads.length);
const indices = [0, 1, 2];

export function computeDeal(random: () => number): Deal {
    const roster = computeShuffledOrder(indices, random);
    const log = computeShuffledOrder(indices, random);
    const marks = indices.map((relic) => roster.indexOf(log.indexOf(relic)));
    const [first, second] = computeShuffledOrder(indices, random);
    // All three charts describe the same three journeys. The exclusions must eliminate both decoys.
    const [witness, place, relic] = computeShuffledOrder([first, second, random() < .5 ? first : second], random);
    return [roster, log, marks, [witness], [roster[place]], [log[roster[relic]]]];
}

export function isConsistentDeal(value: unknown): value is Deal {
    if (!Array.isArray(value) || value.length !== leads.length) {
        return false;
    }
    for (const lead of leads.keys()) {
        const card = value[lead];
        if (!Array.isArray(card)) {
            return false;
        }
        if (
            lead < 3
                ? card.length !== 3 || !indices.every((i) => card.includes(i))
                : card.length !== 1 || !indices.includes(card[0])
        ) {
            return false;
        }
    }
    const [roster, log, marks] = value;
    return indices.every((witness) => marks[log[roster[witness]]] === witness);
}

export function toConclusion(parts: readonly number[]) {
    return leads.length + 9 * parts[0] + 3 * parts[1] + parts[2];
}

export function toStory(action: number) {
    const index = action - leads.length;
    return [Math.floor(index / 9), Math.floor(index / 3) % 3, index % 3];
}

export function possibleConclusions(notes: readonly Evidence[]) {
    return seals.filter((action) => {
        const parts = toStory(action);
        return notes.every(({ lead, values }) =>
            lead < 3 ? values[parts[lead]] === parts[(lead + 1) % 3] : parts[lead - 3] !== values[0]
        );
    });
}

export function solution(deal: Deal) {
    return possibleConclusions(deal.map((values, lead) => ({ lead, values })));
}
