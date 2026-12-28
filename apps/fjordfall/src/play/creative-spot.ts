import { inside } from '../terrain/voxel-world.ts';
import type { FjordWorld, GroundPoint } from '../world/fjord-world.ts';
import { computeFootprint, overlaps, spawnPad } from '../world/geometry/footprint.ts';
import { mapSurface } from './exploration-map.ts';

export function creativeSpot(world: FjordWorld, point: GroundPoint, invitation?: 'Stage') {
    const { x, z } = point;
    if (world.terrain && !inside(world.terrain, x, z)) {
        return;
    }
    const surface = mapSurface(world, point);
    const patch = { x, z, width: .8, depth: .8, yaw: 0 };
    if (
        surface === 'Water' || surface === 'Air' || overlaps(patch, spawnPad) ||
        world.objects.some((item) => item.solid && overlaps(patch, computeFootprint(item)))
    ) {
        return;
    }
    const stage = { idea: 'Stage', tip: 'A stage for a show? Or invent something else.' } as const;
    if (invitation) {
        return stage;
    }
    const cargo = world.objects.find((item) => item.cargo && Math.hypot(x - item.x, z - item.z) < 8);
    if (cargo) {
        return {
            idea: 'Delivery',
            tip: 'Try a belt or grabber for ' + cargo.name + '. Check the landing before switching on.',
            cargo
        } as const;
    }
    if (surface === 'Wood' && !world.terrain) {
        return { idea: 'Crossing', tip: 'Draw a ride or build a bridge. Can you reach the opposite bank?' } as const;
    }
    const around = new Set(
        [[-2, 0], [2, 0], [0, 2], [0, -2]].map(([dx, dz]) => mapSurface(world, { x: x + dx, z: z + dz }))
    );
    if (around.has('Leaves')) {
        return { idea: 'Perch', tip: 'A perch by the branches? Try a wide top.' } as const;
    }
    if (around.has('Water')) {
        return { idea: 'Hideout', tip: 'A hideout by the water? Leave a way in.' } as const;
    }
    return stage;
}
