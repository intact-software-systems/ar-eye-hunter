import { swimClearance } from '../play/swim.ts';
import { swimmingWater } from '../terrain/swimming-water.ts';
import type { Placement } from './collection.ts';
import { COVE_GROUND } from './cove.ts';
import { createTerrainFitCheck } from './create-terrain-fit-check.ts';
import type {
    FjordWorld,
    GroundPoint,
    WorldObject
} from './fjord-world.ts';
import {
    computeFootprint,
    onGround,
    overlaps,
    projectedRadius,
    spawnPad,
    type Footprint
} from './footprint.ts';

export const surfaces = ['Land', 'Road', 'Water', 'Air'] as const;
export type Surface = typeof surfaces[number];
interface SpotSearch extends Placement {
    readonly gridSnap?: boolean;
    readonly exact?: boolean;
    readonly radius?: number;
    readonly clearAhead?: number;
}

interface Clearance {
    readonly members: readonly WorldObject[];
    readonly clearAhead: number;
}

const reach = 24;
const nearby = computeOffsets();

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
    const lift = (surface === 'Air' ? 4 : 0) - Math.min(...heights);
    if (Math.max(...heights) + lift > 64) {
        return 'Lower the group before lifting it into the air.';
    }

    const clear = createClearanceCheck(world, surface, { members, clearAhead: search.clearAhead ?? 0 });
    const height = heights[0] + lift;
    if (exact) {
        return clear(pending)
            ? { ...pending, height }
            : 'Choose a clear ' + surface.toLowerCase() + ' spot away from other creations and spawn.';
    }

    const unit = gridSnap ? 1 : 2;
    const originX = Math.round(pending.x * unit) / unit;
    const originZ = Math.round(pending.z * unit) / unit;
    for (const delta of nearby) {
        if (delta.x ** 2 + delta.z ** 2 > radius ** 2) {
            break;
        }
        if (gridSnap && (!Number.isInteger(delta.x) || !Number.isInteger(delta.z))) {
            continue;
        }
        const x = originX + delta.x;
        const z = originZ + delta.z;
        if (clear({ x, z })) {
            return { ...pending, x, z, height };
        }
    }
    return 'No clear ' + surface.toLowerCase() + ' spot within ' + radius + ' m. Try another area.';
}

function createClearanceCheck(world: FjordWorld, surface: Surface, { members, clearAhead }: Clearance) {
    const [pending] = members;
    const fits = world.terrain
        ? createTerrainFitCheck(world.terrain, surface)
        : (box: Footprint) => fitsCove(box, surface);
    const shapes = members.map((item) => ({
        box: computeTravelBounds(item, clearAhead),
        clearance: item.swim ? swimClearance(item) : undefined
    }));
    const obstacles = world.objects.filter((item) => !members.some((member) => member.id === item.id)).map((item) =>
        computeFootprint(item)
    );
    obstacles.push(spawnPad);
    if (world.game) {
        obstacles.push({ ...spawnPad, ...world.game.spawn });
    }

    return function clear (point: GroundPoint) {
        for (const { box, clearance } of shapes) {
            const moved = { ...box, x: point.x + (box.x - pending.x), z: point.z + (box.z - pending.z) };
            if (!fits(moved) || obstacles.some((other) => overlaps(moved, other))) {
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
