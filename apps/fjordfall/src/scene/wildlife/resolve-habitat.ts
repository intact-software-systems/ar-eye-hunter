import type { PlayFrame } from '../../play/solo-play.ts';
import type { Terrain } from '../../terrain/landscapes.ts';
import {
    columnEdits,
    groundLevel,
    terrainCell,
    type Cell
} from '../../terrain/voxel-world.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import type { Planting } from '../landscape/meadow/compute-meadow.ts';

export const puffinFlight = { fromLeft: 5, toRight: 4, towardCamera: 3 } as const;
const puffinRadius = 1.2 + Math.hypot(Math.max(puffinFlight.fromLeft, puffinFlight.toRight), puffinFlight.towardCamera);
const butterflyRadius = 1;

export interface Habitat extends Cell {
    readonly kind: 'Puffin' | 'Butterfly' | 'Rabbit' | 'Fish' | 'Whale';
    readonly yaw: number;
    readonly radius: number;
}

interface Survey {
    readonly terrain: Terrain;
    readonly frame: PlayFrame;
    readonly flowers: readonly Planting[];
}

export function resolveHabitat(survey: Survey, distant: boolean): Habitat | undefined {
    const { terrain, frame: { camera } } = survey;
    const { yaw } = camera;
    switch (terrain.landscape) {
        case 'Blank world':
            return;
        case 'Grasslands': {
            const flower = resolveFlower(survey);
            if (flower) {
                return { ...flower, y: flower.y + .53 * flower.scale, kind: 'Butterfly', yaw, radius: butterflyRadius };
            }
            return;
        }
        case 'Snowlands':
        case 'Sky Islands': {
            return resolveCover(terrain, camera);
        }
        case 'Highlands':
        case 'Archipelago':
            return resolveLedge(terrain, camera);
        case 'Fjordfall':
            return resolveWater(terrain, camera, distant);
    }
}

function resolveCover(terrain: Terrain, camera: PlayFrame['camera']): Habitat | undefined {
    const yaw = camera.yaw;
    const spot = computeSpot(camera, 5.8, -.72);
    const y = groundLevel(terrain, spot);
    for (let x = Math.floor(spot.x - 1); x <= spot.x + 1; x++) {
        for (let z = Math.floor(spot.z - 1); z <= spot.z + 1; z++) {
            const floor = terrainCell(terrain, { x, y: y - 1, z });
            if (
                columnEdits(terrain, x, z).length || (floor !== 'Grass' && floor !== 'Snow') ||
                groundLevel(terrain, { x, z }) !== y
            ) {
                return;
            }
        }
    }
    return { ...spot, y, yaw, kind: 'Rabbit', radius: 1.5 };
}

function computeSpot(camera: PlayFrame['camera'], ahead: number, side: number): GroundPoint {
    const { x, z, yaw } = camera;
    return { x: x + side * Math.cos(yaw) - ahead * Math.sin(yaw), z: z - side * Math.sin(yaw) - ahead * Math.cos(yaw) };
}

function resolveFlower({ flowers, frame: { camera }, terrain }: Survey) {
    let best: Planting | undefined;
    let score = Infinity;
    for (const flower of flowers) {
        const dx = flower.x - camera.x, dz = flower.z - camera.z;
        const side = dx * Math.cos(camera.yaw) - dz * Math.sin(camera.yaw);
        const ahead = -dx * Math.sin(camera.yaw) - dz * Math.cos(camera.yaw);
        if (ahead < 2.8 || ahead > 8 || Math.abs(side) > .21 * ahead) {
            continue;
        }
        const distance = Math.abs(ahead - 4) + Math.abs(side);
        if (distance < score && clearArea(terrain, flower, { radius: butterflyRadius })) {
            best = flower;
            score = distance;
        }
    }
    return best;
}

function resolveLedge(terrain: Terrain, camera: PlayFrame['camera']): Habitat | undefined {
    for (let ahead = 5; ahead <= 32; ahead++) {
        for (const offset of [-.075, -.035, .055]) {
            const spot = computeSpot(camera, ahead, ahead * offset);
            const x = Math.floor(spot.x), z = Math.floor(spot.z);
            const y = groundLevel(terrain, { x, z });
            const surface = terrainCell(terrain, { x, z, y: y - 1 });
            if (y < camera.y + 1.3 || surface === 'Water') {
                continue;
            }
            const below = computeSpot(camera, ahead - 1, ahead * offset);
            const perch = { x: x + .5, z: z + .5, y };
            // Snow-capped ledges can be built. The bird still needs clear air through its whole approach.
            const clearance = { radius: puffinRadius, flightFloor: surface === 'Snow' ? y : undefined };
            if (groundLevel(terrain, below) < y && clearArea(terrain, perch, clearance)) {
                return { ...perch, kind: 'Puffin', yaw: camera.yaw, radius: puffinRadius };
            }
        }
    }
}

function resolveWater(terrain: Terrain, camera: PlayFrame['camera'], distant: boolean): Habitat | undefined {
    const { radius, waterDepth, kind, near, far } = distant
        ? { radius: 5, waterDepth: 2, kind: 'Whale' as const, near: 24, far: 41 }
        : { radius: 1.5, waterDepth: 1, kind: 'Fish' as const, near: 6, far: 26 };
    for (let ahead = near; ahead <= far; ahead++) {
        const { x, z } = computeSpot(camera, ahead, 0);
        if (clearArea(terrain, { x, z }, { radius, waterDepth })) {
            return { x, y: 0, z, kind, yaw: camera.yaw, radius };
        }
    }
}

function clearArea(
    terrain: Terrain,
    center: GroundPoint,
    { radius, waterDepth = 0, flightFloor }: { radius: number; waterDepth?: number; flightFloor?: number; }
) {
    for (let x = Math.floor(center.x - radius); x < center.x + radius; x++) {
        for (let z = Math.floor(center.z - radius); z < center.z + radius; z++) {
            if (
                (flightFloor === undefined
                    ? columnEdits(terrain, x, z).length
                    : groundLevel(terrain, { x, z }) > flightFloor) ||
                (waterDepth && terrainCell(terrain, { x, y: -waterDepth, z }) !== 'Water')
            ) {
                return false;
            }
        }
    }
    return true;
}
