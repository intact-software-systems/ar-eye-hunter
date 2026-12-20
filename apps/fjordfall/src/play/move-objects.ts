import { moveAutonomous } from './move-autonomous.ts';
import { step, type Participant } from './participant.ts';
import { followHoist } from './physics/hoist.ts';
import type { PlaySpace } from './physics/play-space.ts';
import { unloadCargo } from './physics/unload-cargo.ts';
import type { PlayObject } from './play-object.ts';
import { swim, type SwimContext } from './swimming/swim.ts';
import type { Steering } from './swimming/swimmer-view.ts';
import { postStop } from './travel/post-stop.ts';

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
            carry(body, holder);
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

function carry(body: PlayObject, holder: Participant) {
    const range = Math.hypot(body.box.width, body.box.depth) / 2 + 0.75;
    body.box = {
        ...body.box,
        x: holder.pedestrian.x - Math.sin(holder.yaw) * range,
        z: holder.pedestrian.z - Math.cos(holder.yaw) * range
    };
    body.floor = holder.floor;
    body.altitude = holder.altitude + 1;
}
