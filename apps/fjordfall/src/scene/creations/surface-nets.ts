import { AREA, BLOCK_SIZE, GRID_SIZE, type Volume } from '../../drawing/extrusion.ts';

// One empty corner after each row and plane prevents adjacent samples wrapping at the boundary.
const row = GRID_SIZE + 2;
const layer = row * row;

// A corner sees eight cells. A crossing between occupied and empty centres
// contributes its midpoint and the outward normal of the separating face.
function sample(mask: number) {
    const shift = [0, 0, 0];
    const normal = [0, 0, 0];
    let crossings = 0;
    for (let cell = 0; cell < 8; cell++) {
        if (!(mask & (1 << cell))) {
            continue;
        }
        const signs = [cell & 1 ? 1 : -1, cell & 2 ? -1 : 1, cell & 4 ? 1 : -1];
        for (let axis = 0; axis < 3; axis++) {
            const adjacent = cell ^ (1 << axis);
            if (mask & (1 << adjacent)) {
                continue;
            }
            // Opposing crossings on one axis can belong to disjoint surfaces.
            // Keep their common point and the original per-face normals sharp.
            if (normal[axis] * signs[axis] > 0) {
                return;
            }
            normal[axis] -= signs[axis];
            crossings++;
            for (let tangent = 0; tangent < 3; tangent++) {
                if (tangent !== axis) {
                    shift[tangent] += signs[tangent] * .5;
                }
            }
        }
    }
    if (!crossings) {
        return;
    }
    // Retain at least .75 blocks across isolated tips and .68 across edges.
    // Moving less than a quarter cell also keeps each projected triangle facing out.
    const limit = crossings === 3 ? .125 : crossings === 4 ? .16 : .22;
    const length = Math.hypot(...normal);
    for (let axis = 0; axis < 3; axis++) {
        shift[axis] = Math.max(-limit, Math.min(limit, shift[axis] / crossings)) * BLOCK_SIZE;
        normal[axis] /= length;
    }
    return { shift, normal, limit };
}

const corners = Array.from({ length: 256 }, (_, i) => sample(i));
const adjacent = [-1, 1, -row, row, -layer, layer];

// All rigid pieces use one visible lattice, even where a seam adds interior faces.
// Only the finished positions and normals survive mesh construction.
export class SurfaceNets {
    private readonly masks: Uint8Array;
    private readonly left: number;
    private readonly bottom: number;
    private readonly back: number;
    private readonly field?: Float32Array;
    constructor(volume: Volume, fine = false) {
        this.left = (volume.minX + volume.maxX + 1) / 2;
        this.bottom = volume.maxRow + 1;
        this.back = (volume.minZ + volume.maxZ + 1) / 2;
        this.masks = new Uint8Array(layer * (volume.cells.length / AREA + 1));
        const offsets = [0, 1, row, row + 1, layer, layer + 1, layer + row, layer + row + 1];
        for (let i = 0; i < volume.cells.length; i++) {
            if (!volume.cells[i]) {
                continue;
            }
            const base = i % GRID_SIZE + Math.floor(i % AREA / GRID_SIZE) * row + Math.floor(i / AREA) * layer;
            for (let corner = 0; corner < 8; corner++) {
                this.masks[base + offsets[corner]] |= 1 << (7 - corner);
            }
        }
        if (fine) {
            this.field = computeCurves(this.masks);
        }
    }
    round(positions: number[], normals: number[]) {
        for (let i = 0; i < positions.length; i += 3) {
            const x = Math.round(this.left + positions[i] / BLOCK_SIZE);
            const y = Math.round(this.bottom - positions[i + 1] / BLOCK_SIZE);
            const z = Math.round(this.back + positions[i + 2] / BLOCK_SIZE);
            const index = x + y * row + z * layer;
            const corner = corners[this.masks[index]];
            if (!corner) {
                continue;
            }
            const { shift, normal } = corner;
            const field = this.field;
            const base = index * 6;

            const dot = normal[0] * normals[i] + normal[1] * normals[i + 1] + normal[2] * normals[i + 2];
            for (let axis = 0; axis < 3; axis++) {
                positions[i + axis] += field ? field[base + axis] * BLOCK_SIZE : shift[axis];
            }
            if (field && dot > 0) {
                for (let axis = 0; axis < 3; axis++) {
                    normals[i + axis] = field[base + 3 + axis];
                }
            }
            else if (dot > 0) {
                this.blend(normals, i, { index, normal });
            }
        }
    }

    // Blend light across steps, keeping opposing sides of thin strokes independent.
    private blend(
        normals: number[],
        i: number,
        { index, normal }: { readonly index: number; readonly normal: number[]; }
    ) {
        // Weight the local corner so an edge does not darken the next flat texel.
        let nx = 3 * normal[0], ny = 3 * normal[1], nz = 3 * normal[2];
        for (const offset of adjacent) {
            const neighbour = corners[this.masks[index + offset]]?.normal;
            if (neighbour && normal[0] * neighbour[0] + normal[1] * neighbour[1] + normal[2] * neighbour[2] > 0) {
                nx += neighbour[0];
                ny += neighbour[1];
                nz += neighbour[2];
            }
        }
        const length = Math.hypot(nx, ny, nz);
        normals[i] = nx / length;
        normals[i + 1] = ny / length;
        normals[i + 2] = nz / length;
    }
}

// Diffuse vertex displacement and normal along the shared surface. Retaining
// one corner per lattice site keeps the face IDs used by picks and mounts.
function computeCurves(masks: Uint8Array) {
    const active = new Uint32Array(masks.length);
    let count = 0;
    let field = new Float32Array(masks.length * 6);
    let next = new Float32Array(field.length);
    for (let i = 0; i < masks.length; i++) {
        const corner = corners[masks[i]];
        if (!corner) {
            continue;
        }
        active[count++] = i;
        field.set(corner.normal, 6 * i + 3);
    }
    for (let pass = 0; pass < 7; pass++) {
        const buffers = { masks, field, next };
        for (let j = 0; j < count; j++) {
            relaxCorner(active[j], buffers);
        }
        [field, next] = [next, field];
    }
    return field;
}

interface CornerPass {
    readonly masks: Uint8Array;
    readonly field: Float32Array;
    readonly next: Float32Array;
}

// The four cells touching each edge must include both air and solid. This keeps
// disconnected islands apart and excludes edges passing through the interior.
const sides = [85, 170, 51, 204, 15, 240];
function relaxCorner(i: number, { masks, field, next }: CornerPass) {
    const base = i * 6;
    for (let n = 0; n < 6; n++) {
        next[base + n] = 2 * field[base + n];
    }
    let weight = 2;
    for (let d = 0; d < 6; d++) {
        const side = masks[i] & sides[d];
        const j = i + adjacent[d];
        if (!side || side === sides[d] || !corners[masks[j]]) {
            continue;
        }
        weight++;
        for (let n = 0; n < 6; n++) {
            next[base + n] += field[6 * j + n];
        }
        next[base + (d >> 1)] += d === 1 || d === 2 || d === 5 ? 1 : -1;
    }
    const limit = corners[masks[i]]!.limit;
    const length = Math.hypot(next[base + 3], next[base + 4], next[base + 5]);
    for (let n = 0; n < 3; n++) {
        next[base + n] = Math.max(-limit, Math.min(limit, next[base + n] / weight));
        next[base + 3 + n] /= length || 1;
    }
}
