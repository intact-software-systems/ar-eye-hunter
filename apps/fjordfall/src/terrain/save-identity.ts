import { useSyncExternalStore } from 'react';

import type { CompanionChoice } from '../world/companion-choice.ts';
import {
    createObject,
    type FjordWorld,
    type WorldObject
} from '../world/fjord-world.ts';
import type { Studio } from '../world/studio.ts';

export function useSaveRoster(studio: Studio) {
    const { subscribe, snapshot } = studio.companion;
    return useSyncExternalStore(subscribe, snapshot, snapshot);
}

interface SaveIdentity {
    readonly item: WorldObject;
    readonly label: string;
}

export function resolveFriendHome(
    world: FjordWorld,
    { bond, friends }: CompanionChoice.Roster
): SaveIdentity | undefined {
    for (const friend of [bond, ...friends]) {
        if (friend?.world !== world.id) {
            continue;
        }
        const item = world.objects.find((object) => object.id === friend.object);
        if (item) {
            return { item, label: 'Friend’s home' };
        }
    }
}

export function resolveSaveIdentity(world: FjordWorld, roster: CompanionChoice.Roster): SaveIdentity | undefined {
    const home = resolveFriendHome(world, roster);
    if (home) {
        return home;
    }
    const last = world.objects.at(-1);
    if (last) {
        return { item: last, label: world.objects.length === 1 ? 'Placed' : world.objects.length + ' placed' };
    }
    if (world.sketch.grid.some(Boolean) || Object.keys(world.sketch.overrides).length) {
        return { item: createObject(world, 'preview', { x: 0, z: 0 }), label: 'On paper' };
    }
}
