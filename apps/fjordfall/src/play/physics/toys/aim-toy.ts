import { groundLevel } from '../../../terrain/voxel-world.ts';
import { onGround, overlaps } from '../../../world/geometry/footprint.ts';
import type { Participant } from '../../participant.ts';
import type { PlayObject } from '../../play-object.ts';
import { blocked, type PlaySpace } from '../play-space.ts';
import { availableCargo } from '../sweep.ts';
import type { toyMoves } from './loose-toys.ts';

export interface Aim {
    readonly body: PlayObject;
    readonly x: number;
    readonly z: number;
    readonly bottom: number;
    readonly base?: PlayObject;
}

export function loose(body: PlayObject) {
    const { item } = body;
    return item.abilities?.enabled.includes('Pick up') && item.solid && !item.behavior &&
        !item.swim && !body.routine && !body.open && !body.broken;
}

export function aimToy(player: Participant, space: PlaySpace, choice: typeof toyMoves[number]): Aim | undefined {
    const body = player.held;
    if (!body || !loose(body)) {
        return;
    }
    const distance = Math.hypot(body.box.width, body.box.depth) / 2 +
        (choice === 'Place' ? 1.9 : choice === 'Roll' ? 4 : 5);
    const box = {
        ...body.box,
        x: player.pedestrian.x - Math.sin(player.yaw) * distance,
        z: player.pedestrian.z - Math.cos(player.yaw) * distance
    };
    const floor = space.terrain ? groundLevel(space.terrain, box) : onGround(box) ? 0 : undefined;
    if (floor === undefined || floor <= -256) {
        return;
    }
    let base: PlayObject | undefined;
    if (choice === 'Place') {
        for (const other of space.objects) {
            if (!loose(other) || !availableCargo(other, space) || !overlaps(other.box, box)) {
                continue;
            }
            if (!base || other.deck > base.deck) {
                base = other;
            }
        }
    }
    if (base) {
        box.x = base.box.x;
        box.z = base.box.z;
    }
    const bottom = base?.deck ?? floor;
    if (blocked(box, space, { height: body.bounds.height, bottom, altitude: 1 })) {
        return;
    }
    return { body, x: box.x, z: box.z, bottom, base };
}
