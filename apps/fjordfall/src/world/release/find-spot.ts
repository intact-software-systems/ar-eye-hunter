import { swimClearance } from '../../play/swimming/swimming-space.ts';
import { swimmingWater } from '../../terrain/swimming-water.ts';
import type { Placement } from '../collection.ts';
import { COVE_GROUND } from '../cove.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from '../fjord-world.ts';
import {
    computeFootprint,
    onGround,
    overlaps,
    projectedRadius,
    spawnPad,
    type Footprint
} from '../geometry/footprint.ts';
import { computeWaterDepth } from '../geometry/placement-bounds.ts';
import { createTerrainFitCheck } from './create-terrain-fit-check.ts';

export const surfaces = ['Land', 'Road', 'Water', 'Air'] as const;
export type Surface = typeof surfaces[number];
interface SpotSearch extends Placement {
    readonly gridSnap?: boolean;
    readonly exact?: boolean;
    readonly radius?: number;
    readonly clearAhead?: number;
    readonly skip?: readonly GroundPoint[];
}

interface Clearance {
    readonly members: readonly WorldObject[];
    readonly clearAhead: number;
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

function createSiteCheck(world: FjordWorld, surface: Surface, members: readonly WorldObject[]) {
    const fits = world.terrain
        ? createTerrainFitCheck(world.terrain, surface)
        : (box: Footprint) => fitsCove(box, surface);
    const obstacles = world.objects.filter((item) =>
        !(surface === 'Air' && item.swim) && !members.some((member) => member.id === item.id)
    ).map((item) => computeFootprint(item));
    obstacles.push(spawnPad);
    if (world.game) {
        obstacles.push({ ...spawnPad, ...world.game.spawn });
    }
    return (box: Footprint) => fits(box) && !obstacles.some((other) => overlaps(box, other));
}

function createClearanceCheck(world: FjordWorld, surface: Surface, { members, clearAhead }: Clearance) {
    const [pending] = members;
    const clearSite = createSiteCheck(world, surface, members);
    const shapes = members.map((item) => ({
        box: computeTravelBounds(item, clearAhead),
        clearance: item.swim ? swimClearance(item) : undefined
    }));

    return function clear (point: GroundPoint) {
        for (const { box, clearance } of shapes) {
            const moved = { ...box, x: point.x + (box.x - pending.x), z: point.z + (box.z - pending.z) };
            if (!clearSite(moved)) {
                return false;
            }
            if (clearance && world.terrain && !swimmingWater(world.terrain, moved, clearance)) {
                return false;
            }
        }
        return true;
    };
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

function fitsCove(box: Footprint, surface: Surface) {
    if (!onGround(box)) {
        return false;
    }
    const edge = COVE_GROUND[1].maxX;
    const radius = projectedRadius(box, 0);
    if (surface === 'Road') {
        return Math.abs(box.x) + radius <= edge;
    }
    if (surface === 'Land') {
        return Math.abs(box.x) - radius >= edge;
    }
    return surface === 'Air';
}

function computeTravelBounds(item: WorldObject, metres: number): Footprint {
    const box = computeFootprint(item);
    if (!metres) {
        return box;
    }
    const angle = (item.turns + item.forward) % 4;
    return {
        ...box,
        x: box.x - [0, 1, 0, -1][angle] * metres / 2,
        z: box.z - [1, 0, -1, 0][angle] * metres / 2,
        width: box.width + (item.forward % 2 ? metres : 0),
        depth: box.depth + (item.forward % 2 ? 0 : metres)
    };
}
