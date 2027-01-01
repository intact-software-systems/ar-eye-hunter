import { rallar } from '@shared-web/browser/rallar.ts';

import type { FjordWorld, WorldObject } from '../../world/fjord-world.ts';
import { achieved, type Adventure } from './adventures.ts';
import type { challenges } from './starters.ts';

export async function progress(keys: readonly string[]) {
    const store = await rallar.data.open<boolean>('learning', {
        dbName: 'fjordfall-learning',
        scope: 'app',
        durability: 'write-through',
        hydrate: 'lazy',
        sync: false
    });
    try {
        for (const key of keys) {
            await store.set(key, true);
        }
        return (await store.getEntries()).filter(([, done]) => done).map(([name]) => name);
    }
    finally {
        await store.close();
    }
}

export interface ChallengeTask {
    readonly challenge: typeof challenges[number];
    readonly world: string;
    readonly creation?: string;
}
export interface Practice {
    readonly world: string;
    readonly entry: Adventure;
    readonly hidden?: boolean;
}

export function hasChallengeAbility(item: WorldObject, ability: ChallengeTask['challenge']['ability']) {
    return !!item.abilities?.enabled.includes(ability) ||
        (ability === 'Follow' && item.behavior?.kind === 'Follow' && !item.behavior.target);
}

export function hasCreation(world: FjordWorld, task: ChallengeTask) {
    return world.id === task.world &&
        world.objects.some((item) => item.id === task.creation && hasChallengeAbility(item, task.challenge.ability));
}

interface SavedChallenges {
    readonly waiting: Map<string, ChallengeTask | Practice>;
    readonly world: FjordWorld;
    readonly worlds: readonly FjordWorld[];
    readonly keys: Set<string>;
}

export function collectSavedChallenges({ waiting, world, worlds, keys }: SavedChallenges) {
    for (const [id, candidate] of waiting) {
        const saved = worlds.find((slot) => slot.id === candidate.world);
        if (
            saved &&
            ('entry' in candidate ? achieved(candidate.entry.name, saved) : hasCreation(saved, candidate))
        ) {
            keys.add('entry' in candidate ? candidate.entry.name : candidate.challenge.name);
            waiting.delete(id);
        }
        else if (candidate.world === world.id && worlds.includes(world)) {
            // The placement was undone before the final save.
            waiting.delete(id);
        }
    }
}
