import * as THREE from 'three';

import type { Point } from '../../creature/clay.ts';

export function solid(points: readonly Point[], depth: number): THREE.BufferGeometry {
    const outline = points.map(({ x, y }) => new THREE.Vector2(x, y));
    const miters = outline.map(computeMiter);
    const longest = Math.max(...miters.map((miter) => miter.length()));
    const inset = Math.min(.035, depth * .12, .25 * computeClearance(outline) / longest);
    const cap = outline.map((point, i) => point.clone().addScaledVector(miters[i], inset));
    const half = depth / 2;
    const back = cap.map(({ x, y }) => new THREE.Vector3(x, y, -half));
    const front = cap.map(({ x, y }) => new THREE.Vector3(x, y, half));
    const positions: number[] = [];
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(cap, [])) {
        appendTriangle(positions, [front[a], front[b], front[c]]);
        appendTriangle(positions, [back[c], back[b], back[a]]);
    }

    if (inset > 0) {
        const lower = outline.map(({ x, y }) => new THREE.Vector3(x, y, inset - half));
        const upper = outline.map(({ x, y }) => new THREE.Vector3(x, y, half - inset));
        appendBand(positions, back, lower);
        appendBand(positions, lower, upper);
        appendBand(positions, upper, front);
    }
    else {
        appendBand(positions, back, front);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    geometry.setAttribute('color', computeGrain(geometry));
    return geometry;
}

// Adjacent left normals meet at the intersection of the two inward offset lines.
function computeMiter(point: THREE.Vector2, i: number, outline: THREE.Vector2[]) {
    const previous = outline[(i + outline.length - 1) % outline.length];
    const next = outline[(i + 1) % outline.length];
    const incoming = point.clone().sub(previous).normalize();
    const outgoing = next.clone().sub(point).normalize();
    const bisector = new THREE.Vector2(-incoming.y - outgoing.y, incoming.x + outgoing.x);
    return bisector.multiplyScalar(2 / Math.max(Number.EPSILON, bisector.lengthSq()));
}

// Limit even the longest miter to a fraction of the narrowest gap, including concave notches.
function computeClearance(outline: readonly THREE.Vector2[]) {
    let minimum = Infinity;
    const edge = new THREE.Vector2();
    const offset = new THREE.Vector2();
    for (const [i, a] of outline.entries()) {
        const b = outline[(i + 1) % outline.length];
        edge.subVectors(b, a);
        const squared = edge.lengthSq();
        minimum = Math.min(minimum, squared);
        for (const point of outline) {
            if (point === a || point === b) {
                continue;
            }
            offset.subVectors(point, a);
            const along = THREE.MathUtils.clamp(offset.dot(edge) / squared, 0, 1);
            minimum = Math.min(minimum, offset.addScaledVector(edge, -along).lengthSq());
        }
    }
    return Math.sqrt(minimum);
}

function appendBand(positions: number[], back: THREE.Vector3[], front: THREE.Vector3[]) {
    for (const [i, a] of back.entries()) {
        const j = (i + 1) % back.length;
        appendTriangle(positions, [a, back[j], front[j]]);
        appendTriangle(positions, [a, front[j], front[i]]);
    }
}

function appendTriangle(positions: number[], vertices: THREE.Vector3[]) {
    for (const { x, y, z } of vertices) {
        positions.push(x, y, z);
    }
}

function computeGrain(geometry: THREE.BufferGeometry) {
    const { position, normal } = geometry.attributes;
    const colours = new Float32Array(position.count * 3);
    for (let i = 0; i < position.count; i++) {
        const x = position.getX(i);
        const y = position.getY(i);
        const z = position.getZ(i);
        const fibre = y * 41 + Math.sin(x * 6) + z * 12;
        const grain = .033 * Math.sin(fibre) + .016 * Math.cos(fibre * 2.4 + x);
        const light = .83 + .16 * Math.abs(normal.getZ(i)) + grain;
        colours[i * 3] = light;
        colours[i * 3 + 1] = light - .012;
        colours[i * 3 + 2] = light - .027;
    }
    return new THREE.BufferAttribute(colours, 3);
}
