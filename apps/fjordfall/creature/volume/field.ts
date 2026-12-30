import * as THREE from 'three';

import type { Point3 } from '../clay.ts';
import { toSurfaceNets } from './to-surface-nets.ts';

export interface Stroke {
    readonly from: Point3;
    readonly to: Point3;
    readonly radius: number;
    readonly cut: boolean;
}

export interface Field {
    readonly origin: Point3;
    readonly step: number;
    readonly width: number;
    readonly height: number;
    readonly depth: number;
}

export function sculptVolume(seed: THREE.BufferGeometry, strokes: readonly Stroke[]): THREE.BufferGeometry {
    const field = computeField(seed, strokes);
    const values = computeSeedSamples(field, seed);
    for (const stroke of strokes) {
        applyStroke(field, values, stroke);
    }
    return toSurfaceNets(field, values);
}

function computeField(seed: THREE.BufferGeometry, strokes: readonly Stroke[]): Field {
    const bounds = new THREE.Box3();
    const positions = seed.getAttribute('position');
    const point = new THREE.Vector3();
    for (let i = 0; i < positions.count; i++) {
        bounds.expandByPoint(point.fromBufferAttribute(positions, i));
    }
    for (const { from, to, radius, cut } of strokes) {
        if (!cut) {
            bounds.union(
                new THREE.Box3().setFromPoints([new THREE.Vector3().copy(from), new THREE.Vector3().copy(to)])
                    .expandByScalar(radius)
            );
        }
    }
    const { x, y, z } = bounds.getSize(new THREE.Vector3());
    const step = Math.max(x, y, z) / 64;
    // Leave an empty border to close every crossing, even at the tip of the last stroke.
    return {
        origin: bounds.min.clone().addScalar(-2 * step),
        step,
        width: Math.ceil(x / step) + 5,
        height: Math.ceil(y / step) + 5,
        depth: Math.ceil(z / step) + 5
    };
}

function computeSeedSamples(field: Field, seed: THREE.BufferGeometry): Float32Array {
    const { width, height, depth, origin, step } = field;
    const plane = width * height;
    const squared = computeSquaredHeights(field, seed);
    const values = new Float32Array(plane * depth).fill(-3 * step);
    for (let i = width + 1; i < plane - width - 1; i++) {
        const h2 = squared[i] || computeRimHeight(squared, i, width);
        if (!h2) {
            continue;
        }
        // Divide the implicit dome h² - z² by its slope at the skin to blend in brush units.
        const dx = (squared[i + 1] - squared[i - 1]) / (2 * step);
        const dy = (squared[i + width] - squared[i - width]) / (2 * step);
        const slope = Math.sqrt(dx * dx + dy * dy + 4 * Math.abs(h2));
        for (let k = 1; k < depth - 1; k++) {
            const z = origin.z + k * step;
            values[i + k * plane] = (h2 - z * z) / slope;
        }
    }
    return values;
}

function computeSquaredHeights(field: Field, seed: THREE.BufferGeometry) {
    const { width, height, origin, step } = field;
    const squared = new Float32Array(width * height);
    const positions = seed.getAttribute('position');
    const indices = seed.index!;
    const gridOrigin = new THREE.Vector3(origin.x, origin.y, 0);
    const gridScale = new THREE.Vector3(1 / step, 1 / step, 1);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    // ClayBody pairs each front triangle with its reflection. Sample the front once.
    for (let i = 0; i < indices.count; i += 6) {
        a.fromBufferAttribute(positions, indices.getX(i)).sub(gridOrigin).multiply(gridScale);
        b.fromBufferAttribute(positions, indices.getX(i + 1)).sub(gridOrigin).multiply(gridScale);
        c.fromBufferAttribute(positions, indices.getX(i + 2)).sub(gridOrigin).multiply(gridScale);
        const determinant = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if (!determinant) {
            continue;
        }
        const right = Math.max(a.x, b.x, c.x);
        const top = Math.max(a.y, b.y, c.y);
        for (let y = Math.ceil(Math.min(a.y, b.y, c.y)); y <= top; y++) {
            for (let x = Math.ceil(Math.min(a.x, b.x, c.x)); x <= right; x++) {
                const u = ((x - a.x) * (c.y - a.y) - (y - a.y) * (c.x - a.x)) / determinant;
                const v = ((b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x)) / determinant;
                if (u >= -1e-7 && v >= -1e-7 && u + v <= 1 + 1e-7) {
                    squared[y * width + x] = (1 - u - v) * a.z ** 2 + u * b.z ** 2 + v * c.z ** 2;
                }
            }
        }
    }
    return squared;
}

function applyStroke(field: Field, values: Float32Array, { from, to, radius, cut }: Stroke) {
    const { origin, step, width, height, depth } = field;
    const start = new THREE.Vector3().copy(from).sub(origin);
    const end = new THREE.Vector3().copy(to).sub(origin);
    const blend = radius * 0.55;
    const margin = radius + blend + step;
    const low = start.clone().min(end).addScalar(-margin).divideScalar(step).ceil().max(new THREE.Vector3(1, 1, 1));
    const high = start.clone().max(end).addScalar(margin).divideScalar(step).floor().min(
        new THREE.Vector3(width - 2, height - 2, depth - 2)
    );
    const axis = end.sub(start);
    const lengthSquared = axis.lengthSq() || 1;
    const sign = cut ? -1 : 1;
    const offset = new THREE.Vector3();
    for (let z = low.z; z <= high.z; z++) {
        for (let y = low.y; y <= high.y; y++) {
            for (let x = low.x; x <= high.x; x++) {
                const i = (z * height + y) * width + x;
                offset.set(x * step, y * step, z * step).sub(start);
                const t = THREE.MathUtils.clamp(offset.dot(axis) / lengthSquared, 0, 1);
                const brush = radius - offset.addScaledVector(axis, -t).length();
                const clay = values[i] * sign;
                const overlap = Math.max(0, blend - Math.abs(clay - brush));
                values[i] = sign * (Math.max(clay, brush) + overlap * overlap / (4 * blend));
            }
        }
    }
}

// Continue the slope of squared height one sample beyond the silhouette.
function computeRimHeight(squared: Float32Array, i: number, width: number) {
    let height = 0;
    for (const offset of [1, -1, width, -width]) {
        const near = squared[i + offset];
        if (near > 0) {
            height = Math.min(height, 2 * near - squared[i + 2 * offset]);
        }
    }
    return height;
}
