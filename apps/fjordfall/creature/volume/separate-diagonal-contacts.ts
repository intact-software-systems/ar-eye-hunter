import type { Field } from './field.ts';

// A checkerboard face would give four triangles the same edge. Remove the shallower
// contact and repeat only if that removal could have exposed another diagonal.
export function separateDiagonalContacts({ width, height }: Field, values: Float32Array) {
    const plane = width * height;
    const corners = [0, 1, width, plane, width + 1, plane + 1, plane + width, plane + width + 1];
    let changed;
    do {
        changed = false;
        for (let i = 0; i < values.length - plane; i++) {
            const inside = values[i] > 0;
            const x = (values[i + 1] > 0) !== inside;
            const y = (values[i + width] > 0) !== inside;
            const z = (values[i + plane] > 0) !== inside;
            if (!x && !y && !z) {
                continue;
            }
            let a: number;
            let b: number;
            if (x && y && (values[i + 1 + width] > 0) === inside) {
                a = 1;
                b = width;
            }
            else if (x && z && (values[i + 1 + plane] > 0) === inside) {
                a = 1;
                b = plane;
            }
            else if (y && z && (values[i + width + plane] > 0) === inside) {
                a = width;
                b = plane;
            }
            else {
                if (separateOppositeCorners(values, i, corners)) {
                    changed = true;
                }
                continue;
            }
            const first = inside ? i : i + a;
            const second = inside ? i + a + b : i + b;
            const weak = values[first] < values[second] ? first : second;
            values[weak] = -values[weak];
            changed = true;
        }
    }
    while (changed);
}

// Two opposite corners alone on either side of the surface would share one
// vertex between two rings. Erode the weakest inside sample to separate them.
function separateOppositeCorners(values: Float32Array, i: number, corners: readonly number[]) {
    // Opposite corners are paired from the two ends of the offset table.
    let insidePairs = 0;
    for (let pair = 0; pair < 4; pair++) {
        const inside = values[i + corners[pair]] > 0;
        if (inside !== (values[i + corners[7 - pair]] > 0)) {
            return false;
        }
        if (inside) {
            insidePairs++;
        }
    }
    if (insidePairs !== 1 && insidePairs !== 3) {
        return false;
    }
    let weakest = -1;
    for (const offset of corners) {
        const corner = i + offset;
        if (values[corner] > 0 && (weakest < 0 || values[corner] < values[weakest])) {
            weakest = corner;
        }
    }
    values[weakest] = -values[weakest];
    return true;
}
