import type { Terrain } from '../terrain/landscapes.ts';
import { inside, terrainCell } from '../terrain/voxel-world.ts';
import {
    BRIDGE_PIER,
    COVE_GROUND,
    WORKSHOP_ISLAND
} from '../world/cove.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import { onGround, overlaps } from '../world/footprint.ts';
import type { Participant } from './participant.ts';
import { overlapsHeight, type PlaySpace } from './play-space.ts';

export interface RainbowBridge {
    readonly start: GroundPoint;
    readonly end: GroundPoint;
    readonly floor: number;
    readonly length: number;
    readonly width: number;
    readonly direction: 'North' | 'East' | 'South' | 'West';
}

export interface RainbowBridgeAim {
    readonly direction: RainbowBridge['direction'];
    readonly issue: string;
    readonly bridge?: RainbowBridge;
}

export const bridgeReach = 24;
const width = 2;
const directions = ['North', 'East', 'South', 'West'] as const;

export function resolveRainbowBridge(player: Participant, space: PlaySpace): RainbowBridgeAim {
    const direction = directions[(Math.round(-player.yaw * 2 / Math.PI) % 4 + 4) % 4];
    if (player.driver || player.spectating || player.altitude || space.diving || !canStopRainbowBridge(player, space)) {
        return { direction, issue: 'Stand on a dry bank first.' };
    }
    const { x, z } = player.pedestrian;
    const start = { x, z };
    const floor = player.floor;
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
    if (player.driver || player.spectating) {
        return true;
    }
    if (!space.terrain) {
        return onGround(player.pedestrian);
    }
    const { x, z } = player.pedestrian;
    return columnAtDeck(space.terrain, { x: Math.floor(x), z: Math.floor(z) }, player.floor) === 'bank';
}

function resolveCoveBank(start: GroundPoint, direction: RainbowBridge['direction']) {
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

function resolveTerrainBank(route: Pick<RainbowBridge, 'start' | 'floor' | 'direction'>, terrain: Terrain) {
    const { start, floor, direction } = route;
    const along = direction === 'North' || direction === 'South' ? 'z' : 'x';
    const across = along === 'z' ? 'x' : 'z';
    const sign = direction === 'North' || direction === 'West' ? -1 : 1;
    const point = { x: 0, z: 0 };
    const first = Math.floor(start[along]);
    let gap = false;
    for (let row = first; Math.abs(row + .5 - start[along]) <= bridgeReach; row += sign) {
        point[along] = row;
        let bank = true;
        for (let cell = Math.floor(start[across] - width / 2); cell <= Math.floor(start[across] + width / 2); cell++) {
            point[across] = cell;
            const column = columnAtDeck(terrain, point, floor);
            if (column === 'blocked') {
                return 'Find a clear path between level banks.';
            }
            if (column === 'gap') {
                bank = false;
                gap ||= cell === Math.floor(start[across]);
            }
        }
        if (row === first && !bank) {
            return 'Step back onto a wider bank.';
        }
        if (gap && bank) {
            return { ...start, [along]: row + .5 };
        }
    }
    return gap ? 'No level bank within reach.' : 'Face a gap or water.';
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
