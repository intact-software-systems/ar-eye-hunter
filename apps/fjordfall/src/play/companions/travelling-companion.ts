import { defaults } from '../../abilities/ability.ts';
import { travelParts } from '../../abilities/travel/travel-parts.ts';
import { computeSize, computeVolume } from '../../drawing/extrusion.ts';
import type { Adventure } from '../../games/create-adventure.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../../world/fjord-world.ts';
import { computeFootprint } from '../../world/geometry/footprint.ts';
import { findSpot } from '../../world/release/find-spot.ts';
import { defaultBehavior } from '../autonomy.ts';
import { step } from '../participant.ts';
import type { PlayObject } from '../play-object.ts';
import { verticalFovDegrees } from '../visibility.ts';

// An invitation borrows the drawing and its appearance, never bindings to the original project.
export function companionModel(source: WorldObject, scoutSpan?: number): WorldObject {
    const { group, libraryVersion, disabledRules, swim, behavior, physics, camera, ...drawing } = source;
    const size = computeSize(computeVolume(source.sketch));
    const span = Math.max(size.width, size.height, size.depth);
    // A scout in chase view must leave room for the quest strip and the ride.
    const scale = scoutSpan
        ? scoutSpan / span
        : Math.max(.5, Math.min(source.scale ?? 1, 1.2 / span));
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

// A borrowed travelling companion shares the portrait view with the ride.
// The original drawing can use the full width, but its saved spacing must be whole metres.
export function computeFollowingDistance(item: WorldObject, purpose: 'Travelling' | 'Powers') {
    const { width, depth } = computeFootprint(item);
    const radius = Math.hypot(width, depth) / 2;
    const aspect = purpose === 'Travelling' ? .31 : 9 / 16;
    const portraitHalfWidth = aspect * Math.tan(verticalFovDegrees * Math.PI / 360);
    const distance = radius / portraitHalfWidth + .25;
    return purpose === 'Travelling' ? Math.max(2.4, distance) : Math.min(50, Math.max(2, Math.ceil(distance)));
}

export type CompanionMovement = 'Ground' | 'Fly' | 'Swim';

export function restingCompanion(source: WorldObject): WorldObject {
    const { abilities, ...rest } = companionModel(source);
    return rest;
}

export function followingCompanion(item: WorldObject, movement: CompanionMovement, withoutWings = false): WorldObject {
    if (movement === 'Swim') {
        const { abilities, travelDesign, ...drawing } = item;
        return { ...drawing, swim: { mode: 'Free swim', radius: 6, route: [], personality: 'Friendly' } };
    }
    if (movement === 'Fly') {
        const { abilities, travelDesign, ...drawing } = item;
        if (withoutWings) {
            return drawing;
        }
        return { ...drawing, travelDesign: { version: 1, wings: travelDesign?.wings ?? travelParts.wings } };
    }
    return { ...item, behavior: { ...defaultBehavior(item), spacing: computeFollowingDistance(item, 'Travelling') } };
}

interface ArrivingCompanionInput {
    readonly world: FjordWorld;
    readonly source: WorldObject;
    readonly here: boolean;
    readonly player: GroundPoint & { readonly yaw: number; };
    readonly movement: CompanionMovement;
}

export function arrivingCompanion({ world, source, here, player, movement }: ArrivingCompanionInput) {
    const visitor = companionModel(source, world.game ? movement === 'Swim' ? 1.25 : .68 : undefined);
    const range = Math.min(7, Math.max(3, computeFollowingDistance(visitor, 'Travelling')));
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
        light: world.game ? '#805432' : visitor.light,
        id,
        x: player.x - range * Math.sin(player.yaw),
        z: player.z - range * Math.cos(player.yaw)
    };
    if (world.game || movement !== 'Ground') {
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

interface FlyAlongsideInput {
    readonly body: PlayObject;
    readonly leader: GroundPoint & { readonly y: number; readonly yaw: number; };
    readonly terrain: FjordWorld['terrain'];
    readonly arrival: boolean;
}

export function flightReach(body: PlayObject) {
    const size = body.travelSize ?? body.box;
    return Math.max(7, Math.hypot(size.width, size.depth) * 3.4);
}

export function flyAlongside({ body, leader, terrain, arrival }: FlyAlongsideInput) {
    const reach = flightReach(body);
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

export function adventureMovement(adventure: Adventure, movement: CompanionMovement): CompanionMovement {
    const overWater = adventure === 'The Lost Lighthouse' || adventure === 'The Flooded Village';
    if (adventure === 'Cloud Kingdom' || overWater && movement === 'Ground') {
        return 'Fly';
    }
    const onLand = adventure === 'Rescue' || adventure === 'Dragon Island' || adventure === 'The Enchanted Forest' ||
        adventure === 'The Forgotten Valley';
    return onLand && movement === 'Swim' ? 'Ground' : movement;
}

interface ScoutAheadInput {
    readonly body: PlayObject;
    readonly leader: FlyAlongsideInput['leader'];
    readonly arrival: boolean;
    readonly movement: CompanionMovement;
    readonly target: GroundPoint | undefined;
}

export function scoutAhead({ body, leader, target, movement, arrival }: ScoutAheadInput) {
    const yaw = target ? Math.atan2(leader.x - target.x, leader.z - target.z) : leader.yaw;
    const distance = target ? Math.min(4, Math.hypot(target.x - leader.x, target.z - leader.z)) : 2;
    const x = leader.x - Math.sin(yaw) * distance - Math.cos(yaw) * .95;
    const z = leader.z - Math.cos(yaw) * distance + Math.sin(yaw) * .95;
    const delta = Math.hypot(x - body.box.x, z - body.box.z);
    const ratio = arrival ? 1 : Math.min(1, 10 * step / Math.max(.01, delta));
    body.box = { ...body.box, x: body.box.x + (x - body.box.x) * ratio, z: body.box.z + (z - body.box.z) * ratio, yaw };
    body.altitude = movement === 'Fly' ? leader.y + .8 : 0;
    if (!arrival && movement === 'Ground') {
        body.groundMetres += delta * ratio;
    }
}
