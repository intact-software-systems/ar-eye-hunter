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

export function savedWorldLabel(worlds: readonly FjordWorld[], world: FjordWorld, current?: string) {
    if (world.id === current) {
        return 'This world · ' + world.name;
    }
    const name = world.name + ' · ' + world.objects.length + (world.objects.length === 1 ? ' object' : ' objects');
    const duplicate = worlds.some((slot) => slot.name === world.name && slot.id !== world.id);
    return duplicate ? name + ' · ' + (worlds.findIndex((slot) => slot.id === world.id) + 1) : name;
}
