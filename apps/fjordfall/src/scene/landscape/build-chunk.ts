import * as THREE from 'three';

import type { Terrain } from '../../terrain/landscapes.ts';
import { terrainCell, type Cell } from '../../terrain/voxel-world.ts';
import type { GroundPoint } from '../../world/fjord-world.ts';
import { ChunkColumns } from './chunk-columns.ts';
import {
    computeTerrainLight,
    corners,
    type TerrainFace
} from './compute-terrain-light.ts';

interface ChunkGeometry {
    readonly land: THREE.BufferGeometry;
    readonly water: THREE.BufferGeometry | undefined;
}

interface ChunkFaces {
    readonly land: Faces;
    readonly water: Faces;
}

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
    private readonly columns: ChunkColumns;
    constructor(world: Terrain, columns: ChunkColumns) {
        this.columns = columns;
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
        const { offsets, normal } = axes;
        // A one-step wall vanishes where both ends meet. At a sharp transition
        // retain just the triangle between the shared midpoint and the vertical edge.
        if (
            !normal.y && this.columns.getSlopeHeight(cell.x + offsets[0].x, cell.z + offsets[0].z) &&
            this.columns.getSlopeHeight(cell.x + offsets[2].x, cell.z + offsets[2].z)
        ) {
            return;
        }
        const { color, light, depth } = computeTerrainLight(face, this.world, axes);
        let slopingTop = false;
        for (let i = 0; i < 4; i++) {
            const offset = offsets[i];
            const x = cell.x + offset.x;
            const z = cell.z + offset.z;
            const slope = normal.y < 0 ? 0 : this.columns.getSlopeHeight(x, z);
            if (slope && !normal.y && offset.y) {
                continue;
            }
            slopingTop ||= normal.y > 0 && slope !== 0;
            this.coordinates.push(x, slope || cell.y + offset.y, z);
            // The old step no longer casts ambient occlusion at this corner.
            const brightness = slope ? 1 : light[i];
            this.colors.push(color.r * brightness, color.g * brightness, color.b * brightness);
            this.depths.push(depth);
            if (banks) {
                this.addBankDistances(banks, offset);
            }
        }
        if (slopingTop) {
            this.triangulateSlope(base, cell, color);
        }
        else {
            // Join the darker pair so a single shaded corner fades naturally across the face.
            this.triangulate(base, light[0] + light[2] > light[1] + light[3]);
        }
    }

    private triangulateSlope(base: number, cell: Cell, color: THREE.Color) {
        // A diagonal through the placement height already gives the same surface as a centre fan.
        const level = cell.y + 1;
        const y = base * 3 + 1;
        const positions = this.coordinates;
        if (positions[y] + positions[y + 6] === 2 * level) {
            this.triangulate(base, false);
        }
        else if (positions[y + 3] + positions[y + 9] === 2 * level) {
            this.triangulate(base, true);
        }
        else {
            this.coordinates.push(cell.x + .5, level, cell.z + .5);
            this.colors.push(color.r, color.g, color.b);
            this.depths.push(0);
            for (let i = 0; i < 4; i++) {
                this.indices.push(base + i, base + (i + 1) % 4, base + 4);
            }
        }
    }

    private addBankDistances(banks: BankEdges, offset: THREE.Vector3) {
        this.bankDistances.push(
            banks.west ? offset.x : 1,
            banks.east ? 1 - offset.x : 1,
            banks.north ? offset.z : 1,
            banks.south ? 1 - offset.z : 1
        );
    }

    private triangulate(base: number, flipDiagonal: boolean) {
        const indices = this.indices;
        if (this.coordinates.length / 3 === base + 3) {
            indices.push(base, base + 1, base + 2);
            return;
        }
        if (flipDiagonal) {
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

function addCellFaces(chunk: ChunkFaces, world: Terrain, cell: Cell) {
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

export function buildChunk(world: Terrain, origin: GroundPoint): ChunkGeometry {
    const columns = new ChunkColumns(world, origin);
    const chunk = { land: new Faces(world, columns), water: new Faces(world, columns) };
    for (let x = origin.x; x < origin.x + 16; x++) {
        for (let z = origin.z; z < origin.z + 16; z++) {
            for (const y of columns.computeColumn(x, z)) {
                addCellFaces(chunk, world, { x, y, z });
            }
        }
    }
    return {
        land: chunk.land.createGeometry(),
        water: chunk.water.indices.length ? chunk.water.createGeometry() : undefined
    };
}
