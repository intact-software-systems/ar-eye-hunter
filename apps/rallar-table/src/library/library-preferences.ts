import { isApiJsonObject, type ApiJsonValue } from '@shared/api/api-json-value.ts';

import { catalogue, playerCounts } from '../catalogue.ts';
import type { Difficulty } from '../computer-match.tsx';
import { computerLevels } from './computer-levels.ts';

export interface PlayedGame {
    readonly id: string;
    readonly count: number;
    readonly seat: number;
    readonly level: Difficulty;
}

export interface SavedSetup extends PlayedGame {
    readonly owner: string;
}

export interface LibraryPreferences {
    readonly favorites: readonly string[];
    readonly recent: readonly PlayedGame[];
}

export function recordPlay(current: LibraryPreferences, game: PlayedGame): LibraryPreferences {
    return { ...current, recent: [game, ...current.recent.filter((entry) => entry.id !== game.id).slice(0, 2)] };
}

function readSetup(value: ApiJsonValue): PlayedGame | undefined {
    if (!isApiJsonObject(value)) {
        return;
    }
    const { id, count, seat } = value;
    const game = catalogue.find((game) => game.id === id);
    if (!game) {
        return;
    }
    const level = computerLevels.find((level) => level === value.level);
    if (!level || typeof count !== 'number' || !playerCounts(game).includes(count)) {
        return;
    }
    if (typeof seat !== 'number' || !Number.isInteger(seat) || seat < 0 || seat >= count) {
        return;
    }
    return { id: game.id, count, seat, level };
}

export function readLibraryPreferences(value: ApiJsonValue | undefined): LibraryPreferences {
    const favorites = new Set<string>();
    const recent: PlayedGame[] = [];
    if (isApiJsonObject(value)) {
        if (Array.isArray(value.favorites)) {
            for (const id of value.favorites) {
                if (typeof id === 'string' && catalogue.some((game) => game.id === id)) {
                    favorites.add(id);
                }
            }
        }
        if (Array.isArray(value.recent)) {
            for (const entry of value.recent) {
                const setup = readSetup(entry);
                if (setup && !recent.some((game) => game.id === setup.id)) {
                    recent.push(setup);
                }
                if (recent.length === 3) {
                    break;
                }
            }
        }
    }
    return { favorites: [...favorites], recent };
}
