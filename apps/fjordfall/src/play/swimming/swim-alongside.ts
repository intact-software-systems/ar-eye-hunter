import { TurnFollower } from '../../parts/follow-turns.ts';
import { swimmingWater } from '../../terrain/swimming-water.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { step } from '../participant.ts';
import type { PlaySpace } from '../physics/play-space.ts';
import type { PlayObject } from '../play-object.ts';
import { canSwim } from './swimming-space.ts';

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
    const channel = { body, space, leader, surface, depth, terrain: space.terrain };
    if (waiting || Math.hypot(body.box.x - leader.x, body.box.z - leader.z) > 16) {
        if (tick % 30) {
            return false;
        }
        return findChannel(channel, reach);
    }
    const distance = Math.hypot(dx, dz);
    const ratio = Math.min(1, step * 12 / Math.max(.01, distance));
    const broadside = Math.atan2(leader.x - body.box.x, leader.z - body.box.z);
    const yaw = distance > .05 ? Math.atan2(dz, -dx) : broadside;
    const box = { ...body.box, x: body.box.x + dx * ratio, z: body.box.z + dz * ratio, yaw };
    const altitude = body.altitude + Math.max(-10 * step, Math.min(10 * step, depth - body.altitude));
    if (!clearBank(channel, box)) {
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

interface CompanionChannel {
    readonly body: PlayObject;
    readonly space: PlaySpace;
    readonly leader: SwimAlongsideInput['leader'];
    readonly surface: number;
    readonly depth: number;
    readonly terrain: NonNullable<PlaySpace['terrain']>;
}

// Keep enough water between a shore viewer and the drawing for the sightline to clear the bank.
function clearBank({ leader, terrain, surface }: CompanionChannel, box: PlayObject['box']) {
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
}

function findChannel(channel: CompanionChannel, reach: number) {
    const { body, space, leader, surface, depth } = channel;
    for (let radius = reach; radius <= 16; radius += 1) {
        for (let i = 0; i < 24; i++) {
            const angle = leader.yaw + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 12;
            const box = {
                ...body.box,
                x: leader.x - radius * Math.sin(angle),
                z: leader.z - radius * Math.cos(angle),
                yaw: angle
            };
            if (canSwim(body, space, { box, altitude: surface }) && clearBank(channel, box)) {
                body.box = box;
                // Reappearing in another channel is a placement, not a stroke.
                if (body.turn) {
                    body.turn = new TurnFollower(box.yaw);
                }
                body.floor = 0;
                body.altitude = canSwim(body, space, { box, altitude: depth }) ? depth : surface;
                return true;
            }
        }
    }
    return false;
}
