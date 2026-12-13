import * as THREE from 'three';
import { baseLevel, type Terrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { columnEdits, inside, terrainCell, type Cell } from '../terrain/voxel-world.ts';
import type { GroundPoint } from '../world/fjord-world.ts';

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
const directions = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
// Count contiguous water next to a visible face. Edited pools can sit above or below sea level.
function waterDepth(world: Terrain, start: Cell, step: number) {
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

const lagoon = new THREE.Color('#12d8d1');
const channel = new THREE.Color('#045e96');
function faceTint(material: TerrainMaterial, depth: number) {
    const color = new THREE.Color(palette[material]);
    if (!depth) {
        return color;
    }
    const water = lagoon.clone().lerp(channel, 1 - Math.exp(-(depth - 1) * .42));
    if (material === 'Water') {
        return water;
    }
    const light = Math.exp(-.21 * depth);
    color.r *= .24 * light;
    color.g *= light;
    color.b *= light;
    return color.lerp(water, .5);
}

class Faces {
    readonly coordinates: number[] = [];
    readonly colors: number[] = [];
    readonly indices: number[] = [];
    readonly water: number[] = [];
    add(center: THREE.Vector3, normal: THREE.Vector3, face: { material: TerrainMaterial; depth: number; }) {
        const u = new THREE.Vector3(normal.y, normal.z, normal.x);
        const v = normal.clone().cross(u);
        const base = this.coordinates.length / 3;
        const { material, depth } = face;
        const color = faceTint(material, depth).multiplyScalar(
            0.95 + 0.05 * Math.sin(center.x * 23 + center.z * 9)
        );
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
            this.coordinates.push(
                ...center.clone().addScaledVector(normal, 0.5).addScaledVector(u, a / 2).addScaledVector(v, b / 2)
                    .toArray()
            );
            this.colors.push(color.r, color.g, color.b);
        }
        const indices = material === 'Water' ? this.water : this.indices;
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    geometry() {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.coordinates, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
        geometry.setIndex(this.indices.concat(this.water));
        geometry.addGroup(0, this.indices.length, 0);
        if (this.water.length) {
            geometry.addGroup(this.indices.length, this.water.length, 1);
        }
        geometry.computeVertexNormals();
        return geometry;
    }
}
function column(world: Terrain, x: number, z: number) {
    const level = baseLevel(world, x, z);
    const candidates = new Set<number>([level - 1, 0, -1]);
    if (world.landscape === 'Sky Islands') {
        candidates.add(level - 6);
    }
    for (const [dx, , dz] of directions) {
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
function addCellFaces(faces: Faces, world: Terrain, cell: Cell) {
    const material = terrainCell(world, cell);
    if (material === 'Air') {
        return;
    }
    const { x, y, z } = cell;
    for (const [dx, dy, dz] of directions) {
        const neighbour = { x: x + dx, y: y + dy, z: z + dz };
        const other = terrainCell(world, neighbour);
        if (other !== 'Air' && !(other === 'Water' && material !== 'Water')) {
            continue;
        }
        let depth = 0;
        if (material === 'Water') {
            depth = waterDepth(world, cell, -1);
        }
        else if (other === 'Water') {
            depth = waterDepth(world, neighbour, 1);
        }
        faces.add(new THREE.Vector3(x + .5, y + .5, z + .5), new THREE.Vector3(dx, dy, dz), { material, depth });
    }
}

export function buildChunk(world: Terrain, origin: GroundPoint) {
    const faces = new Faces();
    for (let x = origin.x; x < origin.x + 16; x++) {
        for (let z = origin.z; z < origin.z + 16; z++) {
            if (!inside(world, x, z)) {
                continue;
            }
            for (const y of column(world, x, z)) {
                addCellFaces(faces, world, { x, y, z });
            }
        }
    }
    return faces.geometry();
}
