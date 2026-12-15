import { defaults } from '../abilities/ability.ts';
import { findSpot } from '../world/find-spot.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';

// An invitation borrows the drawing and its appearance, never bindings to the original project.
export function companionModel(source: WorldObject): WorldObject {
    const { group, libraryVersion, disabledRules, swim, behavior, physics, camera, ...drawing } = source;
    return {
        ...drawing,
        height: 0,
        speed: 5,
        solid: false,
        abilities: { ...defaults, enabled: ['Follow'] },
        rules: []
    };
}

export function visitingCompanion(
    world: FjordWorld,
    source: WorldObject,
    player: GroundPoint & { readonly yaw: number; }
) {
    let id = 'visiting-companion';
    while (world.objects.some((item) => item.id === id)) {
        id += '-';
    }
    const pending = {
        ...companionModel(source),
        id,
        x: player.x - 3 * Math.sin(player.yaw),
        z: player.z - 3 * Math.cos(player.yaw)
    };
    const search = { pending, radius: 8 };
    const road = findSpot(world, search, 'Road');
    const land = findSpot(world, search, 'Land');
    if (typeof road === 'string') {
        return typeof land === 'string' ? undefined : land;
    }
    const distance = (point: GroundPoint) => Math.hypot(point.x - pending.x, point.z - pending.z);
    return typeof land === 'string' || distance(road) <= distance(land) ? road : land;
}
