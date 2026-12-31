import { festivalFacesMetadata } from '../festival-faces/festival-faces-metadata.ts';
import {
    checkersGame,
    fourInARowGame,
    hexGame,
    reversiGame
} from '../games.ts';
import { harborTilesMetadata } from '../harbor-tiles/harbor-tiles-metadata.ts';
import { mistPatrolMetadata } from '../mist-patrol/mist-patrol-metadata.ts';
import {
    blackHoleGame,
    stigespillGames,
    sugorokuGame
} from '../party/games.ts';
import { ridgeLinesMetadata } from '../ridge-lines/ridge-lines-metadata.ts';
import { signalRunsMetadata } from '../signal-runs/signal-runs-metadata.ts';

const standardLevels = ['Easy', 'Medium', 'Hard'] as const;
export const extendedLevels = ['Beginner', ...standardLevels, 'Expert'] as const;
const qualifiedGames = new Set<string>([
    checkersGame.id,
    fourInARowGame.id,
    hexGame.id,
    reversiGame.id,
    blackHoleGame.id,
    harborTilesMetadata.id,
    mistPatrolMetadata.id,
    festivalFacesMetadata.id,
    ridgeLinesMetadata.id,
    signalRunsMetadata.id,
    sugorokuGame.id,
    ...stigespillGames.map((game) => game.id)
]);

export function levelsFor(id: string): readonly (typeof extendedLevels)[number][] {
    return qualifiedGames.has(id) ? extendedLevels : standardLevels;
}
