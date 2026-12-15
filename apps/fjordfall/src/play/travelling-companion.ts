import { defaults } from '../abilities/ability.ts';
import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import { findSpot } from '../world/find-spot.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { computeFootprint } from '../world/footprint.ts';
import { defaultBehavior } from './autonomy.ts';
import { verticalFovDegrees } from './visibility.ts';

// An invitation borrows the drawing and its appearance, never bindings to the original project.
export function companionModel(source: WorldObject): WorldObject {
    const { group, libraryVersion, disabledRules, swim, behavior, physics, camera, ...drawing } = source;
    const size = computeSize(computeVolume(source.sketch));
    const scale = Math.max(.5, Math.min(source.scale ?? 1, 1.2 / Math.max(size.width, size.height, size.depth)));
    return {
        ...drawing,
        scale,
        height: 0,
        speed: 5,
        solid: false,
        abilities: { ...defaults, enabled: ['Follow'] },
        rules: []
    };
}

// Large drawings hit the minimum saved scale. Leave room for their full silhouette on a phone.
function followingDistance(item: WorldObject) {
    const { width, depth } = computeFootprint(item);
    const radius = Math.hypot(width, depth) / 2;
    const portraitHalfWidth = .31 * Math.tan(verticalFovDegrees * Math.PI / 360);
    return Math.max(2.4, radius / portraitHalfWidth + .25);
}

export function followingCompanion(item: WorldObject) {
    return { ...item, behavior: { ...defaultBehavior(item), spacing: followingDistance(item) } };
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
    const visitor = companionModel(source);
    const range = Math.min(7, Math.max(3, followingDistance(visitor)));
    const pending = {
        ...visitor,
        id,
        x: player.x - range * Math.sin(player.yaw),
        z: player.z - range * Math.cos(player.yaw)
    };
    const search = { pending, radius: 10 - range };
    const road = findSpot(world, search, 'Road');
    const land = findSpot(world, search, 'Land');
    if (typeof road === 'string') {
        return typeof land === 'string' ? undefined : land;
    }
    const distance = (point: GroundPoint) => Math.hypot(point.x - pending.x, point.z - pending.z);
    return typeof land === 'string' || distance(road) <= distance(land) ? road : land;
}
