import { supportAt } from '../terrain/voxel-world.ts';
import { destinationFor } from './autonomy.ts';
import { step } from './participant.ts';
import { intersects, overlapsWalker } from './physics/collision.ts';
import { aroundBranch } from './physics/fallen-branch.ts';
import { sweep } from './physics/sweep.ts';
import type { PlayObject } from './play-object.ts';

export function moveAutonomous(body: PlayObject, movement: Parameters<typeof destinationFor>[1], companion: boolean) {
    const { space } = movement;
    const options = body.item.abilities;
    const { x, z, yaw } = body.box;
    let to = body.box;
    if (options?.enabled.includes('Spin') && options.axis === 'y') {
        to = { ...to, yaw: yaw + options.spin * Math.PI * step / 180 };
    }
    const goal = body.routine
        ? body.routine.nextStep(body, space, movement.tick)
        : destinationFor(body, movement);
    if (body.routine?.watchingSunset) {
        // The evening light is at (25, -40) in the daylight orbit.
        const angle = -Math.atan2(25, 40) - body.driveYaw(yaw);
        const turn = Math.atan2(Math.sin(angle), Math.cos(angle));
        if (Math.abs(turn) > .001) {
            to = { ...to, yaw: yaw + Math.max(-.04, Math.min(.04, turn)) };
        }
    }
    if (goal) {
        const range = Math.hypot(goal.x - x, goal.z - z);
        if (range <= 0.00001) {
            return;
        }
        const speed = body.routine ? 1.8 : body.item.speed;
        const fraction = Math.min(1, step * speed / range);
        to = { ...to, x: x + (goal.x - x) * fraction, z: z + (goal.z - z) * fraction };
        if (companion && space.branch && space.branch.lift < 1) {
            to = aroundBranch(body.box, to);
        }
    }
    if (to !== body.box) {
        const { box, stopped } = sweep({
            from: body.box,
            to,
            driver: body,
            space: { ...space, floor: body.floor, objects: space.objects.filter((o) => o !== body) }
        });
        body.box = box;
        if (stopped && body.routine) {
            const { x, z } = body.routine.place;
            const walker = space.walkers.find((point) =>
                overlapsWalker(point, body.bottom, body.bounds.height) &&
                intersects(point, to, true) && intersects(point, { ...to, x, z }, true)
            );
            body.routine.blocked(box, walker);
        }
        const following = body.item.behavior?.kind === 'Follow' || options?.enabled.includes('Follow');
        if (body.item.travelDesign && (body.routine || following)) {
            body.groundMetres += Math.hypot(body.box.x - x, body.box.z - z);
        }
        if (space.terrain) {
            body.floor = supportAt({ world: space.terrain, point: body.box, feet: body.floor }) ?? body.floor;
        }
    }
}
