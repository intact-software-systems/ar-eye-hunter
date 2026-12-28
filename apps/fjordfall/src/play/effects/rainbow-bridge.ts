import type { Terrain } from '../../terrain/landscapes.ts';
import { onRainbowBridge } from '../../terrain/travel-surface.ts';
import { inside, terrainCell } from '../../terrain/voxel-world.ts';
import {
    BRIDGE_PIER,
    COVE_GROUND,
    WORKSHOP_ISLAND
} from '../../world/cove.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { onGround, overlaps } from '../../world/geometry/footprint.ts';
import type { Participant } from '../participant.ts';
import { overlapsHeight } from '../physics/collision.ts';
import type { PlaySpace } from '../physics/play-space.ts';

interface BridgeRoute {
    readonly start: GroundPoint;
    readonly floor: number;
    readonly width: number;
    readonly direction: 'North' | 'East' | 'South' | 'West';
}

export interface RainbowBridge extends BridgeRoute {
    readonly end: GroundPoint;
    readonly length: number;
}

export interface RainbowBridgeAim {
    readonly direction: RainbowBridge['direction'];
    readonly issue: string;
    readonly bridge?: RainbowBridge;
}

export const bridgeReach = 24;
export const rainbowWidth = 2;
const directions = ['North', 'East', 'South', 'West'] as const;
const axes = {
    North: { along: 'z', across: 'x', sign: -1 },
    East: { along: 'x', across: 'z', sign: 1 },
    South: { along: 'z', across: 'x', sign: 1 },
    West: { along: 'x', across: 'z', sign: -1 }
} as const;

export function resolveRainbowBridge(player: Participant, space: PlaySpace): RainbowBridgeAim {
    const direction = directions[(Math.round(-player.yaw * 2 / Math.PI) % 4 + 4) % 4];
    if (!player.onFoot || player.altitude || space.diving || !canStopRainbowBridge(player, space)) {
        return { direction, issue: 'Stand on a dry bank first.' };
    }
    const { x, z } = player.pedestrian;
    const start = { x, z };
    const floor = player.floor;
    const width = rainbowWidth;
    const route = { start, floor, direction, width };
    const end = space.terrain ? resolveTerrainBank(route, space.terrain) : resolveCoveBank(start, direction);
    if (typeof end === 'string') {
        return { direction, issue: end };
    }
    const length = Math.hypot(end.x - x, end.z - z);
    if (length > bridgeReach) {
        return { direction, issue: 'Move closer to the gap.' };
    }

    const deck = {
        x: (x + end.x) / 2,
        z: (z + end.z) / 2,
        width,
        depth: length,
        yaw: x === end.x ? 0 : Math.PI / 2
    };
    for (const object of space.objects) {
        if (
            !object.broken && !object.open && !object.heldBy && (object.item.solid || space.occupied.has(object)) &&
            overlapsHeight(object, floor, 1.8) && overlaps(deck, object.box)
        ) {
            return { direction, issue: object.item.name + ' blocks the path. Step sideways.' };
        }
    }
    return { direction, issue: '', bridge: { ...route, end, length } };
}

export function canStopRainbowBridge(player: Participant, space: PlaySpace) {
    if (!player.onFoot) {
        return true;
    }
    if (!space.terrain) {
        return onGround(player.pedestrian);
    }
    const bridge = space.rainbowBridge;
    if (bridge && onRainbowBridge(player.pedestrian, space)) {
        const { along } = axes[bridge.direction];
        return rowAtDeck(space.terrain, bridge, Math.floor(player.pedestrian[along])) === 'bank';
    }
    const { x, z } = player.pedestrian;
    return columnAtDeck(space.terrain, { x: Math.floor(x), z: Math.floor(z) }, player.floor) === 'bank';
}

function resolveCoveBank(start: GroundPoint, direction: RainbowBridge['direction']): GroundPoint | string {
    const width = rainbowWidth;
    const [near, steel, far] = COVE_GROUND;
    if (start.x - width / 2 < near.minX || start.x + width / 2 > near.maxX) {
        return 'Step away from the edge of the world.';
    }
    if (start.x - width / 2 < WORKSHOP_ISLAND.x + WORKSHOP_ISLAND.width / 2) {
        return 'The workshop island is in the way. Move closer to the steel bridge.';
    }
    const pier = BRIDGE_PIER.offset + BRIDGE_PIER.width / 2;
    if (start.x + width / 2 > steel.minX - pier && start.x - width / 2 < steel.maxX + pier) {
        return 'Step beside the steel bridge.';
    }
    if (direction === 'North' && start.z >= near.minZ) {
        return { x: start.x, z: far.maxZ - 1 };
    }
    if (direction === 'South' && start.z <= far.maxZ) {
        return { x: start.x, z: near.minZ + 1 };
    }
    return 'Face across the water.';
}

export function resolveTerrainBank(
    route: BridgeRoute,
    terrain: Terrain,
    search: 'Ahead' | 'Adjacent' = 'Ahead'
): GroundPoint | string {
    const { start, direction } = route;
    const { along, sign } = axes[direction];
    const first = Math.floor(start[along]);
    let gap = false;
    for (let row = first; Math.abs(row + .5 - start[along]) <= bridgeReach; row += sign) {
        const surface = rowAtDeck(terrain, route, row);
        if (surface === 'blocked') {
            return 'Find a clear path between level banks.';
        }
        if (row === first && surface !== 'bank') {
            return 'Step back onto a wider bank.';
        }
        if (search === 'Adjacent' && row !== first && !gap && surface !== 'gap') {
            return 'Stand at the edge of the gap.';
        }
        gap ||= surface === 'gap';
        if (gap && surface === 'bank') {
            return { ...start, [along]: row + .5 };
        }
    }
    return gap ? 'No level bank within reach.' : 'Face a gap or water.';
}

function rowAtDeck(terrain: Terrain, route: BridgeRoute, row: number) {
    const { start, floor, direction, width } = route;
    const { along, across } = axes[direction];
    const centre = Math.floor(start[across]);
    const point = { x: 0, z: 0 };
    point[along] = row;
    let surface: 'bank' | 'edge' | 'gap' = 'bank';
    for (let cell = Math.floor(start[across] - width / 2); cell <= Math.floor(start[across] + width / 2); cell++) {
        point[across] = cell;
        const column = columnAtDeck(terrain, point, floor);
        if (column === 'blocked') {
            return 'blocked';
        }
        if (column !== 'gap' || surface === 'gap') {
            continue;
        }
        surface = cell === centre ? 'gap' : 'edge';
    }
    return surface;
}

function columnAtDeck(terrain: Terrain, point: GroundPoint, floor: number) {
    if (
        !inside(terrain, point.x, point.z) ||
        terrainCell(terrain, { ...point, y: floor }) !== 'Air' ||
        terrainCell(terrain, { ...point, y: floor + 1 }) !== 'Air'
    ) {
        return 'blocked';
    }
    const below = terrainCell(terrain, { ...point, y: floor - 1 });
    return below === 'Water' || below === 'Air' ? 'gap' : 'bank';
}
