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

const dice = 'It rolls dice, and the moves of the players cannot say what the dice show.';
const deal = 'It shuffles and deals values that the other player may not see.';

/**
 * The games that the standalone Game Night leaves out. It has no game server: both pages replay the moves from the
 * room's move list, which every player can read and which rolls no dice. A game that needs more waits here.
 */
const gamesBeyondReplay = {
    backgammon: dice,
    ludo: dice,
    stigespill: dice,
    'stigespill-tactical': dice,
    sugoroku: dice,
    dominoes: deal,
    'festival-faces': deal,
    'lantern-case': deal,
    'signal-runs': deal,
    waypoints: deal,
    'word-ferries': deal,
    battleship: 'Each player places a fleet that the other may not see.',
    'mist-patrol': 'Each player moves patrols that the other may not see.'
} as const satisfies Partial<Record<NightGame, string>>;

export type ReplayedGame = Exclude<NightGame, keyof typeof gamesBeyondReplay>;

/** The games of the standalone Game Night, in the order of `tableGames`. */
export const replayedGames = tableGames.filter((game) => isReplayedGame(game.id)) as readonly Extract<
    typeof tableGames[number],
    { readonly id: ReplayedGame; }
>[];

/**
 * Raise a game's number when two pages would replay the same court moves differently. The `version` of the game itself
 * counts for tables of friends, whose moves travel another way.
 */
const courtRulesVersions: Readonly<Record<ReplayedGame, number>> = {
    checkers: 1,
    'black-hole': 1,
    'harbor-tiles': 1,
    'ridge-lines': 1,
    'night-market': 1,
    hex: 1,
    reversi: 1,
    'four-in-a-row': 1,
    'nine-mens-morris': 1,
    mancala: 1,
    hnefatafl: 1,
    'chinese-checkers': 1,
    chess: 1,
    shogi: 1,
    xiangqi: 1,
    go: 1,
    'go-13': 1,
    'go-19': 1
};

export function isReplayedGame(activity: ApiJsonValue | undefined): activity is ReplayedGame {
    return isEventGame(activity) && !(activity in gamesBeyondReplay);
}

/** Names the rules that both pages replay. The event policy and the move list must agree on it. */
export function toTableRulesId(game: ReplayedGame) {
    return game + '.v' + courtRulesVersions[game];
}

/** Where Table opens a seat of the standalone Game Night. */
export function toTableCourtPath(game: ReplayedGame) {
    return game === 'checkers' ? '/checkers-court' : '/table-court/' + game;
}
