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
const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const directions = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(([x, y, z]) => {
    const normal = new THREE.Vector3(x, y, z);
    const u = new THREE.Vector3(y, z, x);
    const v = normal.clone().cross(u);
    const offsets = corners.map(([a, b]) =>
        new THREE.Vector3(.5, .5, .5)
            .addScaledVector(normal, .5).addScaledVector(u, a / 2).addScaledVector(v, b / 2)
    );
    return { normal, u, v, offsets };
});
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

const fullLight = [1, 1, 1, 1];

function cornerLight(world: Terrain, outside: Cell, axes: { u: THREE.Vector3; v: THREE.Vector3; }) {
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

class Faces {
    private readonly world: Terrain;
    constructor(world: Terrain) {
        this.world = world;
    }
    readonly coordinates: number[] = [];
    readonly depths: number[] = [];
    readonly colors: number[] = [];
    readonly indices: number[] = [];
    add(
        cell: Cell,
        axes: typeof directions[number],
        face: { material: TerrainMaterial; depth: number; outside: Cell; }
    ) {
        const base = this.coordinates.length / 3;
        const { material, depth } = face;
        const color = faceTint(material, depth).multiplyScalar(
            0.95 + 0.05 * Math.sin((cell.x + .5) * 23 + (cell.z + .5) * 9)
        );
        const light = depth ? fullLight : cornerLight(this.world, face.outside, axes);
        const { outside } = face;
        // The depth scan stops at ten layers. Deeper faces only receive the base tint.
        const exposed = depth > 0 && depth < 10 && material !== 'Water' &&
            terrainCell(this.world, { x: outside.x, y: outside.y + depth, z: outside.z }) === 'Air';
        for (let i = 0; i < 4; i++) {
            const offset = axes.offsets[i];
            this.coordinates.push(cell.x + offset.x, cell.y + offset.y, cell.z + offset.z);
            this.colors.push(color.r * light[i], color.g * light[i], color.b * light[i]);
            if (material !== 'Water') {
                this.depths.push(exposed ? depth : 0);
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
    geometry() {
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.coordinates, 3));
        geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
        if (this.depths.length) {
            geometry.setAttribute('waterDepth', new THREE.Float32BufferAttribute(this.depths, 1));
        }
        geometry.setIndex(this.indices);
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
    const faces = material === 'Water' ? chunk.water : chunk.land;
    const { x, y, z } = cell;
    for (const axes of directions) {
        const { x: dx, y: dy, z: dz } = axes.normal;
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
        faces.add(cell, axes, {
            material,
            depth,
            outside: neighbour
        });
    }
}

export function buildChunk(world: Terrain, origin: GroundPoint) {
    const chunk = { land: new Faces(world), water: new Faces(world) };
    for (let x = origin.x; x < origin.x + 16; x++) {
        for (let z = origin.z; z < origin.z + 16; z++) {
            if (!inside(world, x, z)) {
                continue;
            }
            for (const y of column(world, x, z)) {
                addCellFaces(chunk, world, { x, y, z });
            }
        }
    }
    return { land: chunk.land.geometry(), water: chunk.water.indices.length ? chunk.water.geometry() : undefined };
}
