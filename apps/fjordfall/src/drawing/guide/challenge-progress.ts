import { rallar } from '@shared-web/browser/rallar.ts';
import type { FjordWorld } from '../../world/fjord-world.ts';
import { achieved, type Adventure } from './adventures.ts';
import { challenges } from './starters.ts';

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
    challenge: typeof challenges[number];
    world: string;
    creation?: string;
}
export interface Practice {
    readonly world: string;
    readonly entry: Adventure;
    readonly hidden?: boolean;
}

export function hasCreation(world: FjordWorld, task: ChallengeTask) {
    return world.id === task.world &&
        world.objects.some((item) =>
            item.id === task.creation && item.abilities?.enabled.includes(task.challenge.ability)
        );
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
