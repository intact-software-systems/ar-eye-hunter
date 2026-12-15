import { defaults } from '../abilities/ability.ts';
import { travelParts } from '../abilities/travel-parts.ts';
import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import { groundLevel } from '../terrain/voxel-world.ts';
import { findSpot } from '../world/find-spot.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { computeFootprint } from '../world/footprint.ts';
import { defaultBehavior } from './autonomy.ts';
import { step } from './participant.ts';
import type { PlayObject } from './play-space.ts';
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

export type CompanionMovement = 'Ground' | 'Fly' | 'Swim';

export function followingCompanion(item: WorldObject, movement: CompanionMovement): WorldObject {
    if (movement === 'Fly') {
        const { abilities, ...drawing } = item;
        return { ...drawing, travelDesign: { version: 1, wings: item.travelDesign?.wings ?? travelParts.wings } };
    }
    return { ...item, behavior: { ...defaultBehavior(item), spacing: followingDistance(item) } };
}

export function arrivingCompanion(
    world: FjordWorld,
    source: WorldObject,
    here: boolean,
    player: GroundPoint & { readonly yaw: number; },
    movement: CompanionMovement
) {
    const visitor = companionModel(source);
    const range = Math.min(7, Math.max(3, followingDistance(visitor)));
    const distanceHome = Math.hypot(source.x - player.x, source.z - player.z);
    if (here && distanceHome >= range) {
        return visitor;
    }
    let id = source.id;
    if (!here) {
        id = 'visiting-companion';
        while (world.objects.some((item) => item.id === id)) {
            id += '-';
        }
    }
    const pending = {
        ...visitor,
        id,
        x: player.x - range * Math.sin(player.yaw),
        z: player.z - range * Math.cos(player.yaw)
    };
    if (movement !== 'Ground') {
        return pending;
    }
    const search = { pending, radius: 10 - range };
    const road = findSpot(world, search, 'Road');
    const land = findSpot(world, search, 'Land');
    const distance = (point: GroundPoint) => Math.hypot(point.x - pending.x, point.z - pending.z);
    const spot = [road, land].filter((candidate) => typeof candidate !== 'string')
        .sort((a, b) => distance(a) - distance(b))[0];
    if (here && (!spot || Math.hypot(spot.x - player.x, spot.z - player.z) <= distanceHome)) {
        return visitor;
    }
    return spot;
}

export function flyAlongside(
    body: PlayObject,
    leader: GroundPoint & { y: number; yaw: number; },
    terrain: FjordWorld['terrain'],
    arrival = false
) {
    const size = body.travelSize ?? body.box;
    const reach = Math.max(7, Math.hypot(size.width, size.depth) * 3.4);
    const right = reach * .045;
    const dx = leader.x - reach * Math.sin(leader.yaw) + right * Math.cos(leader.yaw) - body.box.x;
    const dz = leader.z - reach * Math.cos(leader.yaw) - right * Math.sin(leader.yaw) - body.box.z;
    const ratio = arrival ? 1 : Math.min(1, step * 24 / Math.max(.01, Math.hypot(dx, dz)));
    const box = { ...body.box, x: body.box.x + dx * ratio, z: body.box.z + dz * ratio, yaw: leader.yaw };
    const ground = terrain ? groundLevel(terrain, box) : 0;
    const target = Math.max(ground + .4, leader.y + .4 - body.bounds.y);
    const y = arrival ? target : body.elevation + Math.max(-16 * step, Math.min(16 * step, target - body.elevation));
    body.box = box;
    body.floor = ground;
    body.altitude = Math.max(.4, y - ground);
}
