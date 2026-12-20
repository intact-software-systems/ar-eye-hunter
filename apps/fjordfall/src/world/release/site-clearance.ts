import { swimClearance } from '../../play/swimming/swimming-space.ts';
import { swimmingWater } from '../../terrain/swimming-water.ts';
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
import { createTerrainFitCheck } from './create-terrain-fit-check.ts';
import type { Surface } from './find-spot.ts';

interface Clearance {
    readonly members: readonly WorldObject[];
    readonly clearAhead: number;
}

export function createSiteCheck(world: FjordWorld, surface: Surface, members: readonly WorldObject[]) {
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

export function createClearanceCheck(world: FjordWorld, surface: Surface, { members, clearAhead }: Clearance) {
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
