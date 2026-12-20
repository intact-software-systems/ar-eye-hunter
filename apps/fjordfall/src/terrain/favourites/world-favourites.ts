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

interface SavedWorldTitle {
    readonly label: string;
    readonly number: string | undefined;
}

export function savedWorldName(worlds: readonly FjordWorld[], world: FjordWorld) {
    return savedWorldTitle(worlds, world).label;
}

export function savedWorldTitle(worlds: readonly FjordWorld[], world: FjordWorld): SavedWorldTitle {
    const number = resolveSaveNumber(worlds, world);
    return { label: number ? 'Save ' + number + ' · ' + world.name : world.name, number };
}

function resolveSaveNumber(worlds: readonly FjordWorld[], world: FjordWorld) {
    const matches = worlds.filter((slot) => slot.name === world.name);
    // A title that looks like a generated label gets its own tag so it cannot impersonate another save.
    if (matches.length < 2 && !/^Save \d+ · /.test(world.name)) {
        return undefined;
    }
    const number = computeSaveNumber(world.id);
    const collisions = matches.filter((slot) => computeSaveNumber(slot.id) === number);
    if (collisions.length < 2) {
        return String(number);
    }

    // Retire the ambiguous number for everyone. Including the group size also retires the old
    // extensions if another collision arrives, so no new world inherits a previous label.
    const rank = 1 + collisions.filter((slot) => slot.id < world.id).length;
    const extension = collisions.length + String(rank).padStart(String(collisions.length).length, '0');
    return extension + String(number).padStart(6, '0');
}

function computeSaveNumber(id: string) {
    let hash = 2166136261;
    for (let index = 0; index < id.length; index++) {
        hash = Math.imul(hash ^ id.charCodeAt(index), 16777619);
    }
    return 1 + (hash >>> 0) % 100000;
}

export function savedWorldLabel(worlds: readonly FjordWorld[], world: FjordWorld, current?: string) {
    const name = savedWorldName(worlds, world);
    if (world.id === current) {
        return 'This world · ' + name;
    }
    return name + ' · ' + world.objects.length + (world.objects.length === 1 ? ' object' : ' objects');
}
