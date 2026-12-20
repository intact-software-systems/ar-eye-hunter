import {
    bridgeReach,
    rainbowWidth,
    resolveTerrainBank,
    type RainbowBridge
} from '../play/effects/rainbow-bridge.ts';
import type { Terrain, TerrainMaterial } from '../terrain/landscapes.ts';
import {
    groundLevel,
    protectedCell,
    terrainCell
} from '../terrain/voxel-world.ts';
import {
    createWorld,
    type FjordWorld,
    type GroundPoint
} from '../world/fjord-world.ts';
import {
    computeFootprint,
    overlaps,
    type Footprint
} from '../world/geometry/footprint.ts';
import { validateWorld } from '../world/world-file.ts';
import { bridgeTerrain, goldArch } from './broken-bridge.ts';

export function repairedVillage(id: string) {
    const terrain = bridgeTerrain();
    for (let x = -2; x < 2; x++) {
        for (let z = -2; z < 4; z++) {
            terrain.edits[[x, -1, z].join(',')] = 'Wood';
        }
    }
    const village = { ...createWorld(id), name: 'Bridge Village', terrain };
    const arch = { ...goldArch(village), z: -4, scale: 1.5 };
    return { ...village, objects: [arch] };
}

function deckEdits(terrain: Terrain, bridge: RainbowBridge, objects: readonly Footprint[]) {
    const { start, end, floor, width } = bridge;
    const along = start.x === end.x ? 'z' : 'x';
    const across = along === 'x' ? 'z' : 'x';
    const first = Math.floor(Math.min(start[along], end[along]));
    const last = Math.floor(Math.max(start[along], end[along]));
    const edge = Math.round(start[across] - width / 2);
    const edits: Record<string, TerrainMaterial> = {};
    const cell = { x: 0, y: floor - 1, z: 0 };
    for (let row = first; row <= last; row++) {
        cell[along] = row;
        for (let side = edge; side < edge + width; side++) {
            cell[across] = side;
            const { x, y, z } = cell;
            const column = { x: x + .5, z: z + .5, width: 1, depth: 1, yaw: 0 };
            if (objects.some((object) => overlaps(object, column))) {
                return;
            }
            const material = terrainCell(terrain, cell);
            if (material === 'Water' || material === 'Air') {
                if (protectedCell(x, z)) {
                    return;
                }
                edits[[x, y, z].join(',')] = 'Wood';
            }
        }
    }
    return edits;
}

export function timberCrossing(world: FjordWorld, bridge: RainbowBridge): FjordWorld | undefined {
    const { terrain } = world;
    if (world.game || !terrain || bridge.width !== rainbowWidth) {
        return;
    }
    // Recheck the bank after a preview. An edit may have moved or obstructed it.
    const end = resolveTerrainBank(bridge, terrain);
    if (typeof end === 'string' || end.x !== bridge.end.x || end.z !== bridge.end.z) {
        return;
    }
    const edits = deckEdits(terrain, bridge, world.objects.map((item) => computeFootprint(item)));
    if (!edits) {
        return;
    }
    const result = { ...world, terrain: { ...terrain, edits: { ...terrain.edits, ...edits } } };
    return validateWorld(result).length ? undefined : result;
}

export function proposedCrossing(world: FjordWorld): RainbowBridge | undefined {
    const { terrain } = world;
    if (!terrain || world.game) {
        return;
    }
    const objects = world.objects.map((item) => computeFootprint(item));
    const starts: GroundPoint[] = [];
    for (let x = -12; x <= 12; x++) {
        for (let z = -12; z <= 12; z++) {
            if (Math.hypot(x, z) <= 12) {
                starts.push({ x, z });
            }
        }
    }
    starts.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
    for (const start of starts) {
        const floor = groundLevel(terrain, start);
        for (const direction of ['North', 'East', 'South', 'West'] as const) {
            const route = { start, direction, floor, width: rainbowWidth };
            const end = resolveTerrainBank(route, terrain, 'Adjacent');
            if (typeof end === 'string') {
                continue;
            }
            const length = Math.hypot(start.x - end.x, start.z - end.z);
            const bridge = { ...route, end, length };
            if (length <= bridgeReach && deckEdits(terrain, bridge, objects)) {
                return bridge;
            }
        }
    }
}
