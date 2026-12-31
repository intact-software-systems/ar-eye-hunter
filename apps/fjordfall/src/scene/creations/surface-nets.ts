import { BLOCK_SIZE, type Volume } from '../../drawing/extrusion.ts';
import {
    computeCornerMasks,
    layer,
    row,
    surfaceCorners
} from './surface-corners.ts';

interface Curves {
    readonly field: Float32Array;
    readonly offsets: Uint32Array;
}

interface CornerPass extends Curves {
    readonly holdFlats: boolean;
    readonly fine: boolean;
    readonly normalWeight: number;
    readonly masks: Uint8Array;
    readonly next: Float32Array;
}

const adjacent = [-1, 1, -row, row, -layer, layer];

// All rigid pieces use one visible lattice, even where a seam adds interior faces.
// Only the finished positions and normals survive mesh construction.
export class SurfaceNets {
    private readonly masks: Uint8Array;
    private readonly left: number;
    private readonly bottom: number;
    private readonly back: number;
    private readonly curves: Curves;
    constructor(volume: Volume, fine = false) {
        this.left = (volume.minX + volume.maxX + 1) / 2;
        this.bottom = volume.maxRow + 1;
        this.back = (volume.minZ + volume.maxZ + 1) / 2;
        this.masks = computeCornerMasks(volume);
        this.curves = computeCurves(this.masks, fine);
    }
    round(positions: number[], normals: number[]) {
        for (let i = 0; i < positions.length; i += 3) {
            const x = Math.round(this.left + positions[i] / BLOCK_SIZE);
            const y = Math.round(this.bottom - positions[i + 1] / BLOCK_SIZE);
            const z = Math.round(this.back + positions[i + 2] / BLOCK_SIZE);
            const index = x + y * row + z * layer;
            const corner = surfaceCorners[this.masks[index]];
            if (!corner) {
                continue;
            }
            const { normal } = corner;
            const base = this.curves.offsets[index];

            const dot = normal[0] * normals[i] + normal[1] * normals[i + 1] + normal[2] * normals[i + 2];
            for (let axis = 0; axis < 3; axis++) {
                positions[i + axis] += this.curves.field[base + axis] * BLOCK_SIZE;
            }
            if (dot > 0) {
                for (let axis = 0; axis < 3; axis++) {
                    normals[i + axis] = this.curves.field[base + 3 + axis];
                }
            }
        }
    }
}

// Diffuse vertex displacement and normal along the shared surface. Retaining
// one corner per lattice site keeps the face IDs used by picks and mounts.
function computeCurves(masks: Uint8Array, fine: boolean): Curves {
    const offsets = new Uint32Array(masks.length);
    // Only boundary corners need displacement and normal buffers.
    const active: number[] = [];
    for (let i = 0; i < masks.length; i++) {
        if (masks[i] && masks[i] !== 255 && surfaceCorners[masks[i]]) {
            offsets[i] = active.length * 6;
            active.push(i);
        }
    }
    let field = new Float32Array(active.length * 6);
    let next = new Float32Array(field.length);
    for (const i of active) {
        field.set(surfaceCorners[masks[i]]!.normal, offsets[i] + 3);
    }

    const passes = fine ? 7 : 3;
    for (let pass = 0; pass < passes; pass++) {
        const normalWeight = fine ? 2 : pass === 0 ? 3 : 1;
        const buffers = { masks, offsets, field, next, fine, normalWeight, holdFlats: !fine && pass > 0 };
        for (const i of active) {
            relaxCorner(i, buffers);
        }
        [field, next] = [next, field];
    }
    return { field, offsets };
}

// The four cells touching each edge must include both air and solid. This keeps
// disconnected islands apart and excludes edges passing through the interior.
const sides = [85, 170, 51, 204, 15, 240];
function relaxCorner(i: number, { masks, offsets, field, next, fine, normalWeight, holdFlats }: CornerPass) {
    const base = offsets[i];
    for (let n = 0; n < 6; n++) {
        next[base + n] = (n < 3 ? 2 : normalWeight) * field[base + n];
    }
    let weight = 2;
    let flat = 0;
    let isolated = true;
    for (let d = 0; d < 6; d++) {
        const side = masks[i] & sides[d];
        const j = i + adjacent[d];
        if (!side || side === sides[d] || !surfaceCorners[masks[j]]) {
            continue;
        }
        weight++;
        if (masks[i] === masks[j]) {
            flat++;
        }
        if (surfaceCorners[masks[j]]!.crossings > 3) {
            isolated = false;
        }
        for (let n = 0; n < 6; n++) {
            next[base + n] += field[offsets[j] + n];
        }
        next[base + (d >> 1)] += d === 1 || d === 2 || d === 5 ? 1 : -1;
    }

    // Keep isolated marks at least .75 cells wide. Moving under a quarter
    // cell on each axis guarantees outward-facing projected triangles.
    const limit = fine ? surfaceCorners[masks[i]]!.limit : isolated ? .125 : .24;
    // Stop light from bleeding onto wide flat terraces after the initial blend.
    const holdNormal = holdFlats && flat >= 3;
    const length = Math.hypot(next[base + 3], next[base + 4], next[base + 5]);
    for (let n = 0; n < 3; n++) {
        next[base + n] = Math.max(-limit, Math.min(limit, next[base + n] / weight));
        next[base + 3 + n] = holdNormal ? field[base + 3 + n] : next[base + 3 + n] / (length || 1);
    }
}
