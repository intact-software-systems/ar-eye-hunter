import * as THREE from 'three';

import {
    AREA,
    BLOCK_SIZE,
    computeVolume,
    exposedFaces,
    GRID_SIZE,
    type Sketch,
    type Volume
} from '../drawing/extrusion.ts';
import { palette } from '../drawing/palette.ts';

const tiles = 8;
const tileSize = 16;
const axes = [
    [-1, 0, 0, 0, 0, 1, 0, 1, 0],
    [1, 0, 0, 0, 0, -1, 0, 1, 0],
    [0, 1, 0, 1, 0, 0, 0, 0, -1],
    [0, -1, 0, 1, 0, 0, 0, 0, 1],
    [0, 0, -1, -1, 0, 0, 0, 1, 0],
    [0, 0, 1, 1, 0, 0, 0, 1, 0]
];
function textureValue(material: string, x: number, y: number) {
    const grain = ((x * 39 + y * 13 + x * y * 7) % 29) / 29;
    switch (material) {
        case 'Timber':
            return (y % 5 === 0 ? 0.62 : 0.82) + 0.1 * grain + 0.1 * Math.sin(y + x * 0.15);
        case 'Glass':
            return (x + y) % 13 < 3 ? 1.4 : 0.95;
        case 'Steel':
            return (x === 1 || y === 1 || x === 14 || y === 14) ? 0.64 : 1.04 + 0.18 * Math.sin((x + y) / 4);
        default:
            return (x === 0 || y === 0) ? 0.84 : 0.96 + grain * 0.08;
    }
}
export function createAtlas() {
    const size = tiles * tileSize;
    const bytes = new Uint8Array(size * size * 4);
    palette.forEach(({ colour, material }, index) => {
        const base = new THREE.Color(colour).convertLinearToSRGB().toArray();
        for (let y = 0; y < tileSize; y++) {
            for (let x = 0; x < tileSize; x++) {
                const offset = (index % tiles * tileSize + x + (Math.floor(index / tiles) * tileSize + y) * size) * 4;
                const factor = textureValue(material, x, y);
                for (let channel = 0; channel < 3; channel++) {
                    bytes[offset + channel] = Math.min(255, base[channel] * 255 * factor);
                }
                bytes[offset + 3] = material === 'Glass' ? 155 : 255;
            }
        }
    });
    const map = new THREE.DataTexture(bytes, size, size);
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;
    return new THREE.MeshLambertMaterial({ map, transparent: true });
}
interface Surface {
    positions: number[];
    normals: number[];
    uv: number[];
    indices: number[];
    faces: number[];
}
function appendFace(surface: Surface, volume: Volume, cell: { i: number; face: number; }) {
    const { i, face } = cell;
    const tile = volume.cells[i] - 1;
    const center = [
        i % GRID_SIZE - (volume.minX + volume.maxX) / 2,
        volume.maxRow - Math.floor(i % AREA / GRID_SIZE) + 0.5,
        Math.floor(i / AREA) - (volume.minZ + volume.maxZ) / 2
    ];
    const axis = axes[face];
    const base = surface.positions.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        for (let n = 0; n < 3; n++) {
            surface.positions.push(
                (center[n] + axis[n] / 2 + (u - 0.5) * axis[n + 3] + (v - 0.5) * axis[n + 6]) * BLOCK_SIZE
            );
            surface.normals.push(axis[n]);
        }
        surface.uv.push((tile % tiles + 0.04 + 0.92 * u) / tiles, (Math.floor(tile / tiles) + 0.04 + 0.92 * v) / tiles);
    }
    surface.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    surface.faces.push(i * 6 + face);
}
export interface VoxelMesh {
    readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
    readonly faces: readonly number[];
}
export function createVoxelMesh(sketch: Sketch, material: THREE.MeshLambertMaterial): VoxelMesh {
    const volume = computeVolume(sketch);
    const surface: Surface = { positions: [], indices: [], uv: [], normals: [], faces: [] };
    for (const cell of exposedFaces(volume.cells)) {
        appendFace(surface, volume, cell);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(surface.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(surface.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(surface.uv, 2));
    geometry.setIndex(surface.indices);
    return { mesh: new THREE.Mesh(geometry, material), faces: surface.faces };
}
