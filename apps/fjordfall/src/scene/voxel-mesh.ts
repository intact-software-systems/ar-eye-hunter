import * as THREE from 'three';

import {
    BLOCK_SIZE,
    blockCenter,
    exposedFaces,
    resolveFaceInk,
    type Volume
} from '../drawing/extrusion.ts';
import {
    colours,
    finishes,
    palette,
    surfaceEffects
} from '../drawing/palette.ts';
import { shadePaint } from '../materials/finish-shader.ts';
import type { WorldObject } from '../world/fjord-world.ts';

const tiles = colours.length;
const rows = finishes.length + surfaceEffects.length;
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

const width = tiles * tileSize;
const height = rows * tileSize;
function pixel(tile: number, x: number, y: number) {
    return (tile % tiles * tileSize + x + (Math.floor(tile / tiles) * tileSize + y) * width) * 4;
}

// Every object shares the same map. The upper rows are animated variants of each pigment.
export class SurfaceAtlas {
    private readonly bytes = new Uint8Array(width * height * 4);
    readonly map = new THREE.DataTexture(this.bytes, width, height);
    readonly material = new THREE.MeshLambertMaterial({ map: this.map, transparent: true });
    private frame = -1;
    constructor() {
        this.map.colorSpace = THREE.SRGBColorSpace;
        palette.forEach(({ colour, material }, index) => {
            const base = new THREE.Color(colour).convertLinearToSRGB().toArray();
            for (let y = 0; y < tileSize; y++) {
                for (let x = 0; x < tileSize; x++) {
                    const offset = pixel(index, x, y);
                    const factor = textureValue(material, x, y);
                    for (let channel = 0; channel < 3; channel++) {
                        this.bytes[offset + channel] = Math.min(255, base[channel] * 255 * factor);
                    }
                    this.bytes[offset + 3] = material === 'Glass' ? 155 : 255;
                }
            }
        });
        this.animate(0, false);
    }
    animate(seconds: number, reduced: boolean) {
        const frame = reduced ? 0 : Math.floor(seconds * 8) % 32;
        if (this.frame === frame) {
            return;
        }
        this.frame = frame;
        const phase = frame * Math.PI / 16;
        for (let y = 0; y < tileSize; y++) {
            for (let x = 0; x < tileSize; x++) {
                const wave = Math.sin(y * 1.15 + phase * 2 + Math.cos(x * .7 + phase));
                const crack = Math.sin(x * .85 + Math.cos(y * .6 + phase)) +
                    Math.cos(y * .85 + Math.sin(x * .55 - phase));
                const pulse = (1 + Math.cos(phase * 2 - Math.hypot(x - 7.5, y - 7.5) * .75)) * .5;
                for (let i = 0; i < tiles; i++) {
                    const source = pixel(i, x, y);
                    const water = pixel(palette.length + i, x, y);
                    const lava = water + width * tileSize * 4;
                    const light = lava + width * tileSize * 4;
                    for (let c = 0; c < 3; c++) {
                        const pigment = this.bytes[source + c];
                        this.bytes[water + c] = Math.min(
                            255,
                            pigment * .48 + c * 48 + (wave > .78 ? 89 : 24 + wave * 18)
                        );
                        this.bytes[lava + c] = crack > .35
                            ? pigment * .24 + 14
                            : Math.min(255, pigment * .36 + (c === 0 ? 224 : c === 1 ? 74 - crack * 46 : 12));
                        this.bytes[light + c] = Math.min(255, pigment * (.66 + pulse * .44) + pulse * 86);
                    }
                    this.bytes[water + 3] = 215;
                    this.bytes[lava + 3] = 255;
                    this.bytes[light + 3] = 255;
                }
            }
        }
        this.map.needsUpdate = true;
    }
}
interface Surface {
    positions: number[];
    normals: number[];
    uv: number[];
    indices: number[];
    faces: number[];
}
function appendFace(surface: Surface, volume: Volume, cell: { i: number; face: number; tile: number; }) {
    const { i, face, tile } = cell;

    const center = blockCenter(volume, i);
    const axis = axes[face];
    const base = surface.positions.length / 3;
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        for (let n = 0; n < 3; n++) {
            surface.positions.push(
                (center[n] + axis[n] / 2 + (u - 0.5) * axis[n + 3] + (v - 0.5) * axis[n + 6]) * BLOCK_SIZE
            );
            surface.normals.push(axis[n]);
        }
        surface.uv.push((tile % tiles + 0.04 + 0.92 * u) / tiles, (Math.floor(tile / tiles) + 0.04 + 0.92 * v) / rows);
    }
    surface.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    surface.faces.push(i * 6 + face);
}
export interface VoxelMesh {
    readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
    readonly faces: readonly number[];
    readonly translucent: boolean;
    readonly animated: boolean;
}
export function createVoxelMesh(
    volume: Volume,
    material: THREE.MeshLambertMaterial,
    item?: WorldObject
): VoxelMesh {
    const surface: Surface = { positions: [], indices: [], uv: [], normals: [], faces: [] };
    const finishesByVertex: number[] | undefined = item?.paintProperties || item?.sketch.faceFinishes ? [] : undefined;
    let translucent = false, animated = false;
    for (const cell of exposedFaces(volume.cells)) {
        const ink = resolveFaceInk(volume, cell.i, cell.face);
        const local = item?.sketch.faceFinishes?.[cell.i * 6 + cell.face];
        const effect = local?.effect === 'None' ? undefined : local?.effect ?? item?.surfaceEffects?.[ink];
        const finish = local?.properties ?? item?.paintProperties?.[ink];
        if (finishesByVertex) {
            for (let corner = 0; corner < 4; corner++) {
                if (finish) {
                    finishesByVertex.push(1 - finish.transparency / 100, finish.gloss / 100, finish.reflection / 100);
                }
                else {
                    finishesByVertex.push(-1, 0, 0);
                }
            }
        }
        translucent ||= finish
            ? finish.transparency > 0
            : effect === 'Water' || (!effect && palette[ink - 1].material === 'Glass');
        animated ||= !!effect;
        const tile = effect ? palette.length + surfaceEffects.indexOf(effect) * tiles + (ink - 1) % tiles : ink - 1;
        appendFace(surface, volume, { ...cell, tile });
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(surface.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(surface.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(surface.uv, 2));
    if (finishesByVertex) {
        geometry.setAttribute('paintFinish', new THREE.Float32BufferAttribute(finishesByVertex, 3));
        shadePaint(material);
    }
    geometry.setIndex(surface.indices);
    return { mesh: new THREE.Mesh(geometry, material), faces: surface.faces, translucent, animated };
}
