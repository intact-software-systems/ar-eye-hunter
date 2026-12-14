import { supportAt } from '../terrain/voxel-world.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import { overlaps, projectedRadius } from '../world/footprint.ts';
import {
    blocked,
    type PlayObject,
    type PlaySpace
} from './play-space.ts';

export function unloadCargo(cargo: PlayObject, anchor: PlayObject, space: PlaySpace) {
    const carrier = cargo.carrier;
    if (!carrier) {
        return;
    }
    const landAt = ({ x, z }: GroundPoint) => {
        const box = { ...cargo.box, x, z };
        const floor = space.terrain ? supportAt({ world: space.terrain, point: box, feet: anchor.floor }) : 0;
        if (floor === undefined || (!carrier.broken && overlaps(box, carrier.box))) {
            return false;
        }
        if (blocked(box, { ...space, floor }, { altitude: 0, height: cargo.bounds.height })) {
            return false;
        }
        cargo.box = box;
        cargo.floor = floor;
        cargo.altitude = 0;
        cargo.carrier = undefined;
        return true;
    };
    if (carrier.broken && landAt(carrier.box)) {
        return;
    }
    // Try each face of the dock or wreck, allowing for a different cargo orientation.
    for (let side = 0; side < 4; side++) {
        const axis = anchor.box.yaw + side * Math.PI / 2;
        const offset = projectedRadius(anchor.box, axis) + projectedRadius(cargo.box, axis) + 0.01;
        if (landAt({ x: anchor.box.x + offset * Math.cos(axis), z: anchor.box.z - offset * Math.sin(axis) })) {
            return;
        }
    }
}
