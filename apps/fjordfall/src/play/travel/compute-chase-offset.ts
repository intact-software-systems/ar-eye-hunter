import type { Terrain } from '../../terrain/landscapes.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
import { COVE_GROUND, coveWaterDepth } from '../../world/cove.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { computeDistance, overlapsHeight } from '../physics/collision.ts';
import type { PlayObject } from '../play-object.ts';
import type { Point } from '../visibility.ts';

interface ChasePath {
    readonly origin: Point;
    readonly yaw: number;
    readonly distance: number;
    readonly slope: number;
    readonly subject: PlayObject | undefined;
    readonly objects: readonly PlayObject[];
    readonly continuous: boolean;
    readonly terrain: Terrain | undefined;
}

export function computeChaseOffset(path: ChasePath) {
    const { origin, yaw, distance, slope, subject, objects, terrain } = path;
    let offset = 0;
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    while (offset < distance) {
        const d = path.continuous ? Math.min(distance, offset + .1) : offset + .1;
        if (d > distance) {
            break;
        }
        const point = { x: origin.x + dx * d, z: origin.z + dz * d };
        const feet = origin.y + d * slope - .15;
        if (terrain && groundLevel(terrain, point, true) > feet) {
            break;
        }
        if (
            objects.some((other) =>
                other !== subject && !other.broken && !other.open && computeDistance(point, other.box) < .15 &&
                overlapsHeight(other, feet, .3)
            )
        ) {
            break;
        }
        offset = d;
    }
    return offset;
}

export function chaseView(path: ChasePath, terrain: Terrain | undefined) {
    const { yaw } = path;
    const offset = computeChaseOffset(path);
    if (path.subject && offset < path.distance / 2) {
        // A nearby creation can force the lens inside the driver. Keep the heading and move only the lens.
        for (const angle of [Math.PI / 3, -Math.PI / 3, Math.PI * .4, -Math.PI * .4, Math.PI * .6, -Math.PI * .6]) {
            const side = computeChaseOffset({ ...path, yaw: yaw + angle, terrain });
            if (side >= path.distance - .1) {
                return { yaw: yaw + angle, offset: side };
            }
        }
    }
    return { yaw, offset };
}

// Look along the longer stretch of open channel to show the painted side of a drawing.
export function coveYaw(z: number) {
    const [, bridge] = COVE_GROUND;
    return z > (bridge.minZ + bridge.maxZ) / 2 ? Math.PI : 0;
}

interface CoveShot extends GroundPoint {
    readonly yaw: number;
    readonly distance: number;
    readonly desired: number;
}

// Raise the sight line above the subject instead of backing into the bank or the bridge.
export function covePitch({ x, z, yaw, distance, desired }: CoveShot) {
    const dx = Math.sin(yaw), dz = Math.cos(yaw);
    const reach = distance * Math.cos(desired);
    for (let offset = .1; offset <= reach; offset += .1) {
        if (!coveWaterDepth({ x: x + offset * dx, z: z + offset * dz }, .1, .1)) {
            return -Math.acos((offset - .1) / distance);
        }
    }
    return desired;
}
