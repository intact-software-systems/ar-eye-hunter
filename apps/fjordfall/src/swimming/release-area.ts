import { swimClearance } from '../play/swimming/swimming-space.ts';
import { shoreFromWater } from '../terrain/lagoon-sites.ts';
import { blockedChannel, swimmingWater } from '../terrain/swimming-water.ts';
import { terrainCell } from '../terrain/voxel-world.ts';
import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';

export function releaseArea(world: FjordWorld) {
    const terrain = world.terrain;
    const fish = world.objects.at(-1);
    const clearance = fish && swimClearance(fish);
    const occupied = world.objects.slice(0, -1).map((other) => ({
        x: other.x,
        z: other.z,
        radius: swimClearance(other).radius
    }));
    return function releaseSpot (point: GroundPoint) {
        const x = Math.floor(point.x), z = Math.floor(point.z);
        if (!terrain || !clearance || !fish?.swim || terrainCell(terrain, { x, z, y: -1 }) !== 'Water') {
            return { issue: 'Choose water in the lagoon.' };
        }
        const water = { x: x + .5, z: z + .5 };

        if (!swimmingWater(terrain, water, clearance)) {
            return { issue: 'Find deeper water with room to turn.' };
        }
        const shore = shoreFromWater(terrain, water);
        if (!shore) {
            return { issue: 'Choose water 4–14 blocks above a clear shore.' };
        }
        for (const other of occupied) {
            const radius = other.radius;
            if (Math.hypot(other.x - water.x, other.z - water.z) < radius + clearance.radius + 1) {
                return { issue: 'Leave more space between creations.' };
            }
            if (blockedChannel(water, shore, other)) {
                return { issue: 'The shore is blocked. Move along the bank.' };
            }
        }
        return { water };
    };
}
