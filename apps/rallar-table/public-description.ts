import { festivalFacesMetadata } from './src/festival-faces/festival-faces-metadata.ts';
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
import { harborTilesMetadata } from './src/harbor-tiles/harbor-tiles-metadata.ts';
import { lanternCaseMetadata } from './src/lantern-case/lantern-case-metadata.ts';
import { mistPatrolMetadata } from './src/mist-patrol/mist-patrol-metadata.ts';
import { nightMarketMetadata } from './src/night-market/night-market-metadata.ts';
import {
    battleshipGame,
    blackHoleGame,
    chineseCheckersGame,
    dominoesGame,
    goGames,
    ludoGame,
    stigespillGames,
    sugorokuGame
} from './src/party/games.ts';
import { ridgeLinesMetadata } from './src/ridge-lines/ridge-lines-metadata.ts';
import { signalRunsMetadata } from './src/signal-runs/signal-runs-metadata.ts';
import { waypointsMetadata } from './src/waypoints/waypoints-metadata.ts';
import { wordFerriesMetadata } from './src/word-ferries/word-ferries-metadata.ts';

export const publicDescription = {
    ...checkersGame,
    image: '/checkers.webp',
    objective: 'Jump your rival’s pieces and crown your kings.'
};

export const tableGames = [
    checkersGame,
    battleshipGame,
    dominoesGame,
    blackHoleGame,
    stigespillGames[0],
    mistPatrolMetadata,
    signalRunsMetadata,
    harborTilesMetadata,
    sugorokuGame,
    stigespillGames[1],
    festivalFacesMetadata,
    ridgeLinesMetadata,
    nightMarketMetadata,
    waypointsMetadata,
    lanternCaseMetadata,
    wordFerriesMetadata,
    hexGame,
    reversiGame,
    fourInARowGame,
    morrisGame,
    mancalaGame,
    hnefataflGame,
    ludoGame,
    chineseCheckersGame,
    backgammonGame,
    chessGame,
    shogiGame,
    xiangqiGame,
    ...goGames
] as const;

/** Both the event policy and the player's move list must name the same rules. */
export function tableRulesId(game: typeof tableGames[number]['id']) {
    const title = tableGames.find(({ id }) => id === game);
    if (!title) {
        throw new TypeError('Unknown Table game.');
    }
    return `${game}.v${title.version}`;
}
