import { outlineFrom, type Point } from '../creature/clay.ts';
import type { Field } from '../creature/volume/field.ts';

interface OutlineProfile {
    readonly distances: Float32Array;
    readonly radius: number;
}

export function computeOutlineProfile(points: readonly Point[], field: Field): OutlineProfile | undefined {
    if (points.length < 3 || points.length > 1024 || points.some((p) => Math.abs(p.x) > 1 || Math.abs(p.y) > 1)) {
        return;
    }
    const outline = outlineFrom([...points, points[0]], 0);
    if (!outline) {
        return;
    }
    const { width, height, step, origin } = field;
    const distances = new Float32Array(width * height);
    let radius = 0;
    for (let i = 0; i < distances.length; i++) {
        const x = i % width * step + origin.x;
        const y = Math.floor(i / width) * step + origin.y;
        distances[i] = computeRimDistance(outline, x, y);
        radius = Math.max(radius, distances[i]);
    }
    if (radius < step || !hasConnectedProfile(distances, width)) {
        return;
    }
    return { distances, radius };
}

// The puff is widest at z=0. Edges in this
// slice must still connect the shape after sampling at sculpting resolution.
function hasConnectedProfile(distances: Float32Array, width: number) {
    const first = distances.findIndex((distance) => distance > 0);
    const reached = new Set([first]);
    const offsets = [-width, -1, 1, width];
    for (const index of reached) {
        for (const offset of offsets) {
            // The field's empty border prevents row wrap.
            if (distances[index + offset] > 0) {
                reached.add(index + offset);
            }
        }
    }
    return distances.every((distance, index) => distance <= 0 || reached.has(index));
}

function computeRimDistance(outline: readonly Point[], x: number, y: number) {
    let winding = 0;
    let squared = Infinity;
    let previous = outline[outline.length - 1];
    for (const point of outline) {
        const dx = point.x - previous.x;
        const dy = point.y - previous.y;
        const u = x - previous.x;
        const v = y - previous.y;
        const cross = dx * v - dy * u;
        if (previous.y <= y && point.y > y && cross > 0) {
            winding++;
        }
        else if (previous.y > y && point.y <= y && cross < 0) {
            winding--;
        }
        const lengthSquared = dx * dx + dy * dy;
        const t = lengthSquared ? Math.max(0, Math.min(1, (u * dx + v * dy) / lengthSquared)) : 0;
        squared = Math.min(squared, (u - dx * t) ** 2 + (v - dy * t) ** 2);
        previous = point;
    }
    return winding ? Math.sqrt(squared) : -Math.sqrt(squared);
}
