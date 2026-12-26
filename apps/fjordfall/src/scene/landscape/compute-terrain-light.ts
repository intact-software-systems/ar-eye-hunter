import * as THREE from 'three';

import {
    baseLevel,
    type Terrain,
    type TerrainMaterial
} from '../../terrain/landscapes.ts';
import {
    columnEdits,
    terrainCell,
    type Cell
} from '../../terrain/voxel-world.ts';

export interface TerrainFace {
    readonly material: TerrainMaterial;
    readonly outside: Cell;
    readonly cell: Cell;
    readonly submerged: boolean;
}

export const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const lagoon = new THREE.Color('#12d8d1');
const channel = new THREE.Color('#045e96');
const fullLight = [1, 1, 1, 1];

interface TerrainLight {
    readonly color: THREE.Color;
    readonly light: readonly number[];
    readonly depth: number;
}

const palette: Record<TerrainMaterial, string> = {
    Grass: '#83ae55',
    Rock: '#748294',
    Snow: '#edf7fc',
    Water: '#339ab3',
    Wood: '#865433',
    Leaves: '#398355',
    Road: '#ac906c',
    Sand: '#e1c58e',
    Air: '#ffffff'
};

export function computeTerrainLight(
    face: TerrainFace,
    world: Terrain,
    axes: { u: THREE.Vector3; v: THREE.Vector3; normal: THREE.Vector3; }
): TerrainLight {
    const { material, outside, cell, submerged } = face;
    const water = material === 'Water';
    const depth = water ? computeWaterDepth(world, cell, -1) : submerged ? computeWaterDepth(world, outside, 1) : 0;
    const color = computeFaceTint(resolvePigment(world, face), depth, water).multiplyScalar(
        0.95 + 0.05 * Math.sin((cell.x + .5) * 23 + (cell.z + .5) * 9)
    );
    const light = depth ? fullLight : computeCornerLight(world, outside, axes);
    // Below the depth scan limit, solid faces receive only the base tint.
    const exposed = water ? axes.normal.y === 1 : depth > 0 && depth < 10 &&
        terrainCell(world, { x: outside.x, y: outside.y + depth, z: outside.z }) === 'Air';
    return { color, light, depth: exposed ? depth : 0 };
}

// Count contiguous water next to a visible face. Edited pools can sit above or below sea level.
function computeWaterDepth(world: Terrain, start: Cell, step: number) {
    if (!columnEdits(world, start.x, start.z).length) {
        const layers = step > 0 ? -start.y : start.y - baseLevel(world, start.x, start.z) + 1;
        return Math.min(10, layers);
    }
    let depth = 0;
    while (depth < 10 && terrainCell(world, { x: start.x, y: start.y + depth * step, z: start.z }) === 'Water') {
        depth++;
    }
    return depth;
}

function resolvePigment(world: Terrain, { material, cell, outside, submerged }: TerrainFace) {
    if (!world.season || submerged || material === 'Water') {
        return palette[material];
    }
    const { season } = world;
    const top = outside.y > cell.y;
    if (season === 'Winter' && top && (material === 'Sand' || material === 'Rock' || material === 'Leaves')) {
        return '#e4f6ff';
    }
    // Carry exposed snow around the lip of a stone roof above a timber wall.
    if (
        season === 'Winter' && material === 'Rock' && outside.y === cell.y && cell.y > 0 &&
        terrainCell(world, { ...cell, y: cell.y - 1 }) === 'Wood' &&
        terrainCell(world, { ...cell, y: cell.y + 1 }) === 'Air'
    ) {
        return '#e4f6ff';
    }
    if (material !== 'Grass' && material !== 'Leaves') {
        return palette[material];
    }
    const grove = Math.sin(cell.x * .57 + cell.z * .36) + Math.sin(cell.z * .73 - cell.x * .27);
    if (material === 'Grass') {
        switch (season) {
            case 'Spring':
                return grove > .4 ? '#93d978' : '#76c776';
            case 'Summer':
                return '#9fba45';
            case 'Autumn':
                return grove > .4 ? '#da983e' : '#cab05b';
            case 'Winter':
                return top ? '#d3eaff' : '#94b4cf';
        }
    }
    if (season === 'Spring') {
        return grove > .1 ? '#ff99b6' : '#ffcfdf';
    }
    if (season === 'Autumn') {
        return grove > .4 ? '#ffbd31' : grove < -.4 ? '#c44925' : '#f88623';
    }
    return palette.Leaves;
}

function computeFaceTint(pigment: string, depth: number, surface: boolean) {
    const color = new THREE.Color(pigment);
    if (!depth) {
        return color;
    }
    const water = lagoon.clone().lerp(channel, 1 - Math.exp(-(depth - 1) * .42));
    if (surface) {
        return water;
    }
    const light = Math.exp(-.21 * depth);
    color.r *= .24 * light;
    color.g *= light;
    color.b *= light;
    return color.lerp(water, .5);
}

function computeCornerLight(world: Terrain, outside: Cell, axes: { u: THREE.Vector3; v: THREE.Vector3; }) {
    const { u, v } = axes;
    function solid(a: number, b: number) {
        const material = terrainCell(world, {
            x: outside.x + a * u.x + b * v.x,
            y: outside.y + a * u.y + b * v.y,
            z: outside.z + a * u.z + b * v.z
        });
        return material !== 'Air' && material !== 'Water';
    }
    const sides = [solid(0, -1), solid(1, 0), solid(0, 1), solid(-1, 0)];
    return corners.map(([a, b], i) => {
        const walls = Number(sides[i]) + Number(sides[(i + 3) % 4]);
        if (walls === 2) {
            return .38;
        }
        return 1 - walls * .24 - (solid(a, b) ? .15 : 0);
    });
}
