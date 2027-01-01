import { jsonEquals } from '@shared/repository/state-utils.ts';

import type { FjordWorld, WorldObject } from '../world/fjord-world.ts';
import { type BuildArea } from './build-area.ts';
import type { Membership, ObjectAccess } from './host-permissions.ts';

function protectedDesignFields(
    { sketch, light, paintProperties, surface, surfaceEffects, ...protectedFields }: WorldObject
) {
    return protectedFields;
}

export const drawingRoles: ReadonlySet<string | undefined> = new Set(['Builder', 'Designer']);

export function designOnly(current: FjordWorld, next: FjordWorld) {
    const { sketch, objects, ...worldSettings } = current;
    const { sketch: nextSketch, objects: proposed, ...nextSettings } = next;
    return jsonEquals(worldSettings, nextSettings) && objects.length === proposed.length &&
        objects.every((item, index) =>
            item === proposed[index] || jsonEquals(protectedDesignFields(item), protectedDesignFields(proposed[index]))
        );
}

export function editRefusal(role: Membership['role'] | 'Owner' | undefined, area: BuildArea, locked: boolean) {
    if (!locked && (role === 'Spectator' || role === 'Player')) {
        return role + ' access. Ask the owner for Designer or Builder access to edit.';
    }

    if (!locked && area !== 'Anywhere') {
        return role + ' access · ' + area + '. Keep edits inside your area or ask the owner about restrictions.';
    }
    if (!locked && role === 'Designer') {
        return 'Designer access. Draw or reshape unlocked creations. Ask the owner for Builder access to do more.';
    }
    return 'Editing is paused or this creation is locked.';
}

export function preservesLocks(
    current: FjordWorld,
    next: FjordWorld,
    access: { locks: ReadonlyMap<string, ObjectAccess>; owns: (lock: ObjectAccess) => boolean; }
) {
    for (const [object, lock] of access.locks) {
        if (access.owns(lock)) {
            continue;
        }
        if (!jsonEquals(current.objects.find((o) => o.id === object), next.objects.find((o) => o.id === object))) {
            return false;
        }
    }
    return true;
}
