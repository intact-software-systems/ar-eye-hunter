import { festivalFacesMetadata } from '../festival-faces/festival-faces-metadata.ts';
import {
    backgammonGame,
    checkersGame,
    fourInARowGame,
    hexGame,
    mancalaGame,
    morrisGame,
    reversiGame
} from '../games.ts';
import { harborTilesMetadata } from '../harbor-tiles/harbor-tiles-metadata.ts';
import { lanternCaseMetadata } from '../lantern-case/lantern-case-metadata.ts';
import { mistPatrolMetadata } from '../mist-patrol/mist-patrol-metadata.ts';
import { nightMarketMetadata } from '../night-market/night-market-metadata.ts';
import {
    battleshipGame,
    blackHoleGame,
    chineseCheckersGame,
    dominoesGame,
    goGames,
    ludoGame,
    stigespillGames,
    sugorokuGame
} from '../party/games.ts';
import { ridgeLinesMetadata } from '../ridge-lines/ridge-lines-metadata.ts';
import { signalRunsMetadata } from '../signal-runs/signal-runs-metadata.ts';
import { waypointsMetadata } from '../waypoints/waypoints-metadata.ts';
import { wordFerriesMetadata } from '../word-ferries/word-ferries-metadata.ts';

const standardLevels = ['Easy', 'Medium', 'Hard'] as const;
export const extendedLevels = ['Beginner', ...standardLevels, 'Expert'] as const;
const qualifiedGames = new Set<string>([
    backgammonGame.id,
    checkersGame.id,
    fourInARowGame.id,
    hexGame.id,
    mancalaGame.id,
    morrisGame.id,
    reversiGame.id,
    battleshipGame.id,
    blackHoleGame.id,
    chineseCheckersGame.id,
    dominoesGame.id,
    ...goGames.map((game) => game.id),
    ludoGame.id,
    harborTilesMetadata.id,
    mistPatrolMetadata.id,
    festivalFacesMetadata.id,
    ridgeLinesMetadata.id,
    nightMarketMetadata.id,
    waypointsMetadata.id,
    lanternCaseMetadata.id,
    wordFerriesMetadata.id,
    signalRunsMetadata.id,
    sugorokuGame.id,
    ...stigespillGames.map((game) => game.id)
]);

export function levelsFor(id: string): readonly (typeof extendedLevels)[number][] {
    return qualifiedGames.has(id) ? extendedLevels : standardLevels;
}
