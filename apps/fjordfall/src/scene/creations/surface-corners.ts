import { BLOCK_SIZE } from '../../drawing/extrusion.ts';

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

export const surfaceCorners = Array.from({ length: 256 }, (_, i) => sample(i));
