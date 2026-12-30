import type { ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';

import type { NightGame } from './round.ts';

export const gameNightCapacity = 6;
export const matchedNight = {
    games: [
        'checkers',
        'black-hole',
        'stigespill',
        'mist-patrol',
        'signal-runs',
        'harbor-tiles',
        'sugoroku',
        'stigespill-tactical'
    ] as const satisfies readonly NightGame[],
    layout: 'double',
    timed: false
} as const;

export function isMatchedGame(activity: string | null | undefined): activity is typeof matchedNight.games[number] {
    return matchedNight.games.some((game) => game === activity);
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
