import type { Placement } from '../collection.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../fjord-world.ts';
import { computeFootprint, type Footprint } from '../geometry/footprint.ts';
import { computeWaterDepth } from '../geometry/placement-bounds.ts';
import { createClearanceCheck, createSiteCheck } from './site-clearance.ts';

export const surfaces = ['Land', 'Road', 'Water', 'Air'] as const;

export type Surface = typeof surfaces[number];

interface SpotSearch extends Placement {
    readonly gridSnap?: boolean;
    readonly exact?: boolean;
    readonly radius?: number;
    readonly clearAhead?: number;
    readonly skip?: readonly GroundPoint[];
}

const reach = 24;

const nearby = computeOffsets();

const snapped = nearby.filter(({ x, z }) => Number.isInteger(x) && Number.isInteger(z));

export function findSpot(
    world: FjordWorld,
    search: SpotSearch,
    surface: Surface
): WorldObject | string {
    const { pending, companions, gridSnap, exact, radius = reach } = search;
    const members = [pending, ...companions ?? []];
    if (surface === 'Water' && !world.terrain) {
        return 'Choose a landscape with water such as Archipelago.';
    }
    if (surface !== 'Water' && members.some((item) => item.swim)) {
        return 'Choose Water for a swimming creation.';
    }
    const heights = members.map((item) => item.height ?? 0);
    const depth = surface === 'Water' && members.length === 1 ? Math.max(0, -heights[0]) : 0;
    const lift = (surface === 'Air' ? 4 : -depth) - Math.min(...heights);
    if (Math.max(...heights) + lift > 64) {
        return 'Lower the group before lifting it into the air.';
    }

    const fits = createClearanceCheck(world, surface, { members, clearAhead: search.clearAhead ?? 0 });
    const box = depth ? computeFootprint(pending) : undefined;
    function clear(point: GroundPoint) {
        return fits(point) && (!box || computeWaterDepth(world.terrain, { ...box, x: point.x, z: point.z }) >= depth);
    }
    const height = heights[0] + lift;
    if (exact) {
        return clear(pending)
            ? { ...pending, height }
            : 'Choose a clear ' + surface.toLowerCase() + ' spot away from other creations and spawn.';
    }

    const unit = gridSnap ? 1 : 2;
    const originX = Math.round(pending.x * unit) / unit;
    const originZ = Math.round(pending.z * unit) / unit;
    for (const delta of gridSnap ? snapped : nearby) {
        if (delta.x ** 2 + delta.z ** 2 > radius ** 2) {
            break;
        }
        const x = originX + delta.x;
        const z = originZ + delta.z;
        if (search.skip?.some((spot) => (spot.x - x) ** 2 + (spot.z - z) ** 2 < 4)) {
            continue;
        }
        if (clear({ x, z })) {
            return { ...pending, x, z, height };
        }
    }
    const goal = depth ? 'deeper water' : surface.toLowerCase();
    return 'No clear ' + goal + ' spot within ' + radius + ' m. Try another area.';
}

// A building needs one level foundation, even where individual pieces would fit on different terraces.
export function findBuildingSite(
    world: FjordWorld,
    foundation: Footprint,
    surface: 'Land' | 'Road' = 'Land'
): GroundPoint | undefined {
    const clear = createSiteCheck(world, surface, []);
    for (const delta of nearby) {
        const box = { ...foundation, x: foundation.x + delta.x, z: foundation.z + delta.z };
        if (clear(box)) {
            return box;
        }
    }
}

function computeOffsets() {
    const points: GroundPoint[] = [];
    for (let z = -reach; z <= reach; z += .5) {
        for (let x = -reach; x <= reach; x += .5) {
            if (x * x + z * z <= reach * reach) {
                points.push({ x, z });
            }
        }
    }
    return points.sort((a, b) => a.x * a.x + a.z * a.z - b.x * b.x - b.z * b.z);
}
