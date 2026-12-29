import type { ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';

import { checkersGame, hexGame } from '../games.ts';

export const courtGames = [checkersGame.id, hexGame.id] as const;
export function isCourtGame(value: string | undefined): value is typeof courtGames[number] {
    return courtGames.some((game) => game === value);
}

export const gameNightCapacity = 6;
export const matchedNight = { game: checkersGame.id, layout: 'double', timed: false } as const;

export function supportsNightActivity(matchedActivity: string | undefined) {
    return matchedActivity === undefined || matchedActivity === matchedNight.game;
}

export const tableLayouts = {
    hearts: { capacities: [2, 4], label: 'Checkers and Hearts' },
    single: { capacities: [2], label: 'one table' },
    double: { capacities: [2, 2], label: 'two tables' },
    mixed: { capacities: [2, 1], label: 'two tables with a computer at Table 2' }
} as const;

export function readLayout(capacities: ApiJsonValue | undefined) {
    if (Array.isArray(capacities)) {
        for (const layout of ['single', 'double', 'mixed', 'hearts'] as const) {
            const expected = tableLayouts[layout].capacities;
            if (capacities.length === expected.length && expected.every((value, i) => value === capacities[i])) {
                return layout;
            }
        }
    }
}

export function isSelectedActivity(value: string | undefined) {
    return isCourtGame(value) || value === 'hearts';
}
