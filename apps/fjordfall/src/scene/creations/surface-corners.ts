import {
    AREA,
    GRID_SIZE,
    type Volume
} from '../../drawing/extrusion.ts';

// One empty corner after each row and plane prevents adjacent samples wrapping at the boundary.
export const row = GRID_SIZE + 2;
export const layer = row * row;
export const surfaceCorners = Array.from({ length: 256 }, (_, i) => sample(i));

export function computeCornerMasks(volume: Volume) {
    const masks = new Uint8Array(layer * (volume.cells.length / AREA + 1));
    const offsets = [0, 1, row, row + 1, layer, layer + 1, layer + row, layer + row + 1];
    for (let i = 0; i < volume.cells.length; i++) {
        if (!volume.cells[i]) {
            continue;
        }
        const base = i % GRID_SIZE + Math.floor(i % AREA / GRID_SIZE) * row + Math.floor(i / AREA) * layer;
        for (let corner = 0; corner < 8; corner++) {
            masks[base + offsets[corner]] |= 1 << (7 - corner);
        }
    }
    return masks;
}

interface SurfaceCorner {
    readonly normal: readonly number[];
    readonly crossings: number;
    readonly limit: number;
}

// A corner sees eight cells. Each crossing between occupied and empty
// centres contributes the outward normal of the separating face.
function sample(mask: number): SurfaceCorner | undefined {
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
        }
    }
    if (!crossings) {
        return;
    }
    const limit = crossings === 3 ? .125 : crossings === 4 ? .16 : .22;
    const length = Math.hypot(...normal);
    for (let axis = 0; axis < 3; axis++) {
        normal[axis] /= length;
    }
    return { crossings, normal, limit };
}
