import * as THREE from 'three';

import { exposedFaces } from '../drawing/exposed-faces.ts';
import {
    adjacentCell,
    AREA,
    BLOCK_SIZE,
    blockCenter,
    resolveFaceInk,
    type Volume
} from '../drawing/extrusion.ts';
import {
    drawingStyles,
    grainDirections,
    palette,
    surfaceEffects,
    type PaintProperties
} from '../drawing/palette.ts';
import { resolvePaintFinish } from '../materials/finishes/paint-finish.ts';
import { shadePaint, shadePlainPaint } from '../materials/shade-paint.ts';
import type { WorldObject } from '../world/fjord-world.ts';
import { SurfaceNets } from './creations/surface-nets.ts';
import {
    animateSurfacePixels,
    createSurfacePixels,
    height,
    rows,
    tiles,
    width
} from './surface-pixels.ts';

const axes = [
    [-1, 0, 0, 0, 0, 1, 0, 1, 0],
    [1, 0, 0, 0, 0, -1, 0, 1, 0],
    [0, 1, 0, 1, 0, 0, 0, 0, -1],
    [0, -1, 0, 1, 0, 0, 0, 0, 1],
    [0, 0, -1, -1, 0, 0, 0, 1, 0],
    [0, 0, 1, 1, 0, 0, 0, 1, 0]
];
// Every object shares the same map. The upper rows are animated variants of each pigment.
export class SurfaceAtlas {
    private readonly bytes = createSurfacePixels();
    readonly map = new THREE.DataTexture(this.bytes, width, height);
    readonly material = new THREE.MeshLambertMaterial({ map: this.map, transparent: true });
    private frame = -1;
    constructor() {
        this.map.colorSpace = THREE.SRGBColorSpace;
        this.animate(0, false);
    }
    animate(seconds: number, reduced: boolean) {
        const frame = reduced ? 0 : Math.floor(seconds * 8) % 32;
        if (this.frame === frame) {
            return;
        }
        this.frame = frame;
        animateSurfacePixels(this.bytes, frame * Math.PI / 16);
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
export function computePaintFootprint(cells: Uint8Array) {
    const footprint = new Uint8Array(AREA);
    for (let i = 0; i < cells.length; i++) {
        if (cells[i]) {
            footprint[i % AREA] = 1;
        }
    }
    return footprint;
}

function silhouetteEdges(faces: readonly number[], grid: Uint8Array) {
    const edges = new Uint8Array(faces.length * 4);
    faces.forEach((address, index) => {
        const pixel = Math.floor(address / 6) % AREA;
        const face = address % 6;
        const start = index * 4;
        if (face < 4) {
            if (!grid[adjacentCell(pixel, face)]) {
                edges.fill(1, start, start + 4);
            }
            return;
        }
        // Front and back have opposite horizontal texture axes.
        const first = !grid[adjacentCell(pixel, face === 4 ? 1 : 0)];
        const last = !grid[adjacentCell(pixel, face === 4 ? 0 : 1)];
        const top = !grid[adjacentCell(pixel, 2)];
        const bottom = !grid[adjacentCell(pixel, 3)];
        edges[start] = Number(first || bottom);
        edges[start + 1] = Number(last || bottom);
        edges[start + 2] = Number(last || top);
        edges[start + 3] = Number(first || top);
    });
    return new THREE.BufferAttribute(edges, 1);
}

interface FinishBuffer {
    readonly values: number[];
    readonly axes: number[];
}

function appendFinish(buffer: FinishBuffer, face: number, finish: PaintProperties | undefined) {
    // Keep the authored projection when smoothing blends normals. Each direction has three axes.
    const direction = finish?.grain ? grainDirections.indexOf(finish.grain) + 1 : 0;
    const axis = Math.floor(face / 2) + direction * 3;
    const style = finish?.style ? drawingStyles.indexOf(finish.style) + 1 : 0;
    for (let corner = 0; corner < 4; corner++) {
        buffer.axes.push(axis);
        if (finish) {
            buffer.values.push(1 - finish.transparency / 100, finish.gloss / 100, finish.reflection / 100, style);
        }
        else {
            buffer.values.push(-1, 0, 0, 0);
        }
    }
}

export interface VoxelMesh {
    readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshLambertMaterial>;
    readonly faces: readonly number[];
    readonly translucent: boolean;
    readonly animated: boolean;
}
export function createVoxelMesh(
    volume: Volume & { readonly corners?: SurfaceNets; readonly footprint?: Uint8Array; },
    material: THREE.MeshLambertMaterial,
    item?: WorldObject
): VoxelMesh {
    const surface: Surface = { positions: [], indices: [], uv: [], normals: [], faces: [] };
    const buffer: FinishBuffer | undefined = item?.paintProperties || item?.sketch.faceFinishes
        ? { values: [], axes: [] }
        : undefined;
    const finishes = item?.paintProperties && new Map(
        Object.keys(item.paintProperties).map(Number).map((ink) => [ink, resolvePaintFinish(item, ink).properties])
    );
    let translucent = false, animated = false;
    for (const cell of exposedFaces(volume.cells)) {
        const ink = resolveFaceInk(volume, cell.i, cell.face);
        const local = item?.sketch.faceFinishes?.[cell.i * 6 + cell.face];
        const effect = local?.effect === 'None' ? undefined : local?.effect ?? item?.surfaceEffects?.[ink];
        const finish = local?.properties ?? finishes?.get(ink);
        if (buffer) {
            appendFinish(buffer, cell.face, finish);
        }
        translucent ||= finish
            ? finish.transparency > 0
            : effect === 'Water' || (!effect && palette[ink - 1].material === 'Glass');
        animated ||= !!effect;
        const tile = effect ? palette.length + surfaceEffects.indexOf(effect) * tiles + (ink - 1) % tiles : ink - 1;
        appendFace(surface, volume, { ...cell, tile });
    }
    if (item?.surface === 'Smooth') {
        const corners = volume.corners ?? new SurfaceNets(volume);
        corners.round(surface.positions, surface.normals);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(surface.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(surface.normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(surface.uv, 2));
    if (item) {
        const footprint = volume.footprint ?? computePaintFootprint(volume.cells);
        geometry.setAttribute('paintEdge', silhouetteEdges(surface.faces, footprint));
    }
    if (buffer) {
        geometry.setAttribute('paintFinish', new THREE.Float32BufferAttribute(buffer.values, 4));
        geometry.setAttribute('paintAxis', new THREE.Uint8BufferAttribute(buffer.axes, 1));
        shadePaint(material);
    }
    else if (item) {
        shadePlainPaint(material);
    }
    geometry.setIndex(surface.indices);
    return { mesh: new THREE.Mesh(geometry, material), faces: surface.faces, translucent, animated };
}
