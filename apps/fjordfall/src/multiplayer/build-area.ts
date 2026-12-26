import { jsonEquals } from '@shared/repository/state-utils.ts';

import { resolvedActions, SELF } from '../rules/object-rule.ts';
import { SPAWN } from '../world/cove.ts';
import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { computeFootprint, projectedRadius } from '../world/geometry/footprint.ts';

export const buildAreas = ['Anywhere', 'West half', 'East half', 'Near spawn'] as const;
export type BuildArea = typeof buildAreas[number];

function contains(area: BuildArea, x: number, z: number) {
    switch (area) {
        case 'Anywhere':
            return true;
        case 'West half':
            return x <= 0;
        case 'East half':
            return x >= 0;
        case 'Near spawn':
            return Math.abs(x - SPAWN.x) <= 12 && Math.abs(z - SPAWN.z) <= 12;
    }
}

export function fitsArea(area: BuildArea, item: WorldObject) {
    if (area === 'Anywhere') {
        return true;
    }
    const box = computeFootprint(item);
    const x = projectedRadius(box, 0), z = projectedRadius(box, Math.PI / 2);
    return contains(area, box.x - x, box.z - z) && contains(area, box.x + x, box.z + z);
}

function localTerrain(area: BuildArea, before: FjordWorld['terrain'], after: FjordWorld['terrain']) {
    if (before === after) {
        return true;
    }
    if (!before || !after) {
        return false;
    }
    const { edits, ...settings } = before;
    const { edits: next, ...proposed } = after;
    if (!jsonEquals(settings, proposed)) {
        return false;
    }
    for (const key of new Set([...Object.keys(edits), ...Object.keys(next)])) {
        if (edits[key] === next[key]) {
            continue;
        }
        const [x, , z] = key.split(',').map(Number);
        if (!contains(area, x, z) || !contains(area, x + 1, z + 1)) {
            return false;
        }
    }
    return true;
}

export function withinBuildArea(area: BuildArea, current: FjordWorld, next: FjordWorld) {
    if (area === 'Anywhere') {
        return true;
    }
    const { objects, terrain, sketch, ...settings } = current;
    const { objects: proposed, terrain: land, sketch: drawing, ...changes } = next;
    if (!jsonEquals(settings, changes) || !localTerrain(area, terrain, land)) {
        return false;
    }
    const original = new Map(objects.map((item, index) => [item.id, { item, index }]));
    const targets = new Map(proposed.map((item) => [item.id, item]));
    let lastIndex = -1;
    for (const item of proposed) {
        const previous = original.get(item.id);
        if (previous) {
            if (previous.index <= lastIndex) {
                return false;
            }
            lastIndex = previous.index;
            original.delete(item.id);
        }
        if (jsonEquals(item, previous?.item)) {
            continue;
        }
        if (!fitsArea(area, item) || previous && !fitsArea(area, previous.item)) {
            return false;
        }
        for (const id of changedLinks(previous?.item, item)) {
            const target = targets.get(id);
            if (target && !fitsArea(area, target)) {
                return false;
            }
        }
    }
    for (const { item } of original.values()) {
        if (!fitsArea(area, item)) {
            return false;
        }
    }
    return true;
}

function* changedLinks(before: WorldObject | undefined, item: WorldObject) {
    if (!jsonEquals(before?.rules, item.rules) || !jsonEquals(before?.disabledRules, item.disabledRules)) {
        for (const action of resolvedActions(item)) {
            if (action.target !== SELF) {
                yield action.target;
            }
        }
    }
    if (item.behavior && !jsonEquals(before?.behavior, item.behavior)) {
        yield item.behavior.target;
        yield item.behavior.destination;
    }
    if (item.abilities?.destination && item.abilities.destination !== before?.abilities?.destination) {
        yield item.abilities.destination;
    }
}
