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
    return { shift, normal };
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
    constructor(volume: Volume) {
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
            const dot = normal[0] * normals[i] + normal[1] * normals[i + 1] + normal[2] * normals[i + 2];
            for (let axis = 0; axis < 3; axis++) {
                positions[i + axis] += shift[axis];
            }
            if (dot > 0) {
                this.blend(normals, i, index, normal);
            }
        }
    }

    // Blend light across steps, keeping opposing sides of thin strokes independent.
    private blend(normals: number[], i: number, index: number, normal: number[]) {
        let nx = normal[0], ny = normal[1], nz = normal[2];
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
