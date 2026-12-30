import * as THREE from 'three';

import type { Field } from './field.ts';
import { separateDiagonalContacts } from './separate-diagonal-contacts.ts';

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
    softenRim(positions, faces);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setIndex(faces);
    geometry.computeVertexNormals();
    return geometry;
}

// Relax along the four edges of each quad, avoiding a bias along triangulation diagonals.
function softenRim(positions: number[], faces: number[]) {
    const sums = new Float32Array(positions.length);
    const weights = new Uint8Array(positions.length / 3);
    function add(i: number, j: number) {
        weights[i]++;
        sums[i * 3] += positions[j * 3];
        sums[i * 3 + 1] += positions[j * 3 + 1];
        sums[i * 3 + 2] += positions[j * 3 + 2];
    }
    for (let pass = 0; pass < 3; pass++) {
        weights.fill(0);
        sums.fill(0);
        for (let i = 0; i < faces.length; i += 6) {
            add(faces[i], faces[i + 1]);
            add(faces[i + 1], faces[i + 2]);
            add(faces[i + 2], faces[i + 5]);
            add(faces[i + 5], faces[i]);
        }
        for (let j = 0; j < positions.length; j++) {
            positions[j] += .48 * (sums[j] / weights[Math.floor(j / 3)] - positions[j]);
        }
    }
}
