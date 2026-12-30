import { fallenBranch } from '../../play/physics/fallen-branch.ts';
import { swimHomeClearance } from '../../play/swimming/swim-issue.ts';
import { hasShellBank, shellBankBounds } from '../../terrain/shell-bank.ts';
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
import { computeWaterDepth, fliesOverWater } from '../geometry/placement-bounds.ts';
import { createTerrainFitCheck } from './create-terrain-fit-check.ts';
import type { Surface } from './find-spot.ts';

interface Clearance {
    readonly members: readonly WorldObject[];
    readonly clearAhead: number;
    readonly clearBehind?: number;
    readonly depth: number;
}

interface SiteSurvey {
    readonly fits: (box: Footprint) => boolean;
    readonly occupied: (box: Footprint) => boolean;
}

function createSiteSurvey(world: FjordWorld, surface: Surface, members: readonly WorldObject[]): SiteSurvey {
    const overWater = surface === 'Air' && members.length > 0 && members.every(fliesOverWater);
    const fits = world.terrain
        ? createTerrainFitCheck(world.terrain, surface)
        : (box: Footprint) => fitsCove(box, surface) || (overWater && computeWaterDepth(undefined, box) > 0);
    const obstacles = world.objects.filter((item) =>
        !(surface === 'Air' && item.swim) && !members.some((member) => member.id === item.id)
    ).map((item) => computeFootprint(item));
    obstacles.push(spawnPad);
    if (world.game) {
        obstacles.push({ ...spawnPad, ...world.game.spawn });
    }
    return { fits, occupied: (box) => obstacles.some((other) => overlaps(box, other)) };
}

export function createSiteCheck(world: FjordWorld, surface: Surface, members: readonly WorldObject[]) {
    const { fits, occupied } = createSiteSurvey(world, surface, members);
    return (box: Footprint) => fits(box) && !occupied(box);
}

interface ClearanceCheck {
    readonly clear: (point: GroundPoint) => boolean;
    readonly waterHint: () => string;
}

export function createClearanceCheck(
    world: FjordWorld,
    surface: Surface,
    { members, clearAhead, clearBehind = 0, depth }: Clearance
): ClearanceCheck {
    const [pending] = members;
    const { fits, occupied } = createSiteSurvey(world, surface, members);
    // Leave the shell and its branch clear on suggested runs, without restricting manual placement.
    const shore = clearAhead > 0 && surface === 'Land' && !world.game &&
        hasShellBank(world.terrain, world.objects.map((item) => ({ item })));
    const shapes = members.map((item) => ({
        box: computeTravelBounds(item, clearAhead, clearBehind),
        clearance: item.swim ? swimHomeClearance(item) : undefined
    }));

    let narrow = false;
    let shallow = false;
    let blocked = false;
    function clear(point: GroundPoint) {
        for (const { box, clearance } of shapes) {
            const moved = { ...box, x: point.x + (box.x - pending.x), z: point.z + (box.z - pending.z) };
            if (!fits(moved)) {
                if (surface === 'Water' && !narrow) {
                    // Probe the centre cell using the same cached terrain columns as the full footprint.
                    narrow = fits({
                        x: Math.floor(moved.x) + .5,
                        z: Math.floor(moved.z) + .5,
                        width: 1,
                        depth: 1,
                        yaw: 0
                    });
                }
                return false;
            }
            if (
                (clearance && !swimmingWater(world.terrain, moved, clearance)) ||
                (depth && computeWaterDepth(world.terrain, moved) < depth)
            ) {
                shallow = true;
                return false;
            }
            if (occupied(moved) || (shore && (overlaps(moved, shellBankBounds) || overlaps(moved, fallenBranch)))) {
                blocked = true;
                return false;
            }
        }
        return true;
    }
    function waterHint() {
        if (blocked) {
            return 'Occupied. Try farther away.';
        }
        if (shallow) {
            return 'Try deeper water with room to turn.';
        }
        if (narrow) {
            return 'Try a smaller size or wider water.';
        }
        return 'Looks dry. Try another area.';
    }
    return { clear, waterHint };
}

function fitsCove(box: Footprint, surface: Surface) {
    if (surface === 'Water') {
        return computeWaterDepth(undefined, box) > 0;
    }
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

function computeTravelBounds(item: WorldObject, ahead: number, behind: number): Footprint {
    const metres = ahead + behind;
    const offset = (ahead - behind) / 2;
    const box = computeFootprint(item);
    if (!metres) {
        return box;
    }
    const yaw = box.yaw + item.forward * Math.PI / 2;
    return {
        ...box,
        x: box.x - Math.sin(yaw) * offset,
        z: box.z - Math.cos(yaw) * offset,
        width: box.width + (item.forward % 2 ? metres : 0),
        depth: box.depth + (item.forward % 2 ? 0 : metres)
    };
}
