import { groundLevel } from '../../terrain/voxel-world.ts';
import { COVE_GROUND, SPAWN } from '../../world/cove.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import type { Footprint } from '../../world/geometry/footprint.ts';
import type { PlayObject } from '../play-object.ts';
import { radius, walkingFootprint } from './collision.ts';
import { blocked, type PlaySpace } from './play-space.ts';

export interface WalkingPosition {
    readonly point: Footprint;
    readonly floor: number;
}

function resolveLanding(point: Footprint, space: PlaySpace): WalkingPosition | undefined {
    const floor = space.terrain ? groundLevel(space.terrain, point, space.diving) : 0;
    if (!blocked(point, { ...space, floor, altitude: 0 }, false)) {
        return { point, floor };
    }
}

export function resolveSpawn(
    space: PlaySpace,
    origin: GroundPoint = SPAWN,
    lane: 'center' | 'left' | 'right' = 'center'
): WalkingPosition {
    const spacing = 2 * radius + 0.04;
    const startX = origin.x + (lane === 'center' ? 0 : lane === 'left' ? -spacing / 2 : spacing / 2);
    const bank = COVE_GROUND[0];
    const columns = Math.ceil((bank.maxX - bank.minX) / spacing);
    for (let row = 0; row < 2 * (bank.maxZ - bank.minZ) / spacing; row++) {
        const z = origin.z + spacing * Math.ceil(row / 2) * (row % 2 ? -1 : 1);
        for (let col = 0; col < columns; col++) {
            const offset = Math.ceil(col / 2) * (col % 2 ? 1 : -1);
            const x = startX + spacing * offset;
            const landing = resolveLanding(walkingFootprint({ x, z }), space);
            if (landing) {
                return landing;
            }
        }
    }
    if (origin !== SPAWN) {
        return resolveSpawn(space);
    }
    throw new Error('No room for a player on the spawn bank.');
}

export function resolveExit(driver: PlayObject, space: PlaySpace): WalkingPosition | undefined {
    const { x, z, width, depth, yaw } = driver.box;
    const right = width / 2 + radius + 0.05;
    const back = depth / 2 + radius + 0.05;
    for (const [dx, dz] of [[right, 0], [-right, 0], [0, back], [0, -back]]) {
        const exit = walkingFootprint({
            x: x + dx * Math.cos(yaw) + dz * Math.sin(yaw),
            z: z - dx * Math.sin(yaw) + dz * Math.cos(yaw)
        });
        const landing = resolveLanding(exit, space);
        if (landing) {
            return landing;
        }
    }
}
