import { defaults } from '../abilities/ability.ts';
import { travelParts } from '../abilities/travel-parts.ts';
import { computeSize, computeVolume } from '../drawing/extrusion.ts';
import type { Adventure } from '../games/create-adventure.ts';
import { swimmingWater } from '../terrain/swimming-water.ts';
import { groundLevel } from '../terrain/voxel-world.ts';
import { findSpot } from '../world/find-spot.ts';
import type { FjordWorld, GroundPoint, WorldObject } from '../world/fjord-world.ts';
import { computeFootprint } from '../world/footprint.ts';
import { defaultBehavior } from './autonomy.ts';
import { step } from './participant.ts';
import type { PlayObject, PlaySpace } from './play-space.ts';
import { canSwim } from './swim.ts';
import { verticalFovDegrees } from './visibility.ts';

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

// Large drawings hit the minimum saved scale. Leave room for their full silhouette on a phone.
function followingDistance(item: WorldObject) {
    const { width, depth } = computeFootprint(item);
    const radius = Math.hypot(width, depth) / 2;
    const portraitHalfWidth = .31 * Math.tan(verticalFovDegrees * Math.PI / 360);
    return Math.max(2.4, radius / portraitHalfWidth + .25);
}

export type CompanionMovement = 'Ground' | 'Fly' | 'Swim';

export function followingCompanion(item: WorldObject, movement: CompanionMovement): WorldObject {
    if (movement === 'Swim') {
        const { abilities, travelDesign, ...drawing } = item;
        return { ...drawing, swim: { mode: 'Free swim', radius: 6, route: [], personality: 'Friendly' } };
    }
    if (movement === 'Fly') {
        const { abilities, ...drawing } = item;
        return { ...drawing, travelDesign: { version: 1, wings: item.travelDesign?.wings ?? travelParts.wings } };
    }
    return { ...item, behavior: { ...defaultBehavior(item), spacing: followingDistance(item) } };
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

export function flyAlongside({ body, leader, terrain, arrival }: FlyAlongsideInput) {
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

interface SwimAlongsideInput {
    readonly body: PlayObject;
    readonly space: PlaySpace;
    readonly leader: GroundPoint & { readonly y: number; readonly yaw: number; };
    readonly waiting: boolean;
    readonly tick: number;
}

// Find a channel on entry or after losing the player. Between arrivals each stroke
// must fit in the water, including the full turning radius and the player's depth.
export function swimAlongside({ body, space, leader, waiting, tick }: SwimAlongsideInput) {
    if (!space.terrain) {
        return false;
    }
    const reach = Math.max(5, Math.hypot(body.box.width, body.box.depth) * 3.3);
    const dx = leader.x - reach * Math.sin(leader.yaw) + .18 * Math.cos(leader.yaw) - body.box.x;
    const dz = leader.z - reach * Math.cos(leader.yaw) - .18 * Math.sin(leader.yaw) - body.box.z;
    const surface = -body.bounds.height - .13;
    const depth = Math.min(surface, leader.y - body.bounds.y);
    // Keep enough water between a shore viewer and the drawing for the sightline to clear the bank.
    const terrain = space.terrain;
    const clearBank = (box: PlayObject['box']) => {
        if (leader.y <= 0) {
            return true;
        }
        const fraction = leader.y / (leader.y - surface);
        const crossing = {
            x: leader.x + (box.x - leader.x) * fraction,
            z: leader.z + (box.z - leader.z) * fraction
        };
        return swimmingWater(terrain, crossing, {
            radius: Math.hypot(box.width, box.depth) / 2 + .55,
            height: 1
        });
    };
    if (waiting || Math.hypot(body.box.x - leader.x, body.box.z - leader.z) > 16) {
        if (tick % 30) {
            return false;
        }
        for (let radius = reach; radius <= 16; radius += 1) {
            for (let i = 0; i < 24; i++) {
                const angle = leader.yaw + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 12;
                const box = {
                    ...body.box,
                    x: leader.x - radius * Math.sin(angle),
                    z: leader.z - radius * Math.cos(angle),
                    yaw: angle
                };
                if (canSwim(body, space, { box, altitude: surface }) && clearBank(box)) {
                    body.box = box;
                    body.floor = 0;
                    body.altitude = canSwim(body, space, { box, altitude: depth }) ? depth : surface;
                    return true;
                }
            }
        }
        return false;
    }
    const distance = Math.hypot(dx, dz);
    const ratio = Math.min(1, step * 12 / Math.max(.01, distance));
    const broadside = Math.atan2(leader.x - body.box.x, leader.z - body.box.z);
    const yaw = distance > .05 ? Math.atan2(dz, -dx) : broadside;
    const box = { ...body.box, x: body.box.x + dx * ratio, z: body.box.z + dz * ratio, yaw };
    const altitude = body.altitude + Math.max(-10 * step, Math.min(10 * step, depth - body.altitude));
    if (!clearBank(box)) {
        const resting = { ...body.box, yaw: broadside };
        if (canSwim(body, space, { box: resting, altitude: body.altitude })) {
            body.box = resting;
        }
        return true;
    }
    if (canSwim(body, space, { box, altitude })) {
        body.box = box;
        body.altitude = altitude;
        body.swimTicks++;
    }
    else if (canSwim(body, space, { box, altitude: surface })) {
        body.box = box;
        body.altitude = surface;
    }
    return true;
}

export function adventureMovement(adventure: Adventure, movement: CompanionMovement): CompanionMovement {
    if (adventure === 'The Lost Lighthouse' && movement === 'Ground') {
        return 'Fly';
    }
    return adventure === 'Rescue' && movement === 'Swim' ? 'Ground' : movement;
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
