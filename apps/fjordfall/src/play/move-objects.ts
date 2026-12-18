import { supportAt } from '../terrain/voxel-world.ts';
import { destinationFor } from './autonomy.ts';
import { step, type Participant } from './participant.ts';
import { intersects, overlapsWalker } from './physics/collision.ts';
import { aroundBranch } from './physics/fallen-branch.ts';
import { followHoist } from './physics/hoist.ts';
import type { PlaySpace } from './physics/play-space.ts';
import { sweep } from './physics/sweep.ts';
import { unloadCargo } from './physics/unload-cargo.ts';
import type { PlayObject } from './play-object.ts';
import { swim, type SwimContext } from './swimming/swim.ts';
import type { Steering } from './swimming/swimmer-view.ts';

export function moveObjects(
    players: readonly Participant[],
    space: PlaySpace & {
        readonly call?: PlayObject;
        readonly companion?: PlayObject;
        readonly steering?: Steering;
        readonly feeding?: SwimContext['feeding'];
    },
    tick: number
) {
    // Publish the accepted grip before autonomous movers test their paths.
    for (const driver of space.occupied) {
        if (driver.hoist && driver.load) {
            followHoist(driver, driver.load);
        }
    }
    // Social swimmers all steer from the same tick, before any movement mutates a neighbour.
    const school = space.objects.some((body) => body.item.swim?.personality === 'Social')
        ? space.objects.filter((body) => body.item.swim && !body.broken).map((body) => body.box)
        : undefined;
    for (const body of space.objects) {
        if (body.postCar && body.postCar.stopUntil <= tick) {
            body.postCar = undefined;
        }
        const holder = players.find((player) => player.id === body.heldBy);
        if (holder) {
            const range = Math.hypot(body.box.width, body.box.depth) / 2 + 0.75;
            body.box = {
                ...body.box,
                x: holder.pedestrian.x - Math.sin(holder.yaw) * range,
                z: holder.pedestrian.z - Math.cos(holder.yaw) * range
            };
            body.floor = holder.floor;
            body.altitude = holder.altitude + 1;
            continue;
        }
        if (body.heldBy) {
            body.heldBy = '';
            body.altitude = 0;
        }
        if (
            body.item.id === 'mail-boat' && body.item.behavior?.kind === 'Carry' &&
            !space.objects.some((o) => o.item.id === 'port-light' && o.lit && !o.broken)
        ) {
            continue;
        }
        const options = body.item.abilities;
        if (body.carrier || body.broken || (space.occupied.has(body) && !options?.rideable)) {
            continue;
        }
        if (body.item.swim) {
            swim(body, { school, space, tick, step, players, steering: space.steering, feeding: space.feeding });
            continue;
        }
        if (
            options?.rideable && options.route.length === 1 && /^shuttle-[0-9]+$/.test(body.item.id) &&
            postStop(body, space, tick)
        ) {
            continue;
        }
        moveAutonomous(body, { players, space, tick, call: space.call }, space.companion === body);
    }
    attachCargo(space);
}

function attachCargo(space: PlaySpace) {
    // Attach after movement so cargo follows this tick's position and terrain height in either object order.
    for (const cargo of space.objects) {
        const carrier = cargo.carrier;
        if (cargo.grip) {
            continue;
        }
        if (carrier?.hoist && carrier.load === cargo) {
            followHoist(carrier, cargo);
            continue;
        }
        if (carrier?.broken) {
            unloadCargo(cargo, carrier, space);
        }
        else if (carrier) {
            cargo.box = { ...cargo.box, x: carrier.box.x, z: carrier.box.z };
            cargo.floor = carrier.floor;
            cargo.altitude = carrier.load === cargo
                ? carrier.deck - carrier.floor - (cargo.bounds.y - cargo.bounds.height / 2)
                : carrier.elevation - carrier.floor + carrier.bounds.height;
        }
    }
}

function moveAutonomous(body: PlayObject, movement: Parameters<typeof destinationFor>[1], companion: boolean) {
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

function postStop(car: PlayObject, space: PlaySpace, tick: number) {
    if (tick < car.stopUntil) {
        return true;
    }
    const { id } = car.item;
    const far = car.item.abilities?.route[0];
    if (!far) {
        return false;
    }
    const returning = car.waypoint === 1;
    const target = returning ? car.item : far;
    if (Math.hypot(car.box.x - target.x, car.box.z - target.z) > .05) {
        if (
            !car.post && !returning &&
            space.objects.some((o) =>
                o.item.id === id + '-stop-0' && !o.broken && !o.open &&
                Math.hypot(o.box.x - car.box.x, o.box.z - car.box.z) < 3
            )
        ) {
            car.post = 'Carrying';
        }
        return false;
    }
    const station = space.objects.find((o) => o.item.id === id + '-stop-' + (returning ? 0 : 1));
    if (
        (returning || car.post) && station && !station.broken && !station.open &&
        Math.hypot(car.box.x - station.box.x, car.box.z - station.box.z) < 3
    ) {
        car.post = returning ? 'Carrying' : undefined;
        station.post = returning ? undefined : 'Delivered';
        station.postCar = returning ? undefined : car;
        if (returning) {
            const end = space.objects.find((o) => o.item.id === id + '-stop-1');
            if (end) {
                end.post = undefined;
                end.postCar = undefined;
            }
        }
    }
    car.waypoint = returning ? 0 : 1;
    car.stopUntil = tick + 90;
    return true;
}
