import { swimClearance } from '../play/swim.ts';
import type { Terrain } from '../terrain/landscapes.ts';
import { swimmingWater } from '../terrain/swimming-water.ts';
import { groundLevel, terrainCell } from '../terrain/voxel-world.ts';
import type { Placement } from './collection.ts';
import { COVE_GROUND } from './cove.ts';
import type { FjordWorld, GroundPoint, WorldObject } from './fjord-world.ts';
import { computeFootprint, onGround, overlaps, projectedRadius, spawnPad, type Footprint } from './footprint.ts';

export const surfaces = ['Land', 'Road', 'Water', 'Air'] as const;
export type Surface = typeof surfaces[number];
interface SpotSearch extends Placement {
    readonly gridSnap?: boolean;
    readonly exact?: boolean;
    readonly clearAhead?: number;
}
const reach = 24;
function offsets() {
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
const nearby = offsets();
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
function terrainTest(terrain: Terrain, surface: Surface) {
    const columns = new Map<number, { level: number; matches: boolean; }>();
    function column(x: number, z: number) {
        const id = (x + terrain.size / 2) * terrain.size + z;
        const cached = columns.get(id);
        if (cached) {
            return cached;
        }
        const level = groundLevel(terrain, { x, z });
        const material = terrainCell(terrain, { x, z, y: level - 1 });
        const matches = surface === 'Air' ||
            (surface === 'Land'
                ? material !== 'Water' && material !== 'Leaves' && material !== 'Road'
                : material === surface);
        const result = { level, matches };
        columns.set(id, result);
        return result;
    }
    return (box: Footprint) => {
        const dx = projectedRadius(box, 0), dz = projectedRadius(box, Math.PI / 2);
        if (Math.abs(box.x) + dx > terrain.size / 2 || Math.abs(box.z) + dz > terrain.size / 2) {
            return false;
        }
        const base = column(Math.floor(box.x), Math.floor(box.z)).level;
        for (let x = Math.floor(box.x - dx + 1e-8); x < box.x + dx - 1e-8; x++) {
            for (let z = Math.floor(box.z - dz + 1e-8); z < box.z + dz - 1e-8; z++) {
                const cell = column(x, z);
                if (
                    !cell.matches || cell.level <= -256 ||
                    (surface === 'Air' ? cell.level >= base + 4 : cell.level !== base)
                ) {
                    return false;
                }
            }
        }
        return true;
    };
}
function travelBounds(item: WorldObject, metres: number) {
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
export function findSpot(
    world: FjordWorld,
    { pending, companions, gridSnap, exact, clearAhead = 0 }: SpotSearch,
    surface: Surface
): WorldObject | string {
    const members = [pending, ...companions ?? []];
    if (surface === 'Water' && !world.terrain) {
        return 'Choose a landscape with water such as Archipelago.';
    }
    if (surface !== 'Water' && members.some((item) => item.swim)) {
        return 'Choose Water for a swimming creation.';
    }
    const fits = world.terrain ? terrainTest(world.terrain, surface) : (box: Footprint) => fitsCove(box, surface);
    const shapes = members.map((item) => ({
        box: travelBounds(item, clearAhead),
        clearance: item.swim ? swimClearance(item) : undefined
    }));
    const obstacles = world.objects.filter((item) => !members.some((member) => member.id === item.id)).map((item) =>
        computeFootprint(item)
    );
    obstacles.push(spawnPad);
    if (world.game) {
        obstacles.push({ ...spawnPad, ...world.game.spawn });
    }
    const heights = members.map((item) => item.height ?? 0);
    const lift = (surface === 'Air' ? 4 : 0) - Math.min(...heights);
    if (Math.max(...heights) + lift > 64) {
        return 'Lower the group before lifting it into the air.';
    }
    function clear(point: GroundPoint) {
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
    }
    if (exact) {
        return clear(pending)
            ? { ...pending, height: heights[0] + lift }
            : 'Choose a clear ' + surface.toLowerCase() + ' spot away from other creations and spawn.';
    }
    const unit = gridSnap ? 1 : 2;
    for (const delta of nearby) {
        if (gridSnap && (!Number.isInteger(delta.x) || !Number.isInteger(delta.z))) {
            continue;
        }
        const x = Math.round(pending.x * unit) / unit + delta.x;
        const z = Math.round(pending.z * unit) / unit + delta.z;
        if (clear({ x, z })) {
            return { ...pending, x, z, height: heights[0] + lift };
        }
    }
    return 'No clear ' + surface.toLowerCase() + ' spot within ' + reach + ' m. Move the preview and try again.';
}
