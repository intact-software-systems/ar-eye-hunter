import { Vector3 } from 'three';

import {
    outlineFrom,
    type Point,
    type Point3
} from '../clay.ts';

export function outlineGap(points: readonly Point[], tolerance: number): number {
    const xs = points.map((point) => point.x);
    const ys = points.map((point) => point.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    return Math.max(tolerance, span * .15);
}

export function assistedOutline(points: readonly Point[], tolerance: number): Point[] | undefined {
    if (points.length < 3) {
        return;
    }
    const gap = outlineGap(points, tolerance);
    const start = points[0];
    const end = points[points.length - 1];
    if (Math.hypot(end.x - start.x, end.y - start.y) > gap) {
        return;
    }

    // Keep the raw topology intact for outlineFrom's crossing checks before it smooths the rim.
    const loop = computeTrimmedLoop(points, gap);
    return outlineFrom(loop, gap);
}

export function steadyStroke(points: readonly Point3[]): Point3[] {
    const smooth = points.slice();
    if (points.length < 4) {
        return smooth;
    }
    for (let i = 1; i < points.length - 1; i++) {
        const before = new Vector3().copy(points[i - 1]);
        const current = new Vector3().copy(points[i]);
        const after = new Vector3().copy(points[i + 1]);
        const incoming = current.distanceTo(before);
        const outgoing = current.distanceTo(after);
        const shorter = Math.min(incoming, outgoing);
        if (!shorter) {
            continue;
        }

        // Weight by sample spacing so an unevenly sampled line stays put.
        const offset = before.lerp(after, incoming / (incoming + outgoing)).sub(current);
        const distance = offset.length();
        if (distance > 1e-10) {
            const move = Math.min(.4 * distance, .2 * shorter, .03);
            const { x, y, z } = current.addScaledVector(offset, move / distance);
            smooth[i] = { x, y, z };
        }
    }
    return smooth;
}

function computeTrimmedLoop(points: readonly Point[], limit: number): readonly Point[] {
    const start = points[0];
    const firstIndex = points.findIndex((point) => point.x !== start.x || point.y !== start.y);
    if (firstIndex === -1) {
        return points;
    }
    const first = points[firstIndex];
    const dx = first.x - start.x;
    const dy = first.y - start.y;
    let tail = 0;
    for (let i = points.length - 1; i >= firstIndex + 2 && tail < limit; i--) {
        const a = points[i];
        const b = points[i - 1];
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        const sideA = dx * (a.y - start.y) - dy * (a.x - start.x);
        const sideB = dx * (b.y - start.y) - dy * (b.x - start.x);
        if (sideA !== sideB && sideA * sideB <= 0) {
            const fraction = sideA / (sideA - sideB);
            const x = a.x + fraction * (b.x - a.x);
            const y = a.y + fraction * (b.y - a.y);
            const along = ((x - start.x) * dx + (y - start.y) * dy) / (dx * dx + dy * dy);
            if (along >= 0 && along <= 1 && tail + fraction * length + Math.hypot(x - start.x, y - start.y) <= limit) {
                const seam = { x, y };
                return [seam, ...points.slice(firstIndex, i), seam];
            }
        }
        tail += length;
    }
    return points;
}
