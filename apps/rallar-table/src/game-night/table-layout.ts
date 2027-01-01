import type { ApiJsonValue } from '../../../../packages/shared/api/api-json-value.ts';
import type { RoomEvent } from '../../../../packages/shared/api/room-events/room-event.ts';

import {
    backgammonGame,
    checkersGame,
    chessGame,
    fourInARowGame,
    hexGame,
    hnefataflGame,
    mancalaGame,
    morrisGame,
    reversiGame,
    shogiGame,
    xiangqiGame
} from '../games.ts';
import {
    battleshipGame,
    chineseCheckersGame,
    dominoesGame,
    goGames,
    ludoGame
} from '../party/games.ts';
import type { NightGame } from './round.ts';

export const rotatingGames = [
    'festival-faces',
    'ridge-lines',
    'night-market',
    'waypoints',
    'lantern-case',
    'word-ferries'
] as const satisfies readonly NightGame[];
const unpairedGames = [
    'black-hole',
    'stigespill',
    'mist-patrol',
    'signal-runs',
    'harbor-tiles',
    'sugoroku',
    'stigespill-tactical'
] as const satisfies readonly NightGame[];

const classicGames = [
    checkersGame.id,
    hexGame.id,
    reversiGame.id,
    battleshipGame.id,
    dominoesGame.id,
    morrisGame.id,
    mancalaGame.id,
    hnefataflGame.id,
    ludoGame.id,
    chineseCheckersGame.id,
    backgammonGame.id,
    chessGame.id,
    shogiGame.id,
    xiangqiGame.id,
    ...goGames.map(({ id }) => id)
] as const;

// The second-table picker and the party picker present the same games in different orders.
export const courtGames = [...classicGames, ...rotatingGames, ...unpairedGames, fourInARowGame.id] as const;
export const secondTableGames = ['hearts', ...courtGames] as const;
export const gameNightCapacity = 6;
export const matchedNight = {
    games: [...classicGames, fourInARowGame.id, ...unpairedGames, ...rotatingGames],
    layout: 'double',
    timed: false
} as const;

export const tableLayouts = {
    hearts: { capacities: [2, 4], label: 'two seats at Table 1 and four at Table 2' },
    single: { capacities: [2], label: 'one table' },
    double: { capacities: [2, 2], label: 'two tables' },
    mixed: { capacities: [2, 1], label: 'two tables with a computer at Table 2' }
} as const;

export function isEventGame(activity: ApiJsonValue | undefined): activity is typeof courtGames[number] {
    return courtGames.some((game) => game === activity);
}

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

export function supportsCourtActivities(courts: readonly RoomEvent.CourtSetup[]) {
    if (readLayout(courts.map((court) => court.capacity)) === 'hearts') {
        return isEventGame(courts[0].activity) && courts[1].activity === 'hearts';
    }
    if (courts.every((court) => court.activity === undefined)) {
        return true;
    }
    return courts.length === 2 && courts.every((court) => court.capacity === 2 && isEventGame(court.activity));
}
