import * as THREE from 'three';

import type { Field } from './field.ts';

interface Surface {
    readonly vertices: Uint32Array;
    readonly positions: number[];
    readonly counts: number[];
    readonly faces: number[];
}

interface Crossing {
    readonly index: number;
    readonly u: number;
    readonly v: number;
    readonly outward: boolean;
}

export function toSurfaceNets(field: Field, values: Float32Array) {
    separateDiagonalContacts(field, values);
    const { width, height } = field;
    const plane = width * height;
    const surface: Surface = { vertices: new Uint32Array(values.length), positions: [], counts: [], faces: [] };
    const point = new THREE.Vector3();
    // The empty border also makes row and plane wraps in this linear scan harmless.
    for (let i = 0; i < values.length - plane; i++) {
        const value = values[i];
        const outward = value > 0;
        const alongX = (values[i + 1] > 0) !== outward;
        const alongY = (values[i + width] > 0) !== outward;
        const alongZ = (values[i + plane] > 0) !== outward;
        if (!alongX && !alongY && !alongZ) {
            continue;
        }
        const x = i % width;
        const y = Math.floor(i % plane / width);
        const z = Math.floor(i / plane);
        if (alongX) {
            point.set(x + value / (value - values[i + 1]), y, z);
            appendQuad(surface, point, { index: i, u: width, v: plane, outward });
        }
        if (alongY) {
            point.set(x, y + value / (value - values[i + width]), z);
            appendQuad(surface, point, { index: i, u: plane, v: 1, outward });
        }
        if (alongZ) {
            point.set(x, y, z + value / (value - values[i + plane]));
            appendQuad(surface, point, { index: i, u: 1, v: width, outward });
        }
    }
    return toGeometry(surface, field);
}

// A sign change owns one quad. The two cyclic strides wind around its axis.
function appendQuad(surface: Surface, point: THREE.Vector3, { index, u, v, outward }: Crossing) {
    const a = accumulate(surface, point, index);
    const b = accumulate(surface, point, index - u);
    const c = accumulate(surface, point, index - u - v);
    const d = accumulate(surface, point, index - v);
    if (outward) {
        surface.faces.push(a, b, c, a, c, d);
    }
    else {
        surface.faces.push(a, d, c, a, c, b);
    }
}

function accumulate({ vertices, positions, counts }: Surface, point: THREE.Vector3, cell: number) {
    if (!vertices[cell]) {
        vertices[cell] = counts.push(1);
        positions.push(point.x, point.y, point.z);
        return vertices[cell] - 1;
    }
    const vertex = vertices[cell] - 1;
    counts[vertex]++;
    positions[3 * vertex] += point.x;
    positions[3 * vertex + 1] += point.y;
    positions[3 * vertex + 2] += point.z;
    return vertex;
}

function toGeometry({ positions, counts, faces }: Surface, { origin, step }: Field) {
    for (let i = 0; i < counts.length; i++) {
        const scale = step / counts[i];
        positions[3 * i] = origin.x + positions[3 * i] * scale;
        positions[3 * i + 1] = origin.y + positions[3 * i + 1] * scale;
        positions[3 * i + 2] = origin.z + positions[3 * i + 2] * scale;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    return geometry;
}

// A checkerboard face would give four triangles the same edge. Remove the shallower
// contact and repeat only if that removal could have exposed another diagonal.
function separateDiagonalContacts({ width, height }: Field, values: Float32Array) {
    const plane = width * height;
    let changed;
    do {
        changed = false;
        for (let i = 0; i < values.length - plane; i++) {
            const inside = values[i] > 0;
            const x = (values[i + 1] > 0) !== inside;
            const y = (values[i + width] > 0) !== inside;
            const z = (values[i + plane] > 0) !== inside;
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
