import * as THREE from 'three';

import { baseLevel, type Terrain } from '../terrain/landscapes.ts';
import {
    columnEdits,
    inside,
    terrainCell,
    type Cell
} from '../terrain/voxel-world.ts';
import type { GroundPoint } from '../world/fjord-world.ts';
import {
    computeTerrainLight,
    corners,
    type TerrainFace
} from './landscape/compute-terrain-light.ts';

interface BankEdges {
    west: boolean;
    east: boolean;
    north: boolean;
    south: boolean;
}

// Emit the top last so its shoreline reuses the four horizontal visibility checks.
const directions = [[1, 0, 0], [-1, 0, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]].map(([x, y, z]) => {
    const normal = new THREE.Vector3(x, y, z);
    const u = new THREE.Vector3(y, z, x);
    const v = normal.clone().cross(u);
    const offsets = corners.map(([a, b]) =>
        new THREE.Vector3(.5, .5, .5)
            .addScaledVector(normal, .5).addScaledVector(u, a / 2).addScaledVector(v, b / 2)
    );
    return { normal, u, v, offsets };
});

class Faces {
    private readonly world: Terrain;
    constructor(world: Terrain) {
        this.world = world;
    }
    readonly coordinates: number[] = [];
    readonly bankDistances: number[] = [];
    readonly depths: number[] = [];
    readonly colors: number[] = [];
    readonly indices: number[] = [];
    add(
        face: TerrainFace,
        axes: typeof directions[number],
        banks: BankEdges | undefined
    ) {
        const base = this.coordinates.length / 3;
        const { cell } = face;
        const { color, light, depth } = computeTerrainLight(face, this.world, axes);
        for (let i = 0; i < 4; i++) {
            const offset = axes.offsets[i];
            this.coordinates.push(cell.x + offset.x, cell.y + offset.y, cell.z + offset.z);
            this.colors.push(color.r * light[i], color.g * light[i], color.b * light[i]);
            this.depths.push(depth);
            if (banks) {
                this.bankDistances.push(
                    banks.west ? offset.x : 1,
                    banks.east ? 1 - offset.x : 1,
                    banks.north ? offset.z : 1,
                    banks.south ? 1 - offset.z : 1
                );
            }
        }
        const indices = this.indices;
        // Join the darker pair so a single shaded corner fades naturally across the face.
        if (light[0] + light[2] > light[1] + light[3]) {
            indices.push(base, base + 1, base + 3, base + 1, base + 2, base + 3);
        }
        else {
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }
    createGeometry() {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.coordinates, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
        if (this.bankDistances.length) {
            geometry.setAttribute('bankDistance', new THREE.Uint8BufferAttribute(this.bankDistances, 4));
        }
        geometry.setAttribute('waterDepth', new THREE.Uint8BufferAttribute(this.depths, 1));
        geometry.setIndex(this.indices);
        geometry.computeVertexNormals();
        return geometry;
    }
}

function computeColumn(world: Terrain, x: number, z: number) {
    const level = baseLevel(world, x, z);
    const candidates = new Set<number>([level - 1, 0, -1]);
    if (world.landscape === 'Sky Islands') {
        candidates.add(level - 6);
    }
    for (const { normal: { x: dx, z: dz } } of directions) {
        const neighbor = baseLevel(world, x + dx, z + dz);
        const bottom = world.landscape === 'Sky Islands' ? level - 6 : Math.max(-256, neighbor);
        for (let y = bottom; y < level; y++) {
            candidates.add(y);
        }
        for (const y of columnEdits(world, x + dx, z + dz)) {
            candidates.add(y);
            candidates.add(y - 1);
            candidates.add(y + 1);
        }
    }
    return candidates;
}

function addCellFaces(chunk: { land: Faces; water: Faces; }, world: Terrain, cell: Cell) {
    const material = terrainCell(world, cell);
    if (material === 'Air') {
        return;
    }
    const banks = material === 'Water' ? { west: false, east: false, north: false, south: false } : undefined;
    const faces = banks ? chunk.water : chunk.land;
    const { x, y, z } = cell;
    for (const axes of directions) {
        const { x: dx, y: dy, z: dz } = axes.normal;
        const neighbour = { x: x + dx, y: y + dy, z: z + dz };
        const other = terrainCell(world, neighbour);
        if (other !== 'Air' && other !== 'Water') {
            if (banks) {
                banks.west ||= dx === -1;
                banks.east ||= dx === 1;
                banks.north ||= dz === -1;
                banks.south ||= dz === 1;
            }
            continue;
        }
        if (other === 'Water' && banks) {
            continue;
        }
        faces.add({ material, cell, submerged: other === 'Water', outside: neighbour }, axes, banks);
    }
}

export function buildChunk(world: Terrain, origin: GroundPoint) {
    const chunk = { land: new Faces(world), water: new Faces(world) };
    for (let x = origin.x; x < origin.x + 16; x++) {
        for (let z = origin.z; z < origin.z + 16; z++) {
            if (!inside(world, x, z)) {
                continue;
            }
            for (const y of computeColumn(world, x, z)) {
                addCellFaces(chunk, world, { x, y, z });
            }
        }
    }
    return {
        land: chunk.land.createGeometry(),
        water: chunk.water.indices.length ? chunk.water.createGeometry() : undefined
    };
}
