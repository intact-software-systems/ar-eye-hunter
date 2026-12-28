import { GRID_SIZE } from '../../drawing/extrusion.ts';
import type { Terrain, TerrainMaterial } from '../landscapes.ts';

export interface WorldMap {
    readonly relief: readonly number[];
    readonly biomes: readonly number[];
    readonly blend: number;
}
const edge = GRID_SIZE - 1;
function axis(position: number, size: number, blend: number) {
    const unit = Math.min(edge, Math.max(0, (position + .5) * GRID_SIZE / size + GRID_SIZE / 2 - .5));
    const low = Math.floor(unit);
    const fraction = unit - low;
    const weight = blend === 0 ? Number(fraction >= .5) : Math.max(0, Math.min(1, .5 + (fraction - .5) * 100 / blend));
    return { low, high: Math.min(edge, low + 1), weight };
}

const levels = [0, -7, 2, 8, 18];
interface LevelSample {
    readonly world: Terrain;
    readonly x: number;
    readonly z: number;
    readonly original: number;
}
export function mappedLevel({ world, x, z, original }: LevelSample) {
    const map = world.generation?.map;
    if (!map) {
        return original;
    }
    const col = axis(x, world.size, map.blend);
    const row = axis(z, world.size, map.blend);
    const sky = world.landscape === 'Sky Islands';
    const relief = map.relief;
    function height(index: number) {
        const ink = relief[index];
        if (!ink) {
            return original;
        }
        if (sky && ink === 1) {
            return -256;
        }
        return levels[ink];
    }
    const nearest = height((row.weight < .5 ? row.low : row.high) * GRID_SIZE + (col.weight < .5 ? col.low : col.high));
    if (nearest === -256) {
        return nearest;
    }
    // A cliff edge blends with the nearest island height, never the void below.
    function sample(index: number) {
        const value = height(index);
        return value === -256 ? nearest : value;
    }
    function line(r: number) {
        return sample(r * GRID_SIZE + col.low) * (1 - col.weight) + sample(r * GRID_SIZE + col.high) * col.weight;
    }
    const value = line(row.low) * (1 - row.weight) + line(row.high) * row.weight;
    if (original === -256) {
        return Math.round(value);
    }
    const distance = Math.hypot(x, z - 10);
    return Math.round(original + (value - original) * Math.min(1, Math.max(0, (distance - 6) / 6)));
}

const surfaces: readonly (TerrainMaterial | undefined)[] = [undefined, 'Grass', 'Sand', 'Snow', 'Rock'];
export function mappedSurface(world: Terrain, x: number, z: number) {
    const map = world.generation?.map;
    if (!map) {
        return;
    }
    const col = axis(x, world.size, map.blend);
    const row = axis(z, world.size, map.blend);
    // One repeatable sample per voxel keeps a soft transition between solid block colours.
    let hash = Math.imul(x, 73856093) ^ Math.imul(z, 19349663) ^ world.seed;
    hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
    const c = (hash & 65535) / 65536 < col.weight ? col.high : col.low;
    const r = (hash >>> 16) / 65536 < row.weight ? row.high : row.low;
    return surfaces[map.biomes[r * GRID_SIZE + c]];
}
