import type { Terrain } from '../../terrain/landscapes.ts';
import { groundLevel } from '../../terrain/voxel-world.ts';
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
