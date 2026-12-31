import { Vector3 } from 'three';

import type { Point, Point3 } from '../creature/clay.ts';
import type { Edit } from './creation.ts';
import type { Lagoon } from './lagoon.ts';

export interface Stroke {
    points: Point[];
    anchor?: Point3;
    ink: Point3[];
    yaw: number;
    held: boolean;
    onFriend: boolean;
    pull: boolean;
}

const line = document.querySelector('polyline')!;
const seam = document.querySelector('line')!;
export const halo = document.querySelector('circle')!;

export function resetTrace() {
    line.removeAttribute('points');
    seam.style.visibility = 'hidden';
    halo.style.visibility = 'hidden';
}
export function ring(p: Point) {
    halo.style.visibility = 'visible';
    halo.setAttribute('r', '17');
    halo.setAttribute('cx', String(p.x));
    halo.setAttribute('cy', String(p.y));
}

export function trace(points: Point[]) {
    line.setAttribute('points', points.map((p) => p.x + ',' + p.y).join(' '));
    const a = points[0];
    const b = points[points.length - 1];
    if (points.length > 6 && Math.hypot(a.x - b.x, a.y - b.y) < 58) {
        seam.style.visibility = 'visible';
        seam.setAttribute('x1', String(a.x));
        seam.setAttribute('y1', String(a.y));
        seam.setAttribute('x2', String(b.x));
        seam.setAttribute('y2', String(b.y));
    }
    else {
        seam.style.visibility = 'hidden';
    }
}

export function sculpt(view: Lagoon, s: Stroke, p: Point): Edit {
    const from = s.anchor!;
    const dx = p.x - s.points[0].x;
    const dy = p.y - s.points[0].y;
    const distance = Math.hypot(dx, dy);
    const surface = view.hit(p);
    if (!surface) {
        s.pull = true;
    }
    if (!s.held && !s.pull && surface) {
        const mark = { x: surface.x, y: surface.y, z: surface.z };
        const lastMark = s.ink.at(-1);
        if (!lastMark || squaredDistance(lastMark, mark) > 0) {
            s.ink = computeStrokePoints(s.ink, mark, 256);
        }
        trace(s.points);
        return { kind: 'paint', points: s.ink } as const;
    }
    line.removeAttribute('points');
    seam.style.visibility = 'hidden';
    const delta = new Vector3(dx, -dy, 0).divideScalar(view.scale).applyAxisAngle(new Vector3(0, 1, 0), -view.yaw);
    let kind: 'pull' | 'bend' | 'press' = s.held ? 'bend' : 'pull';
    if (s.held && distance < 8) {
        kind = 'press';
        delta.set(0, 0, -.18).applyAxisAngle(new Vector3(0, 1, 0), -view.yaw);
    }
    if (kind === 'bend') {
        delta.clampLength(0, .55);
    }
    const to = delta.add(from).clampScalar(-1.68, 1.68);
    return { kind, from, to: { x: to.x, y: to.y, z: to.z } };
}

function squaredDistance(a: Point | Point3, b: Point | Point3) {
    const dz = 'z' in a && 'z' in b ? a.z - b.z : 0;
    return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + dz ** 2;
}

export function computeStrokePoints<T extends Point>(points: readonly T[], next: T, limit: number): T[] {
    const samples = [...points, next];
    if (samples.length <= limit) {
        return samples;
    }

    // Thin the densest interior span, preserving both endpoints and sparse stretches.
    let remove = 1;
    let smallest = Infinity;
    let previous = squaredDistance(samples[0], samples[1]);
    for (let i = 1; i < samples.length - 1; i++) {
        const following = squaredDistance(samples[i], samples[i + 1]);
        if (previous + following < smallest) {
            smallest = previous + following;
            remove = i;
        }
        previous = following;
    }
    samples.splice(remove, 1);
    return samples;
}
