import * as THREE from 'three';
import { baseLevel, type Terrain, type TerrainMaterial } from '../terrain/landscapes.ts';
import { columnEdits, inside, terrainCell } from '../terrain/voxel-world.ts';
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
class Faces {
    readonly coordinates: number[] = [];
    readonly colors: number[] = [];
    readonly indices: number[] = [];
    readonly water: number[] = [];
    add(center: THREE.Vector3, normal: THREE.Vector3, material: TerrainMaterial) {
        const u = new THREE.Vector3(normal.y, normal.z, normal.x);
        const v = normal.clone().cross(u);
        const base = this.coordinates.length / 3;
        const color = new THREE.Color(palette[material]).multiplyScalar(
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
export function buildChunk(world: Terrain, origin: GroundPoint) {
    const faces = new Faces();
    for (let x = origin.x; x < origin.x + 16; x++) {
        for (let z = origin.z; z < origin.z + 16; z++) {
            if (!inside(world, x, z)) {
                continue;
            }
            for (const y of column(world, x, z)) {
                const material = terrainCell(world, { x, y, z });
                if (material === 'Air') {
                    continue;
                }
                for (const [dx, dy, dz] of directions) {
                    const other = terrainCell(world, { x: x + dx, y: y + dy, z: z + dz });
                    if (other === 'Air' || other === 'Water' && material !== 'Water') {
                        faces.add(
                            new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5),
                            new THREE.Vector3(dx, dy, dz),
                            material
                        );
                    }
                }
            }
        }
    }
    return faces.geometry();
}
