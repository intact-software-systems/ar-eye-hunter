import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import type { FjordWorld } from '../../world/fjord-world.ts';

export function favouriteWorldIds(entries: readonly (readonly [string, ApiJsonValue])[]) {
    const ids = new Set<string>();
    for (const [key, active] of entries) {
        if (active === true && key.startsWith('world:') && key.length > 6) {
            ids.add(key.slice(6));
        }
    }
    return ids;
}

export function savedWorldName(worlds: readonly FjordWorld[], world: FjordWorld) {
    // Recency changes on every open. Rank namesakes by identity before filtering or limiting the list.
    const matches = worlds.filter((slot) => slot.name === world.name);
    if (matches.length < 2) {
        return world.name;
    }
    const number = 1 + matches.filter((slot) => slot.id < world.id).length;
    return 'Save ' + number + ' · ' + world.name;
}

export function savedWorldLabel(worlds: readonly FjordWorld[], world: FjordWorld, current?: string) {
    const name = savedWorldName(worlds, world);
    if (world.id === current) {
        return 'This world · ' + name;
    }
    return name + ' · ' + world.objects.length + (world.objects.length === 1 ? ' object' : ' objects');
}
