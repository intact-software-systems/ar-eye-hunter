import type { ApiJsonValue } from '@shared/api/api-json-value.ts';

import { inside } from '../terrain/voxel-world.ts';
import { COVE_GROUND } from '../world/cove.ts';
import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';

export interface MapPin extends GroundPoint {
    readonly id: string;
    readonly name: string;
}
export type PinChange = { readonly save: MapPin; } | { readonly remove: string; };

function validName(name: string) {
    return name.length > 0 && name.length <= 32 && !/[\r\n\t]/.test(name);
}
export function editPins(pins: readonly MapPin[], change: PinChange): readonly MapPin[] | string {
    if ('remove' in change) {
        const next = pins.filter((p) => p.id !== change.remove);
        return next.length === pins.length ? 'This pin is missing. Reopen the map.' : next;
    }
    const { id, x, z } = change.save;
    const name = change.save.name.trim();
    if (!validName(name)) {
        return 'Use a name between 1 and 32 characters.';
    }
    if (pins.some((p) => p.id === id)) {
        return 'This pin already exists.';
    }
    if (pins.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
        return 'Choose a different pin name.';
    }
    if (pins.length >= 32) {
        return 'Remove a pin first. This world holds 32 pins.';
    }
    return [...pins, { id, name, x, z }];
}

function validPoint(world: FjordWorld, value: ApiJsonValue | MapPin): value is MapPin {
    if (
        !value || typeof value !== 'object' || !('x' in value) || !('z' in value) || !('name' in value) ||
        !('id' in value)
    ) {
        return false;
    }
    const { id, x, z, name } = value;
    if (typeof x !== 'number' || !Number.isFinite(x) || typeof z !== 'number' || !Number.isFinite(z)) {
        return false;
    }
    if (typeof name !== 'string' || name.trim() !== name || typeof id !== 'string' || !id || id.length > 128) {
        return false;
    }
    return world.terrain
        ? inside(world.terrain, x, z)
        : Math.abs(x) <= COVE_GROUND[0].maxX && z >= COVE_GROUND[2].minZ && z <= COVE_GROUND[0].maxZ;
}

export function readPins(
    world: FjordWorld,
    value: ApiJsonValue | readonly MapPin[] | undefined
): readonly MapPin[] {
    if (value === undefined) {
        return [];
    }
    const issue = 'Saved pins could not be read. Your map is still available.';
    if (!Array.isArray(value) || value.length > 32) {
        throw new Error(issue);
    }
    let pins: readonly MapPin[] = [];
    for (const pin of value) {
        if (!validPoint(world, pin)) {
            throw new Error(issue);
        }
        const next = editPins(pins, { save: pin });
        if (typeof next === 'string') {
            throw new Error(issue);
        }
        pins = next;
    }
    return pins;
}
