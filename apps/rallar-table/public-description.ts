import type { ApiJsonValue } from '../../packages/shared/api/api-json-value.ts';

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
} from './src/games.ts';

export const publicDescription = {
    ...checkersGame,
    image: '/checkers.webp',
    objective: 'Jump your rival’s pieces and crown your kings.'
};

export const serverGames = {
    ludo: { id: 'ludo', name: 'Ludo', version: 1, counts: [2, 3, 4] },
    chineseCheckers: {
        id: 'chinese-checkers',
        name: 'Chinese Checkers',
        version: 1,
        counts: [2, 3, 4, 6]
    },
    battleship: { id: 'battleship', name: 'Battleship', version: 1, counts: [2] },
    dominoes: { id: 'dominoes', name: 'Dominoes', version: 1, counts: [2] },
    go: { id: 'go', name: '9×9 Go', version: 1, counts: [2], size: 9 },
    go13: { id: 'go-13', name: '13×13 Go', version: 1, counts: [2], size: 13 },
    go19: { id: 'go-19', name: '19×19 Go', version: 1, counts: [2], size: 19 },
    blackHole: { id: 'black-hole', name: 'Black Hole', version: 1, counts: [2] },
    stigespill: {
        id: 'stigespill',
        version: 1,
        counts: [2, 3, 4],
        name: 'Stigespill Classic',
        pawns: 1
    },
    stigespillTactical: {
        id: 'stigespill-tactical',
        version: 1,
        counts: [2, 3, 4],
        name: 'Stigespill Tactical',
        pawns: 2
    },
    sugoroku: { id: 'sugoroku', name: 'Sugoroku', version: 1, counts: [2, 3, 4] },
    festivalFaces: {
        id: 'festival-faces',
        name: 'Festival Faces',
        version: 1,
        counts: [2, 3, 4]
    },
    harborTiles: { id: 'harbor-tiles', name: 'Harbor Tiles', version: 1, counts: [2, 3, 4] },
    lanternCase: { id: 'lantern-case', name: 'Lantern Case', version: 1, counts: [2, 3, 4] },
    mistPatrol: { id: 'mist-patrol', name: 'Mist Patrol', version: 1, counts: [2] },
    nightMarket: { id: 'night-market', name: 'Night Market', version: 1, counts: [2, 3, 4] },
    ridgeLines: { id: 'ridge-lines', name: 'Ridge Lines', version: 1, counts: [2, 3, 4] },
    signalRuns: { id: 'signal-runs', name: 'Signal Runs', version: 1, counts: [2, 3, 4] },
    waypoints: { id: 'waypoints', name: 'Waypoints', version: 1, counts: [2, 3, 4] },
    wordFerries: { id: 'word-ferries', name: 'Word Ferries', version: 1, counts: [2, 3, 4] }
} as const;

export const goGames = [serverGames.go, serverGames.go13, serverGames.go19] as const;
export const stigespillGames = [serverGames.stigespill, serverGames.stigespillTactical] as const;

export const tableGames = [
    checkersGame,
    serverGames.battleship,
    serverGames.dominoes,
    serverGames.blackHole,
    serverGames.stigespill,
    serverGames.mistPatrol,
    serverGames.signalRuns,
    serverGames.harborTiles,
    serverGames.sugoroku,
    serverGames.stigespillTactical,
    serverGames.festivalFaces,
    serverGames.ridgeLines,
    serverGames.nightMarket,
    serverGames.waypoints,
    serverGames.lanternCase,
    serverGames.wordFerries,
    hexGame,
    reversiGame,
    fourInARowGame,
    morrisGame,
    mancalaGame,
    hnefataflGame,
    serverGames.ludo,
    serverGames.chineseCheckers,
    backgammonGame,
    chessGame,
    shogiGame,
    xiangqiGame,
    ...goGames
] as const;

export const nightGames = Object.fromEntries(tableGames.map(({ id, name }) => [id, name])) as {
    [Game in typeof tableGames[number] as Game['id']]: Game['name'];
};
export type NightGame = keyof typeof nightGames;

export function isEventGame(activity: ApiJsonValue | undefined): activity is NightGame {
    return tableGames.some(({ id }) => id === activity);
}

/** Both the event policy and the player's move list must name the same rules. */
export function tableRulesId(game: NightGame) {
    const title = tableGames.find(({ id }) => id === game);
    if (!title) {
        throw new TypeError('Unknown Table game.');
    }
    return `${game}.v${title.version}`;
}
